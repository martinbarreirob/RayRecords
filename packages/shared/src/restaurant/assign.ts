import type { PlanData, RestaurantService, RestaurantSettings, Table } from '../schemas/restaurant';
import {
  planModel,
  seatingOptions,
  tableSetKey,
  type PlanModel,
  type SeatingOption,
} from './combos';
import { ACTIVE_RESERVATION_STATUSES, ASSIGN_BUDGET_MS, type ReservationStatus } from './constants';
import { fromMinutes, toMinutes } from './time';

/**
 * Table assignment for one service: which table (or tables pushed together) each reservation gets.
 *
 * Constraint model after Vidotto, Brown & Beck (2006): reservations are the variables, the seating
 * options (single tables and enabled combinations) are the values, and two reservations clash when
 * they share a table while their stays (duration plus buffer) overlap. A reservation may also stay
 * unseated, at a high cost, so there is always a solution and the search can never fail.
 *
 * Search, all deterministic for the same input:
 * 1. Greedy: largest parties first (then fewest options, earliest start), cheapest option still
 *    free; polished with the local search of step 3. The first upper bound.
 * 2. Depth-first branch and bound with forward checking, over each independent group of
 *    reservations (those that can never compete for a table are solved apart). Restarts over four
 *    orderings (party size, fewest options, earliest start, longest stay) share 40 % of the node
 *    budget. The bound is the cost so far plus the cheapest value still open for each pending
 *    reservation; forward checking closes the values of pending reservations that clash with a
 *    choice. A group explored to the end is optimal.
 * 3. Local search: move one reservation to a cheaper free option, swap two reservations' tables,
 *    or take a cheaper option held by one or two others that move to their next best. When the
 *    search was not complete, windows of 10 reservations by start time are searched again with
 *    branch and bound (the rest frozen) with the remaining nodes, and the local search runs again.
 *    A new best solution is only taken when strictly cheaper, so more budget never ends worse than
 *    the polished greedy one.
 *
 * The node budget, derived from the time budget, is what makes the result identical on every
 * machine: the branch and bound, the windows and the local search all count their work against it.
 * The clock is only a safety stop, at eight times the time budget, for very slow machines.
 */

/** What the planner needs of a reservation. */
export interface PlannerReservation {
  id: string;
  time: string;
  partySize: number;
  durationMinutes: number;
  status: ReservationStatus;
  tableIds: readonly string[];
  locked: boolean;
  needs: { accessible: boolean; vip: boolean };
  zoneId?: string | null;
}

export interface AssignOptions {
  /** Each reservation's previous tables (moving them costs `weights.move`); default: their `tableIds`. */
  previous?: Readonly<Record<string, readonly string[]>>;
  /**
   * Default 250 ms. It sizes the node budget (what decides the result); the clock stops the search
   * only past eight times this, on a machine far slower than expected.
   */
  timeBudgetMs?: number;
  /** Search nodes allowed; default proportional to the time budget. */
  maxNodes?: number;
  /** The service, to look for alternative times within it for unseated reservations. */
  service?: Pick<RestaurantService, 'start' | 'lastSeating'>;
  /** Milliseconds now (tests can stop the clock). */
  clock?: () => number;
  /** The plan's geometry when the caller already has it. */
  model?: PlanModel;
}

export interface Assignment {
  reservationId: string;
  tableIds: string[];
  reason: string;
  fixed: boolean;
}

export interface Unseated {
  reservationId: string;
  reason: string;
  alternatives: string[];
}

export interface AssignStats {
  coversSeated: number;
  coversTotal: number;
  seatsWastedAvg: number;
  tablesUsed: number;
  peakOccupancy: number;
}

export interface AssignConflict {
  reservationIds: string[];
  tableIds: string[];
  reason: string;
}

export interface AssignResult {
  assignments: Assignment[];
  unseated: Unseated[];
  joinsToPrepare: { tableIds: string[]; from: string }[];
  conflicts: AssignConflict[];
  stats: AssignStats;
  cost: number;
  optimal: boolean;
}

/** Search nodes per millisecond of budget: measured so the budget is reached by nodes, not by the clock. */
export const NODES_PER_MS = 200;

/** Part of the node budget for the full search; the rest goes to re-searching windows. */
const SEARCH_SHARE = 0.4;
/** Windows of reservations re-searched with everyone else frozen: size, step and nodes each. */
const WINDOW_SIZE = 10;
const WINDOW_STRIDE = 5;
const WINDOW_NODES = 3000;
/** Local search moves allowed per search node of the budget (each pass over the reservations). */
const LOCAL_SEARCH_FACTOR = 2;
/**
 * The clock stops the search only at this many times the time budget: the node budget is sized to
 * end well before on any ordinary machine, so the clock never decides the result.
 */
const SAFETY_FACTOR = 8;
/** Ejections tried per reservation and pass of the local search. */
const EJECT_TRIES = 12;

/** Alternative times tried for an unseated reservation, closest first. */
export const ALTERNATIVE_OFFSETS = [-15, 15, -30, 30, -45, 45, -60, 60];

type Settings = Pick<
  RestaurantSettings,
  'joinGapM' | 'maxComboTables' | 'bufferMinutes' | 'weights'
>;

interface Value {
  option: SeatingOption;
  cost: number;
  undersized: boolean;
}

interface Variable {
  r: PlannerReservation;
  start: number;
  end: number;
  values: Value[];
  unseatedCost: number;
}

const EPS = 1e-9;
const defaultClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function isActive(r: Pick<PlannerReservation, 'status'>): boolean {
  return ACTIVE_RESERVATION_STATUSES.includes(r.status);
}

/** Kept as they are: seated parties and assignments locked by hand (with tables). */
export function isFixed(r: PlannerReservation): boolean {
  return r.tableIds.length > 0 && (r.status === 'seated' || r.locked);
}

/** The interval a reservation holds its tables: from its time to its end plus the buffer. */
export function stayOf(
  r: Pick<PlannerReservation, 'time' | 'durationMinutes'>,
  bufferMinutes: number,
) {
  const start = toMinutes(r.time);
  return { start, end: start + r.durationMinutes + bufferMinutes };
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  a.start < b.end && b.start < a.end;

/** Table labels for reasons: `4+5`. */
function labelsOf(tables: readonly Table[], indices: readonly number[]): string {
  return indices.map((i) => tables[i]!.label).join('+');
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function assignTables(
  plan: PlanData,
  settings: Settings,
  reservations: readonly PlannerReservation[],
  options: AssignOptions = {},
): AssignResult {
  const clock = options.clock ?? defaultClock;
  const started = clock();
  const budget = options.timeBudgetMs ?? ASSIGN_BUDGET_MS;
  // The node budget decides the result; the clock stops only a machine far slower than expected.
  const safetyDeadline = started + budget * SAFETY_FACTOR;
  const maxNodes = options.maxNodes ?? Math.max(1000, Math.round(budget * NODES_PER_MS));
  const w = settings.weights;
  const tables = plan.tables;
  const model = options.model ?? planModel(plan, settings);
  const tableIndex = new Map(tables.map((t, i) => [t.id, i]));
  const allOptions = seatingOptions(plan, settings, model);
  const optionByKey = new Map(allOptions.map((o) => [o.key, o]));

  const active = reservations.filter(isActive).slice().sort(byId);
  const fixed = active.filter(isFixed);
  const free = active.filter((r) => !isFixed(r));

  // ---------------------------------------------------------------------------------------
  // Fixed reservations: they keep their tables; clashes among them are reported, never solved.
  const conflicts: AssignConflict[] = [];
  const fixedStays = fixed.map((r) => ({ r, ...stayOf(r, settings.bufferMinutes) }));
  /** Per table, the stays of fixed reservations on it. */
  const fixedOn: { start: number; end: number; id: string }[][] = tables.map(() => []);
  for (const f of fixedStays) {
    const missing = f.r.tableIds.filter((id) => !tableIndex.has(id));
    if (missing.length > 0) {
      conflicts.push({
        reservationIds: [f.r.id],
        tableIds: missing,
        reason: `La mesa ${missing.join(', ')} ya no está en el plano`,
      });
    }
    for (const id of f.r.tableIds) {
      const t = tableIndex.get(id);
      if (t !== undefined) fixedOn[t]!.push({ start: f.start, end: f.end, id: f.r.id });
    }
  }
  for (let i = 0; i < fixedStays.length; i++) {
    for (let j = i + 1; j < fixedStays.length; j++) {
      const a = fixedStays[i]!;
      const b = fixedStays[j]!;
      if (!overlaps(a, b)) continue;
      const shared = a.r.tableIds.filter((id) => b.r.tableIds.includes(id) && tableIndex.has(id));
      if (shared.length === 0) continue;
      const labels = shared.map((id) => tables[tableIndex.get(id)!]!.label).join('+');
      conflicts.push({
        reservationIds: [a.r.id, b.r.id],
        tableIds: shared,
        reason: `Dos reservas fijadas coinciden en la mesa ${labels} (${a.r.time} y ${b.r.time})`,
      });
    }
  }

  // ---------------------------------------------------------------------------------------
  // Variables: each free reservation with its options, cheapest first.
  const previousOf = (r: PlannerReservation) => options.previous?.[r.id] ?? r.tableIds;
  const priorityBonus = (o: SeatingOption) =>
    (0.05 * o.tables.reduce((sum, t) => sum + tables[t]!.priority, 0)) / o.tables.length;

  const optionCost = (r: PlannerReservation, o: SeatingOption): number => {
    let cost = w.waste * (o.maxCovers - r.partySize) + w.join * (o.tables.length - 1);
    if (r.zoneId && o.tables.some((t) => tables[t]!.zoneId !== r.zoneId)) cost += w.zone;
    for (const t of o.tables) {
      if (tables[t]!.accessible && !r.needs.accessible) cost += w.special;
      if (tables[t]!.vip && !r.needs.vip) cost += w.special;
    }
    const previous = previousOf(r);
    if (previous.length > 0 && tableSetKey(previous) !== o.key) cost += w.move;
    return cost - priorityBonus(o);
  };

  const fixedBlocks = (o: SeatingOption, stay: { start: number; end: number }) =>
    o.tables.some((t) => fixedOn[t]!.some((f) => overlaps(f, stay)));

  const accessibleOk = (r: PlannerReservation, o: SeatingOption) =>
    !r.needs.accessible || o.tables.some((t) => tables[t]!.accessible);

  const variables: Variable[] = free.map((r) => {
    const stay = stayOf(r, settings.bufferMinutes);
    // Leaving without a table a party that had one is also a move: on a tie it keeps its table.
    const unseatedCost = w.unseatedPerCover * r.partySize + (previousOf(r).length > 0 ? w.move : 0);
    const normal: Value[] = [];
    const undersized: SeatingOption[] = [];
    for (const o of allOptions) {
      if (!accessibleOk(r, o) || fixedBlocks(o, stay)) continue;
      if (r.partySize <= o.maxCovers && r.partySize >= o.minCovers) {
        normal.push({ option: o, cost: optionCost(r, o), undersized: false });
      } else if (!o.combo && r.partySize < o.minCovers && r.partySize <= o.maxCovers) {
        // Below its minimum, but never more people than its usable chairs.
        undersized.push(o);
      }
    }
    // A table below its minimum only when nothing else fits: dearer than every normal option, still
    // cheaper than leaving the party without a table.
    const ceiling = normal.reduce((max, v) => Math.max(max, v.cost), 0) + 1;
    const values = [
      ...normal,
      ...undersized.map((o) => ({
        option: o,
        cost: Math.min(ceiling + optionCost(r, o), unseatedCost * 0.9),
        undersized: true,
      })),
    ].sort(
      (a, b) =>
        a.cost - b.cost || (a.option.key < b.option.key ? -1 : a.option.key > b.option.key ? 1 : 0),
    );
    return { r, ...stay, values, unseatedCost };
  });

  const n = variables.length;
  const overlap = new Uint8Array(n * n);
  /** Per variable, the others whose stay overlaps its own (the only ones that can clash). */
  const neighbours: number[][] = variables.map(() => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (overlaps(variables[i]!, variables[j]!)) {
        overlap[i * n + j] = 1;
        overlap[j * n + i] = 1;
        neighbours[i]!.push(j);
        neighbours[j]!.push(i);
      }
    }
  }

  /** Per variable, the index of each of its values by tables key (for swaps). */
  const keyIndex = variables.map((v) => new Map(v.values.map((value, k) => [value.option.key, k])));

  /** Per variable, its values in cost order with "unseated" (-1) where its cost puts it. */
  const valueOrder = variables.map((v) => {
    const order: number[] = [];
    let unseatedPlaced = false;
    v.values.forEach((value, k) => {
      if (!unseatedPlaced && value.cost > v.unseatedCost) {
        order.push(-1);
        unseatedPlaced = true;
      }
      order.push(k);
    });
    if (!unseatedPlaced) order.push(-1);
    return order;
  });

  // ---------------------------------------------------------------------------------------
  // Solution state shared by every phase: the value chosen per variable (-1 = unseated).
  let nodes = 0;
  let aborted = false;
  /** Work of the local search, budgeted apart so it can never eat the search's nodes. */
  let moves = 0;
  const maxMoves = maxNodes * LOCAL_SEARCH_FACTOR;
  /** The clock is looked at every 256 units of work, and only as a safety stop. */
  const clockStop = (work: number) => (work & 255) === 0 && clock() > safetyDeadline;
  const outOfBudget = () => {
    if (aborted) return true;
    if (nodes >= maxNodes || clockStop(nodes)) aborted = true;
    return aborted;
  };

  const valueCost = (i: number, k: number) =>
    k < 0 ? variables[i]!.unseatedCost : variables[i]!.values[k]!.cost;

  /** Whether `i` can take value `k` given the others' choices in `choice` (skipping `ignore`). */
  const feasible = (i: number, k: number, choice: Int32Array, ignore?: ReadonlySet<number>) => {
    if (k < 0) return true;
    const mine = variables[i]!.values[k]!.option.tables;
    for (const j of neighbours[i]!) {
      if (choice[j]! < 0 || ignore?.has(j)) continue;
      const theirs = variables[j]!.values[choice[j]!]!.option.tables;
      for (const t of mine) if (theirs.includes(t)) return false;
    }
    return true;
  };

  const totalCost = (choice: Int32Array) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += valueCost(i, choice[i]!);
    return sum;
  };

  // (1) Greedy.
  const greedyOrder = [...Array(n).keys()].sort(
    (a, b) =>
      variables[b]!.r.partySize - variables[a]!.r.partySize ||
      variables[a]!.values.length - variables[b]!.values.length ||
      variables[a]!.start - variables[b]!.start ||
      byId(variables[a]!.r, variables[b]!.r),
  );
  const best = new Int32Array(n).fill(-1);
  for (const i of greedyOrder) {
    const values = variables[i]!.values;
    for (let k = 0; k < values.length; k++) {
      if (values[k]!.cost >= variables[i]!.unseatedCost) break;
      if (feasible(i, k, best)) {
        best[i] = k;
        break;
      }
    }
  }
  // Local search on the greedy solution first: whatever the search finds later must beat this.
  localSearch();
  let bestCost = totalCost(best);

  // (2) Branch and bound per independent group, on part of the node budget.
  const groups = independentGroups(variables, overlap, n);
  const searchBudget = Math.floor(maxNodes * SEARCH_SHARE);
  let optimal = true;
  groups.forEach((group, g) => {
    // Each group gets its share of what is left, so a large group cannot starve the others.
    const share = Math.floor((searchBudget - nodes) / (groups.length - g));
    if (!searchGroup(group, share, 4).complete) optimal = false;
  });

  /**
   * Branch and bound over the variables of `group`, everyone else keeping their current choice
   * (their tables are taken). Improves `best` in place when it finds a cheaper choice for the group;
   * `complete` means the whole tree was explored, so the group's choice is optimal.
   */
  function searchGroup(
    group: number[],
    nodeShare: number,
    restarts: number,
  ): { complete: boolean; nodes: number } {
    const startNodes = nodes;
    const limit = nodes + nodeShare;
    const m = group.length;
    const inGroup = new Set(group);
    let bound = group.reduce((sum, i) => sum + valueCost(i, best[i]!), 0);
    // A lone reservation needs no tree: its cheapest free value is its best.
    if (m === 1) {
      const i = group[0]!;
      for (let k = -1; k < variables[i]!.values.length; k++) {
        if (valueCost(i, k) < valueCost(i, best[i]!) - EPS && feasible(i, k, best)) best[i] = k;
      }
      return { complete: true, nodes: 0 };
    }

    // Blocking counters per (variable, value): how many chosen values clash with it.
    const offset = new Map<number, number>();
    let size = 0;
    for (const i of group) {
      offset.set(i, size);
      size += variables[i]!.values.length;
    }
    const blocked = new Int32Array(size);
    /** Per table, the (variable, value) pairs of this group using it. */
    const users: number[][] = tables.map(() => []);
    for (const i of group) {
      variables[i]!.values.forEach((v, k) => {
        for (const t of v.option.tables) users[t]!.push(i, k);
      });
    }
    // What the reservations outside the group already hold: closed from the start.
    const baseBlocked = new Int32Array(size);
    for (let j = 0; j < n; j++) {
      if (inGroup.has(j) || best[j]! < 0) continue;
      for (const t of variables[j]!.values[best[j]!]!.option.tables) {
        const list = users[t]!;
        for (let p = 0; p < list.length; p += 2) {
          const i = list[p]!;
          if (overlap[i * n + j]) baseBlocked[offset.get(i)! + list[p + 1]!]!++;
        }
      }
    }

    const orderings: ((a: number, b: number) => number)[] = [
      (a, b) => variables[b]!.r.partySize - variables[a]!.r.partySize,
      (a, b) => variables[a]!.values.length - variables[b]!.values.length,
      (a, b) => variables[a]!.start - variables[b]!.start,
      (a, b) => variables[b]!.end - variables[b]!.start - (variables[a]!.end - variables[a]!.start),
    ];
    const tieBreak = (a: number, b: number) =>
      variables[b]!.r.partySize - variables[a]!.r.partySize ||
      variables[a]!.start - variables[b]!.start ||
      byId(variables[a]!.r, variables[b]!.r);

    const choice = new Int32Array(n).fill(-1);
    const assigned = new Uint8Array(n);
    /** The cheapest value still open per variable (its unseated cost when none is). */
    const minOpen = new Float64Array(n);
    const refreshMin = (i: number) => {
      const values = variables[i]!.values;
      const base = offset.get(i)!;
      let min = variables[i]!.unseatedCost;
      for (let k = 0; k < values.length; k++) {
        if (values[k]!.cost >= min) break;
        if (blocked[base + k] === 0) {
          min = values[k]!.cost;
          break;
        }
      }
      minOpen[i] = min;
    };

    for (let restart = 0; restart < restarts; restart++) {
      const order = [...group].sort((a, b) => orderings[restart]!(a, b) || tieBreak(a, b));
      const restartLimit = nodes + Math.floor((limit - nodes) / (restarts - restart));
      blocked.set(baseBlocked);
      assigned.fill(0);
      let pendingSum = 0;
      for (const i of group) {
        refreshMin(i);
        pendingSum += minOpen[i]!;
      }
      let current = 0;
      let stopped = false;

      const choose = (i: number, k: number, trail: number[]) => {
        if (k < 0) return;
        for (const t of variables[i]!.values[k]!.option.tables) {
          const list = users[t]!;
          for (let p = 0; p < list.length; p += 2) {
            const j = list[p]!;
            if (assigned[j] || j === i || !overlap[i * n + j]) continue;
            const idx = offset.get(j)! + list[p + 1]!;
            blocked[idx]!++;
            trail.push(idx, j);
          }
        }
      };

      const dfs = (depth: number): void => {
        if (stopped) return;
        if (depth === m) {
          if (current < bound - EPS) {
            bound = current;
            for (const i of group) best[i] = choice[i]!;
          }
          return;
        }
        const i = order[depth]!;
        const base = offset.get(i)!;
        const ownMin = minOpen[i]!;
        assigned[i] = 1;
        pendingSum -= ownMin;
        for (const value of valueOrder[i]!) {
          if (value >= 0 && blocked[base + value] !== 0) continue;
          const cost = valueCost(i, value);
          // Bound: what is chosen so far plus the cheapest open value of everyone pending.
          if (current + cost + pendingSum >= bound - EPS) {
            // Values are in cost order: the rest cannot do better.
            break;
          }
          nodes++;
          if (nodes >= restartLimit || outOfBudget()) {
            stopped = true;
            break;
          }
          const trail: number[] = [];
          choose(i, value, trail);
          // Forward checking: the pending variables whose cheapest value just closed.
          const touched = new Set<number>();
          for (let p = 1; p < trail.length; p += 2) touched.add(trail[p]!);
          const before = new Map<number, number>();
          for (const j of touched) {
            before.set(j, minOpen[j]!);
            pendingSum -= minOpen[j]!;
            refreshMin(j);
            pendingSum += minOpen[j]!;
          }
          choice[i] = value;
          current += cost;
          dfs(depth + 1);
          current -= cost;
          choice[i] = -1;
          for (let p = 0; p < trail.length; p += 2) blocked[trail[p]!]!--;
          for (const [j, min] of before) {
            pendingSum += min - minOpen[j]!;
            minOpen[j] = min;
          }
          if (stopped) break;
        }
        pendingSum += ownMin;
        assigned[i] = 0;
      };

      dfs(0);
      if (!stopped) return { complete: true, nodes: nodes - startNodes };
      if (aborted) break;
    }
    return { complete: false, nodes: nodes - startNodes };
  }

  // (3) Local search, then each window of reservations (by start time) searched again with the
  // rest frozen, with what is left of the node budget; then local search once more.
  localSearch();
  if (!optimal) {
    improveWindows();
    localSearch();
  }
  bestCost = totalCost(best);

  function improveWindows() {
    const byStart = [...Array(n).keys()].sort(
      (a, b) => variables[a]!.start - variables[b]!.start || byId(variables[a]!.r, variables[b]!.r),
    );
    let improved = true;
    while (improved && !aborted && nodes < maxNodes) {
      improved = false;
      for (let from = 0; from < n && !aborted && nodes < maxNodes; from += WINDOW_STRIDE) {
        const window = byStart.slice(from, from + WINDOW_SIZE);
        if (window.length < 2) break;
        const before = window.reduce((sum, i) => sum + valueCost(i, best[i]!), 0);
        searchGroup(window, Math.min(WINDOW_NODES, maxNodes - nodes), 1);
        const after = window.reduce((sum, i) => sum + valueCost(i, best[i]!), 0);
        if (after < before - EPS) improved = true;
        if (from + WINDOW_SIZE >= n) break;
      }
    }
  }

  /**
   * Local search on `best`: moves, swaps and ejections while the cost goes down. A per-table index
   * of who sits there keeps each check to the tables involved instead of every reservation.
   */
  function localSearch() {
    const occ: number[][] = tables.map(() => []);
    const tablesOf = (i: number, k: number) =>
      k < 0 ? [] : variables[i]!.values[k]!.option.tables;
    const set = (i: number, k: number) => {
      for (const t of tablesOf(i, best[i]!)) occ[t]!.splice(occ[t]!.indexOf(i), 1);
      best[i] = k;
      for (const t of tablesOf(i, k)) occ[t]!.push(i);
    };
    for (let i = 0; i < n; i++) for (const t of tablesOf(i, best[i]!)) occ[t]!.push(i);
    /** Who holds the tables of value `k` of `i` at an overlapping time. */
    const holders = (i: number, k: number): number[] => {
      const result: number[] = [];
      for (const t of tablesOf(i, k)) {
        for (const j of occ[t]!) {
          if (j !== i && overlap[i * n + j] && !result.includes(j)) result.push(j);
        }
      }
      return result;
    };
    const free = (i: number, k: number) => holders(i, k).length === 0;
    let stopped = false;
    /** One unit of work; true when the local search must stop (its budget or the safety clock). */
    const timeUp = () => {
      if (stopped || aborted) return true;
      moves++;
      if (moves >= maxMoves || clockStop(moves)) stopped = true;
      return stopped;
    };

    let improved = true;
    let rounds = 0;
    while (improved && rounds < 20 && !timeUp()) {
      improved = false;
      rounds++;
      // Move: a reservation to a cheaper value that is free.
      for (let i = 0; i < n && !timeUp(); i++) {
        const current = valueCost(i, best[i]!);
        for (const k of valueOrder[i]!) {
          if (valueCost(i, k) >= current - EPS) break;
          if (free(i, k)) {
            set(i, k);
            improved = true;
            break;
          }
        }
      }
      // Swap: two reservations exchange their tables.
      for (let i = 0; i < n && !timeUp(); i++) {
        for (const j of neighbours[i]!) {
          if (j <= i) continue;
          const ki = best[i]!;
          const kj = best[j]!;
          if (ki < 0 || kj < 0) continue;
          const ni = keyIndex[i]!.get(variables[j]!.values[kj]!.option.key);
          const nj = keyIndex[j]!.get(variables[i]!.values[ki]!.option.key);
          if (ni === undefined || nj === undefined) continue;
          const delta = valueCost(i, ni) + valueCost(j, nj) - valueCost(i, ki) - valueCost(j, kj);
          if (delta >= -EPS) continue;
          set(i, -1);
          set(j, -1);
          if (free(i, ni) && free(j, nj)) {
            set(i, ni);
            set(j, nj);
            improved = true;
          } else {
            set(i, ki);
            set(j, kj);
          }
        }
      }
      // Eject: a reservation takes a cheaper option held by one or two others, which move to their
      // cheapest free value (unseated only if nothing else is free).
      for (let i = 0; i < n && !timeUp(); i++) {
        let tries = 0;
        for (const k of valueOrder[i]!) {
          const ki = best[i]!;
          if (k < 0 || valueCost(i, k) >= valueCost(i, ki) - EPS) break;
          const blockers = holders(i, k);
          if (blockers.length === 0 || blockers.length > 2) continue;
          // The cheapest few options are where an ejection pays; trying every one of a party with
          // no table in a full room costs far more than it finds.
          if (++tries > EJECT_TRIES) break;
          const old = blockers.map((j) => best[j]!);
          const before =
            valueCost(i, ki) + blockers.reduce((sum, j, b) => sum + valueCost(j, old[b]!), 0);
          // The cheapest each blocker could possibly pay: when even that is not cheaper, skip.
          const cheapest = (j: number) => valueCost(j, valueOrder[j]![0]!);
          const floor = blockers.reduce((sum, j) => sum + cheapest(j), valueCost(i, k));
          if (floor >= before - EPS) continue;
          for (const j of blockers) set(j, -1);
          set(i, k);
          let after = valueCost(i, k);
          let rest = floor - after;
          for (const j of blockers) {
            rest -= cheapest(j);
            // In cost order: stop at the first value that would no longer make the move pay.
            let l = -1;
            for (const value of valueOrder[j]!) {
              if (after + valueCost(j, value) + rest >= before - EPS) break;
              if (value < 0 || free(j, value)) {
                l = value;
                break;
              }
            }
            set(j, l);
            after += valueCost(j, l);
          }
          if (after < before - EPS) {
            improved = true;
            break;
          }
          for (const j of blockers) set(j, -1);
          set(i, ki);
          blockers.forEach((j, b) => set(j, old[b]!));
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------
  // Output.
  const zoneName = (id: string | null | undefined) => plan.zones.find((z) => z.id === id)?.name;
  const assignments: Assignment[] = [];
  const unseated: Unseated[] = [];
  /** Per table, the stays seated on it (fixed and planned), for alternatives and stats. */
  const busy: { start: number; end: number }[][] = tables.map((_, t) =>
    fixedOn[t]!.map(({ start, end }) => ({ start, end })),
  );
  for (let i = 0; i < n; i++) {
    const k = best[i]!;
    if (k < 0) continue;
    for (const t of variables[i]!.values[k]!.option.tables) {
      busy[t]!.push({ start: variables[i]!.start, end: variables[i]!.end });
    }
  }

  for (const f of fixedStays) {
    assignments.push({
      reservationId: f.r.id,
      tableIds: [...f.r.tableIds],
      reason: f.r.status === 'seated' ? 'Ya está sentada' : 'Asignada a mano',
      fixed: true,
    });
  }

  for (let i = 0; i < n; i++) {
    const v = variables[i]!;
    const r = v.r;
    const k = best[i]!;
    if (k >= 0) {
      const value = v.values[k]!;
      assignments.push({
        reservationId: r.id,
        tableIds: value.option.tableIds,
        reason: assignedReason(i, value),
        fixed: false,
      });
    } else {
      unseated.push({
        reservationId: r.id,
        reason: unseatedReason(v),
        alternatives: alternativesFor(v),
      });
    }
  }

  function assignedReason(i: number, value: Value): string {
    const r = variables[i]!.r;
    const o = value.option;
    const parts: string[] = [];
    if (r.needs.accessible) parts.push('Mesa accesible pedida');
    const free = o.maxCovers - r.partySize;
    if (value.undersized) {
      parts.push(`Mesa ${labelsOf(tables, o.tables)} por debajo de su mínimo: no quedaba otra`);
    } else if (o.combo) {
      // Other options that were free for it in the final plan: none means the join was forced.
      const others = variables[i]!.values.filter(
        (other) =>
          other !== value && !other.undersized && optionFree(other.option, variables[i]!, i),
      );
      parts.push(
        others.length === 0
          ? `Junta ${labelsOf(tables, o.tables)}: única opción a las ${r.time}`
          : `Junta ${labelsOf(tables, o.tables)} para ${r.partySize}`,
      );
    } else if (free === 0) {
      parts.push('Encaja justo (0 sillas libres)');
    } else {
      parts.push(
        `Mesa ${labelsOf(tables, o.tables)}: ${plural(free, 'silla libre', 'sillas libres')}`,
      );
    }
    if (r.zoneId) {
      const name = zoneName(r.zoneId) ?? 'la zona pedida';
      parts.push(
        o.tables.every((t) => tables[t]!.zoneId === r.zoneId)
          ? `En ${name}, como pidió`
          : `Sin sitio en ${name}`,
      );
    }
    if (r.needs.vip && o.tables.some((t) => tables[t]!.vip)) parts.push('Mesa VIP');
    return parts.join(' · ');
  }

  /** Whether an option is free for variable `i` with everyone else as planned. */
  function optionFree(o: SeatingOption, v: { start: number; end: number }, i: number): boolean {
    return o.tables.every((t) =>
      busy[t]!.every((stay) => !overlaps(stay, v) || isOwnStay(i, t, stay)),
    );
  }

  /** Whether a busy entry of table `t` is variable `i`'s own stay. */
  function isOwnStay(i: number, t: number, stay: { start: number; end: number }): boolean {
    const k = best[i]!;
    return (
      k >= 0 &&
      variables[i]!.values[k]!.option.tables.includes(t) &&
      stay.start === variables[i]!.start &&
      stay.end === variables[i]!.end
    );
  }

  function unseatedReason(v: Variable): string {
    const r = v.r;
    const fitting = allOptions.filter((o) => r.partySize <= o.maxCovers);
    if (fitting.length === 0) return `No cabe: ninguna mesa ni junta admite ${r.partySize}`;
    if (r.needs.accessible && !fitting.some((o) => accessibleOk(r, o))) {
      return `No hay mesa accesible para ${r.partySize}`;
    }
    if (v.values.length === 0 && !fitting.some((o) => !o.combo)) {
      return `No cabe: solo hay juntas para más de ${r.partySize}`;
    }
    // Free tables it could take, left unused because seating it there costs more than leaving it
    // out with the current weights: say so instead of "all busy".
    const freeValues = v.values.filter((value) => optionFree(value.option, v, -1));
    if (freeValues.length > 0) {
      const labels = labelsOf(tables, freeValues[0]!.option.tables);
      return `Sin mesa por los pesos: la ${labels} está libre, pero con los pesos actuales sale más caro sentarla que dejarla fuera`;
    }
    return `No cabe: a las ${r.time} todas las mesas para ${r.partySize} están ocupadas`;
  }

  function alternativesFor(v: Variable): string[] {
    const r = v.r;
    const length = v.end - v.start;
    const window = options.service
      ? { from: toMinutes(options.service.start), to: toMinutes(options.service.lastSeating) }
      : undefined;
    const result: string[] = [];
    for (const delta of ALTERNATIVE_OFFSETS) {
      const start = v.start + delta;
      if (start < 0 || (window && (start < window.from || start > window.to))) continue;
      const stay = { start, end: start + length };
      const fits = allOptions.some(
        (o) =>
          accessibleOk(r, o) &&
          r.partySize <= o.maxCovers &&
          (o.combo ? r.partySize >= o.minCovers : true) &&
          o.tables.every((t) => busy[t]!.every((b) => !overlaps(b, stay))),
      );
      if (fits) result.push(fromMinutes(start));
    }
    return result;
  }

  // Joins to prepare: each set of tables pushed together, from the first reservation using it.
  const joins = new Map<string, { tableIds: string[]; from: number }>();
  for (const a of assignments) {
    if (a.tableIds.length < 2) continue;
    const start = toMinutes(active.find((r) => r.id === a.reservationId)!.time);
    const key = tableSetKey(a.tableIds);
    const existing = joins.get(key);
    if (!existing || start < existing.from) joins.set(key, { tableIds: a.tableIds, from: start });
  }
  const joinsToPrepare = [...joins.entries()]
    .sort(([ka, a], [kb, b]) => a.from - b.from || (ka < kb ? -1 : 1))
    .map(([, j]) => ({ tableIds: j.tableIds, from: fromMinutes(j.from) }));

  const stats = statsOf(plan, active, assignments, optionByKey, tableIndex);
  assignments.sort((a, b) => {
    const ra = active.find((r) => r.id === a.reservationId)!;
    const rb = active.find((r) => r.id === b.reservationId)!;
    return toMinutes(ra.time) - toMinutes(rb.time) || byId(ra, rb);
  });

  return {
    assignments,
    unseated,
    joinsToPrepare,
    conflicts,
    stats,
    cost: Math.round(bestCost * 1000) / 1000,
    optimal: optimal && !aborted,
  };
}

/**
 * Groups of reservations that can compete for a table (they overlap in time and some option of
 * each shares a table): groups never affect each other, so each is searched alone.
 */
function independentGroups(
  variables: readonly Variable[],
  overlap: Uint8Array,
  n: number,
): number[][] {
  const parent = [...Array(n).keys()];
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const tablesOf = variables.map((v) => {
    const set = new Set<number>();
    for (const value of v.values) for (const t of value.option.tables) set.add(t);
    return set;
  });
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!overlap[i * n + j]) continue;
      const [small, large] =
        tablesOf[i]!.size < tablesOf[j]!.size
          ? [tablesOf[i]!, tablesOf[j]!]
          : [tablesOf[j]!, tablesOf[i]!];
      for (const t of small) {
        if (large.has(t)) {
          parent[find(i)] = find(j);
          break;
        }
      }
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  }
  // Smallest first, so what small groups leave of their share goes to the large ones; then by the
  // first member, so the order (and the budget split) is stable.
  return [...groups.values()].sort((a, b) => a.length - b.length || a[0]! - b[0]!);
}

function statsOf(
  plan: PlanData,
  active: readonly PlannerReservation[],
  assignments: readonly Assignment[],
  optionByKey: ReadonlyMap<string, SeatingOption>,
  tableIndex: ReadonlyMap<string, number>,
): AssignStats {
  const byIdMap = new Map(active.map((r) => [r.id, r]));
  let coversSeated = 0;
  let wasted = 0;
  const used = new Set<string>();
  const events: { at: number; delta: number }[] = [];
  for (const a of assignments) {
    const r = byIdMap.get(a.reservationId)!;
    coversSeated += r.partySize;
    const capacity =
      optionByKey.get(tableSetKey(a.tableIds))?.maxCovers ??
      a.tableIds.reduce((sum, id) => {
        const t = tableIndex.get(id);
        return sum + (t === undefined ? 0 : plan.tables[t]!.maxCovers);
      }, 0);
    wasted += Math.max(0, capacity - r.partySize);
    for (const id of a.tableIds) used.add(id);
    const start = toMinutes(r.time);
    events.push(
      { at: start, delta: r.partySize },
      { at: start + r.durationMinutes, delta: -r.partySize },
    );
  }
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let now = 0;
  let peak = 0;
  for (const e of events) {
    now += e.delta;
    if (now > peak) peak = now;
  }
  const seats = plan.tables.reduce((sum, t) => sum + t.seats, 0);
  return {
    coversSeated,
    coversTotal: active.reduce((sum, r) => sum + r.partySize, 0),
    seatsWastedAvg: assignments.length ? Math.round((wasted / assignments.length) * 100) / 100 : 0,
    tablesUsed: used.size,
    peakOccupancy: seats > 0 ? Math.round((peak / seats) * 100) / 100 : 0,
  };
}
