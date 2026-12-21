// The chrome colours and sizes the check's data document is drawn with (documentation/specs/phase-4-data-technical.md
// AD-D24 item 3). The window takes them live from the host theme (`ready.theme.tokens`, as `--oc-*`); the check runs in
// a separate process with no host, so it draws with the tokens the guest last reported for that scheme (`view.json`
// `themes`, written by the service: the backend half) or, when there are none, the stand-in set below.
//
// A closed list of names. Each colour is parsed by `parseCssColor` and written back as `#rrggbb` or `#rrggbbaa`, so no
// text of the theme's ever reaches the stylesheet; sizes are px numbers in a range; at most 2 KiB in all. Anything else
// drops that token, never the document.
//
// The list (amends the spec's 14 names): the chrome rules read `background`, `elevated`, `elevatedForeground`,
// `foreground`, `muted`, `mutedSurface`, `border`, `hover`, `primary` and the four status pairs; the chart palette
// (`scene/palette.ts`, AD-D16) also reads `info`, `success`, `warning`, `error` and the `syntax*` colours for its
// series. Without those the check's charts would be coloured differently from the window's, so they are carried too.
// `focus` is left out (the check draws no focus ring), and the font face too: both drawings use the system sans
// (`SCENE_FONT_STACK`), the face the scene's width estimator assumes.

import { parseCssColor } from '../color.ts';
import type { PaletteHostTokens, PaletteScheme } from './scene/palette.ts';

/** Colours every set has. */
export const CHROME_COLOUR_TOKENS = Object.freeze([
  'background',
  'elevated',
  'elevatedForeground',
  'foreground',
  'muted',
  'mutedSurface',
  'border',
  'hover',
  'primary',
  'info',
  'infoText',
  'success',
  'successText',
  'warning',
  'warningText',
  'error',
  'errorText',
] as const);
/** Colours a theme may have (the chart palette reads them for its series when it does). */
export const CHROME_SYNTAX_TOKENS = Object.freeze(['syntaxKeyword', 'syntaxString', 'syntaxNumber', 'syntaxFunction', 'syntaxType', 'syntaxVariable', 'syntaxOperator'] as const);
/** Sizes in CSS px: the root font size (rem is against it) and the card radius. */
export const CHROME_SIZE_TOKENS = Object.freeze(['fontSize', 'radius'] as const);
export const CHROME_TOKEN_NAMES = Object.freeze([...CHROME_COLOUR_TOKENS, ...CHROME_SYNTAX_TOKENS, ...CHROME_SIZE_TOKENS] as const);

export type ChromeColourToken = (typeof CHROME_COLOUR_TOKENS)[number];
export type ChromeSyntaxToken = (typeof CHROME_SYNTAX_TOKENS)[number];
export type ChromeTokens = Record<ChromeColourToken, string> & Partial<Record<ChromeSyntaxToken, string>> & { fontSize: number; radius: number };

/** A saved set larger than this (as JSON) is refused whole. */
export const CHROME_TOKENS_BYTES_MAX = 2_048;
/** A colour's text longer than this is refused before it is parsed. */
const VALUE_MAX = 64;
const FONT_SIZE = { min: 8, max: 32 } as const;
const RADIUS = { min: 0, max: 32 } as const;
/** The SDK's root font size when the theme names none (`applyHostTheme`: `fontSize ?? '0.875rem'`, of the browser's 16px). */
const HOST_DEFAULT_FONT = '0.875rem';
const BROWSER_FONT_PX = 16;

const COLOURS: ReadonlySet<string> = new Set([...CHROME_COLOUR_TOKENS, ...CHROME_SYNTAX_TOKENS]);

const byte = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');

/** A CSS colour as `#rrggbb` (opaque) or `#rrggbbaa`, or null when it is not one `parseCssColor` reads. */
const canonicalColour = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length === 0 || value.length > VALUE_MAX) return null;
  const parsed = parseCssColor(value);
  if (parsed === null) return null;
  const alpha = Math.round(Math.min(1, Math.max(0, parsed.a)) * 255);
  return `#${byte(parsed.r)}${byte(parsed.g)}${byte(parsed.b)}${alpha === 255 ? '' : byte(alpha)}`;
};

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

const size = (value: unknown, range: { min: number; max: number }): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max ? round3(value) : null;

type Loose = Record<string, unknown>;
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A saved set (`view.json` `themes.<scheme>`: untrusted) checked token by token; what fails is left out. */
export const parseChromeTokens = (raw: unknown): Partial<ChromeTokens> => {
  if (!isObject(raw)) return {};
  let bytes: number;
  try {
    bytes = JSON.stringify(raw).length;
  } catch {
    return {};
  }
  if (bytes > CHROME_TOKENS_BYTES_MAX) return {};
  const out: Partial<ChromeTokens> = {};
  for (const name of CHROME_TOKEN_NAMES) {
    if (!Object.hasOwn(raw, name)) continue;
    const value = raw[name];
    if (name === 'fontSize') {
      const n = size(value, FONT_SIZE);
      if (n !== null) out.fontSize = n;
    } else if (name === 'radius') {
      const n = size(value, RADIUS);
      if (n !== null) out.radius = n;
    } else if (COLOURS.has(name)) {
      const colour = canonicalColour(value);
      if (colour !== null) out[name] = colour;
    }
  }
  return out;
};

/** `14px` or `0.875rem` (against `remPx`) as px; null for anything else. */
const lengthPx = (value: unknown, remPx: number): number | null => {
  if (typeof value !== 'string') return null;
  const match = /^\s*(\d+(?:\.\d+)?)(px|rem)\s*$/.exec(value);
  if (match === null) return null;
  const n = Number(match[1]);
  return match[2] === 'rem' ? n * remPx : n;
};

/**
 * The set the guest reports from the SDK host theme it has now (`ready.theme.tokens`): the colours as the host sends
 * them, the root size and radius worked out in px as the SDK applies them (`fontSize` on the root against the
 * browser's 16 px, `radius` in rem against that root size). Then checked as a saved set would be.
 */
export const chromeTokensFromHost = (tokens: unknown): Partial<ChromeTokens> => {
  if (!isObject(tokens)) return {};
  const fontSize = lengthPx(typeof tokens.fontSize === 'string' ? tokens.fontSize : HOST_DEFAULT_FONT, BROWSER_FONT_PX);
  const raw: Loose = {};
  for (const name of [...CHROME_COLOUR_TOKENS, ...CHROME_SYNTAX_TOKENS]) if (typeof tokens[name] === 'string') raw[name] = tokens[name];
  if (fontSize !== null) raw.fontSize = round3(fontSize);
  const radius = lengthPx(tokens.radius, fontSize ?? 14);
  if (radius !== null) raw.radius = round3(radius);
  return parseChromeTokens(raw);
};

/**
 * The stand-in sets: OpenChamber's own default themes, `openchamber-light.json` and `openchamber-dark.json`
 * (`packages/ui/src/lib/theme/themes` in the OpenChamber source), the same values the visual harness's host sends
 * (`test/ui/visual/host.html` `THEMES`; `test/shared/data/chrome-tokens.test.ts` holds the two to each other). The
 * sizes are the SDK's defaults: a 14 px root (`0.875rem`) and the default theme's `0.5625rem` radius at that root.
 * They are a stand-in for the user's theme, used with the note finding `data-theme-stand-in`, never chart content of
 * their own: the chart colours come from them through the palette module like any theme's.
 */
export const DATA_CHECK_STAND_IN_TOKENS: Readonly<Record<PaletteScheme, Readonly<ChromeTokens>>> = Object.freeze({
  light: Object.freeze({
    background: '#fdfcfa',
    elevated: '#f3f2f0',
    elevatedForeground: '#44443d',
    foreground: '#44443d',
    muted: '#696960',
    mutedSurface: '#f7f6f4',
    border: '#e5e1debf',
    hover: '#0000000a',
    primary: '#b35017',
    info: '#2c6ebd',
    infoText: '#2c6ebd',
    success: '#517734',
    successText: '#517734',
    warning: '#886914',
    warningText: '#886914',
    error: '#b7493f',
    errorText: '#b7493f',
    fontSize: 14,
    radius: 7.875,
  }),
  dark: Object.freeze({
    background: '#120f0e',
    elevated: '#1b1918',
    elevatedForeground: '#dbd7cc',
    foreground: '#dbd7cc',
    muted: '#949187',
    mutedSurface: '#0e0c0b',
    border: '#242323bf',
    hover: '#ffffff0f',
    primary: '#da7c47',
    info: '#479fe6',
    infoText: '#6bb4f0',
    success: '#76ad4f',
    successText: '#8fc366',
    warning: '#c67f13',
    warningText: '#e0a040',
    error: '#da5b4a',
    errorText: '#ee7a6a',
    fontSize: 14,
    radius: 7.875,
  }),
});

/**
 * The set to draw a scheme with. A saved set with its grounds (`background` and `foreground`) is used, its missing
 * tokens filled from the stand-in; otherwise the stand-in whole, and `standIn` is true (the check then says so).
 */
export const resolveChromeTokens = (scheme: PaletteScheme, saved: unknown): { tokens: ChromeTokens; standIn: boolean } => {
  const base = DATA_CHECK_STAND_IN_TOKENS[scheme === 'dark' ? 'dark' : 'light'];
  const parsed = parseChromeTokens(saved);
  if (parsed.background === undefined || parsed.foreground === undefined) return { tokens: { ...base }, standIn: true };
  return { tokens: { ...base, ...parsed }, standIn: false };
};

/** What the chart palette reads of a set: the same names the window's `hostPaletteTokens` takes from the host. */
export const paletteHostOf = (tokens: ChromeTokens): PaletteHostTokens => {
  const out: PaletteHostTokens = {
    background: tokens.background,
    elevated: tokens.elevated,
    foreground: tokens.foreground,
    muted: tokens.muted,
    border: tokens.border,
    primary: tokens.primary,
    info: tokens.info,
    success: tokens.success,
    warning: tokens.warning,
    error: tokens.error,
    successText: tokens.successText,
    errorText: tokens.errorText,
  };
  for (const name of CHROME_SYNTAX_TOKENS) {
    const value = tokens[name];
    if (value !== undefined) out[name] = value;
  }
  return out;
};
