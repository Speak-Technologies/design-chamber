// One page's query (documentation/specs/phase-4-data-technical.md AD-D6, AD-D7, AD-D12, AD-D14): the filters checked
// against their rules, calc datasets built, then each part worked out on its own, so one part that can't be worked out
// never fails the page. Results are capped by the limits before they leave: series, points, slices, table rows,
// filter options. Pure (the clock and yields come in through the budget); the service's engine wraps it with the
// dataset store, the memo and the byte cap.

import {
  DATA_CHART_POINTS_MAX,
  DATA_DATASETS_MAX,
  DATA_DONUT_SLICES_MAX,
  DATA_FILTER_OPTIONS_MAX,
  DATA_LABEL_MAX,
  DATA_SERIES_MAX,
  DATA_SHOW_ROWS_MAX,
  DATA_SUMMARY_MAX,
  DATA_TABLE_PAGE_ROWS,
  DATA_TEXT_MAX,
} from '../../limits.ts';
import type { DataResultsResponse, PartResult } from '../../api.ts';
import type { IsoDate } from '../../types.ts';
import { stripInvisible } from '../../display-text.ts';
import { bindMeasure, findColumn, type Bound, type Scope, type ScopeDataset, type Unit } from '../formula/bind.ts';
import { evaluate, usedRows, valueAt, type EvalEnv, type Frame, type Values } from '../formula/evaluate.ts';
import { shownName, type Ast } from '../formula/parse.ts';
import { isoOfDay } from '../read/values.ts';
import type { NumberResult, SeriesResult, DonutResult, TableResult, TextNode, TextResult } from '../result.ts';
import { formatValue, NA } from '../scene/format.ts';
import type { ChartSeries, TableColumnInput, ValueFormat } from '../scene/types.ts';
import { groupDigits } from '../read/bytes.ts';
import type { Bucket, Dataset, DataId, DataJson, Filter, FilterValue, Formula, Measure, Part, RowValue, TraceRef, XSpec } from '../types.ts';
import { type Budget, BudgetSpent, TICK_MASK } from './budget.ts';
import { buildCalc } from './build.ts';
import { checkFilterValue, columnValues, describeFilter, filterRows, isFiltered, type ActiveFilter, type Click } from './filters.ts';
import { COLLATE_MAX, groupRows, type GroupKey, type Grouping, type KeySpec } from './group.ts';
import { compareCodeUnits, sortIndexes } from './sort.ts';
import { rowIdOf, rowOfId, type DataTable } from './table.ts';
import { fillPlaceholders, parseInlineText, type ValueAs } from './text.ts';

// ---- input ----

export type LoadedDataset = { ok: true; table: DataTable; asOf: IsoDate | null; stale: boolean } | { ok: false; message: string };

export type PageInput = {
  definition: DataJson;
  /** Every file, saved, web and agent dataset: loaded, or why not. Calc datasets are built here. */
  datasets: ReadonlyMap<DataId, LoadedDataset>;
  /** The guest's filter values (checked here against each rule). */
  filters: Record<DataId, FilterValue>;
  clicks?: readonly Click[];
  view: 'dashboard' | 'story';
  step?: DataId;
  timeZone: string;
  locale: string;
  /** Built calc tables kept between queries by the engine (bounded there), keyed by what they were built from. */
  calcCache?: { get: (key: string) => DataTable | undefined; set: (key: string, table: DataTable) => void };
};

// ---- sentences ----

/**
 * "This number can't be worked out: <reason>." (AD-D6), the reason's first letter lowered unless it starts a name. The
 * first words follow the part's kind: a table "can't be drawn", a chart or donut "can't be drawn", a number "can't be
 * worked out" and any other part "can't be worked out" too.
 */
export const PART_ERROR = (reason: string, kind: string = 'number'): string => {
  const trimmed = reason.endsWith('.') ? reason.slice(0, -1) : reason;
  const lowered = /^[A-Z][a-z']/.test(trimmed) && !trimmed.startsWith('Design Chamber') ? `${trimmed.charAt(0).toLowerCase()}${trimmed.slice(1)}` : trimmed;
  const lead = kind === 'number' ? "This number can't be worked out" : kind === 'table' ? "This table can't be drawn" : kind === 'chart' ? "This chart can't be drawn" : "This part can't be worked out";
  return `${lead}: ${lowered}.`;
};

/** The word `PART_ERROR` takes for a part kind: charts and donuts are "chart". */
const sentenceKind = (kind: string): string => (kind === 'number' || kind === 'table' ? kind : kind === 'line' || kind === 'area' || kind === 'bar' || kind === 'scatter' || kind === 'combo' || kind === 'donut' ? 'chart' : 'part');
export const NO_ROWS = 'No rows match these filters.';
export const NO_DATA = 'No data yet.';
export const TOO_MANY_POINTS = 'This chart has too many points to draw. Ask the agent to group it.';
export const PART_GONE = "This part isn't on the page any more.";
export const PART_FAILED = "This part can't be worked out.";
/**
 * A traced value as "Exactly" shows it: float noise from adding many decimals is gone (15 significant digits at most).
 * A whole number Number holds exactly (a safe integer) is kept as it is, so a 16-digit id or total is never rounded.
 */
export const exactNumber = (value: number): number => (Number.isSafeInteger(value) || !Number.isFinite(value) ? value : Number(value.toPrecision(15)));

export const couldNotLoad = (title: string, reason: string): string => `Couldn't load ${shownName(title)}: ${reason.endsWith('.') ? reason.slice(0, -1) : reason}.`;
export const seriesNote = (shown: number, total: number): string => `Showing ${shown} of ${total.toLocaleString('en-US')} series. Ask the agent to group the rest.`;
export const BLANK_LABEL = 'Blank';

const cleanText = (text: unknown, max: number): string => {
  if (typeof text !== 'string') return '';
  const one = stripInvisible(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  return one.length > max ? one.slice(0, max) : one;
};

const NUMBER_FORMAT: ValueFormat = Object.freeze({ type: 'number' });

export const formatOf = (unit: Unit, as?: ValueAs | null): ValueFormat => {
  const type = unit.kind === 'money' ? 'money' : unit.kind === 'percent' ? 'percent' : unit.kind === 'date' ? 'date' : unit.kind === 'datetime' ? 'datetime' : 'number';
  return { type, ...(unit.currency === undefined ? {} : { currency: unit.currency }), ...(as == null ? {} : { as }), ...(unit.kind === 'datetime' && unit.noTimeZone === true ? { noTimeZone: true } : {}) };
};

/** A group key as a chart's x value, a slice's label or a series' name. */
const keyValue = (key: GroupKey): string | number | null => (key === null ? null : typeof key === 'boolean' ? (key ? 'yes' : 'no') : typeof key === 'string' ? key.slice(0, 120) : key);
const keyLabel = (key: GroupKey, type: string): string => {
  if (key === null) return BLANK_LABEL;
  if (typeof key === 'boolean') return key ? 'yes' : 'no';
  if (typeof key === 'number' && type === 'date') return isoOfDay(key);
  if (typeof key === 'number' && type === 'datetime') {
    const date = new Date(key);
    return Number.isNaN(date.getTime()) ? String(key) : date.toISOString();
  }
  return String(key).slice(0, 120);
};

/** A number's compare: when its value can't be worked out the engine's reason goes with it, so the card can say why. */
const compareOf = (at: { value: number | null; reason: string | null }, label: string, goodWhen: 'up' | 'down'): NonNullable<NumberResult['compare']> =>
  at.value === null && at.reason !== null && at.reason !== '' ? { value: null, label, goodWhen, reason: cleanText(at.reason, DATA_SUMMARY_MAX) } : { value: at.value, label, goodWhen };

type Problem = { state: PartResult['state']; message: string; /** Set when the message is a `PART_ERROR`: the run words it again by the part's kind. */ reason?: string };
/** A part's own error: the reason is kept so the run can word it by the part's kind (`PART_ERROR`). */
const failure = (reason: string): PartProblem => new PartProblem({ state: 'error', message: PART_ERROR(reason), reason });

class PartProblem extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem.message);
    this.problem = problem;
  }
}

// ---- the run ----

type Measured = { bound: Bound; label: string; formula: Formula | null; expr: string };

/** What one part reads and how its numbers were made: the result and what a trace needs to find a number again. */
type Built = {
  data: PartResult['data'];
  datasets: string[];
  trace: (ref: TraceRef) => Promise<TraceTarget | null>;
};

/** Where a number came from: the measure, the environment it ran in, and the groups that make it. */
export type TraceTarget = { measured: Measured | null; env: EvalEnv; groups: Uint8Array; raw: number | string | null; reason: string | null; format: ValueFormat | null; rows?: number[]; dataset?: string; columns?: string[]; rowsUsed?: number; group?: string };

export type TraceAnswer = {
  raw: number | string | null;
  reason: string | null;
  format: ValueFormat | null;
  dataset: { id: DataId; title: string };
  columns: string[];
  rowsUsed: number;
  rowsTotal: number;
  /** Row indexes of the dataset behind the number, the first `DATA_SHOW_ROWS_MAX`. */
  rows: number[];
  filters: string[];
  formula: { text: string; explain: string } | null;
  /** A grouped slice (a donut's Other): "Other: 5 groups: North, East, South, West and Central" (the first 8 named). */
  group?: string;
};

/** How many of a grouped slice's groups its trace names before "and N more". */
export const TRACE_GROUP_NAMES_MAX = 8;

/** "Other: 12 groups: A, B, C, D, E, F, G, H and 4 more", or with every name when they all fit. */
export const otherGroupSentence = (names: readonly string[], count: number): string => {
  const shown = names.slice(0, TRACE_GROUP_NAMES_MAX).map((name) => name || 'n/a');
  const more = count - shown.length;
  const list = more > 0 ? `${shown.join(', ')} and ${groupDigits(more)} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1) ?? ''}` : (shown[0] ?? '');
  return `Other: ${groupDigits(count)} ${count === 1 ? 'group' : 'groups'}: ${list}`;
};

export class PageRun {
  readonly input: PageInput;
  readonly budget: Budget;
  private readonly defs = new Map<string, Dataset>();
  private readonly formulaDefs = new Map<string, Formula>();
  private readonly tables = new Map<string, LoadedDataset>();
  private readonly selections = new Map<string, Int32Array>();
  private readonly formulaValues = new Map<string, { value: number | null; reason: string | null; unit: Unit }>();
  private scopeDatasets = new Map<string, ScopeDataset>();
  private active: ActiveFilter[] = [];
  readonly rejected: { filter: DataId; message: string }[] = [];
  private readonly clicks: Click[];
  private prepared = false;

  constructor(input: PageInput, budget: Budget) {
    this.input = input;
    this.budget = budget;
    for (const dataset of input.definition.datasets ?? []) if (!this.defs.has(dataset.id)) this.defs.set(dataset.id, dataset);
    for (const formula of input.definition.formulas ?? []) if (!this.formulaDefs.has(formula.id)) this.formulaDefs.set(formula.id, formula);
    this.clicks = (input.clicks ?? []).filter((click) => typeof click?.column === 'string' && typeof click.value === 'string').slice(0, 10);
  }

  // ---- preparing ----

  /** Builds calc datasets, sets the scope and checks the filters. Idempotent. */
  async prepare(): Promise<void> {
    if (this.prepared) return;
    for (const [id, dataset] of this.defs) {
      if (dataset.source.kind === 'calc') continue;
      this.tables.set(id, this.input.datasets.get(id) ?? { ok: false, message: 'it has no rows yet' });
    }
    // Filters first, so a calculation reads its source after them; a filter aimed at a calc dataset whose rule lists
    // the column's values is checked again once the calculations exist.
    const deferred = await this.checkFilters(this.input.definition.filters ?? [], true);
    for (const [id, dataset] of this.defs) if (dataset.source.kind === 'calc') await this.calc(id, []);
    if (deferred.length > 0) {
      await this.checkFilters(deferred, false);
      // Only the calc datasets' own rows can change: their sources were read before.
      for (const [id, dataset] of this.defs) if (dataset.source.kind === 'calc') this.selections.delete(id);
    }
    const scope = new Map<string, ScopeDataset>();
    for (const [id, dataset] of this.defs) {
      const loaded = this.tables.get(id);
      scope.set(id, loaded?.ok === true ? { id, title: dataset.title, columns: loaded.table.columns } : { id, title: dataset.title, columns: dataset.columns });
    }
    this.scopeDatasets = scope;
    this.prepared = true;
  }

  private loadedTables(): Map<string, DataTable> {
    const out = new Map<string, DataTable>();
    for (const [id, loaded] of this.tables) if (loaded.ok) out.set(id, loaded.table);
    return out;
  }

  /**
   * Checks filter values against their rules and keeps the ones that pass. On the first pass a refused value of a
   * filter aimed at a calc dataset is handed back to be checked again once the calculations exist. A story step's own
   * `filters` are not read here: whoever asks for a step sends them as its values (`data/step-filters.ts`).
   */
  private async checkFilters(filters: readonly Filter[], first: boolean): Promise<Filter[]> {
    const deferred: Filter[] = [];
    const given = this.input.filters ?? {};
    const tables = this.loadedTables();
    for (const filter of filters) {
      const fromBody = Object.hasOwn(given, filter.id);
      const raw: unknown = fromBody ? given[filter.id] : filter.default;
      if (raw === undefined) continue;
      const needsColumn = (filter.kind === 'select' || filter.kind === 'multi') && (filter.rule as { values?: unknown }).values === 'column';
      const values = needsColumn ? (await columnValues(filter, tables, this.budget, Number.MAX_SAFE_INTEGER)).all : null;
      const checked = checkFilterValue(filter, raw, values);
      if (checked.ok) {
        if (checked.value !== null) this.active.push({ filter, value: checked.value });
        continue;
      }
      if (first && needsColumn && filter.target.some((target) => this.defs.get(target.dataset)?.source.kind === 'calc')) {
        deferred.push(filter);
        continue;
      }
      if (fromBody) this.rejected.push({ filter: filter.id, message: checked.message });
      if (filter.default !== undefined) {
        const fallback = checkFilterValue(filter, filter.default, values);
        if (fallback.ok && fallback.value !== null) this.active.push({ filter, value: fallback.value });
        // The page's own default that the data doesn't take is refused like any value, so nothing names it as on. Not
        // with no rows to look in (the cause is said elsewhere), and not for a filter that asks the source.
        else if (!fromBody && !fallback.ok && filter.asksSource === undefined && this.hasRows(filter)) this.rejected.push({ filter: filter.id, message: fallback.message });
      }
    }
    return deferred;
  }

  /** Whether any source this filter narrows (through its calculations) has rows. */
  private hasRows(filter: Filter): boolean {
    return filter.target.some((target) => {
      let id = target.dataset;
      for (let step = 0; step < DATA_DATASETS_MAX; step += 1) {
        const source = this.defs.get(id)?.source;
        if (source?.kind !== 'calc') break;
        id = source.from;
      }
      const loaded = this.tables.get(id);
      return loaded?.ok === true && loaded.table.store.rowCount > 0;
    });
  }

  /** Builds one calc dataset (and the ones it reads), once per run. */
  private async calc(id: string, path: string[]): Promise<LoadedDataset> {
    const known = this.tables.get(id);
    if (known !== undefined) return known;
    const dataset = this.defs.get(id);
    if (dataset === undefined) return { ok: false, message: 'there is no such dataset' };
    if (dataset.source.kind !== 'calc') return this.tables.get(id) ?? { ok: false, message: 'it has no rows yet' };
    const fail = (message: string): LoadedDataset => {
      const out: LoadedDataset = { ok: false, message };
      this.tables.set(id, out);
      return out;
    };
    if (path.includes(id) || path.length > DATA_DATASETS_MAX) return fail(`the calculation reads itself: ${[...path, id].map(shownName).join(' → ')}`);
    const fromId = dataset.source.from;
    const from = this.defs.get(fromId)?.source.kind === 'calc' ? await this.calc(fromId, [...path, id]) : (this.tables.get(fromId) ?? { ok: false as const, message: `there's no dataset called "${shownName(fromId)}"` });
    if (!from.ok) return fail(this.defs.has(fromId) ? `${shownName(this.defs.get(fromId)?.title ?? fromId)} couldn't be loaded` : from.message);
    // Filters aimed at the source apply before the calculation.
    const filtersKey = JSON.stringify(this.activeFor(fromId).map((one) => [one.filter.id, one.value]));
    const key = `${from.table.hash}\u0000${JSON.stringify(dataset.source)}\u0000${filtersKey}\u0000${this.input.timeZone}\u0000${JSON.stringify(this.formulasJson())}`;
    const cached = this.input.calcCache?.get(key);
    if (cached !== undefined) {
      const out: LoadedDataset = { ok: true, table: cached, asOf: from.asOf, stale: from.stale };
      this.tables.set(id, out);
      return out;
    }
    const scope: Scope = { datasets: new Map([[fromId, { id: fromId, title: from.table.title, columns: from.table.columns }]]), formulas: this.formulaScope(), dataset: fromId, timeZone: this.input.timeZone };
    const sel = await this.selectionOf(from.table);
    const built = await buildCalc(dataset, from.table, sel, scope, this.input.timeZone, this.budget, `calc:${key}`);
    if (!built.ok) return fail(built.message);
    this.input.calcCache?.set(key, built.table);
    const out: LoadedDataset = { ok: true, table: built.table, asOf: from.asOf, stale: from.stale };
    this.tables.set(id, out);
    return out;
  }

  private formulasJson(): unknown[] {
    return [...this.formulaDefs.values()].map((formula) => [formula.id, formula.expr]);
  }

  private formulaScope(): Map<string, { id: string; expr: string }> {
    const out = new Map<string, { id: string; expr: string }>();
    for (const formula of this.formulaDefs.values()) out.set(formula.id, { id: formula.id, expr: formula.expr });
    return out;
  }

  private scope(dataset: string | null): Scope {
    return { datasets: this.scopeDatasets, formulas: this.formulaScope(), dataset, timeZone: this.input.timeZone };
  }

  private activeFor(ds: string): ActiveFilter[] {
    return this.active.filter((one) => one.filter.target.some((target) => target.dataset === ds));
  }

  private async selectionOf(table: DataTable): Promise<Int32Array> {
    const known = this.selections.get(table.id);
    if (known !== undefined) return known;
    const sel = await filterRows(table, this.activeFor(table.id), this.clicks, this.input.timeZone, this.budget);
    this.selections.set(table.id, sel);
    return sel;
  }

  /** A loaded dataset or the part's problem. */
  private loaded(ds: string): DataTable {
    const loaded = this.tables.get(ds);
    if (loaded === undefined) throw failure(`there's no dataset called "${shownName(ds)}"`);
    if (!loaded.ok) throw new PartProblem({ state: 'empty', message: couldNotLoad(this.defs.get(ds)?.title ?? ds, loaded.message) });
    return loaded.table;
  }

  /** Throws the part's state when every dataset it reads has no rows after filters. */
  private async needRows(datasets: readonly string[]): Promise<void> {
    if (datasets.length === 0) return;
    let filtered = false;
    for (const ds of datasets) {
      const table = this.loaded(ds);
      if ((await this.selectionOf(table)).length > 0) return;
      if (isFiltered(table, this.activeFor(ds), this.clicks) && table.store.rowCount > 0) filtered = true;
    }
    throw new PartProblem(filtered ? { state: 'no-rows', message: NO_ROWS } : { state: 'empty', message: NO_DATA });
  }

  private measure(m: Measure | undefined, dataset: string | null, fallbackLabel: string): Measured {
    if (m === undefined || m === null || typeof m !== 'object') throw failure('the part has no measure');
    let source: string | Ast;
    let formula: Formula | null = null;
    let expr: string;
    let label: string;
    if ('formula' in m && typeof m.formula === 'string') {
      formula = this.formulaDefs.get(m.formula) ?? null;
      if (formula === null) throw failure(`there's no formula called "${shownName(m.formula)}"`);
      source = { t: 'ref', name: m.formula, qual: null, at: 0 };
      expr = formula.expr;
      label = cleanText(formula.label, DATA_LABEL_MAX) || fallbackLabel;
    } else if ('expr' in m && typeof m.expr === 'string') {
      source = m.expr;
      expr = m.expr;
      label = fallbackLabel;
    } else throw failure('the part has no measure');
    const bound = bindMeasure(source, this.scope(dataset));
    if (!bound.ok) throw failure(bound.error.message);
    return { bound: bound.bound, label, formula, expr };
  }

  private async oneValueEnv(datasets: readonly string[]): Promise<EvalEnv> {
    const frames = new Map<string, Frame>();
    for (const ds of datasets) {
      const loaded = this.tables.get(ds);
      if (loaded?.ok !== true) continue;
      const sel = await this.selectionOf(loaded.table);
      frames.set(ds, { table: loaded.table, sel, gid: new Int32Array(sel.length), groups: 1, partition: null });
    }
    return { frames, grouped: null, budget: this.budget };
  }

  private async groupedFrame(ds: string, specs: KeySpec[], partitionBy: number | null): Promise<{ frame: Frame; grouping: Grouping }> {
    const table = this.loaded(ds);
    const sel = await this.selectionOf(table);
    const grouping = await groupRows(table, sel, specs, this.input.timeZone, this.budget);
    let partition: Int32Array | null = null;
    if (partitionBy !== null) {
      partition = new Int32Array(grouping.count);
      const codes = new Map<GroupKey, number>();
      for (let g = 0; g < grouping.count; g += 1) {
        const key = grouping.keys[g]?.[partitionBy] ?? null;
        let code = codes.get(key);
        if (code === undefined) {
          code = codes.size;
          codes.set(key, code);
        }
        partition[g] = code;
      }
    }
    return { frame: { table, sel, gid: grouping.gid, groups: grouping.count, partition }, grouping };
  }

  private keySpec(ds: string, x: XSpec | { column: string; bucket?: Bucket }): { spec: KeySpec; type: string; format: ValueFormat } {
    const table = this.loaded(ds);
    const col = findColumn({ id: ds, title: table.title, columns: table.columns }, x.column);
    if (col < 0) throw failure(`${shownName(table.title)} has no column called "${shownName(x.column)}"`);
    const column = table.columns[col];
    const type = column?.type ?? 'text';
    const bucketed = x.bucket !== undefined && (type === 'date' || type === 'datetime');
    const format: ValueFormat = bucketed ? { type: 'date', bucket: x.bucket } : type === 'yesno' ? { type: 'text' } : { type, ...(column?.currency === undefined ? {} : { currency: column.currency }), ...(type === 'datetime' && column?.noTimeZone === true ? { noTimeZone: true } : {}) };
    return { spec: bucketed ? { col, bucket: x.bucket } : { col }, type: bucketed ? 'date' : type, format };
  }

  /** A formula's value for the whole page (filters applied), once per run. */
  async formulaValue(id: string): Promise<{ value: number | null; reason: string | null; unit: Unit }> {
    const known = this.formulaValues.get(id);
    if (known !== undefined) return known;
    let out: { value: number | null; reason: string | null; unit: Unit };
    const formula = this.formulaDefs.get(id);
    if (formula === undefined) out = { value: null, reason: `There's no formula called "${shownName(id)}".`, unit: { kind: 'number' } };
    else {
      const bound = bindMeasure({ t: 'ref', name: id, qual: null, at: 0 }, this.scope(null));
      if (!bound.ok) out = { value: null, reason: bound.error.message, unit: { kind: 'number' } };
      else {
        const failed = bound.bound.datasets.map((ds) => this.tables.get(ds)).find((one) => one?.ok !== true);
        if (failed !== undefined) out = { value: null, reason: failed?.ok === false ? failed.message : 'A dataset it reads isn\'t loaded.', unit: bound.bound.unit };
        else {
          const values = await evaluate(bound.bound.e, await this.oneValueEnv(bound.bound.datasets));
          out = { ...valueAt(values, 0), unit: bound.bound.unit };
        }
      }
    }
    this.formulaValues.set(id, out);
    return out;
  }

  /** A summary or title with its placeholders written as the scene would write them. */
  private async filled(text: string | undefined, max: number): Promise<string> {
    if (typeof text !== 'string' || text === '') return '';
    const ids = new Set<string>();
    fillPlaceholders(text, (formula) => {
      ids.add(formula);
      return '';
    });
    const values = new Map<string, { value: number | null; unit: Unit }>();
    for (const id of ids) values.set(id, await this.formulaValue(id));
    const filled = fillPlaceholders(text, (formula, as) => {
      const one = values.get(formula);
      if (one === undefined || one.value === null) return NA;
      return formatValue(one.value, formatOf(one.unit, as ?? this.formulaDefs.get(formula)?.format ?? null), { locale: this.input.locale, timeZone: this.input.timeZone });
    });
    return cleanText(filled, max);
  }

  // ---- parts ----

  /** Works out one part. Never throws, except `BudgetSpent` (the engine says the budget sentence for the rest). */
  async runPart(part: Part): Promise<PartResult & { datasets: string[] }> {
    const base = { part: part.id, asOf: null as IsoDate | null, stale: false };
    try {
      await this.prepare();
      const built = await this.build(part);
      let asOf: IsoDate | null = null;
      let stale = false;
      for (const ds of built.datasets) {
        const loaded = this.tables.get(ds);
        if (loaded?.ok !== true) continue;
        if (loaded.asOf !== null && (asOf === null || loaded.asOf < asOf)) asOf = loaded.asOf;
        stale ||= loaded.stale;
      }
      return { ...base, state: 'ok', message: null, asOf, stale, data: built.data, datasets: built.datasets };
    } catch (error) {
      if (error instanceof BudgetSpent) throw error;
      if (error instanceof PartProblem) return { ...base, state: error.problem.state, message: error.problem.reason === undefined ? error.problem.message : PART_ERROR(error.problem.reason, sentenceKind(part.kind)), data: null, datasets: [] };
      return { ...base, state: 'error', message: PART_FAILED, data: null, datasets: [] };
    }
  }

  private async build(part: Part): Promise<Built> {
    switch (part.kind) {
      case 'number':
        return this.numberPart(part);
      case 'line':
      case 'area':
      case 'bar':
      case 'scatter':
      case 'combo':
        return this.chartPart(part);
      case 'donut':
        return this.donutPart(part);
      case 'table':
        return this.tablePart(part);
      case 'text':
        return this.textPart(part);
      case 'filter':
        return { data: null, datasets: [], trace: async () => null };
      default:
        throw new PartProblem({ state: 'error', message: PART_FAILED });
    }
  }

  private failedDataset(bound: Bound): void {
    for (const ds of bound.datasets) this.loaded(ds);
  }

  private async numberPart(part: Part & { kind: 'number' }): Promise<Built> {
    const spark = part.sparkline;
    const context = spark?.dataset ?? null;
    const value = this.measure(part.value, context, cleanText(part.title, DATA_LABEL_MAX));
    const compare = part.compare === undefined ? null : this.measure(part.compare.value, context, cleanText(part.compare.label, DATA_LABEL_MAX));
    const target = part.target === undefined ? null : this.measure(part.target, context, 'Target');
    const measures = [value, compare, target].filter((one): one is Measured => one !== null);
    for (const one of measures) this.failedDataset(one.bound);
    const datasets = [...new Set(measures.flatMap((one) => one.bound.datasets))];
    let sparkEnv: EvalEnv | null = null;
    let sparkValues: (number | null)[] | null = null;
    if (spark !== undefined) {
      const ds = spark.dataset;
      this.loaded(ds);
      if (!datasets.includes(ds)) datasets.push(ds);
      const { spec } = this.keySpec(ds, spark.x);
      const { frame } = await this.groupedFrame(ds, [spec], null);
      sparkEnv = { frames: new Map([[ds, frame]]), grouped: ds, budget: this.budget };
      const y = this.measure(spark.y, ds, 'Sparkline');
      this.failedDataset(y.bound);
      const values = await evaluate(y.bound.e, sparkEnv);
      sparkValues = Array.from({ length: frame.groups }, (_, g) => valueAt(values, g).value);
    }
    await this.needRows(datasets);
    /** A measure with window functions runs over the sparkline's groups and shows the last one. */
    const run = async (one: Measured): Promise<{ values: Values; env: EvalEnv; group: number }> => {
      if (one.bound.windows && sparkEnv !== null) {
        const groups = sparkEnv.frames.get(sparkEnv.grouped ?? '')?.groups ?? 0;
        return { values: await evaluate(one.bound.e, sparkEnv), env: sparkEnv, group: Math.max(0, groups - 1) };
      }
      const env = await this.oneValueEnv(one.bound.datasets);
      return { values: await evaluate(one.bound.e, env), env, group: 0 };
    };
    const main = await run(value);
    const mainValue = valueAt(main.values, main.group);
    const compared = compare === null ? null : await run(compare);
    const targeted = target === null ? null : await run(target);
    const formatFor = (one: Measured): ValueFormat => formatOf(one.bound.unit, one.formula?.format ?? null);
    const data: NumberResult = {
      kind: 'number',
      part: part.id,
      title: cleanText(part.title, DATA_LABEL_MAX),
      summary: (await this.filled(part.summary, DATA_SUMMARY_MAX)) || null,
      value: mainValue.value,
      format: formatFor(value),
      compare: part.compare === undefined || compared === null ? null : compareOf(valueAt(compared.values, compared.group), cleanText(part.compare.label, DATA_LABEL_MAX), part.compare.goodWhen === 'down' ? 'down' : 'up'),
      target: targeted === null ? null : { value: valueAt(targeted.values, targeted.group).value },
      sparkline: sparkValues === null ? null : { values: sparkValues },
    };
    type Ran = { measured: Measured; ran: { values: Values; env: EvalEnv; group: number } };
    const traced: Record<'value' | 'compare' | 'target', Ran | null> = {
      value: { measured: value, ran: main },
      compare: compare === null || compared === null ? null : { measured: compare, ran: compared },
      target: target === null || targeted === null ? null : { measured: target, ran: targeted },
    };
    return {
      data,
      datasets,
      trace: async (ref) => {
        const pick = ref.slot === 'value' || ref.slot === 'compare' || ref.slot === 'target' ? traced[ref.slot] : null;
        if (pick === null) return null;
        const { measured, ran } = pick;
        const groups = new Uint8Array(ran.values.v.length);
        groups[ran.group] = 1;
        const one = valueAt(ran.values, ran.group);
        return { measured, env: ran.env, groups, raw: one.value, reason: one.reason, format: formatFor(measured) };
      },
    };
  }

  private async chartPart(part: Part & { kind: 'line' | 'area' | 'bar' | 'scatter' | 'combo' }): Promise<Built> {
    const ds = part.dataset;
    this.loaded(ds);
    const ys = Array.isArray(part.y) ? part.y : [];
    if (ys.length === 0) throw failure('the chart has no measure');
    const measures = ys.map((y, n) => ({ y, measured: this.measure(y.measure, ds, cleanText(y.label, DATA_LABEL_MAX) || `Value ${n + 1}`) }));
    for (const one of measures) {
      if (typeof one.y.label === 'string' && one.y.label !== '') one.measured.label = cleanText(one.y.label, DATA_LABEL_MAX);
      this.failedDataset(one.measured.bound);
    }
    await this.needRows([ds]);
    const x = this.keySpec(ds, part.x);
    const series = part.series === undefined ? null : this.keySpec(ds, { column: part.series.column });
    const specs = series === null ? [x.spec] : [x.spec, series.spec];
    const { frame, grouping } = await this.groupedFrame(ds, specs, series === null ? null : 1);
    // x values and series values in key order.
    const xKeys: GroupKey[] = [];
    const xOf = new Int32Array(grouping.count);
    const seriesKeys = new Map<GroupKey, number>();
    for (let g = 0; g < grouping.count; g += 1) {
      const key = grouping.keys[g]?.[0] ?? null;
      if (xKeys.length === 0 || xKeys[xKeys.length - 1] !== key) xKeys.push(key);
      xOf[g] = xKeys.length - 1;
      if (series !== null) {
        const s = grouping.keys[g]?.[1] ?? null;
        if (!seriesKeys.has(s)) seriesKeys.set(s, seriesKeys.size);
      }
    }
    const sOf = new Int32Array(grouping.count);
    const seriesList = series === null ? [null] : await this.sortedKeys([...seriesKeys.keys()]);
    if (series !== null) {
      const index = new Map(seriesList.map((key, i) => [key, i]));
      for (let g = 0; g < grouping.count; g += 1) sOf[g] = index.get(grouping.keys[g]?.[1] ?? null) ?? 0;
    }
    const shownSeries = Math.min(DATA_SERIES_MAX, seriesList.length);
    if (xKeys.length * shownSeries * measures.length > DATA_CHART_POINTS_MAX) throw new PartProblem({ state: 'too-many', message: TOO_MANY_POINTS });
    const env: EvalEnv = { frames: new Map([[ds, frame]]), grouped: ds, budget: this.budget };
    const groupAt = new Map<string, number>();
    for (let g = 0; g < grouping.count; g += 1) groupAt.set(`${xOf[g]},${sOf[g]}`, g);
    type Line = { name: string; measure: number; s: number; values: (number | null)[]; total: number };
    const lines: Line[] = [];
    for (let m = 0; m < measures.length; m += 1) {
      const one = measures[m] as (typeof measures)[number];
      const values = await evaluate(one.measured.bound.e, env);
      for (let s = 0; s < seriesList.length; s += 1) {
        const points: (number | null)[] = new Array<number | null>(xKeys.length).fill(null);
        let total = 0;
        for (let xi = 0; xi < xKeys.length; xi += 1) {
          const g = groupAt.get(`${xi},${s}`);
          if (g === undefined) continue;
          const v = valueAt(values, g).value;
          points[xi] = v;
          if (v !== null) total += Math.abs(v);
        }
        const seriesName = series === null ? one.measured.label : keyLabel(seriesList[s] ?? null, series.type);
        const name = series !== null && measures.length > 1 ? `${one.measured.label}: ${seriesName}` : seriesName;
        lines.push({ name: cleanText(name, 120), measure: m, s, values: points, total });
      }
    }
    // Two series whose names read the same (they differ only by characters nobody sees, or two measures share a
    // label) get a number, so the legend tells them apart and a point traces to its own series.
    const taken = new Set<string>();
    for (const line of lines) {
      let name = line.name;
      for (let n = 2; taken.has(name); n += 1) {
        const suffix = ` (${n})`;
        name = `${line.name.slice(0, 120 - suffix.length)}${suffix}`;
      }
      taken.add(name);
      line.name = name;
    }
    const notes: string[] = [];
    let kept = lines;
    if (series !== null && seriesList.length > DATA_SERIES_MAX) {
      // The biggest series by total (ties in key order), kept in key order.
      const bySize = [...new Set(lines.map((line) => line.s))]
        .map((s) => ({ s, total: lines.filter((line) => line.s === s).reduce((sum, line) => sum + line.total, 0) }))
        .sort((a, b) => b.total - a.total || a.s - b.s)
        .slice(0, DATA_SERIES_MAX)
        .map((one) => one.s);
      const keep = new Set(bySize);
      kept = lines.filter((line) => keep.has(line.s));
      notes.push(seriesNote(DATA_SERIES_MAX, seriesList.length));
    }
    const left = measures.find((one) => one.y.axis !== 'right') ?? measures[0];
    const right = part.kind === 'combo' ? measures.find((one) => one.y.axis === 'right') : undefined;
    const chartSeries: ChartSeries[] = kept.map((line) => {
      const y = measures[line.measure]?.y;
      return { name: line.name, values: line.values, ...(y?.as === 'bar' || y?.as === 'line' ? { as: y.as } : {}), ...(part.kind === 'combo' && (y?.axis === 'left' || y?.axis === 'right') ? { axis: y.axis } : {}) };
    });
    const data: SeriesResult = {
      kind: 'chart',
      chart: part.kind,
      part: part.id,
      title: cleanText(part.title, DATA_LABEL_MAX),
      summary: (await this.filled(part.summary, DATA_SUMMARY_MAX)) || null,
      ...(part.stacked === true ? { stacked: true } : {}),
      ...(part.horizontal === true ? { horizontal: true } : {}),
      x: { label: x.type === 'date' && part.x.bucket !== undefined ? cleanText(part.x.column, DATA_LABEL_MAX) : cleanText(part.x.column, DATA_LABEL_MAX), format: x.format, values: xKeys.map(keyValue) },
      series: chartSeries,
      y: { ...(left === undefined ? {} : { label: left.measured.label }), format: left === undefined ? NUMBER_FORMAT : formatOf(left.measured.bound.unit, left.measured.formula?.format ?? null) },
      y2: right === undefined ? null : { label: right.measured.label, format: formatOf(right.measured.bound.unit, right.measured.formula?.format ?? null) },
      ...(notes.length > 0 ? { notes } : {}),
    };
    return {
      data,
      datasets: [ds],
      trace: async (ref) => {
        if (ref.slot !== 'point') return null;
        const line = ref.key.series === undefined ? (kept.length === 1 ? kept[0] : undefined) : kept.find((one) => one.name === ref.key.series);
        if (line === undefined) return null;
        const xi = xKeys.findIndex((key) => keyValue(key) === ref.key.x || (ref.key.x === undefined && key === null));
        const g = xi < 0 ? undefined : groupAt.get(`${xi},${line.s}`);
        if (g === undefined) return null;
        const one = measures[line.measure] as (typeof measures)[number];
        const values = await evaluate(one.measured.bound.e, env);
        const groups = new Uint8Array(frame.groups);
        groups[g] = 1;
        const v = valueAt(values, g);
        return { measured: one.measured, env, groups, raw: v.value, reason: v.reason, format: formatOf(one.measured.bound.unit, one.measured.formula?.format ?? null) };
      },
    };
  }

  /** Distinct keys in key order (numbers ascending, text alphabetical, blank last). */
  private async sortedKeys(keys: GroupKey[]): Promise<GroupKey[]> {
    const order = Int32Array.from(keys.keys());
    const collator = keys.length <= COLLATE_MAX ? new Intl.Collator('en', { numeric: true }) : null;
    await sortIndexes(
      order,
      (a, b) => {
        const x = keys[a] ?? null;
        const y = keys[b] ?? null;
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        if (typeof x === 'string' && typeof y === 'string') return (collator?.compare(x, y) ?? 0) || compareCodeUnits(x, y);
        return Number(x) - Number(y);
      },
      this.budget,
    );
    return Array.from(order, (i) => keys[i] ?? null);
  }

  private async donutPart(part: Part & { kind: 'donut' }): Promise<Built> {
    const ds = part.dataset;
    this.loaded(ds);
    const measured = this.measure(part.value, ds, cleanText(part.title, DATA_LABEL_MAX));
    this.failedDataset(measured.bound);
    await this.needRows([ds]);
    const slice = this.keySpec(ds, { column: part.slice?.column ?? '' });
    const { frame, grouping } = await this.groupedFrame(ds, [slice.spec], null);
    const env: EvalEnv = { frames: new Map([[ds, frame]]), grouped: ds, budget: this.budget };
    const values = await evaluate(measured.bound.e, env);
    const order = Int32Array.from({ length: grouping.count }, (_, g) => g);
    await sortIndexes(order, (a, b) => {
      const x = valueAt(values, a).value;
      const y = valueAt(values, b).value;
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return y - x;
    }, this.budget);
    const keptGroups = Array.from(order.subarray(0, DATA_DONUT_SLICES_MAX));
    const rest = Array.from(order.subarray(DATA_DONUT_SLICES_MAX));
    let other: number | null = null;
    for (const g of rest) {
      const v = valueAt(values, g).value;
      if (v !== null) other = (other ?? 0) + v;
    }
    const labels = keptGroups.map((g) => cleanText(keyLabel(grouping.keys[g]?.[0] ?? null, slice.type), 120));
    const format = formatOf(measured.bound.unit, measured.formula?.format ?? null);
    const data: DonutResult = {
      kind: 'donut',
      part: part.id,
      title: cleanText(part.title, DATA_LABEL_MAX),
      summary: (await this.filled(part.summary, DATA_SUMMARY_MAX)) || null,
      slices: keptGroups.map((g, i) => ({ label: labels[i] ?? '', value: valueAt(values, g).value })),
      other: rest.length === 0 ? null : other,
      format,
    };
    return {
      data,
      datasets: [ds],
      trace: async (ref) => {
        const groups = new Uint8Array(frame.groups);
        let raw: number | null = null;
        if (ref.slot === 'value') {
          groups.fill(1);
          for (let g = 0; g < frame.groups; g += 1) raw = (raw ?? 0) + (valueAt(values, g).value ?? 0);
        } else if (ref.slot === 'point' && (ref.key.members !== undefined || ref.key.rest === true)) {
          // A grouped slice (the scene's Other): exactly the groups it names, and the engine's tail when it says so. A
          // name that is no longer one of the page's groups means the slice is gone, never a guess.
          const names: string[] = [];
          let count = 0;
          for (const name of ref.key.members ?? []) {
            const at = labels.indexOf(name);
            if (at < 0) return null;
            const g = keptGroups[at] as number;
            if (groups[g] === 1) continue;
            groups[g] = 1;
            count += 1;
            names.push(labels[at] ?? '');
            const v = valueAt(values, g).value;
            if (v !== null) raw = (raw ?? 0) + v;
          }
          if (ref.key.rest === true) {
            if (rest.length === 0) return null;
            for (const g of rest) {
              groups[g] = 1;
              if (names.length < TRACE_GROUP_NAMES_MAX) names.push(cleanText(keyLabel(grouping.keys[g]?.[0] ?? null, slice.type), 120));
            }
            count += rest.length;
            if (other !== null) raw = (raw ?? 0) + other;
          }
          if (count === 0) return null;
          return { measured, env, groups, raw, reason: raw === null ? 'There are no values to work with here.' : null, format, group: otherGroupSentence(names, count) };
        } else if (ref.slot === 'point') {
          const at = labels.indexOf(String(ref.key.x ?? ''));
          if (at >= 0) {
            const g = keptGroups[at] as number;
            groups[g] = 1;
            raw = valueAt(values, g).value;
          } else if (ref.key.x === 'Other' && rest.length > 0) {
            // A ref from before grouped slices named their members (a saved comment): the engine's own tail.
            for (const g of rest) groups[g] = 1;
            raw = other;
          } else return null;
        } else return null;
        return { measured, env, groups, raw, reason: raw === null ? 'There are no values to work with here.' : null, format };
      },
    };
  }

  private async tablePart(part: Part & { kind: 'table' }): Promise<Built> {
    const ds = part.dataset;
    const table = this.loaded(ds);
    const entries = Array.isArray(part.columns) ? part.columns : [];
    if (entries.length === 0) throw failure('the table has no columns');
    const scopeDs = { id: ds, title: table.title, columns: table.columns };
    type Col = { kind: 'column'; col: number; name: string; label?: string; format: ValueFormat; scale?: TableColumnInput['scale'] } | { kind: 'measure'; measured: Measured; name: string; label?: string; format: ValueFormat; scale?: TableColumnInput['scale'] };
    const used = new Set<string>();
    const unique = (name: string): string => {
      let out = name;
      for (let n = 2; used.has(out.toLowerCase()); n += 1) out = `${name} (${n})`;
      used.add(out.toLowerCase());
      return out;
    };
    const cols: Col[] = entries.map((entry, n) => {
      const label = typeof entry.label === 'string' && entry.label !== '' ? cleanText(entry.label, DATA_LABEL_MAX) : undefined;
      const scale = entry.scale === 'up-good' || entry.scale === 'down-good' || entry.scale === 'neutral' ? entry.scale : undefined;
      const as = entry.format === 'number' || entry.format === 'money' || entry.format === 'percent' || entry.format === 'compact' ? entry.format : null;
      if (entry.measure !== undefined) {
        const measured = this.measure(entry.measure, ds, label ?? `Value ${n + 1}`);
        if (label !== undefined) measured.label = label;
        this.failedDataset(measured.bound);
        return { kind: 'measure', measured, name: unique(measured.label), ...(label === undefined ? {} : { label }), format: formatOf(measured.bound.unit, as ?? measured.formula?.format ?? null), ...(scale === undefined ? {} : { scale }) };
      }
      const col = findColumn(scopeDs, typeof entry.column === 'string' ? entry.column : '');
      if (col < 0) throw failure(`${shownName(table.title)} has no column called "${shownName(String(entry.column ?? ''))}"`);
      const column = table.columns[col];
      const type = column?.type ?? 'text';
      const format: ValueFormat = { type, ...(column?.currency === undefined ? {} : { currency: column.currency }), ...(as === null ? {} : { as }), ...(type === 'datetime' && column?.noTimeZone === true ? { noTimeZone: true } : {}) };
      return { kind: 'column', col, name: unique(column?.name ?? `Column ${n + 1}`), ...(label === undefined ? {} : { label }), format, ...(scale === undefined ? {} : { scale }) };
    });
    await this.needRows([ds]);
    const sel = await this.selectionOf(table);
    const sortBy = part.sort === undefined ? -1 : cols.findIndex((col) => col.name.toLowerCase() === part.sort?.by.toLowerCase() || (col.label ?? '').toLowerCase() === part.sort?.by.toLowerCase() || (col.kind === 'column' && table.columns[col.col]?.name.toLowerCase() === part.sort?.by.toLowerCase()));
    if (part.sort !== undefined && sortBy < 0) throw failure(`the table sorts by "${shownName(part.sort.by)}", which isn't one of its columns`);
    const dir = part.sort?.dir === 'desc' ? -1 : 1;
    const columnsOut: TableColumnInput[] = cols.map((col) => ({ name: col.name, ...(col.label === undefined ? {} : { label: col.label }), format: col.format, ...(col.scale === undefined ? {} : { scale: col.scale }) }));
    const editable = part.editable === true && this.defs.get(ds)?.source.kind === 'saved';
    const compare = (x: RowValue, y: RowValue): number => {
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      if (typeof x === 'string' || typeof y === 'string') return dir * compareCodeUnits(String(x), String(y));
      return dir * (Number(x) - Number(y));
    };
    const grouped = cols.some((col) => col.kind === 'measure');
    if (!grouped) {
      const order = Int32Array.from(sel);
      if (sortBy >= 0) {
        const col = (cols[sortBy] as Col & { kind: 'column' }).col;
        await sortIndexes(order, (a, b) => compare(table.store.value(a, col), table.store.value(b, col)), this.budget);
      }
      const rows = Array.from(order.subarray(0, DATA_TABLE_PAGE_ROWS), (row) => ({ id: rowIdOf(table, row), cells: cols.map((col) => (col.kind === 'column' ? (table.store.value(row, col.col) as RowValue) : null)) }));
      const data: TableResult = { kind: 'table', part: part.id, title: cleanText(part.title, DATA_LABEL_MAX), columns: columnsOut, rows, total: sel.length, dataset: ds, editable };
      if (editable && table.savedSha !== undefined) {
        data.sha = table.savedSha;
        if (order.length > rows.length) data.rowIds = Array.from(order, (row) => rowIdOf(table, row));
      }
      return {
        data,
        datasets: [ds],
        trace: async (ref) => {
          if (ref.slot !== 'cell' || ref.key.row === undefined) return null;
          const row = rowOfId(table, ref.key.row);
          const at = cols.findIndex((col) => col.name === ref.key.column);
          if (row < 0 || at < 0) return null;
          const col = cols[at] as Col & { kind: 'column' };
          const env = await this.oneValueEnv([ds]);
          return { measured: null, env, groups: new Uint8Array(1), raw: cellRaw(table.store.value(row, col.col)), reason: null, format: col.format, rows: [row], dataset: ds, columns: [table.columns[col.col]?.name ?? col.name] };
        },
      };
    }
    // Grouped: one row per distinct combination of the plain columns.
    const plain = cols.filter((col): col is Col & { kind: 'column' } => col.kind === 'column');
    const { frame, grouping } = await this.groupedFrame(ds, plain.map((col) => ({ col: col.col })), null);
    const env: EvalEnv = { frames: new Map([[ds, frame]]), grouped: ds, budget: this.budget };
    const measureValues = new Map<Col, Values>();
    for (const col of cols) if (col.kind === 'measure') measureValues.set(col, await evaluate(col.measured.bound.e, env));
    const cell = (g: number, col: Col): RowValue => {
      if (col.kind === 'measure') return valueAt(measureValues.get(col) as Values, g).value;
      const key = grouping.keys[g]?.[plain.indexOf(col)] ?? null;
      return key;
    };
    const order = Int32Array.from({ length: grouping.count }, (_, g) => g);
    if (sortBy >= 0) {
      const col = cols[sortBy] as Col;
      await sortIndexes(order, (a, b) => compare(cell(a, col), cell(b, col)), this.budget);
    }
    const rows = Array.from(order.subarray(0, DATA_TABLE_PAGE_ROWS), (g) => ({ id: `g${g}`, cells: cols.map((col) => cell(g, col)) }));
    const data: TableResult = { kind: 'table', part: part.id, title: cleanText(part.title, DATA_LABEL_MAX), columns: columnsOut, rows, total: grouping.count, dataset: ds, editable: false };
    return {
      data,
      datasets: [ds],
      trace: async (ref) => {
        if (ref.slot !== 'cell' || ref.key.row === undefined || !/^g[0-9]{1,7}$/.test(ref.key.row)) return null;
        const g = Number(ref.key.row.slice(1));
        const col = cols.find((one) => one.name === ref.key.column);
        if (g >= grouping.count || col === undefined) return null;
        const groups = new Uint8Array(frame.groups);
        groups[g] = 1;
        if (col.kind === 'measure') {
          const v = valueAt(measureValues.get(col) as Values, g);
          return { measured: col.measured, env, groups, raw: v.value, reason: v.reason, format: col.format };
        }
        const rows: number[] = [];
        for (let i = 0; i < frame.sel.length && rows.length < DATA_SHOW_ROWS_MAX; i += 1) if (frame.gid[i] === g) rows.push(frame.sel[i] as number);
        let count = 0;
        for (let i = 0; i < frame.sel.length; i += 1) if (frame.gid[i] === g) count += 1;
        return { measured: null, env, groups, raw: cellRaw(cell(g, col)), reason: null, format: col.format, rows, dataset: ds, columns: [table.columns[col.col]?.name ?? col.name], rowsUsed: count };
      },
    };
  }

  private async textPart(part: Part & { kind: 'text' }): Promise<Built> {
    const nodes: TextNode[] = [];
    const datasets = new Set<string>();
    const text = typeof part.text === 'string' ? part.text.slice(0, DATA_TEXT_MAX) : '';
    for (const node of parseInlineText(text)) {
      if (node.t !== 'value') {
        nodes.push(node);
        continue;
      }
      const value = await this.formulaValue(node.formula);
      const bound = bindMeasure({ t: 'ref', name: node.formula, qual: null, at: 0 }, this.scope(null));
      if (bound.ok) for (const ds of bound.bound.datasets) datasets.add(ds);
      nodes.push({ t: 'value', formula: node.formula, value: value.value, reason: value.reason, format: formatOf(value.unit, node.as ?? this.formulaDefs.get(node.formula)?.format ?? null), ref: { part: part.id, slot: 'value', key: { column: node.formula } }, bold: node.bold, italic: node.italic });
    }
    const style = part.style === 'heading' || part.style === 'note' ? part.style : 'body';
    const data: TextResult = { kind: 'text', part: part.id, title: '', style, nodes };
    return {
      data,
      datasets: [...datasets],
      trace: async (ref) => {
        if (ref.slot !== 'value' || typeof ref.key.column !== 'string' || !this.formulaDefs.has(ref.key.column)) return null;
        const measured = this.measure({ formula: ref.key.column }, null, ref.key.column);
        this.failedDataset(measured.bound);
        const env = await this.oneValueEnv(measured.bound.datasets);
        const values = await evaluate(measured.bound.e, env);
        const v = valueAt(values, 0);
        return { measured, env, groups: Uint8Array.of(1), raw: v.value, reason: v.reason, format: formatOf(measured.bound.unit, measured.formula?.format ?? null) };
      },
    };
  }

  // ---- the rest of the answer ----

  /** Every formula's value for the whole page. */
  async formulas(): Promise<DataResultsResponse['formulas']> {
    await this.prepare();
    const out: DataResultsResponse['formulas'] = [];
    for (const id of this.formulaDefs.keys()) {
      const one = await this.formulaValue(id);
      out.push({ id, value: one.value, reason: one.reason });
    }
    return out;
  }

  /** Each select and multi filter's choices: its rule's list, or the column's distinct values (≤ 1,000). */
  async filterOptions(): Promise<DataResultsResponse['filterOptions']> {
    await this.prepare();
    const out: DataResultsResponse['filterOptions'] = Object.create(null) as DataResultsResponse['filterOptions'];
    const tables = this.loadedTables();
    for (const filter of this.input.definition.filters ?? []) {
      if (filter.kind !== 'select' && filter.kind !== 'multi') continue;
      const values = (filter.rule as { values?: unknown }).values;
      if (Array.isArray(values)) {
        const list = values.filter((one): one is string => typeof one === 'string');
        out[filter.id] = { values: list.slice(0, DATA_FILTER_OPTIONS_MAX), more: Math.max(0, list.length - DATA_FILTER_OPTIONS_MAX) };
      } else {
        const found = await columnValues(filter, tables, this.budget);
        out[filter.id] = { values: found.values, more: found.more };
      }
    }
    return out;
  }

  /** The read-aloud script (AD-D7, AD-D15): titles, numbers with labels, chart summaries, text parts. */
  readAloud(results: readonly PartResult[], order: readonly DataId[]): DataResultsResponse['readAloud'] {
    const out: DataResultsResponse['readAloud'] = [];
    const opts = { locale: this.input.locale, timeZone: this.input.timeZone };
    const byId = new Map(results.map((result) => [result.part, result]));
    const step = this.input.view === 'story' && this.input.step !== undefined ? (this.input.definition.story ?? []).find((one) => one.id === this.input.step) : undefined;
    if (step !== undefined) {
      const words = parseInlineText(step.text).map((node) => (node.t === 'break' ? ' ' : node.t === 'value' ? (this.formulaValues.get(node.formula)?.value ?? null) === null ? NA : formatValue(this.formulaValues.get(node.formula)?.value ?? null, formatOf(this.formulaValues.get(node.formula)?.unit ?? { kind: 'number' }, node.as), opts) : node.text)).join('');
      const title = cleanText(step.title ?? '', DATA_LABEL_MAX);
      out.push({ part: null, text: cleanText([title, words].filter((one) => one.trim() !== '').join('. '), DATA_TEXT_MAX) });
    }
    for (const id of order) {
      const result = byId.get(id);
      if (result === undefined) continue;
      const data = result.data;
      if (result.state !== 'ok' || data === null) {
        if (result.message !== null) out.push({ part: id, text: result.message });
        continue;
      }
      let text = '';
      if (data.kind === 'number') {
        text = `${data.title}: ${formatValue(data.value, data.format, opts)}.`;
        if (data.compare != null) text += ` ${data.compare.label}: ${formatValue(data.compare.value, data.format, opts)}.`;
      } else if (data.kind === 'text') {
        text = data.nodes.map((node) => (node.t === 'break' ? ' ' : node.t === 'value' ? formatValue(node.value, node.format, opts) : node.text)).join('');
      } else {
        text = [data.title, data.summary ?? ''].filter((one) => one.trim() !== '').join('. ');
      }
      if (text.trim() !== '') out.push({ part: id, text: cleanText(text, DATA_TEXT_MAX) });
    }
    return out;
  }

  // ---- tracing ----

  /** Where a drawn number comes from (AD-D14), or null when the ref names nothing on the page. */
  async trace(ref: TraceRef): Promise<TraceAnswer | null> {
    await this.prepare();
    const part = (this.input.definition.parts ?? []).find((one) => one.id === ref.part);
    if (part === undefined) return null;
    let built: Built;
    try {
      built = await this.build(part);
    } catch (error) {
      if (error instanceof BudgetSpent) throw error;
      return null;
    }
    const target = await built.trace(ref);
    if (target === null) return null;
    let ds: string | null = target.dataset ?? null;
    let used: Uint8Array | null = null;
    if (target.measured !== null) {
      const map = await usedRows(target.measured.bound.e, target.env, target.groups);
      for (const candidate of target.measured.bound.datasets) {
        if (map.has(candidate)) {
          ds = candidate;
          used = map.get(candidate) ?? null;
          break;
        }
      }
      ds ??= target.measured.bound.datasets[0] ?? null;
    }
    if (ds === null) return null;
    const loaded = this.tables.get(ds);
    const table = loaded?.ok === true ? loaded.table : null;
    const rows: number[] = target.rows ?? [];
    let rowsUsed = target.rowsUsed ?? rows.length;
    if (used !== null) {
      const frame = target.env.frames.get(ds);
      rowsUsed = 0;
      for (let i = 0; i < used.length; i += 1) {
        if ((i & TICK_MASK) === 0) await this.budget.tick();
        if (used[i] !== 1) continue;
        rowsUsed += 1;
        if (rows.length < DATA_SHOW_ROWS_MAX && frame !== undefined) rows.push(frame.sel[i] as number);
      }
    }
    const columns = target.columns ?? (target.measured?.bound.columns.filter((column) => column.ds === ds).map((column) => column.name) ?? []);
    const formula = target.measured === null ? null : { text: target.measured.expr, explain: target.measured.formula === null ? '' : cleanText(target.measured.formula.explain, DATA_TEXT_MAX) };
    return {
      raw: typeof target.raw === 'number' ? exactNumber(target.raw) : target.raw,
      reason: target.reason,
      format: target.format,
      dataset: { id: ds, title: cleanText(table?.title ?? this.defs.get(ds)?.title ?? ds, DATA_LABEL_MAX) },
      columns,
      rowsUsed,
      rowsTotal: table?.store.rowCount ?? 0,
      rows,
      filters: this.activeFor(ds).filter((one) => one.filter.asksSource === undefined).map(describeFilter),
      formula,
      ...(target.group === undefined ? {} : { group: target.group }),
    };
  }

  /** One page of a dataset's rows after filters (Show rows). */
  /**
   * A page of a dataset's rows. A delimited file's rows also carry `text`, beside `rows`: each cell as the file wrote it
   * for the file's first `DATA_PREVIEW_ROWS` rows, null past them, so a first-rows view can show "10.00" as written.
   */
  async rows(ds: string, offset: number, limit: number): Promise<{ columns: { name: string; type: DataTable['columns'][number]['type'] }[]; rows: RowValue[][]; total: number; text?: (string | null)[][] } | null> {
    await this.prepare();
    const loaded = this.tables.get(ds);
    if (loaded?.ok !== true) return null;
    const table = loaded.table;
    const indexes = Array.from(await this.selectionOf(table));
    const page = this.rowsOf(table, indexes, offset, limit);
    const fileText = table.fileText;
    if (fileText === undefined) return page;
    const start = Math.max(0, Math.floor(offset));
    const text = page.rows.map((_, r) => {
      const line = fileText[indexes[start + r] ?? -1];
      return table.columns.map((_, c) => line?.[c] ?? null);
    });
    return { ...page, text };
  }

  rowsOf(table: DataTable, indexes: readonly number[], offset: number, limit: number): { columns: { name: string; type: DataTable['columns'][number]['type'] }[]; rows: RowValue[][]; total: number } {
    const start = Math.max(0, Math.floor(offset));
    const count = Math.max(0, Math.min(DATA_TABLE_PAGE_ROWS, Math.floor(limit)));
    return {
      columns: table.columns.map((column) => ({ name: column.name, type: column.type })),
      rows: indexes.slice(start, start + count).map((row) => table.store.row(row) as RowValue[]),
      total: indexes.length,
    };
  }

  /**
   * One page of the rows behind a traced number (Show rows): only the first `DATA_SHOW_ROWS_MAX` can be paged, and
   * `total` is every row behind the value, so the sheet says "Showing the first 500 of 857 rows."
   */
  traceRowsOf(table: DataTable, trace: Pick<TraceAnswer, 'rows' | 'rowsUsed'>, offset: number, limit: number): { columns: { name: string; type: DataTable['columns'][number]['type'] }[]; rows: RowValue[][]; total: number } {
    const page = this.rowsOf(table, trace.rows.slice(0, DATA_SHOW_ROWS_MAX), offset, limit);
    return { ...page, total: Math.max(page.total, trace.rowsUsed) };
  }

  /** The loaded table of a dataset (after `prepare`), or null. */
  tableOf(ds: string): DataTable | null {
    const loaded = this.tables.get(ds);
    return loaded?.ok === true ? loaded.table : null;
  }
}

const cellRaw = (value: RowValue | boolean): number | string | null => (value === null ? null : typeof value === 'boolean' ? (value ? 'yes' : 'no') : value);

/** The parts a query works out: the asked ones, else the story step's, else all of them, in page order. */
export const partsToRun = (definition: DataJson, asked: readonly DataId[] | undefined, view: 'dashboard' | 'story', step: DataId | undefined): { parts: Part[]; gone: DataId[] } => {
  const all = definition.parts ?? [];
  const byId = new Map(all.map((part) => [part.id, part]));
  let ids: DataId[];
  if (asked !== undefined) ids = [...new Set(asked)];
  else if (view === 'story' && step !== undefined) ids = (definition.story ?? []).find((one) => one.id === step)?.parts ?? [];
  else ids = all.map((part) => part.id);
  const parts: Part[] = [];
  const gone: DataId[] = [];
  for (const id of ids) {
    const part = byId.get(id);
    if (part === undefined) gone.push(id);
    else parts.push(part);
  }
  return { parts, gone };
};

/** A part that isn't on the page any more. */
export const gonePart = (part: DataId): PartResult => ({ part, state: 'gone', message: PART_GONE, asOf: null, stale: false, data: null });
