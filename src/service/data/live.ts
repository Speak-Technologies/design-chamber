// A data page's service-owned live state, `.chamber/data/live.json` (`design-chamber/data-live@1`,
// documentation/specs/phase-4-data-technical.md AD-D3, AD-D8). This slice uses it for the page's settings (cache age,
// refresh on open, the one-time notice) and its history; the live sources that fill its approvals, accepted rows and
// held rows (web addresses, sources through the agent) are Phase 5's and are not built here: `DATA_SOURCE_KINDS_SHIPPED`
// holds neither, so nothing in this build writes an approval or a row.
//
// Every write carries `mac = HMAC-SHA256(key, "data-live@1\n" + slug + "\n" + canonical JSON of the record without
// mac)` with the key of `key.ts`. A record whose MAC does not verify (the agent wrote it, a folder copied from another
// computer, a key that was deleted) reads as the defaults: no approvals, no accepted rows, the settings unset, and a
// service write starts again from the defaults, so nothing an unverified file says is ever signed. A newer schema is
// read for nothing and never written (409).

import { createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

import { DATA_LIVE_SCHEMA, type CacheAge, type DataId, type DataLive } from '../../shared/data/types.ts';
import { DATA_HISTORY_MAX, DATA_ID_PATTERN } from '../../shared/limits.ts';
import type { JsonValue } from '../../shared/types.ts';
import { ApiError } from '../http.ts';
import { CHAMBER_REFUSED, ensureChamberFolder, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { ensurePlainFolder, FolderRefusedError, readPlainBytes } from './files.ts';

export const LIVE_SEGMENTS: readonly string[] = Object.freeze(['.chamber', 'data', 'live.json']);
/** live.json holds settings, ≤ 50 history lines and (Phase 5) one approval and one rows record per dataset: 1 MiB is ample. */
export const LIVE_FILE_BYTES_MAX = 1024 * 1024;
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
  /** The file held approvals that didn't verify (the Sources panel's review sentence). */
  approvalsDropped: boolean;
};

export const readLive = async (dir: string, slug: string, key: Uint8Array | null): Promise<LiveRead> => {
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
  // Read (and so carried through every write) though nothing raises it yet: the approval counter is Phase 5 T7's.
  const seq = own(raw, 'seq');
  if (typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0) live.seq = seq;
  live.settings = settingsOf(own(raw, 'settings'));
  live.history = historyOf(own(raw, 'history'));
  live.noticeShown = own(raw, 'noticeShown') === true;
  // Approvals, rows, held rows and the refresh chat are Phase 5's to read; this build carries them, verified, untouched.
  // Safe (the three casts): kept as the verified file holds them, never read by this build.
  const approvals = own(raw, 'approvals');
  if (isRec(approvals)) live.approvals = approvals as LiveRecord['approvals'];
  const rows = own(raw, 'rows');
  if (isRec(rows)) live.rows = rows as LiveRecord['rows'];
  const held = own(raw, 'held');
  if (isRec(held)) live.held = held as LiveRecord['held'];
  const chat = own(raw, 'refreshChat');
  if (isRec(chat)) live.refreshChat = chat as LiveRecord['refreshChat'];
  return { state: 'ok', live, kept: raw, approvalsDropped: false };
};

/** Why a live.json write was refused, in the sentence the route answers. */
const liveFolderRefused = (): ApiError => new ApiError('invalid', "This data page's .chamber folder is a link or not a folder, so Design Chamber can't save its settings. Ask the agent to remove it.");

/**
 * Writes live.json: the verified record's keys (or none), the new values over them, and the MAC. Atomic (temp then
 * rename in `.chamber/data/`), never through a link (`.chamber`, `data` and `live.json` are each checked), never over a
 * newer schema. The caller holds the page's lock and has read `before` under it.
 */
export const writeLive = async (dir: string, slug: string, key: Uint8Array, before: LiveRead, live: LiveRecord): Promise<void> => {
  if (before.state === 'newer') throw new ApiError('conflict', DATA_NEWER_WRITE);
  if (before.state === 'unreadable') throw new ApiError('invalid', "This data page's settings file is a link or too large, so Design Chamber won't write over it. Ask the agent to remove .chamber/data/live.json.");
  try {
    await ensureChamberFolder(dir);
    await ensurePlainFolder(path.join(dir, '.chamber'), 'data');
  } catch (error) {
    if ((error instanceof Error && error.message === CHAMBER_REFUSED) || error instanceof FolderRefusedError) throw liveFolderRefused();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError('not-found', "This data page isn't there any more.");
    throw error;
  }
  const target = await resolvePlainTarget(dir, LIVE_SEGMENTS, { allowAbsent: true });
  const record: Record<string, unknown> = { ...(before.state === 'ok' ? before.kept : {}), ...live };
  delete record.mac;
  record.mac = macOf(key, slug, record);
  // Safe: every value is plain JSON (parsed from a file or built here).
  await writeFileAtomic(target, `${JSON.stringify(record as JsonValue, null, 2)}\n`, { createDirs: false });
};

/** True when `id` names a dataset in this definition (settings per source are kept only for real datasets). */
export const isDatasetOf = (datasets: readonly { id: DataId }[], id: string): boolean => datasets.some((one) => one.id === id);
