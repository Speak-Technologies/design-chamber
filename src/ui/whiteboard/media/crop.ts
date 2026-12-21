// Crop a picture in place (requirement spec "Pictures and video": crop on double-click; technical AD-4 `image.crop`).
// A double-click on a picture, or Crop in its format row, shows the whole picture with the part that shows lit and
// the rest dimmed. Drag the lit window to move it, or one of its eight handles to move that edge (Shift on a corner
// keeps the shape); arrows move it (Shift: further), Alt with an arrow moves its right or bottom edge. Enter or Apply
// keeps it as one undo step, Escape or Cancel leaves it, Reset shows the whole picture again, and a click away from
// the picture keeps it. The picture keeps its scale on the board: the window is what moves. Nothing is cut from the
// file, so a crop can always be undone or widened again.
//
// The picture's bytes come from the media cache as a held blob URL (never a URL from the board file).

import type { MediaHandle } from '../../../guest/whiteboard/media-cache.ts';
import type { BoardItem, BoardOp } from '../../../shared/board/schema.ts';
import { h } from '../../components/dom.ts';
import type { Box } from '../../model/board/geometry.ts';
import { cropOps, dragCrop, nudgeCrop, pictureExtent, type CropHandle } from '../../model/board/media/crop-plan.ts';
import type { BoardView } from '../render/board-view-types.ts';

export type CropDeps = {
  view: BoardView;
  /** One undo step. */
  commit: (ops: BoardOp[], label: string) => void;
  readOnly: () => boolean;
  say: (text: string, tone: 'info' | 'warning') => void;
  /** The picture's bytes, held until released. */
  hold: (rel: string) => Promise<MediaHandle>;
  coarse: boolean;
};

export type CropController = {
  /** Start cropping a picture (a double-click, or Crop in the format row). */
  open: (id: string) => void;
  /** The picture being cropped, or null. */
  active: () => string | null;
  /** The window being shown now (board units), for the harness. */
  window: () => Box | null;
  /** The camera moved: the frame follows. */
  follow: () => void;
  /** The board changed: a picture that went, or changed under the crop, closes it. */
  sync: () => void;
  dispose: () => void;
};

const HANDLES: readonly Exclude<CropHandle, 'move'>[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_NAMES: Readonly<Record<Exclude<CropHandle, 'move'>, string>> = { nw: 'top left', n: 'top', ne: 'top right', e: 'right', se: 'bottom right', s: 'bottom', sw: 'bottom left', w: 'left' };

export const createCropController = (deps: CropDeps): CropController => {
  const { view } = deps;
  const doc = view.element.ownerDocument;
  let disposed = false;
  type Open = { id: string; item: BoardItem; extent: Box; window: Box; handle: MediaHandle | null };
  let open: Open | null = null;
  let drag: { handle: CropHandle; start: Box; from: { x: number; y: number }; pointer: number } | null = null;

  const full = h('img', { class: 'dc-wb-crop-full', alt: '', draggable: 'false' }) as HTMLImageElement;
  const inner = h('img', { class: 'dc-wb-crop-inner', alt: '', draggable: 'false' }) as HTMLImageElement;
  // The lit part: the picture again, clipped to the window; the handles sit on its edge, outside the clip.
  const lit = h('div', { class: 'dc-wb-crop-window', 'data-handle': 'move', title: 'Drag to move what shows' }, h('div', { class: 'dc-wb-crop-clip' }, inner));
  for (const handle of HANDLES) lit.append(h('span', { class: 'dc-wb-crop-handle', 'data-handle': handle, 'aria-hidden': 'true', title: `Drag the ${HANDLE_NAMES[handle]} edge` }));
  const button = (label: string, variant: 'outline' | null, onClick: () => void): HTMLButtonElement => {
    const look = variant === null ? { 'data-variant': 'default', 'data-emphasis': 'primary' } : { 'data-variant': variant };
    const el = h('button', { type: 'button', class: 'oc-sdk oc-sdk-btn', 'data-size': 'sm', ...look }, label) as HTMLButtonElement;
    el.addEventListener('click', onClick);
    return el;
  };
  const reset = button('Reset', 'outline', () => {
    if (open === null) return;
    open.window = { ...open.extent };
    paint();
  });
  const cancel = button('Cancel', 'outline', () => close(false));
  const apply = button('Apply', null, () => close(true));
  const bar = h('div', { class: 'dc-wb-crop-bar', role: 'group', 'aria-label': 'Crop' }, reset, cancel, apply);
  const frame = h('div', {
    class: 'dc-wb-crop',
    role: 'group',
    tabindex: '-1',
    'aria-label': 'Crop picture. Arrows move what shows, Alt with an arrow changes its size, Enter applies, Escape cancels.',
    hidden: true,
  }, full, lit);
  const layer = h('div', { class: 'dc-wb-crop-layer', hidden: true }, frame, bar);
  view.domLayer.append(layer);

  const screenOf = (box: Box): Box => {
    const a = view.toScreen({ x: box.x, y: box.y });
    const b = view.toScreen({ x: box.x + box.w, y: box.y + box.h });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  };

  const paint = (): void => {
    if (open === null) return;
    const ext = screenOf(open.extent);
    const win = screenOf(open.window);
    frame.style.left = `${ext.x}px`;
    frame.style.top = `${ext.y}px`;
    frame.style.width = `${ext.w}px`;
    frame.style.height = `${ext.h}px`;
    lit.style.left = `${win.x - ext.x}px`;
    lit.style.top = `${win.y - ext.y}px`;
    lit.style.width = `${win.w}px`;
    lit.style.height = `${win.h}px`;
    inner.style.left = `${ext.x - win.x}px`;
    inner.style.top = `${ext.y - win.y}px`;
    inner.style.width = `${ext.w}px`;
    inner.style.height = `${ext.h}px`;
    const flip = `scale(${open.item.flipX === true ? -1 : 1}, ${open.item.flipY === true ? -1 : 1})`;
    full.style.transform = flip;
    inner.style.transform = flip;
    // The buttons under the picture, or over it when there is no room below.
    const room = view.element.getBoundingClientRect().height;
    const below = ext.y + ext.h + 8;
    bar.style.left = `${Math.max(8, ext.x + ext.w / 2)}px`;
    bar.style.top = `${below + 40 > room ? Math.max(8, ext.y - 48) : below}px`;
  };

  const close = (keep: boolean, refocus = true): void => {
    if (open === null) return;
    const was = open;
    open = null;
    drag = null;
    layer.hidden = true;
    frame.hidden = true;
    full.removeAttribute('src');
    inner.removeAttribute('src');
    was.handle?.release();
    doc.removeEventListener('pointerdown', onOutside, true);
    const item = view.item(was.id);
    if (keep && item !== undefined && item.type === 'image' && !deps.readOnly()) {
      const ops = cropOps(item, pictureExtent(item), was.window);
      if (ops.length > 0) deps.commit(ops, 'Crop picture');
    }
    // The picture is selected again, as it was before the crop opened.
    if (view.item(was.id) !== undefined) view.setSelection([was.id]);
    if (refocus) view.element.focus({ preventScroll: true });
  };

  /** A press away from the picture keeps the crop, as a click away keeps typed words. */
  const onOutside = (event: PointerEvent): void => {
    const target = event.target as Node | null;
    if (open === null || target === null || layer.contains(target)) return;
    close(true, false);
  };

  const worldAt = (event: PointerEvent): { x: number; y: number } => {
    const rect = view.element.getBoundingClientRect();
    return view.toWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  frame.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    if (open === null || event.button !== 0) return;
    const target = (event.target as HTMLElement).closest('[data-handle]');
    const handle = (target?.getAttribute('data-handle') ?? null) as CropHandle | null;
    if (handle === null) return;
    event.preventDefault();
    drag = { handle, start: { ...open.window }, from: worldAt(event), pointer: event.pointerId };
    frame.dataset.dragging = handle;
    try {
      frame.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer cannot be captured; the drag still works while it stays on the frame.
    }
  });
  frame.addEventListener('pointermove', (event) => {
    if (open === null || drag === null || event.pointerId !== drag.pointer) return;
    const at = worldAt(event);
    open.window = dragCrop(drag.start, open.extent, drag.handle, at.x - drag.from.x, at.y - drag.from.y, event.shiftKey);
    paint();
  });
  const endDrag = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    drag = null;
    delete frame.dataset.dragging;
  };
  frame.addEventListener('pointerup', endDrag);
  frame.addEventListener('pointercancel', endDrag);
  frame.addEventListener('dblclick', (event) => {
    // A double-click inside keeps the crop (as Enter does).
    event.stopPropagation();
    close(true);
  });
  layer.addEventListener('keydown', (event) => {
    if (open === null || event.isComposing) return;
    // The crop's keys are its own: no board shortcut sees them while it is open.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close(false);
      return;
    }
    if (event.key === 'Enter' && event.target === frame) {
      event.preventDefault();
      close(true);
      return;
    }
    const next = event.target === frame ? nudgeCrop(open.window, open.extent, event.key, event.shiftKey, event.altKey) : null;
    if (next !== null) {
      event.preventDefault();
      open.window = next;
      paint();
    }
  });
  bar.addEventListener('pointerdown', (event) => event.stopPropagation());

  return {
    open: (id) => {
      if (disposed) return;
      const item = view.item(id);
      if (item === undefined || item.type !== 'image' || typeof item.src !== 'string') return;
      if (deps.readOnly()) return;
      if (item.lock === true) {
        deps.say('Unlock the picture to crop it.', 'info');
        return;
      }
      if ((view.itemFrame(id)?.rotation ?? 0) !== 0) {
        deps.say('Turn the picture back to straight to crop it.', 'info');
        return;
      }
      close(true, false);
      const extent = pictureExtent(item);
      const box = { x: Number(item.x), y: Number(item.y), w: Number(item.w), h: Number(item.h) };
      const now: Open = { id, item, extent, window: box, handle: null };
      open = now;
      layer.hidden = false;
      frame.hidden = false;
      frame.dataset.touch = String(deps.coarse);
      // The crop's own handles only: the item's selection (and its format row) step aside while it is open.
      view.setSelection([]);
      paint();
      frame.focus({ preventScroll: true });
      doc.addEventListener('pointerdown', onOutside, true);
      void deps.hold(item.src).then(
        (handle) => {
          if (open !== now) {
            handle.release();
            return;
          }
          now.handle = handle;
          full.src = handle.url;
          inner.src = handle.url;
        },
        () => {
          if (open !== now) return;
          close(false);
          deps.say("This picture’s file can’t be read, so it can’t be cropped now.", 'warning');
        },
      );
    },
    active: () => open?.id ?? null,
    window: () => (open === null ? null : { ...open.window }),
    follow: paint,
    sync: () => {
      if (open === null) return;
      const item = view.item(open.id);
      // Gone, or changed by someone else while open (moved, resized, a new file): the crop is left as it was.
      if (item === undefined || item.type !== 'image' || item.src !== open.item.src || item.x !== open.item.x || item.y !== open.item.y || item.w !== open.item.w || item.h !== open.item.h) {
        close(false, false);
        deps.say('The picture changed while you cropped it, so the crop was left.', 'info');
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      close(false, false);
      layer.remove();
    },
  };
};
