// The Present bar (Phase 3 AD-10): Previous, "3 / 8", Next, the screen's name with what the bar has to say
// about it, Pins, Comment, the size, ⋯ and Exit. One DOM for both surfaces: on the full-screen page it is one
// line over the bottom of the stage and hides when idle (the view decides when); in the rail it keeps to one
// line at 320 px with the name on a muted line above it, sits under the stage and fades the same way on a
// computer or tablet (on a phone it stays), and under 320 px Pins folds into ⋯. Words come from `model/present-model.ts`; agent-written titles only ever
// reach the page through `textContent`.

import { mountSelect } from '@openchamber/sdk/ui';

import { attachMenu, btn, iconBtn, type MenuEntry } from '../components/kit.ts';
import { h } from '../components/dom.ts';
import { otherSizeAction } from '../model/present-model.ts';

export type PresentBarView = {
  /** "3 / 8"; null on a page design (one stage, no counter, no Previous or Next). */
  counter: string | null;
  canPrevious: boolean;
  canNext: boolean;
  /** The screen's name as shown (it may be cut short; the whole name goes in its tooltip). */
  title: string;
  /** Short muted notes after the name: "(2 screens aren't made at Phone)", "Payment was removed.". */
  notes: string[];
  /** "Version 12" while a saved version is on show (read only). */
  version: string | null;
  /** "2 comments at Phone": the button reads "Show 2 comments at Phone" and switches the stage to that size. */
  otherSize: string | null;
  /** B15-4: what the linked agent is doing to the file on stage, one muted line above the bar. */
  live: string | null;
  pins: { label: string; shown: boolean; folded: boolean; offered: boolean };
  /** The laser pointer is on. */
  laser: boolean;
  /** Comment in the bar (the page); the rail has it in ⋯. */
  comment: { inBar: boolean; offered: boolean; armed: boolean };
  /** The page's size picker; null on the rail (⋯ has it) or with one size. */
  sizes: { value: string; options: Array<{ id: string; label: string }> } | null;
  /** Whether ⋯ has anything in it. */
  more: boolean;
};

export type PresentBarOptions = {
  surface: 'page' | 'rail';
  /** What the arrows and their group are called when the sequence is not screens (a data page's steps). */
  words?: { group: string; previous: string; next: string };
  onPrevious: () => void;
  onNext: () => void;
  onPins: () => void;
  onComment: () => void;
  onLaser: () => void;
  onSize: (id: string) => void;
  onOtherSize: () => void;
  moreEntries: () => readonly MenuEntry[];
  onMore: (id: string) => void;
  onExit: () => void;
};

export type PresentBar = {
  /** The bar with its muted lines above it. */
  el: HTMLElement;
  /** The bar itself (the part that hides on the page). */
  bar: HTMLElement;
  paint: (view: PresentBarView) => void;
  /** The ⋯ button, for a menu opened from the keyboard. */
  focusExit: () => void;
  dispose: () => void;
};

export const createPresentBar = (options: PresentBarOptions): PresentBar => {
  const rail = options.surface === 'rail';
  const previous = iconBtn({ icon: 'chevron-left', label: options.words?.previous ?? 'Previous screen', onClick: options.onPrevious });
  const next = iconBtn({ icon: 'chevron-right', label: options.words?.next ?? 'Next screen', onClick: options.onNext });
  const counter = h('span', { class: 'dc-present-counter' });
  const title = h('span', { class: 'dc-present-name' });
  const notes = h('span', { class: 'dc-present-notes' });
  const version = h('span', { class: 'dc-present-version' });
  // Worded and drawn as an action ("Show 2 comments at Laptop" with the comment icon), not as a note about the screen.
  const otherSize = btn({ label: '', variant: 'ghost', size: 'xs', icon: 'comment', onClick: options.onOtherSize });
  otherSize.el.classList.add('dc-present-other');
  const info = h('div', { class: 'dc-present-info' }, title, version, notes, otherSize.el);
  const live = h('p', { class: 'dc-present-live', hidden: true });

  const pins = btn({ label: 'Pins', variant: 'ghost', size: 'sm', icon: 'pin', pressed: true, title: 'Show or hide comment pins (H)', onClick: options.onPins });
  pins.el.classList.add('dc-present-pins');
  const comment = btn({ label: 'Comment', variant: 'ghost', size: 'sm', icon: 'cursor', pressed: false, title: 'Click what the comment is about', onClick: options.onComment });
  const laser = btn({ label: 'Laser', variant: 'ghost', size: 'sm', pressed: false, title: 'Laser pointer (hold L)', onClick: options.onLaser });
  laser.el.classList.add('dc-present-laser');
  const sizeHost = h('div', { class: 'dc-present-size' });
  const sizes = mountSelect(sizeHost, { label: 'Present at', value: null, options: [], onChange: options.onSize });
  const more = iconBtn({ icon: 'more', label: 'More present options', onClick: () => undefined });
  attachMenu(more, options.moreEntries, options.onMore);
  const exit = rail ? iconBtn({ icon: 'close', label: 'Exit Present (Esc)', onClick: options.onExit }) : btn({ label: 'Exit', variant: 'outline', size: 'sm', icon: 'close', title: 'Exit Present (Esc)', onClick: options.onExit }).el;
  exit.classList.add('dc-present-exit');

  const nav = h('div', { class: 'dc-present-nav', role: 'group', 'aria-label': options.words?.group ?? 'Screens' }, previous, counter, next);
  const tools = h('div', { class: 'dc-present-tools' }, pins.el, comment.el, laser.el, sizeHost, more, exit);
  const bar = h('div', { class: 'dc-present-bar', role: 'toolbar', 'aria-label': 'Present' }, nav, info, tools);
  const el = h('div', { class: 'dc-present-foot', 'data-surface': options.surface }, live, bar);

  return {
    el,
    bar,
    paint: (view) => {
      nav.hidden = view.counter === null;
      counter.textContent = view.counter ?? '';
      previous.disabled = !view.canPrevious;
      next.disabled = !view.canNext;
      title.textContent = view.title;
      title.title = view.title;
      version.hidden = view.version === null;
      version.textContent = view.version ?? '';
      notes.hidden = view.notes.length === 0;
      notes.textContent = view.notes.join(' ');
      otherSize.el.hidden = view.otherSize === null;
      if (view.otherSize !== null) otherSize.set({ label: otherSizeAction(view.otherSize), title: 'Show this screen at that size' });
      live.hidden = view.live === null;
      live.textContent = view.live ?? '';
      pins.el.hidden = view.pins.folded || !view.pins.offered;
      pins.set({ label: view.pins.label, pressed: view.pins.shown });
      comment.el.hidden = !view.comment.inBar || !view.comment.offered;
      comment.set({ pressed: view.comment.armed });
      laser.set({ pressed: view.laser });
      sizeHost.hidden = view.sizes === null;
      if (view.sizes) sizes.update({ value: view.sizes.value, options: view.sizes.options });
      more.hidden = !view.more;
    },
    focusExit: () => exit.focus(),
    dispose: () => {
      sizes.dispose();
      el.remove();
    },
  };
};
