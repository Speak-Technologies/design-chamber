// The connector and line tools' model (requirement spec "Connectors", WB AD-17): which item an end snaps to while the
// pointer is near it, the visible target (the item's outline and its four side anchors, the one in use filled), and
// the connector item a drag makes. An end on an item attaches to it, so the connector follows when either end moves:
// near a side's middle it keeps that point (`side`, `at: 0.5`), elsewhere on the item it takes the side facing the
// other end (`auto`). An end on empty board stays free. Pure.

import type { BoardOp, BoardPage } from '../../../../shared/board/schema.ts';
import { shapeGeometry, shapeOutlineExit } from '../../../../shared/board/scene/shapes.ts';
import type { JsonObject } from '../../../../shared/types.ts';
import { centerOf, frameCorners, rotatePoint, roundUnit, toFrameSpace, type Frame, type Point } from '../geometry.ts';
import { newId, type ToolItem } from './create.ts';
import type { ConnectorStyle } from './style.ts';

/** Screen px around an item within which an end still snaps to it. */
export const CONNECT_SNAP_PX = 12;
/** Screen px from a side's middle within which the end keeps that point instead of sliding. */
export const ANCHOR_SNAP_PX = 14;
/** A connector made by a click (no drag) is this long, board units, to the right. */
export const CONNECT_CLICK_LENGTH = 160;

export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: readonly Side[] = Object.freeze(['top', 'right', 'bottom', 'left']);

export type Anchor = { side: Side; point: Point };

export type ConnectTarget = {
  id: string;
  /** `auto`: the end slides along the side facing the other end. */
  side: Side | 'auto';
  /** Where the end is drawn now (the anchor, or the item's centre for `auto` until the other end is known). */
  point: Point;
  /** The four side anchors, for the visible target. */
  anchors: readonly Anchor[];
  frame: Frame;
  /** A shape's kind: its anchors sit on its drawn outline, not at its box (a pill's, a cloud's, a star's). */
  shape?: string;
};

/**
 * The middle of each side of a frame, turned with it. For a shape (`shape` is its kind) each point is where the middle
 * line of that side meets the shape's drawn outline, which is where the scene ends a connector kept on that side.
 */
export const sideAnchors = (frame: Frame, shape?: string): Anchor[] => {
  const c = centerOf(frame);
  const at = (p: Point): Point => rotatePoint(p, c, frame.rotation);
  const outline = shape === undefined ? null : shapeGeometry(shape, { x: frame.x, y: frame.y, w: frame.w, h: frame.h }).connections;
  return [
    { side: 'top', point: at(outline?.top ?? { x: frame.x + frame.w / 2, y: frame.y }) },
    { side: 'right', point: at(outline?.right ?? { x: frame.x + frame.w, y: frame.y + frame.h / 2 }) },
    { side: 'bottom', point: at(outline?.bottom ?? { x: frame.x + frame.w / 2, y: frame.y + frame.h }) },
    { side: 'left', point: at(outline?.left ?? { x: frame.x, y: frame.y + frame.h / 2 }) },
  ];
};

const inside = (frame: Frame, p: Point, pad: number): boolean => {
  const q = toFrameSpace(frame, p);
  return q.x >= frame.x - pad && q.x <= frame.x + frame.w + pad && q.y >= frame.y - pad && q.y <= frame.y + frame.h + pad;
};

/** Distance from `p` to the frame's edge (0 on it), in board units. */
const edgeDistance = (frame: Frame, p: Point): number => {
  const q = toFrameSpace(frame, p);
  const dx = Math.max(frame.x - q.x, 0, q.x - (frame.x + frame.w));
  const dy = Math.max(frame.y - q.y, 0, q.y - (frame.y + frame.h));
  if (dx > 0 || dy > 0) return Math.hypot(dx, dy);
  return Math.min(q.x - frame.x, frame.x + frame.w - q.x, q.y - frame.y, frame.y + frame.h - q.y);
};

/**
 * The item an end at `world` snaps to: the top-most item within `CONNECT_SNAP_PX` of the pointer, skipping connectors
 * and `exclude` (the item the other end is on). A section is a target only near its edge, so its inside stays free for
 * the items it holds.
 */
export const findConnectTarget = (world: Point, items: readonly ToolItem[], scale: number, exclude: string | null = null): ConnectTarget | null => {
  const k = scale > 0 ? scale : 1;
  const pad = CONNECT_SNAP_PX / k;
  let best: ToolItem | null = null;
  for (const item of items) {
    if (item.type === 'connector' || item.type === 'group' || item.id === exclude) continue;
    if (!inside(item.frame, world, pad)) continue;
    if (item.type === 'section' && edgeDistance(item.frame, world) > pad) continue;
    if (best === null || item.z > best.z) best = item;
  }
  if (best === null) return null;
  const anchors = sideAnchors(best.frame, best.shape);
  const near = anchors
    .map((anchor) => ({ anchor, d: Math.hypot(anchor.point.x - world.x, anchor.point.y - world.y) }))
    .filter((entry) => entry.d <= ANCHOR_SNAP_PX / k)
    .sort((a, b) => a.d - b.d)[0];
  const shape = best.shape === undefined ? {} : { shape: best.shape };
  if (near !== undefined) return { id: best.id, side: near.anchor.side, point: near.anchor.point, anchors, frame: best.frame, ...shape };
  return { id: best.id, side: 'auto', point: centerOf(best.frame), anchors, frame: best.frame, ...shape };
};

/** Where an `auto` end meets its item on the way to `toward` (what the scene draws, for the preview): the shape's outline, else its box. */
export const autoEndPoint = (frame: Frame, toward: Point, shape?: string): Point => {
  const c = centerOf(frame);
  const q = toFrameSpace(frame, toward);
  if (shape !== undefined) {
    const exit = shapeOutlineExit(shape, { x: frame.x, y: frame.y, w: frame.w, h: frame.h }, q);
    if (exit !== null) return rotatePoint(exit, c, frame.rotation);
  }
  const dx = q.x - c.x;
  const dy = q.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = dx === 0 ? Infinity : frame.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : frame.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy, 1);
  return rotatePoint({ x: c.x + dx * s, y: c.y + dy * s }, c, frame.rotation);
};

export type EndSpec = { target: ConnectTarget } | { point: Point };

/** The point an end is drawn at in the preview. */
export const endPoint = (end: EndSpec, other: Point): Point => {
  if ('point' in end) return end.point;
  return end.target.side === 'auto' ? autoEndPoint(end.target.frame, other, end.target.shape) : end.target.point;
};

/** The file's form of an end. */
export const endJson = (end: EndSpec): JsonObject => {
  if ('point' in end) return { x: roundUnit(end.point.x), y: roundUnit(end.point.y) };
  return end.target.side === 'auto' ? { item: end.target.id } : { item: end.target.id, side: end.target.side, at: 0.5 };
};

/** The other end of a click with no drag: from the item's right side, or the point, `CONNECT_CLICK_LENGTH` to the right. */
export const clickEnds = (start: EndSpec): { from: EndSpec; to: EndSpec } => {
  if ('point' in start) return { from: start, to: { point: { x: start.point.x + CONNECT_CLICK_LENGTH, y: start.point.y } } };
  const right = sideAnchors(start.target.frame, start.target.shape).find((a) => a.side === 'right')?.point ?? centerOf(start.target.frame);
  const from: EndSpec = { target: { ...start.target, side: 'right', point: right } };
  return { from, to: { point: { x: right.x + CONNECT_CLICK_LENGTH, y: right.y } } };
};

/** Both ends on one item make no connector: the second end is left free where it was dropped. */
export const distinctEnds = (from: EndSpec, to: EndSpec, dropped: Point): { from: EndSpec; to: EndSpec } => {
  if ('target' in from && 'target' in to && from.target.id === to.target.id) return { from, to: { point: dropped } };
  return { from, to };
};

/** The connector item and its `add` operation (one transaction). */
export const connectorOps = (page: BoardPage, from: EndSpec, to: EndSpec, style: ConnectorStyle, taken: (id: string) => boolean): { id: string; ops: BoardOp[]; item: JsonObject } => {
  const id = newId('connector', taken);
  const item: JsonObject = { id, type: 'connector', from: endJson(from), to: endJson(to), route: style.route, heads: { start: style.start, end: style.end } };
  const line: JsonObject = {};
  if (style.color !== null) line.color = style.color;
  if (style.weight !== null) line.weight = style.weight;
  if (style.style !== null) line.style = style.style;
  if (Object.keys(line).length > 0) item.line = line;
  return { id, ops: [{ op: 'add', page: page.id, item }], item };
};

/** The four corners of a target, for drawing its outline in the preview. */
export const targetOutline = (target: ConnectTarget): Point[] => frameCorners(target.frame);
