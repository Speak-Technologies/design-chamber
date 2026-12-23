// One open board (whiteboard technical AD-7 to AD-10): what the view draws, what the user changed and has not saved
// yet, the save loop, the merge with someone else's change, undo and redo, and the notices. No DOM: the editor draws
// `state().board` and calls `apply`, the chrome reads `state()` and calls the notice actions.
//
// The rule every path here keeps: nothing the user did is dropped without being listed.
//   - A change is a transaction of ops, applied to the view at once and queued. A save sends the queue's front with
//     the sha256 of the file it was made on (`base`), this view's writer id and a number (`seq`).
//   - `409 stale` (someone wrote the file): read it, rebase the queue onto it with the shared `rebase`, send again.
//     After `BOARD_REBASE_ATTEMPTS` in a row the save waits and tries again later.
//   - A number never carries two different saves. The same changes sent again keep their number; changes the
//     rebase altered, and every new upload, take the next one (the service refuses a number used for other changes).
//   - A save whose answer never came is sent again exactly as it was first (same number, same changes, same
//     upload): the service answers a save it already made from its memo, so nothing is applied twice. It is sent
//     again BEFORE anything is read: only its answer says whether the save is in the file, and a merge that does not
//     know that cannot tell the user's own landed change from someone else's.
//   - A change event from this view's own writer id is its echo and is ignored. Anyone else's is read and merged; the
//     agent's raises one notice (a later change joins the notice that is still up). Another view of this user
//     (`origin: 'user'`) and a restored version (a `files` event with no file list) are merged without it.
//   - Unsaved changes are mirrored to storage under this view's own key, with what the things they touch were in the
//     file (draft.ts). On reopen they are merged like any other unsaved change, clashes listed.
//   - A merged board is checked with the same parser as the file before the view gets it. One that breaks the rules
//     is never shown: the changes that break it are left out and named in a notice.
//
// Items the agent left without a position are drawn where placement puts them, and where that is depends on everything
// else on the page. So the user's first edit on a page saves those places first (`placementFor`, AD-6), as they were
// before the edit, in a transaction of Design Chamber's own: no undo step, and it gives way to the agent (`rebase`).
//
// One thing runs at a time (`pump`): a read or a save, never both, so a merge never meets a save in flight.

import { sha256Hex } from '../../shared/agent/ownership.ts';
import { diffBoards, invertDiff, isEmptyDiff, summarizeDiff, type BoardDiff } from '../../shared/board/diff.ts';
import { applyOps, applyWithInverse, itemKey, opEntities, pageKey } from '../../shared/board/ops.ts';
import { parseBoard, parseOps, utf8Length } from '../../shared/board/parse.ts';
import { missingPlacementOps } from '../../shared/board/placement.ts';
import { unseenMoves } from '../../shared/board/present.ts';
import { indexBoard, rebase, renameOp, useMineOps, type BoardClash, type BoardIndex, type PendingTx } from '../../shared/board/rebase.ts';
import type { BoardFile, BoardOp, EntityKey } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import {
  BOARD_DRAFT_BYTES_MAX,
  BOARD_FILE,
  BOARD_PATCH_INLINE_CHARS_MAX,
  BOARD_PATCH_OPS_MAX,
  BOARD_REBASE_ATTEMPTS,
  BOARD_SAVE_DEBOUNCE_MS,
  BOARD_SAVE_MAX_WAIT_MS,
  BOARD_WRITING_GRACE_MS,
} from '../../shared/limits.ts';
import type { ChangeEvent } from '../../shared/types.ts';
import { toServiceError, type ServiceClient, type ServiceError } from '../service-client.ts';
import { BOARD_NEWER_SENTENCE, preparePatch, readBoard, sendPatch, type BoardFileClient, type BoardLastGood, type BoardPatchRequest, type BoardRead } from './board-client.ts';
import { BOARD_DRAFT_TXS_MAX, decodeDraft, draftWas, encodeDraft, encodeLostDraft, isOtherVersionDraft, rebuildBase, type BoardDraft, type DraftTyped, type DraftWas, type TypedWords } from './draft.ts';
import { clashEntries, diffEntities, opsAbout, type DocNotice, type DocSaveState } from './notices.ts';
import { createUndoStack, touchedBy, type UndoEntry } from './undo.ts';
import { isWriterId, newWriterId } from './writer-id.ts';

// ---- ports ----

/** Time, so a test can run the save loop without waiting. */
export type DocTimers = { now(): number; set(run: () => void, ms: number): unknown; clear(handle: unknown): void };

/** The change feed as the doc needs it (`ChangeFeed.subscribe` fits). */
export type DocChanges = (listener: (batch: { reset: boolean; events: readonly ChangeEvent[] }) => void) => () => void;

/** Where unsaved changes are mirrored so a reload keeps them (`host.storage` fits). */
export type DocDraftStore = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void>; keys(): Promise<string[]> };

/** Use mine on a change that still cannot be applied (the nesting limit, a loop): nothing changes and it stays listed. */
export const USE_MINE_STILL_BLOCKED = "That change still doesn't fit the board as it is now, so it stays listed.";

/**
 * A change someone else than this user made, as it reached the board: the view before and after, and what differs. An
 * item of the user's own that had to take another id is not among the additions.
 */
export type BoardDocForeign = { before: BoardFile; after: BoardFile; diff: BoardDiff };
/** Which file a doc keeps open: how it is read and saved, and what is said about it. A whiteboard's board.json by default. */
export type BoardSource = BoardFileClient & {
  /** The file a change event names (exactly as the service writes it). */
  file: string;
  /** What the draft keys of one item start with, before the slug: no two sources share it. */
  draftKind: string;
  /**
   * Why these changes can't be made here, or null. Asked about a change before it is made (`new`), and, once the
   * service has refused a save, about each waiting change, to find the one it meant: what it refuses would keep every
   * later change from being saved.
   *   - `queued`: the change was allowed when it was made; what is allowed may have changed since;
   *   - `refused`: asked when `queued` finds nothing, judged as if nothing had been held before.
   * On its own this never takes a waiting change away: what the view knows can be wrong for a moment (a half-written
   * design.json shows too few walls), and the service answers `stale` then, so the change waits.
   */
  refuses?: (ops: readonly BoardOp[], now: BoardFile, when: 'new' | 'queued' | 'refused') => string | null;
  /** The files `refuses` depends on: a refused save is tried again after one of them changes. */
  rulesFrom?: readonly string[];
  words: {
    notOpen: string;
    /** Read only: a newer build's file; a file that can't be read right now. */
    newer: string;
    broken: string;
    /** Before the reason, with no board to show. */
    cantRead: string;
    /** The reason a file that grew past the cap is broken. */
    grewTooLarge: string;
    draftPartly: string;
    draftTooBig: string;
    useMineBlocked: string;
    /** What your changes "no longer fit". */
    afterChange: string;
  };
};

export type BoardDocOptions = {
  /** The file this doc keeps; a whiteboard's board.json by default. */
  source?: BoardSource;
  /** This view's writer id; a new one by default. */
  writer?: string;
  timers?: DocTimers;
  changes?: DocChanges;
  draft?: DocDraftStore | null;
  /**
   * Words still being typed: what closing the open field would change, and the board as the field opened on it. They go
   * into the draft only, never into a save: the frame can be taken away with no word to it, and nothing sent from then
   * on arrives. Asked often: it must change and say nothing, and be null once the field has closed.
   */
  typed?: () => TypedWords | null;
  /**
   * The agent changed the board (watch the agent build). Called before any listener hears of it, so what is to appear
   * step by step is held back before it is ever drawn. Never for this user's own change (this view's or another's), a
   * restored version, the first load, or a feed that started over (whose change it was is not known then).
   */
  onForeign?: (change: BoardDocForeign) => void;
  /** Asked at each merge: true while a turn runs, when the user's unsaved edits win over what was saved under them. */
  keepMine?: () => boolean;
};

// ---- what the editor and the chrome see ----

/**
 * `loading`: the first read is still coming. `ready`: there is a board to draw. `missing`, `too-large`, `link`,
 * `invalid`: there is no board to draw and `message` says why. `failed`: the read itself failed; `retry` reads again.
 */
export type BoardDocPhase = 'loading' | 'ready' | 'missing' | 'invalid' | 'too-large' | 'link' | 'failed';

export type BoardDocState = {
  phase: BoardDocPhase;
  /** The board to draw: the file plus the user's unsaved changes. The last good one while the file is broken. */
  board: BoardFile | null;
  /** The sentence for a phase with no board. */
  message: string | null;
  /** Why the board can't be changed right now, or null when it can. */
  readOnlyReason: string | null;
  save: DocSaveState;
  canUndo: boolean;
  canRedo: boolean;
  notices: readonly DocNotice[];
  /** Transactions not saved yet. */
  pending: number;
  /** The newest version whose board reads, when the file does not. */
  lastGood: BoardLastGood | null;
  /** Goes up with every change of this state. */
  revision: number;
};

export type ApplyOutcome =
  /** `changed` false: the ops were fine and already true of the board. */
  | { ok: true; changed: boolean }
  /** Nothing was changed; `message` is a sentence for the user. */
  | { ok: false; message: string };

export type BoardDocListener = (state: BoardDocState, changed: ReadonlySet<EntityKey> | null) => void;

export type BoardDoc = {
  readonly slug: string;
  readonly writer: string;
  state(): BoardDocState;
  /** Called after every change. `changed`: the entities that differ, or null when the whole board may. */
  subscribe(listener: BoardDocListener): () => void;
  /** One user action: one undo step, saved on the next save. `system`: Design Chamber's own placement (no undo step). `join`: more of the last step. */
  apply(ops: BoardOp[], label: string, options?: { system?: boolean; join?: boolean }): ApplyOutcome;
  undo(): boolean;
  redo(): boolean;
  /** The newest step Undo would take back (its words, its ops and its number), without taking it; null when there is none. */
  lastStep(): { label: string; ops: readonly BoardOp[]; order: number } | null;
  /**
   * `made`: the newest number a step has had, also when that step is gone (`UndoStep.order`). `lost`: a change from
   * somewhere else took steps off the undo list, so Undo may stop before the user's first change.
   */
  steps(): { made: number; lost: boolean };
  /** The page the next Undo or Redo changes something on; null when there is no step, or its items are gone. */
  stepPage(which: 'undo' | 'redo'): string | null;
  /** Put the user's values back for one clash of a notice, or for all of them (`itemId` null). One undo step. */
  useMine(noticeId: string, itemId: string | null): ApplyOutcome;
  /** Re-add what the agent removed under the user's edit (the removed clashes of a notice). One undo step. */
  putBack(noticeId: string): ApplyOutcome;
  /** Take back the agent's changes of a notice item by item (A4), all of them or only `itemIds`. One undo step. */
  undoAgentChange(noticeId: string, itemIds?: readonly string[]): ApplyOutcome;
  /** Redo in the agent-undone notice: the agent's changes back as one undo step of the user's own; the notice goes. */
  redoAgentChange(noticeId: string): ApplyOutcome;
  /** For Show: the page with the most changes and the changed ids on it. */
  noticeChange(noticeId: string): { pageId: string; ids: string[] } | null;
  dismissNotice(noticeId: string): void;
  /** Try again now: a failed save, a waiting save, or a failed read. */
  retry(): void;
  /** Save now. Resolves true when nothing is left unsaved, false when the save failed or the doc was closed. */
  flush(): Promise<boolean>;
  /** The words being typed changed, or were given up: the draft follows. Writes nothing when it already says so. */
  keepTyped(): void;
  dispose(): void;
};

// ---- constants ----

/** After `BOARD_REBASE_ATTEMPTS` stale saves in a row the save waits this long (AD-8). */
export const BOARD_STALE_WAIT_MS = 5_000;
/** A busy file (`409 conflict`) is tried again this many times, 400 ms then doubling, before the save fails. */
export const BOARD_BUSY_RETRIES = 3;
const BUSY_WAIT_MS = 400;
/** A save or read that got no answer is tried again after 2 s, doubling to 30 s. */
const NET_WAIT_MIN_MS = 2_000;
const NET_WAIT_MAX_MS = 30_000;
/** After a file `refuses` depends on changed: the time the view has to read it before a refused save is tried again. */
const RULES_WAIT_MS = 1_000;
/**
 * One draft value: under the host's 64 KiB a storage value may hold (SDK API.md "Extension storage"), which is less
 * than the spec's `BOARD_DRAFT_BYTES_MAX`. Bigger drafts stay in memory only.
 */
export const BOARD_DRAFT_VALUE_BYTES_MAX = Math.min(BOARD_DRAFT_BYTES_MAX, 60_000);
const DRAFT_READ_WAIT_MS = 3_000;
/** Drafts of other views of one board read at open: the rail, the page and a few frames that died with work unsaved. */
const DRAFT_KEYS_MAX = 8;
/** Keys looked at to find them: drafts another build wrote are passed over and do not count towards the eight. */
const DRAFT_KEYS_LOOKED_AT = 64;
/** A "too many to keep" marker younger than this may belong to a view that is still open. */
const DRAFT_MARKER_FRESH_MS = 60_000;
const STORAGE_KEY_MAX = 128;
const QUIET_SHAS_MAX = 32;
const NOTICES_MAX = 20;

/**
 * One key per view, so two views of a board (the rail and the page) never write over each other's unsaved changes.
 * A view that opens takes in every draft of the board it finds: a frame that died left one under its own writer id.
 */
export const boardDraftPrefix = (slug: string, kind = 'board-draft'): string => `${kind}:${slug}:`;
export const boardDraftKey = (slug: string, writer: string, kind?: string): string => `${boardDraftPrefix(slug, kind)}${writer}`;

const READ_ONLY_BROKEN = 'The board is read only until its file is fixed. Your unsaved changes are kept.';
const NOT_OPEN = "This board isn't open yet.";
// True whether the view that made them was closed or is still open beside this one.
const DRAFT_RESTORED = 'Changes that were not saved yet were put back and are being saved.';
const DRAFT_PARTLY = "Some changes that were not saved yet couldn't be put back, because the board changed since.";
// Whether that view is closed is not known here, so the line does not say it is.
const DRAFT_TOO_BIG = 'Another view of this board had more unsaved changes than could be kept. If it is still open they are saved from there. If it was closed, they were not saved.';

/** A whiteboard's board.json. */
const WHITEBOARD_SOURCE: BoardSource = {
  read: readBoard,
  send: sendPatch,
  file: BOARD_FILE,
  draftKind: 'board-draft',
  words: {
    notOpen: NOT_OPEN,
    newer: BOARD_NEWER_SENTENCE,
    broken: READ_ONLY_BROKEN,
    cantRead: "This board's file can't be read",
    grewTooLarge: 'the file is now bigger than 5 MB, the most a board can hold',
    draftPartly: DRAFT_PARTLY,
    draftTooBig: DRAFT_TOO_BIG,
    useMineBlocked: USE_MINE_STILL_BLOCKED,
    afterChange: 'the board after it changed',
  },
};

const defaultTimers: DocTimers = { now: () => Date.now(), set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

const stripEnd = (text: string): string => text.replace(/[.\s]+$/, '');

/** The placement to save before `ops`: of each page with an item (or a topic) they touch, or that they add one to. */
const placementFor = (board: BoardFile, ops: readonly BoardOp[]): BoardOp[] => {
  const items = new Set<string>();
  const pages = new Set<string>();
  for (const op of ops) {
    if (op.op === 'add' || op.op === 'move-to-page') pages.add(op.page);
    if ('map' in op) items.add(op.map);
    else for (const entity of opEntities(op)) if (entity.startsWith('item:')) items.add(entity.slice('item:'.length));
  }
  return board.pages.filter((page) => pages.has(page.id) || page.items.some((item) => items.has(item.id))).flatMap(missingPlacementOps);
};

/** The board checked as the file would be: the same parser the service runs before it writes. */
const checkBoard = (board: BoardFile): { ok: true } | { ok: false; message: string } => {
  const parsed = parseBoard(serializeBoard(board));
  return parsed.ok ? { ok: true } : { ok: false, message: parsed.fatal.message };
};

type AgentRecord = {
  kind: 'agent';
  id: string;
  /** Changed ids per board page, over every change that joined this notice. */
  pages: Map<string, Set<string>>;
  /** Each changed page's title before the change: a page the agent removed is still named by it. */
  titles: Map<string, string>;
  pageChanges: number;
  /** Ops that take the agent's changes back, the newest change's first. */
  inverse: BoardOp[];
  clashes: BoardClash[];
  /** The view before the first merge of this notice and after the last, for the clash labels. */
  mine: BoardFile;
  prunedUndo: boolean;
  /** The changes grew past what one undo step can hold: Undo is no longer offered for this notice. */
  undoGone: boolean;
  /** Ops that bring back what Undo in this notice took away, the newest undo's first (for Redo once all is undone). */
  redo: BoardOp[];
};
type OtherRecord = { kind: 'other'; id: string; clashes: BoardClash[]; mine: BoardFile };
/** `redo`: on an agent-undone notice, the ops its Redo commits. */
type PlainRecord = { kind: 'plain'; notice: DocNotice; redo?: BoardOp[] };
type NoticeRecord = AgentRecord | OtherRecord | PlainRecord;

const recordId = (record: NoticeRecord): string => (record.kind === 'plain' ? record.notice.id : record.id);

type Flight = { request: BoardPatchRequest; txs: Set<string> };

/**
 * Opens a board. Answers at once with a doc in the `loading` phase; the first read follows. `dispose` stops every
 * timer and listener and sends one save of what is not saved yet (`closingSave`); a request still on its way is left to
 * finish and its answer is ignored.
 */
/** The page a step changes something on: the one it names, else the one its item is on now. */
const pageOfOps = (board: BoardFile, ops: readonly BoardOp[]): string | null => {
  for (const op of ops) if (op.op === 'add' || op.op === 'move-to-page') return op.page;
  for (const op of ops) {
    const id = 'map' in op ? op.map : 'id' in op ? op.id : null;
    const page = id === null ? undefined : board.pages.find((each) => each.id === id || each.items.some((item) => item.id === id));
    if (page !== undefined) return page.id;
  }
  return null;
};

export const openBoardDoc = (service: ServiceClient, slug: string, options: BoardDocOptions = {}): BoardDoc => {
  const writer = isWriterId(options.writer) ? options.writer : newWriterId();
  const timers = options.timers ?? defaultTimers;
  const source = options.source ?? WHITEBOARD_SOURCE;
  const { words } = source;
  const draftKey = boardDraftKey(slug, writer, source.draftKind);
  const draft = options.draft !== undefined && options.draft !== null && draftKey.length <= STORAGE_KEY_MAX ? options.draft : null;
  const undoStack = createUndoStack();
  let stepsLost = false;
  const listeners = new Set<BoardDocListener>();
  const waiters: (() => void)[] = [];

  let disposed = false;
  let phase: BoardDocPhase = 'loading';
  let message: string | null = null;
  /** The file as the service last gave it, and its sha256. */
  let base: BoardFile | null = null;
  let baseSha: string | null = null;
  let current: BoardFile | null = null;
  /** `broken`: the file stopped reading and the last good board is on show. `newer`: a newer schema, read only. */
  let fileState: 'ok' | 'newer' | 'broken' = 'ok';
  let lastGood: BoardLastGood | null = null;
  let pending: PendingTx[] = [];
  let save: DocSaveState = { kind: 'saved' };
  let records: NoticeRecord[] = [];
  let revision = 0;
  let cached: BoardDocState | null = null;

  let txCount = 0;
  let noticeCount = 0;
  /** The number of the save being made. */
  let seq = 1;
  /** The changes last sent under `seq`, as text; null when nothing went out under it yet. */
  let sentUnder: string | null = null;
  /** A save that was sent and whose answer never came: sent again as it was before anything else. */
  let flight: Flight | null = null;
  /** A save is being prepared or is on its way (its answer has not come). */
  let sending = false;

  let running = false;
  let needRead = true;
  /** A failed read waits for its timer (or `retry`). */
  let readWait = false;
  let saveDue = false;
  /** A failed or waiting save waits for its timer, a change event or `retry`. */
  let saveWait = false;
  let staleRuns = 0;
  let busyRuns = 0;
  let refusedRuns = 0;
  let netWait = NET_WAIT_MIN_MS;
  let lastCommitAt = 0;
  let firstUnsavedAt: number | null = null;
  let lastEventAt = Number.NEGATIVE_INFINITY;
  /** Shas another view of this user wrote, and whether a restore's event came: the next merge of those is quiet. */
  const quietShas: string[] = [];
  let quietNext = false;
  /** The feed started over: the next merge may hold anyone's changes, so none are handed on as the agent's. */
  let resetNext = false;
  /** The agent's change of the merge just made, for `onForeign`. */
  let foreignChange: BoardDocForeign | null = null;
  let draftLoaded = false;
  let draftChain: Promise<void> = Promise.resolve();
  /** Whether this view's own key holds something. */
  let draftStored = false;
  /** What this view last wrote to its own key, as text; null when it last cleared it. */
  let draftText: string | null = null;
  /** Other views' drafts taken in at open, as they were read: removed once their changes are saved or in our own draft. */
  let adopted: { key: string; text: string }[] = [];
  const indexes = new WeakMap<BoardFile, BoardIndex>();
  /** A read failed while changes wait to be saved: the save shows as failed until a read answers. */
  let readFailed = false;

  let saveTimer: unknown = null;
  let saveWaitTimer: unknown = null;
  let readTimer: unknown = null;
  let graceTimer: unknown = null;
  let draftTimer: unknown = null;

  const clearTimer = (handle: unknown): null => {
    if (handle !== null) timers.clear(handle);
    return null;
  };

  // ---- state out ----

  const editable = (): boolean => phase === 'ready' && fileState === 'ok' && current !== null;

  const readOnlyReason = (): string | null => {
    if (phase !== 'ready') return null;
    if (fileState === 'newer') return words.newer;
    if (fileState === 'broken') return words.broken;
    return null;
  };

  const pageOf = (id: string): { id: string; title: string } | null => {
    const page = current?.pages.find((entry) => entry.id === id);
    return page === undefined ? null : { id: page.id, title: typeof page.title === 'string' ? page.title : '' };
  };

  /**
   * Where the agent's change is: the page that is still there with the most of it. When every page it touched is gone
   * (the agent removed the page), that page, named by its old title (`gone`), with nothing to show.
   */
  const agentPlace = (record: AgentRecord): { pageId: string; ids: string[]; count: number; added: number; gone: string | null } => {
    const ids = new Set<string>();
    let best: { pageId: string; ids: string[] } | null = null;
    let removed: { pageId: string; size: number } | null = null;
    for (const [pageId, set] of record.pages) {
      for (const id of set) ids.add(id);
      if (pageOf(pageId) !== null) {
        if (best === null || set.size > best.ids.length) best = { pageId, ids: [...set] };
      } else if (record.titles.has(pageId) && (removed === null || set.size > removed.size)) removed = { pageId, size: set.size };
    }
    const count = ids.size > 0 ? ids.size : record.pageChanges;
    const had = new Set(record.mine.pages.flatMap((page) => page.items.map((item) => item.id)));
    const added = [...ids].filter((id) => !had.has(id)).length;
    if (best === null && removed !== null) return { pageId: removed.pageId, ids: [], count, added, gone: record.titles.get(removed.pageId) ?? '' };
    const first = current?.pages[0]?.id ?? '';
    return { pageId: best?.pageId ?? first, ids: best?.ids ?? [], count, added, gone: null };
  };

  const noticeOf = (record: NoticeRecord): DocNotice => {
    if (record.kind === 'plain') return record.notice;
    const now = current ?? record.mine;
    if (record.kind === 'other') return { kind: 'other-view', id: record.id, clashes: clashEntries(record.clashes, record.mine, now) };
    const place = agentPlace(record);
    return {
      kind: 'agent-change',
      id: record.id,
      count: place.count,
      ...(place.added > 0 ? { added: place.added } : {}),
      pageId: place.pageId,
      pageTitle: place.gone ?? pageOf(place.pageId)?.title ?? '',
      clashes: clashEntries(record.clashes, record.mine, now),
      undoable: record.inverse.length > 0 && editable(),
      prunedUndo: record.prunedUndo,
    };
  };

  const state = (): BoardDocState => {
    cached ??= {
      phase,
      board: current,
      message,
      readOnlyReason: readOnlyReason(),
      save,
      canUndo: editable() && undoStack.canUndo(),
      canRedo: editable() && undoStack.canRedo(),
      notices: records.map(noticeOf),
      pending: pending.length,
      lastGood,
      revision,
    };
    return cached;
  };

  const emit = (changed: ReadonlySet<EntityKey> | null = new Set()): void => {
    if (disposed) return;
    revision += 1;
    cached = null;
    const snapshot = state();
    for (const listener of [...listeners]) listener(snapshot, changed);
    // Nothing left to save, the save failed, or the board can't be saved right now (its file broke): whoever waits is told.
    if (pending.length === 0 || save.kind === 'failed' || !editable()) for (const done of waiters.splice(0)) done();
  };

  // ---- notices ----

  const nextNoticeId = (): string => `n${(noticeCount += 1)}`;

  const dropNotices = (test: (record: NoticeRecord) => boolean): void => {
    records = records.filter((record) => !test(record));
  };

  const isKind = (kind: DocNotice['kind']) => (record: NoticeRecord): boolean => record.kind === 'plain' && record.notice.kind === kind;

  const addNotice = (record: NoticeRecord): void => {
    records.push(record);
    if (records.length > NOTICES_MAX) records = records.slice(records.length - NOTICES_MAX);
  };

  /** One notice of a kind: the new one replaces the old (a second broken read, a second failed save). */
  const setPlain = (notice: DocNotice): void => {
    dropNotices(isKind(notice.kind));
    addNotice({ kind: 'plain', notice });
  };

  const info = (text: string, tone: 'info' | 'warning'): void => addNotice({ kind: 'plain', notice: { kind: 'info', id: nextNoticeId(), text, tone } });

  const setSave = (next: DocSaveState): void => {
    save = next;
    if (next.kind === 'failed') setPlain({ kind: 'save-failed', id: 'save-failed', reason: next.reason });
    else dropNotices(isKind('save-failed'));
  };

  // ---- the draft ----

  const wasIn = (board: BoardFile, txs: readonly PendingTx[]): DraftWas => {
    let index = indexes.get(board);
    if (index === undefined) indexes.set(board, (index = indexBoard(board)));
    return draftWas(board, index, txs);
  };

  /** The draft of `txs` and the words being typed, or null when they are too many or too big for the store. */
  const draftOf = (from: BoardFile, sha: string, txs: readonly PendingTx[], typed: DraftTyped | null): unknown => {
    if (txs.length > BOARD_DRAFT_TXS_MAX) return null;
    const value = encodeDraft(writer, sha, txs, wasIn(from, txs), typed);
    return utf8Length(JSON.stringify(value)) > BOARD_DRAFT_VALUE_BYTES_MAX ? null : value;
  };

  /** The words still in an open field, for the draft; null when there are none. */
  const typedNow = (): DraftTyped | null => {
    const words = options.typed?.() ?? null;
    // Checked here: one op that does not read back would cost the whole draft.
    const checked = words === null || words.ops.length === 0 ? null : parseOps(words.ops);
    if (words === null || checked === null || !checked.ok) return null;
    const tx: PendingTx = { id: 'typed', ops: checked.ops };
    return { tx, was: wasIn(words.on, [tx]) };
  };

  /** `changedOnly`: nothing is sent when the draft stored last says the same. */
  const writeDraft = (changedOnly = false): void => {
    if (draft === null || !draftLoaded) return;
    let value: unknown = null;
    let whole = true;
    if (base !== null && baseSha !== null) {
      // Placement can be a whole page of items: the user's own changes are kept without it before they are given up.
      const own = pending.filter((tx) => tx.system !== true);
      const placed = own.length < pending.length;
      const typed = typedNow();
      if (typed !== null) {
        value = draftOf(base, baseSha, pending, typed);
        if (value === null && placed) value = draftOf(base, baseSha, own, typed);
      }
      if (value === null && pending.length > 0) {
        value = draftOf(base, baseSha, pending, null);
        if (value === null && placed && own.length > 0) value = draftOf(base, baseSha, own, null);
        // Too big for the store: only the fact is kept, so a reload says so instead of bringing back half.
        if (value === null && own.length > 0) {
          value = encodeLostDraft(writer, baseSha, timers.now());
          whole = false;
        }
      }
    }
    if (changedOnly && (value === null ? null : JSON.stringify(value)) === draftText) return;
    // A draft taken in at open goes once its changes are saved, or are in this view's own draft.
    const release = whole ? adopted.splice(0) : [];
    if (value === null && !draftStored && release.length === 0) return;
    draftStored = value !== null;
    draftText = value === null ? null : JSON.stringify(value);
    draftChain = draftChain
      .then(async () => {
        if (value === null) await draft.delete(draftKey);
        else await draft.set(draftKey, value);
        // Only as it was read: a view that is still open may have written more to it since.
        for (const old of release) if (JSON.stringify(await draft.get(old.key)) === old.text) await draft.delete(old.key);
      })
      .catch(() => undefined);
  };

  /** Clears this view's own draft, only as this view last wrote it. */
  const clearOwnDraft = (): void => {
    if (draft === null || draftText === null) return;
    const text = draftText;
    draftChain = draftChain
      .then(async () => {
        if (JSON.stringify(await draft.get(draftKey)) === text) await draft.delete(draftKey);
      })
      .catch(() => undefined);
  };

  const readDrafts = async (): Promise<BoardDraft[]> => {
    if (draft === null) return [];
    const found: BoardDraft[] = [];
    let late = false;
    const read = async (): Promise<void> => {
      const prefix = boardDraftPrefix(slug, source.draftKind);
      // In a fixed order, so which of two drafts is merged first never depends on the store.
      const keys = (await draft.keys()).filter((key) => typeof key === 'string' && key.startsWith(prefix)).sort().slice(0, DRAFT_KEYS_LOOKED_AT);
      let taken = 0;
      for (const key of keys) {
        if (taken >= DRAFT_KEYS_MAX) break;
        const value = await draft.get(key);
        // Storage answered after the board gave up on it: what it holds is left for the next open.
        if (late) return;
        // Another build's draft (a newer one, or an older one) is not this build's to read or to clear.
        if (value === undefined || isOtherVersionDraft(value)) continue;
        taken += 1;
        // A draft is a file read back: checked like one, and one that is not a draft is only cleared away.
        const decoded = decodeDraft(value, () => `t${(txCount += 1)}`);
        if (decoded !== null) found.push(decoded);
        // A "too many to keep" marker written a moment ago may be of a view that is still open and about to save it
        // all: it is that view's to clear.
        const age = decoded !== null && decoded.txs === null ? timers.now() - decoded.at : Number.POSITIVE_INFINITY;
        if (key === draftKey) draftStored = true;
        else if (!(age >= 0 && age < DRAFT_MARKER_FRESH_MS)) adopted.push({ key, text: JSON.stringify(value) });
      }
    };
    try {
      // Storage that never answers must not keep the board from opening.
      await Promise.race([read(), new Promise<void>((resolve) => (draftTimer = timers.set(() => ((late = true), resolve()), DRAFT_READ_WAIT_MS)))]);
    } catch {
      return [];
    } finally {
      draftTimer = clearTimer(draftTimer);
    }
    if (late) {
      adopted = [];
      return [];
    }
    return found;
  };

  // ---- merging ----

  /** The pending transactions on top of `onto`, one by one, leaving out any that would break the board's rules. */
  const keepValid = (onto: BoardFile, txs: readonly PendingTx[]): { board: BoardFile; txs: PendingTx[]; left: number; reason: string | null } => {
    let at = onto;
    const kept: PendingTx[] = [];
    let left = 0;
    let reason: string | null = null;
    for (const tx of txs) {
      const next = applyOps(at, tx.ops).board;
      const check = next === at ? { ok: true as const } : checkBoard(next);
      if (check.ok) {
        at = next;
        kept.push(tx);
      } else {
        left += 1;
        reason ??= check.message;
      }
    }
    return { board: at, txs: kept, left, reason };
  };

  /** Rebases the queue onto `theirs` and answers a board that passes the file's rules, whatever the queue held. */
  const rebased = (from: BoardFile, theirs: BoardFile, txs: readonly PendingTx[]) => {
    const result = rebase(from, theirs, txs);
    const kept = result.txs.filter((tx) => tx.ops.length > 0);
    if (kept.length === 0 || checkBoard(result.board).ok) return { result, board: result.board, txs: kept, left: 0, reason: null as string | null };
    return { result, ...keepValid(theirs, kept) };
  };

  const leftOutNotice = (left: number, reason: string | null): void => {
    if (left === 0) return;
    const why = reason === null ? '' : `: ${stripEnd(reason)}`;
    info(left === 1 ? `One of your changes no longer fits ${words.afterChange}, so it was left out${why}.` : `${left} of your changes no longer fit ${words.afterChange}, so they were left out${why}.`, 'warning');
  };

  /**
   * After the service refused a save, and only then: takes what it meant out of the queue, so the rest can still be
   * saved. `answer` is what the service said; a change goes only when the source refuses it in those words. Each is
   * judged on the file plus the ones before it. Null when none is found; else the entities that changed on screen. The
   * user is told once, the steps of what went can't be undone any more, and the caller writes the draft.
   */
  const sift = (when: 'queued' | 'refused', answer: string): ReadonlySet<EntityKey> | null => {
    const { refuses } = source;
    if (refuses === undefined || base === null || current === null) return null;
    let at = base;
    let left = 0;
    let reason: string | null = null;
    const kept: PendingTx[] = [];
    for (const tx of pending) {
      const why = refuses(tx.ops, at, when);
      if (why !== null && answer.startsWith(stripEnd(why))) {
        // Our own step (a page made ready for a drawing) is not one of the user's changes.
        if (tx.system !== true) left += 1;
        reason ??= why;
        continue;
      }
      const next = applyOps(at, tx.ops);
      at = next.board;
      // What did nothing without the ones that went (a move of a drawing that is gone) must not come to life later.
      const skipped = new Set(reason === null ? [] : next.skipped.map((entry) => entry.index));
      const ops = skipped.size === 0 ? tx.ops : tx.ops.filter((_, index) => !skipped.has(index));
      if (ops.length > 0) kept.push(ops === tx.ops ? tx : { ...tx, ops });
    }
    if (reason === null) return null;
    const valid = keepValid(base, kept);
    const changed = diffEntities(diffBoards(current, valid.board));
    pending = valid.txs;
    current = valid.board;
    undoStack.prune(changed);
    leftOutNotice(left + valid.left, reason);
    return changed;
  };

  const afterQueueChange = (): void => {
    if (pending.length === 0) {
      firstUnsavedAt = null;
      saveDue = false;
      saveTimer = clearTimer(saveTimer);
      if (save.kind !== 'saved') setSave({ kind: 'saved' });
    }
    writeDraft();
  };

  /** A callback of the view's: one that throws must never stop the board from being read or saved. */
  const asked = <T>(ask: () => T, otherwise: T): T => {
    try {
      return ask();
    } catch (error) {
      console.error('Design Chamber: watching the agent build failed on this board', error);
      return otherwise;
    }
  };

  /** `merged` with the user's side of every clash put back as unsaved changes. What still does not fit stays a clash. */
  const withMine = (merged: ReturnType<typeof rebased>): ReturnType<typeof rebased> => {
    const { clashes } = merged.result;
    if (clashes.length === 0 || options.keepMine === undefined || !asked(options.keepMine, false)) return merged;
    let at = merged.board;
    const made: { clash: BoardClash; tx: PendingTx }[] = [];
    for (const clash of clashes) {
      const done = applyWithInverse(at, useMineOps([clash]));
      if (done.board === at) continue;
      const skipped = new Set(done.skipped.map((entry) => entry.index));
      made.push({ clash, tx: { id: `t${(txCount += 1)}`, ops: clash.useMine.filter((_, index) => !skipped.has(index)) } });
      at = done.board;
    }
    if (made.length === 0) return merged;
    const kept = checkBoard(at).ok ? { board: at, txs: made.map((entry) => entry.tx) } : keepValid(merged.board, made.map((entry) => entry.tx));
    const settled = new Set(made.filter((entry) => kept.txs.includes(entry.tx)).map((entry) => entry.clash));
    return { ...merged, board: kept.board, txs: [...merged.txs, ...kept.txs], result: { ...merged.result, clashes: clashes.filter((clash) => !settled.has(clash)) } };
  };

  const merge = (theirs: BoardFile, sha: string, quiet: boolean): ReadonlySet<EntityKey> => {
    // `base` and `current` are set whenever a board is open; this runs only then.
    const from = base as BoardFile;
    const before = current as BoardFile;
    const { result, board, txs, left, reason } = withMine(rebased(from, theirs, pending));
    base = theirs;
    baseSha = sha;
    pending = txs;
    current = board;
    if (pending.length > 0) saveDue = true;

    if (result.renamed.length > 0) {
      const renames = new Map(result.renamed.map((entry) => [entry.from, entry.to]));
      undoStack.rewrite((op) => renameOp(renames, op));
    }
    const diff = diffBoards(before, board);
    const changed = diffEntities(diff);
    // What changed for undo: the same, less the user's own items under their new names (the steps were just renamed to them).
    const foreign = new Set(changed);
    for (const { to } of result.renamed) for (const entity of changed) if (entity === itemKey(to) || entity === pageKey(to) || (entity.startsWith('topic:') && entity.endsWith(`/${to}`))) foreign.delete(entity);
    const had = undoStack.sizes().undo;
    const pruned = undoStack.prune(foreign);
    if (undoStack.sizes().undo < had) stepsLost = true;
    const clashes = result.clashes;
    leftOutNotice(left, reason);

    if (quiet) {
      if (clashes.length > 0) {
        const open = records.find((record): record is OtherRecord => record.kind === 'other');
        if (open === undefined) addNotice({ kind: 'other', id: nextNoticeId(), clashes: [...clashes], mine: before });
        else open.clashes = [...open.clashes.filter((old) => !clashes.some((clash) => clash.entity === old.entity)), ...clashes];
      }
    } else if (!isEmptyDiff(diff) || clashes.length > 0) {
      const summary = summarizeDiff(diff, before, board);
      const inverse = invertDiff(before, board);
      // Places dropped by an older copy of the file, with everything drawn as it was, are not a change to tell of.
      const still = unseenMoves(before, board, diff.items.changed);
      for (const ref of [...diff.topics.added, ...diff.topics.removed, ...diff.topics.changed]) still.delete(ref.map);
      const seen = summary.pages.map((entry) => ({ page: entry.page, ids: entry.ids.filter((id) => !still.has(id)) })).filter((entry) => entry.ids.length > 0);
      let record = records.find((entry): entry is AgentRecord => entry.kind === 'agent');
      if (record === undefined && (seen.length > 0 || summary.pageChanges > 0 || diff.board.length > 0 || clashes.length > 0)) {
        record = { kind: 'agent', id: nextNoticeId(), pages: new Map(), titles: new Map(), pageChanges: 0, inverse: [], clashes: [], mine: before, prunedUndo: false, undoGone: false, redo: [] };
        addNotice(record);
      }
      if (record !== undefined) {
        for (const entry of seen) {
          const set = record.pages.get(entry.page) ?? new Set<string>();
          for (const id of entry.ids) set.add(id);
          record.pages.set(entry.page, set);
          if (!record.titles.has(entry.page)) {
            const was = before.pages.find((page) => page.id === entry.page);
            if (was !== undefined) record.titles.set(entry.page, typeof was.title === 'string' ? was.title : '');
          }
        }
        record.pageChanges += summary.pageChanges;
        record.inverse = record.undoGone ? [] : [...inverse, ...record.inverse];
        if (record.inverse.length > BOARD_PATCH_OPS_MAX) {
          record.inverse = [];
          record.undoGone = true;
        }
        record.clashes = [...record.clashes.filter((old) => !clashes.some((clash) => clash.entity === old.entity)), ...clashes];
        record.prunedUndo = record.prunedUndo || pruned;
        // A new change after the agent's was taken back: the "undone" line is about the older one.
        dropNotices(isKind('agent-undone'));
      }
    }
    if (!quiet && !resetNext && options.onForeign !== undefined && !isEmptyDiff(diff)) {
      const own = new Set(result.renamed.map((entry) => entry.to));
      const others = <T extends { id: string }>(refs: readonly T[]): T[] => refs.filter((ref) => !own.has(ref.id));
      foreignChange = {
        before,
        after: board,
        diff: own.size === 0 ? diff : { ...diff, items: { ...diff.items, added: others(diff.items.added) }, topics: { ...diff.topics, added: others(diff.topics.added) }, pages: { ...diff.pages, added: diff.pages.added.filter((id) => !own.has(id)) } },
      };
    }
    resetNext = false;
    afterQueueChange();
    return changed;
  };

  /**
   * Unsaved changes from before a reload, on top of the file as it is now. A draft made on another file is merged
   * like any unsaved change: its base is the file now with what the draft touched put back to what it was. Drafts of
   * two views are merged in turn, each onto the file plus what the ones before it kept, so the same change held by
   * both lands once and two changes to the same text are a listed clash, not whichever came last.
   */
  const restoreDrafts = (file: BoardFile, sha: string, drafts: readonly BoardDraft[]): void => {
    const txs: PendingTx[] = [];
    const clashes: BoardClash[] = [];
    let at = file;
    let mine: BoardFile | null = null;
    let left = 0;
    let whole = true;
    let tooBig = false;
    // What was being typed goes last, as a change of its own: on top of that view's unsaved ones, and made on its item
    // as it was when the field opened, whatever the file held by then.
    const parts = drafts.flatMap((one) => {
      if (one.txs === null) {
        tooBig = true;
        return [];
      }
      const kept = one.txs.length === 0 ? [] : [{ txs: one.txs, from: one.base === sha ? file : rebuildBase(file, one.was) }];
      return one.typed === null ? kept : [...kept, { txs: [one.typed.tx], from: rebuildBase(file, one.typed.was) }];
    });
    for (const one of parts) {
      const { from } = one;
      const merged = rebased(from, at, one.txs);
      at = merged.board;
      txs.push(...merged.txs);
      left += merged.left;
      if (merged.result.dropped.some((drop) => drop.reason !== 'reflected' && drop.reason !== 'system')) whole = false;
      if (merged.result.clashes.length === 0) continue;
      clashes.push(...merged.result.clashes);
      // The user's own board as the draft left it, for the names in the list.
      mine ??= applyOps(from, one.txs.flatMap((tx) => tx.ops)).board;
    }
    pending = txs;
    current = at;
    if (pending.length > 0) {
      saveDue = true;
      firstUnsavedAt = timers.now();
      save = { kind: 'saving' };
    }
    if (clashes.length > 0) {
      const pages = new Map<string, Set<string>>();
      for (const clash of clashes) {
        const page = clash.page ?? '';
        pages.set(page, (pages.get(page) ?? new Set<string>()).add(clash.id));
      }
      // Whose change it was is not known after a reload; what is taken back here is taken back with Use mine.
      addNotice({ kind: 'agent', id: nextNoticeId(), pages, titles: new Map(), pageChanges: 0, inverse: [], clashes, mine: mine ?? file, prunedUndo: false, undoGone: true, redo: [] });
    }
    if (tooBig) info(words.draftTooBig, 'warning');
    if (left > 0 || !whole || clashes.length > 0) info(words.draftPartly, 'warning');
    else if (pending.length > 0) info(DRAFT_RESTORED, 'info');
  };

  // ---- reading ----

  const scheduleRead = (ms: number): void => {
    readTimer = clearTimer(readTimer);
    readWait = true;
    readTimer = timers.set(() => {
      readTimer = null;
      readWait = false;
      needRead = true;
      void pump();
    }, ms);
  };

  const showBroken = (reason: string, line: number | null): void => {
    if (base === null) {
      phase = 'invalid';
      message = `${words.cantRead}: ${stripEnd(reason)}.`;
      current = null;
    } else {
      fileState = 'broken';
    }
    setPlain({ kind: 'broken-file', id: 'broken-file', reason: stripEnd(reason), line, hasLastGood: base !== null, canRestore: lastGood !== null });
  };

  const takeRead = async (read: BoardRead): Promise<ReadonlySet<EntityKey> | null> => {
    if (read.state !== 'ok' && read.state !== 'invalid') {
      if (base === null) {
        phase = read.state;
        message = read.message;
        current = null;
        dropNotices(isKind('broken-file'));
      } else {
        // The file was a board a moment ago: the last good one stays on show, read only, with the reason.
        showBroken(read.state === 'missing' ? 'the file is gone' : read.state === 'link' ? 'the file is now a link' : words.grewTooLarge, null);
      }
      return null;
    }
    if (read.state === 'invalid') {
      const quietFor = lastEventAt + BOARD_WRITING_GRACE_MS - timers.now();
      if (quietFor > 0) {
        // The agent may be half way through writing it: nothing changes on screen until the folder has been quiet.
        graceTimer = clearTimer(graceTimer);
        graceTimer = timers.set(() => {
          graceTimer = null;
          needRead = true;
          void pump();
        }, quietFor);
        return new Set();
      }
      lastGood = read.lastGood;
      showBroken(read.problem.message, read.problem.line);
      return null;
    }
    dropNotices(isKind('broken-file'));
    lastGood = null;
    const wasBroken = fileState === 'broken';
    fileState = read.readOnly ? 'newer' : 'ok';
    if (read.readOnly) setPlain({ kind: 'newer-schema', id: 'newer-schema' });
    else dropNotices(isKind('newer-schema'));

    if (base === null) {
      base = read.board;
      baseSha = read.sha;
      current = read.board;
      // A board this build can't change keeps its draft as it is, for a build that can.
      if (!draftLoaded && !read.readOnly) {
        // Still `loading` while the drafts are read, so nothing can be changed under them.
        const drafts = await readDrafts();
        draftLoaded = true;
        if (disposed) return null;
        if (pending.length === 0) restoreDrafts(read.board, read.sha, drafts);
        writeDraft();
      }
      phase = 'ready';
      message = null;
      return null;
    }
    if (pending.length > 0) saveDue = true;
    const quiet = quietNext || quietShas.includes(read.sha);
    // Whatever the quiet event was about has been read now, changed or not.
    quietNext = false;
    if (read.sha === baseSha) {
      resetNext = false;
      return wasBroken ? null : new Set();
    }
    return merge(read.board, read.sha, quiet);
  };

  const doRead = async (): Promise<void> => {
    needRead = false;
    let read: BoardRead;
    try {
      read = await source.read(service, slug);
    } catch (error) {
      if (disposed) return;
      const failure = toServiceError(error);
      if (base === null) {
        phase = 'failed';
        message = failure.message;
      } else if (pending.length > 0 && save.kind !== 'failed') {
        // Nothing can be saved until the file has been read: say so, so nobody waits on a save that is not coming.
        readFailed = true;
        setSave({ kind: 'failed', reason: failure.message });
      }
      // No answer: tried again on a timer. A refusal (the board is gone, say) waits for a change or for `retry`.
      if (failure.status === null || failure.code === 'bad-response' || failure.code === 'internal') {
        needRead = true;
        scheduleRead(netWait);
        netWait = Math.min(NET_WAIT_MAX_MS, netWait * 2);
      }
      emit();
      return;
    }
    if (disposed) return;
    netWait = NET_WAIT_MIN_MS;
    if (readFailed) {
      readFailed = false;
      if (save.kind === 'failed' && pending.length > 0) setSave({ kind: 'saving' });
    }
    const changed = await takeRead(read);
    const foreign = foreignChange;
    foreignChange = null;
    if (disposed) return;
    if (foreign !== null) asked(() => options.onForeign?.(foreign), undefined);
    emit(changed);
  };

  // ---- saving ----

  const armSave = (): void => {
    if (pending.length === 0) return;
    const now = timers.now();
    firstUnsavedAt ??= now;
    const due = Math.min(lastCommitAt + BOARD_SAVE_DEBOUNCE_MS, firstUnsavedAt + BOARD_SAVE_MAX_WAIT_MS);
    saveTimer = clearTimer(saveTimer);
    saveTimer = timers.set(() => {
      saveTimer = null;
      saveDue = true;
      void pump();
    }, Math.max(0, due - now));
  };

  const holdSave = (ms: number | null): void => {
    saveWait = true;
    saveWaitTimer = clearTimer(saveWaitTimer);
    if (ms === null) return;
    saveWaitTimer = timers.set(() => {
      saveWaitTimer = null;
      saveWait = false;
      void pump();
    }, ms);
  };

  const releaseSave = (): void => {
    saveWaitTimer = clearTimer(saveWaitTimer);
    saveWait = false;
  };

  const canSave = (): boolean => editable() && pending.length > 0 && saveDue && !saveWait && !needRead && baseSha !== null;

  /**
   * The front of the queue that one save may hold: whole transactions, up to `BOARD_PATCH_OPS_MAX` ops. One
   * transaction always fits, because `commit` and the draft take no more ops than that in one (`parseOps`).
   */
  const takeBatch = (): { ops: BoardOp[]; txs: Set<string> } => {
    const ops: BoardOp[] = [];
    const txs = new Set<string>();
    for (const tx of pending) {
      if (txs.size > 0 && ops.length + tx.ops.length > BOARD_PATCH_OPS_MAX) break;
      ops.push(...tx.ops);
      txs.add(tx.id);
    }
    return { ops, txs };
  };

  const saved = (sent: Flight, sha: string): void => {
    flight = null;
    seq += 1;
    sentUnder = null;
    staleRuns = 0;
    busyRuns = 0;
    refusedRuns = 0;
    netWait = NET_WAIT_MIN_MS;
    if (sent.request.base === baseSha && base !== null) {
      base = applyOps(base, sent.request.ops).board;
      baseSha = sha;
      pending = pending.filter((tx) => !sent.txs.has(tx.id));
      // The service applied the same ops to the same file, so its bytes are ours. If they are not, read them.
      if (sha256Hex(serializeBoard(base)) !== sha) needRead = true;
    } else {
      // The file moved on while the answer was out: the read sorts out what of the queue is in it already.
      needRead = true;
    }
    saveDue = false;
    if (pending.length > 0) {
      firstUnsavedAt = timers.now();
      setSave({ kind: 'saving' });
      armSave();
    }
    afterQueueChange();
    emit();
  };

  const failSave = (failure: ServiceError, sent: Flight, resend: boolean): void => {
    // No answer, or one that can't be read: the save may have been made. It is sent again as it was.
    const unknown = failure.status === null || failure.code === 'bad-response' || failure.code === 'internal';
    if (unknown) {
      flight = sent;
      setSave({ kind: 'failed', reason: failure.message });
      holdSave(netWait);
      netWait = Math.min(NET_WAIT_MAX_MS, netWait * 2);
      emit();
      return;
    }
    // The service answered with a refusal: this save was not made.
    flight = null;
    netWait = NET_WAIT_MIN_MS;
    if (failure.code === 'stale') {
      staleRuns += 1;
      needRead = true;
      if (staleRuns >= BOARD_REBASE_ATTEMPTS) {
        staleRuns = 0;
        setSave({ kind: 'waiting' });
        holdSave(BOARD_STALE_WAIT_MS);
        emit();
      }
      return;
    }
    // The save sent again after a lost answer was refused for another reason (its upload is gone, say): build it anew.
    if (resend) return;
    if (failure.code === 'conflict') {
      busyRuns += 1;
      if (busyRuns <= BOARD_BUSY_RETRIES) {
        holdSave(BUSY_WAIT_MS * 2 ** (busyRuns - 1));
        return;
      }
      busyRuns = 0;
      // A board a newer build saved answers this too: the read shows it read only.
      needRead = true;
    } else if (failure.code === 'bad-request') {
      // The number was used for other changes, or the service does not take these ops: move to a fresh number once.
      seq += 1;
      sentUnder = null;
      refusedRuns += 1;
      if (refusedRuns < 2) {
        needRead = true;
        return;
      }
      refusedRuns = 0;
    } else if (failure.code === 'invalid') {
      // One change the source no longer takes must not hold up the others: it goes, and the rest is sent.
      const gone = sift('queued', failure.message) ?? sift('refused', failure.message);
      if (gone !== null) {
        afterQueueChange();
        emit(gone);
        return;
      }
    }
    setSave({ kind: 'failed', reason: failure.message });
    holdSave(null);
    emit();
  };

  /** The next save from the front of the queue, under the number its changes may use. The caller checked `baseSha`. */
  const nextSave = async (): Promise<Flight> => {
    const batch = takeBatch();
    const body = JSON.stringify(batch.ops);
    // The number was used for a save that was refused. The same changes may go out under it again; other changes
    // (the rebase altered them, or more were made) and any upload, which is a new one each time, take the next.
    if (sentUnder !== null && (sentUnder !== body || body.length > BOARD_PATCH_INLINE_CHARS_MAX)) seq += 1;
    sentUnder = body;
    return { request: await preparePatch(service, { base: baseSha as string, writer, seq, ops: batch.ops }), txs: batch.txs };
  };

  const doSave = async (): Promise<void> => {
    sending = true;
    try {
      await saveOnce();
    } finally {
      sending = false;
    }
  };

  const saveOnce = async (): Promise<void> => {
    const resend = flight !== null;
    let sent = flight;
    if (sent === null) {
      try {
        // `canSave` checked `baseSha`.
        sent = await nextSave();
      } catch (error) {
        if (disposed) return;
        // The upload of a long save failed: nothing was sent as a save, so there is nothing to send again.
        const failure = toServiceError(error);
        setSave({ kind: 'failed', reason: failure.message });
        holdSave(failure.status === null ? netWait : null);
        emit();
        return;
      }
      if (disposed) return;
    }
    if (save.kind !== 'saving' && save.kind !== 'waiting') {
      setSave({ kind: 'saving' });
      emit();
    }
    let sha: string;
    try {
      sha = await source.send(service, slug, sent.request);
    } catch (error) {
      if (disposed) return;
      failSave(toServiceError(error), sent, resend);
      return;
    }
    if (disposed) return;
    saved(sent, sha);
  };

  /**
   * The board closes with changes not saved: one save goes out now, as the save loop would have sent it (a save whose
   * answer was lost goes again as it was), with no retry, timer or word to the view. The draft stays the backup: it is
   * cleared only when this save landed and held every change, so one that fails or is never answered loses nothing,
   * and one that landed unanswered is found in the file by the next open (`rebase`'s landed prefix), not added twice.
   */
  const closingSave = async (): Promise<void> => {
    const sent = flight ?? (await nextSave());
    await source.send(service, slug, sent.request);
    if (pending.every((tx) => sent.txs.has(tx.id))) clearOwnDraft();
  };

  async function pump(): Promise<void> {
    if (running || disposed) return;
    running = true;
    try {
      for (;;) {
        if (disposed) return;
        if (flight !== null) {
          // A save whose answer was lost goes first, as it was: nothing is read or merged until it is answered.
          if (saveWait) return;
          await doSave();
        } else if (needRead && !readWait) await doRead();
        else if (canSave()) await doSave();
        else return;
      }
    } finally {
      running = false;
    }
  }

  // ---- changes from the user ----

  const commit = (ops: BoardOp[], record: { label: string; join?: boolean } | null, system: boolean): (ApplyOutcome & { inverse?: BoardOp[]; refused?: true }) => {
    if (current === null || phase !== 'ready') return { ok: false, message: message ?? words.notOpen };
    const reason = readOnlyReason();
    if (reason !== null) return { ok: false, message: reason };
    const checked = parseOps(ops);
    if (!checked.ok) return { ok: false, message: checked.message };
    const refusal = source.refuses?.(checked.ops, current, 'new') ?? null;
    if (refusal !== null) return { ok: false, message: refusal, refused: true };
    // Worked out on the page as it is before the edit, which is what the user sees.
    const placing = system ? [] : placementFor(current, checked.ops);
    const placed = applyOps(current, placing);
    const result = applyWithInverse(placed.board, checked.ops);
    if (result.board === placed.board) return { ok: true, changed: false };
    const check = checkBoard(result.board);
    if (!check.ok) return { ok: false, message: `That change can't be made: ${stripEnd(check.message)}.` };
    // Only the ops that did something: one skipped here (its id taken, its target gone) did nothing on screen, and
    // must not come to life when the change is merged onto another board, rebuilt from a draft or redone.
    const skippedAt = new Set(result.skipped.map((entry) => entry.index));
    const done = skippedAt.size === 0 ? checked.ops : checked.ops.filter((_, index) => !skippedAt.has(index));
    if (placed.board !== current) pending.push({ id: `t${(txCount += 1)}`, ops: placing, system: true });
    const tx: PendingTx = { id: `t${(txCount += 1)}`, ops: done };
    if (system) tx.system = true;
    pending.push(tx);
    current = result.board;
    if (record !== null) undoStack[record.join === true ? 'join' : 'push']({ label: record.label, forward: done, inverse: result.inverse, touched: touchedBy(done, result.inverse) });
    lastCommitAt = timers.now();
    if (save.kind === 'saved') setSave({ kind: 'saving' });
    // A save that was refused is tried again with this change: what the source takes may be known better by now.
    if (source.refuses !== undefined && save.kind === 'failed' && saveWaitTimer === null) releaseSave();
    armSave();
    writeDraft();
    emit(new Set([...placed.effects, ...result.effects].map((effect) => effect.entity)));
    return { ok: true, changed: true, inverse: result.inverse };
  };

  const step = (take: () => UndoEntry | null, which: 'undo' | 'redo'): boolean => {
    if (!editable()) return false;
    for (;;) {
      const entry = take();
      if (entry === null) {
        emit();
        return false;
      }
      const ops = which === 'undo' ? entry.inverse : entry.forward;
      const done = commit(ops, null, false);
      // A step that is not allowed any more stops here: the one before it is not what the user asked to take back.
      if (!done.ok && done.refused === true) {
        undoStack.prune(entry.touched);
        info(`That step can't be ${which === 'undo' ? 'undone' : 'redone'}: ${stripEnd(done.message)}.`, 'warning');
        emit();
        return false;
      }
      // A step that can no longer change anything (its items are gone) is dropped and the one before it is tried.
      if (!done.ok || !done.changed || done.inverse === undefined) continue;
      const back = { label: entry.label, forward: which === 'undo' ? done.inverse : ops, inverse: which === 'undo' ? ops : done.inverse, touched: touchedBy(ops, done.inverse) };
      if (which === 'undo') undoStack.pushRedo(back);
      else undoStack.pushUndone(back);
      emit();
      return true;
    }
  };

  const plain = (outcome: ApplyOutcome): ApplyOutcome => (outcome.ok ? { ok: true, changed: outcome.changed } : { ok: false, message: outcome.message });

  const clashRecord = (noticeId: string): AgentRecord | OtherRecord | null => {
    const record = records.find((entry) => recordId(entry) === noticeId);
    return record === undefined || record.kind === 'plain' ? null : record;
  };

  const useClashes = (noticeId: string, pick: (clash: BoardClash) => boolean, label: string): ApplyOutcome => {
    const record = clashRecord(noticeId);
    if (record === null) return { ok: true, changed: false };
    const chosen = record.clashes.filter(pick);
    if (chosen.length === 0) return { ok: true, changed: false };
    // A change listed as not applied (a nesting limit, a loop) may still not fit. Tried here on the board as the ones
    // before it leave it: one that changes nothing stays listed, for when the board has room for it.
    const stuck: BoardClash[] = [];
    let trial = current;
    for (const clash of chosen) {
      if (trial === null) break;
      const tried = applyWithInverse(trial, clash.useMine);
      if (clash.kind === 'failed' && clash.useMine.length > 0 && tried.board === trial) stuck.push(clash);
      else trial = tried.board;
    }
    const taken = chosen.filter((clash) => !stuck.includes(clash));
    if (taken.length === 0) return { ok: false, message: words.useMineBlocked };
    const outcome = commit(useMineOps(taken), { label }, false);
    if (!outcome.ok) return outcome;
    record.clashes = record.clashes.filter((clash) => !taken.includes(clash));
    if (record.kind === 'other' && record.clashes.length === 0) dropNotices((entry) => entry === record);
    emit();
    return plain(outcome);
  };

  // ---- the feed ----

  const onChanges = (batch: { reset: boolean; events: readonly ChangeEvent[] }): void => {
    if (disposed) return;
    let foreign = batch.reset;
    if (batch.reset) resetNext = true;
    let rules = false;
    for (const event of batch.events) {
      if (event.slug === slug && event.files !== undefined && source.rulesFrom?.some((file) => event.files?.includes(file)) === true) rules = true;
      if (event.slug !== slug || event.kind !== 'files') continue;
      if (event.files !== undefined && !event.files.includes(source.file)) continue;
      // Our own save coming back: the answer to the save already told us everything.
      if (event.writer === writer) continue;
      if (typeof event.sha === 'string' && event.sha === baseSha) continue;
      if (event.origin === 'user' || event.files === undefined) {
        // Another view of this user, or a version restored (the service's `files` event with no file list): merged
        // without the agent's notice.
        if (typeof event.sha === 'string') {
          quietShas.push(event.sha);
          if (quietShas.length > QUIET_SHAS_MAX) quietShas.shift();
        } else quietNext = true;
      }
      lastEventAt = timers.now();
      foreign = true;
    }
    // A little later, when the view has read that file too.
    if (rules && save.kind === 'failed' && saveWait && saveWaitTimer === null) holdSave(RULES_WAIT_MS);
    if (!foreign) return;
    needRead = true;
    // A save that was waiting for the file to settle, or failed, gets its next try now. One whose answer was lost is
    // sent again first (`pump`), and the file is read after it.
    if (save.kind === 'waiting' || save.kind === 'failed') releaseSave();
    void pump();
  };

  const unsubscribe = options.changes?.(onChanges) ?? null;
  void pump();

  return {
    slug,
    writer,
    state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    apply: (ops, label, applyOptions) => plain(commit(ops, applyOptions?.system === true ? null : { label, join: applyOptions?.join === true }, applyOptions?.system === true)),
    undo: () => step(() => undoStack.takeUndo(), 'undo'),
    redo: () => step(() => undoStack.takeRedo(), 'redo'),
    lastStep: () => {
      const entry = editable() ? undoStack.peekUndo() : null;
      return entry === null ? null : { label: entry.label, ops: entry.forward, order: entry.order };
    },
    steps: () => ({ made: undoStack.made(), lost: stepsLost }),
    stepPage: (which) => {
      const entry = !editable() ? null : which === 'undo' ? undoStack.peekUndo() : undoStack.peekRedo();
      return entry === null || current === null ? null : pageOfOps(current, [...entry.forward, ...entry.inverse]);
    },
    useMine: (noticeId, itemId) => useClashes(noticeId, (clash) => itemId === null || clash.id === itemId, 'Use mine'),
    putBack: (noticeId) => useClashes(noticeId, (clash) => clash.kind === 'removed' || clash.kind === 'page-removed', 'Put back'),
    undoAgentChange: (noticeId, itemIds) => {
      const record = records.find((entry): entry is AgentRecord => entry.kind === 'agent' && entry.id === noticeId);
      if (record === undefined) return { ok: true, changed: false };
      const scope = itemIds === undefined ? null : new Set(itemIds);
      const ops = scope === null ? record.inverse : opsAbout(record.inverse, scope);
      if (ops.length === 0) return { ok: true, changed: false };
      const count = agentPlace(record).count;
      const outcome = commit(ops, { label: 'Undo the agent’s change' }, false);
      if (!outcome.ok) return outcome;
      const used = new Set(ops);
      record.inverse = record.inverse.filter((op) => !used.has(op));
      // What this undo took away, to bring back with Redo: the newest undo's ops go first.
      if (outcome.inverse !== undefined) record.redo = [...outcome.inverse, ...record.redo];
      if (scope !== null) for (const set of record.pages.values()) for (const id of scope) set.delete(id);
      // What is left may be only places nobody can see (`unseenMoves`): then all there was to tell of is undone.
      const told = record.pageChanges > 0 || [...record.pages.values()].some((set) => set.size > 0) || record.inverse.some((op) => op.op === 'board-set');
      if (record.inverse.length === 0 || !told) {
        dropNotices((entry) => entry === record);
        addNotice({ kind: 'plain', notice: { kind: 'agent-undone', id: record.id, count: scope === null ? count : scope.size }, redo: record.redo });
      }
      emit();
      return plain(outcome);
    },
    redoAgentChange: (noticeId) => {
      const record = records.find((entry): entry is PlainRecord => entry.kind === 'plain' && entry.notice.kind === 'agent-undone' && entry.notice.id === noticeId);
      if (record === undefined || record.redo === undefined || record.redo.length === 0) return { ok: true, changed: false };
      const outcome = commit(record.redo, { label: 'Redo the agent’s change' }, false);
      if (!outcome.ok) return outcome;
      dropNotices((entry) => entry === record);
      emit();
      return plain(outcome);
    },
    noticeChange: (noticeId) => {
      const record = records.find((entry): entry is AgentRecord => entry.kind === 'agent' && entry.id === noticeId);
      if (record === undefined) return null;
      const place = agentPlace(record);
      return place.pageId === '' || place.gone !== null ? null : { pageId: place.pageId, ids: place.ids };
    },
    dismissNotice: (noticeId) => {
      const before = records.length;
      dropNotices((record) => recordId(record) === noticeId);
      if (records.length !== before) emit();
    },
    retry: () => {
      if (disposed) return;
      readTimer = clearTimer(readTimer);
      readWait = false;
      releaseSave();
      staleRuns = 0;
      busyRuns = 0;
      refusedRuns = 0;
      needRead = true;
      if (pending.length > 0) {
        saveDue = true;
        if (save.kind !== 'saving') setSave({ kind: 'saving' });
        emit();
      }
      void pump();
    },
    flush: () => {
      if (disposed) return Promise.resolve(false);
      if (pending.length === 0) return Promise.resolve(true);
      // Nothing can be saved while the file is broken or from a newer build: the changes wait, and the caller is told.
      if (!editable()) return Promise.resolve(false);
      saveDue = true;
      releaseSave();
      // A read that is waiting to be tried again is tried now: if it fails, the caller hears so at once.
      if (readWait) {
        readTimer = clearTimer(readTimer);
        readWait = false;
      }
      const done = new Promise<boolean>((resolve) => waiters.push(() => resolve(!disposed && pending.length === 0)));
      void pump();
      return done;
    },
    keepTyped: () => {
      if (!disposed) writeDraft(true);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      saveTimer = clearTimer(saveTimer);
      saveWaitTimer = clearTimer(saveWaitTimer);
      readTimer = clearTimer(readTimer);
      graceTimer = clearTimer(graceTimer);
      draftTimer = clearTimer(draftTimer);
      // Not while a save is on its way: its answer decides, and the draft keeps what came after it.
      if (!sending && editable() && baseSha !== null && (flight !== null || pending.length > 0)) void closingSave().catch(() => undefined);
      unsubscribe?.();
      listeners.clear();
      for (const done of waiters.splice(0)) done();
    },
  };
};
