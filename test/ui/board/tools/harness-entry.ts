// Visual harness only (scenario whiteboard-tools): mounts the board view with the W1-E2 tools and the text editor
// over the panel or page guest, and plays the doc's part with the shared operations: every transaction is applied
// with `applyOps` and pushed on an undo stack with `invertOps`, so the scenario can check that a creation is one undo
// step. Exposed as `window.__wbt`. Not shipped: bundled by the scenario itself.

import { applyOps, invertOps } from '../../../../src/shared/board/ops.ts';
import type { BoardFile, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { createBoardView } from '../../../../src/ui/whiteboard/render/board-surface.ts';
import type { BoardView } from '../../../../src/ui/whiteboard/render/board-view-types.ts';
import { createBoardTools, type BoardTools } from '../../../../src/ui/whiteboard/tools/board-tools.ts';
import { demoPage } from '../fixtures.ts';

type Step = { label: string; ops: BoardOp[]; undo: BoardOp[] };

type Harness = {
  view: BoardView | null;
  tools: BoardTools | null;
  board: BoardFile | null;
  log: Step[];
  redo: Step[];
  tool: { id: string; option: string } | null;
  announced: string[];
  closes: Array<{ id: string | null; reason: string }>;
  skipped: number;
  mount: (name: 'demo' | 'empty') => void;
  page: () => BoardPage | null;
  undo: () => boolean;
  redoStep: () => boolean;
  unmount: () => void;
};

const win = window as Window & { __wbt?: Harness };

const emptyPage = (): BoardPage => ({ id: 'p_empty', title: 'Empty', items: [] });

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
  return undo;
};

const harness: Harness = {
  view: null,
  tools: null,
  board: null,
  log: [],
  redo: [],
  tool: null,
  announced: [],
  closes: [],
  skipped: 0,
  mount: (name) => {
    harness.unmount();
    harness.log = [];
    harness.redo = [];
    harness.announced = [];
    harness.closes = [];
    harness.skipped = 0;
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex';
    // Inside the app root, as on the board page, so the spacing and radius tokens (set on .dc-app) apply.
    (document.querySelector('.dc-app') ?? document.body).append(host);
    const page = name === 'empty' ? emptyPage() : demoPage();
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
      onActivate: (id) => tools?.activate(id),
    });
    tools = createBoardTools({
      view,
      commit,
      onToolChange: (tool, option) => {
        harness.tool = { id: tool, option };
      },
      announce: (text) => harness.announced.push(text),
      onEditorClose: (id, reason) => harness.closes.push({ id, reason }),
    });
    harness.view = view;
    harness.tools = tools;
    view.setPage(page, { grid: 'dots' });
    view.element.focus();
  },
  page: () => harness.board?.pages[0] ?? null,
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
    harness.tools?.dispose();
    harness.tools = null;
    harness.view?.dispose();
    harness.view = null;
    host?.remove();
    host = null;
  },
};

win.__wbt = harness;
