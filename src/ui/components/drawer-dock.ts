// The rail's docked drawer (documentation/specs/rail-parity-and-canvas-tools.md, Part R row 16): Properties, Layers, Comments,
// Versions, References and Tweaks sit under the wall at half height, and the wall stays live above. A bar on the drawer's top
// edge drags it taller (arrow keys too), and one button takes it to full height and back. The height the user chose is kept
// while this view lives. At full height the drawer covers the wall, which keeps its size underneath and takes no focus.
// A part-height drawer never takes the room the column above needs for its rows, floating buttons and message box, and a
// change of room (a tablet's keyboard) never covers a field the user is typing in, a design's own included.

import { DRAWER_MIN_PX, DRAWER_WALL_MIN_PX, drawerHeight, type DrawerShare } from '../model/surface-model.ts';
import { h } from './dom.ts';
import { btn, iconBtn, type SheetHandle } from './kit.ts';

/** What the user sized the drawer to, kept between drawers; null is not yet. */
export type DrawerSize = { wanted: DrawerShare };

const KEY_STEP = 32;

const px = (value: string): number => Number.parseFloat(value) || 0;

/** A card, a composer or Find open over the view: like a field in use, a drawer never covers it. */
const OVER_THE_VIEW = '.dc-pop:not([hidden]), .dc-checkcard:not([hidden]), .dc-find:not([hidden])';

/**
 * The least height a column takes with nothing in it cut off or on top of anything else: each row at its own height, and
 * the row that stretches at its CSS minimum (which is where a surface's floating buttons are counted).
 */
const columnNeed = (column: Element, stretch: Element | null): number => {
  const box = getComputedStyle(column);
  let need = px(box.paddingTop) + px(box.paddingBottom);
  for (const child of column.children) {
    const style = getComputedStyle(child);
    if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue;
    const own = child === stretch || px(style.flexGrow) > 0 ? px(style.minHeight) : child.scrollHeight + px(style.borderTopWidth) + px(style.borderBottomWidth);
    need += own + px(style.marginTop) + px(style.marginBottom);
  }
  return Math.ceil(need);
};

export const mountDrawerDock = (input: {
  sheet: SheetHandle;
  /** The view's main column: the wall and the drawer share it. */
  main: HTMLElement;
  wallCol: HTMLElement;
  dock: HTMLElement;
  size: DrawerSize;
  onResize?: () => void;
  /** Where the column's rows are, when they are not the wall column's own children. */
  rows?: { column: Element; stretch: Element };
}): (() => void) => {
  const { main, dock, wallCol, size } = input;
  const column = input.rows?.column ?? wallCol;
  const stretch = input.rows?.stretch ?? null;
  const grip = h('div', { class: 'dc-drawer-grip', role: 'separator', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': 'Drawer height', title: 'Drag to make the drawer taller or shorter. Arrow keys work too.' }, h('span', { class: 'dc-drawer-grip-line', 'aria-hidden': 'true' }));
  const toggle = iconBtn({ icon: 'chevron', label: 'Full height', size: 'sm', onClick: () => set(isFull() ? 0.5 : 'full') });
  toggle.classList.add('dc-drawer-toggle');
  // At full height the drawer covers the view's own Ask button, so the bar has one: it drops to half height first.
  const view = main.closest('.dc-design, .dc-wb-frame, .dc-syspg') ?? main;
  const ownAsk = '.dc-ask-launch, .dc-wb-ask, .dc-syspg-askbtn';
  const ask = btn({
    label: 'Ask',
    variant: 'ghost',
    size: 'xs',
    icon: 'sparkle',
    onClick: () => {
      set(0.5);
      if (view.querySelector('.dc-ask:not([hidden]):not([data-dc-ghost])') === null) view.querySelector<HTMLElement>(ownAsk)?.click();
    },
  }).el;
  ask.setAttribute('aria-label', 'Ask the agent');
  const bar = h('div', { class: 'dc-drawer-bar' }, grip, ask, toggle);
  input.sheet.el.querySelector('.dc-sheet-panel')?.prepend(bar);

  const isFull = (): boolean => main.dataset.drawer === 'full';
  let last = '';
  /** The last height given and the room it was given in, and the same from before a keyboard came up under a design's field. */
  type Given = { room: number; height: number };
  let given: Given | null = null;
  let before: Given | null = null;

  /** The text field above the drawer that has the keyboard, if one does: the wall column's own, never the drawer's. A
   * design's frame counts: the field in use may be inside it, where this document cannot look. */
  const fieldInUse = (): HTMLElement | null => {
    const at = document.activeElement;
    return at instanceof HTMLElement && wallCol.contains(at) && (at.matches('input, textarea') || at.isContentEditable || at instanceof HTMLIFrameElement) ? at : null;
  };

  /**
   * `why`: the user sized it ('asked': a drag, a key, the button) or brought it up ('shown': opened, or tabbed into), the
   * panel's room changed, or the rows above did (the message box opened, a selection brought its tools). Unless sized by
   * hand, a field in use is never covered; nor, by a part-height drawer going full, is what the user brought up above it.
   */
  const apply = (why: 'asked' | 'shown' | 'room' | 'rows' = 'room'): void => {
    const asked = why === 'asked';
    const room = main.clientHeight;
    if (room === 0) return;
    const field = asked ? null : fieldInUse();
    const wasFull = isFull();
    // The stretching row's minimum is set for a docked drawer (rail.css), so it is marked before it is read.
    main.dataset.drawer ??= 'part';
    // Measured with the floating buttons' strip in place, even if the last pass took it away.
    main.removeAttribute('data-tight');
    const need = columnNeed(column, stretch);
    const inUse = field !== null || (!asked && wallCol.querySelector(OVER_THE_VIEW) !== null);
    const beside = wallCol.querySelector('.dc-ask:not([hidden]):not([data-dc-ghost])') !== null;
    const held = inUse || (!wasFull && (why === 'rows' || (why === 'room' && beside)));
    let height = drawerHeight({ share: size.wanted, room, need, held, beside });
    // This document cannot see where in a design its field is: the wall keeps the height it had, and the drawer gives up
    // whatever the keyboard takes (all of itself if need be) until the room is back.
    before = field instanceof HTMLIFrameElement ? (before ?? given) : null;
    if (before !== null && room < before.room) height = Math.max(0, Math.min(height, before.height - (before.room - room)));
    else before = null;
    const full = height >= room;
    main.toggleAttribute('data-typing', held);
    // Too short even with no drawer: the floating buttons give their strip to what is being used.
    main.toggleAttribute('data-tight', held && need > room);
    main.dataset.drawer = full ? 'full' : 'part';
    dock.style.height = full ? '' : `${height}px`;
    wallCol.inert = full;
    if (field !== null && !(field instanceof HTMLIFrameElement)) {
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
    // No half to go back to: what is above and a drawer do not both fit.
    toggle.disabled = full && room - Math.max(need, DRAWER_WALL_MIN_PX) < DRAWER_MIN_PX;
    if (toggle.disabled) toggle.title = 'The panel is too short for half height';
    ask.hidden = !full || toggle.disabled || view.querySelector(ownAsk) === null;
    given = { room, height };
    const next = `${room}:${height}`;
    if (next !== last) {
      last = next;
      input.onResize?.();
    }
  };
  const set = (wanted: DrawerShare): void => {
    size.wanted = wanted;
    apply('asked');
  };
  const share = (height: number): DrawerShare => Math.max(0, height) / Math.max(1, main.clientHeight);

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
    if (drag?.id === event.pointerId) set(share(main.getBoundingClientRect().bottom - event.clientY + drag.below));
  });
  const release = (): void => void (drag = null);
  grip.addEventListener('pointerup', release);
  grip.addEventListener('lostpointercapture', release);
  grip.addEventListener('keydown', (event) => {
    const now = Number(grip.getAttribute('aria-valuenow'));
    const next = event.key === 'ArrowUp' ? share(now + KEY_STEP) : event.key === 'ArrowDown' ? share(now - KEY_STEP) : event.key === 'Home' ? share(1) : event.key === 'End' ? ('full' as const) : null;
    if (next === null) return;
    event.preventDefault();
    set(next);
  });

  const observer = new ResizeObserver(() => apply());
  observer.observe(main);
  // The rows above change on their own (the message box opens or grows): a frame later, the drawer makes room.
  let frame = 0;
  const rowsChanged = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => apply('rows'));
  });
  for (const child of column.children) rowsChanged.observe(child);
  // Tabbed into while it is squeezed under a field: it takes its place again, so focus is never out of sight. A tap
  // is left alone, or the button under the finger would move.
  const entered = (event: FocusEvent): void => {
    if (event.target instanceof Element && event.target.matches(':focus-visible')) apply('shown');
  };
  dock.addEventListener('focusin', entered);
  apply('shown');

  return () => {
    observer.disconnect();
    rowsChanged.disconnect();
    cancelAnimationFrame(frame);
    dock.removeEventListener('focusin', entered);
    delete main.dataset.drawer;
    delete main.dataset.typing;
    delete main.dataset.tight;
    dock.style.height = '';
    wallCol.inert = false;
  };
};
