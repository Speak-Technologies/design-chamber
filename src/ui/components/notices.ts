// The design view's notices region (`aria-live="polite"`): banners that describe the view (the
// "viewing a version" bar, remote files) and short-lived ones that report what the user just did
// (a saved export, a restore). The view replaces its own notices as its state changes; a
// transient notice has an id, replaces the one with the same id, and goes away by itself.

import { h } from './dom.ts';
import { foldIn, foldOut, foldSwap } from './motion.ts';
import { createHoldableTimer, type HoldableTimer } from '../model/holdable-timer.ts';

/** What a transient notice reports; each id holds at most one notice. Shown in this order. */
export type TransientId = 'system-update' | 'system' | 'export' | 'export-job' | 'handoff' | 'references' | 'restore' | 'edit' | 'walls' | 'arrange' | 'tweaks' | 'page-data';
const TRANSIENT_ORDER: readonly TransientId[] = ['system-update', 'system', 'export', 'export-job', 'handoff', 'references', 'restore', 'edit', 'walls', 'arrange', 'tweaks', 'page-data'];

export type NoticesHandle = {
  /** The region element: put it in the view. */
  el: HTMLElement;
  /** Replace the notices that follow the view's state. Transient notices keep their place, focus and hover. */
  setStatic: (nodes: readonly HTMLElement[]) => void;
  /**
   * Show `node` as the notice `id` (replacing the previous one), or remove it with `null`. With
   * `ttlMs` it removes itself after that long; the clock stops while the node has hover or focus.
   */
  setTransient: (id: TransientId, node: HTMLElement | null, ttlMs?: number) => void;
  dispose: () => void;
};

type Transient = { node: HTMLElement; timer: HoldableTimer | null };

/**
 * `still`: notices are put in and taken out at once, for the design view: there the wall's edge is already eased when a
 * notice changes its height (wall/shift-ease.ts), with the boards held in place, and a second animation here moves them.
 */
export const createNotices = ({ still = false }: { still?: boolean } = {}): NoticesHandle => {
  const arrive = still ? (): void => undefined : foldIn;
  const leave = still ? (node: HTMLElement): void => node.remove() : foldOut;
  const swap = still ? (old: HTMLElement, next: HTMLElement): void => old.replaceWith(next) : foldSwap;
  const el = h('div', { class: 'dc-notices', 'aria-live': 'polite' });
  let statics: HTMLElement[] = [];
  const transients = new Map<TransientId, Transient>();

  const drop = (id: TransientId): void => {
    const current = transients.get(id);
    if (!current) return;
    current.timer?.cancel();
    leave(current.node);
    transients.delete(id);
  };

  /** Which static notice this is, across repaints: one that is only repainted does not move. */
  const keyOf = (node: HTMLElement): string => node.dataset.notice ?? node.className;

  /** The first transient notice that is shown after `id`, so a new one can go in front of it. */
  const nextAfter = (id: TransientId): Node | null => {
    for (const later of TRANSIENT_ORDER.slice(TRANSIENT_ORDER.indexOf(id) + 1)) {
      const found = transients.get(later);
      if (found) return found.node;
    }
    return null;
  };

  /** Where static notices go: before every transient one. */
  const firstTransient = (): Node | null => {
    for (const id of TRANSIENT_ORDER) {
      const found = transients.get(id);
      if (found) return found.node;
    }
    return null;
  };

  return {
    el,
    setStatic: (nodes) => {
      const left = [...statics];
      const fresh: HTMLElement[] = [];
      for (const node of nodes) {
        const at = left.findIndex((old) => keyOf(old) === keyOf(node) && old.isConnected);
        const [old] = at === -1 ? [] : left.splice(at, 1);
        if (!old) fresh.push(node);
        else if (old !== node) swap(old, node);
      }
      for (const node of left) leave(node);
      statics = [...nodes];
      const before = firstTransient();
      for (const node of statics) el.insertBefore(node, before);
      fresh.forEach(arrive);
    },
    setTransient: (id, node, ttlMs) => {
      if (!node) return drop(id);
      const shown = transients.get(id);
      shown?.timer?.cancel();
      transients.delete(id);
      let timer: HoldableTimer | null = null;
      if (ttlMs !== undefined) {
        timer = createHoldableTimer(ttlMs, () => drop(id));
        node.addEventListener('pointerenter', () => timer?.setHeld('hover', true));
        node.addEventListener('pointerleave', () => timer?.setHeld('hover', false));
        node.addEventListener('focusin', () => timer?.setHeld('focus', true));
        node.addEventListener('focusout', () => timer?.setHeld('focus', false));
      }
      transients.set(id, { node, timer });
      // The same notice saying something new takes its own place; only a new one opens.
      if (shown?.node.isConnected) {
        if (shown.node !== node) swap(shown.node, node);
      } else {
        el.insertBefore(node, nextAfter(id));
        arrive(node);
      }
      timer?.start();
    },
    dispose: () => {
      for (const { node, timer } of transients.values()) {
        timer?.cancel();
        node.remove();
      }
      transients.clear();
    },
  };
};
