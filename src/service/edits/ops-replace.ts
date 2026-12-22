// Op `replace-text` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H7, threat T5; WP-C6): Replace
// all, over the screens the page searched (this wall or all walls: the page sends the files of the scope it chose)
// and the notes and stickies it found matches in.
//
// Plans only, like every op, inside the design's versions chain:
//   - each file must be the page's entry or a listed screen of this canvas, read through the one plain-target
//     check (a link is refused, a file past `SOURCE_TEXT_MAX` is refused before it is read whole) and its sha256
//     must be the `base` the page searched; a different one is the stale sentence;
//   - `planReplace` (find-text.ts) replaces every match in a text node only, never in a script, style, attribute,
//     comment or textarea, writes the replacement as text and re-scans the result;
//   - a match in a locked part (layout.json `locks.elements`: the part or a part around it) is left as it is and
//     the notice says how many were;
//   - notes and stickies: the user's own (layout.json `notes`) get their new text, the agent's (design.json
//     `notes`) get it as a `noteEdits` text, as a hand edit of a note does; one layout.json patch, undone per path;
//   - a canvas's drawings (drawings.json, on the walls in `drawings`): `planDrawingsReplace` (find-drawings.ts) changes
//     only the found words' characters in the file as it stands, so the agent's own spacing and unknown keys stay; a
//     locked drawing is left as it is. It is one more file of this one edit, so screens and drawings are replaced
//     together or not at all, and one Undo puts both back;
//   - the places replaced, counted again here over every file and note, must equal `expectCount` (what the page
//     showed); any difference is the stale sentence and nothing is written.
// One write per file, in order, each a compare-and-swap; any failure rolls back the ones done (pipeline §2.9), so a
// Replace all is whole or nothing. One version, one Undo, one ledger line ("Replaced "Sign in" with "Log in" in 6
// places on 3 screens"). Each file's Undo is one `splices` step that keeps only the replaced text of each place
// (where its new text sits, and the old raw text), never the file around it. The whole undo record is measured as
// it will sit in `.chamber/edits.json` and must stay under `REPLACE_UNDO_BYTES_MAX` (half of that file's cap, so
// the earlier Undos keep their room); past it the Replace is refused before anything is written.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

import { clip, oneLine } from '../../shared/agent/context.ts';
import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { DRAWINGS_FILE } from '../../shared/drawings.ts';
import { planDrawingsReplace } from '../../shared/find-drawings.ts';
import { planNotesReplace } from '../../shared/find-notes.ts';
import { FIND_MATCHES_MAX, findTextProblem, planReplace, type FindOptions, type ReplaceSplice } from '../../shared/find-text.ts';
import { applyLayoutPatch, LAYOUT_FILE, LAYOUT_ID_PATTERN, LAYOUT_TOO_LARGE_MESSAGE, LayoutPatchError, patchOf, serializeLayout, utf8Length } from '../../shared/layout-json.ts';
import { BOARD_FILE_BYTES_MAX, BOARD_ID_PATTERN, BOARD_PAGES_MAX, BOARDS_MAX, EDITS_FILE_MAX_BYTES, HAND_EDIT_QUOTE_MAX, LAYOUT_JSON_MAX_BYTES, SCREENS_MAX, SHA256_PATTERN, SOURCE_TEXT_MAX } from '../../shared/limits.ts';
import { sourceFileReason } from '../../shared/source-edit.ts';
import { ApiError } from '../http.ts';
import { readLayoutFile } from '../layout-file.ts';
import { LINK_SENTENCE, resolvePlainTarget } from '../paths.ts';
import { boardTextOf, readBoardFile } from '../whiteboard/board-store.ts';
import { UNDO_REMOVED_MAX, UNDO_RUNS_MAX, UNDO_STEPS_MAX, screenIdOfFile, type SpliceRun } from './file.ts';
import type { OpModule, OpPlan, PlannedStep, RequestOf } from './op-module.ts';
import { BAD_CHARACTERS_MESSAGE, fileRefusal, TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';

/** The pipeline's `STALE_MESSAGES['replace-text']` (a test holds them equal; pipeline.ts imports this module). */
export const REPLACE_STALE_MESSAGE = 'A file changed since you searched. Search again; nothing was replaced.';
export const REPLACE_TOO_LONG_MESSAGE = "That's too long to find or replace here. Ask the agent instead.";
export const REPLACE_TOO_MANY_MESSAGE = `That's more than ${FIND_MATCHES_MAX.toLocaleString('en-US')} places. Replace on fewer screens, or ask the agent.`;
export const REPLACE_UNDO_TOO_LARGE_MESSAGE = "That's too much text to undo in one step. Replace in fewer screens at a time, or replace one place at a time.";
export const REPLACE_NOT_EXACT_MESSAGE = "Design Chamber couldn't replace this text exactly. Nothing was replaced. Ask the agent to make this change.";
export const REPLACE_FILE_TOO_LARGE_MESSAGE = 'Replacing would make a screen too large to edit here. Nothing was replaced.';
export const REPLACE_NOTE_TOO_LONG_MESSAGE = 'Replacing would make a note longer than it can be. Nothing was replaced.';
export const REPLACE_NOTE_EMPTY_MESSAGE = "Replacing would leave a note empty. Notes can't be empty, so nothing was replaced.";
/** Replace one place: the place is in a locked part (the page's own lock sentence, `LOCKED_PART_MESSAGE` in ops-goto.ts). */
export const REPLACE_LOCKED_MESSAGE = 'This part is locked. Unlock it to change it.';
export const REPLACE_PLACE_GONE_MESSAGE = "That place isn't there any more. Search again; nothing was replaced.";
export const REPLACE_NOTES_UNREADABLE_MESSAGE = "Your arrangement couldn't be read, so notes can't be changed here. Nothing was replaced.";

export const REPLACE_DRAWINGS_UNREADABLE_MESSAGE = "This canvas's drawings file can't be read. Nothing was replaced.";
export const REPLACE_DRAWINGS_NEWER_MESSAGE = 'These drawings were saved by a newer Design Chamber, so they are read only here. Nothing was replaced.';
export const REPLACE_DRAWINGS_TOO_LARGE_MESSAGE = 'Replacing would make the drawings file bigger than 5 MB, the most it can hold. Nothing was replaced.';
export const REPLACE_DRAWING_TOO_LONG_MESSAGE = "Replacing would make a drawing's words longer than they can be. Nothing was replaced.";
export const REPLACE_DRAWING_EMPTY_MESSAGE = 'Replacing would leave a drawn text with no words. Delete that text instead. Nothing was replaced.';
export const REPLACE_DRAWING_LOCKED_MESSAGE = 'This drawing is locked. Unlock it to change it.';

/** Bytes all the writes of one Replace all may hold (each file is written once). */
export const REPLACE_PLAN_BYTES_MAX = 128 * 1024 * 1024;
/**
 * Bytes one Replace's undo record may take in `.chamber/edits.json` (as written there): half the file's cap
 * (`EDITS_FILE_MAX_BYTES`), so the record always fits and the earlier Undos are not pushed out to make room.
 */
export const REPLACE_UNDO_BYTES_MAX = EDITS_FILE_MAX_BYTES / 2;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);
const plural = (count: number, one: string): string => `${count.toLocaleString('en-US')} ${one}${count === 1 ? '' : 's'}`;
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

const stale = (): ApiError => new ApiError('stale', REPLACE_STALE_MESSAGE);

// ---- request shape (pure; the pipeline's parseEditRequest calls it) ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};

const textOf = (value: unknown, kind: 'find' | 'replace'): string => {
  if (typeof value !== 'string') return bad();
  switch (findTextProblem(value, kind)) {
    case 'long':
      throw new ApiError('too-large', REPLACE_TOO_LONG_MESSAGE);
    case 'characters':
      throw new ApiError('bad-request', BAD_CHARACTERS_MESSAGE);
    case 'empty':
      return bad();
    case null:
      return value;
  }
};

/** Op `replace-text`'s request as a fresh, typed object, or 400 (413 for a query or replacement past `FIND_TEXT_MAX`). */
export const parseReplaceRequest = (body: Obj): RequestOf<'replace-text'> => {
  const keys = ['op', 'files', 'find', 'replace', 'matchCase', 'wholeWord', 'expectCount', 'notes'];
  const hasAt = Object.hasOwn(body, 'at');
  const hasDrawings = Object.hasOwn(body, 'drawings');
  if (Object.keys(body).length !== keys.length + (hasAt ? 1 : 0) + (hasDrawings ? 1 : 0) || !keys.every((key) => Object.hasOwn(body, key))) return bad();
  // Every screen, layout.json and drawings.json.
  if (!Array.isArray(body.files) || body.files.length > SCREENS_MAX + 2) return bad();
  const files = body.files.map((entry: unknown) => {
    if (!isObj(entry) || Object.keys(entry).length !== 2 || typeof entry.file !== 'string' || entry.file.length > 64) return bad();
    if (typeof entry.base !== 'string' || !SHA256_PATTERN.test(entry.base)) return bad();
    if (!(entry.file === ENTRY_FILE || entry.file === LAYOUT_FILE || entry.file === DRAWINGS_FILE || screenIdOfFile(entry.file) !== null)) return bad();
    return { file: entry.file, base: entry.base };
  });
  if (new Set(files.map((entry) => entry.file)).size !== files.length) return bad();
  if (!Array.isArray(body.notes) || body.notes.length > BOARDS_MAX) return bad();
  const notes = body.notes.map((id: unknown) => (typeof id === 'string' && LAYOUT_ID_PATTERN.test(id) ? id : bad()));
  if (new Set(notes).size !== notes.length) return bad();
  if (typeof body.matchCase !== 'boolean' || typeof body.wholeWord !== 'boolean') return bad();
  const { expectCount } = body;
  if (typeof expectCount !== 'number' || !Number.isSafeInteger(expectCount) || expectCount < 1) return bad();
  if (files.every((entry) => entry.file === LAYOUT_FILE) && notes.length === 0) return bad();
  const drawings = hasDrawings ? parseWalls(body.drawings) : undefined;
  if (hasDrawings !== files.some((entry) => entry.file === DRAWINGS_FILE)) return bad();
  const at = hasAt ? parseAt(body.at, files, notes, expectCount) : undefined;
  const request: RequestOf<'replace-text'> = { op: 'replace-text', files, find: textOf(body.find, 'find'), replace: textOf(body.replace, 'replace'), matchCase: body.matchCase, wholeWord: body.wholeWord, expectCount, notes };
  return { ...request, ...(at === undefined ? {} : { at }), ...(drawings === undefined ? {} : { drawings }) };
};

/** The walls whose drawings are replaced: at least one, each once. A wall id is only ever an id inside the file. */
const parseWalls = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > BOARD_PAGES_MAX) return bad();
  const walls = value.map((id: unknown) => (typeof id === 'string' && BOARD_ID_PATTERN.test(id) ? id : bad()));
  return new Set(walls).size === walls.length ? walls : bad();
};

/**
 * Replace one place: `at` names a screen file or drawings.json, as the request sends it (the only one), and a whole-number position below
 * `FIND_MATCHES_MAX`; no notes, and `expectCount` 1. Anything else is the unreadable edit.
 */
const parseAt = (value: unknown, files: readonly { file: string }[], notes: readonly string[], expectCount: number): { file: string; index: number } => {
  if (!isObj(value) || Object.keys(value).length !== 2 || typeof value.file !== 'string') return bad();
  const { index } = value;
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= FIND_MATCHES_MAX) return bad();
  if (files.length !== 1 || files[0]?.file !== value.file || value.file === LAYOUT_FILE || notes.length !== 0 || expectCount !== 1) return bad();
  return { file: value.file, index };
};

// ---- reading ----

/** A screen's text through the one plain-target check; past `SOURCE_TEXT_MAX` it is refused before it is read whole. */
const readScreen = async (dir: string, rel: string, base: string): Promise<string> => {
  let abs: string;
  try {
    abs = await resolvePlainTarget(dir, rel.split('/'));
  } catch (error) {
    if (error instanceof ApiError) throw fileRefusal('link');
    if (codeOf(error) === 'ENOENT') throw stale();
    throw error;
  }
  const missing = (error: unknown): never => {
    throw codeOf(error) === 'ENOENT' ? stale() : error;
  };
  // A UTF-16 code unit takes at most 3 UTF-8 bytes, so a file this large can't be within the character cap.
  if ((await stat(abs).catch(missing)).size > SOURCE_TEXT_MAX * 3) throw fileRefusal('file-too-large');
  const bytes = await readFile(abs).catch(missing);
  const text = bytes.toString('utf8');
  const reason = sourceFileReason({ link: false, charLength: text.length, utf8: Buffer.from(text, 'utf8').equals(bytes) });
  if (reason !== null) throw fileRefusal(reason);
  if (sha256(bytes) !== base) throw stale();
  return text;
};

/** drawings.json's text, read as its store reads it: bounded before a byte is parsed, never through a link. */
const readDrawings = async (dir: string, base: string): Promise<string> => {
  const read = await readBoardFile(dir, BOARD_FILE_BYTES_MAX, DRAWINGS_FILE);
  switch (read.kind) {
    case 'link':
      throw new ApiError('invalid', LINK_SENTENCE);
    case 'missing':
      throw stale();
    case 'too-large':
    case 'unreadable':
      throw new ApiError('invalid', REPLACE_DRAWINGS_UNREADABLE_MESSAGE);
    case 'ok': {
      if (read.sha !== base) throw stale();
      const text = boardTextOf(read.bytes);
      if (text === null) throw new ApiError('invalid', REPLACE_DRAWINGS_UNREADABLE_MESSAGE);
      return text;
    }
  }
};

// ---- one file's write ----

/**
 * The one write for a file and its reverse step: each place's new text position (`start` in the text the write
 * leaves, `inserted` its length) and the raw text it replaced, ascending. Undo puts them back in one write.
 */
export const fileStep = (rel: string, source: string, base: string, splices: readonly ReplaceSplice[], finalText: string): PlannedStep => {
  const runs: SpliceRun[] = [];
  let text = '';
  let at = 0;
  for (const splice of splices) {
    const removed = source.slice(splice.from, splice.to);
    // One place's raw text past what a stored run may hold (an entity-heavy match): too much to keep for Undo.
    if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', REPLACE_UNDO_TOO_LARGE_MESSAGE);
    text += source.slice(at, splice.from);
    runs.push({ start: text.length, inserted: splice.replacement.length, removed });
    text += splice.replacement;
    at = splice.to;
  }
  text += source.slice(at);
  // The splices must give exactly the planned text (re-scanned by `planReplace`).
  if (text !== finalText) throw new ApiError('invalid', REPLACE_NOT_EXACT_MESSAGE);
  const bytes = Buffer.from(text, 'utf8');
  return { kind: 'write', rel, expectSha: base, bytes, undo: { kind: 'splices', file: rel, runs, afterSha: sha256(bytes), beforeSha: base } };
};

/** What the reverse steps take in `.chamber/edits.json`, written as that file is (two-space indent, at a record's depth). */
export const undoBytesOf = (steps: readonly PlannedStep[]): number => {
  const undo = steps.flatMap((step) => ('undo' in step && typeof step.undo === 'object' ? [step.undo] : []));
  return Buffer.byteLength(JSON.stringify({ undo: [{ steps: undo }] }, null, 2), 'utf8');
};

// ---- the op ----

export const replaceTextOp: OpModule<RequestOf<'replace-text'>> = {
  async plan(input): Promise<OpPlan> {
    const { request, record, dir } = input;
    const { design } = record;
    const options: FindOptions = { matchCase: request.matchCase, wholeWord: request.wholeWord };
    const layoutEntry = request.files.find((entry) => entry.file === LAYOUT_FILE);
    const drawingsEntry = request.files.find((entry) => entry.file === DRAWINGS_FILE);
    const screenFiles = request.files.filter((entry) => entry !== layoutEntry && entry !== drawingsEntry);
    for (const entry of screenFiles) {
      const listed = design.kind === 'page' ? entry.file === ENTRY_FILE : design.screens.some((screen) => screenFileOf(screen.id) === entry.file);
      if (!listed) return bad();
    }
    if (design.kind === 'page' && (layoutEntry !== undefined || drawingsEntry !== undefined || request.notes.length > 0)) return bad();

    // layout.json: the locks, and the notes' text.
    const layout = design.kind === 'canvas' ? await readLayoutFile(dir) : ({ kind: 'absent' } as const);
    if (layoutEntry !== undefined && (layout.kind !== 'read' || layout.sha !== layoutEntry.base)) throw stale();
    const parsed = layout.kind === 'read' && layout.parsed.state === 'ok' ? layout.parsed : null;
    const locksOf = (rel: string): string[] => {
      const id = screenIdOfFile(rel);
      return id === null ? [] : (parsed?.layout.locks?.elements ?? []).filter((lock) => lock.screen === id).map((lock) => lock.anchor.selector);
    };

    let count = 0;
    let locked = 0;
    let screens = 0;
    let planBytes = 0;
    const steps: PlannedStep[] = [];
    const tooMany = (): ApiError => new ApiError('too-large', REPLACE_TOO_MANY_MESSAGE);
    for (const entry of screenFiles) {
      const source = await readScreen(dir, entry.file, entry.base);
      const plan = planReplace(source, request.find, request.replace, options, locksOf(entry.file), request.at?.index);
      switch (plan) {
        case 'missing':
          throw new ApiError('invalid', REPLACE_PLACE_GONE_MESSAGE);
        case 'locked':
          throw new ApiError('invalid', REPLACE_LOCKED_MESSAGE);
        case 'too-many':
          throw tooMany();
        case 'too-large':
          throw new ApiError('too-large', REPLACE_FILE_TOO_LARGE_MESSAGE);
        case 'not-exact':
          throw new ApiError('invalid', REPLACE_NOT_EXACT_MESSAGE);
      }
      count += plan.count;
      locked += plan.locked;
      if (count > FIND_MATCHES_MAX) throw tooMany();
      if (plan.count === 0) continue;
      screens += 1;
      const step = fileStep(entry.file, source, entry.base, plan.splices, plan.text);
      planBytes += step.kind === 'write' ? step.bytes.length : 0;
      if (planBytes > REPLACE_PLAN_BYTES_MAX) throw new ApiError('too-large', REPLACE_UNDO_TOO_LARGE_MESSAGE);
      steps.push(step);
    }

    if (request.notes.length > 0) {
      if (layout.kind === 'link') throw new ApiError('invalid', LINK_SENTENCE);
      if (layout.kind === 'read' && parsed === null) throw new ApiError('invalid', REPLACE_NOTES_UNREADABLE_MESSAGE);
      const raw = parsed?.raw ?? null;
      const notes = planNotesReplace(raw, parsed?.layout ?? null, design.notes ?? [], request.notes, request.find, request.replace, options, count);
      switch (notes) {
        case 'gone':
          throw stale();
        case 'too-many':
          throw tooMany();
        case 'too-long':
          throw new ApiError('too-large', REPLACE_NOTE_TOO_LONG_MESSAGE);
        case 'empty':
          throw new ApiError('invalid', REPLACE_NOTE_EMPTY_MESSAGE);
        case 'characters':
          throw new ApiError('bad-request', BAD_CHARACTERS_MESSAGE);
      }
      count += notes.count;
      const { ops } = notes;
      if (ops.length > 0) {
        let result: ReturnType<typeof applyLayoutPatch>;
        try {
          result = applyLayoutPatch(raw, ops);
        } catch (error) {
          if (error instanceof LayoutPatchError) throw new ApiError(error.kind === 'bad' ? 'bad-request' : 'too-large', error.message);
          throw error;
        }
        const text = serializeLayout(result.raw);
        if (utf8Length(text) > LAYOUT_JSON_MAX_BYTES) throw new ApiError('too-large', LAYOUT_TOO_LARGE_MESSAGE);
        const bytes = Buffer.from(text, 'utf8');
        const undo = { kind: 'layout' as const, inverse: patchOf(result.inverse), wrote: patchOf(result.wrote) };
        steps.push(layout.kind === 'read' ? { kind: 'write', rel: LAYOUT_FILE, expectSha: layout.sha, bytes, undo } : { kind: 'create', rel: LAYOUT_FILE, bytes, undo });
      }
    }

    let drawings = 0;
    if (drawingsEntry !== undefined) {
      const source = await readDrawings(dir, drawingsEntry.base);
      const plan = planDrawingsReplace(source, request.drawings ?? [], request.find, request.replace, options, request.at?.index);
      switch (plan) {
        case 'missing':
          throw new ApiError('invalid', REPLACE_PLACE_GONE_MESSAGE);
        case 'locked':
          throw new ApiError('invalid', REPLACE_DRAWING_LOCKED_MESSAGE);
        case 'too-many':
          throw tooMany();
        case 'too-long':
          throw new ApiError('too-large', REPLACE_DRAWING_TOO_LONG_MESSAGE);
        case 'empty':
          throw new ApiError('invalid', REPLACE_DRAWING_EMPTY_MESSAGE);
        case 'too-large':
          throw new ApiError('too-large', REPLACE_DRAWINGS_TOO_LARGE_MESSAGE);
        case 'newer':
          throw new ApiError('invalid', REPLACE_DRAWINGS_NEWER_MESSAGE);
        case 'unreadable':
          throw new ApiError('invalid', REPLACE_DRAWINGS_UNREADABLE_MESSAGE);
        case 'not-exact':
          throw new ApiError('invalid', REPLACE_NOT_EXACT_MESSAGE);
      }
      drawings = plan.count;
      count += drawings;
      locked += plan.locked;
      if (count > FIND_MATCHES_MAX) throw tooMany();
      // One match over several runs of rich text is several splices, so there can be more of them than places.
      if (plan.splices.length > UNDO_RUNS_MAX) throw new ApiError('too-large', REPLACE_UNDO_TOO_LARGE_MESSAGE);
      if (drawings > 0) steps.push(fileStep(DRAWINGS_FILE, source, drawingsEntry.base, plan.splices, plan.text));
    }

    // What the page showed must be what is here now: one count over every file and note.
    if (count !== request.expectCount) throw stale();
    if (steps.length > UNDO_STEPS_MAX || undoBytesOf(steps) > REPLACE_UNDO_BYTES_MAX) throw new ApiError('too-large', REPLACE_UNDO_TOO_LARGE_MESSAGE);
    const find = quoted(request.find);
    const replace = quoted(request.replace);
    return {
      label: `Replaced "${find}" with "${replace}" in ${plural(count, 'place')}`,
      ...(locked > 0 ? { detail: `${plural(locked, 'place')} in locked parts ${locked === 1 ? 'was' : 'were'} left as ${locked === 1 ? 'it was' : 'they were'}.` } : {}),
      steps,
      ledger: { kind: 'replace-text', find, replace, count, screens, ...(drawings > 0 ? { drawings } : {}) },
    };
  },
};
