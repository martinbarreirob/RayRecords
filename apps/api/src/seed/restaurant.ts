import {
  DEFAULT_RESTAURANT_SETTINGS,
  DEFAULT_TIME_ZONE,
  addDays,
  serviceAt,
  todayIn,
  turnMinutesFor,
  type PlanData,
  type ReservationNeeds,
  type ReservationSource,
  type ReservationStatus,
  type Table,
} from '@rayrecords/shared';
import { ObjectId } from 'mongodb';
import type { ReservationDoc, RestaurantPlanDoc, RestaurantSettingsDoc } from '../db/documents';

/**
 * The sample restaurant: a 14 × 10 m room with a bar and two columns, 18 tables in a dining room and
 * a terrace, and reservations for today and tomorrow (lunch and dinner). It is built so the planner
 * has real work: tonight a party of 10 does not fit any table or combination as the room stands
 * (the two 6-tops are apart), so «Proponer asignación» leaves it out and «Sugerir distribución»
 * pushes a table against another to seat it; there is also a party needing the accessible table, a
 * VIP and a reservation locked by hand.
 */

const square = (
  n: number,
  x: number,
  y: number,
  zoneId: string,
  extra: Partial<Table> = {},
): Table => ({
  id: `t${n}`,
  label: String(n),
  shape: 'square',
  widthM: 0.8,
  depthM: 0.8,
  x,
  y,
  rotation: 0,
  seats: 4,
  minCovers: 2,
  maxCovers: 4,
  zoneId,
  joinable: true,
  movable: true,
  accessible: false,
  vip: false,
  priority: 0,
  ...extra,
});

/** 0.7 m two-top: one chair on each long side, so two of them side by side make a 4. */
const twoTop = (n: number, x: number, y: number, zoneId: string, extra: Partial<Table> = {}) =>
  square(n, x, y, zoneId, {
    widthM: 0.7,
    depthM: 0.7,
    seats: 2,
    minCovers: 1,
    maxCovers: 2,
    ...extra,
  });

const round = (n: number, x: number, y: number, zoneId: string, extra: Partial<Table> = {}) =>
  square(n, x, y, zoneId, { shape: 'round', widthM: 0.9, depthM: 0.9, joinable: false, ...extra });

const sixTop = (n: number, x: number, y: number, zoneId: string, extra: Partial<Table> = {}) =>
  square(n, x, y, zoneId, {
    shape: 'rect',
    widthM: 1.6,
    depthM: 0.8,
    seats: 6,
    minCovers: 4,
    maxCovers: 6,
    ...extra,
  });

/**
 * The room. Rows keep 0.75 m between chairs and 0.45 m from the walls; pairs of squares stand
 * pushed together (each pair is a combination for 6), the two-tops 7 and 8 too (a 4).
 */
export function sampleRestaurantPlan(): PlanData {
  const sala = 'sala';
  const terraza = 'terraza';
  return {
    name: 'Sala principal',
    widthM: 14,
    depthM: 10,
    chairsInventory: 80,
    zones: [
      { id: sala, name: 'Sala', color: '#ededed', rect: { x: 0, y: 0, w: 10, h: 10 } },
      { id: terraza, name: 'Terraza', color: '#d9f2ee', rect: { x: 10, y: 0, w: 4, h: 10 } },
    ],
    obstacles: [
      { id: 'barra', kind: 'bar', rect: { x: 0, y: 8.6, w: 4.5, h: 1.4 }, rotation: 0 },
      { id: 'columna-1', kind: 'column', rect: { x: 3.7, y: 6.15, w: 0.4, h: 0.4 }, rotation: 0 },
      { id: 'columna-2', kind: 'column', rect: { x: 8.4, y: 3.65, w: 0.4, h: 0.4 }, rotation: 0 },
    ],
    tables: [
      // Dining room, first row: two pairs of squares and a 6-top between them.
      square(1, 1.35, 1.35, sala),
      square(2, 2.15, 1.35, sala),
      sixTop(3, 5, 1.35, sala),
      square(4, 7.85, 1.35, sala),
      square(5, 8.65, 1.35, sala),
      // Second row: two round tables (one VIP) and a pair of two-tops.
      round(6, 1.35, 3.85, sala),
      round(7, 3.9, 3.85, sala, { vip: true, priority: 2 }),
      twoTop(8, 5.95, 3.85, sala),
      twoTop(9, 6.65, 3.85, sala),
      // Third row: the other 6-top, a column and a pair of squares.
      sixTop(10, 1.7, 6.35, sala),
      square(11, 5.4, 6.35, sala),
      square(12, 6.2, 6.35, sala),
      // Terrace: a column of squares (the first two pushed together) and two two-tops.
      square(13, 11.1, 1.35, terraza),
      square(14, 11.1, 2.15, terraza),
      square(15, 11.1, 4.6, terraza),
      square(16, 11.1, 7.05, terraza, { accessible: true }),
      twoTop(17, 13.05, 1.25, terraza),
      twoTop(18, 13.05, 3.6, terraza),
    ],
    combos: [],
  };
}

interface SampleReservation {
  day: 0 | 1;
  time: string;
  party: number;
  name: string;
  phone?: string;
  status?: ReservationStatus;
  source?: ReservationSource;
  needs?: Partial<ReservationNeeds>;
  zoneId?: string;
  notes?: string;
  tableIds?: string[];
}

const SAMPLE_RESERVATIONS: SampleReservation[] = [
  // Today, lunch.
  { day: 0, time: '13:00', party: 2, name: 'Lucía Fernández', phone: '600 111 201' },
  {
    day: 0,
    time: '13:15',
    party: 4,
    name: 'Familia Ortega',
    phone: '600 111 202',
    needs: { highChair: true },
  },
  { day: 0, time: '13:30', party: 6, name: 'Comida de empresa Ibérica', phone: '600 111 203' },
  { day: 0, time: '13:30', party: 3, name: 'Marta Ruiz', phone: '600 111 204', zoneId: 'terraza' },
  {
    day: 0,
    time: '14:00',
    party: 2,
    name: 'Javier Molina',
    phone: '600 111 205',
    status: 'pending',
  },
  { day: 0, time: '14:00', party: 5, name: 'Andrés Castillo', phone: '600 111 206' },
  {
    day: 0,
    time: '14:15',
    party: 4,
    name: 'Elena Sanz',
    phone: '600 111 207',
    needs: { accessible: true },
  },
  { day: 0, time: '14:30', party: 2, name: 'Pablo Navarro', source: 'walk_in' },
  {
    day: 0,
    time: '14:30',
    party: 8,
    name: 'Cumpleaños Rocío',
    phone: '600 111 209',
    notes: 'Traen tarta',
  },
  { day: 0, time: '15:00', party: 2, name: 'Sara Gil', phone: '600 111 210', status: 'cancelled' },
  // Today, dinner: the party of 10 that needs a join, the VIP and a table locked by hand.
  { day: 0, time: '20:00', party: 2, name: 'Carlos Vidal', phone: '600 222 301' },
  {
    day: 0,
    time: '20:00',
    party: 4,
    name: 'Nuria Prieto',
    phone: '600 222 302',
    zoneId: 'terraza',
  },
  { day: 0, time: '20:30', party: 3, name: 'Hugo Romero', phone: '600 222 303' },
  {
    day: 0,
    time: '20:30',
    party: 2,
    name: 'Irene Campos',
    phone: '600 222 304',
    tableIds: ['t17'],
  },
  {
    day: 0,
    time: '21:00',
    party: 10,
    name: 'Cena de antiguos alumnos',
    phone: '600 222 305',
    notes: 'Una sola mesa, por favor',
  },
  {
    day: 0,
    time: '21:00',
    party: 4,
    name: 'Diego Herrero',
    phone: '600 222 306',
    needs: { vip: true },
  },
  { day: 0, time: '21:00', party: 6, name: 'Teresa Lozano', phone: '600 222 307' },
  {
    day: 0,
    time: '21:15',
    party: 2,
    name: 'Álvaro Medina',
    phone: '600 222 308',
    status: 'pending',
  },
  {
    day: 0,
    time: '21:15',
    party: 4,
    name: 'Beatriz Cano',
    phone: '600 222 309',
    needs: { accessible: true },
  },
  { day: 0, time: '21:30', party: 5, name: 'Raúl Garrido', phone: '600 222 310' },
  { day: 0, time: '21:30', party: 2, name: 'Clara Reyes', phone: '600 222 311', zoneId: 'terraza' },
  { day: 0, time: '22:00', party: 4, name: 'Óscar Pascual', phone: '600 222 312' },
  {
    day: 0,
    time: '22:00',
    party: 3,
    name: 'Silvia Marín',
    phone: '600 222 313',
    status: 'no_show',
  },
  { day: 0, time: '22:15', party: 2, name: 'Mario Iglesias', phone: '600 222 314' },
  // Tomorrow, lunch.
  { day: 1, time: '13:30', party: 4, name: 'Laura Domínguez', phone: '600 333 401' },
  { day: 1, time: '13:30', party: 2, name: 'Víctor Rubio', phone: '600 333 402' },
  { day: 1, time: '14:00', party: 6, name: 'Reunión Grupo Norte', phone: '600 333 403' },
  { day: 1, time: '14:00', party: 3, name: 'Ana Vega', phone: '600 333 404', zoneId: 'terraza' },
  {
    day: 1,
    time: '14:30',
    party: 7,
    name: 'Familia Soler',
    phone: '600 333 405',
    needs: { highChair: true },
  },
  { day: 1, time: '14:45', party: 2, name: 'Jorge Peña', phone: '600 333 406', status: 'pending' },
  // Tomorrow, dinner.
  { day: 1, time: '20:30', party: 2, name: 'Paula Moreno', phone: '600 444 501' },
  { day: 1, time: '20:30', party: 4, name: 'Sergio León', phone: '600 444 502' },
  { day: 1, time: '21:00', party: 8, name: 'Despedida de Inés', phone: '600 444 503' },
  {
    day: 1,
    time: '21:00',
    party: 4,
    name: 'Rosa Santos',
    phone: '600 444 504',
    needs: { accessible: true },
  },
  {
    day: 1,
    time: '21:15',
    party: 2,
    name: 'Iván Cruz',
    phone: '600 444 505',
    needs: { vip: true },
  },
  { day: 1, time: '21:30', party: 6, name: 'Cena de equipo', phone: '600 444 506' },
  { day: 1, time: '21:45', party: 3, name: 'Eva Calvo', phone: '600 444 507', zoneId: 'terraza' },
  {
    day: 1,
    time: '22:00',
    party: 2,
    name: 'Rubén Gallego',
    phone: '600 444 508',
    status: 'pending',
  },
];

export interface SampleRestaurant {
  plan: RestaurantPlanDoc;
  settings: RestaurantSettingsDoc;
  reservations: ReservationDoc[];
}

export function buildRestaurant(now: Date): SampleRestaurant {
  const today = todayIn(DEFAULT_TIME_ZONE, now);
  const settings = structuredClone(DEFAULT_RESTAURANT_SETTINGS);
  const reservations = SAMPLE_RESERVATIONS.map((r): ReservationDoc => {
    const tableIds = r.tableIds ?? [];
    return {
      _id: new ObjectId(),
      date: addDays(today, r.day),
      time: r.time,
      serviceId: serviceAt(settings.services, r.time)!.id,
      partySize: r.party,
      durationMinutes: turnMinutesFor(settings, r.party),
      name: r.name,
      ...(r.phone && { phone: r.phone }),
      ...(r.notes && { notes: r.notes }),
      needs: { accessible: false, highChair: false, vip: false, ...r.needs },
      ...(r.zoneId && { zoneId: r.zoneId }),
      status: r.status ?? 'confirmed',
      source: r.source ?? 'phone',
      tableIds,
      locked: tableIds.length > 0,
      sampleAnchor: today,
      createdAt: now,
      updatedAt: now,
    };
  });
  return {
    plan: {
      _id: new ObjectId(),
      ...sampleRestaurantPlan(),
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    },
    settings: { _id: 'settings', ...settings, updatedAt: now },
    reservations,
  };
}
