// The data scene's shapes (documentation/specs/phase-4-data-technical.md AD-D2, AD-D14, AD-D16, AD-D24).
//
// A part's prepared result (what the engine answers for one part, `SceneInput`) plus a size and a locale is laid out
// by `layoutPart` (layout.ts) into a `Scene`: a flat list of primitives with finite numbers, palette slot names (never
// a colour), plain strings and a trace ref on every drawn number. Two backends draw a scene: the DOM backend in the
// window (`src/ui/data/render/scene-dom.ts`, slots as `var(--dc-series-3)` and friends) and the string backend
// (`scene-svg.ts`, slots resolved from a `ChartPalette`). Nothing here knows a colour, so a theme switch repaints
// without a new layout.
//
// Pure types, no Node imports, no DOM: the guest, the service and the `dc` CLI all use them.

import type { Bucket, ColumnType, DataId, RowValue, TraceRef } from '../types.ts';

// ---- palette slots ----

/** The eight series slots (1-based, as `--dc-series-<n>`). Series past the eighth reuse them in order. */
export const SERIES_SLOTS = Object.freeze(['series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'series-6', 'series-7', 'series-8'] as const);
export type SeriesSlot = (typeof SERIES_SLOTS)[number];

/** Every slot a scene may name: a closed list, so a backend maps each one to a fixed variable or a checked value. */
export const SCENE_SLOTS = Object.freeze([...SERIES_SLOTS, 'text', 'muted', 'grid', 'axis', 'up', 'down', 'surface'] as const);
export type SceneSlot = (typeof SCENE_SLOTS)[number];

/** A paint: a slot and an optional opacity (0 to 1). */
export type ScenePaint = { slot: SceneSlot; opacity?: number };

// ---- primitives ----

/** Fixed probe markers (`data-dc-k` in the check's HTML, AD-D24). Never built from data. */
export const SCENE_MARKERS = Object.freeze(['plot', 'axis-x', 'axis-y', 'tick', 'legend', 'value', 'title', 'cell', 'table', 'message'] as const);
export type SceneMarker = (typeof SCENE_MARKERS)[number];

/** Path commands, numbers only. `A` is an SVG elliptical arc: rx, ry, rotation, large-arc flag, sweep flag, x, y. */
export type PathCommand = ['M', number, number] | ['L', number, number] | ['A', number, number, number, 0 | 1, 0 | 1, number, number] | ['Z'];

export type SceneRect = { t: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: ScenePaint; stroke?: ScenePaint; strokeWidth?: number; ref?: TraceRef };
export type SceneLine = { t: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: ScenePaint; width: number; dash?: number[] };
export type ScenePath = { t: 'path'; d: PathCommand[]; fill?: ScenePaint; stroke?: ScenePaint; width?: number; ref?: TraceRef };
export type SceneCircle = { t: 'circle'; cx: number; cy: number; r: number; fill?: ScenePaint; stroke?: ScenePaint; width?: number; ref?: TraceRef };
export type TextAnchor = 'start' | 'middle' | 'end';
/**
 * One line of text. `y` is the baseline. `text` is what is drawn (cut with an ellipsis to fit), `full` the whole
 * string before the cut (for a tooltip, an aria label and the check), `w` the estimated width of `text` (text-width.ts).
 */
export type SceneText = {
  t: 'text';
  x: number;
  y: number;
  text: string;
  full: string;
  cut: boolean;
  size: number;
  weight: 400 | 700;
  anchor: TextAnchor;
  fill: ScenePaint;
  w: number;
  ref?: TraceRef;
};
export type SceneGroup = { t: 'group'; k: SceneMarker; children: ScenePrim[] };
export type ScenePrim = SceneRect | SceneLine | ScenePath | SceneCircle | SceneText | SceneGroup;

/**
 * A focusable number (AD-D14): its trace ref, its box (for focus, the tooltip and a pin, AD-D17) and the words an
 * aria label and a tooltip use. `label` names what it is ("March, EU"), `value` is the formatted number.
 */
export type SceneMark = { ref: TraceRef; x: number; y: number; w: number; h: number; label: string; value: string };

export type SceneKind = 'number' | 'line' | 'area' | 'bar' | 'scatter' | 'combo' | 'sparkline' | 'donut' | 'table';

/**
 * What the check estimates from the layout (AD-D24 findings), so the findings exist without a browser:
 * `titleCut` (data-label-cut), `legendLines` the lines the legend wanted before it was capped (data-legend-crowded),
 * `axisUnreadable` (data-axis-unreadable: labels cut under 4 characters or drawn under 10 px), `valueClipped`
 * (data-number-clipped), `columns` shown in the asked width of the total (data-table-clipped); `columns.firstWidth` is
 * the first column's width in px, from the table's left edge to where the second column starts (the window pins that
 * column while the rest scrolls sideways).
 */
export type SceneMeasures = {
  titleCut: boolean;
  legendLines: number;
  axisUnreadable: boolean;
  valueClipped: boolean;
  columns: { shown: number; total: number; firstWidth?: number } | null;
  series: number;
  minFontPx: number;
};

export type Scene = {
  part: DataId;
  kind: SceneKind;
  /** The scene's own size. A table can be wider and taller than asked (it scrolls in its own box); charts never are. */
  width: number;
  height: number;
  items: ScenePrim[];
  marks: SceneMark[];
  /** `label` is the title (and the summary when there is one); `description` says what kind of chart and how much. */
  a11y: { label: string; description: string };
  /** Plain sentences, one per cap that was hit before drawing ("Showing 12 of 15 series. ..."). */
  notes: string[];
  /** `empty` when nothing could be drawn: the scene then holds one message line. */
  state: 'ok' | 'empty';
  measures: SceneMeasures;
};

// ---- input: a part's prepared result ----

/**
 * How a value is written: the column type (money uses `currency`, ISO 4217), an optional unit for plain numbers and
 * a formula's `format` (`compact` writes 1.2K). Percent values are fractions (0.12 is 12%). Dates are civil day
 * numbers (days since 1970-01-01), datetimes epoch milliseconds, yes/no 1 or 0 (or a boolean).
 */
export type ValueFormat = {
  type: ColumnType;
  currency?: string;
  unit?: string;
  as?: 'number' | 'money' | 'percent' | 'compact';
  bucket?: Bucket;
  /** A date and time from a column of wall times (no offset in the file): written as it is, never moved to a zone. */
  noTimeZone?: boolean;
};

type InputBase = { part: DataId; title: string; summary?: string | null };

export type NumberInput = InputBase & {
  kind: 'number';
  value: number | null;
  format: ValueFormat;
  /**
   * `value` is the value compared with (last week's revenue); the scene writes the change. `reason` says in words why
   * `value` can't be worked out (the engine's own sentence); the scene draws it under a missing compare, because a
   * hover or focus text does not reach a touch screen.
   */
  compare?: { value: number | null; label: string; goodWhen: 'up' | 'down'; reason?: string | null } | null;
  target?: { value: number | null; label?: string } | null;
  sparkline?: { values: (number | null)[] } | null;
};

export type ChartKind = 'line' | 'area' | 'bar' | 'scatter' | 'combo' | 'sparkline';

export type ChartSeries = { name: string; values: (number | null)[]; as?: 'bar' | 'line'; axis?: 'left' | 'right' };

export type ChartInput = InputBase & {
  kind: 'chart';
  chart: ChartKind;
  stacked?: boolean;
  horizontal?: boolean;
  /** One x value per point, shared by every series. Scatter and number x are numbers; dates civil day numbers. */
  x: { label?: string; format: ValueFormat; values: (string | number | null)[] };
  series: ChartSeries[];
  y: { label?: string; format: ValueFormat };
  /** The right axis of a combo (series with `axis: 'right'`). */
  y2?: { label?: string; format: ValueFormat } | null;
};

export type DonutInput = InputBase & {
  kind: 'donut';
  slices: { label: string; value: number | null }[];
  /**
   * The sum of the groups the engine already folded into Other (the slices past `DATA_DONUT_SLICES_MAX`). It merges
   * with the smallest slices the drawing groups itself: a donut shows at most eight slices (seven and Other).
   */
  other?: number | null;
  /** How many groups `other` holds, when the engine knows (it reads "Other (11 groups)"); without it the count is "6+". */
  otherCount?: number | null;
  format: ValueFormat;
};

export type TableColumnInput = { name: string; label?: string; format: ValueFormat; scale?: 'up-good' | 'down-good' | 'neutral' };
export type TableInput = InputBase & {
  kind: 'table';
  columns: TableColumnInput[];
  /** One page (`DATA_TABLE_PAGE_ROWS`). `id` is the row's key for tracing. */
  rows: { id: string; cells: RowValue[] }[];
  /** Rows in the whole table, for the "100 of 1,204 rows" line. */
  total?: number;
};

export type SceneInput = NumberInput | ChartInput | DonutInput | TableInput;

export type LayoutOptions = {
  width: number;
  height: number;
  /** BCP 47; anything Intl refuses writes as `en-US`. */
  locale?: string;
  /** IANA zone for datetimes; default UTC. Dates never shift. */
  timeZone?: string;
  /** Draw the part's title at the top (pictures, embeds); the window's card draws its own. */
  withTitle?: boolean;
};
