// A mind map's controls in the board's DOM layer (requirement spec "Mind maps", WB AD-16): the map's ⋯ button at its
// top right corner while it is selected; with a mouse, a + for a child and a sibling round the selected topic; on a phone (a coarse pointer) a floating bar under the selected topic with
// Add child, Add sibling, Collapse or Expand, Delete and the ⋯ (44 px targets); a note under the topic when a key or a
// drop is refused; and the hint while a topic is dragged off the map. Every word is set with `textContent`; nothing
// from the map's text reaches this DOM.

import { h } from '../../components/dom.ts';
import { icon, type IconName } from '../../components/icons.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import type { PlusSpots } from './plus-spots.ts';

export type MapChromeActions = {
  addChild: () => void;
  addSibling: () => void;
  toggle: () => void;
  remove: () => void;
  menu: (anchor: HTMLElement) => void;
};

export type MapChromeState = {
  /** The selected map's box on screen (px in the layer), or null when no map is selected or it is being edited. */
  map: Box | null;
  /** The selected topic's box on screen, or null. */
  topic: Box | null;
  /** The selected topic's + buttons (a mouse), or null. */
  plus: PlusSpots | null;
  /** Show the phone bar (a coarse pointer). */
  phone: boolean;
  /** The selected topic: null when it has nothing under it, else whether it is collapsed. */
  collapsed: boolean | null;
  /** The selected topic is the central topic (Delete removes the whole map). */
  central: boolean;
  readOnly: boolean;
};

export type MapChrome = {
  update: (state: MapChromeState) => void;
  /** A sentence under the selected topic for a few seconds (a refused key, a pasted outline's problems). */
  notice: (text: string, at: Box | null) => void;
  /** The drag hint near the pointer, or null to hide it. */
  hint: (text: string | null, at?: Point) => void;
  dispose: () => void;
};

const NOTICE_MS = 4_000;
/** Room kept around the bar inside the layer (px). */
const EDGE = 8;

export const mountMapChrome = (layer: HTMLElement, actions: MapChromeActions): MapChrome => {
  const more = h('button', { type: 'button', class: 'oc-sdk dc-iconbtn dc-wb-map-more', 'data-size': 'md', 'aria-label': 'Mind map options', title: 'Mind map options', 'aria-haspopup': 'menu', hidden: true }, icon('more', 16));
  more.addEventListener('pointerdown', (e) => e.stopPropagation());
  more.addEventListener('click', () => actions.menu(more));

  const barButton = (label: string, glyph: IconName, run: () => void, extra = ''): HTMLButtonElement => {
    const el = h('button', { type: 'button', class: `dc-wb-map-btn ${extra}`.trim(), 'aria-label': label, title: label }, icon(glyph, 20));
    // A press must not reach the board (it would select what is under the bar) or take the board's keys away.
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    el.addEventListener('click', run);
    return el;
  };
  const child = barButton('Add child', 'topic-child', actions.addChild);
  const sibling = barButton('Add sibling', 'topic-sibling', actions.addSibling);
  const fold = barButton('Collapse', 'collapse', actions.toggle);
  const remove = barButton('Delete topic', 'trash', actions.remove, 'dc-wb-map-btn-danger');
  const barMore = barButton('Mind map options', 'more', () => actions.menu(barMore));
  barMore.setAttribute('aria-haspopup', 'menu');
  const bar = h('div', { class: 'dc-wb-map-bar', role: 'toolbar', 'aria-label': 'Topic actions', hidden: true }, child, sibling, fold, h('span', { class: 'dc-wb-map-sep', 'aria-hidden': 'true' }), remove, barMore);
  const note = h('div', { class: 'dc-wb-map-note', role: 'status', 'aria-live': 'polite', hidden: true });
  const hintEl = h('div', { class: 'dc-wb-map-hint', 'aria-hidden': 'true', hidden: true });
  // The + buttons act on the press: a press also ends typing, which can move the button before a click would land.
  const plusButton = (label: string, key: string, which: 'child' | 'sibling', run: () => void): HTMLButtonElement => {
    const el = h('button', { type: 'button', class: 'dc-wb-map-plus', 'data-add': which, 'aria-label': label, title: `${label} (${key})`, hidden: true }, icon('plus', 12));
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (e.button === 0) run();
    });
    // The keyboard's click (no pointer press went before it).
    el.addEventListener('click', (e) => {
      if (e.detail === 0) run();
    });
    return el;
  };
  const plusChild = plusButton('Add child topic', 'Tab', 'child', actions.addChild);
  const plusSibling = plusButton('Add sibling topic', 'Enter', 'sibling', actions.addSibling);
  layer.append(more, plusChild, plusSibling, bar, note, hintEl);

  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let last = '';

  const place = (el: HTMLElement, x: number, y: number): void => {
    const t = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (el.style.transform !== t) el.style.transform = t;
  };

  const update = (state: MapChromeState): void => {
    const lw = layer.clientWidth;
    const lh = layer.clientHeight;
    // The ⋯ on desktop sits on the map's top right corner, held inside the layer.
    const showMore = state.map !== null && !state.phone;
    more.hidden = !showMore;
    if (showMore && state.map !== null) {
      const size = 32;
      place(more, Math.max(EDGE, Math.min(lw - size - EDGE, state.map.x + state.map.w - size)), Math.max(EDGE, Math.min(lh - size - EDGE, state.map.y - size - 8)));
    }
    for (const [el, at] of [
      [plusChild, state.plus?.child ?? null],
      [plusSibling, state.plus?.sibling ?? null],
    ] as const) {
      el.hidden = at === null;
      if (at === null) continue;
      const size = (el === plusChild ? state.plus?.childSize : state.plus?.size) ?? 18;
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      place(el, at.x - size / 2, at.y - size / 2);
    }
    const showBar = state.phone && state.topic !== null && state.map !== null;
    bar.hidden = !showBar;
    if (showBar && state.topic !== null) {
      const key = `${state.collapsed}|${state.central}|${state.readOnly}`;
      if (key !== last) {
        last = key;
        fold.hidden = state.collapsed === null;
        const label = state.collapsed === true ? 'Expand' : 'Collapse';
        fold.setAttribute('aria-label', label);
        fold.title = label;
        fold.replaceChildren(icon(state.collapsed === true ? 'expand' : 'collapse', 20));
        const del = state.central ? 'Delete mind map' : 'Delete topic';
        remove.setAttribute('aria-label', del);
        remove.title = del;
        child.hidden = state.readOnly;
        sibling.hidden = state.readOnly;
        remove.hidden = state.readOnly;
        fold.disabled = false;
      }
      const bw = bar.offsetWidth || 260;
      const bh = bar.offsetHeight || 52;
      const t = state.topic;
      const below = t.y + t.h + 12;
      const y = below + bh + EDGE <= lh ? below : Math.max(EDGE, t.y - bh - 12);
      place(bar, Math.max(EDGE, Math.min(lw - bw - EDGE, t.x + t.w / 2 - bw / 2)), y);
    }
  };

  const notice = (text: string, at: Box | null): void => {
    if (noteTimer !== null) clearTimeout(noteTimer);
    note.textContent = text;
    note.hidden = text === '';
    if (text === '') return;
    const lw = layer.clientWidth;
    const w = Math.min(320, lw - EDGE * 2);
    note.style.maxWidth = `${w}px`;
    const x = at === null ? EDGE : Math.max(EDGE, Math.min(lw - w - EDGE, at.x));
    const y = at === null ? EDGE : Math.min(layer.clientHeight - 48, at.y + at.h + 10);
    place(note, x, y);
    noteTimer = setTimeout(() => {
      noteTimer = null;
      note.hidden = true;
    }, NOTICE_MS);
  };

  const hint = (text: string | null, at?: Point): void => {
    if (text === null || at === undefined) {
      hintEl.hidden = true;
      return;
    }
    if (hintEl.textContent !== text) hintEl.textContent = text;
    hintEl.hidden = false;
    // Above the pointer (the carried branch is under it), else below when there is no room.
    const above = at.y - hintEl.offsetHeight - 22;
    place(hintEl, Math.max(EDGE, Math.min(layer.clientWidth - hintEl.offsetWidth - EDGE, at.x + 12)), above >= EDGE ? above : at.y + 22);
  };

  return {
    update,
    notice,
    hint,
    dispose: () => {
      if (noteTimer !== null) clearTimeout(noteTimer);
      more.remove();
      plusChild.remove();
      plusSibling.remove();
      bar.remove();
      note.remove();
      hintEl.remove();
    },
  };
};
