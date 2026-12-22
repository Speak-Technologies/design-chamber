// What the view knows about each item to hit, select and move it (WB AD-14): its frame, the shape a click is tested
// against, its z-order, lock and container. Built from the board page and the geometry the scene resolved (the
// scene places items that have no position, AD-6). Pure.

import type { Box, Frame, Point } from './geometry.ts';

/** The outline a click is tested against. Lines and strokes are hit within a distance, sections by their title strip. */
export type HitShape =
  | { kind: 'box' }
  | { kind: 'ellipse' }
  | { kind: 'diamond' }
  /** A connector or a stroke: board-unit points and the drawn width. */
  | { kind: 'line'; points: readonly Point[]; width: number }
  /** A section: the title strip above the box is its handle; the inside is hit only where nothing else is. */
  | { kind: 'section'; title: Box }
  /** A group: it draws nothing, so a click never lands on it (its members are hit and the group stands for them). */
  | { kind: 'none' };

export type ViewItem = {
  id: string;
  type: string;
  frame: Frame;
  /** The axis-aligned box around everything the item draws (its frame, a section's title, a connector's path). */
  aabb: Box;
  /** Index in the page's `items` (z-order, bottom first). */
  z: number;
  locked: boolean;
  /** The section or group that holds it, when that container exists on the page. */
  parent: string | null;
  hit: HitShape;
  /** Connectors only: the items its ends attach to. */
  ends?: readonly string[];
  /** Connectors only: the box behind the label, which the selection outline leaves clear. */
  labelBox?: Box;
  /** A section that hides what it holds: only its title strip is drawn, so it has no handles and takes nothing in. */
  collapsed?: boolean;
};

/**
 * Whether the item can be resized and turned (a connector follows its ends; W1 draws no handles on it; a mind map's
 * size is its layout's, so it only moves).
 */
export const isFramed = (item: ViewItem): boolean => item.hit.kind !== 'line' && item.type !== 'mindmap';

/** Minimum size by type when resizing (board units). */
export const minSizeOf = (type: string): { w: number; h: number } => {
  switch (type) {
    case 'sticky':
      return { w: 40, h: 40 };
    case 'section':
      return { w: 120, h: 80 };
    case 'text':
      return { w: 24, h: 12 };
    case 'widget':
      return { w: 200, h: 120 };
    default:
      return { w: 8, h: 8 };
  }
};

/** Sticky notes and drawings keep their shape when resized from a corner (Shift frees them). */
export const keepsAspect = (type: string): boolean => type === 'sticky' || type === 'illustration';

export type ItemTable = {
  byId: ReadonlyMap<string, ViewItem>;
  /** Ids bottom first. */
  order: readonly string[];
  /** Container id → direct members. */
  members: ReadonlyMap<string, readonly string[]>;
  /** Item id → connectors attached to it. */
  attached: ReadonlyMap<string, readonly string[]>;
};

export const buildItemTable = (items: readonly ViewItem[]): ItemTable => {
  const byId = new Map<string, ViewItem>();
  const order: string[] = [];
  for (const item of items) {
    if (byId.has(item.id)) continue;
    byId.set(item.id, item);
    order.push(item.id);
  }
  const members = new Map<string, string[]>();
  const attached = new Map<string, string[]>();
  for (const id of order) {
    const item = byId.get(id);
    if (!item) continue;
    if (item.parent !== null && byId.has(item.parent)) {
      const list = members.get(item.parent) ?? [];
      list.push(id);
      members.set(item.parent, list);
    }
    for (const end of item.ends ?? []) {
      const list = attached.get(end) ?? [];
      if (!list.includes(id)) list.push(id);
      attached.set(end, list);
    }
  }
  return { byId, order, members, attached };
};

/** Every item held by `ids`, at any depth, `ids` included; cycles cannot loop (each id is visited once). */
export const withDescendants = (table: ItemTable, ids: Iterable<string>): Set<string> => {
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || out.has(id) || !table.byId.has(id)) continue;
    out.add(id);
    for (const child of table.members.get(id) ?? []) stack.push(child);
  }
  return out;
};

/**
 * What a resize or a turn of `ids` moves: each item, and everything a group among them holds. A section that is only its
 * title is left out, as its box is not the one it stores (`hiddenChangeOps` moves that).
 */
export const withGroupMembers = (table: ItemTable, ids: Iterable<string>): Set<string> => {
  const out = new Set<string>();
  for (const id of ids) {
    if (table.byId.get(id)?.type !== 'group') out.add(id);
    else for (const member of withDescendants(table, [id])) if (table.byId.get(member)?.collapsed !== true) out.add(member);
  }
  // Bottom first, as the page lists them.
  return new Set(table.order.filter((id) => out.has(id)));
};

/** The chain of containers above `id`, nearest first. */
export const ancestorsOf = (table: ItemTable, id: string): string[] => {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let at = table.byId.get(id)?.parent ?? null;
  while (at !== null && !seen.has(at)) {
    seen.add(at);
    out.push(at);
    at = table.byId.get(at)?.parent ?? null;
  }
  return out;
};
