// The rows table's window (documentation/specs/phase-4-data-technical.md AD-D14, Show rows): which rows are drawn for a
// scroll position, which pages to ask the service for, and the caption. Only the rows in view (and a few either side)
// are ever in the DOM, so a 50,000-row dataset scrolls as smoothly as a 50-row one. Pure.

import { stripInvisible } from '../../shared/display-text.ts';
import { formatValue } from '../../shared/data/scene/format.ts';
import type { ColumnType, RowValue } from '../../shared/data/types.ts';

/** One row's height in CSS px (fixed: the window is worked out from it, never measured). */
export const ROW_HEIGHT = 32;
/** Rows drawn above and below the view. */
export const ROWS_OVERSCAN = 8;

export type RowsWindow = { first: number; last: number };

/** The rows to draw (`last` exclusive) for a scroll position and view height. */
export const rowsWindow = (input: { scrollTop: number; height: number; total: number; rowHeight?: number; overscan?: number }): RowsWindow => {
  const rowHeight = input.rowHeight ?? ROW_HEIGHT;
  const overscan = input.overscan ?? ROWS_OVERSCAN;
  const total = Math.max(0, Math.floor(input.total));
  if (total === 0) return { first: 0, last: 0 };
  const top = Math.max(0, input.scrollTop);
  const start = Math.min(total, Math.floor(top / rowHeight));
  const shown = Math.ceil(Math.max(0, input.height) / rowHeight);
  const first = Math.max(0, Math.min(start, total - 1) - overscan);
  const last = Math.min(total, start + shown + overscan);
  return { first, last: Math.max(first, last) };
};

/** Page numbers (of `pageSize` rows) the window touches and `have` does not hold, in order. */
export const pagesNeeded = (window: RowsWindow, pageSize: number, have: ReadonlySet<number>): number[] => {
  if (window.last <= window.first) return [];
  const out: number[] = [];
  for (let page = Math.floor(window.first / pageSize); page <= Math.floor((window.last - 1) / pageSize); page += 1) if (!have.has(page)) out.push(page);
  return out;
};

const count = (n: number, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return new Intl.NumberFormat('en-US').format(n);
  }
};

/** "12 rows", or with a cap that holds back rows: "Showing the first 500 of 1,204 rows." */
export const rowsCaption = (total: number, cap: number | null, locale: string): string => {
  if (cap !== null && total > cap) return `Showing the first ${count(cap, locale)} of ${count(total, locale)} rows.`;
  return `${count(total, locale)} ${total === 1 ? 'row' : 'rows'}`;
};

// ---------------------------------------------------------------- the columns a part reads, first

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const columnOfSpec = (value: unknown): string | null => (isObj(value) && typeof value.column === 'string' ? value.column : null);
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where `name` first appears in `expr` as a column: bare when it is a plain name, or quoted ("", ``, []); -1 if not. */
const placeIn = (expr: string, name: string): number => {
  let best = -1;
  const take = (at: number): void => {
    if (at >= 0 && (best < 0 || at < best)) best = at;
  };
  for (const quoted of [`"${name}"`, `\`${name}\``, `[${name}]`]) take(expr.indexOf(quoted));
  if (/^[A-Za-z_][\w]*$/.test(name)) take(expr.search(new RegExp(`(?<![\\w."\`\\[])${escapeRe(name)}(?![\\w"\`\\]])`)));
  return best;
};

/**
 * The columns of `columns` that part `partId` of `definition` (data.json, untrusted) reads, most telling first: a traced
 * cell's own column, the part's axis, series, slice or table columns, then the columns its measures name (through its
 * formulas, a few levels deep). The rows sheet shows these first.
 */
export const usedColumnsOf = (definition: unknown, partId: string, columns: readonly string[], traced: string | null = null): string[] => {
  const defs = isObj(definition) ? definition : {};
  const part = listOf(defs.parts).find((p) => isObj(p) && p.id === partId);
  if (!isObj(part)) return [];
  const formulas = new Map<string, string>();
  for (const f of listOf(defs.formulas)) if (isObj(f) && typeof f.id === 'string' && typeof f.expr === 'string') formulas.set(f.id, f.expr);
  const named: (string | null)[] = [traced, columnOfSpec(part.x), columnOfSpec(part.series), columnOfSpec(part.slice), ...listOf(part.columns).map(columnOfSpec)];
  // The measures' expressions, with the formulas they name read in too.
  const measures: unknown[] = [part.value, isObj(part.compare) ? part.compare.value : null, part.target, isObj(part.sparkline) ? part.sparkline.y : null, ...listOf(part.y).map((y) => (isObj(y) ? y.measure : null)), ...listOf(part.columns).map((c) => (isObj(c) ? c.measure : null))];
  const exprs: string[] = [];
  const seenFormulas = new Set<string>();
  const readExpr = (expr: string, depth: number): void => {
    exprs.push(expr);
    if (depth >= 4) return;
    for (const [id, inner] of formulas) if (!seenFormulas.has(id) && placeIn(expr, id) >= 0) {
      seenFormulas.add(id);
      readExpr(inner, depth + 1);
    }
  };
  for (const m of measures) {
    if (!isObj(m)) continue;
    if (typeof m.expr === 'string') readExpr(m.expr, 0);
    else if (typeof m.formula === 'string' && formulas.has(m.formula) && !seenFormulas.has(m.formula)) {
      seenFormulas.add(m.formula);
      readExpr(formulas.get(m.formula) ?? '', 1);
    }
  }
  const out: string[] = [];
  const add = (name: string | null): void => {
    if (name !== null && columns.includes(name) && !out.includes(name)) out.push(name);
  };
  for (const name of named) add(name);
  for (const expr of exprs) {
    const found = columns.map((name) => ({ name, at: placeIn(expr, name) })).filter((c) => c.at >= 0).sort((a, b) => a.at - b.at);
    for (const c of found) add(c.name);
  }
  return out;
};

/** The order to show `columns` in, as indexes: the `used` ones first (in that order), the rest as they came. */
export const columnOrder = (columns: readonly string[], used: readonly string[]): number[] => {
  const first: number[] = [];
  for (const name of used) {
    const at = columns.findIndex((c, i) => c === name && !first.includes(i));
    if (at >= 0) first.push(at);
  }
  return [...first, ...columns.map((_, i) => i).filter((i) => !first.includes(i))];
};

// ---------------------------------------------------------------- numbers as the file wrote them

/** The most decimals a column's numbers carry (float noise is not a decimal), at most 6: "10.00" and "47.5" give 2. */
export const columnDecimals = (values: readonly unknown[]): number => {
  let most = 0;
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    let d = 0;
    while (d < 6 && Math.abs(Math.round(v * 10 ** d) / 10 ** d - v) > Math.max(1e-15, Math.abs(v) * 1e-12)) d += 1;
    if (d > most) most = d;
  }
  return most;
};

/** A number with the column's decimals and no grouping, as a file has it ("1234.50"), in the reader's decimal mark. */
export const numberAsRead = (value: number, decimals: number, locale: string): string => {
  const options = { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false } as const;
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return value.toFixed(decimals);
  }
};

/**
 * The file's own words for a first-rows cell, when the service sends them: a `text` grid beside the typed `rows`, or a
 * `{ value, text }` cell. The answer is read defensively (an older service sends neither): anything else is null.
 */
export const fileTextOf = (answer: unknown, row: number, column: number): string | null => {
  if (typeof answer !== 'object' || answer === null) return null;
  const { text, rows } = answer as { text?: unknown; rows?: unknown };
  const at = (grid: unknown): unknown => (Array.isArray(grid) && Array.isArray(grid[row]) ? (grid[row] as unknown[])[column] : undefined);
  const beside = at(text);
  if (typeof beside === 'string') return beside;
  const cell = at(rows);
  if (typeof cell === 'object' && cell !== null && typeof (cell as { text?: unknown }).text === 'string') return (cell as { text: string }).text;
  return null;
};

/**
 * A first-rows cell as the file wrote it: the file's text when there is some (its invisible and bidi marks dropped),
 * else a number with its column's decimals and no grouping ("10.00"), else the value formatted for its type.
 */
export const firstRowsCell = (fileText: string | null, value: RowValue | undefined, type: ColumnType, o: { decimals: number; locale: string; timeZone: string }): string => {
  if (fileText !== null) return stripInvisible(fileText);
  if (value === undefined || value === null) return '';
  if (type === 'number' && typeof value === 'number' && Number.isFinite(value)) return numberAsRead(value, o.decimals, o.locale);
  return formatValue(value, { type }, { locale: o.locale, timeZone: o.timeZone });
};
