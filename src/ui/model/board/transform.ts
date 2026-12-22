// The transform model (WB AD-14): the selection frame, its handles, and what a drag on a handle does to the
// selected items (resize with Shift for proportional and Alt from the centre, rotate with Shift snapping to 15°,
// minimum size per type). Pure: board units in, board units out.

import { centerOf, frameAabb, normalizeDegrees, rotatePoint, unionBox, type Box, type Frame, type Point } from './geometry.ts';
import { isFramed, keepsAspect, minSizeOf, type ItemTable } from './view-items.ts';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type HandleId = ResizeHandle | 'rotate';

export const RESIZE_HANDLES: readonly ResizeHandle[] = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);

/** Drawn handle side, screen px. */
export const HANDLE_DRAW_PX = 9;
/** Handle hit radius: a fine pointer, and a coarse one (a 44 px target, WCAG 2.5.5). */
export const HANDLE_HIT_PX = 7;
export const HANDLE_HIT_COARSE_PX = 22;
/** How far above the frame the rotate handle sits, screen px: well clear of the connect dot above that side. */
export const ROTATE_OFFSET_PX = 52;
export const ROTATE_OFFSET_COARSE_PX = 34;
/** Shift snaps a rotation to this step (requirement spec). */
export const ROTATE_SNAP_DEG = 15;

/** Where each handle sits on a unit box: 0 left or top, 0.5 middle, 1 right or bottom. */
const HANDLE_UV: Record<ResizeHandle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};

/** What the selection frame is: one item's own turned frame, or the box around several. Null when nothing framed is selected. */
export type SelectionFrame = { frame: Frame; single: string | null; minW: number; minH: number; aspect: boolean };

export const selectionFrame = (table: ItemTable, ids: readonly string[]): SelectionFrame | null => {
  const items = ids.map((id) => table.byId.get(id)).filter((item) => item !== undefined);
  if (items.length === 0) return null;
  // A group has no box of its own to resize or turn: it goes the way several items do, so what it holds goes with it.
  const only = items.length === 1 && items[0]?.type !== 'group' ? items[0] : undefined;
  if (only !== undefined) {
    if (!isFramed(only)) return null;
    const min = minSizeOf(only.type);
    return { frame: { ...only.frame }, single: only.id, minW: min.w, minH: min.h, aspect: keepsAspect(only.type) };
  }
  const box = unionBox(items.map((item) => item.aabb));
  if (box === null) return null;
  return { frame: { ...box, rotation: 0 }, single: null, minW: 4, minH: 4, aspect: false };
};

/** Each handle's centre in board units. Side handles are left out when the frame is too small on screen to tell them apart. */
export const handlePoints = (frame: Frame, scale: number, coarse: boolean): Array<{ id: HandleId; at: Point }> => {
  const c = centerOf(frame);
  const out: Array<{ id: HandleId; at: Point }> = [];
  const screenW = frame.w * scale;
  const screenH = frame.h * scale;
  // Side handles need room between the corners (six handles' width), or a small frame is all handles.
  const room = Math.max(HANDLE_DRAW_PX * 6, (coarse ? HANDLE_HIT_COARSE_PX : HANDLE_HIT_PX) * 4);
  for (const id of RESIZE_HANDLES) {
    const [u, v] = HANDLE_UV[id];
    if ((id === 'n' || id === 's') && screenW < room) continue;
    if ((id === 'e' || id === 'w') && screenH < room) continue;
    out.push({ id, at: rotatePoint({ x: frame.x + frame.w * u, y: frame.y + frame.h * v }, c, frame.rotation) });
  }
  const offset = (coarse ? ROTATE_OFFSET_COARSE_PX : ROTATE_OFFSET_PX) / Math.max(scale, 1e-6);
  out.push({ id: 'rotate', at: rotatePoint({ x: c.x, y: frame.y - offset }, c, frame.rotation) });
  return out;
};

/** The handle under `p` (board units), nearest first. */
export const handleAt = (frame: Frame, p: Point, scale: number, coarse: boolean): HandleId | null => {
  const radius = (coarse ? HANDLE_HIT_COARSE_PX : HANDLE_HIT_PX) / Math.max(scale, 1e-6);
  let best: HandleId | null = null;
  let bestD = Infinity;
  for (const h of handlePoints(frame, scale, coarse)) {
    const d = Math.hypot(p.x - h.at.x, p.y - h.at.y);
    if (d <= radius && d < bestD) {
      best = h.id;
      bestD = d;
    }
  }
  return best;
};

export type ResizeOptions = {
  /** Shift: keep the proportions. */
  proportional: boolean;
  /** Alt: resize about the centre. */
  fromCenter: boolean;
  minW: number;
  minH: number;
};

/**
 * The frame after dragging `handle` to `pointer` (board units). The work happens in the frame's own unturned space:
 * the opposite handle stays still (or the centre, with Alt), the size never drops under the minimum, and a corner
 * with `proportional` keeps the start's aspect.
 */
export const resizeFrame = (start: Frame, handle: ResizeHandle, pointer: Point, options: ResizeOptions): Frame => {
  const c = centerOf(start);
  const local = rotatePoint(pointer, c, -start.rotation);
  const [u, v] = HANDLE_UV[handle];
  const movesX = u !== 0.5;
  const movesY = v !== 0.5;
  // Signed distance from the fixed point to the pointer along each axis, in the handle's own direction.
  const dirX = u === 0 ? -1 : 1;
  const dirY = v === 0 ? -1 : 1;
  const fixedX = options.fromCenter ? c.x : start.x + start.w * (1 - u);
  const fixedY = options.fromCenter ? c.y : start.y + start.h * (1 - v);
  const k = options.fromCenter ? 2 : 1;
  let w = movesX ? Math.max(options.minW, (local.x - fixedX) * dirX * k) : start.w;
  let h = movesY ? Math.max(options.minH, (local.y - fixedY) * dirY * k) : start.h;
  if (options.proportional && start.w > 0 && start.h > 0) {
    const aspect = start.w / start.h;
    if (movesX && movesY) {
      // The larger relative change wins, so the corner follows the pointer's lead.
      if (w / start.w >= h / start.h) h = w / aspect;
      else w = h * aspect;
    } else if (movesX) h = w / aspect;
    else w = h * aspect;
    if (w < options.minW) {
      w = options.minW;
      h = w / aspect;
    }
    if (h < options.minH) {
      h = options.minH;
      w = h * aspect;
    }
  }
  // The new box in local space: anchored at the fixed side (or centred), then its centre turned back to the board.
  let left: number;
  let top: number;
  if (options.fromCenter) {
    left = c.x - w / 2;
    top = c.y - h / 2;
  } else {
    left = movesX ? (dirX === 1 ? fixedX : fixedX - w) : movesY && options.proportional ? c.x - w / 2 : start.x;
    top = movesY ? (dirY === 1 ? fixedY : fixedY - h) : movesX && options.proportional ? c.y - h / 2 : start.y;
  }
  const localCenter = { x: left + w / 2, y: top + h / 2 };
  const center = rotatePoint(localCenter, c, start.rotation);
  return { x: center.x - w / 2, y: center.y - h / 2, w, h, rotation: start.rotation };
};

/** The angle (degrees) of `p` seen from `c`, 0 pointing up, clockwise positive (the canvas turns that way). */
const angleFrom = (c: Point, p: Point): number => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90;

/** The rotation after dragging the rotate handle from `from` to `to`; `snap` (Shift) rounds to 15°. */
export const rotateBy = (start: Frame, from: Point, to: Point, snap: boolean): number => {
  const c = centerOf(start);
  const turned = start.rotation + angleFrom(c, to) - angleFrom(c, from);
  return normalizeDegrees(snap ? Math.round(turned / ROTATE_SNAP_DEG) * ROTATE_SNAP_DEG : turned);
};

export const moveFrame = (frame: Frame, dx: number, dy: number): Frame => ({ ...frame, x: frame.x + dx, y: frame.y + dy });

/**
 * Several items under one resized frame: each keeps its place relative to the frame. Turned items keep their turn;
 * their centre and size scale with the frame.
 */
export const scaleFrames = (starts: ReadonlyMap<string, Frame>, from: Box, to: Box): Map<string, Frame> => {
  const sx = from.w > 0 ? to.w / from.w : 1;
  const sy = from.h > 0 ? to.h / from.h : 1;
  const out = new Map<string, Frame>();
  for (const [id, f] of starts) {
    const c = centerOf(f);
    const nc = { x: to.x + (c.x - from.x) * sx, y: to.y + (c.y - from.y) * sy };
    // A turned item scales by the mean factor so a quarter turn does not stretch the wrong side.
    const turned = Math.abs(normalizeDegrees(f.rotation)) % 180 !== 0;
    const fw = turned ? Math.sqrt(sx * sy) : sx;
    const fh = turned ? Math.sqrt(sx * sy) : sy;
    const w = Math.max(1, f.w * fw);
    const h = Math.max(1, f.h * fh);
    out.set(id, { x: nc.x - w / 2, y: nc.y - h / 2, w, h, rotation: f.rotation });
  }
  return out;
};

/** Several items turned together about the frame's centre by `degrees`. */
export const rotateFrames = (starts: ReadonlyMap<string, Frame>, about: Point, degrees: number): Map<string, Frame> => {
  const out = new Map<string, Frame>();
  for (const [id, f] of starts) {
    const c = rotatePoint(centerOf(f), about, degrees);
    out.set(id, { x: c.x - f.w / 2, y: c.y - f.h / 2, w: f.w, h: f.h, rotation: normalizeDegrees(f.rotation + degrees) });
  }
  return out;
};

/** What a resize or a turn did to the selection's frame: whatever lies in it without a box to drag goes the same way. */
export type FrameChange = { kind: 'scale'; from: Box; to: Box } | { kind: 'turn'; about: Point; degrees: number };

export const changeFrames = (change: FrameChange, starts: ReadonlyMap<string, Frame>): Map<string, Frame> =>
  change.kind === 'scale' ? scaleFrames(starts, change.from, change.to) : rotateFrames(starts, change.about, change.degrees);

export const changePoint = (change: FrameChange, p: Point): Point => {
  if (change.kind === 'turn') return rotatePoint(p, change.about, change.degrees);
  const { from, to } = change;
  return { x: to.x + (p.x - from.x) * (from.w > 0 ? to.w / from.w : 1), y: to.y + (p.y - from.y) * (from.h > 0 ? to.h / from.h : 1) };
};

/** The CSS cursor for a handle on a frame turned by `rotation`: the resize arrow nearest the handle's real direction. */
export const handleCursor = (handle: HandleId, rotation: number): string => {
  if (handle === 'rotate') return 'grab';
  const base: Record<ResizeHandle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
  const turned = (((base[handle] + rotation) % 180) + 180) % 180;
  const step = Math.round(turned / 45) % 4;
  return ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'][step] ?? 'default';
};

/** The axis-aligned box of a moved or resized frame (what tiles redraw and the index files). */
export const aabbOf = (frame: Frame): Box => frameAabb(frame);
