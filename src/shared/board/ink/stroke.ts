// A stroke item as geometry: read from the (untrusted) item, its bounds with room for the line's width, and the plan
// a renderer draws (`strokeRenderPlan`). A stroke item's `x`, `y` is the top left of its points; `points` are
// relative to it (schema `stroke`), `w` and `h` the size of the points' box so selecting and moving work like any item.

import { BOARD_ITEM_SIDE_MAX } from '../../limits.ts';
import { commandsBounds, type Box, type PathCommand } from '../scene/shapes.ts';
import { blendFor, brushOf, clampWidth, maxWidth, opacityFor, type BrushSpec } from './brushes.ts';
import { strokeOutline } from './outline.ts';
import { hasRealPressure, readPoints, writePoints, type InkPoint } from './points.ts';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const own = (item: object, key: string): unknown => (Object.hasOwn(item, key) ? (item as Record<string, unknown>)[key] : undefined);

/** A stroke item read for geometry: points are absolute board coordinates. */
export type StrokeGeom = {
  id: string;
  points: InkPoint[];
  brush: BrushSpec;
  width: number;
  color: string | undefined;
  locked: boolean;
};

/** The stroke item as geometry, or null when it is not a stroke or has no usable point. Never throws. */
export function readStroke(item: unknown): StrokeGeom | null {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return null;
  if (own(item, 'type') !== 'stroke') return null;
  const points = readPoints(own(item, 'points'), finite(own(item, 'x')) ? (own(item, 'x') as number) : 0, finite(own(item, 'y')) ? (own(item, 'y') as number) : 0);
  if (points.length === 0) return null;
  const id = own(item, 'id');
  const color = own(item, 'color');
  return {
    id: typeof id === 'string' ? id : '',
    points,
    brush: brushOf(own(item, 'brush')),
    width: clampWidth(own(item, 'width')),
    color: typeof color === 'string' ? color : undefined,
    locked: own(item, 'lock') === true,
  };
}

/** The box of the points (no width). Null for no points. */
export function pointsBox(points: readonly { x: number; y: number }[]): Box | null {
  const first = points[0];
  if (first === undefined) return null;
  let minX = first.x;
  let maxX = first.x;
  let minY = first.y;
  let maxY = first.y;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** How far the drawn line reaches past its points: half the widest the brush can get. */
export const strokePadding = (brush: BrushSpec, width: number): number => maxWidth(brush, width) / 2 + 1;

/** The bounds of a stroke item with room for its line, in board coordinates; null when it is not a drawable stroke. */
export function strokeBounds(item: unknown): Box | null {
  const g = readStroke(item);
  if (g === null) return null;
  const box = pointsBox(g.points);
  if (box === null) return null;
  const pad = strokePadding(g.brush, g.width);
  return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
}

/**
 * The item geometry a new stroke stores: `x`, `y` the top left of the points, `w`, `h` their box (at least 1), and the
 * points relative to the top left, as the flat triple list. Null for no points, and for a stroke wider or taller than
 * `BOARD_ITEM_SIDE_MAX` (the board file would refuse the item; a pen cannot draw one at a sensible zoom).
 */
export function strokeFrame(points: readonly InkPoint[]): { x: number; y: number; w: number; h: number; points: number[] } | null {
  const box = pointsBox(points);
  if (box === null || box.w > BOARD_ITEM_SIDE_MAX || box.h > BOARD_ITEM_SIDE_MAX) return null;
  const x = Math.round(box.x * 100) / 100;
  const y = Math.round(box.y * 100) / 100;
  return { x, y, w: Math.max(1, Math.ceil(box.w)), h: Math.max(1, Math.ceil(box.h)), points: writePoints(points, x, y) };
}

export type StrokePlan = {
  /** `line`: stroke the centre line at `width`. `outline`: fill the shape (a line whose width follows the pressure). */
  kind: 'line' | 'outline';
  commands: PathCommand[];
  /** The nominal width, for `line`. */
  width: number;
  opacity: number;
  blend: 'multiply' | 'source-over';
  cap: 'round' | 'butt';
  texture: boolean;
  /** Draw beneath other brushes' strokes (the highlighter). */
  under: boolean;
  color: string | undefined;
  /** Where the plan draws, line width included. */
  bounds: Box | null;
};

/**
 * How to draw a stroke item: a centre line, or (for a pressure brush whose pen reported pressure) a filled outline
 * whose width follows the pressure. `scheme` picks the highlighter's blend and strength. Null when it draws nothing.
 */
export function strokeRenderPlan(item: unknown, scheme: 'light' | 'dark' = 'light'): StrokePlan | null {
  const g = readStroke(item);
  if (g === null) return null;
  const varies = (g.brush.floor < 1 || g.brush.gain > 1) && hasRealPressure(g.points);
  const base = {
    width: g.width,
    opacity: opacityFor(g.brush, scheme),
    blend: blendFor(g.brush, scheme),
    cap: g.brush.cap,
    texture: g.brush.texture,
    under: g.brush.under,
    color: g.color,
  };
  if (varies) {
    const commands = strokeOutline(g.points, g.brush, g.width);
    return { ...base, kind: 'outline', commands, bounds: commandsBounds(commands) };
  }
  const commands: PathCommand[] = g.points.map((p, i) => [i === 0 ? 'M' : 'L', p.x, p.y] as PathCommand);
  const box = commandsBounds(commands);
  const half = g.width / 2;
  return { ...base, kind: 'line', commands, bounds: box === null ? null : { x: box.x - half, y: box.y - half, w: box.w + g.width, h: box.h + g.width } };
}

/** Strokes in the order they are drawn: highlighters first (under), z-order kept inside each group. */
export function drawOrder<T extends { brush?: unknown }>(strokes: readonly T[]): T[] {
  const under: T[] = [];
  const over: T[] = [];
  for (const s of strokes) (brushOf(s.brush).under ? under : over).push(s);
  return [...under, ...over];
}
