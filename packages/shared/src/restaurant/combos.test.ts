import { describe, expect, it } from 'vitest';
import {
  blockedChairs,
  comboSeats,
  connectedSets,
  deriveCombos,
  findAdjacency,
  planModel,
  seatingOptions,
  singleCapacity,
  tableModel,
  tableSetKey,
} from './combos';
import { SETTINGS, plan, rect6, table } from './test-fixtures';

const adjacent = (
  a: Parameters<typeof tableModel>[0],
  b: Parameters<typeof tableModel>[0],
  gap = 0.3,
) => findAdjacency(tableModel(a, 0), tableModel(b, 1), gap);

describe('findAdjacency', () => {
  it('joins two touching squares along the shared edge, each losing that chair', () => {
    const result = adjacent(table('a', 2, 2), table('b', 2.8, 2));
    expect(result).toMatchObject({ sideA: 'right', sideB: 'left', lostA: [1], lostB: [3] });
    expect(result!.gap).toBeCloseTo(0, 6);
  });

  it('accepts a gap up to the join gap (plus the 1.5 cm placement tolerance) and no more', () => {
    expect(adjacent(table('a', 2, 2), table('b', 3.1, 2))).not.toBeNull();
    expect(adjacent(table('a', 2, 2), table('b', 3.11, 2))).not.toBeNull();
    expect(adjacent(table('a', 2, 2), table('b', 3.12, 2))).toBeNull();
  });

  it('needs the edges to overlap along 60 % of the shorter one', () => {
    // Shifted 0.3 m: 0.5 m of 0.8 shared (62 %).
    expect(adjacent(table('a', 2, 2), table('b', 2.8, 2.3))).not.toBeNull();
    // Shifted 0.4 m: 0.4 m shared (50 %).
    expect(adjacent(table('a', 2, 2), table('b', 2.8, 2.4))).toBeNull();
  });

  it('never joins round tables or tables marked not joinable', () => {
    const round = table('r', 2.8, 2, { shape: 'round', widthM: 0.8, depthM: 0.8 });
    expect(adjacent(table('a', 2, 2), round)).toBeNull();
    expect(adjacent(table('a', 2, 2), table('b', 2.8, 2, { joinable: false }))).toBeNull();
  });

  it('needs parallel edges: a quarter turn is fine, 30° is not', () => {
    expect(adjacent(rect6('a', 2, 2), rect6('b', 3.2, 2.4, { rotation: 90 }))).not.toBeNull();
    expect(adjacent(table('a', 2, 2), table('b', 2.85, 2, { rotation: 30 }))).toBeNull();
  });

  it('works for tables turned together', () => {
    // Two squares side by side along a 45° line.
    const d = 0.8 / Math.SQRT2;
    const result = adjacent(
      table('a', 2, 2, { rotation: 45 }),
      table('b', 2 + d, 2 + d, { rotation: 45 }),
    );
    expect(result).not.toBeNull();
    expect(result!.lostA).toHaveLength(1);
  });

  it('two 6-tops end to end lose one chair each', () => {
    const result = adjacent(rect6('a', 2, 2), rect6('b', 3.6, 2));
    expect(result).toMatchObject({ sideA: 'right', sideB: 'left' });
    expect(result!.lostA).toHaveLength(1);
    expect(result!.lostB).toHaveLength(1);
  });

  it('a square against half of a long side takes only the chair in front of it', () => {
    const result = adjacent(rect6('a', 2, 2), table('b', 1.6, 2.8));
    expect(result).toMatchObject({ sideA: 'bottom', sideB: 'top' });
    expect(result!.lostA).toHaveLength(1);
    expect(result!.lostB).toHaveLength(1);
  });
});

describe('blocked chairs and single capacity', () => {
  it('a table pushed against another loses the chairs under it', () => {
    const models = planModel(
      plan([table('a', 2, 2), table('b', 2.8, 2), table('c', 6, 6)]),
      SETTINGS,
    );
    expect(models.blocked.map((set) => set.size)).toEqual([1, 1, 0]);
    expect(singleCapacity(models.models[0]!.table, models.blocked[0]!)).toBe(3);
    expect(singleCapacity(models.models[2]!.table, models.blocked[2]!)).toBe(4);
  });

  it('two-tops side by side lose nothing: their chairs face the other way', () => {
    const two = (id: string, x: number) => table(id, x, 2, { widthM: 0.7, depthM: 0.7, seats: 2 });
    const models = planModel(plan([two('a', 2), two('b', 2.7)]), SETTINGS);
    expect(blockedChairs(models.models).map((s) => s.size)).toEqual([0, 0]);
    expect(deriveCombos(plan([two('a', 2), two('b', 2.7)]), SETTINGS)).toMatchObject([
      { tableIds: ['a', 'b'], minCovers: 3, maxCovers: 4 },
    ]);
  });

  it('never goes above maxCovers', () => {
    const t = table('a', 2, 2, { maxCovers: 3 });
    expect(singleCapacity(t, new Set())).toBe(3);
  });
});

describe('connectedSets', () => {
  it('lists each connected set of 2..k once', () => {
    // A path 0-1-2-3.
    const sets = connectedSets([[1], [0, 2], [1, 3], [2]], 3);
    expect(sets.map((s) => s.join(''))).toEqual(['01', '12', '23', '012', '123']);
  });
});

describe('deriveCombos', () => {
  const row = plan([table('a', 2, 2), table('b', 2.8, 2), table('c', 3.6, 2), table('far', 8, 6)]);

  it('makes every connected set of adjacent tables up to maxComboTables', () => {
    const combos = deriveCombos(row, SETTINGS);
    expect(combos.map((c) => `${c.tableIds.join('+')} ${c.minCovers}-${c.maxCovers}`)).toEqual([
      // b loses both side chairs once a and c are against it.
      'a+b 3-5',
      'b+c 3-5',
      'a+b+c 3-8',
    ]);
    expect(combos.every((c) => c.source === 'auto' && c.enabled)).toBe(true);
    expect(combos[2]!.id).toBe('auto:a+b+c');
  });

  it('stops at maxComboTables', () => {
    const combos = deriveCombos(row, { ...SETTINGS, maxComboTables: 2 });
    expect(combos.map((c) => c.tableIds.join('+'))).toEqual(['a+b', 'b+c']);
  });

  it('two 6-tops end to end seat 10', () => {
    const combos = deriveCombos(plan([rect6('a', 2, 2), rect6('b', 3.6, 2)]), SETTINGS);
    expect(combos).toMatchObject([{ tableIds: ['a', 'b'], minCovers: 6, maxCovers: 10 }]);
  });

  it('a hand entry overrides the automatic one with the same tables', () => {
    const combos = deriveCombos(
      {
        ...row,
        combos: [{ id: 'm1', tableIds: ['b', 'a'], minCovers: 4, maxCovers: 6, enabled: true }],
      },
      SETTINGS,
    );
    expect(combos[0]).toMatchObject({
      id: 'm1',
      tableIds: ['a', 'b'],
      minCovers: 4,
      maxCovers: 6,
      source: 'override',
      seats: 5,
    });
  });

  it('a disabled entry removes the combination from the options', () => {
    const disabled = {
      ...row,
      combos: [{ id: 'm1', tableIds: ['a', 'b', 'c'], minCovers: 3, maxCovers: 8, enabled: false }],
    };
    expect(deriveCombos(disabled, SETTINGS).find((c) => c.id === 'm1')?.enabled).toBe(false);
    expect(
      seatingOptions(disabled, SETTINGS).some((o) => o.key === tableSetKey(['a', 'b', 'c'])),
    ).toBe(false);
  });

  it('adds hand entries of tables that are not adjacent, and skips unknown tables', () => {
    const combos = deriveCombos(
      {
        ...row,
        combos: [
          { id: 'm2', tableIds: ['far', 'a'], minCovers: 5, maxCovers: 8, enabled: true },
          { id: 'm3', tableIds: ['a', 'ghost'], minCovers: 5, maxCovers: 8, enabled: true },
        ],
      },
      SETTINGS,
    );
    expect(combos.find((c) => c.id === 'm2')).toMatchObject({
      tableIds: ['a', 'far'],
      source: 'manual',
      seats: 7,
    });
    expect(combos.find((c) => c.id === 'm3')).toBeUndefined();
  });

  it('counts the chairs once when a joined chair is also blocked', () => {
    const model = planModel(row, SETTINGS);
    expect(comboSeats(model, [0, 1])).toBe(5);
    expect(comboSeats(model, [0, 1, 2])).toBe(8);
  });
});

describe('seatingOptions', () => {
  it('offers each table with its free chairs and every enabled combination', () => {
    const options = seatingOptions(plan([table('a', 2, 2), table('b', 2.8, 2)]), SETTINGS);
    expect(options.map((o) => `${o.key} ${o.minCovers}-${o.maxCovers} ${o.combo}`)).toEqual([
      'a 1-3 false',
      'b 1-3 false',
      'a+b 4-6 true',
    ]);
  });
});
