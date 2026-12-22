// A table's geometry and drawing (documentation/specs/phase-4-whiteboard.md "Tables"; technical AD-4 `table`). Pure,
// shared by the scene (the canvas, the SVG backend, thumbnails, `dc check` pictures) and the editor's table tool, so a
// cell is hit exactly where it is drawn.
//
// - Columns take their stored width (`cols[c].w`, else `TABLE_COL_W`) scaled together to the item's width; rows share
//   the item's height evenly. A table the agent wrote without `w`/`h` gets its size from `defaultSize` (placement.ts).
// - A cell shows its text on one line, cut at the cell's edge; a number sits at the right, text at the left, unless the
//   column says otherwise (`cols[c].align`). A header row (and column) is bold on the placeholder tint.
// - A heat row or column colours its number cells low to high (table/heat.ts); cells that are not numbers stay plain.
// - A cell's own colour (`fill`, a block colour: table/fill.ts) is drawn over the heat colour and the header tint, its
//   words in the ink the palette picks for that colour (as on a sticky). A name off the list draws nothing.
// Nothing is evaluated: a cell starting with `=` is drawn as the text it is.

import type { FaceId } from '../fonts/faces.ts';
import type { TextLayout, LayoutStyle } from '../fonts/layout.ts';
import type { BoardCell, BoardItem } from '../schema.ts';
import { cellText } from '../table/copy.ts';
import { cellFill } from '../table/fill.ts';
import { numberOfCell, tableHeat, textOnHeat } from '../table/heat.ts';
import type { Box, Paint, ScenePrim, SceneLook, SceneText } from './build.ts';

/** A column's width when the file does not give one (board units). */
export const TABLE_COL_W = 120;
/** A row's height for a new table (board units). */
export const TABLE_ROW_H = 40;
/** Space between a cell's edge and its text. */
export const TABLE_CELL_PAD = 10;
/** The cells' text size (board units). */
export const TABLE_TEXT_SIZE = 16;
/** The narrowest a column may be made by dragging its edge. */
export const TABLE_COL_MIN = 40;
/** The widest a column may be made. */
export const TABLE_COL_MAX = 1_200;

export type TableGeometry = {
  rows: number;
  cols: number;
  /** Column edges, board units, `cols + 1` of them from the left edge to the right. */
  xs: number[];
  /** Row edges, `rows + 1` of them from the top. */
  ys: number[];
};

type TableLike = Pick<BoardItem, 'type'> & { rows?: unknown; cols?: unknown; header?: unknown; heat?: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const positive = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

/** The table's rows as the scene reads them (anything that is not a list is an empty row). */
export const tableRows = (item: TableLike): BoardCell[][] => (Array.isArray(item.rows) ? (item.rows as unknown[]).map((row) => (Array.isArray(row) ? (row as BoardCell[]) : [])) : []);

/** Rows and columns (the widest row). */
export const tableSize = (item: TableLike): { rows: number; cols: number } => {
  const rows = tableRows(item);
  return { rows: rows.length, cols: rows.reduce((max, row) => Math.max(max, row.length), 0) };
};

/** Each column's stored width, or the default. */
export const storedColWidths = (item: TableLike, cols: number): number[] => {
  const list = Array.isArray(item.cols) ? (item.cols as unknown[]) : [];
  return Array.from({ length: cols }, (_, c) => {
    const entry = list[c];
    return Math.min(TABLE_COL_MAX, Math.max(TABLE_COL_MIN, positive(isRecord(entry) ? entry.w : undefined) ?? TABLE_COL_W));
  });
};

/** Where the rows and columns of a table drawn in `frame` are. */
export const tableGeometry = (item: TableLike, frame: Box): TableGeometry => {
  const { rows, cols } = tableSize(item);
  const widths = storedColWidths(item, cols);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const k = total > 0 ? frame.w / total : 1;
  const xs = [frame.x];
  for (const w of widths) xs.push((xs[xs.length - 1] ?? frame.x) + w * k);
  if (cols > 0) xs[cols] = frame.x + frame.w;
  const ys = Array.from({ length: rows + 1 }, (_, r) => frame.y + (rows === 0 ? 0 : (frame.h * r) / rows));
  return { rows, cols, xs, ys };
};

/** The cell under a board point, or null outside the table. */
export const cellAt = (geo: TableGeometry, point: { x: number; y: number }): { r: number; c: number } | null => {
  if (geo.rows === 0 || geo.cols === 0) return null;
  const left = geo.xs[0] ?? 0;
  const top = geo.ys[0] ?? 0;
  if (point.x < left || point.y < top || point.x > (geo.xs[geo.cols] ?? left) || point.y > (geo.ys[geo.rows] ?? top)) return null;
  let c = 0;
  while (c < geo.cols - 1 && point.x >= (geo.xs[c + 1] ?? Infinity)) c += 1;
  let r = 0;
  while (r < geo.rows - 1 && point.y >= (geo.ys[r + 1] ?? Infinity)) r += 1;
  return { r, c };
};

/** A cell's box in board units. */
export const cellBox = (geo: TableGeometry, r: number, c: number): Box => {
  const x = geo.xs[c] ?? geo.xs[0] ?? 0;
  const y = geo.ys[r] ?? geo.ys[0] ?? 0;
  return { x, y, w: (geo.xs[c + 1] ?? x) - x, h: (geo.ys[r + 1] ?? y) - y };
};

/** Header row and column flags. */
export const tableHeader = (item: TableLike): { row: boolean; col: boolean } => {
  const header = isRecord(item.header) ? item.header : {};
  return { row: header.row === true, col: header.col === true };
};

/** How a cell's text lines up: the column's choice, else numbers right and text left. */
export const cellAlign = (item: TableLike, c: number, cell: BoardCell | undefined): 'left' | 'center' | 'right' => {
  const list = Array.isArray(item.cols) ? (item.cols as unknown[]) : [];
  const entry = list[c];
  const align = isRecord(entry) ? entry.align : undefined;
  if (align === 'left' || align === 'center' || align === 'right') return align;
  return numberOfCell(cell) !== null ? 'right' : 'left';
};

/** The text layout a table needs: the scene passes its cached one. */
export type TableLayoutFn = (text: string, style: LayoutStyle, width: number) => TextLayout;

/**
 * What a table draws: the body, the header tint, heat colours, the grid lines and each cell's text cut at its edge.
 * `faces` collects the fonts the text uses. Null for a table with no cells (the caller shows its placeholder).
 */
export const tablePrims = (item: TableLike, frame: Box, look: SceneLook, layout: TableLayoutFn): { prims: ScenePrim[]; faces: FaceId[] } | null => {
  const geo = tableGeometry(item, frame);
  if (geo.rows === 0 || geo.cols === 0) return null;
  const rows = tableRows(item);
  const header = tableHeader(item);
  const line: Paint = look.edge ?? look.placeholder.ink;
  const ink = look.paint(undefined, 'text');
  const lineWidth = look.lineWidth(1) / 2;
  const prims: ScenePrim[] = [{ kind: 'rect', ...frame, fill: look.background }];
  if (header.row) prims.push({ kind: 'rect', ...cellBox(geo, 0, 0), w: frame.w, fill: look.placeholder.fill });
  if (header.col) prims.push({ kind: 'rect', ...cellBox(geo, 0, 0), h: frame.h, fill: look.placeholder.fill });
  // Heat colours under the text; in forced colours the system's colours win and the cells stay plain.
  const heat = look.edge === undefined ? tableHeat({ rows, ...(isRecord(item.heat) ? { heat: item.heat as never } : {}) }) : null;
  const heatOf = (r: number, c: number): string | null => {
    if (heat === null) return null;
    if (heat.axis === 'row' ? r !== heat.index : c !== heat.index) return null;
    return heat.colors[heat.axis === 'row' ? c : r] ?? null;
  };
  if (heat !== null) {
    for (let r = 0; r < geo.rows; r += 1)
      for (let c = 0; c < geo.cols; c += 1) {
        const color = heatOf(r, c);
        if (color !== null) prims.push({ kind: 'rect', ...cellBox(geo, r, c), fill: color });
      }
  }
  // A cell's own colour (table/fill.ts) over the heat colour and the header tint, from the closed block palette only;
  // in forced colours the system's colours win, as for heat.
  const fillOf = (r: number, c: number): Paint | null => {
    const name = look.edge === undefined ? cellFill(rows[r]?.[c]) : null;
    return name === null ? null : look.paint(name, 'sticky');
  };
  for (let r = 0; r < geo.rows; r += 1)
    for (let c = 0; c < geo.cols; c += 1) {
      const fill = fillOf(r, c);
      if (fill !== null) prims.push({ kind: 'rect', ...cellBox(geo, r, c), fill });
    }
  const grid: [string, number, number][] = [];
  for (let c = 1; c < geo.cols; c += 1) grid.push(['M', geo.xs[c] ?? 0, frame.y], ['L', geo.xs[c] ?? 0, frame.y + frame.h]);
  for (let r = 1; r < geo.rows; r += 1) grid.push(['M', frame.x, geo.ys[r] ?? 0], ['L', frame.x + frame.w, geo.ys[r] ?? 0]);
  if (grid.length > 0) prims.push({ kind: 'path', commands: grid as never, stroke: { paint: line, width: lineWidth } });
  prims.push({ kind: 'rect', ...frame, stroke: { paint: line, width: lineWidth * 2 } });
  const faces = new Set<FaceId>();
  for (let r = 0; r < geo.rows; r += 1) {
    const row = rows[r] ?? [];
    for (let c = 0; c < geo.cols; c += 1) {
      const cell = row[c];
      const text = cellText(cell).replace(/\s*\n\s*/g, ' ');
      if (text === '') continue;
      const box = cellBox(geo, r, c);
      const room = Math.max(0, box.w - TABLE_CELL_PAD * 2);
      const size = Math.max(1, Math.min(TABLE_TEXT_SIZE, box.h * 0.6));
      const bold = (header.row && r === 0) || (header.col && c === 0);
      const laid = layout(text, { font: 'sans', size, bold, align: cellAlign(item, c, cell), maxHeight: size * 1.4 }, room);
      // One line: a long text is cut at the cell's edge, never wrapped into the row below.
      const one: TextLayout = laid.lines.length > 1 ? { ...laid, lines: laid.lines.slice(0, 1), height: laid.lineHeight } : laid;
      for (const face of one.faces) faces.add(face);
      const heatColor = heatOf(r, c);
      const fill = fillOf(r, c);
      // On a cell's colour the palette's own ink for it (the stickies' rule), else the heat colour's, else the board's.
      const paint = fill !== null ? look.inkOn(fill) : heatColor !== null ? (textOnHeat(heatColor) === 'dark' ? '#1c1b1a' : '#ffffff') : ink;
      const textPrim: SceneText = { kind: 'text', x: box.x + TABLE_CELL_PAD, y: box.y + Math.max(0, (box.h - one.height) / 2), layout: one, paint, linkPaint: look.link };
      prims.push({ kind: 'group-clip', x: box.x + 1, y: box.y, w: Math.max(0, box.w - 2), h: box.h, prims: [textPrim] });
    }
  }
  return { prims, faces: [...faces] };
};
