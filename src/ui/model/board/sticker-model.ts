// The sticker picker's rules (requirement spec "Stickers and emoji"): the tiles in the picker's order, the box a click
// or a drag places a sticker in, the section it lands in, and the `add` that saves it as one transaction. The set, its
// drawing and the op are the shared code (`stickers.ts`, `ink/ops.ts`); this file decides where and how big. Pure.

import { addStickerOp } from '../../../shared/board/ink/ops.ts';
import type { BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import { STICKER_DEFS } from '../../../shared/board/stickers.ts';
import { dropContainer } from './commit-ops.ts';
import { roundUnit, type Box, type Point } from './geometry.ts';
import { rowsFor } from './shapes-menu-model.ts';
import { newId, toolTable, type ToolItem } from './tools/create.ts';

export type StickerTile = { name: string; label: string };

/** The stickers, in the picker's order. */
export const stickerTiles = (): StickerTile[] => STICKER_DEFS.map((def) => ({ name: def.name, label: def.label }));

/** The size a click makes (the file's default for a sticker), and the smallest and largest a drag makes. */
export const STICKER_SIZE = 120;
export const STICKER_MIN = 32;
export const STICKER_MAX = 800;

/** The box a click at `at` makes: the default size, centred on the point. */
export const stickerClickBox = (at: Point): Box => ({ x: roundUnit(at.x - STICKER_SIZE / 2), y: roundUnit(at.y - STICKER_SIZE / 2), w: STICKER_SIZE, h: STICKER_SIZE });

/** The square a drag from `start` to `now` makes (the corner stays where it was pressed; Alt: from the centre out). */
export const stickerDragBox = (start: Point, now: Point, fromCenter: boolean): Box => {
  const side = Math.min(STICKER_MAX, Math.max(STICKER_MIN, Math.max(Math.abs(now.x - start.x), Math.abs(now.y - start.y)) * (fromCenter ? 2 : 1)));
  const sx = now.x >= start.x ? 1 : -1;
  const sy = now.y >= start.y ? 1 : -1;
  if (fromCenter) return { x: roundUnit(start.x - side / 2), y: roundUnit(start.y - side / 2), w: roundUnit(side), h: roundUnit(side) };
  return { x: roundUnit(sx > 0 ? start.x : start.x - side), y: roundUnit(sy > 0 ? start.y : start.y - side), w: roundUnit(side), h: roundUnit(side) };
};

export type NewSticker = { id: string; ops: BoardOp[] };

/**
 * The op that adds a sticker in `box` on `page`, inside the section that holds its centre. Null for a sticker name
 * this build does not draw.
 */
export const newStickerOps = (page: BoardPage, name: string, box: Box, items: readonly ToolItem[], taken: (id: string) => boolean): NewSticker | null => {
  const id = newId('sticker', taken);
  const op = addStickerOp(page.id, id, name, box.x, box.y, Math.round(Math.max(box.w, box.h)));
  if (op === null || op.op !== 'add') return null;
  const container = dropContainer(toolTable(items), { ...box, rotation: 0 }, new Set());
  const item = container === null ? op.item : { ...op.item, in: container };
  return { id, ops: [{ ...op, item }] };
};

/** The sticker picker's rows at `columns` tiles across (one group). */
export const stickerRows = (count: number, columns: number): number[][] => rowsFor([count], columns);
