// The drawings over a canvas's screens (documentation/specs/rail-parity-and-canvas-tools.md, Part T): the whiteboard's
// board view as a clear layer over the wall, its tools, and `drawings.json` behind them. The layer sits over the boards and
// under the comment pins. The wall keeps the camera, two fingers, the wheel and every press that is not on a drawing;
// the layer follows the camera in the same frame. Nothing here touches a screen, `design.json` or `layout.json`.
//
// Every change goes through `doc.apply` as one undo step and out by the drawings routes. Words in a drawing are painted
// on a canvas, never put in the page as HTML.

import { BOARD_DUPLICATE_OFFSET, copyItems, createClipboardMemory, pasteItems, readPaste, writeCopy } from '../../guest/whiteboard/clipboard.ts';
import type { BoardDoc, BoardDocState } from '../../guest/whiteboard/doc.ts';
import type { TypedWords } from '../../guest/whiteboard/draft.ts';
import { ensureWallPage, openDrawingsDoc } from '../../guest/drawings/source.ts';
import type { BoardItem, BoardOp, BoardPage } from '../../shared/board/schema.ts';
import { drawingsForWall } from '../../shared/drawings.ts';
import { h } from '../components/dom.ts';
import { currentDevice } from '../components/device.ts';
import { client, feed } from '../guest.ts';
import { arrowEnds, boxPicks, CANVAS_DRAW, CANVAS_STYLE, DRAWING_TOOLS, isNoteTool, type ArrowEndSpec, type NoteTool } from '../model/canvas-tools-model.ts';
import { toolGate } from '../model/board/tools/allowed.ts';
import { mountA11yTree } from '../whiteboard/a11y-tree.ts';
import type { ChromeNotice, ConnectorChoice, ShapeChoice, ToolId } from '../whiteboard/chrome/port.ts';
import { hostDrafts } from '../whiteboard/editor/board-editor.ts';
import { boardTaken, capRefusal, madeOnly, putBackPlan, removedItemLabel } from '../whiteboard/editor/editor-model.ts';
import { isTyping } from '../whiteboard/input/pointer-input.ts';
import { createBoardView } from '../whiteboard/render/board-surface.ts';
import type { BoardTool, BoardView } from '../whiteboard/render/board-view-types.ts';
import { createBoardTools, type BoardTools } from '../whiteboard/tools/board-tools.ts';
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
const KEEP_TYPED_MS = 500;
const LEAVE_WAIT_MS = 4000;
const FULL = 'This canvas holds as many drawings as it can.';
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
  /** Close the open field with its words, and save. */
  settle: () => Promise<void>;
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
  /** In Play the design works like the real thing, and an old version is of the screens: neither shows drawings. */
  const hidden = (): boolean => wall.el.dataset.mode === 'play' || ctx.viewing() !== null;
  const readOnly = (): boolean => {
    const state = doc.state();
    return !editable || hidden() || state.phase !== 'ready' || state.readOnlyReason !== null;
  };

  /** A wall nobody has drawn on has no page in the file yet. */
  let blank: BoardPage | null = null;
  const pageNow = (state: BoardDocState): BoardPage | null => {
    const open = wallNow();
    if (open === null) return null;
    const found = state.board === null ? null : drawingsForWall(state.board, open.id);
    if (found !== null) return found;
    if (blank?.id !== open.id) blank = { id: open.id, title: open.name, items: [] };
    return blank;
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
    if (asCanvasArrow(ops)) return true;
    const open = wallNow();
    if (open === null) return false;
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

  const view = createBoardView(host, {
    transparent: true,
    input: { target: wall.el, wants, moveCamera: (camera) => wall.setCamera(camera) },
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
    if (wall.cardEl() !== null && !wall.cardHasDraft()) wall.closeEmptyCard();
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
  let editingWas: { page: string; item: BoardItem; index: number } | null = null;
  const waitFor = (entry: { page: string; item: BoardItem; index: number; kept: KeptWords | undefined; words: string }): void => {
    serial += 1;
    waiting.set(`drawing-${serial}`, entry);
    options.onChange();
  };

  const tools = createBoardTools({
    view: { ...view, setTool: (tool) => view.setTool(typeof tool === 'object' && tool.id === 'connector' ? clickArrow(tool) : tool) },
    board: () => doc.state().board,
    commit,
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
      if (live()) options.onChange();
    },
    onAsk: () => options.onAsk(),
    reveal: () => {
      const { width, height } = wall.size();
      return width === 0 ? null : { area: { w: width, h: height, top: 0, right: 0, bottom: options.covered(), left: 0 }, minScale: ctx.surface === 'panel' ? TYPING_SCALE_MIN : 0 };
    },
    onTyping: options.onTyping,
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

  /** Keep the item being typed in as it was last on the wall, in case the agent takes it away. */
  const rememberEditing = (page: BoardPage): void => {
    const id = tools.editor.isOpen() ? tools.editor.editingId() : null;
    if (id === null) return;
    const index = page.items.findIndex((item) => item.id === id);
    const item = page.items[index];
    if (item !== undefined) editingWas = { page: page.id, item, index };
  };

  let shown: { page: BoardPage; readOnly: boolean } | null = null;
  const sync = (): void => {
    if (disposed) return;
    const page = pageNow(doc.state());
    const locked = readOnly();
    const off = hidden();
    host.toggleAttribute('data-off', off);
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
    options.onChange();
  };

  started = true;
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

  const settle = async (): Promise<void> => {
    if (tools.editor.isOpen()) tools.editor.close('commit');
    const field = document.activeElement;
    if (field instanceof HTMLElement && host.contains(field)) field.blur();
    if (doc.state().pending > 0) await Promise.race([doc.flush(), new Promise((done) => setTimeout(done, LEAVE_WAIT_MS))]);
  };

  sync();

  return {
    view,
    tools,
    doc,
    tool: () => placing ?? tools.tool(),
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
      const plan = readOnly() ? null : putBackPlan(doc.state().board, wallNow()?.id ?? null, entry, entry.kept);
      if (plan === null || !plan.ok) {
        say(plan?.message ?? 'Drawings can’t be changed right now.');
        return;
      }
      if (!commit(plan.ops, 'Put back')) return;
      waiting.delete(id);
      view.setSelection([plan.id]);
      options.onChange();
    },
    dismiss: (id) => {
      if (waiting.delete(id)) options.onChange();
      else doc.dismissNotice(id);
    },
    settle,
    dispose: () => {
      if (tools.editor.isOpen()) tools.editor.close('commit');
      disposed = true;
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

