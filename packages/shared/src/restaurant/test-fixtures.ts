import type { PlanData, RestaurantSettings, Table } from '../schemas/restaurant';
import type { PlannerReservation } from './assign';
import { DEFAULT_RESTAURANT_SETTINGS } from './constants';

/** Builders for the restaurant tests (not exported from the package). */

export const SETTINGS: RestaurantSettings = structuredClone(DEFAULT_RESTAURANT_SETTINGS);

export function table(id: string, x: number, y: number, extra: Partial<Table> = {}): Table {
  const shape = extra.shape ?? 'square';
  const seats = extra.seats ?? 4;
  return {
    id,
    label: extra.label ?? id,
    shape,
    widthM: 0.8,
    depthM: 0.8,
    x,
    y,
    rotation: 0,
    seats,
    minCovers: 1,
    maxCovers: seats,
    zoneId: null,
    joinable: shape !== 'round',
    movable: true,
    accessible: false,
    vip: false,
    priority: 0,
    ...extra,
  };
}

/** A 6-top: 1.6 × 0.8 m, two chairs on each long side and one at each end. */
export const rect6 = (id: string, x: number, y: number, extra: Partial<Table> = {}) =>
  table(id, x, y, { shape: 'rect', widthM: 1.6, depthM: 0.8, seats: 6, minCovers: 3, ...extra });

export function plan(tables: Table[], extra: Partial<PlanData> = {}): PlanData {
  return {
    name: 'Prueba',
    widthM: 12,
    depthM: 8,
    chairsInventory: 0,
    zones: [],
    obstacles: [],
    tables,
    combos: [],
    ...extra,
  };
}

let counter = 0;

export function reservation(
  time: string,
  partySize: number,
  extra: Partial<PlannerReservation> = {},
): PlannerReservation {
  counter++;
  return {
    id: extra.id ?? `r${String(counter).padStart(4, '0')}`,
    time,
    partySize,
    durationMinutes: 90,
    status: 'confirmed',
    tableIds: [],
    locked: false,
    needs: { accessible: false, vip: false },
    zoneId: null,
    ...extra,
  };
}

/** Seeded generator (mulberry32), so generated scenarios are the same on every run. */
export function rng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) };
}

/**
 * A big room: 40 tables in 5 rows of 8 (4-tops, 2-tops, round tables and 6-tops), with pairs of
 * squares pushed together so there are combinations, and 120 dinner reservations from 20:00 to 22:45.
 */
export function bigScenario(seed = 7): { plan: PlanData; reservations: PlannerReservation[] } {
  type Kind = {
    make: (id: string, x: number, y: number, extra: Partial<Table>) => Table;
    half: number;
    touch?: boolean;
  };
  const sq4: Kind = { make: (id, x, y, e) => table(id, x, y, e), half: 0.4 };
  const sq2: Kind = { make: (id, x, y, e) => table(id, x, y, { seats: 2, ...e }), half: 0.4 };
  const round4: Kind = {
    make: (id, x, y, e) => table(id, x, y, { shape: 'round', widthM: 0.9, depthM: 0.9, ...e }),
    half: 0.45,
  };
  const six: Kind = { make: (id, x, y, e) => rect6(id, x, y, e), half: 0.8 };
  const pattern: Kind[] = [
    sq4,
    { ...sq4, touch: true },
    round4,
    six,
    sq2,
    { ...sq2, touch: true },
    six,
    round4,
  ];
  const tables: Table[] = [];
  let width = 0;
  for (let row = 0; row < 5; row++) {
    const y = 1.4 + row * 2.6;
    let x = 0.45;
    let previousHalf = 0;
    pattern.forEach((kind, col) => {
      const n = tables.length + 1;
      // Touching squares share an edge; the rest keep chairs (0.45) and the aisle (0.75) apart.
      x += kind.touch
        ? previousHalf + kind.half
        : previousHalf + kind.half + (col === 0 ? 0.45 : 1.7);
      tables.push(
        kind.make(`t${n}`, Math.round(x * 100) / 100, y, {
          label: String(n),
          accessible: n % 9 === 0,
          vip: n % 13 === 0,
          zoneId: row < 2 ? 'terraza' : 'sala',
        }),
      );
      previousHalf = kind.half;
    });
    width = Math.max(width, x + previousHalf + 0.9);
  }
  const r = rng(seed);
  const reservations: PlannerReservation[] = [];
  for (let i = 0; i < 120; i++) {
    const party = [2, 2, 2, 3, 4, 4, 5, 6, 2, 4, 8, 3][r.int(0, 11)]!;
    const minute = 20 * 60 + r.int(0, 11) * 15;
    reservations.push({
      id: `b${String(i).padStart(3, '0')}`,
      time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
      partySize: party,
      durationMinutes: party <= 2 ? 90 : party <= 4 ? 105 : party <= 6 ? 120 : 150,
      status: 'confirmed',
      tableIds: [],
      locked: false,
      needs: { accessible: i % 17 === 0, vip: i % 23 === 0 },
      zoneId: i % 5 === 0 ? 'terraza' : null,
    });
  }
  const widthM = Math.ceil(width);
  return {
    plan: plan(tables, {
      widthM,
      depthM: 14,
      zones: [
        { id: 'terraza', name: 'Terraza', color: '#d9f2ee', rect: { x: 0, y: 0, w: widthM, h: 5 } },
        { id: 'sala', name: 'Sala', color: '#ededed', rect: { x: 0, y: 5, w: widthM, h: 9 } },
      ],
    }),
    reservations,
  };
}
