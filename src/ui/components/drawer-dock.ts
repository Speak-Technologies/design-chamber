// The rail's docked drawer (documentation/specs/rail-parity-and-canvas-tools.md, Part R row 16): Properties, Layers, Comments,
// Versions, References and Tweaks sit under the wall at half height, and the wall stays live above. A bar on the drawer's top
// edge drags it taller (arrow keys too), and one button takes it to full height and back. The height the user chose is kept
// while this view lives. At full height the drawer covers the wall, which keeps its size underneath and takes no focus.
// A change of room (a tablet's keyboard) never does that to a field the user is typing in.

import { drawerHeight } from '../model/surface-model.ts';
import { h } from './dom.ts';
import { iconBtn, type SheetHandle } from './kit.ts';

/** What the user dragged the drawer to, kept between drawers; null is half. */
export type DrawerSize = { wanted: number | 'full' | null };

const KEY_STEP = 32;

export const mountDrawerDock = (input: {
  sheet: SheetHandle;
  /** The view's main column: the wall and the drawer share it. */
  main: HTMLElement;
  wallCol: HTMLElement;
  dock: HTMLElement;
  size: DrawerSize;
  onResize: () => void;
}): (() => void) => {
  const { main, dock, wallCol, size } = input;
  const grip = h('div', { class: 'dc-drawer-grip', role: 'separator', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': 'Drawer height', title: 'Drag to make the drawer taller or shorter. Arrow keys work too.' }, h('span', { class: 'dc-drawer-grip-line', 'aria-hidden': 'true' }));
  const toggle = iconBtn({ icon: 'chevron', label: 'Full height', size: 'sm', onClick: () => set(isFull() ? Math.round(main.clientHeight / 2) : 'full') });
  toggle.classList.add('dc-drawer-toggle');
  const bar = h('div', { class: 'dc-drawer-bar' }, grip, toggle);
  input.sheet.el.querySelector('.dc-sheet-panel')?.prepend(bar);

  const isFull = (): boolean => main.dataset.drawer === 'full';
  let last = '';

  /** The text field above the drawer that has the keyboard, if one does: the wall column's own, never the drawer's. */
  const fieldInUse = (): HTMLElement | null => {
    const at = document.activeElement;
    return at instanceof HTMLElement && wallCol.contains(at) && (at.matches('input, textarea') || at.isContentEditable) ? at : null;
  };

  /** `asked`: the user sized it (a drag, a key, the button). Otherwise the room changed, and a field in use is not covered. */
  const apply = (asked = false): void => {
    const room = main.clientHeight;
    if (room === 0) return;
    const field = asked ? null : fieldInUse();
    let height = drawerHeight({ wanted: size.wanted, room, typing: field !== null });
    const full = height >= room;
    // A drawer with a minimum height of its own gives it up too (rail.css).
    main.toggleAttribute('data-typing', field !== null);
    main.dataset.drawer = full ? 'full' : 'part';
    dock.style.height = full ? '' : `${height}px`;
    wallCol.inert = full;
    if (field !== null) {
      // A short column may still cut the field off, or its Send button: the drawer gives up what they are short of.
      const over = Math.ceil((field.closest('.dc-ask-box, .dc-pop') ?? field).getBoundingClientRect().bottom - wallCol.getBoundingClientRect().bottom);
      if (over > 0) {
        height = Math.max(0, height - over);
        dock.style.height = `${height}px`;
      }
    }
    grip.setAttribute('aria-valuemin', '0');
    grip.setAttribute('aria-valuemax', String(room));
    grip.setAttribute('aria-valuenow', String(height));
    const name = full ? 'Half height' : 'Full height';
    toggle.setAttribute('aria-label', name);
    toggle.title = name;
    toggle.dataset.full = String(full);
    const next = `${room}:${height}`;
    if (next !== last) {
      last = next;
      input.onResize();
    }
  };
  const set = (wanted: DrawerSize['wanted']): void => {
    size.wanted = wanted;
    apply(true);
  };

  // The pointer that holds the bar, and how far below the drawer's top edge it took hold: the edge does not jump to it.
  let drag: { id: number; below: number } | null = null;
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    // The heading under it is what a finger swipes to close: this drag is not that.
    event.stopPropagation();
    drag = { id: event.pointerId, below: dock.getBoundingClientRect().height - (main.getBoundingClientRect().bottom - event.clientY) };
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', (event) => {
    if (drag?.id === event.pointerId) set(Math.round(main.getBoundingClientRect().bottom - event.clientY + drag.below));
  });
  const release = (): void => void (drag = null);
  grip.addEventListener('pointerup', release);
  grip.addEventListener('lostpointercapture', release);
  grip.addEventListener('keydown', (event) => {
    const now = Number(grip.getAttribute('aria-valuenow'));
    const next = event.key === 'ArrowUp' ? now + KEY_STEP : event.key === 'ArrowDown' ? now - KEY_STEP : event.key === 'Home' ? 1 : event.key === 'End' ? ('full' as const) : null;
    if (next === null) return;
    event.preventDefault();
    set(next);
  });

  const observer = new ResizeObserver(() => apply());
  observer.observe(main);
  // Tabbed into while it is squeezed under a field: it takes its place again, so focus is never out of sight. A tap
  // is left alone, or the button under the finger would move.
  const entered = (event: FocusEvent): void => {
    if (event.target instanceof Element && event.target.matches(':focus-visible')) apply();
  };
  dock.addEventListener('focusin', entered);
  apply();

  return () => {
    observer.disconnect();
    dock.removeEventListener('focusin', entered);
    delete main.dataset.drawer;
    delete main.dataset.typing;
    dock.style.height = '';
    wallCol.inert = false;
  };
};
