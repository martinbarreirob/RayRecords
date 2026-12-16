import type { PlanData, RestaurantService, RestaurantSettings } from '../schemas/restaurant';
import { ALTERNATIVE_OFFSETS, assignTables, isActive, type PlannerReservation } from './assign';
import { planModel } from './combos';
import { fromMinutes, serviceAt, toMinutes, turnMinutesFor } from './time';

/**
 * "Is there room for 6 at 21:30?": runs the assignment with the service's reservations plus the
 * one asked about. It fits when the planner seats it without leaving anyone else, who had a table,
 * without one (seating it must not bump an existing booking). When it does not fit, the nearest
 * times of the same service (±15, 30, 45 and 60 minutes) that do are offered.
 */

export interface AvailabilityRequest {
  time: string;
  partySize: number;
  durationMinutes?: number;
  needs?: { accessible: boolean; vip: boolean };
  zoneId?: string | null;
}

export interface AvailabilityResult {
  fits: boolean;
  serviceId: string | null;
  durationMinutes: number;
  tableIds: string[];
  reason: string;
  alternatives: string[];
}

/** Id of the reservation being asked about, inside the planner. */
const PROBE_ID = '~probe';

/** Each check runs the planner with this budget, so the whole answer stays well under a second. */
const CHECK_BUDGET_MS = 60;

export function checkAvailability(
  plan: PlanData,
  settings: RestaurantSettings,
  reservations: readonly PlannerReservation[],
  request: AvailabilityRequest,
  options: { budgetMs?: number; clock?: () => number } = {},
): AvailabilityResult {
  const durationMinutes = request.durationMinutes ?? turnMinutesFor(settings, request.partySize);
  const service = serviceAt(settings.services, request.time);
  const base = { serviceId: service?.id ?? null, durationMinutes };
  if (!service) {
    return {
      ...base,
      fits: false,
      tableIds: [],
      reason: `A las ${request.time} no hay servicio`,
      alternatives: [],
    };
  }
  const active = reservations.filter(isActive);
  const model = planModel(plan, settings);
  const budget = options.budgetMs ?? CHECK_BUDGET_MS;
  const run = (list: readonly PlannerReservation[]) =>
    assignTables(plan, settings, list, {
      timeBudgetMs: budget,
      model,
      service,
      ...(options.clock && { clock: options.clock }),
    });

  const baseline = run(active);
  const seatedBefore = new Set(baseline.assignments.map((a) => a.reservationId));

  const check = (time: string): { fits: boolean; tableIds: string[]; reason: string } => {
    const pacing = pacingProblem(service, active, time, request.partySize);
    if (pacing) return { fits: false, tableIds: [], reason: pacing };
    const probe: PlannerReservation = {
      id: PROBE_ID,
      time,
      partySize: request.partySize,
      durationMinutes,
      status: 'confirmed',
      tableIds: [],
      locked: false,
      needs: request.needs ?? { accessible: false, vip: false },
      zoneId: request.zoneId ?? null,
    };
    const result = run([...active, probe]);
    const mine = result.assignments.find((a) => a.reservationId === PROBE_ID);
    const bumped = result.unseated.some((u) => seatedBefore.has(u.reservationId));
    if (mine && !bumped) return { fits: true, tableIds: mine.tableIds, reason: mine.reason };
    const reason =
      result.unseated.find((u) => u.reservationId === PROBE_ID)?.reason ??
      `No cabe a las ${time} sin mover otra reserva`;
    return { fits: false, tableIds: [], reason };
  };

  const asked = check(request.time);
  if (asked.fits) return { ...base, ...asked, alternatives: [] };
  const alternatives: string[] = [];
  const start = toMinutes(request.time);
  for (const delta of ALTERNATIVE_OFFSETS) {
    const t = start + delta;
    if (t < toMinutes(service.start) || t > toMinutes(service.lastSeating)) continue;
    if (check(fromMinutes(t)).fits) alternatives.push(fromMinutes(t));
  }
  return { ...base, fits: false, tableIds: [], reason: asked.reason, alternatives };
}

/**
 * Pacing: the covers that may start in one slot of the service (`maxCoversPerSlot`), so the
 * kitchen does not get every table at once. `null` when it is fine.
 */
export function pacingProblem(
  service: Pick<RestaurantService, 'start' | 'slotMinutes' | 'maxCoversPerSlot'>,
  reservations: readonly Pick<PlannerReservation, 'time' | 'partySize' | 'status'>[],
  time: string,
  partySize: number,
): string | null {
  if (!service.maxCoversPerSlot) return null;
  const slotOf = (t: string) =>
    Math.floor((toMinutes(t) - toMinutes(service.start)) / service.slotMinutes);
  const slot = slotOf(time);
  const covers = reservations
    .filter((r) => isActive(r) && slotOf(r.time) === slot)
    .reduce((sum, r) => sum + r.partySize, 0);
  if (covers + partySize <= service.maxCoversPerSlot) return null;
  return `A las ${time} ya entran ${covers} comensales (máximo ${service.maxCoversPerSlot} por turno)`;
}
