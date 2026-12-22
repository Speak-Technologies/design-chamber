// Where a selected item's connect dots sit (WB AD-17): just outside the middle of each side, clear of the resize
// handles on the sides and of the turn handle above. Screen sizes are fixed, so they read the same at any zoom. Pure.

import { centerOf, rotatePoint, type Frame, type Point } from '../geometry.ts';
import type { Side } from './connect.ts';

/** Screen px from a side to its dot. */
export const CONNECT_DOT_OFFSET_PX = 18;
/** Screen px around a dot that takes the press. */
export const CONNECT_DOT_HIT_PX = 8;
/** An item smaller than this on screen (its longer side) gets no dots: they would be all there is to see. */
export const CONNECT_DOT_MIN_PX = 24;

export const connectDotPoints = (frame: Frame, scale: number): { side: Side; at: Point }[] => {
  const c = centerOf(frame);
  const out = CONNECT_DOT_OFFSET_PX / (scale > 0 ? scale : 1);
  const place = (side: Side, x: number, y: number): { side: Side; at: Point } => ({ side, at: rotatePoint({ x, y }, c, frame.rotation) });
  return [
    place('top', c.x, frame.y - out),
    place('right', frame.x + frame.w + out, c.y),
    place('bottom', c.x, frame.y + frame.h + out),
    place('left', frame.x - out, c.y),
  ];
};
