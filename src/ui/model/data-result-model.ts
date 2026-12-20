// A part's computed result (`PartResult.data`, from the service: untrusted) read into the scene's input
// (documentation/specs/phase-4-data-technical.md AD-D2, AD-D7). The shapes are settled by WP-D1b in
// `src/shared/data/result.ts`: a number, chart, donut or table result is the scene's own input shape, and a text
// result is parsed nodes. Because they come over the wire, this reader checks every field anyway and is the one place
// the window reads them:
//
//   number  { kind: 'number', value, format, compare?, target?, sparkline? }                    -> NumberInput
//   chart   { kind: 'chart', chart, x, series, y, y2?, stacked?, horizontal?, notes? }         -> ChartInput (chart = the part's kind)
//   donut   { kind: 'donut', slices, other?, format }                                           -> DonutInput
//   table   { kind: 'table', columns, rows: { id, cells }[], total?, dataset, editable }        -> TableInput
//   text    { kind: 'text', style, nodes }                                                      -> TextNode[] (`textNodesOf`)
//
// The part's title and summary always come from the plan. Pure. Never throws. A result of another kind than its part,
// or no result, gives null: the card then says it can't draw the part, never a blank or a 0. Numbers that are not
// finite become missing (null), never 0.

import type { RowValue, TextNode, TraceRef } from '../../shared/data/types.ts';
import { formatValue, formatX, type FormatOptions } from '../../shared/data/scene/format.ts';
import type { ChartInput, ChartSeries, DonutInput, NumberInput, SceneInput, TableColumnInput, TableInput, ValueFormat } from '../../shared/data/scene/types.ts';
import type { PlannedPart } from '../../shared/data/view-plan.ts';
import { DATA_CHART_POINTS_MAX, DATA_COLUMNS_MAX, DATA_ID_PATTERN, DATA_LABEL_MAX, DATA_TABLE_PAGE_ROWS, DATA_TEXT_MAX, DATA_URL_MAX } from '../../shared/limits.ts';

/** Series looked at before the rest are dropped (the scene draws `DATA_SERIES_MAX` and says how many it left out). */
const SERIES_READ_MAX = 64;
/** Donut slices looked at (the scene folds the ones past `DATA_DONUT_SLICES_MAX` into Other). */
const SLICES_READ_MAX = 200;
/** A table cell's text past this is cut (the scene cuts it again to fit its column). */
const CELL_TEXT_MAX = 1_000;

type Loose = Record<string, unknown>;
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown, max: number): readonly unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown, max = DATA_LABEL_MAX): string => (typeof value === 'string' ? value.slice(0, max) : '');

const COLUMN_TYPES = new Set<string>(['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno']);
const AS = new Set<string>(['number', 'money', 'percent', 'compact']);
const BUCKETS = new Set<string>(['day', 'week', 'month', 'quarter', 'year']);
const CURRENCY = /^[A-Z]{3}$/;

/** A value format; an unknown type writes as a plain number. */
export const readFormat = (raw: unknown): ValueFormat => {
  const f = isObject(raw) ? raw : {};
  const type = typeof f.type === 'string' && COLUMN_TYPES.has(f.type) ? (f.type as ValueFormat['type']) : 'number';
  const out: ValueFormat = { type };
  if (typeof f.currency === 'string' && CURRENCY.test(f.currency)) out.currency = f.currency;
  if (typeof f.unit === 'string' && f.unit.length > 0) out.unit = f.unit.slice(0, 16);
  if (typeof f.as === 'string' && AS.has(f.as)) out.as = f.as as NonNullable<ValueFormat['as']>;
  if (typeof f.bucket === 'string' && BUCKETS.has(f.bucket)) out.bucket = f.bucket as NonNullable<ValueFormat['bucket']>;
  return out;
};

const numbers = (raw: unknown, max: number): (number | null)[] => listOf(raw, max).map(finite);

const rowValue = (value: unknown): RowValue => {
  if (typeof value === 'string') return value.slice(0, CELL_TEXT_MAX);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  return null;
};

const xValue = (value: unknown): string | number | null => {
  if (typeof value === 'string') return value.slice(0, DATA_LABEL_MAX);
  return finite(value);
};

const goodWhen = (value: unknown): 'up' | 'down' => (value === 'down' ? 'down' : 'up');

const readNumber = (base: { part: string; title: string; summary: string | null }, d: Loose): NumberInput => {
  const input: NumberInput = { ...base, kind: 'number', value: finite(d.value), format: readFormat(d.format) };
  if (isObject(d.compare)) input.compare = { value: finite(d.compare.value), label: text(d.compare.label), goodWhen: goodWhen(d.compare.goodWhen) };
  if (isObject(d.target)) input.target = { value: finite(d.target.value), ...(typeof d.target.label === 'string' ? { label: text(d.target.label) } : {}) };
  if (isObject(d.sparkline)) input.sparkline = { values: numbers(d.sparkline.values, DATA_CHART_POINTS_MAX) };
  return input;
};

const axis = (raw: unknown): { label?: string; format: ValueFormat } => {
  const a = isObject(raw) ? raw : {};
  return { ...(typeof a.label === 'string' ? { label: text(a.label) } : {}), format: readFormat(a.format) };
};

const readSeries = (base: { part: string; title: string; summary: string | null }, chart: ChartInput['chart'], d: Loose): ChartInput => {
  const x = isObject(d.x) ? d.x : {};
  const xValues = listOf(x.values, DATA_CHART_POINTS_MAX).map(xValue);
  const series: ChartSeries[] = listOf(d.series, SERIES_READ_MAX)
    .filter(isObject)
    .map((s) => ({
      name: text(s.name),
      values: numbers(s.values, xValues.length),
      ...(s.as === 'bar' || s.as === 'line' ? { as: s.as } : {}),
      ...(s.axis === 'left' || s.axis === 'right' ? { axis: s.axis } : {}),
    }));
  const input: ChartInput = { ...base, kind: 'chart', chart, x: { ...axis(x), values: xValues }, series, y: axis(d.y) };
  if (d.stacked === true) input.stacked = true;
  if (d.horizontal === true) input.horizontal = true;
  if (isObject(d.y2)) input.y2 = axis(d.y2);
  return input;
};

const readDonut = (base: { part: string; title: string; summary: string | null }, d: Loose): DonutInput => ({
  ...base,
  kind: 'donut',
  slices: listOf(d.slices, SLICES_READ_MAX)
    .filter(isObject)
    .map((s) => ({ label: text(s.label), value: finite(s.value) })),
  ...(finite(d.other) !== null ? { other: finite(d.other) } : {}),
  format: readFormat(d.format),
});

const SCALES = new Set<string>(['up-good', 'down-good', 'neutral']);

const readTable = (base: { part: string; title: string; summary: string | null }, d: Loose): TableInput => {
  const columns: TableColumnInput[] = listOf(d.columns, DATA_COLUMNS_MAX)
    .filter(isObject)
    .map((c) => ({
      name: text(c.name),
      ...(typeof c.label === 'string' ? { label: text(c.label) } : {}),
      format: readFormat(c.format),
      ...(typeof c.scale === 'string' && SCALES.has(c.scale) ? { scale: c.scale as NonNullable<TableColumnInput['scale']> } : {}),
    }));
  const rows = listOf(d.rows, DATA_TABLE_PAGE_ROWS)
    .filter(isObject)
    .map((r, i) => ({ id: typeof r.id === 'string' && r.id !== '' ? r.id.slice(0, 120) : String(i), cells: listOf(r.cells, columns.length).map(rowValue) }));
  const total = finite(d.total);
  return { ...base, kind: 'table', columns, rows, ...(total !== null && Number.isInteger(total) && total >= 0 ? { total } : {}) };
};

/** The scene input for a planned part from its result's `data`, or null when there is nothing this part can draw. */
export const sceneInputOf = (part: Pick<PlannedPart, 'id' | 'kind' | 'title' | 'summary'>, data: unknown): SceneInput | null => {
  if (!isObject(data)) return null;
  const base = { part: part.id, title: part.title, summary: part.summary === '' ? null : part.summary };
  switch (part.kind) {
    case 'number':
      return data.kind === 'number' ? readNumber(base, data) : null;
    case 'line':
    case 'area':
    case 'bar':
    case 'scatter':
    case 'combo':
      return data.kind === 'chart' ? readSeries(base, part.kind, data) : null;
    case 'donut':
      return data.kind === 'donut' ? readDonut(base, data) : null;
    case 'table':
      return data.kind === 'table' ? readTable(base, data) : null;
    default:
      return null;
  }
};

/** Notes a result carries past this are dropped, and each is cut to `NOTE_MAX`. */
const NOTES_MAX = 4;
const NOTE_MAX = 400;

/** A chart result's notes: the plain sentences for caps the engine applied before the scene saw the data. */
export const resultNotes = (data: unknown): string[] =>
  isObject(data) && data.kind === 'chart'
    ? listOf(data.notes, NOTES_MAX)
        .filter((n): n is string => typeof n === 'string' && n.trim() !== '')
        .map((n) => n.slice(0, NOTE_MAX))
    : [];

/** Nodes of a text part read at most (the engine caps the text at `DATA_TEXT_MAX` characters). */
const TEXT_NODES_MAX = 2_000;
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const SLOTS = new Set<string>(['value', 'compare', 'target', 'point', 'cell']);

const readRef = (raw: unknown): TraceRef | null => {
  if (!isObject(raw) || typeof raw.part !== 'string' || !DATA_ID_PATTERN.test(raw.part) || typeof raw.slot !== 'string' || !SLOTS.has(raw.slot)) return null;
  const k = isObject(raw.key) ? raw.key : {};
  const key: TraceRef['key'] = {};
  if (typeof k.series === 'string') key.series = k.series.slice(0, 120);
  if (typeof k.x === 'string') key.x = k.x.slice(0, 120);
  else if (finite(k.x) !== null) key.x = finite(k.x) ?? 0;
  if (typeof k.row === 'string') key.row = k.row.slice(0, 120);
  if (typeof k.column === 'string') key.column = k.column.slice(0, 120);
  return { part: raw.part, slot: raw.slot as TraceRef['slot'], key };
};

/**
 * A text part's nodes, or null when the result is not a text result. Words and breaks as they are; a link only to
 * http, https or mailto (any other becomes its plain words); a value keeps its trace ref (a value without a readable
 * ref is dropped). Nothing here is markup: the card draws each node with textContent.
 */
export const textNodesOf = (data: unknown): TextNode[] | null => {
  if (!isObject(data) || data.kind !== 'text' || !Array.isArray(data.nodes)) return null;
  const out: TextNode[] = [];
  for (const raw of listOf(data.nodes, TEXT_NODES_MAX)) {
    if (!isObject(raw)) continue;
    const bold = raw.bold === true;
    const italic = raw.italic === true;
    if (raw.t === 'break') out.push({ t: 'break' });
    else if (raw.t === 'text' && typeof raw.text === 'string') out.push({ t: 'text', text: raw.text.slice(0, DATA_TEXT_MAX), bold, italic });
    else if (raw.t === 'link' && typeof raw.text === 'string') {
      const words = raw.text.slice(0, DATA_TEXT_MAX);
      const href = typeof raw.href === 'string' && raw.href.length <= DATA_URL_MAX && SAFE_LINK.test(raw.href) ? raw.href : null;
      out.push(href === null ? { t: 'text', text: words, bold, italic } : { t: 'link', text: words, href, bold, italic });
    } else if (raw.t === 'value' && typeof raw.formula === 'string') {
      const ref = readRef(raw.ref);
      if (ref === null) continue;
      out.push({ t: 'value', formula: raw.formula.slice(0, 120), value: finite(raw.value), reason: typeof raw.reason === 'string' ? raw.reason.slice(0, DATA_LABEL_MAX * 2) : null, format: readFormat(raw.format), ref, bold, italic });
    }
  }
  return out;
};

/** Rows a screen reader's table holds before the rest are only counted. */
export const FALLBACK_ROWS_MAX = 50;

export type FallbackTable = { head: string[]; rows: string[][]; more: number };

/**
 * The part's numbers as a plain table, for a screen reader (the drawing is an image to it): a chart's x values down
 * the side and one column per series, a donut's slices, a table's own rows. A headline number needs none (its value
 * is a button with its words). At most `FALLBACK_ROWS_MAX` rows; `more` counts the rest.
 */
export const fallbackTable = (input: SceneInput, opts: FormatOptions): FallbackTable | null => {
  switch (input.kind) {
    case 'chart': {
      const total = input.x.values.length;
      const rows = input.x.values.slice(0, FALLBACK_ROWS_MAX).map((x, i) => [formatX(x, input.x.format, opts), ...input.series.map((s) => formatValue(s.values[i] ?? null, s.axis === 'right' && input.y2 ? input.y2.format : input.y.format, opts))]);
      return { head: [input.x.label || 'Value', ...input.series.map((s, i) => s.name || `Series ${i + 1}`)], rows, more: Math.max(0, total - FALLBACK_ROWS_MAX) };
    }
    case 'donut': {
      const rows = input.slices.slice(0, FALLBACK_ROWS_MAX).map((s) => [s.label, formatValue(s.value, input.format, opts)]);
      if (typeof input.other === 'number') rows.push(['Other', formatValue(input.other, input.format, opts)]);
      return { head: ['Slice', 'Value'], rows, more: Math.max(0, input.slices.length - FALLBACK_ROWS_MAX) };
    }
    case 'table': {
      const rows = input.rows.slice(0, FALLBACK_ROWS_MAX).map((r) => input.columns.map((c, i) => formatValue(r.cells[i] ?? null, c.format, opts)));
      const total = input.total ?? input.rows.length;
      return { head: input.columns.map((c) => c.label || c.name), rows, more: Math.max(0, total - rows.length) };
    }
    default:
      return null;
  }
};
