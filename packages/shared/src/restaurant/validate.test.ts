import { describe, expect, it } from 'vitest';
import type { Obstacle } from '../schemas/restaurant';
import { SETTINGS, plan, rect6, table } from './test-fixtures';
import {
  chairsInUse,
  formatMetres,
  hardErrors,
  tablePlacementIssues,
  validatePlan,
} from './validate';

const codes = (issues: { code: string }[]) => issues.map((i) => i.code).sort();
const column = (id: string, x: number, y: number): Obstacle => ({
  id,
  kind: 'column',
  rect: { x, y, w: 0.4, h: 0.4 },
  rotation: 0,
});

describe('validatePlan', () => {
  it('finds nothing wrong in a well spaced room', () => {
    expect(
      validatePlan(plan([table('a', 2, 2), table('b', 4.5, 2), rect6('c', 8, 5)]), SETTINGS),
    ).toEqual([]);
  });

  it('a table (or its chairs) outside the room is an error', () => {
    const issues = validatePlan(plan([table('a', 0.6, 2)]), SETTINGS);
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'out_of_room', severity: 'error', ids: ['a'] }),
    );
    expect(issues[0]!.message).toBe('La mesa a se sale de la sala');
  });

  it('an obstacle outside the room is an error', () => {
    const issues = validatePlan(plan([], { obstacles: [column('c1', 11.8, 1)] }), SETTINGS);
    expect(issues).toMatchObject([{ code: 'out_of_room', ids: ['c1'] }]);
  });

  it('tables overlapping, by their tops or their chairs, are an error', () => {
    const tops = validatePlan(plan([table('a', 2, 2), table('b', 2.5, 2)]), SETTINGS);
    expect(tops).toContainEqual(expect.objectContaining({ code: 'overlap', ids: ['a', 'b'] }));
    // 1.2 m apart: the tops are clear but the chairs between them collide.
    const chairs = validatePlan(plan([table('a', 2, 2), table('b', 3.4, 2)]), SETTINGS);
    expect(chairs).toMatchObject([
      { code: 'overlap', severity: 'error', message: 'Las mesas a y b se solapan' },
    ]);
  });

  it('tables pushed together are a join, not an overlap', () => {
    expect(validatePlan(plan([table('a', 2, 2), table('b', 2.8, 2)]), SETTINGS)).toEqual([]);
  });

  it('a round table pushed against a square takes its chair: not a join, not an overlap', () => {
    const touching = plan([
      table('a', 2, 2),
      table('r', 2.8, 2, { shape: 'round', widthM: 0.8, depthM: 0.8 }),
    ]);
    expect(hardErrors(validatePlan(touching, SETTINGS))).toEqual([]);
    // Each loses the chair facing the other.
    expect(chairsInUse(touching, SETTINGS)).toBe(3 + 3);
    // Their tops into each other is an overlap.
    const into = plan([
      table('a', 2, 2),
      table('r', 2.7, 2, { shape: 'round', widthM: 0.8, depthM: 0.8 }),
    ]);
    expect(codes(hardErrors(validatePlan(into, SETTINGS)))).toEqual(['overlap']);
  });

  it('T and L arrangements are valid: covered or colliding chairs are simply not placed', () => {
    // A square flush with the end of a 6-top's long side.
    const t = plan([rect6('a', 3, 3), table('b', 2.6, 2.2)]);
    expect(hardErrors(validatePlan(t, SETTINGS))).toEqual([]);
    // An L: a and b side by side, c under b; a's bottom chair and c's left chair collide, one stays.
    const l = plan([table('a', 2, 2), table('b', 2.8, 2), table('c', 2.8, 2.8)]);
    expect(hardErrors(validatePlan(l, SETTINGS))).toEqual([]);
    // a: 3 (right under b), b: 2 (left under a, bottom under c), c: 2 (top under b, left on a's).
    expect(chairsInUse(l, SETTINGS)).toBe(7);
  });

  it('a table on an obstacle is an error', () => {
    const issues = validatePlan(
      plan([table('a', 2, 2)], { obstacles: [column('c1', 1.9, 1.9)] }),
      SETTINGS,
    );
    expect(issues).toContainEqual(expect.objectContaining({ code: 'overlap', ids: ['a', 'c1'] }));
    expect(issues.find((i) => i.code === 'overlap')!.message).toBe(
      'La mesa a choca con una columna',
    );
  });

  it('repeated labels and a minimum above the maximum are errors', () => {
    const issues = validatePlan(
      plan([table('a', 2, 2, { label: '1' }), table('b', 5, 2, { label: '1 ', minCovers: 5 })]),
      SETTINGS,
    );
    expect(codes(issues)).toEqual(['duplicate_label', 'min_gt_max']);
    expect(issues.find((i) => i.code === 'duplicate_label')!.ids).toEqual(['a', 'b']);
  });

  it('warns about an aisle narrower than the minimum, with the measure', () => {
    // Chairs 0.5 m apart: 2 + 0.85 + 0.5 + 0.85.
    const issues = validatePlan(plan([table('a', 2, 2), table('b', 4.2, 2)]), SETTINGS);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'aisle', severity: 'warning', ids: ['a', 'b'] });
    expect(issues[0]!.measure!.distanceM).toBeCloseTo(0.5, 6);
    expect(issues[0]!.message).toBe('Solo 0,50 m entre las mesas a y b (mínimo 0,75 m)');
    expect(hardErrors(issues)).toEqual([]);
  });

  it('warns about chairs too close to a wall or an obstacle', () => {
    const wall = validatePlan(plan([table('a', 1.1, 4)]), SETTINGS);
    expect(wall).toMatchObject([{ code: 'wall_clearance', ids: ['a'] }]);
    expect(wall[0]!.measure!.distanceM).toBeCloseTo(0.25, 6);
    const obstacle = validatePlan(
      plan([table('a', 4, 4)], { obstacles: [column('c1', 5.1, 3.8)] }),
      SETTINGS,
    );
    expect(obstacle).toMatchObject([{ code: 'wall_clearance', ids: ['a', 'c1'] }]);
  });

  it('a table side without chairs may stand against the wall', () => {
    // A 2-top with its chairs on top and bottom, its left edge on the wall.
    const two = table('a', 0.35, 4, { widthM: 0.7, depthM: 0.7, seats: 2 });
    expect(validatePlan(plan([two]), SETTINGS)).toEqual([]);
  });

  it('warns when an accessible table has no 1.20 m way to a wall', () => {
    const boxedIn = plan(
      [
        table('acc', 5, 4, { accessible: true }),
        // A ring of tables close around it.
        table('n', 5, 2.3),
        table('s', 5, 5.7),
        table('w', 3.3, 4),
        table('e', 6.7, 4),
      ],
      { widthM: 10, depthM: 8 },
    );
    const issues = validatePlan(boxedIn, { ...SETTINGS, aisleMinM: 0 });
    expect(issues.filter((i) => i.code === 'accessible_route')).toMatchObject([{ ids: ['acc'] }]);
    const open = validatePlan(plan([table('acc', 5, 4, { accessible: true })]), SETTINGS);
    expect(open).toEqual([]);
  });

  it('warns when the seats exceed the capacity of the room', () => {
    // 4 × 4 m = 16 m² → 10 diners at 1.5 m² each; two 6-tops seat 12.
    const small = plan([rect6('a', 1.5, 1.2), rect6('b', 1.5, 2.9)], { widthM: 4, depthM: 4 });
    const issues = validatePlan(small, { ...SETTINGS, aisleMinM: 0, wallClearanceM: 0 });
    expect(issues).toMatchObject([{ code: 'capacity', severity: 'warning', ids: [] }]);
    expect(issues[0]!.message).toBe('12 plazas superan el aforo de 10 (1,50 m² por comensal)');
  });

  it('warns when the chairs placed exceed the inventory (0 means not set)', () => {
    const tables = [table('a', 2, 2), table('b', 2.8, 2), table('c', 6, 6)];
    // a and b pushed together: 6 chairs there, 4 at c.
    expect(chairsInUse(plan(tables), SETTINGS)).toBe(10);
    expect(codes(validatePlan(plan(tables, { chairsInventory: 9 }), SETTINGS))).toEqual([
      'chairs_inventory',
    ]);
    expect(validatePlan(plan(tables, { chairsInventory: 10 }), SETTINGS)).toEqual([]);
    expect(validatePlan(plan(tables, { chairsInventory: 0 }), SETTINGS)).toEqual([]);
  });

  it('warns about unknown zones and combinations naming missing tables', () => {
    const issues = validatePlan(
      plan([table('a', 2, 2, { zoneId: 'nowhere' })], {
        combos: [{ id: 'm', tableIds: ['a', 'ghost'], minCovers: 2, maxCovers: 4, enabled: true }],
      }),
      SETTINGS,
    );
    expect(codes(issues)).toEqual(['combo_unknown_table', 'unknown_zone']);
  });

  it('a combination with its minimum above its maximum is an error', () => {
    const issues = validatePlan(
      plan([table('a', 2, 2), table('b', 2.8, 2)], {
        combos: [{ id: 'm', tableIds: ['a', 'b'], minCovers: 7, maxCovers: 6, enabled: true }],
      }),
      SETTINGS,
    );
    expect(hardErrors(issues)).toMatchObject([{ code: 'min_gt_max', ids: ['m', 'a', 'b'] }]);
  });

  it('checks a turned table by its turned footprint', () => {
    // A 6-top turned 90° near the right wall: its chairs reach 0.85 m from its centre in x.
    expect(
      codes(hardErrors(validatePlan(plan([rect6('a', 11.5, 4, { rotation: 90 })]), SETTINGS))),
    ).toEqual(['out_of_room']);
    expect(validatePlan(plan([rect6('a', 10.7, 4, { rotation: 90 })]), SETTINGS)).toEqual([]);
  });
});

describe('tablePlacementIssues', () => {
  it('reports only the issues of one table, like the full check', () => {
    const p = plan([table('a', 2, 2), table('b', 4.2, 2), table('c', 8, 6), table('d', 10.2, 6)]);
    const all = validatePlan(p, SETTINGS);
    expect(codes(all)).toEqual(['aisle', 'aisle']);
    expect(tablePlacementIssues(p, 'a', SETTINGS)).toEqual(all.filter((i) => i.ids.includes('a')));
    expect(tablePlacementIssues(p, 'missing', SETTINGS)).toEqual([]);
  });
});

describe('formatMetres', () => {
  it('writes two decimals with a comma', () => {
    expect(formatMetres(0.5)).toBe('0,50');
    expect(formatMetres(1.234)).toBe('1,23');
  });
});
