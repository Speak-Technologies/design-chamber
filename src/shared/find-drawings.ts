// Find and replace in what the user drew over a canvas (`drawings.json`; documentation/specs/
// rail-parity-and-canvas-tools.md, Part T, T6). Pure: the page lists the places with `findInDrawings`, the service
// plans the change with `planDrawingsReplace` on the bytes it is about to write, the harness fake runs both.
//
// What is searched: text, shape labels, table cells and connector labels, on the walls asked for, in reading order.
// The rules are the screens' and notes' own (find-text.ts), so one query means one thing on the whole canvas. Not
// searched: an item of a type a canvas doesn't draw, a wall's title, and words in a mention (they are a page's name).
//
// A replace keeps every other byte. The file may be the agent's, in its own spacing and with keys this build doesn't
// know, so it is not written again from the parsed board: only the characters of the found words are replaced, where
// they stand in the text (json-text.ts). For the same reason an item's `by` stays as it is. The result is then read
// back: with the changed words put back it must be the same board, or the plan is refused. A match over several runs of
// rich text puts the new words in the first run and takes its characters out of the others, whose marks stay.
//
// An item that is locked, or in a locked group, is found (`locked`) and left as it is, as a locked part of a screen is.

import { capOf, chipSpans, orderedItems, sourcesOf, type TextSource } from './board/find.ts';
import { isObject, parseBoard } from './board/parse.ts';
import type { BoardFile } from './board/schema.ts';
import { cellOfText } from './board/table/tsv.ts';
import { isDrawingType } from './drawings.ts';
import { createTextFinder, FIND_MATCHES_MAX, type FindOptions, type ReplaceSplice } from './find-text.ts';
import { entryStarts, memberStart, rootStart, stringBody, unitStarts, valueEnd } from './json-text.ts';

/** Which words of a drawing: a text's or shape's own, a connector's label, one cell of a table (from 0). */
export type DrawingPlace = { kind: 'text' } | { kind: 'label' } | { kind: 'cell'; row: number; col: number };

export type DrawingMatch = {
  /** The wall it is drawn on. */
  wall: string;
  /** The drawing's id, to pick it or bring it into view. */
  item: string;
  place: DrawingPlace;
  /** Offsets [from, to) in `plain`. */
  from: number;
  to: number;
  /** The matched text. */
  text: string;
  /** All the words of that place, as plain text (the same string for every match in it): what a list shows around the match. */
  plain: string;
  /** The drawing, or a group it is in, is locked: Replace leaves it as it is. */
  locked: boolean;
};

/** In reading order, wall by wall. `capped`: more than `FIND_MATCHES_MAX`, or the search gave up; the list is not complete. */
export type DrawingsFindResult = { matches: DrawingMatch[]; capped: boolean };

type Hit = { from: number; to: number };
/** One place with matches: where it is in the parsed board (page and item by position) and what it holds. */
type Found = { page: number; index: number; wall: string; item: string; type: string; place: DrawingPlace; source: TextSource; hits: Hit[]; locked: boolean };

const placeOf = ({ field }: TextSource): DrawingPlace | null => (field.kind === 'text' || field.kind === 'label' || field.kind === 'cell' ? field : null);

const search = (board: BoardFile, walls: readonly string[], find: string, options: FindOptions): { found: Found[]; capped: boolean } => {
  const finder = createTextFinder(find, options);
  const found: Found[] = [];
  let count = 0;
  for (const wall of new Set(walls)) {
    const at = board.pages.findIndex((page) => page.id === wall);
    const page = board.pages[at];
    if (page === undefined) continue;
    const indexOf = new Map<unknown, number>(page.items.map((item, index) => [item, index]));
    for (const { item, locked } of orderedItems(page)) {
      if (!isDrawingType(item.type)) continue;
      for (const source of sourcesOf(item)) {
        const place = placeOf(source);
        if (place === null) continue;
        const chips = chipSpans(source.value);
        let chip = 0;
        const hits: Hit[] = [];
        for (const hit of finder.matchesIn(source.text)) {
          while (chip < chips.length && (chips[chip]?.[1] ?? 0) <= hit.from) chip += 1;
          if ((chips[chip]?.[0] ?? Infinity) >= hit.to) hits.push(hit);
        }
        if (finder.spent() || count + hits.length > FIND_MATCHES_MAX) {
          hits.length = Math.min(hits.length, FIND_MATCHES_MAX - count);
          if (hits.length > 0) found.push({ page: at, index: indexOf.get(item) ?? -1, wall, item: item.id, type: item.type, place, source, hits, locked });
          return { found, capped: true };
        }
        count += hits.length;
        if (hits.length > 0) found.push({ page: at, index: indexOf.get(item) ?? -1, wall, item: item.id, type: item.type, place, source, hits, locked });
      }
    }
  }
  return { found, capped: false };
};

/** Every match of `find` in the drawings of `walls` (wall ids; one with no drawings finds nothing). */
export const findInDrawings = (board: BoardFile, walls: readonly string[], find: string, options: FindOptions): DrawingsFindResult => {
  const { found, capped } = search(board, walls, find, options);
  return {
    matches: found.flatMap(({ wall, item, place, source, hits, locked }) => hits.map((hit): DrawingMatch => ({ wall, item, place, ...hit, text: source.text.slice(hit.from, hit.to), plain: source.text, locked }))),
    capped,
  };
};

// ---- replace ----

export type DrawingsReplacePlan = {
  /** The whole new file text (the old one when nothing is replaced). */
  text: string;
  /** Places replaced. */
  count: number;
  /** Matches left as they are because the drawing is locked. */
  locked: number;
  /** What changes in the OLD text, ascending, never overlapping (a match over several runs is several of them). */
  splices: ReplaceSplice[];
};

/**
 * 'unreadable': not a drawings file (the agent may be half way through it); 'newer': a newer schema, read only here;
 * 'too-many': more than `FIND_MATCHES_MAX` places; 'too-long': words past what their place holds; 'empty': a text left
 * with no words, which nobody could see or pick again; 'too-large': the file would pass its cap; 'not-exact': the
 * result did not read back as expected. For one place: 'missing' (no such position) and 'locked'.
 */
export type DrawingsReplaceRefusal = 'unreadable' | 'newer' | 'too-many' | 'too-long' | 'empty' | 'too-large' | 'not-exact' | 'missing' | 'locked';

type Obj = Record<string | number, unknown>;
/** One string or number that changes: how to reach it in a parsed board, where it starts in the text, its value now and then. */
type Leaf = { holder: (board: BoardFile) => Obj | null; key: string | number; start: number; now: unknown; next: string | number; edits: (Hit & { replacement: string })[] };

const asObj = (value: unknown): Obj | null => (typeof value === 'object' && value !== null ? (value as Obj) : null);

/** Where the parts of the file are in its text, each list looked up once. */
const locatorOf = (text: string) => {
  const lists = new Map<number, number[]>();
  const entries = (at: number | null): number[] => {
    if (at === null) return [];
    const known = lists.get(at);
    if (known !== undefined) return known;
    const starts = entryStarts(text, at);
    lists.set(at, starts);
    return starts;
  };
  const items = new Map<number, number[]>();
  const pages = entries(memberStart(text, rootStart(text), 'pages'));
  return {
    entries,
    item: (page: number, index: number): number | null => {
      const known = items.get(page) ?? entries(memberStart(text, pages[page] ?? 0, 'items'));
      items.set(page, known);
      return known[index] ?? null;
    },
    member: (at: number | null, key: string): number | null => (at === null ? null : memberStart(text, at, key)),
  };
};

/** `value` with the edits (ascending, apart) made. */
const edited = (value: string, edits: readonly (Hit & { replacement: string })[]): string => {
  let out = '';
  let at = 0;
  for (const edit of edits) {
    out += value.slice(at, edit.from) + edit.replacement;
    at = edit.to;
  }
  return out + value.slice(at);
};

/** The strings and numbers one place's matches change; null when the text and the parsed board do not agree. */
const leavesOf = (found: Found, rows: (start: number | null) => number[], locate: ReturnType<typeof locatorOf>, replace: string): Leaf[] | null => {
  const { page, index, place, source } = found;
  const itemOf = (board: BoardFile): Obj | null => asObj(board.pages[page]?.items[index]);
  let start = locate.item(page, index);
  let holder = itemOf;
  let key: string | number;
  if (place.kind === 'cell') {
    const { row, col } = place;
    const rowOf = (board: BoardFile): Obj | null => asObj(asObj(itemOf(board)?.rows)?.[row]);
    start = locate.entries(rows(start)[row] ?? null)[col] ?? null;
    if (isObject(source.cell)) {
      holder = (board) => asObj(rowOf(board)?.[col]);
      key = 'text';
      start = locate.member(start, key);
    } else {
      holder = rowOf;
      key = col;
    }
  } else {
    key = place.kind;
    start = locate.member(start, key);
  }
  if (start === null) return null;
  const { value } = source;
  if (!isObject(value)) {
    const edits = found.hits.map((hit) => ({ ...hit, replacement: replace }));
    const text = edited(source.text, edits);
    const isNumber = typeof source.cell === 'number';
    return [{ holder, key, start, now: isNumber ? source.cell : value, next: isNumber ? cellOfText(text) : text, edits }];
  }
  // Rich text: the runs in order with their place in the plain text, and the matches walked beside them.
  const leaves: Leaf[] = [];
  const blocks = value.blocks as { runs: { t: string }[] }[];
  const blockStarts = locate.entries(locate.member(start, 'blocks'));
  let at = 0;
  let next = 0;
  for (const [b, block] of blocks.entries()) {
    let runStarts: number[] | null = null;
    for (const [r, run] of block.runs.entries()) {
      const end = at + run.t.length;
      const edits: Leaf['edits'] = [];
      while (next < found.hits.length) {
        const hit = found.hits[next];
        if (hit === undefined || hit.from >= end) break;
        // The new words go where the match starts; the runs after it only lose their part.
        if (hit.to > at && end > at) edits.push({ from: Math.max(hit.from, at) - at, to: Math.min(hit.to, end) - at, replacement: hit.from >= at ? replace : '' });
        if (hit.to > end) break;
        next += 1;
      }
      if (edits.length > 0) {
        runStarts ??= locate.entries(locate.member(blockStarts[b] ?? null, 'runs'));
        const runStart = locate.member(runStarts[r] ?? null, 't');
        if (runStart === null) return null;
        leaves.push({ holder: (board) => asObj(asObj(asObj(asObj(asObj(holder(board)?.[key])?.blocks)?.[b])?.runs)?.[r]), key: 't', start: runStart, now: run.t, next: edited(run.t, edits), edits });
      }
      at = end;
    }
    at += 1;
  }
  return next === found.hits.length ? leaves : null;
};

/** The changes in the text for one leaf; null when what stands there is not its value. */
const splicesOf = (text: string, leaf: Leaf): ReplaceSplice[] | null => {
  const end = valueEnd(text, leaf.start);
  if (JSON.parse(text.slice(leaf.start, end)) !== leaf.now) return null;
  if (typeof leaf.now !== 'string') return [{ from: leaf.start, to: end, replacement: JSON.stringify(leaf.next) }];
  const units = unitStarts(text, leaf.start);
  return leaf.edits.map((edit) => ({ from: units[edit.from] ?? end, to: units[edit.to] ?? end, replacement: stringBody(edit.replacement) }));
};

/**
 * Plan a replace in the text of drawings.json: every unlocked match on `walls`, or with `only` the one at that position
 * in `findInDrawings`' list for the same walls (locked ones counted).
 */
export const planDrawingsReplace = (text: string, walls: readonly string[], find: string, replace: string, options: FindOptions, only?: number): DrawingsReplacePlan | DrawingsReplaceRefusal => {
  const parsed = parseBoard(text);
  if (!parsed.ok) return 'unreadable';
  if (parsed.readOnly) return 'newer';
  const { found, capped } = search(parsed.board, walls, find, options);
  if (capped) return 'too-many';
  let open = found.filter((one) => !one.locked);
  let locked = found.reduce((sum, one) => sum + (one.locked ? one.hits.length : 0), 0);
  if (only !== undefined) {
    let before = 0;
    const one = found.find((entry) => {
      before += entry.hits.length;
      return only < before;
    });
    const hit = one?.hits[only - (before - one.hits.length)];
    if (one === undefined || hit === undefined) return 'missing';
    if (one.locked) return 'locked';
    open = [{ ...one, hits: [hit] }];
    locked = 0;
  }
  const count = open.reduce((sum, one) => sum + one.hits.length, 0);
  if (count === 0) return { text, count, locked, splices: [] };

  const locate = locatorOf(text);
  const rowStarts = new Map<number | null, number[]>();
  const rows = (item: number | null): number[] => {
    const known = rowStarts.get(item) ?? locate.entries(locate.member(item, 'rows'));
    rowStarts.set(item, known);
    return known;
  };
  const leaves: Leaf[] = [];
  const splices: ReplaceSplice[] = [];
  for (const one of open) {
    const length = one.source.text.length + one.hits.reduce((sum, hit) => sum + replace.length - (hit.to - hit.from), 0);
    if (length > capOf(one.source.field)) return 'too-long';
    if (one.type === 'text' && edited(one.source.text, one.hits.map((hit) => ({ ...hit, replacement: replace }))).trim() === '') return 'empty';
    const mine = leavesOf(one, rows, locate, replace);
    if (mine === null) return 'not-exact';
    for (const leaf of mine) {
      const changes = splicesOf(text, leaf);
      if (changes === null) return 'not-exact';
      leaves.push(leaf);
      splices.push(...changes);
    }
  }
  // Reading order is not file order.
  splices.sort((a, b) => a.from - b.from);
  let out = '';
  let at = 0;
  for (const splice of splices) {
    if (splice.from < at) return 'not-exact';
    out += text.slice(at, splice.from) + splice.replacement;
    at = splice.to;
  }
  out += text.slice(at);

  // Read back: a good board whose changed words are the expected ones and which, with the old words, is the old board.
  const after = parseBoard(out);
  if (!after.ok) return after.fatal.code === 'board-too-big' ? 'too-large' : 'not-exact';
  for (const leaf of leaves) {
    const holder = leaf.holder(after.board);
    if (holder === null || holder[leaf.key] !== leaf.next) return 'not-exact';
    holder[leaf.key] = leaf.now;
  }
  return JSON.stringify(after.board) === JSON.stringify(parsed.board) ? { text: out, count, locked, splices } : 'not-exact';
};
