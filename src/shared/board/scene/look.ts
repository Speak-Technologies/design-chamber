// The whiteboard's look: its colours, text sizes, line widths, radii and padding as data, behind the `SceneLook`
// the scene builder asks for (scene/build.ts; documentation/specs/phase-4-whiteboard-technical.md AD-2, AD-26).
// Pure: no DOM, no Node. The canvas backend (the editor), the SVG backend (thumbnails, `dc check` pictures,
// exports) and the check rules all read this one look, so a board shows and measures the same everywhere.
//
// Colours are fixed hex values here on purpose (requirement W-D5). A board colour is content, not host chrome: the
// same yellow sticky has to read right on any OpenChamber theme and in an exported file, so it never follows a
// host token. The editor may still tint the surround (the area outside the board) from host tokens. Every colour
// has a role name (`yellow`, `ink`) with a light and a dark rendering; the file stores the name, never the hex.
//
// Two palettes (the requirement spec's "Colour palette"):
// - block colours: stickies, shape fills, sections, dots and the highlighter (`BLOCK_COLOURS`);
// - ink colours: text, lines and connectors (`INK_COLOURS`). `white` is for use on dark fills: on the light board
//   it is the one name the check can flag for contrast, by design.
// A colour from the wrong palette for a role falls back to that role's default, and a custom `#rrggbb` is used as
// written (a section tint mixes it into the board, so a strong colour does not hide its items). `token:<--name>`
// colours are resolved in W5 and draw as the default until then.
//
// The contrast rule (AD-26): every pair of fill and text ink the look produces passes WCAG 4.5:1 in both schemes,
// `inkOn` picks the better of two fixed inks for any fill (custom hex included), and
// `test/shared/board/scene-look.test.ts` proves it for every shipped pair. So `board-contrast` findings only ever
// come from custom colours, `token:` colours and `white` ink.
//
// The hand-drawn variant (`lookFor(scheme, { hand: true })`) sets sticky text in the 'DC Board Hand' family
// (`fonts/faces.ts` maps the `hand` font to it) and changes nothing else.

import { contrastRatio } from '../../color.ts';
import type { BoardColor, BoardFont, BoardTextSize } from '../schema.ts';
import type { Paint, PaintRole, SceneLook, TextKind } from './build.ts';

export type BoardScheme = 'light' | 'dark';

/** Block colours, in palette order (the colour picker, the guide and a mind map's branches use this order). */
export const BLOCK_COLOURS = Object.freeze(['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray', 'white'] as const);
export type BlockColour = (typeof BLOCK_COLOURS)[number];

/** Ink colours, in palette order. */
export const INK_COLOURS = Object.freeze(['ink', 'terracotta', 'blue', 'green', 'purple', 'white'] as const);
export type InkColour = (typeof INK_COLOURS)[number];

/** Every colour name the board knows, by palette. */
export const BOARD_COLOURS = Object.freeze({ block: BLOCK_COLOURS, ink: INK_COLOURS });

/** The colour a role uses when the item names none (or a name from the wrong palette). */
export const DEFAULT_COLOURS = Object.freeze({ sticky: 'yellow', shape: 'blue', section: 'gray', dot: 'blue', ink: 'ink' } as const);

type Block = { fill: Paint; tint: Paint; tintLine: Paint; edge: Paint };
type Look = { background: Paint; block: Record<BlockColour, Block>; ink: Record<InkColour, Paint>; darkInk: Paint; lightInk: Paint; link: Paint; placeholder: { fill: Paint; ink: Paint } };

const LIGHT: Look = {
  background: '#fbfaf7',
  block: {
    yellow: { fill: '#ffe58a', tint: '#fbf3d0', tintLine: '#e6d48a', edge: '#d9a400' },
    orange: { fill: '#ffc58f', tint: '#fcead8', tintLine: '#eac39c', edge: '#e0711a' },
    pink: { fill: '#ffbdd6', tint: '#fbe3ed', tintLine: '#eab4cb', edge: '#d6457f' },
    green: { fill: '#bfe6ae', tint: '#e5f3de', tintLine: '#b6d6a6', edge: '#4a9d3a' },
    blue: { fill: '#b3d8ff', tint: '#e1eefc', tintLine: '#a9c8ec', edge: '#2f7be0' },
    purple: { fill: '#d8c4ff', tint: '#ece5fb', tintLine: '#cbbae9', edge: '#8a5ce6' },
    gray: { fill: '#e3e3e0', tint: '#eeede9', tintLine: '#d0cec7', edge: '#8a8a85' },
    white: { fill: '#ffffff', tint: '#ffffff', tintLine: '#d6d4cd', edge: '#b8b8b2' },
  },
  ink: { ink: '#1f1f1d', terracotta: '#a8481a', blue: '#1f5bbd', green: '#2f6c1f', purple: '#6035bd', white: '#ffffff' },
  darkInk: '#1f1f1d',
  lightInk: '#f6f4ee',
  link: '#154a9c',
  placeholder: { fill: '#ecebe7', ink: '#5f5e57' },
};

const DARK: Look = {
  background: '#1c1b1a',
  block: {
    yellow: { fill: '#6e5a12', tint: '#2e2812', tintLine: '#5a4a14', edge: '#e6bd3a' },
    orange: { fill: '#7a4316', tint: '#33261a', tintLine: '#613a1c', edge: '#f09a52' },
    pink: { fill: '#7a2c4b', tint: '#33202a', tintLine: '#613046', edge: '#f07aa8' },
    green: { fill: '#2f5a26', tint: '#1f2d1c', tintLine: '#2f4a28', edge: '#7ccb68' },
    blue: { fill: '#1f4a78', tint: '#1b2838', tintLine: '#27456a', edge: '#5fa3f5' },
    purple: { fill: '#4a3380', tint: '#292238', tintLine: '#443466', edge: '#a98af0' },
    gray: { fill: '#3d3d3a', tint: '#262523', tintLine: '#42413e', edge: '#a3a39d' },
    white: { fill: '#2f2f2c', tint: '#2e2d2b', tintLine: '#4a4945', edge: '#d0d0ca' },
  },
  ink: { ink: '#f1efe9', terracotta: '#f0956a', blue: '#8ab8ff', green: '#93d27c', purple: '#c3a8ff', white: '#ffffff' },
  darkInk: '#1f1f1d',
  lightInk: '#f6f4ee',
  link: '#d0e3ff',
  placeholder: { fill: '#2b2a28', ink: '#aaa8a0' },
};

/** The two renderings as data: for the editor's colour picker swatches, the guide and the tests. */
export const BOARD_PALETTES: Readonly<Record<BoardScheme, Readonly<Look>>> = Object.freeze({ light: LIGHT, dark: DARK });

// ---- contrast: `shared/color.ts`'s WCAG maths, so the look and the board check agree ----

const HEX6 = /^#[0-9a-fA-F]{6}$/;

const channels = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** WCAG contrast ratio (1 to 21) of an opaque `#rrggbb` text colour over a `#rrggbb` fill; 1 when either is not one. */
export const hexContrast = (text: string, fill: string): number => {
  if (!HEX6.test(text) || !HEX6.test(fill)) return 1;
  const [tr, tg, tb] = channels(text);
  const [fr, fg, fb] = channels(fill);
  return contrastRatio({ r: tr, g: tg, b: tb, a: 1 }, [{ r: fr, g: fg, b: fb, a: 1 }]);
};

/** `top` mixed over `bottom` by `amount` (0 to 1) of `top`, as `#rrggbb`. */
const mix = (top: string, bottom: string, amount: number): Paint => {
  const t = channels(top);
  const b = channels(bottom);
  const part = (i: 0 | 1 | 2): string => Math.round(t[i] * amount + b[i] * (1 - amount)).toString(16).padStart(2, '0');
  return `#${part(0)}${part(1)}${part(2)}`;
};

/** WCAG AA for body text; the look keeps every pair it makes at or above it. */
const MIN_TEXT_CONTRAST = 4.5;

// ---- sizes ----

const TEXT_SIZES: Readonly<Record<string, number>> = { s: 14, m: 20, l: 32, xl: 48, xxl: 72 };
const STICKY_SIZES: Readonly<Record<string, number>> = { s: 16, m: 20, l: 28, xl: 36, xxl: 48 };
const SHAPE_SIZES: Readonly<Record<string, number>> = { s: 14, m: 18, l: 26, xl: 36, xxl: 52 };
const FIXED_SIZES: Readonly<Record<'section' | 'connector' | 'label', number>> = { section: 18, connector: 14, label: 14 };
/** What a size means when the file names none (the format row shows it as the item's size). */
export const DEFAULT_SIZE: Readonly<Record<'sticky' | 'text' | 'shape', string>> = { sticky: 'm', text: 'm', shape: 'm' };

const NAMED = (table: Readonly<Record<string, number>>, size: string): number => (Object.hasOwn(table, size) ? table[size] : undefined) ?? table.m ?? 20;

/** A text item's font size from its `size` (a name or a number), the same in every scheme. */
export const textItemSize = (size: unknown): number =>
  typeof size === 'number' && Number.isFinite(size) ? size : NAMED(TEXT_SIZES, typeof size === 'string' ? size : DEFAULT_SIZE.text);

// ---- the look ----

export type LookOptions = { hand?: boolean };

const isName = <T extends string>(names: readonly T[], value: string | undefined): value is T => value !== undefined && (names as readonly string[]).includes(value);

/** The `SceneLook` for one scheme. `hand` sets sticky text in the 'DC Board Hand' family. */
export function lookFor(scheme: BoardScheme, options: LookOptions = {}): SceneLook {
  const L = scheme === 'dark' ? DARK : LIGHT;
  const stickyFont: BoardFont = options.hand === true ? 'hand' : 'sans';

  const custom = (color: BoardColor | undefined): string | null => (typeof color === 'string' && HEX6.test(color) ? color.toLowerCase() : null);
  const blockName = (color: BoardColor | undefined, fallback: BlockColour): BlockColour => (isName(BLOCK_COLOURS, color) ? color : fallback);
  const inkName = (color: BoardColor | undefined): InkColour => (isName(INK_COLOURS, color) ? color : DEFAULT_COLOURS.ink);

  const inkOn = (fill: Paint): Paint => {
    const dark = hexContrast(L.darkInk, fill);
    const light = hexContrast(L.lightInk, fill);
    if (Math.max(dark, light) >= MIN_TEXT_CONTRAST) return dark >= light ? L.darkInk : L.lightInk;
    // A mid-tone fill (a custom colour, a dot's edge colour): the board's inks cannot reach the minimum, pure black or white always can.
    return hexContrast('#000000', fill) >= hexContrast('#ffffff', fill) ? '#000000' : '#ffffff';
  };

  const sectionFill = (color: BoardColor | undefined): Paint => {
    const hex = custom(color);
    return hex !== null ? mix(hex, L.background, 0.18) : L.block[blockName(color, DEFAULT_COLOURS.section)].tint;
  };

  /** An ink colour by name, else a block colour's edge (lines and the highlighter take both palettes), else the default ink. */
  const lineInk = (color: BoardColor | undefined): Paint => {
    const hex = custom(color);
    if (hex !== null) return hex;
    if (isName(INK_COLOURS, color)) return L.ink[color];
    if (isName(BLOCK_COLOURS, color)) return L.block[color].edge;
    return L.ink[DEFAULT_COLOURS.ink];
  };

  const paint = (color: BoardColor | undefined, role: PaintRole): Paint => {
    switch (role) {
      case 'sticky':
      case 'shape': {
        const hex = custom(color);
        return hex ?? L.block[blockName(color, role === 'sticky' ? DEFAULT_COLOURS.sticky : DEFAULT_COLOURS.shape)].fill;
      }
      case 'section':
        return sectionFill(color);
      case 'section-line': {
        const hex = custom(color);
        return hex !== null ? mix(hex, L.background, 0.45) : L.block[blockName(color, DEFAULT_COLOURS.section)].tintLine;
      }
      case 'section-title':
        return inkOn(sectionFill(color));
      case 'text':
        return custom(color) ?? L.ink[inkName(color)];
      case 'dot': {
        const hex = custom(color);
        if (hex !== null) return hex;
        if (isName(BLOCK_COLOURS, color)) return L.block[color].edge;
        return isName(INK_COLOURS, color) ? L.ink[color] : L.block[DEFAULT_COLOURS.dot].edge;
      }
      case 'line':
      case 'connector':
      case 'stroke':
        return lineInk(color);
    }
  };

  const textSize = (size: BoardTextSize | undefined, kind: TextKind): number => {
    if (typeof size === 'number' && Number.isFinite(size)) return size;
    if (kind === 'sticky') return NAMED(STICKY_SIZES, typeof size === 'string' ? size : DEFAULT_SIZE.sticky);
    if (kind === 'text') return textItemSize(size);
    if (kind === 'shape') return NAMED(SHAPE_SIZES, typeof size === 'string' ? size : DEFAULT_SIZE.shape);
    return FIXED_SIZES[kind];
  };

  return {
    theme: scheme,
    background: L.background,
    paint,
    inkOn,
    link: L.link,
    textSize,
    stickyMinSize: 12,
    stickyFont,
    lineWidth: (weight) => (weight === 1 ? 1.5 : weight === 4 ? 5 : 2.5),
    // Both canvas and SVG draw round caps, so a dot is a zero-length dash.
    dash: (style, width) => (style === 'dashed' ? [width * 4, width * 3] : style === 'dotted' ? [0.1, width * 2.2] : undefined),
    radius: { sticky: 4, section: 10, picture: 6 },
    padding: { sticky: 16, shape: 10, section: 16, label: 6 },
    placeholder: { ...L.placeholder },
    shadows: true,
  };
}

export const lightLook: SceneLook = lookFor('light');
export const darkLook: SceneLook = lookFor('dark');

/** How wide the edge round words over a screen is, both sides together, as a share of the letters' size. */
export const HALO_SHARE = 0.12;

/**
 * `look` for drawings over a canvas's screens. A screen is light or dark whatever the app's theme is, so words with nothing
 * of their own behind them (plain text, the label of an empty outline) get an edge in the opposite tone.
 */
export const overScreens = (look: SceneLook): SceneLook => ({ ...look, halo: (ink) => (look.edge !== undefined ? look.background : look.inkOn(ink)) });
