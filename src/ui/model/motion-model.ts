// The two calculations behind the interface's motion (components/motion.ts), kept free of the DOM so they are tested
// as numbers: where a box grows from, and when a downward drag on a bottom sheet means "close it".

export type MotionBox = { left: number; top: number; width: number; height: number };

/**
 * `transform-origin` for `box` so that it grows from the middle of `trigger`, wherever the box ended up: under it, over
 * it, pushed sideways to stay on screen, or across the window (a dialog). The point may lie outside the box. With no
 * trigger to grow from, the box grows from its own middle.
 */
export const originAt = (box: MotionBox, trigger: MotionBox | null): string => {
  if (trigger === null) return '50% 50%';
  const x = trigger.left + trigger.width / 2 - box.left;
  const y = trigger.top + trigger.height / 2 - box.top;
  return `${Math.round(x)}px ${Math.round(y)}px`;
};

/** A finger has to travel this far down, in px, to close a sheet slowly. */
export const SWIPE_CLOSE_PX = 80;
/** A quick flick closes it from this far, at this speed (px per ms). */
export const SWIPE_FLICK_PX = 24;
export const SWIPE_FLICK_SPEED = 0.5;

/** A finished downward drag of `dy` px that took `ms`: does it close the sheet? */
export const swipeCloses = (dy: number, ms: number): boolean => dy >= SWIPE_CLOSE_PX || (dy >= SWIPE_FLICK_PX && dy / Math.max(1, ms) >= SWIPE_FLICK_SPEED);
