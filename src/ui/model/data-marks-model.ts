// The rules of a scene's marks in the window (documentation/specs/phase-4-data-technical.md AD-D14): the hit box each
// number gets (44 px on a coarse pointer), its accessible name, the keys that move between a part's marks and where
// the tooltip goes so it follows the pointer and flips at the view's edges. Pure.

import type { SceneMark } from '../../shared/data/scene/types.ts';

/** A mark's smallest target on a touch screen (the app's coarse-pointer size). */
export const COARSE_TARGET = 44;
/** A mark's smallest target with a mouse: a 6 px line point is still easy to hover. */
export const FINE_TARGET = 16;
/** The tooltip's distance from the pointer. */
export const TOOLTIP_GAP = 12;

export type Box = { x: number; y: number; w: number; h: number };

/** The mark's target: its box, grown about its centre to the pointer's minimum. */
export const markHitBox = (mark: Box, coarse: boolean): Box => {
  const min = coarse ? COARSE_TARGET : FINE_TARGET;
  const w = Math.max(min, mark.w);
  const h = Math.max(min, mark.h);
  return { x: mark.x + mark.w / 2 - w / 2, y: mark.y + mark.h / 2 - h / 2, w, h };
};

/** "March, EU: €1,204. Revenue by month": what the number is, its value, and the part it is in. */
export const markLabel = (mark: Pick<SceneMark, 'label' | 'value'>, partTitle: string): string => {
  const head = mark.label === '' ? mark.value : `${mark.label}: ${mark.value}`;
  // A headline number's mark is named by the part's title already: said once, not "Revenue: €3. Revenue".
  return partTitle === '' || mark.label.trim() === partTitle.trim() ? head : `${head}. ${partTitle}`;
};

/** The screen reader's table caption: the part, and how many rows it leaves out, counted in the reader's locale. */
export const fallbackCaption = (title: string, more: number, locale: string): string => {
  if (more <= 0) return `${title}, as a table.`;
  let count: string;
  try {
    count = new Intl.NumberFormat(locale).format(more);
  } catch {
    count = String(more);
  }
  return `${title}, as a table. ${count} more ${more === 1 ? 'row is' : 'rows are'} not read out.`;
};

/** The mark a key moves to among `count` marks (reading order), or null when the key is not one of these. */
export const nextMarkIndex = (key: string, index: number, count: number): number | null => {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return Math.min(count - 1, index + 1);
    case 'ArrowLeft':
    case 'ArrowUp':
      return Math.max(0, index - 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
};

/**
 * The tooltip's top left: below right of the pointer, flipped to the left or above when it would cross the view's
 * right or bottom edge, and never past the left or top edge.
 */
export const placeTooltip = (
  pointer: { x: number; y: number },
  tip: { w: number; h: number },
  bounds: { left: number; top: number; right: number; bottom: number },
): { x: number; y: number; flipX: boolean; flipY: boolean } => {
  const flipX = pointer.x + TOOLTIP_GAP + tip.w > bounds.right;
  const flipY = pointer.y + TOOLTIP_GAP + tip.h > bounds.bottom;
  const x = flipX ? pointer.x - TOOLTIP_GAP - tip.w : pointer.x + TOOLTIP_GAP;
  const y = flipY ? pointer.y - TOOLTIP_GAP - tip.h : pointer.y + TOOLTIP_GAP;
  return { x: Math.max(bounds.left, x), y: Math.max(bounds.top, y), flipX, flipY };
};

// ---- the same mark after a redraw (KI-125)

/** A value as JSON with every object's keys in order, so two equal answers give the same text. */
const sortedJson = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  ) ?? 'undefined';

/** Which mark this is, whatever was drawn around it: its ref (part, slot and key) as text. */
export const markRefKey = (ref: SceneMark['ref']): string => sortedJson(ref);

/** A part's answer as text: the same text means the same numbers, so the drawing stays as it is. */
export const drawnDataKey = (data: unknown): string => sortedJson(data);

/** Where focus and the Tab stop go after a redraw: the same mark if it is still drawn, else the same place in the list. */
export const markIndexAfterRedraw = (refs: readonly string[], wanted: string | null, previous: number): number => {
  if (refs.length === 0) return 0;
  const found = wanted === null ? -1 : refs.indexOf(wanted);
  return found >= 0 ? found : Math.max(0, Math.min(refs.length - 1, previous));
};
