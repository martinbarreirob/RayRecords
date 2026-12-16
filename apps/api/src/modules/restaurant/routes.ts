import {
  ACTIVE_RESERVATION_STATUSES,
  isActive,
  AssignInputSchema,
  AssignResponseSchema,
  AvailabilityQuerySchema,
  AvailabilitySchema,
  CreateReservationSchema,
  DEFAULT_RESTAURANT_SETTINGS,
  DEFAULT_TIME_ZONE,
  DuplicatePlanSchema,
  LayoutSuggestionInputSchema,
  LayoutSuggestionSchema,
  ObjectIdString,
  PlanInputSchema,
  PlanSchema,
  RESERVATION_STATUS_LABELS,
  ReservationSchema,
  ReservationStatusChangeSchema,
  ReservationStatusResultSchema,
  ReservationsQuerySchema,
  RestaurantSettingsInputSchema,
  RestaurantSettingsSchema,
  UpdateReservationSchema,
  assignTables,
  canTransition,
  checkAvailability,
  hardErrors,
  nearestService,
  seatingOptions,
  serviceAt,
  servicesProblems,
  stayOf,
  suggestLayout,
  tableSetKey,
  todayIn,
  turnMinutesFor,
  validatePlan,
  type PlanData,
  type RestaurantService,
  type RestaurantSettings,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId, type Filter } from 'mongodb';
import { z } from 'zod';
import type { ReservationDoc, RestaurantPlanDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { RETRY_ATTEMPTS, isDuplicateKey } from '../../http/mongo';
import { planData, toPlan, toPlanner, toReservation } from './mapper';

const IdParams = z.object({ id: ObjectIdString });

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Restaurant: floor plans, the settings of the services, the reservation book and the planner
 * (table assignment, availability and layout suggestions). The logic is the pure one of
 * `@rayrecords/shared` (`restaurant/`), the same the web runs in the editor; here it is fed from
 * the database and is the authority.
 */
export const restaurantRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  // ---------------------------------------------------------------------------------------
  // Helpers

  async function loadSettings(): Promise<RestaurantSettings> {
    const doc = await c.restaurantSettings.findOne({ _id: 'settings' });
    if (!doc) return structuredClone(DEFAULT_RESTAURANT_SETTINGS);
    const { _id, updatedAt, ...settings } = doc;
    return settings;
  }

  /** The plan asked for, or the default one. */
  async function loadPlan(planId?: string): Promise<RestaurantPlanDoc> {
    const doc = planId
      ? await c.restaurantPlans.findOne({ _id: new ObjectId(planId) })
      : await c.restaurantPlans.findOne({}, { sort: { isDefault: -1, createdAt: 1 } });
    if (!doc) {
      throw planId
        ? new ApiError(404, 'not_found', 'No existe ese plano')
        : new ApiError(404, 'no_plan', 'Crea primero un plano de la sala');
    }
    return doc;
  }

  function serviceById(settings: RestaurantSettings, serviceId: string): RestaurantService {
    const service = settings.services.find((s) => s.id === serviceId);
    if (!service) throw new ApiError(404, 'unknown_service', 'No existe ese servicio');
    return service;
  }

  /** The service a time belongs to; outside every service only when forced (then the nearest). */
  function serviceFor(
    settings: RestaurantSettings,
    time: string,
    force?: boolean,
  ): RestaurantService {
    const service = serviceAt(settings.services, time);
    if (service) return service;
    if (!force) {
      throw new ApiError(
        400,
        'outside_service',
        `A las ${time} no se admiten reservas: está fuera de los servicios`,
      );
    }
    return nearestService(settings.services, time)!;
  }

  /** The active reservations of a service on a day. */
  const serviceReservations = (date: string, serviceId: string) =>
    c.reservations
      .find({ date, serviceId, status: { $in: [...ACTIVE_RESERVATION_STATUSES] } })
      .sort({ time: 1, _id: 1 })
      .toArray();

  /**
   * Hard errors of a plan (and repeated element ids) as a 400 with the issues; warnings do not stop
   * a save, the editor shows them.
   */
  function assertPlanValid(data: PlanData, settings: RestaurantSettings): void {
    const details: { path: string; message: string }[] = [];
    for (const list of ['tables', 'zones', 'obstacles', 'combos'] as const) {
      const seen = new Set<string>();
      data[list].forEach((element, index) => {
        if (seen.has(element.id))
          details.push({ path: `${list}.${index}.id`, message: 'Id repetido' });
        seen.add(element.id);
      });
    }
    for (const issue of hardErrors(validatePlan(data, settings))) {
      details.push({ path: issue.ids.join(','), message: issue.message });
    }
    if (details.length > 0) {
      throw new ApiError(400, 'plan_invalid', 'El plano tiene errores', details);
    }
  }

  /**
   * Checks tables given by hand: they exist in the default plan, the party fits them (unless
   * forced) and no other active reservation of the day holds any of them at an overlapping time
   * (never overridable: two parties cannot sit at one table).
   */
  async function checkTables(input: {
    date: string;
    time: string;
    durationMinutes: number;
    partySize: number;
    tableIds: readonly string[];
    excludeId?: ObjectId;
    force?: boolean;
  }): Promise<void> {
    if (input.tableIds.length === 0) return;
    const settings = await loadSettings();
    const plan = await c.restaurantPlans.findOne({}, { sort: { isDefault: -1, createdAt: 1 } });
    const tables = new Map((plan?.tables ?? []).map((t) => [t.id, t]));
    const missing = input.tableIds.filter((id) => !tables.has(id));
    if (!plan || missing.length > 0) {
      throw new ApiError(400, 'unknown_table', `La mesa ${missing.join(', ')} no está en el plano`);
    }
    const labels = input.tableIds.map((id) => tables.get(id)!.label).join('+');
    if (!input.force) {
      const option = seatingOptions(planData(plan), settings).find(
        (o) => o.key === tableSetKey(input.tableIds),
      );
      const min = option?.minCovers ?? 1;
      const max =
        option?.maxCovers ?? input.tableIds.reduce((sum, id) => sum + tables.get(id)!.maxCovers, 0);
      if (input.partySize > max || input.partySize < min) {
        throw new ApiError(
          409,
          'capacity_mismatch',
          `La mesa ${labels} es para ${min === max ? max : `${min} a ${max}`} comensales y la reserva es de ${input.partySize}`,
        );
      }
    }
    const mine = stayOf(input, settings.bufferMinutes);
    const others = await c.reservations
      .find({
        date: input.date,
        status: { $in: [...ACTIVE_RESERVATION_STATUSES] },
        tableIds: { $in: [...input.tableIds] },
        ...(input.excludeId && { _id: { $ne: input.excludeId } }),
      })
      .sort({ time: 1 })
      .toArray();
    for (const other of others) {
      const theirs = stayOf(other, settings.bufferMinutes);
      if (mine.start < theirs.end && theirs.start < mine.end) {
        const shared = other.tableIds
          .filter((id) => input.tableIds.includes(id))
          .map((id) => tables.get(id)?.label ?? id)
          .join('+');
        throw new ApiError(
          409,
          'table_busy',
          `La mesa ${shared} está ocupada por ${other.name} (${other.time}, ${other.partySize})`,
          undefined,
          {
            reservationId: other._id.toHexString(),
            name: other.name,
            time: other.time,
            partySize: other.partySize,
            tableIds: other.tableIds,
          },
        );
      }
    }
  }

  async function findReservation(id: string): Promise<ReservationDoc> {
    const doc = await c.reservations.findOne({ _id: new ObjectId(id) });
    if (!doc) throw new ApiError(404, 'not_found', 'No existe esa reserva');
    return doc;
  }

  // ---------------------------------------------------------------------------------------
  // Plans

  app.get('/restaurant/plans', { schema: { response: { 200: z.array(PlanSchema) } } }, async () => {
    const docs = await c.restaurantPlans.find({}).sort({ isDefault: -1, name: 1 }).toArray();
    return docs.map(toPlan);
  });

  /** The first plan becomes the default one. */
  app.post(
    '/restaurant/plans',
    { schema: { body: PlanInputSchema, response: { 201: PlanSchema } } },
    async (request, reply) => {
      const data = request.body as PlanData;
      assertPlanValid(data, await loadSettings());
      const now = new Date();
      const first = (await c.restaurantPlans.countDocuments({}, { limit: 1 })) === 0;
      const doc: RestaurantPlanDoc = {
        _id: new ObjectId(),
        ...data,
        isDefault: first,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await c.restaurantPlans.insertOne(doc);
      } catch (error) {
        // Another plan became the default at the same moment: this one is not.
        if (!isDuplicateKey(error, 'isDefault_unique')) throw error;
        doc.isDefault = false;
        await c.restaurantPlans.insertOne(doc);
      }
      return reply.status(201).send(toPlan(doc));
    },
  );

  app.get(
    '/restaurant/plans/:id',
    { schema: { params: IdParams, response: { 200: PlanSchema } } },
    async (request) => toPlan(await loadPlan(request.params.id)),
  );

  /** Replaces the whole plan; hard errors (see `validatePlan`) answer 400 with the issues. */
  app.put(
    '/restaurant/plans/:id',
    { schema: { params: IdParams, body: PlanInputSchema, response: { 200: PlanSchema } } },
    async (request) => {
      const data = request.body as PlanData;
      assertPlanValid(data, await loadSettings());
      const doc = await c.restaurantPlans.findOneAndUpdate(
        { _id: new ObjectId(request.params.id) },
        { $set: { ...data, updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!doc) throw new ApiError(404, 'not_found', 'No existe ese plano');
      return toPlan(doc);
    },
  );

  /**
   * Never the last plan; deleting the default one makes the oldest of the rest the default. Two
   * deletes at once could each see the other plan still there: the delete is checked after it is
   * done, and undone (409) when it left no plan at all.
   */
  app.delete('/restaurant/plans/:id', { schema: { params: IdParams } }, async (request, reply) => {
    const doc = await loadPlan(request.params.id);
    const lastPlan = () =>
      new ApiError(409, 'last_plan', 'Es el único plano: crea otro antes de borrarlo');
    if ((await c.restaurantPlans.countDocuments({}, { limit: 2 })) < 2) throw lastPlan();
    const deleted = await c.restaurantPlans.deleteOne({ _id: doc._id });
    if (deleted.deletedCount === 0) throw new ApiError(404, 'not_found', 'No existe ese plano');
    if ((await c.restaurantPlans.countDocuments({}, { limit: 1 })) === 0) {
      // Not the default on the way back: another restored plan may already be it.
      await c.restaurantPlans.insertOne({ ...doc, isDefault: false });
      await ensureDefault();
      throw lastPlan();
    }
    await ensureDefault();
    return reply.status(204).send();
  });

  /** Makes the oldest plan the default when none is (after a delete), retrying past races. */
  async function ensureDefault(): Promise<void> {
    for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
      if (await c.restaurantPlans.findOne({ isDefault: true })) return;
      const next = await c.restaurantPlans.findOne({}, { sort: { createdAt: 1, _id: 1 } });
      if (!next) return;
      try {
        const made = await c.restaurantPlans.updateOne(
          { _id: next._id },
          { $set: { isDefault: true } },
        );
        if (made.modifiedCount === 1) return;
      } catch (error) {
        // Another request made a default at the same moment: there is one.
        if (!isDuplicateKey(error, 'isDefault_unique')) throw error;
        return;
      }
    }
  }

  async function makeDefault(id: ObjectId): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      await c.restaurantPlans.updateMany(
        { isDefault: true, _id: { $ne: id } },
        { $set: { isDefault: false } },
      );
      try {
        await c.restaurantPlans.updateOne({ _id: id }, { $set: { isDefault: true } });
        return;
      } catch (error) {
        // Another plan was made the default in between: clear it again.
        if (!isDuplicateKey(error, 'isDefault_unique') || attempt === RETRY_ATTEMPTS) throw error;
      }
    }
  }

  app.post(
    '/restaurant/plans/:id/default',
    { schema: { params: IdParams, response: { 200: PlanSchema } } },
    async (request) => {
      const doc = await loadPlan(request.params.id);
      await makeDefault(doc._id);
      return toPlan((await c.restaurantPlans.findOne({ _id: doc._id }))!);
    },
  );

  /**
   * A copy under a new name, or with `fromSuggestion` the layout suggested for that service (the
   * room arranged for tonight), so it can be used or made the default.
   */
  app.post(
    '/restaurant/plans/:id/duplicate',
    { schema: { params: IdParams, body: DuplicatePlanSchema, response: { 201: PlanSchema } } },
    async (request, reply) => {
      const source = await loadPlan(request.params.id);
      let data = planData(source);
      const from = request.body.fromSuggestion;
      if (from) {
        const settings = await loadSettings();
        const service = serviceById(settings, from.serviceId);
        const reservations = (await serviceReservations(from.date, service.id)).map(toPlanner);
        data = suggestLayout(data, settings, reservations, { service }).plan;
      }
      const now = new Date();
      const doc: RestaurantPlanDoc = {
        _id: new ObjectId(),
        ...data,
        name: request.body.name,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      };
      await c.restaurantPlans.insertOne(doc);
      return reply.status(201).send(toPlan(doc));
    },
  );

  // ---------------------------------------------------------------------------------------
  // Settings

  app.get(
    '/restaurant/settings',
    { schema: { response: { 200: RestaurantSettingsSchema } } },
    async () => loadSettings(),
  );

  app.put(
    '/restaurant/settings',
    {
      schema: { body: RestaurantSettingsInputSchema, response: { 200: RestaurantSettingsSchema } },
    },
    async (request) => {
      const settings = request.body as RestaurantSettings;
      const problems = servicesProblems(settings.services);
      if (problems.length > 0) {
        throw new ApiError(400, 'invalid_services', 'Revisa los servicios', problems);
      }
      await c.restaurantSettings.replaceOne(
        { _id: 'settings' },
        { ...settings, updatedAt: new Date() },
        { upsert: true },
      );
      return settings;
    },
  );

  // ---------------------------------------------------------------------------------------
  // Reservations

  /** The book: by day, service and status, or searched by name, phone or email; in time order. */
  app.get(
    '/restaurant/reservations',
    {
      schema: {
        querystring: ReservationsQuerySchema,
        response: { 200: z.array(ReservationSchema) },
      },
    },
    async (request) => {
      const { date, serviceId, status, q } = request.query;
      const filter: Filter<ReservationDoc> = {
        ...(date && { date }),
        ...(serviceId && { serviceId }),
        ...(status && { status }),
      };
      if (q) {
        const pattern = new RegExp(escapeRegex(q), 'i');
        filter.$or = [{ name: pattern }, { phone: pattern }, { email: pattern }];
      }
      const docs = await c.reservations
        .find(filter)
        .sort({ date: 1, time: 1, createdAt: 1 })
        .limit(1000)
        .toArray();
      return docs.map(toReservation);
    },
  );

  app.get(
    '/restaurant/reservations/:id',
    { schema: { params: IdParams, response: { 200: ReservationSchema } } },
    async (request) => toReservation(await findReservation(request.params.id)),
  );

  /**
   * A new reservation. Its service comes from its time (outside every service only with `force`)
   * and its duration from the turn times. Tables given by hand lock the assignment unless
   * `locked: false`.
   */
  app.post(
    '/restaurant/reservations',
    { schema: { body: CreateReservationSchema, response: { 201: ReservationSchema } } },
    async (request, reply) => {
      const body = request.body;
      const settings = await loadSettings();
      const service = serviceFor(settings, body.time, body.force);
      const durationMinutes = body.durationMinutes ?? turnMinutesFor(settings, body.partySize);
      const tableIds = body.tableIds ?? [];
      await checkTables({ ...body, durationMinutes, tableIds });
      const now = new Date();
      const doc: ReservationDoc = {
        _id: new ObjectId(),
        date: body.date,
        time: body.time,
        serviceId: service.id,
        partySize: body.partySize,
        durationMinutes,
        name: body.name,
        ...(body.phone && { phone: body.phone }),
        ...(body.email && { email: body.email }),
        ...(body.notes && { notes: body.notes }),
        needs: body.needs,
        ...(body.zoneId && { zoneId: body.zoneId }),
        status: body.status,
        source: body.source,
        tableIds,
        locked: body.locked ?? tableIds.length > 0,
        createdAt: now,
        updatedAt: now,
        ...(body.status === 'seated' && { seatedAt: now }),
      };
      await c.reservations.insertOne(doc);
      return reply.status(201).send(toReservation(doc));
    },
  );

  /**
   * Changes a reservation. New tables are checked (see `checkTables`) and lock it unless
   * `locked: false`. When the time, day, party or duration change, the tables it keeps are checked
   * again: a locked one answers the conflict, a planner-assigned one simply loses them (the next
   * assignment gives it new ones).
   */
  app.patch(
    '/restaurant/reservations/:id',
    {
      schema: {
        params: IdParams,
        body: UpdateReservationSchema,
        response: { 200: ReservationSchema },
      },
    },
    async (request) => {
      const doc = await findReservation(request.params.id);
      const body = request.body;
      const settings = await loadSettings();
      const date = body.date ?? doc.date;
      const time = body.time ?? doc.time;
      const partySize = body.partySize ?? doc.partySize;
      // A duration that followed the turn times follows them for the new party size too.
      const followedTurns = doc.durationMinutes === turnMinutesFor(settings, doc.partySize);
      const durationMinutes =
        body.durationMinutes ??
        (body.partySize !== undefined && followedTurns
          ? turnMinutesFor(settings, partySize)
          : doc.durationMinutes);
      const serviceId =
        body.time !== undefined && body.time !== doc.time
          ? serviceFor(settings, time, body.force).id
          : doc.serviceId;

      const set: Partial<ReservationDoc> = { date, time, partySize, durationMinutes, serviceId };
      const unset: Record<string, ''> = {};
      for (const field of ['name', 'source'] as const) {
        if (body[field] !== undefined) (set as Record<string, unknown>)[field] = body[field];
      }
      for (const field of ['phone', 'email', 'notes'] as const) {
        const value = body[field];
        if (value === undefined) continue;
        if (value) (set as Record<string, unknown>)[field] = value;
        else unset[field] = '';
      }
      if (body.zoneId !== undefined) {
        if (body.zoneId) set.zoneId = body.zoneId;
        else unset.zoneId = '';
      }
      if (body.needs) set.needs = { ...doc.needs, ...body.needs };

      const check = {
        date,
        time,
        durationMinutes,
        partySize,
        excludeId: doc._id,
        force: body.force,
      };
      if (body.tableIds !== undefined) {
        await checkTables({ ...check, tableIds: body.tableIds });
        set.tableIds = body.tableIds;
        set.locked = body.locked ?? body.tableIds.length > 0;
      } else {
        if (body.locked !== undefined) set.locked = body.locked;
        const moved =
          date !== doc.date ||
          time !== doc.time ||
          partySize !== doc.partySize ||
          durationMinutes !== doc.durationMinutes;
        if (moved && doc.tableIds.length > 0) {
          try {
            await checkTables({ ...check, tableIds: doc.tableIds });
          } catch (error) {
            const locked = set.locked ?? doc.locked;
            if (locked || !(error instanceof ApiError)) throw error;
            set.tableIds = [];
          }
        }
      }
      set.updatedAt = new Date();
      const updated = await c.reservations.findOneAndUpdate(
        { _id: doc._id },
        { $set: set, ...(Object.keys(unset).length > 0 && { $unset: unset }) },
        { returnDocument: 'after' },
      );
      if (!updated) throw new ApiError(404, 'not_found', 'No existe esa reserva');
      return toReservation(updated);
    },
  );

  /** Only pending or cancelled reservations are deleted; the rest are cancelled instead. */
  app.delete(
    '/restaurant/reservations/:id',
    { schema: { params: IdParams } },
    async (request, reply) => {
      const doc = await findReservation(request.params.id);
      const deleted = await c.reservations.deleteOne({
        _id: doc._id,
        status: { $in: ['pending', 'cancelled'] },
      });
      if (deleted.deletedCount === 0) {
        throw new ApiError(
          409,
          'cannot_delete',
          'Solo se borran reservas pendientes o canceladas: cancélala en lugar de borrarla',
        );
      }
      return reply.status(204).send();
    },
  );

  /**
   * A status change along the allowed transitions (see `RESERVATION_TRANSITIONS`), or `undo`: back
   * to the state before the last change, if that change was made today. The write is conditional
   * on the status read, so two people changing it at once cannot both win.
   */
  app.post(
    '/restaurant/reservations/:id/status',
    {
      schema: {
        params: IdParams,
        body: ReservationStatusChangeSchema,
        response: { 200: ReservationStatusResultSchema },
      },
    },
    async (request) => {
      const doc = await findReservation(request.params.id);
      const now = new Date();
      const wanted = request.body.status;
      let warning: string | undefined;
      let update: { $set: Partial<ReservationDoc>; $unset?: Record<string, ''> };
      if (wanted === 'undo') {
        const sameDay =
          doc.statusChangedAt &&
          todayIn(DEFAULT_TIME_ZONE, doc.statusChangedAt) === todayIn(DEFAULT_TIME_ZONE, now);
        if (!doc.previousStatus || !sameDay) {
          throw new ApiError(409, 'cannot_undo', 'No hay ningún cambio de hoy que deshacer');
        }
        const unset: Record<string, ''> = { previousStatus: '', statusChangedAt: '' };
        if (doc.status === 'seated') unset.seatedAt = '';
        if (doc.status === 'finished') unset.finishedAt = '';
        const set: Partial<ReservationDoc> = { status: doc.previousStatus, updatedAt: now };
        // Back from cancelled or no-show: its tables may have been given to someone else since.
        // It comes back all the same, without them, so two parties never share a table.
        const reviving =
          isActive({ status: doc.previousStatus }) && !isActive(doc) && doc.tableIds.length > 0;
        if (reviving) {
          try {
            await checkTables({ ...doc, excludeId: doc._id, force: true });
          } catch (error) {
            if (!(error instanceof ApiError)) throw error;
            set.tableIds = [];
            set.locked = false;
            warning = `Vuelve sin mesa: ${error.message.charAt(0).toLowerCase()}${error.message.slice(1)}`;
          }
        }
        update = { $set: set, $unset: unset };
      } else {
        if (!canTransition(doc.status, wanted)) {
          throw new ApiError(
            409,
            'invalid_transition',
            `Una reserva ${RESERVATION_STATUS_LABELS[doc.status].toLowerCase()} no puede pasar a ${RESERVATION_STATUS_LABELS[wanted].toLowerCase()}`,
          );
        }
        update = {
          $set: {
            status: wanted,
            previousStatus: doc.status,
            statusChangedAt: now,
            updatedAt: now,
            ...(wanted === 'seated' && { seatedAt: now }),
            ...(wanted === 'finished' && { finishedAt: now }),
          },
        };
      }
      const updated = await c.reservations.findOneAndUpdate(
        { _id: doc._id, status: doc.status },
        update,
        { returnDocument: 'after' },
      );
      if (!updated) {
        throw new ApiError(
          409,
          'status_changed',
          'La reserva cambió mientras tanto: vuelve a cargarla',
        );
      }
      return { ...toReservation(updated), ...(warning && { warning }) };
    },
  );

  // ---------------------------------------------------------------------------------------
  // Planner

  /** "Is there room for 6 at 21:30?" (see `checkAvailability`). */
  app.get(
    '/restaurant/availability',
    { schema: { querystring: AvailabilityQuerySchema, response: { 200: AvailabilitySchema } } },
    async (request) => {
      const q = request.query;
      const settings = await loadSettings();
      const plan = await loadPlan(q.planId);
      const service = serviceAt(settings.services, q.time);
      const reservations = service
        ? (await serviceReservations(q.date, service.id))
            .filter((r) => !q.excludeId || r._id.toHexString() !== q.excludeId)
            .map(toPlanner)
        : [];
      return checkAvailability(planData(plan), settings, reservations, {
        time: q.time,
        partySize: q.partySize,
        ...(q.durationMinutes !== undefined && { durationMinutes: q.durationMinutes }),
        needs: { accessible: q.accessible ?? false, vip: false },
      });
    },
  );

  /**
   * The proposed assignment of a service. With `apply` it writes each proposal to the reservations
   * not locked, one by one and only if the reservation did not change since it was read; the ones
   * that did are reported as skipped.
   */
  app.post(
    '/restaurant/assign',
    { schema: { body: AssignInputSchema, response: { 200: AssignResponseSchema } } },
    async (request) => {
      const { date, serviceId, planId, apply, timeBudgetMs } = request.body;
      const settings = await loadSettings();
      const service = serviceById(settings, serviceId);
      const plan = await loadPlan(planId);
      const docs = await serviceReservations(date, service.id);
      const result = assignTables(planData(plan), settings, docs.map(toPlanner), {
        service,
        ...(timeBudgetMs !== undefined && { timeBudgetMs }),
      });
      if (!apply) return result;

      const proposal = new Map<string, string[]>();
      for (const a of result.assignments) if (!a.fixed) proposal.set(a.reservationId, a.tableIds);
      for (const u of result.unseated) proposal.set(u.reservationId, []);
      const applied: string[] = [];
      const skipped: { reservationId: string; reason: string }[] = [];
      for (const doc of docs) {
        const id = doc._id.toHexString();
        const tableIds = proposal.get(id);
        if (!tableIds) continue;
        if (tableSetKey(tableIds) === tableSetKey(doc.tableIds)) continue;
        // Locked means tables are only given by hand: a locked reservation without tables gets a
        // proposal (it is planned like any other) that is never written; say so.
        if (doc.locked) {
          if (tableIds.length > 0) {
            skipped.push({
              reservationId: id,
              reason: 'Bloqueada sin mesa: asígnale la mesa a mano o desbloquéala',
            });
          }
          continue;
        }
        const written = await c.reservations.updateOne(
          {
            _id: doc._id,
            updatedAt: doc.updatedAt,
            locked: false,
            status: { $in: [...ACTIVE_RESERVATION_STATUSES] },
          },
          { $set: { tableIds, updatedAt: new Date() } },
        );
        if (written.modifiedCount === 1) applied.push(id);
        else skipped.push({ reservationId: id, reason: 'Cambió mientras tanto' });
      }
      return { ...result, applied, skipped };
    },
  );

  /** How to arrange the room for a service (see `suggestLayout`); nothing is saved. */
  app.post(
    '/restaurant/layout-suggestion',
    { schema: { body: LayoutSuggestionInputSchema, response: { 200: LayoutSuggestionSchema } } },
    async (request) => {
      const { date, serviceId, planId } = request.body;
      const settings = await loadSettings();
      const service = serviceById(settings, serviceId);
      const plan = await loadPlan(planId);
      const reservations = (await serviceReservations(date, service.id)).map(toPlanner);
      const suggestion = suggestLayout(planData(plan), settings, reservations, { service });
      return { ...suggestion, plan: { ...toPlan(plan), ...suggestion.plan } };
    },
  );
};
