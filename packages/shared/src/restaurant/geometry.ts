import type { Obstacle, PlanRect, Table } from '../schemas/restaurant';
import { CHAIR_PITCH_M, CHAIR_SIZE_M } from './constants';

/**
 * Pure geometry of the floor plan, in metres: origin top-left, x to the right, y down, rotations in
 * degrees clockwise on screen (the y axis points down). Every shape is a convex polygon, so the
 * overlap and distance checks are one algorithm (separating axes) for tables, chairs and obstacles.
 */

export interface PlanPoint {
  x: number;
  y: number;
}
export type Polygon = readonly PlanPoint[];

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Tolerance of exact geometry (and the room's walls): shapes touching (gap 0) do not overlap. 0.1 mm. */
export const GEOMETRY_EPSILON = 1e-4;

/**
 * Tolerance of every decision between two placed things (touching, joined, overlapping): 1.5 cm.
 * Positions are stored to the centimetre, so rounding can move one table up to 0.71 cm and two
 * tables up to 1.42 cm against each other; a join saved at any rotation must stay a join.
 */
export const PLACEMENT_TOLERANCE_M = 0.015;

/**
 * A round table is checked as a regular polygon inscribed in its circle: never larger than the
 * table, so two round tables apart never overlap, and with 64 sides at most 0.12 % of the radius
 * smaller (0.6 mm on a 1 m table), well inside the placement tolerance.
 */
const CIRCLE_SEGMENTS = 64;

/** The geometry a table needs: what moving, rotating or resizing changes. */
export type TableShapeData = Pick<
  Table,
  'shape' | 'widthM' | 'depthM' | 'x' | 'y' | 'rotation' | 'seats'
>;

export type ChairSide = 'top' | 'right' | 'bottom' | 'left' | 'around';

/** A chair: its centre, its turn (see `chairOutward`) and the table side it stands on. */
export interface Chair {
  index: number;
  x: number;
  y: number;
  rotation: number;
  side: ChairSide;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** `p` turned `deg` degrees around the origin. */
export function rotate(p: PlanPoint, deg: number): PlanPoint {
  if (deg % 360 === 0) return { x: p.x, y: p.y };
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** A point in a frame centred at `center` and turned `deg`, in room coordinates. */
export function toRoom(center: PlanPoint, deg: number, local: PlanPoint): PlanPoint {
  const r = rotate(local, deg);
  return { x: center.x + r.x, y: center.y + r.y };
}

/** The corners of a `w` × `h` rectangle centred at (`cx`, `cy`) turned `deg` (clockwise order). */
export function rectPolygon(cx: number, cy: number, w: number, h: number, deg = 0): Polygon {
  const hw = w / 2;
  const hh = h / 2;
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ].map((p) => toRoom({ x: cx, y: cy }, deg, p));
}

export function circlePolygon(cx: number, cy: number, radius: number): Polygon {
  return Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => {
    const a = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
    return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
  });
}

/** The table top as a polygon. */
export function tableBody(t: TableShapeData): Polygon {
  return t.shape === 'round'
    ? circlePolygon(t.x, t.y, t.widthM / 2)
    : rectPolygon(t.x, t.y, t.widthM, t.depthM, t.rotation);
}

/** An obstacle's rectangle (top-left `x`, `y`) turned around its centre. */
export function obstaclePolygon(o: Pick<Obstacle, 'rect' | 'rotation'>): Polygon {
  const { x, y, w, h } = o.rect;
  return rectPolygon(x + w / 2, y + h / 2, w, h, o.rotation);
}

export function rectToPolygon(r: PlanRect): Polygon {
  return rectPolygon(r.x + r.w / 2, r.y + r.h / 2, r.w, r.h);
}

/** How many chairs fit along an edge: one per pitch, and always at least one. */
export function sideCapacity(lengthM: number): number {
  return Math.max(1, Math.floor(lengthM / CHAIR_PITCH_M + 1e-9));
}

/**
 * How many chairs go on each side of a square or rectangular table: the long sides are filled
 * first (alternating, up to what fits), then the short ones; seats beyond what fits go round all
 * four sides. Two equal sides count `top`/`bottom` as the long ones.
 */
export function chairsPerSide(
  t: Pick<TableShapeData, 'widthM' | 'depthM' | 'seats'>,
): Record<'top' | 'right' | 'bottom' | 'left', number> {
  const counts = { top: 0, right: 0, bottom: 0, left: 0 };
  const horizontalLong = t.widthM >= t.depthM;
  const long: ('top' | 'bottom' | 'left' | 'right')[] = horizontalLong
    ? ['top', 'bottom']
    : ['left', 'right'];
  const short: ('top' | 'bottom' | 'left' | 'right')[] = horizontalLong
    ? ['left', 'right']
    : ['top', 'bottom'];
  const capLong = sideCapacity(horizontalLong ? t.widthM : t.depthM);
  const capShort = sideCapacity(horizontalLong ? t.depthM : t.widthM);
  let left = t.seats;
  const fill = (sides: typeof long, cap: number) => {
    let placed = true;
    while (left > 0 && placed) {
      placed = false;
      for (const side of sides) {
        if (left > 0 && counts[side] < cap) {
          counts[side]++;
          left--;
          placed = true;
        }
      }
    }
  };
  fill(long, capLong);
  fill(short, capShort);
  const all = [...long, ...short];
  for (let i = 0; left > 0; i++, left--) counts[all[i % all.length]!]++;
  return counts;
}

/**
 * Where the chairs of a table stand: squares of `CHAIR_SIZE_M` touching the table edge, spread
 * evenly along each side (see `chairsPerSide`), or evenly round a round table starting at the top.
 * Used by the canvas to draw them and by the checks of clearances, joins and lost seats.
 */
export function chairPositions(t: TableShapeData): Chair[] {
  const center = { x: t.x, y: t.y };
  const half = CHAIR_SIZE_M / 2;
  if (t.shape === 'round') {
    const radius = t.widthM / 2 + half;
    return Array.from({ length: t.seats }, (_, index) => {
      const angle = -90 + (360 * index) / t.seats + t.rotation;
      return {
        index,
        x: t.x + radius * Math.cos(rad(angle)),
        y: t.y + radius * Math.sin(rad(angle)),
        rotation: normalizeDeg(angle - 90),
        side: 'around' as const,
      };
    });
  }
  const counts = chairsPerSide(t);
  const hw = t.widthM / 2;
  const hd = t.depthM / 2;
  const chairs: Chair[] = [];
  const place = (side: Exclude<ChairSide, 'around'>, n: number) => {
    const length = side === 'top' || side === 'bottom' ? t.widthM : t.depthM;
    for (let i = 0; i < n; i++) {
      const along = -length / 2 + (length * (i + 0.5)) / n;
      const local =
        side === 'top'
          ? { x: along, y: -hd - half }
          : side === 'bottom'
            ? { x: -along, y: hd + half }
            : side === 'right'
              ? { x: hw + half, y: along }
              : { x: -hw - half, y: -along };
      const facing = { top: 180, right: 270, bottom: 0, left: 90 }[side];
      const p = toRoom(center, t.rotation, local);
      chairs.push({
        index: chairs.length,
        x: p.x,
        y: p.y,
        rotation: normalizeDeg(facing + t.rotation),
        side,
      });
    }
  };
  place('top', counts.top);
  place('right', counts.right);
  place('bottom', counts.bottom);
  place('left', counts.left);
  return chairs;
}

/**
 * The way a chair's back points (away from its table), as a unit vector. `rotation` is the angle
 * that turns the chair's local y axis onto it: 0 for a chair below its table, 180 above it.
 */
export function chairOutward(chair: Pick<Chair, 'rotation'>): PlanPoint {
  const r = rad(chair.rotation);
  return { x: -Math.sin(r), y: Math.cos(r) };
}

/** A chair's square, turned like the side it stands on. */
export function chairPolygon(chair: Chair): Polygon {
  return rectPolygon(chair.x, chair.y, CHAIR_SIZE_M, CHAIR_SIZE_M, chair.rotation);
}

export interface TableFootprint {
  body: Polygon;
  chairs: Polygon[];
  /** The box around the table and its chairs. */
  box: Box;
}

export function tableFootprint(t: TableShapeData): TableFootprint {
  const body = tableBody(t);
  const chairs = chairPositions(t).map(chairPolygon);
  return { body, chairs, box: boxOf([body, ...chairs]) };
}

export function normalizeDeg(deg: number): number {
  const r = ((deg % 360) + 360) % 360;
  return Math.abs(r - 360) < 1e-9 ? 0 : r;
}

export function boxOf(polygons: readonly Polygon[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const polygon of polygons) {
    for (const p of polygon) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  return { minX, minY, maxX, maxY };
}

/** Whether two boxes are closer than `margin` (overlapping counts). */
export function boxesNear(a: Box, b: Box, margin = 0): boolean {
  return (
    a.minX < b.maxX + margin &&
    b.minX < a.maxX + margin &&
    a.minY < b.maxY + margin &&
    b.minY < a.maxY + margin
  );
}

function project(polygon: Polygon, axis: PlanPoint): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of polygon) {
    const d = p.x * axis.x + p.y * axis.y;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

function edgeNormals(polygon: Polygon): PlanPoint[] {
  const normals: PlanPoint[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > 0) normals.push({ x: -(b.y - a.y) / len, y: (b.x - a.x) / len });
  }
  return normals;
}

/**
 * Whether two convex polygons overlap by more than `epsilon` (separating axis theorem): shapes
 * that only touch, like two tables pushed together, do not overlap. Decisions between placed
 * things pass `PLACEMENT_TOLERANCE_M`.
 */
export function polygonsOverlap(a: Polygon, b: Polygon, epsilon = GEOMETRY_EPSILON): boolean {
  for (const axis of [...edgeNormals(a), ...edgeNormals(b)]) {
    const [minA, maxA] = project(a, axis);
    const [minB, maxB] = project(b, axis);
    if (Math.min(maxA, maxB) - Math.max(minA, minB) <= epsilon) return false;
  }
  return true;
}

function closestOnSegment(p: PlanPoint, a: PlanPoint, b: PlanPoint): PlanPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export interface Gap {
  distance: number;
  /** The closest points of each shape (what a dimension line joins). */
  from: PlanPoint;
  to: PlanPoint;
}

/** The free distance between two convex polygons and where it is measured; 0 when they overlap. */
export function polygonGap(a: Polygon, b: Polygon): Gap {
  if (polygonsOverlap(a, b, 0)) {
    const ca = centroid(a);
    return { distance: 0, from: ca, to: ca };
  }
  let best: Gap = { distance: Infinity, from: a[0]!, to: b[0]! };
  const scan = (points: Polygon, edges: Polygon, swap: boolean) => {
    for (const p of points) {
      for (let i = 0; i < edges.length; i++) {
        const q = closestOnSegment(p, edges[i]!, edges[(i + 1) % edges.length]!);
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < best.distance)
          best = swap ? { distance: d, from: q, to: p } : { distance: d, from: p, to: q };
      }
    }
  };
  scan(a, b, false);
  scan(b, a, true);
  return best;
}

/** The smallest gap between any shape of `as` and any of `bs`. */
export function minGap(as: readonly Polygon[], bs: readonly Polygon[]): Gap {
  let best: Gap = { distance: Infinity, from: { x: 0, y: 0 }, to: { x: 0, y: 0 } };
  for (const a of as) {
    for (const b of bs) {
      const gap = polygonGap(a, b);
      if (gap.distance < best.distance) best = gap;
    }
  }
  return best;
}

export function centroid(polygon: Polygon): PlanPoint {
  let x = 0;
  let y = 0;
  for (const p of polygon) {
    x += p.x;
    y += p.y;
  }
  return { x: x / polygon.length, y: y / polygon.length };
}

/** Whether every point of the polygon lies inside the room (touching the wall is inside). */
export function insideRoom(polygon: Polygon, widthM: number, depthM: number): boolean {
  const e = GEOMETRY_EPSILON;
  return polygon.every((p) => p.x >= -e && p.y >= -e && p.x <= widthM + e && p.y <= depthM + e);
}

/** Distance from a polygon to the nearest of the four walls of the room (negative when outside). */
export function wallGap(polygon: Polygon, widthM: number, depthM: number): Gap {
  let best: Gap = { distance: Infinity, from: polygon[0]!, to: polygon[0]! };
  for (const p of polygon) {
    const options: Gap[] = [
      { distance: p.x, from: p, to: { x: 0, y: p.y } },
      { distance: p.y, from: p, to: { x: p.x, y: 0 } },
      { distance: widthM - p.x, from: p, to: { x: widthM, y: p.y } },
      { distance: depthM - p.y, from: p, to: { x: p.x, y: depthM } },
    ];
    for (const option of options) if (option.distance < best.distance) best = option;
  }
  return best;
}

export function polygonArea(polygon: Polygon): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function pointInPolygon(p: PlanPoint, polygon: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export const round2 = (value: number) => Math.round(value * 100) / 100;
