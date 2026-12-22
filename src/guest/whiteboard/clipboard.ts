// Copy, cut, paste and duplicate for a board (whiteboard technical AD-18 "Copy and paste"). Pure: a copy is a
// `BoardFragment` as JSON plus the plain text of what was copied, and a paste is a list of ops for the doc to apply
// as one undo step. The one place that touches a clipboard is `writeCopy` / `readPaste`, through a port that the
// frame's `copy`, `cut` and `paste` events fill (`event.clipboardData` fits); nothing here uses the DOM.
//
// What is pasted is never trusted, even when it says it is ours: it goes through `parseFragment` (the file's own
// rules, so text, colours, links and sizes are the ones a board file may hold), every id is given a fresh one that the
// board does not use, references are pointed at the fresh ids or dropped, and the board's item cap is checked before
// any op is made. `text/html` is never read.

import { boardIds, freeId, topicIds } from '../../shared/board/ops.ts';
import { BOARD_FRAGMENT_SCHEMA, CONTAINER_TYPES, isObject, own, parseFragment, type BoardFragment } from '../../shared/board/parse.ts';
import { defaultSize } from '../../shared/board/placement.ts';
import { cleanText, runsToPlain, safeLink } from '../../shared/board/rich-text.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage, Topic } from '../../shared/board/schema.ts';
import { partRefOfText } from '../../shared/data/part-ref.ts';
import { BOARD_CLIPBOARD_ITEMS_MAX, BOARD_COORD_MAX, BOARD_ITEMS_MAX, BOARD_TEXT_MAX } from '../../shared/limits.ts';
import type { JsonObject } from '../../shared/types.ts';

type Obj = Record<string, unknown>;

export const BOARD_CLIPBOARD_MIME = 'application/x-design-chamber-board+json';
/** Ctrl/Cmd+D and the first paste in place land this far down and right. */
export const BOARD_DUPLICATE_OFFSET = 24;
/** One sticky per line (Ctrl/Cmd+Shift+V): the most lines one paste turns into stickies. */
export const BOARD_PASTE_LINES_MAX = 200;
const LINE_GAP = 24;
const LINE_COLUMNS = 5;

/** A clipboard as a `copy`, `cut` or `paste` event gives it. */
export type ClipboardPort = { getData(type: string): string; setData(type: string, value: string): void };

/** What one copy put on the clipboard: the fragment as JSON and the plain text other apps get. */
export type BoardCopy = { json: string; text: string; count: number };

/** The last copy made in this frame, for hosts whose clipboard drops our own type (AD-18, to verify per §15). */
export type ClipboardMemory = { last: BoardCopy | null };
export const createClipboardMemory = (): ClipboardMemory => ({ last: null });

export type CopyResult = { ok: true; copy: BoardCopy } | { ok: false; message: string };
export type PasteResult =
  /** `ids`: the new items, to select. `assets`: media of another board the items name, for the media copy (W2). `cut`: some plain text did not fit. */
  | { ok: true; ops: BoardOp[]; ids: string[]; assets: { source: string; rel: string; sha: string }[]; cut?: boolean }
  | { ok: false; message: string };

/** Where a paste lands: its middle on a point, or everything moved by an offset from where it was copied. */
export type PastePlace = { at: { x: number; y: number } } | { offset: { dx: number; dy: number } };

const NOTHING_TO_COPY = 'There is nothing to copy.';
const TOO_MANY_TO_COPY = `One copy holds up to ${BOARD_CLIPBOARD_ITEMS_MAX.toLocaleString('en-US')} items. Select fewer and copy again.`;
const CAP_WORDS = BOARD_ITEMS_MAX.toLocaleString('en-US');

/** Said when an add is refused because the board holds as many items and topics as it can (requirement spec, Limits). */
export const BOARD_FULL_SENTENCE = `This board has ${CAP_WORDS} items and topics, the most a board can hold. Delete some, or move them to a new board.`;

/** Said when an add would go over the cap: full, or how many still fit. Nothing is added either way. */
export const boardRoomSentence = (room: number, verb: 'pasted' | 'added'): string =>
  room <= 0
    ? BOARD_FULL_SENTENCE
    : `Only ${room} more ${room === 1 ? 'item fits' : 'items fit'} on this board (it holds up to ${CAP_WORDS} items and topics), so nothing was ${verb}. ${verb === 'pasted' ? 'Delete some, or paste fewer.' : 'Delete some first.'}`;
const NO_PAGE = 'That board page is gone, so there is nowhere to paste.';
const NO_TEXT = 'There is no text to paste.';
const NOTHING_TO_PASTE = 'There is nothing in that copy to paste.';

// ---- copy ----

const pageHolding = (board: BoardFile, ids: ReadonlySet<string>): BoardPage | null => board.pages.find((page) => page.items.some((item) => ids.has(item.id))) ?? null;

/** The chosen items of one page plus everything inside a chosen section or group, in z-order. */
const withMembers = (page: BoardPage, ids: ReadonlySet<string>): BoardItem[] => {
  const chosen = new Set<string>();
  for (const item of page.items) if (ids.has(item.id)) chosen.add(item.id);
  // Nesting is at most a handful deep: walk until nothing more joins.
  for (let grew = true; grew; ) {
    grew = false;
    for (const item of page.items) {
      const inside = own(item, 'in');
      if (!chosen.has(item.id) && typeof inside === 'string' && chosen.has(inside)) {
        chosen.add(item.id);
        grew = true;
      }
    }
  }
  return page.items.filter((item) => chosen.has(item.id));
};

/** A cell as text for another app. A cell that a spreadsheet would run as a formula gets a leading apostrophe. */
const cellText = (cell: unknown): string => {
  const text = (typeof cell === 'number' ? String(cell) : isObject(cell) ? runsToPlain(own(cell, 'text')) : typeof cell === 'string' ? cell : '').replace(/[\t\r\n]+/g, ' ');
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
};

const topicLines = (root: unknown): string[] => {
  const lines: string[] = [];
  const stack: { topic: unknown; depth: number }[] = [{ topic: root, depth: 0 }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (next === undefined || !isObject(next.topic)) continue;
    lines.push(`${'  '.repeat(Math.min(next.depth, 32))}${runsToPlain(own(next.topic, 'text')).replace(/\s*\n\s*/g, ' ')}`);
    const children = own(next.topic, 'children');
    if (Array.isArray(children)) for (let n = children.length - 1; n >= 0; n -= 1) stack.push({ topic: children[n], depth: next.depth + 1 });
  }
  return lines;
};

/** The words of one item for `text/plain`, or '' when it has none. */
export const itemPlainText = (item: BoardItem): string => {
  if (item.type === 'mindmap') return topicLines(own(item, 'root')).join('\n');
  const rows = own(item, 'rows');
  if (item.type === 'table' && Array.isArray(rows)) return rows.map((row) => (Array.isArray(row) ? row.map(cellText).join('\t') : '')).join('\n');
  for (const key of ['text', 'title', 'label']) {
    const words = runsToPlain(own(item, key));
    if (words !== '') return words;
  }
  return '';
};

const copyOf = (fragment: BoardFragment, text: string, count: number): CopyResult => {
  if (count === 0) return { ok: false, message: NOTHING_TO_COPY };
  if (count > BOARD_CLIPBOARD_ITEMS_MAX) return { ok: false, message: TOO_MANY_TO_COPY };
  // Another app gets the words. With no words it gets a short label, which also lets this frame know its own copy again.
  return { ok: true, copy: { json: JSON.stringify(fragment), text: text !== '' ? text : `Board items (${count})`, count } };
};

/** A board file’s path when the item shows one (a picture or a video), else null. */
const mediaRelOf = (item: BoardItem | Obj): string | null => {
  const src = own(item, 'src');
  return (item.type === 'image' || item.type === 'video') && typeof src === 'string' && src !== '' ? src : null;
};

/**
 * Copies items (of the one board page they are on) with what is inside the sections and groups among them.
 * `shaOf`: the fingerprint of this board’s file at a path, when known; each picture or video file is named once in
 * `assets` with it, so a paste on another board can bring the file (W2). A file not known yet is left to the paste.
 */
export const copyItems = (board: BoardFile, ids: readonly string[], source: string | null, shaOf: (rel: string) => string | null = () => null): CopyResult => {
  const wanted = new Set(ids);
  const page = pageHolding(board, wanted);
  const items = page === null ? [] : withMembers(page, wanted);
  const text = items.map(itemPlainText).filter((words) => words !== '').join('\n');
  const assets: { rel: string; sha: string }[] = [];
  const named = new Set<string>();
  for (const item of items) {
    const rel = mediaRelOf(item);
    if (rel === null || named.has(rel)) continue;
    named.add(rel);
    const sha = shaOf(rel);
    if (sha !== null && /^[0-9a-f]{64}$/.test(sha)) assets.push({ rel, sha });
  }
  return copyOf({ schema: BOARD_FRAGMENT_SCHEMA, items, topics: [], assets, source }, text, items.length);
};

/** Copies mind-map topics with their branches; a topic under another chosen topic travels with that one. */
export const copyTopics = (board: BoardFile, mapId: string, ids: readonly string[], source: string | null): CopyResult => {
  const wanted = new Set(ids);
  let map: BoardItem | null = null;
  for (const page of board.pages) for (const item of page.items) if (item.id === mapId && item.type === 'mindmap') map = item;
  const topics: Topic[] = [];
  const stack: unknown[] = map === null ? [] : [own(map, 'root')];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (!isObject(topic)) continue;
    if (typeof topic.id === 'string' && wanted.has(topic.id)) {
      topics.push(topic as Topic);
      continue;
    }
    const children = own(topic, 'children');
    if (Array.isArray(children)) for (let n = children.length - 1; n >= 0; n -= 1) stack.push(children[n]);
  }
  return copyOf({ schema: BOARD_FRAGMENT_SCHEMA, items: [], topics, assets: [], source }, topics.flatMap(topicLines).join('\n'), topics.length);
};

/** The removes of a cut: the chosen items and what is inside the sections and groups among them, top first. */
export const removeOps = (board: BoardFile, ids: readonly string[]): BoardOp[] => {
  const wanted = new Set(ids);
  const page = pageHolding(board, wanted);
  return page === null ? [] : withMembers(page, wanted).reverse().map((item): BoardOp => ({ op: 'remove', id: item.id }));
};

// ---- the clipboard itself ----

/** Puts a copy on the clipboard (inside a `copy` or `cut` event) and remembers it for this frame. */
export const writeCopy = (port: ClipboardPort, copy: BoardCopy, memory: ClipboardMemory): void => {
  memory.last = copy;
  port.setData('text/plain', copy.text);
  port.setData(BOARD_CLIPBOARD_MIME, copy.json);
};

/**
 * What a paste event holds for the board: our own type first; plain text that is exactly this frame's last copy is
 * that copy (the host clipboard dropped our type); any other plain text is text. `text/html` is not looked at.
 */
export const readPaste = (port: ClipboardPort, memory: ClipboardMemory): { kind: 'board'; json: string } | { kind: 'text'; text: string } | null => {
  const read = (type: string): string => {
    try {
      const value: unknown = port.getData(type);
      return typeof value === 'string' ? value : '';
    } catch {
      return '';
    }
  };
  const json = read(BOARD_CLIPBOARD_MIME);
  if (json !== '') return { kind: 'board', json };
  const text = read('text/plain');
  if (text === '') return null;
  if (memory.last !== null && text === memory.last.text) return { kind: 'board', json: memory.last.json };
  return { kind: 'text', text };
};

// ---- paste ----

const clampCoord = (value: number): number => Math.max(-BOARD_COORD_MAX, Math.min(BOARD_COORD_MAX, Math.round(value)));
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A topic tree copied with fresh ids. Iterative. */
const mintTopics = (root: Obj, mint: (id: string) => string): Obj => {
  const copy = (topic: Obj): Obj => ({ ...topic, id: mint(String(topic.id)) });
  const top = copy(root);
  const stack: Obj[] = [top];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (topic === undefined) break;
    const children = own(topic, 'children');
    if (!Array.isArray(children)) continue;
    const next = children.map((child) => (isObject(child) ? copy(child) : child));
    topic.children = next;
    for (const child of next) if (isObject(child)) stack.push(child);
  }
  return top;
};

const boundsOf = (items: readonly Obj[]): { x: number; y: number; w: number; h: number } | null => {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const item of items) {
    if (!isNumber(item.x) || !isNumber(item.y)) continue;
    left = Math.min(left, item.x);
    top = Math.min(top, item.y);
    right = Math.max(right, item.x + (isNumber(item.w) ? item.w : 0));
    bottom = Math.max(bottom, item.y + (isNumber(item.h) ? item.h : 0));
  }
  return left === Infinity ? null : { x: left, y: top, w: right - left, h: bottom - top };
};

const shiftOf = (items: readonly Obj[], place: PastePlace): { dx: number; dy: number } => {
  if ('offset' in place) return { dx: isNumber(place.offset.dx) ? place.offset.dx : 0, dy: isNumber(place.offset.dy) ? place.offset.dy : 0 };
  const bounds = boundsOf(items);
  if (bounds === null || !isNumber(place.at.x) || !isNumber(place.at.y)) return { dx: 0, dy: 0 };
  return { dx: place.at.x - (bounds.x + bounds.w / 2), dy: place.at.y - (bounds.y + bounds.h / 2) };
};

const countOf = (board: BoardFile): number => {
  let count = 0;
  for (const page of board.pages) for (const item of page.items) count += 1 + (item.type === 'mindmap' ? topicIds(own(item, 'root')).length : 0);
  return count;
};

/**
 * The ops that paste a copy onto a board page. `json` is whatever the clipboard held under our type: it is read with
 * `parseFragment` and refused with its sentence when it is not a fragment a board could hold.
 * `slug`: this board, so media of another board is named in `assets`.
 */
export const pasteItems = (board: BoardFile, pageId: string, json: string, place: PastePlace, slug: string | null = null): PasteResult => {
  const parsed = parseFragment(json);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const { fragment } = parsed;
  const page = board.pages.find((entry) => entry.id === pageId);
  if (page === undefined) return { ok: false, message: NO_PAGE };

  // Topics copied on their own land as mind maps of their own, each topic the root of one. A map's id is one the copy
  // does not use, so it never stands for a copied item when the ids are made new below.
  const inCopy = new Set([...fragment.items.flatMap((item) => [item.id, ...(item.type === 'mindmap' ? topicIds(own(item, 'root')) : [])]), ...fragment.topics.flatMap((topic) => topicIds(topic))]);
  let mapNumber = 0;
  const mapId = (): string => {
    do mapNumber += 1;
    while (inCopy.has(`map_${mapNumber}`));
    return `map_${mapNumber}`;
  };
  const loose: Obj[] = fragment.topics.map((topic, n) => ({ id: mapId(), type: 'mindmap', x: n * BOARD_DUPLICATE_OFFSET, y: n * BOARD_DUPLICATE_OFFSET, root: topic }));
  const source: Obj[] = [...(fragment.items as unknown as Obj[]), ...loose];
  if (source.length === 0) return { ok: false, message: NOTHING_TO_PASTE };
  const incoming = source.reduce((sum, item) => sum + 1 + (item.type === 'mindmap' ? topicIds(own(item, 'root')).length : 0), 0);
  if (countOf(board) + incoming > BOARD_ITEMS_MAX) return { ok: false, message: boardRoomSentence(BOARD_ITEMS_MAX - countOf(board), 'pasted') };

  // Every id is new to this board and to this paste: nothing pasted can take the place of something that is there.
  const taken = boardIds(board);
  const fresh = new Map<string, string>();
  const mint = (id: string): string => {
    const made = freeId(id, (candidate) => taken.has(candidate));
    taken.add(made);
    fresh.set(id, made);
    return made;
  };
  for (const item of source) mint(String(item.id));

  const onPage = new Set(page.items.map((item) => item.id));
  const inPlace = 'offset' in place;
  const { dx, dy } = shiftOf(source, place);
  const moved = (value: unknown, by: number): unknown => (isNumber(value) ? clampCoord(value + by) : value);

  /** A connector end pointed at the pasted copy of its item; null when its item is neither pasted nor on this page. */
  const endOf = (end: unknown): unknown | null => {
    if (!isObject(end)) return end;
    const target = own(end, 'item');
    if (typeof target !== 'string') return { ...end, x: moved(end.x, dx), y: moved(end.y, dy) };
    const pasted = fresh.get(target);
    if (pasted !== undefined) return { ...end, item: pasted };
    return onPage.has(target) ? end : null;
  };

  const ops: BoardOp[] = [];
  const ids: string[] = [];
  for (const original of source) {
    const item: Obj = { ...original, id: fresh.get(String(original.id)) ?? String(original.id) };
    if (isNumber(item.x)) item.x = moved(item.x, dx);
    if (isNumber(item.y)) item.y = moved(item.y, dy);

    const inside = own(item, 'in');
    if (typeof inside === 'string') {
      const pasted = fresh.get(inside);
      // Its section came along: it is inside the copy. A duplicate in place stays in the section it was in.
      if (pasted !== undefined) item.in = pasted;
      else if (!(inPlace && onPage.has(inside))) delete item.in;
    }
    // A counter follows the section it counts when that came along; a template pastes through here too.
    if (item.type === 'widget' && item.widget === 'counter' && typeof item.section === 'string') item.section = fresh.get(item.section) ?? item.section;
    if (item.type === 'connector') {
      const from = endOf(own(item, 'from'));
      const to = endOf(own(item, 'to'));
      // A connector whose other end stayed behind on another board has nothing to hold on to.
      if (from === null || to === null) continue;
      item.from = from;
      item.to = to;
    }
    const link = own(item, 'link');
    const local = typeof link === 'string' ? /^#(page|item):(.+)$/.exec(link) : null;
    // The file's rules let a link that is not a web address or a board link stay as text; a paste does not carry it at all.
    if (link !== undefined && safeLink(link) === null) delete item.link;
    else if (local !== null) {
      const target = local[2] ?? '';
      const pasted = local[1] === 'item' ? fresh.get(target) : undefined;
      if (pasted !== undefined) item.link = `#item:${pasted}`;
      else if (local[1] === 'item' ? !taken.has(target) || fresh.has(target) : !board.pages.some((entry) => entry.id === target)) delete item.link;
    }
    if (item.type === 'mindmap' && isObject(own(item, 'root'))) item.root = mintTopics(item.root as Obj, mint);
    ops.push({ op: 'add', page: pageId, item: item as JsonObject });
    ids.push(item.id as string);
  }
  if (ops.length === 0) return { ok: false, message: NOTHING_TO_PASTE };
  // Every file the pasted items show is named, once, with its fingerprint when the copy knew it ('' when not).
  const from = fragment.source;
  const assets: { source: string; rel: string; sha: string }[] = [];
  if (from !== null && from !== slug) {
    const shas = new Map(fragment.assets.map((asset) => [asset.rel, asset.sha]));
    const named = new Set<string>();
    for (const op of ops) {
      const rel = op.op === 'add' ? mediaRelOf(op.item as Obj) : null;
      if (rel === null || named.has(rel)) continue;
      named.add(rel);
      assets.push({ source: from, rel, sha: shas.get(rel) ?? '' });
    }
  }
  return { ok: true, ops, ids, assets };
};

/** The ops that paste copied topics under a topic of a mind map, after its last child, with fresh ids. */
export const pasteTopics = (board: BoardFile, mapId: string, parentId: string, json: string): PasteResult => {
  const parsed = parseFragment(json);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const topics = parsed.fragment.topics as unknown as Obj[];
  if (topics.length === 0) return { ok: false, message: NOTHING_TO_PASTE };
  let parent: Obj | null = null;
  for (const page of board.pages) {
    for (const item of page.items) {
      if (item.id !== mapId || item.type !== 'mindmap') continue;
      const stack: unknown[] = [own(item, 'root')];
      while (stack.length > 0 && parent === null) {
        const topic = stack.pop();
        if (!isObject(topic)) continue;
        if (topic.id === parentId) parent = topic;
        const children = own(topic, 'children');
        if (Array.isArray(children)) stack.push(...children);
      }
    }
  }
  if (parent === null) return { ok: false, message: 'That topic is gone, so there is nowhere to paste.' };
  if (countOf(board) + topics.reduce((sum, topic) => sum + topicIds(topic).length, 0) > BOARD_ITEMS_MAX) return { ok: false, message: boardRoomSentence(BOARD_ITEMS_MAX - countOf(board), 'pasted') };
  const taken = boardIds(board);
  const mint = (id: string): string => {
    const made = freeId(id, (candidate) => taken.has(candidate));
    taken.add(made);
    return made;
  };
  const children = own(parent, 'children');
  const start = Array.isArray(children) ? children.length : 0;
  const made = topics.map((topic) => mintTopics(topic, mint));
  return { ok: true, ops: made.map((topic, n): BoardOp => ({ op: 'topic-add', map: mapId, parent: parentId, index: start + n, topic: topic as JsonObject })), ids: made.map((topic) => topic.id as string), assets: [] };
};

/** Ctrl/Cmd+D and Alt-drag: the items again, moved by `offset`, as one list of ops. */
export const duplicateItems = (board: BoardFile, ids: readonly string[], offset: { dx: number; dy: number } = { dx: BOARD_DUPLICATE_OFFSET, dy: BOARD_DUPLICATE_OFFSET }): PasteResult => {
  const page = pageHolding(board, new Set(ids));
  const copied = copyItems(board, ids, null);
  if (page === null || !copied.ok) return { ok: false, message: copied.ok ? NOTHING_TO_COPY : copied.message };
  return pasteItems(board, page.id, copied.copy.json, { offset });
};

/**
 * Plain text from another app as a sticky note with its middle on `at`; with `perLine`, one sticky per line that has
 * text, in rows. Control characters are dropped and the text is cut to what one item may hold. A data page's part link
 * (Copy part link) is the part itself; with `perLine`, words like any others.
 */
export const pasteText = (board: BoardFile, pageId: string, text: string, at: { x: number; y: number }, options: { perLine?: boolean } = {}): PasteResult => {
  if (!board.pages.some((page) => page.id === pageId)) return { ok: false, message: NO_PAGE };
  const ref = options.perLine === true || typeof text !== 'string' ? null : partRefOfText(text);
  if (ref !== null) {
    if (countOf(board) + 1 > BOARD_ITEMS_MAX) return { ok: false, message: boardRoomSentence(BOARD_ITEMS_MAX - countOf(board), 'pasted') };
    const ids = boardIds(board);
    const id = freeId('dp_paste', (candidate) => ids.has(candidate));
    const { w, h } = defaultSize({ id, type: 'data-part' });
    const item = { id, type: 'data-part', x: clampCoord((isNumber(at.x) ? at.x : 0) - w / 2), y: clampCoord((isNumber(at.y) ? at.y : 0) - h / 2), w, h, ref };
    return { ok: true, ops: [{ op: 'add', page: pageId, item }], ids: [id], assets: [] };
  }
  const clean = cleanText(typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '');
  const whole = (options.perLine === true ? clean.split('\n') : [clean]).map((part) => part.trim()).filter((part) => part !== '');
  const parts = whole.slice(0, BOARD_PASTE_LINES_MAX).map((part) => part.slice(0, BOARD_TEXT_MAX));
  const cut = whole.length > parts.length || whole.some((part) => part.length > BOARD_TEXT_MAX);
  if (parts.length === 0) return { ok: false, message: NO_TEXT };
  if (countOf(board) + parts.length > BOARD_ITEMS_MAX) return { ok: false, message: boardRoomSentence(BOARD_ITEMS_MAX - countOf(board), 'pasted') };
  const taken = boardIds(board);
  const size = defaultSize({ id: 'st', type: 'sticky' } as BoardItem);
  const columns = Math.min(parts.length, LINE_COLUMNS);
  const rows = Math.ceil(parts.length / columns);
  const left = (isNumber(at.x) ? at.x : 0) - (columns * size.w + (columns - 1) * LINE_GAP) / 2;
  const top = (isNumber(at.y) ? at.y : 0) - (rows * size.h + (rows - 1) * LINE_GAP) / 2;
  const ids: string[] = [];
  const ops = parts.map((part, n): BoardOp => {
    const id = freeId('st_paste', (candidate) => taken.has(candidate));
    taken.add(id);
    ids.push(id);
    const x = clampCoord(left + (n % columns) * (size.w + LINE_GAP));
    const y = clampCoord(top + Math.floor(n / columns) * (size.h + LINE_GAP));
    return { op: 'add', page: pageId, item: { id, type: 'sticky', x, y, w: size.w, h: size.h, text: part } };
  });
  return { ok: true, ops, ids, assets: [], ...(cut ? { cut } : {}) };
};

/** True for a type that holds other items (what `copyItems` follows). */
export const isContainer = (item: BoardItem): boolean => CONTAINER_TYPES.has(item.type);
