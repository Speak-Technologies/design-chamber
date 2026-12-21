// The Draw tool's rules (requirement spec "Draw (brushes and eraser)", WB AD-18, W3): the brush, width and colour the
// next stroke takes, collecting a stroke from pointer events (pressure only where a pen reports it), a tap that makes
// a dot, the section a stroke belongs to, the live line that is drawn while the pen is down, and the settle from that
// line to the finished one. The finishing itself (thinning, smoothing, the point cap, the op) is the shared ink code
// (`shared/board/ink/`); this file only decides what to hand it. Pure: no DOM, no canvas.

import { BRUSH_IDS, BRUSHES, WIDTH_NAMES, widthAt, type BrushId, type BrushSpec, type WidthName } from '../../../shared/board/ink/brushes.ts';
import { INK_RAW_POINTS_MAX, NO_PRESSURE, clampPressure, hasRealPressure } from '../../../shared/board/ink/points.ts';
import { BLOCK_COLOURS, INK_COLOURS } from '../../../shared/board/scene/look.ts';
import { dropContainer } from './commit-ops.ts';
import type { Point } from './geometry.ts';
import { toolTable, type ToolItem } from './tools/create.ts';

// ---- what the next stroke looks like ----

/** The widths the picker offers: the three names of the brush, never a raw number. */
export const DRAW_WIDTHS: readonly WidthName[] = WIDTH_NAMES;
export const WIDTH_LABELS: Readonly<Record<WidthName, string>> = Object.freeze({ thin: 'Thin', medium: 'Medium', thick: 'Thick' });

export type DrawState = {
  brush: BrushId;
  width: WidthName;
  /** The colour of every brush but the highlighter, a palette name. */
  ink: string;
  /** The highlighter's own colour: it starts yellow, not black. */
  highlight: string;
};

export const DEFAULT_DRAW: DrawState = Object.freeze({ brush: 'pen', width: 'medium', ink: 'ink', highlight: 'yellow' });

/** The style a stroke is saved with: the brush, the colour it takes now and the width in board units. */
export const strokeStyleOf = (state: DrawState): { brush: BrushId; color: string; width: number } => ({
  brush: state.brush,
  color: state.brush === 'highlighter' ? state.highlight : state.ink,
  width: BRUSHES[state.brush].widths[state.width],
});

export const isDrawBrush = (value: unknown): value is BrushId => typeof value === 'string' && (BRUSH_IDS as readonly string[]).includes(value);

/** The colours a brush offers: the ink palette, and for the highlighter the block palette as well (spec "Draw"). */
export const colourChoices = (brush: BrushId): readonly string[] => {
  const spec: BrushSpec = BRUSHES[brush];
  if (spec.palette === 'ink') return INK_COLOURS;
  // Block colours first (a highlighter is a block colour), then the inks that are not the same name.
  return [...BLOCK_COLOURS.filter((name) => name !== 'white'), ...INK_COLOURS.filter((name) => !(BLOCK_COLOURS as readonly string[]).includes(name) && name !== 'white')];
};

/** The state after a change; a value this build does not offer is ignored, so a bad call can't leave a bad state. */
export const withDraw = (state: DrawState, patch: Partial<{ brush: string; width: string; color: string }>): DrawState => {
  const brush = patch.brush !== undefined && isDrawBrush(patch.brush) ? patch.brush : state.brush;
  const width = patch.width !== undefined && (DRAW_WIDTHS as readonly string[]).includes(patch.width) ? (patch.width as WidthName) : state.width;
  let next: DrawState = { ...state, brush, width };
  if (patch.color !== undefined && colourChoices(brush).includes(patch.color)) next = brush === 'highlighter' ? { ...next, highlight: patch.color } : { ...next, ink: patch.color };
  return next;
};

/** What a screen reader hears when the brush changes: "Pen, medium, ink." */
export const drawSummary = (state: DrawState): string => {
  const style = strokeStyleOf(state);
  return `${BRUSHES[state.brush].label}, ${WIDTH_LABELS[state.width].toLowerCase()}, ${style.color}`;
};

// ---- collecting a stroke ----

/** A pen's pressure worth keeping: a point with this much movement or more. Screen px a pointer must move to add a point. */
export const MIN_POINT_PX = 0.6;
/** A press that never moved more than this many screen px is a tap, and makes a dot. */
export const TAP_PX = 3;

export type Collector = {
  /** Add a point (board units) with the event's pressure. `screenStep`: the board units one screen px is, for thinning. */
  add: (x: number, y: number, pressure: number) => void;
  /** The flat `[x, y, p, ...]` list the finishing code takes: pen pressure when the pen reports it, else 0.5 throughout. */
  flat: () => number[];
  /** Board points drawn so far, with the width factor each has (for the live line). */
  points: () => Array<{ x: number; y: number; p: number }>;
  count: () => number;
  /** True when this stroke's device reported pressure (a value other than 0 and 0.5). */
  pressure: () => boolean;
  /** The longest the pointer moved from where it started, in board units (a tap moves almost nothing). */
  reach: () => number;
  /** True once the raw list holds as many points as it may; later points are dropped, the last kept. */
  full: () => boolean;
};

/**
 * Collects the points of one stroke. A mouse and a finger always give 0.5 ("no pressure"): only a pen's pressure is
 * used, and only when it is real, so a pen that reports 0 or 0.5 all the time draws at the brush's width.
 */
export const createCollector = (options: { pen: boolean; step: number }): Collector => {
  const xs: number[] = [];
  const ys: number[] = [];
  const raw: number[] = [];
  let real = false;
  let reach = 0;
  let last: { x: number; y: number } | null = null;
  const step = Number.isFinite(options.step) && options.step > 0 ? options.step : 0;
  const add = (x: number, y: number, pressure: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const p = options.pen ? clampPressure(pressure) : NO_PRESSURE;
    if (options.pen && p !== 0 && p !== NO_PRESSURE) real = true;
    const first = xs.length === 0;
    if (!first && last !== null && Math.hypot(x - last.x, y - last.y) < step) {
      // Too close to the last point to matter: the last point moves to the newest position, so the line ends where the pen is.
      if (xs.length > 1) {
        xs[xs.length - 1] = x;
        ys[ys.length - 1] = y;
        raw[raw.length - 1] = p;
      }
      const startX = xs[0] ?? x;
      const startY = ys[0] ?? y;
      reach = Math.max(reach, Math.hypot(x - startX, y - startY));
      return;
    }
    if (xs.length >= INK_RAW_POINTS_MAX) {
      xs[xs.length - 1] = x;
      ys[ys.length - 1] = y;
      raw[raw.length - 1] = p;
    } else {
      xs.push(x);
      ys.push(y);
      raw.push(p);
    }
    last = { x, y };
    reach = Math.max(reach, Math.hypot(x - (xs[0] ?? x), y - (ys[0] ?? y)));
  };
  return {
    add,
    flat: () => {
      const out: number[] = [];
      for (let i = 0; i < xs.length; i += 1) out.push(xs[i] as number, ys[i] as number, real ? (raw[i] as number) : NO_PRESSURE);
      return out;
    },
    points: () => xs.map((x, i) => ({ x, y: ys[i] as number, p: real ? (raw[i] as number) : NO_PRESSURE })),
    count: () => xs.length,
    pressure: () => real,
    reach: () => reach,
    full: () => xs.length >= INK_RAW_POINTS_MAX,
  };
};

/** Whether the pointer's `pointerType` pen reports pressure we may use (spec: pen, not mouse or finger). */
export const usesPressure = (kind: 'mouse' | 'pen' | 'touch'): boolean => kind === 'pen';

/**
 * The pen's eraser end or side button asks for the eraser for this stroke (AD-18): `button` 5, or the eraser bit
 * (32) in `buttons`. Only a pen does.
 */
export const penErases = (input: { kind: 'mouse' | 'pen' | 'touch'; button: number; buttons: number }): boolean => input.kind === 'pen' && (input.button === 5 || (input.buttons & 32) === 32);

/**
 * The raw list for a tap. A round brush draws a zero-length line as a dot, but a flat-ended one (marker, highlighter)
 * draws nothing, so its tap is a short flat dash as wide as the line is thick.
 */
export const tapPoints = (at: Point, brush: BrushSpec, width: number): number[] => {
  if (brush.cap === 'round') return [at.x, at.y, NO_PRESSURE];
  const half = Math.max(0.5, width / 2);
  return [at.x - half, at.y, NO_PRESSURE, at.x + half, at.y, NO_PRESSURE];
};

/** True when a press that moved `reachPx` screen px, in `count` points, is a tap. */
export const isTap = (reachPx: number, count: number): boolean => count <= 1 || reachPx < TAP_PX;

// ---- whose section ----

export type SectionOwner = { kind: 'none' } | { kind: 'section'; id: string } | { kind: 'locked'; id: string };

/**
 * The section a stroke belongs to: the innermost one the stroke STARTS in (spec "Drawing over a section adds the
 * stroke to that section"). A locked section, or one inside a locked section, can't take it, so the stroke is refused
 * with the section's own sentence.
 */
export const strokeOwner = (items: readonly ToolItem[], at: Point): SectionOwner => {
  const table = toolTable(items);
  const id = dropContainer(table, { x: at.x, y: at.y, w: 0, h: 0, rotation: 0 }, new Set());
  if (id === null) return { kind: 'none' };
  // The section itself, then each section it sits in.
  let walk: string | null = id;
  const seen = new Set<string>();
  while (walk !== null && !seen.has(walk)) {
    seen.add(walk);
    const item: ToolItem | undefined = items.find((entry) => entry.id === walk);
    if (item === undefined) break;
    if (item.locked) return { kind: 'locked', id: walk };
    walk = item.parent;
  }
  return { kind: 'section', id };
};

export const LOCKED_SECTION_SENTENCE = 'This section is locked. Unlock it to draw in it.';
export const STROKE_TOO_BIG_SENTENCE = 'That line is too big to save. Draw it in shorter pieces.';
export const BOARD_FULL_SENTENCE = 'This board has as many items as it can hold, so the drawing was not added. Delete some items and try again.';

// ---- the live line ----

/** The width one segment is drawn at on screen, px: the brush's width at the pressure, times the zoom, never under 1 px. */
export const liveWidthPx = (brush: BrushSpec, nominal: number, pressure: number, scale: number): number => {
  const w = widthAt(brush, nominal, pressure) * (Number.isFinite(scale) && scale > 0 ? scale : 1);
  return Math.max(1, w);
};

/** Whether the live line needs a width per point (a pen that reports pressure, on a brush that follows it). */
export const livePressure = (brush: BrushSpec, points: readonly { p: number }[]): boolean => (brush.floor < 1 || brush.gain > 1) && hasRealPressure(points);

/** The midpoints a smooth live line passes through: the line runs from each midpoint to the next, bending at the points between. */
export const liveCurve = (points: readonly Point[]): Array<{ to: Point; control: Point | null }> => {
  const first = points[0];
  if (first === undefined) return [];
  const out: Array<{ to: Point; control: Point | null }> = [{ to: first, control: null }];
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    out.push({ to: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, control: a });
  }
  const last = points[points.length - 1];
  if (last !== undefined && points.length > 1) out.push({ to: last, control: null });
  return out;
};

// ---- the settle ----

/** How long the live line takes to become the finished one. Zero when the user asks for less motion. */
export const SETTLE_MS = 110;
export const settleMs = (reducedMotion: boolean): number => (reducedMotion ? 0 : SETTLE_MS);

const length = (points: readonly Point[]): number => {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) sum += Math.hypot((points[i] as Point).x - (points[i - 1] as Point).x, (points[i] as Point).y - (points[i - 1] as Point).y);
  return sum;
};

/** `count` points spread evenly along the line by distance; the first and last point are the line's own. */
export const resample = (points: readonly Point[], count: number): Point[] => {
  const n = Math.max(2, Math.floor(count));
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return [];
  const total = length(points);
  if (total === 0 || points.length === 1) return Array.from({ length: n }, () => ({ x: first.x, y: first.y }));
  const out: Point[] = [{ x: first.x, y: first.y }];
  let segment = 1;
  let walked = 0;
  for (let i = 1; i < n - 1; i += 1) {
    const target = (total * i) / (n - 1);
    while (segment < points.length - 1 && walked + Math.hypot((points[segment] as Point).x - (points[segment - 1] as Point).x, (points[segment] as Point).y - (points[segment - 1] as Point).y) < target) {
      walked += Math.hypot((points[segment] as Point).x - (points[segment - 1] as Point).x, (points[segment] as Point).y - (points[segment - 1] as Point).y);
      segment += 1;
    }
    const a = points[segment - 1] as Point;
    const b = points[segment] as Point;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    const t = span === 0 ? 0 : Math.min(1, Math.max(0, (target - walked) / span));
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  out.push({ x: last.x, y: last.y });
  return out;
};

/**
 * The line `t` of the way from the live line to the finished one (0 to 1): both spread over the same number of points
 * and blended point by point, so the ends never move and the line settles in place.
 */
export const settleLine = (live: readonly Point[], finished: readonly Point[], t: number): Point[] => {
  const k = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 1));
  if (k >= 1) return finished.map((p) => ({ x: p.x, y: p.y }));
  const n = Math.min(96, Math.max(8, Math.max(live.length, finished.length)));
  const a = resample(live, n);
  const b = resample(finished, n);
  return a.map((p, i) => ({ x: p.x + ((b[i] as Point).x - p.x) * k, y: p.y + ((b[i] as Point).y - p.y) * k }));
};
