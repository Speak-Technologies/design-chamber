// The SVG backend (documentation/specs/phase-4-whiteboard-technical.md AD-2, §12): writes a scene as one SVG
// string for thumbnails, `dc check` pictures and exports. Pure string building, no DOM.
//
// Board text is agent-written and untrusted, so the writer is closed:
// - every element name is from `SVG_ELEMENTS` and every attribute name from `SVG_ATTRIBUTES` (checked by the types
//   and again when written; anything else throws, a programming error);
// - every attribute value goes through `xmlAttr` and every text node through `xmlText`, which also remove control
//   characters, bidi controls, noncharacters and lone surrogates;
// - colours are `#rrggbb` / `#rrggbbaa` only (anything else becomes `FALLBACK_PAINT`), numbers are finite and
//   written plainly, transforms are built from numbers;
// - no script, no `foreignObject`, no `use`, no links, no `url(#...)` references (clipping is a nested `<svg>` with
//   `overflow="hidden"`), no style from the board: the one `<style>` holds fixed rules and the caller's fonts as
//   `@font-face` with `data:font/woff2;base64,` URLs;
// - pictures and video posters come only from the caller's `assets` map (file rel → `data:image/...;base64,`),
//   never from a path or URL in the file. A missing or malformed one draws a plain grey box, and so
//   does an SVG picture's `data:` URL: agent SVG is never put inside a file. Off unless the caller asks (exports only): a
//   picture at one of the exact addresses the caller serves from memory (`served`).
//
// Shadows, picture corner radii, a highlighter's multiply blend and level of detail are canvas-only (a highlighter's paint
// is see-through already, so the SVG shows it as a wash of colour); the SVG draws everything at full detail.

import { boardFontStack, faceInfo, type FaceId } from '../fonts/faces.ts';
import type { LaidLine, TextLayout } from '../fonts/layout.ts';
import { checkTick, spanDecorations, type Box, type PathCommand, type Paint, type Scene, type SceneItem, type ScenePrim, type SceneText, type Stroke } from './build.ts';
import { HALO_SHARE } from './look.ts';

export const SVG_ELEMENTS = Object.freeze(['svg', 'style', 'g', 'rect', 'ellipse', 'path', 'text', 'image'] as const);
export type SvgElement = (typeof SVG_ELEMENTS)[number];

export const SVG_ATTRIBUTES = Object.freeze([
  'xmlns',
  'width',
  'height',
  'viewBox',
  'preserveAspectRatio',
  'overflow',
  'x',
  'y',
  'rx',
  'ry',
  'cx',
  'cy',
  'd',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'transform',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'direction',
  'text-anchor',
  'href',
  'data-id',
] as const);
export type SvgAttribute = (typeof SVG_ATTRIBUTES)[number];

const ELEMENT_SET: ReadonlySet<string> = new Set(SVG_ELEMENTS);
const ATTRIBUTE_SET: ReadonlySet<string> = new Set(SVG_ATTRIBUTES);

/** Drawn for a colour that is not `#rrggbb` or `#rrggbbaa`. */
export const FALLBACK_PAINT = '#808080';
const MISSING_FILL = '#d9d9d9';
const MISSING_INK = '#8c8c8c';

// C0 and C1 controls (tab, line feed and carriage return too: layout already turned them into lines and spaces),
// the bidi controls and marks, noncharacters U+FFFE and U+FFFF, and lone surrogates.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const escape = (text: string): string =>
  text.replace(UNSAFE, '').replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));

/** Text for an element's content: unsafe characters removed, `& < > " '` escaped. */
export const xmlText = (text: string): string => escape(String(text));
/** Text for an attribute value (always written in double quotes): the same rules. */
export const xmlAttr = (text: string): string => escape(String(text));

/** A number written plainly: finite, at most two decimals, never in exponent form. */
export const svgNumber = (n: number): string => {
  if (!Number.isFinite(n)) return '0';
  const clamped = Math.min(1e9, Math.max(-1e9, n));
  const rounded = Math.round(clamped * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
};

type AttrValue = string | number;
type Attrs = readonly (readonly [SvgAttribute, AttrValue])[];

/** The one place markup is written: the element and every attribute name are checked, every value escaped. */
export const svgElement = (name: SvgElement, attrs: Attrs, children?: string): string => {
  if (!ELEMENT_SET.has(name)) throw new Error(`svg-backend: element ${name} is not allowed`);
  let out = `<${name}`;
  for (const [key, value] of attrs) {
    if (!ATTRIBUTE_SET.has(key)) throw new Error(`svg-backend: attribute ${key} is not allowed`);
    out += ` ${key}="${xmlAttr(typeof value === 'number' ? svgNumber(value) : value)}"`;
  }
  return children === undefined ? `${out}/>` : `${out}>${children}</${name}>`;
};
const el = svgElement;

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX8 = /^#[0-9a-fA-F]{8}$/;

/** `#rrggbb` and an opacity (null for opaque), from a scene paint; anything else is `FALLBACK_PAINT`. */
export const svgPaint = (paint: Paint | undefined): { color: string; opacity: number | null } => {
  if (typeof paint === 'string' && HEX6.test(paint)) return { color: paint.toLowerCase(), opacity: null };
  if (typeof paint === 'string' && HEX8.test(paint)) {
    const alpha = Number.parseInt(paint.slice(7, 9), 16) / 255;
    return { color: paint.slice(0, 7).toLowerCase(), opacity: Math.round(alpha * 1000) / 1000 };
  }
  return { color: FALLBACK_PAINT, opacity: null };
};

const fillAttrs = (paint: Paint | undefined): Attrs => {
  if (paint === undefined) return [['fill', 'none']];
  const { color, opacity } = svgPaint(paint);
  return opacity === null ? [['fill', color]] : [['fill', color], ['fill-opacity', opacity]];
};

const strokeAttrs = (stroke: Stroke | undefined): Attrs => {
  if (stroke === undefined) return [];
  const { color, opacity } = svgPaint(stroke.paint);
  const out: (readonly [SvgAttribute, AttrValue])[] = [
    ['stroke', color],
    ['stroke-width', Number.isFinite(stroke.width) ? Math.max(0, stroke.width) : 1],
    ['stroke-linecap', stroke.cap === 'butt' ? 'butt' : 'round'],
    ['stroke-linejoin', 'round'],
  ];
  if (opacity !== null) out.push(['stroke-opacity', opacity]);
  const dash = (stroke.dash ?? []).filter((n) => Number.isFinite(n) && n >= 0);
  if (dash.length > 0) out.push(['stroke-dasharray', dash.map(svgNumber).join(' ')]);
  return out;
};

/** Path commands as a `d` value, numbers only. */
export const pathData = (commands: readonly PathCommand[]): string => {
  const parts: string[] = [];
  for (const c of commands) {
    switch (c[0]) {
      case 'M':
      case 'L':
        parts.push(`${c[0]}${svgNumber(c[1])} ${svgNumber(c[2])}`);
        break;
      case 'Q':
        parts.push(`Q${svgNumber(c[1])} ${svgNumber(c[2])} ${svgNumber(c[3])} ${svgNumber(c[4])}`);
        break;
      case 'C':
        parts.push(`C${svgNumber(c[1])} ${svgNumber(c[2])} ${svgNumber(c[3])} ${svgNumber(c[4])} ${svgNumber(c[5])} ${svgNumber(c[6])}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
    }
  }
  return parts.join('');
};

const box = (b: Box): Attrs => [
  ['x', b.x],
  ['y', b.y],
  ['width', Math.max(0, b.w)],
  ['height', Math.max(0, b.h)],
];

/** Children clipped to `b`, coordinates unchanged (a nested viewport, no `url()` reference). */
const clip = (b: Box, children: string): string =>
  el('svg', [...box(b), ['viewBox', `${svgNumber(b.x)} ${svgNumber(b.y)} ${svgNumber(Math.max(0, b.w))} ${svgNumber(Math.max(0, b.h))}`], ['overflow', 'hidden']], children);

const fontAttrs = (face: FaceId, size: number): Attrs => {
  const info = faceInfo(face);
  const font = info?.font ?? 'sans';
  return [
    ['font-family', boardFontStack(font)],
    ['font-size', size],
    ['font-weight', info?.weight ?? 400],
    ['font-style', info?.italic === true ? 'italic' : 'normal'],
  ];
};

/** The edge round the letters: the same words in its colour under them, so the letters keep their shape. */
const haloSvg = (prim: SceneText, attrs: Attrs, size: number, words: string): string =>
  prim.halo === undefined ? '' : el('text', [...attrs, ...fillAttrs(prim.halo), ...strokeAttrs({ paint: prim.halo, width: size * HALO_SHARE })], xmlText(words));

const lineSvg = (line: LaidLine, prim: SceneText, layout: TextLayout): string => {
  let out = '';
  const ox = prim.x;
  const oy = prim.y;
  const baseline = oy + line.baseline;
  const marker = line.marker;
  if (marker !== null) {
    if (marker.kind === 'check') {
      const b = { x: ox + marker.box.x, y: oy + marker.box.y, w: marker.box.w, h: marker.box.h };
      const width = Math.max(0.5, layout.size * 0.08);
      out += el('rect', [...box(b), ['rx', b.w * 0.2], ['ry', b.w * 0.2], ['fill', 'none'], ...strokeAttrs({ paint: prim.paint, width })]);
      if (marker.checked) out += el('path', [['d', pathData(checkTick(b))], ['fill', 'none'], ...strokeAttrs({ paint: prim.paint, width: width * 1.5 })]);
    } else {
      const place: Attrs = [['x', ox + marker.x], ['y', baseline], ...fontAttrs(marker.face, layout.size)];
      out += haloSvg(prim, place, layout.size, marker.text) + el('text', [...place, ...fillAttrs(prim.paint)], xmlText(marker.text));
    }
  }
  for (const span of line.spans) {
    if (span.text === '') continue;
    const paint = span.link !== null || span.mention ? prim.linkPaint : prim.paint;
    const rtl = span.dir === 'rtl';
    // Right to left: `start` is the right end, so anchor there; the renderer orders the characters.
    const attrs: (readonly [SvgAttribute, AttrValue])[] = [['x', ox + (rtl ? span.x + span.width : span.x)], ['y', baseline], ...fontAttrs(span.face, span.size)];
    const way: Attrs = rtl ? [['direction', 'rtl'], ['text-anchor', 'start']] : [];
    out += haloSvg(prim, [...attrs, ...way], span.size, span.text) + el('text', [...attrs, ...fillAttrs(paint), ...way], xmlText(span.text));
    for (const bar of spanDecorations(span, line.baseline)) out += el('rect', [...box({ x: ox + bar.x, y: oy + bar.y, w: bar.w, h: bar.h }), ...fillAttrs(paint)]);
  }
  return out;
};

const textSvg = (prim: SceneText): string => prim.layout.lines.map((line) => lineSvg(line, prim, prim.layout)).join('');

const DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]*={0,2}$/;
const DATA_FONT = /^data:font\/woff2;base64,[A-Za-z0-9+/]*={0,2}$/;

const missingBox = (b: Box): string =>
  el('rect', [...box(b), ['fill', MISSING_FILL], ...strokeAttrs({ paint: MISSING_INK, width: 1, dash: [4, 4] })]) +
  el('path', [['d', pathData([['M', b.x, b.y], ['L', b.x + b.w, b.y + b.h], ['M', b.x + b.w, b.y], ['L', b.x, b.y + b.h]])], ['fill', 'none'], ...strokeAttrs({ paint: MISSING_INK, width: 1 })]);

/** The caller's pictures, and what beyond a plain `data:` picture it lets a picture be. */
type Pictures = { assets: ReadonlyMap<string, string>; served: ReadonlySet<string> | null };

const isPictureHref = (href: string, pictures: Pictures): boolean => DATA_IMAGE.test(href) || pictures.served?.has(href) === true;

const pictureSvg = (prim: Extract<ScenePrim, { kind: 'image' }> | Extract<ScenePrim, { kind: 'video-poster' }>, pictures: Pictures): string => {
  const b = { x: prim.x, y: prim.y, w: prim.w, h: prim.h };
  const data = pictures.assets.get(prim.rel);
  if (data === undefined || !isPictureHref(data, pictures)) return missingBox(b);
  const crop = prim.kind === 'image' && prim.crop !== null && prim.crop.w > 0 && prim.crop.h > 0 ? prim.crop : { x: 0, y: 0, w: 1, h: 1 };
  // The picture as a unit square, the crop as the viewBox: what is outside the crop is clipped, no reference needed.
  const image = el('image', [['x', 0], ['y', 0], ['width', 1], ['height', 1], ['preserveAspectRatio', 'none'], ['href', data]]);
  const inner = el('svg', [...box(b), ['viewBox', `${svgNumber(crop.x)} ${svgNumber(crop.y)} ${svgNumber(crop.w)} ${svgNumber(crop.h)}`], ['preserveAspectRatio', 'none'], ['overflow', 'hidden']], image);
  const flipX = prim.kind === 'image' && prim.flipX;
  const flipY = prim.kind === 'image' && prim.flipY;
  if (!flipX && !flipY) return inner;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const matrix = `matrix(${flipX ? -1 : 1} 0 0 ${flipY ? -1 : 1} ${svgNumber(flipX ? 2 * cx : 0)} ${svgNumber(flipY ? 2 * cy : 0)})`;
  return el('g', [['transform', matrix]], inner);
};

const primSvg = (prim: ScenePrim, pictures: Pictures): string => {
  switch (prim.kind) {
    case 'rect': {
      const r = Math.max(0, Math.min(prim.radius ?? 0, prim.w / 2, prim.h / 2));
      return el('rect', [...box(prim), ...(r > 0 ? ([['rx', r], ['ry', r]] as const) : []), ...fillAttrs(prim.fill), ...strokeAttrs(prim.stroke)]);
    }
    case 'ellipse':
      return el('ellipse', [['cx', prim.x + prim.w / 2], ['cy', prim.y + prim.h / 2], ['rx', Math.max(0, prim.w / 2)], ['ry', Math.max(0, prim.h / 2)], ...fillAttrs(prim.fill), ...strokeAttrs(prim.stroke)]);
    case 'path':
      return el('path', [['d', pathData(prim.commands)], ...fillAttrs(prim.fill), ...strokeAttrs(prim.stroke)]);
    case 'text':
      return textSvg(prim);
    case 'image':
    case 'video-poster':
      return pictureSvg(prim, pictures);
    case 'placeholder':
      return el('rect', [...box(prim), ...fillAttrs(prim.fill), ...strokeAttrs({ paint: prim.ink, width: 1, dash: [6, 4] })]) + clip(prim, textSvg(prim.text));
    case 'group-clip':
      return clip(prim, prim.prims.map((child) => primSvg(child, pictures)).join(''));
  }
};

const itemSvg = (item: SceneItem, pictures: Pictures): string => {
  const body = item.prims.map((prim) => primSvg(prim, pictures)).join('');
  const attrs: (readonly [SvgAttribute, AttrValue])[] = [['data-id', item.id]];
  if (item.rotation !== 0 && Number.isFinite(item.rotation)) {
    attrs.push(['transform', `rotate(${svgNumber(item.rotation)} ${svgNumber(item.box.x + item.box.w / 2)} ${svgNumber(item.box.y + item.box.h / 2)})`]);
  }
  return el('g', attrs, body);
};

/** Fixed rules: text draws with the advance widths layout used (no kerning, ligatures or synthesised faces). */
const BASE_CSS = 'text{white-space:pre;font-kerning:none;font-variant-ligatures:none;font-feature-settings:"kern" 0,"liga" 0,"calt" 0;font-synthesis:none}';

const fontFaceCss = (faces: readonly FaceId[], fonts: ReadonlyMap<string, string>): string => {
  let css = '';
  for (const id of faces) {
    const info = faceInfo(id);
    const data = fonts.get(id);
    if (info === null || data === undefined || !DATA_FONT.test(data)) continue;
    css += `@font-face{font-family:"${info.family}";src:url(${data}) format("woff2");font-weight:${info.weight};font-style:${info.italic ? 'italic' : 'normal'};font-display:block}`;
  }
  return css;
};

export type SvgOptions = {
  /** The part of the board to draw, in board units; default the scene's bounds. */
  region?: Box | null;
  /** Pixels per board unit for `width` and `height`; default 1. */
  scale?: number;
  /** A board background drawn under everything; null or absent for none (transparent). */
  background?: Paint | null;
  /** Exact addresses the caller serves pictures at itself (an offline render's memory map); default none. */
  served?: ReadonlySet<string>;
};

/**
 * The scene as an SVG document string. `assets` maps a picture's file rel (`assets/...`; a video's rel to its
 * poster) to a `data:image/...;base64,` URL; `fonts` maps a face id to a `data:font/woff2;base64,` URL (embed at
 * least `scene.faces`). Anything else in either map is ignored.
 */
export function sceneToSvg(scene: Scene, assets: ReadonlyMap<string, string>, fonts: ReadonlyMap<string, string>, options: SvgOptions = {}): string {
  const region = options.region ?? scene.bounds ?? { x: 0, y: 0, w: 1, h: 1 };
  const scale = typeof options.scale === 'number' && Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1;
  const width = Math.max(1, Math.round(region.w * scale));
  const height = Math.max(1, Math.round(region.h * scale));
  // Faces a renderer may fall back to (the sans) are listed by layout in `faces` already.
  const css = BASE_CSS + fontFaceCss(scene.faces, fonts);
  let body = el('style', [], xmlText(css));
  if (options.background !== undefined && options.background !== null) body += el('rect', [...box(region), ...fillAttrs(options.background)]);
  const pictures: Pictures = { assets, served: options.served ?? null };
  for (const item of scene.items) body += itemSvg(item, pictures);
  return el(
    'svg',
    [
      ['xmlns', 'http://www.w3.org/2000/svg'],
      ['width', width],
      ['height', height],
      ['viewBox', `${svgNumber(region.x)} ${svgNumber(region.y)} ${svgNumber(region.w)} ${svgNumber(region.h)}`],
    ],
    body,
  );
}
