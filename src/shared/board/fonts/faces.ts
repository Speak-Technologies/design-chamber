// The whiteboard's bundled faces (documentation/specs/phase-4-whiteboard-technical.md AD-2 "Fonts"): which file is
// which board font, weight and style, and the CSS family each surface names. Pure data, no Node imports.
//
// Files live in `src/shared/board/fonts/files/<folder>/` and are copied as is into `dist/panel/fonts/` by
// `scripts/board-fonts.mjs`; their metrics are read at build time into `metrics.generated.ts` by
// `scripts/gen-board-metrics.mjs`. Licences and versions: `THIRD-PARTY.md` at the repo root.
//
// The CSS families are our own names ("DC Board Sans", ...), so a font of the same name installed on the user's
// machine, with other metrics, can never stand in for the bundled one, and host CSS never matches them by accident.
//
// Every renderer draws with the advance widths only: no kerning and no ligatures (`font-kerning: none`,
// `font-variant-ligatures: none`; Canvas 2D `fontKerning = 'none'`). The subset faces carry no kern, liga or calt
// at all; Source Serif 4 ships unmodified (its Reserved Font Name forbids a renamed subset), so for it the renderer
// switch is what keeps the editor, the check picture and the export in step with `layout.ts`.

import type { BoardFont } from '../schema.ts';

export type FaceStyle = 'regular' | 'bold' | 'italic' | 'bold-italic';
export const FACE_STYLES: readonly FaceStyle[] = Object.freeze(['regular', 'bold', 'italic', 'bold-italic']);

/** One face: a board font in one weight and style. */
export type FaceId = `${BoardFont}-${FaceStyle}`;

export type FaceInfo = {
  id: FaceId;
  font: BoardFont;
  style: FaceStyle;
  /** The CSS family every surface names in `@font-face` and `font-family`. */
  family: string;
  weight: 400 | 700;
  italic: boolean;
  /** Path under `fonts/files/` (and `dist/panel/fonts/`), forward slashes. */
  file: string;
};

/** CSS family per board font. */
export const BOARD_FONT_FAMILIES: Readonly<Record<BoardFont, string>> = Object.freeze({
  sans: 'DC Board Sans',
  serif: 'DC Board Serif',
  mono: 'DC Board Mono',
  hand: 'DC Board Hand',
});

/** What the face falls back to in CSS when the bundled file did not load (never used for layout). */
export const BOARD_FONT_GENERIC: Readonly<Record<BoardFont, string>> = Object.freeze({
  sans: 'sans-serif',
  serif: 'serif',
  mono: 'monospace',
  hand: 'cursive',
});

/**
 * The CSS `font-family` value every renderer uses for a board font: the face, then the bundled sans (which covers
 * more characters than the hand and serif faces, and is what `layout.ts` measures a missing character with), then
 * the generic family. Only our own fixed names: safe to put in an attribute or a canvas `font` string.
 */
export const boardFontStack = (font: BoardFont): string =>
  font === 'sans'
    ? `"${BOARD_FONT_FAMILIES.sans}", ${BOARD_FONT_GENERIC.sans}`
    : `"${BOARD_FONT_FAMILIES[font]}", "${BOARD_FONT_FAMILIES.sans}", ${BOARD_FONT_GENERIC[font]}`;

const FILE_STEMS: Readonly<Record<BoardFont, { folder: string; stem: string }>> = {
  sans: { folder: 'inter', stem: 'Inter' },
  serif: { folder: 'source-serif-4', stem: 'SourceSerif4' },
  mono: { folder: 'jetbrains-mono', stem: 'JetBrainsMono' },
  hand: { folder: 'shantell-sans', stem: 'ShantellSans' },
};

const STYLE_SUFFIX: Readonly<Record<FaceStyle, string>> = {
  regular: 'Regular',
  bold: 'Bold',
  italic: 'Italic',
  'bold-italic': 'BoldItalic',
};

const BOARD_FONT_ORDER: readonly BoardFont[] = ['sans', 'serif', 'mono', 'hand'];

/** Every bundled face, in a fixed order (font, then regular, bold, italic, bold-italic). */
export const BOARD_FACES: readonly FaceInfo[] = Object.freeze(
  BOARD_FONT_ORDER.flatMap((font) =>
    FACE_STYLES.map((style): FaceInfo => {
      const { folder, stem } = FILE_STEMS[font];
      return Object.freeze({
        id: `${font}-${style}` as const,
        font,
        style,
        family: BOARD_FONT_FAMILIES[font],
        weight: style === 'bold' || style === 'bold-italic' ? 700 : 400,
        italic: style === 'italic' || style === 'bold-italic',
        file: `${folder}/${stem}-${STYLE_SUFFIX[style]}.woff2`,
      });
    }),
  ),
);

export const faceIdOf = (font: BoardFont, bold: boolean, italic: boolean): FaceId =>
  `${font}-${bold ? (italic ? 'bold-italic' : 'bold') : italic ? 'italic' : 'regular'}`;

const FACE_BY_ID: ReadonlyMap<string, FaceInfo> = new Map(BOARD_FACES.map((face) => [face.id, face]));

/** The face for an id, or null for anything else (ids reach the SVG writer and are checked there). */
export const faceInfo = (id: string): FaceInfo | null => FACE_BY_ID.get(id) ?? null;
