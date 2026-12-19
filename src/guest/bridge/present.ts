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
import { PRESENT_SWIPE_MAX_MS, PRESENT_SWIPE_MIN_PX } from '../../shared/limits.ts';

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
 * - Edit and Play forward the wall keys and keep the frame's default, as before Phase 3;
 * - present with `sequence` forwards every bridge key and prevents the frame's default (arrows and
 *   Space would scroll it), unless Ctrl, Cmd or Alt is held: those combinations stay the browser's
 *   and the system's, and are forwarded for the page to ignore or use;
 * - present with `scroll` (a page design) forwards only Esc and H, so Space, Page Up/Down, Home and
 *   End scroll the page natively.
 */
export const keyDecision = (input: KeyInput): KeyDecision => {
  if (input.composing) return { action: 'none' };
  if (input.editable) return input.mode === 'present' && input.key === 'Escape' ? { action: 'leave-field' } : { action: 'none' };
  const set = forwardedKeys(input.mode, input.keys);
  if (!isBridgeKey(input.key, set)) return { action: 'none' };
  const prevent = input.mode === 'present' && input.keys !== 'scroll' && !input.ctrl && !input.meta && !input.alt;
  return { action: 'forward', key: input.key, prevent };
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
