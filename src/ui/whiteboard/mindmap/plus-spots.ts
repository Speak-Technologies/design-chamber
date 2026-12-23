// Where the selected topic's + buttons go (desktop): each sits on the side the new topic will appear, in the gap the
// layout leaves, so it covers no neighbour. A child goes past the topic (past its collapse toggle or +N badge), a sibling
// on the corner by the parent's side, under the topic (beside it in an org chart). Screen px. Pure but for the layout.

import { H_GAP, V_GAP } from '../../../shared/board/mindmap/layout.ts';
import type { BoardItem, Topic } from '../../../shared/board/schema.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import { mapGeometry, type MapGeometry, type TopicGeo } from '../../model/board/mindmap/geometry.ts';
import { TOGGLE_GAP, TOGGLE_PX } from './map-overlay.ts';

export type PlusSpots = { child: Point; childSize: number; sibling: Point | null; size: number };

/** Below this zoom a topic is too small to put buttons round; the keys still work. */
const MIN_SCALE = 0.45;
/** The room kept between the child button and what it sits past. */
const CLEAR = 1;

const centralSides = new WeakMap<BoardItem, 'left' | 'right'>();

/** The side the central topic's next branch lands on in a map that grows both ways. */
const nextSide = (item: BoardItem): 'left' | 'right' => {
  const known = centralSides.get(item);
  if (known !== undefined) return known;
  const root = item.root as Topic;
  const probe = '__next';
  const geo = mapGeometry({ ...item, root: { ...root, children: [...(root.children ?? []), { id: probe, text: '' }] } } as BoardItem);
  const side = geo.byId.get(probe)?.side === 'left' ? 'left' : 'right';
  centralSides.set(item, side);
  return side;
};

export const plusSpots = (item: BoardItem, geo: MapGeometry, topic: TopicGeo, box: Box, scale: number): PlusSpots | null => {
  if (scale < MIN_SCALE) return null;
  // How far past the topic's edge the toggle or the badge reaches.
  const past = topic.children === 0 ? 0 : topic.collapsed ? 36 * scale : TOGGLE_GAP * scale + TOGGLE_PX;
  // The child button shrinks to stay inside the gap to the next column (none to stay inside past a badge).
  const childSize = Math.round(Math.max(14, Math.min(22, topic.collapsed ? 22 : H_GAP * scale - past - CLEAR * 2)));
  const off = past + CLEAR + childSize / 2;
  const size = Math.round(Math.max(14, Math.min(18, (V_GAP * scale - 1) * 2)));
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const main = topic.parent !== null;
  if (geo.settings.layout === 'down') {
    return { child: { x: cx, y: box.y + box.h + off }, childSize, sibling: main ? { x: box.x + box.w, y: cy } : null, size };
  }
  const side = topic.side === 'left' ? 'left' : topic.side === 'center' && geo.settings.layout === 'both' ? nextSide(item) : 'right';
  return {
    child: { x: side === 'left' ? box.x - off : box.x + box.w + off, y: cy },
    childSize,
    sibling: main ? { x: side === 'left' ? box.x + box.w : box.x, y: box.y + box.h } : null,
    size,
  };
};
