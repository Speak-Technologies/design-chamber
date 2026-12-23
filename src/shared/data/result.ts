// What the engine answers for one part (`PartResult.data`, documentation/specs/phase-4-data-technical.md AD-D7,
// AD-D14). Settled by WP-D1b: four of the five shapes are the scene's own input shapes (`scene/types.ts`), so the
// window, the check, thumbnails and embeds hand `data` to `layoutPart` as it is, with no second conversion. The fifth,
// a text part, is parsed nodes, never markup.
//
// Every value is already capped by the limits (series, points, slices, table rows, string lengths) before it leaves
// the engine. Percents are fractions, dates civil day numbers, datetimes epoch milliseconds, yes/no booleans; a
// value that can't be worked out is null (the scene writes "n/a") and its reason is in the trace.
//
// Types only, no Node imports: the guest uses this module too.

import type { ChartInput, DonutInput, NumberInput, TableInput, ValueFormat } from './scene/types.ts';
import type { DataId, TraceRef } from './types.ts';

/** A number part: `kind: 'number'`, the value, its compare and target, an optional sparkline. */
export type NumberResult = NumberInput;

/**
 * A line, area, bar, scatter or combo part: `kind: 'chart'`. `notes` holds the plain sentences for caps the engine
 * applied before the scene saw the data (more series than `DATA_SERIES_MAX`), which the card shows under the chart.
 */
export type SeriesResult = ChartInput & { notes?: string[] };

/** A donut part: at most `DATA_DONUT_SLICES_MAX` slices, the rest summed in `other`. */
export type DonutResult = DonutInput;

/**
 * A table part: one page (`DATA_TABLE_PAGE_ROWS`) of rows, `total` the rows in the whole table. A row's `id` is the
 * saved row id (`s_...`) on a saved dataset, `#<n>` for row n of any other dataset and `g<n>` for the n-th group of a
 * table that adds up by its plain columns. `editable` is true only for a saved dataset the part marks editable.
 *
 * Only on an editable table: `sha` is the saved rows file these rows were read from ('' when there is none yet), so the
 * window saves over exactly what it shows; `rowIds` is every row's id, in the order and under the filters of `rows`, sent
 * when there are more than the one page (the window draws the rest from the saved rows route, which has their values).
 */
export type TableResult = TableInput & { dataset: DataId; editable: boolean; sha?: string; rowIds?: string[] };

/** One piece of a text part. A value is a formula placeholder (`{{revenue}}`, `{{share:percent}}`). */
export type TextNode =
  | { t: 'text'; text: string; bold: boolean; italic: boolean }
  /** `href` is http, https or mailto only; it is opened through the host after the usual confirm. */
  | { t: 'link'; text: string; href: string; bold: boolean; italic: boolean }
  | { t: 'break' }
  /** `value` is null when it can't be worked out (`reason` says why); `ref` traces it: slot `value`, key `{ column: formula }`. */
  | { t: 'value'; formula: DataId; value: number | null; reason: string | null; format: ValueFormat; ref: TraceRef; bold: boolean; italic: boolean };

/** A text part: its style and nodes. `title` is empty (a text part has none). */
export type TextResult = { kind: 'text'; part: DataId; title: string; style: 'heading' | 'body' | 'note'; nodes: TextNode[] };

export type PartResultData = NumberResult | SeriesResult | DonutResult | TableResult | TextResult;
