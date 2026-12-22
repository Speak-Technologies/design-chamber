// The two whole-board states drawn over the canvas: an empty board's start hint with the template strip under it, and
// the loading veil that holds the board's thumbnail until the real board is drawn, then fades away (nothing under
// reduced motion). The hint names templates only while their strip is there.

import { h } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import type { ChromeActions, ChromeState } from './port.ts';
import { effectiveMode } from './toolbar.ts';
import { boardAnchorOf } from './pins-model.ts';

/** The quiet "Loading board…" shows only when loading takes longer than this. */
export const LOADING_TEXT_MS = 1000;
/** How long the veil takes to fade, ms (the CSS uses the same). */
const FADE_MS = 160;

/** The hint's sentence for a device and mode. Pure so the words are tested. */
export const emptyHintText = (coarse: boolean, editing: boolean, templates = false): string => {
  if (!editing) return 'This board is empty.';
  if (templates) return coarse ? 'Pick a template, add a sticky note, or ask the agent.' : 'Pick a template, add a sticky with S, or ask the agent.';
  return coarse ? 'Tap Sticky note, then tap the board. Or ask the agent to fill it.' : 'Press S, then Enter or click, for a sticky note. Or ask the agent to fill the board.';
};

export type EmptyHintHandle = { el: HTMLElement; update: (state: ChromeState) => void };

/** The template strip under the hint: `closed` once the user chose Blank. */
export type EmptyExtra = { el: HTMLElement; closed: () => boolean; onClose: (fn: () => void) => void };

export const mountEmptyHint = (actions: ChromeActions, coarse: boolean, initial: ChromeState, extra?: EmptyExtra): EmptyHintHandle => {
  const text = h('p', { class: 'dc-wb-empty-text' });
  const ask = h('button', { type: 'button', class: 'oc-sdk oc-sdk-btn dc-wb-empty-ask', 'data-variant': 'outline', 'data-size': 'sm' }, icon('sparkle', 14), h('span', null, 'Ask the agent'));
  ask.addEventListener('click', () => actions.askAgent());
  const extraHost = extra === undefined ? null : h('div', { class: 'dc-wb-empty-extra' }, extra.el);
  const el = h('div', { class: 'dc-wb-empty', hidden: true }, text, extraHost, ask);
  let last = initial;
  const update = (state: ChromeState): void => {
    last = state;
    const editing = effectiveMode(state) === 'edit';
    el.hidden = !(state.empty && !state.loading);
    // The cards cover the middle of the board, so they step aside when the board itself is wanted there: a tool is
    // armed (its click or stroke must land on the board), or a comment pin is on the page.
    const aside = state.tool !== 'select' || state.comments.some((comment) => boardAnchorOf(comment)?.page === state.pageId);
    text.textContent = emptyHintText(coarse, editing, extra !== undefined && !extra.closed() && !aside);
    if (extraHost !== null) extraHost.hidden = !editing || aside || extra?.closed() === true;
    ask.hidden = !editing;
  };
  update(initial);
  extra?.onClose(() => update(last));
  return { el, update };
};

export type LoadingVeilHandle = { el: HTMLElement; update: (state: ChromeState) => void; dispose: () => void };

/** A picture the editor made to hold the place: a blob or an image data URL, never an address on the internet. */
export const safeThumbnail = (url: string | null): string | null => (url !== null && (url.startsWith('blob:') || /^data:image\/(png|jpeg|webp);base64,/.test(url)) ? url : null);

export const mountLoadingVeil = (initial: ChromeState): LoadingVeilHandle => {
  const img = h('img', { class: 'dc-wb-loading-thumb', alt: '', 'aria-hidden': 'true', draggable: 'false', hidden: true });
  const text = h('p', { class: 'dc-wb-loading-text', role: 'status', hidden: true }, 'Loading board…');
  const el = h('div', { class: 'dc-wb-loading', hidden: true, 'data-state': 'idle' }, img, text);
  let slow: ReturnType<typeof setTimeout> | null = null;
  let leave: ReturnType<typeof setTimeout> | null = null;
  let on = false;

  const show = (state: ChromeState): void => {
    if (leave) clearTimeout(leave);
    leave = null;
    on = true;
    el.hidden = false;
    el.dataset.state = 'loading';
    const url = safeThumbnail(state.thumbnailUrl);
    img.hidden = url === null;
    if (url !== null && img.getAttribute('src') !== url) img.src = url;
    if (slow === null) slow = setTimeout(() => (text.hidden = false), LOADING_TEXT_MS);
  };
  const hide = (): void => {
    on = false;
    if (slow) clearTimeout(slow);
    slow = null;
    text.hidden = true;
    el.dataset.state = 'leaving';
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    leave = setTimeout(
      () => {
        el.hidden = true;
        el.dataset.state = 'idle';
        img.removeAttribute('src');
      },
      reduced ? 0 : FADE_MS,
    );
  };
  const update = (state: ChromeState): void => {
    if (state.loading) show(state);
    else if (on) hide();
  };
  update(initial);
  return {
    el,
    update,
    dispose: () => {
      if (slow) clearTimeout(slow);
      if (leave) clearTimeout(leave);
    },
  };
};
