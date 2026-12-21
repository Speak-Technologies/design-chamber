// What a mind map draws (WB AD-16 "Look"): branch lines, topic shapes, topic text and the `+N` badges of collapsed
// topics, as the shared scene's primitives (`ScenePrim`), so the canvas backend draws them like any other item and
// every string stays canvas text. The primitives come in parts, one per topic (its incoming line, its shape, its text,
// its badge) with the box they cover: the renderer draws only the parts that meet the tile or view it is drawing,
// which keeps a 500-topic map as cheap as the corner of it on screen.
//
// Colours: each first-level branch takes the next block colour in palette order (white left out), passed down its
// branch; a topic's own `color` wins for it and what is under it. The central topic is filled with the board's ink
// and its words take the ink that reads on it; first-level topics take the branch's block fill; deeper topics its
// tint with a fine edge. Lines take the branch's edge colour. Every fill and ink pair comes from `look.inkOn`, so the
// contrast rule of the look holds. Pure.

import { LINE_HEIGHT, layoutText, type TextLayout } from '../../../../shared/board/fonts/layout.ts';
import type { FaceId } from '../../../../shared/board/fonts/faces.ts';
import { H_GAP } from '../../../../shared/board/mindmap/layout.ts';
import type { PathCommand, Paint, SceneLook, ScenePrim, Stroke } from '../../../../shared/board/scene/build.ts';
import { BLOCK_COLOURS } from '../../../../shared/board/scene/look.ts';
import type { Box } from '../geometry.ts';
import { badgeLabel, type MapGeometry, type TopicGeo } from './geometry.ts';

/** Branch colours in order: the block palette without white (it does not read as a branch on a light board). */
export const BRANCH_COLOURS: readonly string[] = Object.freeze(BLOCK_COLOURS.filter((name) => name !== 'white'));

/** The colour name a topic's branch is drawn in, or undefined for the central topic. */
export const branchColour = (topic: Pick<TopicGeo, 'color' | 'branch'>): string | undefined => {
  if (topic.color !== undefined && topic.color !== '') return topic.color;
  if (topic.branch < 0) return undefined;
  return BRANCH_COLOURS[topic.branch % BRANCH_COLOURS.length];
};

export type TopicPaint = { fill: Paint | null; stroke: Stroke | null; ink: Paint; line: Paint; underline: boolean; radius: number };

/** How one topic is painted. */
export const topicPaint = (topic: TopicGeo, look: SceneLook): TopicPaint => {
  const colour = branchColour(topic);
  const line = look.paint(colour, 'line');
  const box = topic.box;
  if (topic.depth <= 1) {
    const radius = topic.shape === 'pill' ? box.h / 2 : 10;
    // Forced colours (the look has an edge): the board's colour inside, the text colour for the edge and words, as a
    // sticky is drawn. The ink fill would take the text colour and so would its words.
    if (look.edge !== undefined) return { fill: look.background, stroke: { paint: look.edge, width: 2 }, ink: look.paint(undefined, 'text'), line, underline: false, radius };
    const fill = look.paint(undefined, 'text');
    return { fill, stroke: null, ink: look.inkOn(fill), line, underline: false, radius: topic.shape === 'pill' ? box.h / 2 : 10 };
  }
  if (topic.shape === 'none' || topic.shape === 'underline') {
    return { fill: null, stroke: null, ink: look.paint(undefined, 'text'), line, underline: topic.shape === 'underline', radius: 0 };
  }
  const radius = topic.shape === 'pill' ? box.h / 2 : 8;
  if (topic.depth === 2) {
    const fill = look.paint(colour, 'sticky');
    return { fill, stroke: null, ink: look.inkOn(fill), line, underline: false, radius };
  }
  const fill = look.paint(colour, 'section');
  return { fill, stroke: { paint: look.paint(colour, 'section-line'), width: 1 }, ink: look.inkOn(fill), line, underline: false, radius };
};

/** The point a branch line leaves a topic from or arrives at: an underlined topic is joined at its underline. */
const joinY = (topic: TopicGeo, fallback: number): number => (topic.shape === 'underline' && topic.depth > 1 ? topic.box.y + topic.box.h : fallback);

/** One branch line's path: a smooth S, or a right angle with the bend halfway along the gap. */
export const branchPath = (from: TopicGeo, to: TopicGeo, axis: 'h' | 'v', lines: 'curved' | 'elbow'): PathCommand[] => {
  if (axis === 'v') {
    const below = to.box.y >= from.box.y;
    const ax = from.box.x + from.box.w / 2;
    const ay = below ? from.box.y + from.box.h : from.box.y;
    const bx = to.box.x + to.box.w / 2;
    const by = below ? to.box.y : to.box.y + to.box.h;
    if (lines === 'elbow') {
      const my = ay + (below ? H_GAP / 2 : -H_GAP / 2);
      return [['M', ax, ay], ['L', ax, my], ['L', bx, my], ['L', bx, by]];
    }
    const dy = (by - ay) / 2;
    return [['M', ax, ay], ['C', ax, ay + dy, bx, by - dy, bx, by]];
  }
  const right = to.box.x + to.box.w / 2 >= from.box.x + from.box.w / 2;
  const ax = right ? from.box.x + from.box.w : from.box.x;
  const ay = joinY(from, from.box.y + from.box.h / 2);
  const bx = right ? to.box.x : to.box.x + to.box.w;
  const by = joinY(to, to.box.y + to.box.h / 2);
  if (lines === 'elbow') {
    const mx = ax + (right ? H_GAP / 2 : -H_GAP / 2);
    return [['M', ax, ay], ['L', mx, ay], ['L', mx, by], ['L', bx, by]];
  }
  const dx = (bx - ax) / 2;
  return [['M', ax, ay], ['C', ax + dx, ay, bx - dx, by, bx, by]];
};

const pathBox = (commands: readonly PathCommand[]): Box | null => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of commands) {
    for (let i = 1; i + 1 < c.length; i += 2) {
      const x = c[i] as number;
      const y = c[i + 1] as number;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
};

const union = (a: Box, b: Box | null): Box => {
  if (b === null) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });

export type MapPart = { box: Box; prims: ScenePrim[] };

export type MapScene = { parts: MapPart[]; faces: FaceId[] };

export type MapSceneOptions = {
  /** The topic whose text editor is open: its words are left out (the editor shows them). */
  editing?: string | null;
};

const badgeLayouts = new Map<string, TextLayout>();
const BADGE_TEXT = 12;
const badgeLayout = (label: string): TextLayout => {
  const known = badgeLayouts.get(label);
  if (known !== undefined) return known;
  const made = layoutText(label, { font: 'sans', size: BADGE_TEXT, bold: true, align: 'center' }, null);
  if (badgeLayouts.size > 200) badgeLayouts.clear();
  badgeLayouts.set(label, made);
  return made;
};

/** Every primitive of a map, in parts, from its geometry. */
export const mapScene = (geo: MapGeometry, look: SceneLook, options: MapSceneOptions = {}): MapScene => {
  const faces = new Set<FaceId>();
  const parts: MapPart[] = [];
  const axis: 'h' | 'v' = geo.settings.layout === 'down' ? 'v' : 'h';
  for (const topic of geo.topics) {
    const prims: ScenePrim[] = [];
    let box = topic.box;
    const paint = topicPaint(topic, look);
    // The line in from the parent, under the topic.
    const parent = topic.parent === null ? undefined : geo.byId.get(topic.parent);
    if (parent !== undefined) {
      const commands = branchPath(parent, topic, axis, geo.settings.lines);
      const width = topic.depth === 2 ? 2.5 : 2;
      prims.push({ kind: 'path', commands, stroke: { paint: paint.line, width } });
      box = union(box, pathBox(commands));
    }
    if (paint.fill !== null || paint.stroke !== null) {
      prims.push({ kind: 'rect', ...topic.box, radius: paint.radius, ...(paint.fill !== null ? { fill: paint.fill } : {}), ...(paint.stroke !== null ? { stroke: paint.stroke } : {}) });
    }
    if (paint.underline) {
      const y = topic.box.y + topic.box.h;
      prims.push({ kind: 'path', commands: [['M', topic.box.x, y], ['L', topic.box.x + topic.box.w, y]], stroke: { paint: paint.line, width: 2 } });
    }
    if (options.editing !== topic.id && topic.text.lines.length > 0) {
      for (const face of topic.text.faces) faces.add(face);
      const text: ScenePrim = { kind: 'text', x: topic.textAt.x, y: topic.textAt.y, layout: topic.text, paint: paint.ink, linkPaint: look.link, ...(topic.depth <= 1 ? { title: true } : {}) };
      prims.push(topic.clipped ? { kind: 'group-clip', ...topic.inner, prims: [text] } : text);
    }
    if (topic.badge !== null) {
      const b = topic.badge;
      const label = badgeLabel(topic.hidden);
      const layout = badgeLayout(label);
      for (const face of layout.faces) faces.add(face);
      prims.push({ kind: 'rect', ...b, radius: b.h / 2, fill: look.background, stroke: { paint: paint.line, width: 1.5 } });
      prims.push({ kind: 'text', x: b.x + (b.w - layout.width) / 2, y: b.y + (b.h - BADGE_TEXT * LINE_HEIGHT) / 2, layout, paint: look.paint(undefined, 'text'), linkPaint: look.link });
      box = union(box, b);
    }
    parts.push({ box: grow(box, 3), prims });
  }
  return { parts, faces: [...faces].sort() };
};

/** The scene's parts with each topic moved to where `at` says (an animation frame); topics `at` does not know stay. */
export const movedGeometry = (geo: MapGeometry, at: ReadonlyMap<string, { x: number; y: number }>): MapGeometry => {
  if (at.size === 0) return geo;
  const topics = geo.topics.map((topic): TopicGeo => {
    const to = at.get(topic.id);
    if (to === undefined) return topic;
    const dx = to.x - topic.box.x;
    const dy = to.y - topic.box.y;
    if (dx === 0 && dy === 0) return topic;
    const shift = (b: Box): Box => ({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });
    return { ...topic, box: shift(topic.box), inner: shift(topic.inner), badge: topic.badge === null ? null : shift(topic.badge), textAt: { x: topic.textAt.x + dx, y: topic.textAt.y + dy } };
  });
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  let bounds = topics[0]?.box ?? geo.bounds;
  for (const topic of topics) bounds = union(union(bounds, topic.box), topic.badge);
  return { ...geo, topics, byId, bounds };
};
