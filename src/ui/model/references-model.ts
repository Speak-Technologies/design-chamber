// The References drawer, drop layer and paste in a design's viewer (documentation/specs/phase-3-technical.md AD-15,
// phase-3-ways-out.md §17), as pure functions: the words, how the list reads, what a drop will take and what it
// leaves out, the "Tell the agent" sentence, the Undo window and what the quiet notice says. No DOM and no host
// calls, so test/ui/references-model.test.ts pins every sentence. The service checks every file again when it arrives
// (src/service/references/), so a file this model lets through can still be refused there.
//
// The file rules (type by ending, size caps, the 50 file and 100 MB room, the deck sentence, the pasted name) are the
// attach dialog's (`attach-model.ts`): one set of sentences for both doors.

import type { ReferenceType, ReferenceView } from '../../shared/api.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { curlyApostrophes } from './format.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { REFERENCE_NOTE_MAX, REFERENCE_UNDO_MS, REFERENCES_BYTES_MAX, REFERENCES_FILES_MAX } from '../../shared/limits.ts';
import { filesPhrase, formatBytes, overCapacity, queuedFile, shownName, toAdd, type Capacity, type QueuedFile } from './attach-model.ts';

// ---------------------------------------------------------------- words

export const REFS_COPY = {
  title: 'References',
  lede: 'Files the agent reads before its next change. They stay with this design and are never exported.',
  emptyTitle: 'No references yet',
  emptyBody: 'Drop screenshots, logos or a PDF here, and the agent reads them before its next change.',
  addFiles: 'Add files…',
  capture: 'Capture a web page…',
  tell: 'Tell the agent',
  tellHint: 'Written in the message box. Press Send when you are ready. Nothing has been sent yet.',
  tellNone: 'There is nothing to tell the agent about yet. Add a file first.',
  remove: 'Remove',
  undo: 'Undo',
  loading: 'Reading the references',
  couldntRead: 'Couldn’t read the references',
  tryAgain: 'Try again',
  gone: 'This design isn’t there any more.',
  goneBody: 'Its folder was moved or deleted. Pick another design from the list.',
  cantPreview: 'No preview',
  noteLabel: 'Note',
  notePlaceholder: 'What should the agent take from this?',
  noteSaved: 'Saved',
  noteSaving: 'Saving…',
  noteFailed: 'Couldn’t save the note. Your words are still here.',
  dropTitle: (design: string): string => `Drop to add as references to ${clip(oneLine(design), 60)}`,
  dropHelp: 'Pictures up to 10 MB. PDF, Markdown and text up to 20 MB.',
  dropWhilePresenting: 'Leave Present to add references.',
  openDrawer: 'Open references',
  more: (n: number): string => `and ${n} more in the folder`,
} as const;

/** The toolbar and menu label: "References" or "References · 3" (the whole folder, also what is past the 50 shown). */
export const referencesLabel = (count: number): string => (count > 0 ? `${REFS_COPY.title} · ${count}` : REFS_COPY.title);

/** The header icon's accessible name on the rail, where the count has no room beside it. */
export const referencesIconLabel = (count: number): string => (count === 0 ? REFS_COPY.title : `${REFS_COPY.title}, ${filesPhrase(count)}`);

/** Under the heading: how much of the folder's room is used. */
export const usedLine = (count: number, more: number, bytes: number, locale: string): string => {
  const total = count + more;
  if (total === 0) return '';
  return `${total} of ${REFERENCES_FILES_MAX} files, ${formatBytes(bytes, locale)} of ${formatBytes(REFERENCES_BYTES_MAX, locale)}`;
};

const TYPE_LABELS: Readonly<Record<ReferenceType, string>> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF', svg: 'SVG', pdf: 'PDF', md: 'Markdown', txt: 'Text' };
export const typeLabel = (type: ReferenceType): string => TYPE_LABELS[type];

const PICTURES: ReadonlySet<ReferenceType> = new Set<ReferenceType>(['png', 'jpeg', 'webp', 'gif', 'svg']);
export const isPictureType = (type: ReferenceType): boolean => PICTURES.has(type);

/** A captured page's address for a row: host and path on one line, never the query (it can hold tokens); the full address stays in the tooltip. */
export const sourceLabel = (url: string): string => {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return clip(stripDisplayControls(oneLine(`${parsed.host}${path}`)), 80);
  } catch {
    return clip(stripDisplayControls(oneLine(url)), 80);
  }
};

/** One row's second line: "PNG · 212 KB" and, for a capture, "captured from example.com/pricing, 1280 px wide". */
export const rowMeta = (reference: ReferenceView, locale: string): string => {
  const base = `${typeLabel(reference.type)} · ${formatBytes(reference.bytes, locale)}`;
  return reference.source === null ? base : `${base} · captured from ${sourceLabel(reference.source.url)}, ${reference.source.width} px wide`;
};

/** Newest first, so a fresh drop is at the top; ties by name. The service lists oldest first. */
export const newestFirst = (references: readonly ReferenceView[]): ReferenceView[] =>
  [...references].sort((a, b) => {
    const at = Date.parse(b.added) - Date.parse(a.added);
    return Number.isNaN(at) || at === 0 ? a.name.localeCompare(b.name) : at;
  });

/** The file name a row shows: one line, no control characters. The path stays plain (`references/<name>`), never a full path. */
export const rowName = (reference: ReferenceView): string => shownName(reference.name);

// ---------------------------------------------------------------- notes

/** A note as it goes to the service: trimmed, cut to the cap. */
export const noteToSend = (text: string): string => text.trim().slice(0, REFERENCE_NOTE_MAX);

/** "480 of 500" when the note is close to the cap, else nothing; `near` turns the counter to the warning tone. */
export const noteCounter = (text: string): { text: string; near: boolean } => {
  const left = REFERENCE_NOTE_MAX - text.length;
  return left <= 100 ? { text: `${text.length} of ${REFERENCE_NOTE_MAX}`, near: left <= 50 } : { text: '', near: false };
};

/** A note changed from what the service has (an edit that has not been saved yet). */
export const noteChanged = (typed: string, saved: string): boolean => noteToSend(typed) !== saved.trim();

/** Names of the references a capture made: every one whose capture time is at or after the job's start (a capture at several sizes saves several). */
export const capturedSince = (references: readonly ReferenceView[], since: string): string[] =>
  references.filter((reference) => reference.source !== null && reference.source.capturedAt >= since).map((reference) => reference.name);

// ---------------------------------------------------------------- Tell the agent

const TELL_NAMES_MAX = 6;
const TELL_NOTE_MAX = 160;
const TELL_TOTAL_MAX = 1200;

/**
 * The words "Tell the agent" puts in the ask bar (never sent). One file: "I added a reference, logo.png (use the mark
 * only). Read it before your next change." Several: "I added 3 references: a.png (match this header), b.pdf, c.png.
 * Read them before your next change." Each name carries its note in brackets, so a name is said once. `recent` names the
 * files added in this viewer (what the agent has not heard about); with none, the newest few. Null when the folder is
 * empty. Names and notes are the user's or the agent's text, so each is one line and clipped; the closing sentence is
 * never the part that gets cut.
 */
export const tellAgentText = (references: readonly ReferenceView[], recent: ReadonlySet<string>): string | null => {
  if (references.length === 0) return null;
  const fresh = newestFirst(references).filter((reference) => recent.has(reference.name));
  const picked = (fresh.length > 0 ? fresh : newestFirst(references).slice(0, 3)).slice().reverse();
  const shown = picked.slice(0, TELL_NAMES_MAX);
  const rest = picked.length - shown.length;
  const named = shown.map((reference) => {
    // A note's own full stop would sit oddly before the closing bracket.
    const note = clip(stripDisplayControls(oneLine(reference.note)), TELL_NOTE_MAX).replace(/\.+$/, '');
    return note === '' ? rowName(reference) : `${rowName(reference)} (${note})`;
  });
  const single = picked.length === 1;
  const closing = single ? ' Read it before your next change.' : ' Read them before your next change.';
  const opening = single ? 'I added a reference, ' : `I added ${picked.length} references: `;
  const body = `${opening}${named.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`;
  return `${clip(body, TELL_TOTAL_MAX - closing.length)}${closing}`;
};

// ---------------------------------------------------------------- drops, paste and Add files

/** A drag that carries files (not text or a link): the only drag the drop layer answers to. */
export const dragHasFiles = (types: readonly string[] | undefined): boolean => (types ?? []).includes('Files');

/** A drop with no file in it that the drawer should say something about (a dragged folder reads as zero files in some browsers). */
export const EMPTY_DROP = 'Nothing was added. Drop files, not folders.';

/** The drop layer lets go this long after the last drag-over (the browser sends one about every 50 ms while a drag is over it). */
export const DROP_LAYER_IDLE_MS = 700;
/**
 * The layer raised by a drag over a design frame (which never reaches this document) waits this long for this document's
 * own drag-enter or drag-over to prove a real drag is under it. A design can post the same message with no drag at all,
 * so an unproven layer goes away after this, and frame messages are ignored for `DROP_LAYER_COOLDOWN_MS` after that.
 */
export const DROP_LAYER_FIRST_MS = 1000;
export const DROP_LAYER_COOLDOWN_MS = 5000;

/** At most this many files in one drop or paste; past it the rest wait for a second one (a whole folder must not freeze the viewer). */
export const ADD_BATCH_MAX = 100;

export type AddPlan = {
  /** Every file of the batch, in order, as the add shows it. */
  files: QueuedFile[];
  /** Files that go to the service, in order. */
  queue: QueuedFile[];
  /** Files the checks refuse before anything is sent, with the sentence. */
  refused: QueuedFile[];
  /** Files left out of this batch because it is full. */
  clipped: number;
};

/** What a batch of files will do: refuse by type and size, keep what fits the folder's room, and name what does not. */
export const planAdd = (input: readonly { name: string; bytes: number }[], held: Capacity): AddPlan => {
  const batch = input.slice(0, ADD_BATCH_MAX);
  let files = batch.map((file, index) => queuedFile(`f${index + 1}`, file.name, file.bytes));
  const over = overCapacity(files, held);
  files = files.map((file) => (over.has(file.id) ? { ...file, state: 'refused', reason: over.get(file.id) ?? null } : file));
  return { files, queue: toAdd(files), refused: files.filter((file) => file.state === 'refused'), clipped: Math.max(0, input.length - batch.length) };
};

/** The clipboard files a paste takes: pictures only. A paste of text is never ours, whoever has focus. */
export const pastedPictures = <T extends { type: string }>(files: readonly T[]): T[] => files.filter((file) => file.type.toLowerCase().startsWith('image/'));

// ---------------------------------------------------------------- the result of an add

export type AddResult = { added: ReferenceView[]; refused: { name: string; reason: string }[]; failed: { name: string; reason: string }[]; clipped: number; stopped: boolean };

export type AddNotice = { tone: 'success' | 'warning' | 'error'; title: string; lines: string[] };

/** What the quiet notice says when an add ends: one title, one line per file that did not go in. */
export const addNotice = (result: AddResult): AddNotice => {
  const bad = [...result.refused, ...result.failed];
  // Most reasons start with the file's name; the deck one does not, so a line that leaves it out gets "<name>: " in front.
  const lines = bad.slice(0, 4).map((one) => curlyApostrophes(one.name === '' || one.reason.includes(one.name) ? one.reason : `${one.name}: ${one.reason}`));
  if (bad.length > 4) lines.push(`and ${bad.length - 4} more didn’t go in.`);
  if (result.clipped > 0) lines.push(`Only the first ${ADD_BATCH_MAX} files were taken. Add the rest in a second go.`);
  if (result.added.length === 0) return { tone: 'error', title: result.stopped ? 'Stopped before anything was added' : 'Nothing was added', lines };
  const noun = result.added.length === 1 ? 'reference' : 'references';
  // The title says what went in first, then how many did not, so the list below it can never read as "added".
  const missed = bad.length === 0 ? '' : `. ${bad.length === 1 ? '1 file wasn’t' : `${bad.length} files weren’t`} added:`;
  return { tone: lines.length > 0 ? 'warning' : 'success', title: `Added ${result.added.length} ${noun}${missed}`, lines };
};

/** The running line: "Adding 2 of 5…". */
export const addingLine = (done: number, total: number): string => `Adding ${Math.min(total, done + 1)} of ${total}…`;

// ---------------------------------------------------------------- remove and Undo

export const removedLine = (name: string): string => `Removed ${shownName(name)}.`;

/** The Undo window after a remove: still open, or over (the service forgets the undo after 30 seconds). */
export const undoLeftMs = (removedAt: number, now: number): number => Math.max(0, REFERENCE_UNDO_MS - (now - removedAt));
export const undoOpen = (removedAt: number, now: number): boolean => undoLeftMs(removedAt, now) > 0;

/** Said when Undo is pressed after the window (the service says it too; this is for a press that never reaches it). */
export const UNDO_GONE = 'That can’t be undone any more.';

// ---------------------------------------------------------------- the menus

/** Why Add files and Capture are off while the folder is full; null when there is room. */
export const addOffReason = (count: number, more: number): string | null =>
  count + more >= REFERENCES_FILES_MAX ? `This design already has ${REFERENCES_FILES_MAX} references. Remove one to add another.` : null;

/** The count that gates Add: the whole folder (shown plus the ones past the 50 the list names). */
export const heldOf = (count: number, more: number, bytes: number): Capacity => ({ count: count + more, bytes });
