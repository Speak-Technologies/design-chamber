// Where a mind map's topics sit on the board (WB AD-16): the shared tidy layout (`shared/board/mindmap/layout.ts`) with
// the map item's own position added, each topic's laid-out text kept for drawing, and the map's settings read safely
// from agent-written data. The scene, the hit tests, the keys, the drag and the screen reader's tree all read this one
// geometry, so what is drawn is what is clicked.
//
// Text is measured exactly as the shared `measureTopic` measures it (same font, sizes, wrap width and padding; a test
// holds the two together), but the layouts are kept and cached per topic object: an edit to one topic re-measures that
// topic and its ancestors only (the op layer replaces just the path it changed). Text past `TOPIC_DRAW_CHARS` is left
// out before layout: a topic is never taller than `TOPIC_MAX_H`, and that many characters always fill it, so a hostile
// 10,000-character topic costs what a long one does. Pure: no DOM.

import { LINE_HEIGHT, layoutText, type TextLayout } from '../../../../shared/board/fonts/layout.ts';
import { BADGE_H, BADGE_W, layoutMap, TOPIC_MAX_H, TOPIC_MIN_H, TOPIC_MIN_W, TOPIC_SHAPES, TOPIC_TEXT_W, type BranchLine, type MapLayout, type MeasureTopic, type TopicBox } from '../../../../shared/board/mindmap/layout.ts';
import { flattenTopics, type FlatTree } from '../../../../shared/board/mindmap/tree.ts';
import { clipRuns, runsToPlain } from '../../../../shared/board/rich-text.ts';
import { BOARD_MAP_LAYOUTS, type BoardItem, type BoardMapLayout, type RichText, type Topic } from '../../../../shared/board/schema.ts';
import type { Box, Point } from '../geometry.ts';

export type TopicShape = (typeof TOPIC_SHAPES)[number];
export type BranchLines = 'curved' | 'elbow';

export type MapSettings = {
  layout: BoardMapLayout;
  free: boolean;
  lines: BranchLines;
  /** The map's own `topicShape` (a topic's `shape` wins for that topic). */
  shape: TopicShape;
};

/** Characters of a topic's text that are laid out: more never shows (see the header). */
export const TOPIC_DRAW_CHARS = 2_000;

/** Padding inside a topic by shape: the shared layout's table (a test holds them equal). */
export const TOPIC_PADDING: Readonly<Record<TopicShape, { x: number; y: number }>> = Object.freeze({
  none: { x: 6, y: 4 },
  underline: { x: 6, y: 6 },
  rounded: { x: 12, y: 8 },
  pill: { x: 16, y: 8 },
});

/** Text size by depth (the central topic is 1), as the shared layout measures it. */
export const topicTextSize = (depth: number): number => (depth <= 1 ? 20 : depth === 2 ? 16 : 14);

const isShape = (value: unknown): value is TopicShape => typeof value === 'string' && (TOPIC_SHAPES as readonly string[]).includes(value);

/** The map's settings, each read safely: anything unknown is the default. */
export const mapSettings = (item: BoardItem): MapSettings => {
  const layout = (BOARD_MAP_LAYOUTS as readonly unknown[]).includes(item.layout) ? (item.layout as BoardMapLayout) : 'right';
  const style = item.branchStyle;
  const lines: BranchLines = style === 'elbow' || style === 'angle' || style === 'right-angle' ? 'elbow' : 'curved';
  return { layout, free: item.free === true, lines, shape: isShape(item.topicShape) ? item.topicShape : 'rounded' };
};

/** The shape a topic draws with: its own, else the map's. */
export const shapeOf = (topic: Topic, settings: MapSettings): TopicShape => (isShape(topic.shape) ? topic.shape : settings.shape);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text a topic lays out: rich or plain, cut to `TOPIC_DRAW_CHARS`. */
const drawnText = (text: unknown): RichText => {
  if (typeof text === 'string') return text.length > TOPIC_DRAW_CHARS ? text.slice(0, TOPIC_DRAW_CHARS) : text;
  if (!isRecord(text)) return '';
  const rich = text as RichText;
  return runsToPlain(rich).length > TOPIC_DRAW_CHARS ? clipRuns(rich, TOPIC_DRAW_CHARS) : rich;
};

type Measured = { depth: number; shape: string; layout: TextLayout; w: number; h: number };

/** Layouts by topic object (a changed topic is a new object, so the entry simply is not found). */
const measured = new WeakMap<object, Measured>();

/** The layout of a topic's text, cached. `text` overrides the topic's own (the editor measuring what is typed). */
export const topicLayout = (topic: Topic, depth: number, text?: RichText): TextLayout => {
  const style = { font: 'sans' as const, size: topicTextSize(depth), bold: depth <= 1, align: 'center' as const };
  if (text !== undefined) return layoutText(drawnText(text), style, TOPIC_TEXT_W);
  const known = measured.get(topic);
  if (known !== undefined && known.depth === depth) return known.layout;
  return layoutText(drawnText(topic.text), style, TOPIC_TEXT_W);
};

/** A topic's box size from its text layout: what the shared `measureTopic` answers. */
export const sizeFromLayout = (layout: TextLayout, shape: string): { w: number; h: number } => {
  const pad = isShape(shape) ? TOPIC_PADDING[shape] : TOPIC_PADDING.rounded;
  const w = Math.min(TOPIC_TEXT_W, Math.max(0, layout.width)) + pad.x * 2;
  const h = layout.height + pad.y * 2;
  return { w: Math.max(TOPIC_MIN_W, Math.ceil(w)), h: Math.min(TOPIC_MAX_H, Math.max(TOPIC_MIN_H, Math.ceil(h))) };
};

/** The shared layout's `measure`, cached per topic. */
export const cachedMeasure: MeasureTopic = (topic, depth, shape) => {
  const known = measured.get(topic);
  if (known !== undefined && known.depth === depth && known.shape === shape) return { w: known.w, h: known.h };
  const layout = known !== undefined && known.depth === depth ? known.layout : topicLayout(topic, depth);
  const size = sizeFromLayout(layout, shape);
  measured.set(topic, { depth, shape, layout, w: size.w, h: size.h });
  return size;
};

export type TopicGeo = {
  id: string;
  parent: string | null;
  depth: number;
  topic: Topic;
  /** World box. */
  box: Box;
  side: TopicBox['side'];
  /** Index of the first-level branch it is under; -1 for the central topic. */
  branch: number;
  /** Its own colour or the nearest ancestor's; undefined: the branch's palette colour. */
  color: string | undefined;
  shape: TopicShape;
  collapsed: boolean;
  hidden: number;
  /** Counted children, collapsed ones too. */
  children: number;
  badge: Box | null;
  text: TextLayout;
  /** Top left of the text layout, world. */
  textAt: Point;
  /** The text is taller than the topic and is cut. */
  clipped: boolean;
  /** The area inside the padding: the text's clip, and where the editor sits. */
  inner: Box;
};

export type MapGeometry = {
  id: string;
  /** The central topic's top left corner on the board (the map item's `x`, `y`). */
  origin: Point;
  settings: MapSettings;
  /** Visible topics, preorder. */
  topics: TopicGeo[];
  byId: ReadonlyMap<string, TopicGeo>;
  /** Branch lines in world units. */
  edges: BranchLine[];
  /** Everything drawn (topics and badges), world. */
  bounds: Box;
  tree: FlatTree;
  /** How many topics the map has, hidden ones too. */
  count: number;
  layout: MapLayout;
};

const geometries = new WeakMap<object, { x: number; y: number; geo: MapGeometry }>();

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/**
 * The map's geometry with the central topic's corner at `origin` (default: the item's `x`, `y`, else 0, 0). Cached per
 * item object and origin, so the scene, the hit tests and the keys share one computation per change.
 */
export const mapGeometry = (item: BoardItem, origin?: Point): MapGeometry => {
  const at = origin ?? { x: num(item.x, 0), y: num(item.y, 0) };
  const known = geometries.get(item);
  if (known !== undefined && known.x === at.x && known.y === at.y) return known.geo;
  const settings = mapSettings(item);
  const tree = flattenTopics(item.root);
  const layout = layoutMap(item.root, { layout: settings.layout, free: settings.free, topicShape: settings.shape, measure: cachedMeasure });
  const topics: TopicGeo[] = [];
  const byId = new Map<string, TopicGeo>();
  for (const box of layout.boxes) {
    const flat = tree.byId.get(box.id);
    if (flat === undefined) continue;
    const shape = shapeOf(flat.topic, settings);
    const text = topicLayout(flat.topic, box.depth);
    const pad = TOPIC_PADDING[shape];
    const world: Box = { x: at.x + box.x, y: at.y + box.y, w: box.w, h: box.h };
    const inner: Box = { x: world.x + pad.x, y: world.y + pad.y, w: Math.max(0, world.w - pad.x * 2), h: Math.max(0, world.h - pad.y * 2) };
    const minLeft = text.lines.reduce((least, line) => Math.min(least, line.left), Number.POSITIVE_INFINITY);
    const left = Number.isFinite(minLeft) ? minLeft : 0;
    const textAt = { x: world.x + (world.w - text.width) / 2 - left, y: inner.y };
    const geo: TopicGeo = {
      id: box.id,
      parent: box.parent,
      depth: box.depth,
      topic: flat.topic,
      box: world,
      side: box.side,
      branch: box.branch,
      color: box.color,
      shape,
      collapsed: box.collapsed,
      hidden: box.hidden,
      children: flat.childIds.length,
      badge: box.badge === null ? null : { x: at.x + box.badge.x, y: at.y + box.badge.y, w: box.badge.w, h: box.badge.h },
      text,
      textAt,
      clipped: text.height > inner.h + 0.5,
      inner,
    };
    topics.push(geo);
    byId.set(geo.id, geo);
  }
  const edges = layout.edges.map((edge) => ({ ...edge, ax: edge.ax + at.x, ay: edge.ay + at.y, bx: edge.bx + at.x, by: edge.by + at.y }));
  const bounds: Box = topics.length === 0 ? { x: at.x, y: at.y, w: TOPIC_MIN_W, h: TOPIC_MIN_H } : { x: at.x + layout.bounds.x, y: at.y + layout.bounds.y, w: layout.bounds.w, h: layout.bounds.h };
  const geo: MapGeometry = { id: item.id, origin: at, settings, topics, byId, edges, bounds, tree, count: tree.list.length, layout };
  geometries.set(item, { x: at.x, y: at.y, geo });
  return geo;
};

/** How far the map's box starts from its central topic's corner: a move of the box moves the map by the same amount. */
export const frameOffset = (item: BoardItem): Point => {
  const geo = mapGeometry(item, { x: 0, y: 0 });
  return { x: geo.bounds.x, y: geo.bounds.y };
};

/** The `x`, `y` that draw an item at `frame`: a mind map's are its central topic's corner, any other item's its frame's. */
export const positionAt = (item: BoardItem, frame: Point): Point => {
  if (item.type !== 'mindmap') return { x: frame.x, y: frame.y };
  const from = frameOffset(item);
  return { x: frame.x - from.x, y: frame.y - from.y };
};

const inside = (box: Box, p: Point, slop = 0): boolean => p.x >= box.x - slop && p.x <= box.x + box.w + slop && p.y >= box.y - slop && p.y <= box.y + box.h + slop;

/** The topic under a world point, the deepest drawn last winning; `slop` board units of tolerance. */
export const topicAt = (geo: MapGeometry, p: Point, slop = 0): TopicGeo | null => {
  if (!inside(geo.bounds, p, slop + BADGE_W)) return null;
  for (let n = geo.topics.length - 1; n >= 0; n -= 1) {
    const topic = geo.topics[n];
    if (topic !== undefined && inside(topic.box, p, slop)) return topic;
  }
  return null;
};

/** The collapsed topic whose `+N` badge is under a world point. */
export const badgeAt = (geo: MapGeometry, p: Point, slop = 0): TopicGeo | null => {
  for (const topic of geo.topics) if (topic.badge !== null && inside(topic.badge, p, slop)) return topic;
  return null;
};

/** Where a topic's collapse toggle sits (world): just past the edge its children leave from. Null for a leaf. */
export const togglePoint = (geo: MapGeometry, topic: TopicGeo, gap: number): Point | null => {
  if (topic.children === 0 || topic.collapsed) return null;
  const down = geo.settings.layout === 'down';
  const b = topic.box;
  if (down) return { x: b.x + b.w / 2, y: b.y + b.h + gap };
  // The central topic of a both-sides map has children on each side; its toggle sits on the right.
  if (topic.side === 'left') return { x: b.x - gap, y: b.y + b.h / 2 };
  return { x: b.x + b.w + gap, y: b.y + b.h / 2 };
};

/** A text box for the editor: the topic's inner box for typed `text`, grown as the shared layout would grow it. */
export const typedBox = (topic: TopicGeo, text: RichText): { inner: Box; box: Box; layout: TextLayout } => {
  const layout = topicLayout(topic.topic, topic.depth, text);
  const size = sizeFromLayout(layout, topic.shape);
  const pad = TOPIC_PADDING[topic.shape];
  // The topic grows away from its parent: to the right on the right side, to the left on the left, down in an org chart.
  const x = topic.side === 'left' ? topic.box.x + topic.box.w - size.w : topic.box.x;
  const box: Box = { x, y: topic.box.y + (topic.box.h - size.h) / 2, w: size.w, h: size.h };
  const inner: Box = { x: box.x + pad.x, y: box.y + pad.y, w: Math.max(TOPIC_MIN_W - pad.x * 2, box.w - pad.x * 2), h: Math.max(layout.size * LINE_HEIGHT, box.h - pad.y * 2) };
  return { inner, box, layout };
};

/** The badge's words: "+12". */
export const badgeLabel = (hidden: number): string => `+${hidden > 999 ? '999' : String(hidden)}`;

export { BADGE_H, BADGE_W };
