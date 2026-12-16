import { DEFAULT_RESTAURANT_SETTINGS } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../test/harness';

const h = await createHarness();

const square = (id: string, label: string, x: number, y: number) => ({
  id,
  label,
  shape: 'square',
  widthM: 0.8,
  depthM: 0.8,
  x,
  y,
  seats: 4,
});
const six = (id: string, label: string, x: number, y: number) => ({
  id,
  label,
  shape: 'rect',
  widthM: 1.6,
  depthM: 0.8,
  x,
  y,
  seats: 6,
  minCovers: 3,
});

/**
 * A 10 × 8 m room: 1 and 2 pushed together (a combination for 4 to 6), a 4-top (5) and two 6-tops,
 * 3 and 4, apart: a party of 10 fits only once one of them is moved against the other.
 */
const ROOM = {
  name: 'Sala',
  widthM: 10,
  depthM: 8,
  tables: [
    square('a', '1', 2, 2),
    square('b', '2', 2.8, 2),
    six('c', '3', 6, 5),
    six('d', '4', 6, 2),
    square('e', '5', 2, 5.5),
  ],
};

const reservationBody = (
  date: string,
  time: string,
  partySize: number,
  extra: Record<string, unknown> = {},
) => ({
  date,
  time,
  partySize,
  name: `Grupo de ${partySize}`,
  ...extra,
});

describe.skipIf(!h)('restaurant (integration)', () => {
  const harness = h ?? ({} as Harness);
  const { call } = harness;

  afterAll(async () => {
    await h?.close();
  });

  describe('access', () => {
    it('needs the restaurant service (management alone is not enough)', async () => {
      const user = await harness.createUser('camarero', undefined, {
        services: ['personal', 'management'],
      });
      expect((await user.call('GET', '/restaurant/plans')).status).toBe(403);
      expect((await user.call('GET', '/restaurant/settings')).status).toBe(403);
      expect(
        (await user.call('POST', '/restaurant/assign', { date: '2030-01-01', serviceId: 'cena' }))
          .status,
      ).toBe(403);
    });
  });

  describe('before any plan', () => {
    it('the planner asks for a plan first', async () => {
      const assign = await call('POST', '/restaurant/assign', {
        date: '2030-01-01',
        serviceId: 'cena',
      });
      expect(assign.status).toBe(404);
      expect(assign.body.error.code).toBe('no_plan');
      const availability = await call(
        'GET',
        '/restaurant/availability?date=2030-01-01&time=21:00&partySize=2',
      );
      expect(availability.body.error.code).toBe('no_plan');
    });
  });

  describe('settings', () => {
    it('start with the defaults and keep what is saved', async () => {
      expect((await call('GET', '/restaurant/settings')).body).toEqual(DEFAULT_RESTAURANT_SETTINGS);
      const saved = await call('PUT', '/restaurant/settings', { bufferMinutes: 10 });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual({ ...DEFAULT_RESTAURANT_SETTINGS, bufferMinutes: 10 });
      expect((await call('GET', '/restaurant/settings')).body.bufferMinutes).toBe(10);
      // Back to the defaults for the rest of the suite.
      expect((await call('PUT', '/restaurant/settings', {})).body).toEqual(
        DEFAULT_RESTAURANT_SETTINGS,
      );
    });

    it('refuse overlapping services and bad values', async () => {
      const overlapping = await call('PUT', '/restaurant/settings', {
        services: [
          { id: 'a', name: 'A', start: '13:00', end: '17:00', lastSeating: '16:00' },
          { id: 'b', name: 'B', start: '16:30', end: '23:00', lastSeating: '22:00' },
        ],
      });
      expect(overlapping.status).toBe(400);
      expect(overlapping.body.error.code).toBe('invalid_services');
      expect(overlapping.body.error.details).toEqual([
        { path: 'services.1.start', message: 'Se solapa con A' },
      ]);
      const bad = await call('PUT', '/restaurant/settings', { aisleMinM: -1 });
      expect(bad.body.error.code).toBe('validation_error');
    });
  });

  describe('plans', () => {
    let first: string;
    let second: string;

    it('refuses a plan with hard errors, listing them', async () => {
      const overlapping = await call('POST', '/restaurant/plans', {
        ...ROOM,
        tables: [square('a', '1', 2, 2), square('b', '2', 2.4, 2)],
      });
      expect(overlapping.status).toBe(400);
      expect(overlapping.body.error.code).toBe('plan_invalid');
      expect(overlapping.body.error.details).toEqual([
        { path: 'a,b', message: 'Las mesas 1 y 2 se solapan' },
      ]);
      const repeated = await call('POST', '/restaurant/plans', {
        ...ROOM,
        tables: [square('a', '1', 2, 2), square('a', '2', 6, 2)],
      });
      expect(repeated.body.error.details).toContainEqual({
        path: 'tables.1.id',
        message: 'Id repetido',
      });
    });

    it('creates the first plan as the default, normalised', async () => {
      const res = await call('POST', '/restaurant/plans', {
        ...ROOM,
        tables: [
          ...ROOM.tables.slice(0, 3),
          { ...ROOM.tables[3]!, x: 6.004, rotation: 360 },
          ROOM.tables[4]!,
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Sala',
        isDefault: true,
        chairsInventory: 0,
        zones: [],
        combos: [],
      });
      expect(res.body.tables[3]).toMatchObject({
        x: 6,
        rotation: 0,
        maxCovers: 6,
        joinable: true,
        movable: true,
      });
      first = res.body.id;
    });

    it('a second plan is not the default until made so', async () => {
      const res = await call('POST', '/restaurant/plans', { ...ROOM, name: 'Verano' });
      expect(res.body.isDefault).toBe(false);
      second = res.body.id;
      const list = (await call('GET', '/restaurant/plans')).body;
      expect(list.map((p: { id: string }) => p.id)).toEqual([first, second]);

      const made = await call('POST', `/restaurant/plans/${second}/default`);
      expect(made.body.isDefault).toBe(true);
      expect((await call('GET', `/restaurant/plans/${first}`)).body.isDefault).toBe(false);
    });

    it('replaces a plan and checks it again', async () => {
      const res = await call('PUT', `/restaurant/plans/${second}`, { ...ROOM, name: 'Verano 2' });
      expect(res.body).toMatchObject({ name: 'Verano 2', isDefault: true });
      const bad = await call('PUT', `/restaurant/plans/${second}`, { ...ROOM, widthM: 3 });
      expect(bad.body.error.code).toBe('plan_invalid');
      const missing = await call('PUT', '/restaurant/plans/000000000000000000000000', ROOM);
      expect(missing.status).toBe(404);
    });

    it('deleting the default makes the oldest the default, and the last one stays', async () => {
      expect((await call('DELETE', `/restaurant/plans/${second}`)).status).toBe(204);
      expect((await call('GET', `/restaurant/plans/${first}`)).body.isDefault).toBe(true);
      const last = await call('DELETE', `/restaurant/plans/${first}`);
      expect(last.status).toBe(409);
      expect(last.body.error.code).toBe('last_plan');
      expect((await call('GET', `/restaurant/plans/${second}`)).status).toBe(404);
    });
  });

  describe('reservations', () => {
    const day = '2030-02-14';
    let locked: string;

    it('takes its service from the time and its duration from the turn times', async () => {
      const res = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '21:00', 4, { phone: '600 000 000' }),
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        serviceId: 'cena',
        durationMinutes: 105,
        status: 'confirmed',
        source: 'phone',
        tableIds: [],
        locked: false,
        needs: { accessible: false, highChair: false, vip: false },
      });
      expect((await call('GET', `/restaurant/reservations/${res.body.id}`)).body).toEqual(res.body);
    });

    it('outside every service only when forced', async () => {
      const refused = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '19:00', 2),
      );
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('outside_service');
      const forced = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '19:00', 2, { force: true }),
      );
      expect(forced.status).toBe(201);
      // The nearest service: dinner starts at 20:00, lunch ended at 16:30.
      expect(forced.body.serviceId).toBe('cena');
    });

    it('tables given by hand lock it, and are checked', async () => {
      const res = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '21:00', 6, { tableIds: ['c'] }),
      );
      expect(res.body).toMatchObject({ tableIds: ['c'], locked: true });
      locked = res.body.id;

      const unknown = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '21:00', 2, { tableIds: ['zz'] }),
      );
      expect(unknown.status).toBe(400);
      expect(unknown.body.error.code).toBe('unknown_table');

      const small = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '13:30', 8, { tableIds: ['a'] }),
      );
      expect(small.status).toBe(409);
      expect(small.body.error).toMatchObject({
        code: 'capacity_mismatch',
        message: 'La mesa 1 es para 1 a 3 comensales y la reserva es de 8',
      });
      const forced = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '13:30', 8, { tableIds: ['a'], force: true }),
      );
      expect(forced.status).toBe(201);

      const combination = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '14:00', 5, { tableIds: ['b', 'a'] }),
      );
      // 1+2 joined is for 4 to 6, but table 1 is taken at 13:30 by the forced 8.
      expect(combination.status).toBe(409);
      expect(combination.body.error.code).toBe('table_busy');
    });

    it('two parties never share a table, forced or not, and the answer names the other', async () => {
      for (const force of [false, true]) {
        const res = await call(
          'POST',
          '/restaurant/reservations',
          reservationBody(day, '22:00', 4, { tableIds: ['c'], force }),
        );
        expect(res.status).toBe(409);
        expect(res.body.error).toEqual({
          code: 'table_busy',
          message: 'La mesa 3 está ocupada por Grupo de 6 (21:00, 6)',
          conflict: {
            reservationId: locked,
            name: 'Grupo de 6',
            time: '21:00',
            partySize: 6,
            tableIds: ['c'],
          },
        });
      }
      // After the stay and the buffer (21:00 + 120 + 15) the table is free again.
      const later = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '23:15', 4, { tableIds: ['c'], force: true }),
      );
      expect(later.status).toBe(201);
    });

    it('lists by day and service and searches by name or phone', async () => {
      const all = (await call('GET', `/restaurant/reservations?date=${day}`)).body;
      expect(all.length).toBe(5);
      expect(all.map((r: { time: string }) => r.time)).toEqual(
        [...all.map((r: { time: string }) => r.time)].sort(),
      );
      const lunch = (await call('GET', `/restaurant/reservations?date=${day}&serviceId=comida`))
        .body;
      expect(lunch).toHaveLength(1);
      const found = (await call('GET', '/restaurant/reservations?q=600 000')).body;
      expect(found).toHaveLength(1);
      expect((await call('GET', '/restaurant/reservations?q=(')).status).toBe(200);
    });

    it('a change moving a locked reservation onto a busy table is refused', async () => {
      const other = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '20:00', 6, { tableIds: ['d'] }),
      );
      const moved = await call('PATCH', `/restaurant/reservations/${other.body.id}`, {
        tableIds: ['c'],
      });
      expect(moved.status).toBe(409);
      expect(moved.body.error.code).toBe('table_busy');
    });

    it('a planner-assigned reservation that moves onto a busy time loses its table', async () => {
      const day2 = '2030-02-15';
      const held = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day2, '21:00', 3, { tableIds: ['a'] }),
      );
      expect(held.status).toBe(201);
      const free = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day2, '13:00', 3, { tableIds: ['a'], locked: false }),
      );
      expect(free.body).toMatchObject({ tableIds: ['a'], locked: false });
      const moved = await call('PATCH', `/restaurant/reservations/${free.body.id}`, {
        time: '21:30',
      });
      expect(moved.status).toBe(200);
      expect(moved.body).toMatchObject({ time: '21:30', serviceId: 'cena', tableIds: [] });
      // A locked one keeps the conflict instead.
      const lockedMove = await call('PATCH', `/restaurant/reservations/${held.body.id}`, {
        time: '13:00',
      });
      expect(lockedMove.status).toBe(200);
      expect(lockedMove.body).toMatchObject({ serviceId: 'comida', tableIds: ['a'] });
    });

    it('the duration follows the turn times when the party changes, unless set by hand', async () => {
      const res = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody('2030-02-16', '21:00', 2),
      );
      expect(res.body.durationMinutes).toBe(90);
      const bigger = await call('PATCH', `/restaurant/reservations/${res.body.id}`, {
        partySize: 6,
        notes: 'Cumpleaños',
      });
      expect(bigger.body).toMatchObject({
        partySize: 6,
        durationMinutes: 120,
        notes: 'Cumpleaños',
      });
      const byHand = await call('PATCH', `/restaurant/reservations/${res.body.id}`, {
        durationMinutes: 60,
        notes: '',
      });
      expect(byHand.body.durationMinutes).toBe(60);
      expect(byHand.body.notes).toBeUndefined();
      const again = await call('PATCH', `/restaurant/reservations/${res.body.id}`, {
        partySize: 2,
      });
      expect(again.body.durationMinutes).toBe(60);
    });

    it('moves along the allowed states, and undoes the last change of today', async () => {
      const res = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody('2030-02-17', '21:00', 2),
      );
      const id = res.body.id;
      const seated = await call('POST', `/restaurant/reservations/${id}/status`, {
        status: 'seated',
      });
      expect(seated.body).toMatchObject({ status: 'seated', previousStatus: 'confirmed' });
      expect(seated.body.seatedAt).toBeDefined();
      // The web offers «Deshacer» only the day of the change: it needs to know when that was.
      expect(Date.now() - Date.parse(seated.body.statusChangedAt)).toBeLessThan(60_000);

      const back = await call('POST', `/restaurant/reservations/${id}/status`, {
        status: 'pending',
      });
      expect(back.status).toBe(409);
      expect(back.body.error).toMatchObject({
        code: 'invalid_transition',
        message: 'Una reserva sentada no puede pasar a pendiente',
      });

      const undone = await call('POST', `/restaurant/reservations/${id}/status`, {
        status: 'undo',
      });
      expect(undone.body.status).toBe('confirmed');
      expect(undone.body.previousStatus).toBeUndefined();
      expect(undone.body.seatedAt).toBeUndefined();
      expect(undone.body.statusChangedAt).toBeUndefined();
      const twice = await call('POST', `/restaurant/reservations/${id}/status`, { status: 'undo' });
      expect(twice.body.error.code).toBe('cannot_undo');
    });

    it('undoing a cancellation brings it back without its table when someone took it', async () => {
      const day = '2030-02-18';
      const first = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '21:00', 3, { tableIds: ['a'] }),
      );
      await call('POST', `/restaurant/reservations/${first.body.id}/status`, {
        status: 'cancelled',
      });
      const second = await call('POST', '/restaurant/reservations', {
        ...reservationBody(day, '21:30', 3, { tableIds: ['a'] }),
        name: 'Luis',
      });
      expect(second.status).toBe(201);

      const undone = await call('POST', `/restaurant/reservations/${first.body.id}/status`, {
        status: 'undo',
      });
      expect(undone.status).toBe(200);
      expect(undone.body).toMatchObject({
        status: 'confirmed',
        tableIds: [],
        locked: false,
        warning: 'Vuelve sin mesa: la mesa 1 está ocupada por Luis (21:30, 3)',
      });
      expect(
        (await call('GET', `/restaurant/reservations/${first.body.id}`)).body.warning,
      ).toBeUndefined();

      // With the table still free it keeps it, and no warning.
      const third = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(day, '13:00', 3, { tableIds: ['b'] }),
      );
      await call('POST', `/restaurant/reservations/${third.body.id}/status`, { status: 'no_show' });
      const back = await call('POST', `/restaurant/reservations/${third.body.id}/status`, {
        status: 'undo',
      });
      expect(back.body).toMatchObject({ status: 'confirmed', tableIds: ['b'], locked: true });
      expect(back.body.warning).toBeUndefined();
    });

    it('deletes only pending or cancelled reservations', async () => {
      const res = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody('2030-02-17', '13:00', 2),
      );
      const refused = await call('DELETE', `/restaurant/reservations/${res.body.id}`);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('cannot_delete');
      await call('POST', `/restaurant/reservations/${res.body.id}/status`, { status: 'cancelled' });
      expect((await call('DELETE', `/restaurant/reservations/${res.body.id}`)).status).toBe(204);
      expect((await call('GET', `/restaurant/reservations/${res.body.id}`)).status).toBe(404);
    });
  });

  describe('planner', () => {
    const day = '2030-03-20';
    const ids: Record<string, string> = {};

    it('answers whether a party fits', async () => {
      const two = await call('GET', `/restaurant/availability?date=${day}&time=21:00&partySize=2`);
      expect(two.status).toBe(200);
      expect(two.body).toMatchObject({ fits: true, serviceId: 'cena', durationMinutes: 90 });
      const ten = await call('GET', `/restaurant/availability?date=${day}&time=21:00&partySize=10`);
      expect(ten.body).toMatchObject({
        fits: false,
        reason: 'No cabe: ninguna mesa ni junta admite 10',
      });
      const closed = await call(
        'GET',
        `/restaurant/availability?date=${day}&time=17:00&partySize=2`,
      );
      expect(closed.body).toMatchObject({ fits: false, serviceId: null });
      const accessible = await call(
        'GET',
        `/restaurant/availability?date=${day}&time=21:00&partySize=2&accessible=true`,
      );
      expect(accessible.body).toMatchObject({
        fits: false,
        reason: 'No hay mesa accesible para 2',
      });
    });

    it('proposes the tables of a service without writing them', async () => {
      for (const [key, party, extra] of [
        ['ten', 10, {}],
        ['four', 4, {}],
        ['three', 3, { tableIds: ['e'] }],
        ['cancelled', 2, {}],
      ] as const) {
        const res = await call(
          'POST',
          '/restaurant/reservations',
          reservationBody(day, '21:00', party, extra),
        );
        ids[key] = res.body.id;
      }
      await call('POST', `/restaurant/reservations/${ids.cancelled}/status`, {
        status: 'cancelled',
      });

      const res = await call('POST', '/restaurant/assign', { date: day, serviceId: 'cena' });
      expect(res.status).toBe(200);
      expect(res.body.applied).toBeUndefined();
      const byId = new Map(
        res.body.assignments.map((a: { reservationId: string }) => [a.reservationId, a]),
      );
      expect(byId.get(ids.three)).toMatchObject({
        tableIds: ['e'],
        fixed: true,
        reason: 'Asignada a mano',
      });
      // A 6-top for the 4 (two seats left) beats joining 1+2 (as many left, plus the join).
      expect(byId.get(ids.four)).toMatchObject({
        tableIds: ['c'],
        fixed: false,
        reason: 'Mesa 3: 2 sillas libres',
      });
      expect(res.body.unseated).toEqual([
        {
          reservationId: ids.ten,
          reason: 'No cabe: ninguna mesa ni junta admite 10',
          alternatives: [],
        },
      ]);
      expect(res.body.joinsToPrepare).toEqual([]);
      expect(res.body.stats).toMatchObject({ coversSeated: 7, coversTotal: 17 });
      expect((await call('GET', `/restaurant/reservations/${ids.four}`)).body.tableIds).toEqual([]);
    });

    it('writes the proposal to the reservations not locked when applied', async () => {
      const res = await call('POST', '/restaurant/assign', {
        date: day,
        serviceId: 'cena',
        apply: true,
      });
      expect(res.body.applied).toEqual([ids.four]);
      expect(res.body.skipped).toEqual([]);
      expect((await call('GET', `/restaurant/reservations/${ids.four}`)).body).toMatchObject({
        tableIds: ['c'],
        locked: false,
      });
      // Nothing left to write the second time.
      const again = await call('POST', '/restaurant/assign', {
        date: day,
        serviceId: 'cena',
        apply: true,
      });
      expect(again.body.applied).toEqual([]);
    });

    it('reports a locked reservation without tables as skipped instead of writing it', async () => {
      const other = '2030-03-21';
      const locked = await call(
        'POST',
        '/restaurant/reservations',
        reservationBody(other, '21:00', 4, { locked: true }),
      );
      expect(locked.body).toMatchObject({ tableIds: [], locked: true });
      const res = await call('POST', '/restaurant/assign', {
        date: other,
        serviceId: 'cena',
        apply: true,
      });
      expect(
        res.body.assignments.find(
          (a: { reservationId: string }) => a.reservationId === locked.body.id,
        ),
      ).toBeDefined();
      expect(res.body.applied).toEqual([]);
      expect(res.body.skipped).toEqual([
        {
          reservationId: locked.body.id,
          reason: 'Bloqueada sin mesa: asígnale la mesa a mano o desbloquéala',
        },
      ]);
      expect(
        (await call('GET', `/restaurant/reservations/${locked.body.id}`)).body.tableIds,
      ).toEqual([]);
    });

    it('refuses an unknown service', async () => {
      const res = await call('POST', '/restaurant/assign', { date: day, serviceId: 'desayuno' });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('unknown_service');
    });

    it('suggests a join for the party of 10, without saving it', async () => {
      const res = await call('POST', '/restaurant/layout-suggestion', {
        date: day,
        serviceId: 'cena',
      });
      expect(res.status).toBe(200);
      expect(res.body.moves).toHaveLength(1);
      expect(res.body.moves[0]).toMatchObject({ kind: 'join' });
      // 4 against 2 (making 1+2+4) or 3 against 4 cost the same in the end: either one joins
      // 1+2 for the 4 or gives it the free 6-top.
      expect(res.body.moves[0].reason).toMatch(
        /^Junta la \d a la \d \(lado (norte|sur|este|oeste)\) para la reserva de 10 a las 21:00$/,
      );
      expect(res.body.assignment.unseated).toEqual([]);
      expect(res.body.before.coversSeated).toBe(7);
      expect(res.body.after.coversSeated).toBe(17);
      expect(res.body.plan).toMatchObject({ name: 'Sala', isDefault: true });
      const saved = (await call('GET', '/restaurant/plans')).body[0];
      expect(saved.tables.find((t: { id: string }) => t.id === 'c')).toMatchObject({ x: 6, y: 5 });
      expect(saved.tables.find((t: { id: string }) => t.id === 'd')).toMatchObject({ x: 6, y: 2 });
    });

    it('saves the suggested layout as a new plan', async () => {
      const plans = (await call('GET', '/restaurant/plans')).body;
      const copy = await call('POST', `/restaurant/plans/${plans[0].id}/duplicate`, {
        name: 'Esta noche',
        fromSuggestion: { date: day, serviceId: 'cena' },
      });
      expect(copy.status).toBe(201);
      expect(copy.body).toMatchObject({ name: 'Esta noche', isDefault: false });
      expect(copy.body.tables).not.toEqual(plans[0].tables);

      const plain = await call('POST', `/restaurant/plans/${plans[0].id}/duplicate`, {
        name: 'Copia',
      });
      expect(plain.body.tables).toEqual(plans[0].tables);
      const assigned = await call('POST', '/restaurant/assign', {
        date: day,
        serviceId: 'cena',
        planId: copy.body.id,
      });
      expect(assigned.body.unseated).toEqual([]);
    });
  });
});
