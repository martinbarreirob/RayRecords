import type { PlanData, RestaurantService, RestaurantSettings, Table } from '../schemas/restaurant';
import {
  assignTables,
  isFixed,
  type AssignResult,
  type AssignStats,
  type PlannerReservation,
} from './assign';
import { planModel, seatingOptions, type PlanModel } from './combos';
import { LAYOUT_BUDGET_MS, LAYOUT_MAX_MOVES } from './constants';
import {
  boxesNear,
  chairsPerSide,
  normalizeDeg,
  rotate,
  round2,
  tableFootprint,
  type Box,
} from './geometry';
import { chairsInUse, tablePlacementIssues, validatePlan, type PlanIssue } from './validate';

/**
 * "How to arrange the room tonight": moves of movable tables that let the planner seat more (or
 * better) for one service. No booking tool does this; they only switch between saved layouts.
 *
 * 1. The assignment on the plan as it is gives the baseline cost.
 * 2. Candidate moves of movable tables that no fixed reservation holds: join (push a table against a
 *    side of another so they form a combination), separate (pull a table out of a join so both get
 *    their chairs back) and relocate (move a table into a zone that is asked for more than it has).
 *    A candidate counts only if the moved table stays in the room, overlaps nothing and keeps the
 *    clearances: the plan gets no new error and no new aisle, wall, accessible-route or chairs warning.
 * 3. Greedy improvement: the most promising candidates are evaluated by running the assignment again
 *    (with a smaller budget) and the best one that lowers the cost is applied; repeated up to
 *    `maxMoves` times or until the overall budget runs out.
 */

export interface TablePlacement {
  x: number;
  y: number;
  rotation: number;
}

export type LayoutMoveKind = 'join' | 'separate' | 'relocate';

export interface LayoutMove {
  tableId: string;
  from: TablePlacement;
  to: TablePlacement;
  kind: LayoutMoveKind;
  reason: string;
}

export interface LayoutSuggestion {
  moves: LayoutMove[];
  /** The rearranged copy of the plan. */
  plan: PlanData;
  before: AssignStats;
  after: AssignStats;
  /** The assignment on the rearranged plan. */
  assignment: AssignResult;
}

export interface LayoutOptions {
  maxMoves?: number;
  /** Overall budget, default 1500 ms. */
  budgetMs?: number;
  /** Budget of each assignment run, default 50 ms. */
  evalBudgetMs?: number;
  /** Candidates evaluated per step, the most promising first. */
  candidatesPerStep?: number;
  service?: Pick<RestaurantService, 'start' | 'lastSeating'>;
  clock?: () => number;
}

interface Candidate {
  kind: LayoutMoveKind;
  tableId: string;
  to: TablePlacement;
  /** The table it joins or leaves (join, separate) and the zone it goes to (relocate). */
  targetId?: string;
  zoneId?: string | null;
  side?: string;
  score: number;
  /** Stable order among equal scores. */
  key: string;
}

/** Step of the grid searched for a free spot. */
const SPOT_STEP_M = 0.25;
/** Validity checks per step, so a crowded plan cannot spend the budget on rejected spots. */
const MAX_CHECKS_PER_STEP = 80;

const GUARDED_WARNINGS = new Set([
  'aisle',
  'wall_clearance',
  'accessible_route',
  'chairs_inventory',
]);
const issueKey = (issue: PlanIssue) => `${issue.code}:${[...issue.ids].sort().join(',')}`;
const defaultClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

type Settings = RestaurantSettings;

export function suggestLayout(
  plan: PlanData,
  settings: Settings,
  reservations: readonly PlannerReservation[],
  options: LayoutOptions = {},
): LayoutSuggestion {
  const clock = options.clock ?? defaultClock;
  const deadline = clock() + (options.budgetMs ?? LAYOUT_BUDGET_MS);
  const maxMoves = options.maxMoves ?? LAYOUT_MAX_MOVES;
  const perStep = options.candidatesPerStep ?? 8;
  const evaluate = (p: PlanData) =>
    assignTables(p, settings, reservations, {
      timeBudgetMs: options.evalBudgetMs ?? 50,
      ...(options.service && { service: options.service }),
      ...(options.clock && { clock: options.clock }),
    });

  // Tables a fixed reservation (seated or locked) holds stay where they are.
  const held = new Set<string>();
  for (const r of reservations) if (isFixed(r)) for (const id of r.tableIds) held.add(id);

  let current: PlanData = clonePlan(plan);
  let result = evaluate(current);
  const baseline = result;
  const moves: LayoutMove[] = [];
  const moved = new Set<string>();

  for (let step = 0; step < maxMoves && clock() < deadline; step++) {
    const model = planModel(current, settings);
    const currentIssues = new Set(validatePlan(current, settings).map(issueKey));
    const candidates = candidatesFor(current, model, settings, reservations, result, held, moved);
    candidates.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    let bestPlan: PlanData | undefined;
    let bestResult: AssignResult | undefined;
    let bestCandidate: Candidate | undefined;
    let evaluated = 0;
    let checks = 0;
    for (const candidate of candidates) {
      if (evaluated >= perStep || checks >= MAX_CHECKS_PER_STEP || clock() > deadline) break;
      checks++;
      const next = applyCandidate(current, candidate);
      if (!validMove(current, next, candidate.tableId, settings, currentIssues)) continue;
      evaluated++;
      const outcome = evaluate(next);
      if (outcome.cost < (bestResult?.cost ?? result.cost) - 1e-6) {
        bestPlan = next;
        bestResult = outcome;
        bestCandidate = candidate;
      }
    }
    if (!bestPlan || !bestResult || !bestCandidate) break;

    const before = current.tables.find((t) => t.id === bestCandidate.tableId)!;
    moves.push({
      tableId: bestCandidate.tableId,
      from: placementOf(before),
      to: bestCandidate.to,
      kind: bestCandidate.kind,
      reason: moveReason(current, bestCandidate, result, bestResult, reservations),
    });
    moved.add(bestCandidate.tableId);
    current = bestPlan;
    result = bestResult;
  }

  return { moves, plan: current, before: baseline.stats, after: result.stats, assignment: result };
}

export function clonePlan(plan: PlanData): PlanData {
  return {
    ...plan,
    zones: plan.zones.map((z) => ({ ...z, rect: { ...z.rect } })),
    obstacles: plan.obstacles.map((o) => ({ ...o, rect: { ...o.rect } })),
    tables: plan.tables.map((t) => ({ ...t })),
    combos: plan.combos.map((c) => ({ ...c, tableIds: [...c.tableIds] })),
  };
}

const placementOf = (t: Table): TablePlacement => ({ x: t.x, y: t.y, rotation: t.rotation });

function applyCandidate(plan: PlanData, c: Candidate): PlanData {
  return {
    ...plan,
    tables: plan.tables.map((t) =>
      t.id === c.tableId
        ? { ...t, ...c.to, ...(c.zoneId !== undefined && { zoneId: c.zoneId }) }
        : t,
    ),
  };
}

/**
 * Whether a move keeps the plan sound: first the issues of the moved table alone (cheap), then the
 * whole plan, which must have no issue it did not have before among errors and the guarded warnings.
 */
function validMove(
  before: PlanData,
  after: PlanData,
  tableId: string,
  settings: Settings,
  beforeKeys: ReadonlySet<string>,
): boolean {
  const own = tablePlacementIssues(after, tableId, settings);
  const ownBefore = new Set(tablePlacementIssues(before, tableId, settings).map(issueKey));
  const fresh = (issue: PlanIssue) =>
    (issue.severity === 'error' || GUARDED_WARNINGS.has(issue.code)) &&
    !beforeKeys.has(issueKey(issue));
  if (own.some((issue) => fresh(issue) && !ownBefore.has(issueKey(issue)))) return false;
  // Never more chairs than the inventory, by count: a room already short of chairs (whose warning
  // is there before and after) must not be asked for even more.
  if (after.chairsInventory > 0) {
    const placed = chairsInUse(after, settings);
    if (placed > after.chairsInventory && placed > chairsInUse(before, settings)) return false;
  }
  return !validatePlan(after, settings).some(fresh);
}

// ---------------------------------------------------------------------------------------------
// Candidates

const SIDE_NORMALS: Record<'top' | 'right' | 'bottom' | 'left', { x: number; y: number }> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** The compass side of a table a direction points to: east is +x, south is +y. */
function compass(direction: { x: number; y: number }): string {
  if (Math.abs(direction.x) >= Math.abs(direction.y)) return direction.x > 0 ? 'este' : 'oeste';
  return direction.y > 0 ? 'sur' : 'norte';
}

function candidatesFor(
  plan: PlanData,
  model: PlanModel,
  settings: Settings,
  reservations: readonly PlannerReservation[],
  result: AssignResult,
  held: ReadonlySet<string>,
  moved: ReadonlySet<string>,
): Candidate[] {
  const byId = new Map(reservations.map((r) => [r.id, r]));
  const unseatedParties = result.unseated
    .map((u) => byId.get(u.reservationId)?.partySize ?? 0)
    .filter((p) => p > 0);
  const usedTables = new Set(result.assignments.flatMap((a) => a.tableIds));
  const candidates: Candidate[] = [];
  const boxes = model.models.map((m) => m.box);
  const movableIds = plan.tables
    .filter((t) => t.movable && !held.has(t.id) && !moved.has(t.id))
    .map((t) => t.id);

  // Join: only worth looking at when someone is left without a table.
  if (unseatedParties.length > 0) {
    // What `a` seats at most without `b`, alone or in a combination that can still take one more
    // table: pushing `b` against it adds to that.
    const options = seatingOptions(plan, settings, model).filter(
      (o) => o.tables.length < settings.maxComboTables,
    );
    // The largest such option, and the fewest tables among equals: a join of two beats one of three.
    const reach = (a: number, b: number) =>
      options.reduce(
        (best, o) =>
          o.tables.includes(a) &&
          !o.tables.includes(b) &&
          (o.maxCovers > best.max || (o.maxCovers === best.max && o.tables.length < best.tables))
            ? { max: o.maxCovers, tables: o.tables.length }
            : best,
        { max: 0, tables: 1 },
      );
    for (const bId of movableIds) {
      const b = model.byId.get(bId)!;
      if (!b.table.joinable || b.table.shape === 'round') continue;
      for (const a of model.models) {
        if (a === b || !a.table.joinable || a.table.shape === 'round') continue;
        // Already joined: moving to another side of the same table adds no seat.
        if (model.neighbours[a.index]!.includes(b.index)) continue;
        for (const join of joinPlacements(a.table, b.table)) {
          const box = footprintBox(b.table, join.to);
          if (!insideRoomBox(box, plan)) continue;
          // A cheap box test against the rest; a's own partners stand close by design (their
          // boxes include chairs that are not there), so the real checks decide for them.
          const partners = model.neighbours[a.index]!;
          const crowded = boxes.some(
            (other, i) =>
              i !== a.index &&
              i !== b.index &&
              !partners.includes(i) &&
              boxesNear(box, other, settings.aisleMinM - 0.01),
          );
          if (crowded) continue;
          const base = reach(a.index, b.index);
          const estimate = base.max - join.lostA + b.table.seats - join.lostB;
          const fits = unseatedParties.filter((p) => p <= estimate);
          if (fits.length === 0) continue;
          const helped = fits.reduce((s, p) => s + p, 0);
          const waste = estimate - Math.max(...fits);
          const distance = Math.hypot(join.to.x - b.table.x, join.to.y - b.table.y);
          candidates.push({
            kind: 'join',
            tableId: bId,
            to: join.to,
            targetId: a.table.id,
            zoneId: a.table.zoneId,
            side: join.side,
            score:
              helped * 10 -
              waste -
              // Each table already in the combination is one more to move on the night.
              (base.tables - 1) * 2 +
              (usedTables.has(bId) ? 0 : 1) -
              distance * 0.1,
            key: `join:${bId}:${a.table.id}:${join.key}`,
          });
        }
      }
    }
  }

  // Separate: a table pulled out of a join gives both their blocked chairs back.
  for (const pair of model.adjacency) {
    for (const [movingIndex, stayingIndex] of [
      [pair.b, pair.a],
      [pair.a, pair.b],
    ] as const) {
      const moving = model.models[movingIndex]!;
      if (!movableIds.includes(moving.table.id)) continue;
      const restored = model.blocked[movingIndex]!.size + model.blocked[stayingIndex]!.size;
      if (restored === 0) continue;
      const spot = freeSpot(plan, model, moving.table, settings, {
        x: 0,
        y: 0,
        w: plan.widthM,
        h: plan.depthM,
      });
      if (!spot) continue;
      const helped = unseatedParties.some((p) => p <= moving.table.seats) ? 5 : 0;
      candidates.push({
        kind: 'separate',
        tableId: moving.table.id,
        to: spot,
        targetId: model.models[stayingIndex]!.table.id,
        score: helped * restored + restored * 0.5,
        key: `separate:${moving.table.id}:${model.models[stayingIndex]!.table.id}`,
      });
    }
  }

  // Relocate: into a zone asked for by more covers than it seats tonight.
  const tables = new Map(plan.tables.map((t) => [t.id, t]));
  for (const zone of plan.zones) {
    const unmet: number[] = [];
    for (const r of reservations) {
      if (r.zoneId !== zone.id) continue;
      const given = result.assignments.find((a) => a.reservationId === r.id);
      if (!given || given.tableIds.some((id) => tables.get(id)?.zoneId !== zone.id))
        unmet.push(r.partySize);
    }
    if (unmet.length === 0) continue;
    const smallest = Math.min(...unmet);
    for (const id of movableIds) {
      const t = tables.get(id)!;
      if (t.zoneId === zone.id || t.maxCovers < smallest) continue;
      const spot = freeSpot(plan, model, t, settings, zone.rect);
      if (!spot) continue;
      candidates.push({
        kind: 'relocate',
        tableId: id,
        to: spot,
        zoneId: zone.id,
        targetId: zone.id,
        score: unmet.reduce((s, p) => s + p, 0) * 3 + (usedTables.has(id) ? 0 : 1),
        key: `relocate:${id}:${zone.id}`,
      });
    }
  }
  return candidates;
}

interface JoinPlacement {
  to: TablePlacement;
  side: string;
  /** Chairs each table loses on the joined edge (an estimate for ranking). */
  lostA: number;
  lostB: number;
  key: string;
}

/**
 * Where `b` can stand against each side of `a`: turned like `a` or a quarter turn more (whichever
 * matches the side's length best), centred on the side or flush with either end of it.
 */
export function joinPlacements(a: Table, b: Table): JoinPlacement[] {
  const result: JoinPlacement[] = [];
  const chairsA = chairsPerSide(a);
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const normal = SIDE_NORMALS[side];
    const horizontal = side === 'top' || side === 'bottom';
    const sideLength = horizontal ? a.widthM : a.depthM;
    const halfA = horizontal ? a.depthM / 2 : a.widthM / 2;
    // Turned like a: b's edge facing a is its width on top/bottom, its depth on the sides.
    const options = [0, 90].map((turn) => {
      const facing = (turn === 0) === horizontal ? b.widthM : b.depthM;
      const across = (turn === 0) === horizontal ? b.depthM : b.widthM;
      return { turn, facing, across };
    });
    options.sort(
      (x, y) =>
        Math.abs(x.facing - sideLength) - Math.abs(y.facing - sideLength) || x.turn - y.turn,
    );
    const { turn, facing, across } = options[0]!;
    const rotation = normalizeDeg(a.rotation + turn);
    const bTurned = { ...b, rotation };
    const chairsB = chairsPerSide(bTurned);
    // b's side touching a, in b's own frame.
    const bSide = facingSide(side, turn);
    const offsets = [0];
    if (facing < sideLength - 0.05)
      offsets.push(-(sideLength - facing) / 2, (sideLength - facing) / 2);
    for (const offset of offsets) {
      // Flush: rounding to centimetres stays within the placement tolerance.
      const distance = halfA + across / 2;
      const tangent = horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 };
      const local = {
        x: normal.x * distance + tangent.x * offset,
        y: normal.y * distance + tangent.y * offset,
      };
      const r = rotate(local, a.rotation);
      result.push({
        to: { x: round2(a.x + r.x), y: round2(a.y + r.y), rotation },
        side: compass(rotate(normal, a.rotation)),
        lostA: Math.min(
          chairsA[side],
          Math.max(1, Math.round((chairsA[side] * Math.min(facing, sideLength)) / sideLength)),
        ),
        lostB: chairsB[bSide],
        key: `${side}:${offset.toFixed(2)}`,
      });
    }
  }
  return result;
}

/** The side of `b` (in its own frame) that faces `a`'s `side` when b is turned `turn` more than a. */
function facingSide(
  side: 'top' | 'right' | 'bottom' | 'left',
  turn: number,
): 'top' | 'right' | 'bottom' | 'left' {
  const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
  const facing = opposite[side];
  if (turn === 0) return facing;
  // A quarter turn clockwise: what was b's top now faces right, and so on.
  const back = { top: 'left', right: 'top', bottom: 'right', left: 'bottom' } as const;
  return back[facing];
}

function footprintBox(t: Table, to: TablePlacement): Box {
  return tableFootprint({ ...t, ...to }).box;
}

function insideRoomBox(box: Box, plan: Pick<PlanData, 'widthM' | 'depthM'>): boolean {
  return box.minX >= 0 && box.minY >= 0 && box.maxX <= plan.widthM && box.maxY <= plan.depthM;
}

/**
 * The free spot for `t` inside `area` closest to where it stands: on a grid of `SPOT_STEP_M`, its
 * footprint (with chairs) inside the room and the area, clear of every other table by the aisle and
 * of obstacles and walls by the wall clearance. A box test, then the real checks on the winner.
 */
function freeSpot(
  plan: PlanData,
  model: PlanModel,
  t: Table,
  settings: Settings,
  area: { x: number; y: number; w: number; h: number },
): TablePlacement | null {
  const footprint = tableFootprint(t).box;
  const dx0 = footprint.minX - t.x;
  const dx1 = footprint.maxX - t.x;
  const dy0 = footprint.minY - t.y;
  const dy1 = footprint.maxY - t.y;
  const others = model.models.filter((m) => m.table.id !== t.id).map((m) => m.box);
  const obstacles = plan.obstacles.map((o) => ({
    minX: o.rect.x,
    minY: o.rect.y,
    maxX: o.rect.x + o.rect.w,
    maxY: o.rect.y + o.rect.h,
  }));
  const wall = settings.wallClearanceM;
  const spots: { x: number; y: number; d: number }[] = [];
  const x0 = Math.max(area.x, 0) - dx0 + wall;
  const x1 = Math.min(area.x + area.w, plan.widthM) - dx1 - wall;
  const y0 = Math.max(area.y, 0) - dy0 + wall;
  const y1 = Math.min(area.y + area.h, plan.depthM) - dy1 - wall;
  for (let x = Math.ceil(x0 / SPOT_STEP_M) * SPOT_STEP_M; x <= x1 + 1e-9; x += SPOT_STEP_M) {
    for (let y = Math.ceil(y0 / SPOT_STEP_M) * SPOT_STEP_M; y <= y1 + 1e-9; y += SPOT_STEP_M) {
      const box = { minX: x + dx0, maxX: x + dx1, minY: y + dy0, maxY: y + dy1 };
      if (others.some((o) => boxesNear(box, o, settings.aisleMinM))) continue;
      if (obstacles.some((o) => boxesNear(box, o, wall))) continue;
      spots.push({ x: round2(x), y: round2(y), d: Math.hypot(x - t.x, y - t.y) });
    }
  }
  spots.sort((a, b) => a.d - b.d || a.y - b.y || a.x - b.x);
  return spots.length > 0 ? { x: spots[0]!.x, y: spots[0]!.y, rotation: t.rotation } : null;
}

// ---------------------------------------------------------------------------------------------
// Reasons

function moveReason(
  plan: PlanData,
  c: Candidate,
  before: AssignResult,
  after: AssignResult,
  reservations: readonly PlannerReservation[],
): string {
  const label = (id: string | undefined) => plan.tables.find((t) => t.id === id)?.label ?? '?';
  const byId = new Map(reservations.map((r) => [r.id, r]));
  const wasSeated = new Set(before.assignments.map((a) => a.reservationId));
  const beneficiary = (match: (tableIds: string[]) => boolean) => {
    const found =
      after.assignments.find((a) => match(a.tableIds) && !wasSeated.has(a.reservationId)) ??
      after.assignments.find((a) => match(a.tableIds));
    const r = found && byId.get(found.reservationId);
    return r ? ` para la reserva de ${r.partySize} a las ${r.time}` : '';
  };
  if (c.kind === 'join') {
    const who = beneficiary((ids) => ids.includes(c.tableId) && ids.includes(c.targetId!));
    // Nobody sits at the new combination itself: the join frees a better table for someone else.
    return `Junta la ${label(c.tableId)} a la ${label(c.targetId)} (lado ${c.side})${who || ' para repartir mejor las reservas'}`;
  }
  if (c.kind === 'separate') {
    const who = beneficiary(
      (ids) => ids.length === 1 && (ids[0] === c.tableId || ids[0] === c.targetId),
    );
    return `Separa la ${label(c.tableId)} de la ${label(c.targetId)}: recupera sus sillas${who}`;
  }
  const zone = plan.zones.find((z) => z.id === c.zoneId)?.name ?? 'otra zona';
  const who = beneficiary((ids) => ids.includes(c.tableId));
  return `Lleva la ${label(c.tableId)} a ${zone}${who}`;
}
