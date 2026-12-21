// Simplification (AD-13): Ramer-Douglas-Peucker with a tolerance, iterative (a 50,000-point drag cannot overflow the
// stack), plus the cap rule (a stroke never keeps more than the board's per-stroke point limit) and the three
// pre-simplified sets the zoomed-out view draws. The first and last point are always kept, unchanged.

import { INK_POINTS_MAX, pointCap, pointSegmentDistance, type InkPoint } from './points.ts';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * The points RDP keeps at `tolerance` (board units): every dropped point is within `tolerance` of the line the kept
 * points make. The first and last are kept as they are. A tolerance that is not a positive number keeps everything.
 */
export function rdp(points: readonly InkPoint[], tolerance: number): InkPoint[] {
  const n = points.length;
  if (n <= 2 || !finite(tolerance) || tolerance <= 0) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];
  while (stack.length > 0) {
    const hi = stack.pop() as number;
    const lo = stack.pop() as number;
    if (hi - lo < 2) continue;
    const a = points[lo] as InkPoint;
    const b = points[hi] as InkPoint;
    let far = -1;
    let farDistance = tolerance;
    for (let i = lo + 1; i < hi; i += 1) {
      const d = pointSegmentDistance(points[i] as InkPoint, a, b);
      if (d > farDistance) {
        farDistance = d;
        far = i;
      }
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push(lo, far, far, hi);
  }
  const out: InkPoint[] = [];
  for (let i = 0; i < n; i += 1) if (keep[i] === 1) out.push(points[i] as InkPoint);
  return out;
}

/** At most `cap` points sampled evenly, the first and last kept (the last resort of `simplifyToCap`). */
export function decimate(points: readonly InkPoint[], cap: number): InkPoint[] {
  const max = pointCap(cap);
  if (points.length <= max) return points.slice();
  const out: InkPoint[] = [];
  for (let i = 0; i < max - 1; i += 1) out.push(points[Math.floor((i * (points.length - 1)) / (max - 1))] as InkPoint);
  out.push(points[points.length - 1] as InkPoint);
  return out;
}

/**
 * RDP at `tolerance`, then at a growing tolerance until the result has at most `cap` points (the board's per-stroke
 * limit by default); an even sample if a stroke still does not fit. The result never exceeds the cap, whatever the input.
 */
export function simplifyToCap(points: readonly InkPoint[], tolerance: number, cap: number = INK_POINTS_MAX): InkPoint[] {
  const max = pointCap(cap);
  let tol = finite(tolerance) && tolerance > 0 ? tolerance : 0.05;
  let out = rdp(points, tol);
  for (let step = 0; out.length > max && step < 24; step += 1) {
    tol = tol * 1.6 + 0.05;
    out = rdp(out, tol);
  }
  return out.length > max ? decimate(out, max) : out;
}

/** The RDP tolerance, in board units, for a view at `zoom`: half a screen pixel, so nothing visible is lost. */
export const toleranceForZoom = (zoom: number): number => (finite(zoom) && zoom > 0 ? Math.min(20, Math.max(0.05, 0.5 / zoom)) : 0.5);

/** Tolerances of the three pre-simplified sets (fine, medium, coarse), in board units. */
export const LOD_TOLERANCES = Object.freeze([0.5, 2, 8] as const);

/** Three nested simplifications, computed once per stroke: each is made from the one before. */
export function lodSets(points: readonly InkPoint[]): [InkPoint[], InkPoint[], InkPoint[]] {
  const fine = rdp(points, LOD_TOLERANCES[0]);
  const medium = rdp(fine, LOD_TOLERANCES[1]);
  const coarse = rdp(medium, LOD_TOLERANCES[2]);
  return [fine, medium, coarse];
}

/** Which of the three sets a view at `zoom` draws: 0 fine (zoom 0.6 and up), 1 medium (0.3 up), 2 coarse. */
export const lodIndexFor = (zoom: number): 0 | 1 | 2 => (!finite(zoom) || zoom >= 0.6 ? 0 : zoom >= 0.3 ? 1 : 2);
