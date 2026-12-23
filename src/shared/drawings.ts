// `<design>/drawings.json`: what the user draws over a canvas's screens
// (documentation/specs/rail-parity-and-canvas-tools.md, Part T). Pure: the service, the guest and the tests share it.
//
// The file is a board file (`design-chamber/board@1`) with one board page per wall: the page's `id` is the wall's id
// and its title the wall's name. So the whiteboard's parser, operations, merge and drawing code read it as they are,
// and everything the parser says about a board (caps, unknown keys and types kept) holds here too. What is narrower
// is what a SAVE may do (`checkDrawingOps`): six item types, the canvas's own walls, inside the wall's world.
// An item of another type that is already in the file (the agent wrote it) is kept and can be moved or removed, and
// put back by Undo: `createDrawingsHeld` remembers what a file held that a new drawing may not be.

import { boardModel } from './board/check-rules.ts';
import { itemTexts, orderedItems } from './board/find.ts';
import { stripInvisible } from './display-text.ts';
import type { BoardFile, BoardOp, BoardPage } from './board/schema.ts';
import { parseBoard } from './board/parse.ts';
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

/** A drawing's words as the agent is given them: this many per wall, each this long. */
export const DRAWING_WORDS_PER_WALL = 50;
export const DRAWING_WORD_MAX = 80;

/** One line of a drawing's words: untrusted text, so nothing invisible, no line break, cut by code points. */
export const drawingWord = (text: string, max = DRAWING_WORD_MAX): string => {
  const points = [...stripInvisible(text.replace(/\ufeff/g, '').replace(/\s+/g, ' ')).trim()];
  return points.length <= max ? points.join('') : `${points.slice(0, max - 1).join('')}…`;
};

/**
 * Whether a restore leaves this file as it is: it holds drawings, or a newer build wrote it. One with none, or one that can't
 * be read, may be replaced by the version's (a restore is the way out of a broken file).
 */
export const holdsDrawings = (text: string): boolean => {
  const read = parseBoard(text);
  // A newer build's file may break rules this build knows: it is still that build's, not a broken one.
  if (!read.ok) return read.problems.some((problem) => problem.code === 'board-newer');
  return read.readOnly || read.board.pages.some((page) => page.items.length > 0);
};

/** One wall's drawings in short: how many of each type, and their words. */
export type DrawingsWallSummary = { wall: string; counts: [type: string, count: number][]; words: string[]; moreWords: number };

/** Every wall with something drawn on it, in file order. A type this build doesn't draw counts as `other`. */
export const drawingsSummary = (file: BoardFile): DrawingsWallSummary[] =>
  file.pages.flatMap((page): DrawingsWallSummary[] => {
    if (page.items.length === 0) return [];
    const counts = new Map<string, number>();
    const words: string[] = [];
    for (const { item } of orderedItems(page, { includeHidden: true })) {
      const type = isDrawingType(item.type) ? item.type : 'other';
      counts.set(type, (counts.get(type) ?? 0) + 1);
      for (const text of itemTexts(item)) {
        const word = drawingWord(text);
        if (word !== '') words.push(word);
      }
    }
    return [{ wall: page.id, counts: [...counts], words: words.slice(0, DRAWING_WORDS_PER_WALL), moreWords: Math.max(0, words.length - DRAWING_WORDS_PER_WALL) }];
  });

/** What a file has held that a new drawing may not be: asked before an item or a place is refused. */
export type DrawingsHeld = {
  /** The item was in the file as this type. */
  item(id: unknown, type: unknown): boolean;
  /** The item was at this place: `key` is `x`, `y`, or a line's end (`from.x`). */
  place(id: unknown, key: string, value: number): boolean;
};

/** Items remembered per file; the ones remembered longest ago go first. */
const HELD_ITEMS_MAX = 5_000;

/**
 * The items of other types and the places beyond the world a file has held, so taking back a delete or a move can put
 * them back. By id and type, not by content: what comes back may have been changed since it was read.
 */
export const createDrawingsHeld = (): DrawingsHeld & { note(file: BoardFile): void } => {
  const items = new Map<unknown, { type: unknown; places: Set<string> }>();
  return {
    note: (file) => {
      for (const page of file.pages) {
        for (const item of page.items) {
          const far = farPlaces(item);
          if (isDrawingType(item.type) && far.length === 0) continue;
          const known = items.get(item.id);
          const places = known?.places ?? new Set<string>();
          for (const [key, value] of far) places.add(`${key}=${value}`);
          items.delete(item.id);
          items.set(item.id, { type: item.type, places });
        }
      }
      for (const id of items.keys()) {
        if (items.size <= HELD_ITEMS_MAX) break;
        items.delete(id);
      }
    },
    item: (id, type) => items.has(id) && items.get(id)?.type === type,
    place: (id, key, value) => items.get(id)?.places.has(`${key}=${value}`) === true,
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const beyond = (value: unknown): value is number => typeof value === 'number' && Math.abs(value) > WORLD_HALF;
/** The places outside the wall's world: an item's own position, or a line's free end. */
const farPlaces = (props: Record<string, unknown>): [key: string, value: number][] => {
  const points: [string, unknown][] = [['', props], ['from.', props.from], ['to.', props.to]];
  return points.flatMap(([at, point]) => (isRecord(point) ? (['x', 'y'] as const).flatMap((axis): [string, number][] => (beyond(point[axis]) ? [[`${at}${axis}`, point[axis]]] : [])) : []));
};

/**
 * Whether a save may make these changes. `ops` have passed `parseOps` (the shape); `wallIds` are the walls the canvas
 * has now, plus the pages already in the file, so drawings on a wall that was removed can still be changed.
 * `held` is what this file had before: that may be put back. One change that is not allowed refuses the whole list.
 * The caps are the parser's, on the result.
 */
export const checkDrawingOps = (ops: readonly BoardOp[], wallIds: readonly string[], held?: DrawingsHeld): { ok: true } | { ok: false; message: string } => {
  const walls = new Set(wallIds);
  const tooFar = (id: unknown, props: Record<string, unknown>): boolean => farPlaces(props).some(([key, value]) => held?.place(id, key, value) !== true);
  const problem = (op: BoardOp): string | null => {
    switch (op.op) {
      case 'add':
        if (!isDrawingType(op.item.type) && held?.item(op.item.id, op.item.type) !== true) return DRAWING_TYPE_MESSAGE;
        if (!walls.has(op.page)) return DRAWING_WALL_MESSAGE;
        return tooFar(op.item.id, op.item) ? DRAWING_PLACE_MESSAGE : null;
      case 'set':
        return tooFar(op.id, op.props) ? DRAWING_PLACE_MESSAGE : null;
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
