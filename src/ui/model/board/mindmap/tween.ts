// The map's tidy-up motion (WB AD-16: "Changes animate positions over 180 ms"): every topic slides from where it was
// drawn to where the new layout puts it, eased out, and a new topic grows out of its parent's place. Only topic
// corners move; sizes are the new ones. Big maps and reduced motion cut instead (the caller decides). Pure.

import type { Point } from '../geometry.ts';
import type { MapGeometry } from './geometry.ts';

export const TIDY_MS = 180;
/** Past this many topics on show, a change cuts instead of sliding (one frame must stay within the frame budget). */
export const TWEEN_TOPICS_MAX = 160;

export const easeOut = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** Where each topic starts: its old corner, or for a new topic its parent's old corner (it grows out of it). */
export const tweenStarts = (from: ReadonlyMap<string, Point>, to: MapGeometry): Map<string, Point> => {
  const starts = new Map<string, Point>();
  for (const topic of to.topics) {
    const before = from.get(topic.id);
    if (before !== undefined) {
      starts.set(topic.id, before);
      continue;
    }
    // Nearest ancestor that was drawn before.
    let at = topic.parent;
    let found: Point | undefined;
    for (let guard = 0; at !== null && guard < 40 && found === undefined; guard += 1) {
      found = from.get(at);
      at = to.byId.get(at)?.parent ?? null;
    }
    starts.set(topic.id, found ?? { x: topic.box.x, y: topic.box.y });
  }
  return starts;
};

/** Whether anything moves at all (no frame is drawn for a change that moved nothing). */
export const anyMoves = (starts: ReadonlyMap<string, Point>, to: MapGeometry): boolean => to.topics.some((topic) => {
  const s = starts.get(topic.id);
  return s !== undefined && (Math.abs(s.x - topic.box.x) > 0.5 || Math.abs(s.y - topic.box.y) > 0.5);
});

/** The corners at time `t` (0 to 1) of the slide. */
export const tweenAt = (starts: ReadonlyMap<string, Point>, to: MapGeometry, t: number): Map<string, Point> => {
  const k = easeOut(t);
  const out = new Map<string, Point>();
  for (const topic of to.topics) {
    const s = starts.get(topic.id);
    if (s === undefined) continue;
    out.set(topic.id, { x: s.x + (topic.box.x - s.x) * k, y: s.y + (topic.box.y - s.y) * k });
  }
  return out;
};

/** The corners a geometry draws its topics at (what a slide starts from). */
export const cornersOf = (geo: MapGeometry): Map<string, Point> => new Map(geo.topics.map((topic) => [topic.id, { x: topic.box.x, y: topic.box.y }]));
