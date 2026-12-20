// The comment pin layer (WB AD-20): numbered pins over the items they are about, drawn with the wall's own pin styles
// (`.dc-pin`) so a pin looks the same on a board and on a canvas. A pin follows its item; one whose item is gone
// stays where it was, dashed. Pins closer than a pin's width fold into a count at low zoom. This layer only places
// and draws: the comment card, the drawer and Send are the existing ones (`actions.openComment`).

import { h } from '../../components/dom.ts';
import { foldPins, planPins, type PinCluster, type PinPlan } from './pins-model.ts';
import type { ChromeActions, ChromeState, PinHost } from './port.ts';

export type PinsLayerHandle = {
  el: HTMLElement;
  /** New comments, page or mode. */
  update: (state: ChromeState) => void;
  /** The camera moved or an item did: place the pins again (once per frame). */
  refresh: () => void;
  dispose: () => void;
};

/** A pin's width on screen, px (the wall's `--dc-pin`); the reach for folding. */
const PIN_SIZE = 24;

export const mountPinsLayer = (actions: ChromeActions, host: PinHost, initial: ChromeState): PinsLayerHandle => {
  let state = initial;
  let frame = 0;
  const el = h('div', { class: 'dc-wb-pins' });
  const pins = new Map<string, HTMLButtonElement>();
  const clusters: HTMLButtonElement[] = [];

  const place = (node: HTMLElement, x: number, y: number): void => {
    node.style.left = `${Math.round(x * 10) / 10}px`;
    node.style.top = `${Math.round(y * 10) / 10}px`;
  };

  const paint = (): void => {
    frame = 0;
    const visible = state.showPins || state.mode === 'edit';
    el.hidden = !visible || state.loading;
    if (el.hidden) return;
    const plans = planPins(state.comments, state.pageId, host);
    const { pins: singles, clusters: folds } = foldPins(plans, host.scale(), PIN_SIZE);
    const keep = new Set(singles.map((plan) => plan.id));
    for (const [id, node] of pins) {
      if (keep.has(id)) continue;
      node.remove();
      pins.delete(id);
    }
    for (const plan of singles) {
      let node = pins.get(plan.id);
      if (!node) {
        node = pinButton(plan);
        pins.set(plan.id, node);
        el.append(node);
      }
      decorate(node, plan);
      place(node, plan.x, plan.y);
    }
    for (const old of clusters.splice(0)) old.remove();
    for (const fold of folds) {
      const node = clusterButton(fold);
      clusters.push(node);
      el.append(node);
      place(node, fold.x, fold.y);
    }
  };

  const pinButton = (plan: PinPlan): HTMLButtonElement => {
    const node = h('button', { type: 'button', class: 'dc-pin dc-wb-pin', 'data-comment': plan.id });
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      actions.openComment(plan.id);
    });
    // The board surface below also listens for presses: a pin press is not a click on the board.
    node.addEventListener('pointerdown', (event) => event.stopPropagation());
    return node;
  };

  const decorate = (node: HTMLButtonElement, plan: PinPlan): void => {
    if (node.textContent !== plan.glyph) node.textContent = plan.glyph;
    node.dataset.status = plan.status;
    node.dataset.detached = String(plan.detached);
    node.setAttribute('aria-label', plan.label);
    node.title = plan.label;
  };

  const clusterButton = (fold: PinCluster): HTMLButtonElement => {
    const node = h('button', { type: 'button', class: 'dc-pin dc-pin-cluster dc-wb-pin', 'aria-label': `${fold.ids.length} comments close together. Zoom in to see them.`, title: 'Zoom in to see these comments' }, String(fold.ids.length));
    node.addEventListener('pointerdown', (event) => event.stopPropagation());
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      actions.zoomBy(2, { x: fold.x, y: fold.y });
    });
    return node;
  };

  const schedule = (): void => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(paint);
  };

  paint();
  return {
    el,
    update: (next) => {
      state = next;
      schedule();
    },
    refresh: schedule,
    dispose: () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
};
