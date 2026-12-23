// The zoom floor's hint (documentation/features/canvas-walls.md, "At a cap it says so"): Fit or a zoom out that stops at
// the lowest zoom (5 %, `CAMERA_SCALE_MIN`) says so in one quiet line over the top of the wall, "This is as far out as the
// wall goes", for about two seconds. A polite status, so a screen reader hears it once per hit. The pill takes no presses; it
// eases in and out like the arrange hint, and under reduced motion it just appears and goes (free-canvas.css). When to show it is `floorHintFor`.

import { h, type Scope } from '../components/dom.ts';
import { FLOOR_HINT, FLOOR_HINT_MS } from '../model/wall-model.ts';

export type FloorHint = { show: () => void };

export const mountFloorHint = (hostEl: HTMLElement, scope: Scope): FloorHint => {
  const text = h('span', { class: 'dc-arrange-hint-text' });
  const root = h('div', { class: 'dc-arrange-hint dc-floor-hint', role: 'status', 'data-shown': 'false' }, text);
  hostEl.append(root);
  let timer: ReturnType<typeof setTimeout> | null = null;
  scope.add(() => {
    if (timer !== null) clearTimeout(timer);
    root.remove();
  });
  return {
    show: () => {
      if (timer !== null) clearTimeout(timer);
      // Emptied first, so the same words said again are a change a screen reader announces.
      text.textContent = '';
      root.dataset.shown = 'true';
      queueMicrotask(() => void (text.textContent = FLOOR_HINT));
      timer = setTimeout(() => {
        timer = null;
        root.dataset.shown = 'false';
      }, FLOOR_HINT_MS);
    },
  };
};
