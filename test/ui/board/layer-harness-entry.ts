// Visual harness only (scenario whiteboard-clear-layer): lays the board over the REAL canvas wall the page has open, as a
// clear layer that shares the wall's input, with a tool list shaped like the canvas's. It proves the whiteboard's options
// (`transparent`, `input`, `allowed`, `keys`, `ToolSet`) before the canvas uses them; it is not the canvas's own row.
// Exposed as `window.__wbl`. Not shipped: bundled by the scenario itself.

import { applyOps } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { toolKeys } from '../../../src/ui/model/board/tools/tool-keys.ts';
import { initialChromeState } from '../../../src/ui/whiteboard/chrome/chrome.ts';
import { mountFormatRow } from '../../../src/ui/whiteboard/chrome/format-row.ts';
import { palettesFor } from '../../../src/ui/whiteboard/chrome/palettes.ts';
import type { ChromeActions, ChromeState, ToolId } from '../../../src/ui/whiteboard/chrome/port.ts';
import { mountToolbar } from '../../../src/ui/whiteboard/chrome/toolbar.ts';
import { BOARD_TOOL_SET, SHAPES, type ToolSet } from '../../../src/ui/whiteboard/chrome/toolbar-model.ts';
import { createBoardView } from '../../../src/ui/whiteboard/render/board-surface.ts';
import type { BoardView } from '../../../src/ui/whiteboard/render/board-view-types.ts';
import { createBoardTools, type BoardTools } from '../../../src/ui/whiteboard/tools/board-tools.ts';

const SET: ToolSet = {
  label: 'Canvas tools',
  tools: [
    { id: 'select', label: 'Select', key: 'V', icon: 'cursor', edits: false },
    { id: 'hand', label: 'Hand', key: 'H', icon: 'hand', edits: false },
    { id: 'text', label: 'Text', key: 'T', icon: 'text', edits: true },
    { id: 'draw', label: 'Pencil', key: 'Shift+P', icon: 'draw', edits: true },
    { id: 'eraser', label: 'Eraser', key: 'E', icon: 'eraser', edits: true },
    { id: 'shape', label: 'Shapes', key: 'R', icon: 'shape-rect', edits: true },
    { id: 'connector', label: 'Arrow', key: 'Shift+L', icon: 'connector', edits: true, options: false },
    { id: 'table', label: 'Table', key: 'Shift+T', icon: 'table', edits: true },
  ],
  rail: { narrow: ['select', 'text', 'draw', 'shape'], regular: ['select', 'text', 'draw', 'shape'], wide: ['select', 'hand', 'text', 'draw', 'shape'] },
  shapes: SHAPES.map((shape) => ({ ...shape, key: '' })),
  connectors: [],
  ask: BOARD_TOOL_SET.ask,
  insert: { label: 'Add', icon: 'plus', entries: () => [{ id: 'screen', label: 'Screen' }, { id: 'link', label: 'Link card' }], pick: (id) => void harness.log.push(`insert:${id}`) },
};

type Harness = {
  view: BoardView | null;
  tools: BoardTools | null;
  log: string[];
  items: () => BoardItem[];
  mount: (items: BoardItem[], layout: ChromeState['layout'], width: number) => void;
};

const readCamera = (world: HTMLElement): { x: number; y: number; scale: number } => {
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(world.style.transform);
  return m === null ? { x: 0, y: 0, scale: 1 } : { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
};

const harness: Harness = {
  view: null,
  tools: null,
  log: [],
  items: () => [],
  mount: (items, layout, width) => {
    const wall = document.querySelector<HTMLElement>('.dc-wall');
    const world = wall?.querySelector<HTMLElement>('.dc-wall-world');
    if (!wall || !world) throw new Error('No wall is open.');
    let board = { schema: 'design-chamber/board@1', pages: [{ id: 'wall', title: 'Wall', items }] } as unknown as BoardFile;
    harness.items = () => [...(board.pages[0]?.items ?? [])];

    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    world.after(host);

    const commit = (ops: BoardOp[], label: string): void => {
      harness.log.push(label);
      board = applyOps(board, ops).board;
      const page = board.pages[0];
      if (page) view.setPage(page);
      update({});
    };
    let tools: BoardTools | null = null;
    const view: BoardView = createBoardView(host, {
      transparent: true,
      input: {
        target: wall,
        wants: (at, event) => !(event.target instanceof Element && event.target.closest('button, .dc-label, .dc-pin, .dc-minimap') !== null) && view.catches?.(at, event) === true,
      },
      onOps: (ops, label) => commit(ops, label),
      onDelete: (ids) => tools?.deleteItems(ids),
      onDuplicate: (ids, offset) => tools?.duplicateItems(ids, offset),
      onActivate: (id, at) => tools?.activate(id, at),
      onSelectionChange: () => update({}),
      onContextMenu: () => void harness.log.push('menu'),
      onSchemeChange: (scheme) => update({ palettes: palettesFor(scheme) }),
    });
    harness.view = view;
    const allowed = new Set<ToolId>(SET.tools.map((tool) => tool.id));
    tools = createBoardTools({ view, commit, allowed, keys: toolKeys(SET), gridOn: () => false, onToolChange: (tool, option) => update({ tool, ...(tool === 'shape' ? { shape: option as ChromeState['shape'] } : {}) }) });
    harness.tools = tools;

    // The bars, in the whiteboard's own chrome box over the wall.
    const chrome = document.createElement('div');
    chrome.className = 'dc-wb-chrome';
    chrome.dataset.layout = layout;
    chrome.dataset.width = width < 360 ? 'narrow' : width < 440 ? 'regular' : 'wide';
    const bottom = document.createElement('div');
    bottom.className = 'dc-wb-bottom';
    bottom.style.gridRow = '3';
    chrome.append(bottom);
    const noop = (): void => undefined;
    const actions = {
      setTool: (tool: ToolId, option?: ChromeState['shape'] | ChromeState['connector']) => tools?.setTool(tool, option),
      focusBoard: () => view.element.focus({ preventScroll: true }),
      setDraw: (patch: Parameters<BoardTools['setDraw']>[0]) => {
        tools?.setDraw(patch);
        update(tools === null ? {} : { draw: tools.draw() });
      },
      applyOps: (ops: BoardOp[], label: string) => commit(ops, label),
      applyStyle: (patch: Parameters<BoardTools['applyStyle']>[0]) => tools?.applyStyle(patch),
      setRoute: (route: Parameters<BoardTools['setRoute']>[0]) => tools?.setRoute(route),
      swapShape: (choice: ChromeState['shape']) => tools?.swapShape(choice),
      toggleAsk: () => void harness.log.push('ask'),
      duplicateSelection: noop,
      deleteSelection: () => tools?.deleteItems(view.selection()),
    } as unknown as ChromeActions;
    let state: ChromeState = { ...initialChromeState(layout, 'edit'), width, palettes: palettesFor(view.scheme()), loading: false };
    const appRoot = (): HTMLElement => document.querySelector<HTMLElement>('.dc-app') ?? document.body;
    const row = mountFormatRow(actions, appRoot, state, false, SET);
    const bar = mountToolbar(actions, state, false, appRoot, SET);
    const update = (patch: Partial<ChromeState>): void => {
      state = { ...state, ...patch, selection: { items: view.selection().map((id) => view.item(id)).filter((item): item is BoardItem => item !== undefined) } };
      row.update(state);
      bar.update(state);
    };
    bottom.append(row.el, bar.el);
    const stage = wall.parentElement;
    if (stage && getComputedStyle(stage).position === 'static') stage.style.position = 'relative';
    stage?.append(chrome);

    const page = board.pages[0];
    if (page) view.setPage(page, { grid: 'none' });
    // The wall writes its transform; the layer draws in that same frame.
    const follow = (): void => view.setCamera(readCamera(world), { now: true });
    follow();
    new MutationObserver(follow).observe(world, { attributes: true, attributeFilter: ['style'] });
  },
};

(window as Window & { __wbl?: Harness }).__wbl = harness;
