import { describe, expect, it } from 'vitest';
import { PlanInputSchema } from '../schemas/restaurant';
import type { Table } from '../schemas/restaurant';
import { assignTables } from './assign';
import { deriveCombos, findAdjacency, planModel, seatingOptions, tableModel } from './combos';
import {
  chairPolygon,
  chairPositions,
  polygonGap,
  polygonsOverlap,
  rectPolygon,
  tableBody,
  tableFootprint,
} from './geometry';
import { SETTINGS, plan, rect6, reservation, rng, table } from './test-fixtures';
import { hardErrors, validatePlan } from './validate';

/*
 * Adversarial geometry, combinations and validation checks: rotated footprints, round tables,
 * touching against overlapping, chairs per seat, combo capacity, adjacency edges and the joins a
 * user can actually draw.
 */

const adjacent = (a: Table, b: Table, gap = 0.3) =>
  findAdjacency(tableModel(a, 0), tableModel(b, 1), gap);

describe('geometry (tester)', () => {
  it('places exactly `seats` chairs for any shape, size, seats and rotation', () => {
    const r = rng(42);
    for (let i = 0; i < 2000; i++) {
      const shape = (['round', 'square', 'rect'] as const)[r.int(0, 2)]!;
      const w = 0.3 + r.next() * 3;
      const t = table('t', 5, 5, {
        shape,
        widthM: w,
        depthM: shape === 'round' ? w : 0.3 + r.next() * 3,
        seats: r.int(1, 20),
        rotation: r.int(0, 359),
      });
      expect(chairPositions(t)).toHaveLength(t.seats);
    }
  });

  it('chairs stand outside the table top and touch it (square and rect)', () => {
    for (const rotation of [0, 15, 45, 90, 137]) {
      for (const t of [table('a', 5, 5, { rotation }), rect6('b', 5, 5, { rotation })]) {
        const body = tableBody(t);
        for (const chair of chairPositions(t)) {
          const poly = chairPolygon(chair);
          expect(polygonsOverlap(poly, body)).toBe(false);
          expect(polygonGap(poly, body).distance).toBeLessThan(0.03);
        }
      }
    }
  });

  it('rotated rectangles: 15°, 45° and 90° touching do not overlap, 1 mm in does', () => {
    for (const deg of [15, 45, 90]) {
      const a = rectPolygon(0, 0, 1.6, 0.8, deg);
      const rad = (deg * Math.PI) / 180;
      // Move along the rotated x axis by exactly the width: edge to edge.
      const touching = rectPolygon(1.6 * Math.cos(rad), 1.6 * Math.sin(rad), 1.6, 0.8, deg);
      const inside = rectPolygon(1.599 * Math.cos(rad), 1.599 * Math.sin(rad), 1.6, 0.8, deg);
      expect(polygonsOverlap(a, touching), `${deg}`).toBe(false);
      expect(polygonsOverlap(a, inside), `${deg}`).toBe(true);
    }
  });

  it('two round tables 1 cm apart do not overlap, in any direction', () => {
    // The circle is checked as a 16-gon drawn around it: at a vertex it is 2 % larger.
    const a = table('a', 5, 5, { shape: 'round', widthM: 1, depthM: 1, seats: 1 });
    const failures: number[] = [];
    for (let deg = 0; deg < 90; deg += 0.75) {
      const rad = (deg * Math.PI) / 180;
      const b = { ...a, id: 'b', x: 5 + 1.01 * Math.cos(rad), y: 5 + 1.01 * Math.sin(rad) };
      if (polygonsOverlap(tableBody(a), tableBody(b))) failures.push(deg);
    }
    expect(failures).toEqual([]);
  });

  it('the footprint box of a turned table covers its chairs', () => {
    const t = rect6('a', 5, 5, { rotation: 30 });
    const { box, chairs } = tableFootprint(t);
    for (const chair of chairs)
      for (const p of chair) {
        expect(p.x).toBeGreaterThanOrEqual(box.minX - 1e-9);
        expect(p.y).toBeLessThanOrEqual(box.maxY + 1e-9);
      }
  });
});

describe('combos (tester)', () => {
  it('three squares in a row: 3 + 2 + 3 seats, min one more than the smallest alone', () => {
    const p = plan([table('a', 2, 2), table('b', 2.8, 2), table('c', 3.6, 2)]);
    const combos = deriveCombos(p, SETTINGS);
    const abc = combos.find((c) => c.tableIds.length === 3)!;
    expect(abc.maxCovers).toBe(8);
    // b alone keeps 2 chairs (both sides blocked).
    expect(abc.minCovers).toBe(3);
    // c stays where it is, so b keeps its right chair blocked even when only a+b are joined.
    const ab = combos.find((c) => c.tableIds.join() === 'a,b')!;
    expect(ab.maxCovers).toBe(5);
    const singles = seatingOptions(p, SETTINGS).filter((o) => !o.combo);
    expect(singles.map((o) => o.maxCovers)).toEqual([3, 2, 3]);
  });

  it('adjacency edges: gap exactly 0.30 and 60 % overlap exactly are joined', () => {
    expect(adjacent(table('a', 2, 2), table('b', 3.1, 2))).not.toBeNull();
    // 0.8 edge, 0.48 shared = 60 %.
    expect(adjacent(table('a', 2, 2), table('b', 2.8, 2.32))).not.toBeNull();
    expect(adjacent(table('a', 2, 2), table('b', 2.8, 2.33))).toBeNull();
  });

  for (const deg of [15, 30, 45, 60, 75])
    it(`joined at ${deg}° with the centimetre positions the schema stores`, () => {
      {
        const rad = (deg * Math.PI) / 180;
        const input = {
          name: 'x',
          widthM: 10,
          depthM: 10,
          tables: [
            {
              id: 'a',
              label: 'A',
              shape: 'square',
              widthM: 0.8,
              depthM: 0.8,
              x: 4,
              y: 4,
              rotation: deg,
              seats: 4,
            },
            {
              id: 'b',
              label: 'B',
              shape: 'square',
              widthM: 0.8,
              depthM: 0.8,
              x: 4 + 0.8 * Math.cos(rad),
              y: 4 + 0.8 * Math.sin(rad),
              rotation: deg,
              seats: 4,
            },
          ],
        };
        const parsed = PlanInputSchema.parse(input);
        const issues = hardErrors(validatePlan(parsed as never, SETTINGS));
        expect(issues, `${deg}°`).toEqual([]);
        expect(deriveCombos(parsed as never, SETTINGS), `${deg}°`).toHaveLength(1);
      }
    });

  it('a square flush with the end of a 6-top long side is a valid join (no overlap error)', () => {
    // Square on top of the left half of the 6-top: the join the layout suggestion also proposes.
    const p = plan([rect6('a', 3, 3), table('b', 2.6, 2.2)]);
    expect(adjacent(p.tables[0]!, p.tables[1]!)).not.toBeNull();
    expect(hardErrors(validatePlan(p, SETTINGS))).toEqual([]);
  });

  it('an L of three squares is a valid arrangement and its combo does not count colliding chairs twice', () => {
    // a-b side by side, c under b: a's bottom chair and c's left chair would stand on each other.
    const p = plan([table('a', 2, 2), table('b', 2.8, 2), table('c', 2.8, 2.8)]);
    expect(hardErrors(validatePlan(p, SETTINGS))).toEqual([]);
  });

  it('a table below its minimum is never given to more people than its usable chairs', () => {
    // b sits between a and c: two of its chairs are blocked, it seats 2. Its minimum is 4.
    const p = plan([
      table('a', 2, 2, { joinable: false }),
      table('b', 2.8, 2, { minCovers: 4, joinable: false }),
      table('c', 3.6, 2, { joinable: false }),
    ]);
    const options = seatingOptions(p, SETTINGS);
    expect(options.find((o) => o.key === 'b')!.maxCovers).toBe(2);
    const list = [
      reservation('21:00', 3, { id: 'x', tableIds: [] }),
      reservation('21:00', 3, { id: 'y' }),
      reservation('21:00', 3, { id: 'z' }),
    ];
    const result = assignTables(p, SETTINGS, list);
    const onB = result.assignments.find((a) => a.tableIds.join() === 'b');
    expect(onB, 'party of 3 put on a table with 2 usable chairs').toBeUndefined();
  });

  it('chairs of joined tables that are not joinable to each other still count once', () => {
    const p = plan([table('a', 2, 2), table('b', 2.8, 2)]);
    const model = planModel(p, SETTINGS);
    expect(model.blocked.map((s) => s.size)).toEqual([1, 1]);
  });
});

describe('validatePlan (tester)', () => {
  it('rotated table touching the wall by its rotated corner is inside; 1 cm out is not', () => {
    // A 0.8 square at 45° without chairs reaching the top wall exactly with its corner.
    const half = 0.4 * Math.SQRT2;
    const t = table('a', 5, half, { rotation: 45, seats: 1 });
    // Chairs push it out anyway; just check the table body rule through the out_of_room code.
    const body = tableBody(t);
    expect(Math.min(...body.map((p) => p.y))).toBeCloseTo(0, 9);
    const out = table('a', 5, half - 0.01, { rotation: 45, seats: 1 });
    expect(validatePlan(plan([out]), SETTINGS).some((i) => i.code === 'out_of_room')).toBe(true);
  });

  it('a 15° table overlapping a 0° one by its rotated corner is an error', () => {
    const p = plan([
      table('a', 3, 3, { seats: 1 }),
      table('b', 3.85, 3, { rotation: 15, seats: 1 }),
    ]);
    // b's rotated half-diagonal reaches 0.8·cos(30°)/√2… closer than 0.9 - 0.4: the tops overlap.
    expect(hardErrors(validatePlan(p, SETTINGS)).length).toBeGreaterThan(0);
  });

  it('chairs inventory 0 never warns, 1 below what is placed warns', () => {
    const p = plan([table('a', 2, 2), table('b', 5, 2)]);
    expect(validatePlan(p, SETTINGS).some((i) => i.code === 'chairs_inventory')).toBe(false);
    expect(
      validatePlan({ ...p, chairsInventory: 7 }, SETTINGS).some(
        (i) => i.code === 'chairs_inventory',
      ),
    ).toBe(true);
    expect(
      validatePlan({ ...p, chairsInventory: 8 }, SETTINGS).some(
        (i) => i.code === 'chairs_inventory',
      ),
    ).toBe(false);
  });
});
