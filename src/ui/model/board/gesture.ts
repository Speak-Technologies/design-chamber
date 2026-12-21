// Which gesture a pointer starts (WB AD-18, the W1 subset): mouse, touch, pen and the wheel arrive as Pointer Events
// and are routed here before any tool sees them. Pure, so the rules are table-tested.

export type PointerKind = 'mouse' | 'pen' | 'touch';

export const pointerKindOf = (type: string): PointerKind => (type === 'pen' || type === 'touch' ? type : 'mouse');

/** A touch within this long after the pen was last seen only pans (palm rejection, AD-18). */
export const PEN_PALM_MS = 500;
/** A touch held this long without moving opens the item menu. */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP_PX = 10;
/** The full-detail redraw waits this long after a pan or zoom gesture rests (AD-13). */
export const GESTURE_SETTLE_MS = 120;

export type DownRoute = 'pan' | 'pinch' | 'tool' | 'ignore';

export type DownInput = {
  kind: PointerKind;
  /** `PointerEvent.button`: 0 main, 1 middle, 2 secondary, 5 pen eraser. */
  button: number;
  /** Space is held (pans with any tool). */
  space: boolean;
  /** The Hand tool is active. */
  hand: boolean;
  /** Touches already down on the board. */
  touches: number;
  /** A pen is down, or was seen within `PEN_PALM_MS`. */
  penRecent: boolean;
};

export const downRoute = (input: DownInput): DownRoute => {
  if (input.kind === 'touch') {
    if (input.penRecent) return 'pan';
    if (input.touches >= 1) return 'pinch';
  }
  if (input.button === 1) return 'pan';
  if (input.button === 2) return 'ignore';
  if (input.space || input.hand) return 'pan';
  if (input.button !== 0 && input.button !== 5) return 'ignore';
  return 'tool';
};

export type WheelInput = { ctrl: boolean; meta: boolean; deltaMode: number };

/** Ctrl or Cmd with the wheel zooms (a trackpad pinch arrives as Ctrl + wheel); otherwise the wheel pans. */
export const wheelZooms = (input: WheelInput): boolean => input.ctrl || input.meta;

/** Wheel deltas in px: line mode (Firefox) is 16 px a line, page mode a screen height. */
export const wheelPixels = (delta: number, deltaMode: number, pageSize: number): number => (deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * pageSize : delta);
