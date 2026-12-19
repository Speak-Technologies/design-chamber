// Eases the wall into its new place when something above it (the warnings band, the notices) appears, grows or goes:
// without this the whole wall jumps by that height in one frame. A transform only, so the wall's own size and the camera
// rule (`cameraAfterResize`) see exactly the layout they saw before. Not at all under reduced motion.

import { SHIFT_EASE_MS, shiftStart } from '../model/shift-ease.ts';

/** The wall's vertical offset right now, from the transform an ease in progress has given it. */
const currentOffset = (node: HTMLElement): number => {
  const transform = getComputedStyle(node).transform;
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
};

export const easeShift = (above: readonly HTMLElement[], target: HTMLElement): (() => void) => {
  const heights = (): number => above.reduce((sum, node) => sum + node.getBoundingClientRect().height, 0);
  let last = heights();
  let running: Animation | null = null;
  const observer = new ResizeObserver(() => {
    const now = heights();
    const start = shiftStart(last, now);
    last = now;
    if (start === null || typeof target.animate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // A notice that settles in two steps (its lines wrap, a button joins): the second change starts from where the first ease has got to.
    const carried = running === null ? 0 : currentOffset(target);
    running?.cancel();
    running = target.animate([{ transform: `translateY(${carried + start}px)` }, { transform: 'translateY(0)' }], { duration: SHIFT_EASE_MS, easing: 'ease-out' });
  });
  for (const node of above) observer.observe(node);
  return () => {
    observer.disconnect();
    running?.cancel();
  };
};
