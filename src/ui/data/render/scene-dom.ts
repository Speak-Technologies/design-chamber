// The DOM backend of the data scene (documentation/specs/phase-4-data-technical.md AD-D2, AD-D14): a `Scene` drawn
// into the window as SVG, plus a layer of real buttons over its numbers.
//
// Scene text is data the agent's files gave, so the writer is closed, as the string backend's is:
// - every element is `createElementNS` from `SVG_ELEMENTS` and every attribute is from that element's list (anything
//   else throws: a programming error, never a data path); text goes in with `textContent` only, never markup;
// - numbers are finite and rounded to two decimals, or the primitive is dropped whole;
// - colours are the scene's slot names as `var(--dc-series-3)` and friends (`slotVar`, a fixed name per slot), set
//   with `style.setProperty('fill' | 'stroke', ...)`; a slot not in `SCENE_SLOTS` is not painted. The values are set
//   on the data view's root from the palette, so a theme switch repaints without drawing again;
// - each number the scene marks gets a `<button>` over it (HTML, so it focuses, rings and presses like every other
//   control): its accessible name is built from the mark's words, and its trace ref is kept in a WeakMap, never in an
//   attribute.
// The text is drawn in the scene's own font stack (`SCENE_FONT_STACK`, the one its width estimator assumes), so labels
// are cut where the check's pictures cut them.

import { SCENE_FONT_STACK, scenePathData } from '../../../shared/data/scene/scene-svg.ts';
import { slotVar } from '../../../shared/data/scene/palette.ts';
import { SCENE_MARKERS, SCENE_SLOTS, type Scene, type SceneMark, type ScenePaint, type ScenePrim } from '../../../shared/data/scene/types.ts';
import { markHitBox, markLabel } from '../../model/data-marks-model.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

const COMMON = ['fill-opacity', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin'] as const;
/** Every element this backend writes and the attributes each may carry. */
export const SVG_ELEMENTS = Object.freeze({
  svg: Object.freeze(['width', 'height', 'viewBox', 'role', 'aria-label', 'focusable', 'class', 'font-family']),
  title: Object.freeze([] as string[]),
  desc: Object.freeze([] as string[]),
  g: Object.freeze(['data-dc-k']),
  rect: Object.freeze(['x', 'y', 'width', 'height', 'rx', ...COMMON]),
  line: Object.freeze(['x1', 'y1', 'x2', 'y2', ...COMMON]),
  path: Object.freeze(['d', ...COMMON]),
  circle: Object.freeze(['cx', 'cy', 'r', ...COMMON]),
  text: Object.freeze(['x', 'y', 'font-size', 'font-weight', 'text-anchor', 'fill-opacity']),
});
type SvgElementName = keyof typeof SVG_ELEMENTS;

const ALLOWED: ReadonlyMap<string, ReadonlySet<string>> = new Map(Object.entries(SVG_ELEMENTS).map(([name, attrs]) => [name, new Set<string>(attrs)]));
const SLOTS: ReadonlySet<string> = new Set(SCENE_SLOTS);
const MARKERS: ReadonlySet<string> = new Set(SCENE_MARKERS);

const finite = (...values: readonly unknown[]): boolean => values.every((v) => typeof v === 'number' && Number.isFinite(v));
const num = (n: number): string => String(Math.round(n * 100) / 100);

/** The one place an SVG element is made: the name and every attribute checked against `SVG_ELEMENTS`. */
export const svgElement = (doc: Document, name: SvgElementName, attrs: Readonly<Record<string, string | number>>): SVGElement => {
  const allowed = ALLOWED.get(name);
  if (allowed === undefined) throw new Error(`scene-dom: element ${name} is not allowed`);
  const el = doc.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) {
    if (!allowed.has(key)) throw new Error(`scene-dom: attribute ${key} is not allowed on ${name}`);
    el.setAttribute(key, typeof value === 'number' ? num(value) : value);
  }
  return el;
};

const opacityOf = (p: ScenePaint): number | null => {
  const o = p.opacity;
  return typeof o === 'number' && Number.isFinite(o) && o < 1 ? Math.max(0, o) : null;
};

const paintFill = (el: SVGElement, p: ScenePaint | undefined): void => {
  if (p === undefined || typeof p.slot !== 'string' || !SLOTS.has(p.slot)) {
    el.style.setProperty('fill', 'none');
    return;
  }
  el.style.setProperty('fill', slotVar(p.slot));
  const o = opacityOf(p);
  if (o !== null) el.setAttribute('fill-opacity', num(o));
};

const paintStroke = (el: SVGElement, p: ScenePaint | undefined, width: number | undefined, dash?: readonly number[]): void => {
  if (p === undefined || typeof p.slot !== 'string' || !SLOTS.has(p.slot)) return;
  el.style.setProperty('stroke', slotVar(p.slot));
  el.setAttribute('stroke-width', num(typeof width === 'number' && Number.isFinite(width) ? Math.max(0, width) : 1));
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  const o = opacityOf(p);
  if (o !== null) el.setAttribute('stroke-opacity', num(o));
  const d = (dash ?? []).filter((n) => Number.isFinite(n) && n >= 0);
  if (d.length > 0) el.setAttribute('stroke-dasharray', d.map(num).join(' '));
};

const drawPrim = (doc: Document, p: ScenePrim): SVGElement | null => {
  switch (p.t) {
    case 'rect': {
      if (!finite(p.x, p.y, p.w, p.h) || (p.rx !== undefined && !finite(p.rx))) return null;
      const el = svgElement(doc, 'rect', { x: p.x, y: p.y, width: Math.max(0, p.w), height: Math.max(0, p.h), ...(p.rx !== undefined && p.rx > 0 ? { rx: p.rx } : {}) });
      paintFill(el, p.fill);
      paintStroke(el, p.stroke, p.strokeWidth);
      return el;
    }
    case 'line': {
      if (!finite(p.x1, p.y1, p.x2, p.y2)) return null;
      const el = svgElement(doc, 'line', { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 });
      paintStroke(el, p.stroke, p.width, p.dash);
      return el;
    }
    case 'circle': {
      if (!finite(p.cx, p.cy, p.r)) return null;
      const el = svgElement(doc, 'circle', { cx: p.cx, cy: p.cy, r: Math.max(0, p.r) });
      paintFill(el, p.fill);
      paintStroke(el, p.stroke, p.width);
      return el;
    }
    case 'path': {
      const d = Array.isArray(p.d) ? scenePathData(p.d) : null;
      if (d === null) return null;
      const el = svgElement(doc, 'path', { d });
      paintFill(el, p.fill);
      paintStroke(el, p.stroke, p.width);
      return el;
    }
    case 'text': {
      if (!finite(p.x, p.y, p.size) || typeof p.text !== 'string' || p.text === '') return null;
      const anchor = p.anchor === 'middle' || p.anchor === 'end' ? p.anchor : 'start';
      const el = svgElement(doc, 'text', { x: p.x, y: p.y, 'font-size': Math.max(1, p.size), 'font-weight': p.weight === 700 ? '700' : '400', 'text-anchor': anchor });
      paintFill(el, p.fill);
      el.textContent = p.text;
      // A cut label keeps its whole text as the SVG's own tooltip.
      if (p.cut === true && typeof p.full === 'string' && p.full !== p.text) {
        const title = svgElement(doc, 'title', {});
        title.textContent = p.full;
        el.append(title);
      }
      return el;
    }
    case 'group': {
      const g = svgElement(doc, 'g', MARKERS.has(p.k) ? { 'data-dc-k': p.k } : {});
      for (const child of Array.isArray(p.children) ? p.children : []) {
        const node = drawPrim(doc, child);
        if (node !== null) g.append(node);
      }
      return g.childNodes.length === 0 ? null : g;
    }
    default:
      return null;
  }
};

export type DrawnScene = {
  /** The scene's box: the SVG and the marks layer over it, at the scene's own size. */
  el: HTMLElement;
  /** One button per mark, in the scene's order (reading order). */
  marks: HTMLButtonElement[];
};

/** Mark buttons and the mark each one stands for (and its trace ref): never in the DOM. */
const markOfButton = new WeakMap<Element, SceneMark>();

/** The mark a button drawn by `drawScene` stands for. */
export const markOf = (el: Element): SceneMark | undefined => markOfButton.get(el);

/** Tie a button drawn outside a scene (a value inside a text part) to its mark, so it traces like the rest. */
export const bindMark = (el: HTMLButtonElement, mark: SceneMark): void => {
  markOfButton.set(el, mark);
};

export type DrawOptions = { partTitle: string; coarse: boolean; doc?: Document };

/** Draw one scene. The marks start out of the Tab order; the card makes one of them its Tab stop. */
export const drawScene = (scene: Scene, options: DrawOptions): DrawnScene => {
  const doc = options.doc ?? document;
  const w = finite(scene.width) ? Math.max(1, scene.width) : 1;
  const h = finite(scene.height) ? Math.max(1, scene.height) : 1;
  const label = typeof scene.a11y?.label === 'string' ? scene.a11y.label : '';
  const description = typeof scene.a11y?.description === 'string' ? scene.a11y.description : '';
  const svg = svgElement(doc, 'svg', { width: w, height: h, viewBox: `0 0 ${num(w)} ${num(h)}`, role: 'img', 'aria-label': label, focusable: 'false', class: 'dc-data-svg', 'font-family': SCENE_FONT_STACK });
  const title = svgElement(doc, 'title', {});
  title.textContent = label;
  const desc = svgElement(doc, 'desc', {});
  desc.textContent = description;
  svg.append(title, desc);
  for (const p of Array.isArray(scene.items) ? scene.items : []) {
    const node = drawPrim(doc, p);
    if (node !== null) svg.append(node);
  }

  const layer = doc.createElement('div');
  layer.className = 'dc-data-marks';
  const marks: HTMLButtonElement[] = [];
  for (const mark of Array.isArray(scene.marks) ? scene.marks : []) {
    if (!finite(mark.x, mark.y, mark.w, mark.h)) continue;
    const box = markHitBox(mark, options.coarse);
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'dc-data-mark';
    button.tabIndex = -1;
    button.setAttribute('aria-label', markLabel({ label: String(mark.label ?? ''), value: String(mark.value ?? '') }, options.partTitle));
    button.style.left = `${num(box.x)}px`;
    button.style.top = `${num(box.y)}px`;
    button.style.width = `${num(box.w)}px`;
    button.style.height = `${num(box.h)}px`;
    markOfButton.set(button, mark);
    marks.push(button);
  }
  layer.append(...marks);

  const el = doc.createElement('div');
  el.className = 'dc-data-scene';
  el.dataset.kind = scene.kind;
  el.style.width = `${num(w)}px`;
  el.style.height = `${num(h)}px`;
  el.append(svg, layer);
  return { el, marks };
};
