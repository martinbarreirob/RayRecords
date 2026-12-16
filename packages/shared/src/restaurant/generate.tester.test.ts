import { describe, expect, it } from 'vitest';
import type { Obstacle } from '../schemas/restaurant';
import { generateLayout, type InventoryItem } from './generate';
import { SETTINGS, rng } from './test-fixtures';
import { chairsInUse } from './validate';

/*
 * generateLayout on random rooms, inventories and obstacles: never an overlap or a table outside,
 * clearances kept, the chairs inventory respected, and every table either placed or reported.
 */

const SHAPES: InventoryItem[] = [
  { shape: 'square', widthM: 0.8, depthM: 0.8, seats: 4, count: 0 },
  { shape: 'square', widthM: 0.7, depthM: 0.7, seats: 2, count: 0 },
  { shape: 'rect', widthM: 1.6, depthM: 0.8, seats: 6, count: 0 },
  { shape: 'rect', widthM: 2.2, depthM: 0.9, seats: 8, count: 0 },
  { shape: 'round', widthM: 1.2, depthM: 1.2, seats: 6, count: 0 },
  { shape: 'round', widthM: 0.8, depthM: 0.8, seats: 3, count: 0 },
];

describe('generateLayout (tester)', () => {
  it('random rooms: no errors, no clearance warnings, inventory kept, everything accounted for', () => {
    const problems: string[] = [];
    for (let seed = 1; seed <= 150; seed++) {
      const r = rng(seed);
      const widthM = 3 + r.int(0, 17);
      const depthM = 3 + r.int(0, 12);
      const inventory = SHAPES.map((s) => ({ ...s, count: r.int(0, 6) }));
      const obstacles: Obstacle[] = Array.from({ length: r.int(0, 3) }, (_, i) => ({
        id: `o${i}`,
        kind: 'column' as const,
        rect: {
          x: 0.3 + r.next() * (widthM - 1.2),
          y: 0.3 + r.next() * (depthM - 1.2),
          w: 0.4,
          h: 0.4,
        },
        rotation: r.next() < 0.3 ? 45 : 0,
      }));
      const chairsInventory = r.next() < 0.4 ? r.int(0, 60) : undefined;
      const result = generateLayout({
        widthM,
        depthM,
        inventory,
        obstacles,
        settings: SETTINGS,
        ...(chairsInventory !== undefined && { chairsInventory }),
      });
      const total = inventory.reduce((s, i) => s + i.count, 0);
      const missing = result.notPlaced.reduce((s, i) => s + i.count, 0);
      if (result.placed + missing !== total) problems.push(`seed ${seed}: count mismatch`);
      const bad = result.issues.filter(
        (i) => i.severity === 'error' || i.code === 'aisle' || i.code === 'wall_clearance',
      );
      if (bad.length) problems.push(`seed ${seed}: ${bad.map((i) => i.message).join(' | ')}`);
      if (chairsInventory && result.chairsUsed > chairsInventory)
        problems.push(`seed ${seed}: chairs ${result.chairsUsed} > ${chairsInventory}`);
      if (chairsInUse(result.plan, SETTINGS) !== result.chairsUsed)
        problems.push(`seed ${seed}: chairsUsed differs from the chairs placed`);
      const labels = new Set(result.plan.tables.map((t) => t.label));
      if (labels.size !== result.plan.tables.length) problems.push(`seed ${seed}: repeated labels`);
    }
    expect(problems).toEqual([]);
  });

  it('an empty inventory and a room too small for anything never throw', () => {
    expect(
      generateLayout({ widthM: 10, depthM: 10, inventory: [], settings: SETTINGS }).placed,
    ).toBe(0);
    const tiny = generateLayout({
      widthM: 3,
      depthM: 3,
      inventory: [{ shape: 'rect', widthM: 6, depthM: 1, seats: 20, count: 2 }],
      settings: SETTINGS,
    });
    expect(tiny.placed).toBe(0);
    expect(tiny.notPlaced).toEqual([
      expect.objectContaining({ count: 2, reason: 'No cabe en la sala' }),
    ]);
  });

  it('when the chairs run out, smaller tables that still have chairs are placed', () => {
    const result = generateLayout({
      widthM: 20,
      depthM: 10,
      inventory: [
        { shape: 'rect', widthM: 1.6, depthM: 0.8, seats: 6, count: 2 },
        { shape: 'square', widthM: 0.7, depthM: 0.7, seats: 2, count: 2 },
      ],
      chairsInventory: 10,
      settings: SETTINGS,
    });
    expect(result.chairsUsed).toBe(10);
    expect(result.placed).toBe(3);
  });
});
