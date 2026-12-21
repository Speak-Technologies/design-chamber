// `layoutPart`: one part's prepared result, a size and a locale in, a `Scene` out (documentation/specs/
// phase-4-data-technical.md AD-D2). Pure and deterministic: the same input always gives the same scene, with no DOM,
// no Node, no clock and no randomness, so the window (DOM backend) and the check, thumbnails and embeds (string
// backend) draw the same thing. Never throws on any input, and every coordinate it answers is finite and inside the
// scene (`test/shared/data/scene/scene-fuzz.test.ts`).
//
// The scene holds slot names, never colours (palette.ts resolves them), so a theme switch repaints without a new
// layout.

import { DATA_LABEL_MAX, DATA_SUMMARY_MAX } from '../../limits.ts';
import { layoutChart, shiftGroup, type Box, type PartLayout } from './charts.ts';
import { layoutDonut } from './donut.ts';
import { safeLocale, safeTimeZone, type FormatOptions } from './format.ts';
import { layoutNumber } from './number.ts';
import { asText, ASCENT, emptyMeasures, FONT, FONT_MIN, LINE, messageGroup, textLine } from './prims.ts';
import { layoutTable } from './table.ts';
import { cleanText, fitText } from './text-width.ts';
import type { LayoutOptions, Scene, SceneInput, SceneKind, ScenePrim } from './types.ts';

/** A scene's side is kept within these (CSS px); a bad size (NaN, negative) becomes the default. */
export const SCENE_SIDE_MIN = 1;
export const SCENE_SIDE_MAX = 4_000;
const DEFAULT_SIZE = { width: 320, height: 200 };
/** Below this a part draws nothing but its title (if asked). */
const DRAW_MIN = { w: 48, h: 24 };
/** A table keeps its own size, up to this (one page of rows, every column at its widest). */
const TABLE_SIDE_MAX = 60_000;

const side = (n: unknown, fallback: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(SCENE_SIDE_MAX, Math.max(SCENE_SIDE_MIN, n)) : fallback);

const kindOf = (input: SceneInput): SceneKind => {
  switch (input.kind) {
    case 'number':
      return 'number';
    case 'donut':
      return 'donut';
    case 'table':
      return 'table';
    case 'chart':
      return input.chart === 'line' || input.chart === 'area' || input.chart === 'bar' || input.chart === 'scatter' || input.chart === 'combo' || input.chart === 'sparkline' ? input.chart : 'bar';
    default:
      return 'number';
  }
};

const minFont = (items: readonly ScenePrim[]): number => {
  let min = Infinity;
  const walk = (list: readonly ScenePrim[]): void => {
    for (const p of list) {
      if (p.t === 'text') min = Math.min(min, p.size);
      else if (p.t === 'group') walk(p.children);
    }
  };
  walk(items);
  return Number.isFinite(min) ? min : FONT_MIN;
};

/** Lays out one part (AD-D2). */
export function layoutPart(input: SceneInput, options: LayoutOptions): Scene {
  const width = side(options?.width, DEFAULT_SIZE.width);
  const height = side(options?.height, DEFAULT_SIZE.height);
  const o: FormatOptions = { locale: safeLocale(options?.locale), timeZone: safeTimeZone(options?.timeZone) };
  const safe = (typeof input === 'object' && input !== null ? input : { kind: 'unknown' }) as SceneInput;
  const part = typeof safe.part === 'string' ? safe.part.slice(0, 48) : '';
  const title = cleanText(safe.title, DATA_LABEL_MAX);
  const summary = cleanText(safe.summary ?? '', DATA_SUMMARY_MAX);
  const kind = kindOf(safe);
  const measures = emptyMeasures();
  measures.titleCut = fitText(title, width, FONT.title, 700).cut;

  const items: ScenePrim[] = [];
  let top = 0;
  const titleH = Math.ceil(FONT.title * LINE) + 8;
  if (options?.withTitle === true && title !== '' && height >= titleH) {
    const line = textLine(title, 0, FONT.title * ASCENT + 2, width, { size: FONT.title, weight: 700, slot: 'text' });
    if (line.text !== '') items.push({ t: 'group', k: 'title', children: [asText(line)] });
    top = titleH;
  }
  const box: Box = { x: 0, y: top, w: width, h: Math.max(0, height - top) };
  const label = summary === '' ? title : title === '' ? summary : `${title}. ${summary}`;

  let laid: PartLayout & { width?: number; height?: number };
  if (box.w < DRAW_MIN.w || box.h < DRAW_MIN.h) {
    laid = { items: [], marks: [], notes: [], description: 'Too small to draw.', state: 'empty', measures: {} };
  } else if (safe.kind === 'number') laid = layoutNumber(safe, box, o);
  else if (safe.kind === 'chart') laid = layoutChart(safe, box, o);
  else if (safe.kind === 'donut') laid = layoutDonut(safe, box, o);
  else if (safe.kind === 'table') laid = layoutTable(safe, box, o);
  else laid = { items: [shiftGroup(messageGroup("This part can't be drawn.", box.w, box.h), box)], marks: [], notes: [], description: 'Unknown part.', state: 'empty', measures: {} };

  items.push(...laid.items);
  const sceneW = kind === 'table' && laid.width !== undefined ? Math.min(TABLE_SIDE_MAX, Math.max(width, box.x + laid.width)) : width;
  const sceneH = kind === 'table' && laid.height !== undefined ? Math.min(TABLE_SIDE_MAX, Math.max(height, box.y + laid.height)) : height;
  Object.assign(measures, laid.measures);
  measures.minFontPx = minFont(items);
  if (measures.minFontPx < FONT_MIN) measures.axisUnreadable = true;
  return {
    part,
    kind,
    width: sceneW,
    height: sceneH,
    items,
    marks: laid.marks,
    a11y: { label, description: laid.notes.length > 0 ? `${laid.description} ${laid.notes.join(' ')}` : laid.description },
    notes: laid.notes,
    state: laid.state,
    measures,
  };
}
