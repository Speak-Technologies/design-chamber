// Cartesian charts for the data scene (documentation/specs/phase-4-data-technical.md AD-D2): line, area, bar
// (vertical, horizontal, grouped, stacked), scatter, combo (bars and lines, a second axis) and the sparkline. Pure.
//
// Rules:
// - caps first: at most `DATA_SERIES_MAX` series and `DATA_CHART_POINTS_MAX` points (x values times series), each
//   cut said in a plain sentence in `notes`;
// - a missing value (null, NaN, Infinity) is a gap, never 0; values are clamped to ±1e300 so no span overflows;
// - the y axis has nice ticks, about one per 36 px; bars and areas start at 0;
// - every bar keeps its category's name (owner ruling: a bar you can't name can't be told apart). Labels are cut with
//   an ellipsis to their own slot while each keeps `CATEGORY_MIN_CHARS`; else a bar chart turns to horizontal bars,
//   one row of at least `BAR_ROW_MIN` px per category with its label on the left. `chartShape` makes that choice from
//   the width alone and says how tall the drawing needs to be, so the plan (view-plan.ts) sizes the card with the
//   same answer: up to `BAR_ROWS_MAX` rows. Past that, or in a fixed-size picture too short for its rows, every Nth
//   label is kept and a line under the chart says so ("Every 2nd label shown");
// - a bar and line chart keeps its band axis (its line reads left to right); when its names don't fit it keeps every
//   Nth, N the smallest step at which each kept label, cut to N slots less the gap, keeps `CATEGORY_MIN_CHARS`
//   (`thinBandLabels`: the real slot width and the labels as cut, never the longest full name), with the same line
//   under the chart saying the true step. Every full name stays in the bar's mark (tooltip, focus, screen reader);
// - every cut category label (a combo's, upright bars', rows') goes through `fitLabelSet` with the rest of its chart:
//   what they all share is dropped first ("Cust… 3…" for "Customer 3 with a longer name"), and no two drawn labels
//   read the same unless their names are the same. An axis that thins keeps the smallest step whose labels read apart
//   (and `chartShape` judges by the same cut, so the plan's card agrees);
// - other x labels are thinned (every k-th) so none overlap; the end ones move inward at the edge instead of being
//   cut, a middle one that would touch them is dropped; the first never reaches left of the plot, so it clears the
//   lowest y label in the corner; labels cut under 4 characters mark the axis unreadable;
// - a day or a longer period is not cut: where the full ones don't fit under the bars, days and weeks of one year drop the year, and
//   dates that still don't fit turn the bars or thin the axis;
// - a value axis's labels never repeat (`tickLabels`: more decimals, or plain numbers, when 1K would); labels with a
//   power of ten (5×10¹⁹) stand further from the plot, so the exponent clears the grid line;
// - areas that can overlap are filled lightly and every area's top edge is drawn over all the fills;
// - every bar, point and dot has a trace ref and a mark; every coordinate stays inside the chart's box.

import { DATA_CHART_POINTS_MAX, DATA_LABEL_MAX, DATA_SERIES_MAX } from '../../limits.ts';
import { clustersOf } from '../../board/fonts/layout.ts';
import type { TraceRef } from '../types.ts';
import { datesWithoutYear, formatValue, formatX, safeLocale, safeTimeZone, tickLabels, type FormatOptions } from './format.ts';
import { seriesSlot } from './palette.ts';
import { asText, ASCENT, CHART_LEGEND_LINES_MAX, FONT, layoutLegend, LEGEND_LINE_H, LINE, messageGroup, paint, READABLE_CHARS, textLine, type LegendEntry } from './prims.ts';
import { bandScale, linearScale, type LinearScale } from './scale.ts';
import { calendarTicks, clampValue, niceTicks, TICKS_MAX } from './ticks.ts';
import { cleanText, ELLIPSIS, FIT_SLACK, fitLabelSet, fitText, keptChars, textWidth, type FittedText, type LabelSetFit, type SetLabel } from './text-width.ts';
import type { ChartInput, ChartKind, PathCommand, SceneGroup, SceneMark, SceneMeasures, ScenePrim, SceneSlot, SceneText, ValueFormat } from './types.ts';

export type Box = { x: number; y: number; w: number; h: number };
export type PartLayout = { items: ScenePrim[]; marks: SceneMark[]; notes: string[]; description: string; state: 'ok' | 'empty'; measures: Partial<SceneMeasures> };

/** The least height a plot is drawn at. */
const PLOT_MIN_H = 12;
/** The plot height the plan grows a card for: a legend of several lines never squeezes a vertical plot under this. */
const PLOT_READABLE_H = 96;
/** A category label cut to its bar's slot keeps at least this many characters (or is whole), else the bars turn. */
export const CATEGORY_MIN_CHARS = 6;
/** A horizontal bar chart's row (one category) is at least this tall, in CSS px. */
export const BAR_ROW_MIN = 18;
/** The card grows to fit this many rows; past them every Nth label is kept and the chart says so under it. */
export const BAR_ROWS_MAX = 40;
/** The least room between two x labels, and between a label and its slot's edge. */
export const LABEL_GAP = 8;
/** The x tick labels' band under the plot. */
const TICK_H = Math.ceil(FONT.tick * LINE) + 6;
/** The line under the chart that says which category labels are shown. */
const NOTE_H = Math.ceil(FONT.tick * LINE) + 4;
/** Between a y tick label and the plot; wider when a label has a power of ten, so its exponent clears the grid line. */
const Y_LABEL_GAP = 6;
const Y_POWER_GAP = 10;
const POWER = /[⁰¹²³⁴⁵⁶⁷⁸⁹]/u;

type Series = { name: string; values: (number | null)[]; as: 'bar' | 'line'; axis: 'left' | 'right'; slot: SceneSlot };
type Chart = {
  part: string;
  chart: ChartKind;
  stacked: boolean;
  horizontal: boolean;
  xFormat: ValueFormat;
  xValues: (string | number | null)[];
  series: Series[];
  yLabel: string;
  yFormat: ValueFormat;
  y2Label: string;
  y2Format: ValueFormat;
  notes: string[];
};

const KINDS: readonly ChartKind[] = ['line', 'area', 'bar', 'scatter', 'combo', 'sparkline'];
const COLUMN_TYPES = ['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno'];

/** A format from a result, every field checked; anything unknown is a plain number. */
export const cleanFormat = (format: unknown): ValueFormat => {
  if (typeof format !== 'object' || format === null) return { type: 'number' };
  const f = format as Record<string, unknown>;
  const type = typeof f.type === 'string' && COLUMN_TYPES.includes(f.type) ? (f.type as ValueFormat['type']) : 'number';
  const out: ValueFormat = { type };
  if (typeof f.currency === 'string') out.currency = f.currency.slice(0, 8);
  if (typeof f.unit === 'string') out.unit = f.unit.slice(0, 24);
  if (f.as === 'number' || f.as === 'money' || f.as === 'percent' || f.as === 'compact') out.as = f.as;
  if (f.bucket === 'day' || f.bucket === 'week' || f.bucket === 'month' || f.bucket === 'quarter' || f.bucket === 'year') out.bucket = f.bucket;
  return out;
};

/** A value for drawing: finite and clamped, else null (a gap). */
const cleanValue = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? clampValue(v) : null);

const grouped = (n: number, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return String(n);
  }
};

/** The input checked and capped: series, points and text, each cut said once in `notes`. */
const cleanChart = (input: ChartInput, locale: string): Chart => {
  const notes: string[] = [];
  const chart = KINDS.includes(input.chart) ? input.chart : 'bar';
  const rawSeries = Array.isArray(input.series) ? input.series.filter((s) => typeof s === 'object' && s !== null) : [];
  if (rawSeries.length > DATA_SERIES_MAX) notes.push(`Showing ${DATA_SERIES_MAX} of ${grouped(rawSeries.length, locale)} series. Ask the agent to group the rest.`);
  const kept = rawSeries.slice(0, DATA_SERIES_MAX);
  const rawX = input.x !== null && typeof input.x === 'object' && Array.isArray(input.x.values) ? input.x.values : [];
  const longest = Math.max(rawX.length, ...kept.map((s) => (Array.isArray(s.values) ? s.values.length : 0)));
  const perSeries = Math.max(1, Math.floor(DATA_CHART_POINTS_MAX / Math.max(1, kept.length)));
  const count = Math.min(longest, perSeries);
  if (longest > perSeries) notes.push(`Showing the first ${grouped(count, locale)} of ${grouped(longest, locale)} points. Ask the agent to group them.`);
  const xValues: (string | number | null)[] = [];
  for (let i = 0; i < count; i += 1) {
    const v = rawX[i];
    xValues.push(typeof v === 'string' ? cleanText(v, DATA_LABEL_MAX) : typeof v === 'number' && Number.isFinite(v) ? v : null);
  }
  const series: Series[] = kept.map((s, index) => {
    const values: (number | null)[] = [];
    const raw = Array.isArray(s.values) ? s.values : [];
    for (let i = 0; i < count; i += 1) values.push(cleanValue(raw[i]));
    const name = cleanText(s.name, DATA_LABEL_MAX) || `Series ${index + 1}`;
    const as: 'bar' | 'line' = chart === 'combo' ? (s.as === 'line' ? 'line' : 'bar') : chart === 'bar' ? 'bar' : 'line';
    const axis: 'left' | 'right' = chart === 'combo' && s.axis === 'right' ? 'right' : 'left';
    return { name, values, as, axis, slot: seriesSlot(index) };
  });
  const y = input.y !== null && typeof input.y === 'object' ? input.y : { format: { type: 'number' as const } };
  const y2 = input.y2 !== null && typeof input.y2 === 'object' ? input.y2 : null;
  return {
    part: input.part,
    chart,
    stacked: input.stacked === true && (chart === 'bar' || chart === 'area' || chart === 'combo'),
    horizontal: input.horizontal === true && chart === 'bar',
    xFormat: cleanFormat(input.x?.format),
    xValues,
    series,
    yLabel: cleanText(y.label ?? '', DATA_LABEL_MAX),
    yFormat: cleanFormat(y.format),
    y2Label: cleanText(y2?.label ?? '', DATA_LABEL_MAX),
    y2Format: cleanFormat(y2?.format ?? y.format),
    notes,
  };
};

const xKey = (v: string | number | null): string | number | undefined => (v === null ? undefined : typeof v === 'string' ? v.slice(0, 120) : v);

const refOf = (part: string, series: Series, x: string | number | null, many: boolean): TraceRef => {
  const key: TraceRef['key'] = {};
  if (many) key.series = series.name.slice(0, 120);
  const k = xKey(x);
  if (k !== undefined) key.x = k;
  return { part, slot: 'point', key };
};

const clampTo = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, Math.min(lo, hi)), Math.max(lo, hi));

/** Whether a series is drawn stacked. */
const stacks = (c: Chart, s: Series): boolean => c.stacked && (c.chart !== 'combo' || s.as === 'bar');

/** The value range of one axis, stacked sums included. */
const axisRange = (c: Chart, axis: 'left' | 'right'): { lo: number; hi: number; any: boolean } => {
  let lo = Infinity;
  let hi = -Infinity;
  const on = c.series.filter((s) => s.axis === axis);
  for (let i = 0; i < c.xValues.length; i += 1) {
    let pos = 0;
    let neg = 0;
    for (const s of on) {
      const v = s.values[i];
      if (v === null || v === undefined) continue;
      if (stacks(c, s)) {
        if (v >= 0) pos = clampValue(pos + v);
        else neg = clampValue(neg + v);
        lo = Math.min(lo, neg);
        hi = Math.max(hi, pos);
      } else {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  }
  const any = Number.isFinite(lo) && Number.isFinite(hi);
  const fromZero = c.chart === 'bar' || c.chart === 'area' || (c.chart === 'combo' && on.some((s) => s.as === 'bar'));
  if (any && fromZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  return any ? { lo, hi, any } : { lo: 0, hi: 1, any };
};

type XAxis =
  | { mode: 'band'; count: number; pos: (i: number) => number; step: number; band: number }
  | { mode: 'linear' | 'time'; scale: LinearScale; pos: (i: number) => number };

const isNumeric = (values: readonly (string | number | null)[]): boolean => values.some((v) => typeof v === 'number') && values.every((v) => v === null || typeof v === 'number');

const xModeOf = (c: Chart): 'band' | 'linear' | 'time' => {
  if (c.chart === 'scatter') return c.xFormat.type === 'date' || c.xFormat.type === 'datetime' ? 'time' : 'linear';
  if ((c.chart === 'line' || c.chart === 'area') && isNumeric(c.xValues)) {
    if (c.xFormat.type === 'date' || c.xFormat.type === 'datetime') return 'time';
    if (c.xFormat.type === 'number' || c.xFormat.type === 'money' || c.xFormat.type === 'percent') return 'linear';
  }
  return 'band';
};

const DAY_MS = 86_400_000;
/** An x value as a number on a linear or time axis: datetimes become day numbers. */
const xNumber = (c: Chart, v: string | number | null): number | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return c.xFormat.type === 'datetime' ? v / DAY_MS : v;
};

type Tick = { at: number; label: string };

/**
 * Tick labels along a horizontal axis, kept inside `[left, right]`, none overlapping. `all`: every tick keeps a label,
 * cut to its own slot (`spacing` less the gap). Otherwise every k-th (`every`), so whole labels fit side by side. The
 * first and last drawn labels move inward at an edge instead of being cut, and a middle label that would then touch
 * one of them is dropped instead.
 */
const xLabels = (ticks: readonly Tick[], spacing: number, left: number, right: number, baseline: number, all = false, cutRoom = Infinity): { group: SceneGroup; unreadable: boolean; every: number } => {
  const size = FONT.tick;
  const natural = Math.max(0, ...ticks.map((t) => Math.min(160, textWidth(t.label, size))));
  const every = all ? 1 : spacing > 0 ? Math.max(1, Math.ceil((natural + LABEL_GAP) / spacing)) : 1;
  const room = Math.max(0, Math.min(right - left, every * spacing - LABEL_GAP, cutRoom));
  const place = (t: Tick, maxW: number, fitted?: FittedText) => {
    const line = textLine(t.label, t.at, baseline, maxW, { size, anchor: 'middle', slot: 'muted', fitted });
    return { ...line, x: clampTo(t.at, left + line.w / 2, right - line.w / 2) };
  };
  const picked = ticks.filter((_, i) => i % every === 0);
  // The labels cut as a set, so they read apart (each fits its room, so none is cut again below).
  const cuts = categoryCuts(picked.map((t) => ({ text: t.label, room })), ticks.map((t) => t.label)).fitted;
  const lines = picked.map((t, k) => place(t, room, cuts[k]));
  const firstLine = lines[0];
  let lastLine = lines.length > 1 ? lines[lines.length - 1] : undefined;
  const lastTick = picked[picked.length - 1];
  // The first and last alone in too little room: the last is cut to what the first leaves, at the right edge.
  if (firstLine !== undefined && lastLine !== undefined && lastTick !== undefined && lastLine.x - lastLine.w / 2 < firstLine.x + firstLine.w / 2 + LABEL_GAP / 2) {
    const cut = place(lastTick, Math.max(0, right - (firstLine.x + firstLine.w / 2) - LABEL_GAP / 2));
    lastLine = { ...cut, x: right - cut.w / 2 };
  }
  const drawn: (SceneText & { kept: number })[] = firstLine === undefined ? [] : [firstLine];
  for (let i = 1; i < lines.length - 1; i += 1) {
    const line = lines[i];
    const before = drawn[drawn.length - 1];
    if (line === undefined || before === undefined) continue;
    if (line.x - line.w / 2 < before.x + before.w / 2 + LABEL_GAP / 2) continue;
    if (lastLine !== undefined && line.x + line.w / 2 + LABEL_GAP / 2 > lastLine.x - lastLine.w / 2) continue;
    drawn.push(line);
  }
  if (lastLine !== undefined) drawn.push(lastLine);
  const children: ScenePrim[] = [];
  let unreadable = false;
  // The last label cut again to what the first leaves could read like another: then it is left out, as a middle one is.
  const names = new Map<string, string>();
  for (const line of drawn) {
    if (line.text !== '' && (names.get(line.text) ?? line.full) !== line.full) continue;
    if (line.cut && line.kept < READABLE_CHARS) unreadable = true;
    if (line.text === '') continue;
    names.set(line.text, line.full);
    children.push(asText(line));
  }
  return { group: { t: 'group', k: 'axis-x', children }, unreadable, every };
};

/** Whether a category label cut to `room` keeps `CATEGORY_MIN_CHARS` (or is whole). */
const labelReadable = (label: string, room: number): boolean => {
  const fitted = fitText(label, room, FONT.tick);
  return !fitted.cut || keptChars(fitted) >= CATEGORY_MIN_CHARS;
};

/** Whether every category label, cut to a slot `step` wide, keeps `CATEGORY_MIN_CHARS` (or is whole). */
const slotsReadable = (labels: readonly string[], step: number): boolean => labels.every((label) => labelReadable(label, step - LABEL_GAP));

/**
 * The least room a label needs to stay readable (whole, or cut keeping `CATEGORY_MIN_CHARS`). A cut keeps k clusters
 * from the room the first k take with "…" after them, so the answer is one of those rooms (the first readable), or
 * the room of the whole label: each is tried in turn, from the first that could keep enough, by `labelReadable`
 * itself, so it is the same answer as halving, without halving (a chart of thousands asks it of every label).
 */
const readableRoom = (label: string): number => {
  if (labelReadable(label, 0)) return 0;
  const size = FONT.tick;
  const whole = textWidth(label, size);
  // Added the way `fitText` adds them, and a hair over its 0.01 tolerance, so the room really takes k clusters.
  let used = textWidth(ELLIPSIS, size);
  const clusters = clustersOf(label);
  for (let k = 1; k < clusters.length; k += 1) {
    used += textWidth(clusters[k - 1] ?? '', size);
    if (used >= whole) break;
    // A cut keeps at most k clusters, one more counted when the name holds "…" itself: none before this can do.
    if (k + 1 < CATEGORY_MIN_CHARS) continue;
    const room = used - 0.01 + 1e-9;
    if (labelReadable(label, room)) return room;
  }
  return Math.max(0, whole - 0.01 + 1e-9);
};

/** A kept band label: its category, the span it may be drawn in, and the width it is cut to. */
type BandSpan = { index: number; lo: number; hi: number; room: number };

/**
 * The spans of every `every`th category from `offset`, slots `step` wide from `x0`. A label's span is its `every`
 * slots around its bar, less half the gap at each side that meets another label; the first reaches the plot's left
 * edge and the last `right`, and neither goes past them. Each label is cut to its span, at most `every` slots less
 * the gap.
 */
const spanOf = (index: number, first: boolean, last: boolean, every: number, x0: number, step: number, right: number): BandSpan => {
  const centre = x0 + (index + 0.5) * step;
  const lo = first ? x0 : centre - (every * step) / 2 + LABEL_GAP / 2;
  const hi = last ? right : centre + (every * step) / 2 - LABEL_GAP / 2;
  return { index, lo, hi, room: Math.max(0, Math.min(every * step - LABEL_GAP, hi - lo)) };
};
/** The last category kept when every `every`th is kept from `offset`. */
const lastKept = (count: number, every: number, offset: number): number => offset + Math.floor((count - 1 - offset) / every) * every;
const bandSpans = (count: number, every: number, offset: number, x0: number, step: number, right: number): BandSpan[] => {
  const spans: BandSpan[] = [];
  const last = lastKept(count, every, offset);
  for (let i = offset; i < count; i += every) spans.push(spanOf(i, i === offset, i === last, every, x0, step, right));
  return spans;
};

/**
 * Which category labels a chart with upright bars keeps when its names don't fit under every bar (a bar and line
 * chart): the smallest step N, from `from`, at which every kept label, cut to its span (N slots less the gap), keeps
 * `CATEGORY_MIN_CHARS` or is whole, and the first label kept (the start that keeps the most labels, then the
 * earliest; a start past 0 gives the first label room inside the plot). Judged on the real slot width and the labels
 * as they would be cut, so one long name does not set the step for all. When no step does it, one label is kept.
 */
/** How many starts of one step `thinBandLabels` cuts as a set. */
const STARTS_JUDGED = 4;
/**
 * Past this many categories `thinBandLabels` finds its step by width alone: every kept label fits its span whole
 * (with the room a set keeps free), so the kept names read apart by construction and no cut is searched for at each
 * step. A chart of thousands of near-alike names would otherwise compare each cut with all of them, step after step.
 */
export const THIN_SEARCH_MAX = 500;
const thinBandLabels = (labels: readonly string[], x0: number, step: number, right: number, from: number, whole: boolean): { every: number; spans: BandSpan[]; fitted: FittedText[] } => {
  const count = labels.length;
  // `whole` (dates): every kept label has room for all of it, as past `THIN_SEARCH_MAX`.
  const byWidth = whole || count > THIN_SEARCH_MAX;
  // Each label's need is worked out once, when first asked: a step too small fails on its first label or two.
  const needs = new Map<number, number>();
  const need = (i: number): number => {
    let n = needs.get(i);
    if (n === undefined) {
      n = byWidth ? textWidth(labels[i] ?? '', FONT.tick) / (1 - FIT_SLACK) + 0.01 : readableRoom(labels[i] ?? '');
      needs.set(i, n);
    }
    return n;
  };
  const cutAt = (spans: readonly BandSpan[], judge = false): LabelSetFit => categoryCuts(spans.map((s) => ({ text: labels[s.index] ?? '', room: s.room })), labels, judge);
  // By width, no step whose widest span (N slots less the gap) is narrower than the shortest name can keep a label: the
  // search starts at the first that can.
  let first = Math.max(1, from);
  if (byWidth && step > 0) first = Math.max(first, Math.ceil((Math.min(...labels.map((_, i) => need(i))) + LABEL_GAP) / step) - 1);
  for (let every = first; every <= count; every += 1) {
    // The starts at which every kept label, cut at the end, keeps CATEGORY_MIN_CHARS: the most labels kept first.
    const starts: { offset: number; kept: number }[] = [];
    for (let offset = 0; offset < every && offset < count; offset += 1) {
      const last = lastKept(count, every, offset);
      let fits = true;
      for (let i = offset; i < count && fits; i += every) fits = spanOf(i, i === offset, i === last, every, x0, step, right).room >= need(i);
      if (fits) starts.push({ offset, kept: (last - offset) / every + 1 });
    }
    starts.sort((a, b) => b.kept - a.kept || a.offset - b.offset);
    // Then the labels cut as a set: each still readable, and no two reading the same (the best few starts only: on a
    // chart of thousands, a step none of whose first starts reads apart is passed for the next).
    for (const start of starts.slice(0, STARTS_JUDGED)) {
      const spans = bandSpans(count, every, start.offset, x0, step, right);
      if (setReadable(cutAt(spans, true))) return { every, spans, fitted: cutAt(spans).fitted };
    }
  }
  const spans = bandSpans(count, Math.max(1, count), 0, x0, step, right);
  return { every: Math.max(1, count), spans, fitted: cutAt(spans).fitted };
};

/**
 * Category labels cut as one set (`fitLabelSet`), keeping `CATEGORY_MIN_CHARS` where they can; `set` is every
 * category of the chart, drawn or not, so no kept label could stand for another of them.
 */
const categoryCuts = (labels: readonly SetLabel[], set: readonly string[], judge = false): LabelSetFit => fitLabelSet(labels, FONT.tick, CATEGORY_MIN_CHARS, { set, judge });
/** Whether a set's labels all read apart and each is whole or keeps `CATEGORY_MIN_CHARS`. */
const setReadable = (fit: LabelSetFit): boolean => fit.distinct && fit.fitted.every((f) => f.full === '' || (f.text !== '' && (!f.cut || keptChars(f) >= CATEGORY_MIN_CHARS)));

/**
 * The rows' kept labels: every `every`th from the first, `every` from `from` up until the kept labels, cut to
 * `room` as a set, read apart. When even the first label alone has no cut that stands for it only (a column too
 * narrow for any of them), no label is drawn and nothing is thinned, so no line claims a step that isn't drawn.
 */
const rowsKept = (labels: readonly string[], room: number, from: number): { every: number; fitted: Map<number, FittedText> } => {
  for (let every = Math.max(1, from); ; every += 1) {
    const kept = labels.flatMap((label, i) => (i % every === 0 ? [{ i, label }] : []));
    const fit = categoryCuts(kept.map((k) => ({ text: k.label, room })), labels);
    if (fit.distinct) return { every, fitted: new Map(kept.map((k, j) => [k.i, fit.fitted[j] ?? fitText(k.label, room, FONT.tick)])) };
    if (kept.length <= 1) return { every: 1, fitted: new Map(labels.map((label, i) => [i, { text: '', full: label, cut: true, w: 0 }])) };
  }
};
/** The room a horizontal chart's category labels are cut to: the label column less its gap. */
const rowLabelW = (labels: readonly string[], boxW: number): number => Math.min(boxW * 0.4, rowLabelNeed(labels));
/** The label column that holds every label whole, with the room a label set keeps free (`FIT_SLACK`). */
const rowLabelNeed = (labels: readonly string[]): number => Math.max(0, ...labels.map((l) => textWidth(l, FONT.tick))) / (1 - FIT_SLACK) + 8;
/** A date or time axis: kept labels are whole under upright bars (a row's label column is capped, KI-480). */
const isDated = (format: ValueFormat): boolean => format.type === 'date' || format.type === 'datetime';

/** The kept band labels drawn, cut as `fitted`: each centred on its bar, moved inside its span when it would leave it. */
const bandLabelGroup = (ticks: readonly Tick[], spans: readonly BandSpan[], cuts: readonly FittedText[], baseline: number): { group: SceneGroup; unreadable: boolean } => {
  const children: ScenePrim[] = [];
  let unreadable = false;
  for (const [k, s] of spans.entries()) {
    const tick = ticks[s.index];
    if (tick === undefined) continue;
    const line = textLine(tick.label, tick.at, baseline, s.room, { size: FONT.tick, anchor: 'middle', slot: 'muted', fitted: cuts[k] });
    if (line.cut && line.kept < READABLE_CHARS) unreadable = true;
    if (line.text !== '') children.push(asText({ ...line, x: clampTo(tick.at, s.lo + line.w / 2, s.hi - line.w / 2) }));
  }
  return { group: { t: 'group', k: 'axis-x', children }, unreadable };
};

/** The room between a value axis's labels and the plot. */
const yGap = (labels: readonly string[]): number => (labels.some((l) => POWER.test(l)) ? Y_POWER_GAP : Y_LABEL_GAP);
/** A value axis's width: its widest label and the gap, at most 28% of the box. */
const axisW = (labels: readonly string[], boxW: number): number => Math.min(Math.max(24, boxW * 0.28), Math.max(0, ...labels.map((l) => textWidth(l, FONT.tick))) + yGap(labels) + 2);

/**
 * The widest a value axis can be at any plot height: its labels at every tick count `niceTicks` gives (2 to
 * `TICKS_MAX`). The choice of direction uses it, so the choice depends on the width alone and the drawn slots are
 * never narrower than the ones it judged.
 */
const axisWidthBound = (c: Chart, axis: 'left' | 'right', boxW: number, o: FormatOptions): number => {
  const range = axisRange(c, axis);
  const format = axis === 'right' ? c.y2Format : c.yFormat;
  const seen = new Set<string>();
  let widest = 0;
  for (let n = 2; n <= TICKS_MAX; n += 1) {
    const ticks = niceTicks(range.lo, range.hi, n).ticks;
    const key = ticks.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    widest = Math.max(widest, axisW(tickLabels(ticks, format, o), boxW));
  }
  return widest;
};

/** The axis titles' row above the plot (a horizontal chart's value axis title too). */
const titleRowH = (c: Chart): number => (c.yLabel !== '' || (c.series.some((s) => s.axis === 'right') && c.y2Label !== '') ? Math.ceil(FONT.axisTitle * LINE) + 4 : 0);
const legendEntriesOf = (c: Chart): LegendEntry[] => (c.series.length > 1 || c.chart === 'combo' ? c.series.map((s) => ({ label: s.name, slot: s.slot, line: s.as === 'line' })) : []);
const legendHeight = (lines: number): number => (lines > 0 ? lines * LEGEND_LINE_H + 6 : 0);

/** "Every 2nd label shown"; on a chart too narrow for it, "Every 2nd shown", then "Every 2nd". */
const ordinal = (n: number): string => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
};
const everyNote = (every: number, x: number, top: number, width: number): SceneText => {
  const room = Math.max(0, width);
  const sentence = [`Every ${ordinal(every)} label shown`, `Every ${ordinal(every)} shown`, `Every ${ordinal(every)}`].find((t) => textWidth(t, FONT.tick) <= room + 0.01) ?? `Every ${ordinal(every)}`;
  return asText(textLine(sentence, x, top + (NOTE_H - FONT.tick) / 2 + FONT.tick * ASCENT, room, { size: FONT.tick, slot: 'muted' }));
};

/** The labels kept on a horizontal chart's rows: every one when a row is `BAR_ROW_MIN` or taller, else every Nth. */
const rowsEvery = (step: number): number => (step >= BAR_ROW_MIN - 1e-6 ? 1 : Math.ceil(BAR_ROW_MIN / Math.max(0.01, step)));

type Shape = { horizontal: boolean; labelsFit: boolean; note: boolean; categories: number; legendLines: number; minHeight: number; slotRoom: number; rowsThin: boolean; labels: readonly string[] };

const shapeOf = (c: Chart, width: number, o: FormatOptions): Shape => {
  const count = c.xValues.length;
  const left = axisRange(c, 'left');
  const right = axisRange(c, 'right');
  if (c.chart === 'sparkline' || c.series.length === 0 || count === 0 || (!left.any && !right.any)) {
    return { horizontal: false, labelsFit: true, note: false, categories: count, legendLines: 0, minHeight: 0, slotRoom: Infinity, rowsThin: false, labels: [] };
  }
  const hasRight = c.series.some((s) => s.axis === 'right');
  const band = xModeOf(c) === 'band' && c.series.some((s) => s.as === 'bar');
  let labelsFit = true;
  let slotRoom = Infinity;
  const full = c.xValues.map((v) => formatX(v, c.xFormat, o));
  const short = datesWithoutYear(c.xValues, c.xFormat, o);
  let labels = full;
  if (band && !c.horizontal) {
    const x0 = axisWidthBound(c, 'left', width, o);
    const x1 = width - (hasRight ? axisWidthBound(c, 'right', width, o) : 6);
    const step = bandScale(count, x0, x1, 0.2).step;
    // Every label under its own bar: each readable cut at the end, and the set, cut to the slot, reads apart. The
    // drawing cuts to this same room (never more than its own slot), so it draws what was judged here.
    slotRoom = Math.max(0, step - LABEL_GAP);
    const fits = (set: readonly string[]): boolean =>
      isDated(c.xFormat)
        ? set.every((text) => textWidth(text, FONT.tick) <= slotRoom * (1 - FIT_SLACK))
        : slotsReadable(set, step) && setReadable(categoryCuts(set.map((text) => ({ text, room: slotRoom })), set, true));
    labelsFit = fits(full);
    if (!labelsFit && short !== null) {
      labels = short;
      labelsFit = fits(short);
    }
  }
  const horizontal = c.horizontal || (c.chart === 'bar' && band && !labelsFit);
  // Rows asked for in a chart too narrow for a full date in its label column.
  if (horizontal && short !== null && rowLabelW(labels, width) < rowLabelNeed(labels)) labels = short;
  // Rows whose labels, cut to the label column, don't all read apart keep every Nth, and the line under them says so.
  // Judged only up to BAR_ROWS_MAX rows: past them the line is always drawn, in room taken from the plot.
  const rowsThin = horizontal && count <= BAR_ROWS_MAX && rowsKept(labels, rowLabelW(labels, width) - 6, 1).every > 1;
  // A bar and line chart keeps its band axis, its labels thinned with the line under the chart.
  const note = band && !labelsFit && !horizontal;
  const legendLines = Math.min(CHART_LEGEND_LINES_MAX, layoutLegend(legendEntriesOf(c), 0, 0, width, CHART_LEGEND_LINES_MAX).lines);
  const plot = horizontal ? Math.min(count, BAR_ROWS_MAX) * BAR_ROW_MIN : PLOT_READABLE_H;
  // Past BAR_ROWS_MAX rows the line takes its room from the plot, so the card stops growing there.
  const noteRoom = note || (rowsThin && count <= BAR_ROWS_MAX);
  return { horizontal, labelsFit, note, categories: count, legendLines, minHeight: titleRowH(c) + 6 + plot + TICK_H + (noteRoom ? NOTE_H : 0) + legendHeight(legendLines), slotRoom, rowsThin, labels };
};

/** What a chart needs at a scene width, decided once for the plan and the drawing. */
export type ChartShape = {
  /** Bars drawn along rows, one category a row (asked for, or turned because the names don't fit under the bars). */
  horizontal: boolean;
  /** The x values (categories) drawn. */
  categories: number;
  /**
   * The least scene height that draws it whole: a row of `BAR_ROW_MIN` px per category up to `BAR_ROWS_MAX`, a
   * legend of up to `CHART_LEGEND_LINES_MAX` lines, a readable vertical plot. 0 when there is nothing to draw.
   */
  minHeight: number;
};

/**
 * The one choice of a chart's shape at a scene width: `layoutChart` draws by it and the plan (`planDataView`) sizes
 * the card with it, so the card is as tall as the drawing needs. Pure; never throws on any input.
 */
export const chartShape = (input: ChartInput, width: number, options: { locale?: string; timeZone?: string } = {}): ChartShape => {
  const o: FormatOptions = { locale: safeLocale(options.locale), timeZone: safeTimeZone(options.timeZone) };
  const c = cleanChart(typeof input === 'object' && input !== null ? input : ({} as ChartInput), o.locale);
  const shape = shapeOf(c, Number.isFinite(width) ? Math.max(0, width) : 0, o);
  return { horizontal: shape.horizontal, categories: shape.categories, minHeight: shape.minHeight };
};

/** Lays out a cartesian chart in `box`. */
export function layoutChart(input: ChartInput, box: Box, o: FormatOptions): PartLayout {
  const c = cleanChart(input, o.locale);
  const many = c.series.length > 1;
  const pointCount = c.xValues.length;
  const kindWord = c.chart === 'bar' ? (c.horizontal ? 'Horizontal bar chart' : c.stacked ? 'Stacked bar chart' : 'Bar chart') : c.chart === 'combo' ? 'Bar and line chart' : `${c.chart[0]?.toUpperCase() ?? ''}${c.chart.slice(1)} chart`;
  const description = `${kindWord}, ${grouped(pointCount, o.locale)} ${pointCount === 1 ? 'point' : 'points'}, ${c.series.length} series.`;
  const measures: Partial<SceneMeasures> = { series: c.series.length };
  const left = axisRange(c, 'left');
  const right = axisRange(c, 'right');
  const hasRight = c.series.some((s) => s.axis === 'right');
  if (c.series.length === 0 || pointCount === 0 || (!left.any && !right.any)) {
    return { items: [messageGroup('No values to draw.', box.w, box.h)].map((g) => shiftGroup(g, box)), marks: [], notes: c.notes, description, state: 'empty', measures };
  }
  if (c.chart === 'sparkline') return { ...sparkline(c, box, o), notes: c.notes, description, measures };

  const shape = shapeOf(c, box.w, o);
  const items: ScenePrim[] = [];
  const marks: SceneMark[] = [];

  // Under the plot: the x labels, the line saying which labels are shown (when some are left out), the legend.
  const topLabelH = titleRowH(c);
  const top = box.y + topLabelH + 6;
  // More than BAR_ROWS_MAX rows never fit the card the plan makes: their line is kept room for before the legend.
  const noteFirst = shape.note || (shape.horizontal && (pointCount > BAR_ROWS_MAX || shape.rowsThin)) ? NOTE_H : 0;
  // The legend takes what is left once the plot has its least height, up to its cap.
  const legendLines = Math.min(CHART_LEGEND_LINES_MAX, Math.floor((box.h - TICK_H - topLabelH - 6 - noteFirst - PLOT_MIN_H - 6) / LEGEND_LINE_H));
  const legend = layoutLegend(legendEntriesOf(c), box.x, 0, box.w, legendLines);
  measures.legendLines = legend.lines;
  const legendH = legend.height > 0 ? legend.height + 6 : 0;
  const above = box.y + box.h - legendH - TICK_H;
  // A horizontal chart whose rows come out under BAR_ROW_MIN (a picture at a fixed size) keeps every Nth label.
  const noteH = noteFirst > 0 || (shape.horizontal && (above - top) / pointCount < BAR_ROW_MIN - 1e-6) ? NOTE_H : 0;
  const bottom = above - noteH;
  const plotH = bottom - top;
  if (plotH < PLOT_MIN_H || box.w < 40) {
    return { items: [shiftGroup(messageGroup('Too small to draw.', box.w, box.h), box)], marks: [], notes: c.notes, description, state: 'empty', measures };
  }
  // The legend sits under the x labels and the note.
  items.push(shiftY(legend.group, bottom + TICK_H + noteH + 4));
  const noteTop = bottom + TICK_H;

  // Axis titles above the plot (a horizontal chart's value axis title too).
  if (topLabelH > 0) {
    const titleY = box.y + FONT.axisTitle * ASCENT + 2;
    if (c.yLabel !== '') items.push({ t: 'group', k: 'axis-y', children: [asText(textLine(c.yLabel, box.x, titleY, hasRight ? box.w / 2 - 4 : box.w, { size: FONT.axisTitle, slot: 'muted' }))] });
    if (hasRight && c.y2Label !== '') items.push({ t: 'group', k: 'axis-y', children: [asText(textLine(c.y2Label, box.x + box.w, titleY, box.w / 2 - 4, { size: FONT.axisTitle, anchor: 'end', slot: 'muted' }))] });
  }

  if (shape.horizontal) {
    horizontalBars(c, box, top, bottom, noteH > 0 ? noteTop : null, left, o, items, marks, measures, many, shape.labels);
    return { items, marks, notes: c.notes, description, state: 'ok', measures };
  }

  // Value axes.
  const yTicks = niceTicks(left.lo, left.hi, Math.round(plotH / 36) + 1);
  const yLabels = tickLabels(yTicks.ticks, c.yFormat, o);
  const y2Ticks = hasRight ? niceTicks(right.lo, right.hi, yTicks.ticks.length) : null;
  const y2Labels = y2Ticks === null ? [] : tickLabels(y2Ticks.ticks, c.y2Format, o);
  const yW = axisW(yLabels, box.w);
  const y2W = hasRight ? axisW(y2Labels, box.w) : 0;
  const x0 = box.x + yW;
  const x1 = box.x + box.w - (hasRight ? y2W : 6);
  if (x1 - x0 < 16) {
    return { items: [shiftGroup(messageGroup('Too small to draw.', box.w, box.h), box)], marks: [], notes: c.notes, description, state: 'empty', measures };
  }
  const ys = linearScale(yTicks.min, yTicks.max, bottom, top);
  const ys2 = y2Ticks === null ? ys : linearScale(y2Ticks.min, y2Ticks.max, bottom, top);

  // Grid and y tick labels.
  const grid: ScenePrim[] = [];
  const yTickText: ScenePrim[] = [];
  const gap = yGap(yLabels);
  const gap2 = yGap(y2Labels);
  yTicks.ticks.forEach((t, i) => {
    const y = ys(t);
    grid.push({ t: 'line', x1: x0, y1: y, x2: x1, y2: y, stroke: paint('grid'), width: 1 });
    const label = textLine(yLabels[i] ?? '', x0 - gap, clampTo(y + FONT.tick * 0.35, box.y + FONT.tick, bottom + FONT.tick * 0.35), yW - gap, { size: FONT.tick, anchor: 'end', slot: 'muted' });
    if (label.cut && label.kept < READABLE_CHARS) measures.axisUnreadable = true;
    if (label.text !== '') yTickText.push(asText(label));
  });
  y2Ticks?.ticks.forEach((t, i) => {
    const y = ys2(t);
    const label = textLine(y2Labels[i] ?? '', x1 + gap2, clampTo(y + FONT.tick * 0.35, box.y + FONT.tick, bottom + FONT.tick * 0.35), y2W - gap2, { size: FONT.tick, anchor: 'start', slot: 'muted' });
    if (label.cut && label.kept < READABLE_CHARS) measures.axisUnreadable = true;
    if (label.text !== '') yTickText.push(asText(label));
  });
  items.push({ t: 'group', k: 'tick', children: grid });
  items.push({ t: 'group', k: 'axis-y', children: yTickText });

  // X axis. Labels never start left of the plot, so the first clears the lowest y label in the corner; with a right
  // axis they never end right of it either.
  const mode = xModeOf(c);
  const hasBars = c.series.some((s) => s.as === 'bar');
  const labelRight = hasRight ? x1 : box.x + box.w;
  let xAxis: XAxis;
  const labelBaseline = bottom + 4 + FONT.tick * ASCENT + 1;
  if (mode === 'band') {
    const bands = bandScale(pointCount, x0, x1, c.chart === 'line' || c.chart === 'area' ? 0 : 0.2);
    xAxis = { mode, count: pointCount, pos: bands.center, step: bands.step, band: bands.band };
    const ticks = c.xValues.map((v, i) => ({ at: bands.center(i), label: shape.labels[i] ?? formatX(v, c.xFormat, o) }));
    if (hasBars && !shape.labelsFit) {
      // Upright bars whose names don't fit under each (a bar and line chart): every Nth, N from the room a cut label
      // needs, and the line under the chart says which. Its room was kept by the shape (`note`).
      const thinned = thinBandLabels(ticks.map((t) => t.label), x0, bands.step, labelRight, 2, isDated(c.xFormat));
      const labels = bandLabelGroup(ticks, thinned.spans, thinned.fitted, labelBaseline);
      if (labels.unreadable) measures.axisUnreadable = true;
      labels.group.children.push(everyNote(thinned.every, box.x, noteTop, box.w));
      items.push(labels.group);
    } else {
      // Bars whose names fit keep every one, each cut to its own slot.
      const labels = xLabels(ticks, bands.step, x0, hasBars ? x1 : labelRight, labelBaseline, hasBars, hasBars ? shape.slotRoom : Infinity);
      if (labels.unreadable) measures.axisUnreadable = true;
      items.push(labels.group);
    }
  } else {
    const nums = c.xValues.map((v) => xNumber(c, v)).filter((n): n is number => n !== null);
    let lo = Math.min(...nums);
    let hi = Math.max(...nums);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = 0;
      hi = 1;
    }
    let tickList: Tick[] = [];
    let scale = linearScale(lo, hi, x0, x1);
    // Fewer ticks until their labels fit side by side.
    for (let want = Math.max(2, Math.floor((x1 - x0) / 60)); want >= 2; want -= 1) {
      if (mode === 'time') {
        const cal = calendarTicks(lo, hi, want);
        const lo2 = lo === hi ? lo - 1 : lo;
        const hi2 = lo === hi ? hi + 1 : hi;
        scale = linearScale(lo2, hi2, x0, x1);
        const bucket = cal.unit === 'year' ? 'year' : cal.unit === 'month' ? 'month' : cal.unit === 'quarter' ? 'quarter' : undefined;
        tickList = cal.ticks.map((t) => ({ at: scale(t), label: formatValue(t, { type: 'date', bucket }, o) }));
      } else {
        const nice = niceTicks(lo, hi, want);
        scale = linearScale(nice.min, nice.max, x0, x1);
        const labels = tickLabels(nice.ticks, c.xFormat.type === 'text' ? { type: 'number' } : c.xFormat, o);
        tickList = nice.ticks.map((t, i) => ({ at: scale(t), label: labels[i] ?? '' }));
      }
      const widest = Math.max(0, ...tickList.map((t) => textWidth(t.label, FONT.tick)));
      const spacing = tickList.length > 1 ? (x1 - x0) / (tickList.length - 1) : x1 - x0;
      if (widest + 8 <= spacing) break;
    }
    const spacing = tickList.length > 1 ? Math.abs((tickList[1]?.at ?? 0) - (tickList[0]?.at ?? 0)) : x1 - x0;
    const labels = xLabels(tickList, spacing, x0, labelRight, labelBaseline);
    if (labels.unreadable) measures.axisUnreadable = true;
    items.push(labels.group);
    const s = scale;
    xAxis = { mode, scale: s, pos: (i) => clampTo(s(xNumber(c, c.xValues[i] ?? null) ?? NaN), x0, x1) };
  }

  // Axis lines: the baseline at zero (or the bottom).
  const zeroY = yTicks.min <= 0 && yTicks.max >= 0 ? ys(0) : bottom;
  items.push({ t: 'group', k: 'axis-x', children: [{ t: 'line', x1: x0, y1: zeroY, x2: x1, y2: zeroY, stroke: paint('axis'), width: 1 }] });

  // Series. Area fills go under every line, so no fill covers another series' edge.
  const plot: ScenePrim[] = [];
  const fills: ScenePrim[] = [];
  const strokes: ScenePrim[] = [];
  const barSeries = c.series.filter((s) => s.as === 'bar');
  const lineSeries = c.series.filter((s) => s.as === 'line');
  if (barSeries.length > 0 && xAxis.mode === 'band') drawBars(c, barSeries, xAxis, ys, ys2, top, bottom, o, plot, marks, many);
  // Stacked areas never overlap and keep a firmer fill; areas that can overlap are light, so the overlaps stay clean.
  const fillOpacity = c.stacked ? 0.35 : lineSeries.length > 1 ? 0.1 : 0.16;
  const posStack = new Map<string, number>();
  const negStack = new Map<string, number>();
  for (const s of lineSeries) {
    const scale = s.axis === 'right' ? ys2 : ys;
    const pts: ({ x: number; y: number; base: number } | null)[] = s.values.map((v, i) => {
      if (v === null) return null;
      const x = xAxis.pos(i);
      if (!Number.isFinite(x)) return null;
      let value = v;
      let base = 0;
      if (stacks(c, s)) {
        const map = v >= 0 ? posStack : negStack;
        const key = `${s.axis}:${i}`;
        base = map.get(key) ?? 0;
        value = clampValue(base + v);
        map.set(key, value);
      }
      const baseY = c.chart === 'area' ? clampTo(scale(stacks(c, s) ? base : Math.max(Math.min(0, scale.d1), scale.d0)), top, bottom) : 0;
      return { x, y: clampTo(scale(value), top, bottom), base: baseY };
    });
    const segments: { x: number; y: number; base: number }[][] = [];
    let current: { x: number; y: number; base: number }[] = [];
    for (const p of pts) {
      if (p === null) {
        if (current.length > 0) segments.push(current);
        current = [];
      } else current.push(p);
    }
    if (current.length > 0) segments.push(current);
    for (const seg of segments) {
      if (c.chart === 'area' && seg.length > 1) {
        const d: PathCommand[] = [['M', seg[0]?.x ?? x0, seg[0]?.base ?? bottom]];
        for (const p of seg) d.push(['L', p.x, p.y]);
        for (let i = seg.length - 1; i >= 0; i -= 1) d.push(['L', seg[i]?.x ?? x0, seg[i]?.base ?? bottom]);
        d.push(['Z']);
        fills.push({ t: 'path', d, fill: paint(s.slot, fillOpacity) });
      }
      // The line, and an area's top edge, in the series colour.
      if (c.chart !== 'scatter' && seg.length > 1) {
        const d: PathCommand[] = seg.map((p, i) => (i === 0 ? ['M', p.x, p.y] : ['L', p.x, p.y]));
        strokes.push({ t: 'path', d, stroke: paint(s.slot), width: 2 });
      }
    }
    const dots = c.chart === 'scatter' || pts.length <= (x1 - x0) / 10;
    const r = c.chart === 'scatter' ? 3.5 : 3;
    pts.forEach((p, i) => {
      if (p === null) return;
      const ref = refOf(c.part, s, c.xValues[i] ?? null, many);
      const value = s.values[i] ?? null;
      const formatted = formatValue(value, s.axis === 'right' ? c.y2Format : c.yFormat, o);
      const xText = formatX(c.xValues[i] ?? null, c.xFormat, o);
      // A lone point (one row, or a gap on both sides) is always drawn as a dot.
      const alone = (pts[i - 1] ?? null) === null && (pts[i + 1] ?? null) === null;
      if (dots || alone) strokes.push({ t: 'circle', cx: p.x, cy: p.y, r, fill: paint(s.slot, c.chart === 'scatter' ? 0.85 : 1), ref });
      marks.push(markAround(p.x, p.y, 8, x0, x1, top, bottom, ref, many ? `${xText}, ${s.name}` : xText, formatted));
    });
  }
  plot.push(...fills, ...strokes);
  items.push({ t: 'group', k: 'plot', children: plot });
  return { items, marks, notes: c.notes, description, state: 'ok', measures };
}

/** A square mark of side `side` centred on a point, kept inside the plot. */
const markAround = (x: number, y: number, side: number, x0: number, x1: number, top: number, bottom: number, ref: TraceRef, label: string, value: string): SceneMark => {
  const w = Math.min(side, Math.max(0, x1 - x0));
  const h = Math.min(side, Math.max(0, bottom - top));
  return { ref, x: clampTo(x - w / 2, x0, x1 - w), y: clampTo(y - h / 2, top, bottom - h), w, h, label, value };
};

const drawBars = (
  c: Chart,
  bars: readonly Series[],
  xAxis: Extract<XAxis, { mode: 'band' }>,
  ys: LinearScale,
  ys2: LinearScale,
  top: number,
  bottom: number,
  o: FormatOptions,
  plot: ScenePrim[],
  marks: SceneMark[],
  many: boolean,
): void => {
  const stacked = c.stacked;
  const slots = stacked ? 1 : bars.length;
  const sub = xAxis.band / Math.max(1, slots);
  const pos = new Map<number, number>();
  const neg = new Map<number, number>();
  bars.forEach((s, si) => {
    const scale = s.axis === 'right' ? ys2 : ys;
    const zero = clampTo(scale(Math.min(Math.max(0, scale.d0), scale.d1)), top, bottom);
    s.values.forEach((v, i) => {
      if (v === null) return;
      const center = xAxis.pos(i);
      const left = center - xAxis.band / 2 + (stacked ? 0 : si * sub);
      let from = zero;
      let to: number;
      if (stacked) {
        const map = v >= 0 ? pos : neg;
        const base = map.get(i) ?? 0;
        const next = clampValue(base + v);
        map.set(i, next);
        from = clampTo(scale(base), top, bottom);
        to = clampTo(scale(next), top, bottom);
      } else to = clampTo(scale(v), top, bottom);
      const y = Math.min(from, to);
      const h = Math.abs(to - from);
      const w = Math.max(0.5, sub - (slots > 1 ? 1 : 0));
      const ref = refOf(c.part, s, c.xValues[i] ?? null, many);
      plot.push({ t: 'rect', x: left, y, w, h, fill: paint(s.slot), ref });
      const xText = formatX(c.xValues[i] ?? null, c.xFormat, o);
      marks.push({ ref, x: left, y: Math.min(y, bottom - 4), w, h: Math.max(4, h), label: many ? `${xText}, ${s.name}` : xText, value: formatValue(v, s.axis === 'right' ? c.y2Format : c.yFormat, o) });
    });
  });
};

/**
 * Bars along rows, one category a row, its label on the left cut to the label column. Every label is kept while a
 * row is `BAR_ROW_MIN` or taller; else every Nth, and `noteTop` is where the line saying so goes.
 */
const horizontalBars = (
  c: Chart,
  box: Box,
  top: number,
  bottom: number,
  noteTop: number | null,
  range: { lo: number; hi: number },
  o: FormatOptions,
  items: ScenePrim[],
  marks: SceneMark[],
  measures: Partial<SceneMeasures>,
  many: boolean,
  /** The category labels as the shape chose them (dates may have dropped their year). */
  catLabels: readonly string[],
): void => {
  const count = c.xValues.length;
  const labelW = rowLabelW(catLabels, box.w);
  const x0 = box.x + labelW;
  const x1 = box.x + box.w - 8;
  const bands = bandScale(count, top, bottom, 0.2);
  // Value ticks along the bottom, fewer until they fit.
  let nice = niceTicks(range.lo, range.hi, 2);
  for (let want = Math.max(2, Math.floor((x1 - x0) / 60)); want >= 2; want -= 1) {
    nice = niceTicks(range.lo, range.hi, want);
    const widest = Math.max(0, ...tickLabels(nice.ticks, c.yFormat, o).map((l) => textWidth(l, FONT.tick)));
    if (widest + 8 <= (x1 - x0) / Math.max(1, nice.ticks.length - 1)) break;
  }
  const xs = linearScale(nice.min, nice.max, x0, x1);
  const grid: ScenePrim[] = nice.ticks.map((t) => ({ t: 'line', x1: xs(t), y1: top, x2: xs(t), y2: bottom, stroke: paint('grid'), width: 1 }));
  items.push({ t: 'group', k: 'tick', children: grid });
  const spacing = nice.ticks.length > 1 ? (x1 - x0) / (nice.ticks.length - 1) : x1 - x0;
  const valueLabels = tickLabels(nice.ticks, c.yFormat, o);
  const ticks = xLabels(
    nice.ticks.map((t, i) => ({ at: xs(t), label: valueLabels[i] ?? '' })),
    spacing,
    box.x,
    box.x + box.w,
    bottom + 4 + FONT.tick * ASCENT + 1,
  );
  if (ticks.unreadable) measures.axisUnreadable = true;
  items.push(ticks.group);
  // Category labels: every one on rows of BAR_ROW_MIN or more whose labels read apart, else every Nth (the fewest
  // left out that do) and a line under the chart says so. The kept labels are cut to the label column as a set.
  const { every, fitted: cuts } = rowsKept(catLabels, labelW - 6, rowsEvery(bands.step));
  const cats: ScenePrim[] = [];
  catLabels.forEach((label, i) => {
    if (i % every !== 0) return;
    const y = clampTo(bands.center(i) + FONT.tick * 0.35, top + FONT.tick * ASCENT, bottom);
    const line = textLine(label, x0 - 6, y, labelW - 6, { size: FONT.tick, anchor: 'end', slot: 'muted', fitted: cuts.get(i) });
    if (line.cut && line.kept < READABLE_CHARS) measures.axisUnreadable = true;
    if (line.text !== '') cats.push(asText(line));
  });
  if (every > 1 && noteTop !== null) cats.push(everyNote(every, box.x, noteTop, box.w));
  items.push({ t: 'group', k: 'axis-y', children: cats });
  const zero = clampTo(xs(Math.min(Math.max(0, nice.min), nice.max)), x0, x1);
  items.push({ t: 'group', k: 'axis-y', children: [{ t: 'line', x1: zero, y1: top, x2: zero, y2: bottom, stroke: paint('axis'), width: 1 }] });
  const plot: ScenePrim[] = [];
  const slots = c.stacked ? 1 : c.series.length;
  const sub = bands.band / Math.max(1, slots);
  const pos = new Map<number, number>();
  const neg = new Map<number, number>();
  c.series.forEach((s, si) => {
    s.values.forEach((v, i) => {
      if (v === null) return;
      const topY = bands.start(i) + (c.stacked ? 0 : si * sub);
      let from = zero;
      let to: number;
      if (c.stacked) {
        const map = v >= 0 ? pos : neg;
        const base = map.get(i) ?? 0;
        const next = clampValue(base + v);
        map.set(i, next);
        from = clampTo(xs(base), x0, x1);
        to = clampTo(xs(next), x0, x1);
      } else to = clampTo(xs(v), x0, x1);
      const x = Math.min(from, to);
      const w = Math.abs(to - from);
      const h = Math.max(0.5, sub - (slots > 1 ? 1 : 0));
      const ref = refOf(c.part, s, c.xValues[i] ?? null, many);
      plot.push({ t: 'rect', x, y: topY, w, h, fill: paint(s.slot), ref });
      const label = formatX(c.xValues[i] ?? null, c.xFormat, o);
      marks.push({ ref, x: Math.min(x, x1 - 4), y: topY, w: Math.max(4, w), h, label: many ? `${label}, ${s.name}` : label, value: formatValue(v, c.yFormat, o) });
    });
  });
  items.push({ t: 'group', k: 'plot', children: plot });
};

/** A sparkline: one line across the box, no axes, a dot on the last value. */
const sparkline = (c: Chart, box: Box, o: FormatOptions): Omit<PartLayout, 'notes' | 'description' | 'measures'> => {
  const s = c.series[0];
  if (s === undefined) return { items: [], marks: [], state: 'empty' };
  const pad = 3;
  const range = axisRange({ ...c, series: [s] }, 'left');
  const ys = linearScale(range.lo, range.hi, box.y + box.h - pad, box.y + pad);
  const xs = bandScale(s.values.length, box.x + pad, box.x + box.w - pad, 0);
  return sparkPath(c.part, s, (i) => xs.center(i), ys, box, pad, c, o);
};

/** The path, the last dot and a mark per value of a one-series sparkline. Shared with the headline number. */
export const sparkPath = (
  part: string,
  s: { name: string; values: (number | null)[]; slot: SceneSlot },
  x: (i: number) => number,
  ys: LinearScale,
  box: Box,
  pad: number,
  c: Pick<Chart, 'xValues' | 'xFormat' | 'yFormat'> | null,
  o: FormatOptions,
): Omit<PartLayout, 'notes' | 'description' | 'measures'> => {
  const top = box.y + pad;
  const bottom = box.y + box.h - pad;
  const left = box.x + pad;
  const right = box.x + box.w - pad;
  const d: PathCommand[] = [];
  const marks: SceneMark[] = [];
  let pen = false;
  let last: { x: number; y: number } | null = null;
  s.values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    const px = clampTo(x(i), left, right);
    const py = clampTo(ys(v), top, bottom);
    d.push(pen ? ['L', px, py] : ['M', px, py]);
    pen = true;
    last = { x: px, y: py };
    const xv = c?.xValues[i] ?? null;
    const key: TraceRef['key'] = {};
    const k = xKey(xv);
    key.x = k ?? i;
    const ref: TraceRef = { part, slot: 'point', key };
    marks.push(markAround(px, py, 6, left, right, top, bottom, ref, c === null ? `Point ${i + 1}` : formatX(xv, c.xFormat, o), formatValue(v, c?.yFormat ?? { type: 'number' }, o)));
  });
  const items: ScenePrim[] = [];
  if (d.length > 0) items.push({ t: 'path', d, stroke: paint(s.slot), width: 1.5 });
  const end = last as { x: number; y: number } | null;
  if (end !== null) items.push({ t: 'circle', cx: end.x, cy: end.y, r: Math.min(2.5, pad), fill: paint(s.slot) });
  return { items: [{ t: 'group', k: 'plot', children: items }], marks, state: d.length > 0 ? 'ok' : 'empty' };
};

/** A group moved by the box origin (messages are laid out at 0, 0). */
export const shiftGroup = (g: SceneGroup, box: Box): SceneGroup => ({ ...g, children: g.children.map((p) => shiftPrim(p, box.x, box.y)) });
const shiftY = (g: SceneGroup, dy: number): SceneGroup => ({ ...g, children: g.children.map((p) => shiftPrim(p, 0, dy)) });

/** A primitive moved by `dx`, `dy`. */
export const shiftPrim = (p: ScenePrim, dx: number, dy: number): ScenePrim => {
  switch (p.t) {
    case 'rect':
      return { ...p, x: p.x + dx, y: p.y + dy };
    case 'line':
      return { ...p, x1: p.x1 + dx, y1: p.y1 + dy, x2: p.x2 + dx, y2: p.y2 + dy };
    case 'circle':
      return { ...p, cx: p.cx + dx, cy: p.cy + dy };
    case 'text':
      return { ...p, x: p.x + dx, y: p.y + dy };
    case 'path':
      return { ...p, d: p.d.map((cmd): PathCommand => (cmd[0] === 'M' || cmd[0] === 'L' ? [cmd[0], cmd[1] + dx, cmd[2] + dy] : cmd[0] === 'A' ? ['A', cmd[1], cmd[2], cmd[3], cmd[4], cmd[5], cmd[6] + dx, cmd[7] + dy] : cmd)) };
    case 'group':
      return { ...p, children: p.children.map((q) => shiftPrim(q, dx, dy)) };
  }
};
