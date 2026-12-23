// The one layout plan of a data page (documentation/specs/phase-4-data-technical.md AD-D24).
//
// `planDataView` turns a page's definition (`data.json`, as read: untrusted) and its computed results into a plan:
// the header model, the grid (columns from the width), and per part its box, the size its scene is laid out at, its
// card text, its state and the sentences the screen reader and the agent get. The window's `data-view.ts` draws this
// plan with the DOM backend and the check's `view-html.ts` draws the same plan as script-free HTML; nothing else
// decides layout, so the two cannot drift.
//
// Pure and deterministic: no DOM, no `node:` import, no colour (the palette resolves later), no HTML, no clock. The
// plan is plain JSON and bounded by the caps in limits.ts. Coordinates are CSS px from the top left of the grid area
// (the header is drawn above it and is not in these numbers).

import type { PartResult } from '../api.ts';
import { stripDisplayControls } from '../display-text.ts';
import {
  DATA_CHECK_FULL_WIDTH,
  DATA_FILTERS_MAX,
  DATA_ID_PATTERN,
  DATA_LABEL_MAX,
  DATA_PART_REF_PATTERN,
  DATA_PARTS_MAX,
  DATA_STORY_STEPS_MAX,
  DATA_SUMMARY_MAX,
  DATA_TEXT_MAX,
} from '../limits.ts';
import { loadedText, type LoadedValue } from './loaded-with.ts';
import { chartShape } from './scene/charts.ts';
import { donutShape } from './scene/donut.ts';
import { TABLE } from './scene/table.ts';
import type { ChartInput, DonutInput } from './scene/types.ts';

/** Four columns from this width up. */
export const DATA_VIEW_WIDE_MIN = 1100;
/** Two columns from this width up; below it one column (the rail, beside the chat, the phone). */
export const DATA_VIEW_MEDIUM_MIN = 700;
/** In one column, headline numbers sit two across from this width up. */
export const DATA_VIEW_PAIR_MIN = 360;
/** The width a plan is drawn at is clamped to this range; a width that is not a number draws at full width. */
export const DATA_VIEW_WIDTH_MIN = 240;
export const DATA_VIEW_WIDTH_MAX = 3840;
/** Entries of a hostile list looked at before the rest is only counted. */
const SCAN_MAX = 10_000;

/**
 * The layout constants both drawings use (`view-css.ts` generates the CSS from these). Heights are a card's outer
 * height; a card in a row is stretched to the row's tallest card, as a CSS grid row does.
 */
export const DATA_VIEW_METRICS = Object.freeze({
  wide: Object.freeze({ padding: 24, gap: 16 }),
  narrow: Object.freeze({ padding: 12, gap: 12 }),
  card: Object.freeze({ padding: 12, title: 28 }),
  number: Object.freeze({ height: 120, sparkline: 40 }),
  /**
   * A chart's card before its result is known, and its least height after. A bar chart whose names turn it to rows
   * grows to `chartShape`'s height (a row per category, up to 40), a legend of up to four lines too.
   */
  chart: Object.freeze({ wide: 320, narrow: 260 }),
  /** A donut's card before its result is known, and its least height after: grown so the legend names every slice. */
  donut: Object.freeze({ wide: 320, narrow: 280 }),
  /**
   * A table's card: the head and the scene's rows (table.ts `TABLE`). While loading it holds `rows` rows; once the
   * result is known it holds that many rows, at least `minRows` and at most `rows` (it scrolls inside past them).
   */
  table: Object.freeze({ head: TABLE.headerH, row: TABLE.rowH, footer: TABLE.footerH, rows: 12, minRows: 3 }),
  /**
   * An editable table on a finger-sized page: its cells and its header (with Add row) are `--dc-touch` tall, so the
   * plan gives it that many rows instead (still at most 8, so the card stays a card).
   */
  savedTouch: Object.freeze({ row: 45, title: 44, rows: 8 }),
  text: Object.freeze({
    /** The estimator's average advance of one character, in em, for wrapping text before it is drawn. */
    advance: 0.52,
    /** A text part's padding above and below (it has no card to fill): one --dc-s1, so a heading sits close to what follows. */
    padY: 4,
    heading: Object.freeze({ size: 22, line: 30 }),
    body: Object.freeze({ size: 14, line: 22 }),
    note: Object.freeze({ size: 13, line: 20 }),
  }),
  unknown: Object.freeze({ height: 120 }),
});

export type ViewPlanView = { kind: 'dashboard' } | { kind: 'step'; step: number } | { kind: 'part'; part: string };

export type PlanDataViewInput = {
  /** The page's folder name; part refs are `<slug>#<part>` when it fits `DATA_PART_REF_PATTERN`. */
  slug: string;
  title: string;
  /** `data.json` as read. Untrusted: every field is checked here, nothing is assumed from `DataJson`. */
  definition: unknown;
  /** The query's results; `null` while they load. */
  results: readonly PartResult[] | null;
  /** What each source's rows were loaded with (a page answer's `datasets`): the header says it when it isn't the usual. */
  datasets?: readonly { id: string; loadedWith?: readonly LoadedValue[] | null }[];
  /** CSS px of the area the page is drawn in. */
  width: number;
  /** Default the dashboard. */
  view?: ViewPlanView;
  /** BCP 47; an invalid one falls back to `en-GB`. */
  locale?: string;
  /** IANA; an invalid one falls back to UTC. */
  timeZone?: string;
  /** A finger-sized page (coarse pointer): editable tables plan with touch-sized rows. */
  touch?: boolean;
};

export type PlanPartKind = 'number' | 'line' | 'area' | 'bar' | 'scatter' | 'combo' | 'donut' | 'table' | 'text' | 'unknown';
export type PlanPartState = PartResult['state'] | 'loading' | 'unknown';
export type PlanBox = { x: number; y: number; width: number; height: number };

export type PlannedPart = {
  /** Matches `DATA_ID_PATTERN`. */
  id: string;
  /** `<slug>#<id>` (`DATA_PART_REF_PATTERN`), or null when the slug does not fit it. */
  ref: string | null;
  kind: PlanPartKind;
  /** A newer build's kind name (`/^[a-z][a-z0-9-]{0,31}$/`) on an `unknown` part, else null. */
  newerKind: string | null;
  /** Index into `ViewPlan.rows`. */
  row: number;
  /** First track and how many tracks the part covers. */
  col: number;
  span: number;
  box: PlanBox;
  /** The size the part's scene (or text) is laid out at: the card inside its padding and title row. */
  scene: { width: number; height: number };
  /** One line, cleaned, at most `DATA_LABEL_MAX`; empty on a text part. */
  title: string;
  /** At most `DATA_SUMMARY_MAX`; empty when the part has none. */
  summary: string;
  /** A text part's paragraphs, cleaned, at most `DATA_TEXT_MAX` in all; empty on other kinds. */
  text: string[];
  textStyle: 'heading' | 'body' | 'note' | null;
  sparkline: boolean;
  state: PlanPartState;
  /** What the card says instead of the drawing; null when the part draws. */
  message: string | null;
  stale: boolean;
  /** The card's "As of" text, or null. */
  asOf: string | null;
  /** The screen reader's name for the part. */
  label: string;
  /** The line the agent reads about the part (`design_read`, the check). */
  agentText: string;
};

export type ViewPlanRow = {
  /** The agent's layout row this visual row came from (parts outside the layout count as one more). */
  source: number;
  y: number;
  height: number;
  parts: string[];
};

export type ViewPlanEmpty = {
  kind: 'no-sources' | 'no-parts' | 'no-story' | 'no-step' | 'no-part';
  message: string;
};

export type ViewPlan = {
  version: 1;
  view: ViewPlanView;
  width: number;
  /**
   * The locale the plan and its drawing write numbers and dates in, as given (empty when none was): part of the
   * fingerprint, so a document drawn in another locale is another plan (QA WP-D1g round 1).
   */
  locale: string;
  /** 4, 2 or 1: the spec's column count. */
  columns: 1 | 2 | 4;
  /** The grid tracks actually used: one column pairs headline numbers on two tracks from `DATA_VIEW_PAIR_MIN`. */
  tracks: number;
  density: 'wide' | 'narrow';
  padding: number;
  gap: number;
  header: {
    title: string;
    viewName: string;
    filters: { id: string; label: string; value: string }[];
    /** The oldest of the parts' times, so the page never promises newer numbers than a card shows; a newer part says its own. */
    asOf: string | null;
    staleChip: string | null;
    story: { step: number; of: number; title: string | null; text: string } | null;
  };
  rows: ViewPlanRow[];
  parts: PlannedPart[];
  /** The grid's height, its padding included; 0 with no parts. */
  height: number;
  omitted: { parts: number; hidden: number };
  empty: ViewPlanEmpty | null;
};

// ---- reading untrusted values ----

type Loose = Record<string, unknown>;
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The first `max` code points of `text`. */
const cutPoints = (text: string, max: number): string => {
  const head = text.length > max * 2 ? text.slice(0, max * 2) : text;
  const points = Array.from(head);
  return points.length > max ? points.slice(0, max).join('') : head;
};

/** One line: whitespace runs become one space, display controls go, then it is trimmed and cut. */
const oneLine = (value: unknown, max: number): string => {
  if (typeof value !== 'string') return '';
  const flat = stripDisplayControls(cutPoints(value, max * 2).replace(/\s+/gu, ' ')).replace(/ {2,}/gu, ' ').trim();
  return cutPoints(flat, max).trim();
};

/** Paragraphs of a text part: lines cleaned one by one, empty ones dropped, at most `DATA_TEXT_MAX` in all. */
const paragraphs = (value: unknown): string[] => {
  if (typeof value !== 'string') return [];
  let left = DATA_TEXT_MAX;
  const out: string[] = [];
  for (const line of cutPoints(value, DATA_TEXT_MAX).split(/\r\n|\r|\n/u)) {
    if (left <= 0) break;
    const clean = oneLine(line, left);
    if (!clean) continue;
    out.push(clean);
    left -= Array.from(clean).length;
  }
  return out;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;
const floor2 = (value: number): number => Math.floor(value * 100) / 100;

// ---- parts ----

const CHART_KINDS = new Set<PlanPartKind>(['line', 'area', 'bar', 'scatter', 'combo']);
const KNOWN_KINDS = new Set<string>(['number', 'line', 'area', 'bar', 'scatter', 'combo', 'donut', 'table', 'text']);
const NEWER_KIND_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

const KIND_NAME: Record<PlanPartKind, string> = {
  number: 'Headline number',
  line: 'Line chart',
  area: 'Area chart',
  bar: 'Bar chart',
  scatter: 'Scatter chart',
  combo: 'Combo chart',
  donut: 'Donut chart',
  table: 'Table',
  text: 'Text',
  unknown: 'Part',
};
const KIND_NOUN: Record<PlanPartKind, string> = {
  number: 'number',
  line: 'chart',
  area: 'chart',
  bar: 'chart',
  scatter: 'chart',
  combo: 'chart',
  donut: 'chart',
  table: 'table',
  text: 'text',
  unknown: 'part',
};

const STATE_MESSAGE: Record<Exclude<PlanPartState, 'ok' | 'loading'>, string> = {
  empty: 'No data yet.',
  'no-rows': 'No rows match these filters.',
  error: 'Couldn’t draw this part.',
  'too-many': 'Too much to draw here. Ask the agent to group it.',
  gone: 'This part isn’t there any more.',
  unknown: 'This part needs a newer Design Chamber.',
};
const NO_RESULT_MESSAGE = 'This part has no result. Refresh the page.';
const RESULT_STATES = new Set<string>(['ok', 'empty', 'no-rows', 'error', 'too-many', 'gone']);

/** A part of the definition, checked: what the plan needs of it and nothing more. */
type DefPart = {
  id: string;
  kind: PlanPartKind | 'filter';
  newerKind: string | null;
  title: string;
  summary: string;
  text: string[];
  textStyle: 'heading' | 'body' | 'note' | null;
  sparkline: boolean;
};

const readPart = (raw: unknown): DefPart | null => {
  if (!isObject(raw) || typeof raw.id !== 'string' || !DATA_ID_PATTERN.test(raw.id)) return null;
  const rawKind = raw.kind;
  const kind: DefPart['kind'] = rawKind === 'filter' ? 'filter' : typeof rawKind === 'string' && KNOWN_KINDS.has(rawKind) ? (rawKind as PlanPartKind) : 'unknown';
  const newerKind = kind === 'unknown' && typeof rawKind === 'string' && NEWER_KIND_PATTERN.test(rawKind) ? rawKind : null;
  const style = raw.style === 'heading' || raw.style === 'note' ? raw.style : 'body';
  return {
    id: raw.id,
    kind,
    newerKind,
    title: kind === 'text' ? '' : oneLine(raw.title, DATA_LABEL_MAX),
    summary: kind === 'text' ? '' : oneLine(raw.summary, DATA_SUMMARY_MAX),
    text: kind === 'text' ? paragraphs(raw.text) : [],
    textStyle: kind === 'text' ? style : null,
    sparkline: kind === 'number' && isObject(raw.sparkline),
  };
};

/** A checked result. */
type ReadResult = { state: PartResult['state']; message: string | null; asOf: number | null; stale: boolean; data: unknown };

const readResults = (results: unknown): Map<string, ReadResult> | null => {
  if (!Array.isArray(results)) return null;
  const out = new Map<string, ReadResult>();
  const scan = Math.min(results.length, SCAN_MAX);
  for (let i = 0; i < scan; i += 1) {
    const raw: unknown = results[i];
    if (!isObject(raw) || typeof raw.part !== 'string' || out.has(raw.part)) continue;
    const state = typeof raw.state === 'string' && RESULT_STATES.has(raw.state) ? (raw.state as PartResult['state']) : 'error';
    const asOf = typeof raw.asOf === 'string' ? Date.parse(raw.asOf) : Number.NaN;
    const message = oneLine(raw.message, DATA_SUMMARY_MAX);
    out.set(raw.part, { state, message: message || null, asOf: Number.isFinite(asOf) ? asOf : null, stale: raw.stale === true, data: raw.data });
  }
  return out;
};

// ---- dates ----

const dateFormat = (locale: string | undefined, timeZone: string | undefined): Intl.DateTimeFormat => {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const zone = (() => {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: timeZone || 'UTC' });
      return timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  })();
  try {
    return new Intl.DateTimeFormat(locale || 'en-GB', { ...options, timeZone: zone });
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: zone });
  }
};

/** `As of <date, time>`, with the locale's no-break spaces made plain so a check in Node and the window agree. */
const asOfText = (format: Intl.DateTimeFormat, at: number): string => `As of ${format.format(at).replace(/[  ]/gu, ' ')}`;

// ---- filters ----

const chipValue = (value: unknown): string => {
  if (typeof value === 'string') return oneLine(value, DATA_LABEL_MAX) || 'All';
  if (Array.isArray(value)) {
    const items = value.filter((item): item is string => typeof item === 'string').map((item) => oneLine(item, DATA_LABEL_MAX)).filter(Boolean);
    if (items.length === 0) return 'All';
    return items.length <= 3 ? oneLine(items.join(', '), DATA_LABEL_MAX) : `${items.length} selected`;
  }
  if (isObject(value)) {
    const from = oneLine(value.from, 40);
    const to = oneLine(value.to, 40);
    if (from && to) return `${from} to ${to}`;
    if (from) return `From ${from}`;
    if (to) return `Until ${to}`;
  }
  return 'All';
};

/**
 * The header's chips: each filter at its default, or at the value its source was really loaded with, then the values
 * loaded that no filter names. A story step's own filters aren't read here: a caller puts them in as the defaults
 * (`planSaying` in step-filters.ts).
 */
const readChips = (filters: unknown, datasets: unknown, loaded: NonNullable<PlanDataViewInput['datasets']>): ViewPlan['header']['filters'] => {
  const changed = new Map<string, LoadedValue & { id: string }>(loaded.flatMap(({ id, loadedWith }) => (loadedWith ?? []).filter((one) => one.changed).map((one) => [`${id}:${one.name}`, { id, ...one }] as const)));
  const out: ViewPlan['header']['filters'] = [];
  const seen = new Set<string>();
  const list = listOf(filters);
  const scan = Math.min(list.length, SCAN_MAX);
  for (let i = 0; i < scan && out.length < DATA_FILTERS_MAX; i += 1) {
    const raw = list[i];
    if (!isObject(raw) || typeof raw.id !== 'string' || !DATA_ID_PATTERN.test(raw.id) || seen.has(raw.id)) continue;
    seen.add(raw.id);
    const asks = isObject(raw.asksSource) && typeof raw.asksSource.dataset === 'string' && typeof raw.asksSource.param === 'string' ? `${raw.asksSource.dataset}:${raw.asksSource.param}` : '';
    const now = changed.get(asks);
    changed.delete(asks);
    out.push({ id: raw.id, label: oneLine(raw.label, DATA_LABEL_MAX) || raw.id, value: now === undefined ? chipValue(raw.default) : loadedText(now.value) });
  }
  for (const [key, { id, name, value }] of [...changed].slice(0, DATA_FILTERS_MAX)) {
    const title = oneLine(listOf(datasets).find((one): one is Loose => isObject(one) && one.id === id)?.title, DATA_LABEL_MAX) || id;
    out.push({ id: key, label: `${title}, ${name}`, value: loadedText(value) });
  }
  return out;
};

// ---- sizes ----

const textLines = (text: readonly string[], width: number, size: number): number => {
  const perLine = Math.max(1, Math.floor(width / (size * DATA_VIEW_METRICS.text.advance)));
  let lines = 0;
  for (const paragraph of text) lines += Math.max(1, Math.ceil(Array.from(paragraph).length / perLine));
  return Math.max(1, lines);
};

/** The width a titled part's scene is laid out at in a box `width` wide (the card inside its padding). */
const sceneWidthOf = (width: number): number => Math.max(0, floor2(width - DATA_VIEW_METRICS.card.padding * 2));

/** The rows a table result holds (one page), and whether its scene draws the "N of M rows" line under them. */
const tableRowsOf = (data: unknown): { rows: number; footer: boolean } => {
  if (!isObject(data) || data.kind !== 'table' || !Array.isArray(data.rows)) return { rows: 0, footer: false };
  const rows = data.rows.length;
  const total = typeof data.total === 'number' && Number.isFinite(data.total) ? data.total : rows;
  return { rows, footer: total > rows };
};

/**
 * A part's own card height at a box width, before the row stretches it. `result` is undefined while results load;
 * loading and error keep the shape they had. Once a result is known, a chart is as tall as `chartShape` says its
 * drawing needs (never under its usual height) and a table as tall as its rows.
 */
const naturalHeight = (part: DefPart, kind: PlanPartKind, width: number, narrow: boolean, result: ReadResult | null | undefined, format: { locale?: string; timeZone?: string }, touch: boolean): number => {
  const { card } = DATA_VIEW_METRICS;
  switch (kind) {
    case 'number':
      return DATA_VIEW_METRICS.number.height + (part.sparkline ? DATA_VIEW_METRICS.number.sparkline : 0);
    case 'donut': {
      const base = narrow ? DATA_VIEW_METRICS.donut.narrow : DATA_VIEW_METRICS.donut.wide;
      const data = result?.state === 'ok' ? result.data : null;
      if (!isObject(data) || data.kind !== 'donut') return base;
      // Checked field by field inside donutShape, as layoutPart does: the legend names every slice, so the card grows.
      const need = donutShape(data as unknown as DonutInput, sceneWidthOf(width), format).minHeight;
      return Math.max(base, card.padding * 2 + card.title + Math.ceil(need));
    }
    case 'table': {
      const { table, savedTouch } = DATA_VIEW_METRICS;
      if (result === undefined) return card.padding * 2 + card.title + table.head + table.rows * table.row;
      const data = result?.state === 'ok' ? result.data : null;
      const saved = touch && isObject(data) && data.editable === true;
      const rowH = saved ? savedTouch.row : table.row;
      const titleH = saved ? savedTouch.title : card.title;
      const most = saved ? savedTouch.rows : table.rows;
      const got = tableRowsOf(data);
      const rows = Math.min(most, Math.max(table.minRows, got.rows));
      // The "N of M rows" line is drawn under the last row: room for it when every row is shown.
      const footer = got.footer && got.rows <= most ? table.footer : 0;
      return card.padding * 2 + titleH + table.head + rows * rowH + footer;
    }
    case 'text': {
      const style = DATA_VIEW_METRICS.text[part.textStyle ?? 'body'];
      return DATA_VIEW_METRICS.text.padY * 2 + textLines(part.text, Math.max(1, width - card.padding * 2), style.size) * style.line;
    }
    case 'unknown':
      return DATA_VIEW_METRICS.unknown.height;
    default: {
      if (!CHART_KINDS.has(kind)) return DATA_VIEW_METRICS.unknown.height;
      const base = narrow ? DATA_VIEW_METRICS.chart.narrow : DATA_VIEW_METRICS.chart.wide;
      const data = result?.state === 'ok' ? result.data : null;
      if (!isObject(data) || data.kind !== 'chart') return base;
      // Checked field by field inside chartShape, as layoutPart does: the same answer the drawing gets.
      const need = chartShape(data as unknown as ChartInput, sceneWidthOf(width), format).minHeight;
      return Math.max(base, card.padding * 2 + card.title + Math.ceil(need));
    }
  }
};

// ---- the plan ----

const clampWidth = (width: unknown): number => {
  if (typeof width !== 'number' || Number.isNaN(width)) return DATA_CHECK_FULL_WIDTH;
  return Math.min(DATA_VIEW_WIDTH_MAX, Math.max(DATA_VIEW_WIDTH_MIN, width));
};

const readView = (view: unknown): ViewPlanView => {
  if (isObject(view) && view.kind === 'step' && typeof view.step === 'number' && Number.isInteger(view.step)) return { kind: 'step', step: view.step };
  if (isObject(view) && view.kind === 'part' && typeof view.part === 'string') return { kind: 'part', part: oneLine(view.part, 48) };
  return { kind: 'dashboard' };
};

/** One part waiting to be placed: which agent row it came from and the span it asks for. */
type Slot = { part: DefPart; source: number; span: number | null };

/** The agent's span rounded and clamped to 1 to 4; not a finite number: null (the default applies). */
const readSpan = (span: unknown): number | null => (typeof span === 'number' && Number.isFinite(span) ? Math.min(4, Math.max(1, Math.round(span))) : null);

/** The parts in layout order: the agent's rows first, then the parts the layout left out, in their own order. */
const layoutSlots = (layout: unknown, parts: ReadonlyMap<string, DefPart>): Slot[] => {
  const slots: Slot[] = [];
  const placed = new Set<string>();
  const rows = isObject(layout) ? listOf(layout.rows) : [];
  const rowScan = Math.min(rows.length, DATA_PARTS_MAX);
  let source = 0;
  for (let r = 0; r < rowScan; r += 1) {
    const row = rows[r];
    const entries = isObject(row) ? listOf(row.parts) : [];
    let any = false;
    for (let i = 0; i < Math.min(entries.length, DATA_PARTS_MAX); i += 1) {
      const entry = entries[i];
      if (!isObject(entry) || typeof entry.part !== 'string' || placed.has(entry.part)) continue;
      const part = parts.get(entry.part);
      if (!part) continue;
      placed.add(part.id);
      slots.push({ part, source, span: readSpan(entry.span) });
      any = true;
    }
    if (any) source += 1;
  }
  for (const part of parts.values()) if (!placed.has(part.id)) slots.push({ part, source, span: null });
  return slots;
};

/** The locale the data window plans with: the host's when it names one, else en-US. The check uses the same rule. */
export const dataWindowLocale = (hostLocale: unknown): string => (typeof hostLocale === 'string' && hostLocale !== '' ? hostLocale : 'en-US');

/** Why a page can't be saved as a snapshot, picture or PDF while its dashboard is empty (the service's refusal and the Export menu's top line). */
export const NOTHING_LAID_OUT_SENTENCE = 'Nothing is laid out on this page yet, so there is no snapshot, picture or PDF to save.';

/** Whether the page's dashboard has nothing on it: `planDataView`'s own `empty`, so no visible part other than a filter. */
export const dashboardIsEmpty = (definition: unknown): boolean => planDataView({ slug: '', title: '', definition, results: null, width: DATA_CHECK_FULL_WIDTH, view: { kind: 'dashboard' } }).empty !== null;

export const planDataView = (input: PlanDataViewInput): ViewPlan => {
  const width = clampWidth(input.width);
  const columns: 1 | 2 | 4 = width >= DATA_VIEW_WIDE_MIN ? 4 : width >= DATA_VIEW_MEDIUM_MIN ? 2 : 1;
  const narrow = columns === 1;
  const tracks = columns === 1 ? (width >= DATA_VIEW_PAIR_MIN ? 2 : 1) : columns;
  const { padding, gap } = narrow ? DATA_VIEW_METRICS.narrow : DATA_VIEW_METRICS.wide;
  const view = readView(input.view);
  const definition: Loose = isObject(input.definition) ? input.definition : {};
  const slug = typeof input.slug === 'string' ? input.slug : '';
  const format = dateFormat(input.locale, input.timeZone);

  // Parts: valid ids once each, up to the cap; filter parts go to the header, hidden ones are counted.
  const rawParts = listOf(definition.parts);
  const parts = new Map<string, DefPart>();
  let omitted = 0;
  let hidden = 0;
  let accepted = 0;
  for (let i = 0; i < rawParts.length; i += 1) {
    if (i >= SCAN_MAX || accepted >= DATA_PARTS_MAX) {
      omitted += rawParts.length - i;
      break;
    }
    const raw = rawParts[i];
    const part = readPart(raw);
    if (!part || parts.has(part.id)) {
      omitted += 1;
      continue;
    }
    accepted += 1;
    if (isObject(raw) && raw.hidden === true) {
      hidden += 1;
      continue;
    }
    if (part.kind !== 'filter') parts.set(part.id, part);
  }
  const results = readResults(input.results);
  const hasSources = listOf(definition.datasets).length > 0;

  // What this view shows, and its header.
  let slots: Slot[] = [];
  let empty: ViewPlanEmpty | null = null;
  let viewName = 'Dashboard';
  let story: ViewPlan['header']['story'] = null;
  if (view.kind === 'dashboard') {
    slots = layoutSlots(definition.layout, parts);
    if (slots.length === 0) {
      empty = hasSources ? { kind: 'no-parts', message: 'The agent hasn’t laid out this page yet.' } : { kind: 'no-sources', message: 'No data yet. Drop a CSV, TSV or JSON file here, or ask the agent to connect a source.' };
    }
  } else if (view.kind === 'step') {
    const steps = listOf(definition.story).slice(0, DATA_STORY_STEPS_MAX).filter(isObject);
    const step = steps[view.step - 1];
    if (steps.length === 0) empty = { kind: 'no-story', message: 'No story yet. Ask the agent to write one.' };
    else if (!step) empty = { kind: 'no-step', message: 'That step isn’t in the story.' };
    else {
      viewName = `Story, step ${view.step} of ${steps.length}`;
      story = { step: view.step, of: steps.length, title: oneLine(step.title, DATA_LABEL_MAX) || null, text: paragraphs(step.text).join('\n') };
      const ids = listOf(step.parts).filter((id): id is string => typeof id === 'string');
      const shown = [...new Set(ids)].map((id) => parts.get(id)).filter((part): part is DefPart => part !== undefined).slice(0, 2);
      const span = narrow ? null : Math.max(1, Math.floor(tracks / Math.max(1, shown.length)));
      slots = shown.map((part) => ({ part, source: 0, span }));
    }
  } else {
    const part = parts.get(view.part);
    if (!part) empty = { kind: 'no-part', message: 'That part isn’t on this page.' };
    else {
      viewName = part.title || KIND_NAME[part.kind === 'filter' ? 'unknown' : part.kind];
      slots = [{ part, source: 0, span: tracks }];
    }
  }

  // Spans and rows: wide keeps the agent's rows and clamps spans; one column puts every part on its own row except
  // headline numbers, which pair on two tracks.
  const trackWidth = (width - padding * 2 - gap * (tracks - 1)) / tracks;
  type Placed = { slot: Slot; kind: PlanPartKind; col: number; span: number; row: number; width: number; natural: number };
  const placed: Placed[] = [];
  const rowSources: number[] = [];
  let col = 0;
  let lastSource = -1;
  for (const slot of slots) {
    const kind: PlanPartKind = slot.part.kind === 'filter' ? 'unknown' : slot.part.kind;
    const fallback = kind === 'number' ? 1 : narrow ? tracks : 2;
    const span = narrow && view.kind !== 'part' ? fallback : Math.min(tracks, Math.max(1, slot.span ?? fallback));
    const newRow = rowSources.length === 0 || col + span > tracks || (!narrow && slot.source !== lastSource);
    if (newRow) {
      rowSources.push(slot.source);
      col = 0;
    }
    lastSource = slot.source;
    const boxWidth = floor2(trackWidth * span + gap * (span - 1));
    const result = results === null ? undefined : (results.get(slot.part.id) ?? null);
    placed.push({ slot, kind, col, span, row: rowSources.length - 1, width: boxWidth, natural: naturalHeight(slot.part, kind, boxWidth, narrow, result, { locale: input.locale, timeZone: input.timeZone }, input.touch === true) });
    col += span;
  }

  const rows: ViewPlanRow[] = [];
  let y = padding;
  for (let r = 0; r < rowSources.length; r += 1) {
    const inRow = placed.filter((entry) => entry.row === r);
    const height = Math.max(...inRow.map((entry) => entry.natural));
    rows.push({ source: rowSources[r] ?? 0, y: round2(y), height, parts: inRow.map((entry) => entry.slot.part.id) });
    y += height + gap;
  }
  const height = rows.length === 0 ? 0 : round2(y - gap + padding);

  // Cards.
  const { card } = DATA_VIEW_METRICS;
  let oldest: number | null = null;
  let anyStale = false;
  const planned: PlannedPart[] = placed.map((entry) => {
    const { part } = entry.slot;
    const row = rows[entry.row];
    const result = results?.get(part.id);
    let state: PlanPartState;
    let message: string | null;
    if (entry.kind === 'unknown') {
      state = 'unknown';
      message = STATE_MESSAGE.unknown;
    } else if (results === null) {
      state = 'loading';
      message = null;
    } else if (!result) {
      state = 'error';
      message = NO_RESULT_MESSAGE;
    } else {
      state = result.state;
      message = state === 'ok' ? null : (result.message ?? STATE_MESSAGE[result.state === 'ok' ? 'error' : result.state]);
    }
    const stale = result?.stale === true;
    const at = result?.asOf ?? null;
    if (at !== null && (oldest === null || at < oldest)) oldest = at;
    if (stale) anyStale = true;
    const boxHeight = row?.height ?? entry.natural;
    const titled = entry.kind !== 'text';
    const title = titled ? part.title || `Untitled ${KIND_NOUN[entry.kind]}` : '';
    const name = title || oneLine(part.text[0] ?? '', 60) || KIND_NAME[entry.kind];
    const summaryTail = part.summary ? ` ${part.summary}` : '';
    const label =
      state === 'loading' ? `${name}, loading.` : state === 'ok' ? `${name}, ${KIND_NAME[entry.kind].toLowerCase()}.${summaryTail}` : `${name}. ${message ?? ''}`.trim();
    const agentText =
      entry.kind === 'unknown'
        ? part.newerKind
          ? `Part "${title}" of kind ${part.newerKind}, which this build can’t draw.`
          : `Part "${title}" of a kind this build can’t draw.`
        : [`${KIND_NAME[entry.kind]} "${name}"${stale ? ' (stale)' : ''}${state === 'loading' ? ', loading' : ''}.`, state === 'ok' || state === 'loading' ? '' : (message ?? ''), part.summary]
            .filter(Boolean)
            .join(' ');
    const ref = `${slug}#${part.id}`;
    return {
      id: part.id,
      ref: DATA_PART_REF_PATTERN.test(ref) ? ref : null,
      kind: entry.kind,
      newerKind: part.newerKind,
      row: entry.row,
      col: entry.col,
      span: entry.span,
      box: { x: round2(padding + entry.col * (trackWidth + gap)), y: row?.y ?? 0, width: entry.width, height: boxHeight },
      scene: {
        width: sceneWidthOf(entry.width),
        height: Math.max(0, floor2(boxHeight - (entry.kind === 'text' ? DATA_VIEW_METRICS.text.padY : card.padding) * 2 - (titled ? card.title : 0))),
      },
      title,
      summary: part.summary,
      text: part.text,
      textStyle: part.textStyle,
      sparkline: part.sparkline,
      state,
      message,
      stale,
      asOf: at === null ? null : asOfText(format, at),
      label,
      agentText,
    };
  });

  return {
    version: 1,
    view,
    width,
    locale: input.locale ?? '',
    columns,
    tracks,
    density: narrow ? 'narrow' : 'wide',
    padding,
    gap,
    header: {
      title: oneLine(input.title, DATA_LABEL_MAX) || 'Untitled data page',
      viewName,
      filters: readChips(definition.filters, definition.datasets, input.datasets ?? []),
      asOf: oldest === null ? null : asOfText(format, oldest),
      staleChip: anyStale ? 'Stale' : null,
      story,
    },
    rows,
    parts: planned,
    height,
    omitted: { parts: omitted, hidden },
    empty,
  };
};

// ---- equality ----

/** JSON with every object's keys sorted, so two plans compare by value, not by key order. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

/** True when two plans would draw the same: the plan-equality test of AD-D24 (window and check from one input). */
export const planEquals = (a: ViewPlan, b: ViewPlan): boolean => canonical(a) === canonical(b);

/** 16 hex characters from the canonical plan (two FNV-1a lanes): a memo key, not a security hash. */
export const planFingerprint = (plan: ViewPlan): string => {
  const text = canonical(plan);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
};
