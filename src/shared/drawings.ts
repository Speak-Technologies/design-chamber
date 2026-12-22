// `<design>/drawings.json`: what the user draws over a canvas's screens
// (documentation/specs/rail-parity-and-canvas-tools.md, Part T). Pure: the service, the guest and the tests share it.
//
// The file is a board file (`design-chamber/board@1`) with one board page per wall: the page's `id` is the wall's id
// and its title the wall's name. So the whiteboard's parser, operations, merge and drawing code read it as they are,
// and everything the parser says about a board (caps, unknown keys and types kept) holds here too. What is narrower
// is what a SAVE may do (`checkDrawingOps`): six item types, the canvas's own walls, inside the wall's world.
// An item of another type that is already in the file (the agent wrote it) is kept and can be moved or removed.

import { boardModel } from './board/check-rules.ts';
import type { BoardFile, BoardOp, BoardPage } from './board/schema.ts';
import { lightLook } from './board/scene/look.ts';
import { BOARD_SCHEMA, DRAWINGS_FILE, WORLD_HALF } from './limits.ts';
import type { Rect } from './types.ts';
import { DEFAULT_WALL } from './walls.ts';

export { DRAWINGS_FILE };

/** The item types a drawing may be: the whiteboard's own, minus the ones the canvas has another tool for or never holds. */
export const DRAWING_TYPES = Object.freeze(['text', 'shape', 'table', 'stroke', 'connector', 'group'] as const);
export type DrawingType = (typeof DRAWING_TYPES)[number];

export const isDrawingType = (type: unknown): type is DrawingType => (DRAWING_TYPES as readonly unknown[]).includes(type);

/** The sentences a refused change answers with. */
export const DRAWING_TYPE_MESSAGE = "That kind of item can't be drawn on a canvas. Nothing was saved.";
export const DRAWING_WALL_MESSAGE = 'That wall is not on this canvas any more. Nothing was saved.';
export const DRAWING_PLACE_MESSAGE = 'That is too far from the middle of the canvas. Nothing was saved.';
export const DRAWING_CHANGE_MESSAGE = "That change can't be made to a canvas's drawings. Nothing was saved.";

/** The file of a canvas nobody has drawn on: the default wall, empty (a board file has at least one page). */
export const emptyDrawings = (): BoardFile => ({ schema: BOARD_SCHEMA, pages: [{ id: DEFAULT_WALL.id, title: DEFAULT_WALL.name, items: [] }] });

/** The page that holds a wall's drawings, or null when nothing has been drawn there. */
export const drawingsForWall = (file: BoardFile, wallId: string): BoardPage | null => file.pages.find((page) => page.id === wallId) ?? null;

/** Everything drawn on a wall, in wall px, as it is painted (turned shapes, lines, strokes); null when there is nothing. */
export const drawingsBounds = (page: BoardPage): Rect | null => {
  const bounds = boardModel({ schema: BOARD_SCHEMA, pages: [page] }, lightLook).pages[0]?.scene.bounds ?? null;
  return bounds === null ? null : { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const beyond = (value: unknown): boolean => typeof value === 'number' && Math.abs(value) > WORLD_HALF;
const pointBeyond = (value: unknown): boolean => isRecord(value) && (beyond(value.x) || beyond(value.y));
/** A place outside the wall's world: an item's own position, or a line's free end. */
const placedBeyond = (props: Record<string, unknown>): boolean => pointBeyond(props) || pointBeyond(props.from) || pointBeyond(props.to);

/**
 * Whether a save may make these changes. `ops` have passed `parseOps` (the shape); `wallIds` are the walls the canvas
 * has now, plus the pages already in the file, so drawings on a wall that was removed can still be changed.
 * One change that is not allowed refuses the whole list. The caps are the parser's, on the result.
 */
export const checkDrawingOps = (ops: readonly BoardOp[], wallIds: readonly string[]): { ok: true } | { ok: false; message: string } => {
  const walls = new Set(wallIds);
  const problem = (op: BoardOp): string | null => {
    switch (op.op) {
      case 'add':
        if (!isDrawingType(op.item.type)) return DRAWING_TYPE_MESSAGE;
        if (!walls.has(op.page)) return DRAWING_WALL_MESSAGE;
        return placedBeyond(op.item) ? DRAWING_PLACE_MESSAGE : null;
      case 'set':
        return placedBeyond(op.props) ? DRAWING_PLACE_MESSAGE : null;
      case 'move-to-page':
        return walls.has(op.page) ? null : DRAWING_WALL_MESSAGE;
      case 'page-add':
        // Walls do not nest.
        return walls.has(op.page.id) && (op.page.parent ?? null) === null ? null : DRAWING_WALL_MESSAGE;
      case 'page-move':
        return op.parent === null ? null : DRAWING_CHANGE_MESSAGE;
      case 'remove':
      case 'z':
      case 'cells':
      case 'rows':
      case 'cols':
      case 'page-set':
      case 'page-remove':
        return null;
      default:
        // Mind map topics, the file's own keys, and any operation added to boards later until it is allowed here.
        return DRAWING_CHANGE_MESSAGE;
    }
  };
  for (const op of ops) {
    const message = problem(op);
    if (message !== null) return { ok: false, message };
  }
  return { ok: true };
};
