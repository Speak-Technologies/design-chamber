// Visual harness only (scenario whiteboard-render-e1): mounts the board view over the panel or page guest, with the
// host theme the harness sets, and plays the doc's part (ops applied to the page, which comes back through
// `setPage`). Exposed as `window.__wb` for the scenario. Not shipped: bundled by the scenario itself.

import type { BoardItem, BoardOp, BoardPage } from '../../../src/shared/board/schema.ts';
import { createBoardView } from '../../../src/ui/whiteboard/render/board-surface.ts';
import type { BoardView } from '../../../src/ui/whiteboard/render/board-view-types.ts';
import { demoPage, hostilePage, referencePage } from './fixtures.ts';

type Log = { ops: Array<{ label: string; ops: BoardOp[] }>; deleted: string[][]; duplicated: Array<{ ids: string[]; dx: number; dy: number }>; activated: string[]; menus: Array<string | null>; selections: string[][] };

const applyOps = (page: BoardPage, ops: readonly BoardOp[]): BoardPage => {
  const items = [...page.items];
  const at = new Map(items.map((it, i) => [it.id, i]));
  for (const op of ops) {
    if (op.op === 'set') {
      const i = at.get(op.id) ?? -1;
      const item = items[i];
      if (i < 0 || !item) continue;
      const next: Record<string, unknown> = { ...item };
      for (const [k, v] of Object.entries(op.props)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      items[i] = next as BoardItem;
    } else if (op.op === 'remove') {
      const i = items.findIndex((it) => it.id === op.id);
      if (i >= 0) items.splice(i, 1);
      at.clear();
      items.forEach((it, j) => at.set(it.id, j));
    }
  }
  return { ...page, items };
};

const pages: Record<string, () => BoardPage> = { demo: demoPage, reference: () => referencePage(), hostile: hostilePage };

type Harness = {
  view: BoardView | null;
  page: BoardPage | null;
  log: Log;
  mount: (name: string, options?: { inFrame?: boolean; hidden?: boolean }) => void;
  /** Show a view mounted `hidden` (a tab coming to the front). */
  reveal: () => void;
  apply: (ops: BoardOp[]) => void;
  /** How long the last `setPage` after an operation took (ms). */
  setPageMs: number;
  longTasks: number[];
  rafCount: () => number;
  observers: () => { observe: number; disconnect: number };
  listeners: () => number;
  unmount: () => void;
};

const win = window as Window & { __wb?: Harness };

// Counters for the dispose check: animation frames asked for, observers connected, listeners on outside targets.
let rafs = 0;
const counts = { observe: 0, disconnect: 0 };
let outside = 0;
const watched = new Set<unknown>();
const watchWindow = (w: Window & typeof globalThis): void => {
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb) => {
    rafs += 1;
    return raf(cb);
  };
  for (const Ctor of [w.MutationObserver, w.ResizeObserver, MutationObserver, ResizeObserver]) {
    const proto = Ctor.prototype as { observe: (...a: unknown[]) => void; disconnect: () => void };
    const observe = proto.observe;
    const disconnect = proto.disconnect;
    if ((observe as { __wb?: boolean }).__wb) continue;
    const wrappedObserve = function (this: unknown, ...a: unknown[]): void {
      // Only observers on the frame's nodes count (the app around it has its own).
      if (a[0] instanceof w.Node || (a[0] as Node | undefined)?.ownerDocument === w.document) {
        counts.observe += 1;
        watched.add(this);
      }
      observe.apply(this, a);
    };
    (wrappedObserve as { __wb?: boolean }).__wb = true;
    proto.observe = wrappedObserve;
    proto.disconnect = function (this: unknown): void {
      if (watched.delete(this)) counts.disconnect += 1;
      disconnect.apply(this);
    };
  }
  const targets: EventTarget[] = [w, w.document, w.document.documentElement];
  if (w.document.fonts) targets.push(w.document.fonts);
  for (const t of targets) {
    const add = t.addEventListener.bind(t);
    const remove = t.removeEventListener.bind(t);
    t.addEventListener = (type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) => {
      outside += 1;
      add(type, l, o);
    };
    t.removeEventListener = (type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | EventListenerOptions) => {
      outside -= 1;
      remove(type, l, o);
    };
  }
};

let host: HTMLElement | null = null;
let frame: HTMLIFrameElement | null = null;

const harness: Harness = {
  view: null,
  page: null,
  log: { ops: [], deleted: [], duplicated: [], activated: [], menus: [], selections: [] },
  longTasks: [],
  mount: (name, options = {}) => {
    harness.unmount();
    const make = pages[name];
    if (!make) throw new Error(`No page ${name}`);
    let doc = document;
    if (options.inFrame) {
      // A frame of its own, so the dispose check counts only what the view added.
      frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483000';
      document.body.append(frame);
      const fdoc = frame.contentDocument;
      if (!fdoc || !frame.contentWindow) throw new Error('no frame');
      fdoc.body.style.margin = '0';
      const style = fdoc.createElement('style');
      style.textContent = '.dc-wb-surface{position:relative;flex:1;overflow:hidden;touch-action:none}.dc-wb-canvas{position:absolute;inset:0}.dc-wb-canvas-base{right:auto;bottom:auto;transform-origin:0 0}.dc-wb-dom-layer{position:absolute;inset:0;pointer-events:none}';
      fdoc.head.append(style);
      // Safe: a same-origin about:blank frame window has the full set of globals.
      watchWindow(frame.contentWindow as Window & typeof globalThis);
      doc = fdoc;
    }
    host = doc.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex';
    if (options.hidden) host.style.display = 'none';
    doc.body.append(host);
    harness.page = make();
    harness.view = createBoardView(host, {
      onOps: (ops, label) => {
        harness.log.ops.push({ label, ops });
        harness.apply(ops);
      },
      onDelete: (ids) => {
        harness.log.deleted.push([...ids]);
        harness.apply(ids.map((id) => ({ op: 'remove', id })));
      },
      onDuplicate: (ids, offset) => harness.log.duplicated.push({ ids: [...ids], ...offset }),
      onActivate: (id) => harness.log.activated.push(id),
      onContextMenu: (at) => harness.log.menus.push(at.id),
      onSelectionChange: (ids) => harness.log.selections.push([...ids]),
    });
    harness.view.setPage(harness.page, { grid: 'dots' });
    harness.view.element.focus();
  },
  reveal: () => {
    if (host) host.style.display = 'flex';
  },
  apply: (ops) => {
    if (!harness.page || !harness.view) return;
    harness.page = applyOps(harness.page, ops);
    const t = performance.now();
    harness.view.setPage(harness.page);
    harness.setPageMs = performance.now() - t;
  },
  setPageMs: 0,
  rafCount: () => rafs,
  observers: () => ({ ...counts }),
  listeners: () => outside,
  unmount: () => {
    harness.view?.dispose();
    harness.view = null;
    host?.remove();
    host = null;
    frame?.remove();
    frame = null;
  },
};

if (typeof PerformanceObserver === 'function') {
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) harness.longTasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: false });
  } catch {
    // No long task timing in this browser.
  }
}

win.__wb = harness;
