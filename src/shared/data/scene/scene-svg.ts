// The string backend (documentation/specs/phase-4-data-technical.md AD-D2): a `Scene` as one SVG string, for
// thumbnails, PNG and PDF (inside the trusted HTML), embeds, the DataCard, whiteboard pictures and the check. Pure
// string building, no DOM.
//
// Scene text comes from data the agent wrote, so the writer is closed:
// - every element is from `DATA_SVG_ELEMENTS` and every attribute from `DATA_SVG_ATTRIBUTES` (anything else throws, a
//   programming error); every text node goes through `xmlText` and every attribute value through `xmlAttr` (the
//   board backend's escapers, which also remove control, bidi and noncharacter code points);
// - numbers are written by `svgNumber` (finite, two decimals); a primitive holding a number that is not finite is
//   dropped whole, never drawn at 0;
// - colours are the palette's values for the scene's slot names, `#rrggbb` only (anything else draws as
//   `FALLBACK_PAINT`); no colour, style, link, id or attribute name ever comes from data;
// - no script, no `style`, no `href`, no `foreignObject`, no `url(...)`; trace refs never reach the markup.

import { FALLBACK_PAINT, svgNumber, xmlAttr, xmlText } from '../../board/scene/svg-backend.ts';
import { slotValue, type ChartPalette } from './palette.ts';
import { SCENE_MARKERS, SCENE_SLOTS, type PathCommand, type Scene, type ScenePaint, type ScenePrim } from './types.ts';

export const DATA_SVG_ELEMENTS = Object.freeze(['svg', 'title', 'desc', 'g', 'rect', 'path', 'line', 'circle', 'text'] as const);
export type DataSvgElement = (typeof DATA_SVG_ELEMENTS)[number];

export const DATA_SVG_ATTRIBUTES = Object.freeze([
  'xmlns',
  'width',
  'height',
  'viewBox',
  'role',
  'aria-label',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'd',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'font-family',
  'font-size',
  'font-weight',
  'text-anchor',
  'data-dc-k',
] as const);
export type DataSvgAttribute = (typeof DATA_SVG_ATTRIBUTES)[number];

const ELEMENTS: ReadonlySet<string> = new Set(DATA_SVG_ELEMENTS);
const ATTRIBUTES: ReadonlySet<string> = new Set(DATA_SVG_ATTRIBUTES);
const MARKERS: ReadonlySet<string> = new Set(SCENE_MARKERS);
const SLOTS: ReadonlySet<string> = new Set(SCENE_SLOTS);
const HEX6 = /^#[0-9a-f]{6}$/i;

/** The drawn font: the system sans, no font file (the check renders offline). Fixed text, never from data. */
export const SCENE_FONT_STACK = 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif';

type Attr = readonly [DataSvgAttribute, string | number];

/** The one place markup is written: names checked against the lists, every value escaped. */
export const dataSvgElement = (name: DataSvgElement, attrs: readonly Attr[], children?: string): string => {
  if (!ELEMENTS.has(name)) throw new Error(`scene-svg: element ${name} is not allowed`);
  let out = `<${name}`;
  for (const [key, value] of attrs) {
    if (!ATTRIBUTES.has(key)) throw new Error(`scene-svg: attribute ${key} is not allowed`);
    out += ` ${key}="${xmlAttr(typeof value === 'number' ? svgNumber(value) : value)}"`;
  }
  return children === undefined ? `${out}/>` : `${out}>${children}</${name}>`;
};
const el = dataSvgElement;

const ok = (...values: readonly unknown[]): boolean => values.every((v) => typeof v === 'number' && Number.isFinite(v));

const colour = (palette: ChartPalette, p: ScenePaint): string => {
  if (typeof p?.slot !== 'string' || !SLOTS.has(p.slot)) return FALLBACK_PAINT;
  const value = slotValue(palette, p.slot);
  return HEX6.test(value) ? value.toLowerCase() : FALLBACK_PAINT;
};

const opacity = (p: ScenePaint | undefined): number | null => {
  const o = p?.opacity;
  if (typeof o !== 'number' || !Number.isFinite(o) || o >= 1) return null;
  return Math.max(0, o);
};

const fill = (palette: ChartPalette, p: ScenePaint | undefined): Attr[] => {
  if (p === undefined) return [['fill', 'none']];
  const a = opacity(p);
  return a === null ? [['fill', colour(palette, p)]] : [['fill', colour(palette, p)], ['fill-opacity', a]];
};

const stroke = (palette: ChartPalette, p: ScenePaint | undefined, width: number | undefined, dash?: readonly number[]): Attr[] => {
  if (p === undefined) return [];
  const out: Attr[] = [['stroke', colour(palette, p)], ['stroke-width', typeof width === 'number' && Number.isFinite(width) ? Math.max(0, width) : 1], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']];
  const a = opacity(p);
  if (a !== null) out.push(['stroke-opacity', a]);
  const d = (dash ?? []).filter((n) => Number.isFinite(n) && n >= 0);
  if (d.length > 0) out.push(['stroke-dasharray', d.map(svgNumber).join(' ')]);
  return out;
};

/** Path commands as a `d` value, or null when any number is not finite (the path is then dropped). */
export const scenePathData = (commands: readonly PathCommand[]): string | null => {
  const parts: string[] = [];
  for (const c of commands) {
    switch (c[0]) {
      case 'M':
      case 'L':
        if (!ok(c[1], c[2])) return null;
        parts.push(`${c[0]}${svgNumber(c[1])} ${svgNumber(c[2])}`);
        break;
      case 'A':
        if (!ok(c[1], c[2], c[3], c[6], c[7])) return null;
        parts.push(`A${svgNumber(Math.max(0, c[1]))} ${svgNumber(Math.max(0, c[2]))} ${svgNumber(c[3])} ${c[4] === 1 ? 1 : 0} ${c[5] === 1 ? 1 : 0} ${svgNumber(c[6])} ${svgNumber(c[7])}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
      default:
        return null;
    }
  }
  return parts.length === 0 ? null : parts.join('');
};

const prim = (palette: ChartPalette, p: ScenePrim): string => {
  switch (p.t) {
    case 'rect': {
      if (!ok(p.x, p.y, p.w, p.h) || (p.rx !== undefined && !ok(p.rx))) return '';
      const attrs: Attr[] = [['x', p.x], ['y', p.y], ['width', Math.max(0, p.w)], ['height', Math.max(0, p.h)]];
      if (p.rx !== undefined && p.rx > 0) attrs.push(['rx', p.rx]);
      return el('rect', [...attrs, ...fill(palette, p.fill), ...stroke(palette, p.stroke, p.strokeWidth)]);
    }
    case 'line':
      if (!ok(p.x1, p.y1, p.x2, p.y2)) return '';
      return el('line', [['x1', p.x1], ['y1', p.y1], ['x2', p.x2], ['y2', p.y2], ...stroke(palette, p.stroke, p.width, p.dash)]);
    case 'circle':
      if (!ok(p.cx, p.cy, p.r)) return '';
      return el('circle', [['cx', p.cx], ['cy', p.cy], ['r', Math.max(0, p.r)], ...fill(palette, p.fill), ...stroke(palette, p.stroke, p.width)]);
    case 'path': {
      const d = Array.isArray(p.d) ? scenePathData(p.d) : null;
      if (d === null) return '';
      return el('path', [['d', d], ...fill(palette, p.fill), ...stroke(palette, p.stroke, p.width)]);
    }
    case 'text': {
      if (!ok(p.x, p.y, p.size) || typeof p.text !== 'string' || p.text === '') return '';
      const anchor = p.anchor === 'middle' || p.anchor === 'end' ? p.anchor : 'start';
      return el('text', [['x', p.x], ['y', p.y], ['font-size', Math.max(1, p.size)], ['font-weight', p.weight === 700 ? 700 : 400], ['text-anchor', anchor], ...fill(palette, p.fill)], xmlText(p.text));
    }
    case 'group': {
      const inner = Array.isArray(p.children) ? p.children.map((c) => prim(palette, c)).join('') : '';
      if (inner === '') return '';
      return el('g', MARKERS.has(p.k) ? [['data-dc-k', p.k]] : [], inner);
    }
    default:
      return '';
  }
};

/** `pad`: room around the scene, in its own units; the background covers it too. */
export type SceneSvgOptions = { background?: boolean; pad?: number };

/** The scene as one SVG document (AD-D2 string backend). The title and description are its accessible name. */
export function sceneToSvg(scene: Scene, palette: ChartPalette, options: SceneSvgOptions = {}): string {
  const pad = options.pad !== undefined && ok(options.pad) ? Math.max(0, options.pad) : 0;
  const w = (ok(scene.width) ? Math.max(1, scene.width) : 1) + pad * 2;
  const h = (ok(scene.height) ? Math.max(1, scene.height) : 1) + pad * 2;
  const label = typeof scene.a11y?.label === 'string' ? scene.a11y.label : '';
  const description = typeof scene.a11y?.description === 'string' ? scene.a11y.description : '';
  let body = el('title', [], xmlText(label)) + el('desc', [], xmlText(description));
  if (options.background === true) body += el('rect', [['x', -pad], ['y', -pad], ['width', w], ['height', h], ['fill', colour(palette, { slot: 'surface' })]]);
  for (const p of Array.isArray(scene.items) ? scene.items : []) body += prim(palette, p);
  return el(
    'svg',
    [
      ['xmlns', 'http://www.w3.org/2000/svg'],
      ['width', w],
      ['height', h],
      ['viewBox', `${svgNumber(-pad)} ${svgNumber(-pad)} ${svgNumber(w)} ${svgNumber(h)}`],
      ['role', 'img'],
      ['aria-label', label],
      ['font-family', SCENE_FONT_STACK],
    ],
    body,
  );
}
