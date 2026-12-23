// The whiteboard's templates (WP-W6, WB AD-22 "Templates"): the strip an empty board shows, and the same cards in a
// small dialog for Insert → Template. Each card has a little picture of the template drawn by the board's own canvas
// backend, so a kanban looks like columns and a mind map like a map. Templates are bundled data; nothing here writes:
// picking one goes to the editor, which inserts it as one undo step.

import { buildScene } from '../../shared/board/scene/build.ts';
import { darkLook, lightLook } from '../../shared/board/scene/look.ts';
import { BLANK_TEMPLATE_ID, BOARD_TEMPLATES, type BoardTemplate } from '../../shared/board/templates/index.ts';
import type { BoardItem } from '../../shared/board/schema.ts';
import { h } from '../components/dom.ts';
import { openSheet, type SheetHandle } from '../components/kit.ts';
import { mapGeometry } from '../model/board/mindmap/geometry.ts';
import { mapScene } from '../model/board/mindmap/scene.ts';
import { drawPrimitive } from './render/canvas-backend.ts';

export const PREVIEW_W = 112;
export const PREVIEW_H = 68;
const PREVIEW_PAD = 4;

export type Scheme = 'light' | 'dark';

/** The template on a small canvas, in the board's own colours. A canvas the browser can't make stays blank. */
export const drawTemplatePreview = (canvas: HTMLCanvasElement, template: BoardTemplate, scheme: Scheme): void => {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(PREVIEW_W * ratio);
  canvas.height = Math.round(PREVIEW_H * ratio);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;
  const look = scheme === 'dark' ? darkLook : lightLook;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = look.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const items = template.fragment.items as readonly BoardItem[];
  if (items.length === 0) return;
  const scene = buildScene({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_t', title: '', items: [...items] }] }, 'pg_t', null, look);
  const maps = new Map(items.filter((item) => item.type === 'mindmap').map((item) => [item.id, mapGeometry(item)]));
  const boxes = scene.items.map((node) => maps.get(node.id)?.bounds ?? node.box);
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(1, Math.max(...boxes.map((b) => b.x + b.w)) - left);
  const height = Math.max(1, Math.max(...boxes.map((b) => b.y + b.h)) - top);
  const scale = Math.min((PREVIEW_W - PREVIEW_PAD * 2) / width, (PREVIEW_H - PREVIEW_PAD * 2) / height);
  const x = (PREVIEW_W - width * scale) / 2 - left * scale;
  const y = (PREVIEW_H - height * scale) / 2 - top * scale;
  ctx.setTransform(scale * ratio, 0, 0, scale * ratio, x * ratio, y * ratio);
  const options = { scale: scale * ratio, shadows: false, picture: look.placeholder };
  for (const node of scene.items) {
    const map = maps.get(node.id);
    const prims = map === undefined ? node.prims : mapScene(map, look).parts.flatMap((part) => part.prims);
    for (const prim of prims) drawPrimitive(ctx, prim, options);
  }
};

type Cards = { el: HTMLElement; redraw: (scheme: Scheme) => void };

const cards = (templates: readonly BoardTemplate[], scheme: Scheme, layout: 'strip' | 'grid', onPick: (template: BoardTemplate) => void): Cards => {
  const previews: Array<[HTMLCanvasElement, BoardTemplate]> = [];
  const el = h('div', { class: 'dc-wb-templates', role: 'group', 'aria-label': 'Templates', 'data-layout': layout });
  for (const template of templates) {
    const canvas = h('canvas', { class: 'dc-wb-template-preview', 'aria-hidden': 'true', 'data-blank': template.id === BLANK_TEMPLATE_ID ? 'true' : null });
    previews.push([canvas, template]);
    const card = h(
      'button',
      { type: 'button', class: 'oc-sdk dc-wb-template', 'data-template': template.id, title: template.hint },
      canvas,
      h('span', { class: 'dc-wb-template-title' }, template.title),
      h('span', { class: 'dc-sr-only' }, `. ${template.hint}`),
    );
    card.addEventListener('click', () => onPick(template));
    el.append(card);
  }
  const redraw = (next: Scheme): void => {
    for (const [canvas, template] of previews) drawTemplatePreview(canvas, template, next);
  };
  redraw(scheme);
  return { el, redraw };
};

export type TemplatesStripHandle = {
  el: HTMLElement;
  setScheme: (scheme: Scheme) => void;
  /** Blank was chosen: the strip is gone for this view. */
  close: () => void;
  closed: () => boolean;
  onClose: (fn: () => void) => void;
};

export const createTemplatesStrip = (options: { scheme: Scheme; onPick: (template: BoardTemplate) => void }): TemplatesStripHandle => {
  const strip = cards(BOARD_TEMPLATES, options.scheme, 'strip', options.onPick);
  // Where the cards are on one line, a plain mouse wheel moves along it (a browser only does that with Shift).
  strip.el.addEventListener(
    'wheel',
    (event) => {
      const room = strip.el.scrollWidth - strip.el.clientWidth;
      if (room <= 0 || event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      strip.el.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  const listeners: Array<() => void> = [];
  let closed = false;
  return {
    el: strip.el,
    setScheme: (scheme) => strip.redraw(scheme),
    close: () => {
      closed = true;
      strip.el.hidden = true;
      for (const fn of listeners) fn();
    },
    closed: () => closed,
    onClose: (fn) => void listeners.push(fn),
  };
};

/** Insert → Template: the templates that hold something, in a dialog; a pick closes it first. */
export const openTemplatePicker = (options: { host: HTMLElement; compact: boolean; scheme: Scheme; onPick: (template: BoardTemplate) => void }): SheetHandle => {
  const sheet = openSheet(options.host, { title: 'Insert a template', variant: 'dialog' });
  sheet.el.classList.add('dc-wb-template-sheet');
  sheet.el.dataset.compact = String(options.compact);
  const grid = cards(
    BOARD_TEMPLATES.filter((template) => template.id !== BLANK_TEMPLATE_ID),
    options.scheme,
    'grid',
    (template) => {
      sheet.close();
      options.onPick(template);
    },
  );
  sheet.body.append(grid.el);
  queueMicrotask(() => grid.el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }));
  return sheet;
};
