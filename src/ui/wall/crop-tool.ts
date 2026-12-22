// Crop on a picture or video (WP-C5b UI, AD-H6): a focus dot over the part and a small bar with the shape, Apply and Cancel. Host DOM
// only, over the frame: the dot sits in the board's overlay layer (in frame px, so it follows the camera and the frame's scroll, like
// the resize handles) and the bar floats in the wall's overlay. The tool keeps the focus point and the shape and tells the feature
// when either changes (a preview) and when the user applies or cancels; the feature owns the preview and the one `media` write.
// The dot is a slider: arrows move it 1% (Shift 10%, Alt 0.1%), Enter applies, Esc cancels. A drag is never the only way.

import { h, nextId } from '../components/dom.ts';
import { btn } from '../components/kit.ts';
import { clampPercent, CROP_SHAPES, focusFromPoint, focusKeyStep, MEDIA_COPY, type Crop } from '../model/media-model.ts';
import type { Board } from './wall-types.ts';

export type CropToolOptions = {
  /** Where the floating bar lives (the wall's overlay, surface px). */
  overlay: HTMLElement;
  onChange: (crop: Crop) => void;
  onApply: () => void;
  onCancel: () => void;
};

export type CropTool = {
  /** Open on `rect` (frame px, document coordinates) of `board`, with the focus the part has now. */
  open: (board: Board, rect: { x: number; y: number; w: number; h: number }, focus: { x: number; y: number }) => void;
  /** Move with the part (the camera or the frame's scroll changed): the box in frame px, and the bar's anchor in surface px. */
  follow: (rect: { x: number; y: number; w: number; h: number }, surface: { x: number; y: number; w: number; h: number }) => void;
  isOpen: () => boolean;
  /** The shape and focus as the tool holds them. */
  crop: () => Crop;
  /** Apply is off (nothing to write) or on, with the words for why. */
  setApply: (state: { disabled: boolean; busy: boolean; reason: string | null }) => void;
  setNote: (text: string | null) => void;
  focus: () => void;
  close: () => void;
  dispose: () => void;
};

export const createCropTool = (options: CropToolOptions): CropTool => {
  const dot = h('button', {
    type: 'button',
    class: 'dc-crop-dot',
    role: 'slider',
    'aria-label': MEDIA_COPY.cropPoint,
    'aria-describedby': nextId('dc-crop-help'),
  });
  const grid = h('span', { class: 'dc-crop-grid', 'aria-hidden': 'true' });
  const box = h('div', { class: 'dc-crop', hidden: true }, grid, dot);

  const shapeId = nextId('dc-crop-shape');
  const shape = h('select', { class: 'oc-sdk oc-sdk-input dc-crop-shape', id: shapeId }, ...CROP_SHAPES.map((one) => h('option', { value: one.id }, one.label)));
  const helpId = dot.getAttribute('aria-describedby') ?? nextId('dc-crop-help');
  const help = h('p', { class: 'dc-crop-help', id: helpId }, MEDIA_COPY.cropHelp);
  const note = h('p', { class: 'dc-crop-note', role: 'status', hidden: true });
  const apply = btn({ label: MEDIA_COPY.cropApply, variant: 'default', size: 'sm', onClick: () => options.onApply() });
  const cancel = btn({ label: MEDIA_COPY.cropCancel, variant: 'outline', size: 'sm', onClick: () => options.onCancel() });
  const bar = h(
    'div',
    { class: 'dc-crop-bar', role: 'group', 'aria-label': MEDIA_COPY.cropTitle, hidden: true },
    h('label', { class: 'dc-crop-label', for: shapeId }, MEDIA_COPY.cropShape),
    shape,
    h('div', { class: 'dc-crop-buttons' }, cancel.el, apply.el),
    help,
    note,
  );
  options.overlay.append(bar);

  let state = { x: 50, y: 50, aspect: null as number | null };
  let open = false;
  let drag: { id: number } | null = null;

  const paintDot = (): void => {
    dot.style.left = `${state.x}%`;
    dot.style.top = `${state.y}%`;
    dot.setAttribute('aria-valuemin', '0');
    dot.setAttribute('aria-valuemax', '100');
    dot.setAttribute('aria-valuenow', String(Math.round(state.x)));
    dot.setAttribute('aria-valuetext', `${Math.round(state.x)}% across, ${Math.round(state.y)}% down`);
  };
  const changed = (): void => {
    paintDot();
    options.onChange({ x: state.x, y: state.y, aspect: state.aspect });
  };

  const stop = (event: Event): void => event.stopPropagation();
  box.addEventListener('pointerdown', (event) => {
    stop(event);
    if (event.button !== 0 || drag !== null) return;
    // A press anywhere on the part puts the focus there and starts the drag.
    event.preventDefault();
    const at = box.getBoundingClientRect();
    state = { ...state, ...focusFromPoint({ x: event.clientX - at.left, y: event.clientY - at.top }, { w: at.width, h: at.height }) };
    drag = { id: event.pointerId };
    box.setPointerCapture(event.pointerId);
    dot.focus({ preventScroll: true });
    changed();
  });
  box.addEventListener('pointermove', (event) => {
    stop(event);
    if (drag === null || event.pointerId !== drag.id) return;
    const at = box.getBoundingClientRect();
    state = { ...state, ...focusFromPoint({ x: event.clientX - at.left, y: event.clientY - at.top }, { w: at.width, h: at.height }) };
    changed();
  });
  const release = (event: PointerEvent): void => {
    stop(event);
    if (drag === null || event.pointerId !== drag.id) return;
    if (box.hasPointerCapture(event.pointerId)) box.releasePointerCapture(event.pointerId);
    drag = null;
  };
  box.addEventListener('pointerup', release);
  box.addEventListener('pointercancel', release);
  for (const type of ['click', 'dblclick', 'contextmenu'] as const) box.addEventListener(type, stop);

  const onKey = (event: KeyboardEvent): void => {
    if (!open) return;
    const inside = event.target instanceof Node && (box.contains(event.target) || bar.contains(event.target));
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      options.onCancel();
      return;
    }
    if (!inside) return;
    if (event.key === 'Enter' && event.target === dot) {
      event.preventDefault();
      event.stopPropagation();
      options.onApply();
      return;
    }
    if (event.target !== dot) return;
    const step = focusKeyStep(event.key, event.shiftKey, event.altKey);
    if (step === null) return;
    event.preventDefault();
    event.stopPropagation();
    state = { ...state, x: clampPercent(state.x + step.dx), y: clampPercent(state.y + step.dy) };
    changed();
  };
  document.addEventListener('keydown', onKey, true);

  shape.addEventListener('change', () => {
    state = { ...state, aspect: CROP_SHAPES.find((one) => one.id === shape.value)?.aspect ?? null };
    changed();
  });

  return {
    open: (board, rect, focus) => {
      const layer = board.selected.parentElement;
      if (layer === null) return;
      if (box.parentElement !== layer) layer.append(box);
      state = { x: focus.x, y: focus.y, aspect: null };
      shape.value = CROP_SHAPES[0]?.id ?? 'keep';
      open = true;
      box.style.left = `${rect.x - board.scroll.x}px`;
      box.style.top = `${rect.y - board.scroll.y}px`;
      box.style.width = `${rect.w}px`;
      box.style.height = `${rect.h}px`;
      box.hidden = false;
      bar.hidden = false;
      paintDot();
    },
    follow: (rect, surface) => {
      const layer = box.parentElement;
      if (layer === null || !open) return;
      box.style.left = `${rect.x}px`;
      box.style.top = `${rect.y}px`;
      box.style.width = `${rect.w}px`;
      box.style.height = `${rect.h}px`;
      const room = options.overlay.clientWidth || 320;
      const width = bar.offsetWidth || 260;
      bar.style.left = `${Math.max(8, Math.min(room - width - 8, surface.x))}px`;
      bar.style.top = `${surface.y + surface.h + 8}px`;
    },
    isOpen: () => open,
    crop: () => ({ x: state.x, y: state.y, aspect: state.aspect }),
    setApply: ({ disabled, busy, reason }) => apply.set({ disabled, loading: busy, title: reason ?? MEDIA_COPY.cropApply }),
    setNote: (text) => {
      note.hidden = text === null;
      note.textContent = text ?? '';
    },
    focus: () => dot.focus({ preventScroll: true }),
    close: () => {
      open = false;
      drag = null;
      box.hidden = true;
      bar.hidden = true;
      note.hidden = true;
    },
    dispose: () => {
      document.removeEventListener('keydown', onKey, true);
      box.remove();
      bar.remove();
    },
  };
};
