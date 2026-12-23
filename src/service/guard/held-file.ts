// `<item>/.chamber/held.json` (documentation/specs/phase-5-watch.md, part 5, "Hold"): what the user changed this turn and
// the list of what was kept, so a service that stopped for being idle, or crashed, still knows.
//
// Anything in the folder can write this file, so nothing in it is trusted: every field is judged on read, a file name is
// only ever one an adapter gives back, and one bad edit drops that file's edits (they build on each other). A link, a
// file too large or one that is not JSON reads as nothing held. Nothing is written through a link.
//
// A large part of an edit (a board as it was before the first one) is a file of its own beside it, named by its sha256:
// `held-<16 hex>.json`. It is written first, then held.json, then the ones nothing names any more go. A crash between
// any two of them leaves held.json naming files that are whole. `.chamber` is never versioned, zipped or watched.

import { createHash } from 'node:crypto';
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';

import { stripDisplayControls } from '../../shared/display-text.ts';
import { EDIT_ID_PATTERN, GUARD_HELD_BYTES_MAX, GUARD_HELD_EDITS_MAX, GUARD_PUT_BACKS_MAX, KEPT_LIST_MAX, KEPT_WORDS_MAX, SHA256_PATTERN } from '../../shared/limits.ts';
import type { JsonObject, JsonValue, KeptEntry } from '../../shared/types.ts';
import { chamberFolderOf, ensureChamberFolder, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { readBoardFile } from '../whiteboard/board-store.ts';
import type { GuardAdapter, GuardApply, HeldEdit } from './board-adapter.ts';
import type { OwnedAdapter } from './owned.ts';

export const HELD_FILE = 'held.json';
const BLOB_PATTERN = /^held-[0-9a-f]{16}\.json$/;
/** The edits, the agents' versions kept for "Use the agent's" (as much again) and the rest of the file. */
export const HELD_FILE_BYTES_MAX = 2 * GUARD_HELD_BYTES_MAX + 512 * 1024;
const KEY_MAX = 256;
const COUNT_MAX = 1_000_000;

/** An adapter whose edits are only ever handed back to it. */
export type AnyAdapter = Omit<GuardAdapter<HeldEdit>, 'apply'> & {
  apply: (theirs: string, held: readonly HeldEdit[]) => GuardApply & Partial<Pick<ReturnType<OwnedAdapter<HeldEdit>['apply']>, 'met' | 'held' | 'unread' | 'unsure'>>;
} & Partial<Pick<OwnedAdapter<HeldEdit>, 'owed' | 'paid'>>;

/** One line of the list, with what "Use the agent's" needs. */
export type StoredEntry = { id: string; at: number; state: KeptEntry['state']; what: KeptEntry['what']; file: string; key: string; undo: JsonValue | null };

export type GuardState = {
  /** The chat whose turn it is; null for an item with no chat. */
  session: string | null;
  /** When the agent last saved, for an item with no chat. */
  agentAt: number;
  /** Put-backs this turn, whether the first one took its version, and whether the guard gave up for this turn. */
  putBacks: number;
  versioned: boolean;
  off: boolean;
  /** The turn is over and what is held is only still owed: its last put-back failed. */
  ended: boolean;
  /** The two flags of the answer: what the list says, which "Dismiss all" clears and `off` does not follow. */
  stopped: boolean;
  dropped: boolean;
  held: Map<string, HeldEdit[]>;
  /** In memory only: each file as the user last saved it this turn, and the contents (sha256) Versions was given. */
  saves: Map<string, { sha: string; bytes: Buffer }>;
  inVersions: Set<string>;
  /** Oldest first, at most `KEPT_LIST_MAX`; `more` counts the ones that went. */
  entries: StoredEntry[];
  more: number;
};

export const emptyState = (): GuardState => ({ session: null, agentAt: 0, putBacks: 0, versioned: false, off: false, ended: false, stopped: false, dropped: false, held: new Map(), saves: new Map(), inVersions: new Set(), entries: [], more: 0 });

export const isBlank = (state: GuardState): boolean =>
  state.held.size === 0 && state.entries.length === 0 && state.more === 0 && state.putBacks === 0 && !state.off && !state.stopped && !state.dropped && !state.versioned;

const sha256Of = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const blobName = (sha: string): string => `held-${sha.slice(0, 16)}.json`;
/** What goes beside an edit can be a file's worth of the user's things and as much again of the tables before them. */
const blobMax = (adapter: AnyAdapter): number => 2 * adapter.maxBytes + 1024;
const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= COUNT_MAX;
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 8.64e15;
/** One line, no controls, cut. */
export const slot = (value: string): string => Array.from(stripDisplayControls(value.replace(/\s+/g, ' ')).trim()).slice(0, KEPT_WORDS_MAX).join('');

/** What the held edits take, as their cap counts it: the changes themselves, not the board before them. */
export const heldBytes = (edits: readonly HeldEdit[], adapter: AnyAdapter): number => edits.reduce((sum, edit) => sum + Buffer.byteLength(JSON.stringify(adapter.toJson(edit).json)), 0);

const KINDS: ReadonlySet<string> = new Set(['item', 'text', 'style', 'token', 'part']);
const readEntry = (value: unknown, nameOf: (rel: string) => string | null): StoredEntry | null => {
  if (!isObj(value) || !isObj(value.what)) return null;
  const { id, at, state, what, file, key, undo } = value;
  const { kind, where, words, removed } = value.what;
  if (typeof id !== 'string' || !EDIT_ID_PATTERN.test(id) || !isTime(at) || (state !== 'kept' && state !== 'lost') || what === undefined) return null;
  if (typeof kind !== 'string' || !KINDS.has(kind) || typeof where !== 'string' || typeof words !== 'string') return null;
  const name = typeof file === 'string' ? nameOf(file) : null;
  if (name === null || typeof key !== 'string' || key.length > KEY_MAX) return null;
  // Safe: `kind` is one of the set, and `undo` came out of JSON.parse; its adapter judges it again before it is used.
  return { id, at, state, what: { kind: kind as KeptEntry['what']['kind'], where: slot(where), words: slot(words), ...(removed === true ? { removed: true as const } : {}) }, file: name, key, undo: (undo ?? null) as JsonValue | null };
};

/** The state as far as it validates. Null: nothing there. Never throws for a bad file; `bad` says there was one. */
export const readHeld = async (dir: string, adapterOf: (rel: string) => { name: string; adapter: AnyAdapter } | null): Promise<{ state: GuardState | null; bad: boolean }> => {
  const nameOf = (rel: string): string | null => adapterOf(rel)?.name ?? null;
  if ((await chamberFolderOf(dir)) === 'absent') return { state: null, bad: false };
  const read = await readBoardFile(dir, HELD_FILE_BYTES_MAX, `.chamber/${HELD_FILE}`);
  if (read.kind === 'missing') return { state: null, bad: false };
  if (read.kind !== 'ok') return { state: null, bad: true };
  let raw: unknown;
  try {
    raw = JSON.parse(read.bytes.toString('utf8'));
  } catch {
    return { state: null, bad: true };
  }
  if (!isObj(raw) || raw.v !== 1) return { state: null, bad: true };
  const state = emptyState();
  let bad = false;
  state.session = typeof raw.session === 'string' && raw.session.length <= 200 ? raw.session : null;
  state.agentAt = isTime(raw.agentAt) ? raw.agentAt : 0;
  state.putBacks = isCount(raw.putBacks) ? Math.min(raw.putBacks, GUARD_PUT_BACKS_MAX) : 0;
  state.versioned = raw.versioned === true;
  state.off = raw.off === true || state.putBacks >= GUARD_PUT_BACKS_MAX;
  state.ended = raw.ended === true;
  state.stopped = raw.stopped === true;
  state.dropped = raw.dropped === true;
  state.more = isCount(raw.more) ? raw.more : 0;
  for (const value of Array.isArray(raw.entries) ? raw.entries.slice(-KEPT_LIST_MAX) : []) {
    const entry = readEntry(value, nameOf);
    if (entry === null || state.entries.some((one) => one.id === entry.id)) bad = true;
    else state.entries.push(entry);
  }
  let left = GUARD_HELD_EDITS_MAX;
  for (const [rel, list] of isObj(raw.held) ? Object.entries(raw.held) : []) {
    const found = adapterOf(rel);
    if (found === null || state.held.has(found.name) || !Array.isArray(list) || list.length === 0 || list.length > left) {
      bad = true;
      continue;
    }
    const edits: HeldEdit[] = [];
    for (const value of list) {
      const sha = isObj(value) ? value.blob : undefined;
      let blob: string | null = null;
      if (typeof sha === 'string' && SHA256_PATTERN.test(sha)) {
        const file = await readBoardFile(dir, blobMax(found.adapter), `.chamber/${blobName(sha)}`);
        if (file.kind === 'ok' && file.sha === sha) blob = file.bytes.toString('utf8');
      }
      const edit = isObj(value) && (sha === null || blob !== null) ? found.adapter.fromJson(value.edit, blob) : null;
      if (edit === null || !isTime(edit.at)) break;
      edits.push(edit);
    }
    if (edits.length !== list.length) bad = true;
    else {
      state.held.set(found.name, edits);
      left -= edits.length;
    }
  }
  return { state, bad };
};

const removeOwn = async (dir: string, name: string): Promise<void> => {
  const file = await resolvePlainTarget(dir, ['.chamber', name]).catch(() => null);
  if (file !== null) await unlink(file).catch(() => undefined);
};

/** Removes the blobs `keep` does not name. */
const sweepBlobs = async (dir: string, keep: ReadonlySet<string>): Promise<void> => {
  const names = await readdir(path.join(dir, '.chamber')).catch(() => [] as string[]);
  for (const name of names) if (BLOB_PATTERN.test(name) && !keep.has(name)) await removeOwn(dir, name);
};

/** Writes the state, or removes what is there when it is blank. Throws when it can't: nothing is half written. */
export const writeHeld = async (dir: string, state: GuardState, adapterOf: (rel: string) => { name: string; adapter: AnyAdapter } | null): Promise<void> => {
  if ((await chamberFolderOf(dir)) === 'absent' && isBlank(state)) return;
  await ensureChamberFolder(dir);
  if (isBlank(state)) {
    await removeOwn(dir, HELD_FILE);
    await sweepBlobs(dir, new Set());
    return;
  }
  const keep = new Set<string>();
  const held: JsonObject = {};
  for (const [name, edits] of state.held) {
    const adapter = adapterOf(name)?.adapter;
    if (adapter === undefined) continue;
    const list: JsonValue[] = [];
    for (const edit of edits) {
      const { json, blob } = adapter.toJson(edit);
      const sha = blob === null ? null : sha256Of(blob);
      if (blob !== null && sha !== null) {
        const file = blobName(sha);
        const there = await readBoardFile(dir, blobMax(adapter), `.chamber/${file}`);
        if (there.kind !== 'ok' || there.sha !== sha) await writeFileAtomic(await resolvePlainTarget(dir, ['.chamber', file], { allowAbsent: true }), blob, { createDirs: false });
        keep.add(file);
      }
      list.push({ blob: sha, edit: json });
    }
    held[name] = list;
  }
  // The newest lines keep the agent's version longest.
  let room = GUARD_HELD_BYTES_MAX;
  const entries = [...state.entries].reverse().map((entry) => {
    const size = entry.undo === null ? 0 : Buffer.byteLength(JSON.stringify(entry.undo));
    if (size > room) return { ...entry, undo: null };
    room -= size;
    return entry;
  });
  state.entries = entries.reverse();
  const { session, agentAt, putBacks, versioned, off, ended, stopped, dropped, more } = state;
  const text = `${JSON.stringify({ v: 1, session, agentAt, putBacks, versioned, off, ended, stopped, dropped, more, entries: state.entries, held })}\n`;
  await writeFileAtomic(await resolvePlainTarget(dir, ['.chamber', HELD_FILE], { allowAbsent: true }), text, { createDirs: false });
  await sweepBlobs(dir, keep);
};
