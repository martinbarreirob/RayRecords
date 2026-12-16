import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness, type TestUser } from '../../test/harness';

/*
 * Adversarial integration checks of /api/restaurant: access, data isolation between users,
 * validation limits, transitions, table conflicts (including undo), apply semantics and the
 * default-plan and last-plan rules under concurrency.
 */

const h = await createHarness();

const square = (id: string, label: string, x: number, y: number, extra = {}) => ({
  id,
  label,
  shape: 'square',
  widthM: 0.8,
  depthM: 0.8,
  x,
  y,
  seats: 4,
  ...extra,
});

const ROOM = {
  name: 'Sala',
  widthM: 10,
  depthM: 8,
  tables: [square('a', '1', 2, 2), square('b', '2', 5, 2), square('c', '3', 8, 2)],
};

const body = (
  date: string,
  time: string,
  partySize: number,
  extra: Record<string, unknown> = {},
) => ({
  date,
  time,
  partySize,
  name: `Grupo ${partySize}`,
  ...extra,
});

describe.skipIf(!h)('restaurant (tester integration)', () => {
  const harness = h ?? ({} as Harness);
  const { call } = harness;
  let planId = '';

  beforeAll(async () => {
    const created = await call('POST', '/restaurant/plans', ROOM);
    expect(created.status).toBe(201);
    planId = created.body.id;
  });

  afterAll(async () => {
    await h?.close();
  });

  describe('access and isolation', () => {
    it('every endpoint answers 403 without the restaurant service', async () => {
      const user = await harness.createUser('sinrest', 'sinrest_', {
        services: ['personal', 'management'],
      });
      const id = '0123456789abcdef01234567';
      const routes: [Parameters<TestUser['call']>[0], string, unknown?][] = [
        ['GET', '/restaurant/plans'],
        ['POST', '/restaurant/plans', ROOM],
        ['GET', `/restaurant/plans/${id}`],
        ['PUT', `/restaurant/plans/${id}`, ROOM],
        ['DELETE', `/restaurant/plans/${id}`],
        ['POST', `/restaurant/plans/${id}/default`],
        ['POST', `/restaurant/plans/${id}/duplicate`, { name: 'x' }],
        ['GET', '/restaurant/settings'],
        ['PUT', '/restaurant/settings', {}],
        ['GET', '/restaurant/reservations'],
        ['GET', `/restaurant/reservations/${id}`],
        ['POST', '/restaurant/reservations', body('2030-01-01', '21:00', 2)],
        ['PATCH', `/restaurant/reservations/${id}`, { name: 'x' }],
        ['DELETE', `/restaurant/reservations/${id}`],
        ['POST', `/restaurant/reservations/${id}/status`, { status: 'confirmed' }],
        ['GET', '/restaurant/availability?date=2030-01-01&time=21:00&partySize=2'],
        ['POST', '/restaurant/assign', { date: '2030-01-01', serviceId: 'cena' }],
        ['POST', '/restaurant/layout-suggestion', { date: '2030-01-01', serviceId: 'cena' }],
      ];
      for (const [method, url, payload] of routes) {
        expect((await user.call(method, url, payload)).status, `${method} ${url}`).toBe(403);
      }
    });

    it("one user's plans, settings and reservations are invisible to another", async () => {
      const mine = await call('POST', '/restaurant/reservations', body('2030-03-01', '21:00', 2));
      await call('PUT', '/restaurant/settings', { bufferMinutes: 5 });
      const other = await harness.createUser('otro', 'otro_', { services: ['restaurant'] });
      expect((await other.call('GET', '/restaurant/plans')).body).toEqual([]);
      expect((await other.call('GET', `/restaurant/plans/${planId}`)).status).toBe(404);
      expect((await other.call('PUT', `/restaurant/plans/${planId}`, ROOM)).status).toBe(404);
      expect((await other.call('DELETE', `/restaurant/plans/${planId}`)).status).toBe(404);
      expect((await other.call('GET', '/restaurant/reservations')).body).toEqual([]);
      expect((await other.call('GET', `/restaurant/reservations/${mine.body.id}`)).status).toBe(
        404,
      );
      expect(
        (
          await other.call('POST', `/restaurant/reservations/${mine.body.id}/status`, {
            status: 'cancelled',
          })
        ).status,
      ).toBe(404);
      expect((await other.call('GET', '/restaurant/settings')).body.bufferMinutes).toBe(15);
      await call('PUT', '/restaurant/settings', {});
      await call('POST', `/restaurant/reservations/${mine.body.id}/status`, {
        status: 'cancelled',
      });
    });
  });

  describe('validation limits', () => {
    const plan = (patch: Record<string, unknown>) => ({ ...ROOM, ...patch });
    const cases: [string, unknown][] = [
      ['room 2.99 m', plan({ widthM: 2.99 })],
      ['room 100.01 m', plan({ depthM: 100.01 })],
      ['chairs 2001', plan({ chairsInventory: 2001 })],
      ['21 seats', plan({ tables: [square('a', '1', 2, 2, { seats: 21 })] })],
      ['label of 9', plan({ tables: [square('a', '123456789', 2, 2)] })],
      ['repeated table id', plan({ tables: [square('a', '1', 2, 2), square('a', '2', 5, 2)] })],
      ['repeated label (case)', plan({ tables: [square('a', 'A', 2, 2), square('b', 'a', 5, 2)] })],
      ['min > max', plan({ tables: [square('a', '1', 2, 2, { minCovers: 4, maxCovers: 2 })] })],
      [
        'combo of 5',
        plan({
          combos: [{ id: 'k', tableIds: ['a', 'b', 'c', 'd', 'e'], minCovers: 1, maxCovers: 9 }],
        }),
      ],
      [
        'combo repeating a table',
        plan({ combos: [{ id: 'k', tableIds: ['a', 'a'], minCovers: 1, maxCovers: 9 }] }),
      ],
      ['priority 10', plan({ tables: [square('a', '1', 2, 2, { priority: 10 })] })],
      [
        'bad zone colour',
        plan({ zones: [{ id: 'z', name: 'Z', color: 'red', rect: { x: 0, y: 0, w: 1, h: 1 } }] }),
      ],
      ['table outside', plan({ tables: [square('a', '1', 9.9, 2)] })],
    ];
    for (const [name, payload] of cases) {
      it(`plan: ${name} → 400`, async () => {
        expect((await call('POST', '/restaurant/plans', payload)).status).toBe(400);
      });
    }

    const reservationCases: [string, unknown][] = [
      ['party 0', body('2030-01-02', '21:00', 0)],
      ['party 61', body('2030-01-02', '21:00', 61)],
      ['duration 14', body('2030-01-02', '21:00', 2, { durationMinutes: 14 })],
      ['duration 601', body('2030-01-02', '21:00', 2, { durationMinutes: 601 })],
      ['time 24:00', body('2030-01-02', '24:00', 2)],
      ['date 2030-02-30', body('2030-02-30', '21:00', 2)],
      ['five tables', body('2030-01-02', '21:00', 2, { tableIds: ['a', 'b', 'c', 'd', 'e'] })],
      ['repeated table', body('2030-01-02', '21:00', 2, { tableIds: ['a', 'a'] })],
      ['empty name', body('2030-01-02', '21:00', 2, { name: '  ' })],
      ['status finished on create', body('2030-01-02', '21:00', 2, { status: 'finished' })],
    ];
    for (const [name, payload] of reservationCases) {
      it(`reservation: ${name} → 400`, async () => {
        expect((await call('POST', '/restaurant/reservations', payload)).status).toBe(400);
      });
    }

    it('a bad id answers 400, an unknown one 404', async () => {
      expect((await call('GET', '/restaurant/reservations/nope')).status).toBe(400);
      expect((await call('GET', '/restaurant/reservations/0123456789abcdef01234567')).status).toBe(
        404,
      );
    });

    it('a search with regex characters does not break', async () => {
      expect((await call('GET', '/restaurant/reservations?q=(%5B*')).status).toBe(200);
    });

    it('clearing the zone preference of a reservation with null works', async () => {
      const res = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-03', '21:00', 2, { zoneId: 'z1' }),
      );
      const cleared = await call('PATCH', `/restaurant/reservations/${res.body.id}`, {
        zoneId: null,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body.zoneId).toBeUndefined();
    });
  });

  describe('transitions', () => {
    it('every invalid transition is 409, valid ones pass', async () => {
      const all = ['pending', 'confirmed', 'seated', 'finished', 'no_show', 'cancelled'];
      const valid: Record<string, string[]> = {
        pending: ['confirmed', 'cancelled', 'no_show'],
        confirmed: ['seated', 'cancelled', 'no_show'],
        seated: ['finished'],
      };
      for (const from of ['pending', 'confirmed', 'seated']) {
        for (const to of all) {
          const res = await call(
            'POST',
            '/restaurant/reservations',
            body('2030-01-04', '13:00', 2, { status: from }),
          );
          const change = await call('POST', `/restaurant/reservations/${res.body.id}/status`, {
            status: to,
          });
          expect(change.status, `${from} → ${to}`).toBe(
            (valid[from] ?? []).includes(to) ? 200 : 409,
          );
        }
      }
    });

    it('undo with no change before is refused', async () => {
      const res = await call('POST', '/restaurant/reservations', body('2030-01-04', '13:30', 2));
      const undo = await call('POST', `/restaurant/reservations/${res.body.id}/status`, {
        status: 'undo',
      });
      expect(undo.status).toBe(409);
    });

    it('undoing a cancellation never puts two parties on one table', async () => {
      const first = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-05', '21:00', 4, { tableIds: ['a'] }),
      );
      await call('POST', `/restaurant/reservations/${first.body.id}/status`, {
        status: 'cancelled',
      });
      // The table is free again: someone else takes it.
      const second = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-05', '21:00', 4, { tableIds: ['a'] }),
      );
      expect(second.status).toBe(201);
      const undo = await call('POST', `/restaurant/reservations/${first.body.id}/status`, {
        status: 'undo',
      });
      // Either refused, or brought back without the table.
      if (undo.status === 200) expect(undo.body.tableIds).not.toContain('a');
      else expect(undo.status).toBe(409);
    });

    it('two concurrent status changes: only one wins', async () => {
      const res = await call('POST', '/restaurant/reservations', body('2030-01-06', '21:00', 2));
      const [x, y] = await Promise.all([
        call('POST', `/restaurant/reservations/${res.body.id}/status`, { status: 'seated' }),
        call('POST', `/restaurant/reservations/${res.body.id}/status`, { status: 'cancelled' }),
      ]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
    });
  });

  describe('table conflicts', () => {
    it('a stay ending exactly at the next start does not clash; one minute more does', async () => {
      // 20:00 + 90 + 15 buffer = 21:45.
      await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-07', '20:00', 2, { tableIds: ['b'], durationMinutes: 90 }),
      );
      const edge = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-07', '21:45', 2, { tableIds: ['b'] }),
      );
      expect(edge.status).toBe(201);
      const clash = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-07', '21:44', 2, { tableIds: ['b'], force: true, durationMinutes: 15 }),
      );
      expect(clash.status).toBe(409);
      expect(clash.body.error.code).toBe('table_busy');
    });

    it('an unknown table is 400, a party too large for the table is 409 unless forced', async () => {
      const unknown = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-08', '21:00', 2, { tableIds: ['zz'] }),
      );
      expect(unknown.status).toBe(400);
      const big = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-08', '21:00', 6, { tableIds: ['c'] }),
      );
      expect(big.status).toBe(409);
      expect(big.body.error.code).toBe('capacity_mismatch');
      const forced = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-08', '21:00', 6, { tableIds: ['c'], force: true }),
      );
      expect(forced.status).toBe(201);
    });

    it('the same table on another day or for a cancelled party is free', async () => {
      const a = await call(
        'POST',
        '/restaurant/reservations',
        body('2030-01-09', '21:00', 2, { tableIds: ['c'] }),
      );
      expect(
        (
          await call(
            'POST',
            '/restaurant/reservations',
            body('2030-01-10', '21:00', 2, { tableIds: ['c'] }),
          )
        ).status,
      ).toBe(201);
      await call('POST', `/restaurant/reservations/${a.body.id}/status`, { status: 'cancelled' });
      expect(
        (
          await call(
            'POST',
            '/restaurant/reservations',
            body('2030-01-09', '21:00', 2, { tableIds: ['c'] }),
          )
        ).status,
      ).toBe(201);
    });
  });

  describe('assign apply', () => {
    it('writes the free ones, keeps locked and seated; on a tie the party that already had the table keeps it', async () => {
      const day = '2030-01-11';
      const locked = await call(
        'POST',
        '/restaurant/reservations',
        body(day, '21:00', 4, { tableIds: ['a'] }),
      );
      const seated = await call(
        'POST',
        '/restaurant/reservations',
        body(day, '21:00', 4, { tableIds: ['b'], locked: false, status: 'seated' }),
      );
      const free = await call('POST', '/restaurant/reservations', body(day, '21:00', 4));
      const extra = await call(
        'POST',
        '/restaurant/reservations',
        body(day, '21:00', 4, { tableIds: ['c'], locked: false }),
      );
      const res = await call('POST', '/restaurant/assign', {
        date: day,
        serviceId: 'cena',
        apply: true,
      });
      expect(res.status).toBe(200);
      const tablesOf = async (id: string) =>
        (await call('GET', `/restaurant/reservations/${id}`)).body.tableIds;
      expect(await tablesOf(locked.body.id)).toEqual(['a']);
      expect(await tablesOf(seated.body.id)).toEqual(['b']);
      // Only c is left for the two free parties: one keeps it (it had it), the other has none.
      expect(await tablesOf(extra.body.id)).toEqual(['c']);
      expect(await tablesOf(free.body.id)).toEqual([]);
    });

    it('a locked reservation without tables is not reported as assigned when it cannot be written', async () => {
      const day = '2030-01-12';
      const locked = await call(
        'POST',
        '/restaurant/reservations',
        body(day, '21:00', 4, { locked: true }),
      );
      const res = await call('POST', '/restaurant/assign', {
        date: day,
        serviceId: 'cena',
        apply: true,
      });
      const proposed = res.body.assignments.find(
        (a: { reservationId: string }) => a.reservationId === locked.body.id,
      );
      const written = (await call('GET', `/restaurant/reservations/${locked.body.id}`)).body
        .tableIds;
      if (proposed && written.length === 0) {
        // The proposal is neither applied nor reported as skipped.
        expect([
          ...res.body.applied,
          ...res.body.skipped.map((s: { reservationId: string }) => s.reservationId),
        ]).toContain(locked.body.id);
      }
    });
  });

  describe('plans under concurrency', () => {
    it('switching the default at the same time leaves exactly one default', async () => {
      const ids: string[] = [planId];
      for (let i = 0; i < 3; i++) {
        ids.push((await call('POST', '/restaurant/plans', { ...ROOM, name: `P${i}` })).body.id);
      }
      for (let round = 0; round < 5; round++) {
        const results = await Promise.all(
          ids.map((id) => call('POST', `/restaurant/plans/${id}/default`)),
        );
        for (const r of results) expect(r.status).toBe(200);
        const plans = (await call('GET', '/restaurant/plans')).body as { isDefault: boolean }[];
        expect(plans.filter((p) => p.isDefault)).toHaveLength(1);
      }
    });

    it('deleting the last two plans at the same time never leaves none', async () => {
      const user = await harness.createUser('borrar', 'borrar_', { services: ['restaurant'] });
      for (let round = 0; round < 5; round++) {
        const a = (await user.call('POST', '/restaurant/plans', { ...ROOM, name: 'A' })).body.id;
        const b = (await user.call('POST', '/restaurant/plans', { ...ROOM, name: 'B' })).body.id;
        const existing = (
          (await user.call('GET', '/restaurant/plans')).body as { id: string }[]
        ).map((p) => p.id);
        // Keep only a and b.
        for (const id of existing)
          if (id !== a && id !== b) await user.call('DELETE', `/restaurant/plans/${id}`);
        await Promise.all([
          user.call('DELETE', `/restaurant/plans/${a}`),
          user.call('DELETE', `/restaurant/plans/${b}`),
        ]);
        const left = (await user.call('GET', '/restaurant/plans')).body as { isDefault: boolean }[];
        expect(left.length, `round ${round}`).toBeGreaterThanOrEqual(1);
        expect(left.filter((p) => p.isDefault)).toHaveLength(1);
      }
    });

    it('creating the first plans at the same time makes exactly one default', async () => {
      const user = await harness.createUser('primero', 'primero_', { services: ['restaurant'] });
      await Promise.all(
        [1, 2, 3, 4].map((i) => user.call('POST', '/restaurant/plans', { ...ROOM, name: `N${i}` })),
      );
      const plans = (await user.call('GET', '/restaurant/plans')).body as { isDefault: boolean }[];
      expect(plans).toHaveLength(4);
      expect(plans.filter((p) => p.isDefault)).toHaveLength(1);
    });
  });

  describe('planner endpoints', () => {
    it('availability excludes the reservation being changed and offers alternatives', async () => {
      const day = '2030-01-13';
      const ids = [];
      for (const t of ['a', 'b', 'c'])
        ids.push(
          (
            await call(
              'POST',
              '/restaurant/reservations',
              body(day, '21:00', 4, { tableIds: [t], durationMinutes: 15 }),
            )
          ).body.id,
        );
      const full = await call('GET', `/restaurant/availability?date=${day}&time=21:00&partySize=4`);
      expect(full.body.fits).toBe(false);
      // Busy until 21:30 (15 min + 15 buffer).
      expect(full.body.alternatives).toEqual(['21:30', '21:45', '22:00']);
      for (const t of full.body.alternatives) expect(t >= '20:00' && t <= '22:45').toBe(true);
      const excluded = await call(
        'GET',
        `/restaurant/availability?date=${day}&time=21:00&partySize=4&excludeId=${ids[0]}`,
      );
      expect(excluded.body.fits).toBe(true);
    });

    it('availability outside every service is a plain no', async () => {
      const res = await call(
        'GET',
        '/restaurant/availability?date=2030-01-13&time=18:00&partySize=2',
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ fits: false, serviceId: null, alternatives: [] });
    });

    it('assign and layout-suggestion with an unknown plan id are 404', async () => {
      const id = '0123456789abcdef01234567';
      expect(
        (
          await call('POST', '/restaurant/assign', {
            date: '2030-01-13',
            serviceId: 'cena',
            planId: id,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call('POST', '/restaurant/layout-suggestion', {
            date: '2030-01-13',
            serviceId: 'cena',
            planId: id,
          })
        ).status,
      ).toBe(404);
    });

    it('a duplicate from a suggestion is a valid plan', async () => {
      const res = await call('POST', `/restaurant/plans/${planId}/duplicate`, {
        name: 'Cena',
        fromSuggestion: { date: '2030-01-13', serviceId: 'cena' },
      });
      expect(res.status).toBe(201);
      expect(res.body.isDefault).toBe(false);
      const put = await call('PUT', `/restaurant/plans/${res.body.id}`, {
        ...res.body,
        id: undefined,
        isDefault: undefined,
        updatedAt: undefined,
      });
      expect(put.status).toBe(200);
    });
  });
});
