// Board operations (documentation/specs/phase-4-whiteboard-technical.md AD-7): how a save changes `board.json`, item
// by item. `applyOps` is shared by the guest (its live model) and the service (the write), so both reach the same bytes.
//
// Every op is total: an op on a missing id, an id that is taken, a protected key or a cap is listed in `skipped` and
// changes nothing; nothing throws. Every op is idempotent against its own result (adding an equal item again, setting
// equal values, removing a missing id change nothing), except `rows` and `cols` with an insert, which add lines each
// time (tables are W2; see the note on `rows`). The input board is never mutated: changed pages, items and topics are
// new objects, unchanged ones are shared.
//
// Keys from agents or ops are never assigned onto plain objects: objects are rebuilt from entries, so a key named
// `__proto__` stays an ordinary own key. Ids are looked up in Maps.

import { BOARD_GROUP_DEPTH_MAX, BOARD_ITEMS_MAX, BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX, BOARD_PAGE_DEPTH_MAX, BOARD_PAGES_MAX, BOARD_SECTION_DEPTH_MAX, BOARD_TABLE_CELLS_MAX, BOARD_TABLE_COLS_MAX, BOARD_TABLE_ROWS_MAX } from '../limits.ts';
import type { JsonObject, JsonValue } from '../types.ts';
import { CONTAINER_TYPES, isObject, own, PROTECTED_KEYS } from './parse.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp, BoardOpName, BoardPage, BoardProps, EntityKey, Topic } from './schema.ts';

type Obj = Record<string, unknown>;

// ---- JSON helpers ----

/** Deep equality of two JSON values, iterative (no recursion over agent depth). Key order does not matter. */
export const jsonEqual = (a: unknown, b: unknown): boolean => {
  const stack: [unknown, unknown][] = [[a, b]];
  while (stack.length > 0) {
    const pair = stack.pop();
    if (pair === undefined) break;
    const [x, y] = pair;
    if (x === y) continue;
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false;
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) return false;
      for (let n = 0; n < x.length; n += 1) stack.push([x[n], y[n]]);
      continue;
    }
    const xo = x as Obj;
    const yo = y as Obj;
    const xk = Object.keys(xo);
    if (xk.length !== Object.keys(yo).length) return false;
    for (const key of xk) {
      if (!Object.hasOwn(yo, key)) return false;
      stack.push([xo[key], yo[key]]);
    }
  }
  return true;
};

/** `value` with `props` applied: a key set to null is deleted, an existing key keeps its place, a new one goes last. */
export const withProps = <T extends Obj>(value: T, props: Readonly<Record<string, unknown>>): T => {
  const entries: [string, unknown][] = [];
  const seen = new Set<string>();
  for (const key of Object.keys(value)) {
    seen.add(key);
    if (!Object.hasOwn(props, key)) entries.push([key, value[key]]);
    else if (props[key] !== null) entries.push([key, props[key]]);
  }
  for (const key of Object.keys(props)) if (!seen.has(key) && props[key] !== null) entries.push([key, props[key]]);
  return Object.fromEntries(entries) as T;
};

/** The current values of `keys` on `value`, null for an absent key: the props that undo a `set`. */
const priorProps = (value: Obj, keys: readonly string[]): BoardProps => Object.fromEntries(keys.map((key) => [key, Object.hasOwn(value, key) ? (value[key] as JsonValue) : null])) as BoardProps;

/** True when applying `props` would change nothing. */
const propsHeld = (value: Obj, props: Readonly<Record<string, unknown>>): boolean =>
  Object.keys(props).every((key) => (props[key] === null ? !Object.hasOwn(value, key) : Object.hasOwn(value, key) && jsonEqual(value[key], props[key])));

// ---- ids ----

/**
 * A fresh id from `base`: `base_2`, `base_3`, ... (the first `taken` answers false for), cut so it stays within the id
 * pattern's 64 characters. Deterministic.
 */
export const freeId = (base: string, taken: (id: string) => boolean): string => {
  const clean = base.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'id';
  if (!taken(clean)) return clean;
  const stem = clean.replace(/_\d{1,6}$/, '').slice(0, 56) || 'id';
  for (let n = 2; ; n += 1) {
    const id = `${stem}_${n}`;
    if (!taken(id)) return id;
  }
};

/** Topic ids of a tree, iteratively. */
export const topicIds = (root: unknown): string[] => {
  const out: string[] = [];
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (!isObject(topic)) continue;
    const id = own(topic, 'id');
    if (typeof id === 'string') out.push(id);
    const children = own(topic, 'children');
    if (Array.isArray(children)) for (let n = children.length - 1; n >= 0; n -= 1) stack.push(children[n]);
  }
  return out;
};

/** Every id on the board: pages, items and topics. */
export const boardIds = (board: BoardFile): Set<string> => {
  const ids = new Set<string>();
  for (const page of board.pages) {
    ids.add(page.id);
    for (const item of page.items) {
      ids.add(item.id);
      if (item.type === 'mindmap') for (const id of topicIds(own(item, 'root'))) ids.add(id);
    }
  }
  return ids;
};

/** Where an item is: its page and its z-index there. */
export const findItem = (board: BoardFile, id: string): { page: BoardPage; pageIndex: number; index: number; item: BoardItem } | null => {
  for (let pageIndex = 0; pageIndex < board.pages.length; pageIndex += 1) {
    const page = board.pages[pageIndex];
    if (page === undefined) continue;
    const index = page.items.findIndex((item) => item.id === id);
    const item = page.items[index];
    if (item !== undefined) return { page, pageIndex, index, item };
  }
  return null;
};

export type TopicPlace = { topic: Topic; parent: Topic | null; index: number; depth: number; path: Topic[] };

/** A topic in a map's tree with its parent, index among siblings, depth (root 1) and the path from the root. */
export const findTopic = (root: unknown, id: string): TopicPlace | null => {
  if (!isObject(root)) return null;
  const stack: { topic: Obj; path: Obj[]; index: number }[] = [{ topic: root, path: [], index: 0 }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined) break;
    const path = [...entry.path, entry.topic];
    if (own(entry.topic, 'id') === id) {
      const parent = entry.path[entry.path.length - 1] ?? null;
      return { topic: entry.topic as Topic, parent: parent as Topic | null, index: entry.index, depth: path.length, path: path as Topic[] };
    }
    if (path.length > BOARD_MAP_DEPTH_MAX + 1) continue;
    const children = own(entry.topic, 'children');
    if (!Array.isArray(children)) continue;
    for (let n = children.length - 1; n >= 0; n -= 1) {
      const child = children[n];
      if (isObject(child)) stack.push({ topic: child, path, index: n });
    }
  }
  return null;
};

/** Height of a topic subtree (a leaf is 1), iteratively. */
const treeHeight = (topic: unknown): number => {
  let height = 0;
  const stack: { topic: unknown; depth: number }[] = [{ topic, depth: 1 }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined || !isObject(entry.topic)) continue;
    height = Math.max(height, entry.depth);
    if (entry.depth > BOARD_MAP_DEPTH_MAX + 1) continue;
    const children = own(entry.topic, 'children');
    if (Array.isArray(children)) for (const child of children) stack.push({ topic: child, depth: entry.depth + 1 });
  }
  return height;
};

/** The tree with the topic at `path` replaced by `next` (or removed when null), copying only the path. */
const replaceOnPath = (path: readonly Topic[], next: Topic | null): Topic | null => {
  let replacement: Topic | null = next;
  for (let level = path.length - 1; level >= 1; level -= 1) {
    const parent = path[level - 1] as Topic;
    const child = path[level] as Topic;
    const children = Array.isArray(parent.children) ? parent.children.slice() : [];
    const index = children.indexOf(child);
    if (index === -1) return null;
    if (replacement === null) children.splice(index, 1);
    else children[index] = replacement;
    // A removal that empties a list drops the key, so adding a first child and removing it again gives the topic back.
    replacement = withProps(parent, { children: children.length === 0 ? null : children });
  }
  return replacement;
};

const childrenOf = (topic: Topic): Topic[] => (Array.isArray(topic.children) ? topic.children : []);

// ---- entity keys (AD-10, AD-16) ----

export const itemKey = (id: string): EntityKey => `item:${id}`;
export const topicKey = (map: string, id: string): EntityKey => `topic:${map}/${id}`;
export const pageKey = (id: string): EntityKey => `page:${id}`;

/** The entities an op changes, for undo's `touched` set and for merge. */
export const opEntities = (op: BoardOp): EntityKey[] => {
  switch (op.op) {
    case 'add':
      return [itemKey(typeof op.item.id === 'string' ? op.item.id : '')];
    case 'set':
    case 'remove':
    case 'z':
    case 'move-to-page':
    case 'cells':
    case 'rows':
    case 'cols':
      return [itemKey(op.id)];
    case 'topic-add':
      return [topicKey(op.map, typeof op.topic.id === 'string' ? op.topic.id : '')];
    case 'topic-set':
    case 'topic-remove':
    case 'topic-move':
      return [topicKey(op.map, op.id)];
    case 'page-add':
      return [pageKey(op.page.id)];
    case 'page-set':
    case 'page-remove':
    case 'page-move':
      return [pageKey(op.id)];
    case 'board-set':
      return ['board'];
  }
  // An op of no known kind (unvalidated input) touches nothing.
  return [];
};

// ---- applying ----

export type OpSkipReason = 'missing' | 'exists' | 'invalid' | 'cap';

/** An op that changed nothing because it couldn't apply (a missing id, a taken id, a protected key or a cap). */
export type OpSkip = { index: number; op: BoardOpName; id: string; reason: OpSkipReason };

export type OpEffect = { entity: EntityKey; change: 'added' | 'changed' | 'removed' };

export type ApplyResult = { board: BoardFile; effects: OpEffect[]; skipped: OpSkip[] };

type StepResult = { changed: boolean; inverse: BoardOp[]; skip?: OpSkipReason; effects: OpEffect[] };

const NOTHING: StepResult = { changed: false, inverse: [], effects: [] };
const skip = (reason: OpSkipReason): StepResult => ({ changed: false, inverse: [], skip: reason, effects: [] });

const clampIndex = (index: number | undefined, length: number): number => (index === undefined || !Number.isFinite(index) ? length : Math.max(0, Math.min(length, Math.trunc(index))));

const hasProtected = (props: unknown, protectedKeys: readonly string[]): boolean => !isObject(props) || Object.keys(props).some((key) => protectedKeys.includes(key));

/** A working copy of the board: pages and their item arrays are copied once; items and topics are replaced, never mutated. */
class Work {
  pages: Obj[];
  root: Obj;
  /** Item id to its page id. */
  readonly itemPage = new Map<string, string>();
  /** Topic id to its map's id. */
  readonly topicMap = new Map<string, string>();
  readonly pageIds = new Set<string>();
  count = 0;

  constructor(board: BoardFile) {
    this.root = board as unknown as Obj;
    this.pages = board.pages.map((page) => ({ ...(page as unknown as Obj), items: page.items.slice() }));
    for (const page of board.pages) {
      this.pageIds.add(page.id);
      for (const item of page.items) {
        this.itemPage.set(item.id, page.id);
        this.count += 1;
        if (item.type === 'mindmap') {
          for (const id of topicIds(own(item, 'root'))) {
            this.topicMap.set(id, item.id);
            this.count += 1;
          }
        }
      }
    }
  }

  taken(id: string): boolean {
    return this.pageIds.has(id) || this.itemPage.has(id) || this.topicMap.has(id);
  }

  pageAt(id: string): { page: Obj; index: number } | null {
    const index = this.pages.findIndex((page) => page.id === id);
    const page = this.pages[index];
    return page === undefined ? null : { page, index };
  }

  items(page: Obj): Obj[] {
    return page.items as Obj[];
  }

  itemAt(id: string): { page: Obj; items: Obj[]; index: number; item: Obj } | null {
    const pageId = this.itemPage.get(id);
    if (pageId === undefined) return null;
    const found = this.pageAt(pageId);
    if (found === null) return null;
    const items = this.items(found.page);
    const index = items.findIndex((item) => item.id === id);
    const item = items[index];
    return item === undefined ? null : { page: found.page, items, index, item };
  }

  private forgetItem(item: Obj): void {
    this.itemPage.delete(item.id as string);
    this.count -= 1;
    if (item.type === 'mindmap') {
      for (const id of topicIds(own(item, 'root'))) {
        this.topicMap.delete(id);
        this.count -= 1;
      }
    }
  }

  private learnItem(item: Obj, pageId: string): void {
    this.itemPage.set(item.id as string, pageId);
    this.count += 1;
    if (item.type === 'mindmap') {
      for (const id of topicIds(own(item, 'root'))) {
        this.topicMap.set(id, item.id as string);
        this.count += 1;
      }
    }
  }

  private pageDepth(id: string | null): number {
    let depth = 0;
    let at = id;
    const seen = new Set<string>();
    while (at !== null && !seen.has(at)) {
      seen.add(at);
      depth += 1;
      const page = this.pageAt(at)?.page;
      const parent = page === undefined ? null : own(page, 'parent');
      at = typeof parent === 'string' ? parent : null;
    }
    return depth;
  }

  /**
   * True when `item`, on page `pageId` with `inside` as its `in`, would be inside itself: `inside` is the item, or the
   * chain of `in` above it leads back to the item. The chain is read the way the file is (parse.ts): only a section or
   * group on the same page holds anything. A valid board's chain is never longer than the two nesting caps, so the walk
   * stops there.
   */
  private closesLoop(item: Obj, pageId: string, inside: unknown): boolean {
    if (typeof inside !== 'string') return false;
    if (inside === item.id) return true;
    if (typeof item.type !== 'string' || !CONTAINER_TYPES.has(item.type)) return false;
    let at: string = inside;
    for (let hops = 0; hops <= BOARD_SECTION_DEPTH_MAX + BOARD_GROUP_DEPTH_MAX + 1; hops += 1) {
      if (this.itemPage.get(at) !== pageId) return false;
      const holder = this.itemAt(at)?.item;
      if (holder === undefined || typeof holder.type !== 'string' || !CONTAINER_TYPES.has(holder.type)) return false;
      const next = own(holder, 'in');
      if (typeof next !== 'string') return false;
      if (next === item.id) return true;
      at = next;
    }
    return false;
  }

  /**
   * True when `item`, on page `pageId` with `inside` as its `in`, would put something too many sections or groups deep:
   * the sections and groups on the chain above it plus the most on any chain from inside it up to it, counted the way
   * parse.ts `chains()` counts (only a section or group on the same page holds anything). Each side of a valid board is
   * within the caps, so a merge that joins two chains is what this catches.
   */
  private passesDepth(item: Obj, pageId: string, inside: unknown): boolean {
    if (typeof item.type !== 'string' || !CONTAINER_TYPES.has(item.type)) return false;
    let sections = 0;
    let groups = 0;
    const seen = new Set<string>([item.id as string]);
    let at = inside;
    for (let hops = 0; typeof at === 'string' && !seen.has(at) && hops <= BOARD_SECTION_DEPTH_MAX + BOARD_GROUP_DEPTH_MAX + 1; hops += 1) {
      seen.add(at);
      if (this.itemPage.get(at) !== pageId) break;
      const holder = this.itemAt(at)?.item;
      if (holder === undefined || typeof holder.type !== 'string' || !CONTAINER_TYPES.has(holder.type)) break;
      if (holder.type === 'section') sections += 1;
      if (holder.type === 'group') groups += 1;
      at = own(holder, 'in');
    }
    // Below: every chain from an item on the page up to `item`, through containers only.
    const children = new Map<string, Obj[]>();
    const found = this.pageAt(pageId);
    for (const each of found === null ? [] : this.items(found.page)) {
      const parent = own(each, 'in');
      if (typeof parent !== 'string' || each.id === item.id) continue;
      const list = children.get(parent);
      if (list === undefined) children.set(parent, [each]);
      else list.push(each);
    }
    const start = { sections: item.type === 'section' ? 1 : 0, groups: item.type === 'group' ? 1 : 0 };
    let deepSections = start.sections;
    let deepGroups = start.groups;
    const visited = new Set<string>([item.id as string]);
    const stack: { holder: Obj; sections: number; groups: number }[] = [{ holder: item, ...start }];
    while (stack.length > 0) {
      const entry = stack.pop();
      if (entry === undefined) break;
      if (typeof entry.holder.type !== 'string' || !CONTAINER_TYPES.has(entry.holder.type)) continue;
      for (const child of children.get(entry.holder.id as string) ?? []) {
        if (visited.has(child.id as string)) continue;
        visited.add(child.id as string);
        const next = { holder: child, sections: entry.sections + (child.type === 'section' ? 1 : 0), groups: entry.groups + (child.type === 'group' ? 1 : 0) };
        deepSections = Math.max(deepSections, next.sections);
        deepGroups = Math.max(deepGroups, next.groups);
        stack.push(next);
      }
    }
    return sections + deepSections > BOARD_SECTION_DEPTH_MAX || groups + deepGroups > BOARD_GROUP_DEPTH_MAX;
  }

  // -- items --

  add(op: Extract<BoardOp, { op: 'add' }>): StepResult {
    const item = op.item as Obj;
    const id = own(item, 'id');
    if (typeof id !== 'string' || typeof own(item, 'type') !== 'string') return skip('invalid');
    const found = this.pageAt(op.page);
    if (found === null) return skip('missing');
    if (this.taken(id)) {
      const there = this.itemAt(id);
      return there !== null && there.page.id === op.page && jsonEqual(there.item, item) ? NOTHING : skip('exists');
    }
    const topics = item.type === 'mindmap' ? topicIds(own(item, 'root')) : [];
    if (topics.some((topic) => this.taken(topic) || topic === id) || new Set(topics).size !== topics.length) return skip('exists');
    if (this.count + 1 + topics.length > BOARD_ITEMS_MAX) return skip('cap');
    if (this.closesLoop(item, op.page, own(item, 'in'))) return skip('invalid');
    if (this.passesDepth(item, op.page, own(item, 'in'))) return skip('cap');
    const items = this.items(found.page);
    items.splice(clampIndex(op.index, items.length), 0, item);
    this.learnItem(item, op.page);
    return { changed: true, inverse: [{ op: 'remove', id }], effects: [{ entity: itemKey(id), change: 'added' }] };
  }

  set(op: Extract<BoardOp, { op: 'set' }>): StepResult {
    if (hasProtected(op.props, PROTECTED_KEYS.item)) return skip('invalid');
    const found = this.itemAt(op.id);
    if (found === null) return skip('missing');
    if (propsHeld(found.item, op.props)) return NOTHING;
    // An item is never inside itself: the file would be refused on the next read.
    if (Object.hasOwn(op.props, 'in') && this.closesLoop(found.item, found.page.id as string, op.props.in)) return skip('invalid');
    // Nor too many sections or groups deep (parse.ts refuses that file too).
    if (Object.hasOwn(op.props, 'in') && this.passesDepth(found.item, found.page.id as string, op.props.in)) return skip('cap');
    // A mind map's whole tree replaced: its topic ids leave the id index and the new ones join it, so an id the old
    // tree used is free again and one the new tree uses is not given to anything else. A new topic id that something
    // else on the board has, or one used twice, would make two of one id.
    const mapTopics = found.item.type === 'mindmap' && Object.hasOwn(op.props, 'root') ? { old: topicIds(own(found.item, 'root')), next: topicIds(op.props.root) } : null;
    if (mapTopics !== null) {
      const old = new Set(mapTopics.old);
      if (new Set(mapTopics.next).size !== mapTopics.next.length || mapTopics.next.some((id) => id === op.id || (this.taken(id) && !old.has(id)))) return skip('exists');
      if (this.count - mapTopics.old.length + mapTopics.next.length > BOARD_ITEMS_MAX) return skip('cap');
    }
    const inverse: BoardOp = { op: 'set', id: op.id, props: priorProps(found.item, Object.keys(op.props)) };
    found.items[found.index] = withProps(found.item, op.props);
    if (mapTopics !== null) {
      for (const id of mapTopics.old) this.topicMap.delete(id);
      for (const id of mapTopics.next) this.topicMap.set(id, op.id);
      this.count += mapTopics.next.length - mapTopics.old.length;
    }
    return { changed: true, inverse: [inverse], effects: [{ entity: itemKey(op.id), change: 'changed' }] };
  }

  remove(op: Extract<BoardOp, { op: 'remove' }>): StepResult {
    const found = this.itemAt(op.id);
    if (found === null) return skip('missing');
    found.items.splice(found.index, 1);
    this.forgetItem(found.item);
    const inverse: BoardOp = { op: 'add', page: found.page.id as string, item: found.item as JsonObject, index: found.index };
    return { changed: true, inverse: [inverse], effects: [{ entity: itemKey(op.id), change: 'removed' }] };
  }

  z(op: Extract<BoardOp, { op: 'z' }>): StepResult {
    const found = this.itemAt(op.id);
    if (found === null) return skip('missing');
    const target = clampIndex(op.index, found.items.length - 1);
    if (target === found.index) return NOTHING;
    found.items.splice(found.index, 1);
    found.items.splice(target, 0, found.item);
    return { changed: true, inverse: [{ op: 'z', id: op.id, index: found.index }], effects: [{ entity: itemKey(op.id), change: 'changed' }] };
  }

  moveToPage(op: Extract<BoardOp, { op: 'move-to-page' }>): StepResult {
    const found = this.itemAt(op.id);
    const target = this.pageAt(op.page);
    if (found === null || target === null) return skip('missing');
    const from = found.page.id as string;
    if (from === op.page) {
      if (op.index === undefined) return this.z({ op: 'z', id: op.id, index: found.items.length - 1 });
      return this.z({ op: 'z', id: op.id, index: op.index });
    }
    // Two containers on different pages may name each other (it means nothing across pages); side by side it is a loop.
    if (this.closesLoop(found.item, op.page, own(found.item, 'in'))) return skip('invalid');
    if (this.passesDepth(found.item, op.page, own(found.item, 'in'))) return skip('cap');
    found.items.splice(found.index, 1);
    const items = this.items(target.page);
    items.splice(clampIndex(op.index, items.length), 0, found.item);
    this.itemPage.set(op.id, op.page);
    return { changed: true, inverse: [{ op: 'move-to-page', id: op.id, page: from, index: found.index }], effects: [{ entity: itemKey(op.id), change: 'changed' }] };
  }

  // -- topics --

  private map(id: string): { found: NonNullable<ReturnType<Work['itemAt']>>; root: Topic } | null {
    const found = this.itemAt(id);
    if (found === null || found.item.type !== 'mindmap' || !isObject(found.item.root)) return null;
    return { found, root: found.item.root as Topic };
  }

  private putRoot(found: NonNullable<ReturnType<Work['itemAt']>>, root: Topic): void {
    found.items[found.index] = withProps(found.item, { root });
  }

  topicAdd(op: Extract<BoardOp, { op: 'topic-add' }>): StepResult {
    const map = this.map(op.map);
    if (map === null) return skip('missing');
    const topic = op.topic as Topic;
    const id = own(topic, 'id');
    if (typeof id !== 'string') return skip('invalid');
    const parent = findTopic(map.root, op.parent);
    if (parent === null) return skip('missing');
    if (this.taken(id)) {
      const there = findTopic(map.root, id);
      return there !== null && there.parent?.id === op.parent && jsonEqual(there.topic, topic) ? NOTHING : skip('exists');
    }
    const ids = topicIds(topic);
    if (ids.some((each) => each !== id && this.taken(each)) || new Set(ids).size !== ids.length) return skip('exists');
    const inMap = topicIds(map.root).length;
    if (this.count + ids.length > BOARD_ITEMS_MAX || inMap + ids.length > BOARD_MAP_TOPICS_MAX || parent.depth + treeHeight(topic) > BOARD_MAP_DEPTH_MAX) return skip('cap');
    const children = childrenOf(parent.topic).slice();
    children.splice(clampIndex(op.index, children.length), 0, topic);
    const root = replaceOnPath(parent.path, withProps(parent.topic, { children }));
    if (root === null) return skip('invalid');
    this.putRoot(map.found, root);
    for (const each of ids) this.topicMap.set(each, op.map);
    this.count += ids.length;
    return { changed: true, inverse: [{ op: 'topic-remove', map: op.map, id }], effects: [{ entity: topicKey(op.map, id), change: 'added' }] };
  }

  topicSet(op: Extract<BoardOp, { op: 'topic-set' }>): StepResult {
    if (hasProtected(op.props, PROTECTED_KEYS.topic)) return skip('invalid');
    const map = this.map(op.map);
    const place = map === null ? null : findTopic(map.root, op.id);
    if (map === null || place === null) return skip('missing');
    if (propsHeld(place.topic, op.props)) return NOTHING;
    const inverse: BoardOp = { op: 'topic-set', map: op.map, id: op.id, props: priorProps(place.topic, Object.keys(op.props)) };
    const root = replaceOnPath(place.path, withProps(place.topic, op.props));
    if (root === null) return skip('invalid');
    this.putRoot(map.found, root);
    return { changed: true, inverse: [inverse], effects: [{ entity: topicKey(op.map, op.id), change: 'changed' }] };
  }

  topicRemove(op: Extract<BoardOp, { op: 'topic-remove' }>): StepResult {
    const map = this.map(op.map);
    const place = map === null ? null : findTopic(map.root, op.id);
    if (map === null || place === null) return skip('missing');
    if (place.parent === null) return skip('invalid');
    const root = replaceOnPath(place.path, null);
    if (root === null) return skip('invalid');
    this.putRoot(map.found, root);
    const ids = topicIds(place.topic);
    for (const each of ids) this.topicMap.delete(each);
    this.count -= ids.length;
    const inverse: BoardOp = { op: 'topic-add', map: op.map, parent: place.parent.id, index: place.index, topic: place.topic as JsonObject };
    return { changed: true, inverse: [inverse], effects: [{ entity: topicKey(op.map, op.id), change: 'removed' }] };
  }

  topicMove(op: Extract<BoardOp, { op: 'topic-move' }>): StepResult {
    const map = this.map(op.map);
    const place = map === null ? null : findTopic(map.root, op.id);
    if (map === null || place === null || findTopic(map.root, op.parent) === null) return skip('missing');
    if (place.parent === null || findTopic(place.topic, op.parent) !== null) return skip('invalid');
    const without = replaceOnPath(place.path, null);
    if (without === null) return skip('invalid');
    const target = findTopic(without, op.parent);
    if (target === null) return skip('invalid');
    const siblings = childrenOf(target.topic).slice();
    const index = clampIndex(op.index, siblings.length);
    if (place.parent.id === op.parent && index === place.index) return NOTHING;
    if (target.depth + treeHeight(place.topic) > BOARD_MAP_DEPTH_MAX) return skip('cap');
    siblings.splice(index, 0, place.topic);
    const root = replaceOnPath(target.path, withProps(target.topic, { children: siblings }));
    if (root === null) return skip('invalid');
    this.putRoot(map.found, root);
    const inverse: BoardOp = { op: 'topic-move', map: op.map, id: op.id, parent: place.parent.id, index: place.index };
    return { changed: true, inverse: [inverse], effects: [{ entity: topicKey(op.map, op.id), change: 'changed' }] };
  }

  // -- tables (W2) --

  private table(id: string): { found: NonNullable<ReturnType<Work['itemAt']>>; rows: JsonValue[][] } | null {
    const found = this.itemAt(id);
    if (found === null || found.item.type !== 'table' || !Array.isArray(found.item.rows)) return null;
    return { found, rows: (found.item.rows as unknown[]).map((row) => (Array.isArray(row) ? (row as JsonValue[]) : [])) };
  }

  cells(op: Extract<BoardOp, { op: 'cells' }>): StepResult {
    const table = this.table(op.id);
    if (table === null) return skip('missing');
    // Only the rows written are copied: the others are shared with the table as it was.
    const rows = table.rows.slice();
    const copied = new Set<number>();
    const before: { r: number; c: number; value: JsonValue }[] = [];
    for (const cell of op.cells) {
      let row = rows[cell.r];
      if (row === undefined || cell.c < 0 || cell.c >= row.length) return skip('invalid');
      const old = row[cell.c] as JsonValue;
      if (jsonEqual(old, cell.value)) continue;
      before.push({ r: cell.r, c: cell.c, value: old });
      if (!copied.has(cell.r)) {
        row = row.slice();
        rows[cell.r] = row;
        copied.add(cell.r);
      }
      row[cell.c] = cell.value;
    }
    before.reverse();
    if (before.length === 0) return NOTHING;
    table.found.items[table.found.index] = withProps(table.found.item, { rows });
    return { changed: true, inverse: [{ op: 'cells', id: op.id, cells: before }], effects: [{ entity: itemKey(op.id), change: 'changed' }] };
  }

  /**
   * `rows`: remove `remove` rows at `at`, then insert `insert` rows there (`data` holds them, else empty rows).
   * `cols`: the same for columns; `data` is column by column, each a list of cells top to bottom, and the item's `cols`
   * entries are spliced alongside. Not idempotent with an insert: the guest sends each once and the service's
   * (writer, seq) memo answers a retry.
   */
  lines(op: Extract<BoardOp, { op: 'rows' | 'cols' }>): StepResult {
    const table = this.table(op.id);
    if (table === null) return skip('missing');
    const { rows } = table;
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    const data = Array.isArray(op.data) ? op.data : undefined;
    const item = table.found.item;
    if (op.op === 'rows') {
      if (op.at > rows.length || op.at + op.remove > rows.length) return skip('invalid');
      const inserted: JsonValue[][] = [];
      for (let n = 0; n < op.insert; n += 1) {
        const line = data?.[n];
        if (data !== undefined && !Array.isArray(line)) return skip('invalid');
        inserted.push(Array.isArray(line) ? line.slice() : Array.from({ length: width }, () => ''));
      }
      const next = rows.slice();
      const removed = next.splice(op.at, op.remove, ...inserted);
      const cells = next.reduce((sum, row) => sum + row.length, 0);
      if (next.length > BOARD_TABLE_ROWS_MAX || cells > BOARD_TABLE_CELLS_MAX || inserted.some((row) => row.length > BOARD_TABLE_COLS_MAX)) return skip('cap');
      table.found.items[table.found.index] = withProps(item, { rows: next });
      const inverse: BoardOp = { op: 'rows', id: op.id, at: op.at, insert: op.remove, remove: op.insert, data: removed };
      return { changed: true, inverse: [inverse], effects: [{ entity: itemKey(op.id), change: 'changed' }] };
    }
    if (op.at > width || op.at + op.remove > width) return skip('invalid');
    const inserted: JsonValue[][] = [];
    for (let n = 0; n < op.insert; n += 1) {
      const column = data?.[n];
      if (data !== undefined && !Array.isArray(column)) return skip('invalid');
      // A null cell is a value: only a cell the column does not reach is filled with ''.
      inserted.push(rows.map((_, r) => (Array.isArray(column) && r < column.length ? (column[r] as JsonValue) : '')));
    }
    const removed: JsonValue[][] = Array.from({ length: op.remove }, () => []);
    const next = rows.map((row, r) => {
      const copy = row.slice();
      const gone = copy.splice(op.at, op.remove, ...inserted.map((column) => column[r] as JsonValue));
      gone.forEach((value, k) => removed[k]?.push(value));
      return copy;
    });
    if (next.some((row) => row.length > BOARD_TABLE_COLS_MAX)) return skip('cap');
    const props: Record<string, unknown> = { rows: next };
    const cols = own(item, 'cols');
    if (Array.isArray(cols)) {
      const copy = cols.slice();
      copy.splice(op.at, op.remove, ...Array.from({ length: op.insert }, () => ({})));
      props.cols = copy;
    }
    table.found.items[table.found.index] = withProps(item, props);
    // A row the columns do not all reach (a ragged table) took the op elsewhere or not at all, which a `cols` op can't
    // say back: the inverse puts the rows as they were.
    const ragged = rows.some((row) => row.length < op.at + op.remove);
    const inverse: BoardOp[] = ragged
      ? [{ op: 'set', id: op.id, props: Array.isArray(cols) ? { rows: own(item, 'rows') as JsonValue, cols: cols as JsonValue } : { rows: own(item, 'rows') as JsonValue } }]
      : [{ op: 'cols', id: op.id, at: op.at, insert: op.remove, remove: op.insert, data: removed }];
    if (!ragged && Array.isArray(cols)) inverse.push({ op: 'set', id: op.id, props: { cols: cols as JsonValue } });
    return { changed: true, inverse, effects: [{ entity: itemKey(op.id), change: 'changed' }] };
  }

  // -- pages --

  pageAdd(op: Extract<BoardOp, { op: 'page-add' }>): StepResult {
    const { id, title } = op.page;
    const parent = op.page.parent ?? null;
    if (typeof id !== 'string' || typeof title !== 'string') return skip('invalid');
    if (this.taken(id)) {
      const there = this.pageAt(id)?.page;
      return there !== undefined && there.title === title && (own(there, 'parent') ?? null) === parent ? NOTHING : skip('exists');
    }
    if (this.pages.length >= BOARD_PAGES_MAX) return skip('cap');
    if (parent !== null && !this.pageIds.has(parent)) return skip('missing');
    if (this.pageDepth(parent) + 1 > BOARD_PAGE_DEPTH_MAX) return skip('cap');
    const page: Obj = parent === null ? { id, title, items: [] } : { id, title, parent, items: [] };
    this.pages.splice(clampIndex(op.index, this.pages.length), 0, page);
    this.pageIds.add(id);
    return { changed: true, inverse: [{ op: 'page-remove', id }], effects: [{ entity: pageKey(id), change: 'added' }] };
  }

  pageSet(op: Extract<BoardOp, { op: 'page-set' }>): StepResult {
    if (hasProtected(op.props, PROTECTED_KEYS.page)) return skip('invalid');
    const found = this.pageAt(op.id);
    if (found === null) return skip('missing');
    if (propsHeld(found.page, op.props)) return NOTHING;
    const inverse: BoardOp = { op: 'page-set', id: op.id, props: priorProps(found.page, Object.keys(op.props)) };
    this.pages[found.index] = withProps(found.page, op.props);
    return { changed: true, inverse: [inverse], effects: [{ entity: pageKey(op.id), change: 'changed' }] };
  }

  pageRemove(op: Extract<BoardOp, { op: 'page-remove' }>): StepResult {
    const found = this.pageAt(op.id);
    if (found === null) return skip('missing');
    if (this.pages.length <= 1) return skip('invalid');
    this.pages.splice(found.index, 1);
    this.pageIds.delete(op.id);
    // Pages under it move to the top level; the inverse puts them back under it.
    const orphans: string[] = [];
    this.pages = this.pages.map((page) => {
      if (own(page, 'parent') !== op.id) return page;
      orphans.push(page.id as string);
      return withProps(page, { parent: null });
    });
    const items = this.items(found.page);
    for (const item of items) this.forgetItem(item);
    const parent = own(found.page, 'parent');
    const rest = Object.fromEntries(Object.entries(found.page).filter(([key]) => !['id', 'title', 'parent', 'items'].includes(key))) as BoardProps;
    const inverse: BoardOp[] = [{ op: 'page-add', page: { id: op.id, title: typeof found.page.title === 'string' ? found.page.title : '', parent: typeof parent === 'string' ? parent : null }, index: found.index }];
    if (Object.keys(rest).length > 0) inverse.push({ op: 'page-set', id: op.id, props: rest });
    items.forEach((item, index) => inverse.push({ op: 'add', page: op.id, item: item as JsonObject, index }));
    for (const orphan of orphans) {
      const at = this.pages.findIndex((page) => page.id === orphan);
      // After the page is added back at its old place, each orphan sits one further down when it came after it.
      inverse.push({ op: 'page-move', id: orphan, parent: op.id, index: at >= found.index ? at + 1 : at });
    }
    const effects: OpEffect[] = [
      { entity: pageKey(op.id), change: 'removed' },
      ...items.map((item): OpEffect => ({ entity: itemKey(item.id as string), change: 'removed' })),
      ...orphans.map((orphan): OpEffect => ({ entity: pageKey(orphan), change: 'changed' })),
    ];
    return { changed: true, inverse, effects };
  }

  pageMove(op: Extract<BoardOp, { op: 'page-move' }>): StepResult {
    const found = this.pageAt(op.id);
    if (found === null || (op.parent !== null && !this.pageIds.has(op.parent))) return skip('missing');
    // The new parent may not be this page or one under it.
    for (let at: string | null = op.parent, guard = 0; at !== null && guard <= BOARD_PAGES_MAX; guard += 1) {
      if (at === op.id) return skip('invalid');
      const parent = own(this.pageAt(at)?.page ?? {}, 'parent');
      at = typeof parent === 'string' ? parent : null;
    }
    const oldParentValue = own(found.page, 'parent');
    const oldParent = typeof oldParentValue === 'string' ? oldParentValue : null;
    const target = clampIndex(op.index, this.pages.length - 1);
    if (oldParent === op.parent && target === found.index) return NOTHING;
    if (this.pageDepth(op.parent) + this.subtreeHeight(op.id) > BOARD_PAGE_DEPTH_MAX) return skip('cap');
    this.pages.splice(found.index, 1);
    const moved = withProps(found.page, { parent: op.parent });
    this.pages.splice(target, 0, moved);
    return { changed: true, inverse: [{ op: 'page-move', id: op.id, parent: oldParent, index: found.index }], effects: [{ entity: pageKey(op.id), change: 'changed' }] };
  }

  private subtreeHeight(id: string): number {
    let height = 0;
    const stack: { id: string; depth: number }[] = [{ id, depth: 1 }];
    while (stack.length > 0) {
      const entry = stack.pop();
      if (entry === undefined || entry.depth > BOARD_PAGES_MAX) continue;
      height = Math.max(height, entry.depth);
      for (const page of this.pages) if (own(page, 'parent') === entry.id) stack.push({ id: page.id as string, depth: entry.depth + 1 });
    }
    return height;
  }

  boardSet(op: Extract<BoardOp, { op: 'board-set' }>): StepResult {
    if (hasProtected(op.props, PROTECTED_KEYS.board)) return skip('invalid');
    if (propsHeld(this.root, op.props)) return NOTHING;
    const inverse: BoardOp = { op: 'board-set', props: priorProps(this.root, Object.keys(op.props)) };
    this.root = withProps(this.root, op.props);
    return { changed: true, inverse: [inverse], effects: [{ entity: 'board', change: 'changed' }] };
  }

  step(op: BoardOp): StepResult {
    if (!isObject(op)) return skip('invalid');
    switch (op.op) {
      case 'add':
        return this.add(op);
      case 'set':
        return this.set(op);
      case 'remove':
        return this.remove(op);
      case 'z':
        return this.z(op);
      case 'move-to-page':
        return this.moveToPage(op);
      case 'topic-add':
        return this.topicAdd(op);
      case 'topic-set':
        return this.topicSet(op);
      case 'topic-remove':
        return this.topicRemove(op);
      case 'topic-move':
        return this.topicMove(op);
      case 'cells':
        return this.cells(op);
      case 'rows':
      case 'cols':
        return this.lines(op);
      case 'page-add':
        return this.pageAdd(op);
      case 'page-set':
        return this.pageSet(op);
      case 'page-remove':
        return this.pageRemove(op);
      case 'page-move':
        return this.pageMove(op);
      case 'board-set':
        return this.boardSet(op);
    }
    return skip('invalid');
  }

  /** A snapshot: later steps change the working arrays, never the board handed out here. */
  result(): BoardFile {
    const pages = this.pages.map((page) => ({ ...page, items: this.items(page).slice() }));
    return withProps(this.root, { pages }) as unknown as BoardFile;
  }
}

/** The id an op is about, for skip lists and clashes. */
export const opId = (op: BoardOp): BoardId => {
  switch (op.op) {
    case 'add':
      return typeof op.item.id === 'string' ? op.item.id : '';
    case 'topic-add':
      return typeof op.topic.id === 'string' ? op.topic.id : '';
    case 'page-add':
      return op.page.id;
    case 'board-set':
      return '';
    default:
      return op.id;
  }
};

/** Applies `ops` in order. Never throws; an op that can't apply is listed in `skipped` and changes nothing. */
export const applyOps = (board: BoardFile, ops: readonly BoardOp[]): ApplyResult => {
  const work = new Work(board);
  const effects: OpEffect[] = [];
  const skipped: OpSkip[] = [];
  let changed = false;
  ops.forEach((op, index) => {
    const result = work.step(op);
    if (result.skip !== undefined) skipped.push({ index, op: isObject(op) ? op.op : ('' as BoardOpName), id: isObject(op) ? opId(op) : '', reason: result.skip });
    if (result.changed) changed = true;
    effects.push(...result.effects);
  });
  return { board: changed ? work.result() : board, effects, skipped };
};

/**
 * The ops that undo `ops` applied to `board`: applying `ops` then these gives back an equal board (ops that changed
 * nothing get no inverse). Computed by applying each op in turn and taking its inverse against the state it met.
 */
export const invertOps = (board: BoardFile, ops: readonly BoardOp[]): BoardOp[] => {
  const work = new Work(board);
  const inverses: BoardOp[][] = [];
  for (const op of ops) {
    const result = work.step(op);
    if (result.changed) inverses.push(result.inverse);
  }
  return inverses.reverse().flat();
};

/** Applies ops and answers their inverse in one pass (what the guest records for undo). */
export const applyWithInverse = (board: BoardFile, ops: readonly BoardOp[]): ApplyResult & { inverse: BoardOp[] } => {
  const work = new Work(board);
  const effects: OpEffect[] = [];
  const skipped: OpSkip[] = [];
  const inverses: BoardOp[][] = [];
  let changed = false;
  ops.forEach((op, index) => {
    const result = work.step(op);
    if (result.skip !== undefined) skipped.push({ index, op: isObject(op) ? op.op : ('' as BoardOpName), id: isObject(op) ? opId(op) : '', reason: result.skip });
    if (result.changed) {
      changed = true;
      inverses.push(result.inverse);
    }
    effects.push(...result.effects);
  });
  return { board: changed ? work.result() : board, effects, skipped, inverse: inverses.reverse().flat() };
};

/** A board being changed op by op without copying it each time (what rebase uses). */
export type BoardApplier = {
  /** Applies one op; answers whether it changed anything, or why it couldn't apply. */
  apply: (op: BoardOp) => { changed: boolean; skip?: OpSkipReason };
  /** The board as it stands (a new object each time something changed since the last call). */
  board: () => BoardFile;
  /** The current item, page or map root by id. */
  item: (id: string) => BoardItem | null;
  /** The page id an item is on. */
  itemPage: (id: string) => string | null;
  page: (id: string) => BoardPage | null;
  pageIds: () => string[];
  /** True when the id is a page, an item or a topic. */
  taken: (id: string) => boolean;
};

export const createApplier = (start: BoardFile): BoardApplier => {
  const work = new Work(start);
  let latest: BoardFile = start;
  let dirty = false;
  return {
    apply: (op) => {
      const result = work.step(op);
      if (result.changed) dirty = true;
      return result.skip === undefined ? { changed: result.changed } : { changed: result.changed, skip: result.skip };
    },
    board: () => {
      if (dirty) {
        latest = work.result();
        dirty = false;
      }
      return latest;
    },
    item: (id) => (work.itemAt(id)?.item as BoardItem | undefined) ?? null,
    itemPage: (id) => work.itemPage.get(id) ?? null,
    page: (id) => (work.pageAt(id)?.page as BoardPage | undefined) ?? null,
    pageIds: () => work.pages.map((page) => page.id as string),
    taken: (id) => work.taken(id),
  };
};
