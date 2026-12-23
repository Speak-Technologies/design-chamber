// Op `layout` (documentation/specs/phase-4-library-and-canvas-technical.md AD-C3): one change to the
// user's arrangement, sent as a patch of layout.json, never as a file.
//
// Plans only, like every op. layout.json is read again here, inside the versions chain:
//   - a link is never written through; an unreadable file (not JSON, not UTF-8, too large, a newer
//     schema) is never written over unless the request says the user confirmed "Start a new
//     arrangement" (`restart`), and then the new file replaces exactly the bytes that were read;
//   - `base` is the hash the surface last saw. A different one is not a refusal for positions (two
//     windows: the later patch wins per key); it refuses only a patch that removes a note, which could
//     lose text the other window wrote;
//   - the patch is applied to the raw document (keys this build does not know stay), checked against
//     the caps (positions of gone screens are dropped oldest first before the board cap refuses), and
//     planned as one compare-and-swap write (or a create when there is no file yet);
//   - the undo step is the inverse patch guarded per path by what this edit wrote, so it still works
//     after the agent rewrote design.json or the user moved another board (AD-C3).
// Walls (`walls.*`, `screenWall`) are op `wall`'s (WP-C3): refused here.

import { createHash } from 'node:crypto';

import type { LayoutReason } from '../../shared/api.ts';
import {
  applyLayoutPatch,
  BOARDS_CAP_MESSAGE,
  checkPatch,
  LAYOUT_FILE,
  LAYOUT_TOO_LARGE_MESSAGE,
  LayoutPatchError,
  layoutValueAt,
  patchOf,
  readBoard,
  readNote,
  serializeLayout,
  utf8Length,
  type CheckedOp,
  type LayoutJson,
} from '../../shared/layout-json.ts';
import { BOARDS_MAX, LAYOUT_JSON_MAX_BYTES, SCREEN_ID_PATTERN } from '../../shared/limits.ts';
import type { DesignJson, JsonObject } from '../../shared/types.ts';
import { resolveWalls } from '../../shared/walls.ts';
import { ApiError } from '../http.ts';
import { LINK_SENTENCE } from '../paths.ts';
import { readLayoutFile } from '../layout-file.ts';
import type { HandEditBody, OpModule, OpPlan, RequestOf } from './op-module.ts';

/** The pipeline's `STALE_MESSAGES.layout` (a test holds them equal; pipeline.ts imports this module). */
export const LAYOUT_STALE_MESSAGE = 'The arrangement changed while you were working. Nothing was changed.';
export const LAYOUT_NOT_CANVAS_MESSAGE = 'Only a canvas has boards to arrange.';
/** Refused until the user confirms the banner's question (spec state "Layout data unreadable"). */
export const LAYOUT_RESTART_MESSAGE = "Your arrangement couldn't be read, so nothing was saved. Start a new arrangement? The old one stays in Versions.";

/** The notice title when the user started a new arrangement over an unreadable layout.json (no Undo: the old file is in Versions). */
export const LAYOUT_RESTARTED_LABEL = 'Started a new arrangement';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Paths op `layout` may write: everything but the walls, which op `wall` owns. */
const isLayoutOpTarget = (op: CheckedOp): boolean => op.target.at !== 'screenWall' && !op.target.at.startsWith('walls.');

/** A screen or viewport that is gone: its stored position is an orphan (D.2). */
const SCREEN_PART = SCREEN_ID_PATTERN.source.slice(1, -1);
const ORPHAN_KEY = new RegExp(`^([ar]):(${SCREEN_PART})(?:@(.+))?$`);
const isOrphanKey = (key: string, design: DesignJson): boolean => {
  const match = ORPHAN_KEY.exec(key);
  if (match === null) return true;
  const [, kind, screen, viewport] = match;
  if (!design.screens.some((one) => one.id === screen)) return true;
  return kind === 'a' && !design.viewports.some((one) => one.id === viewport);
};

/**
 * Remove operations for orphan positions, oldest first (the file's key order), enough to keep the
 * boards record within `BOARDS_MAX` after `ops`; none when it fits already.
 */
const orphanRoom = (raw: JsonObject | null, ops: readonly CheckedOp[], design: DesignJson): CheckedOp[] => {
  const boards = existingBoards(raw);
  const keys = new Set(boards);
  for (const op of ops) {
    if (op.target.at !== 'boards') continue;
    if (op.value === undefined) keys.delete(op.target.key);
    else keys.add(op.target.key);
  }
  let over = keys.size - BOARDS_MAX;
  if (over <= 0) return [];
  const touched = new Set(ops.flatMap((op) => (op.target.at === 'boards' ? [op.target.key] : [])));
  const removals: CheckedOp[] = [];
  for (const key of boards) {
    if (over <= 0) break;
    if (touched.has(key) || !isOrphanKey(key, design)) continue;
    removals.push({ target: { at: 'boards', key }, value: undefined });
    over -= 1;
  }
  return removals;
};

const existingBoards = (raw: JsonObject | null): string[] => {
  const boards = raw?.boards;
  return typeof boards === 'object' && boards !== null && !Array.isArray(boards) ? Object.keys(boards) : [];
};

/** Every board on all walls (§G `BOARDS_MAX`): artboards, the agent's notes, the user's notes. */
const boardCount = (design: DesignJson, raw: JsonObject): number => {
  const artboards = design.screens.reduce((sum, screen) => sum + (screen.viewports?.length ?? design.viewports.length), 0);
  const userNotes = Array.isArray(raw.notes) ? raw.notes.length : 0;
  return artboards + (design.notes?.length ?? 0) + userNotes;
};

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The ledger entry and the notice title for one patch (never coordinates, AD-C3). */
const describe = (reason: LayoutReason, ops: readonly CheckedOp[], before: JsonObject | null, wallName: (id: string | null) => string): { label: string; ledger: HandEditBody } => {
  if (reason === 'note') {
    const op = ops.find((one) => one.target.at === 'notes' || one.target.at === 'noteEdits');
    if (op !== undefined) {
      const previous = layoutValueAt(before, op.target);
      const note = op.target.at === 'notes' ? readNote(op.value ?? previous) : null;
      const action: 'add' | 'edit' | 'delete' =
        op.value === undefined || (op.target.at === 'noteEdits' && typeof op.value === 'object' && op.value !== null && !Array.isArray(op.value) && op.value.deleted === true)
          ? 'delete'
          : previous === undefined && op.target.at === 'notes'
            ? 'add'
            : 'edit';
      const noteKind = note?.kind ?? 'note';
      const text = note === null ? '' : note.kind === 'note' || note.kind === 'sticky' ? note.text : note.kind === 'section' ? note.title : '';
      const wall = wallName(note?.wall ?? null);
      const noun = { note: 'Note', sticky: 'Sticky', section: 'Section', arrow: 'Arrow', link: 'Link card' }[noteKind];
      return { label: `${noun} ${action === 'add' ? 'added' : action === 'edit' ? 'changed' : 'deleted'}`, ledger: { kind: 'note', action, noteKind, text, wall } };
    }
  }
  let moved = 0;
  let resized = 0;
  let wall: string | null = null;
  for (const op of ops) {
    if (op.target.at !== 'boards') continue;
    const was = readBoard(layoutValueAt(before, op.target));
    const now = op.value === undefined ? null : readBoard(op.value);
    wall ??= now?.wall ?? was?.wall ?? null;
    if (now === null) {
      if (was !== null) moved += 1;
      continue;
    }
    if (was === null || was.x !== now.x || was.y !== now.y) moved += 1;
    if (was?.w !== now.w || was?.h !== now.h) resized += was === null && now.w === undefined && now.h === undefined ? 0 : 1;
  }
  const tidied = reason === 'tidy';
  const ledger: HandEditBody = { kind: 'layout', wall: wallName(wall), moved, resized, tidied };
  const label = (() => {
    switch (reason) {
      case 'tidy':
        return "Back to the agent's layout";
      case 'resize':
        return `Resized ${plural(Math.max(resized, 1), 'board')}`;
      case 'align':
        return `Aligned ${plural(moved, 'board')}`;
      case 'lock':
        return 'Locks changed';
      case 'group':
        return 'Board groups changed';
      case 'guides':
        return 'Layout guides changed';
      case 'thumbnail':
        return ops.some((op) => op.target.at === 'thumbnail' && op.value !== null && op.value !== undefined) ? 'Thumbnail set' : 'Thumbnail cleared';
      case 'note':
        return 'Notes changed';
      case 'move':
        return `Moved ${plural(moved, 'board')}`;
    }
  })();
  return { label, ledger };
};

export const layoutOp: OpModule<RequestOf<'layout'>> = {
  async plan(input): Promise<OpPlan> {
    const { request, record, dir } = input;
    if (record.design.kind !== 'canvas') throw new ApiError('invalid', LAYOUT_NOT_CANVAS_MESSAGE);
    // `restart`: the user confirmed "Start a new arrangement" (sent by the surface only after that question).
    const restart = request.restart === true;

    let ops: CheckedOp[];
    try {
      ops = checkPatch(request.patch);
    } catch (error) {
      if (error instanceof LayoutPatchError) throw new ApiError('bad-request', error.message);
      throw error;
    }
    if (!ops.every(isLayoutOpTarget)) throw new ApiError('bad-request', "Design Chamber couldn't read that change to the arrangement. Nothing was saved.");

    // 1. layout.json as it is now.
    const file = await readLayoutFile(dir);
    if (file.kind === 'link') throw new ApiError('invalid', LINK_SENTENCE);
    let raw: JsonObject | null = null;
    let parsed: LayoutJson | null = null;
    let expectSha: string | null = null;
    // The user started a new arrangement over bytes that could not be read: nothing to patch back.
    let startedOver = false;
    if (file.kind === 'read') {
      expectSha = file.sha;
      if (file.parsed.state === 'ok') {
        raw = file.parsed.raw;
        parsed = file.parsed.layout;
      } else if (!restart || request.base !== file.sha) {
        // Never written over without the user's word, given for exactly these bytes (`base`); the
        // version the pipeline takes first keeps them.
        throw new ApiError('conflict', LAYOUT_RESTART_MESSAGE);
      } else {
        startedOver = true;
      }
    }

    // 2. Two windows: positions merge per key (the later wins); removing a note the other window may have edited does not.
    if (request.base !== expectSha && ops.some((op) => op.target.at === 'notes' && op.value === undefined)) {
      throw new ApiError('stale', LAYOUT_STALE_MESSAGE);
    }

    // 3. The patch, with room made for it by dropping positions of gone screens when the board cap would be passed.
    const all = [...orphanRoom(raw, ops, record.design), ...ops];
    let result: ReturnType<typeof applyLayoutPatch>;
    try {
      result = applyLayoutPatch(raw, all);
    } catch (error) {
      if (error instanceof LayoutPatchError) throw new ApiError(error.kind === 'bad' ? 'bad-request' : 'too-large', error.message);
      throw error;
    }
    const addsNote = ops.some((op) => op.target.at === 'notes' && op.value !== undefined && layoutValueAt(raw, op.target) === undefined);
    if (addsNote && boardCount(record.design, result.raw) > BOARDS_MAX) throw new ApiError('too-large', BOARDS_CAP_MESSAGE);

    const text = serializeLayout(result.raw);
    if (utf8Length(text) > LAYOUT_JSON_MAX_BYTES) throw new ApiError('too-large', LAYOUT_TOO_LARGE_MESSAGE);
    const bytes = Buffer.from(text, 'utf8');

    // 4. The ledger line names the wall by the name the user sees.
    const walls = resolveWalls(record.design, parsed);
    const wallName = (id: string | null): string => walls.walls.find((wall) => wall.id === id)?.name ?? walls.walls[0]?.name ?? 'Main';
    const described = describe(request.reason, ops, raw, wallName);
    const { ledger } = described;
    // Whatever the surface said the reason was, this edit is a fresh start, not "Moved 0 boards".
    const label = startedOver ? LAYOUT_RESTARTED_LABEL : described.label;

    // Nothing to change (a repeat of the last patch): no write, no undo, no ledger line.
    if (expectSha !== null && sha256(bytes) === expectSha) return { label, steps: [], ledger };

    const undo = { kind: 'layout' as const, inverse: patchOf(result.inverse), wrote: patchOf(result.wrote) };
    const step = expectSha === null ? { kind: 'create' as const, rel: LAYOUT_FILE, bytes, undo } : { kind: 'write' as const, rel: LAYOUT_FILE, expectSha, bytes, undo };
    // The old bytes were never read (so no inverse can restore them) and are not stored in the undo record
    // (never write back over a file Design Chamber did not make). They stay in Versions, as the banner said.
    return startedOver ? { label, steps: [step], ledger, undoable: false } : { label, steps: [step], ledger };
  },
};
