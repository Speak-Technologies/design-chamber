// The layers list (documentation/specs/borrowed-features.md section 2): a board page as rows, front first, with what a
// section or group holds under it, and the operations its buttons, keys and drags make. Pure; every name comes from an
// agent-written file, so it is cleaned here and only ever reaches the DOM as text.

import { BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import { CONTAINER_TYPES } from '../../../shared/board/parse.ts';
import type { BoardId, BoardItem, BoardOp, BoardPage, BoardProps } from '../../../shared/board/schema.ts';
import { heldCounts, hiddenIds } from '../../../shared/board/visible.ts';
import { widgetTitle } from '../../../shared/board/widgets.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import { textOf } from '../../whiteboard/a11y-model.ts';
import { typeName } from '../../whiteboard/chrome/format-model.ts';
import { freeEndProps } from './commit-ops.ts';
import { roundUnit, type Point } from './geometry.ts';
import { NOTHING_SELECTED_SENTENCE, orderPlan, type OrderPlan } from './order.ts';
import { withContents } from './tools/item-ops.ts';
import { changeFrames, changePoint, type FrameChange } from './transform.ts';

export const NOT_A_SIBLING_SENTENCE = 'A layer only moves within its own section or group.';

export type LayerRow = {
  id: BoardId;
  depth: number;
  type: string;
  label: string;
  locked: boolean;
  /** Its own `hidden`. On a section that means its contents: the section stays on the board as its title. */
  hidden: boolean;
  /** What else keeps it off the board: the section or group above it, or the item a line is attached to. */
  hiddenBy: BoardId | null;
  /** How many items a section or group holds, at any depth. */
  holds: number;
  /** The section or group that holds it. */
  parent: BoardId | null;
  container: boolean;
};

const clean = (text: string): string => stripDisplayControls(text.replace(/\s+/g, ' ')).trim();

/** A section and a widget go by their own title; everything else by `layerName`. */
const titled = (type: string): boolean => type === 'section' || type === 'widget';

const automatic = (item: BoardItem): string => (item.type === 'widget' ? clean(widgetTitle(item)) : textOf(item)) || typeName(item.type);

export const layerLabel = (item: BoardItem): string => {
  const given = !titled(item.type) && typeof item.layerName === 'string' ? clean(item.layerName) : '';
  return given || automatic(item);
};

type Tree = {
  holder: Map<BoardId, BoardId>;
  /** Siblings front first; the key null holds what is in nothing. */
  children: Map<BoardId | null, BoardItem[]>;
  rank: (item: BoardItem) => number;
};

const treeOf = (page: BoardPage): Tree => {
  const byId = new Map<BoardId, BoardItem>();
  const at = new Map<BoardItem, number>();
  page.items.forEach((item, index) => {
    if (typeof item.id !== 'string' || byId.has(item.id)) return;
    byId.set(item.id, item);
    at.set(item, index);
  });
  const holder = new Map<BoardId, BoardId>();
  const held = new Map<BoardId, BoardItem[]>();
  for (const item of at.keys()) {
    const inside = typeof item.in === 'string' && item.in !== item.id ? byId.get(item.in) : undefined;
    if (inside === undefined || !CONTAINER_TYPES.has(inside.type)) continue;
    holder.set(item.id, inside.id);
    const list = held.get(inside.id);
    if (list === undefined) held.set(inside.id, [item]);
    else list.push(item);
  }
  // A group draws nothing: it sits where its front member is drawn.
  const ranks = new Map<BoardItem, number>();
  const rank = (item: BoardItem): number => {
    const known = ranks.get(item);
    if (known !== undefined) return known;
    const own = at.get(item) ?? 0;
    // Marked first, so a loop of groups ends.
    ranks.set(item, own);
    if (item.type !== 'group') return own;
    let front = -1;
    for (const member of held.get(item.id) ?? []) front = Math.max(front, rank(member));
    const out = front < 0 ? own : front;
    ranks.set(item, out);
    return out;
  };
  const children = new Map<BoardId | null, BoardItem[]>();
  for (const item of at.keys()) {
    const key = holder.get(item.id) ?? null;
    const list = children.get(key);
    if (list === undefined) children.set(key, [item]);
    else list.push(item);
  }
  for (const list of children.values()) list.sort((a, b) => rank(b) - rank(a));
  return { holder, children, rank };
};

const endOf = (value: unknown): BoardId | null => {
  const id = typeof value === 'object' && value !== null ? (value as { item?: unknown }).item : undefined;
  return typeof id === 'string' ? id : null;
};

/** The rows of a page. What a closed section or group (`collapsed`) holds is left out. */
export const layerRows = (page: BoardPage, collapsed: ReadonlySet<BoardId>): LayerRow[] => {
  const { holder, children } = treeOf(page);
  const off = hiddenIds(page);
  const counts = heldCounts(page.items);
  const out: LayerRow[] = [];
  const seen = new Set<BoardItem>();
  const stack: { item: BoardItem; depth: number; covered: BoardId | null; shown: boolean }[] = [];
  const push = (list: readonly BoardItem[], depth: number, covered: BoardId | null, shown: boolean): void => {
    for (let n = list.length - 1; n >= 0; n -= 1) stack.push({ item: list[n] as BoardItem, depth, covered, shown });
  };
  const walk = (roots: readonly BoardItem[]): void => {
    push(roots, 0, null, true);
    for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
      const { item, depth, covered, shown } = entry;
      if (seen.has(item)) continue;
      seen.add(item);
      const hidden = item.hidden === true;
      let hiddenBy = covered;
      if (hiddenBy === null && !hidden && off.has(item.id) && item.type === 'connector') {
        hiddenBy = [endOf(item.from), endOf(item.to)].find((end): end is BoardId => end !== null && off.has(end)) ?? null;
      }
      const container = CONTAINER_TYPES.has(item.type);
      if (shown) {
        out.push({ id: item.id, depth, type: item.type, label: layerLabel(item), locked: item.lock === true, hidden, hiddenBy, holds: counts.get(item.id) ?? 0, parent: holder.get(item.id) ?? null, container });
      }
      push(children.get(item.id) ?? [], depth + 1, covered ?? (hidden && container ? item.id : null), shown && !collapsed.has(item.id));
    }
  };
  walk(children.get(null) ?? []);
  // A loop of holders has no top: what is left is listed as it comes.
  for (const item of page.items) if (!seen.has(item) && typeof item.id === 'string' && holder.has(item.id)) walk([item]);
  return out;
};

/** The sibling one row above (`up`) or below, for Alt+Up and Alt+Down. */
export const stepTarget = (rows: readonly LayerRow[], id: BoardId, way: 'up' | 'down'): BoardId | null => {
  const row = rows.find((entry) => entry.id === id);
  if (row === undefined) return null;
  const siblings = rows.filter((entry) => entry.parent === row.parent);
  return siblings[siblings.indexOf(row) + (way === 'up' ? -1 : 1)]?.id ?? null;
};

/** The row, or the one it was dropped on, is not on the page any more. */
export const GONE_SENTENCE = 'That item was deleted.';

/**
 * A row dropped where a sibling is: it goes in front of that one when it came from behind, else behind it. The stacking
 * order planner does the work (sections take what they hold, locked items stay, nothing goes under its own section):
 * only the two blocks are given a place to overlap in, so its one step is past exactly that sibling.
 */
export const dragPlan = (page: BoardPage, id: BoardId, targetId: BoardId): OrderPlan => {
  const item = page.items.find((entry) => entry.id === id);
  const target = page.items.find((entry) => entry.id === targetId);
  if (item === undefined || target === undefined) return { ok: false, message: GONE_SENTENCE };
  if (item === target) return { ok: false, message: NOTHING_SELECTED_SENTENCE };
  const { holder, rank } = treeOf(page);
  if (holder.get(id) !== holder.get(targetId)) return { ok: false, message: NOT_A_SIBLING_SENTENCE };
  const box = { x: 0, y: 0, w: 1, h: 1 };
  const boxes = new Map(withContents(page, [id, targetId]).map((one) => [one, box]));
  return orderPlan(page, [id], rank(target) > rank(item) ? 'forward' : 'backward', boxes);
};

export const lockOps = (item: BoardItem): BoardOp[] => [{ op: 'set', id: item.id, props: { lock: item.lock === true ? null : true } }];

export const hideOps = (item: BoardItem): BoardOp[] => [{ op: 'set', id: item.id, props: { hidden: item.hidden === true ? null : true } }];

/** Saving the name field. Empty goes back to the automatic name; the automatic name saved as it is makes none. */
export const renameOps = (item: BoardItem, text: string): BoardOp[] => {
  const key = titled(item.type) ? 'title' : 'layerName';
  const name = clean(text).slice(0, BOARD_TITLE_MAX);
  const stored = (item as Record<string, unknown>)[key];
  const current = typeof stored === 'string' ? clean(stored) : '';
  if (name === current || (current === '' && name === automatic(item))) return [];
  return [{ op: 'set', id: item.id, props: { [key]: name === '' ? null : name } }];
};

type Delta = { dx: number; dy: number };

/** Each saved position is rounded to 0.01, so two things moved together can differ by up to 0.02. */
const alike = (a: Delta, b: Delta): boolean => Math.abs(a.dx - b.dx) <= 0.025 && Math.abs(a.dy - b.dy) <= 0.025;

/** A line with both ends loose has a place of its own; one tied to an item goes wherever that item does. */
const isLooseLine = (item: BoardItem): boolean => item.type === 'connector' && Object.keys(freeEndProps(item, (p) => p)).length === 2;

/** How far a loose line was moved: both ends by the same amount. Dragging one end is not a move. */
const lineMove = (item: BoardItem, props: BoardProps): Delta | null => {
  const at = (end: unknown): Point | null => {
    const { x, y } = (end ?? {}) as { x?: unknown; y?: unknown };
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
  };
  const stored = item as Record<string, unknown>;
  const [from, to] = (['from', 'to'] as const).map((key) => {
    const was = at(stored[key]);
    const now = at(props[key]);
    return was === null || now === null ? null : { dx: roundUnit(now.x - was.x), dy: roundUnit(now.y - was.y) };
  });
  return from && to && alike(from, to) ? from : null;
};

/** How far each item goes under `ops`: a `set` of `x` or `y` on an item that has a place. A group's own place is not one. */
const movesOf = (byId: ReadonlyMap<BoardId, BoardItem>, ops: readonly BoardOp[]): Map<BoardId, Delta> => {
  const out = new Map<BoardId, Delta>();
  for (const op of ops) {
    if (op.op !== 'set') continue;
    const item = byId.get(op.id);
    const { x, y } = op.props;
    // A group moves as its members do: what it has stored as x and y can be long out of date.
    if (item?.type === 'group') continue;
    if (item?.type === 'connector') {
      const move = lineMove(item, op.props);
      if (move !== null) out.set(op.id, move);
      continue;
    }
    if (item === undefined || typeof item.x !== 'number' || typeof item.y !== 'number' || (typeof x !== 'number' && typeof y !== 'number')) continue;
    out.set(op.id, { dx: (typeof x === 'number' ? x : item.x) - item.x, dy: (typeof y === 'number' ? y : item.y) - item.y });
  }
  return out;
};

/**
 * What a move has to take along that the board does not draw: the hidden items of the sections and groups it moves. The
 * editor and Arrange only move what is on the board, so without this they would stay behind.
 */
export const hiddenMoveOps = (page: BoardPage, ops: readonly BoardOp[]): BoardOp[] => {
  const off = hiddenIds(page);
  if (off.size === 0) return [];
  const byId = new Map(page.items.map((item) => [item.id, item]));
  const moves = movesOf(byId, ops);
  if (moves.size === 0) return [];
  const { holder, children } = treeOf(page);
  // A group has no place of its own: it moved when everything it shows did, all by the same amount.
  const known = new Map<BoardId, Delta | null>();
  const moveOf = (id: BoardId): Delta | null => {
    const own = moves.get(id) ?? known.get(id);
    if (own !== undefined) return own;
    known.set(id, null);
    if (byId.get(id)?.type !== 'group') return null;
    // A tied line says nothing about whether the group moved, as it has no place of its own.
    const shown = (children.get(id) ?? []).filter((member) => !off.has(member.id) && (member.type !== 'connector' || isLooseLine(member))).map((member) => moveOf(member.id));
    const first = shown[0] ?? null;
    const whole = first !== null && shown.every((move) => move !== null && alike(move, first));
    known.set(id, whole ? first : null);
    return whole ? first : null;
  };
  const out: BoardOp[] = [];
  for (const item of page.items) {
    const line = item.type === 'connector';
    if (!off.has(item.id) || moves.has(item.id) || (!line && (typeof item.x !== 'number' || typeof item.y !== 'number'))) continue;
    const walked = new Set<BoardId>([item.id]);
    for (let at = holder.get(item.id); at !== undefined && !walked.has(at); at = holder.get(at)) {
      walked.add(at);
      const move = moveOf(at);
      if (move === null) continue;
      // Safe: a line was let through above without numbers of its own, and everything else was checked for them.
      const props: BoardProps = line ? freeEndProps(item, (p) => ({ x: p.x + move.dx, y: p.y + move.dy })) : { x: roundUnit((item.x as number) + move.dx), y: roundUnit((item.y as number) + move.dy) };
      if (Object.keys(props).length > 0) out.push({ op: 'set', id: item.id, props });
      break;
    }
  }
  return out;
};

/**
 * The same for a resize or a turn of a group among `ids`: what it holds that the board has no box for (hidden items, and
 * a section that is only its title) is scaled or turned with the rest, from the sizes the file stores.
 */
export const hiddenChangeOps = (page: BoardPage, change: FrameChange, ids: Iterable<BoardId>): BoardOp[] => {
  const off = hiddenIds(page);
  const byId = new Map(page.items.map((item) => [item.id, item]));
  const groups = new Set([...ids].filter((id) => byId.get(id)?.type === 'group'));
  if (groups.size === 0) return [];
  const { holder } = treeOf(page);
  const inGroup = (id: BoardId): boolean => {
    const walked = new Set<BoardId>([id]);
    for (let at = holder.get(id); at !== undefined && !walked.has(at); at = holder.get(at)) {
      if (groups.has(at)) return true;
      walked.add(at);
    }
    return false;
  };
  const out: BoardOp[] = [];
  for (const item of page.items) {
    const undrawn = off.has(item.id) || (item.type === 'section' && item.hidden === true);
    if (!undrawn || !inGroup(item.id)) continue;
    if (item.type === 'connector') {
      const props = freeEndProps(item, (p) => changePoint(change, p));
      if (Object.keys(props).length > 0) out.push({ op: 'set', id: item.id, props });
      continue;
    }
    const { x, y, w, h, rotation } = item as Record<string, unknown>;
    if (typeof x !== 'number' || typeof y !== 'number') continue;
    // Without a stored size (a mind map, text that sizes itself) only its corner moves.
    if (typeof w !== 'number' || typeof h !== 'number') {
      const at = changePoint(change, { x, y });
      out.push({ op: 'set', id: item.id, props: { x: roundUnit(at.x), y: roundUnit(at.y) } });
      continue;
    }
    const turned = typeof rotation === 'number' ? rotation : 0;
    const next = changeFrames(change, new Map([[item.id, { x, y, w, h, rotation: turned }]])).get(item.id);
    if (next === undefined) continue;
    out.push({ op: 'set', id: item.id, props: { x: roundUnit(next.x), y: roundUnit(next.y), w: roundUnit(next.w), h: roundUnit(next.h), ...(next.rotation !== turned ? { rotation: next.rotation === 0 ? null : roundUnit(next.rotation) } : {}) } });
  }
  return out;
};
