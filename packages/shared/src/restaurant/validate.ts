import type { Obstacle, PlanData, RestaurantSettings, Table } from '../schemas/restaurant';
import { findAdjacency, planModel, type PlanModel, type TableModel } from './combos';
import { CHAIR_SIZE_M } from './constants';
import {
  boxesNear,
  boxOf,
  chairOutward,
  insideRoom,
  minGap,
  obstaclePolygon,
  polygonArea,
  polygonGap,
  PLACEMENT_TOLERANCE_M,
  polygonsOverlap,
  rectPolygon,
  type Box,
  type Gap,
  type PlanPoint,
  type Polygon,
} from './geometry';

/**
 * Checks of a floor plan, shown live in the editor. Errors stop the plan from being saved (a table
 * outside the room, two things on the same spot, repeated labels, impossible covers); warnings are
 * advice (narrow aisles, a chair against a wall, capacity and chairs).
 */

export type PlanIssueCode =
  | 'out_of_room'
  | 'overlap'
  | 'duplicate_label'
  | 'min_gt_max'
  | 'aisle'
  | 'wall_clearance'
  | 'accessible_route'
  | 'capacity'
  | 'chairs_inventory'
  | 'unknown_zone'
  | 'combo_unknown_table';

export interface PlanIssue {
  code: PlanIssueCode;
  severity: 'error' | 'warning';
  message: string;
  /** Tables, obstacles or combos involved, so the editor can select them. */
  ids: string[];
  /** For clearances: the gap measured and where, for a dimension line. */
  measure?: { from: PlanPoint; to: PlanPoint; distanceM: number };
}

type Settings = Pick<
  RestaurantSettings,
  'joinGapM' | 'aisleMinM' | 'wallClearanceM' | 'accessibleAisleM' | 'm2PerDiner'
>;

const OBSTACLE_NAMES: Record<Obstacle['kind'], string> = {
  wall: 'una pared',
  column: 'una columna',
  bar: 'la barra',
  door: 'una puerta',
  other: 'un obstáculo',
};

/** `0,52` */
export function formatMetres(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

const tableName = (t: Table) => `la mesa ${t.label}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

interface ObstacleModel {
  obstacle: Obstacle;
  polygon: Polygon;
  box: Box;
}

/** The geometry the checks need, worked out once per plan. */
export interface ValidationContext {
  model: PlanModel;
  obstacles: ObstacleModel[];
}

export function validationContext(
  plan: Pick<PlanData, 'tables' | 'obstacles'>,
  settings: Pick<RestaurantSettings, 'joinGapM'>,
): ValidationContext {
  return {
    model: planModel(plan, settings),
    obstacles: plan.obstacles.map((obstacle) => {
      const polygon = obstaclePolygon(obstacle);
      return { obstacle, polygon, box: boxOf([polygon]) };
    }),
  };
}

/**
 * The chairs of `m` actually placed: those not blocked (under another table's top, or standing on
 * a chair of an earlier table pushed together with it; see `blockedChairs`). Blocked chairs are
 * neither placed nor counted, so they are never an overlap.
 */
function standingChairs(m: TableModel, ctx: ValidationContext): Polygon[] {
  const blocked = ctx.model.blocked[m.index]!;
  return m.chairPolygons.filter((_, index) => !blocked.has(index));
}

/** Issues of one table alone: the room, obstacles, walls, covers. */
function singleTableIssues(
  plan: Pick<PlanData, 'widthM' | 'depthM' | 'zones'>,
  m: TableModel,
  chairs: Polygon[],
  ctx: ValidationContext,
  settings: Settings,
): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const t = m.table;
  const shapes = [m.body, ...chairs];
  if (!shapes.every((p) => insideRoom(p, plan.widthM, plan.depthM))) {
    issues.push({
      code: 'out_of_room',
      severity: 'error',
      message: `${capitalize(tableName(t))} se sale de la sala`,
      ids: [t.id],
    });
  }
  if (t.minCovers > t.maxCovers) {
    issues.push({
      code: 'min_gt_max',
      severity: 'error',
      message: `${capitalize(tableName(t))} tiene un mínimo de comensales mayor que su máximo`,
      ids: [t.id],
    });
  }
  if (t.zoneId && !plan.zones.some((z) => z.id === t.zoneId)) {
    issues.push({
      code: 'unknown_zone',
      severity: 'warning',
      message: `${capitalize(tableName(t))} está en una zona que ya no existe`,
      ids: [t.id],
    });
  }
  // Behind each chair: the strip a chair needs to be pulled out (its width by the wall clearance)
  // must stay inside the room and clear of obstacles. Sides without chairs may touch a wall.
  let closest: { gap: Gap; id?: string } | undefined;
  const keep = (gap: Gap, id?: string) => {
    if (!closest || gap.distance < closest.gap.distance) closest = { gap, ...(id && { id }) };
  };
  const clearance = settings.wallClearanceM;
  const near = ctx.obstacles.filter((o) => boxesNear(m.box, o.box, clearance + 0.01));
  for (const o of near) {
    if (shapes.some((shape) => polygonsOverlap(shape, o.polygon, PLACEMENT_TOLERANCE_M))) {
      issues.push({
        code: 'overlap',
        severity: 'error',
        message: `${capitalize(tableName(t))} choca con ${OBSTACLE_NAMES[o.obstacle.kind]}`,
        ids: [t.id, o.obstacle.id],
      });
    }
  }
  if (clearance > 0) {
    for (const polygon of chairs) {
      const chair = m.chairs[m.chairPolygons.indexOf(polygon)]!;
      const out = chairOutward(chair);
      const half = CHAIR_SIZE_M / 2;
      const zone = rectPolygon(
        chair.x + out.x * (half + clearance / 2),
        chair.y + out.y * (half + clearance / 2),
        CHAIR_SIZE_M,
        clearance,
        chair.rotation,
      );
      if (!insideRoom(zone, plan.widthM, plan.depthM)) {
        const back = { x: chair.x + out.x * half, y: chair.y + out.y * half };
        const distance = rayToWall(back, out, plan.widthM, plan.depthM);
        if (distance >= 0) {
          keep({
            distance,
            from: back,
            to: { x: back.x + out.x * distance, y: back.y + out.y * distance },
          });
        }
      }
      for (const o of near) {
        if (polygonsOverlap(zone, o.polygon) && !polygonsOverlap(polygon, o.polygon)) {
          keep(polygonGap(polygon, o.polygon), o.obstacle.id);
        }
      }
    }
  }
  if (closest) {
    issues.push({
      code: 'wall_clearance',
      severity: 'warning',
      message: `Solo ${formatMetres(closest.gap.distance)} m detrás de las sillas de ${tableName(t)} (mínimo ${formatMetres(settings.wallClearanceM)} m)`,
      ids: closest.id ? [t.id, closest.id] : [t.id],
      measure: { from: closest.gap.from, to: closest.gap.to, distanceM: closest.gap.distance },
    });
  }
  return issues;
}

/** How far a ray from `p` along the unit vector `d` goes before leaving the room. */
function rayToWall(p: PlanPoint, d: PlanPoint, widthM: number, depthM: number): number {
  let t = Infinity;
  if (d.x > 1e-9) t = Math.min(t, (widthM - p.x) / d.x);
  if (d.x < -1e-9) t = Math.min(t, -p.x / d.x);
  if (d.y > 1e-9) t = Math.min(t, (depthM - p.y) / d.y);
  if (d.y < -1e-9) t = Math.min(t, -p.y / d.y);
  return t;
}

/** Issues between two tables: overlap (with chairs) or an aisle narrower than the minimum. */
function pairIssues(
  a: TableModel,
  b: TableModel,
  chairsA: Polygon[],
  chairsB: Polygon[],
  settings: Settings,
): PlanIssue[] {
  if (!boxesNear(a.box, b.box, settings.aisleMinM + 0.01)) return [];
  const ids = [a.table.id, b.table.id];
  const names = `las mesas ${a.table.label} y ${b.table.label}`;
  const shapesA = [a.body, ...chairsA];
  const shapesB = [b.body, ...chairsB];
  const overlap = shapesA.some((sa) =>
    shapesB.some((sb) => polygonsOverlap(sa, sb, PLACEMENT_TOLERANCE_M)),
  );
  if (overlap) {
    return [
      { code: 'overlap', severity: 'error', message: `${capitalize(names)} se solapan`, ids },
    ];
  }
  // Tables pushed together are one: no aisle between them.
  if (findAdjacency(a, b, settings.joinGapM)) return [];
  const gap = minGap(shapesA, shapesB);
  if (gap.distance < settings.aisleMinM - 1e-6) {
    return [
      {
        code: 'aisle',
        severity: 'warning',
        message: `Solo ${formatMetres(gap.distance)} m entre ${names} (mínimo ${formatMetres(settings.aisleMinM)} m)`,
        ids,
        measure: { from: gap.from, to: gap.to, distanceM: gap.distance },
      },
    ];
  }
  return [];
}

/**
 * Approximate wheelchair route: an accessible table needs a straight strip `accessibleAisleM` wide
 * from one of its four sides (of the box around it and its chairs) to the wall of the room, free
 * of tables and obstacles. A real route can turn; this check does not follow it, so it can warn
 * about a table that is reachable round a corner. It is advice, not compliance.
 */
function accessibleRouteIssue(
  plan: Pick<PlanData, 'widthM' | 'depthM'>,
  m: TableModel,
  ctx: ValidationContext,
  allChairs: Polygon[][],
  settings: Settings,
): PlanIssue | null {
  const width = settings.accessibleAisleM;
  const { box } = m;
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const clampX = (x: number) => Math.min(Math.max(x, width / 2), plan.widthM - width / 2);
  const clampY = (y: number) => Math.min(Math.max(y, width / 2), plan.depthM - width / 2);
  const strips: Polygon[] = [];
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    if (x1 - x0 > 0.05 && y1 - y0 > 0.05) {
      strips.push(rectPolygon((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0));
    }
  };
  if (plan.widthM >= width) {
    add(clampX(cx) - width / 2, 0, clampX(cx) + width / 2, box.minY); // north
    add(clampX(cx) - width / 2, box.maxY, clampX(cx) + width / 2, plan.depthM); // south
  }
  if (plan.depthM >= width) {
    add(0, clampY(cy) - width / 2, box.minX, clampY(cy) + width / 2); // west
    add(box.maxX, clampY(cy) - width / 2, plan.widthM, clampY(cy) + width / 2); // east
  }
  const blocked = (strip: Polygon) =>
    ctx.model.models.some(
      (other) =>
        other !== m &&
        [other.body, ...allChairs[other.index]!].some((shape) => polygonsOverlap(shape, strip)),
    ) || ctx.obstacles.some((o) => polygonsOverlap(o.polygon, strip));
  if (strips.some((strip) => !blocked(strip))) return null;
  return {
    code: 'accessible_route',
    severity: 'warning',
    message: `La mesa accesible ${m.table.label} no tiene un paso de ${formatMetres(width)} m hasta la pared (comprobación aproximada)`,
    ids: [m.table.id],
  };
}

/**
 * Every issue of a plan. A table may stand where another's chairs would be (pushed together flush,
 * in a T or an L): those chairs are not placed (see `blockedChairs`), not an overlap.
 */
export function validatePlan(plan: PlanData, settings: Settings): PlanIssue[] {
  const ctx = validationContext(plan, settings);
  const { models } = ctx.model;
  const chairs = models.map((m) => standingChairs(m, ctx));
  const issues: PlanIssue[] = [];

  const labels = new Map<string, string[]>();
  for (const t of plan.tables) {
    const key = t.label.trim().toLowerCase();
    labels.set(key, [...(labels.get(key) ?? []), t.id]);
  }
  for (const [, ids] of labels) {
    if (ids.length > 1) {
      const label = plan.tables.find((t) => t.id === ids[0])!.label;
      issues.push({
        code: 'duplicate_label',
        severity: 'error',
        message: `Hay ${ids.length} mesas con la etiqueta ${label}`,
        ids,
      });
    }
  }

  for (const o of ctx.obstacles) {
    if (!insideRoom(o.polygon, plan.widthM, plan.depthM)) {
      issues.push({
        code: 'out_of_room',
        severity: 'error',
        message: `${capitalize(OBSTACLE_NAMES[o.obstacle.kind])} se sale de la sala`,
        ids: [o.obstacle.id],
      });
    }
  }

  for (const m of models)
    issues.push(...singleTableIssues(plan, m, chairs[m.index]!, ctx, settings));
  for (let i = 0; i < models.length; i++) {
    for (let j = i + 1; j < models.length; j++) {
      issues.push(...pairIssues(models[i]!, models[j]!, chairs[i]!, chairs[j]!, settings));
    }
  }
  for (const m of models) {
    if (!m.table.accessible) continue;
    const issue = accessibleRouteIssue(plan, m, ctx, chairs, settings);
    if (issue) issues.push(issue);
  }

  const seats = plan.tables.reduce((sum, t) => sum + t.seats, 0);
  const usable =
    plan.widthM * plan.depthM - ctx.obstacles.reduce((sum, o) => sum + polygonArea(o.polygon), 0);
  const allowed = Math.floor(Math.max(0, usable) / settings.m2PerDiner);
  if (seats > allowed) {
    issues.push({
      code: 'capacity',
      severity: 'warning',
      message: `${seats} plazas superan el aforo de ${allowed} (${formatMetres(settings.m2PerDiner)} m² por comensal)`,
      ids: [],
    });
  }

  // An inventory of 0 means it was never filled in.
  const placed = chairs.reduce((sum, list) => sum + list.length, 0);
  if (plan.chairsInventory > 0 && placed > plan.chairsInventory) {
    issues.push({
      code: 'chairs_inventory',
      severity: 'warning',
      message: `Hacen falta ${placed} sillas y hay ${plan.chairsInventory}`,
      ids: [],
    });
  }

  for (const combo of plan.combos) {
    const missing = combo.tableIds.filter((id) => !ctx.model.byId.has(id));
    if (missing.length > 0) {
      issues.push({
        code: 'combo_unknown_table',
        severity: 'warning',
        message: 'Una combinación nombra mesas que ya no están en el plano',
        ids: [combo.id],
      });
    } else if (combo.minCovers > combo.maxCovers) {
      issues.push({
        code: 'min_gt_max',
        severity: 'error',
        message: 'Una combinación tiene un mínimo de comensales mayor que su máximo',
        ids: [combo.id, ...combo.tableIds],
      });
    }
  }
  return issues;
}

export function hardErrors(issues: readonly PlanIssue[]): PlanIssue[] {
  return issues.filter((issue) => issue.severity === 'error');
}

/** The chairs actually placed in a plan: every table's, less those taken by tables pushed against it. */
export function chairsInUse(
  plan: PlanData,
  settings: Pick<RestaurantSettings, 'joinGapM'>,
): number {
  const ctx = validationContext(plan, settings);
  return ctx.model.models.reduce((sum, m) => sum + standingChairs(m, ctx).length, 0);
}

/**
 * The issues that involve one table, for checking a move without validating the whole plan
 * again: the room, obstacles, walls and its pairs with every other table. Same rules as
 * `validatePlan`.
 */
export function tablePlacementIssues(
  plan: PlanData,
  tableId: string,
  settings: Settings,
  ctx: ValidationContext = validationContext(plan, settings),
): PlanIssue[] {
  const m = ctx.model.byId.get(tableId);
  if (!m) return [];
  const { models } = ctx.model;
  const near = models.filter((o) => o === m || boxesNear(m.box, o.box, settings.aisleMinM + 1));
  const chairsOf = new Map(near.map((o) => [o.index, standingChairs(o, ctx)]));
  const issues = singleTableIssues(plan, m, chairsOf.get(m.index)!, ctx, settings);
  for (const other of near) {
    if (other === m) continue;
    issues.push(
      ...pairIssues(m, other, chairsOf.get(m.index)!, chairsOf.get(other.index)!, settings),
    );
  }
  return issues;
}
