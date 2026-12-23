// The data engine (documentation/specs/phase-4-data-technical.md AD-D6, AD-D7, AD-D14): the compute that runs in the
// service. It loads a page's datasets through the store, then works out each part with the pure query layer
// (`src/shared/data/query/**`), under one compute budget per query (`DATA_COMPUTE_BUDGET_MS`): once it is spent,
// every part not yet worked out says "This page has too much to work out." Each part is worked out on its own, so one
// part that can't be worked out never fails the page; results are memoised by the part's definition, the formulas,
// the filters and the content hashes of the rows, in a bounded cache; the answer is held under
// `DATA_RESULTS_BYTES_MAX`. It never throws: every failure is a part state with a plain sentence.
//
// No routes here (WP-D1d builds them), no file paths: the routes resolve and open every file and hand the engine
// `DatasetSource`s.

import { createHash } from 'node:crypto';

import type { DataQueryBody, DataResultsResponse, PartResult } from '../../shared/api.ts';
import { DATA_COMPUTE_BUDGET_MS, DATA_RESULTS_BYTES_MAX, DATA_TABLE_PAGE_ROWS } from '../../shared/limits.ts';
import type { LoadedValue } from '../../shared/data/loaded-with.ts';
import { Budget, BUDGET_SENTENCE, BudgetSpent } from '../../shared/data/query/budget.ts';
import { gonePart, PageRun, partsToRun, PART_FAILED, type LoadedDataset, type TraceAnswer } from '../../shared/data/query/page.ts';
import type { DataTable } from '../../shared/data/query/table.ts';
import { formatValue, NA } from '../../shared/data/scene/format.ts';
import type { ColumnType, DataId, DataJson, RowValue, TraceRef } from '../../shared/data/types.ts';
import type { IsoDate } from '../../shared/types.ts';
import { createDataStore, setImmediateYield, type DataStore, type DatasetSource } from './store.ts';

export const RESULT_TOO_BIG = 'This part holds too much to show. Ask the agent to group it.';
export const TRACE_GONE = "That number isn't on the page any more.";
/** Memoised part results kept, and about how many bytes they may hold. */
export const MEMO_ENTRIES_MAX = 500;
export const MEMO_BYTES_MAX = 32 * 1024 * 1024;
/** Built calc tables kept between queries. */
export const CALC_CACHE_MAX = 16;

/** One of the page's datasets as the routes found it: a way to read its rows, or why there are none. */
export type EngineDataset = {
  id: DataId;
  source: DatasetSource | null;
  /** Why it has no rows (a refused file, never refreshed, held back). */
  failed?: string;
  asOf: IsoDate | null;
  stale: boolean;
  /** The values a live source's rows were loaded with; the engine only carries it, for what draws or exports the page. */
  loadedWith?: LoadedValue[] | null;
};

export type EngineQuery = {
  definition: DataJson;
  /** The page's file, saved, web and agent datasets (calc datasets are built by the engine). */
  datasets: readonly EngineDataset[];
  body: Pick<DataQueryBody, 'clicks' | 'view' | 'step' | 'parts'> & { filters?: DataQueryBody['filters'] };
};

export type EngineTrace = { ok: true; trace: TraceAnswer & { shown: string } } | { ok: false; message: string };
export type EngineRows = { ok: true; columns: { name: string; type: ColumnType }[]; rows: RowValue[][]; total: number; text?: (string | null)[][] } | { ok: false; message: string };

export type DataEngine = {
  query: (query: EngineQuery) => Promise<DataResultsResponse>;
  trace: (query: EngineQuery, ref: TraceRef) => Promise<EngineTrace>;
  rows: (query: EngineQuery, which: { dataset?: DataId; ref?: TraceRef; offset: number; limit: number }) => Promise<EngineRows>;
  /**
   * A dataset's whole table before any filter (the CSV export, AD-D19): the page's filters, their defaults and the story's
   * are not applied, so a calc dataset is worked out from every row of its source. Rows are read in place, never copied.
   */
  table: (query: Omit<EngineQuery, 'body'>, dataset: DataId) => Promise<{ ok: true; table: DataTable } | { ok: false; message: string }>;
  /** Forgets memoised results and built tables (the store keeps its own). */
  clear: () => void;
  /** Memoised results kept, and how many parts were answered from the memo or worked out since the engine started. */
  stats: () => { memo: number; hits: number; misses: number };
  readonly store: DataStore;
};

export type DataEngineOptions = {
  store?: DataStore;
  budgetMs?: number;
  now?: () => number;
  yieldNow?: () => Promise<void>;
  sliceMs?: number;
  timeZone?: string;
  locale?: string;
  memoEntries?: number;
  memoBytes?: number;
};

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

const serviceZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** A bounded least-recently-used map. */
class Lru<T> {
  private readonly map = new Map<string, { value: T; bytes: number }>();
  private bytes = 0;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  constructor(maxEntries: number, maxBytes: number) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (hit === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }
  set(key: string, value: T, bytes: number): void {
    if (bytes > this.maxBytes) return;
    const old = this.map.get(key);
    if (old !== undefined) {
      this.map.delete(key);
      this.bytes -= old.bytes;
    }
    this.map.set(key, { value, bytes });
    this.bytes += bytes;
    for (const [k, entry] of this.map) {
      if (this.map.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.map.delete(k);
      this.bytes -= entry.bytes;
    }
  }
  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }
  get size(): number {
    return this.map.size;
  }
}

const budgetPart = (part: DataId): PartResult => ({ part, state: 'too-many', message: BUDGET_SENTENCE, asOf: null, stale: false, data: null });
const failedPart = (part: DataId): PartResult => ({ part, state: 'error', message: PART_FAILED, asOf: null, stale: false, data: null });
const tooBig = (result: PartResult): PartResult => ({ part: result.part, state: 'too-many', message: RESULT_TOO_BIG, asOf: result.asOf, stale: result.stale, data: null });

const utf8Length = (text: string): number => Buffer.byteLength(text, 'utf8');

export const createDataEngine = (options: DataEngineOptions = {}): DataEngine => {
  const yieldNow = options.yieldNow ?? setImmediateYield;
  const store = options.store ?? createDataStore({ yieldNow });
  const budgetMs = options.budgetMs ?? DATA_COMPUTE_BUDGET_MS;
  const timeZone = options.timeZone ?? serviceZone();
  const locale = options.locale ?? 'en-US';
  const memo = new Lru<PartResult>(options.memoEntries ?? MEMO_ENTRIES_MAX, options.memoBytes ?? MEMO_BYTES_MAX);
  const calcs = new Lru<DataTable>(CALC_CACHE_MAX, Number.MAX_SAFE_INTEGER);
  let hits = 0;
  let misses = 0;
  const calcCache = { get: (key: string) => calcs.get(key), set: (key: string, table: DataTable) => calcs.set(key, table, 1) };

  const newBudget = (): Budget => new Budget({ budgetMs, yieldNow, ...(options.now === undefined ? {} : { now: options.now }), ...(options.sliceMs === undefined ? {} : { sliceMs: options.sliceMs }) });

  const loadAll = async (query: EngineQuery): Promise<Map<DataId, LoadedDataset>> => {
    const out = new Map<DataId, LoadedDataset>();
    for (const one of query.datasets) {
      if (out.has(one.id)) continue;
      if (one.source === null) {
        out.set(one.id, { ok: false, message: one.failed ?? 'it has no rows yet' });
        continue;
      }
      const loaded = await store.load(one.source);
      out.set(one.id, loaded.ok ? { ok: true, table: loaded.table, asOf: one.asOf, stale: one.stale } : { ok: false, message: loaded.message });
    }
    return out;
  };

  /** Loads the page's datasets, then starts the compute budget: reading files is not part of it. */
  const runFor = async (query: EngineQuery): Promise<PageRun> => {
    const datasets = await loadAll(query);
    const budget = newBudget();
    const body = query.body;
    return new PageRun(
      {
        definition: query.definition,
        datasets,
        filters: body.filters ?? {},
        clicks: body.clicks ?? [],
        view: body.view === 'story' ? 'story' : 'dashboard',
        ...(typeof body.step === 'string' ? { step: body.step } : {}),
        timeZone,
        locale,
        calcCache,
      },
      budget,
    );
  };

  /** What a part's result depends on, as one key. */
  const memoKey = (query: EngineQuery, run: PageRun, partJson: string, filtersJson: string): string => {
    const hashes: string[] = [];
    for (const dataset of query.definition.datasets ?? []) hashes.push(`${dataset.id}=${run.tableOf(dataset.id)?.hash ?? 'none'}`);
    const states = query.datasets.map((one) => `${one.id}:${one.asOf ?? ''}:${one.stale ? 1 : 0}:${one.failed ?? ''}`);
    return sha(JSON.stringify([partJson, query.definition.formulas ?? [], query.definition.datasets ?? [], query.definition.filters ?? [], query.definition.story ?? [], filtersJson, hashes, states, timeZone, locale]));
  };

  const query = async (q: EngineQuery): Promise<DataResultsResponse> => {
    const { parts, gone } = partsToRun(q.definition, q.body.parts, q.body.view === 'story' ? 'story' : 'dashboard', q.body.step);
    const order = parts.map((part) => part.id);
    const results = new Map<DataId, PartResult>();
    let formulas: DataResultsResponse['formulas'] = (q.definition.formulas ?? []).map((formula) => ({ id: formula.id, value: null, reason: BUDGET_SENTENCE }));
    let filterOptions: DataResultsResponse['filterOptions'] = Object.create(null) as DataResultsResponse['filterOptions'];
    let rejected: DataResultsResponse['rejected'] = [];
    let readAloud: DataResultsResponse['readAloud'] = [];
    try {
      const run = await runFor(q);
      let spent = false;
      try {
        await run.prepare();
      } catch (error) {
        if (!(error instanceof BudgetSpent)) throw error;
        spent = true;
      }
      rejected = run.rejected;
      const filtersJson = JSON.stringify([q.body.filters ?? {}, q.body.clicks ?? [], q.body.view, q.body.step ?? null]);
      for (const part of parts) {
        if (spent) {
          results.set(part.id, budgetPart(part.id));
          continue;
        }
        const key = memoKey(q, run, JSON.stringify(part), filtersJson);
        const hit = memo.get(key);
        if (hit !== undefined) {
          hits += 1;
          results.set(part.id, hit);
          continue;
        }
        misses += 1;
        try {
          const { datasets: _used, ...result } = await run.runPart(part);
          results.set(part.id, result);
          memo.set(key, result, utf8Length(JSON.stringify(result)));
        } catch (error) {
          if (error instanceof BudgetSpent) {
            spent = true;
            results.set(part.id, budgetPart(part.id));
          } else results.set(part.id, failedPart(part.id));
        }
      }
      if (!spent) {
        try {
          formulas = await run.formulas();
          filterOptions = await run.filterOptions();
        } catch (error) {
          if (!(error instanceof BudgetSpent)) throw error;
        }
      }
      readAloud = run.readAloud([...results.values()], order);
    } catch {
      for (const part of parts) if (!results.has(part.id)) results.set(part.id, failedPart(part.id));
    }
    const list: PartResult[] = [...order.map((id) => results.get(id) ?? failedPart(id)), ...gone.map(gonePart)];
    return capBytes({ results: list, formulas, filterOptions, readAloud, rejected });
  };

  const trace = async (q: EngineQuery, ref: TraceRef): Promise<EngineTrace> => {
    try {
      const run = await runFor(q);
      const answer = await run.trace(ref);
      if (answer === null) return { ok: false, message: TRACE_GONE };
      const shown = answer.raw === null ? NA : typeof answer.raw === 'string' || answer.format === null ? String(answer.raw) : formatValue(answer.raw, answer.format, { locale, timeZone });
      return { ok: true, trace: { ...answer, shown } };
    } catch (error) {
      return { ok: false, message: error instanceof BudgetSpent ? BUDGET_SENTENCE : TRACE_GONE };
    }
  };

  const rows = async (q: EngineQuery, which: { dataset?: DataId; ref?: TraceRef; offset: number; limit: number }): Promise<EngineRows> => {
    try {
      const run = await runFor(q);
      const offset = Number.isFinite(which.offset) ? Math.max(0, Math.floor(which.offset)) : 0;
      const limit = Number.isFinite(which.limit) ? Math.max(0, Math.min(DATA_TABLE_PAGE_ROWS, Math.floor(which.limit))) : DATA_TABLE_PAGE_ROWS;
      if (which.ref !== undefined) {
        const answer = await run.trace(which.ref);
        const table = answer === null ? null : run.tableOf(answer.dataset.id);
        if (answer === null || table === null) return { ok: false, message: TRACE_GONE };
        const page = run.traceRowsOf(table, answer, offset, limit);
        return { ok: true, ...page };
      }
      if (which.dataset === undefined) return { ok: false, message: TRACE_GONE };
      await run.prepare();
      const page = await run.rows(which.dataset, offset, limit);
      if (page === null) return { ok: false, message: "This dataset has no rows to show." };
      return { ok: true, ...page };
    } catch (error) {
      return { ok: false, message: error instanceof BudgetSpent ? BUDGET_SENTENCE : "These rows can't be shown." };
    }
  };

  const table = async (q: Omit<EngineQuery, 'body'>, dataset: DataId): Promise<{ ok: true; table: DataTable } | { ok: false; message: string }> => {
    try {
      // A file or saved dataset whose rows can't be read says why (the store keeps the table, so the run reads it once).
      const own = q.datasets.find((one) => one.id === dataset);
      if (own?.source != null) {
        const loaded = await store.load(own.source);
        if (!loaded.ok) return { ok: false, message: loaded.message };
      }
      const run = await runFor({ definition: { ...q.definition, filters: [] }, datasets: q.datasets, body: { view: 'dashboard', filters: {} } });
      await run.prepare();
      const found = run.tableOf(dataset);
      if (found !== null) return { ok: true, table: found };
      // Why it has none, in the words the Sources panel uses (a file that isn't there, a kind not shipped).
      return { ok: false, message: q.datasets.find((one) => one.id === dataset)?.failed ?? 'This dataset has no rows to show.' };
    } catch (error) {
      return { ok: false, message: error instanceof BudgetSpent ? BUDGET_SENTENCE : 'This dataset has no rows to show.' };
    }
  };

  return {
    query,
    trace,
    rows,
    table,
    clear: () => {
      memo.clear();
      calcs.clear();
    },
    stats: () => ({ memo: memo.size, hits, misses }),
    store,
  };
};

/** Holds the answer under `DATA_RESULTS_BYTES_MAX`: the biggest parts first say they hold too much. */
export const capBytes = (answer: DataResultsResponse, max: number = DATA_RESULTS_BYTES_MAX): DataResultsResponse => {
  let size = utf8Length(JSON.stringify(answer));
  if (size <= max) return answer;
  const sizes = answer.results.map((result, index) => ({ index, bytes: result.data === null ? 0 : utf8Length(JSON.stringify(result.data)) }));
  sizes.sort((a, b) => b.bytes - a.bytes || a.index - b.index);
  const results = [...answer.results];
  for (const one of sizes) {
    if (size <= max || one.bytes === 0) break;
    const before = results[one.index] as PartResult;
    results[one.index] = tooBig(before);
    size -= one.bytes;
  }
  let out: DataResultsResponse = { ...answer, results };
  if (utf8Length(JSON.stringify(out)) > max) out = { ...out, readAloud: [], filterOptions: Object.create(null) as DataResultsResponse['filterOptions'] };
  return out;
};
