// The Properties panel's second half (Phase 4 WP-C5a; documentation/specs/phase-4-library-and-canvas.md "Properties
// panel", "Copy and paste properties", "Move and reorder elements", "Group, lock, flip"; technical AD-H2, AD-H4): the
// contrast line in words, token pickers, copy and paste the look, the keys on a selected part (flip, move, resize, copy,
// paste), and the move and resize maths. No DOM, so the rules are tested without one. Every value here still goes
// through the panel's own checks (`fieldError`, `previewOf`) before it is previewed or written.

import { checkValue, isSafeProperty } from '../../shared/css-safe.ts';
import { INSPECT_BACKDROP_MAX, isInspectRect } from '../../shared/bridge-protocol.ts';
import { contrastRatio, minContrastFor, type Rgba } from '../../shared/color.ts';
import type { ElementTarget, Rect, SystemToken } from '../../shared/types.ts';
import { rgbaOf, setPending, type FieldSpec, type Pending } from './properties-model.ts';

// ---------------------------------------------------------------- contrast

export type ContrastLine = { text: string; tone: 'good' | 'poor' | 'unknown' };

export const CONTRAST_UNKNOWN_TEXT = 'Contrast can’t be measured here: the fill behind this text comes from another part.';
export const CONTRAST_IMAGE_TEXT = 'Contrast can’t be measured here: a picture, an effect or another layer changes how this text looks.';
export const CONTRAST_TEXT_UNREADABLE = 'Contrast can’t be measured here: the text colour isn’t a plain colour.';
export const CONTRAST_PAGE_TEXT = 'This text sits on the page background, and the browser picks that colour, so its contrast can’t be measured here.';
export const CONTRAST_UNREADABLE_TEXT = 'Contrast can’t be measured here: a fill behind this text isn’t a plain colour.';

/** One decimal, rounded down, so a ratio just under the aim never reads as meeting it. */
const ratioWords = (ratio: number): string => {
  const floored = Math.floor(ratio * 10) / 10;
  return Number.isInteger(floored) ? String(floored) : floored.toFixed(1);
};

/**
 * The colour field's contrast line (C1: Good or Poor in words), WCAG AA with the large-text rule (`minContrastFor`).
 * The fills behind the text are the part's own (as typed now, else as the frame read it) and then the frame's `backdrop`
 * list outward, read up to the first opaque one and laid over each other in order (at most `INSPECT_BACKDROP_MAX`, as the
 * frame sends). A colour it can't read, no opaque fill (the page background the browser picks) or a frame that sent no
 * list says it can't be measured: never a number it did not measure, and so does a text colour it can't read.
 */
export const contrastLineOf = (
  input: {
    colour: Rgba | null;
    /** The part's own fill; null when it is set but can't be read as a plain colour. */
    ownFill: string | null;
    backdrop: readonly string[] | null;
    /** The frame saw a picture, gradient, blend or clipped text behind the text (`InspectReport.backdropImage`). */
    backdropImage?: boolean;
    fillImage: boolean;
    fontPx: number | null;
    weight: number | null;
  },
  parse: (text: string) => Rgba | null = rgbaOf,
): ContrastLine => {
  if (input.fillImage || input.backdropImage === true) return { text: CONTRAST_IMAGE_TEXT, tone: 'unknown' };
  if (input.colour === null) return { text: CONTRAST_TEXT_UNREADABLE, tone: 'unknown' };
  // Text with nothing of its colour left is drawn by something else (a fill colour, a clip) or not at all.
  if (input.colour.a <= 0) return { text: CONTRAST_IMAGE_TEXT, tone: 'unknown' };
  if (input.ownFill === null) return { text: CONTRAST_UNREADABLE_TEXT, tone: 'unknown' };
  const own = input.ownFill.trim() === '' ? 'transparent' : input.ownFill;
  const texts = [own, ...(input.backdrop ?? []).slice(1)].slice(0, INSPECT_BACKDROP_MAX);
  const chain: Rgba[] = [];
  for (const text of texts) {
    const layer = text.trim().toLowerCase() === 'transparent' ? { r: 0, g: 0, b: 0, a: 0 } : text.length > 200 ? null : parse(text);
    if (layer === null) return { text: CONTRAST_UNREADABLE_TEXT, tone: 'unknown' };
    chain.push(layer);
    if (layer.a >= 1) break;
  }
  if (!chain.some((layer) => layer.a >= 1)) return { text: input.backdrop === null ? CONTRAST_UNKNOWN_TEXT : CONTRAST_PAGE_TEXT, tone: 'unknown' };
  const ratio = contrastRatio(input.colour, chain);
  const aim = minContrastFor(input.fontPx ?? 16, input.weight ?? 400);
  const words = ratioWords(ratio);
  return ratio >= aim ? { text: `Good contrast (${words} to 1)`, tone: 'good' } : { text: `Poor contrast (${words} to 1). Aim for ${aim} or more.`, tone: 'poor' };
};

const VAR_REF = /^var\(\s*(--[A-Za-z0-9_-]{1,64})\s*\)$/;

/** CSS system colours: the browser picks them for the frame's own scheme, so the page can't read them. */
const SYSTEM_COLOUR = /^(?:accentcolor|accentcolortext|activetext|buttonborder|buttonface|buttontext|canvas|canvastext|field|fieldtext|graytext|highlight|highlighttext|linktext|mark|marktext|selecteditem|selecteditemtext|visitedtext|activeborder|activecaption|appworkspace|background|buttonhighlight|buttonshadow|captiontext|inactiveborder|inactivecaption|inactivecaptiontext|infobackground|infotext|menu|menutext|scrollbar|threeddarkshadow|threedface|threedhighlight|threedlightshadow|threedshadow|window|windowframe|windowtext)$/i;

/**
 * A colour value as the contrast can read it, or null. A value the file already has (`unchanged`) is what the browser
 * computed for it, first and only: a token overridden in a dark scheme or a scoped rule is painted as computed. A typed
 * value: `currentcolor` (the whole value) is the text colour (`current`), never the canvas's black; `var(--name)` alone
 * is that colour token's value; a plain colour is itself. Anything the page would resolve differently from the frame
 * is not plain: a mix or relative colour from `currentcolor`, `light-dark()`, a system colour, `var()` with a fallback.
 */
export const readableColour = (
  value: string,
  context: { unchanged: boolean; computed: string | null; current: string | null; tokens: readonly PanelToken[] },
  parse: (text: string) => Rgba | null = rgbaOf,
): string | null => {
  const readable = (text: string | null): string | null => (text !== null && parse(text) !== null ? text : null);
  if (context.unchanged) return readable(context.computed);
  const text = value.trim();
  if (/^currentcolor$/i.test(text)) return readable(context.current);
  const name = VAR_REF.exec(text)?.[1];
  if (name !== undefined) {
    const token = context.tokens.find((one) => one.name === name);
    return token === undefined ? null : readable(token.value);
  }
  if (text === '' || /currentcolor|light-dark\(|var\(|env\(|attr\(/i.test(text) || SYSTEM_COLOUR.test(text)) return null;
  return readable(text);
};

// ---------------------------------------------------------------- moving to another part

/**
 * Typed values when the panel moves to another part (as focus leaving it): the ones that can be used are written, a
 * refused one goes back to what it was, and one sentence names what was not saved.
 */
export const withoutErrors = (
  fields: readonly { spec: { write: string; label: string }; error: string | null; changed: boolean }[],
  pending: Pending,
): { pending: Pending; text: string | null } => {
  const refused = fields.filter((field) => field.changed && field.error !== null);
  if (refused.length === 0) return { pending, text: null };
  const out: Record<string, string> = { ...pending };
  for (const field of refused) delete out[field.spec.write];
  const labels = refused.map((field) => field.spec.label);
  const first = refused[0];
  const text =
    refused.length === 1 && first !== undefined
      ? `${first.spec.label} wasn’t saved. ${first.error ?? ''}`.trim()
      : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1) ?? ''} weren’t saved. Their values can’t be used here.`;
  return { pending: out, text };
};

// ---------------------------------------------------------------- the part's box

const NO_TURN = /^(?:none|0(?:\.0+)?(?:deg|rad|turn|grad)?)$/i;

/**
 * The part is turned, flipped or scaled (as typed, or as the frame says of it or of a part around it): handles drawn on
 * its box would drag the wrong way, so they are off. Any rotation but 0 counts (half round too: the box looks the same
 * but its edges are the other way), and so does a flip. Its box on screen is also held against its size before any
 * transform (`layoutSize`, border and padding included), wider or taller, for what the frame could not name (a zoom).
 * An older frame that sends neither leaves it to the typed rotate and scale.
 */
export const turnedOrScaled = (input: {
  rotate: string;
  scale: string;
  transformed: boolean | undefined;
  rect: { w: number; h: number } | null;
  layoutSize: { w: number; h: number } | null;
}): boolean => {
  const rotate = input.rotate.trim();
  if (rotate !== '' && !NO_TURN.test(rotate)) return true;
  const scale = input.scale.trim();
  if (scale !== '' && scale !== 'none' && !scale.split(/\s+/).every((part) => Number(part) === 1)) return true;
  if (input.transformed === true) return true;
  if (input.rect === null || input.layoutSize === null) return false;
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1.5;
  return !(near(input.rect.w, input.layoutSize.w) && near(input.rect.h, input.layoutSize.h));
};

/** Effects typed on the part that change how its text reaches the screen: opacity below 1, a filter, an inset shadow. */
export const typedEffects = (input: { opacity: string; filter: string; shadow: string }): boolean => {
  const opacity = input.opacity.trim();
  const value = opacity.endsWith('%') ? Number(opacity.slice(0, -1)) / 100 : Number(opacity);
  if (opacity !== '' && !(value >= 1)) return true;
  const filter = input.filter.trim().toLowerCase();
  if (filter !== '' && filter !== 'none') return true;
  return /\binset\b/i.test(input.shadow);
};


/** The part's box as the frame reported it (document px), or null when it isn't a sane box; a zero side counts as 1 px. */
export const boxFromRect = (value: unknown): Rect | null => {
  if (!isInspectRect(value)) return null;
  return { x: value.x, y: value.y, w: Math.max(1, value.w), h: Math.max(1, value.h) };
};

/**
 * Where a part is in the file after Move up or Move down put it before or after `neighbour` (its element sibling): the
 * same parent, and among its own tag it takes the neighbour's place when they share a tag. Null when they don't share a
 * parent (the frame is then asked by a click again).
 */
export const swappedTarget = (target: ElementTarget, neighbour: ElementTarget): ElementTarget | null => {
  const last = target.steps.at(-1);
  const other = neighbour.steps.at(-1);
  if (last === undefined || other === undefined || target.steps.length !== neighbour.steps.length) return null;
  const sameParent = target.steps.slice(0, -1).every((step, index) => {
    const theirs = neighbour.steps[index];
    return theirs !== undefined && theirs.tag === step.tag && theirs.nth === step.nth;
  });
  if (!sameParent) return null;
  return { ...target, steps: [...target.steps.slice(0, -1), { ...last, nth: other.tag === last.tag ? other.nth : last.nth }] };
};

/** Room kept between the part and the sheet's top edge, in screen px. */
const SHEET_CLEARANCE = 12;

/**
 * How far to move the view up (screen px) so the part's bottom sits above the rail's sheet, never so far that the part's
 * top leaves the view: 0 when it is clear already.
 */
export const clearOfSheet = (part: { top: number; bottom: number }, view: { sheetTop: number; viewTop: number }): number => {
  const over = part.bottom + SHEET_CLEARANCE - view.sheetTop;
  const room = part.top - (view.viewTop + SHEET_CLEARANCE);
  if (![over, room].every(Number.isFinite) || over <= 0) return 0;
  return Math.max(0, Math.min(over, room));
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

const TYPE_NAME = /font|text|type|leading|tracking|weight|line-height|letter/i;
const LENGTH = /^-?\d*\.?\d+(px|rem|em|%|ch|vw|vh)$/i;

/**
 * The design's own `tokens.css` variables (the service's `tokens` list, linked or not) as the panel offers them when no
 * system is linked: there are no sections, so a value that reads as a colour is a colour, a name says shadow, radius or
 * type, and a plain length is spacing. Anything else (a time, a formula, a `var()`) is not offered.
 */
export const tokensFromDesign = (tokens: readonly { name: string; value: string }[], parse: (text: string) => Rgba | null = rgbaOf): PanelToken[] => {
  const out: PanelToken[] = [];
  for (const token of tokens) {
    const value = token.value.trim();
    if (!TOKEN_NAME.test(token.name) || value === '' || value.length > 200 || /var\(/i.test(value)) continue;
    const kind: TokenKind | null =
      parse(value) !== null ? 'colour'
      : /shadow|elevation/i.test(token.name) ? 'shadow'
      : /radius|round/i.test(token.name) ? 'radius'
      : TYPE_NAME.test(token.name) ? 'type'
      : LENGTH.test(value) ? 'spacing'
      : null;
    if (kind !== null) out.push({ name: token.name, value, kind });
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

/** A number with or without a unit (a size, a weight, a line height): what the type fields other than the font take. */
const NUMERIC = /^-?\d*\.?\d+[a-z%]*$/i;

export const tokensFor = (spec: FieldSpec, tokens: readonly PanelToken[]): PanelToken[] => {
  const kind = kindOfField(spec);
  if (kind === null) return [];
  // Type tokens share one kind: the font field takes the families, the sizes, weights and spacing take the numbers.
  const fits = (token: PanelToken): boolean => kind !== 'type' || (spec.write === 'font-family') !== NUMERIC.test(token.value);
  return tokens.filter((token) => token.kind === kind && fits(token)).slice(0, TOKENS_PER_FIELD_MAX);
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

const END_HANDLES: ReadonlySet<Handle> = new Set(['e', 's', 'se']);

/**
 * The handles a part shows at its size on screen: all eight on a placed part, the right, bottom and corner ones on a part in
 * the flow (`end`). A side shorter than three handles loses its middle one, so the corner handles never cover it and every
 * handle shown can be grabbed. `size`: a handle's side in screen px (bigger for a finger).
 */
export const handlesFor = (screen: { w: number; h: number }, edges: 'all' | 'end', size: number): Handle[] =>
  HANDLES.filter((handle) => {
    if (edges === 'end' && !END_HANDLES.has(handle)) return false;
    if ((handle === 'e' || handle === 'w') && !(screen.h >= size * 3)) return false;
    if ((handle === 'n' || handle === 's') && !(screen.w >= size * 3)) return false;
    return true;
  });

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
    // At the 1 or 10,000 px edge the factor stops, so the other side keeps the ratio too.
    const most = RESIZE_MAX / Math.max(start.width, start.height);
    const least = RESIZE_MIN / Math.min(start.width, start.height);
    const kept = Math.min(most, Math.max(least, factor));
    width = start.width * kept;
    height = start.height * kept;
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
