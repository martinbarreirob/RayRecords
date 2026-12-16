import { z } from 'zod';
import {
  DEFAULT_RESTAURANT_SETTINGS,
  MAX_PARTY_SIZE,
  OBSTACLE_KINDS,
  PLAN_LIMITS,
  RESERVATION_SOURCES,
  RESERVATION_STATUSES,
  TABLE_SHAPES,
} from '../restaurant/constants';
import { DateOnlySchema, IsoDateTime, ObjectIdString, TimeSchema } from './common';

/**
 * The restaurant module: floor plans in metres, the settings of the services and the planner, and
 * reservations. The pure logic that works on these shapes lives in `restaurant/` without Zod (it
 * only imports their types), so the web can run it in the editor.
 */

/** Ids of the elements inside a plan (tables, zones, obstacles, combos): made by the client. */
export const PlanElementId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Invalid element id');

/** Metres with at most 2 decimals (centimetres): what the editor snaps to and stores. */
const Metres = z
  .number()
  .finite()
  .transform((value) => Math.round(value * 100) / 100);
const Degrees = z
  .number()
  .finite()
  .transform((value) => Math.round((((value % 360) + 360) % 360) * 100) / 100);

/*
 * Each shape has two schemas: the input one normalizes (rounds to centimetres, fills defaults) and
 * the output one is plain, because responses are encoded and transforms only run one way.
 */

/** An axis-aligned rectangle: `x`, `y` is its top-left corner. */
export const RectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
export type PlanRect = z.infer<typeof RectSchema>;

const RectInputSchema = z.object({
  x: Metres,
  y: Metres,
  w: Metres.pipe(z.number().positive().max(PLAN_LIMITS.maxRoomM)),
  h: Metres.pipe(z.number().positive().max(PLAN_LIMITS.maxRoomM)),
});

const HexColor = z.string().regex(/^#[0-9a-f]{6}$/i);

export const ZoneSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** One of the category look colours (`#rrggbb`). */
  color: z.string(),
  rect: RectSchema,
});
export type Zone = z.infer<typeof ZoneSchema>;

const ZoneInputSchema = z.object({
  id: PlanElementId,
  name: z.string().trim().min(1).max(40),
  color: HexColor,
  rect: RectInputSchema,
});

/** A wall, column, bar...: its rectangle turned `rotation` degrees around its centre. */
export const ObstacleSchema = z.object({
  id: z.string(),
  kind: z.enum(OBSTACLE_KINDS),
  rect: RectSchema,
  rotation: z.number(),
});
export type Obstacle = z.infer<typeof ObstacleSchema>;

const ObstacleInputSchema = z.object({
  id: PlanElementId,
  kind: z.enum(OBSTACLE_KINDS),
  rect: RectInputSchema,
  rotation: Degrees.default(0),
});

/**
 * A table: `x`, `y` is its CENTRE, turned `rotation` degrees. A round table's `widthM` is its
 * diameter (and `depthM` the same). `seats` is the chairs placed around it; `minCovers` and
 * `maxCovers` the parties it is sold to. `priority` 0 to 9: higher sells first.
 */
export const TableSchema = z.object({
  id: z.string(),
  label: z.string(),
  shape: z.enum(TABLE_SHAPES),
  widthM: z.number(),
  depthM: z.number(),
  x: z.number(),
  y: z.number(),
  rotation: z.number(),
  seats: z.number().int(),
  minCovers: z.number().int(),
  maxCovers: z.number().int(),
  zoneId: z.string().nullable(),
  joinable: z.boolean(),
  movable: z.boolean(),
  accessible: z.boolean(),
  vip: z.boolean(),
  priority: z.number().int(),
});
export type Table = z.infer<typeof TableSchema>;

const TableSize = Metres.pipe(z.number().min(PLAN_LIMITS.minTableM).max(PLAN_LIMITS.maxTableM));

export const TableInputSchema = z
  .object({
    id: PlanElementId,
    label: z.string().trim().min(1).max(PLAN_LIMITS.maxLabel),
    shape: z.enum(TABLE_SHAPES),
    widthM: TableSize,
    depthM: TableSize,
    x: Metres,
    y: Metres,
    rotation: Degrees.default(0),
    seats: z.number().int().min(1).max(PLAN_LIMITS.maxSeats),
    minCovers: z.number().int().min(1).max(PLAN_LIMITS.maxSeats).default(1),
    maxCovers: z.number().int().min(1).max(PLAN_LIMITS.maxSeats).optional(),
    zoneId: PlanElementId.nullable().optional(),
    joinable: z.boolean().optional(),
    movable: z.boolean().default(true),
    accessible: z.boolean().default(false),
    vip: z.boolean().default(false),
    priority: z.number().int().min(0).max(PLAN_LIMITS.maxPriority).default(0),
  })
  .transform(({ maxCovers, joinable, zoneId, ...table }): Table => ({
    ...table,
    // A round table is a circle: its depth is its diameter.
    depthM: table.shape === 'round' ? table.widthM : table.depthM,
    maxCovers: maxCovers ?? table.seats,
    zoneId: zoneId ?? null,
    joinable: joinable ?? table.shape !== 'round',
  }));
export type TableInput = z.input<typeof TableInputSchema>;

/** A combination entered by hand: overrides the automatic one with the same tables, or adds one. */
export const ComboSchema = z.object({
  id: z.string(),
  tableIds: z.array(z.string()),
  minCovers: z.number().int(),
  maxCovers: z.number().int(),
  enabled: z.boolean(),
});
export type Combo = z.infer<typeof ComboSchema>;

const ComboInputSchema = z.object({
  id: PlanElementId,
  tableIds: z
    .array(PlanElementId)
    .min(PLAN_LIMITS.minComboTables)
    .max(PLAN_LIMITS.maxComboTables)
    .refine((ids) => new Set(ids).size === ids.length, 'Repeated table'),
  minCovers: z.number().int().min(1).max(MAX_PARTY_SIZE),
  maxCovers: z.number().int().min(1).max(MAX_PARTY_SIZE),
  enabled: z.boolean().default(true),
});

/** What the client sends to create or replace a plan. */
export const PlanInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  widthM: Metres.pipe(z.number().min(PLAN_LIMITS.minRoomM).max(PLAN_LIMITS.maxRoomM)),
  depthM: Metres.pipe(z.number().min(PLAN_LIMITS.minRoomM).max(PLAN_LIMITS.maxRoomM)),
  chairsInventory: z.number().int().min(0).max(PLAN_LIMITS.maxChairs).default(0),
  zones: z.array(ZoneInputSchema).max(PLAN_LIMITS.maxZones).default([]),
  obstacles: z.array(ObstacleInputSchema).max(PLAN_LIMITS.maxObstacles).default([]),
  tables: z.array(TableInputSchema).max(PLAN_LIMITS.maxTables).default([]),
  combos: z.array(ComboInputSchema).max(PLAN_LIMITS.maxCombos).default([]),
});
export type PlanInput = z.input<typeof PlanInputSchema>;

/** A plan's content without its identity: what the pure logic works on. */
export const PlanDataSchema = z.object({
  name: z.string(),
  widthM: z.number(),
  depthM: z.number(),
  chairsInventory: z.number().int(),
  zones: z.array(ZoneSchema),
  obstacles: z.array(ObstacleSchema),
  tables: z.array(TableSchema),
  combos: z.array(ComboSchema),
});
export type PlanData = z.infer<typeof PlanDataSchema>;

export const PlanSchema = PlanDataSchema.extend({
  id: ObjectIdString,
  isDefault: z.boolean(),
  updatedAt: IsoDateTime,
});
export type Plan = z.infer<typeof PlanSchema>;

export const DuplicatePlanSchema = z.object({
  name: z.string().trim().min(1).max(60),
  /** Saves the layout suggested for that service instead of a plain copy. */
  fromSuggestion: z.object({ date: DateOnlySchema, serviceId: PlanElementId }).optional(),
});
export type DuplicatePlanInput = z.infer<typeof DuplicatePlanSchema>;

// ---------------------------------------------------------------------------------------------
// Settings

const ServiceFields = {
  id: PlanElementId,
  name: z.string().trim().min(1).max(40),
  start: TimeSchema,
  end: TimeSchema,
  /** The latest time a reservation may start. */
  lastSeating: TimeSchema,
  /** Pacing: the most covers that may start in one slot (none = no limit). */
  maxCoversPerSlot: z.number().int().min(1).max(2000).optional(),
};

export const ServiceSchema = z.object({
  ...ServiceFields,
  slotMinutes: z.union([z.literal(15), z.literal(30)]),
});
export type RestaurantService = z.infer<typeof ServiceSchema>;

const ServiceInputSchema = z.object({
  ...ServiceFields,
  slotMinutes: z.union([z.literal(15), z.literal(30)]).default(15),
});

export const TurnRuleSchema = z.object({
  maxParty: z.number().int().min(1).max(MAX_PARTY_SIZE),
  minutes: z.number().int().min(15).max(600),
});

export const WeightsSchema = z.object({
  waste: z.number().min(0).max(1000),
  join: z.number().min(0).max(1000),
  zone: z.number().min(0).max(1000),
  special: z.number().min(0).max(1000),
  move: z.number().min(0).max(1000),
  unseatedPerCover: z.number().min(1).max(100_000),
});

const SettingsFields = {
  turnMinutes: z.array(TurnRuleSchema).min(1).max(20),
  bufferMinutes: z.number().int().min(0).max(120),
  joinGapM: z.number().min(0).max(1),
  maxComboTables: z.number().int().min(PLAN_LIMITS.minComboTables).max(PLAN_LIMITS.maxComboTables),
  aisleMinM: z.number().min(0).max(5),
  wallClearanceM: z.number().min(0).max(5),
  accessibleAisleM: z.number().min(0).max(5),
  m2PerDiner: z.number().min(0.1).max(20),
  weights: WeightsSchema,
};

export const RestaurantSettingsSchema = z.object({
  services: z.array(ServiceSchema).min(1).max(6),
  ...SettingsFields,
});
export type RestaurantSettings = z.infer<typeof RestaurantSettingsSchema>;

const defaults = DEFAULT_RESTAURANT_SETTINGS;

/** What `PUT /restaurant/settings` takes: anything left out gets its default. */
export const RestaurantSettingsInputSchema = z.object({
  services: z.array(ServiceInputSchema).min(1).max(6).default(defaults.services),
  turnMinutes: SettingsFields.turnMinutes.default(defaults.turnMinutes),
  bufferMinutes: SettingsFields.bufferMinutes.default(defaults.bufferMinutes),
  joinGapM: SettingsFields.joinGapM.default(defaults.joinGapM),
  maxComboTables: SettingsFields.maxComboTables.default(defaults.maxComboTables),
  aisleMinM: SettingsFields.aisleMinM.default(defaults.aisleMinM),
  wallClearanceM: SettingsFields.wallClearanceM.default(defaults.wallClearanceM),
  accessibleAisleM: SettingsFields.accessibleAisleM.default(defaults.accessibleAisleM),
  m2PerDiner: SettingsFields.m2PerDiner.default(defaults.m2PerDiner),
  weights: WeightsSchema.default(defaults.weights),
});
export type RestaurantSettingsInput = z.input<typeof RestaurantSettingsInputSchema>;

// ---------------------------------------------------------------------------------------------
// Reservations

export const ReservationNeedsSchema = z.object({
  accessible: z.boolean(),
  highChair: z.boolean(),
  vip: z.boolean(),
});
export type ReservationNeeds = z.infer<typeof ReservationNeedsSchema>;

const NeedsInputSchema = z.object({
  accessible: z.boolean().default(false),
  highChair: z.boolean().default(false),
  vip: z.boolean().default(false),
});

const PartySize = z.number().int().min(1).max(MAX_PARTY_SIZE);
const Duration = z.number().int().min(15).max(600);
const OptionalText = (max: number) => z.string().trim().max(max).optional();

export const ReservationSchema = z.object({
  id: ObjectIdString,
  date: DateOnlySchema,
  time: TimeSchema,
  serviceId: PlanElementId,
  partySize: PartySize,
  durationMinutes: Duration,
  name: z.string(),
  phone: z.string().optional(),
  email: z.string().optional(),
  notes: z.string().optional(),
  needs: ReservationNeedsSchema,
  zoneId: PlanElementId.optional(),
  status: z.enum(RESERVATION_STATUSES),
  source: z.enum(RESERVATION_SOURCES),
  tableIds: z.array(PlanElementId),
  locked: z.boolean(),
  /** Set by an undo: the state the reservation would go back to (only right after a change). */
  previousStatus: z.enum(RESERVATION_STATUSES).optional(),
  /** When the status last changed: «Deshacer» is only allowed the same day. */
  statusChangedAt: IsoDateTime.optional(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  seatedAt: IsoDateTime.optional(),
  finishedAt: IsoDateTime.optional(),
});
export type Reservation = z.infer<typeof ReservationSchema>;

const TableIds = z
  .array(PlanElementId)
  .max(PLAN_LIMITS.maxComboTables)
  .refine((ids) => new Set(ids).size === ids.length, 'Repeated table');

export const CreateReservationSchema = z.object({
  date: DateOnlySchema,
  time: TimeSchema,
  partySize: PartySize,
  /** Missing: from the turn times of the settings. */
  durationMinutes: Duration.optional(),
  name: z.string().trim().min(1).max(80),
  phone: OptionalText(30),
  email: z.union([z.email().max(120), z.literal('')]).optional(),
  notes: OptionalText(500),
  needs: NeedsInputSchema.default({ accessible: false, highChair: false, vip: false }),
  zoneId: PlanElementId.optional(),
  status: z.enum(['pending', 'confirmed', 'seated']).default('confirmed'),
  source: z.enum(RESERVATION_SOURCES).default('phone'),
  /** Tables given by hand; locks the assignment unless `locked: false`. */
  tableIds: TableIds.optional(),
  locked: z.boolean().optional(),
  /** Accepts a time outside the services, or tables smaller than the party. */
  force: z.boolean().optional(),
});
export type CreateReservationInput = z.input<typeof CreateReservationSchema>;

export const UpdateReservationSchema = z.object({
  date: DateOnlySchema.optional(),
  time: TimeSchema.optional(),
  partySize: PartySize.optional(),
  durationMinutes: Duration.optional(),
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.union([z.email().max(120), z.literal('')]).optional(),
  notes: z.string().trim().max(500).optional(),
  needs: ReservationNeedsSchema.partial().optional(),
  zoneId: PlanElementId.nullable().optional(),
  source: z.enum(RESERVATION_SOURCES).optional(),
  tableIds: TableIds.optional(),
  locked: z.boolean().optional(),
  force: z.boolean().optional(),
});
export type UpdateReservationInput = z.input<typeof UpdateReservationSchema>;

export const ReservationStatusChangeSchema = z.object({
  status: z.union([z.enum(RESERVATION_STATUSES), z.literal('undo')]),
});

/** The reservation after a status change, with a warning when it could not keep its tables. */
export const ReservationStatusResultSchema = ReservationSchema.extend({
  warning: z.string().optional(),
});
export type ReservationStatusResult = z.infer<typeof ReservationStatusResultSchema>;

export const ReservationsQuerySchema = z.object({
  date: DateOnlySchema.optional(),
  serviceId: PlanElementId.optional(),
  status: z.enum(RESERVATION_STATUSES).optional(),
  q: z.string().trim().max(80).optional(),
});
export type ReservationsQuery = z.input<typeof ReservationsQuerySchema>;

// ---------------------------------------------------------------------------------------------
// Planner inputs and outputs

export const AvailabilityQuerySchema = z.object({
  date: DateOnlySchema,
  time: TimeSchema,
  partySize: z.coerce.number().int().min(1).max(MAX_PARTY_SIZE),
  durationMinutes: z.coerce.number().int().min(15).max(600).optional(),
  accessible: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Leaves this reservation out (when checking a change to an existing one). */
  excludeId: ObjectIdString.optional(),
  planId: ObjectIdString.optional(),
});
export type AvailabilityQuery = z.input<typeof AvailabilityQuerySchema>;

export const AvailabilitySchema = z.object({
  fits: z.boolean(),
  serviceId: z.string().nullable(),
  durationMinutes: z.number().int(),
  /** The tables the planner would give it (empty when it does not fit). */
  tableIds: z.array(z.string()),
  reason: z.string(),
  /** Nearest times of the same service that fit, closest first. */
  alternatives: z.array(TimeSchema),
});
export type Availability = z.infer<typeof AvailabilitySchema>;

export const AssignInputSchema = z.object({
  date: DateOnlySchema,
  serviceId: PlanElementId,
  planId: ObjectIdString.optional(),
  apply: z.boolean().default(false),
  timeBudgetMs: z.number().int().min(20).max(3000).optional(),
});
export type AssignInput = z.input<typeof AssignInputSchema>;

export const AssignStatsSchema = z.object({
  coversSeated: z.number().int(),
  coversTotal: z.number().int(),
  /** Average of the empty seats at the tables given (2 decimals). */
  seatsWastedAvg: z.number(),
  tablesUsed: z.number().int(),
  /** The largest share (0 to 1) of the plan's seats taken at the same moment. */
  peakOccupancy: z.number(),
});
export type AssignStatsDto = z.infer<typeof AssignStatsSchema>;

export const AssignResultSchema = z.object({
  assignments: z.array(
    z.object({
      reservationId: z.string(),
      tableIds: z.array(z.string()),
      reason: z.string(),
      /** Kept as it was: seated or locked by hand. */
      fixed: z.boolean(),
    }),
  ),
  unseated: z.array(
    z.object({ reservationId: z.string(), reason: z.string(), alternatives: z.array(TimeSchema) }),
  ),
  joinsToPrepare: z.array(z.object({ tableIds: z.array(z.string()), from: TimeSchema })),
  /** Fixed reservations that clash with each other or name tables no longer in the plan. */
  conflicts: z.array(
    z.object({
      reservationIds: z.array(z.string()),
      tableIds: z.array(z.string()),
      reason: z.string(),
    }),
  ),
  stats: AssignStatsSchema,
  /** The planner's objective (lower is better); compares proposals. */
  cost: z.number(),
  /** Whether the search proved the proposal optimal before the budget ran out. */
  optimal: z.boolean(),
});
export type AssignResultDto = z.infer<typeof AssignResultSchema>;

export const AssignResponseSchema = AssignResultSchema.extend({
  applied: z.array(z.string()).optional(),
  skipped: z.array(z.object({ reservationId: z.string(), reason: z.string() })).optional(),
});
export type AssignResponse = z.infer<typeof AssignResponseSchema>;

export const LayoutSuggestionInputSchema = z.object({
  date: DateOnlySchema,
  serviceId: PlanElementId,
  planId: ObjectIdString.optional(),
});
export type LayoutSuggestionInput = z.infer<typeof LayoutSuggestionInputSchema>;

const PlacementSchema = z.object({ x: z.number(), y: z.number(), rotation: z.number() });

export const LayoutSuggestionSchema = z.object({
  moves: z.array(
    z.object({
      tableId: z.string(),
      from: PlacementSchema,
      to: PlacementSchema,
      kind: z.enum(['join', 'separate', 'relocate']),
      reason: z.string(),
    }),
  ),
  plan: PlanSchema,
  before: AssignStatsSchema,
  after: AssignStatsSchema,
  assignment: AssignResultSchema,
});
export type LayoutSuggestionDto = z.infer<typeof LayoutSuggestionSchema>;
