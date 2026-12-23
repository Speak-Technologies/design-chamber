// Smoothing on release (spec "Draw"): Chaikin corner cutting, with a bound on how far the line may move.
//
// One pass replaces each segment A-B by the points a quarter and three quarters along it, so every corner is cut.
// The new line lies on the old line's hull and the only place it can differ from the old one is at the old corners,
// by the distance from each old corner to the cut that replaced it. `smooth` measures that distance for each pass
// and stops before the total passes `maxError`, so a stroke never moves further than the bound, however many points.
// The first and last point are never changed (the stroke starts and ends where the user's pen did). Pressure is
// carried along by the same interpolation.

import { pointSegmentDistance, type InkPoint } from './points.ts';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const lerp = (a: InkPoint, b: InkPoint, t: number): InkPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p: a.p + (b.p - a.p) * t });

/** One pass; the first and last point stay as they are. Fewer than 3 points is returned as is. */
export function chaikinPass(points: readonly InkPoint[]): InkPoint[] {
  const n = points.length;
  if (n < 3) return points.slice();
  const out: InkPoint[] = [points[0] as InkPoint];
  for (let i = 0; i < n - 1; i += 1) {
    const a = points[i] as InkPoint;
    const b = points[i + 1] as InkPoint;
    if (i > 0) out.push(lerp(a, b, 0.25));
    if (i < n - 2) out.push(lerp(a, b, 0.75));
  }
  out.push(points[n - 1] as InkPoint);
  return out;
}

/** How far a pass moved the line: the largest distance from an old corner to the cut that replaced it. */
function passError(before: readonly InkPoint[], after: readonly InkPoint[]): number {
  // after = [P0, Q1, R1 .. ]: for each old interior corner i (1..n-2) the cut runs from R(i-1) to Q(i).
  // Indices in `after`: corner i's R(i-1) sits at 2i-1 and Q(i) at 2i (the first segment emits no Q, the last no R).
  let worst = 0;
  for (let i = 1; i < before.length - 1; i += 1) {
    const a = after[2 * i - 1];
    const b = after[2 * i];
    if (a === undefined || b === undefined) continue;
    worst = Math.max(worst, pointSegmentDistance(before[i] as InkPoint, a, b));
  }
  return worst;
}

export type SmoothOptions = {
  /** The most the line may move in total, board units. Default 1. */
  maxError?: number;
  /** The most passes. Default 3. */
  maxPasses?: number;
  /** A pass is not made when it would give more points than this. Default 20,000. */
  maxPoints?: number;
};

export type Smoothed = { points: InkPoint[]; passes: number; error: number };

/**
 * Chaikin passes until `maxError` would be passed or `maxPasses` is done. `error` is the sum of the passes' own
 * errors, an upper bound on how far any point of the old line is from the new one.
 */
export function smooth(points: readonly InkPoint[], options: SmoothOptions = {}): Smoothed {
  const maxError = finite(options.maxError) && options.maxError > 0 ? options.maxError : 1;
  const maxPasses = finite(options.maxPasses) ? Math.min(6, Math.max(0, Math.floor(options.maxPasses))) : 3;
  const maxPoints = finite(options.maxPoints) && options.maxPoints > 0 ? options.maxPoints : 20_000;
  let current = points.slice();
  let spent = 0;
  let passes = 0;
  while (passes < maxPasses && current.length >= 3 && current.length * 2 <= maxPoints) {
    const next = chaikinPass(current);
    const error = passError(current, next);
    if (spent + error > maxError) break;
    spent += error;
    current = next;
    passes += 1;
  }
  return { points: current, passes, error: spent };
}
