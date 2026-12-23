// The board's tools (WP-W1-E2): Select and Hand (the view's own), Sticky note, Text, the four W1 shapes, Section, Line
// and Connector, their letters, the text editor, and the operations behind delete, duplicate and style changes. The
// editor around the board makes one of these per board view and wires the view's callbacks to it:
//
//   const tools = createBoardTools({ view, commit, onToolChange });
//   createBoardView(host, { onActivate: tools.activate, onDelete: tools.deleteItems, onDuplicate: tools.duplicateItems, ... })
//
// Every change leaves through `commit` as one transaction (one undo step) with words for it. The Mind map tool and the
// topics inside a map are the mind map controller's (mindmap/controller.ts, W4); the Table tool and the cells inside a
// table are the table controller's (table.ts, W2). Draw, Eraser and Stickers are here too (W3: draw.ts, eraser.ts,
// stickers.ts); Comment and Ask the agent belong to the editor (`onOtherTool`, `onAsk`).

import { pointAlong } from '../../../shared/board/scene/shapes.ts';
import type { BoardConnectorRoute, BoardFile, BoardItem, BoardOp, BoardWidgetKind } from '../../../shared/board/schema.ts';
import { DEFAULT_DRAW, withDraw, type DrawState } from '../../model/board/draw-model.ts';
import { isMenuShape, swapOps } from '../../model/board/shapes-menu-model.ts';
import { stickerTiles } from '../../model/board/sticker-model.ts';
import { newEmojiOps } from '../../model/board/emoji-model.ts';
import { newWidgetOps, WIDGET_WORDS } from '../../model/board/widget-model.ts';
import { centerOf, roundUnit, type Box, type Point } from '../../model/board/geometry.ts';
import { pageTopicIds, remintMapCopies } from '../../model/board/mindmap/edits.ts';
import { newItemOps, pageTaken, type ToolItem } from '../../model/board/tools/create.ts';
import { deleteOps, duplicateOps } from '../../model/board/tools/item-ops.ts';
import { applyStyleOps, DEFAULT_TOOL_STYLE, rememberStyle, type StylePatch, type ToolStyle } from '../../model/board/tools/style.ts';
import { toolGate } from '../../model/board/tools/allowed.ts';
import { toolKeyAction, type ToolKeyAction } from '../../model/board/tools/tool-keys.ts';
import type { SceneLook } from '../../../shared/board/scene/build.ts';
import { darkLook, lightLook } from '../../../shared/board/scene/look.ts';
import type { ConnectorChoice, ExtraControl, ShapeChoice, ToolId } from '../chrome/port.ts';
import type { BoardTool, BoardView } from '../render/board-view-types.ts';
import { readChromeTheme, type ChromeTheme } from '../render/chrome-theme.ts';
import { forcedLook, systemColours } from '../render/forced-look.ts';
import { GRID_STEP } from '../render/grid.ts';
import { onBoard } from '../input/pointer-input.ts';
import { createTextEditor, type CloseReason, type KeptWords, type TextEditor, type TextEditorDeps } from '../text-editor/text-editor.ts';
import { createMindMap, type MindMapController, type MindMapDeps } from '../mindmap/controller.ts';
import { createBoxTool } from './box-tool.ts';
import { createConnectorTool } from './connector-tool.ts';
import { createConnectHandles } from './connect-handles.ts';
import { createConnectPick } from './connect-pick.ts';
import { createDrawTool } from './draw.ts';
import { createEraserTool } from './eraser.ts';
import { flowKeys } from './flow-keys.ts';
import { createStickerTool } from './stickers.ts';
import { createTableController, type TableController, type TableWas } from './table.ts';
import type { AfterMake, ToolHost } from './tool-host.ts';

export type BoardToolsDeps = {
  view: BoardView;
  /** One transaction (one undo step) and its words ("Add sticky note"). False when the board refused it (full). */
  commit: (ops: BoardOp[], label: string) => boolean | void;
  /** The tool changed (a letter, or back to Select once an item is made): the toolbar shows it. */
  onToolChange?: (tool: ToolId, option: ShapeChoice | ConnectorChoice) => void;
  /** A tool these tools leave to the editor around them (Comment). */
  onOtherTool?: (tool: ToolId) => void;
  /** A (Ask the agent); `prompt` fills the ask bar ("Ask the agent to expand this branch" from a mind map's ⋯). */
  onAsk?: (prompt?: string) => void;
  /** The board's id check (ids are unique across every page); default: this page's ids. */
  taken?: (id: string) => boolean;
  /** Whether the grid is on (new boxes snap to it). Default: on. */
  gridOn?: () => boolean;
  readOnly?: () => boolean;
  /**
   * The tools offered here (Select and Hand always are). Any other can't start, by a letter or from code, and the items
   * only they make are not edited, copied or added. Default: all of them. Paste and drop ask `toolGate(...).item`.
   */
  allowed?: ReadonlySet<ToolId>;
  /** The letters (`toolKeys` of another tool list). Default: the whiteboard's. A letter of a tool not offered is left alone. */
  keys?: ReadonlyMap<string, ToolKeyAction>;
  /** What the first new item of each kind and the first stroke look like. Default: the whiteboard's. */
  first?: { style: ToolStyle; draw: DrawState };
  /** The whole board now: words being typed are kept with the board their field opened on. */
  board?: () => BoardFile | null;
  /** Where a table's Cell colour box is mounted (the app root). */
  popupHost?: () => HTMLElement;
  /** A double-click on a picture: crop it (W2). */
  onCrop?: (id: string) => void;
  /** The board's look as the view draws it; default: the light or dark look by the host theme. */
  look?: () => SceneLook;
  /** A sentence for screen readers (the editor's limits, what a key did). */
  announce?: (text: string) => void;
  /** The text editor closed (`removed`: its item went away while it was open; `kept` holds what was typed). */
  onEditorClose?: (id: string | null, reason: CloseReason, kept?: KeptWords, words?: string) => void;
  /** A sticky just made closed with nothing typed in it: the editor takes it back if making it was the last step. */
  onBlankMade?: (id: string) => void;
  /** The agent removed the mind map topic being typed in (the map stays): its words and where it was. */
  onTopicGone?: MindMapDeps['onTopicGone'];
  /** A mind map topic just made closed with nothing typed: the editor takes it back if making it was the last step. */
  onBlankTopic?: MindMapDeps['onBlankTopic'];
  /** A sentence the user sees (a table cap, a copy that could not be made). */
  say?: (text: string, tone: 'info' | 'warning') => void;
  /** The agent removed the table whose cell was being typed in. */
  onTableGone?: (was: TableWas, kept: KeptWords, words: string) => void;
  /** A new table is on the board and its first cell is about to open. */
  onTablePlaced?: (frame: Box) => void;
  /** A touch screen: bigger grips and buttons on a table. */
  coarse?: boolean;
  /** The text editor's `reveal` and `onTyping`: where a field that starts typing must show, and typing on or off. */
  reveal?: TextEditorDeps['reveal'];
  /** A table's cell comes into view the same way. */
  revealCells?: boolean;
  onTyping?: TextEditorDeps['onTyping'];
};

export type BoardTools = {
  setTool: (tool: ToolId, option?: ShapeChoice | ConnectorChoice) => void;
  tool: () => ToolId;
  /** The next letter typed is the text of a shape just made from the keyboard, not a tool: whoever hears keys first leaves it alone. */
  typesNext: () => boolean;
  shape: () => ShapeChoice;
  connector: () => ConnectorChoice;
  /** The view's `onActivate`: a double-click (or a tap on the selected item) edits its text, title, label or topic. */
  activate: (id: string, world?: Point) => void;
  /** Open the editor on an item (Enter on the selection does this too). */
  edit: (id: string, caret?: 'end' | 'all') => void;
  /** The view's `onDelete`. */
  deleteItems: (ids: readonly string[]) => void;
  /** Where a connector's end is drawn now. */
  drawnEnd: (connector: BoardItem, end: 'from' | 'to') => Point | null;
  /** The view's `onDuplicate`. */
  duplicateItems: (ids: readonly string[], offset: { dx: number; dy: number }) => void;
  /** A style change on the selection (one undo step); the tools remember it for the next item. */
  applyStyle: (patch: StylePatch) => void;
  style: () => ToolStyle;
  /** The brush, width and colour of the next stroke; change one with `setDraw` (names the board offers, anything else is ignored). */
  draw: () => DrawState;
  setDraw: (patch: Partial<{ brush: string; width: string; color: string }>) => void;
  /** The sticker the Stickers tool places next. */
  sticker: () => string;
  pickSticker: (name: string) => void;
  /** How new connectors run (Connector tool; Line keeps straight). */
  route: () => BoardConnectorRoute;
  /** Set how new connectors run and re-route the selected connectors (one undo step). */
  setRoute: (route: BoardConnectorRoute) => void;
  /** Swap the selected shapes for another shape of the menu (one undo step; text, colours and connectors stay). */
  swapShape: (choice: ShapeChoice) => void;
  /** Put an emoji on the board, its middle at the middle of the view, selected (one undo step). False when it can't be placed. */
  placeEmoji: (char: string) => boolean;
  /** Put a built-in widget in the middle of the view, selected. Its id, or null when it can't be placed. */
  placeWidget: (kind: BoardWidgetKind) => string | null;
  /** Connect to…: click (or tap, or Tab and Enter) the item a new connector goes to. */
  connect: {
    /** Start from an item: the board shows the banner and waits for a pick. */
    start: (fromId: string) => void;
    stop: () => void;
    active: () => boolean;
    /** The board, page or selection changed: the mode ends when what it needs is gone. */
    refresh: () => void;
    /** The Connect to… button for the selected item's toolbar. */
    controls: (items: readonly BoardItem[]) => ExtraControl[];
  };
  editor: TextEditor;
  /** The topics inside mind maps: the selected topic, its keys, its text (the screen reader's tree reads it). */
  mindmap: MindMapController;
  /** Tables: the tool, the cells being edited, paste and copy in them. */
  table: TableController;
  dispose: () => void;
};

/** How long a made item may take to come back from the doc before the tools stop waiting to select it. */
const MADE_WAIT_MS = 3000;

const EDITABLE = new Set(['sticky', 'text', 'shape', 'section', 'connector']);


export const createBoardTools = (deps: BoardToolsDeps): BoardTools => {
  const view = deps.view;
  const doc = view.element.ownerDocument;
  const win = doc.defaultView ?? window;
  const readOnly = (): boolean => deps.readOnly?.() === true;
  const gate = toolGate(deps.allowed);
  /** Ctrl+arrow and the connect dots make shapes and connectors. */
  const flows = gate.tool('shape') && gate.tool('connector');
  let current: ToolId = 'select';
  let shape: ShapeChoice = 'rect';
  let connector: ConnectorChoice = 'connector';
  let style: ToolStyle = deps.first?.style ?? DEFAULT_TOOL_STYLE;
  let draw: DrawState = deps.first?.draw ?? DEFAULT_DRAW;
  let sticker = stickerTiles()[0]?.name ?? 'heart';
  let route: BoardConnectorRoute = style.connector.route;
  let theme: { at: number; value: ChromeTheme } | null = null;
  let disposed = false;
  const waits = new Set<number>();

  const taken = (id: string): boolean => {
    if (deps.taken) return deps.taken(id);
    const page = view.page();
    return page === null ? false : pageTaken(page)(id);
  };

  const items = (): ToolItem[] => {
    const page = view.page();
    if (page === null) return [];
    const ids = new Set(page.items.map((item) => item.id));
    const out: ToolItem[] = [];
    page.items.forEach((item, z) => {
      const frame = view.itemFrame(item.id);
      // What the agent added and the playback has not reached is not there to connect to, snap to or be put into.
      if (frame === undefined || view.isHeld?.(item.id) === true) return;
      out.push({ id: item.id, type: item.type, frame, z, locked: item.lock === true, parent: typeof item.in === 'string' && ids.has(item.in) && view.isHeld?.(item.in) !== true ? item.in : null, ...(item.type === 'shape' && typeof item.shape === 'string' ? { shape: item.shape } : {}), ...(item.type === 'section' && item.hidden === true ? { collapsed: true } : {}) });
    });
    return out;
  };

  const forcedQuery = typeof win.matchMedia === 'function' ? win.matchMedia('(forced-colors: active)') : null;
  /**
   * The host's chrome colours, read at most twice a second, and again at once when the view draws in another scheme
   * or forced colours came or went: the open text field follows the view's frames, so it takes the new ink with them.
   */
  const themeNow = (): ChromeTheme => {
    const now = win.performance.now();
    const switched = theme !== null && (theme.value.mode !== view.scheme() || (forcedQuery !== null && theme.value.forced !== forcedQuery.matches));
    if (theme === null || switched || now - theme.at > 500) theme = { at: now, value: readChromeTheme(doc.documentElement, win) };
    return theme.value;
  };
  // The look the view draws with: under forced colours the system's colours (made once per theme read).
  let forced: { theme: ChromeTheme; look: SceneLook } | null = null;
  const sceneLook = (): SceneLook => {
    if (deps.look) return deps.look();
    const now = themeNow();
    if (!now.forced) return now.mode === 'dark' ? darkLook : lightLook;
    if (forced?.theme !== now) forced = { theme: now, look: forcedLook(now.mode === 'dark' ? darkLook : lightLook, systemColours(doc)) };
    return forced.look;
  };

  const editor = createTextEditor({
    view,
    ...(deps.board ? { board: deps.board } : {}),
    commit: (ops, label) => deps.commit(ops, label),
    look: () => sceneLook(),
    ...(deps.announce ? { announce: deps.announce } : {}),
    onClose: (id, reason, kept, words) => deps.onEditorClose?.(id, reason, kept, words),
    ...(deps.reveal ? { reveal: deps.reveal } : {}),
    ...(deps.onTyping ? { onTyping: deps.onTyping } : {}),
  });

  const setTool = (tool: ToolId, option?: ShapeChoice | ConnectorChoice): void => {
    if (disposed || !gate.tool(tool)) return;
    if (readOnly() && tool !== 'select' && tool !== 'hand') return;
    // Any other tool ends Connect to…, which is a tool of the view of its own.
    connect.stop('quiet');
    if (tool === 'shape' && isMenuShape(option)) shape = option;
    if (tool === 'connector' && (option === 'connector' || option === 'line')) connector = option;
    current = tool;
    if (tool === 'select' || tool === 'hand') view.setTool(tool);
    else if (tool === 'comment' || tool === 'note') {
      view.setTool('select');
      deps.onOtherTool?.(tool);
    } else view.setTool(tools[tool]);
    deps.onToolChange?.(tool, tool === 'connector' ? connector : shape);
  };

  const done = (): void => setTool('select');

  /** Select a new item as soon as the board shows it (the doc may answer a frame or two later), then maybe edit it. */
  const made = (id: string, then: AfterMake): void => {
    const until = win.performance.now() + MADE_WAIT_MS;
    const step = (): void => {
      if (disposed) return;
      if (view.item(id) !== undefined && view.itemFrame(id) !== undefined) {
        view.setSelection([id]);
        if (then !== 'select') edit(id, then === 'edit-all' ? 'all' : 'end', then === 'edit' ? () => deps.onBlankMade?.(id) : undefined);
        return;
      }
      if (win.performance.now() < until) {
        const handle = win.requestAnimationFrame(() => {
          waits.delete(handle);
          step();
        });
        waits.add(handle);
      }
    };
    step();
  };

  const host: ToolHost = {
    view,
    readOnly,
    items,
    style: () => style,
    taken,
    grid: () => (deps.gridOn === undefined || deps.gridOn() ? GRID_STEP : null),
    commit: (ops, label) => {
      if (ops.length === 0) return true;
      return deps.commit(ops, label) !== false;
    },
    made,
    editor,
    theme: themeNow,
    look: sceneLook,
    say: (text, tone) => deps.say?.(text, tone),
    announce: (text) => deps.announce?.(text),
    done,
  };

  /** A selected item's connect dots and a selected connector's end handles. */
  const dropHandles = !gate.tool('connector') ? undefined : view.addGrab?.(createConnectHandles({ host, route: () => route, selecting: () => current === 'select', coarse: deps.coarse === true }));

  const connect = createConnectPick({ host, style: () => ({ ...style.connector, route }), coarse: deps.coarse === true });

  const connectFrom = (fromId: string): void => {
    if (disposed || !gate.tool('connector')) return;
    // Select first (it ends any other tool and shows the chrome as Select), then the pick takes the view.
    setTool('select');
    if (!connect.start(fromId)) return;
    view.setTool(connect.tool);
    // The keys of the mode (Tab, arrows, Enter, Escape) are the board's: the button that started it gives the focus back.
    view.element.focus({ preventScroll: true });
  };

  /** Where a connector's end is drawn now, so an end on a deleted item stays there. */
  const drawnEnd = (connector: BoardItem, end: 'from' | 'to'): Point | null => {
    const drawn = view.lineEnds?.(connector.id)?.[end === 'from' ? 0 : 1];
    if (drawn !== undefined) return drawn;
    // A hidden line is not drawn: its end stays in the middle of the item it was on.
    const held = (connector as Record<string, unknown>)[end];
    const id = typeof held === 'object' && held !== null && 'item' in held ? held.item : undefined;
    const frame = typeof id === 'string' ? view.itemFrame(id) : undefined;
    return frame === undefined ? null : { x: Math.round(frame.x + frame.w / 2), y: Math.round(frame.y + frame.h / 2) };
  };

  const deleteItems = (ids: readonly string[]): void => {
    const page = view.page();
    if (page === null || readOnly()) return;
    if (editor.isOpen() && ids.includes(editor.editingId() ?? '')) editor.close('cancel');
    const ops = deleteOps(page, ids, drawnEnd);
    if (ops.length === 0) return;
    deps.commit(ops, ids.length === 1 ? 'Delete item' : `Delete ${ids.length} items`);
    view.setSelection([]);
  };

  // Before the tools' own keys (below), so a selected topic's Tab, Enter and letters are the map's.
  const mindmap = createMindMap({
    view,
    readOnly,
    commit: (ops, label) => {
      if (ops.length > 0) deps.commit(ops, label);
    },
    taken,
    editor,
    look: sceneLook,
    theme: themeNow,
    ...(deps.announce ? { announce: deps.announce } : {}),
    ask: (prompt) => deps.onAsk?.(prompt),
    deleteItems,
    done,
    ...(deps.onTopicGone ? { onTopicGone: deps.onTopicGone } : {}),
    ...(deps.onBlankTopic ? { onBlankTopic: deps.onBlankTopic } : {}),
  });

  const table = createTableController({
    host,
    ...(deps.board ? { board: deps.board } : {}),
    say: (text, tone) => deps.say?.(text, tone),
    ...(deps.announce ? { announce: deps.announce } : {}),
    ...(deps.onTableGone ? { onGone: deps.onTableGone } : {}),
    ...(deps.onTablePlaced ? { onPlaced: deps.onTablePlaced } : {}),
    ...(deps.revealCells === true && deps.reveal ? { reveal: deps.reveal } : {}),
    ...(deps.popupHost ? { popupHost: deps.popupHost } : {}),
    look: () => sceneLook(),
    coarse: deps.coarse === true,
  });

  const eraser = createEraserTool(host);
  const tools: Record<'sticky' | 'text' | 'shape' | 'section' | 'connector' | 'mindmap' | 'table' | 'draw' | 'eraser' | 'stickers', BoardTool> = {
    sticky: createBoxTool('sticky', host, () => shape),
    text: createBoxTool('text', host, () => shape),
    shape: createBoxTool('shape', host, () => shape),
    section: createBoxTool('section', host, () => shape),
    connector: createConnectorTool(host, () => connector, () => route),
    draw: createDrawTool(host, { state: () => draw, eraser }),
    eraser,
    stickers: createStickerTool(host, { sticker: () => sticker }),
    mindmap: mindmap.tool,
    table: table.tool,
  };

  /** The keyboard's click: the armed tool makes its item in the middle of the view. False when no such tool is on. */
  const placeAtMiddle = (): boolean => {
    if (readOnly() || (current !== 'sticky' && current !== 'text' && current !== 'shape' && current !== 'section' && current !== 'mindmap' && current !== 'table' && current !== 'stickers')) return false;
    const tool = tools[current];
    const rect = view.element.getBoundingClientRect();
    const screen = { x: rect.width / 2, y: rect.height / 2 };
    const pointer = { id: 0, kind: 'mouse' as const, button: 0, buttons: 1, screen, world: view.toWorld(screen), shift: false, alt: false, mod: false, pressure: 0.5, time: win.performance.now(), coalesced: [] };
    if (!tool.down(pointer, view)) return true;
    tool.up?.({ ...pointer, buttons: 0 }, view);
    return true;
  };

  const edit = (id: string, caret: 'end' | 'all' = 'end', whenBlank?: () => void): void => {
    if (readOnly()) return;
    const item = view.item(id);
    if (item === undefined || item.lock === true || !EDITABLE.has(item.type) || !gate.item(item.type)) return;
    if (item.type === 'connector') {
      const frame = view.itemFrame(id);
      if (frame === undefined) return;
      // Where the words are drawn, or will be: half way along the line, not the middle of the box round it.
      const box = view.labelBox?.(id);
      const path = view.linePath?.(id);
      const at = box !== undefined ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : path !== undefined && path.length > 1 ? pointAlong(path, typeof item.labelAt === 'number' ? item.labelAt : 0.5).point : centerOf(frame);
      editor.open({ kind: 'label', id, at }, { caret });
      return;
    }
    // The caret after the words for every item, a section's title too; only a section just made opens with its title
    // selected (`made(..., 'edit-all')`), so typing replaces the placeholder.
    editor.open({ kind: 'item', id }, { caret, ...(whenBlank ? { whenBlank } : {}) });
  };

  /** Ctrl/Cmd+Enter on one sticky: a new one to its right, the same colour, ready for typing (requirement spec). */
  const nextSticky = (item: BoardItem): boolean => {
    const page = view.page();
    const frame = view.itemFrame(item.id);
    if (page === null || frame === undefined || readOnly()) return false;
    const gap = 24;
    const box = { x: roundUnit(frame.x + frame.w + gap), y: roundUnit(frame.y), w: roundUnit(frame.w), h: roundUnit(frame.h) };
    const color = typeof item.color === 'string' ? item.color : null;
    const made2 = newItemOps({ kind: 'sticky', page, box, dragged: true, style: { ...style, sticky: { color } }, items: items(), taken });
    deps.commit(made2.ops, 'Add sticky note');
    made(made2.id, 'edit');
    return true;
  };

  /** A shape just made from the keyboard: the first letter typed is its text, not a tool. Esc or a press ends that. */
  let fresh: string | null = null;
  const forget = (): void => {
    fresh = null;
  };
  view.element.ownerDocument.addEventListener('pointerdown', forget, true);

  // The tool letters and Enter, before the board's own keys (capture), only when nothing is being typed.
  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || editor.isOpen() || !onBoard(e, view.element) || e.isComposing) return;
    if (fresh !== null) {
      const only = view.selection();
      if (only.length !== 1 || only[0] !== fresh || e.key === 'Escape' || e.key === 'Enter') forget();
      // AltGr arrives as Ctrl+Alt on Windows and types characters such as @.
      else if (e.key.length === 1 && e.key !== ' ' && ((!e.ctrlKey && !e.metaKey && !e.altKey) || e.getModifierState('AltGraph')) && !readOnly()) {
        const id = fresh;
        forget();
        // Not prevented: the browser types the character into the field, which has the keyboard by then.
        e.stopImmediatePropagation();
        edit(id);
        return;
      }
    }
    const action = toolKeyAction({ key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, typing: false, composing: false, repeat: e.repeat }, deps.keys);
    if (action !== null) {
      if (action.kind === 'tool' && !gate.tool(action.tool)) return;
      e.preventDefault();
      if (action.kind === 'ask') deps.onAsk?.();
      else setTool(action.tool, action.option);
      return;
    }
    // Connect to… is waiting for a pick: Enter and Space are its to choose with, not to edit the selected item.
    if (connect.active()) return;
    // Ctrl/Cmd+arrow adds a connected shape, Alt+arrow moves to the next one (flow-keys.ts).
    if (current === 'select' && flows && flowKeys(e, { host, style: () => ({ ...style.connector, route }), onMade: (id) => void (fresh = id), ...(deps.reveal ? { reveal: deps.reveal } : {}) })) return;
    // Enter or Space with a tool that makes an item (S, then Enter): the item in the middle of the view, as a click there.
    // On a surface of its own the board has Space as a click; on a shared one a held Space pans that surface.
    const space = e.key === ' ' && view.element.dataset.shared === undefined;
    if ((e.key === 'Enter' || space) && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat && placeAtMiddle()) {
      e.preventDefault();
      return;
    }
    // With the Comment tool on, Enter comments on the selected item (the editor's comment tool takes it).
    if (e.key !== 'Enter' || e.altKey || e.repeat || current === 'comment') return;
    const selected = view.selection();
    if (selected.length !== 1) return;
    const id = selected[0];
    const item = id === undefined ? undefined : view.item(id);
    if (item === undefined) return;
    const mac = /Mac|iPhone|iPad/i.test(win.navigator.platform);
    const command = mac ? e.metaKey : e.ctrlKey;
    if (command && !e.shiftKey && item.type === 'sticky' && gate.tool('sticky')) {
      if (nextSticky(item)) e.preventDefault();
      return;
    }
    if (command || e.shiftKey || e.ctrlKey || e.metaKey) return;
    // Enter on a selected mind map goes in to its central topic.
    if (item.type === 'mindmap' && mindmap.enterMap(item.id)) {
      e.preventDefault();
      return;
    }
    // Enter on a selected table goes into its first cell.
    if (item.type === 'table' && item.lock !== true && !readOnly() && table.enter(item.id)) {
      e.preventDefault();
      return;
    }
    if (EDITABLE.has(item.type) && item.lock !== true && !readOnly()) {
      e.preventDefault();
      edit(item.id);
    }
  };
  view.element.addEventListener('keydown', onKey, true);

  return {
    setTool,
    tool: () => current,
    typesNext: () => fresh !== null && current === 'select' && view.selection().length === 1 && view.selection()[0] === fresh,
    shape: () => shape,
    connector: () => connector,
    activate: (id, world) => {
      const item = view.item(id);
      if (item !== undefined && !gate.item(item.type)) return;
      if (item?.type === 'table') {
        if (item.lock !== true && !readOnly()) table.enter(id, world, true);
        return;
      }
      if (item?.type === 'image') {
        deps.onCrop?.(id);
        return;
      }
      if (!mindmap.activate(id, world)) edit(id);
    },
    edit,
    deleteItems,
    drawnEnd,
    duplicateItems: (ids, offset) => {
      const page = view.page();
      if (page === null || readOnly()) return;
      const result = duplicateOps(page, ids.filter((id) => gate.item(view.item(id)?.type ?? 'group')), offset, taken, (id) => view.itemFrame(id));
      if (result.ops.length === 0) return;
      // A copied mind map's topics take new ids (topic ids are unique across the board).
      const topics = pageTopicIds(page.items);
      const ops = remintMapCopies(result.ops, (id) => taken(id) || topics.has(id));
      deps.commit(ops, result.ids.length === 1 ? 'Duplicate item' : `Duplicate ${result.ids.length} items`);
      const last = result.ids[result.ids.length - 1];
      if (last === undefined) return;
      // Select the copies once the board shows the last of them.
      const until = win.performance.now() + MADE_WAIT_MS;
      const step = (): void => {
        if (disposed) return;
        if (view.item(last) !== undefined) view.setSelection(result.ids);
        else if (win.performance.now() < until) {
          const handle = win.requestAnimationFrame(() => {
            waits.delete(handle);
            step();
          });
          waits.add(handle);
        }
      };
      step();
    },
    applyStyle: (patch) => {
      if (readOnly()) return;
      const selected = view
        .selection()
        .map((id) => view.item(id))
        .filter((item): item is BoardItem => item !== undefined);
      const ops = applyStyleOps(selected, patch);
      style = rememberStyle(style, new Set(selected.map((item) => item.type)), patch);
      if (ops.length > 0) deps.commit(ops, 'Change style');
    },
    style: () => style,
    draw: () => draw,
    setDraw: (patch) => {
      draw = withDraw(draw, patch);
      view.requestOverlay();
    },
    sticker: () => sticker,
    pickSticker: (name) => {
      if (stickerTiles().some((tile) => tile.name === name)) sticker = name;
    },
    route: () => route,
    setRoute: (next) => {
      if (disposed || readOnly()) return;
      route = next;
      const selected = view
        .selection()
        .map((id) => view.item(id))
        .filter((item): item is BoardItem => item !== undefined && item.type === 'connector');
      const ops = applyStyleOps(selected, { route: next });
      if (ops.length > 0) deps.commit(ops, 'Change connector route');
      view.requestOverlay();
    },
    swapShape: (choice) => {
      if (readOnly()) return;
      shape = choice;
      const selected = view
        .selection()
        .map((id) => view.item(id))
        .filter((item): item is BoardItem => item !== undefined);
      const ops = swapOps(selected, choice);
      if (ops.length > 0) deps.commit(ops, 'Change shape');
    },
    placeWidget: (kind) => {
      const page = view.page();
      if (page === null || readOnly() || disposed || !gate.extras) return null;
      const rect = view.element.getBoundingClientRect();
      const placed = newWidgetOps(page, kind, view.toWorld({ x: rect.width / 2, y: rect.height / 2 }), items(), taken);
      if (!deps.commit(placed.ops, `Add ${WIDGET_WORDS[kind].toLowerCase()}`)) return null;
      made(placed.id, 'select');
      return placed.id;
    },
    placeEmoji: (char) => {
      const page = view.page();
      if (page === null || readOnly() || disposed || !gate.extras) return false;
      const rect = view.element.getBoundingClientRect();
      const placed = newEmojiOps(page, char, view.toWorld({ x: rect.width / 2, y: rect.height / 2 }), items(), taken);
      if (placed === null) return false;
      deps.commit(placed.ops, 'Add emoji');
      made(placed.id, 'select');
      return true;
    },
    connect: {
      start: connectFrom,
      stop: () => connect.stop('cancel'),
      active: connect.active,
      refresh: connect.refresh,
      controls: (selected) => (gate.tool('connector') ? connect.controls(selected, connectFrom) : []),
    },
    editor,
    mindmap,
    table,
    dispose: () => {
      if (disposed) return;
      dropHandles?.();
      connect.dispose();
      table.dispose();
      mindmap.dispose();
      editor.dispose();
      disposed = true;
      for (const handle of waits) win.cancelAnimationFrame(handle);
      waits.clear();
      view.element.removeEventListener('keydown', onKey, true);
      view.element.ownerDocument.removeEventListener('pointerdown', forget, true);
      if (view.tool() !== 'select' && view.tool() !== 'hand') view.setTool('select');
    },
  };
};
