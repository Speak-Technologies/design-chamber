// The merge (documentation/specs/phase-4-whiteboard-technical.md AD-8): the user's pending operations rebased onto the
// file someone else wrote. Pure and deterministic: the same (base, theirs, pending) always gives the same answer.
//
// The rule that matters: unsaved work is never dropped without a listed clash, and every clash carries the user's
// values and the ops that put them back (Use mine / Put it back). The table, row by row:
//
// | User op                       | They did, between base and theirs        | Result                                      |
// | any op on an id               | nothing to that id                       | kept                                        |
// | add                           | added the same id with other content     | ours gets a fresh id; later ops follow it   |
// | set geometry keys             | changed the same key                     | ours wins, no clash                         |
// | set any other key             | changed the same key                     | theirs wins, clash, ours kept for Use mine  |
// | set / cells / topic-*         | removed the item, map or topic           | dropped, clash "removed", Put it back       |
// | remove                        | changed a content key                    | theirs wins (item stays), clash, Use mine   |
// | remove                        | changed only geometry                    | removed                                     |
// | z, move-to-page               | removed the item                         | dropped silently                            |
// | z, move-to-page               | nothing: that page's order in the file   | dropped silently                            |
// |                               | is the user's own after it or a later op |                                             |
// | cells, rows, cols             | changed the table's row or column count  | dropped, clash                              |
// | cells                         | changed the same cell                    | words and colour merge as two fields; a     |
// |                               |                                          | field both changed: theirs, clash, Use mine |
// | page-remove                   | added items to that page                 | page stays, clash                           |
// | system op (placement)         | wrote any position for that item         | dropped silently                            |
// | op already reflected          | n/a                                      | dropped silently                            |
//
// Beyond the table (the same principle): an op into a page they removed is a clash with Put it back; a kept op that
// can no longer apply (a cap, a cycle) is a clash with Use mine retrying it. Clashes are collected per entity, and
// each is checked against the user's own final state (`mine`), so a value the user changed again, or an item the user
// removed later anyway, never shows a stale clash.

import type { JsonObject, JsonValue } from '../types.ts';
import { applyOps, createApplier, findTopic, freeId, itemKey, jsonEqual, opEntities, pageKey, topicIds, topicKey } from './ops.ts';
import { isObject, own, PROTECTED_KEYS } from './parse.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage, BoardProps, EntityKey, Topic } from './schema.ts';
import { mergeCell, tableCell } from './table/fill.ts';

type Obj = Record<string, unknown>;

/** Item keys where the user's value always wins (the owner's rule: positions and sizes are the user's). */
export const GEOMETRY_KEYS: readonly string[] = Object.freeze(['x', 'y', 'w', 'h', 'rotation', 'in', 'labelAt']);
/**
 * Topic keys where the user's value wins with no clash notice: free-mode positions, and whether the branch is folded
 * (`collapsed` is how the user looks at the map, not what it says). Parent and order go through topic-move.
 */
export const TOPIC_GEOMETRY_KEYS: readonly string[] = Object.freeze(['x', 'y', 'collapsed']);
/** Keys that, written by the other side, count as "wrote a position" for a system placement op. */
export const POSITION_KEYS: readonly string[] = Object.freeze(['x', 'y', 'w', 'h']);

// ---- indexes ----

export type BoardIndex = {
  pages: Map<string, { page: BoardPage; index: number }>;
  items: Map<string, { item: BoardItem; page: string; index: number }>;
  /** Topics by id, each with its map, parent topic (null for a root) and index among its siblings. */
  topics: Map<string, { topic: Topic; map: string; parent: string | null; index: number }>;
};

/** Every page, item and topic of a board by id. Iterative; first appearance wins (a parsed board has no duplicates). */
export const indexBoard = (board: BoardFile): BoardIndex => {
  const index: BoardIndex = { pages: new Map(), items: new Map(), topics: new Map() };
  board.pages.forEach((page, pageIndex) => {
    if (!index.pages.has(page.id)) index.pages.set(page.id, { page, index: pageIndex });
    page.items.forEach((item, itemIndex) => {
      if (!index.items.has(item.id)) index.items.set(item.id, { item, page: page.id, index: itemIndex });
      if (item.type !== 'mindmap' || !isObject(own(item, 'root'))) return;
      const stack: { topic: Obj; parent: string | null; index: number }[] = [{ topic: own(item, 'root') as Obj, parent: null, index: 0 }];
      while (stack.length > 0) {
        const entry = stack.pop();
        if (entry === undefined) break;
        const id = own(entry.topic, 'id');
        if (typeof id !== 'string' || index.topics.has(id)) continue;
        index.topics.set(id, { topic: entry.topic as Topic, map: item.id, parent: entry.parent, index: entry.index });
        const children = own(entry.topic, 'children');
        if (Array.isArray(children)) for (let n = children.length - 1; n >= 0; n -= 1) if (isObject(children[n])) stack.push({ topic: children[n] as Obj, parent: id, index: n });
      }
    });
  });
  return index;
};

/** A topic without its children: what a topic op itself writes. */
const withoutChildren = (topic: Obj): Obj => Object.fromEntries(Object.entries(topic).filter(([key]) => key !== 'children'));

/** Keys whose values differ between two objects (a key on one side only counts), skipping `ignore`. */
export const changedKeys = (a: Obj, b: Obj, ignore: readonly string[] = []): string[] => {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const key of [...Object.keys(a), ...Object.keys(b)]) {
    if (seen.has(key) || ignore.includes(key)) continue;
    seen.add(key);
    if (!jsonEqual(own(a, key), own(b, key))) keys.push(key);
  }
  return keys;
};

// ---- tables: one key per table state ----

/** A JSON value as text with object keys in order, so two values `jsonEqual` calls equal give the same text. */
const canonical = (value: unknown): string => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return value === 0 ? '0' : String(value);
  if (typeof value !== 'object' || value === null) return String(value);
  // Cell and column values are parsed JSON, so their depth is capped (BOARD_JSON_DEPTH_MAX).
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Obj;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
    .join(',')}}`;
};

/**
 * Keys for the states of tables during one rebase: two tables get the same key exactly when their `rows` and `cols` are
 * equal. A row or a `cols` list is read once (ops copy only the rows they change, so the versions of a table share the
 * rest), which makes a key cost one step per row instead of one per cell.
 */
const createTableKeys = (): ((item: BoardItem | null | undefined) => string | null) => {
  const seen = new WeakMap<object, number>();
  const numbers = new Map<string, number>();
  const numberOf = (value: unknown): number => {
    const cached = typeof value === 'object' && value !== null ? seen.get(value) : undefined;
    if (cached !== undefined) return cached;
    const text = canonical(value);
    let n = numbers.get(text);
    if (n === undefined) {
      n = numbers.size;
      numbers.set(text, n);
    }
    if (typeof value === 'object' && value !== null) seen.set(value, n);
    return n;
  };
  return (item) => {
    if (item === null || item === undefined) return null;
    const rows = own(item, 'rows');
    const cols = own(item, 'cols');
    return `${Array.isArray(rows) ? rows.map(numberOf).join(',') : `v${numberOf(rows)}`}|${numberOf(cols)}`;
  };
};

// ---- input and output ----

/** A transaction of pending ops (AD-10). `system` marks Design Chamber's own placement (AD-6). */
export type PendingTx = { id: string; ops: BoardOp[]; system?: boolean };

export type BoardClashKind =
  /** They changed content keys the user also changed; theirs shown, Use mine sets the user's values. */
  | 'changed'
  /** They removed what the user edited; Put it back re-adds the user's version. */
  | 'removed'
  /** They changed what the user removed, so it stays; Use mine removes it again. */
  | 'kept'
  /** The user's op went into a board page they removed; Put it back re-adds the page with the user's items. */
  | 'page-removed'
  /** The table's rows or columns changed under the user's cell edit; Use mine writes the user's cells as they were. */
  | 'cells'
  /** The user's op can no longer apply (a cap, a cycle); Use mine tries it again. */
  | 'failed';

export type BoardClash = {
  kind: BoardClashKind;
  entity: EntityKey;
  /** The item, topic or page id; '' for board-level keys. */
  id: string;
  /** The board page it is on (for "on Ideas"), or null for board-level keys. */
  page: string | null;
  /** The keys that clashed ('changed'), else []. */
  keys: string[];
  /** The user's values for those keys (null for "no value"). */
  ours: Record<string, JsonValue | null>;
  /** Their values for those keys, as shown now. */
  theirs: Record<string, JsonValue | null>;
  /** One transaction that gives the user's version back, rebased onto the result. */
  useMine: BoardOp[];
};

/**
 * Why an op was dropped: already in their file, Design Chamber's placement yielding, its target gone with nothing of the
 * user's to keep, listed as a clash, or it could no longer apply (a cap, a cycle; listed as a 'failed' clash unless the
 * user removed its target later anyway).
 */
export type DropReason = 'reflected' | 'system' | 'gone' | 'clash' | 'failed';

export type RebaseResult = {
  /** The pending transactions rebased, same ids and order; a transaction may be left with no ops. */
  txs: PendingTx[];
  /** All kept ops in order: the next patch. */
  ops: BoardOp[];
  /** `theirs` with the kept ops applied: the view's new model. */
  board: BoardFile;
  clashes: BoardClash[];
  dropped: { tx: string; op: BoardOp; reason: DropReason }[];
  /** Ids the user's adds were given because theirs took them (pages, items, topics). */
  renamed: { from: string; to: string }[];
};

// ---- renames ----

const mapId = (renames: ReadonlyMap<string, string>, id: unknown): unknown => (typeof id === 'string' ? (renames.get(id) ?? id) : id);

const renameEnd = (renames: ReadonlyMap<string, string>, end: unknown): unknown => (isObject(end) && typeof own(end, 'item') === 'string' ? { ...end, item: mapId(renames, end.item) } : end);

const renameLink = (renames: ReadonlyMap<string, string>, link: unknown): unknown => {
  if (typeof link !== 'string') return link;
  const match = /^#(page|item):(.+)$/.exec(link);
  return match === null ? link : `#${match[1]}:${mapId(renames, match[2]) as string}`;
};

/** References inside an item or a set's props: `in`, connector ends, `link`, a counter's `section`. */
const renameRefs = <T extends Obj>(renames: ReadonlyMap<string, string>, value: T): T => {
  if (renames.size === 0) return value;
  // A widget that isn't a counter keeps its `section` as written. A `set` op's props name no type, so they go by key.
  const foreign = value.type === 'widget' && value.widget !== 'counter';
  const out: [string, unknown][] = Object.entries(value).map(([key, v]) => {
    if (key === 'in' || (key === 'section' && !foreign)) return [key, mapId(renames, v)];
    if (key === 'from' || key === 'to') return [key, renameEnd(renames, v)];
    if (key === 'link') return [key, renameLink(renames, v)];
    return [key, v];
  });
  return Object.fromEntries(out) as T;
};

/** Topic ids inside a topic subtree renamed. Iterative. */
const renameTopicTree = (renames: ReadonlyMap<string, string>, root: unknown): unknown => {
  if (renames.size === 0 || !isObject(root)) return root;
  const copy = (topic: Obj): Obj => Object.fromEntries(Object.entries(topic).map(([key, v]) => [key, key === 'id' ? mapId(renames, v) : v]));
  const top = copy(root);
  const stack: Obj[] = [top];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (topic === undefined) break;
    const children = own(topic, 'children');
    if (!Array.isArray(children)) continue;
    const next = children.map((child) => (isObject(child) ? copy(child) : child));
    Object.defineProperty(topic, 'children', { value: next, enumerable: true, writable: true, configurable: true });
    for (const child of next) if (isObject(child)) stack.push(child);
  }
  return top;
};

/** An op with every id in `renames` replaced (the guest renames its undo steps with it after a merge). */
export const renameOp = (renames: ReadonlyMap<string, string>, op: BoardOp): BoardOp => {
  if (renames.size === 0) return op;
  const id = (value: string): string => renames.get(value) ?? value;
  switch (op.op) {
    case 'add': {
      let item = renameRefs(renames, { ...op.item, id: id(String(op.item.id)) }) as JsonObject;
      if (item.type === 'mindmap' && isObject(item.root)) item = { ...item, root: renameTopicTree(renames, item.root) as JsonObject };
      return { ...op, page: id(op.page), item };
    }
    case 'set':
      return { ...op, id: id(op.id), props: renameRefs(renames, op.props) };
    case 'remove':
    case 'z':
    case 'cells':
    case 'rows':
    case 'cols':
      return { ...op, id: id(op.id) };
    case 'move-to-page':
      return { ...op, id: id(op.id), page: id(op.page) };
    case 'topic-add':
      return { ...op, map: id(op.map), parent: id(op.parent), topic: renameTopicTree(renames, op.topic) as JsonObject };
    case 'topic-set':
    case 'topic-remove':
      return { ...op, map: id(op.map), id: id(op.id) };
    case 'topic-move':
      return { ...op, map: id(op.map), id: id(op.id), parent: id(op.parent) };
    case 'page-add':
      return { ...op, page: { ...op.page, id: id(op.page.id), parent: op.page.parent === null ? null : id(op.page.parent) } };
    case 'page-set':
    case 'page-remove':
      return { ...op, id: id(op.id) };
    case 'page-move':
      return { ...op, id: id(op.id), parent: op.parent === null ? null : id(op.parent) };
    case 'board-set':
      return op;
  }
};

// ---- order changes that landed (KI-76) ----

const sameIds = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((id, n) => id === y[n]);

/**
 * Which of the user's order changes (`z`, `move-to-page`) the file already holds. Two of them replayed onto the finished
 * order would each move an item again, so a run that landed must be found, not repeated. The user's ops are replayed from
 * `base`; after each order change the page it left behind is compared with that page in the file, over the items both hold.
 * The answer says whether the file is as the user had it after op number `at` or a later one, on the page the item is on now.
 *
 * A page whose items are exactly `base`'s, in that order, counts as "nothing landed": every op replays from where it started.
 * `isTheirs` names the items the agent added; they are left out of every comparison.
 */
const createOrderLanded = (base: BoardFile, t: BoardIndex, pending: readonly PendingTx[], isTheirs: (id: string) => boolean): ((id: string, at: number) => boolean) => {
  const isOrderOp = (op: BoardOp): op is Extract<BoardOp, { op: 'z' | 'move-to-page' }> => isObject(op) && (op.op === 'z' || op.op === 'move-to-page');
  if (!pending.some((tx) => tx.system !== true && tx.ops.some(isOrderOp))) return () => false;
  const baseOrder = new Map(base.pages.map((page) => [page.id as string, page.items.map((item) => item.id as string)]));
  const fileOrder = new Map<string, string[]>();
  for (const [id, { page }] of t.pages) {
    const ids = page.items.map((item) => item.id as string).filter((item) => !isTheirs(item));
    if (!sameIds(ids, baseOrder.get(id) ?? [])) fileOrder.set(id, ids);
  }
  if (fileOrder.size === 0) return () => false;
  /** Per page, the last op number after which the file's order was the user's, for each item both held then. */
  const landed = new Map<string, Map<string, number>>();
  const replay = createApplier(base);
  let seq = -1;
  for (const tx of pending) {
    for (const op of tx.ops) {
      if (!isObject(op)) continue;
      seq += 1;
      replay.apply(op);
      if (!isOrderOp(op)) continue;
      const pageId = replay.itemPage(op.id);
      const theirs = pageId === null ? undefined : fileOrder.get(pageId);
      const mine = pageId === null ? null : replay.page(pageId);
      if (pageId === null || theirs === undefined || mine === null) continue;
      const inFile = new Set(theirs);
      const held = mine.items.map((item) => item.id as string).filter((id) => inFile.has(id));
      const holds = new Set(held);
      if (!sameIds(held, theirs.filter((id) => holds.has(id)))) continue;
      const last = landed.get(pageId) ?? new Map<string, number>();
      for (const id of held) last.set(id, seq);
      landed.set(pageId, last);
    }
  }
  return (id, at) => (landed.get(t.items.get(id)?.page ?? '')?.get(id) ?? -1) >= at;
};

// ---- the rebase ----

type Draft = { kind: BoardClashKind; entity: EntityKey; id: string; map?: string; keys: string[]; op?: BoardOp; ours?: Record<string, JsonValue | null> };

const pickProps = (props: BoardProps, keys: readonly string[]): BoardProps => Object.fromEntries(Object.entries(props).filter(([key]) => keys.includes(key))) as BoardProps;
const valueOf = (value: Obj | null | undefined, key: string): JsonValue | null => (value === null || value === undefined || !Object.hasOwn(value, key) ? null : (value[key] as JsonValue));

/**
 * How many leading pending transactions `theirs` already holds, exactly: `theirs` is `base` with just those applied.
 * That is the user's own save that landed while its answer was lost and the service no longer remembers it, or a
 * draft whose save landed as its view closed (KI-98). Judged from `base`, what that save changed would read as
 * someone else's, and the user's later change to the same thing would clash with the user's own earlier words.
 * 0 when no prefix matches, and when `theirs` is `base` (then nothing landed). The things each transaction touched are
 * compared first, which is cheap; the whole board only when they match.
 */
const landedPrefix = (base: BoardFile, theirs: BoardFile, pending: readonly PendingTx[]): number => {
  const t = indexBoard(theirs);
  const at = createApplier(base);
  const tableKey = createTableKeys();
  const sameItem = (id: string): boolean => {
    const mine = at.item(id);
    const their = t.items.get(id)?.item ?? null;
    if (mine === null || their === null) return mine === their;
    // A table's rows are compared row by row through the keys, not cell by cell for every transaction.
    if (mine.type === 'table' && their.type === 'table') return tableKey(mine) === tableKey(their) && changedKeys(mine, their, ['rows', 'cols']).length === 0;
    return jsonEqual(mine, their);
  };
  const same = (key: EntityKey): boolean => {
    if (key === 'board') return changedKeys(at.board() as unknown as Obj, theirs as unknown as Obj, ['pages']).length === 0;
    if (key.startsWith('page:')) {
      const mine = at.page(key.slice('page:'.length));
      const their = t.pages.get(key.slice('page:'.length))?.page ?? null;
      return mine === null || their === null ? mine === their : changedKeys(mine, their, ['items']).length === 0;
    }
    if (key.startsWith('topic:')) return sameItem(key.slice('topic:'.length, key.indexOf('/')));
    return sameItem(key.slice('item:'.length));
  };
  let landed = 0;
  let moved: boolean | null = null;
  pending.forEach((tx, n) => {
    const ops = tx.ops.filter((op) => isObject(op));
    for (const op of ops) at.apply(op);
    if (!ops.flatMap(opEntities).every(same) || !jsonEqual(at.board(), theirs)) return;
    moved ??= !jsonEqual(base, theirs);
    if (moved) landed = n + 1;
  });
  return landed;
};

/**
 * Rebases the user's pending transactions (made on `base`) onto `theirs`. See the table at the top of this file.
 * Answers the ops to save next, the merged board, the clashes to list, and what was dropped and why.
 *
 * A leading run of transactions `theirs` already holds exactly is the user's own save (`landedPrefix`): those are
 * dropped as already there, and the rest are rebased from `theirs`, so nothing in that save reads as someone else's.
 */
export const rebase = (base: BoardFile, theirs: BoardFile, pending: readonly PendingTx[]): RebaseResult => {
  const landed = landedPrefix(base, theirs, pending);
  if (landed === 0) return rebaseOnto(base, theirs, pending);
  const head = pending.slice(0, landed);
  const rest = rebaseOnto(theirs, theirs, pending.slice(landed));
  return {
    ...rest,
    txs: [...head.map((tx) => ({ ...tx, ops: [] })), ...rest.txs],
    dropped: [...head.flatMap((tx) => tx.ops.filter((op) => isObject(op)).map((op) => ({ tx: tx.id, op, reason: 'reflected' as const }))), ...rest.dropped],
  };
};

const rebaseOnto = (base: BoardFile, theirs: BoardFile, pending: readonly PendingTx[]): RebaseResult => {
  const b = indexBoard(base);
  const t = indexBoard(theirs);
  /** The user's own final state: what Use mine restores, and how an add that already landed is recognised. */
  // Each item the user added is recorded after every op that touched it: an earlier save that landed holds one of
  // these versions, even when the user later removed the item or its page.
  // Tables are recorded the same way with the op's place in the sequence, so a run of row edits that landed is found.
  const replay = createApplier(base);
  const addedVersions = new Map<string, BoardItem[]>();
  /** Per table, the last op number at which the user's own table was in each state. */
  const tableStates = new Map<string, Map<string, number>>();
  const tableKey = createTableKeys();
  const addedPages = new Map<string, { title: unknown; parent: unknown }[]>();
  const addedTopics = new Map<string, Obj[]>();
  /** Ops that did not apply even in the user's own sequence: nothing of the user's to keep. */
  const skippedMine = new Set<number>();
  let seq = 0;
  for (const tx of pending) {
    for (const op of tx.ops) {
      if (!isObject(op)) continue;
      if (replay.apply(op).skip !== undefined) skippedMine.add(seq);
      for (const key of opEntities(op)) {
        if (key.startsWith('page:')) {
          const id = key.slice('page:'.length);
          const page = replay.page(id);
          if (b.pages.has(id) || page === null) continue;
          const version = { title: page.title as unknown, parent: (own(page, 'parent') ?? null) as unknown };
          const list = addedPages.get(id);
          if (list === undefined) addedPages.set(id, [version]);
          else list.push(version);
          continue;
        }
        if (key.startsWith('topic:')) {
          const slash = key.indexOf('/');
          const map = replay.item(key.slice('topic:'.length, slash));
          const id = key.slice(slash + 1);
          const topic = map === null ? null : findTopic(own(map, 'root'), id)?.topic;
          if (b.topics.has(id) || topic === null || topic === undefined) continue;
          const list = addedTopics.get(id);
          if (list === undefined) addedTopics.set(id, [withoutChildren(topic)]);
          else list.push(withoutChildren(topic));
          continue;
        }
        if (!key.startsWith('item:')) continue;
        const id = key.slice('item:'.length);
        const now = replay.item(id);
        if (now === null) continue;
        if (now.type === 'table') {
          const key = tableKey(now);
          let states = tableStates.get(id);
          if (states === undefined) tableStates.set(id, (states = new Map()));
          if (key !== null) states.set(key, seq);
        }
        if (b.items.has(id)) continue;
        const list = addedVersions.get(id);
        if (list === undefined) addedVersions.set(id, [now]);
        else if (!jsonEqual(list[list.length - 1], now)) list.push(now);
      }
      seq += 1;
    }
  }
  /** True when the table is already as the user had it at or after op number `at`. */
  const tableLanded = (id: string, at: number, table: BoardItem | null): boolean => {
    const key = tableKey(table);
    return key !== null && (tableStates.get(id)?.get(key) ?? -1) >= at;
  };
  /** An item the agent added: not in base, and not a version of one the user added (then it is the user's own save). */
  const theirsOnly = (id: string): boolean => {
    if (b.items.has(id)) return false;
    const there = t.items.get(id)?.item;
    return !(addedVersions.get(id) ?? []).some((version) => jsonEqual(version, there));
  };
  const orderLanded = createOrderLanded(base, t, pending, theirsOnly);
  const mineBoard = replay.board();
  const m = indexBoard(mineBoard);
  const current = createApplier(theirs);
  /** The user's own sequence replayed from base, op by op: the table each table op was written against. */
  const ours = createApplier(base);
  const renames = new Map<string, string>();
  const renamed: { from: string; to: string }[] = [];
  const drafts: Draft[] = [];
  const dropped: RebaseResult['dropped'] = [];
  const txs: PendingTx[] = [];
  /** Ids the user's pending ops mention, so a fresh id never collides with one the user will use later. */
  const mentioned = new Set<string>();
  for (const tx of pending) for (const op of tx.ops) if (isObject(op)) for (const key of opEntities(op)) mentioned.add(key.replace(/^(item|page|topic):(?:[^/]*\/)?/, ''));
  /** Ids whose add was dropped as a clash: later ops on them drop with it. */
  const lostAdds = new Set<string>();

  // -- what they did --
  const theyRemovedItem = (id: string): boolean => b.items.has(id) && !t.items.has(id);
  const theirItemKeys = (id: string): string[] => {
    const before = b.items.get(id)?.item;
    const after = t.items.get(id)?.item;
    return before === undefined || after === undefined ? [] : changedKeys(before, after);
  };
  const theyChanged = (id: string, key: string): boolean => theirItemKeys(id).includes(key);
  const theyChangedContent = (id: string): boolean => theirItemKeys(id).some((key) => !GEOMETRY_KEYS.includes(key));
  const theyWrotePosition = (id: string): boolean => {
    const after = t.items.get(id)?.item;
    if (after === undefined) return false;
    const before = b.items.get(id)?.item;
    if (before === undefined) return POSITION_KEYS.some((key) => Object.hasOwn(after, key));
    return changedKeys(before, after).some((key) => POSITION_KEYS.includes(key));
  };
  const theirTopicKeys = (id: string): string[] => {
    const before = b.topics.get(id)?.topic;
    const after = t.topics.get(id)?.topic;
    return before === undefined || after === undefined ? [] : changedKeys(before, after, ['children']);
  };
  /** The row lengths and column count of a table: what a cells, rows or cols op is written against. */
  const tableShape = (item: BoardItem | null | undefined): string => {
    const rows = item === null || item === undefined ? undefined : own(item, 'rows');
    const cols = item === null || item === undefined ? undefined : own(item, 'cols');
    const lengths = Array.isArray(rows) ? rows.map((row) => (Array.isArray(row) ? row.length : -1)).join(',') : '';
    return `${lengths}|${Array.isArray(cols) ? cols.length : -1}`;
  };
  const sameTable = (x: BoardItem | null | undefined, y: BoardItem | null | undefined): boolean => {
    const key = tableKey(x);
    return key !== null && key === tableKey(y);
  };
  const theyGrewPage = (id: string): boolean => {
    const before = b.pages.get(id)?.page;
    const after = t.pages.get(id)?.page;
    if (before === undefined || after === undefined) return false;
    if (changedKeys(before, after, ['items', 'parent']).length > 0) return true;
    // The page as it stands now (the user may have moved items off it first). An item they only moved here that the
    // user removes anyway doesn't keep the page.
    const now = current.page(id);
    // An item that is new since base is theirs only when it is in their file under an id the user's own adds did not
    // bring (a user add whose id they took was renamed, so that id is theirs).
    const theirNew = (itemId: string): boolean => t.items.has(itemId) && (!addedVersions.has(itemId) || renames.has(itemId));
    return (now?.items ?? []).some((item) => theyChangedContent(item.id) || (b.items.get(item.id)?.page !== id && (b.items.has(item.id) ? m.items.has(item.id) : theirNew(item.id))));
  };
  /**
   * True when a topic branch as it stands holds a topic they added, one whose own keys they changed, or one they moved
   * in that the user keeps. Iterative.
   */
  const theyWroteBranch = (branch: unknown): boolean => {
    const stack: unknown[] = [branch];
    while (stack.length > 0) {
      const topic = stack.pop();
      if (!isObject(topic)) continue;
      const id = own(topic, 'id');
      if (typeof id === 'string') {
        if (topic !== branch && m.topics.has(id)) return true;
        const before = b.topics.get(id)?.topic;
        const after = t.topics.get(id)?.topic;
        if (before === undefined && after !== undefined) return true;
        if (before !== undefined && after !== undefined && changedKeys(before, after, ['children', ...TOPIC_GEOMETRY_KEYS]).length > 0) return true;
      }
      const children = own(topic, 'children');
      if (Array.isArray(children)) for (const child of children) stack.push(child);
    }
    return false;
  };
  /**
   * What the user's remove took with it (`removedWith`, the user's own state just before it) that is still on the board
   * elsewhere because they moved it out first: each is listed so Use mine can remove it.
   */
  const movedOutOfBranch = (map: string, branch: string, removedWith: readonly string[]): void => {
    const now = current.item(map);
    const root = now === null ? undefined : own(now, 'root');
    const inside = new Set(topicIds(findTopic(root, branch)?.topic));
    for (const raw of removedWith) {
      const id = renames.get(raw) ?? raw;
      if (id === branch || m.topics.has(raw) || inside.has(id)) continue;
      if (findTopic(root, id) !== null) clash({ kind: 'kept', entity: topicKey(map, id), id, map, keys: [] });
    }
  };
  const movedOff = (pageId: string, removedWith: readonly string[]): void => {
    for (const raw of removedWith) {
      const id = renames.get(raw) ?? raw;
      if (m.items.has(raw)) continue;
      const page = current.itemPage(id);
      if (page !== null && page !== pageId) clash({ kind: 'kept', entity: itemKey(id), id, keys: [] });
    }
  };
  const mapRemoved = (map: string): boolean => b.items.has(map) && !current.taken(map);

  // -- deciding each op --
  const drop = (tx: string, op: BoardOp, reason: DropReason): void => {
    dropped.push({ tx, op, reason });
  };
  const clash = (draft: Draft): void => {
    drafts.push(draft);
  };

  const inBase = (id: string): boolean => b.items.has(id) || b.pages.has(id) || b.topics.has(id);
  /**
   * A fresh id for an add whose id they took; reuses the id this same add got in an earlier rebase that landed. A taken
   * id counts as that earlier rename only when it is new since base and no other add of this rebase was given it: an
   * identical item already in base, or another of the user's adds, is never folded into this one.
   */
  const renameFor = (id: string, sameAs: (candidate: string) => boolean): string => {
    const targets = new Set(renames.values());
    return freeId(id, (candidate) => {
      if (candidate === id || mentioned.has(candidate) || targets.has(candidate) || inBase(candidate)) return true;
      if (current.taken(candidate)) return !sameAs(candidate);
      return false;
    });
  };

  let step = 0;
  for (const tx of pending) {
    const kept: BoardOp[] = [];
    const system = tx.system === true;
    for (const raw of tx.ops) {
      if (!isObject(raw)) continue;
      const at = step;
      step += 1;
      if (skippedMine.has(at)) {
        ours.apply(raw);
        drop(tx.id, raw, 'gone');
        continue;
      }
      const tableOp = raw.op === 'cells' || raw.op === 'rows' || raw.op === 'cols';
      const oursBefore = tableOp ? ours.item(raw.id) : null;
      let removedWith: string[] = [];
      /** The siblings before a topic the user adds or moves, nearest first, in the user's own state: where it goes in theirs. */
      let anchors: string[] = [];
      /** The user put it last (`end`) or first (`start`) among its siblings: it stays last or first in theirs. */
      let edge: 'start' | 'end' | null = null;
      if (raw.op === 'topic-remove') {
        const map = ours.item(raw.map);
        removedWith = topicIds(findTopic(map === null ? undefined : own(map, 'root'), raw.id)?.topic);
      } else if (raw.op === 'topic-add' || raw.op === 'topic-move') {
        const map = ours.item(raw.map);
        const parent = findTopic(map === null ? undefined : own(map, 'root'), raw.parent);
        const siblings = (Array.isArray(parent?.topic.children) ? parent.topic.children : []).map((child) => String(own(child as Obj, 'id'))).filter((id) => raw.op !== 'topic-move' || id !== raw.id);
        const slot = Math.max(0, Math.min(siblings.length, Math.trunc(Number.isFinite(raw.index) ? raw.index : siblings.length)));
        anchors = siblings.slice(0, slot).reverse();
        edge = slot >= siblings.length ? 'end' : slot === 0 ? 'start' : null;
      } else if (raw.op === 'page-remove') removedWith = (ours.page(raw.id)?.items ?? []).map((item) => item.id);
      ours.apply(raw);
      const oursAfter = tableOp ? ours.item(raw.id) : null;
      let op = renameOp(renames, raw);
      /** Records what applying `next` to the merged board gave: kept, already there, or it could not apply. */
      const settle = (next: BoardOp, result: ReturnType<typeof current.apply>): void => {
        if (result.skip !== undefined) {
          if (system) return drop(tx.id, raw, 'system');
          const [entity] = opEntities(next);
          clash({ kind: 'failed', entity: entity ?? 'board', id: entityId(next), keys: [], op: next });
          return drop(tx.id, raw, 'failed');
        }
        if (!result.changed) return drop(tx.id, raw, 'reflected');
        kept.push(next);
      };
      const keep = (next: BoardOp): void => settle(next, current.apply(next));
      /**
       * Where the user's topic goes among `parent`'s children in theirs: last when the user put it last, first when first
       * (so two writers appending to one topic keep both, the user's last, in the same order every time); otherwise right
       * after the nearest sibling it followed in the user's own state that is still there, and for an add after the topics
       * they put in that gap too (else where the op said).
       */
      const placeAmong = (rootNow: unknown, parent: string, moving: string | null, said: number, passTheirs: boolean): number => {
        const place = findTopic(rootNow, parent);
        const kids = (place !== null && Array.isArray(place.topic.children) ? place.topic.children : []).map((child) => String(own(child as Obj, 'id'))).filter((id) => id !== moving);
        if (edge === 'end') return kids.length;
        if (edge === 'start') return 0;
        let at = -1;
        for (const anchor of anchors) {
          at = kids.indexOf(renames.get(anchor) ?? anchor);
          if (at !== -1) break;
        }
        if (at === -1 && anchors.length > 0) return Math.max(0, Math.min(kids.length, Number.isFinite(said) ? Math.trunc(said) : kids.length));
        let place0 = at + 1;
        const theyAdded = (id: string): boolean => !b.topics.has(id) && !m.topics.has(id) && ![...renames.values()].includes(id);
        if (passTheirs) while (place0 < kids.length && theyAdded(kids[place0] as string)) place0 += 1;
        return place0;
      };

      // System placement never clashes: it yields to anything they wrote and vanishes otherwise.
      if (system) {
        if (op.op === 'set' && (theyWrotePosition(op.id) || current.item(op.id) === null)) {
          drop(tx.id, raw, 'system');
          continue;
        }
        keep(op);
        continue;
      }

      switch (op.op) {
        case 'add': {
          const id = String(op.item.id);
          const there = current.item(id);
          // Already there as the user had it at some point: an earlier save landed (wherever the item is now).
          const landed = there !== null && (jsonEqual(there, op.item) || (addedVersions.get(id) ?? []).some((version) => jsonEqual(there, version)));
          if (landed) {
            drop(tx.id, raw, 'reflected');
            break;
          }
          if (current.page(op.page) === null) {
            lostAdds.add(id);
            clash({ kind: 'page-removed', entity: itemKey(id), id, keys: [], op });
            drop(tx.id, raw, 'clash');
            break;
          }
          if (current.taken(id)) {
            if (b.items.has(id) || b.topics.has(id) || b.pages.has(id)) {
              drop(tx.id, raw, 'reflected');
              break;
            }
            // A rename that landed in an earlier save is found again instead of minting another copy.
            const sameAs = (candidate: string): boolean => {
              const trial = new Map(renames);
              trial.set(id, candidate);
              const tried = renameOp(trial, raw);
              return tried.op === 'add' && jsonEqual(current.item(candidate), tried.item);
            };
            const fresh = renameFor(id, sameAs);
            renames.set(id, fresh);
            renamed.push({ from: id, to: fresh });
            op = renameOp(renames, raw);
          }
          // Topic ids inside an added map that they took get fresh ids too.
          if (op.op === 'add' && op.item.type === 'mindmap') {
            let again = false;
            for (const topic of topicIds(op.item.root)) {
              if (!current.taken(topic) || renames.has(topic)) continue;
              const fresh = renameFor(topic, () => false);
              renames.set(topic, fresh);
              renamed.push({ from: topic, to: fresh });
              again = true;
            }
            if (again) op = renameOp(renames, raw);
          }
          const result = current.apply(op);
          // The user's new item would sit too many sections or groups deep now (they nested the chain it goes into):
          // it is kept loose, and its `in` is listed for Use mine to retry, as for a set. Dropping the whole add would
          // lose the item for good: Use mine would only hit the same cap again.
          if (result.skip === 'cap' && op.op === 'add' && typeof op.item.in === 'string') {
            const { in: where, ...rest } = op.item;
            const loose: BoardOp = { op: 'add', page: op.page, ...(op.index !== undefined ? { index: op.index } : {}), item: rest as typeof op.item };
            const again = current.apply(loose);
            if (again.skip === undefined) {
              const added = String(op.item.id);
              clash({ kind: 'failed', entity: itemKey(added), id: added, keys: [], op: { op: 'set', id: added, props: { in: where } } });
              settle(loose, again);
              break;
            }
          }
          settle(op, result);
          break;
        }
        case 'set': {
          if (lostAdds.has(op.id)) {
            drop(tx.id, raw, 'clash');
            break;
          }
          const there = current.item(op.id);
          if (there === null) {
            if (theyRemovedItem(op.id)) {
              clash({ kind: 'removed', entity: itemKey(op.id), id: op.id, keys: Object.keys(op.props) });
              drop(tx.id, raw, 'clash');
            } else drop(tx.id, raw, 'gone');
            break;
          }
          const props: BoardProps = {};
          const lost: string[] = [];
          for (const key of Object.keys(op.props)) {
            const value = op.props[key] ?? null;
            if (jsonEqual(valueOf(there, key), value)) continue;
            if (!GEOMETRY_KEYS.includes(key) && theyChanged(op.id, key)) lost.push(key);
            else Object.defineProperty(props, key, { value, enumerable: true, writable: true, configurable: true });
          }
          // The author mark follows the text it marks.
          if (lost.includes('text') && Object.hasOwn(props, 'by')) delete props.by;
          if (lost.length > 0) clash({ kind: 'changed', entity: itemKey(op.id), id: op.id, keys: lost });
          if (Object.keys(props).length === 0) {
            drop(tx.id, raw, lost.length > 0 ? 'clash' : 'reflected');
            break;
          }
          const whole: BoardOp = { op: 'set', id: op.id, props };
          const result = current.apply(whole);
          // The user's `in` would put the item inside itself now (they nested the other one the opposite way), or too
          // many sections or groups deep (they nested at the other end of the chain): that key is listed for Use mine to
          // retry, and the rest of the set stays.
          // (A set is refused for a protected key, a loop or a nesting cap, nothing else, so no protected key means `in`.)
          const rest = Object.fromEntries(Object.entries(props).filter(([key]) => key !== 'in')) as BoardProps;
          if ((result.skip === 'invalid' || result.skip === 'cap') && typeof props.in === 'string' && Object.keys(rest).length > 0 && !Object.keys(props).some((key) => PROTECTED_KEYS.item.includes(key))) {
            clash({ kind: 'failed', entity: itemKey(op.id), id: op.id, keys: [], op: { op: 'set', id: op.id, props: { in: props.in } } });
            keep({ op: 'set', id: op.id, props: rest });
            break;
          }
          settle(whole, result);
          break;
        }
        case 'remove': {
          if (current.item(op.id) === null) {
            drop(tx.id, raw, theyRemovedItem(op.id) ? 'reflected' : 'gone');
            break;
          }
          if (theyChangedContent(op.id)) {
            clash({ kind: 'kept', entity: itemKey(op.id), id: op.id, keys: [] });
            drop(tx.id, raw, 'clash');
            break;
          }
          keep(op);
          break;
        }
        case 'z':
        case 'move-to-page': {
          if (current.item(op.id) === null) {
            drop(tx.id, raw, 'gone');
            break;
          }
          if (op.op === 'move-to-page' && current.page(op.page) === null) {
            clash({ kind: 'page-removed', entity: itemKey(op.id), id: op.id, keys: [], op });
            drop(tx.id, raw, 'clash');
            break;
          }
          if (orderLanded(entityId(raw), at)) {
            drop(tx.id, raw, 'reflected');
            break;
          }
          keep(op);
          break;
        }
        case 'cells':
        case 'rows':
        case 'cols': {
          if (current.item(op.id) === null) {
            if (theyRemovedItem(op.id)) clash({ kind: 'removed', entity: itemKey(op.id), id: op.id, keys: [] });
            drop(tx.id, raw, theyRemovedItem(op.id) ? 'clash' : 'gone');
            break;
          }
          const table = current.item(op.id);
          // Rows and columns are not idempotent: a remove replayed onto a file that already has it would remove another.
          // The table already as the user left it after this op means the op landed.
          // The table already as the user had it after this op (or a later one) means the run of edits landed.
          if (tableLanded(entityId(raw), at, table)) {
            drop(tx.id, raw, 'reflected');
            break;
          }
          if (op.op !== 'cells' && tableShape(oursBefore) !== tableShape(oursAfter) && sameTable(table, oursAfter)) {
            drop(tx.id, raw, 'reflected');
            break;
          }
          // Row or column counts that differ from the table the user edited: the op would hit the wrong cells.
          if (tableShape(table) !== tableShape(oursBefore)) {
            clash({ kind: 'cells', entity: itemKey(op.id), id: op.id, keys: [], op });
            drop(tx.id, raw, 'clash');
            break;
          }
          if (op.op === 'cells') {
            const tableId = op.id;
            const mineCells: typeof op.cells = [];
            const theirsCells: typeof op.cells = [];
            for (const cell of op.cells) {
              // What they did to this cell is read where the user wrote it: the user's own table just before the op
              // against the merged one (the user's earlier row and column ops have moved the cells since base).
              const before = tableCell(oursBefore, cell.r, cell.c);
              const now = tableCell(table, cell.r, cell.c);
              if (jsonEqual(before, now)) {
                mineCells.push(cell);
                continue;
              }
              // They changed this cell too: its words and its colour merge as two fields (table/fill.ts).
              const merged = mergeCell({ before, now, after: cell.value });
              if (merged.keep !== undefined) mineCells.push({ r: cell.r, c: cell.c, value: merged.keep });
              if (merged.useMine !== undefined) theirsCells.push({ r: cell.r, c: cell.c, value: merged.useMine });
            }
            if (theirsCells.length > 0) clash({ kind: 'cells', entity: itemKey(tableId), id: tableId, keys: [], op: { op: 'cells', id: tableId, cells: theirsCells } });
            if (mineCells.length === 0) drop(tx.id, raw, theirsCells.length > 0 ? 'clash' : 'reflected');
            else keep({ op: 'cells', id: tableId, cells: mineCells });
            break;
          }
          keep(op);
          break;
        }
        case 'topic-add':
        case 'topic-set':
        case 'topic-remove':
        case 'topic-move': {
          const map = current.item(op.map);
          if (lostAdds.has(op.map) || (op.op !== 'topic-add' && lostAdds.has(op.id))) {
            drop(tx.id, raw, 'clash');
            break;
          }
          if (map === null || map.type !== 'mindmap') {
            if (mapRemoved(op.map)) clash({ kind: 'removed', entity: itemKey(op.map), id: op.map, keys: [] });
            drop(tx.id, raw, mapRemoved(op.map) ? 'clash' : 'gone');
            break;
          }
          const root = own(map, 'root');
          const here = (id: string): boolean => findTopic(root, id) !== null;
          const removed = (id: string): boolean => b.topics.has(id) && !here(id);
          if (op.op === 'topic-add') {
            const id = String(op.topic.id);
            if (!here(op.parent)) {
              lostAdds.add(id);
              if (removed(op.parent)) clash({ kind: 'removed', entity: topicKey(op.map, id), id, map: op.map, keys: [] });
              drop(tx.id, raw, removed(op.parent) ? 'clash' : 'gone');
              break;
            }
            if (current.taken(id)) {
              const place = findTopic(root, id);
              const bare = place === null ? null : withoutChildren(place.topic);
              const landed = place !== null && ((place.parent?.id === op.parent && jsonEqual(place.topic, op.topic)) || (addedTopics.get(id) ?? []).some((version) => jsonEqual(bare, version)));
              if (landed || b.topics.has(id) || b.items.has(id) || b.pages.has(id)) {
                drop(tx.id, raw, 'reflected');
                break;
              }
              const topic = op.topic;
              const fresh = renameFor(id, (candidate) => {
                const trial = new Map(renames);
                trial.set(id, candidate);
                return jsonEqual(findTopic(root, candidate)?.topic, renameTopicTree(trial, topic));
              });
              renames.set(id, fresh);
              renamed.push({ from: id, to: fresh });
            }
            for (const inner of topicIds(op.topic)) {
              if (inner === id || !current.taken(inner) || renames.has(inner)) continue;
              const fresh = renameFor(inner, () => false);
              renames.set(inner, fresh);
              renamed.push({ from: inner, to: fresh });
            }
            const added = renameOp(renames, raw);
            keep(added.op === 'topic-add' ? { ...added, index: placeAmong(root, op.parent, null, added.index, true) } : added);
            break;
          }
          if (!here(op.id)) {
            if (op.op !== 'topic-remove' && removed(op.id)) {
              clash({ kind: 'removed', entity: topicKey(op.map, op.id), id: op.id, map: op.map, keys: [] });
              drop(tx.id, raw, 'clash');
            } else {
              if (op.op === 'topic-remove') movedOutOfBranch(op.map, op.id, removedWith);
              drop(tx.id, raw, op.op === 'topic-remove' && removed(op.id) ? 'reflected' : 'gone');
            }
            break;
          }
          if (op.op === 'topic-set') {
            const topic = findTopic(root, op.id)?.topic as Obj;
            const props: BoardProps = {};
            const lost: string[] = [];
            const theirKeys = theirTopicKeys(op.id);
            for (const key of Object.keys(op.props)) {
              const value = op.props[key] ?? null;
              if (jsonEqual(valueOf(topic, key), value)) continue;
              if (!TOPIC_GEOMETRY_KEYS.includes(key) && theirKeys.includes(key)) lost.push(key);
              else Object.defineProperty(props, key, { value, enumerable: true, writable: true, configurable: true });
            }
            if (lost.length > 0) clash({ kind: 'changed', entity: topicKey(op.map, op.id), id: op.id, map: op.map, keys: lost });
            if (Object.keys(props).length === 0) drop(tx.id, raw, lost.length > 0 ? 'clash' : 'reflected');
            else keep({ op: 'topic-set', map: op.map, id: op.id, props });
            break;
          }
          if (op.op === 'topic-remove') {
            // The branch stays when they wrote words or style into it, or added a topic to it; moves alone don't count,
            // and neither do the user's own earlier edits.
            if (theyWroteBranch(findTopic(root, op.id)?.topic)) {
              clash({ kind: 'kept', entity: topicKey(op.map, op.id), id: op.id, map: op.map, keys: [] });
              drop(tx.id, raw, 'clash');
              break;
            }
            movedOutOfBranch(op.map, op.id, removedWith);
            keep(op);
            break;
          }
          // topic-move: ours wins over their move; a parent they removed is a clash, unless the user removed the moved
          // topic later anyway.
          if (!here(op.parent)) {
            if (removed(op.parent) && m.topics.has(entityId(raw))) clash({ kind: 'removed', entity: topicKey(op.map, op.parent), id: op.parent, map: op.map, keys: [] });
            drop(tx.id, raw, removed(op.parent) ? 'clash' : 'gone');
            break;
          }
          keep({ ...op, index: placeAmong(root, op.parent, op.id, op.index, false) });
          break;
        }
        case 'page-add': {
          const id = op.page.id;
          if (current.taken(id)) {
            const there = current.page(id);
            const like = (title: unknown, parent: unknown): boolean => there !== null && there.title === title && (own(there, 'parent') ?? null) === (parent ?? null);
            // Its place may differ when a later page-move of the user's did not land; the title is what was written.
            const same = like(op.page.title, op.page.parent) || (there !== null && (addedPages.get(id) ?? []).some((version) => version.title === there.title));
            if (same || b.pages.has(id) || b.items.has(id) || b.topics.has(id)) {
              drop(tx.id, raw, 'reflected');
              break;
            }
            const { title } = op.page;
            const fresh = renameFor(id, (candidate) => current.page(candidate)?.title === title);
            renames.set(id, fresh);
            renamed.push({ from: id, to: fresh });
            op = renameOp(renames, raw);
          }
          keep(op);
          break;
        }
        case 'page-set': {
          if (lostAdds.has(op.id)) {
            drop(tx.id, raw, 'clash');
            break;
          }
          const there = current.page(op.id);
          if (there === null) {
            const gone = b.pages.has(op.id);
            if (gone) clash({ kind: 'removed', entity: pageKey(op.id), id: op.id, keys: [] });
            drop(tx.id, raw, gone ? 'clash' : 'gone');
            break;
          }
          const before = b.pages.get(op.id)?.page;
          const after = t.pages.get(op.id)?.page;
          const theirKeys = before === undefined || after === undefined ? [] : changedKeys(before, after, ['items']);
          const props: BoardProps = {};
          const lost: string[] = [];
          for (const key of Object.keys(op.props)) {
            const value = op.props[key] ?? null;
            if (jsonEqual(valueOf(there, key), value)) continue;
            if (theirKeys.includes(key)) lost.push(key);
            else Object.defineProperty(props, key, { value, enumerable: true, writable: true, configurable: true });
          }
          if (lost.length > 0) clash({ kind: 'changed', entity: pageKey(op.id), id: op.id, keys: lost });
          if (Object.keys(props).length === 0) drop(tx.id, raw, lost.length > 0 ? 'clash' : 'reflected');
          else keep({ op: 'page-set', id: op.id, props });
          break;
        }
        case 'page-remove': {
          if (current.page(op.id) === null) {
            movedOff(op.id, removedWith);
            drop(tx.id, raw, b.pages.has(op.id) && !t.pages.has(op.id) ? 'reflected' : 'gone');
            break;
          }
          if (theyGrewPage(op.id)) {
            clash({ kind: 'kept', entity: pageKey(op.id), id: op.id, keys: [] });
            drop(tx.id, raw, 'clash');
            break;
          }
          movedOff(op.id, removedWith);
          keep(op);
          break;
        }
        case 'page-move': {
          if (current.page(op.id) === null) {
            const gone = b.pages.has(op.id);
            if (gone) clash({ kind: 'removed', entity: pageKey(op.id), id: op.id, keys: [] });
            drop(tx.id, raw, gone ? 'clash' : 'gone');
            break;
          }
          if (op.parent !== null && current.page(op.parent) === null) {
            const gone = b.pages.has(op.parent);
            if (gone) clash({ kind: 'removed', entity: pageKey(op.parent), id: op.parent, keys: [] });
            drop(tx.id, raw, gone ? 'clash' : 'gone');
            break;
          }
          keep(op);
          break;
        }
        case 'board-set': {
          const root = theirs as unknown as Obj;
          const before = base as unknown as Obj;
          const theirKeys = changedKeys(before, root, ['pages']);
          const now = current.board() as unknown as Obj;
          const props: BoardProps = {};
          const lost: string[] = [];
          for (const key of Object.keys(op.props)) {
            const value = op.props[key] ?? null;
            if (jsonEqual(valueOf(now, key), value)) continue;
            if (theirKeys.includes(key)) lost.push(key);
            else Object.defineProperty(props, key, { value, enumerable: true, writable: true, configurable: true });
          }
          if (lost.length > 0) clash({ kind: 'changed', entity: 'board', id: '', keys: lost });
          if (Object.keys(props).length === 0) drop(tx.id, raw, lost.length > 0 ? 'clash' : 'reflected');
          else keep({ op: 'board-set', props });
          break;
        }
      }
    }
    txs.push({ ...tx, ops: kept });
  }

  const board = current.board();
  const clashes = finishClashes(drafts, board, mineBoard, renames, base);
  return { txs, ops: txs.flatMap((tx) => tx.ops), board, clashes, dropped, renamed };
};

/** The id an op's entity names, without its prefix. */
const entityId = (op: BoardOp): string => {
  const [entity] = opEntities(op);
  if (entity === undefined || entity === 'board') return '';
  return entity.replace(/^(item|page):/, '').replace(/^topic:[^/]*\//, '');
};

// ---- clashes: grouped, checked against the user's own final state, with Use mine ops ----

/** A topic subtree without the branches whose ids are on the board now (they were moved elsewhere). Iterative. */
const pruneTaken = (root: unknown, now: ReturnType<typeof indexBoard>): unknown => {
  if (!isObject(root)) return root;
  const taken = (id: unknown): boolean => typeof id === 'string' && (now.topics.has(id) || now.items.has(id) || now.pages.has(id));
  const top: Obj = { ...root };
  const stack: Obj[] = [top];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (topic === undefined) break;
    const children = own(topic, 'children');
    if (!Array.isArray(children)) continue;
    const next = children.filter((child) => !isObject(child) || !taken(own(child, 'id'))).map((child) => (isObject(child) ? { ...child } : child));
    if (next.length === 0) delete topic.children;
    else Object.defineProperty(topic, 'children', { value: next, enumerable: true, writable: true, configurable: true });
    for (const child of next) if (isObject(child)) stack.push(child);
  }
  return top;
};

/** An item from `mine` ready to add back: a mind map loses the topics that are on the board now. */
const itemBack = (item: BoardItem, now: ReturnType<typeof indexBoard>): JsonObject =>
  (item.type === 'mindmap' && isObject(own(item, 'root')) ? { ...item, root: pruneTaken(own(item, 'root'), now) } : item) as JsonObject;

/** Ops that re-add a board page from `mine` with its items (those not on the board now). */
const putPageBack = (pageId: string, mine: ReturnType<typeof indexBoard>, now: ReturnType<typeof indexBoard>): BoardOp[] => {
  const entry = mine.pages.get(pageId);
  if (entry === undefined) return [];
  const { page } = entry;
  const parent = own(page, 'parent');
  const ops: BoardOp[] = [];
  if (!now.pages.has(pageId)) {
    ops.push({ op: 'page-add', page: { id: pageId, title: page.title, parent: typeof parent === 'string' && now.pages.has(parent) ? parent : null }, index: now.pages.size });
    const rest = Object.fromEntries(Object.entries(page).filter(([key]) => !['id', 'title', 'parent', 'items'].includes(key))) as BoardProps;
    if (Object.keys(rest).length > 0) ops.push({ op: 'page-set', id: pageId, props: rest });
  }
  for (const item of page.items) if (!now.items.has(item.id)) ops.push({ op: 'add', page: pageId, item: itemBack(item, now) });
  return ops;
};

/** Ops that put the user's item back: onto its page when that page is there, else with its page re-added. */
const putItemBack = (id: string, mine: ReturnType<typeof indexBoard>, now: ReturnType<typeof indexBoard>): BoardOp[] => {
  const entry = mine.items.get(id);
  if (entry === undefined) return [];
  if (now.pages.has(entry.page)) return [{ op: 'add', page: entry.page, item: itemBack(entry.item, now) }];
  return putPageBack(entry.page, mine, now).filter((op) => op.op !== 'add' || op.item.id === id);
};

/**
 * Ops that put a user's topic back: the highest missing ancestor on its path in `mine`, under the nearest one present.
 * Branches of it that are on the board elsewhere stay there, unless the user is the one who moved them in (their parent in
 * `mine` is not the one they had in `base`): those are moved in again, so Use mine gives the user's version whole.
 */
const putTopicBack = (map: string, id: string, mine: ReturnType<typeof indexBoard>, now: ReturnType<typeof indexBoard>, base: ReturnType<typeof indexBoard>): BoardOp[] => {
  if (!now.items.has(map)) return putItemBack(map, mine, now);
  let at: string | null = id;
  let missing: string | null = null;
  while (at !== null && !now.topics.has(at)) {
    missing = at;
    at = mine.topics.get(at)?.parent ?? null;
  }
  if (missing === null || at === null) return [];
  const entry = mine.topics.get(missing);
  if (entry === undefined) return [];
  const ops: BoardOp[] = [{ op: 'topic-add', map, parent: at, index: entry.index, topic: pruneTaken(entry.topic, now) as JsonObject }];
  const stack: Obj[] = [entry.topic as Obj];
  while (stack.length > 0) {
    const topic = stack.pop();
    const parentId = topic === undefined ? undefined : own(topic, 'id');
    const children = topic === undefined ? undefined : own(topic, 'children');
    if (typeof parentId !== 'string' || !Array.isArray(children)) continue;
    children.forEach((child, index) => {
      if (!isObject(child) || typeof child.id !== 'string') return;
      if (!now.topics.has(child.id)) stack.push(child);
      else if (base.topics.get(child.id)?.parent !== parentId) ops.push({ op: 'topic-move', map, id: child.id, parent: parentId, index });
    });
  }
  return ops;
};

const finishClashes = (drafts: readonly Draft[], board: BoardFile, mineBoard: BoardFile, renames: ReadonlyMap<string, string>, baseBoard: BoardFile): BoardClash[] => {
  const now = indexBoard(board);
  const base0 = indexBoard(baseBoard);
  const mine = indexBoard(mineBoard);
  const back = new Map<string, string>();
  for (const [from, to] of renames) back.set(to, from);
  const mineId = (id: string): string => back.get(id) ?? id;
  const groups = new Map<string, Draft[]>();
  for (const draft of drafts) {
    const key = `${draft.kind}|${draft.entity}`;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [draft]);
    else list.push(draft);
  }
  const out: BoardClash[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    if (first === undefined) continue;
    const { kind, entity, id } = first;
    const isTopic = entity.startsWith('topic:');
    const isPage = entity.startsWith('page:');
    const isBoard = entity === 'board';
    const map = first.map ?? (isTopic ? entity.slice('topic:'.length, entity.indexOf('/')) : undefined);
    const pageOf = (): string | null => {
      if (isBoard) return null;
      if (isPage) return id;
      const itemId = isTopic ? (map ?? '') : id;
      return now.items.get(itemId)?.page ?? mine.items.get(mineId(itemId))?.page ?? null;
    };
    const mineValue = (): Obj | null => {
      if (isBoard) return mineBoard as unknown as Obj;
      if (isPage) return mine.pages.get(mineId(id))?.page ?? null;
      if (isTopic) return mine.topics.get(mineId(id))?.topic ?? null;
      return mine.items.get(mineId(id))?.item ?? null;
    };
    const nowValue = (): Obj | null => {
      if (isBoard) return board as unknown as Obj;
      if (isPage) return now.pages.get(id)?.page ?? null;
      if (isTopic) return now.topics.get(id)?.topic ?? null;
      return now.items.get(id)?.item ?? null;
    };
    const base: BoardClash = { kind, entity, id, page: pageOf(), keys: [], ours: {}, theirs: {}, useMine: [] };
    const ours = mineValue();
    const theirs = nowValue();
    switch (kind) {
      case 'changed': {
        if (ours === null || theirs === null) continue;
        const keys = [...new Set(list.flatMap((draft) => draft.keys))].filter((key) => !jsonEqual(valueOf(ours, key), valueOf(theirs, key)));
        if (keys.length === 0) continue;
        const props = Object.fromEntries(keys.map((key) => [key, valueOf(ours, key)])) as BoardProps;
        base.keys = keys;
        base.ours = props;
        base.theirs = Object.fromEntries(keys.map((key) => [key, valueOf(theirs, key)]));
        if (isBoard) base.useMine = [{ op: 'board-set', props }];
        else if (isPage) base.useMine = [{ op: 'page-set', id, props }];
        else if (isTopic) base.useMine = [{ op: 'topic-set', map: map ?? '', id, props }];
        else base.useMine = [{ op: 'set', id, props }];
        break;
      }
      case 'removed': {
        // The user removed it later anyway: nothing of theirs was lost.
        if (ours === null || theirs !== null) continue;
        if (isPage) base.useMine = putPageBack(mineId(id), mine, now);
        else if (isTopic) base.useMine = putTopicBack(map ?? '', mineId(id), mine, now, base0);
        else base.useMine = putItemBack(mineId(id), mine, now);
        base.keys = [...new Set(list.flatMap((draft) => draft.keys))];
        base.ours = Object.fromEntries(base.keys.map((key) => [key, valueOf(ours, key)]));
        if (base.useMine.length === 0) continue;
        break;
      }
      case 'kept': {
        // The user put it back themselves: no clash.
        if (ours !== null || theirs === null) continue;
        if (isPage) base.useMine = [{ op: 'page-remove', id }];
        else if (isTopic) base.useMine = [{ op: 'topic-remove', map: map ?? '', id }];
        else base.useMine = [{ op: 'remove', id }];
        break;
      }
      case 'page-removed': {
        if (ours === null) {
          // The user moved it onto that page and then removed the page: they meant it gone, but it is still here.
          if (theirs === null || isTopic || isPage) continue;
          base.kind = 'kept';
          base.useMine = [{ op: 'remove', id }];
          break;
        }
        const target = mine.items.get(mineId(id))?.page;
        if (target === undefined) continue;
        const pageOps = putPageBack(target, mine, now).filter((op) => op.op !== 'add' || op.item.id === mineId(id));
        const item = mine.items.get(mineId(id))?.item;
        const exists = now.items.has(id);
        base.page = target;
        base.useMine = exists ? [...pageOps.filter((op) => op.op !== 'add'), { op: 'move-to-page', id, page: target }] : pageOps.length > 0 ? pageOps : item === undefined ? [] : [{ op: 'add', page: target, item: item as JsonObject }];
        if (base.useMine.length === 0) continue;
        break;
      }
      case 'cells':
      case 'failed': {
        // The user removed it later anyway: nothing to give back.
        if (ours === null) continue;
        base.useMine = list.flatMap((draft) => (draft.op === undefined ? [] : [draft.op]));
        if (base.useMine.length === 0) continue;
        break;
      }
    }
    out.push(base);
  }
  return out;
};

/** Every op of the clashes' Use mine, in clash order: one transaction for "Use mine on all". */
export const useMineOps = (clashes: readonly BoardClash[]): BoardOp[] => clashes.flatMap((clash) => clash.useMine);
