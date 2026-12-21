// Table cells to the clipboard and spreadsheet ranges into a table (documentation/specs/phase-4-whiteboard.md
// "Tables", technical spec §12 item on safe copy). Pure.
//
// - `toSafeTsv`: a table or a range as tab-separated text a spreadsheet pastes cell for cell. A text cell that starts
//   with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'`, so a spreadsheet keeps it as text and
//   never runs it as a formula (formula injection). A cell with a tab, a line break or a quote is quoted (`""` inside).
//   A number cell is written as the number: it can't be a formula.
// - `tableFromGrid`: rows of pasted text as a new table's `rows` (plain numbers as numbers), the first row as a header
//   when asked (a dropped CSV or TSV file).
// - `pasteOps`: a pasted range into an existing table from a cell: the board ops that grow the table (rows, then
//   columns, at the end) and write the cells, kept inside the table caps; `cut` says what didn't fit.

import { BOARD_TABLE_CELLS_MAX, BOARD_TABLE_COLS_MAX, BOARD_TABLE_ROWS_MAX } from '../../limits.ts';
import type { JsonValue } from '../../types.ts';
import { runsToPlain } from '../rich-text.ts';
import type { BoardCell, BoardOp, TableItem } from '../schema.ts';
import { jsonEqual } from '../ops.ts';
import { withCellContent } from './fill.ts';
import { cellOfText, type TableGrid } from './tsv.ts';

/** What a cell shows as plain text. */
export const cellText = (cell: BoardCell | undefined): string => {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  if (typeof cell === 'string') return cell;
  return runsToPlain(cell.text);
};

/** Characters that make a spreadsheet read a pasted cell as a formula, or move it to another cell. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One cell as safe TSV text. */
export const safeTsvCell = (cell: BoardCell | undefined): string => {
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  let text = cellText(cell);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export type CellRange = { r0: number; c0: number; r1: number; c1: number };

/** The table, or the inclusive range of it, as safe tab-separated text ending with a line break (as spreadsheets copy). */
export const toSafeTsv = (rows: readonly (readonly (BoardCell | undefined)[])[], range?: CellRange): string => {
  const r0 = Math.max(0, range?.r0 ?? 0);
  const r1 = Math.min(rows.length - 1, range?.r1 ?? rows.length - 1);
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const c0 = Math.max(0, range?.c0 ?? 0);
  const c1 = Math.min(width - 1, range?.c1 ?? width - 1);
  const lines: string[] = [];
  for (let r = r0; r <= r1; r += 1) {
    const row = rows[r] ?? [];
    const cells: string[] = [];
    for (let c = c0; c <= c1; c += 1) cells.push(safeTsvCell(row[c]));
    lines.push(cells.join('\t'));
  }
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
};

/** A new table's rows from pasted or dropped text; `header` turns the first row into a header row. */
export const tableFromGrid = (grid: TableGrid, options: { header?: boolean } = {}): Pick<TableItem, 'rows' | 'header'> => {
  const rows: BoardCell[][] = grid.rows.map((row, r) => row.map((text) => (options.header === true && r === 0 ? text : cellOfText(text))));
  return options.header === true ? { rows, header: { row: true } } : { rows };
};

/**
 * Ops that paste `grid` into `table` with its top-left at `(r, c)`: rows added at the end, then columns at the end,
 * then one `cells` op, the whole range kept within the caps (what's past them is left out and `cut` is true). Empty
 * when nothing would change.
 */
export const pasteOps = (table: Pick<TableItem, 'id' | 'rows'>, at: { r: number; c: number }, grid: TableGrid): { ops: BoardOp[]; cut: boolean } => {
  const height = table.rows.length;
  const width = table.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const r = Math.max(0, Math.min(at.r, height));
  const c = Math.max(0, Math.min(at.c, width));
  let cut = grid.cut;
  // How far the table may grow: rows and columns by their caps, then both by the cells cap.
  let wantRows = Math.min(r + grid.rows.length, BOARD_TABLE_ROWS_MAX);
  let wantCols = Math.min(c + (grid.rows[0]?.length ?? 0), BOARD_TABLE_COLS_MAX);
  if (wantRows < r + grid.rows.length || wantCols < c + (grid.rows[0]?.length ?? 0)) cut = true;
  const newHeight = Math.max(height, wantRows);
  let newWidth = Math.max(width, wantCols);
  while (newHeight * newWidth > BOARD_TABLE_CELLS_MAX && newWidth > width) {
    newWidth -= 1;
    wantCols = Math.min(wantCols, newWidth);
    cut = true;
  }
  if (newHeight * newWidth > BOARD_TABLE_CELLS_MAX) {
    // Even without new columns the rows don't fit: fewer rows.
    const rowsFit = Math.max(height, Math.floor(BOARD_TABLE_CELLS_MAX / Math.max(1, newWidth)));
    wantRows = Math.min(wantRows, rowsFit);
    cut = true;
  }
  const ops: BoardOp[] = [];
  const addRows = Math.max(0, Math.min(newHeight, wantRows) - height);
  if (addRows > 0) ops.push({ op: 'rows', id: table.id, at: height, insert: addRows, remove: 0 });
  const addCols = Math.max(0, newWidth - width);
  if (addCols > 0) ops.push({ op: 'cols', id: table.id, at: width, insert: addCols, remove: 0 });
  const cells: { r: number; c: number; value: JsonValue }[] = [];
  for (let dr = 0; r + dr < wantRows && dr < grid.rows.length; dr += 1) {
    const line = grid.rows[dr] ?? [];
    for (let dc = 0; c + dc < wantCols && dc < line.length; dc += 1) {
      const current = table.rows[r + dr]?.[c + dc];
      // Pasted words bring no colour, and the cell they land on keeps its own (table/fill.ts).
      const value = withCellContent(current, cellOfText(line[dc] ?? ''));
      if (jsonEqual(current, value)) continue;
      cells.push({ r: r + dr, c: c + dc, value });
    }
  }
  if (cells.length > 0) ops.push({ op: 'cells', id: table.id, cells });
  return { ops, cut };
};
