// Find and replace in the wall's notes and stickies (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-H7; WP-C6). Pure: the service's op `replace-text` and the harness fake both plan the notes' half here, so the
// two never disagree on which notes count or what their new text is.
//
// A note is the user's own (layout.json `notes`, kind note or sticky) or the agent's (design.json `notes`, kind note
// or sticky, read with the user's `noteEdits` text over it, never one the user deleted). A section's title is not a
// note text. The user's note gets its new text in place; the agent's gets it as a `noteEdits` text, as a hand edit
// of a note does, so design.json is never written. The text is plain: matched line by line (`replaceInText`).

import { FIND_MATCHES_MAX, replaceInText, type FindOptions } from './find-text.ts';
import { checkPatch, LayoutPatchError, type CheckedOp, type LayoutJson } from './layout-json.ts';
import { NOTE_TEXT_MAX, STICKY_TEXT_MAX } from './limits.ts';
import type { JsonObject } from './types.ts';

/**
 * A note's text as the wall shows it. `wall` is the wall it is on; null for an agent note with no wall, which the
 * page shows on every wall (src/ui/wall/board-set.ts; so does one naming a wall that is gone): for the scope "this
 * wall", keep a note whose wall is this one, null, or not a wall of the design.
 */
export type NoteText = { id: string; owner: 'user' | 'agent'; wall: string | null; text: string; max: number };
export type NotesReplace = { ops: CheckedOp[]; count: number };
export type NotesRefusal = 'gone' | 'too-many' | 'too-long' | 'empty' | 'characters';

type AgentNote = { id: string; kind: string; wall?: string; text: string };

const isRaw = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every note and sticky on the wall with the text it shows now, the user's first, in file order. */
export const noteTextsOf = (layout: LayoutJson | null, agentNotes: readonly AgentNote[]): NoteText[] => {
  const out: NoteText[] = [];
  for (const note of layout?.notes ?? []) {
    if (note.kind === 'note' || note.kind === 'sticky') out.push({ id: note.id, owner: 'user', wall: note.wall, text: note.text, max: note.kind === 'sticky' ? STICKY_TEXT_MAX : NOTE_TEXT_MAX });
  }
  for (const note of agentNotes) {
    if (note.kind !== 'note' && note.kind !== 'sticky') continue;
    const edit = layout?.noteEdits?.[note.id];
    if (edit?.deleted === true) continue;
    out.push({ id: note.id, owner: 'agent', wall: note.wall ?? null, text: edit?.text ?? note.text, max: note.kind === 'sticky' ? STICKY_TEXT_MAX : NOTE_TEXT_MAX });
  }
  return out;
};

/**
 * The layout.json patch that replaces `find` in the notes `ids` (as the page found them), and how many places it
 * replaced. `raw` is layout.json as read (null when there is none). A note that is gone, a note made too long or
 * empty, or more than `FIND_MATCHES_MAX` places all refuse the whole Replace.
 */
export const planNotesReplace = (
  raw: JsonObject | null,
  layout: LayoutJson | null,
  agentNotes: readonly AgentNote[],
  ids: readonly string[],
  find: string,
  replace: string,
  options: FindOptions,
  already = 0,
): NotesReplace | NotesRefusal => {
  const texts = noteTextsOf(layout, agentNotes);
  const rawNotes = Array.isArray(raw?.notes) ? raw.notes : [];
  const rawEdits = isRaw(raw?.noteEdits) ? raw.noteEdits : {};
  const ops: CheckedOp[] = [];
  let count = 0;
  for (const id of ids) {
    const note = texts.find((one) => one.id === id);
    if (note === undefined) return 'gone';
    const next = replaceInText(note.text, find, replace, options);
    if (next === null) return 'too-many';
    if (next.count === 0) continue;
    count += next.count;
    if (already + count > FIND_MATCHES_MAX) return 'too-many';
    if (next.text.length > note.max) return 'too-long';
    if (next.text.trim() === '') return 'empty';
    let op: { set: string[]; value: JsonObject };
    if (note.owner === 'user') {
      const rawNote = rawNotes.find((one): one is JsonObject => isRaw(one) && one.id === id);
      if (rawNote === undefined) return 'gone';
      op = { set: ['notes', id], value: { ...rawNote, text: next.text } };
    } else {
      const rawEdit = rawEdits[id];
      op = { set: ['noteEdits', id], value: { ...(isRaw(rawEdit) ? rawEdit : {}), text: next.text } };
    }
    try {
      ops.push(...checkPatch([op]));
    } catch (error) {
      if (error instanceof LayoutPatchError) return 'characters';
      throw error;
    }
  }
  return { ops, count };
};
