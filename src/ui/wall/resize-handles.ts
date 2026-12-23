// The resize handles around the part the Properties panel shows (Phase 4 WP-C5a, "Move and reorder elements": resize by
// handles writes width and height). Host DOM only: eight handles drawn in the board's overlay layer, in frame px like
// the selection ring, so they follow the camera and the frame's scroll. A drag reports frame px to the feature, which
// previews the size and writes ONE edit on release; Esc or a lost pointer puts it back. Alt+Shift+arrows do the same
// from the keyboard (the feature's keys), so dragging is never the only way.

import { h } from '../components/dom.ts';
import { HANDLES, handlesFor, type Handle } from '../model/properties-look-model.ts';
import { boardTakesHandles } from '../model/surface-model.ts';
import type { Board } from './wall-types.ts';

export type ResizeDrag = { handle: Handle; dx: number; dy: number; keepRatio: boolean };

export type ResizeHandlesOptions = {
  /** Frame px per screen px right now (1 / the camera's scale). */
  frameScale: () => number;
  onStart: () => boolean;
  onDrag: (drag: ResizeDrag) => void;
  onEnd: () => void;
  onCancel: () => void;
};

export type ResizeHandles = {
  /**
   * Draw around `rect` (frame px, document coordinates) on `board`; `edges`: the four sides and corners, or only the right and
   * bottom ones (`handlesFor` also drops a middle handle on a side too short for it at this zoom).
   */
  place: (board: Board, rect: { x: number; y: number; w: number; h: number }, edges: 'all' | 'end') => void;
  hide: () => void;
  dragging: () => boolean;
  dispose: () => void;
};

/** A handle's side in screen px: the drawn square, or a finger's target (`--dc-touch`). */
const HANDLE_PX = 9;
const TOUCH_PX = 44;

export const createResizeHandles = (options: ResizeHandlesOptions): ResizeHandles => {
  const box = h('div', { class: 'dc-resize', hidden: true, 'aria-hidden': 'true', title: 'Drag to resize. Alt+Shift+arrows resize with the keyboard.' });
  const handles = new Map<Handle, HTMLElement>();
  for (const handle of HANDLES) {
    const el = h('span', { class: 'dc-resize-handle', 'data-handle': handle });
    handles.set(handle, el);
    box.append(el);
  }
  let drag: { id: number; handle: Handle; x: number; y: number; el: HTMLElement } | null = null;

  const end = (cancel: boolean): void => {
    if (drag === null) return;
    const { el, id } = drag;
    drag = null;
    delete box.dataset.dragging;
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
    if (cancel) options.onCancel();
    else options.onEnd();
  };

  // A press on a handle is the handle's: the wall under it neither pans nor picks.
  const stop = (event: Event): void => event.stopPropagation();
  box.addEventListener('pointerdown', (event) => {
    stop(event);
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('.dc-resize-handle') : null;
    const handle = target?.dataset.handle as Handle | undefined;
    if (!target || handle === undefined || !handles.has(handle) || event.button !== 0 || drag !== null) return;
    if (!options.onStart()) return;
    event.preventDefault();
    target.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, handle, x: event.clientX, y: event.clientY, el: target };
    box.dataset.dragging = handle;
  });
  box.addEventListener('pointermove', (event) => {
    stop(event);
    if (drag === null || event.pointerId !== drag.id) return;
    const scale = options.frameScale();
    options.onDrag({ handle: drag.handle, dx: (event.clientX - drag.x) * scale, dy: (event.clientY - drag.y) * scale, keepRatio: event.shiftKey });
  });
  box.addEventListener('pointerup', (event) => {
    stop(event);
    if (drag !== null && event.pointerId === drag.id) end(false);
  });
  box.addEventListener('pointercancel', (event) => {
    stop(event);
    if (drag !== null && event.pointerId === drag.id) end(true);
  });
  box.addEventListener('lostpointercapture', () => end(true));
  for (const type of ['click', 'dblclick', 'contextmenu'] as const) box.addEventListener(type, stop);
  const onKey = (event: KeyboardEvent): void => {
    if (drag === null || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    end(true);
  };
  document.addEventListener('keydown', onKey, true);

  return {
    place: (board, rect, edges) => {
      const layer = board.selected.parentElement;
      if (layer === null) return;
      if (box.parentElement !== layer) layer.append(box);
      box.style.left = `${rect.x - board.scroll.x}px`;
      box.style.top = `${rect.y - board.scroll.y}px`;
      box.style.width = `${rect.w}px`;
      box.style.height = `${rect.h}px`;
      const scale = 1 / Math.max(0.0001, options.frameScale());
      if (!boardTakesHandles(board.art.rect.w * scale)) {
        box.hidden = true;
        return;
      }
      const coarse = box.closest('[data-dc-pointer="coarse"]') !== null;
      const shown = new Set(handlesFor({ w: rect.w * scale, h: rect.h * scale }, edges, coarse ? TOUCH_PX : HANDLE_PX));
      for (const [handle, el] of handles) el.hidden = !shown.has(handle);
      box.hidden = false;
    },
    hide: () => {
      if (drag !== null) end(true);
      box.hidden = true;
    },
    dragging: () => drag !== null,
    dispose: () => {
      document.removeEventListener('keydown', onKey, true);
      drag = null;
      box.remove();
    },
  };
};
