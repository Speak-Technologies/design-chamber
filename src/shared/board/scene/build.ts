// The whiteboard's one scene (documentation/specs/phase-4-whiteboard-technical.md AD-2): a board page turned into
// an ordered list of drawing primitives, with text already broken into lines and positioned by our own layout
// (fonts/layout.ts). Pure, no DOM: the Canvas backend (the editor), the SVG backend (thumbnails, `dc check`
// pictures, exports) and anything else draw exactly these primitives, so they show the same board.
//
// Per item (AD-13): `buildItem` makes one item's nodes from the item, its frame and the look, and nothing else, so
// the editor can cache nodes per item and rebuild only what changed. `buildScene` builds a page (optionally only
// the items that meet a region) in z-order.
//
// Expects a placed page (placement.ts `placeMissing`, AD-6): an item without `x` and `y` is not drawn and is listed
// in `unplaced`. Missing `w`/`h` take placement.ts `defaultSize`. Every number read from the file is checked finite and
// clamped; colours go through the look and the SVG backend accepts only `#rrggbb` / `#rrggbbaa`.
//
// The look (palette values, sizes, radii, padding) is `scene/look.ts` (ui-ux lane); this file names what it needs
// as `SceneLook`.

import { BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX, BOARD_ITEM_SIDE_MIN, BOARD_TITLE_MAX } from '../../limits.ts';
import type { FaceId } from '../fonts/faces.ts';
import { faceMetrics } from '../fonts/metrics.ts';
import { brushOf } from '../ink/brushes.ts';
import { strokeRenderPlan } from '../ink/stroke.ts';
import { chartPalette } from '../../data/scene/palette.ts';
import { BOARD_PART_GONE, PART_TEXT_SIZE, partBoxes, partFootText, partNameFor, type PartShown } from '../data-part.ts';
import { defaultSize, SECTION_TITLE_BAND } from '../placement.ts';
import { heldCounts, hiddenIds } from '../visible.ts';
import { stickerLayers } from '../stickers.ts';
import { tablePrims } from './table.ts';
import { illustrationPrims } from './illustration.ts';
import { widgetPrims } from './widget.ts';
import type { TimerShown } from '../widgets.ts';
import { fitText, layoutText, LINE_HEIGHT, type LaidSpan, type LayoutStyle, type TextAlign, type TextLayout } from '../fonts/layout.ts';
import {
  BOARD_FONTS,
  type BoardColor,
  type BoardConnectorEnd,
  type BoardFile,
  type BoardFont,
  type BoardId,
  type BoardItem,
  type BoardPage,
  type BoardTextSize,
  type BoardUnitRect,
  type RichText,
} from '../schema.ts';
import {
  checkMarkPath,
  commandsBounds,
  arrowGap,
  connectorPath,
  gapTips,
  headInset,
  headPath,
  headSize,
  playMarkPath,
  pointAlong,
  sampleCubic,
  shapePath,
  shapeTextBox,
  shapeTextSpan,
  shapeTextRoom,
  isConvexShape,
  type Box,
  type PathCommand,
  type Point,
} from './shapes.ts';

export type { Box, PathCommand, Point } from './shapes.ts';

// ---- what the scene is made of ----

/** A colour the look resolved: `#rrggbb` or `#rrggbbaa`. The SVG backend refuses anything else. */
export type Paint = string;

/** `cap` is `round` unless a brush says otherwise (the marker and the highlighter have flat ends). */
export type Stroke = { paint: Paint; width: number; dash?: readonly number[]; cap?: 'round' | 'butt' };

/** Laid-out text at `x`, `y` (the layout's top left). `title` keeps its letters at low zoom (AD-13). */
export type SceneText = { kind: 'text'; x: number; y: number; layout: TextLayout; paint: Paint; linkPaint: Paint; title?: boolean; /** An edge round the letters (`SceneLook.halo`). */ halo?: Paint };

export type ScenePrim =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; radius?: number; fill?: Paint; stroke?: Stroke; shadow?: boolean }
  | { kind: 'ellipse'; x: number; y: number; w: number; h: number; fill?: Paint; stroke?: Stroke }
  /** `blend: 'multiply'` is a highlighter on a light board; the SVG backend draws it plainly (its paint is see-through already). */
  | { kind: 'path'; commands: readonly PathCommand[]; fill?: Paint; stroke?: Stroke; shadow?: boolean; blend?: 'multiply' }
  | SceneText
  /** A picture: `rel` is the file's `assets/...` path; the backend is handed the bytes (never a URL from the file). */
  | { kind: 'image'; x: number; y: number; w: number; h: number; rel: string; alt: string; crop: BoardUnitRect | null; radius: number; flipX: boolean; flipY: boolean }
  | { kind: 'video-poster'; x: number; y: number; w: number; h: number; rel: string; alt: string; seconds: number }
  /** Something not drawn (an unknown type, a missing picture, a type a later slice draws): a box and a label. */
  | { kind: 'placeholder'; x: number; y: number; w: number; h: number; label: string; fill: Paint; ink: Paint; text: SceneText }
  /** Children clipped to the box (fixed stickies, shape text, section titles). */
  | { kind: 'group-clip'; x: number; y: number; w: number; h: number; prims: readonly ScenePrim[] };

export type SceneItem = {
  id: BoardId;
  type: string;
  /** The item's box as drawn (a sticky that grew is taller than its stored `h`). */
  box: Box;
  /** Degrees, about the box centre. Primitives are in unrotated board units; the renderer applies the turn. */
  rotation: number;
  /** Everything the item draws, rotation, strokes, heads and labels included. */
  bounds: Box;
  prims: readonly ScenePrim[];
  /** The text did not fit and is cut (a fixed sticky, a shape, a section title). */
  textOverflow: boolean;
  /** The text's size after a sticky's shrink-then-grow, else its size; null without text. */
  textSize: number | null;
  faces: readonly FaceId[];
  /** A connector's attached item ids. */
  ends: readonly BoardId[];
  /** A connector's two drawn end points, `from` then `to` (a solid head stops its line short of them). */
  tips?: readonly [Point, Point];
  /** The box behind a connector's label. */
  labelBox?: Box;
  /** The section or group that holds it. */
  parent: BoardId | null;
  locked: boolean;
};

export type Scene = {
  page: BoardId;
  /** In z-order, bottom first. */
  items: readonly SceneItem[];
  /** The union of the items' bounds; null for an empty page. */
  bounds: Box | null;
  /** Every face any text uses, sorted: what an SVG must embed. */
  faces: readonly FaceId[];
  /** Items with no position (run `placeMissing` first). */
  unplaced: readonly BoardId[];
};

// ---- what the scene needs from the look (scene/look.ts implements it) ----

export type PaintRole = 'sticky' | 'shape' | 'section' | 'section-line' | 'section-title' | 'text' | 'line' | 'connector' | 'stroke' | 'dot';
export type TextKind = 'sticky' | 'text' | 'shape' | 'section' | 'connector' | 'label';

export type SceneLook = {
  theme: 'light' | 'dark';
  /** The board behind everything (connector label backs, outline shapes). */
  background: Paint;
  /** A board colour (palette name, `#rrggbb`, `token:<--name>` or absent) for one use. Must answer a `Paint`. */
  paint(color: BoardColor | undefined, role: PaintRole): Paint;
  /** Text that reads on this fill. */
  inkOn(fill: Paint): Paint;
  link: Paint;
  /** Board units for a named or numeric size, per kind of item. */
  textSize(size: BoardTextSize | undefined, kind: TextKind): number;
  /** The smallest a sticky's text shrinks to before the sticky grows. */
  stickyMinSize: number;
  stickyFont: BoardFont;
  /** Board units for `line.weight` 1, 2 or 4 (absent: the default weight). */
  lineWidth(weight: number | undefined): number;
  /** Dash pattern for a line style at a width; undefined for solid. */
  dash(style: string | undefined, width: number): readonly number[] | undefined;
  radius: { sticky: number; section: number; picture: number };
  padding: { sticky: number; shape: number; section: number; label: number };
  placeholder: { fill: Paint; ink: Paint };
  /** Shadows under stickies (the canvas draws them; the SVG backend leaves them out). */
  shadows: boolean;
  /**
   * An outline round every sticky and filled shape. Set in forced colours (high contrast), where fills are flattened
   * to the board's colour and an item would otherwise lose its edges. Absent: no outline is added.
   */
  edge?: Paint;
  /** The edge round words of this ink that have nothing of their own behind them. Set where a scene lies over a canvas's screens (`overScreens`); absent: none. */
  halo?(ink: Paint): Paint;
};

// ---- per-item building ----

/** Labels of item types a later slice draws, shown as placeholders until then. */
const LATER_LABELS: Readonly<Record<string, string>> = Object.freeze({
  // A table with no cells (table.ts draws the rest).
  table: 'Table',
  mindmap: 'Mind map',
  sticker: 'Sticker',
  linkcard: 'Link',
  embed: 'Embed',
});

/** How long a placeholder's type name may be before it is cut. */
const TYPE_LABEL_MAX = 40;
/** How far a free connector end sits from the other end when its item is gone (AD-17). */
const LOST_END_OFFSET = 80;

export type ConnectorRoute = { points: Point[]; curved: boolean };

export type ItemContext = {
  look: SceneLook;
  /** The drawn box of another item on the page (connector ends), or undefined when it is not there. */
  frameOf: (id: BoardId) => Box | undefined;
  /** route.ts `routeConnector`, wired by the caller; without it connectors go straight, elbow or curved simply. */
  route?: (connector: BoardItem, from: Point, to: Point) => ConnectorRoute | null;
  /** Optional cache of text layouts (keyed here by the text and every input that changes it). */
  textCache?: Map<string, TextLayout>;
  /** All the page's items, hidden ones too: a counter widget counts them, and a hidden section says how many it holds. */
  items?: () => readonly BoardItem[];
  /** A timer widget's countdown on this computer; exports have none and show its full length. */
  timer?: (id: BoardId) => TimerShown | undefined;
  /** What a data part's picture is now, by its name (data-part.ts). Absent: nothing here draws parts, so it is a labelled box. */
  part?: (name: string) => PartShown;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const clampCoord = (n: number): number => Math.min(BOARD_COORD_MAX, Math.max(-BOARD_COORD_MAX, n));
const clampSide = (n: number): number => Math.min(BOARD_ITEM_SIDE_MAX, Math.max(BOARD_ITEM_SIDE_MIN, n));
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const richOf = (value: unknown): RichText | undefined => (typeof value === 'string' || isRecord(value) ? (value as RichText) : undefined);
const fontOf = (value: unknown, fallback: BoardFont): BoardFont => ((BOARD_FONTS as readonly string[]).includes(value as string) ? (value as BoardFont) : fallback);
/** The item's align, or the fallback; `undefined` lets layout pick by direction (left, or right for right-to-left). */
const alignOf = (value: unknown, fallback: TextAlign | undefined): TextAlign | undefined => (value === 'left' || value === 'center' || value === 'right' ? value : fallback);
const sizeOf = (value: unknown): BoardTextSize | undefined => (typeof value === 'string' || num(value) !== undefined ? (value as BoardTextSize) : undefined);

/**
 * The item's stored box, a missing size taken from placement's `defaultSize` (the one table, so an item the editor
 * placed and an agent item with a position but no size draw alike) and clamped; null when it has no position.
 */
export function frameOf(item: BoardItem): Box | null {
  const x = num(item.x);
  const y = num(item.y);
  if (x === undefined || y === undefined) return null;
  const w = num(item.w);
  const h = num(item.h);
  const fallback = w !== undefined && w > 0 && h !== undefined && h > 0 ? null : defaultSize(item);
  return { x: clampCoord(x), y: clampCoord(y), w: clampSide(w !== undefined && w > 0 ? w : (fallback?.w ?? 1)), h: clampSide(h !== undefined && h > 0 ? h : (fallback?.h ?? 1)) };
}

/**
 * The box an item is drawn in: its own, except a section that hides what it holds, which is only the strip its title is
 * in. A turned one's strip stays on its own top edge (a box turns about its middle, and the strip's is another).
 */
export function drawnFrame(item: BoardItem): Box | null {
  const frame = frameOf(item);
  if (frame === null || item.type !== 'section' || item.hidden !== true || frame.h <= SECTION_TITLE_BAND) return frame;
  const up = (frame.h - SECTION_TITLE_BAND) / 2;
  const turn = (rotationOf(item) * Math.PI) / 180;
  return { x: frame.x + up * Math.sin(turn), y: frame.y + up - up * Math.cos(turn), w: frame.w, h: SECTION_TITLE_BAND };
}

const rotationOf = (item: BoardItem): number => {
  const r = num(item.rotation);
  return r !== undefined && Math.abs(r) <= 360 ? r : 0;
};

const union = (a: Box | null, b: Box | null): Box | null => {
  if (a === null) return b;
  if (b === null) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** `paint` with its opacity multiplied by `opacity` (0..1), as `#rrggbbaa`; a paint that is not a hex colour is returned as it is. */
const withOpacity = (paint: Paint, opacity: number): Paint => {
  if (opacity >= 1) return paint;
  const match = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(paint);
  if (match === null) return paint;
  const alpha = (match[2] === undefined ? 1 : Number.parseInt(match[2], 16) / 255) * Math.max(0, opacity);
  return `#${match[1]}${Math.round(Math.min(1, alpha) * 255).toString(16).padStart(2, '0')}`;
};

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });

/** The bounds of a box turned `deg` degrees about its centre. */
export const rotatedBounds = (b: Box, deg: number): Box => {
  if (deg === 0) return { ...b };
  const rad = (deg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = b.w * cos + b.h * sin;
  const h = b.w * sin + b.h * cos;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
};

export const boxesMeet = (a: Box, b: Box): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

const layoutKey = (text: RichText | undefined, style: LayoutStyle, width: number | null, fit: { w: number; h: number; min: number } | null): string =>
  JSON.stringify([text ?? null, style.font, style.size, style.bold === true, style.italic === true, style.align ?? null, style.maxHeight ?? null, width, fit]);

const cachedLayout = (ctx: ItemContext, text: RichText | undefined, style: LayoutStyle, width: number | null): TextLayout => {
  if (ctx.textCache === undefined) return layoutText(text, style, width);
  const key = layoutKey(text, style, width, null);
  const known = ctx.textCache.get(key);
  if (known !== undefined) return known;
  const made = layoutText(text, style, width);
  ctx.textCache.set(key, made);
  return made;
};

const cachedFit = (ctx: ItemContext, text: RichText | undefined, style: LayoutStyle, box: { w: number; h: number }, min: number): { layout: TextLayout; height: number } => {
  const run = (): { layout: TextLayout; height: number } => {
    const fit = fitText(text, style, box, min);
    return { layout: fit.layout, height: fit.height };
  };
  if (ctx.textCache === undefined) return run();
  const key = layoutKey(text, style, null, { w: box.w, h: box.h, min });
  const known = ctx.textCache.get(key);
  // The cache holds layouts; a fit's height is the box height or the grown layout height, whichever is larger.
  if (known !== undefined) return { layout: known, height: Math.max(box.h, known.height) };
  const made = run();
  ctx.textCache.set(key, made.layout);
  return made;
};

const textPrim = (look: SceneLook, x: number, y: number, layout: TextLayout, paint: Paint, title = false, bare = false): SceneText => ({
  kind: 'text',
  x,
  y,
  layout,
  paint,
  linkPaint: look.link,
  ...(title ? { title: true } : {}),
  ...(bare && look.halo !== undefined ? { halo: look.halo(paint) } : {}),
});

/** The layout of an item's text and where it sits: what the scene draws and the check reads (AD-26). */
export type ItemTextBox = {
  layout: TextLayout;
  /** Top left of the layout. */
  x: number;
  y: number;
  /** The box the text must fit (clipped to when it overflows). */
  clip: Box;
  overflow: boolean;
  /** For a sticky that grew: its drawn height. */
  height: number;
};

/** The most lines a shape's text is tried at before it falls back to the shape's fixed text box. */
const SHAPE_TEXT_LINES_MAX = 24;
/**
 * The most steps of the search between the shape's middle and its widest band, for one line count: enough to halve
 * the tallest shape (200,000) in half lines of the smallest text down to one place.
 */
const SHAPE_TEXT_SEARCH_STEPS = 18;
/**
 * The most layouts one shape's text can cost, whatever its size and text: the widest row once, then for each line
 * count the middle, the widest band, the search between them and the place it ends.
 */
export const SHAPE_TEXT_LAYOUTS_MAX = 1 + SHAPE_TEXT_LINES_MAX * (3 + SHAPE_TEXT_SEARCH_STEPS);
/** How many fitted shapes a text cache remembers before it starts again. */
const SHAPE_FIT_MEMO_MAX = 2_000;
/**
 * And how much text they may hold between them (the characters of their keys, which carry the text; a fit's layout is
 * about as large again many times over): a shape with the longest text, resized through every size of a drag, would
 * otherwise keep 2,000 layouts of 10,000 characters.
 */
export const SHAPE_FIT_MEMO_CHARS_MAX = 200_000;

/** A fitted shape text, relative to its box's top left (so a moved shape is not fitted again); null: nothing fits. */
type ShapeFit = { layout: TextLayout; x: number; y: number; clip: Box } | null;
/** Fitted shape texts by text cache: only what was chosen is kept, never a try that failed. */
const shapeFits = new WeakMap<Map<string, TextLayout>, { fits: Map<string, ShapeFit>; chars: number }>();
/** What a text cache remembers of fitted shapes: how many, and the characters of their keys. For tests. */
export const shapeFitMemoSize = (cache: Map<string, TextLayout>): { entries: number; chars: number } => {
  const memo = shapeFits.get(cache);
  return { entries: memo?.fits.size ?? 0, chars: memo?.chars ?? 0 };
};

/**
 * Middle-aligned text in a convex shape (AD-2): the fewest lines it fits in, each try as wide as the shape is across the
 * band those lines need (`shapeTextSpan`), less the padding at each side; so a word that fits across the shape is never
 * broken, and a word is cut only when it alone is wider than the shape. The band is centred on the shape's own middle
 * (low in a triangle) and, when the text does not fit there, moved in half lines toward the wider part, the nearest
 * place that fits winning. Null for other shapes, and when nothing fits inside the outline (the caller then clips to
 * the fixed box, and the text counts as overflowing).
 *
 * The work is bounded for any box and text (`SHAPE_TEXT_LAYOUTS_MAX`), because a board file can hold a shape 200,000
 * tall with 10,000 characters and the scene is built in one go:
 * - the text is laid out once as wide as the box; no row of the shape is wider, so more lines than that takes are
 *   never tried, and text that does not fit at that width fits nowhere;
 * - a convex shape has one widest band for a line count (`shapeTextRoom` rises to it and falls), found without laying
 *   anything out; wider never takes more lines, so when the middle fails the only places worth a try lie between it and
 *   that band, and they are searched by halving, not one at a time;
 * - a width at least as wide as one that already took too many lines is not laid out again.
 */
const textInConvexShape = (ctx: ItemContext, kind: string, box: Box, pad: number, text: RichText | undefined, style: LayoutStyle): ItemTextBox | null => {
  if (!isConvexShape(kind)) return null;
  const origin = { x: 0, y: 0, w: box.w, h: box.h };
  if (ctx.textCache === undefined) return placeShapeFit(fitInConvexShape(kind, origin, pad, text, style), box);
  let memo = shapeFits.get(ctx.textCache);
  if (memo === undefined) {
    memo = { fits: new Map(), chars: 0 };
    shapeFits.set(ctx.textCache, memo);
  }
  const key = JSON.stringify([kind, box.w, box.h, pad, text ?? null, style.font, style.size, style.bold === true, style.italic === true, style.align ?? null]);
  let fit = memo.fits.get(key);
  if (fit === undefined) {
    fit = fitInConvexShape(kind, origin, pad, text, style);
    if (memo.fits.size >= SHAPE_FIT_MEMO_MAX || memo.chars + key.length > SHAPE_FIT_MEMO_CHARS_MAX) {
      memo.fits.clear();
      memo.chars = 0;
    }
    memo.fits.set(key, fit);
    memo.chars += key.length;
  }
  return placeShapeFit(fit, box);
};

const placeShapeFit = (fit: ShapeFit, box: Box): ItemTextBox | null =>
  fit === null ? null : { layout: fit.layout, x: box.x + fit.x, y: box.y + fit.y, clip: { x: box.x + fit.clip.x, y: box.y + fit.clip.y, w: fit.clip.w, h: fit.clip.h }, overflow: false, height: box.h };

const fitInConvexShape = (kind: string, box: Box, pad: number, text: RichText | undefined, style: LayoutStyle): ShapeFit => {
  const room = box.h - pad * 2;
  const line = style.size * LINE_HEIGHT;
  const full = box.w - pad * 2;
  if (!(line > 0) || !(full > 0) || line > room + 1e-6) return null;
  const laidStyle = { ...style, maxHeight: room };
  // Every layout made here, by width. Wider never takes more lines, so a try answers for the widths on one side of it.
  const tried: { width: number; layout: TextLayout }[] = [];
  const layoutAt = (width: number): TextLayout => {
    const known = tried.find((each) => each.width === width);
    if (known !== undefined) return known.layout;
    const layout = layoutText(text, laidStyle, width);
    tried.push({ width, layout });
    return layout;
  };
  const holds = (layout: TextLayout, band: number): boolean => !layout.overflow && layout.height <= band + 1e-6;
  /** The layout at `width` when it fits the band; null when it does not (without a layout when a wider try failed). */
  const fitAt = (width: number, band: number): TextLayout | null => {
    if (!(width > 0)) return null;
    if (tried.some((each) => each.width >= width && !holds(each.layout, band))) return null;
    const layout = layoutAt(width);
    return holds(layout, band) ? layout : null;
  };
  const widest = layoutAt(full);
  if (widest.overflow) return null;
  const area = shapeTextBox(kind, box);
  const middle = area.y + area.h / 2;
  const first = box.y + pad;
  const half = line / 2;
  for (let lines = 1; lines <= SHAPE_TEXT_LINES_MAX && line * lines <= room + 1e-6; lines += 1) {
    const band = line * lines;
    if (widest.height > band + 1e-6) continue;
    const last = box.y + box.h - pad - band;
    const centre = Math.min(Math.max(middle - band / 2, first), last);
    // Band positions: half lines from the centre, the last one each way held at the padding.
    const topAt = (k: number): number => Math.min(Math.max(centre + k * half, first), last);
    const roomAt = (k: number): number => shapeTextRoom(kind, box, topAt(k), topAt(k) + band) - pad * 2;
    const placed = (k: number, layout: TextLayout): ShapeFit => {
      const top = topAt(k);
      const span = shapeTextSpan(kind, box, top, top + band);
      if (span === null) return null;
      return { layout, x: span.x + pad, y: top + (band - layout.height) / 2, clip: { x: span.x + pad, y: top, w: span.w - pad * 2, h: band } };
    };
    const here = fitAt(roomAt(0), band);
    if (here !== null) return placed(0, here);
    // Which way the shape widens from the centre, and how far: the room rises to one peak, so halving finds it.
    const reach = { up: Math.ceil((centre - first) / half - 1e-9), down: Math.ceil((last - centre) / half - 1e-9) };
    const way = reach.down >= 1 && roomAt(1) > roomAt(0) + 1e-9 ? 1 : reach.up >= 1 && roomAt(-1) > roomAt(0) + 1e-9 ? -1 : 0;
    if (way === 0) continue;
    const at = (n: number): number => roomAt(n * way);
    let low = 1;
    let high = way === 1 ? reach.down : reach.up;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (at(mid + 1) > at(mid) + 1e-9) low = mid + 1;
      else high = mid;
    }
    const peak = low;
    let best = fitAt(at(peak), band);
    if (best === null) continue;
    // The nearest place to the centre that holds the text lies in (0, peak]: fits from there to the peak.
    let near = 0;
    let far = peak;
    for (let step = 0; step < SHAPE_TEXT_SEARCH_STEPS && far - near > 1; step += 1) {
      const mid = Math.floor((near + far) / 2);
      const layout = fitAt(at(mid), band);
      if (layout === null) near = mid;
      else {
        far = mid;
        best = layout;
      }
    }
    const fit = placed(far * way, best);
    if (fit !== null) return fit;
  }
  return null;
};

const valignOffset = (valign: unknown, room: number): number => (valign === 'top' ? 0 : valign === 'bottom' ? room : room / 2);

const heldLabel = (count: number): string => (count === 1 ? '1 item' : `${count.toLocaleString('en-US')} items`);

/** The text of a sticky, text, shape or section, laid out as the scene draws it; null for other types or no box. */
export function itemTextBox(item: BoardItem, box: Box, ctx: ItemContext): ItemTextBox | null {
  const { look } = ctx;
  switch (item.type) {
    case 'sticky': {
      const pad = look.padding.sticky;
      const inner = { w: Math.max(0, box.w - pad * 2), h: Math.max(0, box.h - pad * 2) };
      const style: LayoutStyle = { font: look.stickyFont, size: look.textSize(sizeOf(item.size), 'sticky'), align: 'center' };
      const text = richOf(item.text);
      if (item.fit === 'fixed') {
        const layout = cachedLayout(ctx, text, { ...style, maxHeight: inner.h }, inner.w);
        const top = box.y + pad + Math.max(0, (inner.h - layout.height) / 2);
        return { layout, x: box.x + pad, y: top, clip: { x: box.x + pad, y: box.y + pad, w: inner.w, h: inner.h }, overflow: layout.overflow, height: box.h };
      }
      const fit = cachedFit(ctx, text, style, inner, look.stickyMinSize);
      const height = Math.max(box.h, fit.height + pad * 2);
      const room = height - pad * 2 - fit.layout.height;
      return { layout: fit.layout, x: box.x + pad, y: box.y + pad + Math.max(0, room / 2), clip: { x: box.x + pad, y: box.y + pad, w: inner.w, h: height - pad * 2 }, overflow: fit.layout.truncated, height };
    }
    case 'text': {
      const align = alignOf(item.align, undefined);
      const style: LayoutStyle = { font: fontOf(item.font, 'sans'), size: look.textSize(sizeOf(item.size), 'text'), ...(align !== undefined ? { align } : {}) };
      const width = item.width === 'fixed' ? box.w : null;
      const layout = cachedLayout(ctx, richOf(item.text), style, width);
      return { layout, x: box.x, y: box.y, clip: { x: box.x, y: box.y, w: width ?? layout.width, h: layout.height }, overflow: layout.truncated, height: layout.height };
    }
    case 'shape': {
      const kind = str(item.shape) ?? 'rect';
      const pad = look.padding.shape;
      const size = look.textSize(sizeOf(item.textSize), 'shape');
      const align = alignOf(item.align, 'center') ?? 'center';
      if (item.valign !== 'top' && item.valign !== 'bottom') {
        const fitted = textInConvexShape(ctx, kind, box, pad, richOf(item.text), { font: 'sans', size, align });
        if (fitted !== null) return fitted;
      }
      const area = shapeTextBox(kind, box);
      const inner = { x: area.x + pad, y: area.y + pad, w: Math.max(0, area.w - pad * 2), h: Math.max(0, area.h - pad * 2) };
      const style: LayoutStyle = { font: 'sans', size, align, maxHeight: inner.h };
      const layout = cachedLayout(ctx, richOf(item.text), style, inner.w);
      const y = inner.y + Math.max(0, valignOffset(item.valign, inner.h - layout.height));
      return { layout, x: inner.x, y, clip: inner, overflow: layout.overflow, height: box.h };
    }
    case 'section': {
      const pad = look.padding.section;
      const title = (str(item.title) ?? '').slice(0, BOARD_TITLE_MAX).replace(/\n/g, ' ');
      // One unwrapped line in the strip at the top; a right-to-left title sits at the strip's right end (and, when
      // too long, keeps its start visible and is cut on the left).
      const layout = cachedLayout(ctx, title, { font: 'sans', size: look.textSize(undefined, 'section'), bold: true }, null);
      const clip = { x: box.x + pad, y: box.y + pad, w: Math.max(0, box.w - pad * 2), h: layout.height };
      const x = layout.lines[0]?.dir === 'rtl' ? clip.x + clip.w - layout.width : clip.x;
      return { layout, x, y: clip.y, clip, overflow: layout.width > clip.w + 1e-6, height: box.h };
    }
    default:
      return null;
  }
}

const clipped = (text: ItemTextBox, prim: SceneText): ScenePrim => (text.overflow ? { kind: 'group-clip', ...text.clip, prims: [prim] } : prim);

const placeholder = (look: SceneLook, box: Box, label: string, ctx: ItemContext): ScenePrim => {
  const layout = cachedLayout(ctx, label, { font: 'sans', size: look.textSize(undefined, 'label'), align: 'center' }, Math.max(0, box.w - look.padding.label * 2));
  const text = textPrim(look, box.x + look.padding.label, box.y + Math.max(0, (box.h - layout.height) / 2), layout, look.placeholder.ink);
  return { kind: 'placeholder', ...box, label, fill: look.placeholder.fill, ink: look.placeholder.ink, text };
};

type PartInk = { fill: Paint; line: Paint; ink: Paint };
const partInks: Partial<Record<'light' | 'dark', PartInk>> = {};
/** The card's colours are the picture's own (part-picture-svg.ts draws with this palette), so the two read as one. */
const partInk = (scheme: 'light' | 'dark'): PartInk => {
  const known = partInks[scheme];
  if (known !== undefined) return known;
  const palette = chartPalette({ host: null, scheme });
  const made = { fill: palette.surface, line: palette.grid, ink: palette.muted };
  partInks[scheme] = made;
  return made;
};

/** A data part: its picture in a card with the line saying how old its numbers are, or one sentence. */
const partPrims = (item: BoardItem, frame: Box, ctx: ItemContext): ScenePrim[] => {
  const { look } = ctx;
  const name = partNameFor(item.ref, frame, look.theme);
  if (name === null) return [placeholder(look, frame, BOARD_PART_GONE, ctx)];
  const shown = ctx.part?.(name);
  if (shown === undefined) return [placeholder(look, frame, `Data part: ${String(item.ref).slice(String(item.ref).indexOf('#') + 1)}`, ctx)];
  if (shown.kind === 'message') return [placeholder(look, frame, shown.text, ctx)];
  const { fill, line, ink } = partInk(look.theme);
  const { picture, foot } = partBoxes(frame);
  const prims: ScenePrim[] = [
    { kind: 'rect', ...frame, radius: look.radius.picture, fill, stroke: { paint: look.edge ?? line, width: look.lineWidth(1) } },
    { kind: 'image', ...picture, rel: name, alt: 'Data part', crop: null, radius: 0, flipX: false, flipY: false },
  ];
  const words = partFootText(shown, frame.w);
  if (foot !== null && words !== null) {
    const layout = cachedLayout(ctx, words, { font: 'sans', size: PART_TEXT_SIZE }, null);
    prims.push({ kind: 'group-clip', ...foot, prims: [textPrim(look, foot.x + 12, foot.y + (foot.h - layout.height) / 2 - 2, layout, ink)] });
  }
  return prims;
};

const isMediaRel = (value: unknown): value is string => typeof value === 'string' && value.startsWith('assets/') && !value.includes('..') && !value.includes('\\');

const unitRectOf = (value: unknown): BoardUnitRect | null => {
  if (!isRecord(value)) return null;
  const [x, y, w, h] = [num(value.x), num(value.y), num(value.w), num(value.h)];
  if (x === undefined || y === undefined || w === undefined || h === undefined) return null;
  const c = (n: number): number => Math.min(1, Math.max(0, n));
  return { x: c(x), y: c(y), w: c(w), h: c(h) };
};

type EndPoint = { point: Point; item: BoardId | null; lost: boolean };

const sidePoint = (box: Box, side: string, at: number): Point | null => {
  const t = Math.min(1, Math.max(0, at));
  switch (side) {
    case 'top':
      return { x: box.x + box.w * t, y: box.y };
    case 'bottom':
      return { x: box.x + box.w * t, y: box.y + box.h };
    case 'left':
      return { x: box.x, y: box.y + box.h * t };
    case 'right':
      return { x: box.x + box.w, y: box.y + box.h * t };
    default:
      return null;
  }
};

/** Where the line from the box centre towards `toward` leaves the box. */
const boxExit = (box: Box, toward: Point): Point => {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = dx === 0 ? Infinity : box.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : box.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy, 1);
  return { x: cx + dx * s, y: cy + dy * s };
};

const centre = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

const endTarget = (end: BoardConnectorEnd | undefined, ctx: ItemContext): { box: Box | null; free: Point | null; item: BoardId | null; side: string; at: number } => {
  if (!isRecord(end)) return { box: null, free: null, item: null, side: 'auto', at: 0.5 };
  const item = str(end.item);
  if (item !== undefined) {
    const box = ctx.frameOf(item) ?? null;
    return { box, free: null, item, side: str(end.side) ?? 'auto', at: num(end.at) ?? 0.5 };
  }
  const x = num(end.x);
  const y = num(end.y);
  return { box: null, free: x !== undefined && y !== undefined ? { x: clampCoord(x), y: clampCoord(y) } : null, item: null, side: 'auto', at: 0.5 };
};

const resolveEnds = (item: BoardItem, ctx: ItemContext): [EndPoint, EndPoint] => {
  const from = endTarget(item.from as BoardConnectorEnd | undefined, ctx);
  const to = endTarget(item.to as BoardConnectorEnd | undefined, ctx);
  /** Where a lost end is drawn beside an item: to its right, clear of it (else it would be only an arrowhead on it). */
  const beside = (box: Box): Point => ({ x: box.x + box.w + LOST_END_OFFSET, y: box.y + box.h / 2 });
  const rough = (t: typeof from, other: typeof from): Point | null => t.free ?? (t.box !== null ? centre(t.box) : other.box !== null ? beside(other.box) : null);
  const roughFrom = rough(from, to);
  const roughTo = rough(to, from);
  const place = (t: typeof from, other: Point | null, otherBox: Box | null): EndPoint => {
    if (t.free !== null) return { point: t.free, item: null, lost: false };
    if (t.box !== null) {
      const fixed = sidePoint(t.box, t.side, t.at);
      return { point: fixed ?? boxExit(t.box, other ?? centre(t.box)), item: t.item, lost: false };
    }
    // The end's item is missing (or the end is malformed): draw it near the other end, dashed (AD-17).
    const base = other ?? { x: 0, y: 0 };
    return { point: otherBox !== null ? beside(otherBox) : { x: base.x + LOST_END_OFFSET, y: base.y }, item: t.item, lost: true };
  };
  const a = place(from, roughTo, to.box);
  const b = place(to, roughFrom ?? a.point, from.box);
  return [a, b];
};

const defaultRoute = (route: unknown, a: Point, b: Point): ConnectorRoute => {
  if (route === 'elbow') {
    const midX = (a.x + b.x) / 2;
    return { points: [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b], curved: false };
  }
  if (route === 'curved') {
    const dx = (b.x - a.x) * 0.4;
    return { points: [a, { x: a.x + dx, y: a.y }, { x: b.x - dx, y: b.y }, b], curved: true };
  }
  return { points: [a, b], curved: false };
};

/** Move the end of a polyline back by `by` along its last segment (so a solid head is not poked through). */
const trimEnd = (points: Point[], by: number, atStart: boolean): void => {
  if (by <= 0 || points.length < 2) return;
  const i = atStart ? 0 : points.length - 1;
  const j = atStart ? 1 : points.length - 2;
  const tip = points[i];
  const prev = points[j];
  if (tip === undefined || prev === undefined) return;
  const length = Math.hypot(tip.x - prev.x, tip.y - prev.y);
  if (length <= by) return;
  points[i] = { x: tip.x + ((prev.x - tip.x) / length) * by, y: tip.y + ((prev.y - tip.y) / length) * by };
};

const buildConnector = (item: BoardItem, ctx: ItemContext): Omit<SceneItem, 'id' | 'type' | 'parent' | 'locked'> => {
  const { look } = ctx;
  const [a, b] = resolveEnds(item, ctx);
  const routed = (ctx.route?.(item, a.point, b.point) ?? null) ?? defaultRoute(item.route, a.point, b.point);
  const points = routed.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ x: clampCoord(p.x), y: clampCoord(p.y) }));
  if (points.length < 2) points.splice(0, points.length, a.point, b.point);
  const curved = routed.curved && points.length === 4;
  const line = isRecord(item.line) ? item.line : {};
  const width = look.lineWidth(num(line.weight));
  const lost = a.lost || b.lost;
  const dash = look.dash(lost ? 'dashed' : str(line.style), width);
  const paint = look.paint(str(line.color), 'connector');
  const heads = isRecord(item.heads) ? item.heads : {};
  const startKind = str(heads.start) ?? 'none';
  const endKind = str(heads.end) ?? 'arrow';
  const size = headSize(width);
  // An arrow stops just short of the item it points at.
  gapTips(points, [a.item !== null && !a.lost && startKind !== 'none', b.item !== null && !b.lost && endKind !== 'none'], arrowGap(width));
  // The direction at each tip: the neighbouring point (a curve's control point).
  const first = points[0] ?? a.point;
  const last = points[points.length - 1] ?? b.point;
  const startHead = headPath(startKind, first, points[1] ?? last, size);
  const endHead = headPath(endKind, last, points[points.length - 2] ?? first, size);
  const linePoints = points.map((p) => ({ ...p }));
  if (!curved) {
    trimEnd(linePoints, headInset(startKind, size), true);
    trimEnd(linePoints, headInset(endKind, size), false);
  }
  const stroke: Stroke = dash === undefined ? { paint, width } : { paint, width, dash };
  const prims: ScenePrim[] = [{ kind: 'path', commands: connectorPath(linePoints, curved), stroke }];
  for (const head of [startHead, endHead]) {
    if (head === null) continue;
    prims.push(head.filled ? { kind: 'path', commands: head.commands, fill: paint, stroke: { paint, width } } : { kind: 'path', commands: head.commands, stroke: { paint, width } });
  }
  let bounds = commandsBounds(prims.flatMap((p) => (p.kind === 'path' ? [...p.commands] : []))) ?? { x: first.x, y: first.y, w: 0, h: 0 };
  bounds = grow(bounds, width);
  const faces = new Set<FaceId>();
  let textSize: number | null = null;
  let labelBox: Box | null = null;
  const label = str(item.label);
  if (label !== undefined && label.trim() !== '') {
    const along = curved ? sampleCubic(points[0] ?? first, points[1] ?? first, points[2] ?? last, points[3] ?? last) : points;
    const { point } = pointAlong(along, num(item.labelAt) ?? 0.5);
    const layout = cachedLayout(ctx, label.slice(0, BOARD_TITLE_MAX), { font: 'sans', size: look.textSize(undefined, 'connector'), align: 'center' }, null);
    const pad = look.padding.label;
    const back: Box = { x: point.x - layout.width / 2 - pad, y: point.y - layout.height / 2 - pad / 2, w: layout.width + pad * 2, h: layout.height + pad };
    prims.push({ kind: 'rect', ...back, radius: pad, fill: look.background });
    prims.push(textPrim(look, point.x - layout.width / 2, point.y - layout.height / 2, layout, look.paint(str(line.color), 'text')));
    for (const face of layout.faces) faces.add(face);
    textSize = layout.size;
    bounds = union(bounds, back) ?? bounds;
    labelBox = back;
  }
  return {
    tips: [first, last],
    ...(labelBox !== null ? { labelBox } : {}),
    box: bounds,
    rotation: 0,
    bounds,
    prims,
    textOverflow: false,
    textSize,
    faces: [...faces].sort(),
    ends: [a.item, b.item].filter((id): id is BoardId => id !== null),
  };
};

/**
 * One item's nodes. Depends only on its arguments, so the editor can keep the result until the item, its frame,
 * the look or (for a connector) an end's frame changes. Null for an item that draws nothing (a group) or has no
 * position.
 */
export function buildItem(item: BoardItem, ctx: ItemContext): SceneItem | null {
  const { look } = ctx;
  const base = { id: item.id, type: item.type, parent: str(item.in) ?? null, locked: item.lock === true };
  if (item.type === 'group') return null;
  if (item.type === 'connector') return { ...base, ...buildConnector(item, ctx) };
  const frame = drawnFrame(item);
  if (frame === null) return null;
  const rotation = rotationOf(item);
  const prims: ScenePrim[] = [];
  let box = frame;
  let textOverflow = false;
  let textSize: number | null = null;
  /** How far past its box the item may draw. */
  let overhang = 0;
  const faces = new Set<FaceId>();
  const addText = (text: ItemTextBox | null, paint: Paint, title = false, bare = false): void => {
    if (text === null) return;
    for (const face of text.layout.faces) faces.add(face);
    textSize = text.layout.size;
    textOverflow ||= text.overflow;
    if (text.layout.lines.length > 0) prims.push(clipped(text, textPrim(look, text.x, text.y, text.layout, paint, title, bare)));
  };

  switch (item.type) {
    case 'sticky': {
      const fill = look.paint(str(item.color), 'sticky');
      const text = itemTextBox(item, frame, ctx);
      box = { ...frame, h: text?.height ?? frame.h };
      prims.push({ kind: 'rect', ...box, radius: look.radius.sticky, fill, ...(look.shadows ? { shadow: true } : {}), ...(look.edge !== undefined ? { stroke: { paint: look.edge, width: look.lineWidth(1) } } : {}) });
      addText(text, look.inkOn(fill));
      break;
    }
    case 'text': {
      const text = itemTextBox(item, frame, ctx);
      if (text !== null) box = { x: frame.x, y: frame.y, w: Math.max(BOARD_ITEM_SIDE_MIN, text.clip.w), h: Math.max(BOARD_ITEM_SIDE_MIN, text.layout.height) };
      addText(text, look.paint(str(item.color), 'text'), false, true);
      break;
    }
    case 'shape': {
      const kind = str(item.shape) ?? 'rect';
      const mode = item.fill === 'outline' || item.fill === 'hollow' ? item.fill : 'fill';
      const line = isRecord(item.line) ? item.line : null;
      const blockFill = look.paint(str(item.color), 'shape');
      const width = look.lineWidth(num(line?.weight));
      const dash = look.dash(str(line?.style), width);
      const linePaint = look.paint(str(line?.color) ?? str(item.color), 'line');
      const stroke: Stroke | undefined = mode !== 'fill' || line !== null ? (dash === undefined ? { paint: linePaint, width } : { paint: linePaint, width, dash }) : look.edge !== undefined ? { paint: look.edge, width: look.lineWidth(1) } : undefined;
      const fill = mode === 'fill' ? blockFill : mode === 'outline' ? look.background : undefined;
      prims.push({ kind: 'path', commands: shapePath(kind, frame), ...(fill !== undefined ? { fill } : {}), ...(stroke !== undefined ? { stroke } : {}) });
      addText(itemTextBox(item, frame, ctx), fill !== undefined && mode === 'fill' ? look.inkOn(fill) : look.paint(undefined, 'text'), false, fill === undefined);
      break;
    }
    case 'section': {
      const fill = look.paint(str(item.color), 'section');
      prims.push({ kind: 'rect', ...frame, radius: look.radius.section, fill, stroke: { paint: look.paint(str(item.color), 'section-line'), width: look.lineWidth(1) } });
      const ink = look.paint(str(item.color), 'section-title');
      const count = item.hidden === true ? cachedLayout(ctx, heldLabel(heldCounts(ctx.items?.() ?? []).get(item.id) ?? 0), { font: 'sans', size: look.textSize(undefined, 'label') }, null) : null;
      const pad = look.padding.section;
      if (count === null || count.width > frame.w - pad * 2) {
        addText(itemTextBox(item, frame, ctx), ink, true);
        break;
      }
      // What it hides, counted at the other end from the title, which has the rest of the strip.
      const taken = count.width + pad;
      const roomy = { ...frame, w: Math.max(0, frame.w - taken) };
      const first = itemTextBox(item, roomy, ctx);
      const rtl = first?.layout.lines[0]?.dir === 'rtl';
      if (roomy.w > pad * 2) addText(rtl ? itemTextBox(item, { ...roomy, x: roomy.x + taken }, ctx) : first, ink, true);
      for (const face of count.faces) faces.add(face);
      prims.push(textPrim(look, rtl ? frame.x + pad : frame.x + frame.w - pad - count.width, frame.y + Math.max(0, (frame.h - count.height) / 2), count, ink));
      break;
    }
    case 'image': {
      if (isMediaRel(item.src)) {
        prims.push({
          kind: 'image',
          ...frame,
          rel: item.src,
          alt: (str(item.alt) ?? '').slice(0, BOARD_TITLE_MAX),
          crop: unitRectOf(item.crop),
          radius: Math.max(0, num(item.radius) ?? look.radius.picture),
          flipX: item.flipX === true,
          flipY: item.flipY === true,
        });
      } else prims.push(placeholder(look, frame, 'Picture not found', ctx));
      break;
    }
    case 'video': {
      if (isMediaRel(item.src)) {
        prims.push({ kind: 'video-poster', ...frame, rel: item.src, alt: (str(item.alt) ?? '').slice(0, BOARD_TITLE_MAX), seconds: Math.max(0, num(item.poster) ?? 0) });
        prims.push({ kind: 'path', commands: playMarkPath(frame), fill: look.placeholder.ink });
      } else prims.push(placeholder(look, frame, 'Video not found', ctx));
      break;
    }
    case 'table': {
      const drawn = tablePrims(item, frame, look, (text, style, width) => cachedLayout(ctx, text, style, width));
      if (drawn === null) prims.push(placeholder(look, frame, LATER_LABELS.table ?? 'Table', ctx));
      else {
        prims.push(...drawn.prims);
        for (const face of drawn.faces) faces.add(face);
      }
      break;
    }
    case 'data-part': {
      const drawn = partPrims(item, frame, ctx);
      prims.push(...drawn);
      for (const prim of drawn) if (prim.kind === 'group-clip') for (const child of prim.prims) if (child.kind === 'text') for (const face of child.layout.faces) faces.add(face);
      break;
    }
    case 'sticker': {
      // The picture, as path prims in the item's box (the same layers the Stickers tool previews). A name this build does
      // not draw stays a placeholder, never something else.
      const layers = stickerLayers(item.name, frame);
      if (layers === null) prims.push(placeholder(look, frame, LATER_LABELS.sticker ?? 'Sticker', ctx));
      else
        for (const layer of layers) {
          if (layer.fill === null && layer.stroke === null) continue;
          prims.push({
            kind: 'path',
            commands: layer.commands,
            ...(layer.fill !== null ? { fill: layer.fill } : {}),
            ...(layer.stroke !== null ? { stroke: { paint: layer.stroke, width: layer.strokeWidth, cap: 'round' as const } } : {}),
          });
        }
      break;
    }
    case 'illustration': {
      const drawn = illustrationPrims(item, frame, look);
      if ('message' in drawn) prims.push(placeholder(look, frame, drawn.message, ctx));
      else {
        prims.push(...drawn.prims);
        overhang = drawn.overhang;
      }
      break;
    }
    case 'widget': {
      const shown = ctx.timer?.(item.id);
      const drawn = widgetPrims(item, frame, { look, layout: (text, style, width) => cachedLayout(ctx, text, style, width), items: ctx.items ?? (() => []), ...(shown === undefined ? {} : { timer: shown }) });
      if (drawn === null) {
        prims.push(placeholder(look, frame, 'This widget isn’t available in this version.', ctx));
        break;
      }
      box = drawn.box;
      prims.push(...drawn.prims);
      const addFaces = (list: readonly ScenePrim[]): void => {
        for (const prim of list) {
          if (prim.kind === 'group-clip') addFaces(prim.prims);
          else if (prim.kind === 'text') for (const face of prim.layout.faces) faces.add(face);
        }
      };
      addFaces(drawn.prims);
      break;
    }
    case 'emoji': {
      const char = (str(item.char) ?? '').slice(0, 16);
      const layout = cachedLayout(ctx, char, { font: 'sans', size: Math.max(1, Math.min(frame.w, frame.h) * 0.8), align: 'center' }, null);
      for (const face of layout.faces) faces.add(face);
      prims.push(textPrim(look, frame.x + (frame.w - layout.width) / 2, frame.y + (frame.h - layout.height) / 2, layout, look.paint(undefined, 'text')));
      break;
    }
    case 'dot': {
      const fill = look.paint(str(item.color), 'dot');
      prims.push({ kind: 'ellipse', ...frame, fill });
      const initials = (str(item.initials) ?? '').slice(0, 3);
      if (initials !== '') {
        const layout = cachedLayout(ctx, initials, { font: 'sans', size: Math.max(1, frame.h * 0.45), bold: true, align: 'center' }, null);
        for (const face of layout.faces) faces.add(face);
        prims.push(textPrim(look, frame.x + (frame.w - layout.width) / 2, frame.y + (frame.h - layout.height) / 2, layout, look.inkOn(fill)));
      }
      break;
    }
    case 'stroke': {
      // Drawn as the brush says (ink/stroke.ts): its width, opacity and ends, a pressure outline for a pen that reported
      // pressure, a highlighter's blend. The paint comes from the look, so it follows the light or dark board.
      const plan = strokeRenderPlan(item, look.theme);
      if (plan === null) break;
      const paint = withOpacity(look.paint(plan.color ?? (plan.under ? 'yellow' : undefined), 'stroke'), plan.opacity);
      const blend = plan.blend === 'multiply' ? ({ blend: 'multiply' } as const) : {};
      if (plan.commands.length > 0) {
        prims.push(plan.kind === 'outline' ? { kind: 'path', commands: plan.commands, fill: paint, ...blend } : { kind: 'path', commands: plan.commands, stroke: { paint, width: plan.width, cap: plan.cap }, ...blend });
      }
      box = plan.bounds ?? frame;
      break;
    }
    default: {
      const later = Object.hasOwn(LATER_LABELS, item.type) ? LATER_LABELS[item.type] : undefined;
      const label = later ?? `Unknown item: ${item.type.slice(0, TYPE_LABEL_MAX)}`;
      prims.push(placeholder(look, frame, label, ctx));
    }
  }
  for (const prim of prims) if (prim.kind === 'placeholder') for (const face of prim.text.layout.faces) faces.add(face);
  const drawn = box;
  const bounds = grow(rotatedBounds(drawn, rotation), 2 + overhang);
  return { ...base, box: drawn, rotation, bounds, prims, textOverflow, textSize, faces: [...faces].sort(), ends: [] };
}

export type BuildOptions = {
  /** route.ts, wired by the caller (see `ItemContext.route`). */
  route?: ItemContext['route'];
  textCache?: Map<string, TextLayout>;
  /** Only these items (a spatial-index query); connectors whose ends are in it are kept too. */
  candidates?: ReadonlySet<BoardId>;
  /** See `ItemContext.part`. */
  part?: ItemContext['part'];
};

/**
 * Highlighter strokes are drawn under every other brush's strokes (spec "Draw"). They take the stroke items' own slots
 * in z-order, so a sticky above a highlighter stays above it, and strokes of the same kind keep their order.
 */
function highlightersUnder(out: SceneItem[], items: readonly BoardItem[]): SceneItem[] {
  const under = new Set<BoardId>();
  for (const item of items) if (item.type === 'stroke' && brushOf(item.brush).under) under.add(item.id);
  if (under.size === 0) return out;
  const slots: number[] = [];
  const low: SceneItem[] = [];
  const high: SceneItem[] = [];
  out.forEach((node, i) => {
    if (node.type !== 'stroke') return;
    slots.push(i);
    (under.has(node.id) ? low : high).push(node);
  });
  if (low.length === 0 || high.length === 0) return out;
  const ordered = [...low, ...high];
  const next = out.slice();
  slots.forEach((slot, n) => {
    next[slot] = ordered[n] as SceneItem;
  });
  return next;
}

/** How far past its stored box an item may draw (a grown sticky, a shape's line): used before building to cull. */
const CULL_MARGIN = 400;

/**
 * A board page as a scene: its items in z-order without the hidden ones (visible.ts), only those meeting `region` when one is given. `page` is a page
 * id; an unknown one gives an empty scene.
 */
export function buildScene(board: BoardFile, page: BoardId, region: Box | null, look: SceneLook, options: BuildOptions = {}): Scene {
  const found: BoardPage | undefined = Array.isArray(board.pages) ? board.pages.find((p) => isRecord(p) && p.id === page) : undefined;
  const every: BoardItem[] = found !== undefined && Array.isArray(found.items) ? found.items.filter((item): item is BoardItem => isRecord(item) && typeof item.id === 'string' && typeof item.type === 'string') : [];
  const hidden = found === undefined ? null : hiddenIds(found);
  const items = hidden === null || hidden.size === 0 ? every : every.filter((item) => !hidden.has(item.id));
  // Frames first: connectors need their ends' drawn boxes (a grown sticky), which are built without connectors.
  const frames = new Map<BoardId, Box>();
  const ctxBase = { look, items: () => every, ...(options.route !== undefined ? { route: options.route } : {}), ...(options.textCache !== undefined ? { textCache: options.textCache } : {}), ...(options.part !== undefined ? { part: options.part } : {}) };
  const built = new Map<BoardId, SceneItem | null>();
  const unplaced: BoardId[] = [];
  const noFrames: ItemContext = { ...ctxBase, frameOf: () => undefined };
  for (const item of items) {
    if (item.type === 'connector' || item.type === 'group') continue;
    const frame = drawnFrame(item);
    if (frame === null) {
      unplaced.push(item.id);
      continue;
    }
    const wanted = options.candidates === undefined || options.candidates.has(item.id);
    const near = region === null || boxesMeet(grow(rotatedBounds(frame, rotationOf(item)), CULL_MARGIN), region);
    if (wanted && near) {
      const node = buildItem(item, noFrames);
      built.set(item.id, node);
      frames.set(item.id, node?.box ?? frame);
    } else frames.set(item.id, frame);
  }
  const ctx: ItemContext = { ...ctxBase, frameOf: (id) => frames.get(id) };
  const out: SceneItem[] = [];
  const faces = new Set<FaceId>();
  let bounds: Box | null = null;
  for (const item of items) {
    let node: SceneItem | null | undefined;
    if (item.type === 'connector') {
      if (options.candidates !== undefined && !options.candidates.has(item.id)) {
        const ends = [item.from, item.to].map((end) => (isRecord(end) ? str(end.item) : undefined));
        if (!ends.some((id) => id !== undefined && options.candidates?.has(id) === true)) continue;
      }
      node = buildItem(item, ctx);
    } else node = built.get(item.id);
    if (node === null || node === undefined) continue;
    if (region !== null && !boxesMeet(node.bounds, region)) continue;
    out.push(node);
    for (const face of node.faces) faces.add(face);
    bounds = union(bounds, node.bounds);
  }
  return { page, items: highlightersUnder(out, items), bounds, faces: [...faces].sort(), unplaced };
}

// ---- helpers both backends use, so text decorations match ----

/** Underline and strike-through bars of a span on a line with `baseline`, in the layout's coordinates. */
export function spanDecorations(span: LaidSpan, baseline: number): Box[] {
  const out: Box[] = [];
  const thickness = Math.max(0.5, span.size * 0.06);
  if (span.underline || span.link !== null || span.mention) out.push({ x: span.x, y: baseline + span.size * 0.1, w: span.width, h: thickness });
  if (span.strike) out.push({ x: span.x, y: baseline - faceMetrics(span.face).xHeight * span.size * 0.5 - thickness / 2, w: span.width, h: thickness });
  return out;
}

/** The tick for a checked checklist marker's box. */
export const checkTick = (box: Box): PathCommand[] => checkMarkPath(box);

/** The shape path helper, for renderers that draw outlines of selected shapes the same way. */
export { shapePath } from './shapes.ts';
export { ellipsePath, roundedRectPath } from './shapes.ts';
