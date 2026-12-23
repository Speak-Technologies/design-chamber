// The viewer's "More actions" menu, defined in one place. The rail's compact header carries the
// extra entries (continue, export, copy) because it has no room for buttons (Comments and Versions
// sit beside the title instead; Tweaks does too until the rail is narrower than NARROW_RAIL_QUERY,
// where it moves in here and the title gets its room back);
// the full-screen page shows those as toolbar buttons (Export holds ZIP, HTML and the pictures on a page and a canvas
// alike) and keeps only the design-level entries here.

import type { MenuEntry } from '../components/kit.ts';
import { PAGE_DATA_CLEAR_LABEL, PAGE_DATA_DISABLED_REASON, type PageDataEntry } from './page-state-model.ts';
import { READ_ALOUD_OFF } from './read-aloud-model.ts';
import { ASK_FOR_TWEAKS_LABEL } from './tweaks-model.ts';

/**
 * A rail narrower than this has no room for the Tweaks icon button beside the title (the title needs 120 px at
 * 320). `styles.css` hides the button under the same width; keep the two numbers together.
 */
export const NARROW_RAIL_QUERY = '(max-width: 359.98px)';

/** A rail at least this wide has room for words on Checks and the system chip, and for Present's chevron (rail.css). */
export const RAIL_WORDS_QUERY = '(min-width: 400px)';

export type ViewerMenuInput = {
  /** The rail viewer (compact header). */
  compact: boolean;
  isPage: boolean;
  /** The page's HTML is over the clipboard cap, so "Copy HTML" is offered disabled. */
  copyHtmlTooLarge: boolean;
  /** The design declares no tweaks (and no old version is on show): offer "Ask for tweaks", which fills the ask bar. */
  askForTweaks?: boolean;
  /** The rail is narrow and the design has tweaks: the menu item that stands in for the hidden Tweaks button, with its label. */
  railTweaks?: string | null;
  /** Saved page data: `enabled` or `disabled` shows "Clear saved page data" (before Rename), `hidden` or absent leaves it out. */
  pageData?: PageDataEntry;
  /** On a phone: leave out what acts on the computer that runs OpenChamber (see `withoutComputerOnly`). */
  phone?: boolean;
  /**
   * Present (Phase 3 AD-10) in the rail's menu, right after Continue in chat, at every width (from `NARROW_RAIL_QUERY` up the
   * header carries its icon as well; a phone has only this). `reason` set: offered off, saying why. Absent: not in the menu.
   * The full-screen page has its toolbar button instead and ignores it.
   */
  present?: { reason: string | null } | null;
  /** The size and direction choices of Present, under it: the rail has no chevron to hold them when it is narrow. */
  presentChoices?: readonly MenuEntry[];
  /** The rail's "Pins" while a canvas plays, with its tick (the page has a toggle in its toolbar). Absent: not offered. */
  pins?: { on: boolean } | null;
  /**
   * The rail's picture entries ("Export pictures…", "Export PDF…", requirement spec §14), right after the HTML export.
   * The full-screen page has them in its Export button's menu instead.
   */
  pictures?: readonly MenuEntry[];
  /**
   * The rail's "Hand off…" (requirement spec item 16), after the exports. Not computer-only: a phone starts the coding
   * chat too (the sheet hides the ZIP there). The full-screen page has a toolbar button and its Export menu instead.
   */
  handoff?: MenuEntry | null;
  /** A phone's way to the Layers drawer: its toolbar rows have no room for a button (Phase 4 WP-C5b UI). Off elsewhere. */
  layers?: boolean;
};

/**
 * Entries that act on the computer that runs OpenChamber, not on the phone in the user's hand: Reveal opens a
 * folder there, Export (a design's ZIP or HTML, a system's tokens) saves into that computer's export folder, Copy
 * path names a path on its disk (documentation/specs/native-extras.md §2.2), and a data page's Show in folder and
 * Download data do the same (Data technical §8). The service keeps every check; this only hides them.
 */
const COMPUTER_ONLY: ReadonlySet<string> = new Set(['reveal', 'zip', 'html', 'path', 'export', 'png', 'pdf', 'pptx', 'show-in-folder', 'download-data']);

/** The data page's export rows (`model/data-export-model.ts`): files written on the computer, so a phone never starts one. */
const DATA_EXPORT_ROW = /^data-(csv|html|png|pdf|zip)\b/;
const isComputerOnly = (id: string): boolean => COMPUTER_ONLY.has(id) || DATA_EXPORT_ROW.test(id);

const isSeparator = (entry: { id: string } | { separator: true } | undefined): boolean => entry !== undefined && 'separator' in entry;

/** A menu without the computer-only entries, and without the separators their removal leaves doubled or at an end. */
export const withoutComputerOnly = <T extends { id: string } | { separator: true }>(entries: readonly T[]): T[] => {
  const kept: T[] = [];
  for (const entry of entries) {
    if ('id' in entry && isComputerOnly(entry.id)) continue;
    if (isSeparator(entry) && (kept.length === 0 || isSeparator(kept.at(-1)))) continue;
    kept.push(entry);
  }
  while (isSeparator(kept.at(-1))) kept.pop();
  return kept;
};

const reveal: MenuEntry = { id: 'reveal', label: 'Show in folder' };
const addToFolder: MenuEntry = { id: 'add-to-folder', label: 'Add to folder…' };
const copyPath: MenuEntry = { id: 'path', label: 'Copy path' };
const rename: MenuEntry = { id: 'rename', label: 'Rename' };
const remove: MenuEntry = { id: 'delete', label: 'Delete…', destructive: true };
const askTweaks: MenuEntry = { id: 'ask-tweaks', label: ASK_FOR_TWEAKS_LABEL };

/** "Clear saved page data" while the design has some; off, with its reason, while an old version is on show. */
const clearPageData = (state: PageDataEntry | undefined): MenuEntry[] =>
  state === 'enabled' || state === 'disabled'
    ? [{ id: 'page-data', label: PAGE_DATA_CLEAR_LABEL, ...(state === 'disabled' ? { disabled: true, reason: PAGE_DATA_DISABLED_REASON } : {}) }]
    : [];

/** Design-level entries every viewer shows. */
const baseEntries = (pageData: PageDataEntry | undefined): MenuEntry[] => [addToFolder, reveal, copyPath, ...clearPageData(pageData), rename, { separator: true }, remove];

export const viewerMenuEntries = (input: ViewerMenuInput): MenuEntry[] => {
  const entries = allViewerEntries(input);
  return input.phone ? withoutComputerOnly(entries) : entries;
};

const allViewerEntries = (input: ViewerMenuInput): MenuEntry[] => {
  // A design with no knobs gets one way to ask for some, right after the chat link in the rail and first on the page.
  const ask: MenuEntry[] = input.askForTweaks ? [askTweaks] : [];
  if (input.compact) {
    return [
      { id: 'chat', label: 'Continue in chat' },
      ...(input.present ? [{ id: 'present', label: 'Present', ...(input.present.reason !== null ? { disabled: true, reason: input.present.reason } : {}) } satisfies MenuEntry] : []),
      ...(input.present ? (input.presentChoices ?? []) : []),
      ...(input.pins ? [{ id: 'pins', label: 'Pins', checked: input.pins.on } satisfies MenuEntry] : []),
      ...(input.railTweaks ? [{ id: 'tweaks', label: input.railTweaks } satisfies MenuEntry] : []),
      ...ask,
      // Phase 3 AD-15: the rail's way to the References drawer (the full-screen page has a toolbar button).
      { id: 'references', label: 'References' },
      ...(input.layers ? [{ id: 'layers', label: 'Layers' } satisfies MenuEntry] : []),
      { separator: true },
      { id: 'zip', label: 'Export ZIP' },
      { id: 'html', label: input.isPage ? 'Export single-file HTML' : 'Export screen as HTML…' },
      ...(input.pictures ?? []),
      ...(input.handoff ? [input.handoff] : []),
      ...(input.isPage ? [{ id: 'copy-html', label: 'Copy HTML', disabled: input.copyHtmlTooLarge, hint: input.copyHtmlTooLarge ? 'too large' : undefined } satisfies MenuEntry] : []),
      copyPath,
      addToFolder,
      reveal,
      ...clearPageData(input.pageData),
      rename,
      { separator: true },
      remove,
    ];
  }
  // The full-screen page and canvas both have an Export button for ZIP, HTML and pictures, so this menu keeps the design-level entries.
  const rest: MenuEntry[] = baseEntries(input.pageData);
  return input.askForTweaks ? [askTweaks, { separator: true }, ...rest] : rest;
};

// ---------------------------------------------------------------- the data page (Phase 4 Data WP-D1e)

export type DataMenuInput = {
  /** The rail or the phone (one header row: back, title, chat, Sources, ⋯). */
  compact: boolean;
  phone: boolean;
  /** The rail is narrower than `NARROW_RAIL_QUERY`: the Sources button leaves the bar and is here instead (spec "Rail"). */
  sourcesInMenu: boolean;
  /** Present (AD-D15) lives here on the rail and the phone; `reason` set: offered off, saying why. Absent: not offered. */
  present?: { reason: string | null } | null;
  /**
   * Read aloud (AD-D15). On the rail it is a menu entry (on the page the bar has its button, and the menu only says why it
   * is missing). `checking`: no entry yet. `no`: the entry is there, off, with the sentence for a device with no voice.
   */
  readAloud?: { support: 'checking' | 'yes' | 'no'; reading: boolean } | null;
  /**
   * The export rows (`dataExportEntries`), the last group of the rail's and the phone's menu; the full-screen page has its
   * Export button instead and ignores them. A phone's list is one off row (the rest would be dropped as computer only).
   */
  exports?: readonly MenuEntry[] | null;
};

/**
 * The data page's ⋯ menu. The full-screen page has Sources and Continue in chat in its bar, so this keeps the
 * page-level entries; the rail adds Continue in chat, and Sources when its button had to go. Rename, Delete and Add to
 * folder are on the library card until the library brings them to every type's viewer.
 */
export const dataViewerMenuEntries = (input: DataMenuInput): MenuEntry[] => {
  const page: MenuEntry[] = [reveal, copyPath];
  const read = input.readAloud ?? null;
  const readOff: MenuEntry = { id: 'read-aloud', label: 'Read aloud', disabled: true, reason: READ_ALOUD_OFF };
  const readEntry: MenuEntry | null = read === null || read.support === 'checking' ? null : read.support === 'no' ? readOff : input.compact ? { id: 'read-aloud', label: read.reading ? 'Stop reading' : 'Read aloud' } : null;
  const presentEntry: MenuEntry | null = input.compact && input.present ? { id: 'present', label: 'Present', ...(input.present.reason === null ? {} : { disabled: true, reason: input.present.reason }) } : null;
  const entries: MenuEntry[] = input.compact
    ? [{ id: 'chat', label: 'Continue in chat' }, ...(input.sourcesInMenu ? [{ id: 'sources', label: 'Sources' } satisfies MenuEntry] : []), ...(presentEntry ? [presentEntry] : []), ...(readEntry ? [readEntry] : []), { separator: true }, ...page, ...(input.exports && input.exports.length > 0 ? [{ separator: true } satisfies MenuEntry, ...input.exports] : [])]
    : [...(readEntry ? [readEntry, { separator: true } satisfies MenuEntry] : []), ...page];
  return input.phone ? withoutComputerOnly(entries) : entries;
};
