import { describe, expect, it } from 'vitest';
import type { PlanData } from '../schemas/restaurant';
import { assignTables } from './assign';
import { deriveCombos } from './combos';
import { joinPlacements, suggestLayout } from './layout';
import { SETTINGS, bigScenario, plan, rect6, reservation, table } from './test-fixtures';
import { validatePlan, type PlanIssue } from './validate';

const GUARDED = new Set(['aisle', 'wall_clearance', 'accessible_route', 'chairs_inventory']);
const key = (i: PlanIssue) => `${i.code}:${[...i.ids].sort().join(',')}`;

/** No new errors and no new clearance warnings compared with the plan before. */
function expectSound(before: PlanData, after: PlanData): void {
  const old = new Set(validatePlan(before, SETTINGS).map(key));
  const fresh = validatePlan(after, SETTINGS).filter(
    (i) => (i.severity === 'error' || GUARDED.has(i.code)) && !old.has(key(i)),
  );
  expect(fresh).toEqual([]);
}

/** Two 6-tops far apart, a 4-top and an immovable 4-top: a party of 10 fits only once joined. */
const room = (extra: { movable?: boolean } = {}) =>
  plan([
    rect6('a', 2.5, 2, { label: '7', movable: extra.movable ?? true }),
    rect6('b', 8, 5.5, { label: '8', movable: extra.movable ?? true }),
    table('c', 8, 2, { label: '9' }),
    table('d', 2.5, 5.5, { label: '10', movable: false }),
  ]);

const tonight = () => [
  reservation('21:00', 10, { id: 'ten' }),
  reservation('21:00', 4, { id: 'four' }),
  reservation('21:15', 3, { id: 'three' }),
];

describe('suggestLayout', () => {
  it('seats a party of 10 that only fits after joining two movable tables', () => {
    const before = room();
    expect(deriveCombos(before, SETTINGS)).toEqual([]);
    const baseline = assignTables(before, SETTINGS, tonight());
    expect(baseline.unseated.map((u) => u.reservationId)).toEqual(['ten']);

    const suggestion = suggestLayout(before, SETTINGS, tonight());
    expect(suggestion.moves).toHaveLength(1);
    const [move] = suggestion.moves;
    expect(move).toMatchObject({ kind: 'join', from: { x: expect.any(Number) } });
    expect(['a', 'b']).toContain(move!.tableId);
    expect(move!.reason).toMatch(
      /^Junta la (7 a la 8|8 a la 7) \(lado (este|oeste|norte|sur)\) para la reserva de 10 a las 21:00$/,
    );
    expect(suggestion.before.coversSeated).toBe(7);
    expect(suggestion.after.coversSeated).toBe(17);
    expect(suggestion.assignment.unseated).toEqual([]);
    expect(
      [
        ...suggestion.assignment.assignments.find((a) => a.reservationId === 'ten')!.tableIds,
      ].sort(),
    ).toEqual(['a', 'b']);
    expectSound(before, suggestion.plan);
    // The plan given is a copy: the input is untouched.
    expect(before.tables[0]).toMatchObject({ x: 2.5, y: 2 });
  });

  it('respects immovable tables', () => {
    const fixedRoom = room({ movable: false });
    const suggestion = suggestLayout(fixedRoom, SETTINGS, tonight());
    expect(suggestion.moves).toEqual([]);
    expect(suggestion.plan.tables).toEqual(fixedRoom.tables);
    expect(suggestion.after).toEqual(suggestion.before);
  });

  it('moves only the movable one of two', () => {
    const p = room();
    p.tables[1] = { ...p.tables[1]!, movable: false };
    const suggestion = suggestLayout(p, SETTINGS, tonight());
    expect(suggestion.moves.map((m) => m.tableId)).toEqual(['a']);
    expect(suggestion.plan.tables.find((t) => t.id === 'b')).toEqual(p.tables[1]);
    expect(suggestion.plan.tables.find((t) => t.id === 'd')).toEqual(p.tables[3]);
  });

  it('never moves a table a fixed reservation holds', () => {
    const list = [
      ...tonight(),
      reservation('20:30', 6, { id: 'held', locked: true, tableIds: ['a'] }),
    ];
    const suggestion = suggestLayout(room(), SETTINGS, list);
    expect(suggestion.moves.every((m) => m.tableId !== 'a')).toBe(true);
    expect(suggestion.plan.tables.find((t) => t.id === 'a')).toEqual(room().tables[0]);
  });

  it('does nothing when everyone is already seated', () => {
    const suggestion = suggestLayout(room(), SETTINGS, [reservation('21:00', 4, { id: 'four' })]);
    expect(suggestion.moves).toEqual([]);
  });

  it('separates a join when two smaller parties need both tables whole', () => {
    // Two 4-tops pushed together seat 3 each alone; two parties of 4 need them apart.
    const p = plan([table('a', 4, 4, { label: '1' }), table('b', 4.8, 4, { label: '2' })]);
    const list = [reservation('21:00', 4, { id: 'x' }), reservation('21:00', 4, { id: 'y' })];
    expect(assignTables(p, SETTINGS, list).unseated).toHaveLength(1);
    const suggestion = suggestLayout(p, SETTINGS, list);
    expect(suggestion.moves).toHaveLength(1);
    expect(suggestion.moves[0]).toMatchObject({ kind: 'separate' });
    expect(suggestion.moves[0]!.reason).toMatch(
      /^Separa la [12] de la [12]: recupera sus sillas para la reserva de 4 a las 21:00$/,
    );
    expect(suggestion.assignment.unseated).toEqual([]);
    expectSound(p, suggestion.plan);
  });

  it('relocates a table into the zone reservations ask for', () => {
    const zones = [
      { id: 'sala', name: 'Sala', color: '#ededed', rect: { x: 0, y: 0, w: 6, h: 8 } },
      { id: 'terraza', name: 'Terraza', color: '#d9f2ee', rect: { x: 6, y: 0, w: 6, h: 8 } },
    ];
    const p = plan(
      [
        table('s1', 2, 2, { label: '1', zoneId: 'sala' }),
        table('s2', 2, 5, { label: '2', zoneId: 'sala' }),
        table('t1', 9, 2, { label: '3', zoneId: 'terraza' }),
      ],
      { zones },
    );
    const list = [
      reservation('21:00', 4, { id: 'x', zoneId: 'terraza' }),
      reservation('21:00', 4, { id: 'y', zoneId: 'terraza' }),
    ];
    const suggestion = suggestLayout(p, SETTINGS, list);
    expect(suggestion.moves).toHaveLength(1);
    const [move] = suggestion.moves;
    expect(move).toMatchObject({ kind: 'relocate' });
    expect(move!.reason).toMatch(/^Lleva la [12] a Terraza para la reserva de 4 a las 21:00$/);
    const moved = suggestion.plan.tables.find((t) => t.id === move!.tableId)!;
    expect(moved.zoneId).toBe('terraza');
    expect(moved.x).toBeGreaterThan(6);
    expect(suggestion.assignment.assignments.every((a) => a.reason.includes('como pidió'))).toBe(
      true,
    );
    expectSound(p, suggestion.plan);
  });

  it('never produces overlaps or clearance problems on a busy room', () => {
    const { plan: p, reservations } = bigScenario(4);
    const suggestion = suggestLayout(p, SETTINGS, reservations.slice(0, 70));
    expectSound(p, suggestion.plan);
    expect(suggestion.after.coversSeated).toBeGreaterThanOrEqual(suggestion.before.coversSeated);
    for (const move of suggestion.moves) {
      expect(p.tables.find((t) => t.id === move.tableId)!.movable).toBe(true);
    }
  });

  it('keeps within the chairs inventory when a separation needs chairs back', () => {
    // The two joined 4-tops place 6 chairs; separated they need 8 and there are only 7.
    const p = plan([table('a', 4, 4), table('b', 4.8, 4)], { chairsInventory: 7 });
    const list = [reservation('21:00', 4, { id: 'x' }), reservation('21:00', 4, { id: 'y' })];
    expect(suggestLayout(p, SETTINGS, list).moves).toEqual([]);
  });

  it('is deterministic', () => {
    const a = suggestLayout(room(), SETTINGS, tonight());
    const b = suggestLayout(room(), SETTINGS, tonight());
    expect(b).toEqual(a);
  });

  it('stops at its budget', () => {
    let now = 0;
    const suggestion = suggestLayout(room(), SETTINGS, tonight(), {
      budgetMs: 5,
      clock: () => (now += 10),
    });
    expect(suggestion.moves).toEqual([]);
  });
});

describe('joinPlacements', () => {
  it('puts a table against each side, turned to match the side, centred and flush with the ends', () => {
    const a = rect6('a', 5, 5);
    const b = table('b', 0, 0);
    const placements = joinPlacements(a, b);
    // Long sides (1.6 m) take three spots each for a 0.8 m square; short sides one.
    expect(placements).toHaveLength(8);
    const east = placements.filter((p) => p.side === 'este');
    expect(east).toHaveLength(1);
    // Half the 6-top (0.8) + half the square (0.4): flush.
    expect(east[0]!.to.x).toBeCloseTo(6.2, 6);
    expect(east[0]!.to.y).toBe(5);
  });

  it('turns a 6-top a quarter to put its short end against a square', () => {
    const placements = joinPlacements(table('a', 5, 5), rect6('b', 0, 0));
    const south = placements.find((p) => p.side === 'sur')!;
    expect(south.to.rotation).toBe(90);
    // Half the square (0.4) + half the 6-top length (0.8).
    expect(south.to.y).toBeCloseTo(6.2, 6);
  });
});
