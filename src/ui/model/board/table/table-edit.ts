// What the table tool does to a table (requirement spec "Tables"; technical AD-4 `table`, ops `cells`, `rows`,
// `cols`). Pure: each edit is the board ops of one undo step, refused with a sentence when it would pass a table cap.
//
// - A new table (3 × 3, or pasted cells) centred on a point, sized from its cells.
// - Moving the active cell like a spreadsheet: arrows, Tab and Shift+Tab across (wrapping to the next row), Enter and
//   Shift+Enter down and up, Home and End along the row, Ctrl+Home and Ctrl+End to the corners.
// - Rows and columns in and out (the table grows or shrinks by one row’s height or one column’s width, so the others
//   keep their size), a column’s width, the header row, a column’s alignment and heat colours.
// - A cell’s new value: a plain number is stored as a number, everything else as text (a header cell stays text).
//   Typing, Delete and paste keep the cell’s colour (shared/board/table/fill.ts).

import { applyOps, freeId, jsonEqual } from '../../../../shared/board/ops.ts';
import { storedColWidths, tableGeometry, tableHeader, tableRows, tableSize, TABLE_COL_MAX, TABLE_COL_MIN, TABLE_COL_W, TABLE_ROW_H } from '../../../../shared/board/scene/table.ts';
import type { BoardCell, BoardItem, BoardOp, BoardPage } from '../../../../shared/board/schema.ts';
import { cellText, pasteOps, tableFromGrid, toSafeTsv } from '../../../../shared/board/table/copy.ts';
import { cellFill, cellFillOps, type CellFill, withCellContent } from '../../../../shared/board/table/fill.ts';
import { cellOfText, type TableGrid } from '../../../../shared/board/table/tsv.ts';
import { BOARD_COORD_MAX, BOARD_TABLE_CELL_CHARS_MAX, BOARD_TABLE_CELLS_MAX, BOARD_TABLE_COLS_MAX, BOARD_TABLE_ROWS_MAX } from '../../../../shared/limits.ts';
import type { JsonObject, JsonValue } from '../../../../shared/types.ts';
import type { Box, Point } from '../geometry.ts';

export type Cell = { r: number; c: number };
export type CellRange = { r0: number; c0: number; r1: number; c1: number };
export type Edit = { ok: true; ops: BoardOp[] } | { ok: false; message: string };

const fmt = (n: number): string => n.toLocaleString('en-US');

/** The sentences a table cap answers with. */
export const TABLE_ROWS_FULL = `A table holds up to ${fmt(BOARD_TABLE_ROWS_MAX)} rows, so no row was added.`;
export const TABLE_COLS_FULL = `A table holds up to ${fmt(BOARD_TABLE_COLS_MAX)} columns, so no column was added.`;
export const TABLE_CELLS_FULL = `A table holds up to ${fmt(BOARD_TABLE_CELLS_MAX)} cells, so nothing was added.`;
export const TABLE_LAST_ROW = 'A table keeps at least one row. Delete the table instead.';
export const TABLE_LAST_COL = 'A table keeps at least one column. Delete the table instead.';
export const tableCutSentence = (verb: 'pasted' | 'added'): string =>
  `Some cells didn’t fit and were left out: a table holds up to ${fmt(BOARD_TABLE_ROWS_MAX)} rows, ${fmt(BOARD_TABLE_COLS_MAX)} columns and ${fmt(BOARD_TABLE_CELLS_MAX)} cells. The rest was ${verb}.`;
export const CELL_CHARS_CUT = `A cell holds up to ${fmt(BOARD_TABLE_CELL_CHARS_MAX)} characters, so the rest was left out.`;

const round = (n: number): number => Math.round(n * 100) / 100;
const clampCoord = (n: number): number => Math.max(-BOARD_COORD_MAX, Math.min(BOARD_COORD_MAX, Math.round(n)));

/** A new table’s item: `rows` cells (default 3 × 3 empty), centred on `at`. */
export const newTableOps = (input: { page: BoardPage; at: Point; taken: (id: string) => boolean; grid?: TableGrid; header?: boolean }): { ops: BoardOp[]; id: string } => {
  const made = input.grid !== undefined ? tableFromGrid(input.grid, { header: input.header === true }) : { rows: [['', '', ''], ['', '', ''], ['', '', '']] as BoardCell[][] };
  const cols = made.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const w = Math.max(TABLE_COL_W, cols * TABLE_COL_W);
  const h = Math.max(TABLE_ROW_H, made.rows.length * TABLE_ROW_H);
  const id = freeId('tb_1', input.taken);
  const item: JsonObject = { id, type: 'table', x: clampCoord(input.at.x - w / 2), y: clampCoord(input.at.y - h / 2), w, h, rows: made.rows as JsonValue };
  if ('header' in made && made.header !== undefined) item.header = made.header as JsonValue;
  return { ops: [{ op: 'add', page: input.page.id, item }], id };
};

/** A cell inside the table’s size. */
export const clampCell = (item: BoardItem, cell: Cell): Cell => {
  const { rows, cols } = tableSize(item);
  return { r: Math.max(0, Math.min(rows - 1, cell.r)), c: Math.max(0, Math.min(cols - 1, cell.c)) };
};

export type MoveKey = { key: string; shift: boolean; mod: boolean };

/** Where the active cell goes for a key, or null when the key does not move it. */
export const moveCell = (item: BoardItem, at: Cell, input: MoveKey): Cell | null => {
  const { rows, cols } = tableSize(item);
  if (rows === 0 || cols === 0) return null;
  const { r, c } = at;
  switch (input.key) {
    case 'ArrowUp':
      return input.mod ? { r: 0, c } : { r: Math.max(0, r - 1), c };
    case 'ArrowDown':
      return input.mod ? { r: rows - 1, c } : { r: Math.min(rows - 1, r + 1), c };
    case 'ArrowLeft':
      return input.mod ? { r, c: 0 } : { r, c: Math.max(0, c - 1) };
    case 'ArrowRight':
      return input.mod ? { r, c: cols - 1 } : { r, c: Math.min(cols - 1, c + 1) };
    case 'Tab':
      if (input.shift) return c > 0 ? { r, c: c - 1 } : r > 0 ? { r: r - 1, c: cols - 1 } : { r, c };
      return c < cols - 1 ? { r, c: c + 1 } : r < rows - 1 ? { r: r + 1, c: 0 } : { r, c };
    case 'Enter':
      return input.shift ? { r: Math.max(0, r - 1), c } : { r: Math.min(rows - 1, r + 1), c };
    case 'Home':
      return input.mod ? { r: 0, c: 0 } : { r, c: 0 };
    case 'End':
      return input.mod ? { r: rows - 1, c: cols - 1 } : { r, c: cols - 1 };
    default:
      return null;
  }
};

/** The range from the anchor to the active cell, top left first. */
export const rangeOf = (anchor: Cell, active: Cell): CellRange => ({ r0: Math.min(anchor.r, active.r), c0: Math.min(anchor.c, active.c), r1: Math.max(anchor.r, active.r), c1: Math.max(anchor.c, active.c) });

/** The stored value for text typed into a cell (a header cell keeps its text as typed). */
export const cellValue = (item: BoardItem, cell: Cell, text: string): { value: JsonValue; cut: boolean } => {
  const cut = text.length > BOARD_TABLE_CELL_CHARS_MAX;
  const kept = cut ? text.slice(0, BOARD_TABLE_CELL_CHARS_MAX) : text;
  const header = tableHeader(item);
  const isHeader = (header.row && cell.r === 0) || (header.col && cell.c === 0);
  return { value: isHeader ? kept : cellOfText(kept), cut };
};

/** One cell’s new value, keeping the cell’s colour; empty when it is already that. */
export const setCellOps = (item: BoardItem, cell: Cell, text: string): BoardOp[] => {
  const rows = tableRows(item);
  const now = rows[cell.r]?.[cell.c];
  const value = withCellContent(now, cellValue(item, cell, text).value);
  if (jsonEqual(now, value) || (now === undefined && value === '')) return [];
  return [{ op: 'cells', id: item.id, cells: [{ r: cell.r, c: cell.c, value }] }];
};

/** Every cell of the range emptied (Delete or Backspace), each keeping its colour; empty when they already are. */
export const clearOps = (item: BoardItem, range: CellRange): BoardOp[] => {
  const rows = tableRows(item);
  const cells: { r: number; c: number; value: JsonValue }[] = [];
  for (let r = range.r0; r <= range.r1; r += 1)
    for (let c = range.c0; c <= range.c1; c += 1) {
      const now = rows[r]?.[c];
      if (now === undefined || now === null || now === '') continue;
      const value = withCellContent(now, '');
      if (!jsonEqual(now, value)) cells.push({ r, c, value });
    }
  return cells.length === 0 ? [] : [{ op: 'cells', id: item.id, cells }];
};

/** The item’s size now (stored or the default for its cells). */
const sizeOf = (item: BoardItem, frame: Box): { rows: number; cols: number; rowH: number } => {
  const { rows, cols } = tableSize(item);
  return { rows, cols, rowH: rows > 0 ? frame.h / rows : TABLE_ROW_H };
};

/** A row added above (`at` = r) or below (`at` = r + 1); the table grows by one row’s height. */
export const insertRowOps = (item: BoardItem, frame: Box, at: number): Edit => {
  const { rows, cols, rowH } = sizeOf(item, frame);
  if (rows + 1 > BOARD_TABLE_ROWS_MAX) return { ok: false, message: TABLE_ROWS_FULL };
  if ((rows + 1) * cols > BOARD_TABLE_CELLS_MAX) return { ok: false, message: TABLE_CELLS_FULL };
  return { ok: true, ops: [{ op: 'rows', id: item.id, at: Math.max(0, Math.min(rows, at)), insert: 1, remove: 0 }, { op: 'set', id: item.id, props: { h: round(frame.h + rowH) } }] };
};

/** Row `at` out; the table shrinks by one row’s height. The last row stays. */
export const deleteRowOps = (item: BoardItem, frame: Box, at: number): Edit => {
  const { rows, rowH } = sizeOf(item, frame);
  if (rows <= 1) return { ok: false, message: TABLE_LAST_ROW };
  if (at < 0 || at >= rows) return { ok: true, ops: [] };
  const ops: BoardOp[] = [{ op: 'rows', id: item.id, at, insert: 0, remove: 1 }, { op: 'set', id: item.id, props: { h: round(Math.max(TABLE_ROW_H / 2, frame.h - rowH)) } }];
  const heat = heatAfter(item, 'row', at, -1);
  if (heat !== undefined) ops.push({ op: 'set', id: item.id, props: { heat } });
  return { ok: true, ops };
};

/** Each column’s width in board units as drawn now. */
export const drawnColWidths = (item: BoardItem, frame: Box): number[] => {
  const geo = tableGeometry(item, frame);
  return Array.from({ length: geo.cols }, (_, c) => round((geo.xs[c + 1] ?? 0) - (geo.xs[c] ?? 0)));
};

const colsWith = (item: BoardItem, widths: readonly number[]): JsonValue => {
  const list = Array.isArray(item.cols) ? (item.cols as unknown[]) : [];
  return widths.map((w, c) => {
    const entry = list[c];
    return { ...(typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as JsonObject) : {}), w };
  });
};

/** The heat line after a row or column at `at` went (`delta` -1) or came (+1): moved along, or off when it went. */
const heatAfter = (item: BoardItem, axis: 'row' | 'col', at: number, delta: 1 | -1): JsonValue | undefined => {
  const heat = item.heat;
  if (typeof heat !== 'object' || heat === null || Array.isArray(heat)) return undefined;
  const h = heat as Record<string, unknown>;
  if (h.axis !== axis || typeof h.index !== 'number') return undefined;
  if (delta < 0 && h.index === at) return null;
  if (h.index >= at) return { ...(h as JsonObject), index: h.index + delta };
  return undefined;
};

/** A column added left (`at` = c) or right (`at` = c + 1), as wide as the column next to it; the table grows by it. */
export const insertColOps = (item: BoardItem, frame: Box, at: number): Edit => {
  const { rows, cols } = sizeOf(item, frame);
  if (cols + 1 > BOARD_TABLE_COLS_MAX) return { ok: false, message: TABLE_COLS_FULL };
  if (rows * (cols + 1) > BOARD_TABLE_CELLS_MAX) return { ok: false, message: TABLE_CELLS_FULL };
  const where = Math.max(0, Math.min(cols, at));
  const widths = drawnColWidths(item, frame);
  const width = widths[Math.min(widths.length - 1, Math.max(0, where - 1))] ?? TABLE_COL_W;
  widths.splice(where, 0, width);
  const ops: BoardOp[] = [
    { op: 'cols', id: item.id, at: where, insert: 1, remove: 0 },
    { op: 'set', id: item.id, props: { w: round(widths.reduce((sum, w) => sum + w, 0)), cols: colsWith({ ...item, cols: spliceCols(item, where, 0) }, widths) } },
  ];
  const heat = heatAfter(item, 'col', where, 1);
  if (heat !== undefined) ops.push({ op: 'set', id: item.id, props: { heat } });
  return { ok: true, ops };
};

const spliceCols = (item: BoardItem, at: number, remove: number): JsonValue[] => {
  const list = Array.isArray(item.cols) ? (item.cols as JsonValue[]).slice() : [];
  if (remove === 0) list.splice(at, 0, {});
  else list.splice(at, remove);
  return list;
};

/** Column `at` out; the table narrows by its width. The last column stays. */
export const deleteColOps = (item: BoardItem, frame: Box, at: number): Edit => {
  const { cols } = sizeOf(item, frame);
  if (cols <= 1) return { ok: false, message: TABLE_LAST_COL };
  if (at < 0 || at >= cols) return { ok: true, ops: [] };
  const widths = drawnColWidths(item, frame);
  widths.splice(at, 1);
  const ops: BoardOp[] = [
    { op: 'cols', id: item.id, at, insert: 0, remove: 1 },
    { op: 'set', id: item.id, props: { w: round(widths.reduce((sum, w) => sum + w, 0)), cols: colsWith({ ...item, cols: spliceCols(item, at, 1) }, widths) } },
  ];
  const heat = heatAfter(item, 'col', at, -1);
  if (heat !== undefined) ops.push({ op: 'set', id: item.id, props: { heat } });
  return { ok: true, ops };
};

/** Column `c` made `width` wide (within the column limits); the table’s width follows. Empty when nothing changes. */
export const colWidthOps = (item: BoardItem, frame: Box, c: number, width: number): BoardOp[] => {
  const widths = drawnColWidths(item, frame);
  if (c < 0 || c >= widths.length) return [];
  const next = round(Math.max(TABLE_COL_MIN, Math.min(TABLE_COL_MAX, width)));
  if (Math.abs((widths[c] ?? 0) - next) < 0.5) return [];
  widths[c] = next;
  return [{ op: 'set', id: item.id, props: { w: round(widths.reduce((sum, w) => sum + w, 0)), cols: colsWith(item, widths) } }];
};

/** How much wider or narrower one keyboard step makes a column. */
export const COL_STEP = 20;

/** The header row on or off. */
export const headerRowOps = (item: BoardItem, on: boolean): BoardOp[] => {
  const header = tableHeader(item);
  if (header.row === on) return [];
  const own = typeof item.header === 'object' && item.header !== null && !Array.isArray(item.header) ? (item.header as JsonObject) : {};
  return [{ op: 'set', id: item.id, props: { header: { ...own, row: on } } }];
};

/** The header column (the first column bold on the header tint) on or off; the header row is kept as it is. */
export const headerColOps = (item: BoardItem, on: boolean): BoardOp[] => {
  const header = tableHeader(item);
  if (header.col === on) return [];
  const own = typeof item.header === 'object' && item.header !== null && !Array.isArray(item.header) ? (item.header as JsonObject) : {};
  return [{ op: 'set', id: item.id, props: { header: { ...own, col: on } } }];
};

/** Where index `i` is after the line at `from` moved to `to`. */
const movedIndex = (i: number, from: number, to: number): number => {
  if (i === from) return to;
  if (from < to && i > from && i <= to) return i - 1;
  if (from > to && i >= to && i < from) return i + 1;
  return i;
};

/** The heat line after a row or column moved: it goes where its cells went. */
const heatMoved = (item: BoardItem, axis: 'row' | 'col', from: number, to: number): BoardOp[] => {
  const line = heatLine(item);
  if (line === null || line.axis !== axis) return [];
  const index = movedIndex(line.index, from, to);
  return index === line.index ? [] : [{ op: 'set', id: item.id, props: { heat: { ...(item.heat as JsonObject), index } } }];
};

/** Row `from` moved to be row `to`, its cells with it (one step; the table keeps its size). */
export const moveRowOps = (item: BoardItem, from: number, to: number): BoardOp[] => {
  const rows = tableRows(item);
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return [];
  const line = (rows[from] ?? []) as JsonValue[];
  return [
    { op: 'rows', id: item.id, at: from, insert: 0, remove: 1 },
    { op: 'rows', id: item.id, at: to, insert: 1, remove: 0, data: [line.slice()] },
    ...heatMoved(item, 'row', from, to),
  ];
};

/** Column `from` moved to be column `to`, with its cells, width and alignment (one step; the table keeps its width). */
export const moveColOps = (item: BoardItem, frame: Box, from: number, to: number): BoardOp[] => {
  const { cols } = tableSize(item);
  if (from === to || from < 0 || to < 0 || from >= cols || to >= cols) return [];
  const column = tableRows(item).map((row) => (row[from] ?? '') as JsonValue);
  const widths = drawnColWidths(item, frame);
  const own = Array.isArray(item.cols) ? (item.cols as JsonObject[]).slice() : null;
  const [width] = widths.splice(from, 1);
  widths.splice(to, 0, width ?? TABLE_COL_W);
  const ops: BoardOp[] = [
    { op: 'cols', id: item.id, at: from, insert: 0, remove: 1 },
    { op: 'cols', id: item.id, at: to, insert: 1, remove: 0, data: [column] },
  ];
  // The column entries (width, alignment) in their new order; a table without them keeps none.
  if (own !== null) {
    const [entry] = own.splice(from, 1);
    own.splice(to, 0, entry ?? {});
    ops.push({ op: 'set', id: item.id, props: { cols: own } });
  }
  return [...ops, ...heatMoved(item, 'col', from, to)];
};

/**
 * Where a row or column dragged from `from` lands when the pointer is at `at` (board units along the table), given
 * the lines' edges (`edges[0]` the table's start, one more than there are lines): past the middle of a neighbour is
 * its place.
 */
export const moveTarget = (edges: readonly number[], from: number, at: number): number => {
  const count = edges.length - 1;
  let to = from;
  for (let n = 0; n < count; n += 1) {
    const middle = ((edges[n] ?? 0) + (edges[n + 1] ?? 0)) / 2;
    if (n < from && at < middle) return n;
    if (n > from && at > middle) to = n;
  }
  return to;
};

/** Column `c`'s text alignment. */
export const alignColOps = (item: BoardItem, frame: Box, c: number, align: 'left' | 'center' | 'right'): BoardOp[] => {
  const { cols } = tableSize(item);
  if (c < 0 || c >= cols) return [];
  const list = Array.isArray(item.cols) ? (item.cols as JsonValue[]).slice() : [];
  const widths = storedColWidths(item, cols);
  while (list.length < cols) list.push({ w: widths[list.length] ?? TABLE_COL_W });
  const entry = list[c];
  const own = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as JsonObject) : {};
  if (own.align === align) return [];
  list[c] = { ...own, align };
  void frame;
  return [{ op: 'set', id: item.id, props: { cols: list } }];
};

export const HEAT_SCALES = Object.freeze([
  { id: 'green-red', label: 'Green to red' },
  { id: 'red-green', label: 'Red to green' },
  { id: 'blue', label: 'Light to dark blue' },
] as const);

/** Heat colours on a row or column (`scale` null turns them off). */
export const heatOps = (item: BoardItem, axis: 'row' | 'col', index: number, scale: string | null): BoardOp[] => {
  const now = item.heat;
  if (scale === null) return now === undefined || now === null ? [] : [{ op: 'set', id: item.id, props: { heat: null } }];
  return [{ op: 'set', id: item.id, props: { heat: { axis, index, scale: scale === 'blue' ? '#2f6fd6' : scale } } }];
};

/** Which heat line the table has, if any. */
export const heatLine = (item: BoardItem): { axis: 'row' | 'col'; index: number } | null => {
  const heat = item.heat;
  if (typeof heat !== 'object' || heat === null || Array.isArray(heat)) return null;
  const h = heat as Record<string, unknown>;
  return (h.axis === 'row' || h.axis === 'col') && typeof h.index === 'number' ? { axis: h.axis, index: h.index } : null;
};

/** What a screen reader hears for a table: its size, then its first row. */
export const tableLabel = (item: BoardItem): string => {
  const { rows, cols } = tableSize(item);
  return `Table, ${rows} ${rows === 1 ? 'row' : 'rows'} and ${cols} ${cols === 1 ? 'column' : 'columns'}`;
};

/** A cell’s name for a screen reader: "Row 2, column 3: 40", then its colour: "Row 2, column 3: 40, green". */
export const cellLabel = (item: BoardItem, cell: Cell): string => {
  const value = tableRows(item)[cell.r]?.[cell.c];
  const text = cellText(value);
  const fill = cellFill(value);
  return `Row ${cell.r + 1}, column ${cell.c + 1}${text === '' ? ', empty' : `: ${text.slice(0, 120)}`}${fill === null ? '' : `, ${fill}`}`;
};

/**
 * Cells pasted into a table with their top left at `at`: the shared paste ops, then the table grows by one row’s height
 * per new row and one default column per new column, so the cells already there keep their size. `cut`: some cells
 * were past the caps.
 */
export const pasteIntoOps = (item: BoardItem, frame: Box, at: Cell, grid: TableGrid): { ops: BoardOp[]; cut: boolean } => {
  const rows = tableRows(item);
  const pasted = pasteOps({ id: item.id, rows }, at, grid);
  if (pasted.ops.length === 0) return pasted;
  const before = tableSize(item);
  const scratch = applyOps({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: '', items: [item] }] }, pasted.ops).board.pages[0]?.items[0];
  if (scratch === undefined) return pasted;
  const after = tableSize(scratch);
  const props: JsonObject = {};
  if (after.rows > before.rows) props.h = round(frame.h + (after.rows - before.rows) * (before.rows > 0 ? frame.h / before.rows : TABLE_ROW_H));
  if (after.cols > before.cols) {
    const widths = drawnColWidths(item, frame);
    while (widths.length < after.cols) widths.push(TABLE_COL_W);
    props.w = round(widths.reduce((sum, w) => sum + w, 0));
    props.cols = colsWith(item, widths);
  }
  return { ops: Object.keys(props).length > 0 ? [...pasted.ops, { op: 'set', id: item.id, props }] : pasted.ops, cut: pasted.cut };
};

/** The range’s cells as tab-separated text, safe to paste into a spreadsheet (no formula runs). */
export const copyRangeText = (item: BoardItem, range: CellRange): string => toSafeTsv(tableRows(item), range);


// ---------------------------------------------------------------- cell colours

/** Every cell of the table as one range (Ctrl+A in the cells, or the colour control with no cells picked). */
export const allCells = (item: BoardItem): CellRange => {
  const { rows, cols } = tableSize(item);
  return { r0: 0, c0: 0, r1: Math.max(0, rows - 1), c1: Math.max(0, cols - 1) };
};

/** The range’s colour as the control shows it: one colour, null for none, or `mixed`. A name off the palette is none. */
export const rangeFill = (item: BoardItem, range: CellRange): CellFill | null | 'mixed' => {
  const rows = tableRows(item);
  let seen: CellFill | null | undefined;
  for (let r = range.r0; r <= range.r1; r += 1)
    for (let c = range.c0; c <= range.c1; c += 1) {
      const row = rows[r];
      if (row === undefined || c >= row.length) continue;
      const fill = cellFill(row[c]);
      if (seen === undefined) seen = fill;
      else if (seen !== fill) return 'mixed';
    }
  return seen ?? null;
};

/** The range coloured (null takes the colour off): one `cells` op, one undo step; none when nothing changes. */
export const fillRangeOps = (item: BoardItem, range: CellRange, fill: CellFill | null): BoardOp[] => cellFillOps({ id: item.id, rows: tableRows(item) }, range, fill);

/** What a screen reader hears after a change: "Green on 9 cells", "Colour taken off 3 cells". */
export const fillSentence = (fill: CellFill | null, count: number): string => {
  const cells = `${count} ${count === 1 ? 'cell' : 'cells'}`;
  return fill === null ? `Colour taken off ${cells}` : `${fill.charAt(0).toUpperCase()}${fill.slice(1)} on ${cells}`;
};
