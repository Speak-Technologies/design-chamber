// Refreshing live sources (documentation/specs/phase-4-data-technical.md AD-D9, AD-D11; phase-5-data-plan.md T12). Web
// addresses are fetched here; queries through the user's agent are judged here and handed to `agent-refresh.ts` (T16).
//
// Nothing here starts by itself: `start` runs for route 15 and for Approve with Refresh now (route 12), `fetchAddress` for a
// web address the user is adding (route 6). There is no timer.
//
// What is fetched is read back out of the approval (`readApproval`), never out of data.json, and only while that approval
// is for the text data.json has now. It is checked three times: at the click, when its turn comes (a source may have
// waited behind others) and, under the page's lock, before the rows are kept. Taking an approval back or pressing Stop
// at any point means the rows don't land. Values go into the address through `fillAddress`; opening a page sends the
// approved defaults only. Nothing here logs an address, a value or a host.
//
// Runs live in memory. A restart forgets them, and their sources read as they did before the run.

import { randomInt } from 'node:crypto';

import type { RefreshBody, RefreshResponse, RefreshRunState, RefreshRunView, RefreshSkipReason } from '../../shared/api.ts';
import { checkParams, fillAddress, readApproval, type ParamValue } from '../../shared/data/approval.ts';
import { missingColumn } from '../../shared/data/ingest-decision.ts';
import { withDefaults } from '../../shared/data/loaded-with.ts';
import { readSourceFile } from '../../shared/data/read/source.ts';
import type { ColumnHint, ReadTable } from '../../shared/data/read/types.ts';
import { sniffDataFile } from '../../shared/data/sniff.ts';
import { FILTER_REFUSED } from '../../shared/data/query/filters.ts';
import type { ColumnType, DataId, LiveSource, ReadOptions, SourceKind, WebSource } from '../../shared/data/types.ts';
import { DATA_FETCH_CONCURRENCY, DATA_REFRESH_MIN_GAP_MS } from '../../shared/limits.ts';
import type { DataChangeReason } from '../../shared/types.ts';
import type { AllowedLoopback } from '../capture/address-policy.ts';
import { ApiError } from '../http.ts';
import { samePath } from '../paths.ts';
import { acceptRows, isStale } from './accept-rows.ts';
import type { AgentAsk, AgentRefresh } from './agent-refresh.ts';
import { fetchSource, ownPortsFromEnv, type FetchSourceDeps, type FetchSourceResult } from './fetch-source.ts';
import { DATA_NEWER_WRITE, approvalState, loopbackOf, projectAsk, readPageLive, updateLive, type LiveDeps, type LiveRecord } from './live.ts';
import { DECISION_SENTENCE, kindLaterSentence, PAGE_GONE, readPage, type PageFiles } from './page.ts';
import { setImmediateYield, STORE_CHUNK_BYTES } from './store.ts';

export const RUN_GONE = 'Design Chamber restarted while refreshing. Refresh again.';
export const OFFLINE = "You're offline.";
export const JUST_REFRESHED = 'Refreshed a moment ago. Wait a few seconds and try again.';
export const ADDRESS_CHANGED = 'The address changed while it was refreshing, so the new rows were not used.';
export const APPROVAL_GONE = 'The approval was taken back while it was refreshing, so the new rows were not used.';
export const NOT_A_TABLE = 'That address answered something other than CSV, TSV or JSON.';
export const JSON_ANSWER = 'That address answered JSON instead of CSV or TSV. It may be an error message.';
export const EXCEL_ANSWER = 'That address answered an Excel file. Design Chamber reads CSV, TSV or JSON from a web address.';
export const NO_VALUES = 'That address answered no numbers or dates where this source has them. It may be an error message.';
export const AGENT_ON_CLICK = 'A query through your agent only runs when you click Refresh.';
export const LOCAL_BY_NAME = 'That name leads to this computer. Write the address with localhost instead.';
const WENT_WRONG = 'Something went wrong while refreshing, so the old rows stay. Refresh again.';
export const SKIP_SENTENCE: Readonly<Record<RefreshSkipReason, string>> = {
  ...DECISION_SENTENCE,
  'not-live': "This source doesn't refresh.",
  running: 'Already refreshing.',
  'not-stale': 'Still up to date.',
  offline: OFFLINE,
};
/** Finished runs a page keeps, for a window that asks after the end. */
const FINISHED_KEPT = 5;

/** A web answer read as the table its approved format says, or the sentence why not. */
export const readAnswer = async (bytes: Uint8Array, source: Pick<WebSource, 'format' | 'jsonPath'>, columns: readonly ColumnHint[], read: ReadOptions, localeDateOrder?: 'dmy' | 'mdy'): Promise<{ ok: true; table: ReadTable } | { ok: false; message: string }> => {
  const refused = answerRefusal(bytes, source.format);
  if (refused !== null) return { ok: false, message: refused };
  // In pieces, so the reader lets other requests through between them.
  const pieces = Array.from({ length: Math.ceil(bytes.byteLength / STORE_CHUNK_BYTES) }, (_, at) => bytes.subarray(at * STORE_CHUNK_BYTES, (at + 1) * STORE_CHUNK_BYTES));
  const result = await readSourceFile(pieces, {
    name: `answer.${source.format}`,
    declaredBytes: bytes.byteLength,
    columns,
    read,
    yieldBetweenChunks: setImmediateYield,
    ...(source.jsonPath === undefined ? {} : { jsonPath: source.jsonPath }),
    ...(localeDateOrder === undefined ? {} : { localeDateOrder }),
  });
  return result.ok ? result : { ok: false, message: result.refusal.message };
};

/** Why an answer's bytes can't be a table of the approved format, or null. CSV and TSV stand in for each other. */
export const answerRefusal = (bytes: Uint8Array, format: WebSource['format']): string | null => {
  const head = bytes.subarray(0, 64 * 1024);
  const sniffed = sniffDataFile(head, head.length === bytes.length);
  if (sniffed.ok) return sniffed.format === 'xlsx' ? EXCEL_ANSWER : sniffed.format === 'json' && format !== 'json' ? JSON_ANSWER : null;
  return sniffed.code === 'workbook' ? EXCEL_ANSWER : NOT_A_TABLE;
};

const VALUE_TYPES: ReadonlySet<ColumnType> = new Set(['number', 'money', 'percent', 'date', 'datetime']);

/**
 * Why an answer read without a header row can't be the source's rows, or null. Its columns have no names to miss, so a
 * sentence of plain text fits them: it shows by leaving every number and date blank.
 */
const noValues = ({ columns, store }: ReadTable): string | null => {
  const typed = columns.flatMap((column, at) => (VALUE_TYPES.has(column.type) ? [at] : []));
  if (typed.length === 0 || store.rowCount === 0) return null;
  for (let row = 0; row < store.rowCount; row += 1) if (typed.some((at) => store.value(row, at) !== null)) return null;
  return NO_VALUES;
};

export type RefreshDeps = LiveDeps & {
  /** The page behind a slug now, under the data guard. */
  locate: (slug: string) => Promise<{ slug: string; dir: string }>;
  locked: <T>(slug: string, fn: () => Promise<T>) => Promise<T>;
  dateOrder: () => Promise<'dmy' | 'mdy' | undefined>;
  /** Forgets the page's read tables. */
  forget: (slug: string) => void;
  emit: (slug: string, reason: DataChangeReason) => void;
  /** The live kinds this build offers. */
  kinds: readonly SourceKind[];
  /** Refreshes through the agent. */
  agent: AgentRefresh;
  /** Test seam: the fetch's lookup, connection and clock. */
  net?: Partial<FetchSourceDeps>;
};

/** `agent`: the linked chat's agent, for a refresh chat that has to be started. */
export type RefreshStart = Pick<RefreshBody, 'datasets' | 'reason' | 'params'> & Partial<Pick<RefreshBody, 'agent'>>;

export type RefreshService = {
  /** Starts what may run now and says why the rest doesn't. A source already refreshing is joined, not fetched again. */
  start: (item: { slug: string; dir: string }, body: RefreshStart) => Promise<RefreshResponse>;
  /** The page's runs, newest first. */
  list: (slug: string) => RefreshRunView[];
  /** Why each source's last refresh failed, for as long as this service remembers. */
  failures: (slug: string) => ReadonlyMap<DataId, string>;
  stop: (slug: string, runId: string) => void;
  /** Keep waiting for the agent. A web run ends by itself, so for one this only answers the runs. */
  wait: (slug: string, runId: string) => RefreshRunView[];
  /** One fetch of an address the user has just approved, within the same four at a time. */
  fetchAddress: (source: WebSource, loopback: AllowedLoopback | null) => Promise<FetchSourceResult>;
  /** Drops every connection and forgets every run (another designs folder, or the end). Resolves when all have ended. */
  stopAll: () => Promise<void>;
};

type Entry = { id: DataId; hash: string; values: Record<string, ParamValue>; state: RefreshRunState; message: string | null; keeping: boolean };
type Run = { id: string; slug: string; dir: string; by: RefreshBody['reason']; started: string; entries: Entry[]; abort: AbortController };

const settled = (state: RefreshRunState): boolean => state === 'done' || state === 'failed' || state === 'cancelled' || state === 'held';
const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const newRunId = (): string => `r_${Array.from({ length: 16 }, () => ALPHANUMERIC[randomInt(ALPHANUMERIC.length)]).join('')}`;
const viewOf = (run: Run): RefreshRunView => ({ id: run.id, datasets: run.entries.map(({ id, state, message }) => ({ id, state, message })), kind: 'web', sessionId: null, started: run.started, deadline: null });

type Verdict<S extends LiveSource = LiveSource> = { ok: true; source: S; approval: LiveRecord['approvals'][string] } | { ok: false; reason: RefreshSkipReason; message: string };

export const createRefresh = (deps: RefreshDeps): RefreshService => {
  const pages = new Map<string, Run[]>();
  const failed = new Map<string, Map<DataId, string>>();
  /** When each filled address of each source was last asked. */
  const asked = new Map<string, number>();
  const tasks = new Set<Promise<void>>();
  const lone = new Set<AbortController>();
  let free = DATA_FETCH_CONCURRENCY;
  const waiting: (() => void)[] = [];

  /** Waits for one of the four places; `signal` gives up the wait. */
  const inTurn = async <T>(signal: AbortSignal, run: () => Promise<T>): Promise<T | null> => {
    if (free > 0) free -= 1;
    else {
      const got = await new Promise<boolean>((resolve) => {
        const mine = (): void => {
          signal.removeEventListener('abort', gone);
          resolve(true);
        };
        const gone = (): void => {
          const at = waiting.indexOf(mine);
          if (at >= 0) waiting.splice(at, 1);
          resolve(false);
        };
        if (signal.aborted) return resolve(false);
        waiting.push(mine);
        signal.addEventListener('abort', gone, { once: true });
      });
      if (!got) return null;
    }
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      if (next === undefined) free += 1;
      else next();
    }
  };

  const doFetch = async (url: string, source: WebSource, loopback: AllowedLoopback | null, signal: AbortSignal): Promise<FetchSourceResult> => {
    const result = await fetchSource({ url, format: source.format, loopback, signal }, { ownPorts: ownPortsFromEnv(), ...deps.net });
    if (result.ok) return result;
    if (result.code === 'offline') return { ...result, message: OFFLINE };
    // A name that only turns out to be this computer has no confirm to give: the approval names no host and port.
    return result.code === 'confirm-local' && loopbackOf(source) === null ? { ...result, message: LOCAL_BY_NAME } : result;
  };

  const skip = (reason: RefreshSkipReason, message = SKIP_SENTENCE[reason]): Extract<Verdict, { ok: false }> => ({ ok: false, reason, message });

  /** What may run for `id` now: the approved source itself, or why nothing may. */
  const judge = (page: PageFiles, live: LiveRecord, id: DataId): Verdict => {
    const current: LiveSource | undefined = page.definition.datasets.flatMap(({ id: one, source }) => (one === id && (source.kind === 'web' || source.kind === 'agent') ? [source] : []))[0];
    if (current === undefined) return skip('not-live');
    if (!deps.kinds.includes(current.kind)) return skip('not-live', kindLaterSentence(current.kind));
    const approval = live.approvals[id];
    const state = approvalState(current, approval, page.project);
    if (state === 'changed' || state === 'declined') return skip(state, projectAsk(current, approval, page.project) ?? undefined);
    const source = state === 'approved' && approval !== undefined ? readApproval(approval) : null;
    return approval === undefined || source?.kind !== current.kind ? skip('not-approved') : { ok: true, source, approval };
  };

  const isKnown = (run: Run): boolean => pages.get(run.slug)?.includes(run) === true;

  const settle = (run: Run, entry: Entry, state: RefreshRunState, message: string | null = null): void => {
    if (settled(entry.state) || !isKnown(run)) return;
    entry.state = state;
    entry.message = message;
    const why = failed.get(run.slug) ?? new Map<DataId, string>();
    if (state === 'failed' && message !== null) why.set(entry.id, message);
    else if (state === 'done') why.delete(entry.id);
    failed.set(run.slug, why);
    deps.emit(run.slug, state === 'done' ? 'rows' : 'runs');
  };

  /** The page as it is now, still the one the click was on. */
  const pageNow = async (run: Run): Promise<{ page: PageFiles; live: LiveRecord }> => {
    const item = await deps.locate(run.slug);
    if (!samePath(item.dir, run.dir)) throw new ApiError('not-found', PAGE_GONE);
    return { page: await readPage(run.slug, item.dir), live: (await readPageLive(item.dir, run.slug, deps.keyFile)).live };
  };

  /** The approval this entry was started under, or the sentence for why it no longer holds. */
  const stillApproved = (now: { page: PageFiles; live: LiveRecord }, entry: Entry): Extract<Verdict<WebSource>, { ok: true }> | { ok: false; message: string } => {
    const verdict = judge(now.page, now.live, entry.id);
    if (!verdict.ok) return { ok: false, message: verdict.reason === 'changed' ? ADDRESS_CHANGED : verdict.reason === 'not-live' ? verdict.message : APPROVAL_GONE };
    const { source, approval } = verdict;
    return source.kind === 'web' && approval.hash === entry.hash ? { ok: true, source, approval } : { ok: false, message: ADDRESS_CHANGED };
  };

  const fail = async (run: Run, entry: Entry, code: string, message: string): Promise<void> => {
    // Stop has answered for it already, unless it was pressed while the rows were being saved and that then failed.
    if (run.abort.signal.aborted) return settle(run, entry, 'cancelled');
    await deps
      .locked(run.slug, async () => {
        if (run.abort.signal.aborted) return;
        const { page } = await pageNow(run);
        await updateLive(deps, run.slug, page.dir, 'refresh history', (draft) => {
          draft.history.unshift({ at: new Date(deps.now()).toISOString(), what: 'failed', dataset: entry.id, by: run.by, result: code });
          return true;
        });
      })
      // The history line is the only thing lost; the window still gets the reason.
      .catch(() => undefined);
    settle(run, entry, 'failed', message);
  };

  const refreshOne = async (run: Run, entry: Entry): Promise<void> => {
    const { signal } = run.abort;
    const first = await pageNow(run);
    const before = stillApproved(first, entry);
    if (signal.aborted) return;
    if (!before.ok) return fail(run, entry, 'approval', before.message);
    const filled = fillAddress(before.source.url, before.source.params ?? [], entry.values);
    if (!filled.ok) return fail(run, entry, 'bad-address', filled.message);
    settle(run, entry, 'running');
    const answer = await doFetch(filled.url, before.source, before.approval.loopback, signal);
    if (signal.aborted) return;
    if (!answer.ok) return fail(run, entry, answer.code, answer.message);

    const { page, live } = await pageNow(run);
    // How the user had this very address read when they added it; another address starts afresh.
    const kept = live.rows[entry.id];
    const read = (kept?.hash === entry.hash ? kept.read : undefined) ?? {};
    const columns = page.definition.datasets.find((one) => one.id === entry.id)?.columns ?? [];
    const table = await readAnswer(answer.bytes, before.source, columns, read, await deps.dateOrder());
    if (!table.ok) return fail(run, entry, 'unreadable', table.message);

    const refused = await deps.locked(run.slug, async (): Promise<{ code: string; message: string } | null> => {
      const now = await pageNow(run);
      const after = stillApproved(now, entry);
      if (!after.ok) return { code: 'approval', message: after.message };
      // An error answered with status 200 reads as a table too, but not as this one.
      const missing = missingColumn(table.table.columns, now.page.definition.datasets.find((one) => one.id === entry.id)?.columns ?? []);
      if (missing !== null) return { code: 'columns', message: missing };
      const blank = read.header === false ? noValues(table.table) : null;
      if (blank !== null) return { code: 'no-values', message: blank };
      if (signal.aborted) return null;
      // From here the rows land whatever is pressed, so Stop leaves this one to finish.
      entry.keeping = true;
      await acceptRows(deps, now.page, entry.id, table.table, { by: 'web', hash: entry.hash, run: run.id, startedBy: run.by, verified: null, history: run.by, params: withDefaults(before.source.params ?? [], entry.values), read });
      deps.forget(run.slug);
      return null;
    });
    if (refused !== null) return fail(run, entry, refused.code, refused.message);
    if (entry.keeping) settle(run, entry, 'done');
  };

  const work = async (run: Run, entry: Entry): Promise<void> => {
    try {
      await inTurn(run.abort.signal, () => refreshOne(run, entry));
    } catch (error) {
      if (!(error instanceof ApiError)) deps.log.warn('data.refresh-failed', { slug: run.slug, code: (error as NodeJS.ErrnoException).code ?? 'error' });
      entry.keeping = false;
      await fail(run, entry, 'not-saved', error instanceof ApiError ? error.message : WENT_WRONG);
    }
  };

  const track = (task: Promise<void>): void => {
    tasks.add(task);
    void task.finally(() => tasks.delete(task));
  };

  const views = (slug: string): RefreshRunView[] => [...(pages.get(slug) ?? []).map(viewOf), ...deps.agent.list(slug)].sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  const runOf = (slug: string, runId: string): Run => {
    const run = pages.get(slug)?.find((one) => one.id === runId);
    if (run === undefined) throw new ApiError('not-found', RUN_GONE);
    return run;
  };

  return {
    start: async (item, body) => {
      const { slug, dir } = item;
      const page = await readPage(slug, dir);
      const { live } = await readPageLive(dir, slug, deps.keyFile);
      if (page.parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
      const open = body.reason === 'open';
      // The user's own setting, signed; data.json has no say.
      if (open && !live.settings.refreshOnOpen) return { runs: views(slug), skipped: [] };
      const params = body.params ?? {};
      const liveIds = page.definition.datasets.filter(({ source }) => source.kind === 'web' || (source.kind === 'agent' && !open)).map((one) => one.id);
      const ids = body.datasets === 'all' ? liveIds : [...new Set(body.datasets)];
      // Nothing awaits from here to the end, so two clicks at once can't both start one source.
      const now = deps.now();
      const skipped: RefreshResponse['skipped'] = [];
      const entries: Entry[] = [];
      const asks: AgentAsk[] = [];
      const marks: string[] = [];
      const known = new Set<string>();
      const refuse = (dataset: DataId, reason: RefreshSkipReason, message = SKIP_SENTENCE[reason]): void => void skipped.push({ dataset, reason, message });
      for (const id of ids) {
        const verdict = judge(page, live, id);
        if (!verdict.ok) {
          refuse(id, verdict.reason, verdict.message);
          continue;
        }
        const names = (verdict.source.params ?? []).map((param) => param.name);
        names.forEach((name) => known.add(name));
        const values = Object.fromEntries(names.flatMap((name) => (Object.hasOwn(params, name) ? [[name, params[name] as ParamValue]] : [])));
        if (verdict.source.kind === 'agent') {
          // A model turn is only ever the user's click, also when the page names the source itself.
          if (body.reason === 'open') refuse(id, 'not-live', AGENT_ON_CLICK);
          else if (deps.agent.running(slug, id)) refuse(id, 'running');
          else if (checkParams(verdict.source.params ?? [], values) !== null) asks.push({ dataset: id, hash: verdict.approval.hash, values });
          else if (Object.keys(values).length > 0) throw new ApiError('invalid', FILTER_REFUSED);
          else refuse(id, 'not-approved', FILTER_REFUSED);
          continue;
        }
        const filled = fillAddress(verdict.source.url, verdict.source.params ?? [], values);
        const mark = `${slug}\u0000${id}\u0000${verdict.approval.hash}\u0000${filled.ok ? filled.url : ''}`;
        if (pages.get(slug)?.some((run) => run.entries.some((entry) => entry.id === id && !settled(entry.state)))) refuse(id, 'running');
        // Rows of another text, or none yet, are out of date whatever their age.
        else if (open && live.rows[id]?.hash === verdict.approval.hash && !isStale(page.definition, live, id, now)) refuse(id, 'not-stale');
        else if (!filled.ok) {
          if (Object.keys(values).length > 0) throw new ApiError('invalid', filled.message);
          refuse(id, 'not-approved', filled.message);
        } else if (now - (asked.get(mark) ?? -Infinity) < DATA_REFRESH_MIN_GAP_MS) refuse(id, 'not-stale', JUST_REFRESHED);
        else {
          marks.push(mark);
          entries.push({ id, hash: verdict.approval.hash, values, state: 'queued', message: null, keeping: false });
        }
      }
      if (Object.keys(params).some((name) => !known.has(name)) && entries.length + asks.length > 0) throw new ApiError('bad-request', 'Those values are not for a source being refreshed.');
      if (asks.length > 0 && body.reason !== 'open') deps.agent.start(item, asks, body.reason, body.agent ?? null);
      if (entries.length === 0) return { runs: views(slug), skipped };
      for (const [mark, at] of asked) if (now - at >= DATA_REFRESH_MIN_GAP_MS) asked.delete(mark);
      for (const mark of marks) asked.set(mark, now);
      const run: Run = { id: newRunId(), slug, dir, by: body.reason, started: new Date(now).toISOString(), entries, abort: new AbortController() };
      const kept = (pages.get(slug) ?? []).filter((one, at) => at < FINISHED_KEPT - 1 || one.entries.some((entry) => !settled(entry.state)));
      pages.set(slug, [run, ...kept]);
      deps.emit(slug, 'runs');
      for (const entry of entries) track(work(run, entry));
      return { runs: views(slug), skipped };
    },

    list: views,
    failures: (slug) => new Map([...deps.agent.failures(slug), ...(failed.get(slug) ?? [])]),

    stop: (slug, runId) => {
      if (deps.agent.stop(slug, runId)) return;
      const run = runOf(slug, runId);
      run.abort.abort();
      for (const entry of run.entries) if (!entry.keeping) settle(run, entry, 'cancelled');
    },

    wait: (slug, runId) => {
      if (!deps.agent.wait(slug, runId)) runOf(slug, runId);
      return views(slug);
    },

    fetchAddress: async (source, loopback) => {
      const stopped: FetchSourceResult = { ok: false, code: 'cancelled', message: 'Stopped.' };
      // An address typed by hand has no values to fill in; this refuses a key or a leftover placeholder.
      const filled = fillAddress(source.url, source.params ?? [], {});
      if (!filled.ok) return { ok: false, code: 'bad-address', message: filled.message };
      const abort = new AbortController();
      lone.add(abort);
      try {
        return (await inTurn(abort.signal, () => doFetch(filled.url, source, loopback, abort.signal))) ?? stopped;
      } finally {
        lone.delete(abort);
      }
    },

    stopAll: async () => {
      const runs = [...pages.values()].flat();
      pages.clear();
      failed.clear();
      asked.clear();
      for (const run of runs) run.abort.abort();
      for (const abort of lone) abort.abort();
      await Promise.all([...tasks, deps.agent.stopAll()]);
    },
  };
};
