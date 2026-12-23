// The chart palette (documentation/specs/phase-4-data-technical.md AD-D16): series colours, text, muted, grid, axis,
// up, down and surface for one scheme, worked out from the data page's design system copy and the host theme, so
// charts follow the user's theme. Pure: no DOM, no Node.
//
// `chartPalette({ system, host, scheme })`:
// 1. System series: tokens named `--chart-<n>`, `--series-<n>`, `--data-<n>` or `--color-chart-<n>` (n from 1), with
//    the scheme's value (dark falls back to light). Up and down from its success and error tokens.
// 2. No system series: derived from host tokens, in order `primary`, `info`, `success`, `warning`, `error`, then the
//    optional `syntax*` tokens; a colour is kept when it reaches 3:1 against both the page background and the card
//    surface and sits at least 0.1 (OKLab distance) from every colour already kept.
// 3. Fewer than 4 survive: the built-in colour-blind-safe set in Okabe-Ito order, its lightness moved per scheme until
//    it reaches 3:1. A colour that had to move far to get there (Okabe-Ito yellow on a light ground turns olive, next
//    to the orange) goes after the others.
// The slots left after rule 1 or 2, and the built-in set itself, are filled so each colour is 0.1 apart from those
// before it where it can be: one too close has its lightness moved further (still 3:1, hue kept), else waits for the
// last slots. A system colour under 3:1 has its lightness moved the same way, so every series colour this returns passes
// 3:1 on both grounds in both schemes (`test/shared/data/scene/palette.test.ts`). Text, muted, up and down reach
// 4.5:1 (they write words), lightness moved the same way when a token does not.
//
// These values are chart content, like the wall picture palette, not host chrome: the window sets them as
// `--dc-series-<n>` and friends on the data root only (`paletteCssVars`), and the string backend writes them.

import { compositeOver, contrastRatio, parseCssColor, type Rgba } from '../../color.ts';
import { tokenValues } from '../../system-copy.ts';
import { SERIES_SLOTS, type SceneSlot } from './types.ts';

export type PaletteScheme = 'light' | 'dark';

/** The host tokens the palette reads: a subset of the SDK's `HostThemeTokens`, each a CSS colour. */
export type PaletteHostTokens = {
  background: string;
  elevated?: string;
  foreground: string;
  muted: string;
  border?: string;
  primary?: string;
  info?: string;
  success?: string;
  warning?: string;
  error?: string;
  successText?: string;
  errorText?: string;
  syntaxKeyword?: string;
  syntaxString?: string;
  syntaxNumber?: string;
  syntaxFunction?: string;
  syntaxType?: string;
  syntaxVariable?: string;
  syntaxOperator?: string;
};

/** One token of the page's design system copy: its CSS name and its light and dark values. */
export type PaletteSystemToken = { name: string; light: string | null; dark: string | null };

export type ChartPalette = {
  scheme: PaletteScheme;
  /** Where the series came from: the system, the host theme, or the built-in set (rule 3). */
  source: 'system' | 'host' | 'fallback';
  /** Eight `#rrggbb` colours, slot 1 first. */
  series: string[];
  text: string;
  muted: string;
  grid: string;
  axis: string;
  up: string;
  down: string;
  surface: string;
};

/** Series colours reach this against both grounds (WCAG 2.1 non-text contrast). */
export const SERIES_MIN_CONTRAST = 3;
/** Text colours (labels, the compare line) reach this. */
export const TEXT_MIN_CONTRAST = 4.5;
/** Two kept series are at least this far apart in OKLab (any seven of the OpenChamber themes are, light and dark). */
export const SERIES_MIN_DISTANCE = 0.1;
/** A built-in colour whose OKLab lightness moved more than this to reach 3:1 has lost its look and goes last. */
const BUILT_IN_MOVE_MAX = 0.15;
/** Below this many host-derived colours, the built-in set is used (rule 3). */
export const HOST_SERIES_MIN = 4;

/** Okabe and Ito's colour-blind-safe set, in their order with black last (charts lead with a hue). */
export const OKABE_ITO = Object.freeze(['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7', '#000000'] as const);

/** Host token names tried for rule 2, in order. */
export const HOST_SERIES_ORDER = Object.freeze([
  'primary',
  'info',
  'success',
  'warning',
  'error',
  'syntaxKeyword',
  'syntaxString',
  'syntaxNumber',
  'syntaxFunction',
  'syntaxType',
  'syntaxVariable',
  'syntaxOperator',
] as const satisfies readonly (keyof PaletteHostTokens)[]);

const SYSTEM_SERIES_PATTERNS = [/^--chart-(\d{1,2})$/, /^--series-(\d{1,2})$/, /^--data-(\d{1,2})$/, /^--color-chart-(\d{1,2})$/];
const SYSTEM_UP = ['--success', '--color-success', '--positive', '--color-positive'];
const SYSTEM_DOWN = ['--error', '--color-error', '--danger', '--color-danger', '--negative', '--color-negative'];

/** Stand-in grounds when a token cannot be read. Chart content, not host chrome. */
const STAND_IN_GROUND: Readonly<Record<PaletteScheme, string>> = { light: '#ffffff', dark: '#1c1c1c' };
const STAND_IN_TEXT: Readonly<Record<PaletteScheme, string>> = { light: '#1f1f1f', dark: '#ececec' };

// ---- colour maths ----

type Rgb = { r: number; g: number; b: number };

const toHex = (c: Rgb): string => {
  const part = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`;
};
const asRgba = (c: Rgb): Rgba => ({ ...c, a: 1 });

/** WCAG contrast of two opaque colours (shared/color.ts maths). */
export const contrast = (a: Rgb, b: Rgb): number => contrastRatio(asRgba(a), [asRgba(b)]);

/** A CSS colour made opaque over `ground`, or null when it cannot be read here. */
const readColour = (text: string | null | undefined, ground: Rgb): Rgb | null => {
  if (typeof text !== 'string' || text.length > 64) return null;
  const parsed = parseCssColor(text);
  if (parsed === null) return null;
  const solid = parsed.a >= 1 ? parsed : compositeOver(parsed, asRgba(ground));
  return { r: solid.r, g: solid.g, b: solid.b };
};

const toLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number): number => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);

export type Oklab = { L: number; a: number; b: number };

export const toOklab = (c: Rgb): Oklab => {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
};

const fromOklab = (c: Oklab): Rgb => {
  const l = (c.L + 0.3963377774 * c.a + 0.2158037573 * c.b) ** 3;
  const m = (c.L - 0.1055613458 * c.a - 0.0638541728 * c.b) ** 3;
  const s = (c.L - 0.0894841775 * c.a - 1.291485548 * c.b) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
};

/** Euclidean distance in OKLab. */
export const oklabDistance = (x: Rgb, y: Rgb): number => {
  const p = toOklab(x);
  const q = toOklab(y);
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
};

const clampRgb = (c: Rgb): Rgb => ({ r: Math.round(Math.min(255, Math.max(0, c.r))), g: Math.round(Math.min(255, Math.max(0, c.g))), b: Math.round(Math.min(255, Math.max(0, c.b))) });

const worstContrast = (c: Rgb, grounds: readonly Rgb[]): number => Math.min(...grounds.map((g) => contrast(c, g)));

/**
 * `c` with its OKLab lightness moved away from the grounds (darker on a light ground, lighter on a dark one), hue
 * kept, until it reaches `min` against every ground; black or white, whichever does better, when no lightness does.
 */
export const reachContrast = (c: Rgb, grounds: readonly Rgb[], min: number): Rgb => {
  const start = clampRgb(c);
  if (worstContrast(start, grounds) >= min) return start;
  const ground = grounds[0] ?? { r: 255, g: 255, b: 255 };
  const darker = toOklab(ground).L > 0.6;
  const lab = toOklab(start);
  for (let step = 1; step <= 100; step += 1) {
    const L = darker ? lab.L - step * 0.01 : lab.L + step * 0.01;
    if (L < 0 || L > 1) break;
    // Chroma shrinks as lightness nears the ends, so the colour stays inside sRGB.
    const keep = Math.max(0, Math.min(1, darker ? L / Math.max(0.01, lab.L) : (1 - L) / Math.max(0.01, 1 - lab.L)));
    const next = clampRgb(fromOklab({ L, a: lab.a * keep, b: lab.b * keep }));
    if (worstContrast(next, grounds) >= min) return next;
  }
  const black = { r: 0, g: 0, b: 0 };
  const white = { r: 255, g: 255, b: 255 };
  return worstContrast(black, grounds) >= worstContrast(white, grounds) ? black : white;
};

// ---- the palette ----

const systemValue = (token: PaletteSystemToken, scheme: PaletteScheme): string | null => (scheme === 'dark' ? (token.dark ?? token.light) : token.light);

const systemSeries = (tokens: readonly PaletteSystemToken[], scheme: PaletteScheme, ground: Rgb): Rgb[] => {
  const byIndex = new Map<number, Rgb>();
  for (const pattern of SYSTEM_SERIES_PATTERNS) {
    for (const token of tokens) {
      const match = pattern.exec(typeof token.name === 'string' ? token.name : '');
      const n = match === null ? NaN : Number(match[1]);
      if (!(n >= 1 && n <= 12) || byIndex.has(n)) continue;
      const colour = readColour(systemValue(token, scheme), ground);
      if (colour !== null) byIndex.set(n, colour);
    }
  }
  return [...byIndex.entries()].sort((x, y) => x[0] - y[0]).map(([, c]) => c);
};

const systemNamed = (tokens: readonly PaletteSystemToken[], names: readonly string[], scheme: PaletteScheme, ground: Rgb): Rgb | null => {
  for (const name of names) {
    const token = tokens.find((t) => t.name === name);
    const colour = token === undefined ? null : readColour(systemValue(token, scheme), ground);
    if (colour !== null) return colour;
  }
  return null;
};

const farEnough = (c: Rgb, kept: readonly Rgb[]): boolean => kept.every((k) => oklabDistance(c, k) >= SERIES_MIN_DISTANCE);

/**
 * The built-in set, each colour moved to 3:1 on these grounds, in Okabe-Ito order except that a colour moved more than
 * `BUILT_IN_MOVE_MAX` in lightness goes after the others.
 */
const builtIn = (grounds: readonly Rgb[]): Rgb[] => {
  const kept: Rgb[] = [];
  const moved: Rgb[] = [];
  for (const hex of OKABE_ITO) {
    const own = readColour(hex, { r: 0, g: 0, b: 0 }) ?? { r: 0, g: 0, b: 0 };
    const fit = reachContrast(own, grounds, SERIES_MIN_CONTRAST);
    (Math.abs(toOklab(fit).L - toOklab(own).L) > BUILT_IN_MOVE_MAX ? moved : kept).push(fit);
  }
  return [...kept, ...moved];
};

/**
 * `c` when it is far enough from every kept colour; else `c` with its OKLab lightness moved, 0.02 at a time, away
 * from the ground first and then toward it, hue kept, until it is far enough and still reaches 3:1; else null.
 */
const spreadFrom = (c: Rgb, kept: readonly Rgb[], grounds: readonly Rgb[]): Rgb | null => {
  if (farEnough(c, kept)) return c;
  const ground = grounds[0] ?? { r: 255, g: 255, b: 255 };
  const away = toOklab(ground).L > 0.6 ? -1 : 1;
  const lab = toOklab(c);
  for (let step = 1; step <= 20; step += 1) {
    for (const dir of [away, -away]) {
      const L = lab.L + dir * step * 0.02;
      if (L < 0.25 || L > 0.95) continue;
      // Chroma shrinks as lightness nears the ends, as in reachContrast.
      const keep = Math.max(0, Math.min(1, dir < 0 ? L / Math.max(0.01, lab.L) : (1 - L) / Math.max(0.01, 1 - lab.L)));
      const next = clampRgb(fromOklab({ L, a: lab.a * keep, b: lab.b * keep }));
      if (worstContrast(next, grounds) >= SERIES_MIN_CONTRAST && farEnough(next, kept)) return next;
    }
  }
  return null;
};

/** Fill `kept` to eight from `extra`, in order: each far enough apart (`spreadFrom`), then those that could not be. */
const fillTo8 = (kept: Rgb[], extra: readonly Rgb[], grounds: readonly Rgb[]): Rgb[] => {
  const out = kept.slice(0, 8);
  const later: Rgb[] = [];
  for (const c of extra) {
    if (out.length >= 8) break;
    const spread = spreadFrom(c, out, grounds);
    if (spread !== null) out.push(spread);
    else later.push(c);
  }
  for (const c of later) if (out.length < 8 && !out.some((k) => toHex(k) === toHex(c))) out.push(c);
  while (out.length < 8) out.push(out[out.length % Math.max(1, out.length)] ?? { r: 128, g: 128, b: 128 });
  return out;
};

/** The most of a system's `tokens.css` text read for chart colours; a longer file is read as far as this. */
export const SYSTEM_CSS_READ_MAX = 512 * 1024;
/** The most tokens one system gives the palette. */
const SYSTEM_TOKENS_MAX = 2_000;

/**
 * A page's design system copy (the text of its `system/tokens.css`) as palette tokens: each custom property with its
 * light value (top-level `:root`) and its dark value (`:root` in the dark media query), in file order. No file, an
 * empty one or one that does not parse gives none, so the palette falls through to the host theme (rule 2). Pure.
 */
export const systemTokensOfCss = (css: string | null | undefined): PaletteSystemToken[] => {
  if (typeof css !== 'string' || css === '') return [];
  const out: PaletteSystemToken[] = [];
  for (const [name, values] of tokenValues(css.length > SYSTEM_CSS_READ_MAX ? css.slice(0, SYSTEM_CSS_READ_MAX) : css)) {
    out.push({ name, light: values.light, dark: values.dark });
    if (out.length >= SYSTEM_TOKENS_MAX) break;
  }
  return out;
};

export type PaletteInput = { system?: readonly PaletteSystemToken[] | null; host: PaletteHostTokens | null; scheme: PaletteScheme };

/** The palette for one scheme (AD-D16). Never throws: unreadable tokens fall to the next rule or a stand-in. */
export function chartPalette(input: PaletteInput): ChartPalette {
  const scheme: PaletteScheme = input.scheme === 'dark' ? 'dark' : 'light';
  const host = input.host;
  const standIn = readColour(STAND_IN_GROUND[scheme], { r: 0, g: 0, b: 0 }) ?? { r: 255, g: 255, b: 255 };
  const background = readColour(host?.background, standIn) ?? standIn;
  const surface = readColour(host?.elevated, background) ?? background;
  const grounds = [background, surface];

  const tokens = Array.isArray(input.system) ? input.system.slice(0, 2_000) : [];
  const fromSystem = systemSeries(tokens, scheme, surface).map((c) => reachContrast(c, grounds, SERIES_MIN_CONTRAST));

  let source: ChartPalette['source'];
  let series: Rgb[];
  if (fromSystem.length > 0) {
    source = 'system';
    series = fillTo8(fromSystem, builtIn(grounds), grounds);
  } else {
    const kept: Rgb[] = [];
    for (const name of HOST_SERIES_ORDER) {
      const colour = readColour(host?.[name], surface);
      if (colour === null) continue;
      if (worstContrast(colour, grounds) < SERIES_MIN_CONTRAST) continue;
      if (!farEnough(colour, kept)) continue;
      kept.push(colour);
      if (kept.length === 8) break;
    }
    if (kept.length >= HOST_SERIES_MIN) {
      source = 'host';
      series = fillTo8(kept, builtIn(grounds), grounds);
    } else {
      source = 'fallback';
      // In Okabe-Ito order (a colour that lost its look last), each spread from those before it where it can be.
      series = fillTo8([], builtIn(grounds), grounds);
    }
  }

  const textBase = readColour(host?.foreground, surface) ?? readColour(STAND_IN_TEXT[scheme], surface) ?? { r: 0, g: 0, b: 0 };
  const text = reachContrast(textBase, grounds, TEXT_MIN_CONTRAST);
  const muted = reachContrast(readColour(host?.muted, surface) ?? text, grounds, TEXT_MIN_CONTRAST);
  // Grid lines are quiet on purpose (the host border); without one, muted mixed a third into the surface.
  const grid = readColour(host?.border, surface) ?? { r: muted.r * 0.3 + surface.r * 0.7, g: muted.g * 0.3 + surface.g * 0.7, b: muted.b * 0.3 + surface.b * 0.7 };
  const upBase = systemNamed(tokens, SYSTEM_UP, scheme, surface) ?? readColour(host?.successText, surface) ?? readColour(host?.success, surface) ?? series[2] ?? text;
  const downBase = systemNamed(tokens, SYSTEM_DOWN, scheme, surface) ?? readColour(host?.errorText, surface) ?? readColour(host?.error, surface) ?? series[5] ?? text;

  return {
    scheme,
    source,
    series: series.map(toHex),
    text: toHex(text),
    muted: toHex(muted),
    grid: toHex(grid),
    axis: toHex(muted),
    up: toHex(reachContrast(upBase, grounds, TEXT_MIN_CONTRAST)),
    down: toHex(reachContrast(downBase, grounds, TEXT_MIN_CONTRAST)),
    surface: toHex(surface),
  };
}

// ---- slots ----

/** The series slot for the series at `index` (0-based); past the eighth they repeat. */
export const seriesSlot = (index: number): (typeof SERIES_SLOTS)[number] => SERIES_SLOTS[((Math.floor(index) % 8) + 8) % 8] ?? 'series-1';

/** The CSS variable the window sets for a slot. A fixed name per slot, never built from data. */
export const slotVariable = (slot: SceneSlot): string => (slot.startsWith('series-') ? `--dc-${slot}` : `--dc-chart-${slot}`);

/** `var(--dc-series-3)`: what the DOM backend writes for a slot. */
export const slotVar = (slot: SceneSlot): string => `var(${slotVariable(slot)})`;

/** A slot's resolved `#rrggbb` value in a palette. */
export const slotValue = (palette: ChartPalette, slot: SceneSlot): string => {
  if (slot.startsWith('series-')) return palette.series[Number(slot.slice(7)) - 1] ?? palette.text;
  switch (slot) {
    case 'text':
      return palette.text;
    case 'muted':
      return palette.muted;
    case 'grid':
      return palette.grid;
    case 'axis':
      return palette.axis;
    case 'up':
      return palette.up;
    case 'down':
      return palette.down;
    default:
      return palette.surface;
  }
};

/** Every slot variable and its value, for the window to set on the data root (`style.setProperty`). */
export const paletteCssVars = (palette: ChartPalette): [string, string][] =>
  (['series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'series-6', 'series-7', 'series-8', 'text', 'muted', 'grid', 'axis', 'up', 'down', 'surface'] as const).map((slot) => [slotVariable(slot), slotValue(palette, slot)]);
