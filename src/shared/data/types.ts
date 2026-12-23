// Data page domain types (documentation/specs/phase-4-data-technical.md AD-D3, AD-D12, AD-D14, AD-D17; T0-D).
//
// The shapes of the files a data page keeps (`data.json`, the rows envelope, saved rows, the service's live state)
// and of the values the routes in `src/shared/api.ts` carry. Types only: every file read from disk and every body
// is untrusted and is checked by its parser (`data-json.ts`, `rows.ts`) or route, never trusted from these types.
// No `node:` imports: the guest uses this module too.

import type { IsoDate } from '../types.ts';

/** An id matching `DATA_ID_PATTERN`, unique per kind (the spec's `Id`). */
export type DataId = string;

export const DATA_JSON_SCHEMA = 'design-chamber/data@1';
export const DATA_ROWS_SCHEMA = 'design-chamber/rows@1';
export const DATA_SAVED_SCHEMA = 'design-chamber/saved@1';
export const DATA_LIVE_SCHEMA = 'design-chamber/data-live@1';

export type CacheAge = '15m' | '1h' | '6h' | '1d' | '1w' | 'never';
export type ColumnType = 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'text' | 'yesno';
export type Bucket = 'day' | 'week' | 'month' | 'quarter' | 'year';

export type Column = {
  name: string;
  type: ColumnType;
  unit?: string;
  /** ISO 4217. */
  currency?: string;
  description?: string;
  /** For saved rows and filters. */
  allowed?: string[];
};

export type ReadOptions = {
  header?: boolean;
  delimiter?: ',' | ';' | '\t' | '|';
  decimal?: '.' | ',';
  dateOrder?: 'dmy' | 'mdy' | 'ymd';
  encoding?: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';
};

/** A source parameter: `name` matches `/^[a-z_][a-z0-9_]{0,31}$/`. */
export type Param = {
  name: string;
  type: 'date' | 'number' | 'text' | 'choice';
  choices?: string[];
  min?: string | number;
  max?: string | number;
  default: string | number;
};

export type Source =
  /** `path` is `sources/<name>`. */
  | { kind: 'file'; path: string; sheet?: string; jsonPath?: string; read?: ReadOptions }
  | { kind: 'web'; url: string; format: 'csv' | 'tsv' | 'json'; jsonPath?: string; params?: Param[] }
  /** `link`: http(s) to the table or sheet. */
  | { kind: 'agent'; tool: string; language: 'sql' | 'tool' | 'script'; query: string; params?: Param[]; connector?: string; link?: string }
  | { kind: 'saved' }
  /** `where` is the condition grammar (AD-D6). */
  | {
      kind: 'calc';
      from: DataId;
      where?: string;
      groupBy: { column: string; bucket?: Bucket }[];
      measures: { name: string; expr: string }[];
      sort?: { by: string; dir: 'asc' | 'desc' };
      limit?: number;
    };
export type SourceKind = Source['kind'];
/** A source the service fetches itself. */
export type WebSource = Extract<Source, { kind: 'web' }>;
/** A source that needs the user's approval before it runs: a web address, or a query run by the user's agent. */
export type LiveSource = Extract<Source, { kind: 'web' | 'agent' }>;

/**
 * The source kinds this build ships. `web` joins with WP-D4 and `agent` with WP-D5 (both Phase 5, moved from Phase 4 on 2026-12-21); until then the guide's
 * `[data-web]` and `[data-agent]` lines of `rules/reference/data.md` are filtered out (§12.1).
 */
export const DATA_SOURCE_KINDS_SHIPPED: readonly SourceKind[] = Object.freeze(['file', 'saved', 'calc', 'web', 'agent']);

export type Dataset = { id: DataId; title: string; description?: string; columns: Column[]; source: Source };

/** `explain` is required: plain words. */
export type Formula = { id: DataId; label: string; explain: string; expr: string; format?: 'number' | 'money' | 'percent' | 'compact' };

export type FilterKind = 'select' | 'multi' | 'date-range' | 'search';
export type FilterRule =
  /** select and multi. */
  | { values: 'column' }
  | { values: string[] }
  /** date-range, ISO dates. */
  | { from?: string; to?: string; presets?: ('7d' | '30d' | '90d' | 'month' | 'quarter' | 'year')[] }
  /** search: ≤ 100, the charset is fixed (AD-D12). */
  | { maxLength: number };
/**
 * A filter's value, by its kind (AD-D12): select and search a string, multi a list, date-range ISO dates. The spec
 * names this type without its shape; WP-D1b's `checkFilterValue` settles it.
 */
export type FilterValue = string | string[] | { from?: string; to?: string };
export type Filter = {
  id: DataId;
  label: string;
  kind: FilterKind;
  target: { dataset: DataId; column: string }[];
  rule: FilterRule;
  default?: FilterValue;
  asksSource?: { dataset: DataId; param: string };
};

export type Measure = { formula: DataId } | { expr: string };
export type XSpec = { column: string; bucket?: Bucket };

export type Part =
  | {
      id: DataId;
      kind: 'number';
      title: string;
      value: Measure;
      compare?: { value: Measure; label: string; goodWhen: 'up' | 'down' };
      target?: Measure;
      sparkline?: { dataset: DataId; x: XSpec; y: Measure };
      summary?: string;
    }
  | {
      id: DataId;
      kind: 'line' | 'area' | 'bar' | 'scatter' | 'combo';
      title: string;
      dataset: DataId;
      x: XSpec;
      y: { measure: Measure; label?: string; as?: 'bar' | 'line'; axis?: 'left' | 'right' }[];
      series?: { column: string };
      stacked?: boolean;
      horizontal?: boolean;
      summary: string;
    }
  | { id: DataId; kind: 'donut'; title: string; dataset: DataId; slice: { column: string }; value: Measure; summary: string }
  | {
      id: DataId;
      kind: 'table';
      title: string;
      dataset: DataId;
      columns: { column?: string; measure?: Measure; label?: string; format?: string; scale?: 'up-good' | 'down-good' | 'neutral' }[];
      sort?: { by: string; dir: 'asc' | 'desc' };
      /** Only on a saved dataset. */
      editable?: boolean;
    }
  | { id: DataId; kind: 'filter'; filter: DataId }
  /** `text` is the inline grammar (AD-D6). */
  | { id: DataId; kind: 'text'; style?: 'heading' | 'body' | 'note'; text: string };
export type PartKind = Part['kind'];

/** 1 or 2 parts. */
export type StoryStep = { id: DataId; title?: string; text: string; parts: DataId[]; filters?: Record<DataId, FilterValue> };

/** `data.json` (`design-chamber/data@1`, agent-owned, ≤ `DATA_JSON_MAX_BYTES`). Unknown keys are kept on every write. */
export type DataJson = {
  schema: typeof DATA_JSON_SCHEMA;
  description?: string;
  /** Default `follow`. */
  appearance?: 'light' | 'dark' | 'follow';
  /** The agent's default; the user's choice in live.json wins. */
  cacheAge?: CacheAge;
  datasets: Dataset[];
  formulas?: Formula[];
  filters?: Filter[];
  parts: Part[];
  /** Default: parts in order, numbers span 1, others 2. */
  layout?: { rows: { parts: { part: DataId; span: 1 | 2 | 3 | 4 }[] }[] };
  story?: StoryStep[];
};

export type RowValue = string | number | boolean | null;

/** `design-chamber/rows@1`: the agent's drop box (`incoming/<dataset>.json`) and, normalised, the service's store. */
export type RowsEnvelope = {
  schema: typeof DATA_ROWS_SCHEMA;
  dataset: DataId;
  /** `DATA_RUN_ID_PATTERN`, copied from a refresh request; null or absent while building. */
  run?: string | null;
  /** 64 hex, copied from the refresh request. */
  queryHash?: string;
  /** What was run, when not using `queryHash`. */
  query?: { tool: string; text: string; params?: Record<string, string | number> };
  /** Parameter values used (asks the source). */
  params?: Record<string, string | number>;
  ranAt?: IsoDate;
  startedBy?: 'refresh' | 'build' | 'scheduled-task' | 'chat';
  /** The tool's own verified mark, as text, ≤ 200. */
  verified?: string;
  columns: { name: string; type?: ColumnType }[];
  rows?: RowValue[][] | Record<string, RowValue>[];
  /** `/^[A-Za-z0-9._-]{1,120}\.(csv|tsv)$/` in `incoming/`. */
  rowsFile?: string;
};

/** The service's accepted copy (`.chamber/data/rows/<dataset>.json`): normalised to arrays, typed by the dataset. */
export type StoredRows = RowsEnvelope & { rows: RowValue[][]; meta: { by: 'web' | 'agent'; acceptedAt: IsoDate; sha256: string } };

/** `saved/<dataset>.json` (`design-chamber/saved@1`), ≤ `DATA_SAVED_ROWS_MAX` rows and `DATA_SAVED_BYTES_MAX` bytes. Row ids `/^s_[A-Za-z0-9]{10}$/`. */
export type SavedRowsFile = {
  schema: typeof DATA_SAVED_SCHEMA;
  dataset: DataId;
  rows: { id: string; values: Record<string, RowValue>; updated: IsoDate }[];
};

/** `.chamber/data/live.json` (`design-chamber/data-live@1`), service-owned and MAC'd (AD-D8). */
export type DataLive = {
  schema: typeof DATA_LIVE_SCHEMA;
  /**
   * The approval counter this record was written at (phase-5-data-plan.md §4.2, §5.2): a whole number from 0, absent in
   * a file from before Phase 5 and then read as 0. When it is lower than the page's number in `data-approvals.json`,
   * the approvals, the held rows and `refreshOnOpen` don't count; the rows and history still do.
   */
  seq: number;
  settings: { cacheAge: CacheAge | null; cacheAgeBySource: Record<DataId, CacheAge>; refreshOnOpen: boolean };
  /**
   * `canonical` is the approved text, each parameter's default included (`canonicalSource`), and `hash` its sha256.
   * `project`: the folder an approved query's refresh chat runs in, null when the page had none; absent on a web address, a
   * declined source and an approval from before it was kept, which asks again.
   */
  approvals: Record<DataId, { decision: 'approved' | 'declined'; hash: string; canonical: string; at: IsoDate; loopback: { host: string; port: number } | null; project?: string | null }>;
  /**
   * `read`: how the user had this source's answer read, absent when nothing was chosen. `params`: every parameter value the
   * rows were loaded with, defaults included; absent when they never said, or were kept by an older build.
   */
  rows: Record<DataId, { sha256: string; acceptedAt: IsoDate; by: 'web' | 'agent'; hash: string | null; run: string | null; startedBy: string | null; verified: string | null; count: number; read?: ReadOptions; params?: Record<string, string | number> }>;
  held: Record<DataId, { hash: string; canonical: string; reason: 'changed-query' | 'declined' | 'params'; at: IsoDate; count: number }>;
  /** ≤ `DATA_HISTORY_MAX`, newest first, never a value, a query or an address. */
  history: {
    at: IsoDate;
    what: 'approved' | 'declined' | 'removed-approval' | 'refreshed' | 'failed' | 'held' | 'discarded';
    dataset: DataId;
    by: 'click' | 'open' | 'approve' | 'agent' | 'scheduled-task';
    result?: string;
  }[];
  /** `project`: where it runs. The page's refreshes use it only while that is the page's project. */
  refreshChat: { sessionId: string; startedAt: IsoDate; project?: string } | null;
  /** The one-time "rows are saved in this folder" notice. */
  noticeShown: boolean;
  mac: string;
};

/**
 * Where a drawn number comes from (AD-D14): its part, which slot, and the key inside it. Key strings are capped at
 * 120. Carried by the guest in a WeakMap, never in a DOM attribute built from data.
 */
export type TraceRef = {
  part: DataId;
  slot: 'value' | 'compare' | 'target' | 'point' | 'cell';
  key: {
    series?: string;
    x?: string | number;
    row?: string;
    column?: string;
    /**
     * A grouped slice (a donut's Other): the names of the groups it stands for, at most `DATA_DONUT_SLICES_MAX`, each
     * ≤ 120, no repeats. The number traced is the sum of exactly these groups (and of the engine's own tail, `rest`).
     */
    members?: string[];
    /** The slice also holds the groups past the ones the engine names (its `other`). */
    rest?: true;
  };
};

/** A data comment's `type-anchor` (AD-D17), ≤ 4 KiB; `label` (≤ 120) is shown on the pin. */
export type DataCommentAnchor = {
  part: DataId;
  point: { series: string | null; x: string | number | null; row: string | null } | null;
  label: string;
};

/**
 * One part's computed result, by kind (`PartResult.data`), settled by WP-D1b in `result.ts`: the number, chart, donut
 * and table shapes are the scene's input shapes (`scene/types.ts`), so `data` goes to `layoutPart` as it is.
 */
export type { NumberResult, PartResultData, SeriesResult, DonutResult, TableResult, TextNode, TextResult } from './result.ts';
