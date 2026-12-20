// Dragging a topic (requirement spec "Rearrange", WB AD-16): where it would land and the one transaction that lands it.
// Over the middle of another topic it becomes that topic's last child (the target highlights); over the top or bottom
// quarter of a topic (left or right quarter in an org chart) it goes in among that topic's siblings, before or after
// it (a line shows where); let go away from the map on empty board and it leaves as a new mind map. In free layout a
// drop that is none of these keeps the topic where it was let go. Never into itself or its own branch. Every landing
// is built by the shared gesture builders (`moveTopic`, `detachTopic`); the free-layout place is a `topic-set` of the
// topic's `x`, `y` (from the central topic's corner, as the layout reads them). Pure.

import { detachTopic, isAncestor, moveTopic, type MapRef, type TopicEdit } from '../../../../shared/board/mindmap/tree.ts';
import type { BoardId } from '../../../../shared/board/schema.ts';
import type { Box, Point } from '../geometry.ts';
import type { MapGeometry, TopicGeo } from './geometry.ts';

/** How far outside the map's box a drop counts as "away from the map" (board units). */
export const DETACH_MARGIN = 72;

export type DropTarget =
  | { kind: 'child'; target: string }
  | { kind: 'between'; target: string; parent: string; where: 'before' | 'after'; index: number; line: { a: Point; b: Point } }
  | { kind: 'detach'; at: Point }
  | { kind: 'place'; at: Point }
  | { kind: 'none' };

const inside = (box: Box, p: Point): boolean => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;

/** The topic under `p` that the dragged topic may go to (not itself, nothing in its branch). */
const candidateAt = (geo: MapGeometry, dragged: string, p: Point): TopicGeo | null => {
  for (let n = geo.topics.length - 1; n >= 0; n -= 1) {
    const topic = geo.topics[n];
    if (topic === undefined || !inside(topic.box, p)) continue;
    if (isAncestor(geo.tree, dragged, topic.id)) return null;
    return topic;
  }
  return null;
};

/**
 * Where a topic dragged to world point `p` lands. `topLeft` is where the dragged topic's box would be (its corner, kept
 * at the grab offset), used for a free-layout place.
 */
export const dropTarget = (geo: MapGeometry, dragged: string, p: Point, topLeft: Point = p): DropTarget => {
  const moving = geo.byId.get(dragged);
  if (moving === undefined || moving.parent === null) return { kind: 'none' };
  const over = candidateAt(geo, dragged, p);
  const down = geo.settings.layout === 'down';
  if (over !== null) {
    const b = over.box;
    const t = down ? (p.x - b.x) / Math.max(1, b.w) : (p.y - b.y) / Math.max(1, b.h);
    if (over.parent !== null && (t < 0.25 || t > 0.75)) {
      const parent = geo.tree.byId.get(over.parent);
      if (parent !== undefined) {
        const where = t < 0.25 ? 'before' : 'after';
        const siblings = parent.childIds.filter((id) => id !== dragged);
        const at = siblings.indexOf(over.id);
        const index = where === 'before' ? at : at + 1;
        const line = down
          ? { a: { x: where === 'before' ? b.x - 6 : b.x + b.w + 6, y: b.y }, b: { x: where === 'before' ? b.x - 6 : b.x + b.w + 6, y: b.y + b.h } }
          : { a: { x: b.x, y: where === 'before' ? b.y - 6 : b.y + b.h + 6 }, b: { x: b.x + b.w, y: where === 'before' ? b.y - 6 : b.y + b.h + 6 } };
        return { kind: 'between', target: over.id, parent: over.parent, where, index, line };
      }
    }
    if (over.id === moving.parent && !geo.settings.free) return { kind: 'none' };
    return { kind: 'child', target: over.id };
  }
  const b = geo.bounds;
  const away = p.x < b.x - DETACH_MARGIN || p.x > b.x + b.w + DETACH_MARGIN || p.y < b.y - DETACH_MARGIN || p.y > b.y + b.h + DETACH_MARGIN;
  if (away) return { kind: 'detach', at: topLeft };
  if (geo.settings.free) return { kind: 'place', at: topLeft };
  return { kind: 'none' };
};

export type DropContext = {
  map: MapRef & { layout?: string };
  page: BoardId;
  /** A fresh id for a detached map. */
  newMapId: () => BoardId;
};

/** The edit a drop makes: one transaction, or a sentence when it can't be done, or nothing for `none`. */
export const dropEdit = (geo: MapGeometry, dragged: string, target: DropTarget, ctx: DropContext): TopicEdit => {
  switch (target.kind) {
    case 'child':
      return moveTopic(ctx.map, dragged, target.target);
    case 'between':
      return moveTopic(ctx.map, dragged, target.parent, target.index);
    case 'detach':
      return detachTopic(ctx.map, dragged, ctx.page, ctx.newMapId(), { x: Math.round(target.at.x), y: Math.round(target.at.y) });
    case 'place':
      return placeTopic(geo, ctx.map, dragged, target.at);
    case 'none':
      return { ok: true, ops: [], select: dragged };
  }
};

/** Free layout: the topic's stored position, from the central topic's corner. */
export const placeTopic = (geo: MapGeometry, map: MapRef, id: string, at: Point): TopicEdit => {
  if (!geo.byId.has(id)) return { ok: false, message: "That topic isn’t in this mind map any more." };
  const x = Math.round(at.x - geo.origin.x);
  const y = Math.round(at.y - geo.origin.y);
  return { ok: true, ops: [{ op: 'topic-set', map: map.id, id, props: { x, y } }], select: id };
};
