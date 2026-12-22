// The selection toolbar of the free canvas (documentation/features/free-canvas.md): over the boards the user selected on the
// full-screen page, it says how many there are and offers Align (and spread out), Group or Ungroup, Lock or Unlock and Tidy
// up. It sits above the selection, or below it when there is no room, and never over it (`toolbarSpot`). Every button that
// cannot act right now stays visible, off, with its reason as its title. The keys do the same (Ctrl or ⌘+G, Ctrl or ⌘+Shift+L).

import { h } from '../components/dom.ts';
import { btn, openMenu, type MenuEntry } from '../components/kit.ts';
import { scrollRow } from '../components/scroll-row.ts';
import { boardCount, toolbarSpot, type AlignHow } from '../model/arrange-model.ts';
import { yieldCorner } from './corner-yield.ts';
import type { ArrangeAction, ArrangeSeam } from './arrange-controller.ts';

const ALIGN_ENTRIES: readonly { id: string; label: string; action: ArrangeAction }[] = [
  { id: 'left', label: 'Align left edges', action: { type: 'align', how: 'left' } },
  { id: 'centre', label: 'Align centres', action: { type: 'align', how: 'centre' } },
  { id: 'right', label: 'Align right edges', action: { type: 'align', how: 'right' } },
  { id: 'top', label: 'Align top edges', action: { type: 'align', how: 'top' } },
  { id: 'middle', label: 'Align middles', action: { type: 'align', how: 'middle' } },
  { id: 'bottom', label: 'Align bottom edges', action: { type: 'align', how: 'bottom' } },
  { id: 'horizontal', label: 'Spread out across', action: { type: 'distribute', axis: 'horizontal' } },
  { id: 'vertical', label: 'Spread out down', action: { type: 'distribute', axis: 'vertical' } },
];

export type ArrangeToolbar = { dispose: () => void };

/**
 * A button another feature adds to this bar (Move to wall, from the walls feature). The bar is mounted on `host` (the wall's
 * overlay); a feature adds its button to the same host, in any order, and the bar draws it with the rest and asks it for its
 * words and whether it can act at every repaint. Every button that cannot act stays, off, with its reason as its title.
 */
export type ToolbarExtra = {
  id: string;
  label: string;
  /** What the button does, when it can act. */
  title: () => string;
  /** Why it cannot act right now, or null. */
  offReason: () => string | null;
  press: (anchor: HTMLElement) => void;
};

type ExtraBook = { list: ToolbarExtra[]; changed: Set<() => void> };
const extraBooks = new WeakMap<HTMLElement, ExtraBook>();
const bookOf = (host: HTMLElement): ExtraBook => {
  let book = extraBooks.get(host);
  if (book === undefined) {
    book = { list: [], changed: new Set() };
    extraBooks.set(host, book);
  }
  return book;
};

/** Add a button to the bar on `host`. Returns the function that takes it off again. */
export const addToolbarExtra = (host: HTMLElement, extra: ToolbarExtra): (() => void) => {
  const book = bookOf(host);
  book.list.push(extra);
  for (const listener of book.changed) listener();
  return () => {
    book.list = book.list.filter((one) => one !== extra);
    for (const listener of book.changed) listener();
  };
};

export const mountArrangeToolbar = (host: HTMLElement, arrange: ArrangeSeam, surfaceSize: () => { width: number; height: number }): ArrangeToolbar => {
  const count = h('span', { class: 'dc-arrange-count', 'aria-live': 'polite' });
  const align = btn({
    label: 'Align',
    variant: 'ghost',
    size: 'xs',
    chevron: true,
    onClick: () => {
      const items: MenuEntry[] = ALIGN_ENTRIES.map((entry) => {
        const off = arrange.offReason(entry.action);
        return { id: entry.id, label: entry.label, ...(off !== null ? { disabled: true, reason: off } : {}) };
      });
      // The six lines first, then the two spreads.
      items.splice(6, 0, { separator: true });
      openMenu(align.el, items, (id) => {
        const entry = ALIGN_ENTRIES.find((one) => one.id === id);
        if (entry !== undefined) arrange.act(entry.action);
      });
    },
  });
  const group = btn({ label: 'Group', variant: 'ghost', size: 'xs', onClick: () => arrange.act({ type: groupWants() }) });
  const lock = btn({ label: 'Lock', variant: 'ghost', size: 'xs', icon: 'lock', onClick: () => arrange.act({ type: 'lock' }) });
  const tidy = btn({ label: 'Tidy up', variant: 'ghost', size: 'xs', onClick: () => arrange.act({ type: 'tidy' }) });
  const row = scrollRow(count, align.el, group.el, lock.el, tidy.el);
  const bar = h('div', { class: 'dc-arrange-bar', role: 'toolbar', 'aria-label': 'Selected boards', hidden: true }, row.el);
  host.append(bar);
  const book = bookOf(host);
  const extraButtons = new Map<string, ReturnType<typeof btn>>();
  // The bar floats inside the wall: a press on it is the bar's, never a pan, a comment or a double-click edit of the wall's.
  for (const type of ['pointerdown', 'dblclick', 'wheel'] as const) bar.addEventListener(type, (event) => event.stopPropagation());

  /** Group while the selection is not one whole group; Ungroup when it is (or holds one and nothing can be grouped). */
  const groupWants = (): 'group' | 'ungroup' => (arrange.offReason({ type: 'ungroup' }) === null && arrange.offReason({ type: 'group' }) !== null ? 'ungroup' : 'group');

  /** An off button keeps its place and says why in its title; the keyboard reaches it and it does nothing. */
  const state = (handle: ReturnType<typeof btn>, label: string, off: string | null, title: string): void => {
    handle.set({ label, disabled: off !== null, title: off ?? title });
  };

  let frame = 0;
  const paint = (): void => {
    frame = 0;
    const selection = arrange.selection();
    const rect = arrange.selectionBox();
    if (selection.length === 0 || rect === null) {
      bar.hidden = true;
      yieldCorner(bar);
      return;
    }
    bar.hidden = false;
    count.textContent = boardCount(selection.length);
    const alignOff = arrange.offReason({ type: 'align', how: 'left' as AlignHow });
    state(align, 'Align', alignOff, 'Line up or spread out the selected boards');
    const wants = groupWants();
    state(group, wants === 'group' ? 'Group' : 'Ungroup', arrange.offReason({ type: wants }), wants === 'group' ? 'Group these boards (Ctrl or ⌘+G)' : 'Ungroup these boards (Ctrl or ⌘+Shift+G)');
    const locked = arrange.selectionLocked();
    state(lock, locked ? 'Unlock' : 'Lock', arrange.offReason({ type: 'lock' }), `${locked ? 'Unlock' : 'Lock'} these boards (Ctrl or ⌘+Shift+L)`);
    state(tidy, 'Tidy up', arrange.offReason({ type: 'tidy' }), 'Put these boards back where the agent placed them');
    // Buttons other features added (Move to wall): drawn after Tidy up, in the order they were added.
    const wanted = new Set(book.list.map((extra) => extra.id));
    for (const [id, handle] of extraButtons) {
      if (wanted.has(id)) continue;
      handle.el.remove();
      extraButtons.delete(id);
    }
    for (const extra of book.list) {
      let handle = extraButtons.get(extra.id);
      if (handle === undefined) {
        const made = btn({ label: extra.label, variant: 'ghost', size: 'xs', chevron: true, onClick: () => extra.press(made.el) });
        extraButtons.set(extra.id, made);
        row.row.append(made.el);
        handle = made;
      }
      state(handle, extra.label, extra.offReason(), extra.title());
    }
    const size = surfaceSize();
    const spot = toolbarSpot(rect, { w: bar.offsetWidth, h: bar.offsetHeight }, { w: size.width, h: size.height });
    bar.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
    bar.dataset.side = spot.side;
    row.mark();
    yieldCorner(bar);
  };
  // A camera move or a drag repaints many times a frame: once per frame is enough.
  const queue = (): void => {
    if (frame === 0) frame = requestAnimationFrame(paint);
  };
  const off = arrange.onChange(queue);
  book.changed.add(queue);
  paint();

  return {
    dispose: () => {
      off();
      book.changed.delete(queue);
      if (frame !== 0) cancelAnimationFrame(frame);
      bar.remove();
    },
  };
};
