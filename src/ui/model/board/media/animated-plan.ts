// Which animated pictures (GIF, APNG, animated WebP) play in place now (pure). The canvas always draws a picture's
// still first frame; a few chosen ones get a moving copy over it. Chosen: in view, not turned, nothing later in the
// page drawn over them (the copy would cover it), at least a little size on screen, nearest the middle first.

import type { Box } from '../geometry.ts';

export type AnimatedCandidate = {
  id: string;
  /** On screen, in the page's drawing order (later is drawn over earlier). */
  box: Box;
  rotation: number;
  animated: boolean;
};

/** Smaller than this on screen (px, either side) and the still frame is enough. */
const ANIMATED_MIN_PX = 24;

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const pickAnimated = (items: readonly AnimatedCandidate[], view: { w: number; h: number }, max: number): string[] => {
  const middle = { x: view.w / 2, y: view.h / 2 };
  const found: { id: string; d: number }[] = [];
  items.forEach((item, n) => {
    const { box } = item;
    if (!item.animated || item.rotation !== 0 || box.w < ANIMATED_MIN_PX || box.h < ANIMATED_MIN_PX) return;
    if (box.x + box.w <= 0 || box.y + box.h <= 0 || box.x >= view.w || box.y >= view.h) return;
    for (let k = n + 1; k < items.length; k += 1) {
      const above = items[k];
      if (above !== undefined && overlaps(box, above.box)) return;
    }
    found.push({ id: item.id, d: Math.hypot(box.x + box.w / 2 - middle.x, box.y + box.h / 2 - middle.y) });
  });
  return found
    .sort((a, b) => a.d - b.d)
    .slice(0, Math.max(0, max))
    .map((entry) => entry.id);
};
