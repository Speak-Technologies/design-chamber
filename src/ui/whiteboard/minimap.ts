// The minimap (WP-W5; requirement spec "Zoom, fit, minimap"): the whole page small, in the corner above the zoom
// control, with a frame for what the view shows. A click or a drag on it moves the view there; with the keyboard on
// it, the arrows move the view, plus and minus zoom and Home fits the page. A button in the zoom group (and
// Ctrl/Cmd+Shift+M) turns it on and off, and the choice is remembered per layout; the page and the rail open with it
// on, a rail under 400 px opens with the button only and a small map, and the phone has none.
//
// Cost: the items are drawn on a small canvas when the page or the selection changes (one pass, a few hundred
// microseconds for 3,000 items), never while the camera moves; the frame is one box moved with a transform, so a pan
// is a style write. Colours come from the host tokens through the stylesheet (read back from probe elements, so a
// theme switch is followed), never a literal in this file.

import type { BoardItem } from '../../shared/board/schema.ts';
import { currentDevice } from '../components/device.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { host as hostCalls } from '../guest.ts';
import { boardPanBy, visibleWorld } from '../model/board/camera.ts';
import { unionBox, type Box } from '../model/board/geometry.ts';
import { minimapPlan } from '../model/surface-model.ts';
import { MAP_HELP, MAP_NAME, MAP_SHORTCUT, boxToMap, cameraCenteredOn, mapAnnounce, mapDefaults, mapKey, mapShown, mapStorageKey, mapToWorld, mapToggleLabel, markOf, planMinimap, type MapPlan } from '../model/board/minimap-model.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';

export type MinimapPart = OrganisePart & { toggle: () => void; isOn: () => boolean };

export const mountMinimap = (host: OrganiseHost): MinimapPart => {
  const defaults = mapDefaults(host.layout);
  if (!defaults.available) return { update: () => undefined, dispose: () => undefined, toggle: () => undefined, isOn: () => false };
  const { view } = host;
  const doc = host.stage.ownerDocument;
  // A rail under 400 px: the button first, and a small map when it is opened (`minimapPlan`, as the canvas's).
  const narrowNow = (): boolean =>
    host.layout === 'rail' && minimapPlan({ form: currentDevice().form, surface: 'panel', width: doc.documentElement.clientWidth }).startsClosed;
  // With a drawer docked under the board the map starts as its button, whatever the width: the board is short.
  const docked = (): boolean => host.stage.closest('[data-drawer]') !== null;
  let narrow = narrowNow();
  let wanted = defaults.on;
  let visit: boolean | null = null;
  let on = mapShown({ startsClosed: narrow || docked(), wanted, visit });
  let content: Box | null = null;
  let drawnPage: unknown = null;
  /** What was held back when the marks were read (watch the agent build): left out of the map until it is shown. */
  let drawnHeld: ReadonlySet<string> | undefined;
  let drawnSelection = '';
  let frame = 0;
  let lastPlan: MapPlan | null = null;
  let drag: { pointer: number; plan: MapPlan } | null = null;

  const canvas = h('canvas', { class: 'dc-wb-minimap-canvas', 'aria-hidden': 'true' });
  // Two layers: the items (drawn again only when the page, the plan or the size changes) and the selected ones on top
  // (a selection change redraws just those, so stepping through matches on a big board costs a few boxes).
  const pickedCanvas = h('canvas', { class: 'dc-wb-minimap-canvas', 'aria-hidden': 'true' });
  const frameBox = h('div', { class: 'dc-wb-minimap-view', 'aria-hidden': 'true' });
  // Probes: the stylesheet gives each a colour from the host tokens; the canvas reads them back.
  const probes = { item: h('span', { class: 'dc-wb-minimap-probe', 'data-role': 'item' }), section: h('span', { class: 'dc-wb-minimap-probe', 'data-role': 'section' }), picked: h('span', { class: 'dc-wb-minimap-probe', 'data-role': 'picked' }) };
  const panel = h('div', { class: 'dc-wb-minimap', role: 'application', tabindex: '0', 'aria-label': MAP_HELP, 'aria-roledescription': MAP_NAME.toLowerCase(), hidden: true }, canvas, pickedCanvas, frameBox, probes.item, probes.section, probes.picked);
  const toggleButton = h('button', { type: 'button', class: 'oc-sdk dc-wb-ctl dc-wb-minimap-toggle', 'aria-keyshortcuts': MAP_SHORTCUT.aria }, icon('minimap', 16));

  // Next to Fit, in the zoom group; the map hangs above it. Without a zoom group (a chrome that is not there) it floats.
  const zoom = host.stage.querySelector<HTMLElement>('.dc-wb-zoom');
  (zoom ?? host.stage).append(toggleButton, panel);
  if (zoom === null) panel.dataset.floating = 'true';

  const paintToggle = (): void => {
    const label = mapToggleLabel(on);
    toggleButton.setAttribute('aria-label', label);
    toggleButton.setAttribute('aria-pressed', String(on));
    toggleButton.title = `${label} (${MAP_SHORTCUT.tooltip})`;
    panel.hidden = !on;
  };

  const viewSize = (): { width: number; height: number } => {
    const kept = view.size?.();
    if (kept !== undefined) return { width: Math.max(1, kept.width), height: Math.max(1, kept.height) };
    const r = view.element.getBoundingClientRect();
    return { width: Math.max(1, r.width), height: Math.max(1, r.height) };
  };

  // The map's own size, from a resize watch: reading clientWidth on every camera change would force a layout.
  let dims: { w: number; h: number } | null = null;
  const mapSize = (): { w: number; h: number } => {
    if (dims === null) dims = { w: Math.max(1, panel.clientWidth), h: Math.max(1, panel.clientHeight) };
    return dims;
  };
  const sizes =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const next = { w: Math.max(1, panel.clientWidth), h: Math.max(1, panel.clientHeight) };
          if (dims !== null && dims.w === next.w && dims.h === next.h) return;
          dims = next;
          drawnBase = null;
          schedule();
        })
      : null;
  sizes?.observe(panel);

  const planNow = (): MapPlan => planMinimap(content, visibleWorld(view.camera(), viewSize()), mapSize());

  /** The colours the host theme gives the map, read back from the probes when the theme changes (not on every draw). */
  let colours: { mode: string; item: string; section: string; picked: string } | null = null;
  const coloursNow = (): { item: string; section: string; picked: string } => {
    const mode = view.scheme();
    if (colours === null || colours.mode !== mode) {
      const read = (probe: HTMLElement): string => doc.defaultView?.getComputedStyle(probe).color ?? 'currentColor';
      colours = { mode, item: read(probes.item), section: read(probes.section), picked: read(probes.picked) };
    }
    return colours;
  };

  // What the page holds, as boxes: read from the view once per page object, not once per selection or camera change.
  type Mark = { id: string; box: Box; section: boolean };
  let marks: Mark[] = [];
  const marksOf = (items: readonly BoardItem[]): void => {
    marks = [];
    for (const item of items) {
      if (item.type === 'connector') continue;
      const f = view.itemFrame(item.id);
      if (f === undefined || !Number.isFinite(f.x) || !Number.isFinite(f.y)) continue;
      marks.push({ id: item.id, box: { x: f.x, y: f.y, w: f.w, h: f.h }, section: item.type === 'section' });
    }
    // The map keeps the scale of the whole page while items come in, so it does not zoom at every step.
    content = unionBox(marks.map((entry) => entry.box));
    drawnHeld = view.held?.();
    marks = marks.filter((entry) => drawnHeld?.has(entry.id) !== true);
  };

  let drawnBase: { page: unknown; plan: MapPlan; mode: string } | null = null;
  const sizeLayer = (layer: HTMLCanvasElement, dpr: number): CanvasRenderingContext2D | null => {
    const size = mapSize();
    const width = Math.round(size.w * dpr);
    const height = Math.round(size.h * dpr);
    if (layer.width !== width) layer.width = width;
    if (layer.height !== height) layer.height = height;
    const ctx = layer.getContext('2d');
    if (ctx === null) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    return ctx;
  };
  /** The items, without the selection. */
  const drawBase = (plan: MapPlan, dpr: number): void => {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    canvas.style.transform = '';
    const ctx = sizeLayer(canvas, dpr);
    if (ctx === null) return;
    const tone = coloursNow();
    ctx.lineWidth = 1;
    for (const entry of marks) {
      const m = markOf(plan, entry.box);
      if (entry.section) {
        ctx.strokeStyle = tone.section;
        ctx.strokeRect(Math.round(m.x) + 0.5, Math.round(m.y) + 0.5, Math.max(1, m.w - 1), Math.max(1, m.h - 1));
      } else {
        ctx.fillStyle = tone.item;
        ctx.fillRect(m.x, m.y, m.w, m.h);
      }
    }
    drawnBase = { page: view.page(), plan, mode: view.scheme() };
  };

  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  const SETTLE_MS = 160;
  /** Show the drawn items layer under `plan` by moving and scaling it (a transform: no item is drawn), and draw it again when the view rests. */
  const settleBase = (plan: MapPlan): void => {
    if (drawnBase === null) return;
    const from = drawnBase.plan;
    const k = plan.scale / from.scale;
    canvas.style.transformOrigin = '0 0';
    canvas.style.transform = `translate(${Math.round((plan.ox - from.ox * k) * 100) / 100}px, ${Math.round((plan.oy - from.oy * k) * 100) / 100}px) scale(${Math.round(k * 10000) / 10000})`;
    if (settleTimer !== null) clearTimeout(settleTimer);
    const redraw = (): void => {
      settleTimer = null;
      if (!on) return;
      // A press held on the map keeps its plan: re-arm until it is let go, or a redraw at a new scale would slip
      // the view frame off the pointer.
      if (drag !== null) {
        settleTimer = setTimeout(redraw, SETTLE_MS);
        return;
      }
      drawnBase = null;
      drawItems();
      moveFrame(lastPlan ?? planNow());
    };
    settleTimer = setTimeout(redraw, SETTLE_MS);
  };

  const stale = (): boolean => view.page() !== drawnPage || view.held?.() !== drawnHeld;

  /** The map: the items layer when it is out of date, then the selected ones on their own layer. */
  const drawItems = (): void => {
    const page = view.page();
    const picked = new Set(host.selection());
    if (stale()) {
      marksOf(page?.items ?? []);
      drawnBase = null;
    }
    // A board with nothing on it has nothing to map: the frame alone would fill the whole panel. Hidden by visibility,
    // so the panel keeps the size the plan is made for.
    panel.dataset.empty = String(marks.length === 0);
    drawnPage = page;
    drawnSelection = [...picked].join(',');
    const dpr = Math.min(2, doc.defaultView?.devicePixelRatio ?? 1);
    const plan = planNow();
    lastPlan = plan;
    if (drawnBase === null || drawnBase.page !== page || drawnBase.mode !== view.scheme()) drawBase(plan, dpr);
    else if (!samePlan(drawnBase.plan, plan)) {
      // The plan moved because the view left what the map showed (a zoom out past the board, a pan away from it) and the
      // items did not change: the layer already drawn is moved and scaled to fit the new plan, and drawn again once the view
      // rests. Drawing every item on every frame of a zoom is what a 3,000 item board can't afford.
      if (drawnBase.plan.size.w === plan.size.w && drawnBase.plan.size.h === plan.size.h) settleBase(plan);
      else drawBase(plan, dpr);
    }
    const ctx = sizeLayer(pickedCanvas, dpr);
    if (ctx === null || picked.size === 0) return;
    ctx.lineWidth = 1;
    const tone = coloursNow();
    ctx.strokeStyle = tone.picked;
    ctx.fillStyle = tone.picked;
    for (const entry of marks) {
      if (!picked.has(entry.id)) continue;
      const m = markOf(plan, entry.box);
      if (entry.section) ctx.strokeRect(Math.round(m.x) + 0.5, Math.round(m.y) + 0.5, Math.max(1, m.w - 1), Math.max(1, m.h - 1));
      else ctx.fillRect(m.x, m.y, m.w, m.h);
    }
  };

  /** The frame of what the view shows: one box, moved with a transform. */
  const moveFrame = (plan: MapPlan = planNow()): void => {
    const b = boxToMap(plan, visibleWorld(view.camera(), viewSize()));
    frameBox.style.width = `${Math.max(4, Math.round(b.w * 10) / 10)}px`;
    frameBox.style.height = `${Math.max(4, Math.round(b.h * 10) / 10)}px`;
    frameBox.style.transform = `translate(${Math.round(b.x * 10) / 10}px, ${Math.round(b.y * 10) / 10}px)`;
  };

  const samePlan = (a: MapPlan, b: MapPlan): boolean => Math.abs(a.scale - b.scale) < 1e-9 && Math.abs(a.ox - b.ox) < 0.01 && Math.abs(a.oy - b.oy) < 0.01;

  const paint = (): void => {
    frame = 0;
    if (!on) return;
    // The items are drawn again only when the page or the selection changed, or the view left what the map showed
    // (the plan then moved with it). A pan or a zoom inside the board only moves the frame. A drag keeps its plan.
    if (stale() || host.selection().join(',') !== drawnSelection) drawItems();
    else if (drag !== null) {
      moveFrame(drag.plan);
      return;
    } else {
      const plan = planNow();
      if (lastPlan === null || !samePlan(plan, lastPlan)) drawItems();
    }
    moveFrame(drag?.plan ?? lastPlan ?? planNow());
  };

  const schedule = (): void => {
    if (frame !== 0 || !on) return;
    frame = (doc.defaultView ?? window).requestAnimationFrame(paint);
  };

  // ---- pointer: click and drag move the view ----
  const goTo = (event: PointerEvent, plan: MapPlan): void => {
    const rect = panel.getBoundingClientRect();
    const world = mapToWorld(plan, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    view.setCamera(cameraCenteredOn(view.camera(), viewSize(), world));
    moveFrame(plan);
  };

  panel.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    panel.setPointerCapture(event.pointerId);
    // The map keeps its scale for the whole drag, or the frame would run away from the pointer as the map rescales.
    drag = { pointer: event.pointerId, plan: planNow() };
    panel.dataset.dragging = 'true';
    panel.focus({ preventScroll: true });
    goTo(event, drag.plan);
  });
  panel.addEventListener('pointermove', (event) => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    goTo(event, drag.plan);
  });
  const endDrag = (event: PointerEvent): void => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    drag = null;
    delete panel.dataset.dragging;
    schedule();
  };
  panel.addEventListener('pointerup', endDrag);
  panel.addEventListener('pointercancel', endDrag);
  // A press on the map is not a press on the board below it.
  panel.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });

  // ---- keyboard on the map ----
  panel.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      host.focusBoard();
      return;
    }
    const action = mapKey(event.key, event.shiftKey, viewSize());
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'pan') view.setCamera(boardPanBy(view.camera(), action.dx, action.dy), { animate: true });
    else if (action.kind === 'zoom') view.zoomBy(action.factor);
    else view.fit('page');
  });

  // ---- on and off ----
  const apply = (): void => {
    const next = mapShown({ startsClosed: narrow || docked(), wanted, visit });
    if (next === on) return;
    on = next;
    paintToggle();
    if (on) paint();
    // Closed with the keyboard on the map: it goes back to the board, not nowhere.
    else if (panel.contains(doc.activeElement)) host.focusBoard();
  };
  const flip = (): void => {
    visit = wanted = !on;
    void hostCalls.storage.set(mapStorageKey(host.layout), wanted);
    apply();
    host.announce(mapAnnounce(on));
  };
  toggleButton.addEventListener('click', flip);

  const fit = (): void => {
    narrow = narrowNow();
    panel.dataset.narrow = String(narrow);
    apply();
  };
  // The rail dragged wider or narrower: a map nobody touched follows the width.
  const room = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  room?.observe(host.stage);
  panel.dataset.narrow = String(narrow);

  paintToggle();
  void hostCalls.storage.get(mapStorageKey(host.layout)).then((value) => {
    if (typeof value !== 'boolean') return;
    wanted = value;
    apply();
  });
  if (on) schedule();

  return {
    toggle: flip,
    isOn: () => on,
    key: (event) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.code !== 'KeyM') return false;
      flip();
      return true;
    },
    update: () => {
      // The page, or what is selected on it, changed: draw the items again.
      if (on && (stale() || host.selection().join(',') !== drawnSelection)) schedule();
    },
    follow: () => {
      // Cheap: the frame only (see `paint`).
      schedule();
    },
    dispose: () => {
      if (settleTimer !== null) clearTimeout(settleTimer);
      if (frame !== 0) (doc.defaultView ?? window).cancelAnimationFrame(frame);
      sizes?.disconnect();
      room?.disconnect();
      toggleButton.remove();
      panel.remove();
    },
  };
};
