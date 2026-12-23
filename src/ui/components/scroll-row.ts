// A row that scrolls sideways when it runs out of width, and says so: the edge with more past it fades and gets an arrow
// button (`watchScrollEdges` marks the edges, as on the whiteboard's page tabs). A mouse wheel over it scrolls it too.

import { watchScrollEdges } from '../whiteboard/chrome/scroll-edges.ts';
import { h } from './dom.ts';
import { iconBtn } from './kit.ts';

export const scrollRow = (...children: Node[]): { el: HTMLElement; row: HTMLElement; /** After its size or content changes. */ mark: () => void } => {
  const row = h('div', { class: 'dc-scroll-row' }, ...children);
  const mark = watchScrollEdges(row, 'x');
  /** A pointer's shortcut: the keyboard already reaches every button in the row, which scrolls to it. */
  const arrow = (end: 'start' | 'end', label: string, way: number): HTMLElement => {
    const button = iconBtn({ icon: 'chevron', label, size: 'sm', onClick: () => row.scrollBy({ left: way * row.clientWidth, behavior: 'smooth' }) });
    button.classList.add('dc-scroll-more');
    button.dataset.end = end;
    button.tabIndex = -1;
    return button;
  };
  row.addEventListener(
    'wheel',
    (event) => {
      if (row.scrollWidth <= row.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      event.preventDefault();
      row.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  const el = h('div', { class: 'dc-scroll' }, arrow('start', 'Earlier buttons', -1), row, arrow('end', 'More buttons', 1));
  return { el, row, mark };
};
