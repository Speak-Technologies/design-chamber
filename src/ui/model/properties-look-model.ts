// The Properties panel's second half (Phase 4 WP-C5a; documentation/specs/phase-4-library-and-canvas.md "Properties
// panel", "Copy and paste properties", "Move and reorder elements", "Group, lock, flip"; technical AD-H2, AD-H4): the
// contrast line in words, token pickers, copy and paste the look, the keys on a selected part (flip, move, resize, copy,
// paste), and the move and resize maths. No DOM, so the rules are tested without one. Every value here still goes
// through the panel's own checks (`fieldError`, `previewOf`) before it is previewed or written.

import { checkValue, isSafeProperty } from '../../shared/css-safe.ts';
import { contrastRatio, minContrastFor, type Rgba } from '../../shared/color.ts';
import type { SystemToken } from '../../shared/types.ts';
import { rgbaOf, setPending, type FieldSpec, type Pending } from './properties-model.ts';

// ---------------------------------------------------------------- contrast

export type ContrastLine = { text: string; tone: 'good' | 'poor' | 'unknown' };

export const CONTRAST_UNKNOWN_TEXT = 'Contrast can’t be measured here: the fill behind this text comes from another part.';
export const CONTRAST_IMAGE_TEXT = 'Contrast can’t be measured over a background image.';

/** One decimal, rounded down, so a ratio just under the aim never reads as meeting it. */
const ratioWords = (ratio: number): string => {
  const floored = Math.floor(ratio * 10) / 10;
  return Number.isInteger(floored) ? String(floored) : floored.toFixed(1);
};

/**
 * The colour field's contrast line (C1: Good or Poor in words), WCAG AA with the large-text rule (`minContrastFor`). Only
 * the part's own opaque fill is known to the panel; anything else says it can't be measured rather than guess. Null when
 * the text colour itself can't be read (a `var()` the panel can't resolve).
 */
export const contrastLineOf = (input: { colour: Rgba | null; fill: Rgba | null; fillImage: boolean; fontPx: number | null; weight: number | null }): ContrastLine | null => {
  if (input.colour === null) return null;
  if (input.fillImage) return { text: CONTRAST_IMAGE_TEXT, tone: 'unknown' };
  if (input.fill === null || input.fill.a < 1) return { text: CONTRAST_UNKNOWN_TEXT, tone: 'unknown' };
  const ratio = contrastRatio(input.colour, [input.fill]);
  const aim = minContrastFor(input.fontPx ?? 16, input.weight ?? 400);
  const words = ratioWords(ratio);
  return ratio >= aim ? { text: `Good contrast (${words} to 1)`, tone: 'good' } : { text: `Poor contrast (${words} to 1). Aim for ${aim} or more.`, tone: 'poor' };
};

// ---------------------------------------------------------------- tokens

export type TokenKind = 'colour' | 'type' | 'spacing' | 'radius' | 'shadow';
export type PanelToken = { name: string; value: string; kind: TokenKind };

/** A custom property name that is safe inside `var()`: two dashes, then letters, digits, `-` and `_`. */
const TOKEN_NAME = /^--[A-Za-z0-9_-]{1,64}$/;
/** At most this many tokens are offered per field (a long list is a search, not a menu). */
export const TOKENS_PER_FIELD_MAX = 40;

const KIND_OF_SECTION: Partial<Record<SystemToken['section'], TokenKind>> = {
  colours: 'colour',
  typography: 'type',
  spacing: 'spacing',
  sizes: 'spacing',
  radius: 'radius',
  shadows: 'shadow',
};

/**
 * The linked system's tokens as the panel offers them: a plain name, a section a field uses, and a value the system
 * reads as written (a formula like `var(--brand)` is skipped: its swatch and its "same as" can't be known). The design's
 * own overrides (`tokens.css` beside the copy) win.
 */
export const tokensFromSystem = (
  tokens: readonly (Pick<SystemToken, 'name' | 'section'> & { light: { text: string; editable: string } | null })[],
  overrides: readonly { name: string; value: string }[],
): PanelToken[] => {
  const own = new Map(overrides.map((one) => [one.name, one.value]));
  const out: PanelToken[] = [];
  for (const token of tokens) {
    const kind = KIND_OF_SECTION[token.section];
    if (kind === undefined || !TOKEN_NAME.test(token.name) || token.light === null) continue;
    const value = (own.get(token.name) ?? (token.light.editable === 'ok' ? token.light.text : '')).trim();
    if (value === '' || value.length > 200 || /var\(/i.test(value)) continue;
    out.push({ name: token.name, value, kind });
  }
  return out;
};

const TYPE_PROPS = new Set(['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing']);
const SPACING_PROPS = /^(?:padding|margin)-|^gap$/;

/** Which tokens a field lists: colours for colour fields, type for the text sizes and font, spacing for padding, margin and gap. */
const kindOfField = (spec: FieldSpec): TokenKind | null => {
  if (spec.kind === 'colour') return 'colour';
  if (TYPE_PROPS.has(spec.write)) return 'type';
  if (SPACING_PROPS.test(spec.write)) return 'spacing';
  if (spec.write === 'border-radius') return 'radius';
  if (spec.write === 'box-shadow') return 'shadow';
  return null;
};

export const tokensFor = (spec: FieldSpec, tokens: readonly PanelToken[]): PanelToken[] => {
  const kind = kindOfField(spec);
  return kind === null ? [] : tokens.filter((token) => token.kind === kind).slice(0, TOKENS_PER_FIELD_MAX);
};

/** What choosing a token writes: `var(--name)`, never the raw value; null for a name that is not plain. */
export const tokenRef = (name: string): string | null => {
  if (!TOKEN_NAME.test(name)) return null;
  const value = `var(${name})`;
  return checkValue(value).ok ? value : null;
};

const sameColour = (a: Rgba, b: Rgba): boolean => a.r === b.r && a.g === b.g && a.b === b.b && Math.abs(a.a - b.a) < 0.002;

/** A raw value equal to a token's value ("Same as --brand. Use the token?"), or null. A `var()` already names one. */
export const sameTokenOf = (spec: FieldSpec, value: string, tokens: readonly PanelToken[]): PanelToken | null => {
  const text = value.trim();
  if (text === '' || /var\(/i.test(text)) return null;
  const list = tokensFor(spec, tokens);
  if (spec.kind === 'colour') {
    const colour = rgbaOf(text);
    if (colour === null) return null;
    return list.find((token) => {
      const other = rgbaOf(token.value);
      return other !== null && sameColour(colour, other);
    }) ?? null;
  }
  const folded = text.toLowerCase().replace(/\s+/g, ' ');
  return list.find((token) => token.value.toLowerCase().replace(/\s+/g, ' ') === folded) ?? null;
};

export const sameTokenText = (name: string): string => `Same as ${name}. Use the token?`;

// ---------------------------------------------------------------- copy and paste the look

/** The visual properties a look carries (AD-H4 `PASTE_PROPS`): never text, layout, position, size or links. */
export const LOOK_PROPS: readonly string[] = [
  'color',
  'background-color',
  'background-image',
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  'box-shadow',
  'opacity',
  'filter',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'text-decoration-line',
];

export type Look = Readonly<Record<string, string>>;

export const NOTHING_COPIED_TEXT = 'Nothing copied yet. Select a part and press Ctrl+Alt+C (⌘+Option+C on a Mac) to copy its look.';
export const SAME_LOOK_TEXT = 'This part already has that look. Nothing was changed.';
export const LOOK_COPIED_TEXT = 'Look copied. Select another part and press Ctrl+Alt+V (⌘+Option+V on a Mac) to paste it.';

/** The look of a part from what its fields show now. */
export const copyLook = (values: Readonly<Record<string, string>>): Look => {
  const out: Record<string, string> = {};
  for (const prop of LOOK_PROPS) {
    const value = values[prop]?.trim();
    if (value !== undefined && value !== '') out[prop] = value;
  }
  return out;
};

/**
 * What pasting a look types into the panel: each value that differs and passes the service's own check, on top of what
 * was typed before. One Apply then writes it as one edit.
 */
export const pasteLook = (look: Look | null, initial: Readonly<Record<string, string>>, pending: Pending, baseDir = ''): { ok: true; pending: Pending } | { ok: false; text: string } => {
  if (look === null || Object.keys(look).length === 0) return { ok: false, text: NOTHING_COPIED_TEXT };
  let next: Pending = { ...pending };
  let changed = false;
  for (const prop of LOOK_PROPS) {
    const value = look[prop];
    if (value === undefined || !isSafeProperty(prop) || !checkValue(value, baseDir).ok) continue;
    const before = next[prop] ?? initial[prop] ?? '';
    if (before === value) continue;
    next = setPending(next, initial, prop, value);
    changed = true;
  }
  return changed ? { ok: true, pending: next } : { ok: false, text: SAME_LOOK_TEXT };
};

// ---------------------------------------------------------------- the keys on a selected part

export type PartKeyAction =
  | { kind: 'flip'; axis: 'x' | 'y' }
  | { kind: 'copy' }
  | { kind: 'paste' }
  | { kind: 'move'; dx: number; dy: number }
  | { kind: 'resize'; dw: number; dh: number };

const ARROWS: Readonly<Record<string, [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * A key while a part is selected in Edit mode (never in a text field: the caller asks only outside one). Shift+H and
 * Shift+V flip (they win over the wall's H for the pan tool); Ctrl or ⌘ with Alt and C or V copy and paste the look, by
 * key position since Alt changes the letter on a Mac; Alt+arrows move 1 px; Alt+Shift+arrows resize 1 px.
 */
export const partKeyAction = (input: { key: string; code: string; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean }): PartKeyAction | null => {
  const mod = input.ctrl || input.meta;
  if (mod && input.alt && !input.shift) {
    if (input.code === 'KeyC') return { kind: 'copy' };
    if (input.code === 'KeyV') return { kind: 'paste' };
    return null;
  }
  if (mod) return null;
  const arrow = ARROWS[input.key];
  if (arrow !== undefined) {
    if (!input.alt) return null;
    return input.shift ? { kind: 'resize', dw: arrow[0], dh: arrow[1] } : { kind: 'move', dx: arrow[0], dy: arrow[1] };
  }
  if (input.alt || !input.shift) return null;
  if (input.code === 'KeyH' || input.key === 'H') return { kind: 'flip', axis: 'x' };
  if (input.code === 'KeyV' || input.key === 'V') return { kind: 'flip', axis: 'y' };
  return null;
};

// ---------------------------------------------------------------- moves and resizes

export const STATIC_MOVE_TEXT = 'This part sits in the normal flow, so it moves with the parts around it. Use Move up or Move down to change its place.';
export const NOT_PX_MOVE_TEXT = 'This part’s position isn’t set in pixels, so it can’t be moved here. Ask the agent.';
export const RESIZE_INLINE_TEXT = 'This part flows with its text, so it can’t be resized. Set Display to inline-block first.';
export const NOT_PX_RESIZE_TEXT = 'This part’s size isn’t known in pixels, so it can’t be resized here.';

const FLEX_OR_GRID = new Set(['flex', 'inline-flex', 'grid', 'inline-grid']);
const PLACED = new Set(['absolute', 'fixed']);

/** How Alt+arrows move a part: swap with a neighbour inside flex or grid, by pixels when placed absolutely, else not at all. */
export const moveModeOf = (layout: { parentDisplay: string; position: string }): 'swap' | 'nudge' | 'flow' => {
  if (PLACED.has(layout.position)) return 'nudge';
  if (FLEX_OR_GRID.has(layout.parentDisplay)) return 'swap';
  return 'flow';
};

/** A whole-pixel number from a px value (a bare 0 counts), or null. */
export const pxOf = (value: string): number | null => {
  const match = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(value.trim());
  if (match === null || (match[2] === undefined && Number(match[1]) !== 0)) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : null;
};

const tidyPx = (value: number): string => `${Math.round(value * 100) / 100}px`;

/** One nudge of a px value, or null when the value is not px. */
export const nudgedPx = (value: string, by: number): string | null => {
  const now = pxOf(value);
  return now === null ? null : tidyPx(now + by);
};

export const RESIZE_MIN = 1;
export const RESIZE_MAX = 10_000;

/** The eight handles: the four sides and the four corners, by compass point. */
export type Handle = 'n' | 'e' | 's' | 'w' | 'ne' | 'se' | 'sw' | 'nw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export type BoxPx = { width: number; height: number; left: number; top: number };

const clampSize = (value: number): number => Math.min(RESIZE_MAX, Math.max(RESIZE_MIN, Math.round(value)));

/**
 * The box a drag of `handle` by (`dx`, `dy`) frame px makes: the right and bottom handles change the size; the left and
 * top ones move that edge, so `left` and `top` change by what the size lost. Sizes stay within 1 to 10,000 px. `keepRatio`
 * (Shift) scales both sides by the larger change.
 */
export const resizeBy = (handle: Handle, start: BoxPx, delta: { dx: number; dy: number }, keepRatio: boolean): BoxPx => {
  const east = handle.includes('e');
  const west = handle.includes('w');
  const south = handle.includes('s');
  const north = handle.includes('n');
  let width = start.width + (east ? delta.dx : west ? -delta.dx : 0);
  let height = start.height + (south ? delta.dy : north ? -delta.dy : 0);
  if (keepRatio && start.width > 0 && start.height > 0) {
    const fx = width / start.width;
    const fy = height / start.height;
    const sideways = east || west;
    const upright = north || south;
    const factor = sideways && upright ? (Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy) : sideways ? fx : fy;
    width = start.width * factor;
    height = start.height * factor;
  }
  width = clampSize(width);
  height = clampSize(height);
  return {
    width,
    height,
    left: west ? start.left + (start.width - width) : start.left,
    top: north ? start.top + (start.height - height) : start.top,
  };
};
