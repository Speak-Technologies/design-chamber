// The eraser (spec "Draw"): it erases whole strokes it touches, and nothing else. `eraseTargets` names the strokes a
// pointer path touched; `splitStroke` is the part-erase (Alt) that cuts a stroke where the eraser passed.

import type { BoardItem } from '../schema.ts';
import { pathHitsStroke } from './hit.ts';
import { pointSegmentDistance, type InkPoint, type Pt } from './points.ts';
import { readStroke } from './stroke.ts';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The most strokes one eraser move names: a sweep cannot select more than a board holds. */
export const ERASE_TARGETS_MAX = 3_000;

/**
 * The ids of the strokes the eraser touched, in the page's order (bottom first). Only items whose type is `stroke`
 * count: stickies, shapes, connectors, pictures and everything else are never named. A locked stroke is skipped
 * (the eraser leaves what is locked). `path` is the eraser's centre as the pointer moved; `radius` is board units.
 */
export function eraseTargets(items: readonly BoardItem[], path: readonly Pt[], radius: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(items) || !Array.isArray(path)) return out;
  for (const item of items) {
    if (out.length >= ERASE_TARGETS_MAX) break;
    const g = readStroke(item);
    if (g === null || g.id === '' || g.locked || seen.has(g.id)) continue;
    if (pathHitsStroke(item, path, radius)) {
      seen.add(g.id);
      out.push(g.id);
    }
  }
  return out;
}

/** The eraser's radius in board units for a pointer type at a zoom: a pen's tip is small, a finger's is wide. */
export function eraserRadius(zoom: number, pointer: 'mouse' | 'pen' | 'touch' = 'mouse'): number {
  const screen = pointer === 'touch' ? 18 : pointer === 'pen' ? 8 : 10;
  const z = finite(zoom) && zoom > 0 ? zoom : 1;
  return Math.min(200, Math.max(2, screen / z));
}

/**
 * Cuts a line where a disc of `radius` at `center` passes: the pieces left, each with at least two points. Where a
 * segment enters the disc the cut is placed on the disc's edge, so the pieces end where the eraser did. A line the
 * disc misses comes back whole as one piece; a line wholly inside gives none.
 */
export function splitStroke(points: readonly InkPoint[], center: Pt, radius: number): InkPoint[][] {
  const r = finite(radius) && radius > 0 ? radius : 0;
  if (!Array.isArray(points)) return [];
  if (center === null || typeof center !== 'object' || !finite(center.x) || !finite(center.y) || r === 0 || points.length === 0) return [points.slice()];
  const inside = (p: Pt): boolean => Math.hypot(p.x - center.x, p.y - center.y) < r;
  const pieces: InkPoint[][] = [];
  let run: InkPoint[] = [];
  const flush = (): void => {
    if (run.length >= 2) pieces.push(run);
    run = [];
  };
  // The point where the segment a-b crosses the disc's edge, nearest `a` when `from` is outside.
  const edge = (a: InkPoint, b: InkPoint, outsideIsA: boolean): InkPoint => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - center.x;
    const fy = a.y - center.y;
    const qa = dx * dx + dy * dy;
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - r * r;
    const disc = Math.sqrt(Math.max(0, qb * qb - 4 * qa * qc));
    const t = qa === 0 ? 0 : outsideIsA ? (-qb - disc) / (2 * qa) : (-qb + disc) / (2 * qa);
    const u = Math.min(1, Math.max(0, t));
    return { x: a.x + dx * u, y: a.y + dy * u, p: a.p + (b.p - a.p) * u };
  };
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i] as InkPoint;
    const prev = points[i - 1];
    if (!inside(p)) {
      if (prev !== undefined && inside(prev)) run.push(edge(prev, p, false));
      run.push(p);
      continue;
    }
    if (prev !== undefined && !inside(prev)) run.push(edge(prev, p, true));
    flush();
  }
  flush();
  // A segment that passes straight through the disc without a point inside it: cut it too.
  return pieces.flatMap((piece) => cutThrough(piece, center, r));
}

/** Splits a piece wherever one of its segments crosses the disc with both ends outside it. */
function cutThrough(piece: readonly InkPoint[], center: Pt, r: number): InkPoint[][] {
  const out: InkPoint[][] = [];
  let run: InkPoint[] = [];
  for (let i = 0; i < piece.length; i += 1) {
    const p = piece[i] as InkPoint;
    const prev = piece[i - 1];
    if (prev !== undefined && pointSegmentDistance(center, prev, p) < r - 1e-6) {
      // Both ends are outside (an inside end would have been cut already): the segment is cut in two at its crossing.
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((center.x - prev.x) * dx + (center.y - prev.y) * dy) / len2));
      const nearX = prev.x + dx * t;
      const nearY = prev.y + dy * t;
      const half = Math.sqrt(Math.max(0, r * r - (center.x - nearX) ** 2 - (center.y - nearY) ** 2));
      const len = Math.sqrt(len2) || 1;
      const mk = (u: number): InkPoint => ({ x: nearX + (dx / len) * u, y: nearY + (dy / len) * u, p: prev.p + (p.p - prev.p) * Math.min(1, Math.max(0, t)) });
      run.push(mk(-half));
      if (run.length >= 2) out.push(run);
      run = [mk(half), p];
      continue;
    }
    run.push(p);
  }
  if (run.length >= 2) out.push(run);
  return out;
}
