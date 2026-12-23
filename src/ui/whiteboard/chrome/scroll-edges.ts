// A box that scrolls says so: `data-more-start` and `data-more-end` mark an edge with more past it, and the CSS fades
// that edge (an alpha mask, no colour of its own). Used by the page strip (sideways) and a notice's open list (down).

export type ScrollAxis = 'x' | 'y';

/** Marks `box`'s edges from where it is scrolled now. */
export const markScrollEdges = (box: HTMLElement, axis: ScrollAxis): void => {
  const more = axis === 'x' ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight;
  const at = axis === 'x' ? box.scrollLeft : box.scrollTop;
  box.dataset.moreStart = String(more > 1 && at > 1);
  box.dataset.moreEnd = String(more > 1 && at < more - 1);
};

/** Keeps `box`'s edge marks current as it scrolls; call the returned function after its size or content changes. */
export const watchScrollEdges = (box: HTMLElement, axis: ScrollAxis): (() => void) => {
  const mark = (): void => markScrollEdges(box, axis);
  box.addEventListener('scroll', mark, { passive: true });
  return mark;
};
