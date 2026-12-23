// From a finished gesture to board operations (WB AD-7): a move, resize or turn becomes one `set` per changed item
// with only the keys that changed, a connector's free ends move with it, and an item dropped into or out of a
// section changes its `in`. One gesture is one transaction (one undo step). Pure.

import type { BoardConnectorEnd, BoardItem, BoardOp, BoardProps } from '../../../shared/board/schema.ts';
import type { JsonValue } from '../../../shared/types.ts';
import { boxContains, centerOf, roundUnit, type Frame, type Point } from './geometry.ts';
import type { SelectCommit } from './select-tool.ts';
import { changePoint } from './transform.ts';
import type { ItemTable } from './view-items.ts';
import { frameOffset } from './mindmap/geometry.ts';

const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;

/** A connector's free ends taken through `to`: the props that change, none for an end on an item. */
export const freeEndProps = (item: BoardItem, to: (p: Point) => Point): BoardProps => {
  const props: BoardProps = {};
  const conn = item as BoardItem & { from?: BoardConnectorEnd; to?: BoardConnectorEnd };
  for (const key of ['from', 'to'] as const) {
    const end = conn[key];
    if (!end || typeof end !== 'object' || !('x' in end) || typeof end.x !== 'number' || typeof end.y !== 'number') continue;
    const at = to({ x: end.x, y: end.y });
    // Safe: a free end is JSON read from the file (open keys kept as read); only x and y change.
    props[key] = { ...(end as Record<string, JsonValue>), x: roundUnit(at.x), y: roundUnit(at.y) };
  }
  return props;
};

/** The page's sections that show what they hold, the only drop targets (computed once per commit, not per item). */
export const sectionsOf = (table: ItemTable): string[] =>
  table.order.filter((id) => {
    const item = table.byId.get(id);
    return item?.type === 'section' && item.collapsed !== true;
  });

/** The innermost section (not moving itself) whose box holds `frame`'s centre, or null. */
export const dropContainer = (table: ItemTable, frame: Frame, moving: ReadonlySet<string>, sections: readonly string[] = sectionsOf(table)): string | null => {
  const c = centerOf(frame);
  let best: { id: string; area: number } | null = null;
  for (const id of sections) {
    if (moving.has(id)) continue;
    const item = table.byId.get(id);
    if (!item) continue;
    const f = item.frame;
    if (f.rotation % 360 !== 0) continue;
    if (c.x < f.x || c.x > f.x + f.w || c.y < f.y || c.y > f.y + f.h) continue;
    const area = f.w * f.h;
    if (best === null || area < best.area) best = { id, area };
  }
  return best?.id ?? null;
};

export type CommitInput = {
  commit: SelectCommit;
  table: ItemTable;
  /** The page's items as stored, by id. */
  raw: ReadonlyMap<string, BoardItem>;
  /** Sections not on screen yet (watch the agent build): nothing is dropped into one the user can't see. */
  undrawn?: ReadonlySet<string>;
};

export const opsForCommit = ({ commit, table, raw, undrawn }: CommitInput): BoardOp[] => {
  const ops: BoardOp[] = [];
  const moving = new Set(commit.frames.keys());
  const sections = sectionsOf(table).filter((id) => undrawn?.has(id) !== true);
  for (const [id, frame] of commit.frames) {
    const item = raw.get(id);
    const start = commit.starts.get(id);
    // A group's box is its members': resizing or turning it writes theirs.
    if (!item || !start || (item.type === 'group' && commit.kind !== 'move')) continue;
    let props: BoardProps = {};
    if (item.type === 'connector') {
      const { delta, change } = commit;
      if (delta !== null) props = freeEndProps(item, (p) => ({ x: p.x + delta.dx, y: p.y + delta.dy }));
      else if (change !== undefined) props = freeEndProps(item, (p) => changePoint(change, p));
    } else {
      // A mind map's `x`, `y` is its central topic's corner, not its frame's corner; it only moves, never resizes.
      const map = item.type === 'mindmap' ? frameOffset(item) : null;
      // A section that is only its title is drawn as that strip, whose corner, once turned, is not the stored one: a
      // move takes the stored corner along by as far as the strip went.
      const strip = commit.kind === 'move' && item.type === 'section' && item.hidden === true;
      const x = strip && typeof item.x === 'number' ? roundUnit(item.x + frame.x - start.x) : frame.x;
      const y = strip && typeof item.y === 'number' ? roundUnit(item.y + frame.y - start.y) : frame.y;
      if (!same(frame.x, start.x) || typeof item.x !== 'number') props.x = map === null ? x : roundUnit(x - map.x);
      if (!same(frame.y, start.y) || typeof item.y !== 'number') props.y = map === null ? y : roundUnit(y - map.y);
      if (map === null && (commit.kind === 'resize' || !same(frame.w, start.w) || !same(frame.h, start.h))) {
        props.w = frame.w;
        props.h = frame.h;
        if (item.type === 'text' && !same(frame.w, start.w)) props.width = 'fixed';
      }
      if (map === null && !same(frame.rotation, start.rotation)) props.rotation = frame.rotation === 0 ? null : frame.rotation;
      // A move drops an item into the section under its centre, or out of the one it left.
      if (commit.kind === 'move' && item.type !== 'section' && item.type !== 'group') {
        const current = typeof item.in === 'string' ? item.in : null;
        const container = current !== null ? table.byId.get(current) : undefined;
        const inGroup = container?.type === 'group';
        if (!inGroup && !(current !== null && moving.has(current))) {
          const next = dropContainer(table, frame, moving, sections);
          const still = current !== null && container !== undefined && boxContains(container.frame, { x: centerOf(frame).x, y: centerOf(frame).y, w: 0, h: 0 });
          if (next !== current && !(still && next === null)) props.in = next;
        }
      }
    }
    if (Object.keys(props).length > 0) ops.push({ op: 'set', id, props });
  }
  return ops;
};
