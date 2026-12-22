// The board's chrome (WP-W1-E3): the toolbar, formatting row, page strip, undo and zoom controls, notices band, empty
// hint, loading veil and comment pins, put together over the board. One `update(patch)` from the editor repaints every
// part that changed. The chrome is an overlay: it never changes the board's size or position, which is how a notice
// slides in without moving anything. It reads no file and writes none: every change leaves through `ChromeActions`.

import { h } from '../../components/dom.ts';
import { mountEmptyHint, mountLoadingVeil, type EmptyExtra } from './board-states.ts';
import { mountFormatRow } from './format-row.ts';
import { mountNoticesBand } from './notices-band.ts';
import type { TypedName } from './page-model.ts';
import { mountPageStrip } from './page-strip.ts';
import { mountPinsLayer } from './pins-layer.ts';
import { DEFAULT_PALETTES, type ChromeActions, type ChromeState, type PinHost } from './port.ts';
import { mountToolbar } from './toolbar.ts';
import { mountViewControls } from './view-controls.ts';

export type BoardChromeOptions = {
  actions: ChromeActions;
  initial: ChromeState;
  /** Where pins are drawn: the board view's DOM layer, so they share its coordinates. Null: no pins. */
  pinLayer: HTMLElement | null;
  pinHost: PinHost;
  /** Where popovers mount (the app root, for its theme and spacing variables). Default: the document body. */
  popupHost?: HTMLElement;
  /** A coarse pointer: the empty hint says taps, not keys, and the rail shows one notice at a time. */
  coarse: boolean;
  /** Under the empty board's hint: the template strip. */
  emptyExtra?: EmptyExtra;
};

export type BoardChrome = {
  el: HTMLElement;
  update: (patch: Partial<ChromeState>) => void;
  state: () => ChromeState;
  /** The camera or an item moved: the pins follow. */
  refreshPins: () => void;
  /** The format row's buttons while it shows (the selected item's toolbar, reached by F6). */
  formatControls: () => HTMLElement[];
  /** Put an organising part's element (the Pages button) right after the page strip, or take it out with null. */
  setPagesEl: (el: HTMLElement | null) => void;
  /** The page name being typed in the strip, if any. */
  typedName: () => TypedName | null;
  dispose: () => void;
};

/** The state a fresh board starts with (the editor overrides what it knows). */
export const initialChromeState = (layout: ChromeState['layout'], mode: ChromeState['mode']): ChromeState => ({
  layout,
  mode,
  width: layout === 'page' ? 1400 : 320,
  tool: 'select',
  shape: 'rect',
  connector: 'connector',
  pages: [],
  pageId: null,
  selection: { items: [] },
  palettes: DEFAULT_PALETTES,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  save: { kind: 'saved' },
  notices: [],
  comments: [],
  showPins: true,
  empty: false,
  loading: true,
  thumbnailUrl: null,
  readOnlyReason: null,
});

/** The least room between the toolbar and the zoom group beside it, in px (`--dc-s2`). */
const ZOOM_GAP = 8;

export const mountBoardChrome = (options: BoardChromeOptions): BoardChrome => {
  let state = options.initial;
  const popupHost = (): HTMLElement => options.popupHost ?? document.body;

  const pages = mountPageStrip(options.actions, state);
  const controls = mountViewControls(options.actions, state);
  const notices = mountNoticesBand(options.actions, state, options.coarse);
  const hint = mountEmptyHint(options.actions, options.coarse, state, options.emptyExtra);
  const veil = mountLoadingVeil(state);
  const format = mountFormatRow(options.actions, popupHost, state, options.coarse);
  const toolbar = mountToolbar(options.actions, state, options.coarse, popupHost);
  const pins = options.pinLayer ? mountPinsLayer(options.actions, options.pinHost, state) : null;
  if (pins && options.pinLayer) options.pinLayer.append(pins.el);

  const top = h('div', { class: 'dc-wb-top' }, pages.el, controls.history);
  let pagesExtra: HTMLElement | null = null;
  const middle = h('div', { class: 'dc-wb-middle' }, hint.el);
  const bottom = h('div', { class: 'dc-wb-bottom' }, controls.zoom, format.el, toolbar.el);
  const el = h('div', { class: 'dc-wb-chrome' }, top, middle, bottom, veil.el);

  const parts = [pages, controls, notices, hint, veil, format, toolbar];

  /** Notices sit under the page strip on the page, and above the toolbar on the rail and phone (AD-9). */
  const placeNotices = (): void => {
    const home = state.layout === 'page' ? middle : bottom;
    if (notices.el.parentElement !== home) home.prepend(notices.el);
  };

  const paint = (): void => {
    el.dataset.layout = state.layout;
    el.dataset.mode = state.mode;
    el.dataset.width = state.width < 360 ? 'narrow' : state.width < 440 ? 'regular' : 'wide';
    el.dataset.tool = state.tool;
    el.setAttribute('aria-busy', String(state.loading));
    placeNotices();
    for (const part of parts) part.update(state);
    pins?.update(state);
  };

  /**
   * The page's zoom group sits in the corner beside the centred toolbar. When the board is too narrow for both (the
   * comments are open beside it), it goes on its own row above, as on the rail, instead of covering the toolbar's end.
   */
  const placeZoom = (): void => {
    const besideNeeds = toolbar.el.offsetWidth + 2 * (controls.zoom.offsetWidth + ZOOM_GAP);
    el.dataset.zoom = besideNeeds > bottom.clientWidth ? 'above' : 'beside';
  };

  // The chrome measures the space it has: the rail's width changes without the host telling us.
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => {
      // The board's height, for what is sized by it (a notice's open list keeps to a share of it).
      el.style.setProperty('--dc-wb-board-h', `${Math.round(el.clientHeight)}px`);
      const width = Math.round(el.clientWidth);
      if (width > 0 && width !== state.width) {
        state = { ...state, width };
        paint();
      }
      placeZoom();
    });
    observer.observe(el);
    // The toolbar grows when a selection adds its button.
    observer.observe(toolbar.el);
  }

  paint();

  return {
    el,
    update: (patch) => {
      state = { ...state, ...patch };
      paint();
    },
    state: () => state,
    refreshPins: () => pins?.refresh(),
    formatControls: () => format.controls(),
    setPagesEl: (extra) => {
      pagesExtra?.remove();
      pagesExtra = extra;
      if (extra !== null) pages.el.after(extra);
    },
    typedName: () => pages.typedName(),
    dispose: () => {
      observer?.disconnect();
      for (const part of parts) if ('dispose' in part) part.dispose();
      pins?.dispose();
      pins?.el.remove();
      el.remove();
    },
  };
};
