// Feature mount: the canvas's bottom row and the drawings over its screens (documentation/features/canvas-drawing.md).
// It connects the row (`tool-row.ts`), the drawing layer (`drawing-layer.ts`), the notes layer (Note, Sticky note and
// Section), the ask bar and the view's one Undo. A phone shows the drawings and has no row; a page has neither.

import { toast } from '../components/actions.ts';
import { plural } from '../model/format.ts';
import { frameAabb } from '../model/board/geometry.ts';
import { revealPan } from '../model/screens-model.ts';
import { panBy } from '../../guest/camera.ts';
import { canvasKeyAction, canvasPalettes, canvasToolSet } from '../model/canvas-tools-model.ts';
import { BOARD_DUPLICATE_OFFSET } from '../../guest/whiteboard/clipboard.ts';
import type { ChromeActions, ChromeState } from '../whiteboard/chrome/port.ts';
import { palettesFor } from '../whiteboard/chrome/palettes.ts';
import { isTyping } from '../whiteboard/input/pointer-input.ts';
import { createDrawingLayer, type DrawingLayer } from './drawing-layer.ts';
import { setDrawingFind, setDrawingSeam } from './drawing-seam.ts';
import { askBarFor } from './feature-ask-bar.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountToolRow, type ToolRow } from './tool-row.ts';
import type { FeatureMount } from './view-context.ts';

/** How long Find waits for unsaved drawings to go out, ms. */
const FLUSH_WAIT_MS = 4000;
/** Room kept round a drawing Find brought into view, px. */
const FOUND_MARGIN = 24;
/** Words being typed keep this from the foot of the wall, and this much over them for the field's bar, px. */
const TYPED_MARGIN = 8;
const TYPED_BAR_ROOM = 96;
/** Where a letter is the control's own: a button that has the keyboard still lets the row's letters through. */
const KEEPS_LETTERS = 'select, [role="combobox"], [role="listbox"], [role="menu"], [role="dialog"], .dc-pop, .dc-composer, .dc-thread';

export const mount: FeatureMount = (ctx) => {
  const { wall } = ctx;
  const { notes } = wall;
  if (ctx.isPage || notes === null) return () => undefined;
  const editable = notes.editable;
  const say = (text: string): void => toast('info', text);

  let layer: DrawingLayer | null = null;
  let row: ToolRow | null = null;
  let ask: ChromeState['ask'] = { open: false, draft: false };

  // Pressed from the row the new item goes to the middle of the view; the menu's own places come from the notes layer.
  const insert = {
    label: 'Add',
    icon: 'plus' as const,
    entries: () => [
      { id: 'screen', label: 'Screen' },
      { id: 'link', label: 'Link card' },
    ],
    pick: (id: string) => {
      layer?.setTool('select');
      if (id === 'link') notes.run('link');
      else if (row !== null) wall.askForScreen(row.el.querySelector<HTMLElement>('[data-tool="insert"]') ?? row.askButton() ?? row.el);
    },
  };
  const full = canvasToolSet({ drawings: true, insert });
  const plain = canvasToolSet({ drawings: false, insert });

  const report = (outcome: { ok: true } | { ok: false; message: string }): void => {
    if (!outcome.ok) say(outcome.message);
  };
  const toggleAsk = (): void => askBarFor(wall)?.toggle();
  const none = (): void => undefined;
  const actions: ChromeActions = {
    say,
    setTool: (tool, option) => layer?.setTool(tool, option),
    setDraw: (patch) => {
      layer?.tools.setDraw(patch);
      paint();
    },
    setRoute: (route) => {
      layer?.tools.setRoute(route);
      paint();
    },
    swapShape: (choice) => layer?.tools.swapShape(choice),
    undo: () => layer?.undo(),
    redo: () => layer?.redo(),
    applyOps: (ops, label) => layer?.commit(ops, label),
    applyStyle: (patch) => layer?.tools.applyStyle(patch),
    editLabel: (id) => layer?.tools.activate(id),
    askAgent: () => askBarFor(wall)?.focus(),
    toggleAsk,
    retrySave: () => layer?.doc.retry(),
    showChange: (id) => {
      const change = layer?.doc.noticeChange(id) ?? null;
      if (change !== null) layer?.view.setSelection(change.ids);
    },
    undoAgentChange: (id) => layer && report(layer.doc.undoAgentChange(id)),
    redoAgentChange: (id) => layer && report(layer.doc.redoAgentChange(id)),
    useMine: (id, itemId) => layer && report(layer.doc.useMine(id, itemId)),
    askToFix: () => {
      const bar = askBarFor(wall);
      if (bar === undefined) return;
      if (bar.text().trim() === '') bar.setText('drawings.json can’t be read. Please fix it and keep the drawings.');
      bar.focus();
    },
    restoreLastGood: () => ctx.drawers.active() !== 'versions' && ctx.drawers.toggle('versions'),
    putBack: (id) => layer?.putBack(id),
    putBackAll: () => layer?.notices().filter((notice) => notice.kind === 'removed-editing').forEach((notice) => layer?.putBack(notice.id)),
    discardAllTyped: () => layer?.notices().filter((notice) => notice.kind === 'removed-editing').forEach((notice) => layer?.dismiss(notice.id)),
    dismissNotice: (id) => layer?.dismiss(id),
    duplicateSelection: () => layer?.tools.duplicateItems(layer.view.selection(), { dx: BOARD_DUPLICATE_OFFSET, dy: BOARD_DUPLICATE_OFFSET }),
    deleteSelection: () => layer?.tools.deleteItems(layer.view.selection()),
    focusBoard: () => layer?.view.element.focus({ preventScroll: true }),
    // The wall has these controls of its own, and the canvas's pages are its walls.
    zoomBy: none,
    zoomTo: none,
    fit: none,
    selectPage: none,
    addPage: none,
    renamePage: none,
    deletePage: none,
    movePage: none,
    openComment: none,
  };

  let chip = '';
  const paint = (): void => {
    if (layer === null) return;
    const items = layer.selected();
    if (row !== null) {
      const { doc, tools } = layer;
      const state = doc.state();
      row.setTools(layer.available() === false ? plain : full);
      row.setQuiet(wall.el.dataset.mode === 'play' || ctx.viewing() !== null);
      row.update({
        tool: layer.tool(),
        // The walls are the drawings' pages: a change on a wall that is still there is not "a page removed".
        pages: (ctx.walls.view()?.walls ?? []).map((wallOf) => ({ id: wallOf.id, title: wallOf.name, depth: 0 })),
        shape: layer.shape(),
        draw: tools.draw(),
        route: tools.route(),
        selection: { items },
        palettes: canvasPalettes(palettesFor(layer.view.scheme())),
        canUndo: state.canUndo,
        canRedo: state.canRedo,
        // An older service has nothing to save and nothing to say about it.
        save: layer.available() === false ? { kind: 'saved' } : state.save,
        notices: layer.notices(),
        ...(ask === undefined ? {} : { ask }),
      });
    }
    const words = items.length === 0 ? '' : plural(items.length, 'drawing');
    if (words !== chip) {
      chip = words;
      // The ask is about what was picked last: a drawing takes the place of a screen part.
      if (words !== '' && askBarFor(wall)?.selection() != null) askBarFor(wall)?.setSelection(null);
      askBarFor(wall)?.setChipLabel(words === '' ? null : { tag: 'Drawing', text: words, where: '' });
    }
  };

  layer = createDrawingLayer({
    ctx,
    editable,
    onChange: () => paint(),
    onAsk: toggleAsk,
    say,
    onTyping: (on) => {
      if (row !== null) row.el.dataset.typing = String(on);
    },
    covered: () => row?.height() ?? 0,
  });
  const drawings = layer;

  /** The drawing Find picked, while it is still the one picked. */
  let found: string | null = null;
  const hideFound = (): void => {
    const picked = drawings.view.selection();
    if (found !== null && picked.length === 1 && picked[0] === found) drawings.view.setSelection([]);
    found = null;
  };
  setDrawingFind(wall, {
    flush: async () => {
      // Never for long: a save that can't go out leaves the file as it is, and Find is told so.
      if (drawings.doc.state().pending > 0) await Promise.race([drawings.doc.flush(), new Promise((done) => setTimeout(done, FLUSH_WAIT_MS))]);
      return drawings.doc.state().pending === 0;
    },
    show: (wallId, itemId, coverNow) => {
      if (ctx.walls.open() !== wallId) ctx.walls.switchTo(wallId);
      // In Play and on an old version no drawings show, so there is nothing to bring into view.
      if (wall.el.dataset.mode === 'play' || ctx.viewing() !== null) return;
      if (drawings.tool() !== 'select') drawings.setTool('select');
      drawings.view.setSelection([itemId]);
      // What got picked: a drawing in a group picks its group.
      found = drawings.view.selection()[0] ?? null;
      const frame = drawings.view.itemFrame(itemId);
      const camera = wall.getCamera();
      if (frame === undefined) return;
      const box = frameAabb(frame);
      const cover = coverNow();
      const area = wall.el.getBoundingClientRect();
      // The find card is over the top of a narrow wall and down the right of a wide one.
      const wide = cover !== null && cover.width > area.width * 0.6;
      const top = cover !== null && wide ? Math.max(0, Math.min(cover.bottom - area.top, area.height * 0.7)) : 0;
      const right = cover !== null && !wide ? Math.max(0, area.right - cover.left) : 0;
      // The formatting bar of the drawing just picked, and any notice, sit above the tools.
      const bottom = Math.min(area.height * 0.5, row?.fullHeight() ?? 0);
      const pan = revealPan(
        { x: camera.x + box.x * camera.scale, y: camera.y + box.y * camera.scale - top, w: box.w * camera.scale, h: box.h * camera.scale },
        { w: area.width - right, h: area.height - top - bottom },
        FOUND_MARGIN,
      );
      if (pan.dx !== 0 || pan.dy !== 0) wall.setCamera(panBy(camera, pan.dx, pan.dy));
    },
    hide: hideFound,
    onChange: (listener) => {
      let { board } = drawings.doc.state();
      let failed = drawings.doc.state().save.kind === 'failed';
      return drawings.doc.subscribe((state) => {
        // The words on the wall are the same, but the file Find read did not hold them until now.
        const landed = failed && state.save.kind === 'saved';
        failed = state.save.kind === 'failed' || (failed && !landed);
        if (state.board === board && !landed) return;
        board = state.board;
        listener();
      });
    },
  });
  if (!editable) {
    paint();
    return () => {
      setDrawingFind(wall, null);
      drawings.dispose();
    };
  }

  const design = wall.el.closest<HTMLElement>('.dc-design');
  row = mountToolRow({
    surface: ctx.surface,
    actions,
    popupHost: () => ctx.actions.host,
    set: full,
    // What else floats at the bottom of the wall (the minimap, the hints) keeps clear of the row.
    onSize: () => {
      const { style } = design ?? wall.el;
      style.setProperty('--dc-tool-row', `${Math.round(row?.height() ?? 0)}px`);
      // With the options and the notices above the tools, for what sits in the middle of the wall.
      style.setProperty('--dc-tool-row-all', `${Math.round(row?.fullHeight() ?? 0)}px`);
    },
  });
  const bar = row;
  ctx.slots.overlay.append(bar.el);

  // A tablet's keyboard (or a drawer) takes the lower part of the wall while words are typed: the wall moves so they stay in sight,
  // with the field's own bar above them. Of words taller than what is left, the end shows.
  const keepTyped = new ResizeObserver(() => {
    const field = document.activeElement?.closest('.dc-draw-layer :is(.dc-wb-editor, .dc-wb-cell-input)');
    if (field == null) return;
    const box = field.getBoundingClientRect();
    const area = wall.el.getBoundingClientRect();
    const room = area.height - bar.height();
    const over = Math.min(TYPED_BAR_ROOM, Math.max(0, room - box.height - TYPED_MARGIN));
    const h = Math.min(box.height, Math.max(0, room - over - TYPED_MARGIN));
    const top = box.bottom - h - area.top;
    const to = Math.min(Math.max(top, over), Math.max(over, room - TYPED_MARGIN - h));
    if (Math.abs(to - top) >= 1) wall.setCamera(panBy(wall.getCamera(), 0, to - top));
  });
  if (ctx.surface === 'panel') keepTyped.observe(wall.el);

  setDrawingSeam(wall, {
    picked: () => drawings.selected().map((item) => item.id),
    clear: () => drawings.view.setSelection([]),
    askChanged: (state) => {
      ask = state;
      paint();
    },
    askButton: () => bar.askButton(),
    rowHeight: () => bar.height(),
  });
  const stopUndo = undoSlotFor(wall).drawings({ last: () => drawings.doc.lastStep()?.order ?? null, steps: () => drawings.doc.steps(), undo: () => drawings.undo() });

  // The row's letters, wherever the keyboard is on the canvas but in a field. First in line: Shift+P is the pencil, not Present.
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || isTyping(event.target) || ctx.viewing() !== null) return;
    if (event.target instanceof Element && event.target.closest(KEEPS_LETTERS) !== null) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ((event.shiftKey && event.key.toLowerCase() === 'z') || (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'y'))) {
      if (!drawings.doc.state().canRedo) return;
      event.preventDefault();
      event.stopPropagation();
      drawings.redo();
      return;
    }
    // The keyboard may still be on the wall when a letter turned a tool on: Escape puts it away from there too.
    if (event.key === 'Escape' && drawings.tool() !== 'select' && drawings.tool() !== 'hand' && event.target === wall.el) {
      event.preventDefault();
      event.stopPropagation();
      drawings.setTool('select');
      return;
    }
    // After Ctrl or ⌘+arrow made a shape, a letter is its text: the drawing layer hears it next.
    if (drawings.typesNext()) return;
    const action = canvasKeyAction({ key: event.key, code: event.code, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, repeat: event.repeat });
    if (action === null) return;
    const playing = wall.el.dataset.mode === 'play';
    if (playing && action.kind === 'tool') return;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === 'ask') toggleAsk();
    // The keys put a note, a sticky or a section in the middle of the view at once, as they always have.
    else if (action.tool === 'note' || action.tool === 'sticky' || action.tool === 'section') {
      drawings.setTool('select');
      notes.add(action.tool);
    } else if (action.tool === 'hand') drawings.setTool(drawings.tool() === 'hand' ? 'select' : 'hand');
    else drawings.setTool(action.tool);
  };
  wall.el.addEventListener('keydown', onKey, true);
  bar.el.addEventListener('keydown', onKey);
  const stopNotes = notes.onChange(() => paint());
  paint();

  return () => {
    wall.el.removeEventListener('keydown', onKey, true);
    stopNotes();
    keepTyped.disconnect();
    stopUndo();
    setDrawingSeam(wall, null);
    setDrawingFind(wall, null);
    bar.dispose();
    drawings.dispose();
    // A nudge still waiting for its pause goes out now, while the free canvas feature still listens.
    notes.flush();
    (design ?? wall.el.parentElement)?.style.removeProperty('--dc-tool-row');
    design?.style.removeProperty('--dc-tool-row-all');
  };
};
