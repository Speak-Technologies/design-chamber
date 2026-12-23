// The minimap of the free canvas (documentation/features/free-canvas.md "Minimap", AD-C5): a small overview at the bottom
// right of the wall with every board as a block (agent notes lighter) and what the camera shows as a frame. Drag the frame
// to pan, click anywhere on the map to jump there (same zoom); the keyboard moves the view with the arrows when the map has
// focus. Hide is remembered per surface (`minimap:<surface>`). There at every width on a computer or a tablet: under 400 px
// it starts as the Map button and opens small (`minimapPlan`); a phone shows it only from 400 px. The blocks are redrawn when
// the boards are laid out again, the frame on every camera move.

import { host } from '../guest.ts';
import { currentDevice } from '../components/device.ts';
import { h } from '../components/dom.ts';
import { btn, iconBtn } from '../components/kit.ts';
import { fromMap, mapGeometry, toMap, unionRect, type MapGeometry, type Rect } from '../model/arrange-model.ts';
import { minimapPlan, type MinimapPlan } from '../model/surface-model.ts';
import type { ArrangeSeam } from './arrange-controller.ts';

/** World px the arrow keys move the view by, in map px (so a step is the same on any wall). */
const KEY_STEP = 12;
/** Blocks drawn for drawings; the map's edges take in every one. */
const DRAWINGS_SHOWN_MAX = 200;

export type Minimap = { dispose: () => void };

/**
 * `wallWidth`: the wall's width as the wall last measured it (`WallHandle.size`). Read, never measured here: a resize observer
 * of the minimap's own on the wall would run inside the frame the wall follows a notice in, and the rail would show the boards
 * a frame early (test/ui/visual/scenarios/wall-shift.mjs).
 */
export const mountMinimap = (hostEl: HTMLElement, arrange: ArrangeSeam, surface: 'panel' | 'page', wallWidth: () => number): Minimap => {
  // With a drawer docked under the wall the map starts as its button, whatever the width: the wall is short.
  const planNow = (): MinimapPlan => {
    const made = minimapPlan({ form: currentDevice().form, surface, width: wallWidth() });
    return hostEl.closest('[data-drawer]') === null ? made : { ...made, startsClosed: true };
  };
  let plan = planNow();
  const storageKey = `minimap:${surface}`;
  const blocks = h('div', { class: 'dc-minimap-blocks' });
  const frame = h('div', { class: 'dc-minimap-view' });
  const map = h(
    'div',
    { class: 'dc-minimap-map', role: 'slider', tabindex: '0', 'aria-label': 'Minimap. Click or drag to move the view, or use the arrow keys.', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-valuetext': 'View at the left' },
    blocks,
    frame,
  );
  const sizeMap = (): void => {
    map.style.width = `${plan.w}px`;
    map.style.height = `${plan.h}px`;
  };
  sizeMap();
  const hide = iconBtn({ icon: 'close', label: 'Hide the minimap', size: 'sm', onClick: () => setHidden(true) });
  hide.classList.add('dc-minimap-hide');
  const show = btn({ label: 'Map', variant: 'outline', size: 'xs', icon: 'layers', title: 'Show the minimap', onClick: () => setHidden(false) });
  show.el.classList.add('dc-minimap-show');
  const root = h('div', { class: 'dc-minimap', 'data-surface': surface }, map, hide, show.el);
  hostEl.append(root);

  /** The user's Hide, kept per surface. */
  let hidden = false;
  /** Map was pressed on a narrow rail: it stays open for this visit. */
  let opened = false;
  const closed = (): boolean => hidden || (plan.startsClosed && !opened);
  /** A wall with nothing on it yet has nothing to find: no map, no Map button (the wall says "+ Screen"). */
  let empty = false;
  let geometry: MapGeometry | null = null;
  let drawnBoards: string | null = null;
  let drawnDrawings: unknown = null;

  const paintShown = (): void => {
    root.hidden = !plan.available || empty;
    root.dataset.hidden = closed() ? 'true' : 'false';
    map.hidden = closed();
    hide.hidden = closed();
    show.el.hidden = !closed();
  };
  const setHidden = (next: boolean): void => {
    hidden = next;
    opened = !next;
    paintShown();
    void host.storage.set(storageKey, next);
    if (!next) {
      drawnBoards = null;
      paint();
      map.focus({ preventScroll: true });
    } else show.el.focus({ preventScroll: true });
  };

  /** The blocks only when the boards changed (their boxes as a string is cheap next to 580 elements); the view frame always. */
  const paint = (): void => {
    const next = planNow();
    if (next.available !== plan.available || next.startsClosed !== plan.startsClosed || next.w !== plan.w) {
      plan = next;
      drawnBoards = null;
      sizeMap();
      paintShown();
    }
    if (!plan.available) return;
    // Checked from the placement (cheap), so a hidden map costs nothing per camera frame.
    const placed = arrange.arrangement()?.placement;
    const nothing = placed === undefined || placed.boards.length + placed.notes.length === 0;
    if (nothing !== empty) {
      empty = nothing;
      paintShown();
    }
    if (closed() || empty) return;
    const picture = arrange.map();
    const bounds = unionRect([...picture.boards, ...picture.notes, ...picture.drawings]);
    geometry = mapGeometry(bounds ?? picture.view, bounds ?? picture.view, plan);
    const key = JSON.stringify([picture.boards, picture.notes.length, picture.notes[0], plan.w]);
    // The same list until a drawing changes (drawing-layer.ts keeps it).
    if (key !== drawnBoards || picture.drawings !== drawnDrawings) {
      drawnBoards = key;
      drawnDrawings = picture.drawings;
      const place = (rect: Rect, kind: 'board' | 'note' | 'drawing'): HTMLElement => {
        const shown = toMap(geometry as MapGeometry, rect);
        const el = h('div', { class: 'dc-minimap-block', 'data-kind': kind });
        el.style.transform = `translate(${shown.x}px, ${shown.y}px)`;
        el.style.width = `${Math.max(1, shown.w)}px`;
        el.style.height = `${Math.max(1, shown.h)}px`;
        return el;
      };
      blocks.replaceChildren(...picture.notes.map((note) => place(note, 'note')), ...picture.boards.map((board) => place(board, 'board')), ...picture.drawings.slice(0, DRAWINGS_SHOWN_MAX).map((drawing) => place(drawing, 'drawing')));
    }
    const view = toMap(geometry, picture.view);
    // Kept inside the map so a view far from every board still shows which way it is.
    const left = Math.min(Math.max(view.x, 0), plan.w - 4);
    const top = Math.min(Math.max(view.y, 0), plan.h - 4);
    const right = Math.max(Math.min(view.x + view.w, plan.w), left + 4);
    const bottom = Math.max(Math.min(view.y + view.h, plan.h), top + 4);
    frame.style.transform = `translate(${left}px, ${top}px)`;
    frame.style.width = `${right - left}px`;
    frame.style.height = `${bottom - top}px`;
    // Where the view sits across the map, for a screen reader (the slider's value).
    const across = Math.round((((left + right) / 2) / plan.w) * 100);
    map.setAttribute('aria-valuenow', String(across));
    map.setAttribute('aria-valuetext', `View ${across} percent across`);
  };

  let frameId = 0;
  const queue = (): void => {
    if (frameId === 0) frameId = requestAnimationFrame(() => {
      frameId = 0;
      paint();
    });
  };
  const off = arrange.onChange(queue);

  // ---- input: a press anywhere centres the view there; a press on the frame drags it from where it was held.
  let held: { id: number; grab: { x: number; y: number } } | null = null;
  const mapPoint = (event: PointerEvent): { x: number; y: number } => {
    const rect = map.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const centreAt = (point: { x: number; y: number }): void => {
    if (geometry === null) return;
    arrange.centreOn(fromMap(geometry, point));
    // The frame follows at once, not a frame later: dragging it feels attached.
    paint();
  };
  map.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || geometry === null) return;
    event.preventDefault();
    event.stopPropagation();
    const point = mapPoint(event);
    const view = frame.getBoundingClientRect();
    const mapBox = map.getBoundingClientRect();
    const centre = { x: view.left - mapBox.left + view.width / 2, y: view.top - mapBox.top + view.height / 2 };
    const onFrame = event.target === frame;
    held = { id: event.pointerId, grab: onFrame ? { x: point.x - centre.x, y: point.y - centre.y } : { x: 0, y: 0 } };
    map.setPointerCapture(event.pointerId);
    map.dataset.dragging = 'true';
    if (!onFrame) centreAt(point);
  });
  map.addEventListener('pointermove', (event) => {
    if (held === null || held.id !== event.pointerId) return;
    const point = mapPoint(event);
    centreAt({ x: point.x - held.grab.x, y: point.y - held.grab.y });
  });
  const release = (event: PointerEvent): void => {
    if (held === null || held.id !== event.pointerId) return;
    held = null;
    delete map.dataset.dragging;
  };
  map.addEventListener('pointerup', release);
  map.addEventListener('pointercancel', release);
  map.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (move === undefined || geometry === null) return;
    event.preventDefault();
    event.stopPropagation();
    const view = frame.getBoundingClientRect();
    const mapBox = map.getBoundingClientRect();
    centreAt({ x: view.left - mapBox.left + view.width / 2 + move[0], y: view.top - mapBox.top + view.height / 2 + move[1] });
  });

  // The rail's width decides its size, or (a phone) whether it shows at all: a resize of the rail paints.
  if (surface === 'panel') window.addEventListener('resize', queue);
  // A drawer docking or going changes the wall's height and not its width.
  const docking = surface === 'panel' && typeof ResizeObserver === 'function' ? new ResizeObserver(queue) : null;
  docking?.observe(hostEl);

  paintShown();
  paint();
  let disposed = false;
  void host.storage.get(storageKey).then((value) => {
    if (disposed || value !== true) return;
    hidden = true;
    paintShown();
  });

  return {
    dispose: () => {
      disposed = true;
      off();
      window.removeEventListener('resize', queue);
      docking?.disconnect();
      if (frameId !== 0) cancelAnimationFrame(frameId);
      root.remove();
    },
  };
};
