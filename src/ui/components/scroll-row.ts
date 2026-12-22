// A row that scrolls sideways when it runs out of width, and says so by fading the edge with more past it
// (`watchScrollEdges`, as the whiteboard's page tabs do). A mouse wheel over it scrolls it too.

import { watchScrollEdges } from '../whiteboard/chrome/scroll-edges.ts';
import { h } from './dom.ts';

export const scrollRow = (...children: Node[]): { el: HTMLElement; /** After its size or content changes. */ mark: () => void } => {
  const el = h('div', { class: 'dc-scroll-row' }, ...children);
  const mark = watchScrollEdges(el, 'x');
  el.addEventListener(
    'wheel',
    (event) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  return { el, mark };
};
