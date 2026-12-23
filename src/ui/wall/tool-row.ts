// The bottom row of a design canvas (documentation/specs/rail-parity-and-canvas-tools.md, Part T): the whiteboard's own
// toolbar, formatting row and notices over the wall, given the canvas's tool list. It draws what `feature-draw.ts` tells it.

import { h } from '../components/dom.ts';
import { currentDevice } from '../components/device.ts';
import { initialChromeState } from '../whiteboard/chrome/chrome.ts';
import { mountFormatRow } from '../whiteboard/chrome/format-row.ts';
import { DRAWINGS_WORDS } from '../whiteboard/chrome/notice-model.ts';
import { mountNoticesBand } from '../whiteboard/chrome/notices-band.ts';
import type { ChromeActions, ChromeState } from '../whiteboard/chrome/port.ts';
import { mountToolbar } from '../whiteboard/chrome/toolbar.ts';
import type { ToolSet } from '../whiteboard/chrome/toolbar-model.ts';

/** The rail widths the whiteboard's row folds at. */
const NARROW = 360;
const WIDE = 440;

export type ToolRow = {
  el: HTMLElement;
  update: (patch: Partial<ChromeState>) => void;
  /** Another list of tools (the drawings turned out not to be there). */
  setTools: (set: ToolSet) => void;
  /** Only Ask is left: in Play, and while an old version is on show. */
  setQuiet: (quiet: boolean) => void;
  askButton: () => HTMLElement | null;
  /** Px from the bottom of the wall to the top of the row. */
  height: () => number;
  /** The same with what stands on top of the tools now: their options, and in the rail the notices. */
  fullHeight: () => number;
  dispose: () => void;
};

export const mountToolRow = (options: { surface: 'panel' | 'page'; actions: ChromeActions; popupHost: () => HTMLElement; set: ToolSet; onSize: () => void }): ToolRow => {
  const { actions, popupHost } = options;
  const layout = options.surface === 'page' ? 'page' : 'rail';
  const { coarse } = currentDevice();
  let state: ChromeState = { ...initialChromeState(layout, 'edit'), loading: false };

  const bottom = h('div', { class: 'dc-wb-bottom' });
  const notices = mountNoticesBand(actions, state, coarse, DRAWINGS_WORDS);
  const el = h('div', { class: 'dc-wb-chrome dc-tool-row', 'data-layout': layout }, bottom);
  // The page's notices come in at the top; the rail's sit over its row, where the whiteboard has them.
  if (layout === 'page') el.append(notices.el);

  let set = options.set;
  let format = mountFormatRow(actions, popupHost, state, coarse, set);
  let toolbar = mountToolbar(actions, state, coarse, popupHost, set);
  const place = (): void => bottom.replaceChildren(...(layout === 'page' ? [] : [notices.el]), format.el, toolbar.el);
  place();

  const paint = (): void => {
    el.dataset.width = state.width < NARROW ? 'narrow' : state.width < WIDE ? 'regular' : 'wide';
    format.update(state);
    toolbar.update(state);
    notices.update(state);
  };

  const sizes = new ResizeObserver(() => {
    const width = el.clientWidth;
    if (width > 0 && width !== state.width) {
      state = { ...state, width };
      paint();
    }
    options.onSize();
  });
  sizes.observe(el);
  // The options come and go over the tools without either changing size.
  sizes.observe(bottom);
  sizes.observe(toolbar.el);

  return {
    el,
    update: (patch) => {
      state = { ...state, ...patch };
      paint();
    },
    setTools: (next) => {
      if (next === set) return;
      set = next;
      sizes.unobserve(toolbar.el);
      format.dispose();
      toolbar.dispose();
      format = mountFormatRow(actions, popupHost, state, coarse, set);
      toolbar = mountToolbar(actions, state, coarse, popupHost, set);
      sizes.observe(toolbar.el);
      place();
      paint();
    },
    setQuiet: (quiet) => el.toggleAttribute('data-quiet', quiet),
    askButton: () => toolbar.el.querySelector<HTMLElement>('.dc-wb-ask'),
    height: () => {
      const bar = toolbar.el.getBoundingClientRect();
      return bar.height === 0 ? 0 : Math.max(0, el.getBoundingClientRect().bottom - bar.top);
    },
    fullHeight: () => {
      const all = bottom.getBoundingClientRect();
      return all.height === 0 ? 0 : Math.max(0, el.getBoundingClientRect().bottom - all.top);
    },
    dispose: () => {
      sizes.disconnect();
      format.dispose();
      toolbar.dispose();
      notices.dispose();
      el.remove();
    },
  };
};
