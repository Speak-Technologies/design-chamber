// Watch the agent build (documentation/specs/phase-5-watch.md, parts 2 and 3): one save of a board as steps. Sections
// first, then what is in them in reading order, then loose items, arrows last. Pure.
//
// What the order promises: an arrow comes after both of its ends, and nothing comes before the section or group that
// holds it. Only the page on show plays; an item the file hides is not drawn, so it has no step and is never held.

import type { BoardDiff } from '../board/diff.ts';
import { isObject, own } from '../board/parse.ts';
import { readingOrder } from '../board/picture-plan.ts';
import { defaultSize } from '../board/placement.ts';
import { placedPage, unseenMoves } from '../board/present.ts';
import type { BoardFile, BoardItem } from '../board/schema.ts';
import { visibleItems } from '../board/visible.ts';
import type { Rect } from '../types.ts';
import { numberSteps, shareSteps } from './pace.ts';
import { SAVE_STEPS_MAX, type WatchStep, type WatchWord } from './types.ts';

const WORDS: ReadonlyMap<string, WatchWord> = new Map<string, WatchWord>([
  ['section', 'section'],
  ['sticky', 'note'],
  ['text', 'text'],
  ['shape', 'shape'],
  ['connector', 'arrow'],
  ['image', 'picture'],
  ['mindmap', 'mind-map'],
]);
const wordOf = (type: string): WatchWord => WORDS.get(type) ?? 'item';

/** Holders walked up from an item: a loop of `in` ends here. */
const HOLDERS_MAX = 64;
/** Over this share of a page gone, and as much new, and the page was redrawn rather than changed. */
const REDRAWN_SHARE = 0.8;
/** The author mark alone is not a change anyone can see. */
const isSeen = (keys: readonly string[]): boolean => keys.some((key) => key !== 'by');

const num = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise);

type Draft = Omit<WatchStep, 'id'> & { /** Sections 0, in a section 1, loose 2, arrows 3. */ phase: number; home: string };

/** The steps from `before` to `after` for the board page `pageId`; `diff` is `diffBoards` of the two. */
export const boardSteps = (before: BoardFile, after: BoardFile, diff: BoardDiff, pageId: string): WatchStep[] => {
  const page = after.pages.find((one) => one.id === pageId);
  if (page === undefined) return [];
  const added = new Set(diff.items.added.filter((ref) => ref.page === pageId).map((ref) => ref.id));
  const still = unseenMoves(before, after, diff.items.changed);
  const changed = new Set(diff.items.changed.filter((ref) => ref.page === pageId && !still.has(ref.id) && (ref.fromPage !== null || isSeen(ref.keys))).map((ref) => ref.id));
  const removed = diff.items.removed.filter((ref) => ref.page === pageId);

  const had = before.pages.find((one) => one.id === pageId)?.items.length ?? 0;
  if (removed.length > had * REDRAWN_SHARE && added.size > had * REDRAWN_SHARE) return numberSteps([{ kind: 'note', hold: [], at: [], words: { key: 'page', name: null, count: 1 } }]);

  const drawn = visibleItems(placedPage(page)).filter((item): item is BoardItem => isObject(item) && typeof item.id === 'string');
  const byId = new Map(drawn.map((item) => [item.id, item]));
  /** What holds an item, nearest first. */
  const holders = (item: BoardItem): BoardItem[] => {
    const chain: BoardItem[] = [];
    for (let at = typeof item.in === 'string' ? byId.get(item.in) : undefined; at !== undefined && chain.length < HOLDERS_MAX; at = typeof at.in === 'string' ? byId.get(at.in) : undefined) chain.push(at);
    return chain;
  };
  const inOrder = (items: readonly BoardItem[]): BoardItem[] =>
    readingOrder(
      items.map((item) => {
        const size = defaultSize(item);
        const box: Rect = { x: num(item.x, 0), y: num(item.y, 0), w: num(item.w, size.w), h: num(item.h, size.h) };
        return { item, box };
      }),
    ).map((entry) => entry.item);

  // ---- topics of maps that were there already ----

  const maps = new Map<string, { added: Map<string, string[]>; changed: string[] }>();
  const mapOf = (id: string): { added: Map<string, string[]>; changed: string[] } | null => {
    if (added.has(id) || byId.get(id)?.type !== 'mindmap') return null;
    const found = maps.get(id) ?? { added: new Map<string, string[]>(), changed: [] };
    maps.set(id, found);
    return found;
  };
  const newTopics = new Set(diff.topics.added.map((ref) => ref.id));
  for (const ref of diff.topics.added) mapOf(ref.map);
  for (const ref of diff.topics.changed) if (isSeen(ref.keys)) mapOf(ref.map)?.changed.push(ref.id);
  for (const [id, entry] of maps) {
    // From the root down, so a new topic never comes before the new one it hangs from.
    const map = byId.get(id);
    const queue: unknown[] = [map === undefined ? undefined : own(map, 'root')];
    for (let n = 0; n < queue.length; n += 1) {
      const topic = queue[n];
      if (!isObject(topic)) continue;
      const children = own(topic, 'children');
      if (!Array.isArray(children)) continue;
      const fresh = children.flatMap((child: unknown) => (isObject(child) && typeof child.id === 'string' && newTopics.has(child.id) ? [child.id] : []));
      if (fresh.length > 0) entry.added.set(String(topic.id), fresh);
      queue.push(...children);
    }
  }

  // ---- the steps ----

  const drafts: Draft[] = [];
  const stepsFor = (item: BoardItem, phase: number, home: string): void => {
    const words = { key: wordOf(item.type), name: null, count: 1 };
    if (added.has(item.id)) {
      drafts.push({ kind: 'add', hold: [item.id], at: [item.id], words, phase, home });
      return;
    }
    const map = maps.get(item.id);
    for (const fresh of map?.added.values() ?? []) drafts.push({ kind: 'add', hold: fresh, at: fresh, words: { key: 'topic', name: null, count: fresh.length }, phase, home });
    if (map !== undefined && map.changed.length > 0) drafts.push({ kind: 'change', hold: [], at: map.changed, words: { key: 'topic', name: null, count: map.changed.length }, phase, home });
    if (changed.has(item.id)) drafts.push({ kind: 'change', hold: [], at: [item.id], words, phase, home });
  };
  const playing = (item: BoardItem): boolean => added.has(item.id) || changed.has(item.id) || maps.has(item.id);

  // Every section, a nested one after the one it is in.
  const nested = new Map<string, BoardItem[]>();
  for (const item of drawn) {
    if (item.type !== 'section') continue;
    const parent = holders(item).find((one) => one.type === 'section' && one !== item)?.id ?? '';
    nested.set(parent, [...(nested.get(parent) ?? []), item]);
  }
  const sections: BoardItem[] = [];
  const seen = new Set<string>();
  const stack = inOrder(nested.get('') ?? []).reverse();
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    if (seen.has(at.id)) continue;
    seen.add(at.id);
    sections.push(at);
    stack.push(...inOrder(nested.get(at.id) ?? []).reverse());
  }
  // In a loop of sections none is on top: they still get their steps.
  for (const list of nested.values()) sections.push(...list.filter((item) => !seen.has(item.id)));
  for (const section of sections) if (playing(section)) stepsFor(section, 0, '');

  // What is in each section, then what is in none.
  const inside = new Map<string, BoardItem[]>();
  const arrows: BoardItem[] = [];
  const groups: BoardItem[] = [];
  for (const item of drawn) {
    if (item.type === 'section' || !playing(item)) continue;
    if (item.type === 'connector') arrows.push(item);
    else if (item.type === 'group' && added.has(item.id)) groups.push(item);
    else {
      const home = holders(item).find((one) => one.type === 'section')?.id ?? '';
      const list = inside.get(home);
      if (list === undefined) inside.set(home, [item]);
      else list.push(item);
    }
  }
  for (const section of sections) for (const item of inOrder(inside.get(section.id) ?? [])) stepsFor(item, 1, section.id);
  for (const item of inOrder(inside.get('') ?? [])) stepsFor(item, 2, '');

  // A new group draws nothing itself: it comes with the first new thing in it. One made of items already there has a step.
  const waiting = new Set(groups.map((group) => group.id));
  for (const draft of drafts) {
    const item = draft.kind === 'add' ? byId.get(draft.hold[0] ?? '') : undefined;
    if (item === undefined) continue;
    const mine = holders(item).filter((one) => waiting.delete(one.id));
    if (mine.length > 0) draft.hold = [...mine.map((one) => one.id).reverse(), ...draft.hold];
  }
  if (waiting.size > 0) {
    const members = new Map<string, string[]>();
    for (const item of drawn) if (typeof item.in === 'string' && waiting.has(item.in)) members.set(item.in, [...(members.get(item.in) ?? []), item.id]);
    const left = groups.filter((group) => waiting.has(group.id)).map((group) => ({ group, depth: holders(group).length }));
    for (const { group } of left.sort((a, b) => a.depth - b.depth)) drafts.push({ kind: 'add', hold: [group.id], at: members.get(group.id) ?? [], words: { key: 'item', name: null, count: 1 }, phase: 2, home: '' });
  }

  // Arrows in the file's order, one on another arrow after it.
  const drawnArrows = new Map(arrows.map((arrow) => [arrow.id, arrow]));
  const done = new Set<string>();
  const stepped = new Set<string>();
  for (const first of arrows) {
    const path = [first];
    for (let at = path.at(-1); at !== undefined; at = path.at(-1)) {
      done.add(at.id);
      const next = [own(at, 'from'), own(at, 'to')].flatMap((end) => (isObject(end) && typeof end.item === 'string' && !done.has(end.item) ? [drawnArrows.get(end.item)] : [])).find((one) => one !== undefined);
      if (next !== undefined) path.push(next);
      else {
        path.pop();
        if (!stepped.has(at.id)) stepsFor(at, 3, '');
        stepped.add(at.id);
      }
    }
  }

  // ---- what is gone, in one step ahead of the rest: it is gone already ----

  const goneTopics = diff.topics.removed.filter((ref) => byId.get(ref.map)?.type === 'mindmap').length;
  const gone = removed.length + goneTopics;
  const steps = numberSteps(drafts.map(({ kind, hold, at, words }) => ({ kind, hold, at, words })));
  const groupOf = new Map(steps.map((step, index) => [step.id, drafts[index]]));
  const at = (step: WatchStep): string => String(groupOf.get(step.id)?.phase);
  const home = (step: WatchStep): string => `${at(step)}:${groupOf.get(step.id)?.home}`;
  const shared = shareSteps(steps, SAVE_STEPS_MAX - (gone > 0 ? 1 : 0), [(step) => `${home(step)}:${step.kind}`, home, at]);
  if (gone === 0) return numberSteps(shared);
  const keys = new Set<WatchWord>([...removed.map((ref) => wordOf(ref.type)), ...(goneTopics > 0 ? (['topic'] as const) : [])]);
  const [only] = keys;
  return numberSteps([{ kind: 'remove', hold: [], at: [], words: { key: keys.size === 1 && only !== undefined ? only : 'item', name: null, count: gone } }, ...shared]);
};
