// Visual harness only (scenario whiteboard-mindmap): mounts the board view with the tools (the mind map controller
// among them) and the screen reader's mirror over the panel or page guest, and plays the doc's part with the shared
// operations: every transaction is applied with `applyOps` and pushed on an undo stack with `invertOps`, so the
// scenario can check that each mind map gesture is one undo step. Exposed as `window.__wbm`. Not shipped: bundled by
// the scenario itself.

import { applyOps, invertOps } from '../../../../src/shared/board/ops.ts';
import type { BoardFile, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { mapGeometry, type MapGeometry } from '../../../../src/ui/model/board/mindmap/geometry.ts';
import { mountA11yTree, type A11yTree } from '../../../../src/ui/whiteboard/a11y-tree.ts';
import { createBoardView } from '../../../../src/ui/whiteboard/render/board-surface.ts';
import type { BoardView } from '../../../../src/ui/whiteboard/render/board-view-types.ts';
import { createBoardTools, type BoardTools } from '../../../../src/ui/whiteboard/tools/board-tools.ts';
import { bigPage, demoPage, hostilePage, layoutsPage } from './fixtures.ts';

type Step = { label: string; ops: BoardOp[]; undo: BoardOp[] };
type Name = 'demo' | 'layouts' | 'big' | 'hostile' | 'empty';

type Harness = {
  view: BoardView | null;
  tools: BoardTools | null;
  a11y: A11yTree | null;
  board: BoardFile | null;
  log: Step[];
  redo: Step[];
  tool: { id: string; option: string } | null;
  announced: string[];
  asked: string[];
  /** Everything the screen reader's live region said (the session's, not reset by a mount). */
  spoken: string[];
  skipped: number;
  mount: (name: Name) => void;
  page: () => BoardPage | null;
  map: (id: string) => unknown;
  /** Where a map's topics are drawn (the controller's own geometry). */
  geometry: (id: string) => MapGeometry | null;
  undo: () => boolean;
  redoStep: () => boolean;
  unmount: () => void;
};

const win = window as Window & { __wbm?: Harness };

const pages: Record<Name, () => BoardPage> = {
  demo: demoPage,
  layouts: layoutsPage,
  big: bigPage,
  hostile: hostilePage,
  empty: () => ({ id: 'p_empty', title: 'Empty', items: [] }),
};

let host: HTMLElement | null = null;

const commitTo = (ops: readonly BoardOp[]): BoardOp[] => {
  const board = harness.board;
  if (!board) return [];
  const undo = invertOps(board, ops);
  const result = applyOps(board, ops);
  harness.skipped += result.skipped.length;
  harness.board = result.board;
  const page = result.board.pages[0];
  if (page) harness.view?.setPage(page);
  harness.a11y?.update();
  return undo;
};

const harness: Harness = {
  view: null,
  tools: null,
  a11y: null,
  board: null,
  log: [],
  redo: [],
  tool: null,
  announced: [],
  asked: [],
  spoken: [],
  skipped: 0,
  mount: (name) => {
    harness.unmount();
    harness.log = [];
    harness.redo = [];
    harness.announced = [];
    harness.asked = [];
    harness.skipped = 0;
    host = document.createElement('div');
    // Under the kit's popups (z-index 50), so the map's ⋯ menu shows above the board.
    host.style.cssText = 'position:fixed;inset:0;z-index:40;display:flex';
    (document.querySelector('.dc-app') ?? document.body).append(host);
    const page = pages[name]();
    harness.board = { schema: 'design-chamber/board@1', pages: [page] } as BoardFile;
    let tools: BoardTools | null = null;
    const commit = (ops: BoardOp[], label: string): void => {
      const undo = commitTo(ops);
      harness.log.push({ label, ops, undo });
      harness.redo = [];
    };
    const view = createBoardView(host, {
      onOps: (ops, label) => commit(ops, label),
      onDelete: (ids) => tools?.deleteItems(ids),
      onDuplicate: (ids, offset) => tools?.duplicateItems(ids, offset),
      onActivate: (id, world) => tools?.activate(id, world),
      onSelectionChange: () => harness.a11y?.update(),
      onCameraChange: () => harness.a11y?.update(),
    });
    tools = createBoardTools({
      view,
      commit,
      onToolChange: (tool, option) => {
        harness.tool = { id: tool, option };
      },
      onAsk: (prompt) => harness.asked.push(prompt ?? ''),
      announce: (text) => harness.announced.push(text),
    });
    harness.view = view;
    harness.tools = tools;
    view.setPage(page, { grid: 'dots' });
    harness.a11y = mountA11yTree(view, { mindmap: tools.mindmap });
    for (const live of view.element.querySelectorAll('[aria-live]')) {
      new MutationObserver(() => {
        const text = live.textContent ?? '';
        if (text !== '') harness.spoken.push(text);
      }).observe(live, { childList: true, characterData: true, subtree: true });
    }
    view.element.focus();
  },
  page: () => harness.board?.pages[0] ?? null,
  map: (id) => JSON.parse(JSON.stringify(harness.board?.pages[0]?.items.find((item) => item.id === id) ?? null)),
  geometry: (id) => {
    const item = harness.view?.item(id);
    return item !== undefined && item.type === 'mindmap' ? mapGeometry(item) : null;
  },
  undo: () => {
    const step = harness.log.pop();
    if (!step) return false;
    const redo = commitTo(step.undo);
    harness.redo.push({ label: step.label, ops: step.undo, undo: redo });
    return true;
  },
  redoStep: () => {
    const step = harness.redo.pop();
    if (!step) return false;
    const undo = commitTo(step.undo);
    harness.log.push({ label: step.label, ops: step.undo, undo });
    return true;
  },
  unmount: () => {
    harness.a11y?.dispose();
    harness.a11y = null;
    harness.tools?.dispose();
    harness.tools = null;
    harness.view?.dispose();
    harness.view = null;
    host?.remove();
    host = null;
  },
};

win.__wbm = harness;
