// The agent's pointer and the ring on what it has just added (documentation/specs/phase-5-watch.md, part 2). Drawn over
// the wall, outside every design frame: it takes no clicks and is not read out; only the button at the edge is.
//
// It has no loop of its own. The view says when to move (`visit`, `arrived`, `hold`) and calls `frame()` from its own
// frame callback while the camera moves. Everything moves by `transform` and `opacity`.

import type { WatchStep } from '../../shared/watch/types.ts';
import { placeWatchPointer, type WatchBox, type WatchInsets } from '../model/watch-pointer-model.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';

export type { WatchBox, WatchInsets } from '../model/watch-pointer-model.ts';

export type WatchPointerOptions = {
  /** Where these ids are now, together, measured from the top left of `host`; null when they are nowhere. */
  boxOf: (ids: readonly string[]) => WatchBox | null;
  /** "Agent is over here" was pressed: move the camera there. */
  goTo: (ids: readonly string[]) => void;
  /** What covers the edges of `host` (the bar is counted already): a toolbar, a drawer, the rail's floating buttons. */
  insets?: () => Partial<WatchInsets>;
  /** Puts the keyboard on the wall, when the edge button goes while it has focus. */
  focusView: () => void;
};

export type WatchPointerHandle = {
  /** The player's `onStep`. */
  visit: (step: WatchStep, timing: { travelMs: number }) => void;
  /** The player's `onRelease`: the step's own things get their ring. */
  arrived: (ids: readonly string[]) => void;
  /** The thing being written right now (the tool call), where the pointer waits while nothing plays; null when none. */
  hold: (ids: readonly string[] | null) => void;
  /** The camera or the layout moved. */
  frame: () => void;
  /** Nothing plays any more: back to what is held, or away. */
  clear: () => void;
  dispose: () => void;
};

/** Rings on screen at once. */
const RINGS_MAX = 12;
/** With reduced motion the ring stands still for this long. */
const STILL_RING_MS = 1_600;
const RING_MS = 2_000;
/** The bar and the gap round it. */
const BAR_PX = 48;
const EDGE_PX = 8;

type Ring = { el: HTMLElement; id: string; timer: ReturnType<typeof setTimeout> };

export const mountWatchPointer = (host: HTMLElement, options: WatchPointerOptions): WatchPointerHandle => {
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arrow.setAttribute('viewBox', '0 0 20 20');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', 'M3 2l14 7-6.2 1.6L8 17z');
  arrow.append(shape);
  const mover = h('div', { class: 'dc-agent-mover' }, arrow, h('span', { class: 'dc-agent-label' }, 'Agent'));
  const pointer = h('div', { class: 'dc-agent', 'data-shown': 'false' }, mover);
  const rings = h('div', { class: 'dc-agent-rings' });
  const drawn = h('div', { class: 'dc-agent-drawn', 'aria-hidden': 'true' }, rings, pointer);
  const edge = h('button', { type: 'button', class: 'dc-agent-edge', hidden: true }, icon('arrow-up', 14), h('span', {}, 'Agent is over here'));
  const layer = h('div', { class: 'dc-agent-layer' }, drawn, edge);
  host.append(layer);

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let size = { width: host.clientWidth, height: host.clientHeight };
  let step: WatchStep | null = null;
  let ringed = false;
  let target: readonly string[] | null = null;
  let held: readonly string[] | null = null;
  let at: { x: number; y: number } | null = null;
  let travel: { run: Animation; dx: number; dy: number } | null = null;
  let edgeSize: { width: number; height: number } | null = null;
  const live = new Set<Ring>();
  const waiting = new Set<ReturnType<typeof setTimeout>>();

  /** How far the pointer still is from where it is going. */
  const lag = (): { dx: number; dy: number } => {
    const progress = travel?.run.effect?.getComputedTiming().progress;
    return travel === null || typeof progress !== 'number' ? { dx: 0, dy: 0 } : { dx: travel.dx * (1 - progress), dy: travel.dy * (1 - progress) };
  };

  const showEdge = (on: boolean): void => {
    if (edge.hidden === !on) return;
    const focused = document.activeElement === edge;
    edge.hidden = !on;
    if (!on && focused) options.focusView();
  };

  const away = (): void => {
    pointer.dataset.shown = 'false';
    at = null;
    showEdge(false);
  };

  const place = (travelMs: number): void => {
    const box = target === null ? null : options.boxOf(target);
    if (box === null) return away();
    const more = options.insets?.() ?? {};
    const insets = { top: BAR_PX + (more.top ?? 0), right: EDGE_PX + (more.right ?? 0), bottom: EDGE_PX + (more.bottom ?? 0), left: EDGE_PX + (more.left ?? 0) };
    const spot = placeWatchPointer(box, size, insets);
    if (spot.kind === 'edge') {
      pointer.dataset.shown = 'false';
      at = null;
      showEdge(true);
      edge.dataset.side = spot.side;
      edgeSize ??= { width: edge.offsetWidth, height: edge.offsetHeight };
      const x = Math.min(Math.max(spot.x - edgeSize.width / 2, insets.left), size.width - insets.right - edgeSize.width);
      const y = Math.min(Math.max(spot.y - edgeSize.height / 2, insets.top), size.height - insets.bottom - edgeSize.height);
      edge.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      return;
    }
    showEdge(false);
    const from = at;
    const { dx, dy } = lag();
    at = { x: spot.x, y: spot.y };
    pointer.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
    pointer.dataset.shown = 'true';
    if (travelMs <= 0) return;
    travel?.run.cancel();
    travel = null;
    if (from === null || calm.matches) return;
    const far = { dx: from.x + dx - spot.x, dy: from.y + dy - spot.y };
    const run = mover.animate([{ transform: `translate(${far.dx}px, ${far.dy}px)` }, { transform: 'none' }], { duration: travelMs, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' });
    travel = { run, ...far };
  };

  // ---- rings ----

  const placeRing = (ring: Ring): void => {
    const box = options.boxOf([ring.id]);
    ring.el.hidden = box === null;
    if (box === null) return;
    ring.el.style.transform = `translate(${box.left}px, ${box.top}px)`;
    const [width, height] = [`${box.width}px`, `${box.height}px`];
    if (ring.el.style.width !== width) ring.el.style.width = width;
    if (ring.el.style.height !== height) ring.el.style.height = height;
  };
  const dropRing = (ring: Ring): void => {
    clearTimeout(ring.timer);
    ring.el.remove();
    live.delete(ring);
  };
  const ringOn = (ids: readonly string[]): void => {
    for (const id of ids.slice(0, RINGS_MAX)) {
      for (const old of live) if (old.id === id) dropRing(old);
      const [oldest] = live;
      if (live.size >= RINGS_MAX && oldest !== undefined) dropRing(oldest);
      const el = h('i', { class: 'dc-agent-ring' });
      const ring: Ring = { el, id, timer: setTimeout(() => dropRing(ring), calm.matches ? STILL_RING_MS : RING_MS) };
      placeRing(ring);
      rings.append(el);
      live.add(ring);
    }
  };
  const ringStep = (mine: WatchStep): void => {
    if (step !== mine || ringed) return;
    ringed = true;
    ringOn(mine.at);
  };

  const frame = (): void => {
    if (target !== null) place(0);
    for (const ring of live) placeRing(ring);
  };
  edge.addEventListener('click', () => {
    if (target !== null) options.goTo(target);
  });
  const sized = new ResizeObserver(() => {
    size = { width: host.clientWidth, height: host.clientHeight };
    edgeSize = null;
    frame();
  });
  sized.observe(host);

  return {
    visit: (next, { travelMs }) => {
      step = next;
      ringed = false;
      if (next.at.length === 0) return;
      target = next.at;
      place(travelMs);
      if (next.hold.length > 0) return;
      // Nothing is held for it, so no release will say it has arrived: the pointer's own time does.
      const timer = setTimeout(() => {
        waiting.delete(timer);
        ringStep(next);
      }, travelMs);
      waiting.add(timer);
    },
    arrived: (ids) => {
      if (step === null) return;
      const mine = new Set(step.hold);
      if (ids.some((id) => mine.has(id))) ringStep(step);
    },
    hold: (ids) => {
      held = ids;
      if (step !== null) return;
      target = ids;
      if (ids === null) away();
      else place(at === null ? 0 : 500);
    },
    frame,
    clear: () => {
      step = null;
      target = held;
      if (held === null) away();
      else place(500);
    },
    dispose: () => {
      for (const timer of waiting) clearTimeout(timer);
      for (const ring of [...live]) dropRing(ring);
      travel?.run.cancel();
      sized.disconnect();
      layer.remove();
    },
  };
};
