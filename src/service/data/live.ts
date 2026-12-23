// A data page's service-owned live state, `.chamber/data/live.json` (`design-chamber/data-live@1`,
// documentation/specs/phase-4-data-technical.md AD-D3, AD-D8; phase-5-data-plan.md §5.2): the page's settings, its
// approvals, the records of its accepted and held rows, its refresh chat and its history.
//
// Every write carries `mac = HMAC-SHA256(key, "data-live@1\n" + slug + "\n" + canonical JSON of the record without
// mac)` with the key of `key.ts`. A record whose MAC does not verify (the agent wrote it, a folder copied from another
// computer, a key that was deleted) reads as the defaults: no approvals, no accepted rows, the settings unset, and a
// service write starts again from the defaults, so nothing an unverified file says is ever signed. A newer schema is
// read for nothing and never written (409).
//
// The MAC can't tell an older record from the latest one, so a verified record also carries the page's approval counter
// (`approval-counter.ts`). One with a lower number, or a page with no number, keeps its rows, history and cache ages, and
// its approvals, held rows and refresh on open don't count. `updateLive` is the one way to write the file: it raises
// the counter by itself, before it writes, whenever a change touches any of those, so no caller can forget to.

import { createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

import type { ApprovalView } from '../../shared/api.ts';
import { canonicalSource, readApproval } from '../../shared/data/approval.ts';
import { DATA_PARAM_NAME_PATTERN } from '../../shared/data/data-json.ts';
import { PROJECT_CHANGED_SENTENCE, PROJECT_UNSIGNED_SENTENCE } from '../../shared/data/project-link.ts';
import { parseReadOptions } from '../../shared/data/read-options.ts';
import { DATA_LIVE_SCHEMA, type CacheAge, type DataId, type DataLive, type LiveSource } from '../../shared/data/types.ts';
import { DATA_HISTORY_MAX, DATA_ID_PATTERN, DATA_PARAM_TEXT_MAX, DATA_PARAMS_MAX, DATA_ROWS_MAX, DATA_RUN_ID_PATTERN, PROJECT_DIRECTORY_MAX, SESSION_ID_MAX } from '../../shared/limits.ts';
import type { JsonValue } from '../../shared/types.ts';
import { checkCaptureUrl, type AllowedLoopback } from '../capture/address-policy.ts';
import type { Logger } from '../context.ts';
import { ApiError } from '../http.ts';
import { CHAMBER_REFUSED, ensureChamberFolder, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { approvalCounterPath, ApprovalCounterError, raiseApprovalCounter, readApprovalCounter } from './approval-counter.ts';
import { ensurePlainFolder, FolderRefusedError, readPlainBytes, sha256Hex } from './files.ts';
import { DataKeyError, ensureDataKey, readDataKey } from './key.ts';

export const LIVE_SEGMENTS: readonly string[] = Object.freeze(['.chamber', 'data', 'live.json']);
/**
 * An approval holds its source's whole text, and data.json (2 MiB) can be nearly all choice lists, which JSON inside JSON
 * at most doubles: 4 MiB holds every source of such a page. A write past it is refused before anything changes, because
 * a file past it could never be read again. Versions up to 0.10.3 stop at 1 MiB and then leave the file alone.
 */
export const LIVE_FILE_BYTES_MAX = 4 * 1024 * 1024;
export const LIVE_SCHEMA_PATTERN = /^design-chamber\/data-live@([1-9][0-9]{0,5})$/;
const MAC_PATTERN = /^[0-9a-f]{64}$/;

/** A newer build's data page: read what this build knows, write nothing (AD-D3). */
export const DATA_NEWER_WRITE = 'Update Design Chamber to change this data page.';
/** Shown when a record's MAC fails and it held approvals (AD-D8). */
export const LIVE_UNVERIFIED = "Approvals from another computer or an older setup don't count here. Review them again.";

export type LiveRecord = Omit<DataLive, 'mac'>;

export const CACHE_AGES: ReadonlySet<string> = new Set<CacheAge>(['15m', '1h', '6h', '1d', '1w', 'never']);
const HISTORY_WHAT = new Set(['approved', 'declined', 'removed-approval', 'refreshed', 'failed', 'held', 'discarded']);
const HISTORY_BY = new Set(['click', 'open', 'approve', 'agent', 'scheduled-task']);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (rec: Record<string, unknown>, key: string): unknown => (Object.hasOwn(rec, key) ? rec[key] : undefined);
/** No prototype: a dataset may be called `constructor`. */
const dict = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

export const emptyLive = (): LiveRecord => ({
  schema: DATA_LIVE_SCHEMA,
  seq: 0,
  settings: { cacheAge: null, cacheAgeBySource: dict<CacheAge>(), refreshOnOpen: false },
  approvals: dict(),
  rows: dict(),
  held: dict(),
  history: [],
  refreshChat: null,
  noticeShown: false,
});

/** JSON with every object's keys sorted (code unit order), the form the MAC is taken over. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((one) => canonicalJson(one)).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((key) => rec[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(rec[key])}`).join(',')}}`;
};

/** The MAC of a record (without its own `mac`) for this page's slug. */
export const macOf = (key: Uint8Array, slug: string, record: Record<string, unknown>): string => {
  const { mac: _mac, ...rest } = record;
  return createHmac('sha256', key).update(`data-live@1\n${slug}\n${canonicalJson(rest)}`).digest('hex');
};

const macMatches = (key: Uint8Array, slug: string, record: Record<string, unknown>): boolean => {
  const mac = own(record, 'mac');
  if (typeof mac !== 'string' || !MAC_PATTERN.test(mac)) return false;
  const expected = Buffer.from(macOf(key, slug, record), 'hex');
  return timingSafeEqual(expected, Buffer.from(mac, 'hex'));
};

/** The settings and history this build reads from a verified record; anything malformed is the default. */
const settingsOf = (raw: unknown): LiveRecord['settings'] => {
  const out = emptyLive().settings;
  if (!isRec(raw)) return out;
  const cacheAge = own(raw, 'cacheAge');
  if (typeof cacheAge === 'string' && CACHE_AGES.has(cacheAge)) out.cacheAge = cacheAge as CacheAge;
  const bySource = own(raw, 'cacheAgeBySource');
  if (isRec(bySource)) {
    for (const id of Object.keys(bySource).slice(0, 200)) {
      const value = bySource[id];
      if (DATA_ID_PATTERN.test(id) && typeof value === 'string' && CACHE_AGES.has(value)) out.cacheAgeBySource[id] = value as CacheAge;
    }
  }
  if (own(raw, 'refreshOnOpen') === true) out.refreshOnOpen = true;
  return out;
};

const historyOf = (raw: unknown): LiveRecord['history'] => {
  if (!Array.isArray(raw)) return [];
  const out: LiveRecord['history'] = [];
  for (const entry of raw.slice(0, DATA_HISTORY_MAX)) {
    if (!isRec(entry)) continue;
    const at = own(entry, 'at');
    const what = own(entry, 'what');
    const dataset = own(entry, 'dataset');
    const by = own(entry, 'by');
    const result = own(entry, 'result');
    if (typeof at !== 'string' || !ISO.test(at) || typeof what !== 'string' || !HISTORY_WHAT.has(what) || typeof dataset !== 'string' || !DATA_ID_PATTERN.test(dataset) || typeof by !== 'string' || !HISTORY_BY.has(by)) continue;
    out.push({
      at,
      what: what as LiveRecord['history'][number]['what'],
      dataset,
      by: by as LiveRecord['history'][number]['by'],
      ...(typeof result === 'string' ? { result: result.slice(0, 200) } : {}),
    });
  }
  return out;
};

const SHA = /^[0-9a-f]{64}$/;
/** The page's own parameters, and as many others that used held rows may name. */
const PARAMS_KEPT_MAX = 2 * DATA_PARAMS_MAX;
const HELD_REASONS: ReadonlySet<unknown> = new Set(['changed-query', 'declined', 'params']);
const isIso = (value: unknown): value is string => typeof value === 'string' && ISO.test(value);
const isSha = (value: unknown): value is string => typeof value === 'string' && SHA.test(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= DATA_ROWS_MAX;
const orNull = (value: unknown, max: number): value is string | null => value === null || (typeof value === 'string' && value.length <= max);

/** The host and port on this computer a web source names, as an approval records them; null for any other address. */
export const loopbackOf = (source: LiveSource): AllowedLoopback | null => {
  if (source.kind !== 'web') return null;
  const checked = checkCaptureUrl(source.url);
  return checked.ok && (checked.target.localhost || checked.target.literal?.kind === 'loopback') ? { host: checked.target.host, port: checked.target.port } : null;
};

const sameJson = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

const isProject = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= PROJECT_DIRECTORY_MAX;

/** One approval, or null: the text must be its hash and readable, and a confirm only ever covers the address in it. */
const approvalOf = (raw: Record<string, unknown>): LiveRecord['approvals'][string] | null => {
  const { decision, hash, canonical, at, loopback, project } = raw;
  if ((decision !== 'approved' && decision !== 'declined') || !isSha(hash) || typeof canonical !== 'string' || !isIso(at)) return null;
  const source = readApproval({ hash, canonical });
  if (source === null) return null;
  const local = loopbackOf(source);
  if (loopback !== null && (local === null || !sameJson(loopback, local))) return null;
  return { decision, hash, canonical, at, loopback: loopback === null ? null : local, ...(project === null || isProject(project) ? { project } : {}) };
};

/** A record's parameter values, or null when they aren't ones. */
const paramsOf = (raw: unknown): Record<string, string | number> | null => {
  const entries = isRec(raw) ? Object.entries(raw) : null;
  if (entries === null || entries.length > PARAMS_KEPT_MAX) return null;
  const valid = entries.every(([name, value]) => DATA_PARAM_NAME_PATTERN.test(name) && (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.length <= DATA_PARAM_TEXT_MAX));
  // Safe: every value was just checked.
  return valid ? (Object.fromEntries(entries) as Record<string, string | number>) : null;
};

const rowsOf = (raw: Record<string, unknown>): LiveRecord['rows'][string] | null => {
  const { sha256, acceptedAt, by, hash, run, startedBy, verified, count, read, params } = raw;
  if (!isSha(sha256) || !isIso(acceptedAt) || (by !== 'web' && by !== 'agent') || (hash !== null && !isSha(hash)) || !isCount(count)) return null;
  if (run !== null && !(typeof run === 'string' && DATA_RUN_ID_PATTERN.test(run))) return null;
  if (!orNull(startedBy, 40) || !orNull(verified, 200)) return null;
  const options = read === undefined ? null : isRec(read) ? parseReadOptions(read) : { ok: false as const };
  const values = params === undefined ? undefined : paramsOf(params);
  if (options?.ok === false || values === null) return null;
  return { sha256, acceptedAt, by, hash, run, startedBy, verified, count, ...(options === null ? {} : { read: options.read }), ...(values === undefined ? {} : { params: values }) };
};

/** `canonical` is empty when the rows named no query; `hash` is always its sha256 (`decideIngest`). */
const heldOf = (raw: Record<string, unknown>): LiveRecord['held'][string] | null => {
  const { hash, canonical, reason, at, count } = raw;
  if (!isSha(hash) || typeof canonical !== 'string' || sha256Hex(canonical) !== hash || !HELD_REASONS.has(reason) || !isIso(at) || !isCount(count)) return null;
  // Safe: HELD_REASONS holds exactly the reasons of the type.
  return { hash, canonical, reason: reason as LiveRecord['held'][string]['reason'], at, count };
};

const chatOf = (raw: unknown): LiveRecord['refreshChat'] => {
  if (!isRec(raw)) return null;
  const { sessionId, startedAt, project } = raw;
  return typeof sessionId === 'string' && sessionId.length <= SESSION_ID_MAX && /^[\w.-]+$/.test(sessionId) && isIso(startedAt) ? { sessionId, startedAt, ...(isProject(project) ? { project } : {}) } : null;
};

/** A record per dataset: a malformed entry is dropped alone. */
const entriesOf = <T>(raw: unknown, read: (entry: Record<string, unknown>) => T | null): Record<string, T> => {
  const out = dict<T>();
  if (!isRec(raw)) return out;
  for (const [id, entry] of Object.entries(raw)) {
    const parsed = DATA_ID_PATTERN.test(id) && isRec(entry) ? read(entry) : null;
    if (parsed !== null) out[id] = parsed;
  }
  return out;
};

/**
 * What live.json says, as far as this build trusts it.
 * - `absent`: no file yet. `ok`: verified with the key. `unverified`: not JSON, not this format, the MAC failed or
 *   there is no key (read as the defaults; a write starts again from them).
 * - `newer`: a later schema (never written). `unreadable`: a link, not a plain file, or past the cap (never written).
 * Only `ok` carries the file's records and unknown keys into the next write (`kept`).
 */
export type LiveRead = {
  state: 'absent' | 'ok' | 'unverified' | 'newer' | 'unreadable';
  live: LiveRecord;
  /** The verified record as read (unknown keys included), the base of the next write. Empty unless `ok`. */
  kept: Record<string, unknown>;
  /** The file held approvals that didn't verify or no longer count (the Sources panel's review sentence). */
  approvalsDropped: boolean;
};

/** `counter`: the page's number (`readApprovalCounter`), read before this so a write in between can't look like an old file. */
export const readLive = async (dir: string, slug: string, key: Uint8Array | null, counter: number | null): Promise<LiveRead> => {
  const empty = (state: LiveRead['state'], approvalsDropped = false): LiveRead => ({ state, live: emptyLive(), kept: {}, approvalsDropped });
  const read = await readPlainBytes(dir, LIVE_SEGMENTS, LIVE_FILE_BYTES_MAX);
  if (read.kind === 'missing') return empty('absent');
  // A link, a folder, a FIFO or a file past the cap: never read, never written over.
  if (read.kind !== 'ok') return empty('unreadable');
  let raw: unknown;
  try {
    raw = JSON.parse(read.bytes.toString('utf8'));
  } catch {
    // Not JSON (a torn copy, an agent's edit): nothing in it counts, and the next write starts from the defaults.
    return empty('unverified');
  }
  if (!isRec(raw)) return empty('unverified');
  const schema = own(raw, 'schema');
  const match = typeof schema === 'string' ? LIVE_SCHEMA_PATTERN.exec(schema) : null;
  if (match === null) return empty('unverified');
  if (Number(match[1]) > 1) return empty('newer');
  if (key === null || !macMatches(key, slug, raw)) {
    const approvals = own(raw, 'approvals');
    return empty('unverified', isRec(approvals) && Object.keys(approvals).length > 0);
  }
  const live = emptyLive();
  const seq = own(raw, 'seq');
  if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0) live.seq = seq;
  live.settings = settingsOf(own(raw, 'settings'));
  live.history = historyOf(own(raw, 'history'));
  live.noticeShown = own(raw, 'noticeShown') === true;
  live.rows = entriesOf(own(raw, 'rows'), rowsOf);
  live.refreshChat = chatOf(own(raw, 'refreshChat'));
  const approvals = entriesOf(own(raw, 'approvals'), approvalOf);
  if (counter === null || live.seq < counter) {
    // An older file put back, a stop between the two writes, or a lost counter: ask again.
    live.settings.refreshOnOpen = false;
    return { state: 'ok', live, kept: raw, approvalsDropped: Object.keys(approvals).length > 0 };
  }
  live.approvals = approvals;
  live.held = entriesOf(own(raw, 'held'), heldOf);
  return { state: 'ok', live, kept: raw, approvalsDropped: false };
};

/**
 * A page's live state from the disk alone, with no service running (`dc check`), and never written: the key and the
 * counter beside `keyFile` (`dataKeyFilePath()`). One that can't be read right now counts as none.
 */
export const readPageLive = async (dir: string, slug: string, keyFile: string): Promise<LiveRead> => {
  const key = await readDataKey(keyFile).catch(() => null);
  const counter = await readApprovalCounter(approvalCounterPath(keyFile), slug).catch(() => null);
  return readLive(dir, slug, key, counter);
};

/**
 * Why a query that is approved word for word still needs a new approval: the page's project (`project`, read from a file
 * the agent can write) is not the one that was approved with it. Null when it is, and for anything that isn't such a query.
 */
export const projectAsk = (source: LiveSource, approval: LiveRecord['approvals'][string] | undefined, project: string | null): string | null => {
  if (source.kind !== 'agent' || approval?.decision !== 'approved' || approval.hash !== canonicalSource(source).hash || approval.project === project) return null;
  return approval.project === undefined ? PROJECT_UNSIGNED_SENTENCE : PROJECT_CHANGED_SENTENCE;
};

/** Where a source stands with the user. A record for another text, or a query's for another project, says only that it changed. */
export const approvalState = (source: LiveSource, approval: LiveRecord['approvals'][string] | undefined, project: string | null): ApprovalView['state'] =>
  approval === undefined ? 'pending' : approval.hash !== canonicalSource(source).hash || projectAsk(source, approval, project) !== null ? 'changed' : approval.decision;

/** Why a live.json write was refused, in the sentence the route answers. */
const liveFolderRefused = (): ApiError => new ApiError('invalid', "This data page's .chamber folder is a link or not a folder, so Design Chamber can't save its settings. Ask the agent to remove it.");

/** The page's settings folder as a real folder, and live.json's path in it: nothing is written through a link. */
const liveTarget = async (dir: string): Promise<string> => {
  try {
    await ensureChamberFolder(dir);
    await ensurePlainFolder(path.join(dir, '.chamber'), 'data');
  } catch (error) {
    if ((error instanceof Error && error.message === CHAMBER_REFUSED) || error instanceof FolderRefusedError) throw liveFolderRefused();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError('not-found', "This data page isn't there any more.");
    throw error;
  }
  return resolvePlainTarget(dir, LIVE_SEGMENTS, { allowAbsent: true });
};

/** live.json's text: the verified record's unknown keys, the new values over them, and the MAC. */
const liveText = (slug: string, key: Uint8Array, before: LiveRead, live: LiveRecord): string => {
  const record: Record<string, unknown> = { ...before.kept, ...live };
  record.mac = macOf(key, slug, record);
  // Safe: every value is plain JSON (parsed from a file or built here).
  return `${JSON.stringify(record as JsonValue, null, 2)}\n`;
};

/** About what `live` takes on disk, for a caller that can make room. */
export const liveBytes = (live: LiveRecord): number => Buffer.byteLength(JSON.stringify(live, null, 2));

/** Whether a change touches what the file grants. Each such change gets its own number: no two sets ever share one. */
const changesGrants = (before: LiveRecord, next: LiveRecord): boolean =>
  before.settings.refreshOnOpen !== next.settings.refreshOnOpen || !sameJson(before.approvals, next.approvals) || !sameJson(before.held, next.held);

export type LiveDeps = { keyFile: string; now: () => number; log: Logger };

const copyOf = <T>(entries: Readonly<Record<string, T>>): Record<string, T> => Object.assign(dict<T>(), entries);

/**
 * Changes live.json; the caller holds the page's lock. `change` edits the draft it is given, which holds only what counts,
 * and answers false when there is nothing to save. `what` names it in a refusal: "couldn't save your approval".
 *
 * The file on disk is never proof that there was nothing to take back: the agent can move it aside, damage it or swap in
 * an older one, and put it back later. So when it isn't the latest one signed, the counter is raised and the file written
 * whatever `change` answers.
 *
 * Every refusal that can be known comes before the counter is raised. Then the counter, then the file: a stop in
 * between leaves a file with a lower number, which asks again. Answers whether anything was written.
 */
export const updateLive = async (deps: LiveDeps, slug: string, dir: string, what: string, change: (draft: LiveRecord) => boolean): Promise<boolean> => {
  const attempt = async <T>(event: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      const known = error instanceof DataKeyError || error instanceof ApprovalCounterError;
      deps.log.warn(event, { slug, code: known ? 'refused' : ((error as NodeJS.ErrnoException).code ?? 'error') });
      // A file Design Chamber didn't make (or one in use) is the user's to fix: a refusal, not a fault.
      throw new ApiError(known ? 'invalid' : 'internal', `Design Chamber couldn't save your ${what}: ${known ? error.message : 'its settings folder could not be written'}.`);
    }
  };
  const file = approvalCounterPath(deps.keyFile);
  const existing = await attempt('data.key-unavailable', () => readDataKey(deps.keyFile));
  const counter = await attempt('data.counter-unavailable', () => readApprovalCounter(file, slug));
  const before = await readLive(dir, slug, existing, counter);
  if (before.state === 'newer') throw new ApiError('conflict', DATA_NEWER_WRITE);
  if (before.state === 'unreadable') throw new ApiError('invalid', "This data page's settings file is a link or too large, so Design Chamber won't write over it. Ask the agent to remove .chamber/data/live.json.");

  const { live } = before;
  const draft: LiveRecord = {
    ...live,
    settings: { ...live.settings, cacheAgeBySource: copyOf(live.settings.cacheAgeBySource) },
    approvals: copyOf(live.approvals),
    rows: copyOf(live.rows),
    held: copyOf(live.held),
    history: [...live.history],
  };
  // Read before the file, so another service's write in between also lands here, and `raiseApprovalCounter` refuses it.
  const stale = counter !== null && (before.state !== 'ok' || live.seq !== counter);
  if (!change(draft) && !stale) return false;
  // Made only now, so a change that is refused or changes nothing leaves no file behind.
  const key = existing ?? (await attempt('data.key-unavailable', () => ensureDataKey(deps.keyFile)));
  draft.history = draft.history.slice(0, DATA_HISTORY_MAX);
  // Measured with the longest number there is, so the text written below can only be shorter.
  if (Buffer.byteLength(liveText(slug, key, before, { ...draft, seq: Number.MAX_SAFE_INTEGER })) > LIVE_FILE_BYTES_MAX) {
    throw new ApiError('invalid', `Design Chamber couldn't save your ${what}: this page's queries and choices are too long to keep together. Ask the agent to shorten them.`);
  }
  const target = await liveTarget(dir);
  draft.seq =
    stale || changesGrants(live, draft)
      ? await attempt('data.counter-unavailable', () => raiseApprovalCounter(file, slug, live.seq, deps.now(), counter))
      : live.seq;
  await writeFileAtomic(target, liveText(slug, key, before, draft), { createDirs: false });
  return true;
};

/** True when `id` names a dataset in this definition (settings per source are kept only for real datasets). */
export const isDatasetOf = (datasets: readonly { id: DataId }[], id: string): boolean => datasets.some((one) => one.id === id);
