import type { Obstacle, PlanData, RestaurantSettings, Table } from '../schemas/restaurant';
import type { TableShape } from './constants';
import { boxesNear, obstaclePolygon, boxOf, round2, tableFootprint, type Box } from './geometry';
import { validatePlan, type PlanIssue } from './validate';

/**
 * «Distribuir automáticamente»: places an inventory of tables in an empty room. Largest tables first,
 * each at the first free spot scanning row by row from the top-left corner, so equal tables end up
 * in rows; every footprint (table and chairs) keeps the aisle to the others and the wall clearance to
 * walls and obstacles. Zones are left empty for the user to draw. What does not fit (or has no chairs
 * left in the inventory) is reported.
 */

export interface InventoryItem {
  shape: TableShape;
  widthM: number;
  depthM: number;
  seats: number;
  count: number;
}

export interface GenerateLayoutInput {
  widthM: number;
  depthM: number;
  inventory: readonly InventoryItem[];
  obstacles?: readonly Obstacle[];
  settings: Pick<
    RestaurantSettings,
    'joinGapM' | 'aisleMinM' | 'wallClearanceM' | 'accessibleAisleM' | 'm2PerDiner'
  >;
  /** Chairs available; 0 or missing means no limit. */
  chairsInventory?: number;
  name?: string;
}

export interface GenerateLayoutResult {
  plan: PlanData;
  placed: number;
  notPlaced: (InventoryItem & { reason: string })[];
  chairsUsed: number;
  issues: PlanIssue[];
}

/** Grid of the scan, in metres. */
const STEP_M = 0.05;

/** A sensible minimum for a table: half its seats less one (a 6-top is not sold to one person). */
export function defaultMinCovers(seats: number): number {
  return Math.max(1, Math.ceil(seats / 2) - 1);
}

export function generateLayout(input: GenerateLayoutInput): GenerateLayoutResult {
  const { widthM, depthM, settings } = input;
  const obstacles = [...(input.obstacles ?? [])];
  const obstacleBoxes = obstacles.map((o) => boxOf([obstaclePolygon(o)]));
  const aisle = settings.aisleMinM;
  const wall = settings.wallClearanceM;
  const chairLimit =
    input.chairsInventory && input.chairsInventory > 0 ? input.chairsInventory : Infinity;

  // One entry per table, largest footprint first; equal ones keep the inventory order.
  const queue = input.inventory
    .flatMap((item, order) =>
      Array.from({ length: Math.max(0, Math.floor(item.count)) }, () => ({ item, order })),
    )
    .map((entry) => {
      const box = tableFootprint(draft(entry.item, 0, 0, '')).box;
      return { ...entry, area: (box.maxX - box.minX) * (box.maxY - box.minY), box };
    })
    .sort((a, b) => b.area - a.area || b.item.seats - a.item.seats || a.order - b.order);

  const tables: Table[] = [];
  const placedBoxes: Box[] = [];
  const missing = new Map<number, InventoryItem & { reason: string }>();
  let chairsUsed = 0;
  const skip = (order: number, item: InventoryItem, reason: string) => {
    const entry = missing.get(order) ?? { ...item, count: 0, reason };
    entry.count++;
    missing.set(order, entry);
  };

  for (const { item, order, box } of queue) {
    if (chairsUsed + item.seats > chairLimit) {
      skip(order, item, 'No quedan sillas');
      continue;
    }
    const spot = firstFreeSpot(box, widthM, depthM, wall, aisle, placedBoxes, obstacleBoxes);
    if (!spot) {
      skip(order, item, 'No cabe en la sala');
      continue;
    }
    const n = tables.length + 1;
    const table = draft(item, spot.x, spot.y, String(n));
    tables.push(table);
    placedBoxes.push(tableFootprint(table).box);
    chairsUsed += item.seats;
  }

  const plan: PlanData = {
    name: input.name ?? 'Distribución automática',
    widthM,
    depthM,
    chairsInventory: Number.isFinite(chairLimit) ? chairLimit : 0,
    zones: [],
    obstacles,
    tables,
    combos: [],
  };
  return {
    plan,
    placed: tables.length,
    notPlaced: [...missing.entries()].sort(([a], [b]) => a - b).map(([, entry]) => entry),
    chairsUsed,
    issues: validatePlan(plan, settings),
  };
}

function draft(item: InventoryItem, x: number, y: number, label: string): Table {
  const round = item.shape === 'round';
  return {
    id: `t${label}`,
    label,
    shape: item.shape,
    widthM: item.widthM,
    depthM: round ? item.widthM : item.depthM,
    x,
    y,
    rotation: 0,
    seats: item.seats,
    minCovers: Math.min(defaultMinCovers(item.seats), item.seats),
    maxCovers: item.seats,
    zoneId: null,
    joinable: !round,
    movable: true,
    accessible: false,
    vip: false,
    priority: 0,
  };
}

/**
 * The first centre, row by row, where a footprint box (`box`, measured from a table at 0,0) fits:
 * inside the room by the wall clearance, `aisle` from every placed box and the wall clearance from
 * every obstacle. A collision jumps past the box hit instead of creeping along the grid.
 */
function firstFreeSpot(
  box: Box,
  widthM: number,
  depthM: number,
  wall: number,
  aisle: number,
  placed: readonly Box[],
  obstacles: readonly Box[],
): { x: number; y: number } | null {
  const snap = (v: number) => Math.ceil(v / STEP_M - 1e-9) * STEP_M;
  const x0 = snap(wall - box.minX);
  const x1 = widthM - wall - box.maxX;
  const y0 = snap(wall - box.minY);
  const y1 = depthM - wall - box.maxY;
  for (let y = y0; y <= y1 + 1e-9; y += STEP_M) {
    let x = x0;
    while (x <= x1 + 1e-9) {
      const at = { minX: x + box.minX, maxX: x + box.maxX, minY: y + box.minY, maxY: y + box.maxY };
      // A hair under the margin, so a gap of exactly the aisle counts as enough.
      const hit =
        placed.find((p) => boxesNear(at, p, aisle - 1e-6)) ??
        obstacles.find((o) => boxesNear(at, o, wall - 1e-6));
      if (!hit) return { x: round2(x), y: round2(y) };
      const margin = placed.includes(hit) ? aisle : wall;
      x = Math.max(x + STEP_M, snap(hit.maxX + margin - box.minX));
    }
  }
  return null;
}
