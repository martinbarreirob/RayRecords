import { describe, expect, it } from 'vitest';
import { generateLayout, defaultMinCovers } from './generate';
import { SETTINGS } from './test-fixtures';
import { hardErrors } from './validate';

const inventory = [
  { shape: 'square' as const, widthM: 0.8, depthM: 0.8, seats: 4, count: 6 },
  { shape: 'rect' as const, widthM: 1.6, depthM: 0.8, seats: 6, count: 2 },
  { shape: 'round' as const, widthM: 0.9, depthM: 0.9, seats: 4, count: 2 },
];

describe('generateLayout', () => {
  it('places a whole inventory in a room that has the space, without errors or clearance problems', () => {
    const result = generateLayout({ widthM: 12, depthM: 8, inventory, settings: SETTINGS });
    expect(result.placed).toBe(10);
    expect(result.notPlaced).toEqual([]);
    expect(result.chairsUsed).toBe(6 * 4 + 2 * 6 + 2 * 4);
    expect(result.issues.filter((i) => i.code !== 'capacity')).toEqual([]);
    // Largest first: the two 6-tops lead and labels follow the placing order.
    expect(result.plan.tables.slice(0, 2).map((t) => [t.label, t.shape, t.minCovers])).toEqual([
      ['1', 'rect', 2],
      ['2', 'rect', 2],
    ]);
    expect(result.plan.tables.find((t) => t.shape === 'round')).toMatchObject({
      depthM: 0.9,
      joinable: false,
    });
  });

  it('reports what does not fit in the room', () => {
    const result = generateLayout({ widthM: 4, depthM: 4, inventory, settings: SETTINGS });
    expect(result.placed).toBeLessThan(10);
    expect(result.notPlaced.every((n) => n.reason === 'No cabe en la sala')).toBe(true);
    expect(result.placed + result.notPlaced.reduce((s, n) => s + n.count, 0)).toBe(10);
    expect(hardErrors(result.issues)).toEqual([]);
  });

  it('stops when the chairs run out', () => {
    const result = generateLayout({
      widthM: 12,
      depthM: 8,
      inventory,
      settings: SETTINGS,
      chairsInventory: 20,
    });
    expect(result.chairsUsed).toBeLessThanOrEqual(20);
    expect(result.notPlaced.some((n) => n.reason === 'No quedan sillas')).toBe(true);
    expect(result.plan.chairsInventory).toBe(20);
  });

  it('keeps clear of obstacles', () => {
    const result = generateLayout({
      widthM: 8,
      depthM: 6,
      inventory: [{ shape: 'square', widthM: 0.8, depthM: 0.8, seats: 4, count: 4 }],
      obstacles: [{ id: 'barra', kind: 'bar', rect: { x: 0, y: 0, w: 3, h: 1 }, rotation: 0 }],
      settings: SETTINGS,
    });
    expect(result.placed).toBe(4);
    for (const t of result.plan.tables) expect(t.x > 3.9 || t.y > 2.29).toBe(true);
    expect(result.issues.filter((i) => i.code !== 'capacity')).toEqual([]);
  });

  it('suggests half the seats less one as the minimum', () => {
    expect([1, 2, 4, 6, 8].map(defaultMinCovers)).toEqual([1, 1, 1, 2, 3]);
  });
});
