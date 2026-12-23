// Where the text editor sits and how its text is set (WB AD-15): over the item, in the box the scene lays the item's
// text out in (`itemTextBox` from shared/board/scene/build.ts), with the size, font, alignment and ink the scene
// draws it with (the board's `SceneLook`), so the words do not move or change colour when the editor opens or
// closes. Sizes are board units; the editor is scaled by the camera. A sticky's text shrinks to fit while typing with
// the scene's own fit, and the sticky grows when even the smallest size does not fit. Also: how far the board must
// move so the editor clears a phone keyboard. Pure.

import { BOARD_TEXT_MAX, BOARD_TITLE_MAX } from '../../../../shared/limits.ts';
import { LINE_HEIGHT, type TextLayout } from '../../../../shared/board/fonts/layout.ts';
import { itemTextBox, type Paint, type SceneLook } from '../../../../shared/board/scene/build.ts';
import { BOARD_FONTS, type BoardFont, type BoardItem, type BoardTextSize, type RichText } from '../../../../shared/board/schema.ts';
import type { Camera } from '../camera.ts';
import { centerOf, type Box, type Frame, type Point } from '../geometry.ts';

export type EditKind = 'sticky' | 'text' | 'shape' | 'section' | 'label' | 'topic';
export type Align = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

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
  /** The colour the scene draws this text in (a board colour: content, not host chrome). */
  ink: Paint;
  /** The edge round the letters while they have nothing of their own behind them (`SceneLook.halo`). */
  halo?: Paint;
  /** A sticky's fill and padding: painted behind the editor so a sticky that grows while typing looks grown. */
  backing: { fill: Paint; pad: number } | null;
  /** How the box follows the text: down (taller as lines are added), right (wider, a text with auto width), none. */
  grow: 'down' | 'right' | 'none';
  /** Enter adds a line (else it finishes). */
  multiline: boolean;
  /** Rich: marks, lists and the formatting bar. Plain: a title or a label. */
  rich: boolean;
  /** The most characters the value may hold. */
  max: number;
};

/** Layouts kept between keystrokes of one editing session (the scene's own cache shape). */
export type LayoutCache = Map<string, TextLayout>;

/**
 * The most layouts a field keeps. Each keystroke is a new text, so a long sitting would otherwise keep one full layout
 * per character typed; only the latest text is read again, so the oldest go first.
 */
export const EDIT_LAYOUT_CACHE_MAX = 64;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const fontOf = (value: unknown): BoardFont => ((BOARD_FONTS as readonly string[]).includes(value as string) ? (value as BoardFont) : 'sans');
const alignOf = (value: unknown, fallback: Align): Align => (value === 'left' || value === 'center' || value === 'right' ? value : fallback);
const valignOf = (value: unknown, fallback: VAlign): VAlign => (value === 'top' || value === 'middle' || value === 'bottom' ? value : fallback);
const sizeOf = (value: unknown): BoardTextSize | undefined => (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? (value as BoardTextSize) : undefined);

/** The ink a shape's text takes: on its fill when filled, else the board's text ink. */
const shapeInk = (item: BoardItem, look: SceneLook): Paint => {
  const filled = item.fill !== 'outline' && item.fill !== 'hollow';
  return filled ? look.inkOn(look.paint(str(item.color), 'shape')) : look.paint(undefined, 'text');
};

const haloFor = (look: SceneLook, ink: Paint): { halo?: Paint } => (look.halo === undefined ? {} : { halo: look.halo(ink) });

/**
 * The editor's box for an item, or null for an item with no text to edit. `frame` is what the view draws; `text` is
 * the value being typed (a sticky's fit and a text's width follow it). Connectors: see `labelBox`.
 */
export const editBoxFor = (item: BoardItem, frame: Frame, look: SceneLook, text?: RichText, cache?: LayoutCache): EditBox | null => {
  if (item.type !== 'sticky' && item.type !== 'text' && item.type !== 'shape' && item.type !== 'section') return null;
  const box: Box = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  const typed: BoardItem = text === undefined || item.type === 'section' ? item : { ...item, text: text as BoardItem[string] };
  const laid = itemTextBox(typed, box, { look, frameOf: () => undefined, ...(cache ? { textCache: cache } : {}) });
  if (cache) {
    for (const key of cache.keys()) {
      if (cache.size <= EDIT_LAYOUT_CACHE_MAX) break;
      cache.delete(key);
    }
  }
  if (laid === null) return null;
  const center = centerOf(frame);
  const base = { backing: null, rotation: frame.rotation, center, lineHeight: laid.layout.lineHeight > 0 ? laid.layout.lineHeight / Math.max(1, laid.layout.size) : LINE_HEIGHT, bold: false, size: laid.layout.size };
  switch (item.type) {
    case 'sticky':
      return { ...base, kind: 'sticky', box: laid.clip, font: look.stickyFont, align: 'center', valign: 'middle', ink: look.inkOn(look.paint(str(item.color), 'sticky')), backing: { fill: look.paint(str(item.color), 'sticky'), pad: look.padding.sticky }, grow: item.fit === 'fixed' ? 'none' : 'down', multiline: true, rich: true, max: BOARD_TEXT_MAX };
    case 'text': {
      const fixed = item.width === 'fixed';
      const w = fixed ? frame.w : Math.max(laid.layout.width, laid.layout.size);
      return { ...base, kind: 'text', box: { x: frame.x, y: frame.y, w, h: Math.max(laid.layout.height, laid.layout.size * LINE_HEIGHT) }, font: fontOf(item.font), align: alignOf(item.align, 'left'), valign: 'top', ink: look.paint(str(item.color), 'text'), ...haloFor(look, look.paint(str(item.color), 'text')), grow: fixed ? 'down' : 'right', multiline: true, rich: true, max: BOARD_TEXT_MAX };
    }
    case 'shape':
      return { ...base, kind: 'shape', box: laid.clip, font: 'sans', align: alignOf(item.align, 'center'), valign: valignOf(item.valign, 'middle'), ink: shapeInk(item, look), ...(item.fill === 'hollow' ? haloFor(look, shapeInk(item, look)) : {}), grow: 'none', multiline: true, rich: true, max: BOARD_TEXT_MAX };
    default:
      // A section's title: one line in the strip at its top, not turned with it (sections do not turn in W1).
      return { ...base, rotation: 0, kind: 'section', box: { ...laid.clip, h: Math.max(laid.clip.h, laid.layout.size * LINE_HEIGHT) }, font: 'sans', bold: true, align: 'left', valign: 'middle', ink: look.paint(str(item.color), 'section-title'), grow: 'none', multiline: false, rich: false, max: BOARD_TITLE_MAX };
  }
};

/** The editor's box for a connector's label, centred on `at` (the label's place on the line). */
export const labelBox = (item: BoardItem, at: Point, look: SceneLook): EditBox => {
  const size = look.textSize(undefined, 'connector');
  const w = Math.max(size * 8, 160);
  const h = size * LINE_HEIGHT;
  const line = isRecord(item.line) ? item.line : null;
  return { kind: 'label', backing: null, box: { x: at.x - w / 2, y: at.y - h / 2, w, h }, rotation: 0, center: at, font: 'sans', size, bold: false, lineHeight: LINE_HEIGHT, align: 'center', valign: 'middle', ink: look.paint(str(line?.color), 'text'), grow: 'none', multiline: false, rich: false, max: BOARD_TITLE_MAX };
};

/** The editor's box for a new text item at `at` (the click is the text's top left); `width` when it was dragged. */
export const newTextBox = (at: Point, look: SceneLook, style: { size: BoardTextSize | null; font: BoardFont | null; color: string | null }, width: number | null = null): EditBox => {
  const size = look.textSize(sizeOf(style.size ?? undefined), 'text');
  return {
    kind: 'text',
    backing: null,
    box: { x: at.x, y: at.y, w: width ?? size, h: size * LINE_HEIGHT },
    rotation: 0,
    center: at,
    font: style.font ?? 'sans',
    size,
    bold: false,
    lineHeight: LINE_HEIGHT,
    align: 'left',
    valign: 'top',
    ink: look.paint(style.color ?? undefined, 'text'),
    grow: width === null ? 'right' : 'down',
    multiline: true,
    rich: true,
    max: BOARD_TEXT_MAX,
  };
};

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

/** The board as the user can see it: its size and what the bars floating over it cover on each side, px. */
export type RevealArea = { w: number; h: number; top: number; right: number; bottom: number; left: number };

/** The zoom typing starts at or above: the surface's own least, and close enough that text of `size` (world px) shows at `minTextPx`, never past 100%. */
export const readableScale = (ask: { minScale: number; minTextPx?: number }, size: number): number =>
  Math.max(ask.minScale, ask.minTextPx === undefined || size <= 0 ? 0 : Math.min(1, ask.minTextPx / size));

/** How far a revealed field stays from the edge of the clear area, px. */
const REVEAL_MARGIN = 8;

/**
 * The camera that shows a field that starts typing (`box`, world) whole: zoomed in to at least `minScale` about the
 * field, then moved just enough to sit inside the area the floating bars leave clear, with `room` px above it for the
 * formatting bar. A field wider than the room is centred; a taller one shows its top, where typing starts. Never
 * zooms out. null: it is already in the clear.
 */
export const revealCamera = (camera: Camera, box: Box, area: RevealArea, minScale: number, room: number): Camera | null => {
  const scale = Math.max(camera.scale, minScale);
  const c = centerOf(box);
  const onScreen = { x: c.x * camera.scale + camera.x, y: c.y * camera.scale + camera.y };
  const next = { x: onScreen.x - c.x * scale, y: onScreen.y - c.y * scale, scale };
  const shift = (start: number, end: number, low: number, high: number, tall: 'centre' | 'start'): number => {
    if (end - start > high - low) return tall === 'centre' ? (low + high) / 2 - (start + end) / 2 : low - start;
    if (start < low) return low - start;
    if (end > high) return high - end;
    return 0;
  };
  const left = box.x * scale + next.x;
  const top = box.y * scale + next.y;
  const dx = shift(left, left + box.w * scale, area.left + REVEAL_MARGIN, area.w - area.right - REVEAL_MARGIN, 'centre');
  const dy = shift(top, top + box.h * scale, area.top + room + REVEAL_MARGIN, area.h - area.bottom - REVEAL_MARGIN, 'start');
  if (scale === camera.scale && dx === 0 && dy === 0) return null;
  return { x: next.x + dx, y: next.y + dy, scale };
};

/**
 * What `revealCamera` brings into the clear at `scale` for a field that starts typing: the whole item it is in, with
 * `edge` px round it for the handles and dots beside it, or the field alone when the item is too big for the clear area.
 */
export const revealTarget = (field: Box, item: Box | null, area: RevealArea, scale: number, room: number, edge: number): Box => {
  if (item === null || edge <= 0) return field;
  const wide = item.w * scale + 2 * (edge + REVEAL_MARGIN);
  const high = item.h * scale + room + edge + 2 * REVEAL_MARGIN;
  if (wide > area.w - area.left - area.right || high > area.h - area.top - area.bottom) return field;
  const side = edge / scale;
  return { x: item.x - side, y: item.y, w: item.w + side * 2, h: item.h + side };
};

/**
 * The keyboard's height: what the host reports (`ready.device.keyboard`), or what the visual viewport lost to it,
 * whichever is larger. Never negative.
 */
export const keyboardHeight = (host: number, innerHeight: number, visual: { height: number; offsetTop: number } | null): number => {
  const fromViewport = visual === null ? 0 : innerHeight - visual.height - visual.offsetTop;
  return Math.max(0, Number.isFinite(host) ? host : 0, Number.isFinite(fromViewport) ? Math.round(fromViewport) : 0);
};

/**
 * Where the formatting bar goes, px in the layer: above the item (clear of its rotate handle), else below it, else
 * close above it (a low rail has no room for more), held inside the layer. `item` is the item's box on screen, px in the layer.
 */
export const barPlace = (item: { top: number; bottom: number; left: number }, bar: { w: number; h: number }, layer: { w: number; h: number }, clearance: number): { x: number; y: number } => {
  const above = item.top - clearance - bar.h;
  const close = item.top - 8 - bar.h;
  const lowest = layer.h - bar.h - 4;
  const y = above >= 4 ? above : item.bottom + 8 > lowest && close >= 4 ? close : Math.min(lowest, item.bottom + 8);
  const x = Math.max(4, Math.min(layer.w - bar.w - 4, item.left));
  return { x: Math.round(x), y: Math.round(Math.max(4, y)) };
};
