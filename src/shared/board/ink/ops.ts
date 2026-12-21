// Op builders for drawing: create a stroke, erase strokes, restyle strokes, add a sticker, swap a shape. They use the
// existing op kinds (`add`, `remove`, `set`) so validation, caps, merge and undo are `applyOps`' and `rebase`'s, not
// repeated here. Nothing here throws: a request that cannot make a valid item gives null (or no ops).

import { BOARD_ID_PATTERN, BOARD_ITEMS_MAX } from '../../limits.ts';
import type { JsonObject } from '../../types.ts';
import { freeId } from '../ops.ts';
import { isBoardColor } from '../parse.ts';
import type { BoardId, BoardOp } from '../schema.ts';
import { isShapeKind } from '../scene/shapes.ts';
import { stickerOf } from '../stickers.ts';
import { clampWidth, isBrushId, type BrushId } from './brushes.ts';
import { finishStroke, type FinishOptions } from './finish.ts';
import type { InkPoint } from './points.ts';
import { strokeFrame } from './stroke.ts';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export type StrokeStyle = { brush?: BrushId; color?: string; width?: number };

/** A style cleaned for the file: a known brush, a colour the file accepts, a width in range. Anything else is left out. */
export function cleanStyle(style: StrokeStyle): StrokeStyle {
  const out: StrokeStyle = {};
  if (isBrushId(style.brush)) out.brush = style.brush;
  if (isBoardColor(style.color)) out.color = style.color;
  if (finite(style.width)) out.width = Math.round(clampWidth(style.width) * 100) / 100;
  return out;
}

/**
 * A stroke item from finished points (board coordinates). `x`, `y` are the points' top left, `points` relative to it.
 * Null when there are no points or the id is not a valid board id.
 */
export function strokeItem(id: BoardId, points: readonly InkPoint[], style: StrokeStyle = {}, section?: BoardId): JsonObject | null {
  if (typeof id !== 'string' || !BOARD_ID_PATTERN.test(id)) return null;
  const frame = strokeFrame(points);
  if (frame === null) return null;
  const clean = cleanStyle(style);
  const item: JsonObject = { id, type: 'stroke', x: frame.x, y: frame.y, w: frame.w, h: frame.h, by: 'user', brush: clean.brush ?? 'pen', color: clean.color ?? 'ink', width: clean.width ?? 4, points: frame.points };
  if (typeof section === 'string' && BOARD_ID_PATTERN.test(section)) item.in = section;
  return item;
}

export const addStrokeOp = (page: BoardId, item: JsonObject, index?: number): BoardOp => (index === undefined ? { op: 'add', page, item } : { op: 'add', page, item, index });

export type DrawResult = { id: BoardId; ops: BoardOp[] };

/**
 * One stroke, from the raw points the pen collected to the op that adds it: finished (thinned and smoothed within the
 * point cap), framed, given a fresh id (`taken` says which ids exist). Null when the pen gave nothing usable. A
 * stroke drawn over a section passes the section's id so it belongs to it.
 */
export function drawStroke(
  page: BoardId,
  raw: unknown,
  style: StrokeStyle,
  taken: (id: string) => boolean,
  options: FinishOptions & { section?: BoardId; index?: number; idBase?: string } = {},
): DrawResult | null {
  const clean = cleanStyle(style);
  const finishOptions: FinishOptions = { ...options };
  if (clean.width !== undefined) finishOptions.width = clean.width;
  const finished = finishStroke(raw, finishOptions);
  if (finished.points.length === 0) return null;
  const id = freeId(options.idBase ?? 'st', taken);
  const item = strokeItem(id, finished.points, clean, options.section);
  return item === null ? null : { id, ops: [addStrokeOp(page, item, options.index)] };
}

/** True when a board with `count` items has no room for another (the cap is the board's, `BOARD_ITEMS_MAX`). */
export const boardIsFull = (count: number): boolean => finite(count) && count >= BOARD_ITEMS_MAX;

/** `remove` ops for each distinct valid id (one transaction erases everything a drag touched). */
export const eraseStrokeOps = (ids: readonly BoardId[]): BoardOp[] => [...new Set(ids)].filter((id) => typeof id === 'string' && BOARD_ID_PATTERN.test(id)).map((id): BoardOp => ({ op: 'remove', id }));

/** `set` ops that restyle strokes: only the keys named, cleaned. No ops when nothing valid is asked for. */
export function restyleStrokeOps(ids: readonly BoardId[], style: StrokeStyle): BoardOp[] {
  const clean = cleanStyle(style);
  const props: Record<string, string | number> = {};
  if (clean.brush !== undefined) props.brush = clean.brush;
  if (clean.color !== undefined) props.color = clean.color;
  if (clean.width !== undefined) props.width = clean.width;
  if (Object.keys(props).length === 0) return [];
  return [...new Set(ids)].filter((id) => typeof id === 'string' && BOARD_ID_PATTERN.test(id)).map((id): BoardOp => ({ op: 'set', id, props: { ...props } }));
}

/** The op for a sticker on the page: null for a name this build does not draw, a bad id or a bad position. */
export function addStickerOp(page: BoardId, id: BoardId, name: string, x: number, y: number, size = 120): BoardOp | null {
  if (stickerOf(name) === null || !BOARD_ID_PATTERN.test(id) || !finite(x) || !finite(y)) return null;
  const side = Math.round(Math.min(2000, Math.max(16, finite(size) ? size : 120)));
  return { op: 'add', page, item: { id, type: 'sticker', name, x: Math.round(x), y: Math.round(y), w: side, h: side, by: 'user' } };
}

/** Swap a shape for another from its menu: only `shape` changes, so text, colours and connectors stay. Null for a kind this build does not draw. */
export const swapShapeOp = (id: BoardId, kind: string): BoardOp | null => (isShapeKind(kind) && BOARD_ID_PATTERN.test(id) ? { op: 'set', id, props: { shape: kind } } : null);
