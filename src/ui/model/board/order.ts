// Stacking order: bring to front, bring forward, send backward, send to back. The array of a page's items is the draw
// order, and a section paints a fill, so order changes among siblings only (items with the same `in`): a section or
// group moves with everything it holds, and nothing ever goes under the section that holds it. Pure: the page, the
// picked ids and the drawn boxes in, a list of plain `z` operations out (one undo step).

import type { BoardItem, BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import type { Box } from './geometry.ts';

export type OrderMove = 'front' | 'forward' | 'backward' | 'back';

/** In menu order. */
export const ORDER_ENTRIES: readonly { move: OrderMove; label: string; key: string }[] = Object.freeze([
  { move: 'front', label: 'Bring to front', key: ']' },
  { move: 'forward', label: 'Bring forward', key: 'Ctrl+]' },
  { move: 'backward', label: 'Send backward', key: 'Ctrl+[' },
  { move: 'back', label: 'Send to back', key: '[' },
]);

export const NOTHING_IN_FRONT_SENTENCE = 'Nothing is in front of this.';
export const NOTHING_BEHIND_SENTENCE = 'Nothing is behind this.';
export const NOTHING_SELECTED_SENTENCE = 'Nothing is selected.';

export const lockedSentence = (count: number): string => (count === 1 ? 'This item is locked. Unlock it first.' : 'These items are locked. Unlock them first.');

/** What is said after a change. */
export const orderedSentence = (move: OrderMove, moved: number): string => {
  const things = moved === 1 ? '' : ` ${moved} items`;
  switch (move) {
    case 'front':
      return moved === 1 ? 'Brought to the front.' : `Brought${things} to the front.`;
    case 'forward':
      return `Brought${things} forward.`;
    case 'backward':
      return `Sent${things} backward.`;
    case 'back':
      return `Sent${things} to the back.`;
  }
};

export type OrderKeyInput = {
  key: string;
  code: string;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  /** macOS: the command key is Cmd, elsewhere Ctrl. */
  mac: boolean;
  typing: boolean;
  composing: boolean;
};

/** Zoom keys that some layouts have where the US layout has its brackets: they stay zoom keys. */
const ZOOM_KEYS = new Set(['+', '-', '=', '_', '0']);

/**
 * `]` to the front, `[` to the back, with Ctrl or Cmd one step. The character typed is read first, so a layout that
 * types a bracket with AltGr (Ctrl+Alt on Windows) or Option works; then the key's position, for layouts that type
 * another letter there.
 */
export const orderKey = (input: OrderKeyInput): OrderMove | null => {
  if (input.typing || input.composing) return null;
  let up: boolean;
  if (input.key === ']' || input.key === '[') up = input.key === ']';
  else {
    if (input.alt || input.shift || ZOOM_KEYS.has(input.key)) return null;
    if (input.code !== 'BracketRight' && input.code !== 'BracketLeft') return null;
    up = input.code === 'BracketRight';
  }
  const command = input.mac ? input.meta : input.ctrl;
  const other = input.mac ? input.ctrl : input.meta;
  if (other && !input.alt) return null;
  const step = command && !input.alt;
  return up ? (step ? 'forward' : 'front') : step ? 'backward' : 'back';
};

/** `moved`: how many of the picked items now sit where the move puts them (what is said to the user). */
export type OrderPlan = { ok: true; ops: BoardOp[]; moved: number } | { ok: false; message: string };

/** A sibling with everything that travels with it, as items in page order. */
type Block = { root: BoardItem; items: BoardItem[] };

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const orderPlan = (page: BoardPage, ids: readonly string[], move: OrderMove, boxes: ReadonlyMap<string, Box>): OrderPlan => {
  const items = page.items;
  const byId = new Map<string, BoardItem>();
  for (const item of items) if (typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item);

  const parentOf = (item: BoardItem): BoardItem | null => (typeof item.in === 'string' && item.in !== item.id ? (byId.get(item.in) ?? null) : null);
  /** The containers above an item, nearest first. A loop in `in` stops at the first repeat. */
  const above = (item: BoardItem): BoardItem[] => {
    const out: BoardItem[] = [];
    const seen = new Set<BoardItem>([item]);
    for (let at = parentOf(item); at !== null && !seen.has(at); at = parentOf(at)) {
      seen.add(at);
      out.push(at);
    }
    return out;
  };

  const picked = new Set<BoardItem>();
  for (const id of ids) {
    const item = byId.get(id);
    if (item !== undefined) picked.add(item);
  }
  if (picked.size === 0) return { ok: false, message: NOTHING_SELECTED_SENTENCE };
  // A locked item stays where it is; one inside a picked section or group moves with that, not on its own.
  const roots = [...picked].filter((item) => item.lock !== true && !above(item).some((holder) => picked.has(holder) && holder.lock !== true));
  if (roots.length === 0) return { ok: false, message: lockedSentence(picked.size) };

  /** Connectors are not in a section themselves: the sections their ends are in are the ones they must stay above. */
  const endsOf = (item: BoardItem): BoardItem[] => {
    if (item.type !== 'connector') return [];
    return [item.from, item.to].flatMap((end) => {
      const id = typeof end === 'object' && end !== null ? (end as { item?: unknown }).item : undefined;
      const at = typeof id === 'string' ? byId.get(id) : undefined;
      return at === undefined ? [] : [at];
    });
  };

  // Siblings are grouped by their holder, and each group of siblings is reordered on its own.
  const families = new Map<BoardItem | null, Set<BoardItem>>();
  for (const root of roots) {
    const parent = parentOf(root);
    const family = families.get(parent) ?? new Set<BoardItem>();
    family.add(root);
    families.set(parent, family);
  }

  let order: BoardItem[] = [...items];
  let moved = 0;
  const travelled = new Set<BoardItem>();

  for (const [parent, family] of families) {
    // One pass over the page: which block of this family each item belongs to.
    const blocks = new Map<BoardItem, Block>();
    for (const item of order) {
      const chain = [item, ...above(item)];
      const root = chain.find((at) => parentOf(at) === parent && at !== parent);
      if (root === undefined) continue;
      const block = blocks.get(root) ?? { root, items: [] };
      block.items.push(item);
      blocks.set(root, block);
    }
    const moving: Block[] = [];
    const others: Block[] = [];
    for (const block of blocks.values()) (family.has(block.root) ? moving : others).push(block);
    if (moving.length === 0) continue;

    const at = new Map<BoardItem, number>();
    order.forEach((item, index) => at.set(item, index));
    const index = (item: BoardItem): number => at.get(item) as number;

    const up = move === 'front' || move === 'forward';
    const takes = new Set<BoardItem>(moving.flatMap((block) => block.items));
    // A section paints over what is under it: going up, the connectors drawn on top of its contents come with it.
    const painted = up ? moving.flatMap((block) => block.items.filter((item) => item.type === 'section')) : [];
    if (painted.length > 0) {
      const lowest = Math.min(...painted.map(index));
      const elsewhere = new Set(others.flatMap((block) => block.items.filter((item) => item.type !== 'connector')));
      for (const item of order) {
        if (item.type !== 'connector' || takes.has(item) || elsewhere.has(item) || item.lock === true || index(item) < lowest) continue;
        if (endsOf(item).some((end) => takes.has(end))) takes.add(item);
      }
    }
    const rest = others.filter((block) => !takes.has(block.root));

    // What the moving items must stay above: the sections that hold them, or that hold a picked connector's ends.
    let floor = -1;
    for (const block of moving) {
      for (const item of [block.root, ...endsOf(block.root)]) {
        for (const holder of above(item)) if (holder.type === 'section' && !takes.has(holder)) floor = Math.max(floor, index(holder));
      }
    }

    // A group draws nothing of its own, so its place in the array does not count.
    const drawn = (list: readonly BoardItem[]): BoardItem[] => {
      const seen = list.filter((item) => item.type !== 'group');
      return seen.length > 0 ? seen : [...list];
    };
    const low = (list: readonly BoardItem[]): number => Math.min(...drawn(list).map(index));
    const high = (list: readonly BoardItem[]): number => Math.max(...drawn(list).map(index));
    const carried = [...takes].sort((a, b) => index(a) - index(b));

    // Where the moving items go: just after (up) or just before (down) this place in the page as it is now.
    let edge: number;
    if (move === 'front') {
      edge = rest.length === 0 ? floor : Math.max(floor, ...rest.map((block) => Math.max(...block.items.map(index))));
    } else if (move === 'back') {
      edge = rest.length === 0 ? floor + 1 : Math.max(floor + 1, Math.min(...rest.map((block) => Math.min(...block.items.map(index)))));
    } else {
      // The next sibling in that direction that shares some area with the selection, so each press shows a change.
      const reach = carried.flatMap((item) => {
        const box = item.type === 'group' ? undefined : boxes.get(item.id);
        return box === undefined ? [] : [{ box, at: index(item) }];
      });
      const lowest = low(carried);
      const highest = high(carried);
      const steps = rest
        .filter((block) => (up ? high(block.items) > lowest : low(block.items) < highest))
        .sort((a, b) => (up ? low(a.items) - low(b.items) : high(b.items) - high(a.items)));
      const next = steps.find((block) =>
        drawn(block.items).some((item) => {
          const box = item.type === 'group' ? undefined : boxes.get(item.id);
          if (box === undefined) return false;
          return reach.some((mine) => (up ? index(item) > mine.at : index(item) < mine.at) && overlaps(box, mine.box));
        }),
      );
      if (next === undefined) continue;
      edge = up ? Math.max(floor, ...next.items.map(index)) : Math.max(floor + 1, Math.min(...next.items.map(index)));
    }

    // Up: what is below the edge moves to just above it. Down: what is above it moves to just below it, and when
    // something is under its own section, everything picked goes, so it keeps its order.
    const sunk = !up && carried.some((item) => index(item) <= floor);
    const going = carried.filter((item) => (up ? index(item) < edge : sunk || index(item) >= edge));
    if (going.length === 0) continue;
    const gone = new Set(going);
    const stay = order.filter((item) => !gone.has(item));
    const cut = order.slice(0, up ? edge + 1 : Math.max(0, edge)).filter((item) => !gone.has(item)).length;
    const next = [...stay.slice(0, cut), ...going, ...stay.slice(cut)];
    if (next.every((item, i) => item === order[i])) continue;
    order = next;
    moved += moving.length;
    for (const item of going) travelled.add(item);
  }

  // One `z` per item that is not yet after the item it ends up after, each index read after the ops before it.
  const ops: BoardOp[] = [];
  const now: BoardItem[] = [...items];
  let previous: BoardItem | null = null;
  for (const item of order) {
    if (travelled.has(item) && typeof item.id === 'string') {
      const from = now.indexOf(item);
      if ((from === 0 ? null : now[from - 1]) !== previous) {
        now.splice(from, 1);
        const to = previous === null ? 0 : now.indexOf(previous) + 1;
        now.splice(to, 0, item);
        ops.push({ op: 'z', id: item.id, index: to });
      }
    }
    previous = item;
  }
  if (ops.length === 0) return { ok: false, message: move === 'front' || move === 'forward' ? NOTHING_IN_FRONT_SENTENCE : NOTHING_BEHIND_SENTENCE };
  return { ok: true, ops, moved };
};
