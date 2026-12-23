// Hit testing (WB AD-14): which item is under a point, top-most first, and which items a marquee takes. Candidates
// come from the spatial index, so the cost follows the area asked about. Pure.

import { boxContains, boxHasPoint, boxesTouch, centerOf, frameCorners, polylineDistance, toFrameSpace, type Box, type Point } from './geometry.ts';
import type { SpatialIndex } from './grid-index.ts';
import type { ItemTable, ViewItem } from './view-items.ts';

/** Screen px within which a line or a stroke counts as hit (AD-14). */
export const LINE_HIT_PX = 6;

export type HitPart = 'body' | 'title' | 'interior' | 'line';
export type HitResult = { id: string; part: HitPart };

/** Where `p` (board units) falls on one item, or null. `slack` is the line tolerance in board units. */
export const hitItem = (item: ViewItem, p: Point, slack: number): HitPart | null => {
  const shape = item.hit;
  if (shape.kind === 'none') return null;
  if (shape.kind === 'line') return polylineDistance(p, shape.points) <= slack + shape.width / 2 ? 'line' : null;
  if (shape.kind === 'section') {
    if (boxHasPoint(shape.title, p)) return 'title';
    return boxHasPoint(item.frame, toFrameSpace(item.frame, p)) ? 'interior' : null;
  }
  const local = toFrameSpace(item.frame, p);
  const f = item.frame;
  if (!boxHasPoint(f, local)) return null;
  if (shape.kind === 'ellipse') {
    const c = centerOf(f);
    const rx = Math.max(f.w / 2, 0.5);
    const ry = Math.max(f.h / 2, 0.5);
    const nx = (local.x - c.x) / rx;
    const ny = (local.y - c.y) / ry;
    return nx * nx + ny * ny <= 1 ? 'body' : null;
  }
  if (shape.kind === 'diamond') {
    const c = centerOf(f);
    const nx = Math.abs(local.x - c.x) / Math.max(f.w / 2, 0.5);
    const ny = Math.abs(local.y - c.y) / Math.max(f.h / 2, 0.5);
    return nx + ny <= 1 ? 'body' : null;
  }
  return 'body';
};

/** Whether `p` is on an outline's line, within `slack` to either side. Frames thinner than that are all line. */
const onEdge = (item: ViewItem, p: Point, slack: number): boolean => {
  const local = toFrameSpace(item.frame, p);
  const c = centerOf(item.frame);
  const dx = Math.abs(local.x - c.x);
  const dy = Math.abs(local.y - c.y);
  const within = (by: number): boolean => {
    const rx = item.frame.w / 2 + by;
    const ry = item.frame.h / 2 + by;
    if (rx <= 0 || ry <= 0) return false;
    if (item.hit.kind === 'ellipse') return (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
    if (item.hit.kind === 'diamond') return dx / rx + dy / ry <= 1;
    return dx <= rx && dy <= ry;
  };
  return within(slack) && !within(-slack);
};

export type HitOptions = {
  /** Board units per screen px is `1 / scale`. */
  scale: number;
  tolerancePx?: number;
  /** Items the pointer passes through (the ones being dragged). */
  skip?: ReadonlySet<string>;
  /** Items hit on their outline only: an empty outline drawn round something under it, which stays in reach. */
  edgeOnly?: ((id: string) => boolean) | undefined;
};

/**
 * The top-most item under `p`. A section's inside is a weak hit: anything above it wins, and it is returned only when
 * nothing else is there, as `interior`, so the select tool can choose between selecting the section and a marquee.
 */
export const hitTest = (table: ItemTable, index: SpatialIndex, p: Point, options: HitOptions): HitResult | null => {
  const slack = (options.tolerancePx ?? LINE_HIT_PX) / Math.max(options.scale, 1e-6);
  // Twice the slack around the point: a line is hit up to slack plus half its width from its path, and a path's
  // filed box may be as thin as the path itself.
  const candidates = index.query({ x: p.x - slack * 2, y: p.y - slack * 2, w: slack * 4, h: slack * 4 });
  const items: ViewItem[] = [];
  for (const id of candidates) {
    if (options.skip?.has(id)) continue;
    const item = table.byId.get(id);
    if (item) items.push(item);
  }
  items.sort((a, b) => b.z - a.z);
  let interior: HitResult | null = null;
  for (const item of items) {
    const part = options.edgeOnly?.(item.id) === true ? (onEdge(item, p, slack) ? 'body' : null) : hitItem(item, p, slack);
    if (part === null) continue;
    if (part === 'interior') {
      interior ??= { id: item.id, part };
      continue;
    }
    // Anything drawn above a section's inside wins over it; an item below a section it is not inside loses to the section.
    if (interior !== null) {
      const section = table.byId.get(interior.id);
      if (section && section.z > item.z) return interior;
    }
    return { id: item.id, part };
  }
  return interior;
};

// ---- marquee ----

/** Separating-axis test of a convex quad against a box. */
const quadTouchesBox = (quad: readonly Point[], box: Box): boolean => {
  const boxPts: Point[] = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
  const axes: Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
  for (let i = 0; i < quad.length; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % quad.length];
    if (a && b) axes.push({ x: -(b.y - a.y), y: b.x - a.x });
  }
  for (const axis of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    for (const p of quad) {
      const d = p.x * axis.x + p.y * axis.y;
      minA = Math.min(minA, d);
      maxA = Math.max(maxA, d);
    }
    for (const p of boxPts) {
      const d = p.x * axis.x + p.y * axis.y;
      minB = Math.min(minB, d);
      maxB = Math.max(maxB, d);
    }
    if (maxA < minB || maxB < minA) return false;
  }
  return true;
};

const segmentTouchesBox = (a: Point, b: Point, box: Box): boolean => {
  if (boxHasPoint(box, a) || boxHasPoint(box, b)) return true;
  // Liang-Barsky clip of the segment against the box.
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: Array<[number, number]> = [
    [-dx, a.x - box.x],
    [dx, box.x + box.w - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.h - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
};

/** Whether a marquee box takes the item: wholly inside, or (`touch`, Alt held) any part of it. */
export const marqueeTakes = (item: ViewItem, box: Box, mode: 'inside' | 'touch'): boolean => {
  const shape = item.hit;
  if (shape.kind === 'line') {
    if (mode === 'inside') return shape.points.every((p) => boxHasPoint(box, p));
    for (let i = 1; i < shape.points.length; i += 1) {
      const a = shape.points[i - 1];
      const b = shape.points[i];
      if (a && b && segmentTouchesBox(a, b, box)) return true;
    }
    return shape.points.length === 1 && shape.points[0] !== undefined && boxHasPoint(box, shape.points[0]);
  }
  if (mode === 'inside') return boxContains(box, item.aabb);
  if (!boxesTouch(item.aabb, box)) return false;
  return item.frame.rotation % 360 === 0 ? true : quadTouchesBox(frameCorners(item.frame), box);
};

/** Items a marquee selects, bottom first. Locked items are skipped (requirement spec, Selection model). */
export const boxSelect = (table: ItemTable, index: SpatialIndex, box: Box, mode: 'inside' | 'touch'): string[] => {
  const out: ViewItem[] = [];
  for (const id of index.query(box)) {
    const item = table.byId.get(id);
    if (item && !item.locked && marqueeTakes(item, box, mode)) out.push(item);
  }
  return out.sort((a, b) => a.z - b.z).map((item) => item.id);
};
