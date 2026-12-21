// The mind-map tree (documentation/specs/phase-4-whiteboard-technical.md AD-16): a parent and child index over one
// map's `Topic` tree, and the edits the keys and drags make, as ops. Pure, iterative (no recursion over agent depth),
// no DOM and no Node, so the UI, the guest, the service and `dc` read a map the same way.
//
// Two halves:
// - Reading. `flattenTopics` walks a tree once in preorder and answers each topic's parent, index, depth and subtree
//   size, with the caps (`BOARD_MAP_TOPICS_MAX` topics, `BOARD_MAP_DEPTH_MAX` levels) applied while walking. It is
//   safe on a hostile tree: a topic that is its own ancestor, an object reached twice, a repeated id, a topic past a
//   cap and a node that is not a topic are left out and listed as a problem with a plain sentence. `cleanTopics`
//   returns the tree without them.
// - Editing. `addChild`, `addSibling`, `indentTopic`, `outdentTopic`, `moveTopic`, `reorderTopic`, `deleteTopic`,
//   `setCollapsed`, `collapseTo`, `setTopicText`, `setTopicStyle` and `detachTopic` answer the ops one gesture makes (one
//   transaction) and the topic to select afterwards, or a sentence saying why the gesture is refused. They check the
//   rules `ops.ts` also checks (the caps, no move into itself), so the UI gets the sentence instead of a skipped op.
//
// Depth counts the root as 1, as `findTopic` does.

import { BOARD_ID_PATTERN, BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX, BOARD_TEXT_MAX } from '../../limits.ts';
import type { JsonObject } from '../../types.ts';
import { freeId, withProps } from '../ops.ts';
import { isObject, own } from '../parse.ts';
import type { BoardColor, BoardId, BoardOp, RichText, Topic } from '../schema.ts';

type Obj = Record<string, unknown>;

// ---- reading ----

export type TreeProblemKind = 'not-a-topic' | 'bad-id' | 'duplicate-id' | 'cycle' | 'shared' | 'too-many' | 'too-deep';

export type TreeProblem = {
  kind: TreeProblemKind;
  /** The topic's id when it has a usable one. */
  id: string;
  /** A plain sentence for a notice or a check. */
  message: string;
};

export type FlatTopic = {
  id: BoardId;
  topic: Topic;
  /** The parent topic's id, null for the root. */
  parent: BoardId | null;
  /** Place among the parent's counted children. */
  index: number;
  /** The root is 1. */
  depth: number;
  /** Ids of the counted children, in order. */
  childIds: BoardId[];
  /** Topics in this subtree, itself included (collapsed branches count). */
  size: number;
  /** Levels in this subtree below and including this topic (a leaf is 1). */
  height: number;
};

export type FlatTree = {
  /** Preorder: a topic comes before its children, siblings in order. */
  list: FlatTopic[];
  byId: Map<BoardId, FlatTopic>;
  problems: TreeProblem[];
  /** True when something was left out for a cap. */
  truncated: boolean;
};

export type FlattenOptions = { maxTopics?: number; maxDepth?: number };

const idOf = (topic: Obj): string | null => {
  const id = own(topic, 'id');
  return typeof id === 'string' && BOARD_ID_PATTERN.test(id) ? id : null;
};

const shown = (id: string): string => (id.length > 40 ? `${id.slice(0, 40)}...` : id);

/**
 * Walks `root` once and indexes it. Never throws and never recurses. Left out, each with a problem: a value that is not
 * an object, a topic with no usable id, an id seen before, an object that is its own ancestor or was reached twice,
 * topics past `maxTopics` (default 500) and topics deeper than `maxDepth` (default 32). A topic left out takes its whole
 * branch with it.
 */
export const flattenTopics = (root: unknown, options: FlattenOptions = {}): FlatTree => {
  const maxTopics = options.maxTopics ?? BOARD_MAP_TOPICS_MAX;
  const maxDepth = options.maxDepth ?? BOARD_MAP_DEPTH_MAX;
  const tree: FlatTree = { list: [], byId: new Map(), problems: [], truncated: false };
  const problem = (kind: TreeProblemKind, id: string, message: string): void => {
    if (tree.problems.length < 50) tree.problems.push({ kind, id, message });
  };
  if (!isObject(root)) {
    problem('not-a-topic', '', "The mind map's first topic is missing.");
    return tree;
  }
  const onPath = new Set<Obj>();
  const seen = new Set<Obj>();
  type Frame = { enter: true; topic: unknown; parent: FlatTopic | null; depth: number } | { enter: false; topic: Obj; flat: FlatTopic };
  const stack: Frame[] = [{ enter: true, topic: root, parent: null, depth: 1 }];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) break;
    if (!frame.enter) {
      onPath.delete(frame.topic);
      // The subtree is complete: fold its size and height into the parent's (the parent is a frame still waiting).
      const { flat } = frame;
      const parent = flat.parent === null ? undefined : tree.byId.get(flat.parent);
      if (parent !== undefined) {
        parent.size += flat.size;
        parent.height = Math.max(parent.height, flat.height + 1);
      }
      continue;
    }
    const { topic, parent, depth } = frame;
    if (!isObject(topic)) {
      problem('not-a-topic', '', 'A topic in this mind map is not a topic.');
      continue;
    }
    if (onPath.has(topic)) {
      problem('cycle', idOf(topic) ?? '', `A topic is inside itself, so "${shown(idOf(topic) ?? '')}" was left out.`);
      continue;
    }
    if (seen.has(topic)) {
      problem('shared', idOf(topic) ?? '', `A topic appears twice, so its second copy "${shown(idOf(topic) ?? '')}" was left out.`);
      continue;
    }
    const id = idOf(topic);
    if (id === null) {
      problem('bad-id', '', 'A topic has no usable id, so it was left out.');
      continue;
    }
    if (tree.byId.has(id)) {
      problem('duplicate-id', id, `Two topics are called "${shown(id)}", so the second was left out.`);
      continue;
    }
    if (depth > maxDepth) {
      tree.truncated = true;
      problem('too-deep', id, `This mind map can't go deeper than ${maxDepth} levels, so "${shown(id)}" was left out.`);
      continue;
    }
    if (tree.list.length >= maxTopics) {
      tree.truncated = true;
      problem('too-many', id, `This mind map has ${maxTopics} topics, the most it can hold, so "${shown(id)}" was left out.`);
      continue;
    }
    seen.add(topic);
    const flat: FlatTopic = { id, topic: topic as Topic, parent: parent === null ? null : parent.id, index: 0, depth, childIds: [], size: 1, height: 1 };
    if (parent !== null) {
      flat.index = parent.childIds.length;
      parent.childIds.push(id);
    }
    tree.list.push(flat);
    tree.byId.set(id, flat);
    onPath.add(topic);
    stack.push({ enter: false, topic, flat });
    const children = own(topic, 'children');
    if (Array.isArray(children)) for (let n = children.length - 1; n >= 0; n -= 1) stack.push({ enter: true, topic: children[n], parent: flat, depth: depth + 1 });
  }
  return tree;
};

/**
 * The tree with what `flattenTopics` leaves out taken out (same object when nothing was). Topics keep their keys and
 * order; a branch that loses all its children loses the `children` key.
 */
export const cleanTopics = (root: unknown, options: FlattenOptions = {}): { root: Topic | null; problems: TreeProblem[]; changed: boolean } => {
  const tree = flattenTopics(root, options);
  const first = tree.list[0];
  if (first === undefined) return { root: null, problems: tree.problems, changed: true };
  if (tree.problems.length === 0) return { root: first.topic, problems: [], changed: false };
  // Rebuild from the end so every child is built before its parent.
  const built = new Map<string, Topic>();
  for (let n = tree.list.length - 1; n >= 0; n -= 1) {
    const flat = tree.list[n];
    if (flat === undefined) continue;
    const children = flat.childIds.map((id) => built.get(id)).filter((child): child is Topic => child !== undefined);
    built.set(flat.id, withProps(flat.topic as Obj, { children: children.length === 0 ? null : children }) as Topic);
  }
  return { root: built.get(first.id) ?? null, problems: tree.problems, changed: true };
};

/** The topic ids at and under `id`, preorder. Empty when `id` is not in the tree. */
export const subtreeIds = (tree: FlatTree, id: BoardId): BoardId[] => {
  const out: BoardId[] = [];
  const stack: BoardId[] = [id];
  while (stack.length > 0) {
    const at = stack.pop();
    const flat = at === undefined ? undefined : tree.byId.get(at);
    if (flat === undefined) continue;
    out.push(flat.id);
    for (let n = flat.childIds.length - 1; n >= 0; n -= 1) stack.push(flat.childIds[n] as string);
  }
  return out;
};

/** True when `ancestor` is `id` or above it. */
export const isAncestor = (tree: FlatTree, ancestor: BoardId, id: BoardId): boolean => {
  let at: BoardId | null = id;
  for (let guard = 0; at !== null && guard <= BOARD_MAP_DEPTH_MAX + 1; guard += 1) {
    if (at === ancestor) return true;
    at = tree.byId.get(at)?.parent ?? null;
  }
  return false;
};

/** The ids from the root down to `id`. */
export const pathTo = (tree: FlatTree, id: BoardId): BoardId[] => {
  const path: BoardId[] = [];
  let at: BoardId | null = id;
  for (let guard = 0; at !== null && guard <= BOARD_MAP_DEPTH_MAX + 1; guard += 1) {
    const flat = tree.byId.get(at);
    if (flat === undefined) return [];
    path.push(at);
    at = flat.parent;
  }
  return path.reverse();
};

export type TopicNeighbours = {
  parent: BoardId | null;
  firstChild: BoardId | null;
  previous: BoardId | null;
  next: BoardId | null;
};

/** Where the arrow keys go: left to the parent, right to the first child, up and down among siblings. */
export const neighboursOf = (tree: FlatTree, id: BoardId): TopicNeighbours => {
  const flat = tree.byId.get(id);
  if (flat === undefined) return { parent: null, firstChild: null, previous: null, next: null };
  const siblings = flat.parent === null ? [] : (tree.byId.get(flat.parent)?.childIds ?? []);
  const collapsed = flat.topic.collapsed === true;
  return {
    parent: flat.parent,
    firstChild: collapsed ? null : (flat.childIds[0] ?? null),
    previous: siblings[flat.index - 1] ?? null,
    next: siblings[flat.index + 1] ?? null,
  };
};

/**
 * The topics a layout draws, in preorder: everything except the branches under a collapsed topic. Each carries the
 * number of topics hidden under it (0 unless it is collapsed).
 */
export const visibleTopics = (tree: FlatTree): { flat: FlatTopic; hidden: number }[] => {
  const out: { flat: FlatTopic; hidden: number }[] = [];
  const first = tree.list[0];
  if (first === undefined) return out;
  const stack: FlatTopic[] = [first];
  while (stack.length > 0) {
    const flat = stack.pop();
    if (flat === undefined) break;
    const folded = flat.topic.collapsed === true && flat.childIds.length > 0;
    out.push({ flat, hidden: folded ? flat.size - 1 : 0 });
    if (folded) continue;
    for (let n = flat.childIds.length - 1; n >= 0; n -= 1) {
      const child = tree.byId.get(flat.childIds[n] as string);
      if (child !== undefined) stack.push(child);
    }
  }
  return out;
};

// ---- editing ----

export const TOPIC_LIMIT_SENTENCE = `This mind map has ${BOARD_MAP_TOPICS_MAX} topics, the most it can hold.`;
export const TOPIC_DEPTH_SENTENCE = `This mind map can't go deeper than ${BOARD_MAP_DEPTH_MAX} levels.`;

/** What a gesture answers: the ops to send as one transaction and the topic to select, or why it can't be done. */
export type TopicEdit = { ok: true; ops: BoardOp[]; select: BoardId | null } | { ok: false; message: string };

const refuse = (message: string): TopicEdit => ({ ok: false, message });
const done = (ops: BoardOp[], select: BoardId | null): TopicEdit => ({ ok: true, ops, select });

/** The map a gesture works on: its id, its root, and how many more items and topics the board has room for. */
export type MapRef = { id: BoardId; root: unknown; boardRoom?: number };

const BOARD_FULL = 'This board is full: it holds up to 3,000 items and topics.';

const newTopic = (id: BoardId, text: RichText): JsonObject => ({ id, text: text as JsonObject | string });

/** A topic id for a new topic: `base`, then `base_2`, ... the first `taken` does not know. */
export const newTopicId = (taken: (id: string) => boolean, base = 't'): BoardId => freeId(base, taken);

const roomFor = (map: MapRef, tree: FlatTree, adding: number): TopicEdit | null => {
  if (tree.list.length + adding > BOARD_MAP_TOPICS_MAX) return refuse(TOPIC_LIMIT_SENTENCE);
  if (map.boardRoom !== undefined && map.boardRoom < adding) return refuse(BOARD_FULL);
  return null;
};

const flatOf = (map: MapRef): { tree: FlatTree; first: FlatTopic } | null => {
  const tree = flattenTopics(map.root);
  const first = tree.list[0];
  return first === undefined ? null : { tree, first };
};

const MISSING = "That topic isn't in this mind map any more.";

/** Tab: a new last child under `parent`. Refused at the topic or depth cap. */
export const addChild = (map: MapRef, parent: BoardId, id: BoardId, text: RichText = ''): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(parent);
  if (flat === null || at === undefined) return refuse(MISSING);
  const full = roomFor(map, flat.tree, 1);
  if (full !== null) return full;
  if (at.depth + 1 > BOARD_MAP_DEPTH_MAX) return refuse(TOPIC_DEPTH_SENTENCE);
  const ops: BoardOp[] = [];
  // Adding under a collapsed topic opens it, so the new topic is seen.
  if (at.topic.collapsed === true) ops.push({ op: 'topic-set', map: map.id, id: parent, props: { collapsed: null } });
  ops.push({ op: 'topic-add', map: map.id, parent, index: at.childIds.length, topic: newTopic(id, text) });
  return done(ops, id);
};

/** Enter (below) and Shift+Enter (above): a sibling next to `id`. On the root it adds a child instead. */
export const addSibling = (map: MapRef, id: BoardId, newId: BoardId, where: 'after' | 'before' = 'after', text: RichText = ''): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  if (flat === null || at === undefined) return refuse(MISSING);
  if (at.parent === null) return addChild(map, id, newId, text);
  const full = roomFor(map, flat.tree, 1);
  if (full !== null) return full;
  return done([{ op: 'topic-add', map: map.id, parent: at.parent, index: where === 'after' ? at.index + 1 : at.index, topic: newTopic(newId, text) }], newId);
};

/** Moves `id` under `parent` at `index` (the end when left out): a drop on another topic, and the base of indent. */
export const moveTopic = (map: MapRef, id: BoardId, parent: BoardId, index?: number): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  const target = flat?.tree.byId.get(parent);
  if (flat === null || at === undefined || target === undefined) return refuse(MISSING);
  if (at.parent === null) return refuse("The central topic can't be moved under another topic.");
  if (isAncestor(flat.tree, id, parent)) return refuse("A topic can't go inside itself.");
  if (target.depth + at.height > BOARD_MAP_DEPTH_MAX) return refuse(TOPIC_DEPTH_SENTENCE);
  const siblings = target.childIds.filter((child) => child !== id);
  const place = index === undefined || !Number.isFinite(index) ? siblings.length : Math.max(0, Math.min(siblings.length, Math.trunc(index)));
  if (at.parent === parent && place === at.index) return done([], id);
  const ops: BoardOp[] = [];
  if (target.topic.collapsed === true && at.parent !== parent) ops.push({ op: 'topic-set', map: map.id, id: parent, props: { collapsed: null } });
  ops.push({ op: 'topic-move', map: map.id, id, parent, index: place });
  return done(ops, id);
};

/** Indent: `id` becomes the last child of the sibling above it. */
export const indentTopic = (map: MapRef, id: BoardId): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  if (flat === null || at === undefined) return refuse(MISSING);
  if (at.parent === null) return refuse("The central topic can't be indented.");
  const above = flat.tree.byId.get(flat.tree.byId.get(at.parent)?.childIds[at.index - 1] ?? '');
  if (above === undefined) return refuse('There is no topic above this one to move it under.');
  return moveTopic(map, id, above.id);
};

/** Outdent: `id` becomes the next sibling of its parent. A first-level topic has no level above to go to. */
export const outdentTopic = (map: MapRef, id: BoardId): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  if (flat === null || at === undefined) return refuse(MISSING);
  const parent = at.parent === null ? undefined : flat.tree.byId.get(at.parent);
  if (parent === undefined) return refuse("The central topic can't be moved out.");
  if (parent.parent === null) return refuse('This topic is already on the first level.');
  return moveTopic(map, id, parent.parent, parent.index + 1);
};

/** Alt+arrow: `id` among its siblings, to a place or one step. */
export const reorderTopic = (map: MapRef, id: BoardId, to: number | 'up' | 'down' | 'first' | 'last'): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  if (flat === null || at === undefined) return refuse(MISSING);
  if (at.parent === null) return refuse("The central topic has no siblings to move among.");
  const count = flat.tree.byId.get(at.parent)?.childIds.length ?? 1;
  const place = to === 'up' ? at.index - 1 : to === 'down' ? at.index + 1 : to === 'first' ? 0 : to === 'last' ? count - 1 : to;
  if (place < 0 || place > count - 1) return done([], id);
  return moveTopic(map, id, at.parent, place);
};

/** Delete: the topic and its branch (the central topic stays). Selects the next sibling, else the previous, else the parent. */
export const deleteTopic = (map: MapRef, id: BoardId): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  if (flat === null || at === undefined) return refuse(MISSING);
  if (at.parent === null) return refuse("The central topic can't be deleted. Delete the whole mind map instead.");
  const near = neighboursOf(flat.tree, id);
  return done([{ op: 'topic-remove', map: map.id, id }], near.next ?? near.previous ?? at.parent);
};

/** Collapses or expands one branch. A topic with nothing under it has nothing to fold. */
export const setCollapsed = (map: MapRef, id: BoardId, collapsed: boolean): TopicEdit => {
  const flat = flatOf(map);
  const at = flat?.tree.byId.get(id);
  if (flat === null || at === undefined) return refuse(MISSING);
  if (at.childIds.length === 0 || (at.topic.collapsed === true) === collapsed) return done([], id);
  return done([{ op: 'topic-set', map: map.id, id, props: { collapsed: collapsed ? true : null } }], id);
};

/**
 * "Collapse all", "expand all" and "expand to level N" from the map's menu: `level` is how many levels stay open (1 is the
 * central topic alone, `'all'` opens everything, 0 closes every branch). One op per topic whose state changes.
 */
export const collapseTo = (map: MapRef, level: number | 'all'): TopicEdit => {
  const flat = flatOf(map);
  if (flat === null) return refuse(MISSING);
  const ops: BoardOp[] = [];
  for (const entry of flat.tree.list) {
    if (entry.childIds.length === 0) continue;
    const shut = level === 'all' ? false : entry.depth >= Math.max(1, Math.trunc(level));
    if ((entry.topic.collapsed === true) === shut) continue;
    ops.push({ op: 'topic-set', map: map.id, id: entry.id, props: { collapsed: shut ? true : null } });
  }
  return done(ops, null);
};

/** A text edit. Over `BOARD_TEXT_MAX` characters of plain text is refused with a sentence. */
export const setTopicText = (map: MapRef, id: BoardId, text: RichText): TopicEdit => {
  const flat = flatOf(map);
  if (flat === null || !flat.tree.byId.has(id)) return refuse(MISSING);
  if (typeof text === 'string' && text.length > BOARD_TEXT_MAX) return refuse(`A topic holds up to ${BOARD_TEXT_MAX.toLocaleString('en-US')} characters.`);
  return done([{ op: 'topic-set', map: map.id, id, props: { text: text as JsonObject | string } }], id);
};

/** Colour and shape of one topic; null clears a value back to what it inherits. */
export const setTopicStyle = (map: MapRef, id: BoardId, style: { color?: BoardColor | null; shape?: string | null }): TopicEdit => {
  const flat = flatOf(map);
  if (flat === null || !flat.tree.byId.has(id)) return refuse(MISSING);
  const props: Record<string, string | null> = {};
  if (style.color !== undefined) props.color = style.color;
  if (style.shape !== undefined) props.shape = style.shape;
  if (Object.keys(props).length === 0) return done([], id);
  return done([{ op: 'topic-set', map: map.id, id, props }], id);
};

/**
 * Drag a topic away from the map onto empty board: it leaves its map and becomes the central topic of a new `mindmap` item
 * on `page` at (x, y), with its branch, in one transaction. The map keeps its own layout settings; the new one starts
 * with the same `layout`.
 */
export const detachTopic = (map: MapRef & { layout?: string }, id: BoardId, page: BoardId, newMapId: BoardId, at: { x: number; y: number }): TopicEdit => {
  const flat = flatOf(map);
  const here = flat?.tree.byId.get(id);
  if (flat === null || here === undefined) return refuse(MISSING);
  if (here.parent === null) return refuse("The central topic can't be pulled out of its own mind map.");
  // The branch keeps its ids: the remove frees them in the same transaction, the add takes them again.
  const item: JsonObject = { id: newMapId, type: 'mindmap', x: at.x, y: at.y, ...(map.layout === undefined ? {} : { layout: map.layout }), root: here.topic as unknown as JsonObject };
  return done([{ op: 'topic-remove', map: map.id, id }, { op: 'add', page, item }], id);
};
