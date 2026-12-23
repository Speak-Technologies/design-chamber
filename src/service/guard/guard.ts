// The guard (documentation/specs/phase-5-watch.md, part 5): while the agent's turn runs, what the user changed during that
// turn wins over the agent's saves, and each case is listed with "Use the agent's". When the turn ends the protection ends.
//
//   note    after a user's save: the change is held, in memory and in `.chamber/held.json`
//   settle  the watcher, before it tells anyone about an agent's save: the user's changes go back into the file first
//   finish  the turn ended: one last check, then the turn version, then `empty`
//
// Every write to one of the user's files is in `putBack`: a fixed list of names inside the item, never through a link, on
// the item's versions chain, a version first on the first of a turn, the bytes recorded as our own, and replaced only while
// the file still holds the bytes that were read (`replaceFileIfHashUnchanged`: temp file, then rename). At most
// `GUARD_PUT_BACKS_MAX` a turn, so it never becomes a fight.
//
// Everything for one item runs one after another. Nothing here throws into the watcher, a save or the turn worker: what
// can't be kept is logged by slug and code, and the held changes stay for the next save. A log line never holds words.

import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { KeptBody, KeptResponse } from '../../shared/api.ts';
import { boardHandEdits } from '../../shared/board/diff.ts';
import { parseBoard } from '../../shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../shared/board/schema.ts';
import { EDIT_ID_PATTERN, GUARD_HELD_BYTES_MAX, GUARD_HELD_EDITS_MAX, GUARD_HELD_MS_MAX, GUARD_PUT_BACKS_MAX, GUARD_QUIET_TURN_MS, GUARD_SETTLE_MS, GUARD_WRITE_TRIES_MAX, KEPT_LIST_MAX } from '../../shared/limits.ts';
import { DRAWINGS_FILE } from '../../shared/drawings.ts';
import type { KeptEntry } from '../../shared/types.ts';
import { ensureArtifactStore, readArtifactState } from '../artifacts/store.ts';
import type { ActivityTracker, ChangeHub, Logger, SelfWrites, ServiceContext } from '../context.ts';
import { recordDataEdits } from '../data/edits.ts';
import { DATA_JSON_FILE } from '../data/page.ts';
import { ensureDrawingsStore } from '../drawings/store.ts';
import { appendEdit } from '../edits/file.ts';
import { ensureEditService } from '../edits/pipeline.ts';
import { ApiError } from '../http.ts';
import { foldsCase, isSlug, replaceFileIfHashUnchanged, resolvePlainTarget } from '../paths.ts';
import { recordOwnWrite } from '../self-writes.ts';
import { ensureArtifactVersions, ensureVersionsService, type VersionsService } from '../versions.ts';
import { BOARD_BUSY_MESSAGE, boardTextOf, ensureBoardStore, readBoardFile, sha256Of } from '../whiteboard/board-store.ts';
import { appendBoardEdits } from '../whiteboard/ledger.ts';
import { boardAdapter, boardEditOf, type HeldEdit, type KeptDraft } from './board-adapter.ts';
import { dataAdapter, dataLedgerEdits } from './data-adapter.ts';
import { changedWords } from './owned.ts';
import { savedAdapter, savedDatasetOf, savedLedgerEdits } from './saved-adapter.ts';
import { cssAdapter, htmlAdapter, textFileName } from './text-adapter.ts';
import { emptyState, HELD_FILE, heldBytes, isBlank, readHeld, slot, writeHeld, type AnyAdapter, type GuardState, type StoredEntry } from './held-file.ts';

export const KEPT_UNKNOWN_MESSAGE = 'That line is no longer in the list.';
export const KEPT_CHANGED_MESSAGE = 'That part has changed since.';
export const KEPT_BODY_MESSAGE = 'The request is not valid.';

/** Pauses while another program has the file open (Windows), as a board save makes. */
const BUSY_RETRY_MS: readonly number[] = [40, 80, 120];
/** A put-back the disk refused is tried again after this, when no save of the agent's asks for it first. */
const RETRY_MS = 1_000;
/** A file the agent is half way through writing is looked at again after this, for as long as the watcher waits. */
const HALF_LOOK_MS = 40;
/** A turn that ended this long ago and was never finished here is over: its worker is gone. */
const FINISH_MS_MAX = 10_000;
/** A turn's last put-back that failed is tried this many times more, each after twice the wait: 1, 2 and 4 s. */
const LAST_TRIES_MAX = 3;
/** Items whose agent's last save is remembered; the oldest goes first. */
const AGENT_SAVES_MAX = 1_000;

export type GuardItem = { slug: string; dir: string; as: 'design' | 'artifact' };

export type GuardDeps = {
  /** The item, classified first: throws for a folder that is gone, no item, or of a type this build doesn't know. */
  item: (slug: string) => Promise<GuardItem>;
  /** Whether the item's folder has a `held.json`: one look, before anything else is read. */
  peek: (slug: string) => Promise<boolean>;
  session: (item: GuardItem) => Promise<string | null>;
  activity: Pick<ActivityTracker, 'of' | 'working'>;
  versions: (item: GuardItem) => Pick<VersionsService, 'userEdit' | 'snapshot'>;
  selfWrites: Pick<SelfWrites, 'record' | 'forget'>;
  hub: Pick<ChangeHub, 'emit'>;
  /** "Use the agent's" is a change of the user's own: it goes in the hand-edit list. */
  ledger: (item: GuardItem, file: string, before: string, after: string, at: number) => Promise<void>;
  log: Logger;
  adapters?: readonly AnyAdapter[];
  /** Test seams. */
  now?: () => number;
  settleMs?: number;
  retryMs?: number;
  replaceFile?: typeof replaceFileIfHashUnchanged;
};

/** The file's sha256 before and after a save, and its bytes after. */
export type SavedBytes = { base: string; sha: string; bytes: Buffer };

export type Guard = {
  /**
   * Holds a change the user just saved, if a turn runs. `edit` is asked for only then, and answers null when nothing in
   * the save was the user's. Call it after every save, right after it and outside the versions chain. Never throws.
   *
   * `save`: the file before (its sha256) and after. A save made on an agent's save nobody has looked at yet hides it: the
   * watcher finds our bytes and says nothing. So when the file before was not one known to hold the user's earlier
   * edits, they are put back here, with a `files` event of the user's.
   */
  note(slug: string, file: string, edit: () => HeldEdit | null, save: SavedBytes): Promise<void>;
  /** `note` for a board file's save: the board before it and the changes made. */
  noteBoard(slug: string, file: string, before: BoardFile, ops: readonly BoardOp[], save: SavedBytes): Promise<void>;
  /**
   * The agent saved these files (design-relative). Undefined at once when nothing is held; else settles when the user's
   * changes are back, or after `GUARD_SETTLE_MS` (then the put-back sends its own event when it lands). Never rejects.
   */
  settle(slug: string, files: readonly string[]): Promise<void> | undefined;
  /** The turn ended: the last check. The held changes stay until `empty`, so the turn version is taken in between. */
  finish(slug: string): Promise<void>;
  empty(slug: string): Promise<void>;
  /** A turn started at `at`: what was held or listed before it is over. */
  begin(slug: string, at: number): Promise<void>;
  /** The items this chat holds changes in, for a turn that ends before the index knows its items. */
  heldBy(sessionId: string): string[];
  /** The user moved this file away or put another in its place: what was held in it is about a file that is gone. */
  replaced(slug: string, file: string): Promise<void>;
  list(slug: string): Promise<KeptResponse>;
  act(slug: string, body: unknown): Promise<KeptResponse>;
  /** The user put a version back: that is their last word, so nothing is held any more. */
  restored(slug: string): void;
  removed(slug: string): void;
  reset(): void;
  dispose(): void;
};

export const mintEditId = (): string => `e_${randomBytes(10).toString('hex')}`;
const codeOf = (error: unknown): string => (error instanceof ApiError ? error.code : ((error as NodeJS.ErrnoException | null)?.code ?? 'error'));

/** Leaves the versions chain from `precheck`, before a version is taken. */
class Settled extends Error {
  readonly outcome: 'nothing' | 'written' | 'changed';
  constructor(outcome: 'nothing' | 'written' | 'changed') {
    super(outcome);
    this.outcome = outcome;
  }
}

/** A `POST /designs/:slug/kept` body: strict keys. */
export const parseKeptBody = (body: unknown): KeptBody => {
  const refuse = (): never => {
    throw new ApiError('bad-request', KEPT_BODY_MESSAGE);
  };
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return refuse();
  const { id, action, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return refuse();
  if (action === 'dismiss-all') return Object.hasOwn(body, 'id') ? refuse() : { action };
  if ((action !== 'use-agents' && action !== 'dismiss') || typeof id !== 'string' || !EDIT_ID_PATTERN.test(id)) return refuse();
  return { id, action };
};

export const createGuard = (deps: GuardDeps): Guard => {
  const { log, hub, selfWrites } = deps;
  const adapters = deps.adapters ?? ([boardAdapter, htmlAdapter, cssAdapter, dataAdapter, savedAdapter] as unknown as AnyAdapter[]); // Safe: an adapter only ever gets back the edits it made or judged.
  const now = deps.now ?? Date.now;
  const settleMs = deps.settleMs ?? GUARD_SETTLE_MS;
  const retryMs = deps.retryMs ?? RETRY_MS;
  const replaceFile = deps.replaceFile ?? replaceFileIfHashUnchanged;

  /** What each item holds; null: looked, and there is nothing. Absent: not looked yet. */
  const states = new Map<string, GuardState | null>();
  const chains = new Map<string, Promise<unknown>>();
  const agentSaves = new Map<string, number>();
  /** Put-backs in a row that found the file changed or refused, per item and file. */
  const tries = new Map<string, number>();
  const retries = new Map<string, ReturnType<typeof setTimeout>>();
  /** The bytes of each file that are known to hold every held edit, so an ordinary save costs no merge. */
  const known = new Map<string, string>();
  /** Files that were there but did not open at the last look: the agent may still be writing them. */
  const half = new Set<string>();
  /** Files whose last put-back of a turn failed: still held, tried a few times more, then said to be lost. */
  type Owed = { names: Set<string>; tries: number; timer: ReturnType<typeof setTimeout> | null };
  const owing = new Map<string, Owed>();
  const warned = new Set<string>();
  /** Goes up when the designs folder changes: work begun before never writes after. */
  let generation = 0;
  let disposed = false;

  const chained = <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const run = (chains.get(slug) ?? Promise.resolve()).then(fn, fn);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    chains.set(slug, settled);
    void settled.then(() => {
      if (chains.get(slug) === settled) chains.delete(slug);
    });
    return run;
  };

  const warnOnce = (slug: string, event: string, code: string): void => {
    const key = `${slug}\0${event}\0${code}`;
    if (warned.has(key)) return;
    if (warned.size > 1_000) warned.clear();
    warned.add(key);
    log.warn(event, { slug, code });
  };

  /** The adapter of a watched or stored name, and the name as we write it. Letter case follows the disk's rule. */
  const adapterOf = (rel: string): { name: string; adapter: AnyAdapter } | null => {
    const asked = foldsCase() ? rel.toLowerCase() : rel;
    for (const adapter of adapters) {
      const name = adapter.names(rel) ?? adapter.names(asked);
      if (name !== null) return { name, adapter };
    }
    return null;
  };

  const load = async (slug: string, item: GuardItem): Promise<GuardState> => {
    const known = states.get(slug);
    if (known !== undefined && known !== null) return known;
    if (known === null) return emptyState();
    const { state, bad } = await readHeld(item.dir, adapterOf);
    if (bad) warnOnce(slug, 'guard.held-file-unreadable', 'bad-file');
    states.set(slug, state);
    // The service stopped between a turn's end and its last try: too late to put anything back, so it is said.
    if (state?.ended === true) await lose(item, state, generation);
    return state ?? emptyState();
  };

  /** Memory first, then the disk: a disk that refuses leaves the guard working for as long as the service runs. */
  const save = async (item: GuardItem, state: GuardState, from: number): Promise<void> => {
    if (from !== generation) return;
    states.set(item.slug, isBlank(state) ? null : state);
    try {
      await writeHeld(item.dir, state, adapterOf);
    } catch (error) {
      warnOnce(item.slug, 'guard.held-file-not-saved', codeOf(error));
    }
  };

  const newestHeld = (state: GuardState): number => Math.max(0, ...[...state.held.values()].flatMap((edits) => edits.map((edit) => edit.at)));

  const fileKey = (slug: string, name: string): string => `${slug}\0${name}`;

  const endTurn = (state: GuardState): void => {
    state.held = new Map();
    state.saves = new Map();
    state.inVersions = new Set();
    state.ended = false;
    state.putBacks = 0;
    state.versioned = false;
    state.off = false;
  };
  /** The list and its two messages last until the next turn. */
  const clearList = (state: GuardState): void => {
    state.entries = [];
    state.more = 0;
    state.stopped = false;
    state.dropped = false;
  };
  const hasList = (state: GuardState): boolean => state.entries.length > 0 || state.more > 0 || state.stopped || state.dropped;

  const quiet = (last: number): boolean => now() - last > GUARD_QUIET_TURN_MS;

  /** Whether the turn the held changes were made in still runs. */
  const stillRuns = (state: GuardState, agentAt: number): boolean => {
    const newest = newestHeld(state);
    const activity = state.session === null ? null : deps.activity.of(state.session);
    // A turn that started after the last change is another turn.
    if (activity?.state === 'working') return newest >= activity.at;
    // Ended a moment ago: `finish` makes the last check and empties the list, and an agent's last save may be read first.
    if (activity !== null) return newest <= activity.at && now() - activity.at <= FINISH_MS_MAX;
    if (now() - newest > GUARD_HELD_MS_MAX) return false;
    return state.session !== null || !quiet(agentAt);
  };

  const entryOf = (draft: KeptDraft, state: KeptEntry['state'], file: string): StoredEntry => ({
    id: mintEditId(),
    at: now(),
    state,
    what: { kind: draft.what.kind, where: slot(draft.what.where), words: slot(draft.what.words), ...(draft.what.removed === true ? { removed: true as const } : {}) },
    file,
    key: draft.key,
    undo: state === 'kept' ? draft.undo : null,
  });

  /**
   * One line per thing: a later one takes the place of the earlier. A lost one already listed is not said again,
   * unless the user has written something else there since (the adapters in owned.ts).
   */
  const addEntries = (state: GuardState, file: string, kept: readonly KeptDraft[], lost: readonly KeptDraft[]): boolean => {
    const lostKeys = new Set(lost.map((draft) => draft.key));
    const byWords = adapterOf(file)?.adapter.owed !== undefined;
    const fresh = [
      ...kept.filter((draft) => !lostKeys.has(draft.key)).map((draft) => entryOf(draft, 'kept', file)),
      ...lost.filter((draft) => !state.entries.some((one) => one.file === file && one.key === draft.key && one.state === 'lost' && (!byWords || one.what.words === draft.what.words))).map((draft) => entryOf(draft, 'lost', file)),
    ];
    if (fresh.length === 0) return false;
    const keys = new Set(fresh.map((entry) => entry.key));
    const all = [...state.entries.filter((one) => one.file !== file || !keys.has(one.key)), ...fresh];
    state.more += Math.max(0, all.length - KEPT_LIST_MAX);
    state.entries = all.slice(-KEPT_LIST_MAX);
    return true;
  };

  type Read = { file: string; was: string | null; text: string };
  /** The file as it is, or null when there is nothing the guard may touch (gone, a link, too large, not text). */
  const readNow = async (item: GuardItem, name: string, adapter: AnyAdapter): Promise<Read | null> => {
    const read = await readBoardFile(item.dir, adapter.maxBytes, name);
    const empty = adapter.empty(name);
    if (read.kind === 'link') warnOnce(item.slug, 'guard.file-link', 'link');
    if (read.kind !== 'ok' && (read.kind !== 'missing' || empty === null)) return null;
    const text = read.kind === 'ok' ? boardTextOf(read.bytes) : empty;
    if (text === null) return null;
    return { file: await resolvePlainTarget(item.dir, name.split('/'), { allowAbsent: true }), was: read.kind === 'ok' ? read.sha : null, text };
  };

  /** Writes our bytes over exactly the ones that were read. */
  const write = async (item: GuardItem, name: string, read: Read, bytes: Buffer): Promise<'written' | 'changed'> => {
    // Recorded BEFORE the write, so the watcher never takes it for the agent's.
    recordOwnWrite(selfWrites, item.slug, name, bytes);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const outcome = await replaceFile(read.file, read.was, bytes);
        if (outcome === 'replaced') {
          // Again: the watcher may have read the agent's bytes just before this landed, and forgotten the record.
          recordOwnWrite(selfWrites, item.slug, name, bytes);
          return 'written';
        }
        if (outcome === 'changed') {
          selfWrites.forget(item.slug, name);
          return 'changed';
        }
        const pause = BUSY_RETRY_MS[attempt];
        if (pause === undefined) throw new ApiError('conflict', BOARD_BUSY_MESSAGE);
        await delay(pause);
      }
    } catch (error) {
      selfWrites.forget(item.slug, name);
      throw error;
    }
  };

  /**
   * The user's saves of a file that Versions doesn't have yet go there (the adapters in owned.ts; a board has
   * `keepLastSave`). Always before the guard writes over the file or says something in it is lost. Throws when a version
   * can't be kept: then neither happens, and it is tried again.
   */
  const payOwed = async (item: GuardItem, state: GuardState, name: string, adapter: AnyAdapter): Promise<void> => {
    for (const { sha, text } of adapter.owed?.(state.held.get(name) ?? []) ?? []) {
      if (!state.inVersions.has(sha)) await deps.versions(item).snapshot(item.slug, 'user-edit', { instead: new Map([[name, Buffer.from(text, 'utf8')]]), required: true });
      state.inVersions.add(sha);
    }
    const held = state.held.get(name);
    if (held !== undefined && adapter.paid !== undefined) state.held.set(name, adapter.paid(held));
  };
  const payQuietly = (item: GuardItem, state: GuardState, name: string, adapter: AnyAdapter): Promise<void> =>
    payOwed(item, state, name, adapter).catch((error: unknown) => log.warn('guard.version-not-kept', { slug: item.slug, code: codeOf(error) }));
  const isUnmet = (merged: ReturnType<AnyAdapter['apply']>): boolean => merged.text !== null || merged.lost.length > 0 || merged.unsure === true;

  /** The first look at a file whose user's saves go to Versions first. Answers the merge it made, to not make it twice. */
  const payFirst = async (item: GuardItem, state: GuardState, name: string, adapter: AnyAdapter): Promise<{ was: string | null; merged: ReturnType<AnyAdapter['apply']> } | null> => {
    const read = await readNow(item, name, adapter);
    const merged = read === null ? null : adapter.apply(read.text, state.held.get(name) ?? []);
    if (merged === null || isUnmet(merged)) await payOwed(item, state, name, adapter);
    if (read === null || merged === null) return null;
    return { was: read.was, merged: isUnmet(merged) && merged.held !== undefined ? { ...merged, held: adapter.paid?.(merged.held) ?? merged.held } : merged };
  };

  /**
   * A turn that is over without its last check (the service was stopped, or the turn ran past its time): what the files
   * no longer hold of the user's goes to Versions, and is answered to be listed as lost. What they do hold goes there too,
   * as no turn version was taken and nothing protects it from here on. Boards do as they did.
   * `ended`: the last check was made and the turn version taken; `owed` names the files that are still tried.
   */
  const takeLeft = async (item: GuardItem, state: GuardState, ended?: { owed: ReadonlySet<string> | undefined }): Promise<[name: string, lost: KeptDraft[]][]> => {
    const left: [string, KeptDraft[]][] = [];
    for (const [name, edits] of [...state.held]) {
      const adapter = adapterOf(name)?.adapter;
      if (adapter?.owed === undefined || ended?.owed?.has(name) === true) continue;
      const read = await readNow(item, name, adapter).catch(() => null);
      const merged = read === null ? null : adapter.apply(read.text, edits);
      const drafts = merged === null || merged.unread === true ? adapter.lose(edits) : [...merged.kept, ...merged.lost];
      if (drafts.length > 0 || ended === undefined) await payQuietly(item, state, name, adapter);
      if (drafts.length > 0) left.push([name, drafts]);
    }
    return left;
  };
  const listLeft = (state: GuardState, left: readonly [name: string, lost: KeptDraft[]][]): boolean => left.map(([name, drafts]) => addEntries(state, name, [], drafts)).includes(true);

  /** What is still owed after a turn is over for good: whatever of it the file does not hold is said to be lost. */
  const lose = async (item: GuardItem, state: GuardState, from: number, told = false): Promise<void> => {
    stopOwing(item.slug);
    const held = [...state.held];
    for (const [name] of held) {
      const adapter = adapterOf(name)?.adapter;
      if (adapter?.owed !== undefined) await payQuietly(item, state, name, adapter);
    }
    endTurn(state);
    let changed = told;
    for (const [name, edits] of held) {
      const adapter = adapterOf(name)?.adapter;
      if (adapter === undefined) continue;
      const read = await readNow(item, name, adapter).catch(() => null);
      const merged = read === null ? null : adapter.apply(read.text, edits);
      if (addEntries(state, name, [], merged === null || merged.unread === true ? adapter.lose(edits) : [...merged.kept, ...merged.lost])) changed = true;
    }
    await save(item, state, from);
    if (changed) hub.emit({ slug: item.slug, kind: 'kept' });
  };

  /**
   * The way back if a put-back is ever wrong, or can't be made: Versions holds the file as the user last saved it before
   * the guard writes over what the agent made of it, and when something of the user's has no place in it or it does not
   * open. Once per content, on the versions chain; a version that can't be taken fails the try.
   * Answers the merge it made to know whether the guard will write, so that it isn't made twice.
   */
  const keepLastSave = async (item: GuardItem, state: GuardState, name: string, adapter: AnyAdapter): Promise<{ was: string | null; merged: ReturnType<AnyAdapter['apply']> } | null> => {
    const last = state.saves.get(name);
    if (last === undefined || state.inVersions.has(last.sha)) return null;
    const read = await readNow(item, name, adapter);
    const made = read === null ? null : { was: read.was, merged: adapter.apply(read.text, state.held.get(name) ?? []) };
    // Everything of the user's is in the agent's file.
    if (made !== null && made.merged.text === null && made.merged.lost.length === 0 && made.merged.unread !== true) return made;
    await deps.versions(item).snapshot(item.slug, 'user-edit', { instead: new Map([[name, last.bytes]]) });
    state.inVersions.add(last.sha);
    state.saves.delete(name);
    return made;
  };

  /**
   * The user's changes back into one file. 'changed': someone wrote in between, so nothing was written; their save comes
   * through the watcher and is the next try. Throws only what the disk or the versions refused.
   * `last`: the turn is over, so what is held for a file that does not open is lost. Before that the agent may be half way.
   */
  const putBack = async (item: GuardItem, state: GuardState, name: string, adapter: AnyAdapter, from: number, landed: (sha: string) => void, last: boolean): Promise<'nothing' | 'written' | 'changed'> => {
    let merged: ReturnType<AnyAdapter['apply']> = { text: null, kept: [], lost: [] };
    let sha = '';
    let was: string | null = null;
    let outcome: 'nothing' | 'written' | 'changed';
    const first = !state.versioned;
    const made = from === generation && !disposed ? await (adapter.owed === undefined ? keepLastSave : payFirst)(item, state, name, adapter) : null;
    try {
      const result = await deps.versions(item).userEdit<{ read: Read; bytes: Buffer }, 'written' | 'changed'>(item.slug, 'user-edit', {
        staleMessage: KEPT_CHANGED_MESSAGE,
        precheck: async () => {
          const held = state.held.get(name);
          const read = held === undefined || from !== generation || disposed ? null : await readNow(item, name, adapter);
          if (held !== undefined && read === null && from === generation && !disposed) merged = { ...merged, unread: true };
          if (held === undefined || read === null) throw new Settled('nothing');
          merged = made !== null && made.was === read.was ? made.merged : adapter.apply(read.text, held);
          was = read.was;
          // The file changed since `payFirst` looked, and now something is unmet: Versions first.
          if (isUnmet(merged) && (adapter.owed?.(held).length ?? 0) > 0) throw new Settled('changed');
          if (merged.text === null) throw new Settled('nothing');
          const bytes = Buffer.from(merged.text, 'utf8');
          sha = sha256Of(bytes);
          if (first) return { read, bytes };
          // Only the first put-back of a turn takes a version, and `precheck` is the part of this chain that runs before one.
          throw new Settled(await write(item, name, read, bytes));
        },
        apply: async ({ read, bytes }) => {
          const done = await write(item, name, read, bytes);
          return { response: done, written: done === 'written' ? [[name, bytes]] : [] };
        },
      });
      outcome = result.response;
    } catch (error) {
      if (!(error instanceof Settled)) throw error;
      outcome = error.outcome;
    }
    if (outcome === 'changed') return outcome;
    if (merged.unread === true && was !== null) half.add(fileKey(item.slug, name));
    if (merged.held !== undefined && state.held.has(name)) state.held.set(name, merged.held);
    // Someone is still writing this file: nothing in it is lost before it can be read. A board whose turn is over gets no
    // later look (`takeLeft` makes one for the others), so what is held for it is lost now.
    const gone = merged.unread === true && last && adapter.owed === undefined;
    if (merged.unread === true && !gone) return outcome;
    if (outcome === 'written') known.set(fileKey(item.slug, name), sha);
    else if (was !== null) known.set(fileKey(item.slug, name), was);
    let told = false;
    if (outcome === 'written') {
      landed(sha);
      state.versioned = true;
      state.putBacks += 1;
      if (state.putBacks >= GUARD_PUT_BACKS_MAX && !state.off) {
        state.off = true;
        state.stopped = true;
        told = true;
        log.info('guard.stopped', { slug: item.slug, putBacks: state.putBacks });
      }
    }
    if (addEntries(state, name, merged.kept, gone ? adapter.lose(state.held.get(name) ?? []) : merged.lost)) told = true;
    // Said to be lost in an earlier save, and there again in this one.
    const met = new Set(merged.met ?? []);
    const entries = state.entries.filter((one) => one.file !== name || one.state !== 'lost' || !met.has(one.key));
    if (entries.length < state.entries.length) {
      state.entries = entries;
      told = true;
    }
    if (told || outcome === 'written') await save(item, state, from);
    if (told) hub.emit({ slug: item.slug, kind: 'kept' });
    return outcome;
  };

  /** One try for a file, with what follows a failed one (after the turn, `owing` does that). Never throws. */
  const tryPutBack = async (item: GuardItem, state: GuardState, name: string, from: number, landed: (sha: string) => void, last = state.ended): Promise<'nothing' | 'written' | 'changed' | 'failed'> => {
    const found = adapterOf(name);
    if (found === null || !state.held.has(name)) return 'nothing';
    if (state.off) {
      // Nothing is put back any more, but the user's words still go to Versions when the agent saved over them.
      if (found.adapter.owed !== undefined) {
        await payFirst(item, state, found.name, found.adapter).catch((error: unknown) => log.warn('guard.version-not-kept', { slug: item.slug, code: codeOf(error) }));
        await save(item, state, from);
      }
      return 'nothing';
    }
    const key = fileKey(item.slug, name);
    let outcome: 'nothing' | 'written' | 'changed' | 'failed';
    try {
      outcome = await putBack(item, state, found.name, found.adapter, from, landed, last);
    } catch (error) {
      log.warn('guard.put-back-failed', { slug: item.slug, code: codeOf(error) });
      outcome = 'failed';
    }
    if (outcome === 'nothing' || outcome === 'written') {
      tries.delete(key);
      return outcome;
    }
    if (last) return outcome;
    const count = (tries.get(key) ?? 0) + 1;
    tries.set(key, count);
    if (count >= GUARD_WRITE_TRIES_MAX) {
      // Three in a row count as one of the turn's put-backs, so a file that is never still ends too.
      tries.delete(key);
      state.putBacks += 1;
      if (state.putBacks >= GUARD_PUT_BACKS_MAX) {
        state.off = true;
        state.stopped = true;
        await save(item, state, from);
        hub.emit({ slug: item.slug, kind: 'kept' });
      }
    } else if (outcome === 'failed') retryLater(item.slug, name);
    return outcome;
  };

  /** Nobody wrote, so no save will ask again: a full disk or a file held open is tried once more by itself. */
  const retryLater = (slug: string, name: string): void => {
    if (disposed || retries.has(slug)) return;
    const from = generation;
    const timer = setTimeout(() => {
      retries.delete(slug);
      void chained(slug, () => check(slug, [name], agentSaves.get(slug) ?? 0, from, (sha) => hub.emit({ slug, kind: 'files', files: [name], origin: 'user', sha }))).catch((error: unknown) => warnOnce(slug, 'guard.failed', codeOf(error)));
    }, retryMs);
    timer.unref?.();
    retries.set(slug, timer);
  };

  const stopOwing = (slug: string): void => {
    const timer = owing.get(slug)?.timer ?? null;
    if (timer !== null) clearTimeout(timer);
    owing.delete(slug);
  };

  const letGo = (state: GuardState, owed: Owed, name: string): void => {
    owed.names.delete(name);
    state.held.delete(name);
  };

  /** The next of the last tries, or the end of them. */
  const tryLastLater = (slug: string, owed: Owed): void => {
    if (disposed) return;
    const from = generation;
    owed.timer = setTimeout(() => {
      owed.timer = null;
      void quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation || disposed || owing.get(slug) !== owed) return;
          const item = await deps.item(slug);
          const state = await load(slug, item);
          for (const name of [...owed.names]) {
            const outcome = await tryPutBack(item, state, name, from, (sha) => hub.emit({ slug, kind: 'files', files: [name], origin: 'user', sha }));
            if (outcome === 'nothing' || outcome === 'written') letGo(state, owed, name);
          }
          owed.tries += 1;
          if (owed.names.size > 0 && owed.tries < LAST_TRIES_MAX) {
            await save(item, state, from);
            tryLastLater(slug, owed);
          } else await lose(item, state, from);
        }),
      );
    }, retryMs * 2 ** owed.tries);
    owed.timer.unref?.();
  };

  /** One check of the files named, on the item's chain. */
  const check = async (slug: string, names: readonly string[], agentAt: number, from: number, landed: (sha: string, name: string) => void): Promise<void> => {
    if (from !== generation || disposed) return;
    const item = await deps.item(slug);
    const state = await load(slug, item);
    if (state.held.size === 0 && !state.off && !hasList(state)) return;
    if (state.ended) {
      const owed = owing.get(slug);
      for (const name of names) {
        if (owed === undefined || !owed.names.has(name)) continue;
        const outcome = await tryPutBack(item, state, name, from, (sha) => landed(sha, name));
        if (outcome === 'nothing' || outcome === 'written') letGo(state, owed, name);
      }
      await save(item, state, from);
      return;
    }
    if (!stillRuns(state, Math.max(agentAt, state.agentAt))) {
      const over = state.held.size > 0 || state.off || state.putBacks > 0;
      const left = await takeLeft(item, state);
      endTurn(state);
      // With no chat, this save is the next turn's first.
      const listed = state.session === null && hasList(state) && quiet(Math.max(agentAt, state.agentAt));
      if (listed) clearList(state);
      const told = listLeft(state, left);
      if (over || listed) await save(item, state, from);
      if (listed || told) hub.emit({ slug, kind: 'kept' });
      return;
    }
    for (const name of names) if (state.held.has(name)) await tryPutBack(item, state, name, from, (sha) => landed(sha, name));
  };

  const quietly = (slug: string, run: Promise<unknown>): Promise<void> =>
    run.then(
      () => undefined,
      (error: unknown) => {
        // An item removed meanwhile is normal; anything else is worth one line.
        if (!(error instanceof ApiError && error.code === 'not-found')) warnOnce(slug, 'guard.failed', codeOf(error));
      },
    );

  const respond = (state: GuardState): KeptResponse => ({
    entries: [...state.entries].reverse().map((entry) => ({ id: entry.id, at: new Date(entry.at).toISOString(), state: entry.state, what: entry.what, canUseAgents: entry.state === 'kept' && entry.undo !== null })),
    more: state.more,
    stopped: state.stopped,
    dropped: state.dropped,
  });

  const useAgents = async (item: GuardItem, state: GuardState, entry: StoredEntry, from: number): Promise<void> => {
    const found = adapterOf(entry.file);
    const { undo } = entry;
    if (entry.state !== 'kept' || undo === null || found === null) throw new ApiError('conflict', KEPT_CHANGED_MESSAGE);
    let before = '';
    let hides = false;
    const result = await deps.versions(item).userEdit<{ read: Read; bytes: Buffer }, Buffer>(item.slug, 'user-edit', {
      // There is no Undo for this, so the way back is a version that holds what the user wrote.
      ownVersion: true,
      staleMessage: KEPT_CHANGED_MESSAGE,
      precheck: async () => {
        const read = from === generation ? await readNow(item, found.name, found.adapter) : null;
        const next = read === null ? null : found.adapter.useAgents(read.text, undo);
        if (read === null || next === null) throw new ApiError('conflict', KEPT_CHANGED_MESSAGE);
        before = read.text;
        hides = read.was !== known.get(fileKey(item.slug, found.name));
        return { read, bytes: Buffer.from(next, 'utf8') };
      },
      apply: async ({ read, bytes }) => {
        if ((await write(item, found.name, read, bytes)) === 'changed') throw new ApiError('conflict', KEPT_CHANGED_MESSAGE);
        return { response: bytes, written: [[found.name, bytes]] };
      },
    });
    const bytes = result.response;
    // It is no longer held, so the agent's next save keeps its own version of it.
    // What went with it (the notes of a page) is no longer held or listed either.
    const after = bytes.toString('utf8');
    const keys = new Set([entry.key, ...found.adapter.gone(before, after)]);
    state.entries = state.entries.filter((one) => one !== entry && (one.file !== found.name || one.state !== 'kept' || !keys.has(one.key)));
    const left = [...keys].reduce((held, key) => found.adapter.release(held, key), state.held.get(found.name) ?? []);
    if (left.length === 0) state.held.delete(found.name);
    else state.held.set(found.name, left);
    await deps.ledger(item, found.name, before, after, now()).catch((error: unknown) => log.warn('guard.ledger-not-saved', { slug: item.slug, code: codeOf(error) }));
    const landed = (sha: string): void => void hub.emit({ slug: item.slug, kind: 'files', files: [found.name], origin: 'user', sha });
    landed(sha256Of(bytes));
    // This write can hide an agent's save as any other of the user's can (see `note`).
    if (hides) await tryPutBack(item, state, found.name, from, landed);
    else known.set(fileKey(item.slug, found.name), sha256Of(bytes));
  };

  const guard: Guard = {
    noteBoard(slug, file, before, ops, save) {
      const at = now();
      return guard.note(slug, file, () => boardEditOf(mintEditId(), at, before, ops), save);
    },

    note(slug, file, editOf, saved) {
      const found = adapterOf(file);
      if (disposed || found === null) return Promise.resolve();
      // Nobody works and nothing is held: an ordinary save. The first one of an item looks once for a `held.json`.
      if (states.get(slug) === null && deps.activity.working().length === 0 && quiet(agentSaves.get(slug) ?? 0)) return Promise.resolve();
      const from = generation;
      return quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation) return;
          if (!states.has(slug) && !(await deps.peek(slug))) states.set(slug, null);
          if (states.get(slug) === null && deps.activity.working().length === 0 && quiet(agentSaves.get(slug) ?? 0)) return;
          const item = await deps.item(slug);
          const session = await deps.session(item);
          const state = await load(slug, item);
          let agentAt = Math.max(agentSaves.get(slug) ?? 0, state.agentAt);
          // The chat's own turn says. With no chat, or once the tracker forgot a turn (it does after 30 minutes, also when
          // the turn still runs), the time since the agent's last save does.
          const activity = session === null ? null : deps.activity.of(session);
          const running = activity === null ? !quiet(agentAt) : activity.state === 'working';
          const listed = hasList(state);
          if (state.ended && running) {
            // The next turn began before its event was read.
            clearList(state);
            await lose(item, state, from, listed);
          } else if (state.held.size > 0 && !state.ended && !stillRuns(state, agentAt)) {
            // Held in a turn that is over. When another one runs, the list was the old one's too.
            const left = await takeLeft(item, state);
            endTurn(state);
            if (running) clearList(state);
            if (listLeft(state, left)) hub.emit({ slug, kind: 'kept' });
            if (!running || left.length > 0) await save(item, state, from);
          }
          const before = state.held.get(found.name) ?? [];
          if ((state.off && found.adapter.owed === undefined) || (!running && before.length === 0)) return;
          const key = fileKey(slug, found.name);
          const hides = before.length > 0 && saved.base !== known.get(key);
          if (hides && known.has(key)) {
            // An agent's save the watcher never saw is a save all the same.
            agentAt = now();
            agentSaves.set(slug, agentAt);
          }
          if (running) {
            state.session = session;
            state.agentAt = agentAt;
          }
          const edit = editOf();
          // Saved on top of someone else's save, so this one may not hold what the last one did.
          if (found.adapter.owed?.(before).at(-1)?.sha !== saved.base) await payQuietly(item, state, found.name, found.adapter);
          // After the turn an edit still joins what is held, or the older one would be put over it. It never makes the
          // protection last longer.
          let edits = edit === null ? before : found.adapter.fold(state.held.get(found.name) ?? before, running ? edit : { ...edit, at: Math.min(edit.at, newestHeld(state)) });
          const others = [...state.held].filter(([name]) => name !== found.name).reduce((sum, [, list]) => sum + list.length, 0);
          let over = Math.max(0, edits.length + others - GUARD_HELD_EDITS_MAX);
          let size = heldBytes(edits, found.adapter);
          for (let n = 0; n < edits.length && (n < over || size > GUARD_HELD_BYTES_MAX); n += 1) {
            const one = edits[n];
            if (one !== undefined) size -= heldBytes([one], found.adapter);
            over = Math.max(over, n + 1);
          }
          let told = false;
          if (over > 0) {
            state.held.set(found.name, edits);
            await payQuietly(item, state, found.name, found.adapter);
            edits = found.adapter.drop(state.held.get(found.name) ?? edits, over);
            told = !state.dropped;
            state.dropped = true;
          }
          if (edits.length === 0) state.held.delete(found.name);
          else state.held.set(found.name, edits);
          // Saved on top of an agent's save nobody looked at: the user's save before it is in no file any more.
          const earlier = state.saves.get(found.name);
          if (hides && earlier !== undefined && saved.base !== earlier.sha) {
            await deps.versions(item).snapshot(slug, 'user-edit', { instead: new Map([[found.name, earlier.bytes]]) }).then(
              () => state.inVersions.add(earlier.sha),
              (error: unknown) => log.warn('guard.version-not-kept', { slug, code: codeOf(error) }),
            );
          }
          if (edits.length > 0 && found.adapter.owed === undefined && !state.inVersions.has(saved.sha)) state.saves.set(found.name, saved);
          else state.saves.delete(found.name);
          await save(item, state, from);
          if (told || (listed && !hasList(state))) hub.emit({ slug, kind: 'kept' });
          if (hides) await tryPutBack(item, state, found.name, from, (sha) => hub.emit({ slug, kind: 'files', files: [found.name], origin: 'user', sha }));
          else known.set(key, saved.sha);
        }),
      );
    },

    settle(slug, files) {
      if (disposed || files.length === 0) return undefined;
      const before = agentSaves.get(slug) ?? 0;
      agentSaves.delete(slug);
      agentSaves.set(slug, now());
      if (agentSaves.size > AGENT_SAVES_MAX) for (const oldest of agentSaves.keys()) {
        agentSaves.delete(oldest);
        break;
      }
      if (states.get(slug) === null && !chains.has(slug)) return undefined;
      const names = [...new Set(files.flatMap((rel) => adapterOf(rel)?.name ?? []))];
      const from = generation;
      let late = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const keys = names.map((name) => fileKey(slug, name));
      const look = (): Promise<void> =>
        quietly(
          slug,
          chained(slug, async () => {
            for (const key of keys) half.delete(key);
            if (!states.has(slug) && !(await deps.peek(slug))) {
              if (from === generation) states.set(slug, null);
              return;
            }
            await check(slug, names, before, from, (sha, name) => {
              // The event about the agent's save went out already, so this one brings the views the file as it is now.
              if (late) hub.emit({ slug, kind: 'files', files: [name], origin: 'user', sha });
            });
          }),
        );
      const work = (async (): Promise<void> => {
        await look();
        // Half a file: an event now would have the views read the whole one a moment later, without the user's edits. The
        // looks are apart on the item's chain, so a save of the user's never waits for them.
        while (!late && !disposed && from === generation && keys.some((key) => half.has(key))) {
          await delay(HALF_LOOK_MS);
          if (!late) await look();
        }
      })();
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          late = true;
          resolve();
        }, settleMs);
      });
      return Promise.race([work, limit]).finally(() => {
        if (timer !== null) clearTimeout(timer);
      });
    },

    finish(slug) {
      const from = generation;
      return quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation || states.get(slug) === null || (!states.has(slug) && !(await deps.peek(slug)))) return;
          const item = await deps.item(slug);
          const state = await load(slug, item);
          const activity = state.session === null ? null : deps.activity.of(state.session);
          // A stopped turn sent no event: what is left of it is not this turn's.
          if (activity === null && now() - newestHeld(state) > GUARD_HELD_MS_MAX) return;
          const failed = new Set<string>();
          for (const name of [...state.held.keys()]) {
            for (let n = 0; n < GUARD_WRITE_TRIES_MAX; n += 1) {
              // The agent's last save may be hidden behind this write, so the event is the agent's, not the user's.
              const outcome = await tryPutBack(item, state, name, from, () => hub.emit({ slug, kind: 'files', files: [name] }), true);
              if (outcome === 'changed' || outcome === 'failed') failed.add(name);
              else failed.delete(name);
              if (outcome !== 'changed') break;
            }
          }
          stopOwing(slug);
          if (failed.size === 0) return;
          owing.set(slug, { names: failed, tries: 0, timer: null });
          state.ended = true;
          await save(item, state, from);
        }),
      );
    },

    empty(slug) {
      const from = generation;
      return quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation || states.get(slug) === null || (!states.has(slug) && !(await deps.peek(slug)))) return;
          const item = await deps.item(slug);
          const state = await load(slug, item);
          const owed = owing.get(slug);
          const kept = [...state.held].filter(([name]) => owed?.names.has(name) === true);
          const left = await takeLeft(item, state, { owed: owed?.names });
          endTurn(state);
          if (listLeft(state, left)) hub.emit({ slug, kind: 'kept' });
          if (owed !== undefined && kept.length > 0) {
            state.held = new Map(kept);
            state.ended = true;
            tryLastLater(slug, owed);
          } else owing.delete(slug);
          await save(item, state, from);
        }),
      );
    },

    begin(slug, at) {
      const from = generation;
      return quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation || states.get(slug) === null || (!states.has(slug) && !(await deps.peek(slug)))) return;
          const item = await deps.item(slug);
          const state = await load(slug, item);
          const listed = hasList(state);
          if (state.ended) {
            clearList(state);
            await lose(item, state, from, listed);
            return;
          }
          // A change made after the turn began is this turn's: the event may be read a moment late.
          if (state.held.size > 0 && newestHeld(state) >= at) return;
          const left = await takeLeft(item, state);
          endTurn(state);
          clearList(state);
          const told = listLeft(state, left);
          await save(item, state, from);
          if (listed || told) hub.emit({ slug, kind: 'kept' });
        }),
      );
    },

    heldBy: (sessionId) => [...states].filter(([, state]) => state?.session === sessionId && state.held.size > 0).map(([slug]) => slug),

    replaced(slug, file) {
      const found = adapterOf(file);
      if (disposed || found === null || states.get(slug) === null) return Promise.resolve();
      const from = generation;
      return quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation || states.get(slug) === null || (!states.has(slug) && !(await deps.peek(slug)))) return;
          const item = await deps.item(slug);
          const state = await load(slug, item);
          if (!state.held.has(found.name)) return;
          await payQuietly(item, state, found.name, found.adapter);
          state.held.delete(found.name);
          await save(item, state, from);
        }),
      );
    },

    list: (slug) =>
      chained(slug, async () => {
        const item = await deps.item(slug);
        return respond(await load(slug, item));
      }),

    act(slug, body) {
      const from = generation;
      return chained(slug, async () => {
        const item = await deps.item(slug);
        const asked = parseKeptBody(body);
        const state = await load(slug, item);
        if (asked.action === 'dismiss-all') {
          if (!hasList(state)) return respond(state);
          clearList(state);
        } else {
          const entry = state.entries.find((one) => one.id === asked.id);
          if (entry === undefined) throw new ApiError('not-found', KEPT_UNKNOWN_MESSAGE);
          if (asked.action === 'use-agents') await useAgents(item, state, entry, from);
          else state.entries = state.entries.filter((one) => one !== entry);
        }
        await save(item, state, from);
        hub.emit({ slug, kind: 'kept' });
        return respond(state);
      });
    },

    restored(slug) {
      const state = states.get(slug);
      if (state === null) return;
      // At once, not on the chain: a put-back that waits behind the restore must find nothing to put back.
      if (state !== undefined) state.held = new Map();
      const from = generation;
      void quietly(
        slug,
        chained(slug, async () => {
          if (from !== generation || (!states.has(slug) && !(await deps.peek(slug)))) return;
          const item = await deps.item(slug);
          const now_ = await load(slug, item);
          now_.held = new Map();
          await save(item, now_, from);
        }),
      );
    },

    removed(slug) {
      const state = states.get(slug);
      if (state != null) state.held = new Map();
      states.delete(slug);
      agentSaves.delete(slug);
      for (const key of [...known.keys()]) if (key.startsWith(`${slug}\0`)) known.delete(key);
      for (const key of [...half]) if (key.startsWith(`${slug}\0`)) half.delete(key);
      stopOwing(slug);
    },

    reset() {
      generation += 1;
      states.clear();
      agentSaves.clear();
      tries.clear();
      known.clear();
      half.clear();
      for (const slug of [...owing.keys()]) stopOwing(slug);
      for (const timer of retries.values()) clearTimeout(timer);
      retries.clear();
    },

    dispose() {
      disposed = true;
      for (const slug of [...owing.keys()]) stopOwing(slug);
      for (const timer of retries.values()) clearTimeout(timer);
      retries.clear();
    },
  };
  return guard;
};

// ---- one guard per composed service ----

const instances = new WeakMap<ServiceContext, Guard>();

export const ensureGuard = (ctx: ServiceContext, extra: Partial<GuardDeps> = {}): Guard => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const guard = createGuard({
    item: async (slug) => {
      const { as, dir } = await ensureArtifactStore(ctx).assertKnownType(slug);
      return { slug, dir, as };
    },
    peek: async (slug) => isSlug(slug) && (await lstat(path.join(ctx.settings.root(), slug, '.chamber', HELD_FILE)).then(() => true, () => false)),
    session: async (item) => (item.as === 'design' ? (await ctx.store.get(item.slug)).design.sessionId : ((await readArtifactState(item.dir))?.sessionId ?? null)),
    activity: ctx.activity,
    versions: (item) => (item.as === 'design' ? ensureVersionsService(ctx) : ensureArtifactVersions(ctx)),
    selfWrites: ctx.selfWrites,
    hub: ctx.hub,
    ledger: async (item, file, before, after, at) => {
      const stamp = { at: new Date(at).toISOString(), editId: mintEditId() };
      if (file === DATA_JSON_FILE) return recordDataEdits(ctx, item.slug, item.dir, dataLedgerEdits(before, after), stamp.at);
      const dataset = savedDatasetOf(file);
      if (dataset !== null) return recordDataEdits(ctx, item.slug, item.dir, savedLedgerEdits(dataset, before, after), stamp.at);
      if (textFileName(file) !== null) {
        const [was_, now_] = changedWords(before, after);
        await ensureEditService(ctx).editsFile.update(item.slug, item.dir, (kept) => appendEdit(kept, { ...stamp, label: '', body: { kind: 'text', file, screen: null, before: was_, after: now_ }, steps: [] }, at));
        return;
      }
      const [was, is] = [parseBoard(before), parseBoard(after)];
      if (!was.ok || !is.ok) return;
      const edits = boardHandEdits(was.board, is.board);
      const { ledger } = file === DRAWINGS_FILE ? ensureDrawingsStore(ctx) : ensureBoardStore(ctx);
      if (edits.length > 0) await ledger.update(item.slug, item.dir, (kept) => appendBoardEdits(kept, edits, { at: new Date(at).toISOString(), editId: mintEditId() }));
    },
    log: ctx.log,
    ...extra,
  });
  instances.set(ctx, guard);
  const unsubscribe = ctx.hub.subscribe((event) => {
    if (event.kind === 'root') guard.reset();
    else if (event.slug === null) return;
    else if (event.kind === 'removed') guard.removed(event.slug);
    // A restore is the one `files` event that names no file (versions.ts).
    else if (event.kind === 'files' && event.files === undefined) guard.restored(event.slug);
  });
  ctx.onDispose(() => {
    unsubscribe();
    guard.dispose();
  });
  return guard;
};
