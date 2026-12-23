// Where an arrow key takes the selection in a mind map (requirement spec: "left to parent, right to first child, up and
// down to siblings"), read on the map as drawn: on the left side of a both-sides map the arrows mirror (left goes to
// the child, right back to the parent), in an org chart (down) up goes to the parent, down to the first child and left
// and right along the siblings, and from the central topic of a both-sides map each arrow goes to that side. Up and
// down among siblings go to the nearest one that way on the same side, so the two sides of the central topic are never
// mixed. A collapsed topic has no child to go to. Pure.

import type { MapDirection } from './keys.ts';
import type { MapGeometry, TopicGeo } from './geometry.ts';

const centre = (topic: TopicGeo): { x: number; y: number } => ({ x: topic.box.x + topic.box.w / 2, y: topic.box.y + topic.box.h / 2 });

const childrenOf = (geo: MapGeometry, topic: TopicGeo): TopicGeo[] => {
  if (topic.collapsed) return [];
  const flat = geo.tree.byId.get(topic.id);
  if (flat === undefined) return [];
  return flat.childIds.map((id) => geo.byId.get(id)).filter((child): child is TopicGeo => child !== undefined);
};

/** The sibling nearest `topic` in `direction` along the cross axis, on the same side. */
const sibling = (geo: MapGeometry, topic: TopicGeo, direction: 'before' | 'after', vertical: boolean): TopicGeo | null => {
  const parent = topic.parent === null ? undefined : geo.byId.get(topic.parent);
  if (parent === undefined) return null;
  const here = centre(topic);
  let best: { topic: TopicGeo; d: number } | null = null;
  for (const other of childrenOf(geo, parent)) {
    if (other.id === topic.id || other.side !== topic.side) continue;
    const c = centre(other);
    const d = vertical ? c.y - here.y : c.x - here.x;
    if (direction === 'after' ? d <= 0 : d >= 0) continue;
    if (best === null || Math.abs(d) < best.d) best = { topic: other, d: Math.abs(d) };
  }
  return best?.topic ?? null;
};

/** The first child on one side (the central topic of a both-sides map), else the first child. */
const firstChild = (geo: MapGeometry, topic: TopicGeo, side: TopicGeo['side'] | null): TopicGeo | null => {
  const kids = childrenOf(geo, topic);
  if (side === null) return kids[0] ?? null;
  return kids.find((kid) => kid.side === side) ?? null;
};

/** The topic an arrow goes to from `id`, or null when there is none that way. */
export const topicToward = (geo: MapGeometry, id: string, direction: MapDirection): string | null => {
  const topic = geo.byId.get(id);
  if (topic === undefined) return null;
  const parent = topic.parent === null ? null : (geo.byId.get(topic.parent) ?? null);
  if (geo.settings.layout === 'down') {
    if (direction === 'up') return parent?.id ?? null;
    if (direction === 'down') return firstChild(geo, topic, null)?.id ?? null;
    return sibling(geo, topic, direction === 'left' ? 'before' : 'after', false)?.id ?? null;
  }
  if (direction === 'up' || direction === 'down') return sibling(geo, topic, direction === 'up' ? 'before' : 'after', true)?.id ?? null;
  if (topic.side === 'center') {
    const side = geo.settings.layout === 'both' ? (direction === 'left' ? 'left' : 'right') : direction === 'right' ? null : 'none';
    if (side === 'none') return null;
    return firstChild(geo, topic, side)?.id ?? null;
  }
  const outward = topic.side === 'left' ? 'left' : 'right';
  if (direction === outward) return firstChild(geo, topic, null)?.id ?? null;
  return parent?.id ?? null;
};
