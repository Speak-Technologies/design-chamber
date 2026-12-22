// The laser pointer's trail while presenting (documentation/specs/borrowed-features.md, item 6). Pure: where the pointer
// has been and when, in; what is still to be drawn, out. `present/laser.ts` draws it.

/** A point is drawn for this long, thinner as it ages. */
export const LASER_TRAIL_MS = 1000;
/** The width of the newest part of the trail, CSS px. */
export const LASER_WIDTH = 8;

/** `start`: a new stroke (a finger put down again, the pointer back on the stage), so no line reaches back to the last one. */
export type LaserPoint = { x: number; y: number; t: number; start?: boolean };
export type TrailPoint = { x: number; y: number; width: number; start?: boolean };

export const trailOf = (points: readonly LaserPoint[], now: number): TrailPoint[] =>
  points.flatMap(({ x, y, t, start }) => {
    const age = Math.max(0, now - t);
    return age >= LASER_TRAIL_MS ? [] : [{ x, y, width: LASER_WIDTH * (1 - age / LASER_TRAIL_MS), ...(start ? { start } : {}) }];
  });
