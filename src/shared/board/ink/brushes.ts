// Brushes (spec "Draw"): pen, marker, crayon, brush and highlighter. A brush is data: its three widths, how much
// pen pressure changes the line, its opacity and blend, and whether it draws under other ink. The renderer reads
// these through `strokeRenderPlan` (ink/render.ts); nothing here draws.
//
// Pressure (AD-18): the stored pressure is 0..1 and 0.5 means "no pressure reported", so a mouse draws at the
// nominal width. Below 0.5 the line thins down to `floor` of nominal; above 0.5 it thickens up to `gain` times
// nominal. A brush whose `floor` and `gain` are both 1 ignores pressure (marker, highlighter).

import { NO_PRESSURE } from './points.ts';

export const BRUSH_IDS = Object.freeze(['pen', 'marker', 'crayon', 'brush', 'highlighter'] as const);
export type BrushId = (typeof BRUSH_IDS)[number];

export const WIDTH_NAMES = Object.freeze(['thin', 'medium', 'thick'] as const);
export type WidthName = (typeof WIDTH_NAMES)[number];

export type BrushSpec = {
  id: BrushId;
  /** The name the tool shows. */
  label: string;
  /** Board units for thin, medium and thick. */
  widths: Readonly<Record<WidthName, number>>;
  /** The share of the nominal width at zero pressure (1: pressure does not thin the line). */
  floor: number;
  /** The most the line grows at full pressure, times the nominal width (1: it does not grow). */
  gain: number;
  /** 0..1, the line's own transparency. */
  opacity: number;
  /** How the line meets what is under it: `multiply` on a light board (a highlighter), plain otherwise. */
  blend: 'normal' | 'multiply';
  cap: 'round' | 'butt';
  /** The crayon: the renderer may add grain (off in the zoomed-out view, AD-13). */
  texture: boolean;
  /** Drawn beneath every other brush's strokes (the highlighter). */
  under: boolean;
  /** The colours the picker offers: the ink palette, or the block palette as well. */
  palette: 'ink' | 'ink+block';
};

export const BRUSHES: Readonly<Record<BrushId, BrushSpec>> = Object.freeze({
  pen: { id: 'pen', label: 'Pen', widths: { thin: 2, medium: 4, thick: 8 }, floor: 0.6, gain: 1.3, opacity: 1, blend: 'normal', cap: 'round', texture: false, under: false, palette: 'ink' },
  marker: { id: 'marker', label: 'Marker', widths: { thin: 8, medium: 14, thick: 22 }, floor: 1, gain: 1, opacity: 1, blend: 'normal', cap: 'butt', texture: false, under: false, palette: 'ink' },
  crayon: { id: 'crayon', label: 'Crayon', widths: { thin: 5, medium: 9, thick: 15 }, floor: 0.7, gain: 1.2, opacity: 0.92, blend: 'normal', cap: 'round', texture: true, under: false, palette: 'ink' },
  brush: { id: 'brush', label: 'Brush', widths: { thin: 4, medium: 8, thick: 16 }, floor: 0.2, gain: 1.8, opacity: 1, blend: 'normal', cap: 'round', texture: false, under: false, palette: 'ink' },
  highlighter: { id: 'highlighter', label: 'Highlighter', widths: { thin: 14, medium: 24, thick: 40 }, floor: 1, gain: 1, opacity: 0.35, blend: 'multiply', cap: 'butt', texture: false, under: true, palette: 'ink+block' },
});

const KNOWN: ReadonlySet<string> = new Set(BRUSH_IDS);
export const isBrushId = (value: unknown): value is BrushId => typeof value === 'string' && KNOWN.has(value);

/** The spec of a brush by name; a name this build does not know (a file from a newer build) draws as the pen. */
export const brushOf = (name: unknown): BrushSpec => BRUSHES[isBrushId(name) ? name : 'pen'];

/** Width limits of a stored stroke, matching what the scene draws (`scene/build.ts`). */
export const STROKE_WIDTH_MIN = 0.5;
export const STROKE_WIDTH_MAX = 200;

export const clampWidth = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(STROKE_WIDTH_MAX, Math.max(STROKE_WIDTH_MIN, value)) : BRUSHES.pen.widths.medium);

/** The line width at one point: the nominal width, shaped by the brush and the pressure there. */
export function widthAt(brush: BrushSpec, nominal: number, pressure: number): number {
  const base = clampWidth(nominal);
  const p = typeof pressure === 'number' && Number.isFinite(pressure) ? Math.min(1, Math.max(0, pressure)) : NO_PRESSURE;
  const factor = p <= NO_PRESSURE ? brush.floor + (1 - brush.floor) * (p / NO_PRESSURE) : 1 + (brush.gain - 1) * ((p - NO_PRESSURE) / (1 - NO_PRESSURE));
  return base * factor;
}

/** The widest the line gets (for bounds). */
export const maxWidth = (brush: BrushSpec, nominal: number): number => clampWidth(nominal) * Math.max(1, brush.gain);

/**
 * The blend a renderer should use on this board: the highlighter multiplies on a light board and draws plainly on a
 * dark one (multiplying on near-black would vanish); every other brush draws plainly.
 */
export const blendFor = (brush: BrushSpec, scheme: 'light' | 'dark'): 'multiply' | 'source-over' => (brush.blend === 'multiply' && scheme === 'light' ? 'multiply' : 'source-over');

/**
 * The opacity a renderer should use on this board: a highlighter drawn plainly on a dark board is stronger so it
 * still reads as a highlight.
 */
export const opacityFor = (brush: BrushSpec, scheme: 'light' | 'dark'): number => (brush.blend === 'multiply' && scheme === 'dark' ? Math.min(1, brush.opacity + 0.15) : brush.opacity);

/** A stroke's place in the draw order within the stroke layer: 0 highlighter (under), 1 the rest. Stable sorts keep z-order inside each. */
export const inkLayerOf = (brushName: unknown): 0 | 1 => (brushOf(brushName).under ? 0 : 1);
