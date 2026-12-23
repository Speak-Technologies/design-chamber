// Fixtures for the drawing tests: seeded hand-like strokes (a smooth curve plus jitter, sampled at uneven steps),
// the distance from a polyline to a polyline, and hostile inputs. No Math.random: every property test replays.

import type { InkPoint } from '../../../src/shared/board/ink/points.ts';
import { pointSegmentDistance } from '../../../src/shared/board/ink/points.ts';
import { rng } from './helpers.ts';

/** A hand-like stroke of `count` points: a wandering curve with a little jitter, pressure rising and falling. */
export const handStroke = (seed: number, count: number, withPressure = true): InkPoint[] => {
  const random = rng(seed);
  const out: InkPoint[] = [];
  let x = (random() - 0.5) * 2000;
  let y = (random() - 0.5) * 2000;
  let angle = random() * Math.PI * 2;
  for (let i = 0; i < count; i += 1) {
    angle += (random() - 0.5) * 0.35;
    const step = 1 + random() * 5;
    x += Math.cos(angle) * step + (random() - 0.5) * 0.6;
    y += Math.sin(angle) * step + (random() - 0.5) * 0.6;
    out.push({ x, y, p: withPressure ? 0.15 + 0.8 * Math.abs(Math.sin(i / 40 + seed)) : 0.5 });
  }
  return out;
};

export const flatOf = (points: readonly InkPoint[]): number[] => points.flatMap((p) => [p.x, p.y, p.p]);

/** The largest distance from any vertex of `a` to the polyline `b`. */
export const maxDeviation = (a: readonly InkPoint[], b: readonly InkPoint[]): number => {
  let worst = 0;
  for (const p of a) {
    let best = Infinity;
    for (let i = 1; i < b.length; i += 1) best = Math.min(best, pointSegmentDistance(p, b[i - 1] as InkPoint, b[i] as InkPoint));
    if (b.length === 1) best = Math.hypot(p.x - (b[0] as InkPoint).x, p.y - (b[0] as InkPoint).y);
    worst = Math.max(worst, best);
  }
  return worst;
};

/** Values a hostile file can put where a number belongs. */
export const HOSTILE = [NaN, Infinity, -Infinity, 1e300, -1e300, 2 ** 53, '1', null, undefined, {}, [], true] as const;
