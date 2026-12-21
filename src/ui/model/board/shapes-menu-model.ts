// The shape menu's rules (requirement spec "Shape menu"): the tiles in their groups, the choice a tile makes (a circle
// is an ellipse drawn square; a terminator is a pill; they save the same `shape`), how the arrow keys move between
// tiles laid out in rows, the box a tile's picture is drawn in, and the swap of a selected shape's kind that keeps its
// text, colours and connectors. The outlines and the list itself are the shared scene's (`scene/shapes.ts`). Pure.

import type { BoardItem, BoardOp } from '../../../shared/board/schema.ts';
import { isShapeKind, shapeGeometry, SHAPE_MENU, type ShapeKind, type ShapeMenuEntry, type ShapeMenuGroup } from '../../../shared/board/scene/shapes.ts';
import { swapShapeOp } from '../../../shared/board/ink/ops.ts';
import type { Box } from './geometry.ts';

/** What the Shapes tool draws: a shape's kind, or a circle (an ellipse kept square). */
export type MenuShape = ShapeKind | 'circle';

export const GROUPS: ReadonlyArray<{ id: ShapeMenuGroup; label: string }> = Object.freeze([
  { id: 'basic', label: 'Basic' },
  { id: 'flowchart', label: 'Flowchart' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'more', label: 'More' },
]);

/** The keys the first tiles already have as tool keys (R, Shift+R, O, D): shown in the tile's hint. */
export const TILE_KEYS: Readonly<Record<string, string>> = Object.freeze({ rectangle: 'R', rounded: 'Shift+R', ellipse: 'O', diamond: 'D' });

export const isMenuShape = (value: unknown): value is MenuShape => value === 'circle' || isShapeKind(value);

/** The shape a tile draws. */
export const choiceOf = (entry: ShapeMenuEntry): MenuShape => (entry.square === true ? 'circle' : entry.kind);

/** The `shape` value saved for a choice. */
export const kindOf = (choice: MenuShape): ShapeKind => (choice === 'circle' ? 'ellipse' : choice);

/** A circle keeps its sides equal as it is drawn. */
export const keepsSquare = (choice: MenuShape): boolean => choice === 'circle';

/** The tile for a choice: the first one that draws it. */
export const entryOf = (choice: MenuShape): ShapeMenuEntry => SHAPE_MENU.find((entry) => choiceOf(entry) === choice) ?? SHAPE_MENU[0] ?? { id: 'rectangle', kind: 'rect', label: 'Rectangle', group: 'basic' };

/** The words for a choice ("Rounded rectangle"). */
export const labelOf = (choice: MenuShape): string => entryOf(choice).label;

/** The tiles of each group, in the menu's order. A group with no tile is left out. */
export const groupedTiles = (): Array<{ id: ShapeMenuGroup; label: string; tiles: ShapeMenuEntry[] }> =>
  GROUPS.map((group) => ({ ...group, tiles: SHAPE_MENU.filter((entry) => entry.group === group.id) })).filter((group) => group.tiles.length > 0);

/** Tile ids in reading order: group by group, row by row. */
export const tileOrder = (): string[] => groupedTiles().flatMap((group) => group.tiles.map((tile) => tile.id));

/** The tile that shows a shape item's kind as pressed: the first one that draws that kind (a circle reads as ellipse). */
export const pressedTile = (kind: unknown): string | null => {
  if (!isShapeKind(kind)) return null;
  return SHAPE_MENU.find((entry) => entry.kind === kind && entry.square !== true)?.id ?? null;
};

// ---- the arrow keys ----

/** Rows of tile indexes for groups of `sizes` tiles: each group starts a new row, and a group longer than `columns` wraps. */
export const rowsFor = (sizes: readonly number[], columns: number): number[][] => {
  const cols = Math.max(1, Math.floor(Number.isFinite(columns) ? columns : 1));
  const rows: number[][] = [];
  let at = 0;
  for (const size of sizes) {
    for (let i = 0; i < size; i += cols) rows.push(Array.from({ length: Math.min(cols, size - i) }, (_, k) => at + i + k));
    at += size;
  }
  return rows;
};

/** The shape menu's rows at `columns` tiles across. */
export const tileRows = (columns: number): number[][] =>
  rowsFor(
    groupedTiles().map((group) => group.tiles.length),
    columns,
  );

/** The index of each group's first tile. */
export const groupStarts = (): number[] => {
  const out: number[] = [];
  let at = 0;
  for (const group of groupedTiles()) {
    out.push(at);
    at += group.tiles.length;
  }
  return out;
};

export type TileKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown';

/**
 * Where focus goes from tile `from` on a key. Left and right step through reading order (the end of a row goes to the
 * next row), up and down keep the column (clamped to a shorter row), Home and End go to the first and last tile, Page
 * Up and Page Down to the start of the previous or next group. Stays put at either end.
 */
export const moveTile = (rows: readonly (readonly number[])[], from: number, key: TileKey, starts: readonly number[] = groupStarts()): number => {
  const flat = rows.flat();
  const total = flat.length;
  if (total === 0) return from;
  const at = flat.indexOf(from);
  if (at < 0) return flat[0] as number;
  const rowIndex = rows.findIndex((row) => row.includes(from));
  const row = rows[rowIndex] ?? [];
  const col = row.indexOf(from);
  switch (key) {
    case 'ArrowLeft':
      return flat[Math.max(0, at - 1)] as number;
    case 'ArrowRight':
      return flat[Math.min(total - 1, at + 1)] as number;
    case 'ArrowUp': {
      const up = rows[rowIndex - 1];
      return up === undefined ? from : (up[Math.min(col, up.length - 1)] as number);
    }
    case 'ArrowDown': {
      const down = rows[rowIndex + 1];
      return down === undefined ? from : (down[Math.min(col, down.length - 1)] as number);
    }
    case 'Home':
      return flat[0] as number;
    case 'End':
      return flat[total - 1] as number;
    case 'PageUp':
    case 'PageDown': {
      const here = starts.reduce((best, start, i) => (start <= at ? i : best), 0);
      const next = key === 'PageDown' ? Math.min(starts.length - 1, here + 1) : at > (starts[here] ?? 0) ? here : Math.max(0, here - 1);
      return flat[starts[next] ?? 0] as number;
    }
  }
};

// ---- the picture on a tile ----

/** The box a tile's shape fills inside a square of `side` px, leaving `pad` all round: a square shape fills it, others a wider box. */
export const tileBox = (entry: ShapeMenuEntry, side: number, pad = 3): Box => {
  const room = Math.max(1, side - pad * 2);
  if (entry.square === true) return { x: pad, y: pad, w: room, h: room };
  const tall = entry.kind === 'person' || entry.kind === 'arrow-up' || entry.kind === 'arrow-down' || entry.kind === 'triangle-down';
  const w = tall ? room * 0.72 : room;
  const h = tall ? room : room * 0.72;
  return { x: pad + (room - w) / 2, y: pad + (room - h) / 2, w, h };
};

/** The outline of a tile in its box, as the shared scene draws that shape. */
export const tilePath = (entry: ShapeMenuEntry, side: number) => shapeGeometry(entry.kind, tileBox(entry, side)).path;

// ---- swapping a selected shape ----

/** The `set` ops that make each unlocked shape in `items` the kind of `choice`; shapes that already are it are left alone. */
export const swapOps = (items: readonly BoardItem[], choice: MenuShape): BoardOp[] => {
  const ops: BoardOp[] = [];
  const kind = kindOf(choice);
  for (const item of items) {
    if (item.type !== 'shape' || item.lock === true) continue;
    // A circle is an ellipse that is also square: swapping to it squares the box on its shorter side.
    const op = swapShapeOp(item.id, kind);
    if (op === null) continue;
    const same = item.shape === kind || (item.shape === undefined && kind === 'rect');
    if (!same) ops.push(op);
    if (keepsSquare(choice) && typeof item.w === 'number' && typeof item.h === 'number' && item.w !== item.h) {
      const side = Math.round(Math.min(item.w, item.h));
      ops.push({ op: 'set', id: item.id, props: { w: side, h: side } });
    }
  }
  return ops;
};
