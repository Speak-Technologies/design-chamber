// What the Files view of the design system page does (Phase 4 S2, contract `documentation/specs/phase-4-s-f-ui-contract.md`).
// Pure: no DOM, no host. The service lists the files (`GET /systems/:id/files`) and moves them to the trash (the
// `files-trash` edit); this file holds what the panel decides on its own: how a name, a size and a use read, how the list is
// searched and sorted, which rows can be picked, what a request carries, and what each refusal says. Names are agent
// written: every one goes through `stripDisplayControls` and a cap before it is shown, and nothing here makes markup.

import type { SystemEditRequest, SystemFileKind, SystemFileRow, SystemFileUse, SystemFilesView } from '../../shared/api.ts';
import { stripDisplayControls, stripInvisible } from '../../shared/display-text.ts';
import { SYSTEM_BYTES_MAX, SYSTEM_FILES_MAX } from '../../shared/limits.ts';
import { SYSTEM_FILES_TOO_MANY_SENTENCE, SYSTEM_FILES_TRASH_MAX, SYSTEM_FILE_USED_BY_SHOWN } from '../../shared/system-files.ts';
import type { IconName } from '../components/icons.ts';
import { fileSize, plural } from './format.ts';

export { SYSTEM_FILES_TRASH_MAX };

// ---- words ----

export const FILES_TITLE = 'Files';
export const FILES_EMPTY = 'No files yet. Drop pictures, video or PDFs on an asset group above, or ask the agent to add some.';
export const FILES_EMPTY_LOCKED = 'No files yet. Ask the agent to add some.';
export const FILES_NONE_MATCH = 'No file matches. Clear the search or the filters to see them all.';
export const FILES_LOADING = 'Reading the files…';
export const FILES_FAILED = 'The files didn’t load.';
export const FILES_NOT_MOVABLE = 'Design Chamber can’t move this file. Remove it in your file manager.';
export const FILES_NOT_MOVABLE_SHORT = 'Can’t be moved here';
export const FILES_NO_NAME = 'Unnamed file';
export const FILES_STALE_ACTION = 'Reload the files';
export const FILES_UNDO_GONE = 'Undo is no longer available. The files are in the trash in your Designs folder.';
export const FILES_UNDO_FAILED = 'Couldn’t undo that.';
export const SELECT_CAPPED = SYSTEM_FILES_TOO_MANY_SENTENCE;
/** The Undo window, in the service's words and in ms (`documentation/features/design-systems.md`). */
export const FILES_UNDO_MS = 30 * 60 * 1000;
/** The longest a file or design name is drawn before it is cut with an ellipsis. */
export const NAME_SHOWN_MAX = 80;
export const SEARCH_MAX = 80;

/** The reason a read only system shows where the trash would be. */
export const readOnlyFilesLine = (systemName: string, home: string): string => `${systemName} lives in ${home}. Files are listed here. Remove them there, or ask the agent.`;

// ---- names ----

/** A name as it is drawn: display controls and bidi marks out, one line, cut at `NAME_SHOWN_MAX` characters. */
export const shownText = (raw: string, max: number = NAME_SHOWN_MAX): string => {
  // Line breaks and tabs become spaces first (`stripDisplayControls` would join the words around them).
  const clean = stripDisplayControls(raw.replace(/[\t\r\n\u2028\u2029]+/g, ' ')).replace(/\s+/g, ' ').trim();
  // A name of nothing but characters nobody can see is no name at all.
  if (stripInvisible(clean) === '') return '';
  const points = [...clean];
  return points.length > max ? `${points.slice(0, max - 1).join('')}…` : clean;
};

export const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/**
 * A sentence the service built about these files (the used-file question, the "Moved ..." line, a refusal): each file's own
 * name in it is swapped for the cleaned and cut name the rows show, and the rest has its display controls taken out, so a
 * name with a direction override can't turn the question around and a 500-character name can't fill the page.
 */
export const cleanFileSentence = (sentence: string, paths: readonly string[]): string => {
  const names = [...new Set(paths.map(baseOf))].filter((name) => name !== '').sort((a, b) => b.length - a.length);
  let out = sentence;
  for (const name of names) out = out.split(name).join(fileName(`x/${name}`));
  return shownText(out, 600);
};

/** The file's own name, as drawn. Never empty: a name of nothing but hidden characters reads "Unnamed file". */
export const fileName = (path: string): string => {
  const shown = shownText(baseOf(path));
  return shown === '' ? FILES_NO_NAME : shown;
};
/** The folder it sits in ("assets/logos"), as drawn. */
export const fileFolder = (path: string): string => shownText(folderOf(path), 60);

// ---- kinds ----

export const KIND_WORD: Readonly<Record<SystemFileKind, string>> = Object.freeze({
  font: 'Font',
  logo: 'Logo',
  icon: 'Icon',
  picture: 'Picture',
  video: 'Video',
  pdf: 'PDF',
  source: 'Source file',
  reference: 'Reference',
  other: 'Other',
});
/** The same kinds in the plural, for the filter. */
export const KIND_PLURAL: Readonly<Record<SystemFileKind, string>> = Object.freeze({
  font: 'Fonts',
  logo: 'Logos',
  icon: 'Icons',
  picture: 'Pictures',
  video: 'Videos',
  pdf: 'PDFs',
  source: 'Source files',
  reference: 'References',
  other: 'Other files',
});
export const KIND_ICON: Readonly<Record<SystemFileKind, IconName>> = Object.freeze({
  font: 'text',
  logo: 'image',
  icon: 'tiles',
  picture: 'image',
  video: 'play',
  pdf: 'document',
  source: 'page',
  reference: 'link',
  other: 'unknown',
});
export const KIND_ORDER: readonly SystemFileKind[] = Object.freeze(['font', 'logo', 'icon', 'picture', 'video', 'pdf', 'source', 'reference', 'other']);

export type KindChoice = 'all' | SystemFileKind;
/** The kinds the list holds, in the filter's order, each with how many. */
export const kindChoices = (files: readonly SystemFileRow[]): Array<{ id: KindChoice; label: string }> => {
  const counts = new Map<SystemFileKind, number>();
  for (const file of files) counts.set(file.kind, (counts.get(file.kind) ?? 0) + 1);
  return [{ id: 'all', label: 'All kinds' }, ...KIND_ORDER.filter((kind) => counts.has(kind)).map((kind) => ({ id: kind as KindChoice, label: `${KIND_PLURAL[kind]} (${counts.get(kind) ?? 0})` }))];
};

// ---- totals ----

const MIB = 1024 * 1024;
/** A byte count in megabytes the way the 256 MB limit is counted (1,048,576 bytes), under a megabyte in KB. */
const limitSize = (bytes: number, locale: string): string => {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < MIB) return fileSize(safe, locale);
  const value = safe / MIB;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} MB`;
};
/** "212 files, 48 MB of 256 MB". The limit is counted in 1,048,576 byte megabytes, so the total is too. */
export const totalsText = (totals: SystemFilesView['totals'], locale: string): string => `${plural(totals.files, 'file')}, ${limitSize(totals.bytes, locale)} of ${limitSize(totals.maxBytes > 0 ? totals.maxBytes : SYSTEM_BYTES_MAX, locale)}`;
/** The bar's width: how much of the byte limit is used (whole percent, at least 1 when anything is there). */
export const totalsPercent = (totals: SystemFilesView['totals']): number => {
  const max = totals.maxBytes > 0 ? totals.maxBytes : SYSTEM_BYTES_MAX;
  if (totals.bytes <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round((totals.bytes / max) * 100)));
};
/** The file count's limit, said when it is close ("980 of 1,000 files"): empty text when there is room. */
export const countLimitNote = (totals: SystemFilesView['totals']): string => {
  const max = totals.maxFiles > 0 ? totals.maxFiles : SYSTEM_FILES_MAX;
  return totals.files >= max * 0.9 ? `${totals.files.toLocaleString('en-US')} of ${max.toLocaleString('en-US')} files` : '';
};

// ---- uses ----

const clip = (text: string, max = 40): string => shownText(text, max);

/** One use in a few words ("Inter font", "Logos group", "token --brand-logo"); the service's longer sentence is for the question. */
export const useWords = (use: SystemFileUse): string => {
  switch (use.kind) {
    case 'font':
      return `${clip(use.family)} font`;
    case 'logo':
      return `${clip(use.variant)} logo`;
    case 'icon':
      return `${clip(use.name)} icon`;
    case 'group':
      return `${clip(use.name)} group`;
    case 'token':
      return `token ${clip(use.name)}`;
    case 'example':
      return `${clip(use.name)} example`;
  }
};

/** What uses the file inside the system: "Not used", or "Used in Logos group, mark logo and 1 more". */
export const usesLine = (row: Pick<SystemFileRow, 'uses'>): string => {
  if (row.uses.length === 0) return 'Not used';
  const shown = row.uses.slice(0, 2).map(useWords);
  const more = row.uses.length - shown.length;
  return `Used in ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
};

/** "Used by 3 designs": the designs whose copy carries the file. Null when none does. */
export const usedByText = (row: Pick<SystemFileRow, 'usedByCount'>): string | null => (row.usedByCount === 0 ? null : `Used by ${plural(row.usedByCount, 'design')}`);

/** The designs that carry the file, as drawn, and how many more there are than are named. */
export const usedByList = (row: Pick<SystemFileRow, 'usedBy' | 'usedByCount'>): { titles: string[]; more: number } => {
  const titles = row.usedBy.slice(0, SYSTEM_FILE_USED_BY_SHOWN).map((one) => shownText(one.title, 60) || one.slug);
  return { titles, more: Math.max(0, row.usedByCount - titles.length) };
};

/** The row's one accessible line: name, kind, size, use. Read when the row is focused. */
export const rowLabel = (row: SystemFileRow, locale: string): string =>
  [fileName(row.path), KIND_WORD[row.kind], fileSize(row.bytes, locale), usesLine(row), usedByText(row), row.movable ? null : FILES_NOT_MOVABLE_SHORT].filter((part): part is string => part !== null).join('. ');

// ---- search, filter, sort ----

export type FileSort = 'name' | 'size' | 'kind' | 'used';
export const FILE_SORTS: ReadonlyArray<{ id: FileSort; label: string }> = Object.freeze([
  { id: 'name', label: 'Name' },
  { id: 'size', label: 'Largest first' },
  { id: 'kind', label: 'Kind' },
  { id: 'used', label: 'Most used' },
]);
export type FileFilter = { query: string; kind: KindChoice; unusedOnly: boolean };
export const NO_FILTER: FileFilter = Object.freeze({ query: '', kind: 'all', unusedOnly: false });
export const isFiltered = (filter: FileFilter): boolean => filter.query.trim() !== '' || filter.kind !== 'all' || filter.unusedOnly;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: SystemFileRow, b: SystemFileRow): number => collator.compare(fileName(a.path), fileName(b.path)) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const useCount = (row: SystemFileRow): number => row.usedByCount + row.uses.length;

export const sortFiles = (files: readonly SystemFileRow[], sort: FileSort): SystemFileRow[] => {
  const list = [...files];
  if (sort === 'size') return list.sort((a, b) => b.bytes - a.bytes || byName(a, b));
  if (sort === 'kind') return list.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byName(a, b));
  if (sort === 'used') return list.sort((a, b) => useCount(b) - useCount(a) || byName(a, b));
  return list.sort(byName);
};

export const filterFiles = (files: readonly SystemFileRow[], filter: FileFilter): SystemFileRow[] => {
  const query = shownText(filter.query, SEARCH_MAX).toLowerCase();
  return files.filter((row) => {
    if (filter.kind !== 'all' && row.kind !== filter.kind) return false;
    if (filter.unusedOnly && (row.uses.length > 0 || row.usedByCount > 0)) return false;
    if (query === '') return true;
    return fileName(row.path).toLowerCase().includes(query) || shownText(row.path, 200).toLowerCase().includes(query);
  });
};

/** The rows as the list shows them. */
export const visibleFiles = (files: readonly SystemFileRow[], filter: FileFilter, sort: FileSort): SystemFileRow[] => sortFiles(filterFiles(files, filter), sort);

// ---- picking ----

/** Whether Move to trash can take the row: the service says so, and a read only system takes none. */
export const pickable = (row: SystemFileRow, readOnly: boolean): boolean => !readOnly && row.movable;

export const toggled = (selected: ReadonlySet<string>, path: string): Set<string> => {
  const next = new Set(selected);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
};

/** Whether picking one more stays inside what one request may carry. */
export const canPickMore = (selected: ReadonlySet<string>): boolean => selected.size < SYSTEM_FILES_TRASH_MAX;

/** Every pickable row in view, up to the request limit; `capped` says the rest were left out. Rows already picked count first. */
export const selectAllShown = (shown: readonly SystemFileRow[], selected: ReadonlySet<string>, readOnly: boolean): { selected: Set<string>; capped: boolean } => {
  const next = new Set(selected);
  let capped = false;
  for (const row of shown) {
    if (!pickable(row, readOnly) || next.has(row.path)) continue;
    if (next.size >= SYSTEM_FILES_TRASH_MAX) {
      capped = true;
      break;
    }
    next.add(row.path);
  }
  return { selected: next, capped };
};

/** What is left of the picks once the list is read again: files that are gone or can't be moved any more drop out. */
export const keepPicked = (selected: ReadonlySet<string>, files: readonly SystemFileRow[], readOnly: boolean): Set<string> => {
  const live = new Map(files.map((row) => [row.path, row] as const));
  const next = new Set<string>();
  for (const path of selected) {
    const row = live.get(path);
    if (row !== undefined && pickable(row, readOnly)) next.add(path);
  }
  return next;
};

/** How many of the shown rows are picked, for the select-all box: none, some, all of the pickable ones. */
export const pickState = (shown: readonly SystemFileRow[], selected: ReadonlySet<string>, readOnly: boolean): 'none' | 'some' | 'all' => {
  const pickableShown = shown.filter((row) => pickable(row, readOnly));
  const hit = pickableShown.filter((row) => selected.has(row.path)).length;
  return hit === 0 ? 'none' : hit === pickableShown.length ? 'all' : 'some';
};

/** The list without the files that just went to the trash, its totals counted down, until the next read says the same. */
export const withoutFiles = (view: SystemFilesView, gone: ReadonlySet<string>): SystemFilesView => {
  const files = view.files.filter((row) => !gone.has(row.path));
  const bytes = view.files.filter((row) => gone.has(row.path)).reduce((sum, row) => sum + row.bytes, 0);
  return { ...view, files, totals: { ...view.totals, files: Math.max(0, view.totals.files - (view.files.length - files.length)), bytes: Math.max(0, view.totals.bytes - bytes) } };
};

// ---- the request ----

/** The `files-trash` body for the picked rows, each with the stamp the list showed (a file that changed since is refused as stale). */
export const trashBody = (files: readonly SystemFileRow[], selected: ReadonlySet<string>, confirmUsed: boolean): Extract<SystemEditRequest, { op: 'files-trash' }> => ({
  op: 'files-trash',
  files: files.filter((row) => selected.has(row.path)).map((row) => ({ path: row.path, stamp: { size: row.stamp.size, mtime: row.stamp.mtime } })),
  confirmUsed,
});

/** The rows picked that something still uses, so the question can say which. */
export const usedAmong = (files: readonly SystemFileRow[], selected: ReadonlySet<string>): SystemFileRow[] => files.filter((row) => selected.has(row.path) && (row.uses.length > 0 || row.usedByCount > 0));

/** The designs that carry any of the picked files, once each (a design is named once however many files it carries), capped. */
export const designsAmong = (files: readonly SystemFileRow[], selected: ReadonlySet<string>): { titles: string[]; more: number } => {
  const seen = new Map<string, string>();
  let extra = 0;
  for (const row of files) {
    if (!selected.has(row.path)) continue;
    for (const one of row.usedBy) if (!seen.has(one.slug)) seen.set(one.slug, shownText(one.title, 60) || one.slug);
    extra += Math.max(0, row.usedByCount - row.usedBy.length);
  }
  const titles = [...seen.values()].slice(0, SYSTEM_FILE_USED_BY_SHOWN);
  return { titles, more: Math.max(0, seen.size - titles.length) + extra };
};

/** "mark.svg and 2 more" for a list of picked files. */
export const pickedNames = (files: readonly SystemFileRow[], selected: ReadonlySet<string>): string => {
  const rows = files.filter((row) => selected.has(row.path));
  const names = rows.slice(0, 2).map((row) => fileName(row.path));
  const more = rows.length - names.length;
  return `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
};

export const trashButtonLabel = (count: number): string => (count === 1 ? 'Move 1 file to trash' : `Move ${count} files to trash`);
export const pickedText = (count: number): string => (count === 0 ? 'Pick files to move them to the trash.' : `${plural(count, 'file')} picked`);

// ---- what the service answered ----

export type TrashFailure =
  /** A used file: show the service's question, keep the picks. */
  | { kind: 'ask'; sentence: string }
  /** The files changed meanwhile: keep the picks, offer to read the list again. */
  | { kind: 'stale'; sentence: string }
  | { kind: 'other'; sentence: string };

/** Sorts a refusal of `files-trash` by its code: `conflict` is the question, `stale` is a list that went old. */
export const trashFailure = (code: string, message: string): TrashFailure => {
  if (code === 'conflict') return { kind: 'ask', sentence: message };
  if (code === 'stale') return { kind: 'stale', sentence: message };
  return { kind: 'other', sentence: message };
};

/** "Moved mark.svg to the trash" in the notice: the service's label, with the version notice after it when one was sent. */
export const movedBody = (label: string, detail: string | undefined): string => (detail === undefined || detail === '' ? label : `${label}. ${detail}`);

// ---- the Undo window ----

export type RecentMove = { editId: string; label: string; detail: string; at: number };

/** Whether the Undo of a move is still on offer at `now` (30 minutes from the move). */
export const undoOpen = (move: RecentMove, now: number): boolean => now - move.at < FILES_UNDO_MS;
/** ms until the Undo window closes (0 or less: closed). */
export const undoRemaining = (move: RecentMove, now: number): number => move.at + FILES_UNDO_MS - now;

/** "Moved mark.svg to the trash." with how long Undo lasts, or the plain sentence once it is gone. */
export const recentMoveLine = (move: RecentMove, now: number): string => (undoOpen(move, now) ? `${move.label}.` : `${move.label}. ${FILES_UNDO_GONE}`);
