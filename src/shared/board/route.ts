// Connector routes (documentation/specs/phase-4-whiteboard-technical.md AD-17). Pure and deterministic: the same
// connector, items and obstacles always give the same points.
//
// - **straight**: from the end anchors, clipped at each item's outline (ellipse, diamond and rounded rect follow the
//   shape; anything else is its box).
// - **curved**: a cubic whose control points sit along each end side's outward normal at 0.4 x the distance.
// - **elbow**: first a plain one or two corner way between two items, if one is clean; else every candidate exit and entry side (an `auto` side tries all four), then A* on a sparse orthogonal grid
//   made of the obstacle edges, with a bend penalty. Obstacles are the items inside the ends' box grown by 200 units,
//   the 40 nearest at most, each grown by 16; the end items and the sections either end sits in are not obstacles. An
//   end item is left by a short stub along its side, so the line never doubles back through it. Past 2,000 expansions
//   (or with no way through) the route is the plain 3-segment elbow. An `auto` end leans to the side facing the other
//   end, so the side does not flip while two ways are as short. A found route is then tidied: a jog between two parallel
//   runs moves to their middle, and an end at a free point never finishes on a stretch too short for its arrowhead.
//   A connector's `lane` (1 to `BOARD_LANE_MAX`) grows
//   the obstacles by that many more steps, so links that go round the same shapes run beside each other instead of on
//   one line. Without it nothing changes.
//
// Turned items are obstacles by their rotated bounds, and their ends attach to the outline as it is drawn.
// `createRouter(page)` gives the scene builder its `route` hook (`ItemContext.route` in scene/build.ts).

import { BOARD_COORD_MAX, BOARD_LANE_MAX, BOARD_SECTION_DEPTH_MAX } from '../limits.ts';
import { isObject, own } from './parse.ts';
import { drawnFrame, rotatedBounds, type ConnectorRoute } from './scene/build.ts';
import { arrowGap, hasCustomOutline, headSize, ROUNDED_RADIUS_MAX, ROUNDED_RADIUS_SHARE, shapeOutlineExit, shapeSidePoint, type Box, type Point } from './scene/shapes.ts';
import type { BoardItem, BoardPage } from './schema.ts';
import { createGridIndex } from './spatial.ts';
import { visibleItems } from './visible.ts';

/** An item as routing sees it: its drawn box, outline, section and whether lines go around it. */
export type RouteItem = Box & {
  id: string;
  /** The shape's outline kind (`rect`, `rounded`, `ellipse`, `diamond`, ...), or null for a plain box. */
  shape: string | null;
  /** The section it sits in, or null. */
  in: string | null;
  /** Its bounds as an obstacle (rotation included). */
  bounds: Box;
  /** False for items lines may cross (freehand strokes). */
  obstacle: boolean;
  /** Degrees the item is turned about its centre. */
  turn?: number;
};

export type RouteLimits = { expansions?: number };

/** Where a route ends when its item is gone: what the scene placed (the hint), else the other end + 80. */
export type RouteHint = { from?: Point; to?: Point };

export const ROUTE_AREA_MARGIN = 200;
export const ROUTE_OBSTACLES_MAX = 40;
export const ROUTE_OBSTACLE_GROWTH = 16;
/** How much further out each `lane` of a connector runs. */
export const ROUTE_LANE_STEP = 24;
export const ROUTE_EXPANSIONS_MAX = 2_000;
/** What a bend costs, in board units of length. */
export const ROUTE_BEND_PENALTY = 60;
/** How far an elbow leaves an end item along its side before turning; the end item is kept this far clear. */
export const ROUTE_STUB = 24;
/** What leaving or entering an `auto` end by a side that does not face the other end costs (less than a bend). */
export const ROUTE_FACING_BIAS = 40;
/** The shortest leg of a plain elbow at an end with no head. */
const ROUTE_BARE_LEG = 8;
/** Control points of a curve sit this share of the distance out from each end. */
export const ROUTE_CURVE_SHARE = 0.4;
const LOST_END_OFFSET = 80;

type Side = 'top' | 'right' | 'bottom' | 'left';
const SIDES: readonly Side[] = Object.freeze(['top', 'right', 'bottom', 'left']);
const NORMALS: Readonly<Record<Side, Point>> = Object.freeze({ top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } });

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const clampCoord = (n: number): number => Math.min(BOARD_COORD_MAX, Math.max(-BOARD_COORD_MAX, n));
const centre = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const grow = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });

/** The items of a page that routing knows about (everything with a box but connectors and groups). */
export const routeItems = (page: BoardPage): Map<string, RouteItem> => {
  const out = new Map<string, RouteItem>();
  for (const item of page.items) {
    if (!isObject(item) || typeof item.id !== 'string' || out.has(item.id) || item.type === 'connector' || item.type === 'group') continue;
    const frame = drawnFrame(item);
    if (frame === null) continue;
    const rotation = num(item.rotation);
    const turn = rotation !== undefined && Math.abs(rotation) <= 360 ? rotation : 0;
    out.set(item.id, {
      ...frame,
      id: item.id,
      shape: item.type === 'shape' ? (typeof own(item, 'shape') === 'string' ? (own(item, 'shape') as string) : 'rect') : null,
      in: typeof item.in === 'string' ? item.in : null,
      bounds: rotatedBounds(frame, turn),
      obstacle: item.type !== 'stroke',
      ...(turn !== 0 ? { turn } : {}),
    });
  }
  return out;
};

// ---- turned items ----

type Turnable = Pick<RouteItem, 'x' | 'y' | 'w' | 'h' | 'shape' | 'turn'>;

/** `p` turned by `degrees` about `c` (clockwise on screen, as items are). */
const spin = (p: Point, c: Point, degrees: number): Point => {
  if (degrees === 0) return p;
  const r = (degrees * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos };
};

/** `toward` as the item sees it before it was turned. */
const unturned = (item: Turnable, toward: Point): Point => spin(toward, centre(item), -(item.turn ?? 0));

// ---- outlines ----

const roundedRadius = (box: Box): number => Math.min(ROUNDED_RADIUS_MAX, Math.min(box.w, box.h) * ROUNDED_RADIUS_SHARE, box.w / 2, box.h / 2);

/** Where the ray from the item's centre towards `toward` leaves its outline. */
export const outlineExit = (item: Turnable, toward: Point): Point => spin(flatExit(item, unturned(item, toward)), centre(item), item.turn ?? 0);

const flatExit = (item: Turnable, toward: Point): Point => {
  const c = centre(item);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  // Every other shape this build draws (pill, cloud, triangle, star, person, ...): the line meets its drawn outline.
  if (hasCustomOutline(item.shape)) {
    const hit = shapeOutlineExit(item.shape, item, toward);
    if (hit !== null) return hit;
  }
  const hw = item.w / 2;
  const hh = item.h / 2;
  let s: number;
  if (item.shape === 'ellipse') s = 1 / Math.hypot(dx / hw, dy / hh);
  else if (item.shape === 'diamond') s = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else s = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  let p = { x: c.x + dx * s, y: c.y + dy * s };
  if (item.shape === 'rounded') {
    // In a corner, the ray meets the corner's arc instead of the box.
    const r = roundedRadius(item);
    const ix = hw - r;
    const iy = hh - r;
    if (r > 0 && Math.abs(p.x - c.x) > ix && Math.abs(p.y - c.y) > iy) {
      const ox = Math.sign(dx) * ix;
      const oy = Math.sign(dy) * iy;
      // |t d - o| = r, the larger root.
      const a = dx * dx + dy * dy;
      const b = -2 * (dx * ox + dy * oy);
      const k = ox * ox + oy * oy - r * r;
      const t = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * k))) / (2 * a);
      p = { x: c.x + dx * t, y: c.y + dy * t };
    }
  }
  return p;
};

/** The point at `at` (0..1) along a side, moved in to the outline (an ellipse, a diamond, or any other shape's drawn outline). */
export const sideAnchor = (item: Turnable, side: Side, at: number): Point => spin(flatAnchor(item, side, at), centre(item), item.turn ?? 0);

const flatAnchor = (item: Turnable, side: Side, at: number): Point => {
  const t = Math.min(1, Math.max(0, Number.isFinite(at) ? at : 0.5));
  if (hasCustomOutline(item.shape)) {
    const hit = shapeSidePoint(item.shape, item, side, t);
    if (hit !== null) return hit;
  }
  const c = centre(item);
  const horizontal = side === 'top' || side === 'bottom';
  const u = t * 2 - 1;
  const reach = item.shape === 'ellipse' ? Math.sqrt(Math.max(0, 1 - u * u)) : item.shape === 'diamond' ? 1 - Math.abs(u) : 1;
  const sign = side === 'top' || side === 'left' ? -1 : 1;
  return horizontal ? { x: item.x + item.w * t, y: c.y + sign * (item.h / 2) * reach } : { x: c.x + sign * (item.w / 2) * reach, y: item.y + item.h * t };
};

/** The side of `item` that faces `toward` (by the larger offset relative to the box's shape). */
const facingSide = (item: Turnable, target: Point): Side => {
  const c = centre(item);
  const toward = unturned(item, target);
  const dx = (toward.x - c.x) / Math.max(1, item.w);
  const dy = (toward.y - c.y) / Math.max(1, item.h);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
};

// ---- ends ----

/** An end as read from the file, its item looked up (null for a free point or a lost item). */
export type EndSpec = { item: RouteItem | null; side: Side | 'auto'; at: number; point: Point | null };
/** A candidate end: its point, the side of the board it leaves towards (null for a free point), that direction exactly, and its item. */
type End = { point: Point; side: Side | null; out: Point | null; item: RouteItem | null };

/** An item's side as the board sees it once the item is turned: the nearest of up, right, down and left. */
const boardSide = (item: Turnable, side: Side): Side => SIDES[(((SIDES.indexOf(side) + Math.round((item.turn ?? 0) / 90)) % 4) + 4) % 4] as Side;

const endAt = (item: RouteItem, side: Side, point: Point): End => ({ point, side: boardSide(item, side), out: spin(NORMALS[side], { x: 0, y: 0 }, item.turn ?? 0), item });

export const readEnd = (value: unknown, items: ReadonlyMap<string, RouteItem>, hint: Point | undefined): EndSpec => {
  if (!isObject(value)) return { item: null, side: 'auto', at: 0.5, point: hint ?? null };
  const id = own(value, 'item');
  if (typeof id === 'string') {
    const item = items.get(id) ?? null;
    const side = own(value, 'side');
    return {
      item,
      side: typeof side === 'string' && (SIDES as readonly string[]).includes(side) ? (side as Side) : 'auto',
      at: num(own(value, 'at')) ?? 0.5,
      point: item === null ? (hint ?? null) : null,
    };
  }
  const x = num(own(value, 'x'));
  const y = num(own(value, 'y'));
  return { item: null, side: 'auto', at: 0.5, point: x !== undefined && y !== undefined ? { x: clampCoord(x), y: clampCoord(y) } : (hint ?? null) };
};

/** A rough point for an end, for choosing the other end's side. */
const roughPoint = (end: EndSpec): Point | null => {
  if (end.item === null) return end.point;
  return end.side === 'auto' ? centre(end.item) : sideAnchor(end.item, end.side, end.at);
};

/** Ends whose point is unknown sit near the other end, as the scene draws a lost end. */
const settle = (a: EndSpec, b: EndSpec): [EndSpec, EndSpec] => {
  const pa = roughPoint(a);
  const pb = roughPoint(b);
  const fix = (end: EndSpec, other: Point | null): EndSpec => (end.item !== null || end.point !== null ? end : { ...end, point: other === null ? { x: 0, y: 0 } : { x: other.x + LOST_END_OFFSET, y: other.y } });
  const first = fix(a, pb);
  return [first, fix(b, pb ?? roughPoint(first))];
};

const fixedEnd = (end: EndSpec, toward: Point, shapeAware: boolean): End => {
  if (end.item === null) return { point: end.point ?? toward, side: null, out: null, item: null };
  if (end.side !== 'auto') return endAt(end.item, end.side, sideAnchor(end.item, end.side, end.at));
  const side = facingSide(end.item, toward);
  return endAt(end.item, side, shapeAware ? outlineExit(end.item, toward) : sideAnchor(end.item, side, 0.5));
};

// ---- straight and curved ----

const straight = (a: EndSpec, b: EndSpec): ConnectorRoute => {
  // Each auto end aims at the other end's centre (or its fixed point).
  const aim = (end: EndSpec): Point => roughPoint(end) ?? { x: 0, y: 0 };
  const from = fixedEnd(a, aim(b), true);
  const to = fixedEnd(b, a.item !== null && a.side === 'auto' ? aim(a) : from.point, true);
  return { points: [from.point, to.point], curved: false };
};

const curved = (a: EndSpec, b: EndSpec): ConnectorRoute => {
  const aim = (end: EndSpec): Point => roughPoint(end) ?? { x: 0, y: 0 };
  const from = fixedEnd(a, aim(b), false);
  const to = fixedEnd(b, from.point, false);
  const distance = Math.hypot(to.point.x - from.point.x, to.point.y - from.point.y);
  const reach = distance * ROUTE_CURVE_SHARE;
  const out = (end: End, other: Point): Point => {
    if (end.out !== null) return { x: end.point.x + end.out.x * reach, y: end.point.y + end.out.y * reach };
    // A free point heads straight for the other end.
    return distance === 0 ? end.point : { x: end.point.x + ((other.x - end.point.x) / distance) * reach, y: end.point.y + ((other.y - end.point.y) / distance) * reach };
  };
  return { points: [from.point, out(from, to.point), out(to, from.point), to.point], curved: true };
};

// ---- elbow ----

/** The plain 3-segment elbow between the facing sides (or the fixed ones). */
const plainElbow = (a: EndSpec, b: EndSpec): ConnectorRoute => {
  const aim = (end: EndSpec): Point => roughPoint(end) ?? { x: 0, y: 0 };
  const from = fixedEnd(a, aim(b), false);
  const to = fixedEnd(b, from.point, false);
  const vertical = from.side === 'top' || from.side === 'bottom' || (from.side === null && (to.side === 'top' || to.side === 'bottom'));
  const p = from.point;
  const q = to.point;
  const points = vertical
    ? [p, { x: p.x, y: (p.y + q.y) / 2 }, { x: q.x, y: (p.y + q.y) / 2 }, q]
    : [p, { x: (p.x + q.x) / 2, y: p.y }, { x: (p.x + q.x) / 2, y: q.y }, q];
  return { points: simplify(points), curved: false };
};

const candidates = (end: EndSpec): End[] => {
  if (end.item === null) return [{ point: end.point ?? { x: 0, y: 0 }, side: null, out: null, item: null }];
  const item = end.item;
  if (end.side !== 'auto') return [endAt(item, end.side, sideAnchor(item, end.side, end.at))];
  return SIDES.map((side) => endAt(item, side, sideAnchor(item, side, 0.5)));
};

/** Where an elbow turns first: a stub beyond its item's bounds, straight out from the end. */
const stubOf = (end: End): Point => {
  if (end.side === null || end.item === null) return end.point;
  const { x, y, w, h } = end.item.bounds;
  const p = end.point;
  if (end.side === 'left') return { x: Math.min(p.x, x) - ROUTE_STUB, y: p.y };
  if (end.side === 'right') return { x: Math.max(p.x, x + w) + ROUTE_STUB, y: p.y };
  if (end.side === 'top') return { x: p.x, y: Math.min(p.y, y) - ROUTE_STUB };
  return { x: p.x, y: Math.max(p.y, y + h) + ROUTE_STUB };
};

const strictlyInside = (p: Point, box: Box): boolean => p.x > box.x && p.x < box.x + box.w && p.y > box.y && p.y < box.y + box.h;

/** Whether the axis-aligned segment p-q passes through the open interior of `box`. */
const segmentHits = (p: Point, q: Point, box: Box): boolean => {
  if (p.y === q.y) return p.y > box.y && p.y < box.y + box.h && Math.max(p.x, q.x) > box.x && Math.min(p.x, q.x) < box.x + box.w;
  return p.x > box.x && p.x < box.x + box.w && Math.max(p.y, q.y) > box.y && Math.min(p.y, q.y) < box.y + box.h;
};

/** Distance from a point to the segment a-b. */
const segmentDistance = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
};

/** The sections an end item sits in (its `in` chain, capped against loops). */
const containers = (item: RouteItem | null, items: ReadonlyMap<string, RouteItem>): Set<string> => {
  const out = new Set<string>();
  for (let at = item?.in ?? null; at !== null && !out.has(at) && out.size <= BOARD_SECTION_DEPTH_MAX; at = items.get(at)?.in ?? null) out.add(at);
  return out;
};

/**
 * The obstacles an elbow between `a` and `b` goes around: items whose bounds meet the ends' box grown by 200, the 40
 * nearest to the line between the ends (ties in the order given), each grown by 16. End items, their sections and
 * anything covering an end point are left out. `lane` grows each further, but never over an end point.
 */
export const routeObstacles = (a: EndSpec, b: EndSpec, items: ReadonlyMap<string, RouteItem>, obstacles: Iterable<RouteItem>, lane = 0): Box[] => {
  const pa = roughPoint(a) ?? { x: 0, y: 0 };
  const pb = roughPoint(b) ?? { x: 0, y: 0 };
  const boxes = [a.item ?? { x: pa.x, y: pa.y, w: 0, h: 0 }, b.item ?? { x: pb.x, y: pb.y, w: 0, h: 0 }];
  const left = Math.min(...boxes.map((box) => box.x)) - ROUTE_AREA_MARGIN;
  const top = Math.min(...boxes.map((box) => box.y)) - ROUTE_AREA_MARGIN;
  const right = Math.max(...boxes.map((box) => box.x + box.w)) + ROUTE_AREA_MARGIN;
  const bottom = Math.max(...boxes.map((box) => box.y + box.h)) + ROUTE_AREA_MARGIN;
  const skip = new Set<string>([...containers(a.item, items), ...containers(b.item, items)]);
  if (a.item !== null) skip.add(a.item.id);
  if (b.item !== null) skip.add(b.item.id);
  const points = [...candidates(a), ...candidates(b)].flatMap((end) => [end.point, stubOf(end)]);
  const near: { box: Box; distance: number; order: number }[] = [];
  let order = 0;
  for (const item of obstacles) {
    order += 1;
    if (!item.obstacle || skip.has(item.id)) continue;
    const box = item.bounds;
    if (box.x > right || box.x + box.w < left || box.y > bottom || box.y + box.h < top) continue;
    let grown = grow(box, ROUTE_OBSTACLE_GROWTH + lane * ROUTE_LANE_STEP);
    if (lane > 0 && points.some((p) => strictlyInside(p, grown))) grown = grow(box, ROUTE_OBSTACLE_GROWTH);
    if (points.some((p) => strictlyInside(p, grown))) continue;
    near.push({ box: grown, distance: segmentDistance(centre(box), pa, pb), order });
  }
  near.sort((x, y) => x.distance - y.distance || x.order - y.order);
  return near.slice(0, ROUTE_OBSTACLES_MAX).map((entry) => entry.box);
};

/** Drops repeated points and the middle of three in a line. */
const simplify = (points: Point[]): Point[] => {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last !== undefined && last.x === p.x && last.y === p.y) continue;
    const before = out[out.length - 2];
    if (last !== undefined && before !== undefined && ((before.x === last.x && last.x === p.x) || (before.y === last.y && last.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
};

/** A small binary heap keyed by cost, ties by insertion order, so the search is deterministic. */
class Heap {
  private items: { f: number; seq: number; state: number; g: number }[] = [];
  private seq = 0;
  get size(): number {
    return this.items.length;
  }
  push(f: number, state: number, g: number): void {
    const entry = { f, seq: (this.seq += 1), state, g };
    const list = this.items;
    list.push(entry);
    let i = list.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(list[i] as typeof entry, list[parent] as typeof entry)) break;
      [list[i], list[parent]] = [list[parent] as typeof entry, list[i] as typeof entry];
      i = parent;
    }
  }
  pop(): { f: number; seq: number; state: number; g: number } | undefined {
    const list = this.items;
    const top = list[0];
    const last = list.pop();
    if (top === undefined || last === undefined || list.length === 0) return top;
    list[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let best = i;
      if (l < list.length && this.less(list[l] as typeof last, list[best] as typeof last)) best = l;
      if (r < list.length && this.less(list[r] as typeof last, list[best] as typeof last)) best = r;
      if (best === i) break;
      [list[i], list[best]] = [list[best] as typeof last, list[i] as typeof last];
      i = best;
    }
    return top;
  }
  private less(a: { f: number; seq: number }, b: { f: number; seq: number }): boolean {
    return a.f < b.f || (a.f === b.f && a.seq < b.seq);
  }
}

/** Directions of travel: +x, -x, +y, -y, and 4 for "none yet" (a free start point). */
const DIRS: readonly Point[] = Object.freeze([
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
]);
const dirOf = (side: Side | null): number => (side === null ? 4 : side === 'right' ? 0 : side === 'left' ? 1 : side === 'bottom' ? 2 : 3);
const opposite = (dir: number): number => (dir === 4 ? 4 : dir ^ 1);

type Axis = 'x' | 'y';
/** The axis a segment runs along. */
const axisOf = (p: Point, q: Point): Axis => (p.y === q.y ? 'x' : 'y');

/** Whether the path p0..pn passes through any of `boxes`. */
const pathHits = (points: readonly Point[], boxes: readonly Box[]): boolean => points.some((q, i) => i > 0 && boxes.some((box) => segmentHits(points[i - 1] as Point, q, box)));

/**
 * A free point a few units off the line would end it on a stub too short for its head, pointing sideways: the step
 * moves back to the middle of the long stretch before it. `points` run towards the free end.
 */
const liftShortEnd = (points: Point[], boxes: readonly Box[]): Point[] => {
  const n = points.length;
  const [a, b, end] = [points[n - 3], points[n - 2], points[n - 1]];
  if (a === undefined || b === undefined || end === undefined) return points;
  const along = axisOf(a, b);
  const across: Axis = along === 'x' ? 'y' : 'x';
  if (axisOf(b, end) !== across || Math.abs(end[across] - b[across]) >= ROUTE_STUB || Math.abs(end[along] - a[along]) < ROUTE_STUB * 2) return points;
  const middle = (a[along] + end[along]) / 2;
  const first = { ...a, [along]: middle };
  const second = { ...end, [along]: middle };
  return pathHits([a, first, second, end], boxes) ? points : [...points.slice(0, n - 2), first, second, end];
};

/** A jog between two runs going the same way sits half way along them, so no step crowds an arrowhead. */
const centreJogs = (points: Point[], boxes: readonly Box[]): Point[] => {
  const out = points.map((p) => ({ ...p }));
  for (let i = 1; i + 2 < out.length; i += 1) {
    const [a, b, c, d] = [out[i - 1], out[i], out[i + 1], out[i + 2]] as [Point, Point, Point, Point];
    const along = axisOf(a, b);
    if (axisOf(b, c) === along || axisOf(c, d) !== along || Math.sign(b[along] - a[along]) !== Math.sign(d[along] - c[along])) continue;
    if (Math.abs(d[along] - a[along]) < ROUTE_STUB * 2) continue;
    const middle = (a[along] + d[along]) / 2;
    const first = { ...b, [along]: middle };
    const second = { ...c, [along]: middle };
    if (pathHits([a, first, second, d], boxes)) continue;
    out[i] = first;
    out[i + 1] = second;
  }
  return out;
};

/**
 * The plain way between two items, tried before the search: one corner when the two sides are at right angles, one
 * step half way when they face each other. A way whose leg is too short for its head, or that runs through an item,
 * does not count. The rule is after `getSimpleRoute` in Excalidraw (MIT, see THIRD-PARTY.md).
 */
const simpleElbow = (starts: readonly End[], goals: readonly End[], obstacles: readonly Box[], cost: (s: End, g: End) => number, legs: readonly [number, number]): Point[] | null => {
  let best: Point[] | null = null;
  let bestCost = Infinity;
  for (const s of starts) {
    for (const g of goals) {
      if (s.side === null || g.side === null || s.item === null || g.item === null || s.item.id === g.item.id) continue;
      const u = NORMALS[s.side];
      const v = NORMALS[g.side];
      const across = u.x !== 0;
      const oneCorner = across !== (v.x !== 0);
      if (!oneCorner && (u.x !== -v.x || u.y !== -v.y)) continue;
      const ahead = (g.point.x - s.point.x) * u.x + (g.point.y - s.point.y) * u.y;
      let turn: Point;
      let back: Point;
      if (oneCorner) {
        turn = across ? { x: g.point.x, y: s.point.y } : { x: s.point.x, y: g.point.y };
        back = turn;
        if (ahead < legs[0] || (turn.x - g.point.x) * v.x + (turn.y - g.point.y) * v.y < legs[1]) continue;
      } else {
        if (ahead < legs[0] + legs[1]) continue;
        // Half way, unless that leaves an arrowhead too little and the other end can spare some.
        const first = Math.min(ahead - legs[1], Math.max(legs[0], ahead / 2));
        turn = across ? { x: s.point.x + u.x * first, y: s.point.y } : { x: s.point.x, y: s.point.y + u.y * first };
        back = across ? { x: turn.x, y: g.point.y } : { x: g.point.x, y: turn.y };
      }
      const from = s.item.bounds;
      const to = g.item.bounds;
      if (segmentHits(s.point, turn, to) || segmentHits(turn, back, from) || segmentHits(turn, back, to) || segmentHits(back, g.point, from)) continue;
      const points = simplify([s.point, turn, back, g.point]);
      if (pathHits(points, obstacles)) continue;
      const length = points.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.abs(p.x - (points[i - 1] as Point).x) + Math.abs(p.y - (points[i - 1] as Point).y)), 0);
      const total = length + Math.max(0, points.length - 2) * ROUTE_BEND_PENALTY + cost(s, g);
      if (total >= bestCost) continue;
      best = points;
      bestCost = total;
    }
  }
  return best;
};

/** A connector's drawn width from its `line.weight`, as the board's looks draw it. */
export const lineWidthOf = (weight: unknown): number => (weight === 1 ? 1.5 : weight === 4 ? 5 : 2.5);

/** The shortest leg each end of a plain way may have: room for its head and the gap before it, a corner's worth without one. */
const legsOf = (connector: BoardItem): [number, number] => {
  const line = own(connector, 'line');
  const heads = own(connector, 'heads');
  const width = lineWidthOf(isObject(line) ? own(line, 'weight') : undefined);
  const head = headSize(width) + arrowGap(width);
  const start = isObject(heads) ? own(heads, 'start') : undefined;
  const end = isObject(heads) ? own(heads, 'end') : undefined;
  return [typeof start === 'string' && start !== 'none' ? head : ROUTE_BARE_LEG, end === 'none' ? ROUTE_BARE_LEG : head];
};

const elbow = (a: EndSpec, b: EndSpec, items: ReadonlyMap<string, RouteItem>, obstacles: Iterable<RouteItem>, limits: RouteLimits, lane: number, legs: readonly [number, number]): ConnectorRoute => {
  const starts = candidates(a);
  const goals = candidates(b);
  const blocks = routeObstacles(a, b, items, obstacles, lane);
  // What a tidied route must stay clear of: the obstacles, and the end items themselves.
  const clear: Box[] = [...blocks];
  for (const end of [a, b]) if (end.item !== null) clear.push(end.item.bounds);
  // What using each candidate end costs before the search: an `auto` end leans to the side facing the other end.
  const lean = (end: EndSpec, other: EndSpec): ((candidate: End) => number) => {
    if (end.item === null || end.side !== 'auto') return () => 0;
    const facing = boardSide(end.item, facingSide(end.item, roughPoint(other) ?? centre(end.item)));
    return (candidate) => (candidate.side === facing ? 0 : ROUTE_FACING_BIAS);
  };
  const startCost = lean(a, b);
  const goalCost = lean(b, a);
  // A lane keeps links apart, which a plain way would undo.
  const plain = lane > 0 ? null : simpleElbow(starts, goals, blocks, (s, g) => startCost(s) + goalCost(g), legs);
  if (plain !== null) return { points: plain, curved: false };
  // The end items are kept clear by the stub's length, so the line never runs back through them.
  for (const end of [a, b]) if (end.item !== null) blocks.push(grow(end.item.bounds, ROUTE_STUB));
  const stubs = [...starts, ...goals].map(stubOf);

  // The sparse grid: obstacle edges, stub lines, the middle between the ends, and a frame around it all.
  const xsSet = new Set<number>();
  const ysSet = new Set<number>();
  for (const box of blocks) {
    xsSet.add(box.x).add(box.x + box.w);
    ysSet.add(box.y).add(box.y + box.h);
  }
  for (const p of stubs) {
    xsSet.add(p.x);
    ysSet.add(p.y);
  }
  const ca = roughPoint(a) ?? { x: 0, y: 0 };
  const cb = roughPoint(b) ?? { x: 0, y: 0 };
  xsSet.add((ca.x + cb.x) / 2);
  ysSet.add((ca.y + cb.y) / 2);
  const all = [...blocks, ...stubs.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }))];
  xsSet.add(Math.min(...all.map((box) => box.x)) - ROUTE_OBSTACLE_GROWTH).add(Math.max(...all.map((box) => box.x + box.w)) + ROUTE_OBSTACLE_GROWTH);
  ysSet.add(Math.min(...all.map((box) => box.y)) - ROUTE_OBSTACLE_GROWTH).add(Math.max(...all.map((box) => box.y + box.h)) + ROUTE_OBSTACLE_GROWTH);
  const xs = [...xsSet].filter(Number.isFinite).sort((p, q) => p - q);
  const ys = [...ysSet].filter(Number.isFinite).sort((p, q) => p - q);
  const nx = xs.length;
  const ny = ys.length;
  const at = (node: number): Point => ({ x: xs[Math.floor(node / ny)] as number, y: ys[node % ny] as number });
  const nodeOf = (p: Point): number => xs.indexOf(p.x) * ny + ys.indexOf(p.y);
  const blocked = (p: Point): boolean => blocks.some((box) => strictlyInside(p, box));

  // Goals: the node, the direction the last step must travel in to enter the side, and the end it reaches.
  const goalAt = new Map<number, { end: End; enter: number }[]>();
  for (const end of goals) {
    const node = nodeOf(stubOf(end));
    const list = goalAt.get(node) ?? [];
    list.push({ end, enter: opposite(dirOf(end.side)) });
    goalAt.set(node, list);
  }
  const goalPoints = goals.map(stubOf);
  const heuristic = (p: Point): number => Math.min(...goalPoints.map((g) => Math.abs(g.x - p.x) + Math.abs(g.y - p.y)));

  // States: node * 5 + direction of the last step; finishing states sit past them, one per goal end.
  const stateCount = nx * ny * 5;
  const best = new Map<number, number>();
  const parent = new Map<number, number>();
  const startOf = new Map<number, End>();
  const finishes: { end: End; from: number }[] = [];
  const heap = new Heap();
  for (const end of starts) {
    const stub = stubOf(end);
    const node = nodeOf(stub);
    if (node < 0 || blocked(stub)) continue;
    const state = node * 5 + dirOf(end.side);
    const g = Math.abs(stub.x - end.point.x) + Math.abs(stub.y - end.point.y) + startCost(end);
    if ((best.get(state) ?? Infinity) <= g) continue;
    best.set(state, g);
    startOf.set(state, end);
    heap.push(g + heuristic(stub), state, g);
  }
  const cap = limits.expansions ?? ROUTE_EXPANSIONS_MAX;
  let expansions = 0;
  let found: { state: number; finish: { end: End; from: number } } | null = null;
  while (heap.size > 0) {
    const top = heap.pop();
    if (top === undefined) break;
    if (top.state >= stateCount) {
      const finish = finishes[top.state - stateCount];
      if (finish !== undefined) found = { state: finish.from, finish };
      break;
    }
    if (top.g > (best.get(top.state) ?? Infinity)) continue;
    expansions += 1;
    if (expansions > cap) break;
    const node = Math.floor(top.state / 5);
    const dir = top.state % 5;
    const p = at(node);
    for (const goal of goalAt.get(node) ?? []) {
      const bend = goal.enter === 4 || dir === 4 || dir === goal.enter ? 0 : ROUTE_BEND_PENALTY;
      const g = top.g + bend + goalCost(goal.end) + Math.abs(goal.end.point.x - p.x) + Math.abs(goal.end.point.y - p.y);
      finishes.push({ end: goal.end, from: top.state });
      heap.push(g, stateCount + finishes.length - 1, g);
    }
    const xi = Math.floor(node / ny);
    const yi = node % ny;
    for (let d = 0; d < 4; d += 1) {
      if (dir !== 4 && d === opposite(dir)) continue;
      const step = DIRS[d] as Point;
      const qx = xi + step.x;
      const qy = yi + step.y;
      if (qx < 0 || qx >= nx || qy < 0 || qy >= ny) continue;
      const q = { x: xs[qx] as number, y: ys[qy] as number };
      if (blocked(q) || blocks.some((box) => segmentHits(p, q, box))) continue;
      const g = top.g + Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + (dir === 4 || dir === d ? 0 : ROUTE_BEND_PENALTY);
      const state = (qx * ny + qy) * 5 + d;
      if (g >= (best.get(state) ?? Infinity)) continue;
      best.set(state, g);
      parent.set(state, top.state);
      heap.push(g + heuristic(q), state, g);
    }
  }
  if (found === null) return plainElbow(a, b);
  const nodes: Point[] = [];
  let state: number | undefined = found.state;
  let first: End | undefined;
  for (let guard = 0; state !== undefined && guard <= stateCount; guard += 1) {
    nodes.push(at(Math.floor(state / 5)));
    first = startOf.get(state) ?? first;
    state = parent.get(state);
  }
  nodes.reverse();
  const start = first ?? starts[0];
  if (start === undefined) return plainElbow(a, b);
  let points = simplify([start.point, ...nodes, found.finish.end.point]);
  if (found.finish.end.side === null) points = liftShortEnd(points, clear);
  if (start.side === null) points = liftShortEnd([...points].reverse(), clear).reverse();
  // A lane is what keeps links beside each other: their jogs stay where the lane put them.
  return { points: lane > 0 ? points : simplify(centreJogs(points, clear)), curved: false };
};

/** A connector's lane as a whole number the search can use; 0 for anything else a file holds. */
const laneOf = (connector: BoardItem): number => Math.min(BOARD_LANE_MAX, Math.max(0, Math.trunc(num(own(connector, 'lane')) ?? 0)));

// ---- the entry points ----

/**
 * The route of one connector. `items` holds the page's items by id (for the ends and their sections); `obstacles` are
 * the items the elbow may have to go around (all of the page, or a spatial query of the ends' area). `hint` gives the
 * points the scene placed for ends whose item is gone.
 */
export const routeConnector = (connector: BoardItem, items: ReadonlyMap<string, RouteItem>, obstacles: Iterable<RouteItem> = items.values(), hint: RouteHint = {}, limits: RouteLimits = {}): ConnectorRoute => {
  const [a, b] = settle(readEnd(own(connector, 'from'), items, hint.from), readEnd(own(connector, 'to'), items, hint.to));
  const kind = own(connector, 'route');
  const route = kind === 'elbow' ? elbow(a, b, items, obstacles, limits, laneOf(connector), legsOf(connector)) : kind === 'curved' ? curved(a, b) : straight(a, b);
  const points = route.points.map((p) => ({ x: clampCoord(p.x), y: clampCoord(p.y) }));
  // Both ends at one point (a shape joined to itself, an end dragged onto the other): still a line of two points.
  if (points.length === 1) points.push({ ...(points[0] as Point) });
  return { points, curved: route.curved };
};

/** The scene builder's `route` hook for one page: items indexed once, obstacles found through the grid index. Hidden items are none. */
export const createRouter = (page: BoardPage): ((connector: BoardItem, from: Point, to: Point) => ConnectorRoute) => {
  const items = routeItems({ ...page, items: [...visibleItems(page)] });
  const index = createGridIndex();
  for (const item of items.values()) if (item.obstacle) index.set(item.id, item.bounds);
  return (connector, from, to) => {
    const [a, b] = settle(readEnd(own(connector, 'from'), items, from), readEnd(own(connector, 'to'), items, to));
    const pa = roughPoint(a) ?? from;
    const pb = roughPoint(b) ?? to;
    const area = [a.item ?? { ...pa, w: 0, h: 0 }, b.item ?? { ...pb, w: 0, h: 0 }];
    const x = Math.min(...area.map((box) => box.x)) - ROUTE_AREA_MARGIN;
    const y = Math.min(...area.map((box) => box.y)) - ROUTE_AREA_MARGIN;
    const near = index.query({ x, y, w: Math.max(...area.map((box) => box.x + box.w)) + ROUTE_AREA_MARGIN - x, h: Math.max(...area.map((box) => box.y + box.h)) + ROUTE_AREA_MARGIN - y });
    const obstacles = near.flatMap((id) => {
      const item = items.get(id);
      return item === undefined ? [] : [item];
    });
    return routeConnector(connector, items, obstacles, { from, to });
  };
};
