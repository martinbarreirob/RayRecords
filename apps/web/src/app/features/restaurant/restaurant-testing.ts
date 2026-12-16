import {
  DEFAULT_RESTAURANT_SETTINGS,
  type Plan,
  type PlanData,
  type Reservation,
  type RestaurantSettings,
  type Table,
} from '@rayrecords/shared';

/** Test data of the restaurant screens: a small room, its tables and reservations. */

export const SETTINGS: RestaurantSettings = structuredClone(
  DEFAULT_RESTAURANT_SETTINGS,
) as RestaurantSettings;

export function table(id: string, x: number, y: number, extra: Partial<Table> = {}): Table {
  return {
    id,
    label: id.replace(/^t/, ''),
    shape: 'square',
    widthM: 0.8,
    depthM: 0.8,
    x,
    y,
    rotation: 0,
    seats: 4,
    minCovers: 2,
    maxCovers: 4,
    zoneId: null,
    joinable: true,
    movable: true,
    accessible: false,
    vip: false,
    priority: 0,
    ...extra,
  };
}

export function planData(extra: Partial<PlanData> = {}): PlanData {
  return {
    name: 'Sala',
    widthM: 10,
    depthM: 8,
    chairsInventory: 0,
    zones: [],
    obstacles: [],
    tables: [table('t1', 2, 2), table('t2', 5, 2), table('t3', 2, 5)],
    combos: [],
    ...extra,
  };
}

export function plan(id = 'a'.repeat(24), extra: Partial<Plan> = {}): Plan {
  return {
    ...planData(),
    id,
    isDefault: true,
    updatedAt: '2026-12-09T10:00:00.000Z',
    ...extra,
  };
}

let counter = 0;

export function reservation(extra: Partial<Reservation> = {}): Reservation {
  counter++;
  return {
    id: (extra.id ?? String(counter).padStart(24, '0')) as string,
    date: '2026-12-09',
    time: '21:00',
    serviceId: 'cena',
    partySize: 4,
    durationMinutes: 105,
    name: `Cliente ${counter}`,
    needs: { accessible: false, highChair: false, vip: false },
    status: 'confirmed',
    source: 'phone',
    tableIds: [],
    locked: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...extra,
  };
}

/** Ids `t-1`, `o-2`... in order, so new elements are predictable. */
export function counterIds() {
  let n = 0;
  return (prefix: string) => `${prefix}-${++n}`;
}
