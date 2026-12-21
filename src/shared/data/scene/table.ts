// The table part (documentation/specs/phase-4-data-technical.md AD-D2, AD-D14, AD-D24): one page of rows
// (`DATA_TABLE_PAGE_ROWS`), each column as wide as its widest text within 56 to 240 px, numbers right-aligned and
// written by their column's format, long text cut with an ellipsis (the full text kept), an optional colour scale per
// column (a tint behind the value, so colour is never the only way to read it) and a trace ref on every cell.
// A table wider or taller than its box keeps its own size (it scrolls inside its box, never the page); the columns
// that fit the asked width are counted for the check's `data-table-clipped`. Pure.

import { DATA_COLUMNS_MAX, DATA_LABEL_MAX, DATA_TABLE_PAGE_ROWS } from '../../limits.ts';
import type { RowValue, TraceRef } from '../types.ts';
import { cleanFormat, type Box, type PartLayout } from './charts.ts';
import { formatValue, toNumber, type FormatOptions } from './format.ts';
import { asText, ASCENT, FONT, paint, textLine } from './prims.ts';
import { cleanText, textWidth } from './text-width.ts';
import type { SceneMark, ScenePrim, SceneSlot, TableInput, TextAnchor, ValueFormat } from './types.ts';

export const TABLE = Object.freeze({ colMin: 56, colMax: 240, pad: 8, rowH: 28, headerH: 30, footerH: 24 });

const NUMERIC: ReadonlySet<string> = new Set(['number', 'money', 'percent']);

const grouped = (n: number, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return String(n);
  }
};

const cellValue = (v: unknown): RowValue => (typeof v === 'string' || typeof v === 'boolean' || v === null ? v : typeof v === 'number' ? (Number.isFinite(v) ? v : null) : null);

export function layoutTable(input: TableInput, box: Box, o: FormatOptions): PartLayout & { width: number; height: number } {
  const notes: string[] = [];
  const rawColumns = Array.isArray(input.columns) ? input.columns.filter((c) => typeof c === 'object' && c !== null) : [];
  const rawRows = Array.isArray(input.rows) ? input.rows.filter((r) => typeof r === 'object' && r !== null) : [];
  if (rawColumns.length > DATA_COLUMNS_MAX) notes.push(`Showing ${DATA_COLUMNS_MAX} of ${grouped(rawColumns.length, o.locale)} columns.`);
  if (rawRows.length > DATA_TABLE_PAGE_ROWS) notes.push(`Showing the first ${DATA_TABLE_PAGE_ROWS} rows of this page.`);
  const columns = rawColumns.slice(0, DATA_COLUMNS_MAX).map((c, i) => {
    const format: ValueFormat = cleanFormat(c.format);
    const name = cleanText(c.name, DATA_LABEL_MAX) || `Column ${i + 1}`;
    const label = cleanText(c.label ?? '', DATA_LABEL_MAX) || name;
    const scale = c.scale === 'up-good' || c.scale === 'down-good' || c.scale === 'neutral' ? c.scale : null;
    return { name, label, format, scale, numeric: NUMERIC.has(format.type) };
  });
  const rows = rawRows.slice(0, DATA_TABLE_PAGE_ROWS).map((r, i) => ({
    id: typeof r.id === 'string' && r.id !== '' ? r.id.slice(0, 120) : String(i),
    cells: columns.map((_, ci) => cellValue(Array.isArray(r.cells) ? r.cells[ci] : null)),
  }));
  const description = `Table, ${grouped(rows.length, o.locale)} ${rows.length === 1 ? 'row' : 'rows'}, ${columns.length} ${columns.length === 1 ? 'column' : 'columns'}.`;
  if (columns.length === 0) {
    return { items: [], marks: [], notes, description, state: 'empty', measures: { columns: { shown: 0, total: 0 } }, width: box.w, height: box.h };
  }

  const texts = rows.map((r) => r.cells.map((v, ci) => formatValue(v, columns[ci]?.format ?? { type: 'text' }, o)));
  const widths = columns.map((c, ci) => {
    let w = textWidth(c.label, FONT.table, 700);
    for (const row of texts) w = Math.max(w, textWidth(row[ci] ?? '', FONT.table));
    return Math.min(TABLE.colMax, Math.max(TABLE.colMin, Math.ceil(w) + TABLE.pad * 2));
  });
  // Columns narrower than the card share the spare width, text columns twice as much as number columns (per px of their
  // own width), so the table fills the card. Whole pixels, and the last column takes the rounding so the table ends exactly at the card's edge. A wider table is left alone.
  const natural = widths.reduce((sum, w) => sum + w, 0);
  const spare = box.w - natural;
  if (spare >= 1) {
    const weights = widths.map((w, ci) => w * (columns[ci]?.numeric === true ? 1 : 2));
    const weightSum = weights.reduce((sum, w) => sum + w, 0);
    let given = 0;
    widths.forEach((w, ci) => {
      const extra = ci === widths.length - 1 ? spare - given : Math.floor((spare * (weights[ci] ?? 0)) / weightSum);
      widths[ci] = w + extra;
      given += extra;
    });
  }
  const lefts: number[] = [];
  let x = 0;
  for (const w of widths) {
    lefts.push(x);
    x += w;
  }
  const contentW = x;
  const width = Math.max(box.w, contentW);
  let shown = 0;
  for (let i = 0; i < widths.length; i += 1) if ((lefts[i] ?? 0) + (widths[i] ?? 0) <= box.w + 0.01) shown += 1;
  const total = typeof input.total === 'number' && Number.isFinite(input.total) && input.total > rows.length ? Math.floor(input.total) : rows.length;
  const footer = total > rows.length;
  const height = Math.max(box.h, TABLE.headerH + Math.max(1, rows.length) * TABLE.rowH + (footer ? TABLE.footerH : 0));

  // Scale ranges per column.
  const ranges = columns.map((c, ci) => {
    if (c.scale === null) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of rows) {
      const n = toNumber(r.cells[ci]);
      if (n === null) continue;
      lo = Math.min(lo, n);
      hi = Math.max(hi, n);
    }
    return Number.isFinite(lo) && Number.isFinite(hi) ? { lo, hi } : null;
  });

  const ox = box.x;
  const oy = box.y;
  const header: ScenePrim[] = [];
  columns.forEach((c, ci) => {
    const left = ox + (lefts[ci] ?? 0);
    const w = widths[ci] ?? TABLE.colMin;
    const anchor: TextAnchor = c.numeric ? 'end' : 'start';
    const tx = c.numeric ? left + w - TABLE.pad : left + TABLE.pad;
    header.push(asText(textLine(c.label, tx, oy + (TABLE.headerH - FONT.table) / 2 + FONT.table * ASCENT, w - TABLE.pad * 2, { size: FONT.table, weight: 700, anchor, slot: 'muted' })));
  });
  header.push({ t: 'line', x1: ox, y1: oy + TABLE.headerH, x2: ox + contentW, y2: oy + TABLE.headerH, stroke: paint('axis'), width: 1 });

  const cells: ScenePrim[] = [];
  const marks: SceneMark[] = [];
  rows.forEach((r, ri) => {
    const top = oy + TABLE.headerH + ri * TABLE.rowH;
    columns.forEach((c, ci) => {
      const left = ox + (lefts[ci] ?? 0);
      const w = widths[ci] ?? TABLE.colMin;
      const ref: TraceRef = { part: input.part, slot: 'cell', key: { row: r.id, column: c.name.slice(0, 120) } };
      const range = ranges[ci] ?? null;
      const n = toNumber(r.cells[ci]);
      if (range !== null && n !== null) {
        const t = range.hi > range.lo ? (n - range.lo) / (range.hi - range.lo) : 1;
        const slot: SceneSlot = c.scale === 'up-good' ? 'up' : c.scale === 'down-good' ? 'down' : 'series-1';
        cells.push({ t: 'rect', x: left + 1, y: top + 1, w: w - 2, h: TABLE.rowH - 2, rx: 3, fill: paint(slot, Math.round((0.06 + 0.24 * Math.min(1, Math.max(0, t))) * 100) / 100) });
      }
      const text = texts[ri]?.[ci] ?? '';
      const anchor: TextAnchor = c.numeric ? 'end' : 'start';
      const tx = c.numeric ? left + w - TABLE.pad : left + TABLE.pad;
      const line = textLine(text, tx, top + (TABLE.rowH - FONT.table) / 2 + FONT.table * ASCENT, w - TABLE.pad * 2, { size: FONT.table, anchor, slot: n === null && c.numeric ? 'muted' : 'text' });
      if (line.text !== '') cells.push({ ...asText(line), ref });
      marks.push({ ref, x: left, y: top, w, h: TABLE.rowH, label: `${c.label}, row ${ri + 1}`, value: line.full });
    });
    cells.push({ t: 'line', x1: ox, y1: top + TABLE.rowH, x2: ox + contentW, y2: top + TABLE.rowH, stroke: paint('grid'), width: 1 });
  });

  const items: ScenePrim[] = [
    { t: 'group', k: 'table', children: header },
    { t: 'group', k: 'cell', children: cells },
  ];
  if (rows.length === 0) {
    items.push({ t: 'group', k: 'message', children: [asText(textLine('No rows to show.', ox + TABLE.pad, oy + TABLE.headerH + (TABLE.rowH - FONT.message) / 2 + FONT.message * ASCENT, Math.max(0, box.w - TABLE.pad * 2), { size: FONT.message, slot: 'muted' }))] });
  }
  if (footer) {
    const fy = oy + TABLE.headerH + rows.length * TABLE.rowH;
    items.push({ t: 'group', k: 'table', children: [asText(textLine(`${grouped(rows.length, o.locale)} of ${grouped(total, o.locale)} rows`, ox + TABLE.pad, fy + (TABLE.footerH - FONT.value) / 2 + FONT.value * ASCENT, Math.max(0, Math.min(width, box.w) - TABLE.pad * 2), { size: FONT.value, slot: 'muted' }))] });
  }
  return { items, marks, notes, description, state: rows.length === 0 ? 'empty' : 'ok', measures: { columns: { shown, total: columns.length, firstWidth: widths[0] ?? TABLE.colMin } }, width, height };
}
