// What a surface can do (documentation/specs/rail-parity-and-canvas-tools.md, Part R). Layout depends on width: the rail is
// narrow, so its header, padding and words are small. What you can do depends on the device: a computer or a tablet has every
// tool in the rail and on the page, and only a phone holds back. Never ask the rail's layout flag (`compact`) for a capability.

export type FormFactor = 'phone' | 'tablet' | 'desktop';

export const hasFullTools = (form: FormFactor): boolean => form !== 'phone';

/** Width and resize handles come off a board drawn narrower than this on screen, px: they would cover it. */
export const HANDLE_MIN_BOARD_PX = 60;

export const boardTakesHandles = (widthOnScreen: number): boolean => widthOnScreen >= HANDLE_MIN_BOARD_PX;

/** Under this wall width the rail's minimap starts as the Map button. */
export const MINIMAP_NARROW_PX = 400;

export type MinimapPlan = { available: boolean; startsClosed: boolean; w: number; h: number };

/** The minimap on a wall `width` px wide. A phone keeps its old rule: a map from 400 px, nothing below. */
export const minimapPlan = (input: { form: FormFactor; surface: 'panel' | 'page'; width: number }): MinimapPlan => {
  if (input.surface === 'page') return { available: true, startsClosed: false, w: 200, h: 128 };
  const narrow = input.width < MINIMAP_NARROW_PX;
  if (!hasFullTools(input.form)) return { available: !narrow, startsClosed: false, w: 160, h: 100 };
  return narrow ? { available: true, startsClosed: true, w: 120, h: 76 } : { available: true, startsClosed: false, w: 160, h: 100 };
};
