// The Find and Replace bar's view-model (Phase 4 WP-C6 UI; documentation/specs/phase-4-c6-ui-contract.md). Pure: which files a search
// covers, the search itself over the sources the page read (the shared `findInSource` and `findInText`, the same rules the service
// counts with), the list the bar draws (a group per screen, then the notes), the match in context, the two requests (Replace one place,
// Replace all) and the sentences. The feature reads the files and sends the requests; nothing here touches the DOM or the network.
//
// What the user drew over the screens (drawings.json; rail-parity-and-canvas-tools.md, Part T, T6) is searched with `searchDrawings` and
// kept in `FindSearch.drawings`. Its places are ordinary `match` items of the file `drawings.json`, grouped as "Drawing on <wall>", with
// `drawing` saying which wall and drawing to bring into view; the list, the steps, the totals and both requests take them as they are.

import type { EditRequest } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import { DRAWINGS_FILE } from '../../shared/drawings.ts';
import { findInDrawings, type DrawingMatch } from '../../shared/find-drawings.ts';
import { noteTextsOf, type NoteText } from '../../shared/find-notes.ts';
import { findInSource, findInText, findTextProblem, FIND_MATCHES_MAX, type FindMatch, type FindOptions, type FindResult } from '../../shared/find-text.ts';
import { LAYOUT_FILE, type LayoutJson } from '../../shared/layout-json.ts';
import { decodeText, escapeText } from '../../shared/source-edit.ts';
import type { AgentWall, Screen, Viewport } from '../../shared/types.ts';
import { resolveWalls, screensOfWall } from '../../shared/walls.ts';

export type ReplaceTextRequest = Extract<EditRequest, { op: 'replace-text' }>;

export type FindScope = 'screen' | 'wall' | 'all';

/** Files one Replace may touch: every screen, layout.json and drawings.json (the service's cap). */
export const FIND_FILES_MAX = 122;
/** Characters of the match's surroundings the list shows on each side, and of the match itself. */
export const CONTEXT_SIDE = 26;
export const CONTEXT_MATCH = 60;
/** Raw source characters looked at on each side before the text is decoded and shortened. */
const CONTEXT_RAW = 160;
/** Row height of the results list, px: fixed, so a long list is a window of rows. */
export const ROW_PX = 36;
export const ROW_PX_TOUCH = 44;
/** How long typing waits before the search runs, ms. */
export const FIND_TYPING_MS = 220;

export const FIND_COPY = {
  title: 'Find and replace',
  open: 'Find',
  findLabel: 'Find',
  replaceLabel: 'Replace with',
  matchCase: 'Match case',
  wholeWord: 'Whole word',
  scopeLabel: 'Look in',
  scope: { screen: 'This screen', wall: 'This wall', all: 'All walls', page: 'This page' } as Record<FindScope | 'page', string>,
  close: 'Close find',
  next: 'Next match',
  previous: 'Previous match',
  replaceOne: 'Replace',
  replaceAll: 'Replace all',
  searchAgain: 'Search again',
  idle: 'Type what to find. Only the words people read are searched, never the code.',
  searching: 'Searching…',
  noScreens: 'This canvas has no screens yet. When the agent adds some, you can search them here.',
  none: (find: string): string => `Nothing matches “${clip(find, 40)}”.`,
  capped: 'More than 10,000 places. Narrow the search.',
  tooLong: 'That’s too long to find or replace here. Ask the agent instead.',
  characters: 'That text has characters that can’t be saved.',
  failedRead: 'Design Chamber couldn’t search these screens:',
  serviceDown: 'Design Chamber couldn’t read the screens. Check that the local service is running, then search again.',
  viewing: 'You’re viewing an old version. Go back to the current design to replace text.',
  phone: 'Replacing text is on a computer. You can still look through the matches here.',
  agentWorking: 'The agent is working on this design. It may write over your change.',
  lockedNote: 'Parts you locked in Layers stay as they are.',
  drawingsTitle: 'Drawings',
  failedDrawings: 'Design Chamber couldn’t search the drawings.',
  allLocked: 'Every match is locked. Unlock it to change it.',
  drawingOn: (wall: string): string => `Drawing on ${wall}`,
  noteHint: 'Notes: change the note itself to replace one place.',
  stale: 'A file changed since you searched. Search again; nothing was replaced.',
  unsavedDrawings: 'Nothing was replaced, because your last changes to the drawings aren’t saved yet. Once they are saved, replace again.',
  results: 'Matches',
  group: (title: string, count: number): string => `${title}, ${count} ${count === 1 ? 'place' : 'places'}`,
} as const;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

// ---------------------------------------------------------------- what is searched

/** One file a search covers: a screen (`screens/<id>.html`), or a page's entry. */
export type FindFile = { file: string; screen: string | null; title: string };

export type ScopeInput = {
  page: boolean;
  scope: FindScope;
  /** The design's screens, sizes and the agent's walls (design.json): the walls are read the way the wall reads them. */
  design: { screens: readonly Screen[]; viewports: readonly Viewport[]; walls?: readonly AgentWall[] };
  /** layout.json as read (the user's walls and which wall each screen is on). */
  layout: LayoutJson | null;
  /** The open wall. */
  wall: string | null;
  /** The screen "This screen" means: the one the user last picked or centred. */
  screen: string | null;
  entry: string;
  title: string;
};

const fileOf = (screen: Screen): string => screen.file ?? `screens/${screen.id}.html`;
const asFile = (screen: Screen): FindFile => ({ file: fileOf(screen), screen: screen.id, title: cleanTitle(screen.title) });

/** A screen's name as the list shows it: control and bidi characters removed, one line, capped. */
export const cleanTitle = (title: string): string => clip(stripDisplayControls(title).replace(/\s+/g, ' ').trim(), 60);

/** The files a search covers. A page has one; "This screen" falls back to the first screen of the wall when none is picked. */
export const scopeFiles = (input: ScopeInput): FindFile[] => {
  if (input.page) return [{ file: input.entry, screen: null, title: cleanTitle(input.title) }];
  const { screens } = input.design;
  const resolution = resolveWalls(input.design, input.layout);
  const open = input.wall !== null && resolution.walls.some((one) => one.id === input.wall) ? input.wall : resolution.home;
  if (input.scope === 'all') return screens.map(asFile);
  const onWall = screensOfWall(screens, resolution, open);
  if (input.scope === 'wall') return onWall.map(asFile);
  const one = onWall.find((screen) => screen.id === input.screen) ?? screens.find((screen) => screen.id === input.screen) ?? onWall[0];
  return one === undefined ? [] : [asFile(one)];
};

/** The scopes to offer: a page has none to pick; one wall has no "All walls". */
export const scopeOptions = (input: { page: boolean; wallCount: number }): FindScope[] => (input.page ? [] : input.wallCount > 1 ? ['screen', 'wall', 'all'] : ['screen', 'wall']);

/** The words after the scope picker's name: what is covered, said in the bar's own terms. */
export const scopeLabel = (page: boolean, scope: FindScope): string => FIND_COPY.scope[page ? 'page' : scope];

// ---------------------------------------------------------------- the query

export type FindQuery = { find: string; replace: string; matchCase: boolean; wholeWord: boolean };

export const optionsOf = (query: FindQuery): FindOptions => ({ matchCase: query.matchCase, wholeWord: query.wholeWord });

/** What is wrong with what was typed. `idle`: nothing to look for yet (no sentence); the others say what to change. */
export type QueryProblem = { kind: 'idle' } | { kind: 'find' | 'replace'; sentence: string };

export const queryProblem = (query: FindQuery): QueryProblem | null => {
  const find = findTextProblem(query.find, 'find');
  if (find === 'empty') return { kind: 'idle' };
  if (find !== null) return { kind: 'find', sentence: find === 'long' ? FIND_COPY.tooLong : FIND_COPY.characters };
  const replace = findTextProblem(query.replace, 'replace');
  if (replace !== null) return { kind: 'replace', sentence: replace === 'long' ? FIND_COPY.tooLong : FIND_COPY.characters };
  return null;
};

// ---------------------------------------------------------------- the search

/** What the page read of one file: its text and the `sha256` it will send as that file's `base`, or why it could not. */
export type FileRead = { file: FindFile; sha: string; text: string } | { file: FindFile; error: string };

export type FileHits = { file: FindFile; sha: string; text: string; result: FindResult; unlocked: number };
export type NoteHit = { note: NoteText; count: number };
/** The places in the canvas's drawings on the walls searched. `sha` is the file's hash as it was read; `walls` as the request sends them. */
export type DrawingHits = { sha: string; walls: { id: string; name: string }[]; matches: DrawingMatch[]; unlocked: number; capped: boolean };
/** drawings.json as `readDrawingsForFind` (src/guest/drawings/source.ts) answers it: the file, why it could not be read, or null for a service without drawings. */
export type DrawingsRead = { sha: string; board: BoardFile } | { error: string } | null;

export type FindSearch = {
  /** The words and options this search ran with: both requests are built from them, never from what the fields say now. */
  query: FindQuery;
  files: FileHits[];
  /** Files that answered an error: listed, never silently skipped. */
  failed: { file: FindFile; error: string }[];
  notes: NoteHit[];
  /** layout.json's hash, kept when any note matched; null when there is none yet. */
  layoutSha: string | null;
  /** From `searchDrawings`; null or absent when nothing drawn matched, or drawings are not searched here. */
  drawings?: DrawingHits | null;
};

/** The selectors of the locked parts of a screen (layout.json `locks.elements`). */
export const locksOfScreen = (layout: LayoutJson | null, screen: string | null): string[] =>
  screen === null ? [] : (layout?.locks?.elements ?? []).filter((lock) => lock.screen === screen).map((lock) => lock.anchor.selector);

export const searchFiles = (reads: readonly FileRead[], query: FindQuery, layout: LayoutJson | null): { files: FileHits[]; failed: FindSearch['failed'] } => {
  const options = optionsOf(query);
  const files: FileHits[] = [];
  const failed: FindSearch['failed'] = [];
  for (const read of reads) {
    if ('error' in read) {
      failed.push({ file: read.file, error: read.error });
      continue;
    }
    const result = findInSource(read.text, query.find, options, locksOfScreen(layout, read.file.screen));
    if (result.matches.length === 0 && !result.capped && result.unreadable === 0) continue;
    files.push({ file: read.file, sha: read.sha, text: read.text, result, unlocked: result.matches.filter((match) => !match.locked).length });
  }
  return { files, failed };
};

/** Notes and stickies that hold the text. "This wall" keeps a note on that wall, one with no wall, or one on a wall the design lacks. */
export const searchNotes = (input: { layout: LayoutJson | null; agentNotes: readonly { id: string; kind: string; wall?: string; text: string }[]; query: FindQuery; scope: FindScope; wall: string | null; wallIds: readonly string[] }): NoteHit[] => {
  if (input.scope === 'screen') return [];
  const options = optionsOf(input.query);
  const out: NoteHit[] = [];
  for (const note of noteTextsOf(input.layout, input.agentNotes)) {
    if (input.scope === 'wall' && note.wall !== null && input.wall !== null && note.wall !== input.wall && input.wallIds.includes(note.wall)) continue;
    const count = findInText(note.text, input.query.find, options).matches.length;
    if (count > 0) out.push({ note, count });
  }
  return out;
};

/**
 * The canvas's drawings that hold the text: on the open wall for "This wall", on every wall of the design for "All walls", none for "This
 * screen" (a drawing is over the wall, not in a screen). `failed` goes with the search's other failed files, so a drawings file that can't
 * be read is said, never skipped in silence.
 */
export const searchDrawings = (input: { read: DrawingsRead; query: FindQuery; scope: FindScope; wall: string | null; walls: readonly { id: string; name: string }[] }): { drawings: DrawingHits | null; failed: FindSearch['failed'] } => {
  const { read, query, scope } = input;
  if (scope === 'screen' || read === null) return { drawings: null, failed: [] };
  if ('error' in read) return { drawings: null, failed: [{ file: { file: DRAWINGS_FILE, screen: null, title: FIND_COPY.drawingsTitle }, error: read.error }] };
  const searched = scope === 'all' ? input.walls : input.walls.filter((wall) => wall.id === (input.wall ?? input.walls[0]?.id));
  // Only walls with drawings are sent: a wall nobody drew on has nothing to replace.
  const walls = searched.filter((wall) => read.board.pages.some((page) => page.id === wall.id)).map(({ id, name }) => ({ id, name }));
  const { matches, capped } = findInDrawings(read.board, walls.map((wall) => wall.id), query.find, optionsOf(query));
  if (matches.length === 0 && !capped) return { drawings: null, failed: [] };
  return { drawings: { sha: read.sha, walls, matches, unlocked: matches.filter((match) => !match.locked).length, capped }, failed: [] };
};

// ---------------------------------------------------------------- the list

export type Context = { before: string; match: string; after: string };

/** A place in a drawing as a list match: its offsets are in the drawing's plain words, not in a source. */
export type DrawingListMatch = FindMatch & { plain: true };

export type FindItem =
  /** `drawing`: the place is in drawings.json (`file.file`): the wall and drawing to show. Absent for a screen. */
  | { kind: 'match'; key: string; file: FindFile; index: number; match: FindMatch | DrawingListMatch; text: string; drawing?: DrawingMatch }
  | { kind: 'note'; key: string; note: NoteText; count: number };

export type ListRow = { kind: 'group'; key: string; title: string; count: number; locked: number; failed?: false } | { kind: 'item'; key: string; item: FindItem };

/** A drawing's place in the list: by drawing, cell and offset, so a quiet search keeps the step where it was. */
const drawingKey = (match: DrawingMatch): string => `d:${match.item}:${match.place.kind === 'cell' ? `${match.place.row},${match.place.col}` : match.place.kind}:${match.from}`;

/** Each wall's drawings under "Drawing on <wall>"; `index` counts through all of them, as the request's `at` does. */
const drawingRows = (hits: DrawingHits): ListRow[] => {
  const names = new Map(hits.walls.map((wall) => [wall.id, wall.name]));
  const groups = new Map<string, { row: Extract<ListRow, { kind: 'group' }>; items: ListRow[]; file: FindFile }>();
  hits.matches.forEach((drawing, index) => {
    const { wall, from, to, text, locked, plain } = drawing;
    let group = groups.get(wall);
    if (group === undefined) {
      const title = FIND_COPY.drawingOn(cleanTitle(names.get(wall) ?? wall));
      group = { row: { kind: 'group', key: `g:d:${wall}`, title, count: 0, locked: 0 }, items: [], file: { file: DRAWINGS_FILE, screen: null, title } };
      groups.set(wall, group);
    }
    group.row.count += 1;
    if (locked) group.row.locked += 1;
    const key = drawingKey(drawing);
    group.items.push({ kind: 'item', key, item: { kind: 'match', key, file: group.file, index, match: { from, to, element: -1, selector: null, text, locked, plain: true }, text: plain, drawing } });
  });
  return [...groups.values()].flatMap((group) => [group.row, ...group.items]);
};

/** The flat rows the bar draws: a header per screen with matches, then its matches; the drawings by wall; the notes under one header. */
export const listRows = (search: FindSearch): ListRow[] => {
  const rows: ListRow[] = [];
  for (const hit of search.files) {
    rows.push({ kind: 'group', key: `g:${hit.file.file}`, title: hit.file.title, count: hit.result.matches.length, locked: hit.result.matches.length - hit.unlocked });
    hit.result.matches.forEach((match, index) => rows.push({ kind: 'item', key: `m:${hit.file.file}:${index}`, item: { kind: 'match', key: `m:${hit.file.file}:${index}`, file: hit.file, index, match, text: hit.text } }));
  }
  for (const row of search.drawings === undefined || search.drawings === null ? [] : drawingRows(search.drawings)) rows.push(row);
  if (search.notes.length > 0) {
    rows.push({ kind: 'group', key: 'g:notes', title: 'Notes', count: search.notes.reduce((sum, hit) => sum + hit.count, 0), locked: 0 });
    for (const hit of search.notes) rows.push({ kind: 'item', key: `n:${hit.note.id}`, item: { kind: 'note', key: `n:${hit.note.id}`, note: hit.note, count: hit.count } });
  }
  return rows;
};

/** The steppable items, in list order (what Next and Previous walk). */
export const itemsOf = (rows: readonly ListRow[]): FindItem[] => rows.flatMap((row) => (row.kind === 'item' ? [row.item] : []));

/** The next or previous index, wrapping at the ends; -1 when there is nothing to step to. */
export const stepIndex = (current: number, delta: 1 | -1, total: number): number => {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return delta === 1 ? 0 : total - 1;
  return (current + delta + total) % total;
};

const lastPoint = (text: string, at: number): boolean => {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff;
};

/** The first `max` characters, never half of a surrogate pair. */
const headOf = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = lastPoint(text, max) ? max - 1 : max;
  return `${text.slice(0, cut)}…`;
};

/** The last `max` characters, never half of a surrogate pair. */
const tailOf = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const from = text.length - max;
  return `…${text.slice(lastPoint(text, from) ? from + 1 : from)}`;
};

const plainOf = (raw: string): string => stripDisplayControls(decodeText(raw, 0, raw.length)?.text ?? raw).replace(/\s+/g, ' ');

/** Plain words (never HTML) around a place, as one line. */
const plainContext = (text: string, at: { from: number; to: number }): Context => {
  const line = (part: string): string => stripDisplayControls(part).replace(/\s+/g, ' ');
  return {
    before: tailOf(line(text.slice(Math.max(0, at.from - CONTEXT_RAW), at.from)).replace(/^\s+/, ' '), CONTEXT_SIDE),
    match: headOf(line(text.slice(at.from, at.to)), CONTEXT_MATCH),
    after: headOf(line(text.slice(at.to, at.to + CONTEXT_RAW)).replace(/\s+$/, ' '), CONTEXT_SIDE),
  };
};

/**
 * A match with the words around it, as one line of plain text: the nearest tags end the context, references are decoded, controls removed.
 * A drawing's words are not HTML, so they are shown as they are.
 */
export const contextOf = (source: string, match: FindMatch | DrawingListMatch): Context => {
  if ('plain' in match) return plainContext(source, match);
  let left = source.slice(Math.max(0, match.from - CONTEXT_RAW), match.from);
  const open = left.lastIndexOf('>');
  if (open >= 0) left = left.slice(open + 1);
  let right = source.slice(match.to, Math.min(source.length, match.to + CONTEXT_RAW));
  const close = right.indexOf('<');
  if (close >= 0) right = right.slice(0, close);
  return { before: tailOf(plainOf(left).replace(/^\s+/, ' '), CONTEXT_SIDE), match: headOf(stripDisplayControls(match.text).replace(/\s+/g, ' '), CONTEXT_MATCH), after: headOf(plainOf(right).replace(/\s+$/, ' '), CONTEXT_SIDE) };
};

/** A note's text around its first match, the same shape. */
export const noteContextOf = (note: NoteText, query: FindQuery): Context => {
  const first = findInText(note.text, query.find, optionsOf(query)).matches[0];
  if (first === undefined) return { before: '', match: '', after: headOf(plainOf(note.text), CONTEXT_SIDE * 2) };
  return {
    before: tailOf(plainOf(note.text.slice(0, first.from)).replace(/^\s+/, ' '), CONTEXT_SIDE),
    match: headOf(plainOf(note.text.slice(first.from, first.to)), CONTEXT_MATCH),
    after: headOf(plainOf(note.text.slice(first.to)).replace(/\s+$/, ' '), CONTEXT_SIDE),
  };
};

/** What a row reads aloud: the screen, the words around the match, whether it is locked. */
export const itemName = (item: FindItem, context: Context): string => {
  const where = item.kind === 'match' ? item.file.title : 'Notes';
  const line = `${context.before}${context.match}${context.after}`.trim();
  const locked = item.kind === 'match' && item.match.locked ? '. Locked' : '';
  const more = item.kind === 'note' && item.count > 1 ? `. ${plural(item.count, 'place')} in this note` : '';
  return `${where}: ${line}${locked}${more}`;
};

// ---------------------------------------------------------------- totals and sentences

export type Totals = {
  /** Every place found, locked ones included. */
  places: number;
  /** The places Replace all would change: not locked, in screens and notes. */
  replaceable: number;
  locked: number;
  /** Screens (files) with at least one place, locked or not. */
  screens: number;
  notePlaces: number;
  /** Places in drawings, locked ones included. */
  drawingPlaces?: number;
  /** drawings.json could not be read (it is in `failed` too). */
  drawingsFailed?: boolean;
  capped: boolean;
  unreadable: number;
  failed: number;
};

export const totalsOf = (search: FindSearch): Totals => {
  let places = 0;
  let replaceable = 0;
  let screens = 0;
  let capped = false;
  let unreadable = 0;
  for (const hit of search.files) {
    places += hit.result.matches.length;
    replaceable += hit.unlocked;
    if (hit.result.matches.length > 0) screens += 1;
    capped = capped || hit.result.capped;
    unreadable += hit.result.unreadable;
  }
  const drawingPlaces = search.drawings?.matches.length ?? 0;
  places += drawingPlaces;
  replaceable += search.drawings?.unlocked ?? 0;
  capped = capped || search.drawings?.capped === true;
  const notePlaces = search.notes.reduce((sum, hit) => sum + hit.count, 0);
  return { places: places + notePlaces, replaceable: replaceable + notePlaces, locked: places - replaceable, screens, notePlaces, drawingPlaces, drawingsFailed: search.failed.some((one) => one.file.file === DRAWINGS_FILE), capped, unreadable, failed: search.failed.length };
};

/** "6 places on 3 screens" (and in drawings, and in notes). The count line under the fields. */
export const countLine = (totals: Totals): string => {
  if (totals.places === 0) return '';
  const drawingPlaces = totals.drawingPlaces ?? 0;
  const screenPlaces = totals.places - totals.notePlaces - drawingPlaces;
  const parts: string[] = [];
  if (screenPlaces > 0) parts.push(`${plural(screenPlaces, 'place')} on ${plural(Math.max(1, totals.screens), 'screen')}`);
  if (drawingPlaces > 0) parts.push(`${plural(drawingPlaces, 'place')} in drawings`);
  if (totals.notePlaces > 0) parts.push(`${plural(totals.notePlaces, 'place')} in notes`);
  return parts.join(', ');
};

/** The sentences under the count: locked parts that stay, places that couldn't be read, screens that couldn't be searched. */
export const noticeLines = (totals: Totals, failedTitles: readonly string[]): string[] => {
  const lines: string[] = [];
  if (totals.capped) lines.push(FIND_COPY.capped);
  if (totals.locked > 0) lines.push(`${plural(totals.locked, 'place')} in locked parts will stay as ${totals.locked === 1 ? 'it is' : 'they are'}.`);
  if (totals.unreadable > 0) lines.push(`${plural(totals.unreadable, 'place')} couldn’t be read.`);
  if (totals.drawingsFailed === true) lines.push(FIND_COPY.failedDrawings);
  if (failedTitles.length > 0) lines.push(`${FIND_COPY.failedRead} ${failedTitles.slice(0, 4).join(', ')}${failedTitles.length > 4 ? ` and ${failedTitles.length - 4} more` : ''}.`);
  return lines;
};

/** Replace all's label carries what it will do; it is off (with a reason) when it cannot. */
export type ReplaceAllView = { label: string; off: string | null };

export const replaceAllView = (totals: Totals, off: string | null): ReplaceAllView => ({
  label: totals.replaceable > 0 ? `${FIND_COPY.replaceAll} (${totals.replaceable.toLocaleString('en-US')})` : FIND_COPY.replaceAll,
  off: off ?? (totals.capped ? FIND_COPY.capped : totals.places === 0 ? 'Nothing to replace yet.' : totals.replaceable === 0 ? ((totals.drawingPlaces ?? 0) > 0 ? FIND_COPY.allLocked : 'Every match is in a locked part. Unlock it in Layers to change it.') : null),
});

// ---------------------------------------------------------------- the requests

// Both requests take the find text and the two options from `search.query` (what the list on show was found with) and only the
// replacement from `query` (the field now), so a half-changed option can never pair with an older list's index or count.

/** The files and notes Replace all would write, with the count it expects. Null when nothing can be replaced. */
export const replaceAllRequest = (search: FindSearch, query: FindQuery): ReplaceTextRequest | null => {
  const totals = totalsOf(search);
  if (totals.replaceable < 1 || totals.capped) return null;
  const files = search.files.filter((hit) => hit.unlocked > 0).map((hit) => ({ file: hit.file.file, base: hit.sha }));
  const notes = search.notes.map((hit) => hit.note.id);
  if (notes.length > 0 && search.layoutSha !== null) files.push({ file: LAYOUT_FILE, base: search.layoutSha });
  const drawings = search.drawings !== undefined && search.drawings !== null && search.drawings.unlocked > 0 ? search.drawings : null;
  if (drawings !== null) files.push({ file: DRAWINGS_FILE, base: drawings.sha });
  if (files.length > FIND_FILES_MAX || (files.length === 0 && notes.length === 0)) return null;
  const { find, matchCase, wholeWord } = search.query;
  return { op: 'replace-text', files, find, replace: query.replace, matchCase, wholeWord, expectCount: totals.replaceable, notes, ...(drawings === null ? {} : { drawings: drawings.walls.map((wall) => wall.id) }) };
};

/** Replace one place: that file and its `base`, `at` the match's index in the list the page holds (locked ones counted). */
export const replaceOneRequest = (search: FindSearch, query: FindQuery, item: FindItem): ReplaceTextRequest | null => {
  if (item.kind !== 'match' || item.match.locked) return null;
  const { find, matchCase, wholeWord } = search.query;
  if (item.drawing !== undefined) {
    const { drawings } = search;
    if (drawings === undefined || drawings === null || drawings.matches[item.index] !== item.drawing) return null;
    const at = { file: DRAWINGS_FILE, index: item.index };
    return { op: 'replace-text', files: [{ file: DRAWINGS_FILE, base: drawings.sha }], find, replace: query.replace, matchCase, wholeWord, expectCount: 1, notes: [], at, drawings: drawings.walls.map((wall) => wall.id) };
  }
  const hit = search.files.find((one) => one.file.file === item.file.file);
  if (hit === undefined || hit.result.matches[item.index] !== item.match) return null;
  return { op: 'replace-text', files: [{ file: hit.file.file, base: hit.sha }], find, replace: query.replace, matchCase, wholeWord, expectCount: 1, notes: [], at: { file: hit.file.file, index: item.index } };
};

/** What Replace one wrote, for `indexAfterReplace`: where it was, and for a drawing which one it was. */
export type Replaced = { file: string; from: number; replace: string; drawing?: { index: number; match: DrawingMatch } };

export const replacedAt = (item: FindItem, query: FindQuery): Replaced | null =>
  item.kind !== 'match' ? null : { file: item.file.file, from: item.match.from, replace: query.replace, ...(item.drawing === undefined ? {} : { drawing: { index: item.index, match: item.drawing } }) };

/**
 * After Replace one, the step to show on the re-searched list: the first match of that file that starts at or after the END of what was
 * written (the service writes the replacement as escaped text), so a replacement that holds the found text ("bag" to "bags") is not
 * found again and edited twice. The file has none left there: the first place of a later file in `order`, then of the drawings; none at
 * all: -1. In drawings the places before the replaced one are the same as they were, so the next is at its number or later.
 */
export const indexAfterReplace = (items: readonly FindItem[], done: Replaced, order: readonly string[]): number => {
  if (done.drawing !== undefined) {
    const { index, match } = done.drawing;
    const written = drawingKey({ ...match, from: 0 });
    return items.findIndex(
      (item) => item.kind === 'match' && item.drawing !== undefined && item.index >= index && (drawingKey({ ...item.drawing, from: 0 }) !== written || item.drawing.from >= done.from + done.replace.length),
    );
  }
  const end = done.from + escapeText(done.replace).length;
  const same = items.findIndex((item) => item.kind === 'match' && item.file.file === done.file && item.match.from >= end);
  if (same >= 0) return same;
  const rank = order.indexOf(done.file);
  return items.findIndex((item) => item.kind === 'match' && (item.drawing !== undefined || order.indexOf(item.file.file) > rank));
};

/** Why Replace is off right now, or null: an old version, a phone, a query the service would refuse. */
export const replaceOff = (input: { viewing: boolean; phone: boolean; problem: QueryProblem | null }): string | null => {
  if (input.viewing) return FIND_COPY.viewing;
  if (input.phone) return FIND_COPY.phone;
  if (input.problem !== null && input.problem.kind !== 'idle') return input.problem.sentence;
  return null;
};

// ---------------------------------------------------------------- refusals

export type Refusal = { text: string; stale: boolean };

/** The service's sentence as it is; a 409 also offers "Search again". An error with no sentence says the service did not answer. */
export const refusalOf = (error: { code: string; message: string; status: number | null }): Refusal => {
  if (error.status === null || error.code === 'REQUEST_FAILED') return { text: FIND_COPY.serviceDown, stale: false };
  const text = error.message.length > 0 ? error.message : FIND_COPY.stale;
  return { text, stale: error.status === 409 || /Search again/i.test(text) };
};

/** Past this many places the search list is a bounded window; the number is the service's own cap. */
export const LIST_CAP = FIND_MATCHES_MAX;
