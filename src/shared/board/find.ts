// Find and Replace on a board (documentation/specs/phase-4-whiteboard.md "Find"): the words in stickies, text, shapes,
// mind-map topics, table cells, connector labels, section titles and picture alt text, on one board page or on all of
// them. Pure and total on a hostile board; the UI draws the highlights and moves the camera.
//
// - Matching ignores case and accents (each character is decomposed, its marks dropped, and lower-cased with the
//   locale-free `toLowerCase`), so "cafe" finds "Café" and "ÉCOLE" finds "école". "Match case" keeps case and still
//   ignores accents. "Whole word" needs a non-letter, non-digit on both sides of the match (an `_` and a combining mark
//   count as part of a word). The query is plain text: it is never turned into a regular expression, and a query with a
//   line break matches nothing (a match never crosses a block).
// - Offsets index the ORIGINAL text (UTF-16 units, never inside a surrogate pair), in the plain text of the field: the
//   blocks of rich text joined with "\n", as `runsToPlain` answers. A match always covers the whole of any combining
//   marks that follow it, so a highlight never cuts an accent off its letter. Matches never overlap.
// - Order is reading order: board pages in menu order, and on a page each section followed by what it holds, siblings
//   top to bottom then left to right (the same rows rule the pictures use). Matches inside a hidden section are left out
//   unless asked for. A table reads row by row; a mind map reads in preorder.
// - Results are capped at `FIND_RESULTS_MAX` (`more` says there are further ones), and the text scanned is capped at
//   `FIND_CHARS_MAX` so a hostile board cannot stall the page.
// - Replace: `replaceAll` and `replaceOne` answer the ops (one array = one Undo step) and counts. Locked items (or
//   anything inside a locked section or group), `@` chips and text that would pass its cap are skipped and counted.

import { BOARD_TABLE_CELL_CHARS_MAX, BOARD_TEXT_MAX, BOARD_TITLE_MAX } from '../limits.ts';
import type { JsonValue, Rect } from '../types.ts';
import { flattenTopics } from './mindmap/tree.ts';
import { pageTree } from './pages.ts';
import { CONTAINER_TYPES, isObject, own } from './parse.ts';
import { defaultSize } from './placement.ts';
import { readingOrder } from './picture-plan.ts';
import { cleanText, hasTextControls, runsToPlain } from './rich-text.ts';
import { cellOfText } from './table/tsv.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp } from './schema.ts';

type Obj = Record<string, unknown>;

/** Matches one search returns at most. */
export const FIND_RESULTS_MAX = 500;
/** The longest query used (in UTF-16 units); the rest is ignored. */
export const FIND_QUERY_MAX = 200;
/** Characters of board text one search reads at most. */
export const FIND_CHARS_MAX = 4_000_000;

export type FindOptions = {
  matchCase?: boolean;
  wholeWord?: boolean;
  /** Search this board page only; omit to search every page. */
  page?: BoardId;
  /** Fewer matches than `FIND_RESULTS_MAX`. */
  limit?: number;
  /** Also match inside a hidden section (the default skips them: they are not on screen). */
  includeHidden?: boolean;
  /** Where the editor placed each item (placement fills what the file leaves out); read as x, y, w, h. */
  boxes?: ReadonlyMap<BoardId, Rect>;
};

/** Which words of an item the match is in. */
export type FindField =
  | { kind: 'text' }
  | { kind: 'title' }
  | { kind: 'label' }
  | { kind: 'alt' }
  | { kind: 'cell'; row: number; col: number }
  | { kind: 'topic'; topic: BoardId };

export type FindMatch = {
  /** Place in the results, 0 based. */
  index: number;
  page: BoardId;
  /** The item (the mind map for a topic, the table for a cell). */
  item: BoardId;
  field: FindField;
  /** The range in the field's plain text, `end` exclusive. */
  start: number;
  end: number;
};

export type FindResult = {
  matches: FindMatch[];
  /** True when there are more matches than were returned (the cap, or the text budget, was reached). */
  more: boolean;
};

// ---- folding ----

const MARKS = /\p{M}/gu;
const MARK = /^\p{M}$/u;
const WORD = /^[\p{L}\p{N}\p{M}_]$/u;
const ASCII = /^[\u0000-\u007f]*$/;

type Folded = { text: string; from: Int32Array | null; to: Int32Array | null };

const foldChar = (char: string, matchCase: boolean): string => {
  let out = char.normalize('NFD').replace(MARKS, '');
  if (!matchCase) out = out.toLowerCase().replace(MARKS, '');
  return out;
};

/** The text without accents (and lower-cased unless `matchCase`), with where each folded unit came from in the original. */
const fold = (text: string, matchCase: boolean): Folded => {
  if (ASCII.test(text)) return { text: matchCase ? text : text.toLowerCase(), from: null, to: null };
  let folded = '';
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const char of text) {
    const out = foldChar(char, matchCase);
    for (let n = 0; n < out.length; n += 1) {
      from.push(at);
      to.push(at + char.length);
    }
    folded += out;
    at += char.length;
  }
  return { text: folded, from: Int32Array.from(from), to: Int32Array.from(to) };
};

const clipQuery = (query: string): string => {
  if (query.length <= FIND_QUERY_MAX) return query;
  const cut = query.charCodeAt(FIND_QUERY_MAX - 1);
  return query.slice(0, cut >= 0xd800 && cut <= 0xdbff ? FIND_QUERY_MAX - 1 : FIND_QUERY_MAX);
};

type Needle = { text: string; matchCase: boolean; wholeWord: boolean; startsWord: boolean; endsWord: boolean };

const needleOf = (query: unknown, options: Pick<FindOptions, 'matchCase' | 'wholeWord'>): Needle | null => {
  if (typeof query !== 'string' || query === '' || /[\n\r\u2028\u2029]/.test(query)) return null;
  const matchCase = options.matchCase === true;
  const text = fold(clipQuery(query), matchCase).text;
  if (text === '') return null;
  const chars = Array.from(text);
  return { text, matchCase, wholeWord: options.wholeWord === true, startsWord: WORD.test(chars[0] ?? ''), endsWord: WORD.test(chars[chars.length - 1] ?? '') };
};

const charBefore = (text: string, at: number): string => {
  if (at <= 0) return '';
  const low = text.charCodeAt(at - 1);
  if (low >= 0xdc00 && low <= 0xdfff && at >= 2) return text.slice(at - 2, at);
  return text.slice(at - 1, at);
};

const charAt = (text: string, at: number): string => {
  const cp = text.codePointAt(at);
  return cp === undefined ? '' : String.fromCodePoint(cp);
};

/** The ranges of `needle` in `text`, in order, never overlapping. The caller counts characters and the cap. */
const scan = (text: string, needle: Needle, room: number, out: [number, number][]): void => {
  if (text.length < 1 || room <= 0) return;
  const folded = fold(text, needle.matchCase);
  const length = needle.text.length;
  let pos = 0;
  let previousEnd = 0;
  let found = 0;
  while (found < room) {
    const hit = folded.text.indexOf(needle.text, pos);
    if (hit < 0) return;
    pos = hit + 1;
    const start = folded.from === null ? hit : (folded.from[hit] ?? hit);
    let end = folded.to === null ? hit + length : (folded.to[hit + length - 1] ?? hit + length);
    // Take any marks that follow, so the highlight keeps an accent with its letter.
    for (;;) {
      const next = end < text.length && text.charCodeAt(end) >= 0x300 ? charAt(text, end) : '';
      if (next === '' || !MARK.test(next)) break;
      end += next.length;
    }
    if (start < previousEnd || end <= start) continue;
    if (needle.wholeWord) {
      if (needle.startsWord && WORD.test(charBefore(text, start))) continue;
      if (needle.endsWord && WORD.test(charAt(text, end))) continue;
    }
    out.push([start, end]);
    previousEnd = end;
    pos = hit + length;
    found += 1;
  }
};

/** Every range of `query` in one string (same rules as `findText`), up to `FIND_RESULTS_MAX`. For short lists such as the `@` picker. */
export const findInText = (text: string, query: string, options: Pick<FindOptions, 'matchCase' | 'wholeWord'> = {}): { start: number; end: number }[] => {
  const needle = needleOf(query, options);
  if (needle === null || typeof text !== 'string') return [];
  const out: [number, number][] = [];
  scan(text, needle, FIND_RESULTS_MAX, out);
  return out.map(([start, end]) => ({ start, end }));
};

// ---- reading order on a page ----

export type OrderedItem = {
  item: BoardItem;
  /** The item, or a section or group above it, is locked. */
  locked: boolean;
  /** The outermost hidden section above it, or null. */
  hidden: BoardId | null;
};

const boxOf = (item: Obj, boxes: ReadonlyMap<BoardId, Rect> | undefined): Rect | null => {
  const placed = typeof item.id === 'string' ? boxes?.get(item.id) : undefined;
  if (placed !== undefined && [placed.x, placed.y, placed.w, placed.h].every((n) => Number.isFinite(n))) return placed;
  const x = item.x;
  const y = item.y;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = typeof item.w === 'number' && Number.isFinite(item.w) && item.w > 0 ? item.w : undefined;
  const h = typeof item.h === 'number' && Number.isFinite(item.h) && item.h > 0 ? item.h : undefined;
  const size = w === undefined || h === undefined ? defaultSize(item as BoardItem) : { w: 0, h: 0 };
  return { x, y, w: w ?? size.w, h: h ?? size.h };
};

/**
 * The items of a page in reading order: top-level items top to bottom then left to right, each section or group followed
 * by what it holds (their members in the same order), then anything that has no place yet in file order. An `in` chain
 * that loops is read once. Hidden sections keep their contents out of the answer unless `includeHidden`.
 */
export const orderedItems = (page: unknown, options: Pick<FindOptions, 'boxes' | 'includeHidden'> = {}): OrderedItem[] => {
  const list = isObject(page) && Array.isArray(page.items) ? (page.items as unknown[]) : [];
  const items: Obj[] = [];
  const byId = new Map<BoardId, Obj>();
  for (const item of list) {
    if (!isObject(item) || typeof item.id !== 'string' || byId.has(item.id)) continue;
    byId.set(item.id, item);
    items.push(item);
  }
  const holderOf = (item: Obj): Obj | null => {
    const parent = typeof item.in === 'string' ? byId.get(item.in) : undefined;
    return parent !== undefined && parent !== item && typeof parent.type === 'string' && CONTAINER_TYPES.has(parent.type) ? parent : null;
  };
  const children = new Map<Obj, Obj[]>();
  const tops: Obj[] = [];
  for (const item of items) {
    const holder = holderOf(item);
    if (holder === null) tops.push(item);
    else {
      const siblings = children.get(holder);
      if (siblings === undefined) children.set(holder, [item]);
      else siblings.push(item);
    }
  }
  const sorted = (group: Obj[]): Obj[] => {
    const placed: { item: Obj; box: Rect }[] = [];
    const loose: Obj[] = [];
    for (const item of group) {
      const box = boxOf(item, options.boxes);
      if (box === null) loose.push(item);
      else placed.push({ item, box });
    }
    return [...readingOrder(placed).map((entry) => entry.item), ...loose];
  };
  const out: OrderedItem[] = [];
  const seen = new Set<Obj>();
  const walk = (roots: Obj[]): void => {
    const stack: { item: Obj; locked: boolean; hidden: BoardId | null }[] = [];
    const push = (group: Obj[], locked: boolean, hidden: BoardId | null): void => {
      const order = sorted(group);
      for (let n = order.length - 1; n >= 0; n -= 1) {
        const item = order[n] as Obj;
        stack.push({ item, locked: locked || item.lock === true, hidden });
      }
    };
    push(roots, false, null);
    while (stack.length > 0) {
      const entry = stack.pop();
      if (entry === undefined || seen.has(entry.item)) continue;
      seen.add(entry.item);
      out.push({ item: entry.item as BoardItem, locked: entry.locked, hidden: entry.hidden });
      const kids = children.get(entry.item);
      if (kids === undefined) continue;
      const hides = entry.item.type === 'section' && entry.item.hidden === true;
      if (hides && options.includeHidden !== true) {
        // What a hidden section holds is left out, and is not read again as a loose item below.
        const below = [...kids];
        for (let at = below.pop(); at !== undefined; at = below.pop()) {
          if (seen.has(at)) continue;
          seen.add(at);
          below.push(...(children.get(at) ?? []));
        }
        continue;
      }
      push(kids, entry.locked, entry.hidden ?? (hides && typeof entry.item.id === 'string' ? entry.item.id : null));
    }
  };
  walk(tops);
  // A loop of holders (a in b in a) has no top: read what is left in file order.
  for (const item of items) if (!seen.has(item)) walk([item]);
  return out;
};

// ---- the words of an item ----

/** `value` is the words as stored (a string or rich text); `cell` is the whole table cell when the words are in one. */
export type TextSource = { field: FindField; text: string; value: unknown; cell?: unknown };

/** The searchable fields of one item in reading order. A value of the wrong shape reads as no text. */
export const sourcesOf = (item: Obj): TextSource[] => {
  const out: TextSource[] = [];
  const add = (field: FindField, value: unknown): void => {
    const text = runsToPlain(value);
    if (text !== '') out.push({ field, text, value });
  };
  switch (item.type) {
    case 'sticky':
    case 'text':
    case 'shape':
      add({ kind: 'text' }, own(item, 'text'));
      break;
    case 'section':
      add({ kind: 'title' }, own(item, 'title'));
      break;
    case 'connector':
      add({ kind: 'label' }, own(item, 'label'));
      break;
    case 'image':
    case 'video':
      add({ kind: 'alt' }, own(item, 'alt'));
      break;
    case 'table': {
      const rows = own(item, 'rows');
      if (!Array.isArray(rows)) break;
      rows.forEach((row: unknown, r) => {
        if (!Array.isArray(row)) return;
        row.forEach((cell: unknown, c) => {
          const value: unknown = typeof cell === 'string' ? cell : typeof cell === 'number' && Number.isFinite(cell) ? String(cell) : isObject(cell) ? cell.text : '';
          const text = runsToPlain(value);
          if (text !== '') out.push({ field: { kind: 'cell', row: r, col: c }, text, value, cell });
        });
      });
      break;
    }
    case 'mindmap': {
      const tree = flattenTopics(own(item, 'root'));
      for (const flat of tree.list) add({ kind: 'topic', topic: flat.id }, own(flat.topic, 'text'));
      break;
    }
    default:
      break;
  }
  return out;
};

/** The words of one item as plain text, in reading order (a table's cells, a map's topics). */
export const itemTexts = (item: BoardItem): string[] => sourcesOf(item as unknown as Obj).map((source) => source.text);

// ---- search ----

const pagesToSearch = (board: unknown, only: BoardId | undefined): Obj[] => {
  const pages = isObject(board) && Array.isArray(board.pages) ? (board.pages as unknown[]) : [];
  const byId = new Map<BoardId, Obj>();
  for (const page of pages) if (isObject(page) && typeof page.id === 'string' && !byId.has(page.id)) byId.set(page.id, page);
  if (only !== undefined) {
    const one = byId.get(only);
    return one === undefined ? [] : [one];
  }
  return pageTree(board).order.map((id) => byId.get(id)).filter((page): page is Obj => page !== undefined);
};

type Hit = { match: Omit<FindMatch, 'index'>; locked: boolean; source: TextSource; itemObj: Obj };

const search = (board: unknown, query: unknown, options: FindOptions, limit: number): { hits: Hit[]; more: boolean } => {
  const needle = needleOf(query, options);
  const hits: Hit[] = [];
  if (needle === null) return { hits, more: false };
  let budget = FIND_CHARS_MAX;
  const spans: [number, number][] = [];
  for (const page of pagesToSearch(board, options.page)) {
    const pageId = page.id as string;
    for (const entry of orderedItems(page, options)) {
      const item = entry.item as Obj;
      if (entry.hidden !== null && options.includeHidden !== true) continue;
      for (const source of sourcesOf(item)) {
        budget -= source.text.length;
        if (budget < 0) return { hits, more: true };
        spans.length = 0;
        scan(source.text, needle, limit + 1 - hits.length, spans);
        for (const [start, end] of spans) {
          if (hits.length >= limit) return { hits, more: true };
          hits.push({ match: { page: pageId, item: item.id as string, field: source.field, start, end }, locked: entry.locked, source, itemObj: item });
        }
      }
    }
  }
  return { hits, more: false };
};

/** Every match of `query` in reading order, up to the cap. A query that is empty, has a line break or folds to nothing finds nothing. */
export const findText = (board: unknown, query: unknown, options: FindOptions = {}): FindResult => {
  const raw = options.limit;
  const limit = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.min(FIND_RESULTS_MAX, Math.trunc(raw))) : FIND_RESULTS_MAX;
  const { hits, more } = search(board, query, options, limit);
  return { matches: hits.map((hit, index) => ({ ...hit.match, index })), more };
};

/** The matches that sit in one item (what to highlight while it is drawn). */
export const matchesByItem = (matches: readonly FindMatch[]): Map<BoardId, FindMatch[]> => {
  const out = new Map<BoardId, FindMatch[]>();
  for (const match of matches) {
    const list = out.get(match.item);
    if (list === undefined) out.set(match.item, [match]);
    else list.push(match);
  }
  return out;
};

/** The count each board page holds, for "No matches on this page. Search all pages" and a per-page tally. */
export const matchesByPage = (matches: readonly FindMatch[]): Map<BoardId, number> => {
  const out = new Map<BoardId, number>();
  for (const match of matches) out.set(match.page, (out.get(match.page) ?? 0) + 1);
  return out;
};

/** The next match to show: `current` null starts at the first (or last going back); past the end it wraps. Null with no matches. */
export const stepFind = (count: number, current: number | null, direction: 1 | -1): number | null => {
  if (!Number.isInteger(count) || count <= 0) return null;
  if (current === null || !Number.isInteger(current) || current < 0 || current >= count) return direction === 1 ? 0 : count - 1;
  return (current + direction + count) % count;
};

/** The first match at or after a place in reading order: the match to start from when a search opens near the selection. */
export const firstMatchFrom = (matches: readonly FindMatch[], item: BoardId | null): number | null => {
  if (matches.length === 0) return null;
  if (item === null) return 0;
  const at = matches.findIndex((match) => match.item === item);
  return at < 0 ? 0 : at;
};

// ---- replace ----

export const REPLACE_BREAK_SENTENCE = "A replacement can't contain a line break.";

export type ReplaceResult =
  | {
      ok: true;
      /** One array: commit it as one transaction (one Undo step). Empty when nothing changed. */
      ops: BoardOp[];
      /** Matches replaced. */
      replaced: number;
      /** Items whose words changed. */
      items: number;
      skippedLocked: number;
      /** Matches inside an `@` chip (its words are the page's name) left alone. */
      skippedChips: number;
      /** Matches in text that would grow past what the field holds. */
      skippedTooLong: number;
    }
  | { ok: false; message: string };

type Edit = { start: number; end: number };

/** The characters a field may hold. */
export const capOf = (field: FindField): number => (field.kind === 'title' ? BOARD_TITLE_MAX : field.kind === 'cell' ? BOARD_TABLE_CELL_CHARS_MAX : BOARD_TEXT_MAX);

/** Chip (mention) runs' ranges in a rich value's plain text. */
export const chipSpans = (value: unknown): [number, number][] => {
  const out: [number, number][] = [];
  if (!isObject(value) || !Array.isArray(value.blocks)) return out;
  let at = 0;
  for (const block of value.blocks as unknown[]) {
    const runs = isObject(block) && Array.isArray(block.runs) ? (block.runs as unknown[]) : [];
    let length = 0;
    for (const run of runs) {
      const t = isObject(run) && typeof run.t === 'string' ? run.t : '';
      if (isObject(run) && isObject(run.mention)) out.push([at + length, at + length + t.length]);
      length += t.length;
    }
    at += length + 1;
  }
  return out;
};

/** A plain or rich value with `edits` (ascending, apart) replaced by `replacement`; marks of the run the match starts in. */
const replaceRanges = (value: unknown, edits: readonly Edit[], replacement: string): unknown => {
  if (typeof value === 'string') {
    let out = '';
    let at = 0;
    for (const edit of edits) {
      out += value.slice(at, edit.start) + replacement;
      at = edit.end;
    }
    return out + value.slice(at);
  }
  if (!isObject(value) || !Array.isArray(value.blocks)) return value;
  let blockStart = 0;
  const blocks = (value.blocks as unknown[]).map((block) => {
    const runs = isObject(block) && Array.isArray(block.runs) ? (block.runs as unknown[]) : [];
    let length = 0;
    for (const run of runs) length += isObject(run) && typeof run.t === 'string' ? run.t.length : 0;
    const start = blockStart;
    blockStart += length + 1;
    const mine = edits.filter((edit) => edit.start >= start && edit.end <= start + length);
    if (mine.length === 0 || !isObject(block)) return block;
    let runAt = start;
    const next: unknown[] = [];
    for (const run of runs) {
      if (!isObject(run) || typeof run.t !== 'string') {
        next.push(run);
        continue;
      }
      const rs = runAt;
      const re = rs + run.t.length;
      runAt = re;
      let text = '';
      let cursor = rs;
      for (const edit of mine) {
        if (edit.end <= rs || edit.start >= re) continue;
        text += run.t.slice(cursor - rs, Math.max(edit.start, rs) - rs);
        if (edit.start >= rs) text += replacement;
        cursor = Math.min(edit.end, re);
      }
      text += run.t.slice(cursor - rs);
      if (text !== '') next.push(Object.fromEntries(Object.entries(run).map(([key, v]) => [key, key === 't' ? text : v])));
    }
    return Object.fromEntries(Object.entries(block).map(([key, v]) => [key, key === 'runs' ? next : v]));
  });
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, key === 'blocks' ? blocks : v]));
};

const plainLength = (value: unknown): number => runsToPlain(value).length;

const replaceIn = (board: unknown, query: unknown, options: FindOptions, replacement: string, only: ((match: Omit<FindMatch, 'index'>) => boolean) | null): ReplaceResult => {
  if (/[\n\r\u2028\u2029]/.test(replacement)) return { ok: false, message: REPLACE_BREAK_SENTENCE };
  const clean = hasTextControls(replacement) ? cleanText(replacement) : replacement;
  const { hits } = search(board, query, { ...options, limit: undefined }, Number.MAX_SAFE_INTEGER);
  const ops: BoardOp[] = [];
  let replaced = 0;
  let items = 0;
  let skippedLocked = 0;
  let skippedChips = 0;
  let skippedTooLong = 0;
  // Group by field of one item, keeping reading order.
  const groups: { key: string; hits: Hit[] }[] = [];
  const at = new Map<string, number>();
  for (const hit of hits) {
    if (only !== null && !only(hit.match)) continue;
    const field = hit.match.field;
    const key = `${hit.match.item}\u0000${field.kind}\u0000${field.kind === 'cell' ? `${field.row},${field.col}` : field.kind === 'topic' ? field.topic : ''}`;
    const found = at.get(key);
    if (found === undefined) {
      at.set(key, groups.length);
      groups.push({ key, hits: [hit] });
    } else groups[found]?.hits.push(hit);
  }
  const changedItems = new Set<string>();
  const tableCells = new Map<string, { id: string; cells: { r: number; c: number; value: JsonValue }[] }>();
  for (const group of groups) {
    const first = group.hits[0];
    if (first === undefined) continue;
    if (first.locked) {
      skippedLocked += group.hits.length;
      continue;
    }
    const chips = chipSpans(first.source.value);
    const edits: Edit[] = [];
    for (const hit of group.hits) {
      if (chips.some(([a, b]) => hit.match.start < b && hit.match.end > a)) skippedChips += 1;
      else edits.push({ start: hit.match.start, end: hit.match.end });
    }
    if (edits.length === 0) continue;
    const field = first.match.field;
    const nextLength = first.source.text.length + edits.reduce((sum, edit) => sum + clean.length - (edit.end - edit.start), 0);
    if (nextLength > capOf(field)) {
      skippedTooLong += edits.length;
      continue;
    }
    const itemId = first.match.item;
    const value = replaceRanges(first.source.value, edits, clean);
    if (plainLength(value) !== nextLength) {
      skippedTooLong += edits.length;
      continue;
    }
    replaced += edits.length;
    changedItems.add(itemId);
    switch (field.kind) {
      case 'text':
        ops.push({ op: 'set', id: itemId, props: { text: value as JsonValue, by: 'user' } });
        break;
      case 'title':
        ops.push({ op: 'set', id: itemId, props: { title: value as JsonValue, by: 'user' } });
        break;
      case 'label':
        ops.push({ op: 'set', id: itemId, props: { label: value as JsonValue, by: 'user' } });
        break;
      case 'alt':
        ops.push({ op: 'set', id: itemId, props: { alt: value as JsonValue, by: 'user' } });
        break;
      case 'topic':
        ops.push({ op: 'topic-set', map: itemId, id: field.topic, props: { text: value as JsonValue } });
        break;
      case 'cell': {
        const cell = first.source.cell;
        const stored: JsonValue = isObject(cell) ? ({ ...cell, text: value } as JsonValue) : typeof cell === 'number' ? cellOfText(value as string) : (value as string);
        const entry = tableCells.get(itemId) ?? { id: itemId, cells: [] };
        entry.cells.push({ r: field.row, c: field.col, value: stored });
        tableCells.set(itemId, entry);
        break;
      }
    }
  }
  for (const entry of tableCells.values()) ops.push({ op: 'cells', id: entry.id, cells: entry.cells });
  items = changedItems.size;
  return { ok: true, ops, replaced, items, skippedLocked, skippedChips, skippedTooLong };
};

/** Replace every match on the page (or every page) with `replacement`: one array of ops, one Undo step. */
export const replaceAll = (board: BoardFile, query: string, replacement: string, options: FindOptions = {}): ReplaceResult => replaceIn(board, query, options, replacement, null);

/** Replace one match (as returned by `findText` for the same board, query and options). A stale match changes nothing. */
export const replaceOne = (board: BoardFile, query: string, replacement: string, match: FindMatch, options: FindOptions = {}): ReplaceResult =>
  replaceIn(board, query, options, replacement, (m) => m.item === match.item && m.start === match.start && m.end === match.end && JSON.stringify(m.field) === JSON.stringify(match.field));
