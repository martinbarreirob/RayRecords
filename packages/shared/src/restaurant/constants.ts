/**
 * Constants of the restaurant module (floor plan, reservations, table planning). Kept apart from
 * the Zod schemas so the web app can use them (and the pure logic next to them) without pulling Zod
 * into its bundle.
 */

export const TABLE_SHAPES = ['round', 'square', 'rect'] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

export const OBSTACLE_KINDS = ['wall', 'column', 'bar', 'door', 'other'] as const;
export type ObstacleKind = (typeof OBSTACLE_KINDS)[number];

export const RESERVATION_STATUSES = [
  'pending',
  'confirmed',
  'seated',
  'finished',
  'no_show',
  'cancelled',
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Reservations that hold a table: the assignment plans them, the others are history. */
export const ACTIVE_RESERVATION_STATUSES: readonly ReservationStatus[] = [
  'pending',
  'confirmed',
  'seated',
];

export const RESERVATION_SOURCES = ['phone', 'walk_in', 'web', 'other'] as const;
export type ReservationSource = (typeof RESERVATION_SOURCES)[number];

/**
 * The status changes a reservation may make. Terminal states (finished, no-show, cancelled) only
 * leave through "undo", which goes back to the state before the last change on the same day.
 */
export const RESERVATION_TRANSITIONS: Readonly<
  Record<ReservationStatus, readonly ReservationStatus[]>
> = {
  pending: ['confirmed', 'cancelled', 'no_show'],
  confirmed: ['seated', 'cancelled', 'no_show'],
  seated: ['finished'],
  finished: [],
  no_show: [],
  cancelled: [],
};

export function canTransition(from: ReservationStatus, to: ReservationStatus): boolean {
  return RESERVATION_TRANSITIONS[from].includes(to);
}

/** Labels for the UI. */
export const RESERVATION_STATUS_LABELS: Readonly<Record<ReservationStatus, string>> = {
  pending: 'Pendiente',
  confirmed: 'Confirmada',
  seated: 'Sentada',
  finished: 'Terminada',
  no_show: 'No vino',
  cancelled: 'Cancelada',
};

/** A chair is drawn and checked as a square of this side, in metres. */
export const CHAIR_SIZE_M = 0.45;
/** The length of table edge a chair needs: a side fits `floor(length / pitch)` chairs (at least 1). */
export const CHAIR_PITCH_M = 0.6;

export const PLAN_LIMITS = {
  minRoomM: 3,
  maxRoomM: 100,
  maxChairs: 2000,
  maxTables: 200,
  maxZones: 20,
  maxObstacles: 200,
  maxCombos: 300,
  minTableM: 0.3,
  maxTableM: 6,
  maxSeats: 20,
  maxLabel: 8,
  maxPriority: 9,
  minComboTables: 2,
  maxComboTables: 4,
} as const;

export const MAX_PARTY_SIZE = 60;

export interface RestaurantWeights {
  /** Per seat left empty at the table given. */
  waste: number;
  /** Per extra table joined. */
  join: number;
  /** When the zone asked for is not the one given. */
  zone: number;
  /** Per accessible or VIP table given to a party that does not need it. */
  special: number;
  /** When a reservation changes tables compared to its previous assignment. */
  move: number;
  /** Per cover of a reservation left without a table. */
  unseatedPerCover: number;
}

export const DEFAULT_WEIGHTS: RestaurantWeights = {
  waste: 1,
  join: 3,
  zone: 4,
  special: 6,
  move: 2,
  unseatedPerCover: 100,
};

/** Default services: lunch and dinner. Times are `HH:mm` of the same day (no service crosses midnight). */
export const DEFAULT_SERVICES = [
  {
    id: 'comida',
    name: 'Comida',
    start: '13:00',
    end: '16:30',
    lastSeating: '15:30',
    slotMinutes: 15 as 15 | 30,
  },
  {
    id: 'cena',
    name: 'Cena',
    start: '20:00',
    end: '23:59',
    lastSeating: '22:45',
    slotMinutes: 15 as 15 | 30,
  },
];

/** Default time a party keeps its table: up to 2 people 90 min, up to 4 105, up to 6 120, more 150. */
export const DEFAULT_TURN_MINUTES = [
  { maxParty: 2, minutes: 90 },
  { maxParty: 4, minutes: 105 },
  { maxParty: 6, minutes: 120 },
  { maxParty: MAX_PARTY_SIZE, minutes: 150 },
];

export const DEFAULT_RESTAURANT_SETTINGS = {
  services: DEFAULT_SERVICES,
  turnMinutes: DEFAULT_TURN_MINUTES,
  bufferMinutes: 15,
  /** Two joinable tables this close (or touching) can be pushed together. */
  joinGapM: 0.3,
  maxComboTables: 3,
  /** Free space between the chairs of two tables. */
  aisleMinM: 0.75,
  /** Free space behind a chair facing a wall or an obstacle. */
  wallClearanceM: 0.45,
  /** Width of a wheelchair route (accessibility rules: 1.20 m). */
  accessibleAisleM: 1.2,
  /** Seated restaurant areas: 1.5 m² per person (CTE DB-SI 3, table 2.1). */
  m2PerDiner: 1.5,
  weights: DEFAULT_WEIGHTS,
};

/** Time budgets of the planners, in milliseconds. */
export const ASSIGN_BUDGET_MS = 250;
export const LAYOUT_BUDGET_MS = 1500;
export const LAYOUT_MAX_MOVES = 6;
