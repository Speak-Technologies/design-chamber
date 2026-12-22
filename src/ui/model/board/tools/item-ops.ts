// Delete and duplicate as board operations (requirement spec "Selection model"; WB AD-7): one transaction each, so
// one undo step. Deleting a section deletes what it holds; connectors to a deleted item stay, that end freed where it
// was drawn (AD-17). Duplicating copies the items with fresh ids, keeps the copies of a section's contents inside
// the copy, and joins a copied connector to the copies of its ends when they were copied too. Pure.

import { BOARD_COORD_MAX } from '../../../../shared/limits.ts';
import type { BoardItem, BoardOp, BoardPage } from '../../../../shared/board/schema.ts';
import { widgetKind } from '../../../../shared/board/widgets.ts';
import type { JsonObject, JsonValue } from '../../../../shared/types.ts';
import { roundUnit, type Point } from '../geometry.ts';
import { positionAt } from '../mindmap/geometry.ts';
import { newId } from './create.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `ids` and everything held by them (by `in`, at any depth), in the page's z-order. Cycles cannot loop. */
export const withContents = (page: BoardPage, ids: Iterable<string>): string[] => {
  const members = new Map<string, string[]>();
  for (const item of page.items) {
    if (typeof item.in !== 'string') continue;
    const list = members.get(item.in) ?? [];
    list.push(item.id);
    members.set(item.in, list);
  }
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || out.has(id)) continue;
    out.add(id);
    for (const child of members.get(id) ?? []) stack.push(child);
  }
  return page.items.map((item) => item.id).filter((id) => out.has(id));
};

/** Where a connector's end is drawn now, or null when that is not known. */
export type DrawnEnd = (connector: BoardItem, end: 'from' | 'to') => Point | null;

/**
 * For connectors that stay when `removed` items go: each end on a removed item becomes a free point where it was
 * drawn, so the line stays put. Goes before the removes in the same transaction, so one undo brings both back.
 */
export const freeEndOps = (page: BoardPage, removed: ReadonlySet<string>, drawn: DrawnEnd): BoardOp[] => {
  const ops: BoardOp[] = [];
  for (const item of page.items) {
    if (item.type !== 'connector' || removed.has(item.id)) continue;
    const props: Record<string, JsonValue> = {};
    for (const key of ['from', 'to'] as const) {
      const end = item[key];
      if (!isRecord(end) || typeof end.item !== 'string' || !removed.has(end.item)) continue;
      const at = drawn(item, key);
      if (at !== null) props[key] = { x: roundUnit(at.x), y: roundUnit(at.y) };
    }
    if (Object.keys(props).length > 0) ops.push({ op: 'set', id: item.id, props });
  }
  return ops;
};

/** Remove the unlocked items among `ids` and what they hold (a locked item inside a section goes with the section). */
export const deleteOps = (page: BoardPage, ids: readonly string[], drawn?: DrawnEnd): BoardOp[] => {
  const byId = new Map(page.items.map((item) => [item.id, item]));
  const roots = ids.filter((id) => byId.has(id) && byId.get(id)?.lock !== true);
  // A locked item a deleted section holds is kept (with what it holds) and moves out to the nearest container that
  // stays, or the page.
  const doomed = new Set(withContents(page, roots));
  const kept = new Set<string>();
  for (const id of doomed) if (byId.get(id)?.lock === true) for (const inner of withContents(page, [id])) kept.add(inner);
  const removed = new Set([...doomed].filter((id) => !kept.has(id)));
  const parentOf = (id: string): string | null => {
    const parent = byId.get(id)?.in;
    return typeof parent === 'string' && byId.has(parent) ? parent : null;
  };
  const released: BoardOp[] = [];
  for (const id of kept) {
    const parent = parentOf(id);
    if (parent === null || !removed.has(parent)) continue;
    let home: string | null = parent;
    const seen = new Set<string>();
    while (home !== null && removed.has(home) && !seen.has(home)) {
      seen.add(home);
      home = parentOf(home);
    }
    released.push({ op: 'set', id, props: { in: home } });
  }
  // Top-most first, so an undo puts them back in their order.
  const removes: BoardOp[] = page.items
    .map((item) => item.id)
    .filter((id) => removed.has(id))
    .reverse()
    .map((id) => ({ op: 'remove', id }));
  return [...released, ...(drawn === undefined ? [] : freeEndOps(page, removed, drawn)), ...removes];
};

const shiftNumber = (value: unknown, by: number): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? roundUnit(Math.max(-BOARD_COORD_MAX, Math.min(BOARD_COORD_MAX, value + by))) : undefined);

/** A deep copy of a JSON value read from the file (open keys kept). */
const copyJson = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value ?? null)) as JsonValue;

export type DuplicateResult = { ops: BoardOp[]; ids: string[] };

/**
 * Copies of the unlocked items among `ids` and what they hold, `offset` away, placed just above the top-most original.
 * `taken` is the board's id check (ids are unique across pages). `frameOf` is where an item is drawn: the copy of one
 * the file gives no position starts from there.
 */
export const duplicateOps = (
  page: BoardPage,
  ids: readonly string[],
  offset: { dx: number; dy: number },
  taken: (id: string) => boolean,
  frameOf: (id: string) => Point | undefined = () => undefined,
): DuplicateResult => {
  const byId = new Map(page.items.map((item) => [item.id, item]));
  const roots = ids.filter((id) => byId.has(id) && byId.get(id)?.lock !== true);
  const all = withContents(page, roots);
  if (all.length === 0) return { ops: [], ids: [] };
  const fresh = new Set<string>();
  const idOf = new Map<string, string>();
  for (const id of all) {
    const item = byId.get(id);
    const base = (item?.type ?? 'item').replace(/[^A-Za-z0-9_-]/g, '') || 'item';
    const next = newId(base, (candidate) => taken(candidate) || fresh.has(candidate));
    fresh.add(next);
    idOf.set(id, next);
  }
  const top = Math.max(...all.map((id) => page.items.findIndex((item) => item.id === id)));
  const ops: BoardOp[] = [];
  const copies: string[] = [];
  all.forEach((id, n) => {
    const item = byId.get(id) as BoardItem;
    const copy = copyJson(item) as JsonObject;
    copy.id = idOf.get(id) ?? id;
    delete copy.lock;
    if (copy.by === 'agent') copy.by = 'user';
    if (typeof item.in === 'string') {
      const parent = idOf.get(item.in);
      if (parent !== undefined) copy.in = parent;
    }
    // A counter follows the section it counts when that was copied too.
    if (widgetKind(item) === 'counter' && typeof copy.section === 'string') copy.section = idOf.get(copy.section) ?? copy.section;
    if (item.type === 'connector') {
      for (const key of ['from', 'to'] as const) {
        const end = (item as Record<string, unknown>)[key];
        if (!isRecord(end)) continue;
        const next = { ...(copyJson(end) as JsonObject) };
        if (typeof end.item === 'string') {
          const moved = idOf.get(end.item);
          if (moved !== undefined) next.item = moved;
        } else {
          const x = shiftNumber(end.x, offset.dx);
          const y = shiftNumber(end.y, offset.dy);
          if (x !== undefined) next.x = x;
          if (y !== undefined) next.y = y;
        }
        copy[key] = next;
      }
    } else {
      const frame = Number.isFinite(item.x) && Number.isFinite(item.y) ? undefined : frameOf(id);
      const from = frame === undefined ? item : positionAt(item, frame);
      const x = shiftNumber(from.x, offset.dx);
      const y = shiftNumber(from.y, offset.dy);
      if (x !== undefined) copy.x = x;
      if (y !== undefined) copy.y = y;
    }
    ops.push({ op: 'add', page: page.id, item: copy, index: top + 1 + n });
    if (roots.includes(id)) copies.push(copy.id as string);
  });
  return { ops, ids: copies };
};
