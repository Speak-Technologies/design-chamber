// The selection toolbar of the free canvas (documentation/features/free-canvas.md): over the boards the user selected on the
// full-screen page, it says how many there are and offers Align (and spread out), Group or Ungroup, Lock or Unlock and Tidy
// up. It sits above the selection, or below it when there is no room, and never over it (`toolbarSpot`). Every button that
// cannot act right now stays visible, off, with its reason as its title. The keys do the same (Ctrl or ⌘+G, Ctrl or ⌘+Shift+L).

import { h } from '../components/dom.ts';
import { btn, openMenu, type MenuEntry } from '../components/kit.ts';
import { boardCount, toolbarSpot, type AlignHow } from '../model/arrange-model.ts';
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
  const bar = h('div', { class: 'dc-arrange-bar', role: 'toolbar', 'aria-label': 'Selected boards', hidden: true }, count, align.el, group.el, lock.el, tidy.el);
  host.append(bar);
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
    const size = surfaceSize();
    const spot = toolbarSpot(rect, { w: bar.offsetWidth, h: bar.offsetHeight }, { w: size.width, h: size.height });
    bar.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
    bar.dataset.side = spot.side;
  };
  // A camera move or a drag repaints many times a frame: once per frame is enough.
  const queue = (): void => {
    if (frame === 0) frame = requestAnimationFrame(paint);
  };
  const off = arrange.onChange(queue);
  paint();

  return {
    dispose: () => {
      off();
      if (frame !== 0) cancelAnimationFrame(frame);
      bar.remove();
    },
  };
};
