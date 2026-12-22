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

/** A direction board's label this wide on screen (px) has room for "Keep this one"; a narrower one keeps it in ⋯. */
export const KEEP_BUTTON_MIN_PX = 200;

export const keepAsButton = (form: FormFactor, labelPx: number): boolean => hasFullTools(form) && labelPx >= KEEP_BUTTON_MIN_PX;

/** The rail of a computer or tablet docks its drawers under the wall; a phone keeps its sheets, the page its side dock. */
export const railDocksDrawers = (form: FormFactor, surface: 'panel' | 'page'): boolean => surface === 'panel' && hasFullTools(form);

/** Under this rail height a docked drawer opens at full height: half of it would show too little. */
export const DRAWER_SHORT_PX = 420;
/** The lowest a docked drawer is dragged, and what stays of the wall above one dragged tall, px. */
export const DRAWER_MIN_PX = 160;
export const DRAWER_WALL_MIN_PX = 96;

/**
 * A docked drawer's height in the `room` it shares with the wall. `wanted` is what the user dragged it to; null is half.
 * `typing`: a field above the drawer is in use and the room changed under it (a tablet's keyboard came up), so the drawer
 * stays part of the height, however little room there is, and never covers it.
 */
export const drawerHeight = (input: { wanted: number | 'full' | null; room: number; hostHeight: number; typing?: boolean }): number => {
  const { wanted, room } = input;
  const typing = input.typing === true;
  if (!typing && (wanted === 'full' || (wanted === null && input.hostHeight < DRAWER_SHORT_PX))) return room;
  const height =
    wanted === null || wanted === 'full'
      ? Math.round(room / 2)
      : Math.round(Math.min(Math.max(wanted, DRAWER_MIN_PX), Math.max(DRAWER_MIN_PX, room - DRAWER_WALL_MIN_PX)));
  return typing ? Math.max(0, Math.min(height, room - DRAWER_WALL_MIN_PX)) : height;
};
