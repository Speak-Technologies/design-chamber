// A table cell's colour (documentation/specs/phase-4-whiteboard.md "Tables": cell colours from the block palette).
// Pure, shared by the file's rules (parse.ts), the merge (rebase.ts), the picture (scene/table.ts), the table tool and
// paste (table/copy.ts).
//
// - A cell with a colour is stored in the object form, `{ "text": "Done", "fill": "green" }`, the fill one of the
//   block colours (`BLOCK_COLOURS`, the stickies' palette). The list is closed: any other value is kept in the file
//   (the parser warns) and never drawn, so a CSS string can't reach a style.
// - A cell without a colour keeps its plain form (text, a number, null, or `{ "text": rich }`). `composeCell` keeps it
//   canonical: clearing a colour gives the plain form back. A number or a blank that gets a colour keeps its words as
//   text (`{ "text": "42" }`, `{ "text": "" }`); it still reads as a number for heat colours and alignment, and as the
//   same words in a merge.
// - The merge treats a cell as two fields, its words and its colour (`mergeCell`), so the user colouring a cell while
//   the agent rewrites its words keeps both.

import type { JsonObject, JsonValue } from '../../types.ts';
import { jsonEqual } from '../ops.ts';
import { isObject, own } from '../parse.ts';
import { BLOCK_COLOURS, type BlockColour } from '../scene/look.ts';
import type { BoardOp } from '../schema.ts';

/** The colours a cell may have: the block palette, in its order. */
export const CELL_FILLS: readonly BlockColour[] = BLOCK_COLOURS;
export type CellFill = BlockColour;

export const isCellFill = (value: unknown): value is CellFill => typeof value === 'string' && (BLOCK_COLOURS as readonly string[]).includes(value);

/** The colour a cell is drawn with, or null (no fill, or one off the list). */
export const cellFill = (cell: unknown): CellFill | null => {
  const fill = isObject(cell) ? own(cell, 'fill') : undefined;
  return isCellFill(fill) ? fill : null;
};

/** The cell's `fill` as stored, whatever it holds (null for none): what the merge compares, so nothing is dropped. */
const storedFill = (cell: unknown): JsonValue | null => {
  const fill = isObject(cell) ? own(cell, 'fill') : undefined;
  return fill === undefined ? null : (fill as JsonValue);
};

/** The cell without its colour, in its plain form (`{ "text": "a" }` alone reads as `"a"`). */
export const cellContent = (cell: unknown): JsonValue => {
  if (cell === undefined) return null;
  if (!isObject(cell)) return cell as JsonValue;
  const rest: JsonObject = {};
  for (const [key, value] of Object.entries(cell as JsonObject)) if (key !== 'fill') Object.defineProperty(rest, key, { value, enumerable: true, writable: true, configurable: true });
  const keys = Object.keys(rest);
  return keys.length === 1 && keys[0] === 'text' && typeof rest.text === 'string' ? rest.text : rest;
};

/** A cell with `content` and `fill` (null for none), in its canonical form. */
export const composeCell = (content: unknown, fill: JsonValue | null): JsonValue => {
  const plain = cellContent(content);
  if (fill === null) return plain;
  if (isObject(plain)) return { ...plain, fill };
  return { text: typeof plain === 'string' ? plain : typeof plain === 'number' ? String(plain) : '', fill };
};

/** The cell with its colour set (`null` clears it). */
export const withCellFill = (cell: unknown, fill: CellFill | null): JsonValue => composeCell(cell, fill);

/** The cell with new words, keeping its colour (typing, Delete and paste never take a colour away). */
export const withCellContent = (cell: unknown, content: JsonValue): JsonValue => composeCell(content, storedFill(cell));

/**
 * The words of two cells compared. Exactly, unless one has a colour: a colour turns a number into its digits as text
 * and null into "" (`composeCell`), so then they are compared as shown and a colour alone never reads as new words.
 */
const sameContent = (a: unknown, b: unknown): boolean => {
  if (storedFill(a) === null && storedFill(b) === null) return jsonEqual(cellContent(a), cellContent(b));
  const shown = (cell: unknown): JsonValue => {
    const plain = cellContent(cell);
    return plain === null ? '' : typeof plain === 'number' ? String(plain) : plain;
  };
  return jsonEqual(shown(a), shown(b));
};

/** A cell of a table item, or undefined (no such row or column, or not a table). */
export const tableCell = (item: unknown, r: number, c: number): JsonValue | undefined => {
  const rows = isObject(item) ? own(item, 'rows') : undefined;
  const row = Array.isArray(rows) ? (rows[r] as unknown) : undefined;
  return Array.isArray(row) ? (row[c] as JsonValue | undefined) : undefined;
};

export type CellRange = { r0: number; c0: number; r1: number; c1: number };

/**
 * The colour of every cell of `range` (cut to the table) set, or cleared with null: one `cells` op holding only the
 * cells that change (one undo step), or nothing. A name off the list makes nothing.
 */
export const cellFillOps = (table: { id: string; rows: readonly (readonly unknown[])[] }, range: CellRange, fill: CellFill | null): BoardOp[] => {
  if (fill !== null && !isCellFill(fill)) return [];
  const out: { r: number; c: number; value: JsonValue }[] = [];
  for (let r = Math.max(0, range.r0); r <= Math.min(table.rows.length - 1, range.r1); r += 1) {
    const row = table.rows[r] ?? [];
    for (let c = Math.max(0, range.c0); c <= Math.min(row.length - 1, range.c1); c += 1) {
      const now = row[c] as JsonValue;
      const value = withCellFill(now, fill);
      if (!jsonEqual(now, value)) out.push({ r, c, value });
    }
  }
  return out.length === 0 ? [] : [{ op: 'cells', id: table.id, cells: out }];
};

/**
 * One cell of the user's `cells` op merged with the other writer's change to it, field by field: the words, then the
 * colour. `before` and `after` are the user's cell around the op; `now` is the same cell on the merged board, so the
 * other writer's change is `before` to `now`. A field only the user changed is the user's; one only they changed is
 * theirs; both changed it to different values is a clash (theirs shown). Answers the cell to write now (undefined:
 * nothing to write) and, when a field clashed, the cell Use mine writes (the user's fields over what is there).
 */
export const mergeCell = (input: { before: JsonValue | undefined; now: JsonValue | undefined; after: JsonValue }): { keep: JsonValue | undefined; useMine: JsonValue | undefined } => {
  const { now, before, after } = input;
  const myWords = !sameContent(before, after);
  const theirWords = !sameContent(before, now);
  const myFill = !jsonEqual(storedFill(before), storedFill(after));
  const theirFill = !jsonEqual(storedFill(before), storedFill(now));
  const wordsClash = myWords && theirWords && !sameContent(now, after);
  const fillClash = myFill && theirFill && !jsonEqual(storedFill(now), storedFill(after));
  const words = myWords && !theirWords ? after : now;
  const fill = myFill && !theirFill ? storedFill(after) : storedFill(now);
  const merged = composeCell(words, fill);
  const keep = jsonEqual(merged, now) ? undefined : merged;
  const useMine = wordsClash || fillClash ? composeCell(myWords ? after : words, myFill ? storedFill(after) : fill) : undefined;
  return { keep, useMine };
};
