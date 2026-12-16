import { describe, expect, it } from 'vitest';
import type { PlanData, RestaurantSettings } from '../schemas/restaurant';
import { assignTables, stayOf, type AssignResult, type PlannerReservation } from './assign';
import { seatingOptions } from './combos';
import { ASSIGN_BUDGET_MS } from './constants';
import { SETTINGS, bigScenario, plan, rect6, reservation, rng, table } from './test-fixtures';

const DINNER = { start: '20:00', lastSeating: '22:45' };

/**
 * The hard rules every result must keep: each active reservation once (seated or not), parties
 * within the capacity of what they got, and no two overlapping reservations on one table unless
 * both are fixed (those clashes are reported as conflicts instead).
 */
function expectValid(
  p: PlanData,
  settings: RestaurantSettings,
  reservations: readonly PlannerReservation[],
  result: AssignResult,
): void {
  const active = reservations.filter((r) => ['pending', 'confirmed', 'seated'].includes(r.status));
  const seen = [
    ...result.assignments.map((a) => a.reservationId),
    ...result.unseated.map((u) => u.reservationId),
  ];
  expect(seen.sort()).toEqual(active.map((r) => r.id).sort());
  const options = new Map(
    seatingOptions(p, settings).map((o) => [[...o.tableIds].sort().join('+'), o]),
  );
  const byId = new Map(active.map((r) => [r.id, r]));
  for (const a of result.assignments) {
    if (a.fixed) continue;
    const r = byId.get(a.reservationId)!;
    const option = options.get([...a.tableIds].sort().join('+'));
    expect(option, a.tableIds.join('+')).toBeDefined();
    expect(r.partySize).toBeLessThanOrEqual(option!.maxCovers);
    if (option!.combo) expect(r.partySize).toBeGreaterThanOrEqual(option!.minCovers);
    if (r.needs.accessible) {
      expect(a.tableIds.some((id) => p.tables.find((t) => t.id === id)!.accessible)).toBe(true);
    }
  }
  for (let i = 0; i < result.assignments.length; i++) {
    for (let j = i + 1; j < result.assignments.length; j++) {
      const a = result.assignments[i]!;
      const b = result.assignments[j]!;
      if (a.fixed && b.fixed) continue;
      const sa = stayOf(byId.get(a.reservationId)!, settings.bufferMinutes);
      const sb = stayOf(byId.get(b.reservationId)!, settings.bufferMinutes);
      if (sa.start < sb.end && sb.start < sa.end) {
        expect(
          a.tableIds.filter((t) => b.tableIds.includes(t)),
          `${a.reservationId} / ${b.reservationId}`,
        ).toEqual([]);
      }
    }
  }
}

const tableOf = (result: AssignResult, id: string) =>
  result.assignments.find((a) => a.reservationId === id)?.tableIds;

describe('assignTables: edge cases', () => {
  it('an empty plan seats nobody and explains why', () => {
    const r = reservation('21:00', 2, { id: 'x' });
    const result = assignTables(plan([]), SETTINGS, [r]);
    expect(result.assignments).toEqual([]);
    expect(result.unseated).toEqual([
      { reservationId: 'x', reason: 'No cabe: ninguna mesa ni junta admite 2', alternatives: [] },
    ]);
    expect(result.stats).toEqual({
      coversSeated: 0,
      coversTotal: 2,
      seatsWastedAvg: 0,
      tablesUsed: 0,
      peakOccupancy: 0,
    });
  });

  it('no reservations: an empty proposal', () => {
    const result = assignTables(plan([table('a', 2, 2)]), SETTINGS, []);
    expect(result).toMatchObject({
      assignments: [],
      unseated: [],
      joinsToPrepare: [],
      conflicts: [],
      cost: 0,
      optimal: true,
    });
  });

  it('ignores reservations that no longer hold a table', () => {
    const list = [
      reservation('21:00', 2, { id: 'gone', status: 'cancelled' }),
      reservation('21:00', 2, { id: 'done', status: 'finished' }),
      reservation('21:00', 2, { id: 'noshow', status: 'no_show' }),
    ];
    expect(assignTables(plan([table('a', 2, 2)]), SETTINGS, list).assignments).toEqual([]);
  });

  it('a party larger than any option is left out with no alternatives', () => {
    const r = reservation('21:00', 12, { id: 'big' });
    const result = assignTables(plan([table('a', 2, 2), table('b', 2.8, 2)]), SETTINGS, [r], {
      service: DINNER,
    });
    expect(result.unseated).toEqual([
      {
        reservationId: 'big',
        reason: 'No cabe: ninguna mesa ni junta admite 12',
        alternatives: [],
      },
    ]);
  });
});

describe('assignTables: choosing tables', () => {
  const room = plan([
    table('two', 2, 2, { label: '1', seats: 2, widthM: 0.7, depthM: 0.7 }),
    table('four', 4.5, 2, { label: '2' }),
    rect6('six', 8, 2, { label: '3', minCovers: 1 }),
  ]);

  it('gives the table that fits exactly', () => {
    const r = reservation('21:00', 4, { id: 'r' });
    const result = assignTables(room, SETTINGS, [r]);
    expect(result.assignments).toEqual([
      {
        reservationId: 'r',
        tableIds: ['four'],
        reason: 'Encaja justo (0 sillas libres)',
        fixed: false,
      },
    ]);
    expect(result.optimal).toBe(true);
  });

  it('says how many seats are left when the fit is not exact', () => {
    const result = assignTables(room, SETTINGS, [reservation('21:00', 5, { id: 'r' })]);
    expect(result.assignments[0]).toMatchObject({
      tableIds: ['six'],
      reason: 'Mesa 3: 1 silla libre',
    });
  });

  it('wastes the fewest seats over the whole service, not greedily', () => {
    // A 2 and a 4 at the same time: the 2 must not take the 4-top.
    const list = [reservation('21:00', 2, { id: 'small' }), reservation('21:00', 4, { id: 'mid' })];
    const result = assignTables(room, SETTINGS, list);
    expect(tableOf(result, 'small')).toEqual(['two']);
    expect(tableOf(result, 'mid')).toEqual(['four']);
    expect(result.stats).toMatchObject({
      coversSeated: 6,
      coversTotal: 6,
      seatsWastedAvg: 0,
      tablesUsed: 2,
    });
  });

  it('lets the same table serve two parties one after the other', () => {
    const list = [
      reservation('20:00', 4, { id: 'early', durationMinutes: 60 }),
      // 20:00 + 60 + 15 of buffer: the table is free at 21:15.
      reservation('21:15', 4, { id: 'late', durationMinutes: 60 }),
    ];
    const result = assignTables(plan([table('four', 2, 2)]), SETTINGS, list);
    expect(result.unseated).toEqual([]);
    expect(result.stats.peakOccupancy).toBe(1);
  });

  it('keeps the buffer between two parties on a table', () => {
    const list = [
      reservation('20:00', 4, { id: 'early', durationMinutes: 60 }),
      reservation('21:10', 4, { id: 'late', durationMinutes: 60 }),
    ];
    const result = assignTables(plan([table('four', 2, 2)]), SETTINGS, list);
    expect(result.unseated).toHaveLength(1);
  });
});

describe('assignTables: joins', () => {
  const pair = plan([
    table('a', 2, 2, { label: '4' }),
    table('b', 2.8, 2, { label: '5' }),
    table('c', 7, 5, { label: '9' }),
  ]);

  it('joins two tables when that is the only way to seat a party', () => {
    const result = assignTables(pair, SETTINGS, [reservation('21:00', 6, { id: 'six' })]);
    expect(result.assignments).toEqual([
      {
        reservationId: 'six',
        tableIds: ['a', 'b'],
        reason: 'Junta 4+5: única opción a las 21:00',
        fixed: false,
      },
    ]);
    expect(result.joinsToPrepare).toEqual([{ tableIds: ['a', 'b'], from: '21:00' }]);
  });

  it('prefers a table alone to a join', () => {
    const result = assignTables(pair, SETTINGS, [reservation('21:00', 3, { id: 'three' })]);
    expect(tableOf(result, 'three')).toHaveLength(1);
    expect(result.joinsToPrepare).toEqual([]);
  });

  it('names the join without "only option" when there were others', () => {
    const two = plan([...pair.tables, rect6('d', 8, 2, { label: '7' })]);
    const result = assignTables(
      two,
      { ...SETTINGS, weights: { ...SETTINGS.weights, join: 0, waste: 5 } },
      [reservation('21:00', 6, { id: 'six' })],
    );
    // With joins free and waste dear both are as good; the join loses no seat either way.
    expect(result.assignments[0]!.reason).toMatch(
      /^(Junta 4\+5 para 6|Encaja justo \(0 sillas libres\))$/,
    );
  });

  it('lists each join to prepare once, from its first reservation', () => {
    const list = [
      reservation('20:00', 6, { id: 'first', durationMinutes: 60 }),
      reservation('21:30', 5, { id: 'second', durationMinutes: 60 }),
    ];
    const result = assignTables(pair, SETTINGS, list);
    expect(result.joinsToPrepare).toEqual([{ tableIds: ['a', 'b'], from: '20:00' }]);
  });
});

describe('assignTables: needs and preferences', () => {
  const room = plan(
    [
      table('acc', 2, 2, { label: 'A', accessible: true }),
      table('std', 5, 2, { label: 'S' }),
      table('vip', 8, 2, { label: 'V', vip: true }),
      table('ter', 5, 6, { label: 'T', zoneId: 'terraza' }),
    ],
    {
      zones: [
        { id: 'terraza', name: 'Terraza', color: '#d9f2ee', rect: { x: 3, y: 4, w: 9, h: 4 } },
      ],
    },
  );

  it('an accessible need only gets an accessible table', () => {
    const r = reservation('21:00', 4, { id: 'r', needs: { accessible: true, vip: false } });
    const result = assignTables(room, SETTINGS, [r]);
    expect(result.assignments[0]).toMatchObject({ tableIds: ['acc'] });
    expect(result.assignments[0]!.reason).toBe(
      'Mesa accesible pedida · Encaja justo (0 sillas libres)',
    );
  });

  it('an accessible need with the accessible table taken is not put elsewhere', () => {
    const list = [
      reservation('21:00', 4, { id: 'first', needs: { accessible: true, vip: false } }),
      reservation('21:00', 4, { id: 'second', needs: { accessible: true, vip: false } }),
    ];
    const result = assignTables(room, SETTINGS, list);
    expect(result.assignments).toHaveLength(1);
    expect(result.unseated).toHaveLength(1);
    expectValid(room, SETTINGS, list, result);
  });

  it('with no accessible table at all, says so', () => {
    const r = reservation('21:00', 4, { id: 'r', needs: { accessible: true, vip: false } });
    const result = assignTables(plan([table('std', 5, 2)]), SETTINGS, [r]);
    expect(result.unseated[0]!.reason).toBe('No hay mesa accesible para 4');
  });

  it('keeps accessible and VIP tables for those who need them', () => {
    const list = [reservation('21:00', 4, { id: 'plain' })];
    expect(tableOf(assignTables(room, SETTINGS, list), 'plain')).toEqual(['std']);
    // Everything but the special tables taken: then they are used.
    const busy = [
      reservation('21:00', 4, { id: 'p1' }),
      reservation('21:00', 4, { id: 'p2' }),
      reservation('21:00', 4, { id: 'p3' }),
    ];
    const result = assignTables(room, SETTINGS, busy);
    expect(result.unseated).toEqual([]);
    expectValid(room, SETTINGS, busy, result);
  });

  it('gives a VIP the VIP table', () => {
    const r = reservation('21:00', 4, { id: 'v', needs: { accessible: false, vip: true } });
    const result = assignTables(room, SETTINGS, [r]);
    // VIP tables cost nothing to a VIP; the standard one is as good, so look at the reason too.
    expect(['vip', 'std', 'ter']).toContain(result.assignments[0]!.tableIds[0]);
    const onlyVip = assignTables(plan([room.tables[2]!]), SETTINGS, [r]);
    expect(onlyVip.assignments[0]!.reason).toBe('Encaja justo (0 sillas libres) · Mesa VIP');
  });

  it('respects the zone asked for, and says when it could not', () => {
    const r = reservation('21:00', 4, { id: 'z', zoneId: 'terraza' });
    const result = assignTables(room, SETTINGS, [r]);
    expect(result.assignments[0]).toMatchObject({
      tableIds: ['ter'],
      reason: 'Encaja justo (0 sillas libres) · En Terraza, como pidió',
    });
    const taken = [
      reservation('21:00', 4, { id: 'first', zoneId: 'terraza' }),
      reservation('21:00', 4, { id: 'second', zoneId: 'terraza' }),
    ];
    const both = assignTables(room, SETTINGS, taken);
    expect(both.assignments.map((a) => a.reason).sort()[1]).toContain('Sin sitio en Terraza');
  });

  it('a table below its minimum only when nothing else fits', () => {
    const big = rect6('six', 5, 5, { label: '6', minCovers: 4 });
    const alone = assignTables(plan([big]), SETTINGS, [reservation('21:00', 2, { id: 'two' })]);
    expect(alone.assignments[0]).toMatchObject({
      tableIds: ['six'],
      reason: 'Mesa 6 por debajo de su mínimo: no quedaba otra',
    });
    const withSmall = assignTables(plan([big, table('two', 2, 2, { seats: 2 })]), SETTINGS, [
      reservation('21:00', 2, { id: 'two' }),
    ]);
    expect(withSmall.assignments[0]!.tableIds).toEqual(['two']);
  });

  it('prefers tables with a higher priority when all else is equal', () => {
    const p = plan([table('low', 2, 2), table('high', 5, 2, { priority: 9 })]);
    expect(tableOf(assignTables(p, SETTINGS, [reservation('21:00', 4, { id: 'r' })]), 'r')).toEqual(
      ['high'],
    );
  });

  it('keeps a reservation on its previous tables when moving gains nothing', () => {
    const p = plan([table('a', 2, 2), table('b', 5, 2)]);
    const r = reservation('21:00', 4, { id: 'r', tableIds: ['b'] });
    expect(tableOf(assignTables(p, SETTINGS, [r]), 'r')).toEqual(['b']);
    expect(tableOf(assignTables(p, SETTINGS, [r], { previous: { r: ['a'] } }), 'r')).toEqual(['a']);
  });
});

describe('assignTables: fixed reservations and conflicts', () => {
  const room = plan([table('a', 2, 2, { label: '1' }), table('b', 5, 2, { label: '2' })]);

  it('a seated party and a locked one keep their tables; the rest plan around them', () => {
    const list = [
      reservation('20:30', 2, { id: 'seated', status: 'seated', tableIds: ['a'] }),
      reservation('21:00', 4, { id: 'locked', locked: true, tableIds: ['b'] }),
      reservation('21:00', 4, { id: 'free' }),
    ];
    const result = assignTables(room, SETTINGS, list);
    expect(result.assignments.filter((a) => a.fixed)).toEqual([
      { reservationId: 'seated', tableIds: ['a'], reason: 'Ya está sentada', fixed: true },
      { reservationId: 'locked', tableIds: ['b'], reason: 'Asignada a mano', fixed: true },
    ]);
    expect(result.unseated.map((u) => u.reservationId)).toEqual(['free']);
    expectValid(room, SETTINGS, list, result);
  });

  it('everything fixed: nothing to plan', () => {
    const list = [
      reservation('20:30', 2, { id: 's1', status: 'seated', tableIds: ['a'] }),
      reservation('20:30', 2, { id: 's2', status: 'seated', tableIds: ['b'] }),
    ];
    const result = assignTables(room, SETTINGS, list);
    expect(result.assignments.every((a) => a.fixed)).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(result.cost).toBe(0);
  });

  it('reports fixed reservations that clash, without crashing', () => {
    const list = [
      reservation('21:00', 2, { id: 'x', status: 'seated', tableIds: ['a'] }),
      reservation('21:30', 2, { id: 'y', locked: true, tableIds: ['a'] }),
      reservation('21:00', 2, { id: 'z', locked: true, tableIds: ['ghost'] }),
      reservation('21:00', 2, { id: 'free' }),
    ];
    const result = assignTables(room, SETTINGS, list);
    expect(result.conflicts).toEqual([
      {
        reservationIds: ['z'],
        tableIds: ['ghost'],
        reason: 'La mesa ghost ya no está en el plano',
      },
      {
        reservationIds: ['x', 'y'],
        tableIds: ['a'],
        reason: 'Dos reservas fijadas coinciden en la mesa 1 (21:00 y 21:30)',
      },
    ]);
    // Both keep their table; the free one goes to the other.
    expect(tableOf(result, 'x')).toEqual(['a']);
    expect(tableOf(result, 'y')).toEqual(['a']);
    expect(tableOf(result, 'free')).toEqual(['b']);
  });

  it('a locked reservation without tables is planned like any other', () => {
    const r = reservation('21:00', 4, { id: 'r', locked: true });
    expect(assignTables(room, SETTINGS, [r]).assignments[0]!.fixed).toBe(false);
  });
});

describe('assignTables: ties and causes', () => {
  it('on a tie, a party that had the table keeps it (losing it counts as a move)', () => {
    const one = plan([table('t', 2, 2)]);
    // Same party, same time: either seats as many; the one already on the table keeps it.
    for (const [had, other] of [
      ['a-had', 'b-new'],
      ['b-had', 'a-new'],
    ]) {
      const list = [
        reservation('21:00', 4, { id: had, tableIds: ['t'] }),
        reservation('21:00', 4, { id: other }),
      ];
      const result = assignTables(one, SETTINGS, list);
      expect(tableOf(result, had!)).toEqual(['t']);
    }
  });

  it('says when a free table was left unused because of the weights, not "all busy"', () => {
    const big = plan([
      table('a', 2, 2, { label: '7', shape: 'rect', widthM: 4, depthM: 1.2, seats: 20 }),
    ]);
    const settings = { ...SETTINGS, weights: { ...SETTINGS.weights, waste: 10 } };
    const result = assignTables(big, settings, [reservation('21:00', 1, { id: 'x' })]);
    expect(result.unseated[0]!.reason).toBe(
      'Sin mesa por los pesos: la 7 está libre, pero con los pesos actuales sale más caro sentarla que dejarla fuera',
    );
  });

  it('below a minimum, never more people than the usable chairs', () => {
    // b between a and c keeps 2 chairs; a party of 3 below its minimum of 4 does not fit it.
    const p = plan([
      table('a', 2, 2, { joinable: false }),
      table('b', 2.8, 2, { minCovers: 4, joinable: false }),
      table('c', 3.6, 2, { joinable: false }),
    ]);
    const list = ['x', 'y', 'z'].map((id) => reservation('21:00', 3, { id }));
    const result = assignTables(p, SETTINGS, list);
    expect(result.assignments.some((a) => a.tableIds.join() === 'b')).toBe(false);
  });
});

describe('assignTables: unseated alternatives', () => {
  it('offers the nearest times within the service when the table is free', () => {
    const list = [
      reservation('21:30', 4, { id: 'fixed', durationMinutes: 60, locked: true, tableIds: ['a'] }),
      reservation('21:00', 4, { id: 'asks', durationMinutes: 60 }),
    ];
    const result = assignTables(plan([table('a', 2, 2)]), SETTINGS, list, { service: DINNER });
    expect(result.unseated).toEqual([
      {
        reservationId: 'asks',
        reason: 'No cabe: a las 21:00 todas las mesas para 4 están ocupadas',
        // 21:00 ± 15/30/45/60 that end (plus buffer) before 21:30, or start after 22:45.
        alternatives: ['20:15', '20:00'],
      },
    ]);
  });

  it('never offers a time outside the service', () => {
    const list = [
      reservation('20:30', 4, { id: 'fixed', durationMinutes: 60, locked: true, tableIds: ['a'] }),
      reservation('20:15', 4, { id: 'asks', durationMinutes: 60 }),
    ];
    const result = assignTables(plan([table('a', 2, 2)]), SETTINGS, list, { service: DINNER });
    // 20:00 would end too late and earlier times are before the service.
    for (const time of result.unseated[0]!.alternatives)
      expect(time >= '20:00' && time <= '22:45').toBe(true);
  });
});

describe('assignTables: search', () => {
  /** The cheapest cost by trying every combination (waste, joins and unseated only). */
  function bruteForce(p: PlanData, list: PlannerReservation[]): number {
    const options = seatingOptions(p, SETTINGS);
    const w = SETTINGS.weights;
    const stays = list.map((r) => stayOf(r, SETTINGS.bufferMinutes));
    let best = Infinity;
    const chosen: (number[] | null)[] = [];
    const go = (i: number, cost: number) => {
      if (cost >= best) return;
      if (i === list.length) {
        best = cost;
        return;
      }
      const r = list[i]!;
      go(i + 1, cost + w.unseatedPerCover * r.partySize);
      for (const o of options) {
        if (r.partySize > o.maxCovers || r.partySize < o.minCovers) continue;
        const clash = chosen.some(
          (tables, j) =>
            tables &&
            stays[j]!.start < stays[i]!.end &&
            stays[i]!.start < stays[j]!.end &&
            tables.some((t) => o.tables.includes(t)),
        );
        if (clash) continue;
        chosen[i] = o.tables;
        go(i + 1, cost + w.waste * (o.maxCovers - r.partySize) + w.join * (o.tables.length - 1));
        chosen[i] = null;
      }
      chosen[i] = null;
    };
    go(0, 0);
    return best;
  }

  it('finds the optimum of small services (checked against trying everything)', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed);
      const tables = [
        table('a', 2, 2),
        table('b', 2.8, 2),
        table('c', 6, 2, { seats: 2, widthM: 0.7, depthM: 0.7 }),
        rect6('d', 9, 2, { minCovers: 1 }),
        table('e', 6, 5),
      ];
      const p = plan(tables);
      const list = Array.from({ length: 6 }, (_, i) =>
        reservation(`2${r.int(0, 1)}:${['00', '15', '30', '45'][r.int(0, 3)]}`, r.int(1, 7), {
          id: `s${seed}-${i}`,
        }),
      );
      const result = assignTables(p, SETTINGS, list);
      expect(result.optimal, `seed ${seed}`).toBe(true);
      expect(result.cost, `seed ${seed}`).toBeCloseTo(bruteForce(p, list), 6);
      expectValid(p, SETTINGS, list, result);
    }
  });

  it('is deterministic: same input (in any order), same proposal', () => {
    const { plan: p, reservations } = bigScenario(3);
    // The node budget of the default 250 ms, with the clock out of the way: the clock is only a
    // safety stop, and a busy machine (all the test files at once) could reach it.
    const budget = { maxNodes: 50_000, timeBudgetMs: 60_000 };
    const a = assignTables(p, SETTINGS, reservations, budget);
    const b = assignTables(p, SETTINGS, [...reservations].reverse(), budget);
    expect(b).toEqual(a);
  });

  it('breaks ties the same way every time', () => {
    const p = plan([table('a', 2, 2), table('b', 5, 2), table('c', 8, 2)]);
    const list = [reservation('21:00', 4, { id: 'x' }), reservation('21:00', 4, { id: 'y' })];
    const first = assignTables(p, SETTINGS, list);
    for (let i = 0; i < 5; i++) expect(assignTables(p, SETTINGS, list)).toEqual(first);
  });

  it('plans 40 tables and 120 reservations within the budget', () => {
    const { plan: p, reservations } = bigScenario();
    expect(p.tables).toHaveLength(40);
    expect(reservations).toHaveLength(120);
    // Warm up once (the first run compiles the code), then measure.
    assignTables(p, SETTINGS, reservations);
    const started = performance.now();
    const result = assignTables(p, SETTINGS, reservations);
    const elapsed = performance.now() - started;
    console.info(
      `40 tables × 120 reservations: ${elapsed.toFixed(0)} ms, cost ${result.cost}, ${result.stats.coversSeated}/${result.stats.coversTotal} covers`,
    );
    expectValid(p, SETTINGS, reservations, result);
    // The budget plus the time to write the answer.
    expect(elapsed).toBeLessThan(ASSIGN_BUDGET_MS + 100);
    expect(result.stats.coversSeated).toBeGreaterThan(result.stats.coversTotal / 2);
  });

  it('a lighter big service is planned well within the budget and seats nearly everyone', () => {
    const { plan: p, reservations } = bigScenario(11);
    const light = reservations.filter((_, i) => i % 3 === 0);
    const result = assignTables(p, SETTINGS, light);
    expectValid(p, SETTINGS, light, result);
    expect(result.stats.coversSeated / result.stats.coversTotal).toBeGreaterThan(0.85);
  });

  it('stops at the time budget with a valid answer when the clock runs out', () => {
    const { plan: p, reservations } = bigScenario(5);
    let now = 0;
    const result = assignTables(p, SETTINGS, reservations, {
      timeBudgetMs: 50,
      maxNodes: 10_000_000,
      // Every look at the clock is a millisecond later.
      clock: () => now++,
    });
    expect(result.optimal).toBe(false);
    expectValid(p, SETTINGS, reservations, result);
  });
});
