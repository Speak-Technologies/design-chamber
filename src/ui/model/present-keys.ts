// Present mode's keys as pure decisions (documentation/specs/phase-3-technical.md AD-10; requirement spec
// §15 "Keys"). The DOM side (`src/ui/present/present-view.ts`) reads a key from our document or from the
// stage frame (the bridge forwards it), asks here what it means, and acts. Esc's order and the number
// buffer live here too, so a table test sees every rule.

import { PRESENT_DIGITS_MS } from '../../shared/limits.ts';

export type PresentKeyAction =
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'first' }
  | { type: 'last' }
  | { type: 'escape' }
  | { type: 'pins' }
  | { type: 'laser' }
  | { type: 'digit'; digit: string }
  | { type: 'enter' };

export type PresentKeyInput = {
  key: string;
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  /** `scroll` on a page design: Space, Page Up/Down, Home and End scroll the page, only Esc, H and L are ours. */
  keys: 'sequence' | 'scroll';
};

/**
 * Right, Down, Page Down, Space: next. Left, Up, Page Up, Shift+Space: previous. Home, End: first, last.
 * Esc, H, L (held), a digit and Enter. A key held with Ctrl, Cmd or Alt is the browser's or the system's.
 */
export const presentKeyAction = (input: PresentKeyInput): PresentKeyAction | null => {
  if (input.ctrl || input.meta || input.alt) return null;
  const { key } = input;
  if (key === 'Escape') return { type: 'escape' };
  if (key === 'h' || key === 'H') return { type: 'pins' };
  if (key === 'l' || key === 'L') return { type: 'laser' };
  if (input.keys === 'scroll') return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
    case 'PageDown':
      return { type: 'next' };
    case 'ArrowLeft':
    case 'ArrowUp':
    case 'PageUp':
      return { type: 'previous' };
    case ' ':
      return input.shift ? { type: 'previous' } : { type: 'next' };
    case 'Home':
      return { type: 'first' };
    case 'End':
      return { type: 'last' };
    case 'Enter':
      return { type: 'enter' };
    default:
      return /^[0-9]$/.test(key) ? { type: 'digit', digit: key } : null;
  }
};

/** What Esc does: put the laser away, else leave Comment's one armed click, else close the open card, else end Present. */
export const escapeAction = (state: { laser?: boolean; armed: boolean; cardOpen: boolean }): 'laser-off' | 'disarm' | 'close-card' | 'exit' =>
  state.laser ? 'laser-off' : state.armed ? 'disarm' : state.cardOpen ? 'close-card' : 'exit';

/** Digits typed for "number then Enter", and when the last one came. Null is empty. */
export type DigitBuffer = { digits: string; at: number } | null;

const DIGITS_MAX = 3;

const live = (buffer: DigitBuffer, now: number): string => (buffer !== null && now - buffer.at <= PRESENT_DIGITS_MS ? buffer.digits : '');

/** A digit joins what was typed in the last 1.5 s; older digits are forgotten. Three digits at most (a canvas has up to 120 screens). */
export const pushDigit = (buffer: DigitBuffer, digit: string, now: number): DigitBuffer => ({ digits: `${live(buffer, now)}${digit}`.slice(-DIGITS_MAX), at: now });

/**
 * Enter: the 0-based step the typed number names, or null when nothing fresh was typed or the number is not
 * a step ("0", or past the last). The buffer empties either way.
 */
export const commitDigits = (buffer: DigitBuffer, now: number, total: number): number | null => {
  const digits = live(buffer, now);
  if (digits === '') return null;
  const number = Number.parseInt(digits, 10);
  return Number.isInteger(number) && number >= 1 && number <= total ? number - 1 : null;
};

/**
 * Enter after a number that names no screen ("9" on a deck of 8, or "0"): that number, so the bar can say there is no such
 * screen. Null when nothing fresh was typed or the number is a step (`commitDigits` then moves).
 */
export const missedNumber = (buffer: DigitBuffer, now: number, total: number): number | null => {
  const digits = live(buffer, now);
  if (digits === '') return null;
  const number = Number.parseInt(digits, 10);
  return Number.isInteger(number) && (number < 1 || number > total) ? number : null;
};

/** The index a move lands on; the ends hold (one screen: nothing moves). Null when there is nowhere to go. */
export const movedIndex = (index: number, total: number, action: 'next' | 'previous' | 'first' | 'last'): number | null => {
  if (total <= 0) return null;
  const target = action === 'next' ? index + 1 : action === 'previous' ? index - 1 : action === 'first' ? 0 : total - 1;
  const clamped = Math.min(total - 1, Math.max(0, target));
  return clamped === index ? null : clamped;
};
