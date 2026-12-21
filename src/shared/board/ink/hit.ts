// Hit tests for drawn lines: a stroke (the eraser and click selection) and a connector's route (click selection of
// straight, elbow and curved connectors). Distances are in board units: the caller turns a screen tolerance into
// board units with the zoom (AD-14: "by distance up to 6 screen px"). Total: NaN or infinite input never throws and
// never hits.

import type { ConnectorRoute } from '../scene/build.ts';
import { sampleCubic, type Box, type Point } from '../scene/shapes.ts';
import { pointSegmentDistance } from './points.ts';
import { pointsBox, readStroke, strokePadding } from './stroke.ts';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const validPoint = (p: Point): boolean => p !== null && typeof p === 'object' && finite(p.x) && finite(p.y);

/** The smallest distance between two segments (0 when they cross). */
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  const o1 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const o2 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  const o3 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
  const o4 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

/** The distance from `p` to a polyline (a lone point is a point). Infinity for no points or a bad `p`. */
export function distanceToPolyline(p: Point, line: readonly Point[]): number {
  if (!validPoint(p)) return Infinity;
  const first = line[0];
  if (first === undefined) return Infinity;
  if (line.length === 1) return Math.hypot(p.x - first.x, p.y - first.y);
  let best = Infinity;
  for (let i = 1; i < line.length; i += 1) best = Math.min(best, pointSegmentDistance(p, line[i - 1] as Point, line[i] as Point));
  return best;
}

const boxMeets = (box: Box, around: Box, reach: number): boolean => box.x - reach <= around.x + around.w && box.x + box.w + reach >= around.x && box.y - reach <= around.y + around.h && box.y + box.h + reach >= around.y;

/**
 * Whether a disc of `radius` at `point` touches the stroke: the centre line is within `radius` plus half the line's
 * width. A negative or non-number radius counts as 0 (the line itself).
 */
export function hitStroke(item: unknown, point: Point, radius: number): boolean {
  if (!validPoint(point)) return false;
  const g = readStroke(item);
  if (g === null) return false;
  const reach = (finite(radius) && radius > 0 ? radius : 0) + g.width / 2;
  const box = pointsBox(g.points);
  if (box === null || !boxMeets(box, { x: point.x, y: point.y, w: 0, h: 0 }, reach)) return false;
  return distanceToPolyline(point, g.points) <= reach;
}

/**
 * Whether the eraser's path (its centre, sampled as the pointer moved) with `radius` touches the stroke anywhere
 * along it. A path of one point is a click. Segments of the path are tested against the stroke's segments, so a fast
 * drag cannot step over a thin line.
 */
export function pathHitsStroke(item: unknown, path: readonly Point[], radius: number): boolean {
  const g = readStroke(item);
  if (g === null) return false;
  if (!Array.isArray(path)) return false;
  const clean = path.filter((p) => p !== null && typeof p === 'object' && validPoint(p));
  const first = clean[0];
  if (first === undefined) return false;
  const reach = (finite(radius) && radius > 0 ? radius : 0) + g.width / 2;
  const box = pointsBox(g.points);
  const around = pointsBox(clean);
  if (box === null || around === null || !boxMeets(box, around, reach)) return false;
  if (clean.length === 1) return distanceToPolyline(first, g.points) <= reach;
  const line = g.points;
  if (line.length === 1) return distanceToPolyline(line[0] as Point, clean) <= reach;
  for (let i = 1; i < clean.length; i += 1) {
    const a = clean[i - 1] as Point;
    const b = clean[i] as Point;
    for (let j = 1; j < line.length; j += 1) if (segmentDistance(a, b, line[j - 1] as Point, line[j] as Point) <= reach) return true;
  }
  return false;
}

/** The padded bounds a stroke's hit tests need (the box plus its line), for a spatial query. */
export function strokeReach(item: unknown): Box | null {
  const g = readStroke(item);
  if (g === null) return null;
  const box = pointsBox(g.points);
  if (box === null) return null;
  const pad = strokePadding(g.brush, g.width);
  return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
}

// ---- connectors ----

/** A connector route as a polyline: a curve (four points: start, two controls, end) sampled, anything else as it is. */
export function routePolyline(route: ConnectorRoute, steps = 24): Point[] {
  const pts = route.points.filter(validPoint);
  if (route.curved && pts.length === 4) {
    const [p0, c1, c2, p3] = pts as [Point, Point, Point, Point];
    return sampleCubic(p0, c1, c2, p3, Math.min(96, Math.max(2, Math.floor(steps))));
  }
  return pts;
}

/** The distance from `point` to a connector's drawn line. */
export const distanceToRoute = (route: ConnectorRoute, point: Point): number => distanceToPolyline(point, routePolyline(route));

/** Whether `point` is within `tolerance` (board units) of the connector's line. */
export const hitConnector = (route: ConnectorRoute, point: Point, tolerance: number): boolean => finite(tolerance) && tolerance >= 0 && distanceToRoute(route, point) <= tolerance;

/** The box of a connector's drawn line (a curve by its samples, so the box is tight to the curve). */
export function routeBounds(route: ConnectorRoute): Box | null {
  return pointsBox(routePolyline(route));
}
