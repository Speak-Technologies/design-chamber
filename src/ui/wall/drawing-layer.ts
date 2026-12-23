// The drawings over a canvas's screens (documentation/specs/rail-parity-and-canvas-tools.md, Part T): the whiteboard's
// board view as a clear layer over the wall, its tools, and `drawings.json` behind them. The layer sits over the boards and
// under the comment pins. The wall keeps the camera, two fingers, the wheel and every press that is not on a drawing;
// the layer follows the camera in the same frame. Nothing here touches a screen, `design.json` or `layout.json`.
//
// Every change goes through `doc.apply` as one undo step and out by the drawings routes. Words in a drawing are painted
// on a canvas, never put in the page as HTML.

import { BOARD_DUPLICATE_OFFSET, copyItems, createClipboardMemory, pasteItems, readPaste, writeCopy } from '../../guest/whiteboard/clipboard.ts';
import type { BoardDoc } from '../../guest/whiteboard/doc.ts';
import type { TypedWords } from '../../guest/whiteboard/draft.ts';
import { ensureWallPage, openDrawingsDoc, readDrawingsVersion } from '../../guest/drawings/source.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../shared/board/schema.ts';
import { drawingsForWall } from '../../shared/drawings.ts';
import { h } from '../components/dom.ts';
import { currentDevice } from '../components/device.ts';
import { client, feed } from '../guest.ts';
import { arrowEnds, boxPicks, CANVAS_DRAW, CANVAS_STYLE, DRAWING_TOOLS, isNoteTool, type ArrowEndSpec, type NoteTool } from '../model/canvas-tools-model.ts';
import type { Rect } from '../model/arrange-model.ts';
import { CAMERA_ANIMATION_MS, lerpCamera, type Camera } from '../model/board/camera.ts';
import { frameAabb } from '../model/board/geometry.ts';
import { easeOut } from '../model/board/mindmap/tween.ts';
import { toolGate } from '../model/board/tools/allowed.ts';
import { revealCamera, type RevealArea } from '../model/board/text/edit-box.ts';
import { mountA11yTree } from '../whiteboard/a11y-tree.ts';
import type { ChromeNotice, ConnectorChoice, ShapeChoice, ToolId } from '../whiteboard/chrome/port.ts';
import { hostDrafts } from '../whiteboard/editor/board-editor.ts';
import { boardTaken, capRefusal, madeOnly, putBackFailedSentence, putBackPlan, removedItemLabel } from '../whiteboard/editor/editor-model.ts';
import { isTyping } from '../whiteboard/input/pointer-input.ts';
import { createBoardView } from '../whiteboard/render/board-surface.ts';
import type { BoardTool, BoardView } from '../whiteboard/render/board-view-types.ts';
import { createBoardTools, type BoardTools } from '../whiteboard/tools/board-tools.ts';
import { ADD_CONNECTOR } from '../whiteboard/tools/connector-tool.ts';
import type { KeptWords } from '../whiteboard/text-editor/text-editor.ts';
import type { ViewContext } from './view-context.ts';

/** What floats over the drawings and keeps its presses, whatever the tool. */
const CONTROLS = 'button, input, textarea, select, [role="menu"], .dc-pop, .dc-seltoolbar, .dc-editor, .dc-minimap, .dc-notes-hint, .dc-note-editor';
/** What Select leaves to the wall as well. */
const WALL_PARTS = `${CONTROLS}, .dc-label, .dc-pin, .dc-direction-head, .dc-resize, .dc-width-handle, .dc-note-handle`;
/** A press that moved less than this is a click. */
const CLICK_PX = 4;
/** On the rail typing starts at this zoom or closer, so the words can be read. */
const TYPING_SCALE_MIN = 0.5;
/** On the full page the wall comes closer only when the words would be smaller than this on screen, px. */
const TYPING_TEXT_MIN_PX = 12;
/** What the handles and the dots beside a picked drawing reach past it, px. */
const HANDLE_EDGE_PX = 24;
const KEEP_TYPED_MS = 500;
/** A new table on the rail is brought up to the wall's width, less this on each side for its handles. */
const TABLE_SIDE_PX = 32;
/** Room above it for its own buttons. */
const TABLE_ROOM_PX = 44;
const FULL = 'This canvas holds as many drawings as it can.';
const UNDO_IN_PLAY = 'Drawings are hidden in Play. Switch to Edit to undo or redo them.';
const LEAVE_WAIT_MS = 4000;
const LEAVE_UNSAVED = 'Your last drawings aren’t saved yet. They’re kept on this computer and saved when you open the canvas again.';
const LEAVE_WORDS = 'What you typed can’t be put back yet, and leaving the canvas loses it. Make room and put it back, or leave again to go without it.';
const NOT_HERE = 'Only text, shapes, arrows, tables and pencil lines can be pasted on a canvas.';

export type DrawingLayerOptions = {
  ctx: ViewContext;
  /** False on a phone: the drawings show and nothing changes them. */
  editable: boolean;
  /** Something the row shows changed (the tool, the selection, the file, the theme). */
  onChange: () => void;
  onAsk: () => void;
  say: (text: string) => void;
  onTyping: (on: boolean) => void;
  /** Px at the bottom of the wall the row covers. */
  covered: () => number;
};

export type DrawingLayer = {
  view: BoardView;
  tools: BoardTools;
  doc: BoardDoc;
  /** The tool on show: the drawing tools', or the note, sticky or section waiting for its click. */
  tool: () => ToolId;
  /** The next letter is the text of a shape just made with Ctrl or ⌘+arrow. */
  typesNext: () => boolean;
  setTool: (id: ToolId, option?: ShapeChoice | ConnectorChoice) => void;
  /** The shape Shapes draws next. */
  shape: () => ShapeChoice;
  /** Whether the service has drawings; null while that is not known. */
  available: () => boolean | null;
  readOnly: () => boolean;
  selected: () => BoardItem[];
  commit: (ops: BoardOp[], label: string) => boolean;
  notices: () => readonly ChromeNotice[];
  putBack: (noticeId: string) => void;
  dismiss: (noticeId: string) => void;
  /** The newest step, on the wall it was made on: that wall opens first, so the change is seen. Nothing while the drawings are hidden. */
  undo: () => void;
  redo: () => void;
  dispose: () => void;
};

export const createDrawingLayer = (options: DrawingLayerOptions): DrawingLayer => {
  const { ctx, editable, say } = options;
  const { wall } = ctx;
  const { notes, arrange } = wall;
  const gate = toolGate(DRAWING_TOOLS);
  let started = false;
  let disposed = false;
  const live = (): boolean => started && !disposed;
  /** The note, sticky or section waiting for the click that places it. */
  let placing: NoteTool | null = null;
  let shape: ShapeChoice = 'rect';
  const cleanups: (() => void)[] = [];

  const host = h('div', { class: 'dc-draw-layer' });
  wall.world.after(host);

  // ---------------------------------------------------------------- the file

  const typedWords = (): TypedWords | null => (live() ? (tools.editor.typed() ?? tools.table.typed() ?? null) : null);
  const doc = openDrawingsDoc(client, ctx.slug, () => ctx.walls.view()?.walls ?? [], { changes: (listener) => feed.subscribe(listener), draft: editable ? hostDrafts() : null, typed: typedWords });

  const wallNow = (): { id: string; name: string } | null => {
    const view = ctx.walls.view();
    return view?.walls.find((one) => one.id === view.open) ?? null;
  };
  /** The drawings now are not on show: Play is the design alone, and an old version shows its own. */
  const hidden = (): boolean => wall.el.dataset.mode === 'play' || ctx.viewing() !== null;
  const readOnly = (): boolean => {
    const state = doc.state();
    return !editable || (hidden() && !closing) || state.phase !== 'ready' || state.readOnlyReason !== null;
  };

  /** The open field is being closed because the drawings went out of sight: its words still save. */
  let closing = false;

  /** A wall nobody has drawn on has no page in the file yet. */
  let blank: BoardPage | null = null;
  const pageOf = (board: BoardFile | null): BoardPage | null => {
    const open = wallNow();
    if (open === null) return null;
    const found = board === null ? null : drawingsForWall(board, open.id);
    if (found !== null) return found;
    if (blank?.id !== open.id) blank = { id: open.id, title: open.name, items: [] };
    return blank;
  };

  /** The old version on show and its drawings: null while they are read, and when they can't be. Comparing shows two designs at once, so neither's. */
  let old: { id: string; board: BoardFile | null } | null = null;
  const readOld = (): void => {
    const viewing = ctx.viewing();
    if (viewing === null || viewing.compare) {
      old = null;
      return;
    }
    if (old?.id === viewing.id) return;
    const asked: { id: string; board: BoardFile | null } = { id: viewing.id, board: null };
    old = asked;
    // An older service has no drawings at all, so no version of them either.
    if (available() === false) return;
    readDrawingsVersion(client, ctx.slug, viewing.id).then(
      (board) => {
        if (old !== asked || !live()) return;
        asked.board = board;
        sync();
      },
      (error: unknown) => old === asked && live() && say(error instanceof Error ? error.message : String(error)),
    );
  };

  let taken: { board: unknown; has: (id: string) => boolean } | null = null;
  const isTaken = (id: string): boolean => {
    const { board } = doc.state();
    if (taken === null || taken.board !== board) taken = { board, has: boardTaken(board) };
    return taken.has(id);
  };

  /** An arrow drawn from one screen or note to another is the canvas's own arrow: it follows both. */
  const asCanvasArrow = (ops: readonly BoardOp[]): boolean => {
    const [only] = ops;
    if (notes === null || ops.length !== 1 || only?.op !== 'add' || only.item.type !== 'connector') return false;
    const { from, to } = only.item as { from?: unknown; to?: unknown };
    const isEnd = (value: unknown): value is ArrowEndSpec => typeof value === 'object' && value !== null && ('item' in value || ('x' in value && 'y' in value));
    if (!isEnd(from) || !isEnd(to)) return false;
    const ends = arrowEnds({ from, to }, (point) => notes.keyAt(view.toScreen(point)));
    if (ends === null) return false;
    notes.joinArrow(ends.from, ends.to);
    return true;
  };

  const commit = (ops: BoardOp[], label: string): boolean => {
    if (ops.length === 0) return true;
    const open = wallNow();
    return open !== null && commitOn(open, ops, label);
  };

  const commitOn = (open: { id: string; name: string }, ops: BoardOp[], label: string): boolean => {
    const page = ensureWallPage(doc, open);
    if (!page.ok) {
      say(page.message);
      return false;
    }
    if (capRefusal(doc.state().board, ops) !== null) {
      say(FULL);
      return false;
    }
    const outcome = doc.apply(ops, label);
    if (!outcome.ok) say(outcome.message);
    return outcome.ok;
  };

  // ---------------------------------------------------------------- the view

  const wants = (at: { x: number; y: number }, event: PointerEvent | MouseEvent): boolean => {
    if (!live() || hidden() || wall.el.dataset.tool === 'pan' || wall.el.dataset.arrowing === 'true') return false;
    const armed = placing !== null || (tools.tool() !== 'select' && tools.tool() !== 'hand');
    if (event.target instanceof Element && !host.contains(event.target) && event.target.closest(armed ? CONTROLS : WALL_PARTS) !== null) return false;
    if (event.target instanceof Element && host.contains(event.target) && event.target.closest('button, input, textarea') !== null) return false;
    // Alt reaches the screen under a drawing.
    if (!armed && event.altKey) return false;
    return view.catches?.(at, event) === true;
  };

  /** The wall on its way to a camera the drawings asked for: eased as on the whiteboard, at once with reduced motion. */
  let easing = 0;
  const easeWall = (to: Camera): void => {
    cancelAnimationFrame(easing);
    easing = 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      wall.setCamera(to);
      return;
    }
    let from = wall.getCamera();
    let goal = to;
    const start = performance.now();
    let last = from;
    const step = (): void => {
      easing = 0;
      const at = wall.getCamera();
      // A zoom or a Fit on the way: the wall is the user's again.
      if (disposed || Math.abs(at.scale - last.scale) > 1e-6) return;
      // The wall moved under it (its top edge, room for the keyboard, a pan): the rest of the way moves with it.
      const dx = at.x - last.x;
      const dy = at.y - last.y;
      from = { ...from, x: from.x + dx, y: from.y + dy };
      goal = { ...goal, x: goal.x + dx, y: goal.y + dy };
      const t = Math.min(1, (performance.now() - start) / CAMERA_ANIMATION_MS);
      last = lerpCamera(from, goal, easeOut(t), wall.size());
      wall.setCamera(last);
      if (t < 1) easing = requestAnimationFrame(step);
    };
    easing = requestAnimationFrame(step);
  };

  const view = createBoardView(host, {
    transparent: true,
    input: { target: wall.el, wants, moveCamera: (camera) => easeWall(camera) },
    onOps: (ops, label) => commit(ops, label === 'resize' ? 'Resize' : label === 'rotate' ? 'Rotate' : 'Move'),
    onDelete: (ids) => tools.deleteItems(ids),
    onDuplicate: (ids, offset) => tools.duplicateItems(ids, offset),
    onActivate: (id, at) => tools.activate(id, at),
    onSelectionChange: () => {
      if (!live()) return;
      if (view.selection().length > 0) dropOthers();
      tools.table.sync();
      a11y.update();
      options.onChange();
    },
    onSchemeChange: () => live() && options.onChange(),
  });

  /** A drawing was picked, or a tool is on: the picked screen, note and part are let go. A card with words in it stays. */
  const dropOthers = (): void => {
    if (arrange !== null && arrange.selection().length > 0) arrange.act({ type: 'clear' });
    if (notes !== null && notes.selected() !== null) notes.clear();
    wall.dropPick();
  };

  // ---------------------------------------------------------------- the tools

  /** A click with Arrow: on a drawing, pick what it goes to; on a screen or note, today's two clicks. */
  const clickArrow = (tool: BoardTool): BoardTool => {
    let from: { x: number; y: number } | null = null;
    return {
      ...tool,
      down: (p, on) => {
        from = p.screen;
        return tool.down(p, on);
      },
      up: (p, on) => {
        const start = from;
        from = null;
        tool.up?.(p, on);
        if (start === null || Math.hypot(p.screen.x - start.x, p.screen.y - start.y) >= CLICK_PX) return;
        const hit = view.hitTest(start);
        if (hit !== null) {
          tools.connect.start(hit.id);
          return;
        }
        const key = notes?.keyAt(start) ?? null;
        if (key === null) return;
        setTool('select');
        notes?.startArrow(key);
      },
    };
  };

  /** One click puts a note, a sticky or a section there, open for typing. Enter puts it in the middle of the view. */
  const placeTool = (kind: NoteTool): BoardTool => {
    let from: { x: number; y: number } | null = null;
    const add = (at?: { x: number; y: number }): void => {
      setTool('select');
      notes?.add(kind, at);
    };
    return {
      id: `place-${kind}`,
      cursor: 'crosshair',
      down: (p) => {
        if (p.button !== 0) return false;
        from = p.screen;
        return true;
      },
      up: () => {
        const at = from;
        from = null;
        if (at !== null) add(at);
      },
      cancel: () => {
        from = null;
      },
      key: (event) => {
        if (event.key === 'Escape') setTool('select');
        else if (event.key === 'Enter' && !event.repeat) add();
        else return false;
        return true;
      },
    };
  };

  /** Items the agent removed while the user typed in them: the words wait in a notice. */
  const waiting = new Map<string, { page: string; item: BoardItem; index: number; kept: KeptWords | undefined; words: string }>();
  let serial = 0;
  let leaveHeld = false;
  let editingWas: { page: string; item: BoardItem; index: number } | null = null;
  const waitFor = (entry: { page: string; item: BoardItem; index: number; kept: KeptWords | undefined; words: string }): void => {
    serial += 1;
    // New words: a leave is held once for them too.
    leaveHeld = false;
    waiting.set(`drawing-${serial}`, entry);
    options.onChange();
  };

  type Waiting = NonNullable<ReturnType<typeof waiting.get>>;
  /** Put a waiting item back with what was typed in it, on the wall it came from (the open one when that is gone). Its new id, or why not. */
  const tryPutBack = (entry: Waiting): { ok: true; id: string; wall: string } | { ok: false; message: string } => {
    const failed = { ok: false as const, message: putBackFailedSentence(removedItemLabel(entry.item.type)) };
    const { board, phase, readOnlyReason } = doc.state();
    const home = ctx.walls.view()?.walls.find((one) => one.id === entry.page) ?? wallNow();
    if (board === null || phase !== 'ready' || readOnlyReason !== null || home === null) return failed;
    const page = ensureWallPage(doc, home);
    if (!page.ok) return page;
    const plan = putBackPlan(doc.state().board, home.id, entry, entry.kept);
    if (!plan.ok) return plan;
    const outcome = doc.apply(plan.ops, 'Put back');
    return outcome.ok && outcome.changed ? { ok: true, id: plan.id, wall: home.id } : outcome.ok ? failed : outcome;
  };
  const putAllBack = (): void => {
    for (const [id, entry] of [...waiting]) if (tryPutBack(entry).ok) waiting.delete(id);
  };

  /** What the row covers and the size of the wall, for something that must show whole. */
  const clearArea = (): RevealArea | null => {
    const { width, height } = wall.size();
    return width === 0 ? null : { w: width, h: height, top: 0, right: 0, bottom: options.covered(), left: 0 };
  };

  const typingZoom = ctx.surface === 'panel' ? { minScale: TYPING_SCALE_MIN } : { minScale: 0, minTextPx: TYPING_TEXT_MIN_PX };

  const tools = createBoardTools({
    view: {
      ...view,
      setTool: (tool) => view.setTool(typeof tool === 'object' && tool.id === 'connector' ? clickArrow(tool) : tool),
      // The camera is the wall's: the drawings never move without their screens.
      setCamera: (next, move = {}) => (move.animate === true ? easeWall(next) : wall.setCamera(next)),
    },
    board: () => doc.state().board,
    // Only an arrow drawn just now can become the canvas's own: a copy or a paste of a drawing stays a drawing.
    commit: (ops, label) => (label === ADD_CONNECTOR && asCanvasArrow(ops)) || commit(ops, label),
    taken: isTaken,
    gridOn: () => false,
    readOnly,
    allowed: DRAWING_TOOLS,
    // The letters are the row's own (feature-draw.ts): they work wherever the keyboard is on the canvas.
    keys: new Map(),
    first: { style: CANVAS_STYLE, draw: CANVAS_DRAW },
    popupHost: () => ctx.actions.host,
    announce: (text) => live() && a11y.announce(text),
    onToolChange: (tool, option) => {
      if (tool === 'shape' && option !== 'connector' && option !== 'line') shape = option;
      placing = null;
      wall.setPanTool(tool === 'hand');
      if (live()) {
        markBusy();
        options.onChange();
      }
    },
    onAsk: () => options.onAsk(),
    reveal: () => {
      const area = clearArea();
      return area === null ? null : { area, ...typingZoom, edge: HANDLE_EDGE_PX };
    },
    revealCells: ctx.surface === 'page',
    // On the rail a whole canvas is small: a new table is brought up close, or its cells and handles are too small to use.
    onTablePlaced: (frame) => {
      const area = clearArea();
      if (ctx.surface !== 'panel' || area === null) return;
      const scale = Math.max(view.camera().scale, Math.min(1, (area.w - TABLE_SIDE_PX * 2) / frame.w));
      const side = TABLE_SIDE_PX / scale;
      const next = revealCamera(view.camera(), { ...frame, x: frame.x - side, w: frame.w + side * 2 }, area, scale, TABLE_ROOM_PX);
      if (next !== null) view.setCamera(next, { animate: true });
    },
    onTyping: (on) => {
      if (live()) markBusy();
      options.onTyping(on);
    },
    onEditorClose: (id, reason, kept, words) => {
      const was = editingWas;
      editingWas = null;
      if (reason !== 'removed' || id === null || !live()) return;
      if (was?.item.id === id) waitFor({ ...was, kept, words: words ?? '' });
      else say('The agent removed the drawing you were editing.');
    },
    onBlankMade: (id) => {
      const last = doc.lastStep();
      if (last !== null && madeOnly(last.ops, id)) doc.undo();
    },
    onTableGone: (was, kept, words) => live() && waitFor({ ...was, kept, words }),
    say,
    coarse: currentDevice().coarse,
  });

  /**
   * With a tool on, or words being typed, the comment outline doesn't follow the mouse (hit-controller.ts, canvas-tools.css) and
   * Alt measures nothing (feature-measure.ts). `tool`: a press draws, also on a pin or a check marker.
   */
  const markBusy = (): void => {
    const armed = placing !== null || (tools.tool() !== 'select' && tools.tool() !== 'hand');
    if (armed || tools.editor.isOpen()) wall.el.dataset.drawing = armed ? 'tool' : 'typing';
    else delete wall.el.dataset.drawing;
  };

  const setTool = (id: ToolId, option?: ShapeChoice | ConnectorChoice): void => {
    if (!editable && id !== 'select' && id !== 'hand') return;
    if (isNoteTool(id)) {
      const off = notes?.offReason() ?? 'Not available here.';
      if (off !== null && notes?.offReason() !== null) {
        say(off);
        return;
      }
      // Picked screens and a new section: it goes round them at once.
      if (id === 'section' && arrange !== null && arrange.selection().length > 0) {
        tools.setTool('select');
        notes?.add('section');
        return;
      }
      tools.setTool('select');
      view.setSelection([]);
      placing = id;
      view.setTool(placeTool(id));
      markBusy();
      options.onChange();
      return;
    }
    // From a picked screen or note, and where there are no drawings, Arrow is the canvas's own.
    if (id === 'connector' && notes !== null && (available() !== true || notes.selected() !== null || (arrange?.selection().length ?? 0) === 1)) {
      tools.setTool('select');
      notes.startArrow();
      return;
    }
    if (id !== 'select' && id !== 'hand') {
      if (readOnly()) {
        const state = doc.state();
        say(state.readOnlyReason ?? state.message ?? (state.phase === 'loading' ? 'The drawings are still loading.' : 'Drawings can’t be changed right now.'));
        options.onChange();
        return;
      }
      dropOthers();
    }
    tools.setTool(id, option);
    options.onChange();
  };

  const a11y = mountA11yTree(view);
  view.element.setAttribute('aria-roledescription', 'drawing layer');

  // ---------------------------------------------------------------- the file to the view

  const available = (): boolean | null => {
    const { phase } = doc.state();
    return phase === 'loading' ? null : phase !== 'failed';
  };

  let shown: { page: BoardPage; readOnly: boolean } | null = null;

  /** Where each drawing on show is, for Fit and the map: worked out again only when the page changed. */
  let boxes: { page: BoardPage; list: readonly Rect[] } | null = null;
  const NONE: readonly Rect[] = [];
  const drawnBoxes = (): readonly Rect[] => {
    if (shown === null || (hidden() && ctx.viewing() === null)) return NONE;
    if (boxes?.page !== shown.page) {
      const list = shown.page.items.flatMap((item) => {
        const frame = view.itemFrame(item.id);
        return frame === undefined || item.hidden === true ? [] : [frameAabb(frame)];
      });
      boxes = { page: shown.page, list };
    }
    return boxes.list;
  };
  /** The wall whose drawings the first fit took in: they arrive after its screens. */
  let fitted: string | null = null;

  /** Keep the item being typed in: from the new page while it is there, else as it was last on the wall, before the agent took it away. */
  const rememberEditing = (page: BoardPage): void => {
    const id = tools.editor.isOpen() ? tools.editor.editingId() : null;
    if (id === null) return;
    for (const from of [page, shown?.page]) {
      const index = from?.items.findIndex((item) => item.id === id) ?? -1;
      const item = from?.items[index];
      if (from === undefined || item === undefined) continue;
      editingWas = { page: from.id, item, index };
      return;
    }
  };

  /** Every open field closes with its words kept, also when the drawings were hidden a moment ago. */
  const closeFields = (): void => {
    closing = true;
    try {
      if (tools.editor.isOpen()) tools.editor.close('commit');
      const field = host.ownerDocument.activeElement;
      if (field instanceof HTMLElement && host.contains(field) && isTyping(field)) field.blur();
    } finally {
      closing = false;
    }
  };

  let wasHidden = false;
  let boxesOff = false;
  const sync = (): void => {
    if (disposed) return;
    const off = hidden();
    if (off !== wasHidden) {
      wasHidden = off;
      if (off) closeFields();
    }
    readOld();
    const viewing = ctx.viewing() !== null;
    // An old version has its own drawings or none: an empty page while they are read.
    const page = pageOf(viewing ? (old?.board ?? null) : doc.state().board);
    const locked = readOnly();
    host.toggleAttribute('data-off', off && !viewing);
    if (page !== null && (shown === null || shown.page !== page || shown.readOnly !== locked)) {
      const other = shown !== null && shown.page.id !== page.id;
      if (other && tools.editor.isOpen()) tools.editor.close('commit');
      if (other) setTool('select');
      rememberEditing(page);
      if (locked && !tools.editor.isOpen() && tools.tool() !== 'hand') tools.setTool('select');
      if (off) view.setSelection([]);
      view.setPage(page, { grid: 'none', readOnly: locked });
      // The page switch never moves the camera; the first page has the wall's from the start.
      view.setCamera(wall.getCamera(), { now: true });
      shown = { page, readOnly: locked };
      tools.table.sync();
      tools.connect.refresh();
      a11y.update();
    }
    if (boxes?.page !== shown?.page || off !== boxesOff) {
      boxesOff = off;
      if (page !== null && fitted !== page.id && doc.state().phase === 'ready') {
        fitted = page.id;
        // Only while nobody has moved the wall, and it is not a kept view.
        if (drawnBoxes().length > 0) wall.refit();
      }
      wall.drawnChanged();
    }
    options.onChange();
  };

  started = true;
  wall.setDrawn(drawnBoxes);
  view.setCamera(wall.getCamera(), { now: true });
  let cameraRest: ReturnType<typeof setTimeout> | undefined;
  cleanups.push(
    doc.subscribe(sync),
    ctx.walls.onChange(sync),
    ctx.onViewing(sync),
    wall.onCamera((camera) => {
      view.setCamera(camera, { now: true });
      tools.table.followCamera();
      clearTimeout(cameraRest);
      cameraRest = setTimeout(() => live() && a11y.update(), 160);
    }),
    () => clearTimeout(cameraRest),
  );
  const modeWatch = new MutationObserver(sync);
  modeWatch.observe(wall.el, { attributes: true, attributeFilter: ['data-mode'] });
  cleanups.push(() => modeWatch.disconnect());

  const listen = <E extends Event>(target: EventTarget, type: string, run: (event: E) => void, capture = false): void => {
    const on = run as (event: Event) => void;
    target.addEventListener(type, on, { capture });
    cleanups.push(() => target.removeEventListener(type, on, { capture }));
  };

  // A field or a button of the layer sits inside the wall: its presses are not the wall's.
  for (const type of ['pointerdown', 'pointermove', 'dblclick', 'contextmenu']) listen(host, type, (event) => event.stopPropagation());

  if (editable) {
    // A press the layer did not take: the drawings let go, as a press on the bare board does.
    listen<PointerEvent>(wall.el, 'pointerdown', (event) => {
      if (event.defaultPrevented || event.button !== 0 || wall.el.dataset.tool === 'pan') return;
      if (event.target instanceof Element && event.target.closest(CONTROLS) !== null) return;
      if (view.selection().length > 0) view.setSelection([]);
    });
    // A part picked another way than by a press beside the drawing: a Layers row, a check marker's part.
    cleanups.push(wall.onPick(() => view.selection().length > 0 && view.setSelection([])));
    if (arrange !== null) cleanups.push(arrange.onChange(() => arrange.selection().length > 0 && view.selection().length > 0 && view.setSelection([])));
    // A selection box round drawings picks them, on top of the ones picked before it, as on the whiteboard.
    let boxed: readonly string[] = [];
    if (arrange !== null)
      cleanups.push(
        arrange.onBox({
          start: () => {
            boxed = [...view.selection()];
          },
          take: (box, wholeScreens) => {
            const inside = hidden() ? [] : (view.inBox?.(box) ?? []);
            if (boxPicks({ drawings: inside.length, wholeScreens }) === 'drawings') {
              view.setSelection([...new Set([...boxed, ...inside])]);
              // Delete, the arrows and copy are the drawings' now.
              view.element.focus({ preventScroll: true });
              return true;
            }
            // Smaller again than it was: back to what was picked before. The screens the box catches let these go themselves.
            if (view.selection().length !== boxed.length) view.setSelection(boxed);
            return false;
          },
        }),
      );
    if (notes !== null) cleanups.push(notes.onChange(() => notes.selected() !== null && view.selection().length > 0 && view.setSelection([])));

    // ------------------------------------------------------------ copy, cut and paste of drawings
    const memory = createClipboardMemory();
    let run: { json: string; n: number } | null = null;
    const copyOut = (event: ClipboardEvent, cut: boolean): void => {
      const { board } = doc.state();
      const ids = view.selection();
      if (event.defaultPrevented || event.clipboardData === null || isTyping(event.target) || board === null) return;
      const cells = tools.table.copy();
      if (cells !== null) {
        event.preventDefault();
        event.clipboardData.setData('text/plain', cells);
        if (cut && !readOnly()) tools.table.clearRange();
        return;
      }
      if (ids.length === 0) return;
      const copied = copyItems(board, ids, ctx.slug);
      if (!copied.ok) {
        say(copied.message);
        return;
      }
      event.preventDefault();
      writeCopy(event.clipboardData, copied.copy, memory);
      run = { json: copied.copy.json, n: 0 };
      if (cut) tools.deleteItems(ids);
    };
    listen<ClipboardEvent>(wall.el, 'copy', (event) => copyOut(event, false));
    listen<ClipboardEvent>(wall.el, 'cut', (event) => copyOut(event, true));
    listen<ClipboardEvent>(wall.el, 'paste', (event) => {
      if (event.defaultPrevented || event.clipboardData === null || isTyping(event.target) || readOnly()) return;
      const read = readPaste(event.clipboardData, memory);
      const open = wallNow();
      if (read?.kind !== 'board' || open === null) return;
      event.preventDefault();
      if (!ensureWallPage(doc, open).ok) return;
      const { board } = doc.state();
      if (board === null) return;
      const n = run?.json === read.json ? run.n + 1 : 0;
      run = { json: read.json, n };
      const { width, height } = wall.size();
      const pasted = pasteItems(board, open.id, read.json, n > 0 ? { offset: { dx: BOARD_DUPLICATE_OFFSET * n, dy: BOARD_DUPLICATE_OFFSET * n } } : { at: view.toWorld({ x: width / 2, y: height / 2 }) }, ctx.slug);
      if (!pasted.ok) {
        say(pasted.message);
        return;
      }
      if (pasted.ops.some((op) => op.op === 'add' && !gate.item(String(op.item.type)))) {
        say(NOT_HERE);
        return;
      }
      if (commit(pasted.ops, 'Paste')) view.setSelection(pasted.ids);
    });

    // OpenChamber takes the frame away with no word to it: what is being typed is kept in the draft while it is typed.
    let keep: ReturnType<typeof setTimeout> | null = null;
    listen(host, 'input', () => {
      keep ??= setTimeout(() => {
        keep = null;
        if (!disposed) doc.keepTyped();
      }, KEEP_TYPED_MS);
    }, true);
    listen(host, 'focusout', () => void (!disposed && doc.keepTyped()), true);
    cleanups.push(() => void (keep !== null && clearTimeout(keep)));
  }

  if (editable)
    cleanups.push(
      ctx.onBeforeLeave(async () => {
        closeFields();
        // Words typed into drawings the agent removed live only in this view: they go back on the wall before it closes.
        putAllBack();
        // What can't go back: the canvas stays open once, with a sentence, so the words are not lost unseen.
        if (waiting.size > 0 && !leaveHeld) {
          leaveHeld = true;
          options.onChange();
          say(LEAVE_WORDS);
          return false;
        }
        // The last change goes out before the view closes; what can't is in the draft and saved when the canvas opens again.
        if (doc.state().pending === 0) return true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waited = new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), LEAVE_WAIT_MS);
        });
        const saved = await Promise.race([doc.flush(), waited]);
        clearTimeout(timer);
        if (!saved) say(LEAVE_UNSAVED);
        return true;
      }),
    );

  const step = (which: 'undo' | 'redo'): void => {
    const { canUndo, canRedo } = doc.state();
    if (!(which === 'undo' ? canUndo : canRedo)) return;
    if (hidden()) {
      if (ctx.viewing() === null) say(UNDO_IN_PLAY);
      return;
    }
    const at = doc.stepPage(which);
    if (at !== null && at !== wallNow()?.id && ctx.walls.view()?.walls.some((one) => one.id === at) === true) ctx.walls.switchTo(at);
    if (which === 'undo') doc.undo();
    else doc.redo();
  };

  sync();

  return {
    view,
    tools,
    doc,
    tool: () => placing ?? tools.tool(),
    typesNext: () => tools.typesNext(),
    setTool,
    shape: () => shape,
    available,
    readOnly,
    selected: () => view.selection().map((id) => view.item(id)).filter((item): item is BoardItem => item !== undefined),
    commit,
    notices: () => [...doc.state().notices, ...[...waiting].map(([id, entry]): ChromeNotice => ({ kind: 'removed-editing', id, label: removedItemLabel(entry.item.type), words: entry.words }))],
    putBack: (id) => {
      const entry = waiting.get(id);
      if (entry === undefined) {
        const outcome = doc.putBack(id);
        if (!outcome.ok) say(outcome.message);
        return;
      }
      const back = tryPutBack(entry);
      if (!back.ok) {
        say(back.message);
        return;
      }
      waiting.delete(id);
      if (!hidden() && back.wall === wallNow()?.id) view.setSelection([back.id]);
      options.onChange();
    },
    dismiss: (id) => {
      if (waiting.delete(id)) options.onChange();
      else doc.dismissNotice(id);
    },
    undo: () => step('undo'),
    redo: () => step('redo'),
    dispose: () => {
      // The view can close without asking (the design is gone, another list): the same as a leave, with nobody to hold it.
      closeFields();
      putAllBack();
      disposed = true;
      cancelAnimationFrame(easing);
      wall.setDrawn(() => NONE);
      for (const cleanup of cleanups) cleanup();
      a11y.dispose();
      tools.dispose();
      view.dispose();
      // Never awaited: what did not go out in time is in the draft.
      doc.dispose();
      host.remove();
    },
  };
};

