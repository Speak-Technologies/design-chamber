// The emoji picker's rules (requirement spec "Stickers and emoji"): the list the picker reads (names, search words and
// groups, bundled), how a typed query finds emoji, the skin tone an emoji takes, the recently used ones, and the `add` that
// puts one on the board. An emoji is the board's `emoji` item (`char`, drawn by the computer's own emoji font), so it
// moves, resizes, locks and groups like any item and an older build reads it as the same kind. Pure: no DOM.
//
// Search is literal: the query is cut to `QUERY_MAX` characters, lower cased, stripped of accents and curly quotes and
// split into words; every word must start a word of the name, or sit inside the name or the search words. There is no
// regular expression and the query never becomes markup (the picker shows it with `textContent`).

import type { BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import type { JsonObject } from '../../../shared/types.ts';
import { EMOJI_GROUP_NAMES, EMOJI_PACKED } from '../../whiteboard/emoji/emoji-data.generated.ts';
import { dropContainer } from './commit-ops.ts';
import { roundUnit, type Point } from './geometry.ts';
import { newId, toolTable, type ToolItem } from './tools/create.ts';

export type EmojiEntry = {
  /** The emoji as the file keeps it (with its variation selector where the standard has one). */
  char: string;
  /** Lower case, as the standard names it ("grinning face with big eyes"). */
  name: string;
  /** The extra search words, space separated. */
  words: string;
  /** The index into `EMOJI_GROUPS`. */
  group: number;
  /** Takes a skin tone. */
  tone: boolean;
  /** The emoji release it came in, for the releases from 13 on; null for older ones every computer draws. */
  version: number | null;
  /** What a search reads: the name and the words, lower case without accents. */
  haystack: string;
  /** The name's words, for "starts a word of the name". */
  nameWords: readonly string[];
};

export type EmojiGroup = { id: number; label: string; /** An emoji that stands for the group on its tab. */ glyph: string };

const GLYPHS: readonly string[] = ['😀', '🧑', '🐻', '🍔', '🚗', '⚽', '💡', '❤️', '🏁'];
export const EMOJI_GROUPS: readonly EmojiGroup[] = Object.freeze(EMOJI_GROUP_NAMES.map((label, id) => ({ id, label, glyph: GLYPHS[id] ?? '🙂' })));

/** The longest query read (a longer one is cut), and how many results a search gives. */
export const QUERY_MAX = 60;
export const RESULTS_MAX = 400;
/** Recently used emoji kept. */
export const RECENTS_MAX = 24;
/** The scene draws at most this many UTF-16 units of an emoji item (`build.ts`): no entry is longer, tone included. */
export const EMOJI_CHAR_MAX = 16;

// ---------------------------------------------------------------- text helpers

/** Lower case, without accents or curly quotes, one space between words; the form every search compares. */
export const normalise = (text: string): string =>
  text
    .normalize('NFKD')
    // Accents, then format characters (a right to left mark, a zero width joiner) and control characters (a tab, a line break): a pasted query reads as its words.
    .replace(/\p{M}+/gu, '')
    .replace(/\p{Cf}+/gu, '')
    .replace(/\p{Cc}+/gu, ' ')
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/** The words of a query, cut to `QUERY_MAX` characters first (a 100,000 character paste costs the same as a short one). */
export const queryWords = (query: string): string[] => {
  const cut = Array.from(query.length > QUERY_MAX * 4 ? query.slice(0, QUERY_MAX * 4) : query)
    .slice(0, QUERY_MAX)
    .join('');
  const text = normalise(cut);
  return text === '' ? [] : text.split(' ');
};

// ---------------------------------------------------------------- the list

let cached: readonly EmojiEntry[] | null = null;

/** Every emoji of the bundled set, in the standard's order. Read once. */
export const emojiList = (): readonly EmojiEntry[] => {
  if (cached !== null) return cached;
  const out: EmojiEntry[] = [];
  EMOJI_PACKED.forEach((text, group) => {
    for (const line of text.split('\n')) {
      const [char = '', name = '', words = '', flags = ''] = line.split('\t');
      if (char === '' || name === '') continue;
      const version = /(?:^| )v(\d+(?:\.\d+)?)/.exec(flags)?.[1];
      const haystack = normalise(`${name} ${words}`);
      out.push({ char, name, words, group, tone: /(?:^| )t(?: |$)/.test(flags), version: version === undefined ? null : Number(version), haystack, nameWords: normalise(name).split(/[^\p{L}\p{N}']+/u).filter((word) => word !== '') });
    }
  });
  cached = Object.freeze(out);
  return cached;
};

/** The emoji of one group. */
export const emojiOfGroup = (group: number, list: readonly EmojiEntry[] = emojiList()): EmojiEntry[] => list.filter((entry) => entry.group === group);

/** The list without the emoji of a release `supported` says this computer cannot draw. */
export const drawable = (list: readonly EmojiEntry[], supported: (version: number) => boolean): EmojiEntry[] => list.filter((entry) => entry.version === null || supported(entry.version));

/** The distinct releases the list marks, newest first (what the picker checks the computer's font for). */
export const newReleases = (list: readonly EmojiEntry[] = emojiList()): number[] => [...new Set(list.map((entry) => entry.version).filter((version): version is number => version !== null))].sort((a, b) => b - a);

// ---------------------------------------------------------------- skin tones

export type SkinTone = { id: number; label: string; /** The modifier code point, or '' for the default yellow. */ modifier: string };

/** The default and the five tones the standard has, as the picker offers them. */
export const SKIN_TONES: readonly SkinTone[] = Object.freeze([
  { id: 0, label: 'Default', modifier: '' },
  { id: 1, label: 'Light', modifier: '\u{1F3FB}' },
  { id: 2, label: 'Medium light', modifier: '\u{1F3FC}' },
  { id: 3, label: 'Medium', modifier: '\u{1F3FD}' },
  { id: 4, label: 'Medium dark', modifier: '\u{1F3FE}' },
  { id: 5, label: 'Dark', modifier: '\u{1F3FF}' },
]);

const MODIFIERS = /[\u{1F3FB}-\u{1F3FF}]/gu;
const VS16 = '️';

/** The emoji in tone `tone` (0 to 5): the modifier goes after the first character, which gives up its variation selector. */
export const withTone = (entry: Pick<EmojiEntry, 'char' | 'tone'>, tone: number): string => {
  const mod = SKIN_TONES[tone]?.modifier ?? '';
  if (!entry.tone || mod === '') return entry.char;
  const chars = Array.from(entry.char);
  const first = chars[0] ?? '';
  const rest = chars.slice(1);
  if (rest[0] === VS16) rest.shift();
  return `${first}${mod}${rest.join('')}`;
};

/** A saved tone (storage is untrusted): a whole number 0 to 5, else 0. */
export const readTone = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5 ? value : 0);

// ---------------------------------------------------------------- search

/** The score of one entry for the words (lower is better), or null when a word is not there at all. */
const scoreOf = (entry: EmojiEntry, words: readonly string[], whole: string): number | null => {
  let score = 0;
  for (const word of words) {
    if (entry.nameWords.some((one) => one === word)) score += 0;
    else if (entry.nameWords.some((one) => one.startsWith(word))) score += 1;
    else if (entry.haystack.includes(word)) score += 3;
    else return null;
  }
  if (normalise(entry.name) === whole) return -1;
  return score;
};

/** Emoji whose name or search words hold every word of `query`, best first (a whole name, then name words, then the rest), at most `limit`. */
export const searchEmoji = (query: string, list: readonly EmojiEntry[] = emojiList(), limit = RESULTS_MAX): EmojiEntry[] => {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const whole = words.join(' ');
  const hits: { entry: EmojiEntry; score: number; at: number }[] = [];
  list.forEach((entry, at) => {
    const score = scoreOf(entry, words, whole);
    if (score !== null) hits.push({ entry, score, at });
  });
  hits.sort((a, b) => a.score - b.score || a.at - b.at);
  return hits.slice(0, Math.max(0, limit)).map((hit) => hit.entry);
};

/** The entry for an emoji the file or storage names (with or without a tone or a variation selector), or null. */
let byChar: Map<string, EmojiEntry> | null = null;
export const lookupEmoji = (char: string): EmojiEntry | null => {
  if (byChar === null) {
    byChar = new Map();
    for (const entry of emojiList()) byChar.set(entry.char.replace(MODIFIERS, '').replaceAll(VS16, ''), entry);
  }
  if (char.length === 0 || char.length > 64) return null;
  return byChar.get(char.replace(MODIFIERS, '').replaceAll(VS16, '')) ?? null;
};

// ---------------------------------------------------------------- recently used

/** The saved recents (storage is untrusted): up to `RECENTS_MAX` emoji this build knows, newest first, no repeats. */
export const readRecents = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const char of value.slice(0, RECENTS_MAX * 2)) {
    if (typeof char !== 'string' || out.includes(char) || lookupEmoji(char) === null) continue;
    out.push(char);
    if (out.length >= RECENTS_MAX) break;
  }
  return out;
};

/** `char` first, any earlier copy gone, the list kept to `RECENTS_MAX`. */
export const pushRecent = (recents: readonly string[], char: string): string[] => [char, ...recents.filter((one) => one !== char)].slice(0, RECENTS_MAX);

// ---------------------------------------------------------------- placing

/** The default size of a placed emoji, board units (the file's own default for the kind). */
export const EMOJI_SIZE = 64;
/** How far the next emoji at the same spot steps (board units), and how many times it tries. */
export const STEP = 24;
const STEP_TRIES = 40;

export type NewEmoji = { id: string; ops: BoardOp[] };

/**
 * The op that adds `char` on `page` with its middle at `at`, in the section that holds that point. Null for text that is
 * not one of the bundled emoji, so a bad value never reaches the file.
 */
export const newEmojiOps = (page: BoardPage, char: string, at: Point, items: readonly ToolItem[], taken: (id: string) => boolean): NewEmoji | null => {
  if (lookupEmoji(char) === null || char.length > EMOJI_CHAR_MAX) return null;
  // Placed twice in a row it would land exactly on the first: each one steps down and right until its spot is free.
  const free = (x: number, y: number): boolean => !items.some((item) => item.type === 'emoji' && Math.abs(item.frame.x - x) < 1 && Math.abs(item.frame.y - y) < 1);
  let x = roundUnit(at.x - EMOJI_SIZE / 2);
  let y = roundUnit(at.y - EMOJI_SIZE / 2);
  for (let n = 0; n < STEP_TRIES && !free(x, y); n += 1) {
    x = roundUnit(x + STEP);
    y = roundUnit(y + STEP);
  }
  const box = { x, y, w: EMOJI_SIZE, h: EMOJI_SIZE };
  const id = newId('emoji', taken);
  const item: JsonObject = { id, type: 'emoji', char, x: box.x, y: box.y, w: box.w, h: box.h, by: 'user' };
  const container = dropContainer(toolTable(items), { ...box, rotation: 0 }, new Set());
  if (container !== null) item.in = container;
  return { id, ops: [{ op: 'add', page: page.id, item }] };
};

// ---------------------------------------------------------------- words

export const emptySearchSentence = (query: string): string => {
  const shown = Array.from(query.trim()).slice(0, 30).join('');
  return `No emoji match "${shown}".`;
};
export const EMPTY_SEARCH_HINT = 'Try a shorter word, like "smile", "heart" or "flag".';
export const EMPTY_RECENTS = 'Emoji you place show up here.';
export const NO_FONT_NOTE = "This computer has no emoji font, so emoji may show as empty boxes here and in exports. Install one, or use the stickers instead.";

// ---------------------------------------------------------------- the grid (virtual rows)

/** Emoji drawn at once is at most this many: the grid builds only the rows in view and a few around them. */
export const RENDER_MAX = 200;
export const OVERSCAN_ROWS = 2;

/** How many cells fit across `width` px (at least 1; the picker is never wider than a few dozen). */
export const columnsFor = (width: number, cell: number): number => (Number.isFinite(width) && width > 0 && cell > 0 ? Math.max(1, Math.min(24, Math.floor(width / cell))) : 8);

export const rowCountOf = (count: number, cols: number): number => (count <= 0 || cols <= 0 ? 0 : Math.ceil(count / cols));

/** The rows to build for a scroll position: those in view and `OVERSCAN_ROWS` either side, never more than `RENDER_MAX` cells. */
export const visibleRows = (scrollTop: number, viewHeight: number, cellHeight: number, rows: number, cols: number): { first: number; last: number } => {
  if (rows <= 0 || cellHeight <= 0) return { first: 0, last: -1 };
  const top = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0);
  const height = Math.max(0, Number.isFinite(viewHeight) ? viewHeight : 0);
  let first = Math.max(0, Math.floor(top / cellHeight) - OVERSCAN_ROWS);
  let last = Math.min(rows - 1, Math.ceil((top + height) / cellHeight) + OVERSCAN_ROWS - 1);
  // A very tall view or a 1 column grid: the cap wins, from the first row in view.
  const most = Math.max(1, Math.floor(RENDER_MAX / Math.max(1, cols)));
  if (last - first + 1 > most) last = first + most - 1;
  first = Math.min(first, Math.max(0, rows - 1));
  return { first, last: Math.max(first - 1, last) };
};

export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown';

/** Where the arrow keys take the highlight from cell `at` in a grid of `count` cells, `cols` across (no wrapping; Ctrl with Home or End goes to the first or last cell). */
export const moveCell = (at: number, key: GridKey, count: number, cols: number, pageRows: number, ctrl = false): number => {
  if (count <= 0) return 0;
  const last = count - 1;
  const row = Math.floor(at / cols);
  switch (key) {
    case 'ArrowLeft':
      return Math.max(0, at - 1);
    case 'ArrowRight':
      return Math.min(last, at + 1);
    case 'ArrowUp':
      return at - cols >= 0 ? at - cols : at;
    case 'ArrowDown':
      return at + cols <= last ? at + cols : at + cols > last && row < Math.floor(last / cols) ? last : at;
    case 'Home':
      return ctrl ? 0 : row * cols;
    case 'End':
      return ctrl ? last : Math.min(last, row * cols + cols - 1);
    case 'PageUp':
      return Math.max(at % cols, at - Math.max(1, pageRows) * cols);
    case 'PageDown': {
      const to = at + Math.max(1, pageRows) * cols;
      return to <= last ? to : Math.max(at, Math.floor(last / cols) * cols + Math.min(at % cols, last % cols));
    }
  }
};
