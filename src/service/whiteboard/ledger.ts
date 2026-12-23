// A whiteboard's hand-change ledger (documentation/specs/phase-4-whiteboard-technical.md AD-20): the `board` entries
// of `<board>/.chamber/edits.json`, the same file and layout a design's ledger uses
// (`{ "v": 1, "seq": n, "ledger": [...], "dropped": n, "undo": [] }`), behind the same per-key file queue.
//
// A board's ledger holds `board` entries only. Everything read back is untrusted (anything that can write the folder
// can write the file): `parseBoardHandEdit` keeps an entry only when every field validates, ids by the board id
// pattern, quotes one-lined and clipped, lists under their caps. So nothing in the folder can put free text into the
// next message; the entry is rendered at prompt time by src/shared/agent/board-prompts.ts.
//
// The merge rule: a patch's entry for a board page joins the newest ledger entry when that one is for the same page,
// so a session of edits is one entry, not thirty. The joined entry takes a NEW seq: a message built before the join
// clears up to the old seq, and the later changes must survive that clear.

import { mergeBoardHandEdit } from '../../shared/board/diff.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import {
  BOARD_ID_PATTERN,
  BOARD_PAGES_MAX,
  EDIT_ID_PATTERN,
  EDITS_FILE_MAX_BYTES,
  HAND_EDIT_ADDED_MAX,
  HAND_EDIT_DELETED_MAX,
  HAND_EDIT_QUOTE_MAX,
  HAND_EDIT_TEXT_MAX,
  HAND_EDITS_LEDGER_MAX,
  REFERENCE_NAME_MAX,
} from '../../shared/limits.ts';
import type { BoardHandEdit, HandEdit, IsoDate } from '../../shared/types.ts';
import type { Logger } from '../context.ts';
import { clearLedger, EDITS_FILE_SEGMENTS, serializeEditsFile, type LedgerFile } from '../edits/file.ts';
import { createQueueFile, type QueueFileStore } from '../edits/queue-file.ts';

/** A board's ledger file: no undo records (a board's undo lives in the editor, AD-10). */
export type BoardLedgerFile = LedgerFile<never>;
export type BoardLedgerEntry = Extract<HandEdit, { kind: 'board' }>;
export type BoardLedgerStore = QueueFileStore<BoardLedgerFile>;

export const emptyBoardLedger = (): BoardLedgerFile => ({ v: 1, seq: 0, ledger: [], dropped: 0, undo: [] });

/** An item type as an agent may have written it: a short word, never free text. */
const TYPE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** Counts are what one board can hold many times over; anything larger is not ours. */
const COUNT_MAX = 1_000_000;

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown, max: number = COUNT_MAX): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const isId = (value: unknown): value is string => typeof value === 'string' && BOARD_ID_PATTERN.test(value);
const isIso = (value: unknown): value is IsoDate => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const quote = (value: unknown): string | null => (typeof value === 'string' ? clip(oneLine(value), HAND_EDIT_QUOTE_MAX) : null);

/** A capped list whose every entry validates, or null. */
const listOf = <T>(value: unknown, max: number, one: (entry: unknown) => T | null): T[] | null => {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: T[] = [];
  for (const entry of value) {
    const parsed = one(entry);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
};

/** The `board` fields of an entry, validated and normalised, or null. */
export const parseBoardEdit = (value: unknown): BoardHandEdit | null => {
  if (!isObj(value) || value.kind !== 'board') return null;
  const pageTitle = quote(value.pageTitle);
  if (!isId(value.page) || pageTitle === null) return null;
  const added = listOf(value.added, HAND_EDIT_ADDED_MAX, (entry) => {
    if (!isObj(entry)) return null;
    const text = quote(entry.text);
    return isId(entry.id) && typeof entry.type === 'string' && TYPE_PATTERN.test(entry.type) && text !== null ? { id: entry.id, type: entry.type, text } : null;
  });
  const text = listOf(value.text, HAND_EDIT_TEXT_MAX, (entry) => {
    if (!isObj(entry)) return null;
    const before = quote(entry.before);
    const after = quote(entry.after);
    return isId(entry.id) && before !== null && after !== null ? { id: entry.id, before, after } : null;
  });
  const deleted = listOf(value.deleted, HAND_EDIT_DELETED_MAX, (entry) => {
    if (!isObj(entry)) return null;
    const words = quote(entry.text);
    return isId(entry.id) && words !== null ? { id: entry.id, text: words } : null;
  });
  if (added === null || text === null || deleted === null) return null;
  const { addedMore, moved, resized, restyled, textMore, deletedMore, pages } = value;
  if (!isCount(addedMore) || !isCount(moved) || !isCount(resized) || !isCount(restyled) || !isCount(textMore) || !isCount(deletedMore) || !isObj(pages)) return null;
  const pagesAdded = listOf(pages.added, BOARD_PAGES_MAX, quote);
  const pagesDeleted = listOf(pages.deleted, BOARD_PAGES_MAX, quote);
  const renamed = listOf(pages.renamed, BOARD_PAGES_MAX, (entry): [string, string] | null => {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const from = quote(entry[0]);
    const to = quote(entry[1]);
    return from === null || to === null ? null : [from, to];
  });
  if (pagesAdded === null || pagesDeleted === null || renamed === null) return null;
  const imported = value.imported === null ? null : typeof value.imported === 'string' ? clip(oneLine(value.imported), REFERENCE_NAME_MAX) : undefined;
  if (imported === undefined) return null;
  return { kind: 'board', page: value.page, pageTitle, added, addedMore, moved, resized, restyled, text, textMore, deleted, deletedMore, pages: { added: pagesAdded, renamed, deleted: pagesDeleted }, imported };
};

/** One ledger entry of a board, or null: the base fields every entry carries, then the `board` fields. */
export const parseBoardHandEdit = (value: unknown): BoardLedgerEntry | null => {
  if (!isObj(value)) return null;
  const { seq, at, editId } = value;
  if (!isCount(seq, Number.MAX_SAFE_INTEGER) || seq < 1 || !isIso(at) || typeof editId !== 'string' || !EDIT_ID_PATTERN.test(editId)) return null;
  const edit = parseBoardEdit(value);
  return edit === null ? null : { seq, at, editId, ...edit };
};

/** The file as far as it validates; `damaged` counts what was dropped. Undo records are never kept for a board. */
export const parseBoardLedger = (value: unknown): { file: BoardLedgerFile; damaged: number } => {
  if (!isObj(value) || value.v !== 1) return { file: emptyBoardLedger(), damaged: 1 };
  let damaged = 0;
  const ledger: BoardLedgerEntry[] = [];
  for (const entry of Array.isArray(value.ledger) ? value.ledger : []) {
    const one = parseBoardHandEdit(entry);
    if (one === null || one.seq <= (ledger.at(-1)?.seq ?? 0)) damaged += 1;
    else ledger.push(one);
  }
  const lastSeq = ledger.at(-1)?.seq ?? 0;
  const seq = isCount(value.seq, Number.MAX_SAFE_INTEGER) ? Math.max(value.seq, lastSeq) : lastSeq;
  const dropped = isCount(value.dropped) ? value.dropped : 0;
  if (!Array.isArray(value.ledger) || !isCount(value.seq, Number.MAX_SAFE_INTEGER) || !isCount(value.dropped)) damaged += 1;
  return { file: { v: 1, seq, ledger: ledger.slice(-HAND_EDITS_LEDGER_MAX), dropped, undo: [] }, damaged };
};

/**
 * One patch's entries (one per board page that changed, in page order) added to the ledger. An entry for the page of
 * the newest ledger entry joins it under a new seq (see the header); any other entry is appended. An entry that does
 * not validate adds nothing. The oldest entries over the cap are counted in `dropped`.
 */
export const appendBoardEdits = (file: BoardLedgerFile, edits: readonly BoardHandEdit[], stamp: { at: IsoDate; editId: string }): BoardLedgerFile => {
  let current = file;
  for (const edit of edits) {
    const checked = parseBoardEdit(edit);
    if (checked === null) continue;
    const newest = current.ledger.at(-1);
    const joins = newest !== undefined && newest.kind === 'board' && newest.page === checked.page;
    // The join is validated again: a merge can only shrink lists under their caps, but nothing unchecked is stored.
    const body = joins ? (parseBoardEdit(mergeBoardHandEdit(newest, checked)) ?? checked) : checked;
    const seq = current.seq + 1;
    const ledger: HandEdit[] = [...(joins ? current.ledger.slice(0, -1) : current.ledger), { seq, at: stamp.at, editId: stamp.editId, ...body }];
    const over = Math.max(0, ledger.length - HAND_EDITS_LEDGER_MAX);
    current = { ...current, seq, ledger: ledger.slice(over), dropped: current.dropped + over };
  }
  return current;
};

/** Remove entries with `seq ≤ upTo` after a message carried them (the design ledger's rule, unchanged). */
export const clearBoardLedger = (file: BoardLedgerFile, upTo: number): BoardLedgerFile => clearLedger(file, upTo);

/**
 * `segments` and `goneMessage` default to a whiteboard's. A canvas's drawings keep theirs in a file of their own
 * (src/service/drawings/store.ts): the canvas's `edits.json` holds its undo records and other hand edits, which this
 * parser would drop.
 */
export const createBoardLedger = (deps: { log: Logger; segments?: readonly string[]; goneMessage?: string }): BoardLedgerStore =>
  createQueueFile<BoardLedgerFile>({
    log: deps.log,
    segments: deps.segments ?? EDITS_FILE_SEGMENTS,
    maxBytes: EDITS_FILE_MAX_BYTES,
    empty: emptyBoardLedger,
    parse: (value) => parseBoardLedger(value),
    serialize: (file) => serializeEditsFile(file),
    goneMessage: deps.goneMessage ?? 'That whiteboard is no longer in your Designs folder.',
    logPrefix: 'board-ledger',
    keyField: 'slug',
  });
