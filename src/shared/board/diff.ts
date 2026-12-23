// What changed between two boards (documentation/specs/phase-4-whiteboard-technical.md AD-9, AD-20). Pure.
//
// - `diffBoards(a, b)`: every added, removed and changed page, item and topic, by id.
// - `summarizeDiff`: the counts the notice shows ("The agent changed 14 items on Ideas") and the busiest page.
// - `invertDiff(a, b, scope)`: ops that take `b` back to `a`, only for the ids in `scope` (the notice's Undo reverts the
//   agent's changes item by item, then rebases like any edit).
// - `boardHandEdits` / `handEditsFromTxs` / `mergeBoardHandEdit`: the AD-20 ledger entry per board page, counted over
//   the user's own ops (Design Chamber's placement never counts). Moves and resizes are counted, never listed.

import { HAND_EDIT_ADDED_MAX, HAND_EDIT_DELETED_MAX, HAND_EDIT_QUOTE_MAX, HAND_EDIT_TEXT_MAX } from '../limits.ts';
import { stripDisplayControls } from '../display-text.ts';
import type { BoardHandEdit, JsonObject, JsonValue } from '../types.ts';
import { applyOps, createApplier, findTopic, topicIds } from './ops.ts';
import { isObject, own } from './parse.ts';
import { changedKeys, indexBoard, type BoardIndex } from './rebase.ts';
import { runsToPlain } from './rich-text.ts';
import type { BoardFile, BoardItem, BoardOp, BoardProps } from './schema.ts';

type Obj = Record<string, unknown>;

// ---- the diff ----

export type ItemRef = { id: string; page: string; type: string };
export type ItemChange = ItemRef & {
  /** Item keys whose values differ (a mind map's `root` is left out: its topics are diffed one by one). */
  keys: string[];
  /** The page it was on in `a` when it moved to another page, else null. */
  fromPage: string | null;
};
export type TopicRef = { map: string; id: string };
export type TopicChange = TopicRef & {
  /** Topic keys whose values differ (`children` left out), plus `parent` when it moved under another topic. */
  keys: string[];
};
export type PageChange = { id: string; keys: string[] };

export type BoardDiff = {
  items: { added: ItemRef[]; removed: ItemRef[]; changed: ItemChange[] };
  topics: { added: TopicRef[]; removed: TopicRef[]; changed: TopicChange[] };
  pages: { added: string[]; removed: string[]; changed: PageChange[] };
  /** Board-level keys (style, settings, unknown keys) that differ; `pages` left out. */
  board: string[];
};

const typeOf = (item: BoardItem): string => (typeof item.type === 'string' ? item.type : '');

/** Every difference between `a` and `b`, by id. Iterative; ids are unique in a parsed board. */
export const diffBoards = (a: BoardFile, b: BoardFile): BoardDiff => diffIndexes(a, b, indexBoard(a), indexBoard(b));

const diffIndexes = (a: BoardFile, b: BoardFile, ia: BoardIndex, ib: BoardIndex): BoardDiff => {
  const diff: BoardDiff = { items: { added: [], removed: [], changed: [] }, topics: { added: [], removed: [], changed: [] }, pages: { added: [], removed: [], changed: [] }, board: [] };
  for (const [id, entry] of ib.pages) {
    const before = ia.pages.get(id);
    if (before === undefined) {
      diff.pages.added.push(id);
      continue;
    }
    const keys = changedKeys(before.page, entry.page, ['items']);
    if (keys.length > 0) diff.pages.changed.push({ id, keys });
  }
  for (const id of ia.pages.keys()) if (!ib.pages.has(id)) diff.pages.removed.push(id);
  for (const [id, entry] of ib.items) {
    const before = ia.items.get(id);
    if (before === undefined) {
      diff.items.added.push({ id, page: entry.page, type: typeOf(entry.item) });
      continue;
    }
    const keys = changedKeys(before.item, entry.item, entry.item.type === 'mindmap' && before.item.type === 'mindmap' ? ['root'] : []);
    const fromPage = before.page === entry.page ? null : before.page;
    if (keys.length > 0 || fromPage !== null) diff.items.changed.push({ id, page: entry.page, type: typeOf(entry.item), keys, fromPage });
  }
  for (const [id, entry] of ia.items) if (!ib.items.has(id)) diff.items.removed.push({ id, page: entry.page, type: typeOf(entry.item) });
  for (const [id, entry] of ib.topics) {
    const before = ia.topics.get(id);
    if (before === undefined) {
      diff.topics.added.push({ map: entry.map, id });
      continue;
    }
    const keys = changedKeys(before.topic, entry.topic, ['children']);
    if (before.parent !== entry.parent || before.map !== entry.map) keys.push('parent');
    if (keys.length > 0) diff.topics.changed.push({ map: entry.map, id, keys });
  }
  for (const [id, entry] of ia.topics) if (!ib.topics.has(id)) diff.topics.removed.push({ map: entry.map, id });
  diff.board = changedKeys(a as unknown as Obj, b as unknown as Obj, ['pages']);
  return diff;
};

// ---- the notice's counts ----

export type DiffSummary = {
  /** Items changed in any way (added, removed, changed, or a mind map whose topics changed), each counted once. */
  total: number;
  /** Per board page, most changes first (ties in page order). */
  pages: { page: string; count: number; ids: string[] }[];
  /** The page Show switches to, or null when no item changed. */
  busiest: string | null;
  /** Board pages added, removed or changed (title, order, unknown keys). */
  pageChanges: number;
};

export const summarizeDiff = (diff: BoardDiff, a: BoardFile, b: BoardFile): DiffSummary => {
  const ia = indexBoard(a);
  const ib = indexBoard(b);
  const byPage = new Map<string, Set<string>>();
  const count = (page: string, id: string): void => {
    const set = byPage.get(page);
    if (set === undefined) byPage.set(page, new Set([id]));
    else set.add(id);
  };
  for (const ref of diff.items.added) count(ref.page, ref.id);
  for (const ref of diff.items.removed) count(ref.page, ref.id);
  for (const change of diff.items.changed) count(change.page, change.id);
  for (const ref of [...diff.topics.added, ...diff.topics.changed]) {
    const page = ib.items.get(ref.map)?.page;
    if (page !== undefined) count(page, ref.map);
  }
  for (const ref of diff.topics.removed) {
    const page = ib.items.get(ref.map)?.page ?? ia.items.get(ref.map)?.page;
    if (page !== undefined) count(page, ref.map);
  }
  const order = new Map<string, number>();
  b.pages.forEach((page, n) => order.set(page.id, n));
  a.pages.forEach((page, n) => {
    if (!order.has(page.id)) order.set(page.id, b.pages.length + n);
  });
  const pages = [...byPage].map(([page, ids]) => ({ page, count: ids.size, ids: [...ids] })).sort((x, y) => y.count - x.count || (order.get(x.page) ?? 0) - (order.get(y.page) ?? 0));
  const ids = new Set<string>();
  for (const entry of pages) for (const id of entry.ids) ids.add(id);
  const busiest = pages.find((entry) => ib.pages.has(entry.page))?.page ?? null;
  return { total: ids.size, pages, busiest, pageChanges: diff.pages.added.length + diff.pages.removed.length + diff.pages.changed.length };
};

// ---- Undo in the notice ----

/** The ids an inverse may touch: pages, items and topics by id, and `board` for board-level keys. */
export type DiffScope = ReadonlySet<string>;

/** The ids a diff touched (what the notice's Undo reverts): pages, items, topics, and `board` when board keys changed. */
export const diffIds = (diff: BoardDiff): Set<string> => {
  const ids = new Set<string>();
  for (const id of [...diff.pages.added, ...diff.pages.removed]) ids.add(id);
  for (const change of diff.pages.changed) ids.add(change.id);
  for (const ref of [...diff.items.added, ...diff.items.removed, ...diff.items.changed]) ids.add(ref.id);
  for (const ref of [...diff.topics.added, ...diff.topics.removed, ...diff.topics.changed]) ids.add(ref.id);
  if (diff.board.length > 0) ids.add('board');
  return ids;
};

/** A topic subtree from `a` without the branches whose ids are taken now (they live elsewhere). Iterative. */
const pruneTopics = (root: unknown, taken: (id: string) => boolean): unknown => {
  if (!isObject(root)) return root;
  const top: Obj = { ...root };
  const stack: Obj[] = [top];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (topic === undefined) break;
    const children = own(topic, 'children');
    if (!Array.isArray(children)) continue;
    const next = children.filter((child) => !isObject(child) || !(typeof own(child, 'id') === 'string' && taken(own(child, 'id') as string))).map((child) => (isObject(child) ? { ...child } : child));
    if (next.length === 0) delete topic.children;
    else Object.defineProperty(topic, 'children', { value: next, enumerable: true, writable: true, configurable: true });
    for (const child of next) if (isObject(child)) stack.push(child);
  }
  return top;
};

const propsFrom = (from: Obj, keys: readonly string[]): BoardProps => Object.fromEntries(keys.map((key) => [key, Object.hasOwn(from, key) ? (from[key] as JsonValue) : null])) as BoardProps;

/**
 * Ops that take `b` back to `a` for the ids in `scope` (every id when omitted). With no scope the result applied to `b`
 * gives `a` exactly, order included. Ops that would change nothing are left out.
 */
export const invertDiff = (a: BoardFile, b: BoardFile, scope?: DiffScope): BoardOp[] => {
  const ia = indexBoard(a);
  const ib = indexBoard(b);
  const diff = diffIndexes(a, b, ia, ib);
  const inScope = (id: string): boolean => scope === undefined || scope.has(id);
  const now = createApplier(b);
  const out: BoardOp[] = [];
  const emit = (op: BoardOp): boolean => {
    const result = now.apply(op);
    if (result.changed) out.push(op);
    return result.changed;
  };

  // Pages back first, at the top level; their parents and places come in the order pass.
  for (const id of diff.pages.removed) {
    if (!inScope(id)) continue;
    const entry = ia.pages.get(id);
    if (entry === undefined) continue;
    emit({ op: 'page-add', page: { id, title: typeof entry.page.title === 'string' ? entry.page.title : '', parent: null }, index: entry.index });
    const rest = Object.fromEntries(Object.entries(entry.page).filter(([key]) => !['id', 'title', 'parent', 'items'].includes(key))) as BoardProps;
    if (Object.keys(rest).length > 0) emit({ op: 'page-set', id, props: rest });
  }
  // Items they added go; items they removed come back (a map without the topics that live elsewhere now).
  for (const ref of diff.items.added) if (inScope(ref.id)) emit({ op: 'remove', id: ref.id });
  for (const ref of diff.items.removed) {
    if (!inScope(ref.id)) continue;
    const entry = ia.items.get(ref.id);
    if (entry === undefined || now.page(entry.page) === null) continue;
    const item = entry.item.type === 'mindmap' ? { ...entry.item, root: pruneTopics(own(entry.item, 'root'), (topic) => now.taken(topic)) } : entry.item;
    emit({ op: 'add', page: entry.page, item: item as JsonObject, index: entry.index });
  }
  // Items they changed: keys back, then the page they were on.
  for (const change of diff.items.changed) {
    if (!inScope(change.id)) continue;
    const before = ia.items.get(change.id)?.item;
    if (before === undefined) continue;
    const keys = change.keys.filter((key) => key !== 'id' && key !== 'type');
    if (keys.length > 0) emit({ op: 'set', id: change.id, props: propsFrom(before, keys) });
    if (change.fromPage !== null && now.page(change.fromPage) !== null) emit({ op: 'move-to-page', id: change.id, page: change.fromPage, index: ia.items.get(change.id)?.index ?? 0 });
  }
  // A mind map whose root they replaced (a new root id) is not edits to one tree: a root can't be added or removed as a
  // topic, so the old tree comes back whole, less the topics that live in another map now. The topic passes below
  // then find nothing left to do for it.
  for (const [id, entry] of ib.items) {
    const before = ia.items.get(id)?.item;
    if (!inScope(id) || before === undefined || before.type !== 'mindmap' || entry.item.type !== 'mindmap') continue;
    const oldRoot = own(before, 'root');
    const newRoot = own(entry.item, 'root');
    if (!isObject(oldRoot) || (isObject(newRoot) && own(newRoot, 'id') === own(oldRoot, 'id'))) continue;
    const here = new Set(topicIds(own(now.item(id) ?? {}, 'root')));
    emit({ op: 'set', id, props: { root: pruneTopics(oldRoot, (topic) => now.taken(topic) && !here.has(topic)) as JsonObject } });
  }
  // Topics: removed ones come back under the topic they were under, changed ones get their keys and parent back, then
  // added ones go (the highest first, with whatever is still under them), so nothing moved under an added topic goes too.
  const topicScope = (map: string, id: string): boolean => inScope(id) || inScope(map);
  for (const ref of diff.topics.removed) {
    if (!topicScope(ref.map, ref.id)) continue;
    const entry = ia.topics.get(ref.id);
    const map = entry === undefined ? null : now.item(entry.map);
    if (entry === undefined || map === null || entry.parent === null) continue;
    const root = own(map, 'root');
    if (findTopic(root, ref.id) !== null || findTopic(root, entry.parent) === null) continue;
    emit({ op: 'topic-add', map: entry.map, parent: entry.parent, index: entry.index, topic: pruneTopics(entry.topic, (id) => now.taken(id)) as JsonObject });
  }
  // A removed topic whose parent was removed too comes back with it; one whose parent is still missing is retried once.
  for (const ref of diff.topics.removed) {
    if (!topicScope(ref.map, ref.id) || now.taken(ref.id)) continue;
    const entry = ia.topics.get(ref.id);
    const map = entry === undefined ? null : now.item(entry.map);
    if (entry === undefined || map === null || entry.parent === null || findTopic(own(map, 'root'), entry.parent) === null) continue;
    emit({ op: 'topic-add', map: entry.map, parent: entry.parent, index: entry.index, topic: pruneTopics(entry.topic, (id) => now.taken(id)) as JsonObject });
  }
  for (const change of diff.topics.changed) {
    if (!topicScope(change.map, change.id)) continue;
    const entry = ia.topics.get(change.id);
    if (entry === undefined) continue;
    const keys = change.keys.filter((key) => key !== 'parent' && key !== 'id');
    if (keys.length > 0) emit({ op: 'topic-set', map: entry.map, id: change.id, props: propsFrom(entry.topic, keys) });
    if (change.keys.includes('parent') && entry.parent !== null) emit({ op: 'topic-move', map: entry.map, id: change.id, parent: entry.parent, index: entry.index });
  }
  for (const ref of diff.topics.added) {
    if (!topicScope(ref.map, ref.id)) continue;
    const parent = ib.topics.get(ref.id)?.parent ?? null;
    if (parent !== null && !ia.topics.has(parent) && topicScope(ref.map, parent)) continue;
    emit({ op: 'topic-remove', map: ref.map, id: ref.id });
  }
  // Pages they changed: keys back.
  for (const change of diff.pages.changed) {
    if (!inScope(change.id)) continue;
    const before = ia.pages.get(change.id)?.page;
    if (before === undefined) continue;
    const keys = change.keys.filter((key) => key !== 'parent' && key !== 'id');
    if (keys.length > 0) emit({ op: 'page-set', id: change.id, props: propsFrom(before, keys) });
  }
  for (const id of diff.pages.added) if (inScope(id)) emit({ op: 'page-remove', id });
  if (diff.board.length > 0 && inScope('board')) emit({ op: 'board-set', props: propsFrom(a as unknown as Obj, diff.board) });

  // The order pass: pages (parent and place), items on each page, topics under each parent, as in `a`. Only ids in
  // scope are moved; with no scope this makes the order exact.
  a.pages.forEach((page, index) => {
    if (!inScope(page.id) || now.page(page.id) === null) return;
    const parent = own(page, 'parent');
    emit({ op: 'page-move', id: page.id, parent: typeof parent === 'string' && now.page(parent) !== null ? parent : null, index });
  });
  for (const page of a.pages) {
    page.items.forEach((item, index) => {
      if (inScope(item.id) && now.itemPage(item.id) === page.id) emit({ op: 'z', id: item.id, index });
    });
  }
  for (const page of a.pages) {
    for (const item of page.items) {
      if (item.type !== 'mindmap' || now.item(item.id) === null) continue;
      const stack: Obj[] = isObject(own(item, 'root')) ? [own(item, 'root') as Obj] : [];
      while (stack.length > 0) {
        const topic = stack.pop();
        if (topic === undefined) break;
        const children = own(topic, 'children');
        if (!Array.isArray(children)) continue;
        children.forEach((child, index) => {
          if (!isObject(child) || typeof own(child, 'id') !== 'string') return;
          const id = own(child, 'id') as string;
          if (topicScope(item.id, id)) emit({ op: 'topic-move', map: item.id, id, parent: own(topic, 'id') as string, index });
          stack.push(child);
        });
      }
    }
  }
  return out;
};

// ---- the hand-changes ledger (AD-20) ----

// The list caps live in limits.ts; named here too for the callers that read them beside the diff.
export { HAND_EDIT_ADDED_MAX, HAND_EDIT_TEXT_MAX, HAND_EDIT_DELETED_MAX };

/** Keys that count as moving an item. */
const MOVE_KEYS: readonly string[] = Object.freeze(['x', 'y', 'rotation', 'in', 'labelAt']);
const SIZE_KEYS: readonly string[] = Object.freeze(['w', 'h']);
/** Keys whose change is a text change (quoted before and after). */
const TEXT_KEYS: readonly string[] = Object.freeze(['text', 'title', 'label']);
/** Keys that never count: the author mark follows the text it marks. */
const QUIET_KEYS: readonly string[] = Object.freeze(['by']);

/** Plain, one-line, control-free text, cut to `HAND_EDIT_QUOTE_MAX` characters. */
export const quoteText = (value: unknown): string => {
  const plain = stripDisplayControls(runsToPlain(value).replace(/\s+/g, ' ')).trim();
  const chars = Array.from(plain);
  return chars.length <= HAND_EDIT_QUOTE_MAX ? plain : `${chars.slice(0, HAND_EDIT_QUOTE_MAX - 3).join('')}...`;
};

const itemText = (item: Obj | undefined): string => {
  if (item === undefined) return '';
  for (const key of TEXT_KEYS) if (Object.hasOwn(item, key)) return quoteText(item[key]);
  return '';
};

const emptyEdit = (page: string, pageTitle: string): BoardHandEdit => ({
  kind: 'board',
  page,
  pageTitle,
  added: [],
  addedMore: 0,
  moved: 0,
  resized: 0,
  restyled: 0,
  text: [],
  textMore: 0,
  deleted: [],
  deletedMore: 0,
  pages: { added: [], renamed: [], deleted: [] },
  imported: null,
});

const isEmptyEdit = (edit: BoardHandEdit): boolean =>
  edit.added.length + edit.addedMore + edit.moved + edit.resized + edit.restyled + edit.text.length + edit.textMore + edit.deleted.length + edit.deletedMore === 0 &&
  edit.pages.added.length + edit.pages.renamed.length + edit.pages.deleted.length === 0;

/** Lists over their caps fold into the counts. */
const capEdit = (edit: BoardHandEdit): BoardHandEdit => {
  const added = edit.added.slice(0, HAND_EDIT_ADDED_MAX);
  const text = edit.text.slice(0, HAND_EDIT_TEXT_MAX);
  const deleted = edit.deleted.slice(0, HAND_EDIT_DELETED_MAX);
  return {
    ...edit,
    added,
    addedMore: edit.addedMore + edit.added.length - added.length,
    text,
    textMore: edit.textMore + edit.text.length - text.length,
    deleted,
    deletedMore: edit.deletedMore + edit.deleted.length - deleted.length,
  };
};

/**
 * The ledger entries for the change from `before` to `after`, one per board page that changed, in page order (removed
 * pages last). Moves and resizes are counted, never listed; text changes quote before and after.
 */
export const boardHandEdits = (before: BoardFile, after: BoardFile, options: { imported?: string | null } = {}): BoardHandEdit[] => {
  const ia = indexBoard(before);
  const ib = indexBoard(after);
  const diff = diffIndexes(before, after, ia, ib);
  const edits = new Map<string, BoardHandEdit>();
  const titleOf = (page: string): string => {
    const value = ib.pages.get(page)?.page.title ?? ia.pages.get(page)?.page.title;
    return typeof value === 'string' ? quoteText(value) : '';
  };
  const edit = (page: string): BoardHandEdit => {
    const known = edits.get(page);
    if (known !== undefined) return known;
    const fresh = emptyEdit(page, titleOf(page));
    edits.set(page, fresh);
    return fresh;
  };
  for (const id of diff.pages.added) edit(id).pages.added.push(titleOf(id));
  for (const id of diff.pages.removed) edit(id).pages.deleted.push(titleOf(id));
  for (const change of diff.pages.changed) {
    if (!change.keys.includes('title')) continue;
    const from = ia.pages.get(change.id)?.page.title;
    const to = ib.pages.get(change.id)?.page.title;
    edit(change.id).pages.renamed.push([quoteText(from), quoteText(to)]);
  }
  for (const ref of diff.items.added) edit(ref.page).added.push({ id: ref.id, type: ref.type, text: itemText(ib.items.get(ref.id)?.item) });
  for (const ref of diff.items.removed) edit(ref.page).deleted.push({ id: ref.id, text: itemText(ia.items.get(ref.id)?.item) });
  for (const change of diff.items.changed) {
    const target = edit(change.page);
    const keys = change.keys.filter((key) => !QUIET_KEYS.includes(key));
    if (change.fromPage !== null || keys.some((key) => MOVE_KEYS.includes(key))) target.moved += 1;
    if (keys.some((key) => SIZE_KEYS.includes(key))) target.resized += 1;
    const textKey = keys.find((key) => TEXT_KEYS.includes(key));
    if (textKey !== undefined) {
      const from = quoteText(own(ia.items.get(change.id)?.item ?? {}, textKey));
      const to = quoteText(own(ib.items.get(change.id)?.item ?? {}, textKey));
      if (from !== to) target.text.push({ id: change.id, before: from, after: to });
    }
    if (keys.some((key) => !MOVE_KEYS.includes(key) && !SIZE_KEYS.includes(key) && !TEXT_KEYS.includes(key))) target.restyled += 1;
  }
  const mapPage = (map: string): string | undefined => ib.items.get(map)?.page ?? ia.items.get(map)?.page;
  for (const ref of diff.topics.added) {
    const page = mapPage(ref.map);
    // A topic that came with its whole map is part of that map's add.
    if (page !== undefined && ia.items.has(ref.map)) edit(page).added.push({ id: ref.id, type: 'topic', text: quoteText(ib.topics.get(ref.id)?.topic.text) });
  }
  for (const ref of diff.topics.removed) {
    const page = mapPage(ref.map);
    if (page !== undefined && ib.items.has(ref.map)) edit(page).deleted.push({ id: ref.id, text: quoteText(ia.topics.get(ref.id)?.topic.text) });
  }
  for (const change of diff.topics.changed) {
    const page = mapPage(change.map);
    if (page === undefined) continue;
    const target = edit(page);
    const keys = change.keys.filter((key) => !QUIET_KEYS.includes(key));
    if (keys.includes('parent') || keys.includes('x') || keys.includes('y')) target.moved += 1;
    if (keys.includes('text')) {
      const from = quoteText(ia.topics.get(change.id)?.topic.text);
      const to = quoteText(ib.topics.get(change.id)?.topic.text);
      if (from !== to) target.text.push({ id: change.id, before: from, after: to });
    }
    if (keys.some((key) => !['parent', 'x', 'y', 'text'].includes(key))) target.restyled += 1;
  }
  const order = [...after.pages.map((page) => page.id), ...before.pages.map((page) => page.id).filter((id) => !ib.pages.has(id))];
  const imported = options.imported ?? null;
  return order.flatMap((page) => {
    const found = edits.get(page);
    if (found === undefined || isEmptyEdit(found)) return [];
    return [capEdit({ ...found, imported })];
  });
};

/** The ledger entries for the user's transactions only: Design Chamber's placement (`system`) never counts. */
export const handEditsFromTxs = (before: BoardFile, txs: readonly { ops: readonly BoardOp[]; system?: boolean }[], options: { imported?: string | null } = {}): BoardHandEdit[] => {
  const userOps = txs.filter((tx) => tx.system !== true).flatMap((tx) => tx.ops.filter(isObject) as BoardOp[]);
  return boardHandEdits(before, applyOps(before, userOps).board, options);
};

/**
 * Two entries for the same board page as one: counts add, lists join under their caps, a text changed twice keeps its
 * first before and last after (and drops out when it is back where it began), an item added then deleted is neither.
 */
export const mergeBoardHandEdit = (older: BoardHandEdit, newer: BoardHandEdit): BoardHandEdit => {
  const deletedIds = new Set(newer.deleted.map((entry) => entry.id));
  const addedHere = new Set(older.added.map((entry) => entry.id));
  const added = [...older.added.filter((entry) => !deletedIds.has(entry.id)), ...newer.added];
  const deleted = [...older.deleted, ...newer.deleted.filter((entry) => !addedHere.has(entry.id))];
  const text: BoardHandEdit['text'] = older.text.map((entry) => ({ ...entry }));
  for (const entry of newer.text) {
    const known = text.find((old) => old.id === entry.id);
    if (known === undefined) text.push({ ...entry });
    else known.after = entry.after;
  }
  const renamed: [string, string][] = older.pages.renamed.map(([from, to]) => [from, to]);
  for (const [from, to] of newer.pages.renamed) {
    const chain = renamed.find((pair) => pair[1] === from);
    if (chain === undefined) renamed.push([from, to]);
    else chain[1] = to;
  }
  return capEdit({
    kind: 'board',
    page: newer.page,
    pageTitle: newer.pageTitle,
    added,
    addedMore: older.addedMore + newer.addedMore,
    moved: older.moved + newer.moved,
    resized: older.resized + newer.resized,
    restyled: older.restyled + newer.restyled,
    text: text.filter((entry) => entry.before !== entry.after),
    textMore: older.textMore + newer.textMore,
    deleted,
    deletedMore: older.deletedMore + newer.deletedMore,
    pages: {
      added: [...older.pages.added, ...newer.pages.added],
      renamed: renamed.filter(([from, to]) => from !== to),
      deleted: [...older.pages.deleted, ...newer.pages.deleted],
    },
    imported: newer.imported ?? older.imported,
  });
};

/** Equal boards answer an empty diff. */
export const isEmptyDiff = (diff: BoardDiff): boolean =>
  diff.items.added.length + diff.items.removed.length + diff.items.changed.length + diff.topics.added.length + diff.topics.removed.length + diff.topics.changed.length === 0 &&
  diff.pages.added.length + diff.pages.removed.length + diff.pages.changed.length + diff.board.length === 0;
