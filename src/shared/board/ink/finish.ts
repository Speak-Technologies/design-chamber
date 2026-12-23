// Finishing a stroke on release: clean the collected points, thin them (RDP at a tolerance for the zoom the user drew
// at), smooth the corners (Chaikin within an error bound), thin again, and make sure the result fits the board's
// per-stroke point cap. The first and last point are the pen's own, unchanged. Pure and total: any input, even a
// hostile one, gives 2 to `INK_POINTS_MAX` points (or none for nothing at all).

import { BRUSHES, clampWidth, type BrushSpec } from './brushes.ts';
import { dedupe, INK_POINTS_MAX, pointCap, readPoints, type InkPoint } from './points.ts';
import { rdp, simplifyToCap, toleranceForZoom } from './simplify.ts';
import { smooth } from './smooth.ts';

export type FinishOptions = {
  /** The view's zoom while drawing (1 = 100%): sets how fine the line is kept. Default 1. */
  zoom?: number;
  /** The brush; sets how far smoothing may move the line (a share of the width). Default the pen. */
  brush?: BrushSpec;
  /** The nominal width, board units. Default the brush's medium. */
  width?: number;
  /** The point cap; never above the board's. */
  cap?: number;
  /** Smooth the line (a highlighter and marker keep what was drawn when off). Default true. */
  smooth?: boolean;
};

export type Finished = {
  points: InkPoint[];
  /** How far smoothing may have moved the line from what was drawn, board units. */
  error: number;
};

/**
 * The points of a finished stroke. `raw` is a flat `[x, y, p, ...]` list or points. A stroke of one point (a tap) is
 * returned as two equal points, so it draws as a dot. Fewer than one usable point: none.
 */
export function finishStroke(raw: unknown, options: FinishOptions = {}): Finished {
  const brush = options.brush ?? BRUSHES.pen;
  const width = clampWidth(options.width ?? brush.widths.medium);
  const cap = Math.min(INK_POINTS_MAX, pointCap(options.cap ?? INK_POINTS_MAX));
  const source = Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'object' ? flatten(raw as readonly unknown[]) : raw;
  const clean = dedupe(readPoints(source), 0.01);
  const first = clean[0];
  if (first === undefined) return { points: [], error: 0 };
  if (clean.length === 1) return { points: [first, { ...first }], error: 0 };
  const tolerance = toleranceForZoom(options.zoom ?? 1);
  const thinned = rdp(clean, tolerance * 0.5);
  const wanted = options.smooth !== false;
  // The line may move by at most a fraction of its own width, and never more than the tolerance allows to see.
  const smoothed = wanted ? smooth(thinned, { maxError: Math.max(tolerance, Math.min(width * 0.35, 4 * tolerance)) }) : { points: thinned, error: 0 };
  const points = simplifyToCap(smoothed.points, tolerance * 0.25, cap);
  return { points, error: smoothed.error };
}

const flatten = (list: readonly unknown[]): number[] => {
  const out: number[] = [];
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue;
    const e = entry as { x?: unknown; y?: unknown; p?: unknown };
    out.push(e.x as number, e.y as number, e.p as number);
  }
  return out;
};
