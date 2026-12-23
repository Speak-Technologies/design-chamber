// Connect to… (requirement spec "Connectors"; the owner's decision: click only, nothing to type). Press it in a selected
// item's toolbar and the board goes into a pick mode: a banner says what to do, the item under the pointer is outlined, a
// click or tap on another item draws a connector from the chosen item to it (with the last connector style, one undo
// step, then it is selected like any new connector), and a click on empty board or Escape stops. With the keyboard,
// Tab and Shift+Tab or the arrow keys move the outline through the items in reading order (Find's list) and Enter
// chooses; a screen reader hears the outlined item's name. The rules (who can be picked, why a pick is refused, the
// order, the `add`) are `model/board/connect-pick-model.ts`; this file is the pointer, keys, banner and outline.
//
// The mode is a tool of the view (`id: 'connect-pick'`), so the board's own click, drag and key handling stand aside
// while it is on. It ends on its own when the page changes, the board becomes read only or the item it started from goes.

import { h } from '../../components/dom.ts';
import { itemLabel, labelContext } from '../a11y-model.ts';
import type { BoardItem, BoardPage } from '../../../shared/board/schema.ts';
import { frameCorners, type Frame, type Point } from '../../model/board/geometry.ts';
import { DRAG_START_PX } from '../../model/board/tools/create.ts';
import type { ConnectorStyle } from '../../model/board/tools/style.ts';
import {
  CONNECT_ARIA,
  CONNECT_LABEL,
  CONNECT_TITLE,
  PICK_CANCEL,
  PICK_CANCELLED,
  PICK_GONE,
  PICK_KEYS_SENTENCE,
  PICK_NONE_YET,
  PICK_SENTENCE,
  PICK_SENTENCE_TOUCH,
  READ_ONLY_SENTENCE,
  canStartFrom,
  checkTarget,
  connectPickOps,
  connectable,
  madeSentence,
  pickOrder,
  stepPick,
} from '../../model/board/connect-pick-model.ts';
import type { ExtraControl } from '../chrome/port.ts';
import type { BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import { ADD_CONNECTOR } from './connector-tool.ts';
import { strokePolygon, type ToolHost } from './tool-host.ts';

export const CONNECT_PICK_ID = 'connect-pick';

export type ConnectPickDeps = {
  host: ToolHost;
  /** The connector style the next connector takes: the last one used, with its route. */
  style: () => ConnectorStyle;
  /** A touch screen: the banner says tap, and there is no key hint. */
  coarse: boolean;
};

export type ConnectPick = {
  tool: BoardTool;
  /** Start from `fromId`: false (and a sentence) when it can't be done. The caller puts `tool` on the view. */
  start: (fromId: string) => boolean;
  /** End the mode. `quiet`: nothing is said (another tool was picked). */
  stop: (how?: 'cancel' | 'quiet') => void;
  active: () => boolean;
  /** The board, the page or the selection changed: end the mode when what it needs is gone. */
  refresh: () => void;
  /** The Connect to… button for a selected item's toolbar. */
  controls: (items: readonly BoardItem[], start: (id: string) => void) => ExtraControl[];
  dispose: () => void;
};

/** Screen px kept between a revealed item and the edge of the board. */
const REVEAL_MARGIN = 56;

export const createConnectPick = (deps: ConnectPickDeps): ConnectPick => {
  const { host } = deps;
  const view = host.view;
  let source: string | null = null;
  /** The page it started on: a target is always on this page, so the mode ends when the page changes. */
  let sourcePage: string | null = null;
  /** The item outlined now: under the pointer, or where the keys put it. */
  let shown: string | null = null;
  let press: { screen: Point } | null = null;
  /** The pick order for the page, start item and held items it was built for: the same list until one of them changes. */
  let cachedOrder: { page: BoardPage | null; source: string; held: ReadonlySet<string> | undefined; ids: string[] } | null = null;
  let banner: HTMLElement | null = null;
  let now: HTMLElement | null = null;

  const say = (text: string, tone: 'info' | 'warning' = 'warning'): void => {
    host.say?.(text, tone);
    host.announce?.(text);
  };

  const nameOf = (id: string): string => {
    const page = view.page();
    const item = page?.items.find((one) => one.id === id);
    return page === null || item === undefined ? 'item' : itemLabel(item, labelContext(page));
  };

  // ---- the banner ----
  const mountBanner = (): HTMLElement => {
    const text = h('span', { class: 'dc-wb-connect-text' }, deps.coarse ? PICK_SENTENCE_TOUCH : PICK_SENTENCE);
    now = h('span', { class: 'dc-wb-connect-now', 'aria-hidden': 'true' });
    const cancel = h('button', { type: 'button', class: 'oc-sdk oc-sdk-btn dc-wb-connect-cancel', 'data-variant': 'outline', 'data-size': 'sm' }, PICK_CANCEL);
    cancel.addEventListener('click', () => {
      stop('cancel');
      host.view.element.focus({ preventScroll: true });
    });
    const parts: (HTMLElement | null)[] = [h('span', { class: 'dc-wb-connect-lines' }, text, deps.coarse ? null : h('span', { class: 'dc-wb-connect-keys' }, PICK_KEYS_SENTENCE), now), cancel];
    const el = h('div', { class: 'dc-wb-connect', 'data-state': 'in' }, ...parts);
    view.domLayer.append(el);
    return el;
  };

  const paintNow = (): void => {
    if (now === null) return;
    now.textContent = shown === null ? '' : nameOf(shown);
  };

  // ---- the outline ----
  const frameOf = (id: string): Frame | undefined => view.itemFrame(id);

  const show = (id: string | null, speak: boolean): void => {
    if (id === shown) return;
    shown = id;
    paintNow();
    view.requestOverlay();
    if (speak && id !== null) host.announce?.(nameOf(id));
  };

  /** Pan the board just enough that an item the keys moved to is in view. */
  const reveal = (id: string): void => {
    const frame = frameOf(id);
    const size = view.size?.();
    if (frame === undefined || size === undefined) return;
    const a = view.toScreen({ x: frame.x, y: frame.y });
    const b = view.toScreen({ x: frame.x + frame.w, y: frame.y + frame.h });
    const left = Math.min(a.x, b.x);
    const right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    let dx = 0;
    let dy = 0;
    if (left < REVEAL_MARGIN) dx = REVEAL_MARGIN - left;
    else if (right > size.width - REVEAL_MARGIN) dx = size.width - REVEAL_MARGIN - right;
    if (top < REVEAL_MARGIN) dy = REVEAL_MARGIN - top;
    else if (bottom > size.height - REVEAL_MARGIN) dy = size.height - REVEAL_MARGIN - bottom;
    if (dx === 0 && dy === 0) return;
    const camera = view.camera();
    view.setCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }, { animate: true });
  };

  // ---- the end of it ----
  const stop = (how: 'cancel' | 'quiet' = 'cancel'): void => {
    if (source === null) return;
    source = null;
    sourcePage = null;
    shown = null;
    press = null;
    cachedOrder = null;
    banner?.remove();
    banner = null;
    now = null;
    if (view.tool() === CONNECT_PICK_ID) view.setTool('select');
    view.requestOverlay();
    if (how === 'cancel') host.announce?.(PICK_CANCELLED);
  };

  const choose = (toId: string): void => {
    const from = source;
    const page = view.page();
    if (from === null || page === null) return;
    const check = checkTarget(page, from, toId);
    if (!check.ok) {
      say(check.sentence);
      return;
    }
    const fromFrame = frameOf(from);
    const toFrame = frameOf(toId);
    if (fromFrame === undefined || toFrame === undefined) {
      say("That item isn’t on this page.");
      return;
    }
    const names = { from: nameOf(from), to: nameOf(toId) };
    const made = connectPickOps(page, { id: from, frame: fromFrame }, { id: toId, frame: toFrame }, deps.style(), host.taken);
    stop('quiet');
    if (!host.commit(made.ops, ADD_CONNECTOR)) return;
    host.announce?.(madeSentence(names.from, names.to));
    host.made(made.id, 'select');
  };

  /** The item at a pointer, if it is one to connect to (an empty spot and the other refusals are the click's to say). */
  const hitId = (p: BoardPointer): string | null => view.hitTest(p.screen)?.id ?? null;

  const pointerCanPick = (id: string | null): boolean => {
    const page = view.page();
    return id !== null && source !== null && page !== null && checkTarget(page, source, id).ok;
  };

  const tool: BoardTool = {
    id: CONNECT_PICK_ID,
    cursor: 'pointer',
    hover: (p) => {
      if (source === null) return;
      const id = p === null ? null : hitId(p);
      show(pointerCanPick(id) ? id : null, false);
    },
    down: (p) => {
      if (source === null || p.button !== 0) return false;
      press = { screen: p.screen };
      return true;
    },
    up: (p) => {
      const down = press;
      press = null;
      if (source === null || down === null) return;
      // A drag is not a pick (it pans on a touch screen, or the pointer slipped): nothing happens.
      if (Math.hypot(p.screen.x - down.screen.x, p.screen.y - down.screen.y) >= DRAG_START_PX) return;
      const id = hitId(p);
      if (id === null) {
        stop('cancel');
        return;
      }
      choose(id);
    },
    cancel: () => {
      press = null;
    },
    key: (e, v) => {
      if (source === null || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === 'Escape') {
        stop('cancel');
        v.element.focus({ preventScroll: true });
        return true;
      }
      const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey);
      const previous = e.key === 'ArrowLeft' || e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
      if (next || previous) {
        // The board's own Tab (walking the selection) must not run as well.
        e.stopImmediatePropagation();
        const page = v.page();
        const from = source ?? '';
        const held = v.held?.();
        if (cachedOrder === null || cachedOrder.page !== page || cachedOrder.source !== from || cachedOrder.held !== held) {
          // Not what the agent added and the playback has not reached: there is nothing to see there.
          cachedOrder = { page, source: from, held, ids: pickOrder(page ?? { items: [] }, from, boxesOf()).filter((id) => held?.has(id) !== true) };
        }
        const id = stepPick(cachedOrder.ids, shown, next ? 1 : -1);
        if (id === null) {
          host.announce?.(PICK_NONE_YET);
          return true;
        }
        show(id, true);
        reveal(id);
        return true;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (shown === null) {
          host.announce?.(PICK_NONE_YET);
          return true;
        }
        choose(shown);
        return true;
      }
      return false;
    },
    drawOverlay: (ctx, v) => {
      if (source === null) return;
      const theme = host.theme();
      const from = frameOf(source);
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.fillStyle = theme.accent;
      if (from !== undefined) {
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        strokePolygon(ctx, v, frameCorners(from));
      }
      const target = shown === null ? undefined : frameOf(shown);
      if (target !== undefined) {
        ctx.setLineDash([]);
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = 0.12;
        ctx.beginPath();
        frameCorners(target).forEach((pt, i) => {
          const s = v.toScreen(pt);
          if (i === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        strokePolygon(ctx, v, frameCorners(target));
      }
      ctx.restore();
    },
  };

  /** Each item's frame as the view draws it, for the reading order. */
  const boxesOf = (): ReadonlyMap<string, { x: number; y: number; w: number; h: number }> => {
    const out = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const item of view.page()?.items ?? []) {
      const frame = frameOf(item.id);
      if (frame !== undefined) out.set(item.id, { x: frame.x, y: frame.y, w: frame.w, h: frame.h });
    }
    return out;
  };

  return {
    tool,
    start: (fromId) => {
      if (host.readOnly()) {
        say(READ_ONLY_SENTENCE);
        return false;
      }
      const item = view.item(fromId);
      if (item === undefined || !connectable(item.type)) return false;
      stop('quiet');
      source = fromId;
      sourcePage = view.page()?.id ?? null;
      shown = null;
      cachedOrder = null;
      banner = mountBanner();
      view.requestOverlay();
      host.announce?.(`${deps.coarse ? PICK_SENTENCE_TOUCH : `${PICK_SENTENCE} ${PICK_KEYS_SENTENCE}`}`);
      return true;
    },
    stop,
    active: () => source !== null,
    refresh: () => {
      if (source === null) return;
      const page = view.page();
      if (host.readOnly()) {
        stop('quiet');
        return;
      }
      // Another page: the mode ends. The item gone (the agent removed it): it ends and says so. A different tool picked ended it already.
      if (page === null || page.id !== sourcePage) {
        stop('quiet');
        return;
      }
      if (!page.items.some((item) => item.id === source)) {
        stop('quiet');
        say(PICK_GONE, 'info');
        return;
      }
      if (view.tool() !== CONNECT_PICK_ID) stop('quiet');
    },
    controls: (items, start) => {
      if (!canStartFrom(items)) return [];
      const [item] = items;
      return [{ key: 'connect', text: CONNECT_LABEL, aria: CONNECT_ARIA, title: CONNECT_TITLE, icon: 'connector', run: () => start(item.id) }];
    },
    dispose: () => stop('quiet'),
  };
};
