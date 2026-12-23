// Present mode's rules inside the design frame (documentation/specs/phase-3-technical.md AD-10, §9).
// Pure, so every rule is unit-tested without a browser; `bridge.ts` feeds them DOM facts and acts
// on the answer.
//
// The frame is untrusted and shares its realm with the design's scripts, so none of this is a
// security boundary: a design can post any of these messages itself. What these rules protect is
// the user's own typing and scrolling inside the design: keys are never taken from a text field,
// a select or an editable element, and present keys are taken only in present mode.

import {
  BRIDGE_KEYS,
  BRIDGE_PRESENT_SCROLL_KEYS,
  BRIDGE_WALL_KEYS,
  type BridgeKey,
  type BridgeMode,
  type PresentKeys,
} from '../../shared/bridge-protocol.ts';
import { PRESENT_DIGITS_MS, PRESENT_SWIPE_MAX_MS, PRESENT_SWIPE_MIN_PX } from '../../shared/limits.ts';

/** What the bridge does with one keydown. */
export type KeyDecision =
  /** Post `key` to the page; `prevent` stops the frame's own default (scrolling) for it. */
  | { action: 'forward'; key: BridgeKey; prevent: boolean }
  /** Present mode, Esc in a text field: leave the field (a second Esc then reaches the stage). */
  | { action: 'leave-field' }
  | { action: 'none' };

export type KeyInput = {
  key: string;
  mode: BridgeMode;
  /** Present only; absent in present mode means `sequence`. */
  keys: PresentKeys | undefined;
  /** The event's real target is a text field, a select or an editable element. */
  editable: boolean;
  /** The event's real target is something Enter activates: a link, a button, a summary, or a button, link, menu item or tab role. */
  activatable: boolean;
  /** Present: a plain digit left this frame within `PRESENT_DIGITS_MS`, so Enter finishes "a number then Enter". */
  digitsPending: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  /** An IME composition is in progress: its keys are the input method's. */
  composing: boolean;
};

/** The keys a mode forwards: the wall keys in Edit and Play; in present, every key or the scroll set. */
export const forwardedKeys = (mode: BridgeMode, keys: PresentKeys | undefined): readonly BridgeKey[] => {
  if (mode !== 'present') return BRIDGE_WALL_KEYS;
  return keys === 'scroll' ? BRIDGE_PRESENT_SCROLL_KEYS : BRIDGE_KEYS;
};

const isBridgeKey = (key: string, set: readonly BridgeKey[]): key is BridgeKey => (set as readonly string[]).includes(key);

/**
 * One keydown inside the frame (§9 `key` row):
 * - never from an editable target, and never mid-composition: the field gets its keys. In present
 *   mode, Esc there leaves the field instead (requirement spec §15 Keys: "Esc first leaves the field");
 * - Edit and Play forward the wall keys and keep the frame's default, as before Phase 3, but never
 *   with Alt held (Alt+P is a menu accelerator, not the wall's P);
 * - present with `sequence` forwards every bridge key and prevents the frame's default (arrows and
 *   Space would scroll it), unless Ctrl, Cmd or Alt is held: those combinations stay the browser's
 *   and the system's, and are forwarded for the page to ignore or use;
 * - present with `scroll` (a page design) forwards only Esc, H and L, so Space, Page Up/Down, Home and
 *   End scroll the page natively;
 * - Enter on a link or button of the design keeps its default, so a keyboard presenter can follow a
 *   prototype's link or press its button. It is still forwarded (the stage ignores Enter with no
 *   number typed). Only while a number is being typed does Enter belong to the stage and get
 *   prevented, so "3 then Enter" jumps even with a button focused. Space stays the stage's "next".
 */
export const keyDecision = (input: KeyInput): KeyDecision => {
  if (input.composing) return { action: 'none' };
  if (input.editable) return input.mode === 'present' && input.key === 'Escape' ? { action: 'leave-field' } : { action: 'none' };
  const set = forwardedKeys(input.mode, input.keys);
  if (!isBridgeKey(input.key, set)) return { action: 'none' };
  // Edit and Play: the wall's own keydown ignores Alt combinations, and the `key` message carries no Alt, so the key stays here.
  if (input.mode !== 'present' && input.alt) return { action: 'none' };
  const sequenceKey = input.mode === 'present' && input.keys !== 'scroll' && !input.ctrl && !input.meta && !input.alt;
  const designsEnter = input.key === 'Enter' && input.activatable && !input.digitsPending;
  return { action: 'forward', key: input.key, prevent: sequenceKey && !designsEnter };
};

/**
 * The frame's view of the stage's "a number then Enter" buffer (`present-keys.ts` `pushDigit`), so
 * Enter on a focused link can be left to the link unless a number is under way. A plain digit the
 * frame forwarded in present sequence mode opens the same `PRESENT_DIGITS_MS` window the stage
 * uses; Enter or the window running out closes it. Digits typed on the stage itself never reach the
 * frame: then Enter on a focused link both follows it and lets the stage jump.
 */
export const createDigitWatch = (now: () => number): { note: (decision: KeyDecision) => void; pending: () => boolean } => {
  let at = Number.NEGATIVE_INFINITY;
  return {
    /** After each keydown's decision. A digit is prevented exactly when it is a plain key in present sequence mode. */
    note: (decision) => {
      if (decision.action !== 'forward') return;
      if (decision.key === 'Enter') at = Number.NEGATIVE_INFINITY;
      else if (decision.prevent && /^[0-9]$/.test(decision.key)) at = now();
    },
    pending: () => now() - at <= PRESENT_DIGITS_MS,
  };
};

/**
 * A leading-edge throttle: true when a post may go now, at most once per `intervalMs`. The page
 * shows its bar on `activity`, so the first move must arrive at once; later ones are dropped.
 */
export const createThrottle = (intervalMs: number, now: () => number): (() => boolean) => {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const at = now();
    if (at - last < intervalMs) return false;
    last = at;
    return true;
  };
};

export type TouchPoint = { x: number; y: number; t: number };

/**
 * A finished one-finger touch as a swipe (AD-10): at least `PRESENT_SWIPE_MIN_PX` sideways, mostly
 * sideways (`|dy| < |dx| / 2`), within `PRESENT_SWIPE_MAX_MS`, and not started on something that
 * scrolls sideways (that touch is the design's). A swipe to the left moves to the next screen.
 */
export const swipeOf = (start: TouchPoint, end: TouchPoint, startedOnSidewaysScroller: boolean): 'next' | 'previous' | null => {
  if (startedOnSidewaysScroller) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dt = end.t - start.t;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dt)) return null;
  if (dt < 0 || dt > PRESENT_SWIPE_MAX_MS) return null;
  if (Math.abs(dx) < PRESENT_SWIPE_MIN_PX) return null;
  if (Math.abs(dy) >= Math.abs(dx) / 2) return null;
  return dx < 0 ? 'next' : 'previous';
};

/**
 * How far a finger moves before its touch is called sideways or not, in CSS px. At or under the
 * browser's own touch slop (about 8 px on Android), so the touchmove that would start a scroll, or a
 * sideways overscroll that navigates the history, is the one this rule decides on.
 */
export const TOUCH_AXIS_LOCK_PX = 8;

export type TouchAxis = 'x' | 'y';

/** A one-finger touch in present mode, from its start: where it began and the axis it locked to. */
export type PresentTouch = { x: number; y: number; sideways: boolean; axis: TouchAxis | null };

/**
 * One touchmove in present mode (AD-10): once the finger has moved `TOUCH_AXIS_LOCK_PX`, the touch
 * locks to its main axis for the rest of the gesture. A sideways touch that did not start on
 * something scrolling sideways has nothing of the design's to move, so its default is prevented:
 * left alone, the overscroll reaches the host page and Chrome navigates its history (a swipe to the
 * right went back, out of Present). Vertical touches and touches on the design's own carousels keep
 * their default.
 */
export const presentTouchMove = (touch: PresentTouch, point: { x: number; y: number }): { axis: TouchAxis | null; prevent: boolean } => {
  if (touch.sideways) return { axis: touch.axis, prevent: false };
  let axis = touch.axis;
  if (axis === null) {
    const dx = Math.abs(point.x - touch.x);
    const dy = Math.abs(point.y - touch.y);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return { axis: null, prevent: false };
    if (Math.max(dx, dy) >= TOUCH_AXIS_LOCK_PX) axis = dx > dy ? 'x' : 'y';
  }
  return { axis, prevent: axis === 'x' };
};

/**
 * One element on the path from a touch target up: does it scroll sideways? `overflow-x` auto or
 * scroll with more to show; the document's root element also scrolls the frame when `visible`.
 */
export const scrollsSideways = (box: { scrollWidth: number; clientWidth: number; overflowX: string; root: boolean }): boolean =>
  box.scrollWidth > box.clientWidth && (box.overflowX === 'auto' || box.overflowX === 'scroll' || (box.root && box.overflowX === 'visible'));

/** Whether a drag carries files (`DataTransfer.types` holds `Files`); never reads a name, a type or the data. */
export const dragHasFiles = (types: ArrayLike<string> | null | undefined): boolean => {
  if (!types) return false;
  for (let i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
  return false;
};
