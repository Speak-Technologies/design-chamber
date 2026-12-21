// Mind map edits the shared gesture builders (`shared/board/mindmap/tree.ts`) leave to the editor: a new map from the
// Mind map tool, a pasted outline added under a topic, a copy of a map with fresh topic ids (ids are unique across the
// whole board), and a map's own settings. Each answers the operations of one transaction (one undo step) or a sentence
// saying why it can't be done. Pure.

import { BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX } from '../../../../shared/limits.ts';
import { fromOutline } from '../../../../shared/board/mindmap/outline.ts';
import { addChild, flattenTopics, setTopicText, TOPIC_DEPTH_SENTENCE, TOPIC_LIMIT_SENTENCE, type MapRef, type TopicEdit } from '../../../../shared/board/mindmap/tree.ts';
import { findTopic, freeId } from '../../../../shared/board/ops.ts';
import type { BoardId, BoardItem, BoardMapLayout, BoardOp, RichText, Topic } from '../../../../shared/board/schema.ts';
import type { JsonObject, JsonValue } from '../../../../shared/types.ts';
import { layoutMap } from '../../../../shared/board/mindmap/layout.ts';
import type { Point } from '../geometry.ts';
import { mapSettings } from './geometry.ts';
import { branchColour } from './scene.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every topic id under (and including) `root`, without recursion. */
export const topicIdsOf = (root: unknown): string[] => {
  const out: string[] = [];
  const stack: unknown[] = [root];
  let guard = 0;
  while (stack.length > 0 && guard < BOARD_MAP_TOPICS_MAX * 4) {
    guard += 1;
    const topic = stack.pop();
    if (!isRecord(topic)) continue;
    if (typeof topic.id === 'string') out.push(topic.id);
    if (Array.isArray(topic.children)) for (const child of topic.children) stack.push(child);
  }
  return out;
};

/** Ids of every topic of every mind map on a page. */
export const pageTopicIds = (items: readonly BoardItem[]): Set<string> => {
  const out = new Set<string>();
  for (const item of items) if (item.type === 'mindmap') for (const id of topicIdsOf(item.root)) out.add(id);
  return out;
};

/** A new mind map: one central topic, at `at` (its top left corner). */
export const newMapOps = (input: { page: BoardId; id: BoardId; rootId: BoardId; at: Point; text: RichText; layout?: BoardMapLayout }): BoardOp[] => {
  const item: JsonObject = {
    id: input.id,
    type: 'mindmap',
    x: Math.round(input.at.x),
    y: Math.round(input.at.y),
    ...(input.layout === undefined || input.layout === 'right' ? {} : { layout: input.layout }),
    // Safe: rich text is plain JSON.
    root: { id: input.rootId, text: input.text as JsonValue },
  };
  return [{ op: 'add', page: input.page, item }];
};

/** A deep copy of a topic tree with every id replaced by a fresh one `taken` does not know (for a duplicated map). */
export const remintTopics = (root: unknown, taken: (id: string) => boolean): unknown => {
  if (!isRecord(root)) return root;
  const fresh = new Set<string>();
  const mint = (): string => {
    const id = freeId('t_1', (candidate) => taken(candidate) || fresh.has(candidate));
    fresh.add(id);
    return id;
  };
  // Copied top-down: each copy is made before its children are visited.
  const copy: Record<string, unknown> = { ...root, id: mint() };
  const stack: Array<{ from: Record<string, unknown>; to: Record<string, unknown> }> = [{ from: root, to: copy }];
  let guard = 0;
  while (stack.length > 0 && guard < BOARD_MAP_TOPICS_MAX * 4) {
    guard += 1;
    const frame = stack.pop();
    if (frame === undefined) break;
    if (!Array.isArray(frame.from.children)) continue;
    const kids: unknown[] = [];
    for (const child of frame.from.children) {
      if (!isRecord(child)) continue;
      const next: Record<string, unknown> = { ...child, id: mint() };
      kids.push(next);
      stack.push({ from: child, to: next });
    }
    frame.to.children = kids;
  }
  return copy;
};

/**
 * Copies of maps (a duplicate, a paste) take fresh topic ids: topic ids are unique across the board. Every `add` of a
 * `mindmap` in `ops` gets its topics re-minted; no two copies share an id.
 */
export const remintMapCopies = (ops: readonly BoardOp[], taken: (id: string) => boolean): BoardOp[] => {
  const minted = new Set<string>();
  return ops.map((op) => {
    if (op.op !== 'add' || op.item.type !== 'mindmap') return op;
    const root = remintTopics(op.item.root, (id) => taken(id) || minted.has(id));
    for (const id of topicIdsOf(root)) minted.add(id);
    // Safe: the re-minted tree is the copied JSON with new ids.
    return { ...op, item: { ...op.item, root: root as JsonValue } };
  });
};

const heightOf = (topic: Topic): number => {
  let deepest = 0;
  for (const flat of flattenTopics(topic).list) deepest = Math.max(deepest, flat.depth);
  return deepest;
};

export type PasteResult = { edit: TopicEdit; problems: string[]; added: number };

/**
 * A pasted outline added under `parent`: an outline with one top line (or a `# Title`) is one new branch, one with
 * several top lines adds each as a branch. Problems the outline had (too deep, too many) come back as sentences.
 */
export const pasteOutline = (map: MapRef, parent: BoardId, text: string, taken: (id: string) => boolean): PasteResult => {
  const tree = flattenTopics(map.root);
  const at = tree.byId.get(parent);
  if (at === undefined) return { edit: { ok: false, message: "That topic isn’t in this mind map any more." }, problems: [], added: 0 };
  const room = BOARD_MAP_TOPICS_MAX - tree.list.length;
  if (room <= 0) return { edit: { ok: false, message: TOPIC_LIMIT_SENTENCE }, problems: [], added: 0 };
  const used = (id: string): boolean => taken(id) || tree.byId.has(id);
  // An empty central topic marks the one the outline made for several top lines: its branches are what is added.
  let read = fromOutline(text, { rootText: '', taken: used, maxTopics: room + 1 });
  if (read.root === null) return { edit: { ok: false, message: read.problems[0] ?? 'The outline has no lines to turn into topics.' }, problems: [], added: 0 };
  let made = read.root.text === '' ? (read.root.children ?? []) : [read.root];
  if (read.root.text !== '' && read.topics > room) {
    read = fromOutline(text, { rootText: '', taken: used, maxTopics: room });
    made = read.root === null ? [] : [read.root];
  }
  if (made.length === 0) return { edit: { ok: false, message: 'The outline has no lines to turn into topics.' }, problems: read.problems, added: 0 };
  const first = made[0] as Topic;
  // The builder checks the topic, the room and the depth of the place, and opens a collapsed parent.
  const base = addChild(map, parent, first.id, first.text);
  if (!base.ok) return { edit: base, problems: read.problems, added: 0 };
  const deepest = Math.max(...made.map(heightOf));
  if (at.depth + deepest > BOARD_MAP_DEPTH_MAX) return { edit: { ok: false, message: TOPIC_DEPTH_SENTENCE }, problems: read.problems, added: 0 };
  const ops: BoardOp[] = base.ops.filter((op) => op.op !== 'topic-add');
  made.forEach((branch, n) => {
    // Safe: a topic tree from `fromOutline` is plain JSON (ids and strings).
    ops.push({ op: 'topic-add', map: map.id, parent, index: at.childIds.length + n, topic: branch as unknown as JsonObject });
  });
  const added = made.reduce((sum, branch) => sum + flattenTopics(branch).list.length, 0);
  return { edit: { ok: true, ops, select: first.id }, problems: read.problems, added };
};

/** A map setting (layout, free layout, line style, topic shape): one `set` on the map item, or nothing when unchanged. */
export const mapSettingOps = (item: BoardItem, props: { layout?: BoardMapLayout; free?: boolean; branchStyle?: 'curved' | 'elbow'; topicShape?: string }): BoardOp[] => {
  const next: Record<string, JsonValue | null> = {};
  if (props.layout !== undefined && (item.layout ?? 'right') !== props.layout) next.layout = props.layout === 'right' ? null : props.layout;
  if (props.free !== undefined && (item.free === true) !== props.free) next.free = props.free ? true : null;
  if (props.branchStyle !== undefined && (item.branchStyle === 'elbow' ? 'elbow' : 'curved') !== props.branchStyle) next.branchStyle = props.branchStyle === 'curved' ? null : 'elbow';
  if (props.topicShape !== undefined && (typeof item.topicShape === 'string' ? item.topicShape : 'rounded') !== props.topicShape) next.topicShape = props.topicShape === 'rounded' ? null : props.topicShape;
  return Object.keys(next).length === 0 ? [] : [{ op: 'set', id: item.id, props: next }];
};

/** A copy of a topic tree with every branch open (what "Convert to stickies" lays out). */
const openTree = (root: unknown): unknown => {
  if (!isRecord(root)) return root;
  const copy: Record<string, unknown> = { ...root };
  delete copy.collapsed;
  const stack: Array<Record<string, unknown>> = [copy];
  let guard = 0;
  while (stack.length > 0 && guard < BOARD_MAP_TOPICS_MAX * 4) {
    guard += 1;
    const topic = stack.pop();
    if (topic === undefined || !Array.isArray(topic.children)) continue;
    topic.children = topic.children.map((child: unknown) => {
      if (!isRecord(child)) return child;
      const next: Record<string, unknown> = { ...child };
      delete next.collapsed;
      stack.push(next);
      return next;
    });
  }
  return copy;
};

/** The side of a sticky made from a topic. */
export const CONVERT_STICKY = 160;

export type ConvertResult = { ops: BoardOp[]; ids: string[] };

/**
 * "Convert to stickies": one sticky per topic, every branch open, laid out as the map is (the tidy layout with sticky
 * sized topics, so none overlap), each in its branch's colour; each first-level branch's stickies in one group. The map
 * goes in the same transaction.
 */
export const convertToStickies = (item: BoardItem, page: BoardId, taken: (id: string) => boolean): ConvertResult => {
  const settings = mapSettings(item);
  const layout = layoutMap(openTree(item.root), { layout: settings.layout, measure: () => ({ w: CONVERT_STICKY, h: CONVERT_STICKY }) });
  const tree = flattenTopics(item.root);
  const ox = typeof item.x === 'number' && Number.isFinite(item.x) ? item.x : 0;
  const oy = typeof item.y === 'number' && Number.isFinite(item.y) ? item.y : 0;
  const fresh = new Set<string>();
  const mint = (base: string): string => {
    const id = freeId(base, (candidate) => taken(candidate) || fresh.has(candidate) || tree.byId.has(candidate));
    fresh.add(id);
    return id;
  };
  const container = typeof item.in === 'string' ? item.in : null;
  const groups = new Map<number, string>();
  const ops: BoardOp[] = [];
  for (const box of layout.boxes) {
    if (box.branch < 0 || groups.has(box.branch)) continue;
    const id = mint('group');
    groups.set(box.branch, id);
    ops.push({ op: 'add', page, item: { id, type: 'group', ...(container === null ? {} : { in: container }) } });
  }
  const ids: string[] = [];
  for (const box of layout.boxes) {
    const topic = tree.byId.get(box.id)?.topic;
    if (topic === undefined) continue;
    const id = mint('sticky');
    ids.push(id);
    const colour = branchColour(box);
    const group = groups.get(box.branch);
    const into = group ?? container;
    const sticky: JsonObject = {
      id,
      type: 'sticky',
      x: Math.round(ox + box.x),
      y: Math.round(oy + box.y),
      w: CONVERT_STICKY,
      h: CONVERT_STICKY,
      // Safe: topic text is rich text, plain JSON.
      text: (topic.text ?? '') as JsonValue,
      ...(colour === undefined ? {} : { color: colour }),
      ...(into === null ? {} : { in: into }),
    };
    ops.push({ op: 'add', page, item: sticky });
  }
  ops.push({ op: 'remove', id: item.id });
  return { ops, ids };
};

/**
 * What was typed in topic `id`, written into `map` as the map was when the agent removed it (Put it back lands the map
 * with these ops). The agent may have removed the topic in an earlier write: then the topic comes back under its old
 * parent with the words, or under the main topic when the parent is gone too. Not a map, or no room: nothing.
 */
export const keptTopicOps = (map: BoardItem, id: BoardId, value: RichText, parent: BoardId): BoardOp[] => {
  if (map.type !== 'mindmap') return [];
  const ref: MapRef = { id: map.id, root: map.root };
  const set = setTopicText(ref, id, value);
  if (set.ok) return set.ops;
  const root = map.root as { id?: unknown } | null | undefined;
  const under = parent !== '' && findTopic(map.root, parent) !== null ? parent : typeof root?.id === 'string' ? root.id : null;
  if (under === null) return [];
  const added = addChild(ref, under, id, value);
  return added.ok ? added.ops : [];
};
