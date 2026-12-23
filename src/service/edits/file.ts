// `.chamber/edits.json`: the hand-edit ledger and the undo records (Phase 2 technical design
// §2.1, §7.1, AD-5, AD-7). Service-owned, never versioned, exported, sent or mirrored.
//
//   { "v": 1, "seq": 18, "ledger": [HandEdit…], "dropped": 0, "undo": [UndoRecord…] }
//
// Everything read back is untrusted (anything that can write the design folder can write this
// file): `parseEditsFile` keeps only entries whose every field validates, so the ledger can never
// carry free text into a prompt and an undo record can only name this design's editable files and
// its own trash entries. A file that is too large, not JSON or a link reads as empty; the next
// write replaces it (a link is never written through).
//
// One writer per design: `update` runs on a per-slug promise chain and re-reads the file inside
// it, so no caller ever writes a copy it read earlier (the pipeline's append, undo's removal, the
// expiry prune, the hand-edits clear). Lock order is the versions chain, then this queue; the
// clear route takes only the queue. The queue itself is `queue-file.ts` (shared with a design
// system's ledger, Phase 2.5 §5.3).

import { isDesignStylesheetRel } from '../../shared/css-edit.ts';
import { isMediaAssetRel } from '../../shared/media-sniff.ts';
import { checkPatch, LAYOUT_FILE, patchOf, type PatchOp } from '../../shared/layout-json.ts';
import {
  BOARD_FILE_BYTES_MAX,
  BOARDS_MAX,
  COMMENT_ID_PATTERN,
  COMMENTS_MAX,
  DRAWINGS_FILE,
  EDIT_ID_PATTERN,
  EDITS_FILE_MAX_BYTES,
  HAND_EDIT_QUOTE_MAX,
  HAND_EDITS_LEDGER_MAX,
  SCREEN_ID_PATTERN,
  SCREENS_MAX,
  SHA256_PATTERN,
  SLUG_PATTERN,
  SOURCE_TEXT_MAX,
  TEXT_EDIT_MAX,
  TWEAKS_MAX,
  USER_EDIT_COALESCE_MS,
  USER_UNDO_KEEP,
  USER_UNDO_TTL_MS,
} from '../../shared/limits.ts';
import type { DirectionLetter, HandEdit, IsoDate, JsonValue } from '../../shared/types.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import type { Logger } from '../context.ts';
import { ApiError } from '../http.ts';
import type { HandEditBody } from './op-module.ts';
import { createQueueFile, type QueueFileStore } from './queue-file.ts';
import { isOwnTrashPlace } from './trash.ts';

// ---- shapes ----

/** One recorded reverse step, applied newest first on undo, each guarded by a hash or a stamp. */
export type UndoStep =
  /** `start` and `inserted` are UTF-16 offsets in the decoded text; `removed` is the raw source text the edit replaced. */
  | { kind: 'splice'; file: string; start: number; inserted: number; removed: string; afterSha: string; beforeSha: string }
  /**
   * Several splices in one file, one write (op `replace-text`, WP-C6): each run is where the edit's text now sits
   * (`start`, `inserted`, in the text the edit left, ascending, never overlapping) and the raw text it replaced
   * (`removed`). Undo puts them all back in one write, only while the file hashes to `afterSha`, and checks the result
   * hashes to `beforeSha`. Only the replaced text is kept, never the file around it.
   */
  | { kind: 'splices'; file: string; runs: SpliceRun[]; afterSha: string; beforeSha: string }
  /**
   * `before` is the raw `screens` value; `afterStamp` the screen-list stamp the edit left. `viewports`
   * (op `size`, AD-C7): the raw `viewports` value before (null: the key was absent) and the hash of the
   * value the edit wrote (`viewportsShaOf`); undo puts `before` back only while that hash still holds.
   */
  | { kind: 'screens'; before: JsonValue[]; afterStamp: string; viewports?: { before: JsonValue[] | null; afterSha: string } }
  /** The forward move (`from` → `to`); undo moves `to` back to `from` while it still hashes to `sha`. */
  | { kind: 'move'; from: string; to: string; sha: string }
  /** A file the edit created; undo moves it to the trash (never a hard delete) while it still hashes to `sha`. */
  | { kind: 'create'; file: string; sha: string }
  /**
   * A media file op `media` added under `assets/` (WP-C5b, AD-H6): undo leaves it where it is (the person's file; the
   * tag the same undo puts back no longer names it). Kept so the record says what the edit made.
   */
  | { kind: 'asset'; file: string; sha: string }
  | { kind: 'comments'; moves: { id: string; from: string; to: string }[] }
  /**
   * A layout.json patch (Phase 4 AD-C3): `inverse` puts back the previous value of every path the edit
   * touched; `wrote` is what the edit left at each of them, the per-path guard. Never whole-file bytes,
   * so an undo still works after the agent rewrote design.json or the user moved another board.
   */
  | { kind: 'layout'; inverse: PatchOp[]; wrote: PatchOp[] };

export type SpliceRun = { start: number; inserted: number; removed: string };

export type UndoRecord = {
  id: string;
  at: IsoDate;
  /** The notice title, e.g. "Text updated in Home"; the ledger quotes it as "Undid: …". */
  label: string;
  /** The ledger entry this edit added, or null when it added none. */
  ledgerSeq: number | null;
  /** In the order they were applied. */
  steps: UndoStep[];
};

export type EditsFile = {
  v: 1;
  /** Last ledger seq handed out: monotonic per design, survives clears. */
  seq: number;
  /** Oldest first, ≤ `HAND_EDITS_LEDGER_MAX`. */
  ledger: HandEdit[];
  /** Entries dropped off the front of the ledger since the last clear. */
  dropped: number;
  /** Newest last, ≤ `USER_UNDO_KEEP`, each ≤ `USER_UNDO_TTL_MS` old. */
  undo: UndoRecord[];
};

export const EDITS_FILE_SEGMENTS: readonly string[] = ['.chamber', 'edits.json'];

export const emptyEditsFile = (): EditsFile => ({ v: 1, seq: 0, ledger: [], dropped: 0, undo: [] });

/** Characters of the raw text one splice may put back (entity-heavy text, §2.1). */
export const UNDO_REMOVED_MAX = TEXT_EDIT_MAX * 8;
/**
 * Steps one undo record may hold: a wall delete moves every screen on the wall (up to `SCREENS_MAX`)
 * to the trash, plus the list and layout.json steps (Phase 4 WP-C3).
 */
export const UNDO_STEPS_MAX = SCREENS_MAX + 8;
/** Runs one `splices` step may hold: one per place a Replace all may change (`FIND_MATCHES_MAX`). */
export const UNDO_RUNS_MAX = 10_000;
/** Characters of an undo record's label. */
export const UNDO_LABEL_MAX = 200;

// ---- validation (pure) ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown, max: number = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const isSha = (value: unknown): value is string => typeof value === 'string' && SHA256_PATTERN.test(value);
const isIso = (value: unknown): value is IsoDate => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

/** A quoted title, label, name or text: one line, clipped to `HAND_EDIT_QUOTE_MAX`. */
const quote = (value: unknown): string | null => (typeof value === 'string' ? clip(oneLine(value), HAND_EDIT_QUOTE_MAX) : null);

const SCREEN_FILE = /^screens\/([a-z0-9][a-z0-9-]{0,40})\.html$/;

/** The screen id of `screens/<id>.html`, or null. */
export const screenIdOfFile = (rel: string): string | null => {
  const id = SCREEN_FILE.exec(rel)?.[1];
  return id !== undefined && SCREEN_ID_PATTERN.test(id) ? id : null;
};

/** The design-relative files a hand edit may ever write (07-7): never assets, DESIGN.md, `.chamber`, `.versions`. */
export const isEditableRel = (rel: string): boolean => rel === 'index.html' || rel === 'tokens.css' || screenIdOfFile(rel) !== null;

/** Phase 4: layout.json, written only by op `layout` (and its undo); never a text, splice or move place. */
export const isLayoutRel = (rel: string): boolean => rel === LAYOUT_FILE;

/** A canvas's drawings.json: written here only by op `replace-text` (and its undo); every other change is a drawings save. */
export const isDrawingsRel = (rel: string): boolean => rel === DRAWINGS_FILE;

/** A ledger entry's `file`: an editable file or design.json (screen-list edits). */
const isLedgerFile = (value: unknown): value is string => typeof value === 'string' && (value === 'design.json' || isEditableRel(value));

const isLetter = (value: unknown): value is DirectionLetter => value === 'A' || value === 'B' || value === 'C' || value === 'D';

/**
 * One ledger entry, validated and normalised (quotes one-lined and clipped), or null. The
 * pipeline runs its own new entries through this too, so a module bug cannot store free text.
 */
export const parseHandEdit = (value: unknown): HandEdit | null => {
  if (!isObj(value)) return null;
  const { seq, at, editId } = value;
  if (!isCount(seq) || seq < 1 || !isIso(at) || typeof editId !== 'string' || !EDIT_ID_PATTERN.test(editId)) return null;
  const base = { seq, at, editId };
  switch (value.kind) {
    case 'text': {
      const before = quote(value.before);
      const after = quote(value.after);
      const screen = value.screen === null ? null : quote(value.screen);
      if (!isLedgerFile(value.file) || before === null || after === null || (value.screen !== null && screen === null)) return null;
      return { ...base, kind: 'text', file: value.file, screen, before, after };
    }
    case 'tweaks': {
      if (!Array.isArray(value.changes) || value.changes.length === 0 || value.changes.length > TWEAKS_MAX) return null;
      const changes: { label: string; before: string; after: string }[] = [];
      for (const change of value.changes) {
        if (!isObj(change)) return null;
        const label = quote(change.label);
        const before = quote(change.before);
        const after = quote(change.after);
        if (label === null || before === null || after === null) return null;
        changes.push({ label, before, after });
      }
      return { ...base, kind: 'tweaks', changes };
    }
    case 'reorder': {
      const moved = quote(value.moved);
      const above = value.above === null ? null : quote(value.above);
      if (moved === null || (value.above !== null && above === null)) return null;
      return { ...base, kind: 'reorder', moved, above };
    }
    case 'reorder-many': {
      if (!Array.isArray(value.order) || value.order.length === 0 || value.order.length > SCREENS_MAX) return null;
      const order: string[] = [];
      for (const title of value.order) {
        const one = quote(title);
        if (one === null) return null;
        order.push(one);
      }
      return { ...base, kind: 'reorder-many', order };
    }
    case 'duplicate': {
      const screen = quote(value.screen);
      const copy = quote(value.copy);
      if (screen === null || copy === null || !isLedgerFile(value.file)) return null;
      return { ...base, kind: 'duplicate', screen, copy, file: value.file };
    }
    case 'trash': {
      const screen = quote(value.screen);
      if (screen === null || !isLedgerFile(value.file)) return null;
      return { ...base, kind: 'trash', screen, file: value.file };
    }
    case 'keep': {
      const screen = quote(value.screen);
      const name = value.name === null ? null : quote(value.name);
      if (screen === null || !(value.letter === null || isLetter(value.letter)) || (value.name !== null && name === null)) return null;
      return { ...base, kind: 'keep', screen, letter: value.letter, name };
    }
    case 'undo': {
      const of = quote(value.of);
      return of === null ? null : { ...base, kind: 'undo', of };
    }
    // Phase 4 AD-C3. A layout change with nothing moved, resized or tidied (a lock, a guide, the
    // thumbnail) tells the agent nothing, so it adds no entry.
    case 'layout': {
      const wall = quote(value.wall);
      const { moved, resized, tidied } = value;
      if (wall === null || !isCount(moved, BOARDS_MAX) || !isCount(resized, BOARDS_MAX) || typeof tidied !== 'boolean') return null;
      if (moved === 0 && resized === 0 && !tidied) return null;
      return { ...base, kind: 'layout', wall, moved, resized, tidied };
    }
    case 'note': {
      const text = quote(value.text);
      const wall = quote(value.wall);
      const { action, noteKind } = value;
      if (text === null || wall === null || !(action === 'add' || action === 'edit' || action === 'delete')) return null;
      if (!(noteKind === 'note' || noteKind === 'sticky' || noteKind === 'section' || noteKind === 'arrow' || noteKind === 'link')) return null;
      return { ...base, kind: 'note', action, noteKind, text, wall };
    }
    // Phase 4 WP-C5a (AD-H2, AD-H5): one entry per style or element edit; every field a short quote.
    case 'style': {
      const screen = value.screen === null ? null : quote(value.screen);
      const element = quote(value.element);
      const property = quote(value.property);
      const before = quote(value.before);
      const after = quote(value.after);
      if ((value.screen !== null && screen === null) || element === null || property === null || before === null || after === null) return null;
      if (!isCount(value.count, BOARDS_MAX) || value.count < 1) return null;
      return { ...base, kind: 'style', screen, element, property, before, after, count: value.count };
    }
    case 'element': {
      const screen = value.screen === null ? null : quote(value.screen);
      const element = quote(value.element);
      const { action } = value;
      if ((value.screen !== null && screen === null) || element === null) return null;
      if (!(action === 'move' || action === 'resize' || action === 'group' || action === 'ungroup' || action === 'delete' || action === 'lock' || action === 'unlock')) return null;
      return { ...base, kind: 'element', screen, element, action };
    }
    // Phase 4 WP-C5b (AD-H6): a Replace names the new file under assets/.
    case 'media': {
      const screen = value.screen === null ? null : quote(value.screen);
      const element = quote(value.element);
      if ((value.screen !== null && screen === null) || element === null || typeof value.file !== 'string' || !isMediaAssetRel(value.file)) return null;
      return { ...base, kind: 'media', screen, element, file: value.file };
    }
    // Phase 4 WP-C6 (AD-H7): a destination set or removed; Replace all as one line with its counts.
    case 'goto': {
      const screen = value.screen === null ? null : quote(value.screen);
      const element = quote(value.element);
      const target = value.target === null ? null : quote(value.target);
      if ((value.screen !== null && screen === null) || element === null || (value.target !== null && target === null)) return null;
      return { ...base, kind: 'goto', screen, element, target };
    }
    case 'replace-text': {
      const find = quote(value.find);
      const replace = quote(value.replace);
      if (find === null || find === '' || replace === null || !isCount(value.count) || value.count < 1 || !isCount(value.screens, SCREENS_MAX)) return null;
      const { drawings } = value;
      if (drawings !== undefined && (!isCount(drawings, value.count) || drawings < 1)) return null;
      return { ...base, kind: 'replace-text', find, replace, count: value.count, screens: value.screens, ...(drawings === undefined ? {} : { drawings }) };
    }
    // Phase 4 WP-C3 (AD-C4): one entry per wall action. A move of no screens (how a wall reorder,
    // which tells the agent nothing, reports itself) adds no entry.
    case 'wall': {
      const name = quote(value.name);
      const { action, count } = value;
      if (name === null || !isCount(count, SCREENS_MAX)) return null;
      if (!(action === 'add' || action === 'rename' || action === 'duplicate' || action === 'delete' || action === 'move')) return null;
      if (action === 'move' && count === 0) return null;
      return { ...base, kind: 'wall', action, name, count };
    }
    // Phase 4 WP-C4 (AD-C7): one entry per size action; the label is the size's name or its new dimensions.
    case 'size': {
      const screen = quote(value.screen);
      const label = quote(value.label);
      const { action } = value;
      if (screen === null || label === null || !(action === 'add' || action === 'change' || action === 'save-width' || action === 'rename' || action === 'remove')) return null;
      if (action !== 'rename') return { ...base, kind: 'size', screen, action, label };
      const from = quote(value.from);
      return from === null ? null : { ...base, kind: 'size', screen, action, label, from };
    }
    default:
      return null;
  }
};

/** A stored layout patch as tuples, checked again (paths closed, values plain JSON), or null. */
const storedPatch = (value: unknown): PatchOp[] | null => {
  try {
    // Lenient: an inverse may put back a value the tolerant read ignored (it was there before the edit).
    return patchOf(checkPatch(value, false));
  } catch {
    return null;
  }
};

/** A step place: a design-relative editable file, or (only where `trash` is true) this design's own trash entry. */
const isPlace = (value: unknown, slug: string, trash: boolean): value is string =>
  typeof value === 'string' && (isEditableRel(value) || (trash && isOwnTrashPlace(value, slug)));

/** A splice's file: an editable file, or a design stylesheet a shared rule edit wrote (WP-C5b, T7). */
const isSplicePlace = (value: unknown, slug: string): value is string => isPlace(value, slug, false) || (typeof value === 'string' && isDesignStylesheetRel(value));

/** One undo step, or null. Paths are checked again with `resolvePlainTarget` when the undo runs. */
export const parseUndoStep = (value: unknown, slug: string): UndoStep | null => {
  if (!isObj(value)) return null;
  switch (value.kind) {
    case 'splice': {
      const { file, start, inserted, removed, afterSha, beforeSha } = value;
      if (!isSplicePlace(file, slug) || !isCount(start, SOURCE_TEXT_MAX) || !isCount(inserted, SOURCE_TEXT_MAX)) return null;
      if (typeof removed !== 'string' || removed.length > UNDO_REMOVED_MAX || !isSha(afterSha) || !isSha(beforeSha)) return null;
      return { kind: 'splice', file, start, inserted, removed, afterSha, beforeSha };
    }
    case 'splices': {
      const { file, runs, afterSha, beforeSha } = value;
      // Only what a Replace writes: the page's entry, a screen file or a canvas's drawings, never tokens.css or a stylesheet.
      if (typeof file !== 'string' || !(file === 'index.html' || screenIdOfFile(file) !== null || isDrawingsRel(file)) || !isSha(afterSha) || !isSha(beforeSha)) return null;
      const longest = isDrawingsRel(file) ? BOARD_FILE_BYTES_MAX : SOURCE_TEXT_MAX;
      if (!Array.isArray(runs) || runs.length === 0 || runs.length > UNDO_RUNS_MAX) return null;
      const parsed: SpliceRun[] = [];
      let end = 0;
      for (const run of runs) {
        if (!isObj(run)) return null;
        const { start, inserted, removed } = run;
        if (!isCount(start, longest) || !isCount(inserted, longest) || typeof removed !== 'string' || removed.length > UNDO_REMOVED_MAX) return null;
        // Ascending and apart: undo rebuilds the file from the front, so every offset must follow the one before.
        if (start < end) return null;
        end = start + inserted;
        parsed.push({ start, inserted, removed });
      }
      return { kind: 'splices', file, runs: parsed, afterSha, beforeSha };
    }
    case 'screens': {
      // Parsed from JSON, so every element is a JsonValue already.
      if (!Array.isArray(value.before) || !isSha(value.afterStamp)) return null;
      if (value.viewports === undefined) return { kind: 'screens', before: value.before as JsonValue[], afterStamp: value.afterStamp };
      const sizes = value.viewports;
      if (!isObj(sizes) || !(sizes.before === null || Array.isArray(sizes.before)) || !isSha(sizes.afterSha)) return null;
      return { kind: 'screens', before: value.before as JsonValue[], afterStamp: value.afterStamp, viewports: { before: sizes.before as JsonValue[] | null, afterSha: sizes.afterSha } };
    }
    case 'move': {
      const { from, to, sha } = value;
      if (!isPlace(from, slug, false) || !isPlace(to, slug, true) || from === to || !isSha(sha)) return null;
      return { kind: 'move', from, to, sha };
    }
    case 'create': {
      const { file, sha } = value;
      if (typeof file !== 'string' || screenIdOfFile(file) === null || !isSha(sha)) return null;
      return { kind: 'create', file, sha };
    }
    case 'asset': {
      const { file, sha } = value;
      if (typeof file !== 'string' || !isMediaAssetRel(file) || !isSha(sha)) return null;
      return { kind: 'asset', file, sha };
    }
    case 'comments': {
      if (!Array.isArray(value.moves) || value.moves.length > COMMENTS_MAX) return null;
      const moves: { id: string; from: string; to: string }[] = [];
      for (const move of value.moves) {
        if (!isObj(move)) return null;
        const { id, from, to } = move;
        if (typeof id !== 'string' || !COMMENT_ID_PATTERN.test(id)) return null;
        if (typeof from !== 'string' || !SCREEN_ID_PATTERN.test(from) || typeof to !== 'string' || !SCREEN_ID_PATTERN.test(to)) return null;
        moves.push({ id, from, to });
      }
      return { kind: 'comments', moves };
    }
    case 'layout': {
      const inverse = storedPatch(value.inverse);
      const wrote = storedPatch(value.wrote);
      if (inverse === null || wrote === null) return null;
      return { kind: 'layout', inverse, wrote };
    }
    default:
      return null;
  }
};

export const parseUndoRecord = (value: unknown, slug: string): UndoRecord | null => {
  if (!isObj(value)) return null;
  const { id, at, label, ledgerSeq, steps } = value;
  if (typeof id !== 'string' || !EDIT_ID_PATTERN.test(id) || !isIso(at) || typeof label !== 'string') return null;
  if (!(ledgerSeq === null || (isCount(ledgerSeq) && ledgerSeq >= 1))) return null;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > UNDO_STEPS_MAX) return null;
  const parsed: UndoStep[] = [];
  for (const step of steps) {
    const one = parseUndoStep(step, slug);
    if (one === null) return null; // a record with one bad step cannot be undone exactly: drop it whole
    parsed.push(one);
  }
  return { id, at, label: clip(oneLine(label), UNDO_LABEL_MAX), ledgerSeq, steps: parsed };
};

/** The file as far as it validates; `damaged` counts what was dropped (logged, never the content). */
export const parseEditsFile = (value: unknown, slug: string): { file: EditsFile; damaged: number } => {
  if (!SLUG_PATTERN.test(slug) || !isObj(value) || value.v !== 1) return { file: emptyEditsFile(), damaged: 1 };
  let damaged = 0;
  const ledger: HandEdit[] = [];
  for (const entry of Array.isArray(value.ledger) ? value.ledger : []) {
    const one = parseHandEdit(entry);
    if (one === null || (ledger.length > 0 && one.seq <= (ledger.at(-1)?.seq ?? 0))) damaged += 1;
    else ledger.push(one);
  }
  const undo: UndoRecord[] = [];
  const ids = new Set<string>();
  for (const entry of Array.isArray(value.undo) ? value.undo : []) {
    const one = parseUndoRecord(entry, slug);
    if (one === null || ids.has(one.id)) damaged += 1;
    else {
      ids.add(one.id);
      undo.push(one);
    }
  }
  const lastSeq = ledger.at(-1)?.seq ?? 0;
  // `seq` never goes back below an entry it handed out, whatever the file says.
  const seq = isCount(value.seq) ? Math.max(value.seq, lastSeq) : lastSeq;
  const dropped = isCount(value.dropped) ? value.dropped : 0;
  if (!Array.isArray(value.ledger) || !Array.isArray(value.undo) || !isCount(value.seq) || !isCount(value.dropped)) damaged += 1;
  return { file: { v: 1, seq, ledger: ledger.slice(-HAND_EDITS_LEDGER_MAX), dropped, undo }, damaged };
};

// ---- updates (pure) ----

/** The ledger file of any folder: a design's (`EditsFile`) or a design system's (Phase 2.5 §5.3), which differ in their undo records. */
export type LedgerFile<R extends { id: string; at: IsoDate }> = { v: 1; seq: number; ledger: HandEdit[]; dropped: number; undo: R[] };

const ageOk = (record: { at: IsoDate }, nowMs: number): boolean => {
  const at = Date.parse(record.at);
  return nowMs - at <= USER_UNDO_TTL_MS && at - nowMs <= USER_UNDO_TTL_MS;
};

/** Undo records past `USER_UNDO_TTL_MS` (or from a far future clock) dropped, then the newest `USER_UNDO_KEEP` kept. */
export const pruneUndo = <R extends { id: string; at: IsoDate }, F extends LedgerFile<R>>(file: F, nowMs: number): F => {
  const undo = file.undo.filter((record) => ageOk(record, nowMs)).slice(-USER_UNDO_KEEP);
  return undo.length === file.undo.length ? file : { ...file, undo };
};

/** The undo record with this id while it is still usable, or null. */
export const findUndo = <R extends { id: string; at: IsoDate }>(file: LedgerFile<R>, id: string, nowMs: number): R | null =>
  file.undo.find((record) => record.id === id && ageOk(record, nowMs)) ?? null;

/**
 * A ledger entry appended with the next seq; the oldest entries over the cap counted in `dropped`.
 * `parse` validates the entry (the design ledger's kinds by default); one that does not validate adds nothing.
 */
export const appendLedger = <F extends LedgerFile<{ id: string; at: IsoDate }>>(
  file: F,
  entry: Readonly<Obj> | null,
  parse: (value: unknown) => HandEdit | null = parseHandEdit,
): { file: F; seq: number | null } => {
  if (entry === null) return { file, seq: null };
  const seq = file.seq + 1;
  const hand = parse({ ...entry, seq });
  if (hand === null) return { file, seq: null };
  const ledger = [...file.ledger, hand];
  const over = Math.max(0, ledger.length - HAND_EDITS_LEDGER_MAX);
  return { file: { ...file, seq, ledger: ledger.slice(over), dropped: file.dropped + over }, seq };
};

export type NewEdit = { editId: string; at: IsoDate; label: string; body: HandEditBody; steps: UndoStep[] };

/**
 * One successful hand edit: its ledger entry (validated; a body that does not validate adds no
 * entry) and its undo record (when it has steps), then the prune by age and count.
 */
export const appendEdit = (file: EditsFile, edit: NewEdit, nowMs: number): EditsFile => {
  const { file: withLedger, seq } = appendLedger(mergeTarget(file, edit, nowMs), mergedBody(file, edit, nowMs));
  if (edit.steps.length === 0) return pruneUndo(withLedger, nowMs);
  const record: UndoRecord = { id: edit.editId, at: edit.at, label: clip(oneLine(edit.label), UNDO_LABEL_MAX), ledgerSeq: seq, steps: edit.steps };
  return pruneUndo({ ...withLedger, undo: [...withLedger.undo.filter((one) => one.id !== record.id), record] }, nowMs);
};

/**
 * Phase 4 AD-C3: one `layout` entry per wall per coalesce window. When the newest unsent entry is a
 * layout entry on the same wall from within `USER_EDIT_COALESCE_MS`, it is replaced by one entry with
 * the counts added up (a new seq, so a message that already quoted the old one is never contradicted).
 */
const mergeable = (file: EditsFile, edit: NewEdit, nowMs: number): Extract<HandEdit, { kind: 'layout' }> | null => {
  if (edit.body.kind !== 'layout') return null;
  const last = file.ledger.at(-1);
  if (last === undefined || last.kind !== 'layout' || last.wall !== quote(edit.body.wall)) return null;
  const age = nowMs - Date.parse(last.at);
  return age >= 0 && age <= USER_EDIT_COALESCE_MS ? last : null;
};

const mergeTarget = (file: EditsFile, edit: NewEdit, nowMs: number): EditsFile => {
  const last = mergeable(file, edit, nowMs);
  return last === null ? file : { ...file, ledger: file.ledger.slice(0, -1) };
};

const mergedBody = (file: EditsFile, edit: NewEdit, nowMs: number): Readonly<Obj> => {
  const last = mergeable(file, edit, nowMs);
  const own = { ...edit.body, at: edit.at, editId: edit.editId };
  if (last === null || edit.body.kind !== 'layout') return own;
  return {
    ...own,
    moved: Math.min(BOARDS_MAX, last.moved + edit.body.moved),
    resized: Math.min(BOARDS_MAX, last.resized + edit.body.resized),
    tidied: last.tidied || edit.body.tidied,
  };
};

/**
 * After an undo: the record is gone; its ledger entry is removed while it is still unsent, else
 * an `undo` entry is appended so the agent hears about it (§7.1).
 */
export const applyUndone = (file: EditsFile, record: UndoRecord, at: IsoDate, nowMs: number): EditsFile => {
  const undo = file.undo.filter((one) => one.id !== record.id);
  // A layout entry may hold several edits merged (`mergedBody`), so it is never removed for one of them.
  const unsent = record.ledgerSeq !== null && file.ledger.some((entry) => entry.seq === record.ledgerSeq && entry.kind !== 'layout');
  if (unsent) return pruneUndo({ ...file, undo, ledger: file.ledger.filter((entry) => entry.seq !== record.ledgerSeq) }, nowMs);
  const { file: withLedger } = appendLedger({ ...file, undo }, { kind: 'undo', of: record.label, at, editId: record.id });
  return pruneUndo(withLedger, nowMs);
};

/** `upTo` must be a positive integer the ledger has handed out (≤ `seq`). */
export const CLEAR_RANGE_MESSAGE = 'That hand-edit position is not one Design Chamber handed out.';

/**
 * Remove ledger entries with `seq ≤ upTo` (idempotent). The dropped count goes too once the
 * oldest kept entry is cleared, since every message that carried it also carried that count.
 */
export const clearLedger = <F extends LedgerFile<{ id: string; at: IsoDate }>>(file: F, upTo: number): F => {
  if (!Number.isSafeInteger(upTo) || upTo < 1 || upTo > file.seq) throw new ApiError('bad-request', CLEAR_RANGE_MESSAGE);
  const first = file.ledger[0];
  const ledger = file.ledger.filter((entry) => entry.seq > upTo);
  const dropped = first === undefined || first.seq <= upTo ? 0 : file.dropped;
  if (ledger.length === file.ledger.length && dropped === file.dropped) return file;
  return { ...file, ledger, dropped };
};

/** The file text as written: oldest undo records dropped until it fits `maxBytes` (so it always reads back). */
export const serializeEditsFile = <F extends LedgerFile<{ id: string; at: IsoDate }>>(file: F, maxBytes: number = EDITS_FILE_MAX_BYTES): { text: string; file: F } => {
  let current = file;
  for (;;) {
    const text = `${JSON.stringify(current, null, 2)}\n`;
    if (Buffer.byteLength(text, 'utf8') <= maxBytes || current.undo.length === 0) return { text, file: current };
    current = { ...current, undo: current.undo.slice(1) };
  }
};

// ---- the queue (the per-key file queue of `queue-file.ts`) ----

export type EditsFileStore = QueueFileStore<EditsFile>;

export type EditsFileDeps = { log: Logger };

export const createEditsFile = (deps: EditsFileDeps): EditsFileStore =>
  createQueueFile<EditsFile>({
    log: deps.log,
    segments: EDITS_FILE_SEGMENTS,
    maxBytes: EDITS_FILE_MAX_BYTES,
    empty: emptyEditsFile,
    parse: parseEditsFile,
    serialize: serializeEditsFile,
    goneMessage: 'That design is no longer in your Designs folder.',
    logPrefix: 'edits',
    keyField: 'slug',
  });
