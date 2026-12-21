// A stroke's variable-width outline (technical design §8.1 `strokeOutline`): when the pen reports pressure the line
// is a filled shape whose width follows it, made of the points offset to both sides along their direction, with
// round caps. Pure, total, no dependency (perfect-freehand stays the documented fallback).

import type { PathCommand } from '../scene/shapes.ts';
import { widthAt, type BrushSpec } from './brushes.ts';
import type { InkPoint } from './points.ts';

const CAP_STEPS = 6;
/** Offsets are shortened where the line turns sharply, so a hairpin never spikes. */
const MITER_LIMIT = 2;

/**
 * The closed outline of the line through `points`, as the width changes with each point's pressure. Fewer than one
 * point: nothing. One point (or points all in one place): a circle as a polygon. Coordinates are what the points say
 * (absolute): the caller passes points already placed on the board.
 */
export function strokeOutline(points: readonly InkPoint[], brush: BrushSpec, nominalWidth: number): PathCommand[] {
  const first = points[0];
  if (first === undefined) return [];
  const half = (p: InkPoint): number => Math.max(0.25, widthAt(brush, nominalWidth, p.p)) / 2;
  // Drop points on top of each other: their direction would be undefined.
  const pts: InkPoint[] = [first];
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i] as InkPoint;
    const last = pts[pts.length - 1] as InkPoint;
    if (p.x !== last.x || p.y !== last.y) pts.push(p);
  }
  if (pts.length === 1) return circle(first.x, first.y, half(first));
  const n = pts.length;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  let tx = 1;
  let ty = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[Math.max(0, i - 1)] as InkPoint;
    const b = pts[Math.min(n - 1, i + 1)] as InkPoint;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      tx = dx / length;
      ty = dy / length;
    }
    const p = pts[i] as InkPoint;
    const h = half(p);
    // Where the line turns, the two segments' normals differ: scale the offset by the half angle (bounded).
    let scale = 1;
    if (i > 0 && i < n - 1) {
      const inX = p.x - (pts[i - 1] as InkPoint).x;
      const inY = p.y - (pts[i - 1] as InkPoint).y;
      const outX = (pts[i + 1] as InkPoint).x - p.x;
      const outY = (pts[i + 1] as InkPoint).y - p.y;
      const cosTurn = (inX * outX + inY * outY) / ((Math.hypot(inX, inY) * Math.hypot(outX, outY)) || 1);
      const cosHalf = Math.sqrt(Math.max(0, (1 + Math.min(1, Math.max(-1, cosTurn))) / 2));
      scale = Math.min(MITER_LIMIT, 1 / Math.max(cosHalf, 1 / MITER_LIMIT));
    }
    left.push([p.x - ty * h * scale, p.y + tx * h * scale]);
    right.push([p.x + ty * h * scale, p.y - tx * h * scale]);
  }
  const out: PathCommand[] = [];
  const at = (q: readonly [number, number], i: number): void => {
    out.push(i === 0 && out.length === 0 ? ['M', q[0], q[1]] : ['L', q[0], q[1]]);
  };
  left.forEach(at);
  // The end cap: a half circle from the left side round the end to the right side.
  const end = pts[n - 1] as InkPoint;
  const endAngle = Math.atan2(ty, tx);
  const endHalf = half(end);
  for (let s = 1; s < CAP_STEPS; s += 1) {
    const a = endAngle + Math.PI / 2 - (s * Math.PI) / CAP_STEPS;
    out.push(['L', end.x + Math.cos(a) * endHalf, end.y + Math.sin(a) * endHalf]);
  }
  for (let i = n - 1; i >= 0; i -= 1) out.push(['L', (right[i] as [number, number])[0], (right[i] as [number, number])[1]]);
  // The start cap, from the right side round the start to the left side.
  const start = pts[0] as InkPoint;
  const sa = Math.atan2((pts[1] as InkPoint).y - start.y, (pts[1] as InkPoint).x - start.x);
  const startHalf = half(start);
  for (let s = 1; s < CAP_STEPS; s += 1) {
    const a = sa - Math.PI / 2 - (s * Math.PI) / CAP_STEPS;
    out.push(['L', start.x + Math.cos(a) * startHalf, start.y + Math.sin(a) * startHalf]);
  }
  out.push(['Z']);
  return out;
}

function circle(cx: number, cy: number, r: number): PathCommand[] {
  const out: PathCommand[] = [];
  const steps = CAP_STEPS * 4;
  for (let i = 0; i < steps; i += 1) {
    const a = (i * 2 * Math.PI) / steps;
    out.push([i === 0 ? 'M' : 'L', cx + Math.cos(a) * r, cy + Math.sin(a) * r] as PathCommand);
  }
  out.push(['Z']);
  return out;
}
