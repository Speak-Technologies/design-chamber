// The rail's docked drawer (documentation/specs/rail-parity-and-canvas-tools.md, Part R row 16): Properties, Layers, Comments,
// Versions, References and Tweaks sit under the wall at half height, and the wall stays live above. A bar on the drawer's top
// edge drags it taller (arrow keys too), and one button takes it to full height and back. The height the user chose is kept
// while this view lives. At full height the drawer covers the wall, which keeps its size underneath and takes no focus.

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
  view: HTMLElement;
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

  const apply = (): void => {
    const room = main.clientHeight;
    if (room === 0) return;
    const height = drawerHeight({ wanted: size.wanted, room, hostHeight: input.view.clientHeight });
    const full = height >= room;
    main.dataset.drawer = full ? 'full' : 'part';
    dock.style.height = full ? '' : `${height}px`;
    wallCol.inert = full;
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
    apply();
  };

  let drag: number | null = null;
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    // The heading under it is what a finger swipes to close: this drag is not that.
    event.stopPropagation();
    drag = event.pointerId;
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', (event) => {
    if (drag === event.pointerId) set(Math.round(main.getBoundingClientRect().bottom - event.clientY));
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

  const observer = new ResizeObserver(apply);
  observer.observe(main);
  apply();

  return () => {
    observer.disconnect();
    delete main.dataset.drawer;
    dock.style.height = '';
    wallCol.inert = false;
  };
};
