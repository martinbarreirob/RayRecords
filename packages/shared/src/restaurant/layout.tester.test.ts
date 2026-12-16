import { describe, expect, it } from 'vitest';
import type { PlanData, Table } from '../schemas/restaurant';
import { assignTables, type PlannerReservation } from './assign';
import { suggestLayout } from './layout';
import { SETTINGS, plan, rect6, rng, table } from './test-fixtures';
import { chairsInUse, hardErrors, validatePlan, type PlanIssue } from './validate';

/*
 * Property checks of the layout suggestion on random rooms: only movable, unheld tables move, the
 * plan gets no new error or clearance warning, everything stays in the room, the result is never
 * worse than the plan as it is, the chairs inventory holds, and the reasons match the moves.
 */

const GUARDED = new Set(['aisle', 'wall_clearance', 'accessible_route', 'chairs_inventory']);
const key = (i: PlanIssue) => `${i.code}:${[...i.ids].sort().join(',')}`;

function randomRoom(seed: number): { p: PlanData; list: PlannerReservation[] } | null {
  const r = rng(seed);
  const tables: Table[] = [];
  const cols = r.int(3, 4);
  const rows = r.int(2, 3);
  let n = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (r.next() < 0.2) continue;
      n++;
      const x = 1.6 + col * 3.2;
      const y = 1.6 + row * 2.9;
      const extra: Partial<Table> = {
        label: String(n),
        movable: r.next() < 0.75,
        zoneId: row === 0 ? 'terraza' : 'sala',
        accessible: r.next() < 0.1,
      };
      const kind = r.int(0, 3);
      if (kind === 0) tables.push(rect6(`t${n}`, x, y, extra));
      else if (kind === 1)
        tables.push(table(`t${n}`, x, y, { ...extra, shape: 'round', widthM: 0.9, depthM: 0.9 }));
      else tables.push(table(`t${n}`, x, y, { ...extra, seats: kind === 2 ? 2 : 4 }));
    }
  }
  const widthM = 1.6 + cols * 3.2;
  const depthM = 1.6 + rows * 2.9;
  const p = plan(tables, {
    widthM,
    depthM,
    chairsInventory: r.next() < 0.4 ? tables.reduce((s, t) => s + t.seats, 0) + r.int(-2, 2) : 0,
    zones: [
      { id: 'terraza', name: 'Terraza', color: '#d9f2ee', rect: { x: 0, y: 0, w: widthM, h: 3 } },
      {
        id: 'sala',
        name: 'Sala',
        color: '#ededed',
        rect: { x: 0, y: 3, w: widthM, h: depthM - 3 },
      },
    ],
  });
  if (hardErrors(validatePlan(p, SETTINGS)).length > 0) return null;
  const list: PlannerReservation[] = Array.from({ length: r.int(3, 9) }, (_, i) => {
    const minute = 21 * 60 + r.int(0, 3) * 15;
    const held = r.next() < 0.15 && tables.length > 0;
    return {
      id: `l${seed}-${i}`,
      time: `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`,
      partySize: [2, 4, 6, 8, 10, 3][r.int(0, 5)]!,
      durationMinutes: 120,
      status: 'confirmed',
      tableIds: held ? [tables[r.int(0, tables.length - 1)]!.id] : [],
      locked: held,
      needs: { accessible: false, vip: false },
      zoneId: r.next() < 0.3 ? 'terraza' : null,
    };
  });
  return { p, list };
}

describe('suggestLayout (tester): properties on random rooms', () => {
  it('every suggestion is sound, only moves what may move, and never ends worse', () => {
    let withMoves = 0;
    let rooms = 0;
    const problems: string[] = [];
    for (let seed = 1; seed <= 80; seed++) {
      const room = randomRoom(seed);
      if (!room) continue;
      rooms++;
      const { p, list } = room;
      const held = new Set(list.filter((r) => r.locked).flatMap((r) => r.tableIds));
      const s = suggestLayout(p, SETTINGS, list, { budgetMs: 400, evalBudgetMs: 30 });
      if (s.moves.length > 0) withMoves++;

      // Sound: no new error or guarded warning.
      const old = new Set(validatePlan(p, SETTINGS).map(key));
      const fresh = validatePlan(s.plan, SETTINGS).filter(
        (i) => (i.severity === 'error' || GUARDED.has(i.code)) && !old.has(key(i)),
      );
      if (fresh.length) problems.push(`seed ${seed}: new issues ${fresh.map(key).join(' ')}`);

      // Moves: only movable, unheld tables; from/to match the plans; untouched tables identical.
      const movedIds = new Set(s.moves.map((m) => m.tableId));
      if (movedIds.size !== s.moves.length) problems.push(`seed ${seed}: a table moved twice`);
      for (const m of s.moves) {
        const before = p.tables.find((t) => t.id === m.tableId)!;
        const after = s.plan.tables.find((t) => t.id === m.tableId)!;
        if (!before.movable) problems.push(`seed ${seed}: immovable ${m.tableId} moved`);
        if (held.has(m.tableId)) problems.push(`seed ${seed}: held ${m.tableId} moved`);
        if (before.x !== m.from.x || before.y !== m.from.y || before.rotation !== m.from.rotation)
          problems.push(`seed ${seed}: from of ${m.tableId} wrong`);
        if (after.x !== m.to.x || after.y !== m.to.y || after.rotation !== m.to.rotation)
          problems.push(`seed ${seed}: to of ${m.tableId} wrong`);
        // Reasons name the moved table by its label and match the kind.
        const verb = { join: 'Junta', separate: 'Separa', relocate: 'Lleva' }[m.kind];
        if (!m.reason.startsWith(`${verb} la ${before.label} `))
          problems.push(`seed ${seed}: reason "${m.reason}" for a ${m.kind} of ${before.label}`);
      }
      for (const t of p.tables) {
        if (movedIds.has(t.id)) continue;
        const after = s.plan.tables.find((x) => x.id === t.id)!;
        if (JSON.stringify(after) !== JSON.stringify(t))
          problems.push(`seed ${seed}: unmoved ${t.id} changed`);
      }

      // Never worse than the plan as it is (same evaluation budget).
      const base = assignTables(p, SETTINGS, list, { timeBudgetMs: 30 });
      if (s.assignment.cost > base.cost + 1e-6)
        problems.push(`seed ${seed}: worse ${s.assignment.cost} > ${base.cost}`);
      // Before/after stats are those of the baseline and of the assignment returned.
      if (JSON.stringify(s.after) !== JSON.stringify(s.assignment.stats))
        problems.push(`seed ${seed}: after stats differ from the assignment`);

      // Chairs inventory: never above it when it was within; never more chairs when it was over.
      if (p.chairsInventory > 0) {
        const chairsBefore = chairsInUse(p, SETTINGS);
        const chairsAfter = chairsInUse(s.plan, SETTINGS);
        if (chairsBefore <= p.chairsInventory && chairsAfter > p.chairsInventory)
          problems.push(`seed ${seed}: chairs ${chairsAfter} > ${p.chairsInventory}`);
        if (chairsBefore > p.chairsInventory && chairsAfter > chairsBefore)
          problems.push(`seed ${seed}: over inventory and still adds chairs`);
      }
    }
    console.info(`layout: ${rooms} rooms, ${withMoves} with moves`);
    expect(rooms).toBeGreaterThan(40);
    expect(problems).toEqual([]);
  });

  it('a room already over its chairs inventory gets no separation that adds chairs', () => {
    // Two squares pushed together (each loses a chair) and two parties of 4 at the same time.
    const p = plan(
      [
        table('a', 3, 3, { label: '1' }),
        table('b', 3.8, 3, { label: '2' }),
        table('c', 8, 3, { label: '3', movable: false }),
      ],
      { chairsInventory: 6 },
    );
    expect(chairsInUse(p, SETTINGS)).toBe(10);
    const list: PlannerReservation[] = ['x', 'y'].map((id) => ({
      id,
      time: '21:00',
      partySize: 4,
      durationMinutes: 120,
      status: 'confirmed',
      tableIds: [],
      locked: false,
      needs: { accessible: false, vip: false },
      zoneId: null,
    }));
    const s = suggestLayout(p, SETTINGS, list, { budgetMs: 500 });
    expect(chairsInUse(s.plan, SETTINGS)).toBeLessThanOrEqual(chairsInUse(p, SETTINGS));
  });

  it('degenerate inputs: empty plan, no reservations, all immovable never throw', () => {
    const r: PlannerReservation = {
      id: 'x',
      time: '21:00',
      partySize: 10,
      durationMinutes: 120,
      status: 'confirmed',
      tableIds: [],
      locked: false,
      needs: { accessible: false, vip: false },
      zoneId: null,
    };
    expect(() => suggestLayout(plan([]), SETTINGS, [r])).not.toThrow();
    expect(suggestLayout(plan([table('a', 2, 2)]), SETTINGS, []).moves).toEqual([]);
    const still = plan([
      rect6('a', 2.5, 2, { movable: false }),
      rect6('b', 8, 5.5, { movable: false }),
    ]);
    expect(suggestLayout(still, SETTINGS, [r]).moves).toEqual([]);
  });
});
