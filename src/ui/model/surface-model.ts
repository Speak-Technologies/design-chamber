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

/** What a docked drawer the user has not sized asks for, and the least it takes before it takes the whole height, px. */
export const DRAWER_LIST_PX = 340;
export const DRAWER_USABLE_PX = 300;
/** The lowest a docked drawer is dragged, and the least that stays of the wall above one dragged tall, px. */
export const DRAWER_MIN_PX = 160;
export const DRAWER_WALL_MIN_PX = 96;

/** What the user sized a docked drawer to: a share of the room (so it grows back with the window), or all of it. */
export type DrawerShare = number | 'full' | null;

/**
 * A docked drawer's height in the `room` it shares with the view above. `need` is what that view takes to keep its rows
 * and floating buttons clear of each other: the drawer never takes any of it. Not sized by the user (null): half, or what
 * a list needs where half is too little. Where no usable drawer fits above `need`, it takes the whole height and covers
 * the view. `held`: something above must stay in sight (a field in use, a card, what a selection just brought up), so the
 * drawer is never the whole height, however little room is left. `beside`: the message box is open above, and a smaller
 * drawer beside it (the lowest there is) beats covering it.
 */
export const drawerHeight = (input: { share: DrawerShare; room: number; need?: number; held?: boolean; beside?: boolean }): number => {
  const { share, room } = input;
  const held = input.held === true;
  if (!held && share === 'full') return room;
  const most = Math.max(0, room - Math.max(DRAWER_WALL_MIN_PX, input.need ?? 0));
  const sized = typeof share === 'number';
  const wanted = sized ? Math.max(Math.round(share * room), DRAWER_MIN_PX) : Math.max(Math.round(room / 2), DRAWER_LIST_PX);
  const height = Math.min(wanted, most);
  return held || height >= (sized || input.beside === true ? DRAWER_MIN_PX : DRAWER_USABLE_PX) ? height : room;
};
