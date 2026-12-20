// Board geometry (WB AD-14): boxes, points and rotation in board units. Pure, no DOM; every other board model
// builds on it. A "box" is an item's unrotated frame; its rotation turns it about its centre. An "aabb" is the
// axis-aligned box around the turned frame, which is what the spatial index, culling and marquee use.

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
/** An item frame: a box turned by `rotation` degrees about its centre. */
export type Frame = Box & { rotation: number };

export const EMPTY_BOX: Readonly<Box> = Object.freeze({ x: 0, y: 0, w: 0, h: 0 });

const DEG = Math.PI / 180;

export const finiteOr = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export const centerOf = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** `point` turned by `degrees` about `about`. */
export const rotatePoint = (point: Point, about: Point, degrees: number): Point => {
  if (degrees === 0) return { x: point.x, y: point.y };
  const r = degrees * DEG;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const dx = point.x - about.x;
  const dy = point.y - about.y;
  return { x: about.x + dx * cos - dy * sin, y: about.y + dx * sin + dy * cos };
};

/** The four corners of a frame, clockwise from top left, in board units. */
export const frameCorners = (frame: Frame): [Point, Point, Point, Point] => {
  const c = centerOf(frame);
  const r = frame.rotation;
  return [
    rotatePoint({ x: frame.x, y: frame.y }, c, r),
    rotatePoint({ x: frame.x + frame.w, y: frame.y }, c, r),
    rotatePoint({ x: frame.x + frame.w, y: frame.y + frame.h }, c, r),
    rotatePoint({ x: frame.x, y: frame.y + frame.h }, c, r),
  ];
};

export const boxOfPoints = (points: readonly Point[]): Box => {
  if (points.length === 0) return { ...EMPTY_BOX };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of points) {
    if (p.x < left) left = p.x;
    if (p.y < top) top = p.y;
    if (p.x > right) right = p.x;
    if (p.y > bottom) bottom = p.y;
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
};

/** The axis-aligned box around a turned frame. */
export const frameAabb = (frame: Frame): Box => (frame.rotation % 360 === 0 ? { x: frame.x, y: frame.y, w: frame.w, h: frame.h } : boxOfPoints(frameCorners(frame)));

/** `point` in the frame's own unturned space (so a turned frame can be tested as a plain box). */
export const toFrameSpace = (frame: Frame, point: Point): Point => (frame.rotation % 360 === 0 ? point : rotatePoint(point, centerOf(frame), -frame.rotation));

export const unionBox = (boxes: readonly Box[]): Box | null => {
  if (boxes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
};

/** A box from two corners in any order (a marquee drag). */
export const boxFromCorners = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });

export const boxesTouch = (a: Box, b: Box): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

/** Whether `inner` lies wholly inside `outer`. */
export const boxContains = (outer: Box, inner: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export const boxHasPoint = (box: Box, p: Point, pad = 0): boolean => p.x >= box.x - pad && p.x <= box.x + box.w + pad && p.y >= box.y - pad && p.y <= box.y + box.h + pad;

export const growBox = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });

/** Distance from `p` to the segment `a`-`b`. */
export const segmentDistance = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** Distance from `p` to a polyline (two points or more). */
export const polylineDistance = (p: Point, points: readonly Point[]): number => {
  if (points.length === 0) return Infinity;
  const first = points[0];
  if (points.length === 1 || first === undefined) return first ? Math.hypot(p.x - first.x, p.y - first.y) : Infinity;
  let best = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) best = Math.min(best, segmentDistance(p, a, b));
  }
  return best;
};

/** Degrees folded into -180..180, so a stored rotation stays inside the schema's -360..360. */
export const normalizeDegrees = (degrees: number): number => {
  if (!Number.isFinite(degrees)) return 0;
  let d = degrees % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return Object.is(d, -0) ? 0 : d;
};

/** Round to 1/100 of a board unit: what a save writes, so a drag does not write 0.30000000000000004. */
export const roundUnit = (value: number): number => Math.round(value * 100) / 100;
