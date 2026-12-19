// The attach dialog's decisions (documentation/specs/phase-3-technical.md AD-16), as pure functions: which
// design it starts on, which files it will take and why it refuses the rest, what the Add button says and why it
// waits, and the chip it puts on the composer. No DOM and no host calls, so test/ui/attach-model.test.ts pins
// every sentence.
//
// The checks here are for the person's benefit only (a refusal before a file is read, a count before an upload).
// The service enforces every one of them again when the file arrives (`src/service/references/types.ts`), so
// the sentences match its own and a file this model lets through can still be refused there.

import type { AttachIssueRequest } from '@openchamber/sdk';

import { mentionUrlOf, searchDesigns } from '../../shared/agent/mention.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { referenceListLines } from '../../shared/agent/references-block.ts';
import type { ReferenceType, ReferenceView } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { REFERENCE_DOCUMENT_BYTES_MAX, REFERENCE_NOTE_MAX, REFERENCE_PICTURE_BYTES_MAX, REFERENCES_BYTES_MAX, REFERENCES_FILES_MAX, SLUG_PATTERN } from '../../shared/limits.ts';
import { CHIP_PROVIDER_ID, type DesignSummary } from '../../shared/types.ts';
import { curlyApostrophes } from './format.ts';

// ---------------------------------------------------------------- words

export const ATTACH_COPY = {
  title: 'Add a design reference',
  intro: 'Pictures, PDFs and notes go in the design’s references folder. The agent reads them before its next change.',
  designLabel: 'Design',
  filesLabel: 'Files',
  noteLabel: 'Note (optional)',
  noteHelp: 'Added to every file here, so the agent knows what you want from them.',
  notePlaceholder: 'For example: match the header on this one',
  dropTitle: 'Drop files here',
  dropOr: 'or',
  choose: 'Choose files…',
  chooseMore: 'Add more files…',
  dropHelp: 'Pictures up to 10 MB. PDF, Markdown and text up to 20 MB. You can also paste a picture.',
  dropOver: 'Drop to add these files',
  searchPlaceholder: 'Search your designs',
  searchLabel: 'Search designs',
  change: 'Change',
  cancel: 'Cancel',
  stop: 'Stop adding',
  close: 'Close',
  done: 'Done',
  addMore: 'Add more files',
  tryAgain: 'Try again',
  loadingDesigns: 'Reading your designs',
  noDesignsTitle: 'No designs to add to yet',
  noDesignsBody: 'References live inside a design. Ask the agent for one with /design or /page, then come back to add files to it.',
  noMatch: (query: string): string => `No design matches “${clip(oneLine(query), 40)}”.`,
  clearSearch: 'Clear search',
  limitReached: `This design already has ${REFERENCES_FILES_MAX} references. Remove one in its References drawer to add more.`,
  thisChat: 'This chat',
  designGone: 'That design is no longer in your Designs folder. Pick another one.',
  openDesign: 'Open the design',
  remove: (name: string): string => `Remove ${name} from the list`,
  noRailBody: 'This window has no side panel to show it in.',
  couldntOpenTitle: 'Design Chamber couldn’t open this',
  referencesTitle: (title: string): string => `References for ${clip(oneLine(title), 60)}`,
  referencesLede: 'These are the files you added from the + menu. The agent reads them before its next change.',
  noReferencesNow: 'This design has no references now. They may have been removed since you added them.',
  noteHeard: 'Notes and sizes can’t be read right now, so these are the names from when you added them.',
  pasteName: 'pasted',
} as const;

export type ChipTarget = 'design' | 'system' | 'build';

/** Where to look when the rail can't open here, or the target has gone. */
export const noRailLine = (what: ChipTarget): string => `Open the Designs panel to see this ${what === 'design' ? 'design' : what === 'system' ? 'design system' : 'build'}.`;
export const goneLine = (what: 'design' | 'system'): string => `That ${what === 'design' ? 'design' : 'design system'} is no longer in your Designs folder.`;

export const referencesStateLine = (count: number, more: number): string => {
  const total = count + more;
  return total === 0 ? 'No references yet' : `${total} of ${REFERENCES_FILES_MAX} references used`;
};

// ---------------------------------------------------------------- numbers

/** `1.4 MB`, `212 KB`, `38 B`; the decimal mark follows the person's locale. */
export const formatBytes = (bytes: number, locale?: string): string => {
  if (bytes < 1024) return `${bytes} B`;
  const number = (value: number, digits: number): string => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  if (bytes < 1024 * 1024) return `${number(bytes / 1024, 0)} KB`;
  return `${number(bytes / (1024 * 1024), 1)} MB`;
};

export const filesPhrase = (count: number): string => `${count} ${count === 1 ? 'file' : 'files'}`;

// ---------------------------------------------------------------- the files

const TYPE_OF_EXTENSION: Readonly<Record<string, ReferenceType>> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  webp: 'webp',
  gif: 'gif',
  svg: 'svg',
  pdf: 'pdf',
  md: 'md',
  txt: 'txt',
};
const PICTURES: ReadonlySet<ReferenceType> = new Set<ReferenceType>(['png', 'jpeg', 'webp', 'gif', 'svg']);
const DECK_EXTENSIONS: ReadonlySet<string> = new Set(['pptx', 'ppt', 'key']);

export const DECK_SENTENCE = 'Save the deck as PDF first, then add it.';

/** What the list shows for a file name: one line, no control or direction characters, never very long. */
export const shownName = (name: string): string => {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const flat = stripDisplayControls(oneLine(base));
  return clip(flat === '' ? 'file' : flat, 80);
};

const extensionOf = (name: string): string => {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/**
 * A refusal is shown right under the file's name, so it must not say the name again. The service's sentences start with
 * it ("brief.mov isn't a picture..."): that opening is dropped here and the rest begins with a capital.
 */
export const reasonUnderName = (reason: string, name: string): string => {
  const shown = shownName(name);
  const rest = reason.startsWith(`${shown} `)
    ? reason
        .slice(shown.length + 1)
        .replace(/^isn[’']t /, 'not ')
        .replace(/^is too large\./, 'too large.')
        .replace(/^would take /, 'this would take ')
    : reason;
  const plain = curlyApostrophes(rest);
  return plain === '' ? plain : plain.charAt(0).toUpperCase() + plain.slice(1);
};

export type FileVerdict = { ok: true; type: ReferenceType } | { ok: false; reason: string };

/** Type by ending, then the size cap of that type. The same sentences the service answers with. */
export const checkAttachFile = (name: string, bytes: number): FileVerdict => {
  const extension = extensionOf(name);
  if (DECK_EXTENSIONS.has(extension)) return { ok: false, reason: DECK_SENTENCE };
  const type = TYPE_OF_EXTENSION[extension];
  if (type === undefined) return { ok: false, reason: 'Not a picture, PDF or text file, so it wasn’t added.' };
  const picture = PICTURES.has(type);
  if (bytes > (picture ? REFERENCE_PICTURE_BYTES_MAX : REFERENCE_DOCUMENT_BYTES_MAX)) {
    return { ok: false, reason: `Too large. ${picture ? 'Pictures can be up to 10 MB.' : 'PDF and text files can be up to 20 MB.'}` };
  }
  return { ok: true, type };
};

const TWO = (n: number): string => String(n).padStart(2, '0');
const EXTENSION_OF_MIME: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

/** The name a pasted picture gets: `pasted-20261219-153012.png`; null when the clipboard file is not a picture the folder takes. */
export const pastedName = (mime: string, at: Date): string | null => {
  const extension = EXTENSION_OF_MIME[mime.toLowerCase()];
  if (extension === undefined) return null;
  return `${ATTACH_COPY.pasteName}-${at.getFullYear()}${TWO(at.getMonth() + 1)}${TWO(at.getDate())}-${TWO(at.getHours())}${TWO(at.getMinutes())}${TWO(at.getSeconds())}.${extension}`;
};

/**
 * Where a file stands. `queued`: waiting for Add · `adding`: on its way · `added`: in the folder · `refused`: the
 * checks said no (it never leaves the list on its own, so the person reads why) · `failed`: the service did not
 * answer; Add tries it again.
 */
export type FileState = 'queued' | 'adding' | 'added' | 'refused' | 'failed';

export type QueuedFile = {
  id: string;
  name: string;
  bytes: number;
  state: FileState;
  /** Why it was refused or failed; null otherwise. */
  reason: string | null;
  /** The reference the service made from it, once added. */
  added: ReferenceView | null;
};

export const queuedFile = (id: string, name: string, bytes: number): QueuedFile => {
  const verdict = checkAttachFile(name, bytes);
  return { id, name, bytes, state: verdict.ok ? 'queued' : 'refused', reason: verdict.ok ? null : verdict.reason, added: null };
};

export type Capacity = { count: number; bytes: number };

/**
 * Files that would not fit in the design's folder, with why: the count and the 100 MB total are read from the folder
 * as it is now (`held`) and spent by the files ahead in the list, so the first ones that fit are the ones that go.
 * Only files waiting to go are judged (an added file is already in `held`). Keyed by file id.
 */
export const overCapacity = (files: readonly QueuedFile[], held: Capacity): Map<string, string> => {
  const over = new Map<string, string>();
  let count = held.count;
  let bytes = held.bytes;
  for (const file of files) {
    if (file.state !== 'queued' && file.state !== 'failed') continue;
    if (count >= REFERENCES_FILES_MAX) over.set(file.id, `This design can hold ${REFERENCES_FILES_MAX} references. Remove a file from the list to add this one.`);
    else if (bytes + file.bytes > REFERENCES_BYTES_MAX) over.set(file.id, 'This would take the design’s references over 100 MB.');
    else {
      count += 1;
      bytes += file.bytes;
    }
  }
  return over;
};

/** The files an Add would send: waiting (or failed before) and within the folder's room. */
export const toAdd = (files: readonly QueuedFile[], over: ReadonlyMap<string, string> = new Map()): QueuedFile[] =>
  files.filter((file) => (file.state === 'queued' || file.state === 'failed') && !over.has(file.id));

// ---------------------------------------------------------------- the designs

export type DesignRow = { slug: string; title: string; subtitle: string; here: boolean };

const ROWS_MAX = 200;
const TITLE_MAX = 80;

/**
 * The designs for the picker: the search order of the composer's `@` menu (a title that starts with the words,
 * then a slug, then contains; designs made for the chat's project first, then the newest). `here` marks the design
 * linked to this chat.
 */
export const designRows = (designs: readonly DesignSummary[], query: string, directory: string | null, sessionId: string | null): DesignRow[] => {
  const bySlug = new Map(designs.map((design) => [design.slug, design]));
  return searchDesigns(designs, query, directory, { maxItems: ROWS_MAX, maxTitle: TITLE_MAX }).map((row) => ({
    slug: row.id,
    title: row.title,
    subtitle: row.subtitle,
    here: sessionId !== null && bySlug.get(row.id)?.sessionId === sessionId,
  }));
};

const timeOf = (iso: string): number => {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? 0 : at;
};

/**
 * The design the dialog starts on: the one linked to this chat (the newest when two are), else the one open in the
 * rail (the remembered place), else none, and the person searches. A remembered design that is gone is not used.
 */
export const defaultSlug = (designs: readonly DesignSummary[], sessionId: string | null, placeSlug: string | null): string | null => {
  if (sessionId !== null) {
    const linked = designs.filter((design) => design.sessionId === sessionId).sort((a, b) => timeOf(b.updated) - timeOf(a.updated));
    if (linked[0] !== undefined) return linked[0].slug;
  }
  if (placeSlug !== null && SLUG_PATTERN.test(placeSlug) && designs.some((design) => design.slug === placeSlug)) return placeSlug;
  return null;
};

// ---------------------------------------------------------------- the Add button

export type AddView = {
  label: string;
  /** Why Add is off, in words the person can act on; null when it works. */
  blocker: string | null;
  /** Files an Add would send. */
  count: number;
};

export type AddInput = {
  design: string | null;
  /** The design's folder was read (a failed read keeps Add off with its own message). */
  capacity: Capacity | null;
  files: readonly QueuedFile[];
  /** 1-based number of the file on its way, and how many go in this run; null when idle. */
  running: { at: number; of: number } | null;
};

export const addView = ({ design, capacity, files, running }: AddInput): AddView => {
  if (running !== null) return { label: `Adding ${running.at} of ${running.of}…`, blocker: null, count: running.of };
  const count = toAdd(files, capacity === null ? undefined : overCapacity(files, capacity)).length;
  const label = count === 0 ? 'Add' : `Add ${filesPhrase(count)}`;
  if (design === null) return { label, blocker: 'Choose a design first.', count };
  if (capacity === null) return { label, blocker: 'Waiting for the design’s folder.', count };
  if (capacity.count >= REFERENCES_FILES_MAX) return { label, blocker: ATTACH_COPY.limitReached, count };
  if (count === 0) return { label, blocker: files.length === 0 ? 'Choose or drop a file to add.' : 'Nothing here can be added. Remove it and choose another file.', count };
  return { label, blocker: null, count };
};

// ---------------------------------------------------------------- after Add

export type Outcome = { added: number; refused: { name: string; reason: string }[]; failed: number };

export const outcomeOf = (files: readonly QueuedFile[]): Outcome => ({
  added: files.filter((file) => file.state === 'added').length,
  refused: files.filter((file) => file.state === 'refused').map((file) => ({ name: shownName(file.name), reason: file.reason ?? '' })),
  failed: files.filter((file) => file.state === 'failed').length,
});

/** The sentence under the result: what is in, and what is not and why. */
export const outcomeLine = (outcome: Outcome, title: string): string => {
  const shown = clip(oneLine(title), TITLE_MAX);
  if (outcome.added > 0 && outcome.refused.length === 0 && outcome.failed === 0) return `Added ${filesPhrase(outcome.added)} to ${shown}. The chip is on your message.`;
  if (outcome.added > 0) return `Added ${filesPhrase(outcome.added)} to ${shown}. The chip is on your message. ${filesPhrase(outcome.refused.length + outcome.failed)} didn’t go in.`;
  return `Nothing was added to ${shown}.`;
};

// ---------------------------------------------------------------- the chip

const CHIP_TITLE_MAX = 200;
const DESIGN_TITLE_IN_CHIP_MAX = 80;
const NAMES_MAX = REFERENCES_FILES_MAX;

/** The design's title out of a references chip's own title ("Reference for <title>: 3 files"), so the heading names the design, not the chip. */
export const designTitleOfChip = (chipTitle: string): string => /^Reference for (.+): \d+ files?$/.exec(chipTitle)?.[1] ?? chipTitle;

/**
 * The chip Add puts on the composer: its text is what the agent reads (the design, the folder, each new file's
 * design-relative path and note, "Read them before your next change."), its data is what the dialog reads back
 * when the chip is clicked (`role: 'references'`, the slug and the file names). `stamp` makes each Add its own
 * chip, since the host replaces a chip that has the same `providerId` and `id`. Titles and names are agent-written
 * or the person's, so each is flattened to one line and clipped.
 */
export const referenceChip = (input: { slug: string; title: string; folder: string; added: readonly ReferenceView[]; stamp: number }): AttachIssueRequest => {
  const title = clip(stripDisplayControls(oneLine(input.title)), DESIGN_TITLE_IN_CHIP_MAX) || input.slug;
  const names = input.added.map((reference) => reference.name).slice(0, NAMES_MAX);
  const lines = [
    `Design: ${title} (folder name ${input.slug}). Its references are in ${stripDisplayControls(oneLine(input.folder))}.`,
    ...referenceListLines(input.added.map((reference) => ({ name: reference.name, note: reference.note, source: reference.source?.url ?? null }))),
  ];
  return {
    providerId: CHIP_PROVIDER_ID,
    id: `refs:${input.slug}:${input.stamp}`,
    title: clip(`Reference for ${title}: ${filesPhrase(input.added.length)}`, CHIP_TITLE_MAX),
    url: mentionUrlOf(input.slug),
    text: lines.join('\n'),
    data: { slug: input.slug, role: 'references', names },
  };
};

/** A note as it goes to the service: one line is not forced (a note may hold a break), but it is cut to the cap. */
export const noteOf = (text: string): string => text.trim().slice(0, REFERENCE_NOTE_MAX);
