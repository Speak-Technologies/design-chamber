// Where the text editor sits and how its text is set (WB AD-15): over the item, in the item's own text box, with the
// font, size, line height and alignment the board draws that item's text with, so the words do not move when the
// editor opens or closes. Sizes are board units; the editor is scaled by the camera. A sticky's text shrinks to fit
// while typing with the layout engine's `fitText` (stable: added text never makes it grow back), and its box grows
// when even the smallest size does not fit. Also: how far the board must move so the editor clears a phone keyboard.
// Pure.
//
// `TextLook` holds the numbers the scene draws text with. `DEFAULT_TEXT_LOOK` matches the renderer's scene today; the
// editor takes another look when the scene's own look is wired in.

import { BOARD_TEXT_MAX, BOARD_TEXT_SIZE_MAX, BOARD_TEXT_SIZE_MIN, BOARD_TITLE_MAX } from '../../../../shared/limits.ts';
import { fitText, LINE_HEIGHT } from '../../../../shared/board/fonts/layout.ts';
import { BOARD_FONTS, type BoardFont, type BoardItem, type RichText } from '../../../../shared/board/schema.ts';
import { centerOf, type Box, type Frame, type Point } from '../geometry.ts';

export type EditKind = 'sticky' | 'text' | 'shape' | 'section' | 'label';
export type Align = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

export type TextLook = {
  lineHeight: number;
  sticky: { pad: number; sizes: Readonly<Record<string, number>>; fallback: number; min: number; font: BoardFont };
  text: { sizes: Readonly<Record<string, number>>; fallback: number };
  shape: { pad: number; size: number };
  /** The title strip: `offset` from the section's top (negative: above it) and its height. */
  section: { size: number; offset: number; band: number; inset: number; minWidth: number };
  label: { size: number; width: number };
};

export const DEFAULT_TEXT_LOOK: TextLook = Object.freeze({
  lineHeight: LINE_HEIGHT,
  sticky: { pad: 16, sizes: { s: 16, m: 20, l: 28 }, fallback: 20, min: 10, font: 'sans' },
  text: { sizes: { s: 14, m: 20, l: 32, xl: 48, xxl: 72 }, fallback: 20 },
  shape: { pad: 10, size: 18 },
  section: { size: 18, offset: -34, band: 30, inset: 2, minWidth: 80 },
  label: { size: 14, width: 240 },
}) as TextLook;

export type EditBox = {
  kind: EditKind;
  /** The text box before rotation, board units. */
  box: Box;
  /** Degrees about `center`. */
  rotation: number;
  center: Point;
  font: BoardFont;
  size: number;
  bold: boolean;
  lineHeight: number;
  align: Align;
  valign: VAlign;
  /** How the box follows the text: down (taller as lines are added), right (wider, a text with auto width), none. */
  grow: 'down' | 'right' | 'none';
  /** Enter adds a line (else it finishes). */
  multiline: boolean;
  /** Rich: marks, lists and the formatting bar. Plain: a title or a label. */
  rich: boolean;
  /** The most characters the value may hold. */
  max: number;
};

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const fontOf = (value: unknown): BoardFont => ((BOARD_FONTS as readonly string[]).includes(value as string) ? (value as BoardFont) : 'sans');
const alignOf = (value: unknown, fallback: Align): Align => (value === 'left' || value === 'center' || value === 'right' ? value : fallback);
const valignOf = (value: unknown, fallback: VAlign): VAlign => (value === 'top' || value === 'middle' || value === 'bottom' ? value : fallback);

/** A text size in board units: a named size from the look, or a number held to 8 to 400. */
export const textSizeOf = (value: unknown, sizes: Readonly<Record<string, number>>, fallback: number): number => {
  const n = num(value);
  if (n !== undefined) return Math.max(BOARD_TEXT_SIZE_MIN, Math.min(BOARD_TEXT_SIZE_MAX, n));
  return typeof value === 'string' && Object.hasOwn(sizes, value) ? (sizes[value] ?? fallback) : fallback;
};

/** The sticky's text size for `text` in its inner box: the largest that fits, else the smallest and a taller box. */
export const stickyFit = (text: RichText | undefined, look: TextLook, size: number, inner: { w: number; h: number }): { size: number; height: number } => {
  const fit = fitText(text ?? '', { font: look.sticky.font, size, align: 'center', lineHeight: look.lineHeight }, inner, Math.min(size, look.sticky.min));
  return { size: fit.size, height: fit.height };
};

/**
 * The editor's box for an item, or null for an item with no text to edit. `frame` is what the view draws; `text` is
 * the value being typed (for a sticky's fit).
 */
export const editBoxFor = (item: BoardItem, frame: Frame, look: TextLook = DEFAULT_TEXT_LOOK, text?: RichText): EditBox | null => {
  const center = centerOf(frame);
  const base = { rotation: frame.rotation, center, lineHeight: look.lineHeight, bold: false };
  switch (item.type) {
    case 'sticky': {
      const pad = look.sticky.pad;
      const inner = { w: Math.max(1, frame.w - pad * 2), h: Math.max(1, frame.h - pad * 2) };
      const start = textSizeOf(item.size, look.sticky.sizes, look.sticky.fallback);
      const fixed = item.fit === 'fixed';
      const fit = fixed ? { size: start, height: inner.h } : stickyFit(text ?? (item.text as RichText | undefined), look, start, inner);
      return { ...base, kind: 'sticky', box: { x: frame.x + pad, y: frame.y + pad, w: inner.w, h: Math.max(inner.h, fit.height) }, font: look.sticky.font, size: fit.size, align: 'center', valign: 'middle', grow: fixed ? 'none' : 'down', multiline: true, rich: true, max: BOARD_TEXT_MAX };
    }
    case 'text': {
      const fixedWidth = item.width === 'fixed';
      return { ...base, kind: 'text', box: { x: frame.x, y: frame.y, w: frame.w, h: frame.h }, font: fontOf(item.font), size: textSizeOf(item.size, look.text.sizes, look.text.fallback), align: alignOf(item.align, 'left'), valign: 'top', grow: fixedWidth ? 'down' : 'right', multiline: true, rich: true, max: BOARD_TEXT_MAX };
    }
    case 'shape': {
      const pad = look.shape.pad;
      return { ...base, kind: 'shape', box: { x: frame.x + pad, y: frame.y + pad, w: Math.max(1, frame.w - pad * 2), h: Math.max(1, frame.h - pad * 2) }, font: 'sans', size: look.shape.size, align: alignOf(item.align, 'center'), valign: valignOf(item.valign, 'middle'), grow: 'none', multiline: true, rich: true, max: BOARD_TEXT_MAX };
    }
    case 'section': {
      const s = look.section;
      const w = Math.max(s.minWidth, frame.w) - s.inset * 2;
      // The title strip is not turned with the section (sections do not turn in W1).
      return { ...base, rotation: 0, kind: 'section', box: { x: frame.x + s.inset, y: frame.y + s.offset, w, h: s.band }, font: 'sans', size: s.size, bold: true, align: 'left', valign: 'middle', grow: 'none', multiline: false, rich: false, max: BOARD_TITLE_MAX };
    }
    case 'connector':
      return null;
    default:
      return null;
  }
};

/** The editor's box for a connector's label, centred on `at` (the label's place on the line). */
export const labelBox = (at: Point, look: TextLook = DEFAULT_TEXT_LOOK): EditBox => {
  const w = look.label.width;
  const h = look.label.size * look.lineHeight;
  return { kind: 'label', box: { x: at.x - w / 2, y: at.y - h / 2, w, h }, rotation: 0, center: at, font: 'sans', size: look.label.size, bold: false, lineHeight: look.lineHeight, align: 'center', valign: 'middle', grow: 'none', multiline: false, rich: false, max: BOARD_TITLE_MAX };
};

/** The editor's box for a new text item at `at` (the click is the text's top left). */
export const newTextBox = (at: Point, size: number, font: BoardFont, look: TextLook = DEFAULT_TEXT_LOOK, width: number | null = null): EditBox => ({
  kind: 'text',
  box: { x: at.x, y: at.y, w: width ?? size, h: size * look.lineHeight },
  rotation: 0,
  center: at,
  font,
  size,
  bold: false,
  lineHeight: look.lineHeight,
  align: 'left',
  valign: 'top',
  grow: width === null ? 'right' : 'down',
  multiline: true,
  rich: true,
  max: BOARD_TEXT_MAX,
});

/** The CSS transform that puts a box drawn at (0, 0) in board units over its place on screen, turned and scaled. */
export const editorTransform = (edit: EditBox, toScreen: (p: Point) => Point, scale: number): string => {
  const c = toScreen(edit.center);
  const dx = edit.box.x - edit.center.x;
  const dy = edit.box.y - edit.center.y;
  const r = edit.rotation % 360 === 0 ? '' : ` rotate(${edit.rotation}deg)`;
  return `translate(${c.x}px, ${c.y}px)${r} scale(${scale}) translate(${dx}px, ${dy}px)`;
};

/**
 * Px the board must move up so the editor's bottom (`bottom`, px from the top of the visible area) clears a phone
 * keyboard of `keyboard` px with `margin` to spare; 0 when it already does.
 */
export const keyboardLift = (bottom: number, viewport: number, keyboard: number, margin = 16): number => {
  if (keyboard <= 0) return 0;
  const room = viewport - keyboard - margin;
  return bottom > room ? bottom - room : 0;
};

/**
 * The keyboard's height: what the host reports (`ready.device.keyboard`), or what the visual viewport lost to it,
 * whichever is larger. Never negative.
 */
export const keyboardHeight = (host: number, innerHeight: number, visual: { height: number; offsetTop: number } | null): number => {
  const fromViewport = visual === null ? 0 : innerHeight - visual.height - visual.offsetTop;
  return Math.max(0, Number.isFinite(host) ? host : 0, Number.isFinite(fromViewport) ? Math.round(fromViewport) : 0);
};
