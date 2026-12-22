// What a board page shows (documentation/specs/borrowed-features.md section 2, "Hiding"): the one answer the drawing, the
// exports, Present and the check share, so an item hidden in one is hidden in all of them. Pure.
//
// - `hidden: true` on an item hides it. On a group it hides everything the group holds. On a section it hides what the
//   section holds: the section itself stays, as its title and how many items it holds.
// - A connector is hidden while an item (or a mind map's topic) it is attached to is hidden.
// - Only `true` hides. A holder that is not a section or a group on the page holds nothing, as the parser says.
//
// The parser refuses a loop of `in`, but a board being edited is read here too, so a loop ends, and every walk is linear.

import { flattenTopics } from './mindmap/tree.ts';
import { CONTAINER_TYPES, isObject, own } from './parse.ts';
import type { BoardId, BoardItem, BoardPage } from './schema.ts';

const NONE: ReadonlySet<BoardId> = new Set();

const itemsOf = (value: unknown): BoardItem[] => (Array.isArray(value) ? value.filter((item): item is BoardItem => isObject(item) && typeof item.id === 'string' && typeof item.type === 'string') : []);

const isHidden = (item: BoardItem): boolean => own(item, 'hidden') === true;

/** Each item's section or group on the page; an item without one is not in it. */
const holdersOf = (items: readonly BoardItem[]): Map<BoardId, BoardItem> => {
  const containers = new Map<BoardId, BoardItem>();
  for (const item of items) if (CONTAINER_TYPES.has(item.type) && !containers.has(item.id)) containers.set(item.id, item);
  const out = new Map<BoardId, BoardItem>();
  for (const item of items) {
    const holder = typeof item.in === 'string' ? containers.get(item.in) : undefined;
    if (holder !== undefined && !out.has(item.id)) out.set(item.id, holder);
  }
  return out;
};

/** The ids under something hidden: a section or group further up says `hidden`. */
const underHidden = (items: readonly BoardItem[]): Set<BoardId> => {
  const holders = holdersOf(items);
  /** Whether something above hides it, for every id walked so far. */
  const known = new Map<BoardId, boolean>();
  for (const item of items) {
    const path: BoardItem[] = [];
    const at = new Map<BoardId, number>();
    let current: BoardItem | undefined = item;
    while (current !== undefined && !known.has(current.id) && !at.has(current.id)) {
      at.set(current.id, path.length);
      path.push(current);
      current = holders.get(current.id);
    }
    let above = current !== undefined && (known.get(current.id) === true || isHidden(current));
    const loop = current === undefined ? undefined : at.get(current.id);
    if (loop !== undefined) {
      // Each one in a loop is inside all the others, never inside itself.
      const round = path.splice(loop);
      const hiders = round.filter(isHidden);
      for (const one of round) known.set(one.id, hiders.length > 1 || (hiders.length === 1 && hiders[0] !== one));
      above = hiders.length > 0;
    }
    for (let one = path.pop(); one !== undefined; one = path.pop()) {
      known.set(one.id, above);
      above ||= isHidden(one);
    }
  }
  return new Set([...known].filter(([, hidden]) => hidden).map(([id]) => id));
};

const work = (items: readonly BoardItem[]): ReadonlySet<BoardId> => {
  if (!items.some(isHidden)) return NONE;
  const out = underHidden(items);
  for (const item of items) if (isHidden(item) && item.type !== 'section') out.add(item.id);
  if (out.size === 0) return NONE;
  // A line may end on a topic, which goes with its map.
  for (const item of items) if (item.type === 'mindmap' && out.has(item.id)) for (const topic of flattenTopics(own(item, 'root')).list) out.add(topic.id);
  const attached = new Map<BoardId, BoardId[]>();
  for (const item of items) {
    if (item.type !== 'connector' || out.has(item.id)) continue;
    for (const end of [item.from, item.to]) {
      const to = isObject(end) ? own(end, 'item') : undefined;
      if (typeof to !== 'string') continue;
      const lines = attached.get(to);
      if (lines === undefined) attached.set(to, [item.id]);
      else lines.push(item.id);
    }
  }
  // A line may end on a line. The set grows while it is walked, so those that follow are reached too.
  if (attached.size > 0) for (const id of out) for (const line of attached.get(id) ?? []) out.add(line);
  return out;
};

const hiddenOf = new WeakMap<object, ReadonlySet<BoardId>>();
/** The items of a page that are not drawn, with the topics of the mind maps among them. A hidden section is not one: its title still shows. */
export const hiddenIds = (page: BoardPage): ReadonlySet<BoardId> => {
  let known = hiddenOf.get(page);
  if (known === undefined) {
    known = work(itemsOf(page.items));
    hiddenOf.set(page, known);
  }
  return known;
};

/** The items of a page that are drawn, in the page's order; the page's own list when nothing is hidden. */
export const visibleItems = (page: BoardPage): readonly BoardItem[] => {
  const hidden = hiddenIds(page);
  return hidden.size === 0 ? page.items : itemsOf(page.items).filter((item) => !hidden.has(item.id));
};

const heldOf = new WeakMap<object, ReadonlyMap<BoardId, number>>();
/** How many items each section and group holds, at any depth. A group is not counted itself, only what is in it. */
export const heldCounts = (items: readonly BoardItem[]): ReadonlyMap<BoardId, number> => {
  let known = heldOf.get(items);
  if (known === undefined) {
    const all = itemsOf(items);
    const holders = holdersOf(all);
    const counts = new Map<BoardId, number>();
    for (const item of all) {
      if (item.type === 'group') continue;
      const seen = new Set<BoardId>([item.id]);
      for (let at = holders.get(item.id); at !== undefined && !seen.has(at.id); at = holders.get(at.id)) {
        seen.add(at.id);
        counts.set(at.id, (counts.get(at.id) ?? 0) + 1);
      }
    }
    known = counts;
    heldOf.set(items, known);
  }
  return known;
};

/** What `revealIds` needs of a page, kept while the page is the same object. */
type Lookup = { byId: ReadonlyMap<BoardId, BoardItem>; holders: ReadonlyMap<BoardId, BoardItem> };
const lookupOf = new WeakMap<object, Lookup>();
const lookup = (page: BoardPage): Lookup => {
  let known = lookupOf.get(page);
  if (known === undefined) {
    const items = itemsOf(page.items);
    const byId = new Map<BoardId, BoardItem>();
    for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
    // A line may end on a mind map's topic, which is shown by showing its map.
    for (const item of items) if (item.type === 'mindmap') for (const topic of flattenTopics(own(item, 'root')).list) if (!byId.has(topic.id)) byId.set(topic.id, item);
    known = { byId, holders: holdersOf(items) };
    lookupOf.set(page, known);
  }
  return known;
};

/**
 * What has to stop being hidden before `id` is on the board, outermost first: the sections and groups above it, the item
 * itself (a hidden section already shows its title) and, for a line, whatever it is attached to.
 */
export const revealIds = (page: BoardPage, id: BoardId): BoardId[] => {
  const { byId, holders } = lookup(page);
  const out = new Set<BoardId>();
  const seen = new Set<BoardItem>();
  const visit = (at: BoardId): void => {
    const item = byId.get(at);
    if (item === undefined || seen.has(item)) return;
    seen.add(item);
    const above: BoardItem[] = [];
    const walked = new Set<BoardItem>([item]);
    for (let holder = holders.get(item.id); holder !== undefined && !walked.has(holder); holder = holders.get(holder.id)) {
      walked.add(holder);
      above.push(holder);
    }
    for (let n = above.length - 1; n >= 0; n -= 1) if (isHidden(above[n] as BoardItem)) out.add((above[n] as BoardItem).id);
    if (isHidden(item) && item.type !== 'section') out.add(item.id);
    if (item.type !== 'connector') return;
    for (const end of [item.from, item.to]) {
      const to = isObject(end) ? own(end, 'item') : undefined;
      if (typeof to === 'string') visit(to);
    }
  };
  visit(id);
  return [...out];
};
