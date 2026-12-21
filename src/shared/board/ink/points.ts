// Ink points (documentation/specs/phase-4-whiteboard-technical.md §8.1 `ink/*`, schema `stroke`): the one place a
// stroke's flat `[x, y, p, x, y, p, ...]` list becomes points and back. Everything in `ink/` is pure, deterministic
// and total: the board file is agent-written, so a stroke can hold NaN, Infinity, huge numbers, text, or millions of
// points, and none of that may throw or make a loop run long.

import { BOARD_COORD_MAX, BOARD_STROKE_POINTS_MAX } from '../../limits.ts';

/** A point of a stroke. `p` is the pen pressure 0..1; 0.5 is "the device reported none" (a mouse, a finger). */
export type InkPoint = { x: number; y: number; p: number };

export const INK_COORD_MAX = BOARD_COORD_MAX;
/** What a stored stroke may hold (`BOARD_STROKE_POINTS_MAX`, about 5,000). */
export const INK_POINTS_MAX = BOARD_STROKE_POINTS_MAX;
/** What a drag may collect before it is thinned: a very long drag is sampled evenly down to this, the end kept. */
export const INK_RAW_POINTS_MAX = 50_000;
/** The longest a stroke's path may be, in board units; a stroke that runs on further is cut there. */
export const INK_PATH_LENGTH_MAX = 4 * BOARD_COORD_MAX;
/** The pressure a device without pressure reports (mice, fingers, and pens that give 0 or 0.5). */
export const NO_PRESSURE = 0.5;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clampCoord = (n: number): number => Math.min(INK_COORD_MAX, Math.max(-INK_COORD_MAX, n));
export const clampPressure = (value: unknown): number => (finite(value) ? Math.min(1, Math.max(0, value)) : NO_PRESSURE);

/**
 * Points from a flat triple list (`[x, y, p, ...]`). A triple whose x or y is not a finite number is skipped, a
 * coordinate is clamped to the board's limit, a pressure that is not a number becomes `NO_PRESSURE` and one outside
 * 0..1 is clamped. A list longer than `INK_RAW_POINTS_MAX` triples is sampled evenly (first and last kept); the
 * path is cut where it passes `INK_PATH_LENGTH_MAX`. Never throws; a value that is not a list gives no points.
 */
export function readPoints(flat: unknown, originX = 0, originY = 0): InkPoint[] {
  if (flat === null || typeof flat !== 'object' || !Array.isArray(flat)) return [];
  const ox = finite(originX) ? originX : 0;
  const oy = finite(originY) ? originY : 0;
  const triples = Math.floor(flat.length / 3);
  const stride = triples > INK_RAW_POINTS_MAX ? triples / INK_RAW_POINTS_MAX : 1;
  const out: InkPoint[] = [];
  let length = 0;
  const take = (i: number): boolean => {
    const x = (flat as unknown[])[i * 3];
    const y = (flat as unknown[])[i * 3 + 1];
    if (!finite(x) || !finite(y)) return true;
    const point = { x: clampCoord(ox + x), y: clampCoord(oy + y), p: clampPressure((flat as unknown[])[i * 3 + 2]) };
    const last = out[out.length - 1];
    if (last !== undefined) {
      length += Math.hypot(point.x - last.x, point.y - last.y);
      if (length > INK_PATH_LENGTH_MAX) return false;
    }
    out.push(point);
    return true;
  };
  if (stride === 1) {
    for (let i = 0; i < triples; i += 1) if (!take(i)) break;
  } else {
    for (let n = 0; n < INK_RAW_POINTS_MAX; n += 1) if (!take(Math.min(triples - 1, Math.floor(n * stride)))) break;
    if (triples > 0) take(triples - 1);
  }
  return out;
}

/** Points as a flat triple list, relative to (`originX`, `originY`), coordinates rounded to 2 places, pressure to 3. */
export function writePoints(points: readonly InkPoint[], originX = 0, originY = 0): number[] {
  const out: number[] = [];
  const round = (n: number, places: number): number => {
    const f = 10 ** places;
    const r = Math.round(n * f) / f;
    return Object.is(r, -0) ? 0 : r;
  };
  for (const p of points) {
    if (!finite(p.x) || !finite(p.y)) continue;
    out.push(round(clampCoord(p.x) - originX, 2), round(clampCoord(p.y) - originY, 2), round(clampPressure(p.p), 3));
  }
  return out;
}

/** True when the pressures show a device that reports pressure: any value other than 0 and 0.5 (AD-18). */
export const hasRealPressure = (points: readonly Pick<InkPoint, 'p'>[]): boolean => {
  for (const point of points) if (finite(point.p) && point.p !== 0 && point.p !== NO_PRESSURE) return true;
  return false;
};

/**
 * The pressure to store for a pointer event: the event's own when the device reports real pressure, else
 * `NO_PRESSURE`. `reported` is whether this stroke's device has shown a value other than 0 and 0.5 so far.
 */
export const pressureFor = (eventPressure: unknown, reported: boolean): number => (reported ? clampPressure(eventPressure) : NO_PRESSURE);

/** Drops consecutive points closer than `minDistance` (the last point is always kept; a lone point stays). */
export function dedupe(points: readonly InkPoint[], minDistance: number): InkPoint[] {
  const min = finite(minDistance) && minDistance > 0 ? minDistance : 0;
  const out: InkPoint[] = [];
  const first = points[0];
  if (first === undefined) return out;
  out.push(first);
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i] as InkPoint;
    const last = out[out.length - 1] as InkPoint;
    if (Math.hypot(p.x - last.x, p.y - last.y) >= min && (p.x !== last.x || p.y !== last.y)) out.push(p);
  }
  const end = points[points.length - 1] as InkPoint;
  if (points.length > 1) out.push(end);
  return out;
}

export type Pt = { x: number; y: number };

/** Distance from a point to the segment a-b (a point when a equals b). */
export function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The most points a stroke can have (a cap of fewer than 2 is 2: first and last). */
export const pointCap = (cap: number): number => (finite(cap) ? Math.max(2, Math.floor(cap)) : INK_POINTS_MAX);
