// The agent's rows drop box (documentation/specs/phase-4-data-technical.md AD-D10 "Ingest"; phase-5-data-plan.md §5.4,
// T17): `incoming/<dataset>.json`, read once it is whole, judged by `decideIngest` and then kept, held for the user, thrown
// away or refused.
//
// Everything in `incoming/` is the agent's word and may be hostile. Only files named exactly after a dataset of the page are
// opened, never through a link, never past 20 MB. The decision is made under the page's lock, from the page and the signed
// live.json as they are at that moment, so an approval taken back meanwhile counts. What these checks can't know is
// whether the agent really ran the approved query: rows only say which one they came from.
//
// live.json's record of held rows has no check value of their file, so the file carries its own: signed with the data key
// over the page, the dataset, the record's time and query hash, and the bytes. A held file changed, copied from another
// page or put back from an earlier hold is never used.
//
// A kept or held file is removed only while its bytes are still the ones that were read. A refused one stays for the agent
// to fix, and is judged again when it, its CSV or data.json changes. Nothing here logs a query, a value or a file's text.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { lstat, opendir, rm } from 'node:fs/promises';
import path from 'node:path';

import type { HeldRowsBody } from '../../shared/api.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { canonicalSource, readApproval } from '../../shared/data/approval.ts';
import { decideIngest, missingColumn, type OpenRun } from '../../shared/data/ingest-decision.ts';
import { readSourceFile } from '../../shared/data/read/source.ts';
import type { ColumnHint } from '../../shared/data/read/types.ts';
import { withDefaults } from '../../shared/data/loaded-with.ts';
import { PROJECT_MOVED } from '../../shared/data/project-link.ts';
import { envelopeTable, parseRowsEnvelope, type ParsedRowsEnvelope } from '../../shared/data/rows.ts';
import type { DataId, SourceKind } from '../../shared/data/types.ts';
import { INCOMING_DIR } from '../../shared/design-files.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { isWindowsDeviceName } from '../../shared/file-name.ts';
import { DATA_AGENT_STATUS_POLL_MS, DATA_INGEST_SETTLE_MS, DATA_REFRESH_BYTES_MAX } from '../../shared/limits.ts';
import type { DataChangeReason } from '../../shared/types.ts';
import { ApiError } from '../http.ts';
import { samePath, writeFileAtomic } from '../paths.ts';
import { acceptRows, ROWS_FILE_BYTES_MAX, rowsTable, rowsTarget, rowsText, type AcceptMeta, type RowsFile, type RowsTable } from './accept-rows.ts';
import { HASH_CHANGED, SOURCE_GONE } from './approvals.ts';
import { readPlainBytes, statPlain } from './files.ts';
import { DataKeyError, ensureDataKey, readDataKey } from './key.ts';
import { approvalState, DATA_NEWER_WRITE, LIVE_FILE_BYTES_MAX, liveBytes, readPageLive, updateLive, type LiveDeps, type LiveRecord } from './live.ts';
import { dataJsonText, kindLaterSentence, readPage, type PageFiles } from './page.ts';
import { setImmediateYield, STORE_CHUNK_BYTES } from './store.ts';

export const HELD_GONE = 'There are no held rows for this source any more.';
export const HELD_NEWER = 'Newer rows arrived while you were reviewing these. Review them again.';
export const HELD_APPROVAL_CHANGED = "This source's approval changed while you were reviewing the rows. Review them again.";
export const HELD_CHANGED = "The held rows changed outside Design Chamber, so they can't be used. Discard them and refresh again.";
export const HELD_FOR_QUERY = 'The rows came from a different query, so they are held for you to review.';
export const HELD_FOR_VALUES = 'The rows came from other values than the ones you asked for, so they are held for you to review.';
export const HELD_TOO_LONG = "The queries of this page's held rows are too long to keep together, so these rows were not kept. Review the held rows first.";
const TOO_LARGE = 'The rows file is larger than 20 MB.';
const NEWER_ROWS = 'The rows file is from a newer version of Design Chamber. Update Design Chamber to read it.';
const NOT_SAVED = "Couldn't save the new rows, so the old ones stay. Refresh again.";
const FOLDER_REFUSED = "The page's incoming folder is a link or not a folder, so Design Chamber won't read it.";
const TOO_MANY = "The page's incoming folder holds too many files, so Design Chamber won't read it. Ask the agent to empty it.";
const linkSentence = (name: string): string => `incoming/${name} is a link or not a plain file, so Design Chamber won't read it.`;
const unreadableSentence = (name: string): string => `incoming/${name} can't be read right now.`;
const nameSentence = (name: string): string => `The rows file has to be named incoming/${name}, in small letters, with no second file of that name.`;

/** Two looks this far apart have to find the same file: one still being written waits. */
const STABLE_MS = 300;
/** Looks at a file that keeps changing before the last pass of a turn gives up on it. */
const FINAL_LOOKS = 10;
/** JSON that stops half way is waited for this long before it counts as broken. */
export const INCOMPLETE_MS = 10_000;
const INCOMING_FILES_MAX = 2_000;
/** All held queries of a page together. They share live.json with the approvals, which must always have room. */
export const HELD_TEXT_BYTES_MAX = 512 * 1024;
const LIVE_ROOM = 64 * 1024;
/** The check value and who started it, before the rows file's own text. */
const HELD_FILE_BYTES_MAX = ROWS_FILE_BYTES_MAX + 1024;

/** What the runs through the agent (`agent-refresh.ts`) answer and are told. */
export type IngestRuns = {
  openRuns: (slug: string) => ReadonlyMap<string, OpenRun>;
  stopped: () => ReadonlySet<string>;
  settle: (slug: string, runId: string, dataset: DataId, state: 'done' | 'held' | 'failed', message?: string) => void;
};

export type IngestDeps = LiveDeps & {
  /** The page behind a slug now, under the data guard. */
  locate: (slug: string) => Promise<{ slug: string; dir: string }>;
  /** Every data page of the designs folder. */
  pages: () => Promise<string[]>;
  locked: <T>(slug: string, fn: () => Promise<T>) => Promise<T>;
  dateOrder: () => Promise<'dmy' | 'mdy' | undefined>;
  /** Forgets the page's read tables. */
  forget: (slug: string) => void;
  emit: (slug: string, reason: DataChangeReason) => void;
  /** The kinds this build offers: without `agent` nothing in `incoming/` is opened. */
  kinds: readonly SourceKind[];
  runs: IngestRuns;
};

export type IngestService = {
  /** Something changed in the page: its drop box is read shortly. */
  look: (slug: string) => void;
  /** Reads every page's drop box: files left while the service was off. */
  lookAll: () => Promise<void>;
  /** One pass now, for a turn that ended. Resolves when every whole file there is settled. Never throws. */
  ingestNow: (slug: string) => Promise<void>;
  /** While the page has an open run, the files it expects are looked at every 3 seconds. */
  followRuns: (slug: string) => void;
  /** Route 14, both decisions. */
  decideHeld: (item: { slug: string; dir: string }, dataset: DataId, body: HeldRowsBody) => Promise<void>;
  /** Forgets everything (another designs folder, or the end). Resolves when no pass is under way. */
  stop: () => Promise<void>;
};

type Csv = { name: string; identity: string; sha: string | null };
type Read =
  | { kind: 'waiting' }
  | { kind: 'bad'; message: string; csv: Csv | null }
  | { kind: 'ok'; envelope: ParsedRowsEnvelope; table: RowsTable; sha: string; csv: Csv | null };
/** A file already dealt with. `page`: data.json's hash when it was refused, or null when nothing can change the answer. */
type Seen = { file: string; csv: Csv | null; page: string | null };

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const fileOf = (id: DataId): string => `${id}.json`;

/** What a file in the drop box is now; the same answer twice means the same bytes. */
const identityOf = async (dir: string, name: string): Promise<string> => {
  const found = await statPlain(dir, [INCOMING_DIR, name]);
  return found.kind === 'ok' ? [found.size, found.mtimeMs, found.ctimeMs, found.ino].join(':') : found.kind;
};

/** The drop box's names by their small letters, so two that a case-folding disk takes for one are seen on every disk. */
const listIncoming = async (dir: string): Promise<{ ok: true; names: Map<string, string[]> } | { ok: false; message: string | null }> => {
  const folder = path.join(dir, INCOMING_DIR);
  const info = await lstat(folder).catch(() => null);
  if (info === null) return { ok: false, message: null };
  if (!info.isDirectory() || info.isSymbolicLink()) return { ok: false, message: FOLDER_REFUSED };
  const names = new Map<string, string[]>();
  let count = 0;
  for await (const entry of await opendir(folder)) {
    count += 1;
    if (count > INCOMING_FILES_MAX) return { ok: false, message: TOO_MANY };
    const key = entry.name.toLowerCase();
    names.set(key, [...(names.get(key) ?? []), entry.name]);
  }
  return { ok: true, names };
};

const isExact = (names: ReadonlyMap<string, readonly string[]>, name: string): boolean => {
  const found = names.get(name.toLowerCase());
  return found?.length === 1 && found[0] === name;
};

/** The history line of a refused, held or thrown away file; one right after the same one adds nothing. */
const note = (draft: LiveRecord, at: number, what: LiveRecord['history'][number]['what'], dataset: DataId, by: LiveRecord['history'][number]['by'], result?: string): boolean => {
  const last = draft.history.findIndex((one) => one.dataset === dataset);
  const same = draft.history[last];
  if (same?.what === what && same.by === by && same.result === result) {
    if (what === 'failed') return false;
    draft.history.splice(last, 1);
  }
  draft.history.unshift({ at: new Date(at).toISOString(), what, dataset, by, ...(result === undefined ? {} : { result }) });
  return true;
};

const heldSegments = (dataset: DataId): string[] => ['.chamber', 'data', 'held', fileOf(dataset)];
const HELD_START = '{"mac":"';

const heldMac = (key: Uint8Array, slug: string, dataset: DataId, held: Pick<LiveRecord['held'][string], 'at' | 'hash' | 'count'>, text: Uint8Array): string =>
  createHmac('sha256', key).update(`held-rows@1\n${slug}\n${dataset}\n${held.at}\n${held.hash}\n${held.count}\n`).update(text).digest('hex');

/** A held rows file, or null when it isn't the one this service signed for this very record. */
const readHeld = async (keyFile: string, page: { slug: string; dir: string }, dataset: DataId, held: LiveRecord['held'][string]): Promise<(RowsFile & { startedBy: string | null }) | null> => {
  const key = await readDataKey(keyFile).catch(() => null);
  const read = await readPlainBytes(page.dir, heldSegments(dataset), HELD_FILE_BYTES_MAX);
  if (key === null || read.kind !== 'ok') return null;
  const from = HELD_START.length + 64;
  const mac = read.bytes.subarray(HELD_START.length, from).toString('latin1');
  if (read.bytes.subarray(0, HELD_START.length).toString('latin1') !== HELD_START || !/^[0-9a-f]{64}$/.test(mac)) return null;
  const expected = heldMac(key, page.slug, dataset, held, read.bytes.subarray(from));
  if (!timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(expected, 'hex'))) return null;
  // Safe: signed, so this is what `hold` wrote.
  return JSON.parse(read.bytes.toString('utf8')) as RowsFile & { startedBy: string | null };
};

export const createIngest = (deps: IngestDeps): IngestService => {
  const seen = new Map<string, Seen>();
  /** When a file that stops half way was first found so. */
  const incomplete = new Map<string, { file: string; at: number }>();
  const timers = new Map<string, NodeJS.Timeout>();
  const followed = new Map<string, NodeJS.Timeout>();
  /** One pass at a time in the whole service: each may hold 20 MB of rows. */
  let chain: Promise<void> = Promise.resolve();
  let era = 0;

  const keyOf = (slug: string, dataset: DataId): string => `${slug}\u0000${dataset}`;
  const codeOf = (error: unknown): string => (error instanceof ApiError ? error.code : ((error as NodeJS.ErrnoException).code ?? 'error'));

  const later = (slug: string, ms: number): void => {
    if (timers.has(slug)) return;
    const timer = setTimeout(() => {
      timers.delete(slug);
      void enqueue(slug, false);
    }, ms);
    timer.unref();
    timers.set(slug, timer);
  };

  const enqueue = (slug: string, final: boolean): Promise<void> => {
    const mine = era;
    chain = chain.then(() => (mine === era ? pass(slug, final) : undefined)).catch((error: unknown) => deps.log.warn('data.ingest-failed', { slug, code: codeOf(error) }));
    return chain;
  };

  const settleRuns = (slug: string, dataset: DataId, run: string | null, state: 'done' | 'held' | 'failed', message?: string): void => {
    if (run !== null) deps.runs.settle(slug, run, dataset, state, message);
  };

  /** The page as it is now, still the one this pass started on; null when its rows can't be judged yet. */
  const pageNow = async (slug: string, dir: string): Promise<PageFiles | null> => {
    const item = await deps.locate(slug);
    if (!samePath(item.dir, dir)) return null;
    const page = await readPage(slug, item.dir);
    return page.parsed.definition === null || page.parsed.readOnly ? null : page;
  };

  /** Says why in the history and to the run. `run` undefined: the file couldn't say, so every run waiting for this dataset. */
  const refuse = async (slug: string, dir: string, dataset: DataId, message: string, run?: string | null): Promise<void> => {
    await deps
      .locked(slug, async () => {
        const page = await pageNow(slug, dir);
        if (page === null) return;
        const wrote = await updateLive(deps, slug, page.dir, 'refresh history', (draft) => note(draft, deps.now(), 'failed', dataset, 'agent', clip(message, 200)));
        if (wrote) deps.emit(slug, 'runs');
      })
      // Only the history line is lost; the run still gets the reason.
      .catch((error: unknown) => deps.log.warn('data.ingest-history-not-saved', { slug, code: codeOf(error) }));
    const runs = run === undefined ? [...deps.runs.openRuns(slug)].flatMap(([id, asked]) => (asked.has(dataset) ? [id] : [])) : [run];
    for (const id of runs) settleRuns(slug, dataset, id, 'failed', message);
  };

  const readCsv = async (dir: string, names: ReadonlyMap<string, readonly string[]>, name: string, hints: readonly ColumnHint[]): Promise<{ kind: 'waiting' } | { kind: 'bad'; message: string; csv: Csv } | { kind: 'ok'; table: RowsTable; csv: Csv }> => {
    const bad = (message: string, identity: string) => ({ kind: 'bad' as const, message, csv: { name, identity, sha: null } });
    if (isWindowsDeviceName(name)) return bad(linkSentence(name), 'name');
    const before = await identityOf(dir, name);
    if (before === 'missing') return bad(`The rows file names incoming/${name}, which isn't there. Write it before the JSON.`, before);
    if (!isExact(names, name) && names.has(name.toLowerCase())) return bad(`Two files in incoming/ share the name ${name} in other letters, or it is spelled another way in the rows file.`, before);
    await delay(STABLE_MS);
    if ((await identityOf(dir, name)) !== before) return { kind: 'waiting' };
    const read = await readPlainBytes(dir, [INCOMING_DIR, name], DATA_REFRESH_BYTES_MAX);
    if (read.kind !== 'ok') return bad(read.kind === 'too-large' ? TOO_LARGE : read.kind === 'link' ? linkSentence(name) : unreadableSentence(name), before);
    // In pieces, so the reader lets other requests through between them.
    const pieces = Array.from({ length: Math.ceil(read.bytes.byteLength / STORE_CHUNK_BYTES) }, (_, at) => read.bytes.subarray(at * STORE_CHUNK_BYTES, (at + 1) * STORE_CHUNK_BYTES));
    const order = await deps.dateOrder();
    const result = await readSourceFile(pieces, { name, declaredBytes: read.bytes.byteLength, columns: hints, read: {}, yieldBetweenChunks: setImmediateYield, ...(order === undefined ? {} : { localeDateOrder: order }) });
    return result.ok ? { kind: 'ok', table: result.table, csv: { name, identity: before, sha: read.sha } } : bad(result.refusal.message, before);
  };

  /** One whole rows file as a table, or why it isn't one. */
  const readRows = async (slug: string, dir: string, names: ReadonlyMap<string, readonly string[]>, dataset: { id: DataId; columns: readonly ColumnHint[] }, identity: string, final: boolean): Promise<Read> => {
    const name = fileOf(dataset.id);
    const bad = (message: string): Read => ({ kind: 'bad', message, csv: null });
    const read = await readPlainBytes(dir, [INCOMING_DIR, name], DATA_REFRESH_BYTES_MAX);
    if (read.kind === 'missing') return { kind: 'waiting' };
    if (read.kind !== 'ok') return bad(read.kind === 'too-large' ? TOO_LARGE : read.kind === 'link' ? linkSentence(name) : unreadableSentence(name));
    const text = dataJsonText(read.bytes);
    const key = keyOf(slug, dataset.id);
    if (!text.trimEnd().endsWith('}') && !final) {
      const first = incomplete.get(key);
      if (first?.file !== identity) incomplete.set(key, { file: identity, at: deps.now() });
      if (first?.file !== identity || deps.now() - first.at < INCOMPLETE_MS) return { kind: 'waiting' };
    }
    incomplete.delete(key);
    const parsed = parseRowsEnvelope(text);
    if (!parsed.ok) return bad(parsed.reason);
    // A later format may say something about the rows this build can't see.
    if (parsed.readOnly) return bad(NEWER_ROWS);
    const { envelope } = parsed;
    if (envelope.rowsFile !== undefined) {
      const typed = envelope.columns.flatMap(({ name: column, type }) => (type === undefined ? [] : [{ name: column, type }]));
      const csv = await readCsv(dir, names, envelope.rowsFile, [...dataset.columns, ...typed]);
      return csv.kind === 'ok' ? { ...csv, envelope, sha: read.sha } : csv;
    }
    const order = await deps.dateOrder();
    const table = envelopeTable(envelope, dataset.columns, order === undefined ? {} : { localeDateOrder: order });
    return table.ok ? { kind: 'ok', envelope, table: table.table, sha: read.sha, csv: null } : bad(table.refusal.message);
  };

  /** Removes a file only while it still holds the bytes that were read. False when it stays. */
  const removeRead = async (dir: string, name: string, sha: string): Promise<'gone' | 'changed' | 'stuck'> => {
    const now = await readPlainBytes(dir, [INCOMING_DIR, name], DATA_REFRESH_BYTES_MAX);
    if (now.kind === 'missing') return 'gone';
    if (now.kind !== 'ok' || now.sha !== sha) return 'changed';
    return rm(path.join(dir, INCOMING_DIR, name), { force: true }).then(
      () => 'gone',
      () => 'stuck',
    );
  };

  const metaOf = (envelope: ParsedRowsEnvelope, hash: string | null, run: string | null, params: Record<string, string | number> | undefined): AcceptMeta => ({
    by: 'agent',
    hash,
    run,
    startedBy: envelope.startedBy ?? null,
    // The agent's own words, shown to the user.
    verified: envelope.verified === undefined ? null : clip(oneLine(stripInvisible(envelope.verified)), 200),
    history: envelope.startedBy === 'scheduled-task' ? 'scheduled-task' : 'agent',
    ...(params === undefined ? {} : { params }),
  });

  /** Keeps the rows aside for the user, over an older held set, with the signed record of the query they came from. */
  const hold = async (page: PageFiles, dataset: DataId, table: RowsTable, meta: AcceptMeta, record: Pick<LiveRecord['held'][string], 'reason' | 'canonical' | 'hash'>): Promise<void> => {
    const at = new Date(deps.now()).toISOString();
    const held = { ...record, at, count: table.store.rowCount };
    const target = await rowsTarget(page.dir, dataset, 'held');
    const key = await ensureDataKey(deps.keyFile).catch((error: unknown) => {
      throw error instanceof DataKeyError ? new ApiError('internal', NOT_SAVED) : error;
    });
    const rest = Buffer.from(`","startedBy":${JSON.stringify(meta.startedBy)},${(await rowsText(dataset, table, meta, at)).slice(1)}`, 'utf8');
    const old = await readPlainBytes(page.dir, heldSegments(dataset), HELD_FILE_BYTES_MAX);
    await writeFileAtomic(target, Buffer.concat([Buffer.from(`${HELD_START}${heldMac(key, page.slug, dataset, held, rest)}`), rest]), { createDirs: false });
    try {
      await updateLive(deps, page.slug, page.dir, 'held rows', (draft) => {
        draft.held[dataset] = held;
        const isTooLong = (): boolean => Object.values(draft.held).reduce((sum, one) => sum + Buffer.byteLength(one.canonical), 0) > HELD_TEXT_BYTES_MAX || liveBytes(draft) > LIVE_FILE_BYTES_MAX - LIVE_ROOM;
        if (isTooLong()) for (const id of Object.keys(draft.held)) if (!page.definition.datasets.some((one) => one.id === id)) delete draft.held[id];
        if (isTooLong()) throw new ApiError('invalid', HELD_TOO_LONG);
        return note(draft, deps.now(), 'held', dataset, meta.history);
      });
    } catch (error) {
      await (old.kind === 'ok' ? writeFileAtomic(target, old.bytes, { createDirs: false }) : rm(target, { force: true })).catch(() => undefined);
      throw error;
    }
  };

  /** A held file nobody asks about any more. Its record is gone, so one that can't be removed is worth nothing. */
  const dropHeldFile = async (dir: string, dataset: DataId): Promise<void> => {
    const found = await statPlain(dir, heldSegments(dataset));
    if (found.kind === 'ok') await rm(found.file, { force: true }).catch(() => undefined);
  };

  type Outcome = { state: 'done' | 'held' | 'discarded' | 'left'; run: string | null; message?: string } | { state: 'refused'; run: string | null; message: string };

  /** Judges and keeps, under the page's lock. */
  const deliver = async (slug: string, dir: string, id: DataId, read: Extract<Read, { kind: 'ok' }>): Promise<Outcome> => {
    const page = await pageNow(slug, dir);
    if (page === null) return { state: 'left', run: null };
    // Only approvals that pass the signature and the counter are in here.
    const { live } = await readPageLive(page.dir, slug, deps.keyFile);
    const { envelope, table } = read;
    const dataset = page.definition.datasets.find((one) => one.id === id) ?? null;
    // Under the name of one dataset, rows for another are nobody's.
    const openRuns = deps.runs.openRuns(slug);
    const decision = decideIngest(envelope, dataset, live, openRuns, deps.runs.stopped());
    if (decision.do !== 'accept' && decision.do !== 'hold') {
      if (decision.do === 'reject') return { state: 'refused', run: decision.run, message: decision.reason };
      await updateLive(deps, slug, page.dir, 'refresh history', (draft) => note(draft, deps.now(), 'discarded', id, 'agent', decision.reason));
      return { state: 'discarded', run: null };
    }
    // The envelope's own column list was judged; a CSV's header is what the rows really have.
    const missing = missingColumn(table.columns, dataset?.columns ?? []);
    if (missing !== null) return { state: 'refused', run: decision.run, message: missing };
    const asked = decision.run === null ? undefined : openRuns.get(decision.run)?.get(id);
    if (decision.do === 'hold') {
      await hold(page, id, table, metaOf(envelope, decision.canonical === '' ? null : decision.hash, decision.run, envelope.params ?? envelope.query?.params), decision);
      return { state: 'held', run: decision.run, message: decision.reason === 'params' ? HELD_FOR_VALUES : HELD_FOR_QUERY };
    }
    const judged = live.approvals[id];
    // Accepted rows that don't name a value were judged to have used its default.
    const loaded = dataset?.source.kind === 'agent' ? withDefaults(dataset.source.params ?? [], asked === undefined ? (envelope.params ?? envelope.query?.params ?? {}) : Object.fromEntries(asked.params)) : undefined;
    await acceptRows(deps, page, id, table, metaOf(envelope, decision.hash, decision.run, loaded), (draft) => {
      // Another service on the same folder may have changed the decision since it was read above.
      if (draft.approvals[id]?.hash !== judged?.hash || draft.approvals[id]?.decision !== judged?.decision) throw new ApiError('conflict', HASH_CHANGED);
      // Newer rows than the ones that waited.
      delete draft.held[id];
    });
    if (live.held[id] !== undefined) await dropHeldFile(page.dir, id);
    deps.forget(slug);
    return { state: 'done', run: decision.run };
  };

  /** Deals with one whole file. Answers true when it has to be looked at again. */
  const settleFile = async (page: PageFiles, id: DataId, identity: string, read: Exclude<Read, { kind: 'waiting' }>): Promise<boolean> => {
    const { slug, dir } = page;
    const key = keyOf(slug, id);
    const refused = async (message: string, run?: string | null): Promise<false> => {
      seen.set(key, { file: identity, csv: read.csv, page: page.sha });
      await refuse(slug, dir, id, message, run);
      return false;
    };
    if (read.kind === 'bad') return refused(read.message);
    let outcome: Outcome;
    let again = false;
    try {
      outcome = await deps.locked(slug, async () => {
        const done = await deliver(slug, dir, id, read);
        if (done.state === 'left' || done.state === 'refused') return done;
        const file = await removeRead(dir, fileOf(id), read.sha);
        // The CSV named after the dataset is its own; any other may be meant for more than one.
        if (read.csv?.sha != null && read.csv.name.replace(/\.(csv|tsv)$/, '') === id) await removeRead(dir, read.csv.name, read.csv.sha);
        // Newer rows came while these were being saved: they are next. One that can't be removed is not read twice.
        if (file === 'changed') again = true;
        if (file === 'stuck') seen.set(key, { file: identity, csv: null, page: null });
        else seen.delete(key);
        return done;
      });
    } catch (error) {
      // Rows or queries too big to keep stay so. Anything else (a full disk, a newer live.json) may pass.
      if (error instanceof ApiError && error.code === 'invalid') return refused(error.message);
      deps.log.warn('data.ingest-not-saved', { slug, code: codeOf(error) });
      for (const [run, asked] of deps.runs.openRuns(slug)) if (asked.has(id)) settleRuns(slug, id, run, 'failed', error instanceof ApiError ? error.message : NOT_SAVED);
      return false;
    }
    if (outcome.state === 'refused') return refused(outcome.message, outcome.run);
    if (outcome.state === 'done' || outcome.state === 'held') {
      settleRuns(slug, id, outcome.run, outcome.state, outcome.message);
      deps.emit(slug, outcome.state === 'done' ? 'rows' : 'held');
    } else if (outcome.state === 'discarded') deps.emit(slug, 'runs');
    return again;
  };

  const isSeen = async (page: PageFiles, id: DataId, identity: string): Promise<boolean> => {
    const one = seen.get(keyOf(page.slug, id));
    if (one === undefined || one.file !== identity) return false;
    if (one.page === null) return true;
    return one.page === page.sha && (one.csv === null || (await identityOf(page.dir, one.csv.name)) === one.csv.identity);
  };

  const pass = async (slug: string, final: boolean): Promise<void> => {
    if (!deps.kinds.includes('agent')) return;
    const mine = era;
    const item = await deps.locate(slug).catch((error: unknown) => {
      if (error instanceof ApiError) return null;
      throw error;
    });
    if (item === null) return;
    const listed = await listIncoming(item.dir);
    if (!listed.ok && listed.message === null) return;
    const page = await pageNow(slug, item.dir);
    if (page === null) return;
    if (!listed.ok) {
      // Which files are there can't be said, so only a run that waits for one hears of it.
      deps.log.warn('data.incoming-refused', { slug });
      const waitedFor = new Set([...deps.runs.openRuns(slug).values()].flatMap((asked) => [...asked.keys()]));
      for (const id of waitedFor) await refuse(slug, item.dir, id, listed.message ?? FOLDER_REFUSED);
      return;
    }
    const { names } = listed;
    let left: { id: DataId; columns: readonly ColumnHint[]; identity: string }[] = [];
    for (const { id, columns } of page.definition.datasets) {
      if (!names.has(fileOf(id))) continue;
      // Windows opens `con.json` as a device, so it is refused on every disk.
      const device = isWindowsDeviceName(fileOf(id));
      const exact = !device && isExact(names, fileOf(id));
      const identity = exact ? await identityOf(page.dir, fileOf(id)) : `named:${JSON.stringify(names.get(fileOf(id)))}`;
      if (identity === 'missing' || (await isSeen(page, id, identity))) continue;
      if (exact) left.push({ id, columns, identity });
      else await settleFile(page, id, identity, { kind: 'bad', message: device ? linkSentence(fileOf(id)) : nameSentence(fileOf(id)), csv: null });
    }
    let isWaiting = false;
    for (let looks = 0; left.length > 0 && looks < (final ? FINAL_LOOKS : 1); looks += 1) {
      await delay(STABLE_MS);
      const next: typeof left = [];
      for (const one of left) {
        // Stopped, or another designs folder.
        if (mine !== era) return;
        const now = await identityOf(page.dir, fileOf(one.id));
        if (now === 'missing') continue;
        const read = now === one.identity ? await readRows(slug, page.dir, names, one, now, final) : { kind: 'waiting' as const };
        if (read.kind === 'waiting') next.push({ ...one, identity: now });
        else if (await settleFile(page, one.id, now, read)) isWaiting = true;
      }
      left = next;
    }
    if ((isWaiting || left.length > 0) && mine === era) later(slug, DATA_INGEST_SETTLE_MS);
  };

  /** The held rows are still the very ones the user read. */
  const assertRead = (held: LiveRecord['held'][string], body: Pick<HeldRowsBody, 'hash' | 'at'>): void => {
    if (held.hash !== body.hash) throw new ApiError('conflict', HASH_CHANGED);
    if (held.at !== body.at) throw new ApiError('conflict', HELD_NEWER);
  };

  const discard = (page: PageFiles, dataset: DataId, body: HeldRowsBody): Promise<boolean> =>
    updateLive(deps, page.slug, page.dir, 'decision', (draft) => {
      const held = draft.held[dataset];
      if (held === undefined) return false;
      assertRead(held, body);
      delete draft.held[dataset];
      return note(draft, deps.now(), 'discarded', dataset, 'click');
    });

  /**
   * The held rows become the page's. Their query is approved with them only when it is the one the page has now and the
   * review said so: the rows, the page's query and what happens to the approval all have to be as the user read them.
   */
  const useHeld = async (page: PageFiles, id: DataId, body: HeldRowsBody): Promise<boolean> => {
    if (!deps.kinds.includes('agent')) throw new ApiError('invalid', kindLaterSentence('agent'));
    const held = (await readPageLive(page.dir, page.slug, deps.keyFile)).live.held[id];
    if (held === undefined) throw new ApiError('not-found', HELD_GONE);
    assertRead(held, body);
    const dataset = page.definition.datasets.find((one) => one.id === id);
    if (dataset?.source.kind !== 'agent') throw new ApiError('not-found', SOURCE_GONE);
    const { source } = dataset;
    const now = canonicalSource(source);
    if (now.hash !== body.pageHash) throw new ApiError('conflict', HASH_CHANGED);
    const file = await readHeld(deps.keyFile, page, id, held);
    if (file === null) throw new ApiError('conflict', HELD_CHANGED);
    const { table } = await rowsTable(dataset, file, held.hash);
    const missing = missingColumn(table.columns, dataset.columns);
    if (missing !== null) throw new ApiError('invalid', missing);
    const isPages = now.hash === held.hash && readApproval({ hash: now.hash, canonical: now.text }) !== null;
    // Rows of another query only say what they say; the page's own fall back to its defaults, as accepted ones do.
    const loaded = isPages ? withDefaults(dataset.source.params ?? [], file.params ?? {}) : file.params;
    let approved = false;
    const meta: AcceptMeta = { by: 'agent', hash: held.canonical === '' ? null : held.hash, run: file.run ?? null, startedBy: file.startedBy, verified: file.verified ?? null, history: 'approve', ...(loaded === undefined ? {} : { params: loaded }) };
    await acceptRows(deps, page, id, table, meta, (draft) => {
      const still = draft.held[id];
      if (still === undefined) throw new ApiError('not-found', HELD_GONE);
      assertRead(still, body);
      const before = draft.approvals[id];
      const approves = isPages && approvalState(source, before, page.project) !== 'approved';
      if (approves !== body.approves) throw new ApiError('conflict', HELD_APPROVAL_CHANGED);
      if (approves && body.project !== page.project) throw new ApiError('conflict', PROJECT_MOVED);
      delete draft.held[id];
      if (!approves) return;
      const at = new Date(deps.now()).toISOString();
      draft.approvals[id] = { decision: 'approved', hash: now.hash, canonical: now.text, at, loopback: null, project: page.project };
      draft.history.unshift({ at, what: 'approved', dataset: id, by: 'click' });
      approved = true;
    });
    deps.forget(page.slug);
    return approved;
  };

  return {
    look: (slug) => later(slug, DATA_INGEST_SETTLE_MS),

    lookAll: async () => {
      if (!deps.kinds.includes('agent')) return;
      const mine = era;
      for (const slug of await deps.pages()) {
        if (mine !== era) return;
        await enqueue(slug, false);
      }
    },

    ingestNow: (slug) => enqueue(slug, true),

    followRuns: (slug) => {
      if (followed.has(slug) || deps.runs.openRuns(slug).size === 0) return;
      let looking = false;
      const timer = setInterval(() => {
        const expected = new Set([...deps.runs.openRuns(slug).values()].flatMap((asked) => [...asked.keys()]));
        if (expected.size === 0) {
          clearInterval(timer);
          followed.delete(slug);
          return;
        }
        if (looking) return;
        looking = true;
        void (async () => {
          const { dir } = await deps.locate(slug);
          for (const id of expected) if ((await identityOf(dir, fileOf(id))) !== 'missing') return enqueue(slug, false);
        })()
          .catch(() => undefined)
          .finally(() => (looking = false));
      }, DATA_AGENT_STATUS_POLL_MS);
      timer.unref();
      followed.set(slug, timer);
    },

    decideHeld: async ({ slug, dir }, dataset, body) => {
      const { decision } = body;
      const approved = await deps.locked(slug, async () => {
        const page = await readPage(slug, dir);
        if (page.parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
        const used = decision === 'approve' && (await useHeld(page, dataset, body));
        // `discard` first makes a live.json that was moved aside worthless, and only then says there was nothing.
        if (decision === 'discard' && !(await discard(page, dataset, body))) throw new ApiError('not-found', HELD_GONE);
        await dropHeldFile(dir, dataset);
        return used;
      });
      if (approved) deps.emit(slug, 'approvals');
      deps.emit(slug, decision === 'approve' ? 'rows' : 'held');
    },

    stop: async () => {
      era += 1;
      for (const timer of timers.values()) clearTimeout(timer);
      for (const timer of followed.values()) clearInterval(timer);
      timers.clear();
      followed.clear();
      seen.clear();
      incomplete.clear();
      await chain;
    },
  };
};
