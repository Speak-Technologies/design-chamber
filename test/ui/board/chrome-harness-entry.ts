// Visual harness only (scenario whiteboard-chrome): mounts E1's board view with this slice's chrome and a11y tree over
// the panel or page guest, and plays the editor's part with a small fake: pages, an undo stack of snapshots, formatting
// operations, notices and comments. Exposed as `window.__wbc` for the scenario. Not shipped: the scenario bundles it.
//
// What is real here: the board view (E1), the chrome (toolbar, formatting row, page strip, controls, notices, pins,
// empty hint, loading veil), the accessibility tree and the view adapter (zoom, fit, Select, Hand). What is fake: the
// doc (no sync, no service), the other tools (a pick only moves the pressed mark), and every notice's outcome.

import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import type { BoardItem, BoardOp, BoardPage } from '../../../src/shared/board/schema.ts';
import { mountA11yTree, type A11yTree } from '../../../src/ui/whiteboard/a11y-tree.ts';
import { initialChromeState, mountBoardChrome, type BoardChrome } from '../../../src/ui/whiteboard/chrome/chrome.ts';
import type { BoardLayout, ChromeActions, ChromeMode, ChromeNotice, ChromeState, Palettes, ToolId } from '../../../src/ui/whiteboard/chrome/port.ts';
import { viewActions, viewPinHost } from '../../../src/ui/whiteboard/chrome/view-adapter.ts';
import { createBoardView } from '../../../src/ui/whiteboard/render/board-surface.ts';
import type { BoardView } from '../../../src/ui/whiteboard/render/board-view-types.ts';
import { comment, hostilePageOf, HOSTILE_STRINGS } from './chrome-fixtures.ts';
import { demoPage } from './fixtures.ts';

const win = window as Window & { __wbc?: Harness };

// The palette's two renderings, as content colours (the scene's own palette replaces these when it lands).
const BLOCK: Array<[string, string, string, string]> = [
  ['yellow', 'Yellow', '#ffe58a', '#6e5a12'],
  ['orange', 'Orange', '#ffc48a', '#7a4410'],
  ['pink', 'Pink', '#ffb3cf', '#7a2a4c'],
  ['green', 'Green', '#b6e8a6', '#2f5f23'],
  ['blue', 'Blue', '#a9d1ff', '#1f4d80'],
  ['purple', 'Purple', '#d2b8ff', '#4a2f80'],
  ['gray', 'Gray', '#d4d4d8', '#4a4a52'],
  ['white', 'White', '#ffffff', '#2b2b30'],
];
const INK: Array<[string, string, string, string]> = [
  ['ink', 'Ink', '#1f1f23', '#ececf1'],
  ['terracotta', 'Terracotta', '#b5472d', '#e8876b'],
  ['blue', 'Blue', '#1f5fbf', '#7fb0ff'],
  ['green', 'Green', '#2a7a3b', '#7fd18f'],
  ['purple', 'Purple', '#6a3fc0', '#b79bff'],
  ['white', 'White', '#ffffff', '#ffffff'],
];

const palettes = (dark: boolean): Palettes => ({
  block: BLOCK.map(([name, label, light, night]) => ({ name, label, css: dark ? night : light })),
  ink: INK.map(([name, label, light, night]) => ({ name, label, css: dark ? night : light })),
});

type Log = { calls: Array<{ name: string; args: unknown[] }> };

type Harness = {
  view: BoardView | null;
  chrome: BoardChrome | null;
  log: Log;
  /** The fake editor's current page. */
  page: () => BoardPage | null;
  mount: (options: { page?: 'demo' | 'hostile' | 'empty'; layout: BoardLayout; mode: ChromeMode; loading?: boolean; coarse?: boolean }) => void;
  patch: (patch: Partial<ChromeState>) => void;
  notice: (notice: ChromeNotice) => void;
  boardRect: () => { x: number; y: number; w: number; h: number } | null;
  unmount: () => void;
};

const record = (log: Log, name: string, ...args: unknown[]): void => {
  log.calls.push({ name, args });
};

const applySet = (page: BoardPage, ops: readonly BoardOp[]): BoardPage => {
  const items = page.items.map((item) => {
    const mine = ops.filter((op): op is Extract<BoardOp, { op: 'set' }> => op.op === 'set' && op.id === item.id);
    if (mine.length === 0) return item;
    const next: Record<string, unknown> = { ...item };
    for (const op of mine) for (const [key, value] of Object.entries(op.props)) if (value === null) delete next[key];
      else next[key] = value;
    return next as BoardItem;
  });
  return { ...page, items };
};

const COMMENTS = (pageId: string): TypedComment[] => [
  comment('c1', { kind: 'item', page: pageId, id: 'st_1', rect: { x: 80, y: 120, w: 200, h: 200 }, point: { x: 0.9, y: 0.1 }, text: 'Pricing tiers' }),
  comment('c2', { kind: 'item', page: pageId, id: 'st_3', rect: { x: 560, y: 120, w: 200, h: 200 }, point: { x: 0.9, y: 0.1 }, text: 'Ask five customers about churn' }, { body: 'Who are the five?', status: 'sent' }),
  comment('c3', { kind: 'item', page: pageId, id: 'gone_item', rect: { x: 900, y: 480, w: 100, h: 60 }, point: { x: 0.5, y: 0.5 }, text: 'Removed note' }, { body: 'Where did this go?' }),
];

let host: HTMLElement | null = null;
let a11y: A11yTree | null = null;

const harness: Harness = {
  view: null,
  chrome: null,
  log: { calls: [] },
  page: () => harness.view?.page() ?? null,
  boardRect: () => {
    const r = harness.view?.element.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  },
  mount: ({ page: which = 'demo', layout, mode, loading = false, coarse = false }) => {
    harness.unmount();
    harness.log = { calls: [] };
    const doc = document;
    const dark = getComputedStyle(doc.documentElement).colorScheme.includes('dark');
    host = doc.createElement('div');
    host.className = 'dc-app dc-wb-view dc-wb-harness';
    host.style.cssText = 'position:fixed;inset:0;z-index:10;display:flex;background:var(--oc-bg)';
    doc.body.append(host);

    let page: BoardPage = which === 'hostile' ? hostilePageOf('<img src=x onerror=window.__pwned=1> Ideas') : which === 'empty' ? { id: 'p_empty', title: 'Ideas', items: [] } : demoPage();
    const pages: Array<{ id: string; title: string; depth: number }> = [
      { id: page.id, title: page.title, depth: 0 },
      { id: 'p_risks', title: 'Risks', depth: 0 },
      { id: 'p_plans', title: 'Plans and a much longer page name that has to be cut', depth: 0 },
    ];
    const history: BoardPage[] = [];
    const future: BoardPage[] = [];

    const setPage = (next: BoardPage): void => {
      page = next;
      view.setPage(page);
      syncSelection();
      a11y?.update();
    };
    const commit = (next: BoardPage): void => {
      history.push(page);
      future.length = 0;
      setPage(next);
      chrome.update({ canUndo: true, canRedo: false, empty: next.items.length === 0 });
    };
    const itemsOf = (ids: readonly string[]): BoardItem[] => ids.map((id) => view.item(id)).filter((item): item is BoardItem => item !== undefined);
    const syncSelection = (): void => {
      chrome.update({ selection: { items: itemsOf(view.selection()) } });
      a11y?.update();
    };

    const onTool = (tool: ToolId, option?: string): void => {
      record(harness.log, 'tool', tool, option);
      chrome.update({ tool, ...(tool === 'shape' && option ? { shape: option as ChromeState['shape'] } : {}), ...(tool === 'connector' && option ? { connector: option as ChromeState['connector'] } : {}) });
    };

    const view: BoardView = createBoardView(host, {
      onOps: (ops) => commit(applySet(page, ops)),
      onDelete: (ids) => commit({ ...page, items: page.items.filter((item) => !ids.includes(item.id)) }),
      onSelectionChange: () => syncSelection(),
      onCameraChange: (camera) => {
        chrome.update({ zoom: camera.scale });
        chrome.refreshPins();
        a11y?.update();
      },
    });
    harness.view = view;

    const parts = viewActions(view, onTool);
    const actions: ChromeActions = {
      ...parts,
      setTool: (tool, option) => {
        parts.setTool(tool, option);
        if (tool === 'select' || tool === 'hand') chrome.update({ tool });
      },
      undo: () => {
        const back = history.pop();
        if (!back) return;
        future.push(page);
        setPage(back);
        chrome.update({ canUndo: history.length > 0, canRedo: true });
      },
      redo: () => {
        const forward = future.pop();
        if (!forward) return;
        history.push(page);
        setPage(forward);
        chrome.update({ canUndo: true, canRedo: future.length > 0 });
      },
      selectPage: (id) => {
        record(harness.log, 'selectPage', id);
        chrome.update({ pageId: id });
      },
      addPage: () => {
        const id = `p_new${pages.length}`;
        pages.push({ id, title: `Page ${pages.length + 1}`, depth: 0 });
        record(harness.log, 'addPage', id);
        chrome.update({ pages: [...pages], pageId: id });
      },
      renamePage: (id, title) => {
        record(harness.log, 'renamePage', id, title);
        const entry = pages.find((p) => p.id === id);
        if (entry) entry.title = title;
        chrome.update({ pages: pages.map((p) => ({ ...p })) });
      },
      deletePage: (id) => {
        record(harness.log, 'deletePage', id);
        const at = pages.findIndex((p) => p.id === id);
        if (at >= 0 && pages.length > 1) pages.splice(at, 1);
        chrome.update({ pages: pages.map((p) => ({ ...p })), pageId: pages[Math.max(0, at - 1)]?.id ?? null });
      },
      movePage: (id, direction) => {
        record(harness.log, 'movePage', id, direction);
        const at = pages.findIndex((p) => p.id === id);
        const to = direction === 'earlier' ? at - 1 : at + 1;
        const moved = pages[at];
        const other = pages[to];
        if (!moved || !other) return;
        pages[at] = other;
        pages[to] = moved;
        chrome.update({ pages: pages.map((p) => ({ ...p })) });
      },
      applyOps: (ops, label) => {
        record(harness.log, 'applyOps', label, ops);
        commit(applySet(page, ops));
      },
      askAgent: () => record(harness.log, 'askAgent', view.selection()),
      openComment: (id) => record(harness.log, 'openComment', id),
      retrySave: () => {
        record(harness.log, 'retrySave');
        chrome.update({ save: { kind: 'saving' } });
        setTimeout(() => chrome.update({ save: { kind: 'saved' } }), 300);
      },
      showChange: (id) => {
        record(harness.log, 'showChange', id);
        view.setSelection(['st_2', 'st_3']);
      },
      undoAgentChange: (id) => {
        record(harness.log, 'undoAgentChange', id);
        chrome.update({ notices: [{ kind: 'agent-undone', id: 'undone', count: 14 }] });
      },
      useMine: (id, itemId) => {
        record(harness.log, 'useMine', id, itemId);
        // One clash settled leaves the notice and its other clashes; the last one (or "for all") closes it.
        const notices = chrome.state().notices.flatMap((n): ChromeNotice[] => {
          if (n.id !== id) return [n];
          if (n.kind !== 'agent-change' || itemId === null) return [];
          const rest = n.clashes.filter((c) => c.id !== itemId);
          return rest.length === 0 ? [] : [{ ...n, clashes: rest }];
        });
        chrome.update({ notices });
      },
      askToFix: (id) => record(harness.log, 'askToFix', id),
      restoreLastGood: (id) => record(harness.log, 'restoreLastGood', id),
      putBack: (id) => record(harness.log, 'putBack', id),
      restoreBeforeAgent: (id) => record(harness.log, 'restoreBeforeAgent', id),
      dismissNotice: (id) => {
        record(harness.log, 'dismissNotice', id);
        chrome.update({ notices: chrome.state().notices.filter((n) => n.id !== id) });
      },
      ...(mode === 'view' && layout !== 'page' ? { openInPage: () => record(harness.log, 'openInPage') } : {}),
    };

    const chrome = mountBoardChrome({
      actions,
      initial: {
        ...initialChromeState(layout, mode),
        pages: [...pages],
        pageId: pages[0]?.id ?? null,
        palettes: palettes(dark),
        comments: COMMENTS(page.id),
        empty: page.items.length === 0,
        loading,
        thumbnailUrl: null,
      },
      pinLayer: view.domLayer,
      pinHost: viewPinHost(view),
      popupHost: host,
      coarse,
    });
    harness.chrome = chrome;
    host.append(chrome.el);
    a11y = mountA11yTree(view);
    view.setPage(page, { grid: 'dots', readOnly: mode === 'view' });
    view.element.focus();
    chrome.update({ zoom: view.camera().scale });
    a11y.update();
  },
  patch: (patch) => harness.chrome?.update(patch),
  notice: (notice) => {
    const chrome = harness.chrome;
    if (!chrome) return;
    chrome.update({ notices: [...chrome.state().notices.filter((n) => n.id !== notice.id), notice] });
  },
  unmount: () => {
    a11y?.dispose();
    a11y = null;
    harness.chrome?.dispose();
    harness.chrome = null;
    harness.view?.dispose();
    harness.view = null;
    host?.remove();
    host = null;
  },
};

win.__wbc = harness;
export { HOSTILE_STRINGS };
