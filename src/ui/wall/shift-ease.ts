// Eases the wall's top edge into its new place when something above it (the warnings band, the notices) appears, grows or
// goes: without this the edge jumps by that height in one frame. It animates the wall surface's own `top`, so the surface
// really resizes on every frame and the camera rule (`cameraAfterResize`, run from the surface's ResizeObserver before the
// frame is painted) shifts the view by the same amount on that same frame: the boards stay exactly where they were while
// the edge slides. A transform would move the boards with it. What stands beside the wall (the side dock) eases its top
// edge from the same start, by its top margin, so the two edges slide as one line. What sits between the notices and the wall
// (the walls bar) rides along by a transform, so it stays on the wall's edge and nothing is laid out twice. Not at all under
// reduced motion.

import { SHIFT_EASE_MS, shiftStart } from '../model/shift-ease.ts';

/** The surface's top offset right now, from an ease in progress (its resting `top` is 0 in styles.css). */
const currentOffset = (node: HTMLElement): number => Number.parseFloat(getComputedStyle(node).top) || 0;

export const easeShift = (above: readonly HTMLElement[], target: HTMLElement, beside: readonly HTMLElement[] = [], riding: readonly HTMLElement[] = []): (() => void) => {
  const heights = (): number => above.reduce((sum, node) => sum + node.getBoundingClientRect().height, 0);
  let last = heights();
  let running: Animation | null = null;
  let alongside: Animation[] = [];
  const observer = new ResizeObserver(() => {
    const now = heights();
    const start = shiftStart(last, now);
    last = now;
    if (start === null || typeof target.animate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // A notice that settles in two steps (its lines wrap, a button joins): the second change starts from where the first ease has got to.
    const carried = running === null ? 0 : currentOffset(target);
    running?.cancel();
    for (const animation of alongside) animation.cancel();
    const timing = { duration: SHIFT_EASE_MS, easing: 'ease-out' };
    running = target.animate([{ top: `${carried + start}px` }, { top: '0px' }], timing);
    alongside = [
      ...beside.map((node) => node.animate([{ marginTop: `${carried + start}px` }, { marginTop: '0px' }], timing)),
      ...riding.map((node) => node.animate([{ transform: `translateY(${carried + start}px)` }, { transform: 'translateY(0)' }], timing)),
    ];
  });
  for (const node of above) observer.observe(node);
  return () => {
    observer.disconnect();
    running?.cancel();
    for (const animation of alongside) animation.cancel();
  };
};
