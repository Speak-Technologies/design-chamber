// The Table tool and editing a table in place (requirement spec "Tables"; technical AD-4 `table`, AD-18). A click with
// the tool (or Enter, or Insert, Table) makes a 3 by 3 table and opens its first cell. Double-click a table, tap the
// selected one, or press Enter on it to move around its cells like a spreadsheet:
//
// - arrows, Tab and Shift+Tab, Enter and Shift+Enter, Home and End (Ctrl for the corners); Shift with an arrow grows a
//   range; a letter or F2 starts typing in the cell, Enter or Tab keeps it and moves on, Escape drops it; Delete empties
//   the range; Escape again leaves the cells with the table still selected.
// - Alt+arrows add a row or column on that side, Alt+Backspace deletes the row, Alt+Shift+Backspace the column,
//   Alt+Shift+Left and Right make the column narrower or wider; the same are in the Table options menu (the button at
//   the table’s top right, or Shift+F10), with the header row, alignment, heat colours and Copy.
// - Column edges can be dragged (grips along the top while the table is selected).
// - Ctrl+C copies the range as text a spreadsheet takes (a formula is never run); a paste fills cells from the active one.
// - Cell colour (the swatch button beside Table options, or Cell colour in its menu) colours the range, or every cell
//   when none is picked, from the block palette, in one undo step; No colour takes it off. Ctrl+A picks every cell.
//   Typing, Delete and a paste keep a cell's colour (shared/board/table/fill.ts).
//
// Every edit is one undo step. A cap answers with its sentence. When the agent removes the table while a cell is being
// typed in, the words go to the editor’s "removed while you were editing" notice (`onGone`).

import type { TypedWords } from '../../../guest/whiteboard/draft.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../shared/board/schema.ts';
import { cellAt, cellBox, tableGeometry, tableSize } from '../../../shared/board/scene/table.ts';
import type { SceneLook } from '../../../shared/board/scene/build.ts';
import { cellText } from '../../../shared/board/table/copy.ts';
import { cellFill, type CellFill } from '../../../shared/board/table/fill.ts';
import type { TableGrid } from '../../../shared/board/table/tsv.ts';
import { h } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import { openMenu, openPopover, type MenuEntry, type PopoverHandle } from '../../components/kit.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import {
  allCells,
  alignColOps,
  CELL_CHARS_CUT,
  cellLabel,
  cellValue,
  clampCell,
  clearOps,
  COL_STEP,
  colWidthOps,
  copyRangeText,
  deleteColOps,
  deleteRowOps,
  drawnColWidths,
  fillRangeOps,
  fillSentence,
  headerColOps,
  headerRowOps,
  HEAT_SCALES,
  heatLine,
  heatOps,
  insertColOps,
  insertRowOps,
  moveCell,
  moveColOps,
  moveRowOps,
  moveTarget,
  newTableOps,
  pasteIntoOps,
  rangeFill,
  rangeOf,
  setCellOps,
  tableCutSentence,
  type Cell,
  type CellRange,
  type Edit,
} from '../../model/board/table/table-edit.ts';
import { cellName, heatFacts, type HeatScaleId } from '../../model/board/table/table-heat.ts';
import { frameAabb } from '../../model/board/geometry.ts';
import { ROTATE_OFFSET_PX } from '../../model/board/transform.ts';
import { readableScale, revealCamera, revealTarget, type RevealArea } from '../../model/board/text/edit-box.ts';
import { palettesFor } from '../chrome/palettes.ts';
import { focusSwatchGrid, mountSwatchGrid, SWATCH_MIXED } from '../chrome/swatch-grid.ts';
import type { BoardTool, BoardView } from '../render/board-view-types.ts';
import type { KeptWords } from '../text-editor/text-editor.ts';
import type { ToolHost } from './tool-host.ts';

/** A cell's text, world px: what the scene draws it at. */
const cellTextPx = (box: Box): number => Math.min(16, box.h * 0.6);
/** Room over a table for its turn handle and its own buttons, px. */
const CELL_ROOM_PX = ROTATE_OFFSET_PX + 12;

export type TableWas = { page: string; item: BoardItem; index: number };

export type TableDeps = {
  host: ToolHost;
  /** The board now, for `typed`. */
  board?: () => BoardFile | null;
  /** A sentence for the user (a cap, a copy that could not be made). */
  say: (text: string, tone: 'info' | 'warning') => void;
  /** A short sentence for screen readers (the cell now). */
  announce?: (text: string) => void;
  /** The agent removed the table while a cell was being typed in: what was typed and how to put it back. */
  onGone?: (was: TableWas, kept: KeptWords, words: string) => void;
  /** A new table is on the board and its first cell is about to open: bring it into view. */
  onPlaced?: (frame: Box) => void;
  /** Where a cell that starts typing must show, and how close (the text editor's `reveal`). */
  reveal?: () => { area: RevealArea; minScale: number; minTextPx?: number; edge?: number } | null;
  /** A touch screen: bigger grips and the options button. */
  coarse?: boolean;
  /** Where the Cell colour box is mounted (the app root); the page’s body when omitted. */
  popupHost?: () => HTMLElement;
  /** The look the board is drawn with: the open cell field shows a coloured cell’s colour and ink. */
  look?: () => SceneLook;
};

export type TableController = {
  /** The Table tool: a click makes a table there. */
  tool: BoardTool;
  /** A new table centred on `at` (the tool, Enter, a paste of spreadsheet cells, a CSV file). */
  place: (at: Point, grid?: TableGrid, header?: boolean) => void;
  /** Go into a table’s cells (`edit`: start typing in the cell). False when it is not a table that can change. */
  enter: (id: string, cell?: Cell | Point, edit?: boolean) => boolean;
  /** The table and cell being edited now, or null. */
  active: () => { id: string; cell: Cell } | null;
  /** The words typed so far in the open cell, as closing it would save them; null when there are none, or it was emptied. */
  typed: () => TypedWords | null;
  /** Text pasted while in a table’s cells: fills cells from the active one. False when not in a table. */
  paste: (grid: TableGrid) => boolean;
  /** The range as safe tab-separated text (Ctrl+C in the cells), or null when not in a table. */
  copy: () => string | null;
  /** Empty the range (Ctrl+X after the copy): one undo step. */
  clearRange: () => void;
  /** Colour the range (every cell when none is picked), null takes it off: one undo step. */
  colour: (fill: CellFill | null) => void;
  /** The selected table's own buttons (Cell colour, Table options) while they show. */
  controls: () => HTMLElement[];
  /** Opens the selected table's menu (Shift+F10). False when no table is selected. */
  openMenu: () => boolean;
  /** The range’s colour now, or null when no table is selected. */
  colourNow: () => { fill: CellFill | null | 'mixed'; range: CellRange } | null;
  /** The board’s page or selection changed: follow the table, notice it went. */
  sync: () => void;
  /** The camera moved: the cell field, grips and options button follow. */
  followCamera: () => void;
  dispose: () => void;
};

/** Screen px from a column edge where the pointer grabs it (more on touch). */
const GRIP_PX = 8;
const GRIP_TOUCH_PX = 22;

export const createTableController = (deps: TableDeps): TableController => {
  const { host } = deps;
  const view: BoardView = host.view;
  const doc = view.element.ownerDocument;
  const win = doc.defaultView ?? window;
  let disposed = false;

  /** Cell mode: which table, the range’s anchor and the active cell. */
  let mode: { id: string; anchor: Cell; active: Cell } | null = null;
  /** The field open on a cell. */
  let field: { cell: Cell; was: TableWas; original: string; opened: { on: BoardFile | null; item: BoardItem; cell: Cell } } | null = null;
  /** A column edge being dragged. */
  let drag: { id: string; c: number; startX: number; width: number; now: number; pointer: number } | null = null;
  /** A row or column being dragged to a new place by its handle. */
  let moving: { id: string; axis: 'row' | 'col'; from: number; to: number; pointer: number } | null = null;

  const layer = h('div', { class: 'dc-wb-table-layer' });
  view.domLayer.append(layer);
  const input = h('textarea', { class: 'dc-wb-cell-input', rows: 1, spellcheck: 'false', autocomplete: 'off', hidden: true });
  const options = h('button', { type: 'button', class: 'oc-sdk dc-wb-table-options', 'aria-label': 'Table options', title: 'Table options (Shift+F10)', 'aria-haspopup': 'menu', 'aria-expanded': 'false', hidden: true }, icon('more', 16));
  const grips = h('div', { class: 'dc-wb-table-grips', hidden: true });
  // The heat colours' legend under the selected table: the line, its lowest number, the scale, its highest.
  const legendLine = h('span', { class: 'dc-wb-table-legend-line' });
  const legendMin = h('span', { class: 'dc-wb-table-legend-num' });
  const legendBar = h('span', { class: 'dc-wb-table-legend-bar', 'aria-hidden': 'true' });
  const legendMax = h('span', { class: 'dc-wb-table-legend-num' });
  const legend = h('div', { class: 'dc-wb-table-legend', role: 'note', hidden: true }, legendLine, legendMin, legendBar, legendMax);
  // Handles to drag the active cell's row and column to a new place (the options menu and Alt+Shift+Up or Down do it
  // from the keyboard, so the handles are hidden from screen readers).
  const rowHandle = h('div', { class: 'dc-wb-table-move', 'data-axis': 'row', 'aria-hidden': 'true', title: 'Drag to move the row (Alt+Shift+Up or Down)', hidden: true }, icon('grip', 14));
  const colHandle = h('div', { class: 'dc-wb-table-move', 'data-axis': 'col', 'aria-hidden': 'true', title: 'Drag to move the column (Table options, Move column)', hidden: true }, icon('grip', 14));
  // Cell colour: beside Table options, the colour now as a dot (empty for none, split for mixed).
  const fillDot = h('span', { class: 'dc-wb-swatch', 'aria-hidden': 'true' });
  const fillButton = h('button', { type: 'button', class: 'oc-sdk dc-wb-table-fill', 'aria-label': 'Cell colour', title: 'Cell colour', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', hidden: true }, fillDot);
  const legendOwn = h('span', { class: 'dc-wb-table-legend-own' });
  legend.append(legendOwn);
  layer.append(grips, legend, rowHandle, colHandle, input, fillButton, options);

  const tableOf = (id: string): BoardItem | null => {
    const item = view.item(id);
    return item !== undefined && item.type === 'table' ? item : null;
  };
  const frameOf = (id: string): Box | null => {
    const frame = view.itemFrame(id);
    return frame === undefined ? null : { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  };
  const changeable = (item: BoardItem): boolean => item.lock !== true && !host.readOnly();

  const wasOf = (id: string): TableWas | null => {
    const page = view.page();
    if (page === null) return null;
    const index = page.items.findIndex((item) => item.id === id);
    const item = page.items[index];
    return item === undefined ? null : { page: page.id, item, index };
  };

  const commitEdit = (edit: Edit, label: string): boolean => {
    if (!edit.ok) {
      deps.say(edit.message, 'warning');
      return false;
    }
    host.commit(edit.ops, label);
    return edit.ops.length > 0;
  };

  // ---------------------------------------------------------------- the overlay
  const drawCells = (ctx: CanvasRenderingContext2D): void => {
    if (mode === null) return;
    const item = tableOf(mode.id);
    const frame = frameOf(mode.id);
    if (item === null || frame === null) return;
    const geo = tableGeometry(item, frame);
    const theme = host.theme();
    const range = rangeOf(mode.anchor, mode.active);
    const corner = (box: Box): { x: number; y: number; w: number; h: number } => {
      const a = view.toScreen({ x: box.x, y: box.y });
      const b = view.toScreen({ x: box.x + box.w, y: box.y + box.h });
      return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    };
    ctx.save();
    if (range.r0 !== range.r1 || range.c0 !== range.c1) {
      const top = cellBox(geo, range.r0, range.c0);
      const bottom = cellBox(geo, range.r1, range.c1);
      const box = corner({ x: top.x, y: top.y, w: bottom.x + bottom.w - top.x, h: bottom.y + bottom.h - top.y });
      ctx.fillStyle = theme.selection;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
    }
    const box = corner(cellBox(geo, mode.active.r, mode.active.c));
    ctx.strokeStyle = theme.focus;
    ctx.lineWidth = 4;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    if (moving !== null && moving.id === mode.id && moving.to !== moving.from) {
      // Where the row or column lands: a guide line at that edge.
      const edges = moving.axis === 'col' ? geo.xs : geo.ys;
      const at = edges[moving.to > moving.from ? moving.to + 1 : moving.to] ?? 0;
      const a = view.toScreen(moving.axis === 'col' ? { x: at, y: frame.y } : { x: frame.x, y: at });
      const b = view.toScreen(moving.axis === 'col' ? { x: at, y: frame.y + frame.h } : { x: frame.x + frame.w, y: at });
      ctx.strokeStyle = theme.guide;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    if (drag !== null && drag.id === mode.id) {
      const x = view.toScreen({ x: (geo.xs[drag.c] ?? 0) + drag.now, y: frame.y }).x;
      const y0 = view.toScreen({ x: 0, y: frame.y }).y;
      const y1 = view.toScreen({ x: 0, y: frame.y + frame.h }).y;
      ctx.strokeStyle = theme.guide;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
    }
    ctx.restore();
  };
  const stopOverlay = view.addOverlay?.(drawCells) ?? ((): void => undefined);

  // ---------------------------------------------------------------- the DOM over the table
  /** The one table selected (in its cells or not), or null. */
  const selectedTable = (): BoardItem | null => {
    if (mode !== null) return tableOf(mode.id);
    const ids = view.selection();
    if (ids.length !== 1 || ids[0] === undefined) return null;
    const item = tableOf(ids[0]);
    return item !== null && changeable(item) ? item : null;
  };

  const placeDom = (): void => {
    const item = selectedTable();
    const frame = item === null ? null : frameOf(item.id);
    const turned = item === null ? false : (view.itemFrame(item.id)?.rotation ?? 0) !== 0;
    options.hidden = item === null || frame === null || host.readOnly();
    fillButton.hidden = options.hidden;
    grips.hidden = options.hidden || turned;
    placeLegend(item, frame, turned);
    placeMoveHandles(item, frame, turned);
    if (item === null || frame === null) {
      input.hidden = true;
      return;
    }
    const scale = view.camera().scale;
    const topRight = view.toScreen({ x: frame.x + frame.w, y: frame.y });
    const size = deps.coarse === true ? 44 : 28;
    options.style.left = `${Math.round(topRight.x - size)}px`;
    options.style.top = `${Math.round(topRight.y - size - 6)}px`;
    fillButton.style.left = `${Math.round(topRight.x - size * 2 - 4)}px`;
    fillButton.style.top = options.style.top;
    paintFillButton(item);
    if (!grips.hidden) {
      const geo = tableGeometry(item, frame);
      const width = deps.coarse === true ? GRIP_TOUCH_PX * 2 : GRIP_PX * 2;
      const top = view.toScreen({ x: frame.x, y: frame.y }).y;
      const bottom = view.toScreen({ x: frame.x, y: frame.y + frame.h }).y;
      const height = Math.max(16, Math.min(bottom - top, (geo.ys[1] ?? frame.y + 40) * scale - frame.y * scale));
      // On touch the grip is a 44 px target however short the header row is; the line it shows keeps the row’s height.
      const reach = deps.coarse === true ? Math.max(44, height) : height;
      const inset = (reach - height) / 2;
      while (grips.children.length > geo.cols) grips.lastElementChild?.remove();
      while (grips.children.length < geo.cols) grips.append(gripFor(grips.children.length));
      [...grips.children].forEach((grip, c) => {
        const el = grip as HTMLElement;
        const x = view.toScreen({ x: geo.xs[c + 1] ?? frame.x, y: frame.y }).x;
        el.style.left = `${Math.round(x - width / 2)}px`;
        el.style.top = `${Math.round(top - inset)}px`;
        el.style.width = `${width}px`;
        el.style.height = `${Math.round(reach)}px`;
        el.style.setProperty('--dc-grip-inset', `${Math.round(inset)}px`);
      });
    }
    if (field !== null && mode !== null) {
      const geo = tableGeometry(item, frame);
      const box = cellBox(geo, field.cell.r, field.cell.c);
      const a = view.toScreen({ x: box.x, y: box.y });
      input.style.left = `${Math.round(a.x)}px`;
      input.style.top = `${Math.round(a.y)}px`;
      input.style.width = `${Math.max(24, Math.round(box.w * scale))}px`;
      input.style.height = `${Math.max(16, Math.round(box.h * scale))}px`;
      input.style.fontSize = `${Math.max(8, cellTextPx(box) * scale)}px`;
      input.style.padding = `0 ${Math.max(2, 10 * scale)}px`;
      input.hidden = false;
    } else input.hidden = true;
  };

  /** The legend under a selected table with heat colours on a line that has numbers. */
  const placeLegend = (item: BoardItem | null, frame: Box | null, turned: boolean): void => {
    const facts = item === null ? null : heatFacts(item);
    if (item === null || frame === null || turned || facts === null || facts.min === null || facts.max === null) {
      legend.hidden = true;
      return;
    }
    legendLine.textContent = `${facts.line}:`;
    // Cells with a colour of their own show it instead of the heat colour; the legend says which.
    legendOwn.textContent = facts.ownColour ?? '';
    legendOwn.hidden = facts.ownColour === null;
    legendMin.textContent = facts.min;
    legendMax.textContent = facts.max;
    // The scale's own colours (checked #rrggbb from the heat rules), the same the cells are drawn in.
    legendBar.style.backgroundImage = `linear-gradient(to right, ${facts.colors.join(', ')})`;
    legend.setAttribute('aria-label', `Heat colours on ${facts.line.replace(/^Row/, 'row').replace(/^Column/, 'column')}: lowest ${facts.min}, highest ${facts.max}${facts.notNumbers === null ? '' : `. ${facts.notNumbers}`}${facts.ownColour === null ? '' : `. ${facts.ownColour}`}`);
    const at = view.toScreen({ x: frame.x, y: frame.y + frame.h });
    legend.style.left = `${Math.round(at.x)}px`;
    legend.style.top = `${Math.round(at.y + 6)}px`;
    legend.hidden = false;
  };

  /** The row and column handles beside the active cell (cell mode only, not while typing or turned). */
  const placeMoveHandles = (item: BoardItem | null, frame: Box | null, turned: boolean): void => {
    const show = item !== null && frame !== null && !turned && mode !== null && mode.id === item.id && field === null && !host.readOnly() && changeable(item);
    rowHandle.hidden = !show;
    colHandle.hidden = !show;
    if (!show || mode === null || item === null || frame === null) return;
    const geo = tableGeometry(item, frame);
    const size = deps.coarse === true ? 44 : 24;
    const cell = mode.active;
    const rowMid = view.toScreen({ x: frame.x, y: ((geo.ys[cell.r] ?? frame.y) + (geo.ys[cell.r + 1] ?? frame.y)) / 2 });
    rowHandle.style.left = `${Math.round(rowMid.x - size - 4)}px`;
    rowHandle.style.top = `${Math.round(rowMid.y - size / 2)}px`;
    const colMid = view.toScreen({ x: ((geo.xs[cell.c] ?? frame.x) + (geo.xs[cell.c + 1] ?? frame.x)) / 2, y: frame.y });
    // Kept clear of the Cell colour and options buttons at the table's top right.
    const optionsLeft = view.toScreen({ x: frame.x + frame.w, y: frame.y }).x - (deps.coarse === true ? 44 : 28) * 2 - 4;
    colHandle.style.left = `${Math.round(Math.min(colMid.x - size / 2, optionsLeft - size - 4))}px`;
    colHandle.style.top = `${Math.round(colMid.y - size - 4)}px`;
  };

  /** Commits a row or column move and keeps the active cell on the line that moved. */
  const commitMove = (item: BoardItem, frame: Box, axis: 'row' | 'col', from: number, to: number): void => {
    const ops = axis === 'row' ? moveRowOps(item, from, to) : moveColOps(item, frame, from, to);
    if (ops.length === 0 || mode === null) return;
    host.commit(ops, axis === 'row' ? 'Move row' : 'Move column');
    const at = mode.active;
    moveTo(axis === 'row' ? { r: to, c: at.c } : { r: at.r, c: to });
  };

  const handleDrag = (handle: HTMLElement, axis: 'row' | 'col'): void => {
    const along = (event: PointerEvent): number => {
      const rect = view.element.getBoundingClientRect();
      const world = view.toWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top });
      return axis === 'col' ? world.x : world.y;
    };
    handle.addEventListener('pointerdown', (event) => {
      if (mode === null || event.button !== 0) return;
      const item = tableOf(mode.id);
      if (item === null || !changeable(item)) return;
      event.stopPropagation();
      event.preventDefault();
      const from = axis === 'row' ? mode.active.r : mode.active.c;
      moving = { id: item.id, axis, from, to: from, pointer: event.pointerId };
      handle.dataset.moving = 'true';
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // A synthetic pointer cannot be captured; the drag still works while it stays on the handle.
      }
    });
    handle.addEventListener('pointermove', (event) => {
      if (moving === null || event.pointerId !== moving.pointer) return;
      const item = tableOf(moving.id);
      const frame = frameOf(moving.id);
      if (item === null || frame === null) return;
      const geo = tableGeometry(item, frame);
      moving.to = moveTarget(axis === 'col' ? geo.xs : geo.ys, moving.from, along(event));
      view.requestOverlay();
    });
    const end = (event: PointerEvent, keep: boolean): void => {
      if (moving === null || event.pointerId !== moving.pointer) return;
      const done = moving;
      moving = null;
      delete handle.dataset.moving;
      const item = tableOf(done.id);
      const frame = frameOf(done.id);
      if (keep && item !== null && frame !== null && done.to !== done.from) commitMove(item, frame, done.axis, done.from, done.to);
      view.requestOverlay();
    };
    handle.addEventListener('pointerup', (event) => end(event, true));
    handle.addEventListener('pointercancel', (event) => end(event, false));
    handle.addEventListener('lostpointercapture', (event) => end(event, false));
  };
  handleDrag(rowHandle, 'row');
  handleDrag(colHandle, 'col');

  // ---------------------------------------------------------------- column widths by dragging
  const gripFor = (c: number): HTMLElement => {
    const grip = h('div', { class: 'dc-wb-table-grip', 'aria-hidden': 'true', title: 'Drag to change the column width (Alt+Shift+Left or Right)' });
    grip.addEventListener('pointerdown', (event) => {
      const item = selectedTable();
      const frame = item === null ? null : frameOf(item.id);
      if (item === null || frame === null || event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      const width = drawnColWidths(item, frame)[c] ?? 0;
      drag = { id: item.id, c, startX: view.toWorld({ x: event.clientX - view.element.getBoundingClientRect().left, y: 0 }).x, width, now: width, pointer: event.pointerId };
      try {
        grip.setPointerCapture(event.pointerId);
      } catch {
        // A synthetic pointer cannot be captured; the drag still works while it stays on the grip.
      }
      if (mode === null || mode.id !== item.id) mode = { id: item.id, anchor: { r: 0, c }, active: { r: 0, c } };
      view.requestOverlay();
    });
    grip.addEventListener('pointermove', (event) => {
      if (drag === null || event.pointerId !== drag.pointer) return;
      const x = view.toWorld({ x: event.clientX - view.element.getBoundingClientRect().left, y: 0 }).x;
      drag.now = Math.max(40, drag.width + x - drag.startX);
      view.requestOverlay();
    });
    const end = (event: PointerEvent, keep: boolean): void => {
      if (drag === null || event.pointerId !== drag.pointer) return;
      const done = drag;
      drag = null;
      const item = tableOf(done.id);
      const frame = frameOf(done.id);
      if (keep && item !== null && frame !== null) host.commit(colWidthOps(item, frame, done.c, done.now), 'Change column width');
      view.requestOverlay();
    };
    grip.addEventListener('pointerup', (event) => end(event, true));
    grip.addEventListener('pointercancel', (event) => end(event, false));
    return grip;
  };

  // ---------------------------------------------------------------- the cell field
  const say = (cell: Cell): void => {
    if (mode === null) return;
    const item = tableOf(mode.id);
    if (item !== null) deps.announce?.(cellLabel(item, cell));
  };

  /** Words too small to read, or a cell out of sight: the board comes closer, just enough. */
  const revealCell = (item: BoardItem, cell: Cell): void => {
    const ask = deps.reveal?.() ?? null;
    const frame = frameOf(item.id);
    if (ask === null || frame === null) return;
    const box = cellBox(tableGeometry(item, frame), cell.r, cell.c);
    const least = readableScale(ask, cellTextPx(box));
    const whole = view.itemFrame(item.id);
    const target = revealTarget(box, whole === undefined ? null : frameAabb(whole), ask.area, Math.max(view.camera().scale, least), CELL_ROOM_PX, ask.edge ?? 0);
    const next = revealCamera(view.camera(), target, ask.area, least, CELL_ROOM_PX);
    if (next !== null) view.setCamera(next, { animate: true });
  };

  const openField = (start: string | null): void => {
    if (mode === null) return;
    const item = tableOf(mode.id);
    const was = wasOf(mode.id);
    if (item === null || was === null || !changeable(item)) return;
    const cell = mode.active;
    const now = cellText((item.rows as unknown[][] | undefined)?.[cell.r]?.[cell.c] as never);
    field = { cell, was, original: now, opened: { on: deps.board?.() ?? null, item, cell } };
    // A coloured cell keeps its colour and ink while it is typed in (the board's own rendering, never a CSS name).
    const look = deps.look?.();
    const fill = cellFill((item.rows as unknown[][] | undefined)?.[cell.r]?.[cell.c]);
    const paint = fill !== null && look !== undefined && look.edge === undefined ? look.paint(fill, 'sticky') : null;
    input.style.background = paint ?? '';
    input.style.color = paint === null || look === undefined ? '' : look.inkOn(paint);
    input.value = start ?? now;
    input.setAttribute('aria-label', cellLabel(item, cell));
    revealCell(item, cell);
    placeDom();
    input.focus({ preventScroll: true });
    const end = input.value.length;
    input.setSelectionRange(end, end);
  };

  /** Close the field: `keep` saves what was typed (one undo step). Focus goes back to the board. */
  const closeField = (keep: boolean, refocus = true): void => {
    if (field === null) return;
    const open = field;
    field = null;
    input.hidden = true;
    if (keep && mode !== null) {
      const item = tableOf(mode.id);
      if (item !== null && input.value !== open.original) {
        if (cellValue(item, open.cell, input.value).cut) deps.say(CELL_CHARS_CUT, 'info');
        host.commit(setCellOps(item, open.cell, input.value), 'Edit cell');
      }
    }
    if (refocus) view.element.focus({ preventScroll: true });
    placeDom();
    view.requestOverlay();
  };

  const moveTo = (cell: Cell, extend = false): void => {
    if (mode === null) return;
    mode = { ...mode, active: cell, anchor: extend ? mode.anchor : cell };
    say(cell);
    // The row and column handles follow the active cell.
    placeDom();
    view.requestOverlay();
  };

  input.addEventListener('keydown', (event) => {
    if (event.isComposing || mode === null || field === null) return;
    const item = tableOf(mode.id);
    if (item === null) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeField(false);
      return;
    }
    if ((event.key === 'Enter' && !event.altKey) || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const from = field.cell;
      closeField(true);
      const next = tableOf(mode.id);
      if (next === null) return;
      moveTo(moveCell(next, from, { key: event.key, shift: event.shiftKey, mod: false }) ?? from);
      return;
    }
    // Keys a text field uses stay with it; the board’s own shortcuts never see them.
    event.stopPropagation();
  });
  input.addEventListener('blur', () => {
    // Clicking away keeps the words, as a spreadsheet does.
    if (field !== null) closeField(true, false);
  });
  input.addEventListener('pointerdown', (event) => event.stopPropagation());

  // ---------------------------------------------------------------- cell colour
  /** What a colour change covers: the picked range in the cells, else every cell of the selected table. */
  const fillTarget = (): { item: BoardItem; range: CellRange; picked: boolean } | null => {
    const item = selectedTable();
    if (item === null) return null;
    if (mode !== null && mode.id === item.id) return { item, range: rangeOf(mode.anchor, mode.active), picked: true };
    return { item, range: allCells(item), picked: false };
  };
  const fillWords = (fill: CellFill | null | 'mixed'): string => (fill === 'mixed' ? 'mixed' : fill === null ? 'no colour' : fill);
  /** The range in words: "B2", "B2 to D4", "Every cell". */
  const rangeWords = (target: { item: BoardItem; range: CellRange; picked: boolean }): string => {
    const { range, item } = target;
    const all = allCells(item);
    if (!target.picked || (range.r0 === all.r0 && range.c0 === all.c0 && range.r1 === all.r1 && range.c1 === all.c1)) return 'Every cell';
    const a = cellName({ r: range.r0, c: range.c0 });
    const b = cellName({ r: range.r1, c: range.c1 });
    return a === b ? a : `${a} to ${b}`;
  };

  /** The swatch button shows the colour now: a dot of it, empty for none, half and half for mixed. */
  const paintFillButton = (item: BoardItem): void => {
    const target = fillTarget();
    if (target === null || target.item.id !== item.id) return;
    const fill = rangeFill(target.item, target.range);
    const swatch = fill === 'mixed' || fill === null ? null : palettesFor(view.scheme()).block.find((one) => one.name === fill);
    fillDot.dataset.empty = String(fill === null);
    fillDot.dataset.mixed = String(fill === 'mixed');
    if (swatch === null || swatch === undefined) fillDot.style.removeProperty('--dc-swatch');
    else fillDot.style.setProperty('--dc-swatch', swatch.css);
    fillButton.setAttribute('aria-label', `Cell colour: ${fillWords(fill)}`);
  };

  const colour = (fill: CellFill | null): void => {
    const target = fillTarget();
    if (target === null || !changeable(target.item)) return;
    const ops = fillRangeOps(target.item, target.range, fill);
    if (ops.length === 0) return;
    host.commit(ops, fill === null ? 'Clear cell colour' : 'Cell colour');
    const { range } = target;
    deps.announce?.(fillSentence(fill, (range.r1 - range.r0 + 1) * (range.c1 - range.c0 + 1)));
    placeDom();
  };

  let fillBox: PopoverHandle | null = null;
  /** The Cell colour box: the range in words with its colour now, No colour, then the block palette. */
  const openFill = (anchor: HTMLElement): void => {
    if (fillBox !== null) {
      fillBox.close(false);
      fillBox = null;
      return;
    }
    const target = fillTarget();
    if (target === null || !changeable(target.item)) return;
    closeMenu?.();
    const now = rangeFill(target.item, target.range);
    const box = openPopover(deps.popupHost?.() ?? doc.body, anchor, { title: 'Cell colour', onClose: () => (fillBox = null) });
    fillBox = box;
    box.el.classList.add('dc-wb-fill-box');
    box.el.addEventListener('pointerdown', (event) => event.stopPropagation());
    const grid = mountSwatchGrid({
      swatches: palettesFor(view.scheme()).block,
      current: now === 'mixed' ? SWATCH_MIXED : now,
      label: `Colours for ${rangeWords(target)}`,
      none: 'No colour',
      onPick: (name) => {
        box.close(false);
        colour(name as CellFill | null);
        view.element.focus({ preventScroll: true });
      },
    });
    box.body.append(h('p', { class: 'dc-wb-fill-now' }, `${rangeWords(target)}: ${fillWords(now)}`), grid);
    box.reposition();
    focusSwatchGrid(grid);
  };
  fillButton.addEventListener('pointerdown', (event) => event.stopPropagation());
  fillButton.addEventListener('click', () => {
    const item = selectedTable();
    if (item === null) return;
    openFill(fillButton);
  });

  // ---------------------------------------------------------------- the options menu
  /** With heat colours on: the cells that are not numbers, by name, then the scales and Off. */
  const heatEntries = (item: BoardItem): MenuEntry[] => {
    const facts = heatFacts(item);
    const entries: MenuEntry[] = [];
    if (facts?.notNumbers !== null && facts?.notNumbers !== undefined) entries.push({ id: 'heat-facts', label: facts.notNumbers, disabled: true, reason: facts.named ?? '' });
    for (const scale of HEAT_SCALES) {
      const on = facts?.scale === (scale.id as HeatScaleId);
      entries.push({ id: `heat-scale-${scale.id}`, label: `Heat scale: ${scale.label.toLowerCase()}${on ? ' (on)' : ''}` });
    }
    entries.push({ id: 'heat-off', label: 'Heat colours off' });
    return entries;
  };

  /** The colour now in the menu's words: "Green", "Mixed", "None". */
  const fillLabelNow = (): string => {
    const target = fillTarget();
    const fill = target === null ? null : rangeFill(target.item, target.range);
    const words = fillWords(fill);
    return fill === null ? 'None' : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  };

  const edits = (id: string, cell: Cell): { entries: MenuEntry[]; run: (choice: string) => void } => {
    const item = tableOf(id);
    const frame = frameOf(id);
    if (item === null || frame === null) return { entries: [], run: () => undefined };
    const { rows, cols } = tableSize(item);
    const heat = heatLine(item);
    const headerOn = typeof item.header === 'object' && item.header !== null && (item.header as Record<string, unknown>).row === true;
    const headerColOn = typeof item.header === 'object' && item.header !== null && (item.header as Record<string, unknown>).col === true;
    const entries: MenuEntry[] = [
      { id: 'row-above', label: 'Add row above', hint: 'Alt+Up' },
      { id: 'row-below', label: 'Add row below', hint: 'Alt+Down' },
      { id: 'col-left', label: 'Add column left', hint: 'Alt+Left' },
      { id: 'col-right', label: 'Add column right', hint: 'Alt+Right' },
      { separator: true },
      { id: 'move-row-up', label: 'Move row up', hint: 'Alt+Shift+Up', ...(cell.r <= 0 ? { disabled: true, reason: 'This is the first row.' } : {}) },
      { id: 'move-row-down', label: 'Move row down', hint: 'Alt+Shift+Down', ...(cell.r >= rows - 1 ? { disabled: true, reason: 'This is the last row.' } : {}) },
      { id: 'move-col-left', label: 'Move column left', ...(cell.c <= 0 ? { disabled: true, reason: 'This is the first column.' } : {}) },
      { id: 'move-col-right', label: 'Move column right', ...(cell.c >= cols - 1 ? { disabled: true, reason: 'This is the last column.' } : {}) },
      { separator: true },
      { id: 'header', label: headerOn ? 'Turn header row off' : 'Turn header row on' },
      { id: 'header-col', label: headerColOn ? 'Turn header column off' : 'Turn header column on' },
      { id: 'align-left', label: 'Align column left' },
      { id: 'align-center', label: 'Align column centre' },
      { id: 'align-right', label: 'Align column right' },
      { separator: true },
      { id: 'fill', label: 'Cell colour…', hint: fillLabelNow() },
      { id: 'heat-col', label: heat?.axis === 'col' && heat.index === cell.c ? 'Heat colours on this column (on)' : 'Heat colours on this column' },
      { id: 'heat-row', label: heat?.axis === 'row' && heat.index === cell.r ? 'Heat colours on this row (on)' : 'Heat colours on this row' },
      ...(heat !== null ? heatEntries(item) : []),
      { separator: true },
      { id: 'copy', label: 'Copy cells', hint: 'Ctrl+C' },
      { id: 'row-delete', label: 'Delete row', hint: 'Alt+Backspace', destructive: true, ...(rows <= 1 ? { disabled: true, reason: 'A table keeps at least one row.' } : {}) },
      { id: 'col-delete', label: 'Delete column', hint: 'Alt+Shift+Backspace', destructive: true, ...(cols <= 1 ? { disabled: true, reason: 'A table keeps at least one column.' } : {}) },
    ];
    const run = (choice: string): void => {
      const now = tableOf(id);
      const box = frameOf(id);
      if (now === null || box === null || !changeable(now)) return;
      switch (choice) {
        case 'row-above':
          if (commitEdit(insertRowOps(now, box, cell.r), 'Add row') && mode !== null) mode = { ...mode, active: { r: cell.r, c: cell.c }, anchor: { r: cell.r, c: cell.c } };
          break;
        case 'row-below':
          if (commitEdit(insertRowOps(now, box, cell.r + 1), 'Add row')) moveTo({ r: cell.r + 1, c: cell.c });
          break;
        case 'col-left':
          commitEdit(insertColOps(now, box, cell.c), 'Add column');
          break;
        case 'col-right':
          if (commitEdit(insertColOps(now, box, cell.c + 1), 'Add column')) moveTo({ r: cell.r, c: cell.c + 1 });
          break;
        case 'row-delete':
          if (commitEdit(deleteRowOps(now, box, cell.r), 'Delete row')) moveTo({ r: Math.max(0, cell.r - (cell.r >= rows - 1 ? 1 : 0)), c: cell.c });
          break;
        case 'col-delete':
          if (commitEdit(deleteColOps(now, box, cell.c), 'Delete column')) moveTo({ r: cell.r, c: Math.max(0, cell.c - (cell.c >= cols - 1 ? 1 : 0)) });
          break;
        case 'header':
          host.commit(headerRowOps(now, !headerOn), headerOn ? 'Header row off' : 'Header row on');
          break;
        case 'move-row-up':
        case 'move-row-down':
          commitMove(now, box, 'row', cell.r, cell.r + (choice === 'move-row-up' ? -1 : 1));
          break;
        case 'move-col-left':
        case 'move-col-right':
          commitMove(now, box, 'col', cell.c, cell.c + (choice === 'move-col-left' ? -1 : 1));
          break;
        case 'header-col':
          host.commit(headerColOps(now, !headerColOn), headerColOn ? 'Header column off' : 'Header column on');
          break;
        case 'align-left':
        case 'align-center':
        case 'align-right':
          host.commit(alignColOps(now, box, cell.c, choice.slice(6) as 'left' | 'center' | 'right'), 'Align column');
          break;
        case 'heat-col':
          host.commit(heatOps(now, 'col', cell.c, 'green-red'), 'Heat colours');
          break;
        case 'heat-row':
          host.commit(heatOps(now, 'row', cell.r, 'green-red'), 'Heat colours');
          break;
        case 'heat-off':
          host.commit(heatOps(now, 'col', 0, null), 'Heat colours off');
          break;
        case 'heat-scale-green-red':
        case 'heat-scale-red-green':
        case 'heat-scale-blue': {
          const line = heatLine(now);
          if (line !== null) host.commit(heatOps(now, line.axis, line.index, choice.slice('heat-scale-'.length)), 'Heat scale');
          break;
        }
        case 'copy':
          void copyOut(copyRangeText(now, mode !== null && mode.id === id ? rangeOf(mode.anchor, mode.active) : { r0: 0, c0: 0, r1: rows - 1, c1: cols - 1 }));
          break;
      }
      view.requestOverlay();
    };
    return { entries, run };
  };

  const copyOut = async (text: string): Promise<void> => {
    try {
      await win.navigator.clipboard.writeText(text);
      deps.say('Copied. Paste it into a spreadsheet or another table.', 'info');
    } catch {
      deps.say("Couldn’t copy from here. Select the cells and press Ctrl+C.", 'warning');
    }
  };

  let closeMenu: (() => void) | null = null;
  const openOptions = (): void => {
    const item = selectedTable();
    if (item === null) return;
    const cell = mode !== null && mode.id === item.id ? mode.active : { r: 0, c: 0 };
    const menu = edits(item.id, cell);
    closeMenu?.();
    closeMenu = openMenu(options, menu.entries, (choice) => {
      if (choice === 'fill') {
        // The colour box, from the swatch button beside the menu's (what it colours stays as picked).
        openFill(fillButton.hidden ? options : fillButton);
        return;
      }
      menu.run(choice);
      if (mode === null) enter(item.id, cell, false);
      view.element.focus({ preventScroll: true });
    });
  };
  options.addEventListener('pointerdown', (event) => event.stopPropagation());
  options.addEventListener('click', () => openOptions());

  // ---------------------------------------------------------------- keys in the cells
  const onKey = (event: KeyboardEvent): void => {
    if (mode === null || field !== null || event.defaultPrevented || event.target !== view.element) return;
    // An input method’s key on a picked cell starts typing in it, as a letter does: the field opens empty and the
    // composition carries on there. Its default is kept (the input method needs it); no board shortcut sees it.
    if (event.isComposing || event.key === 'Process' || event.keyCode === 229) {
      const item = tableOf(mode.id);
      event.stopImmediatePropagation();
      if (item !== null && changeable(item)) openField('');
      return;
    }
    const item = tableOf(mode.id);
    const frame = frameOf(mode.id);
    if (item === null || frame === null) {
      leave();
      return;
    }
    const at = mode.active;
    const mod = event.ctrlKey || event.metaKey;
    const take = (): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (event.key === 'Escape') {
      take();
      leave();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
      // Every cell, as a spreadsheet picks them (not every item on the board).
      take();
      const all = allCells(item);
      mode = { ...mode, anchor: { r: all.r0, c: all.c0 }, active: { r: all.r1, c: all.c1 } };
      deps.announce?.(`Every cell picked, ${(all.r1 + 1) * (all.c1 + 1)} cells`);
      placeDom();
      view.requestOverlay();
      return;
    }
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      take();
      openOptions();
      return;
    }
    if (event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && changeable(item)) {
      // Alt+Shift+Up or Down moves the row (the handle's drag, from the keyboard).
      take();
      commitMove(item, frame, 'row', at.r, at.r + (event.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    if (event.altKey && changeable(item)) {
      const edit: { e: Edit; label: string; to?: Cell } | null =
        event.key === 'ArrowUp' ? { e: insertRowOps(item, frame, at.r), label: 'Add row' }
        : event.key === 'ArrowDown' && !event.shiftKey ? { e: insertRowOps(item, frame, at.r + 1), label: 'Add row', to: { r: at.r + 1, c: at.c } }
        : event.key === 'ArrowLeft' && !event.shiftKey ? { e: insertColOps(item, frame, at.c), label: 'Add column' }
        : event.key === 'ArrowRight' && !event.shiftKey ? { e: insertColOps(item, frame, at.c + 1), label: 'Add column', to: { r: at.r, c: at.c + 1 } }
        : event.key === 'Backspace' && !event.shiftKey ? { e: deleteRowOps(item, frame, at.r), label: 'Delete row' }
        : event.key === 'Backspace' && event.shiftKey ? { e: deleteColOps(item, frame, at.c), label: 'Delete column' }
        : null;
      if (edit !== null) {
        take();
        if (commitEdit(edit.e, edit.label) && edit.to !== undefined) moveTo(edit.to);
        return;
      }
      if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        take();
        const width = drawnColWidths(item, frame)[at.c] ?? 0;
        host.commit(colWidthOps(item, frame, at.c, width + (event.key === 'ArrowRight' ? COL_STEP : -COL_STEP)), 'Change column width');
        return;
      }
    }
    if (event.altKey) return;
    if (event.shiftKey && event.key.startsWith('Arrow')) {
      const next = moveCell(item, at, { key: event.key, shift: false, mod });
      if (next !== null) {
        take();
        moveTo(next, true);
      }
      return;
    }
    const next = moveCell(item, at, { key: event.key, shift: event.shiftKey, mod });
    if (next !== null) {
      take();
      moveTo(next);
      return;
    }
    if (!changeable(item)) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      take();
      host.commit(clearOps(item, rangeOf(mode.anchor, at)), 'Clear cells');
      return;
    }
    if (event.key === 'F2') {
      take();
      openField(null);
      return;
    }
    // A character starts typing in the cell, over what was there (as a spreadsheet does).
    if (!mod && event.key.length === 1 && event.key !== ' ') {
      take();
      openField(event.key);
      return;
    }
    if (event.key === ' ' && !mod) {
      take();
      openField(null);
    }
  };
  view.element.addEventListener('keydown', onKey, true);

  // ---------------------------------------------------------------- pointers in the cells
  /** While in a table’s cells, a press on it picks a cell (a drag a range); a press elsewhere leaves the cells. */
  let pressing: { pointer: number } | null = null;
  const local = (event: PointerEvent): Point => {
    const rect = view.element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const cellUnder = (event: PointerEvent): Cell | null => {
    if (mode === null) return null;
    const item = tableOf(mode.id);
    const frame = frameOf(mode.id);
    if (item === null || frame === null) return null;
    return cellAt(tableGeometry(item, frame), view.toWorld(local(event)));
  };
  const onDown = (event: PointerEvent): void => {
    if (mode === null || event.button !== 0 || event.target !== view.element) return;
    const cell = cellUnder(event);
    if (cell === null) {
      leave(false);
      return;
    }
    event.stopImmediatePropagation();
    event.preventDefault();
    if (field !== null) closeField(true, false);
    view.element.focus({ preventScroll: true });
    moveTo(cell, event.shiftKey);
    pressing = { pointer: event.pointerId };
    if (event.detail >= 2 || event.pointerType === 'touch') openField(null);
  };
  const onMove = (event: PointerEvent): void => {
    if (pressing === null || pressing.pointer !== event.pointerId || mode === null) return;
    const cell = cellUnder(event);
    if (cell !== null && (cell.r !== mode.active.r || cell.c !== mode.active.c)) moveTo(cell, true);
  };
  const onUp = (event: PointerEvent): void => {
    if (pressing !== null && pressing.pointer === event.pointerId) pressing = null;
  };
  view.element.addEventListener('pointerdown', onDown, true);
  win.addEventListener('pointermove', onMove);
  win.addEventListener('pointerup', onUp);

  // ---------------------------------------------------------------- in and out
  const leave = (refocus = true): void => {
    if (mode === null) return;
    closeField(true, refocus);
    closeMenu?.();
    fillBox?.close(false);
    mode = null;
    pressing = null;
    placeDom();
    view.requestOverlay();
  };

  const enter = (id: string, where?: Cell | Point, edit = false): boolean => {
    const item = tableOf(id);
    const frame = frameOf(id);
    if (item === null || frame === null) return false;
    const { rows, cols } = tableSize(item);
    if (rows === 0 || cols === 0) return false;
    const cell = where === undefined ? { r: 0, c: 0 } : 'r' in where ? clampCell(item, where) : (cellAt(tableGeometry(item, frame), where) ?? { r: 0, c: 0 });
    if (mode !== null && mode.id !== id) leave(false);
    view.setSelection([id]);
    mode = { id, anchor: cell, active: cell };
    placeDom();
    view.element.focus({ preventScroll: true });
    say(cell);
    if (edit && changeable(item)) openField(null);
    view.requestOverlay();
    return true;
  };

  const place = (at: Point, grid?: TableGrid, header?: boolean): void => {
    const page = view.page();
    if (page === null || host.readOnly()) return;
    const made = newTableOps({ page, at, taken: host.taken, ...(grid !== undefined ? { grid } : {}), ...(header !== undefined ? { header } : {}) });
    host.commit(made.ops, grid !== undefined ? 'Paste table' : 'Add table');
    if (grid?.cut === true) deps.say(tableCutSentence('pasted'), 'info');
    // Into its first cell once the board shows it (the doc may answer a frame or two later).
    const until = win.performance.now() + 3000;
    const step = (): void => {
      if (disposed) return;
      const frame = frameOf(made.id);
      if (tableOf(made.id) !== null && frame !== null) {
        deps.onPlaced?.(frame);
        enter(made.id, { r: 0, c: 0 }, grid === undefined);
        return;
      }
      if (win.performance.now() < until) win.requestAnimationFrame(step);
    };
    step();
  };

  const tool: BoardTool = {
    id: 'table',
    cursor: 'crosshair',
    down: (p) => {
      if (host.readOnly()) return false;
      return p.button === 0;
    },
    up: (p) => {
      place(p.world);
      host.done();
    },
  };

  return {
    tool,
    place,
    enter,
    active: () => (mode === null ? null : { id: mode.id, cell: mode.active }),
    paste: (grid) => {
      if (mode === null) return false;
      const item = tableOf(mode.id);
      const frame = frameOf(mode.id);
      if (item === null || frame === null || !changeable(item)) return false;
      const at = rangeOf(mode.anchor, mode.active);
      const pasted = pasteIntoOps(item, frame, { r: at.r0, c: at.c0 }, grid);
      host.commit(pasted.ops, 'Paste cells');
      if (pasted.cut) deps.say(tableCutSentence('pasted'), 'info');
      const rows = Math.max(1, grid.rows.length);
      const cols = Math.max(1, grid.rows[0]?.length ?? 1);
      mode = { ...mode, anchor: { r: at.r0, c: at.c0 }, active: { r: at.r0 + rows - 1, c: at.c0 + cols - 1 } };
      view.requestOverlay();
      return true;
    },
    copy: () => {
      if (mode === null) return null;
      const item = tableOf(mode.id);
      return item === null ? null : copyRangeText(item, rangeOf(mode.anchor, mode.active) as CellRange);
    },
    colour,
    controls: () => [fillButton, options].filter((button) => !button.hidden),
    openMenu: () => {
      if (selectedTable() === null || options.hidden) return false;
      openOptions();
      return true;
    },
    colourNow: () => {
      const target = fillTarget();
      return target === null ? null : { fill: rangeFill(target.item, target.range), range: target.range };
    },
    clearRange: () => {
      if (mode === null) return;
      const item = tableOf(mode.id);
      if (item !== null && changeable(item)) host.commit(clearOps(item, rangeOf(mode.anchor, mode.active)), 'Cut cells');
    },
    sync: () => {
      if (mode !== null) {
        const item = tableOf(mode.id);
        if (item === null) {
          // The agent removed the table: what was being typed waits in a notice, never lost.
          const open = field;
          if (open !== null) {
            const words = input.value;
            field = null;
            input.hidden = true;
            if (words !== open.original) {
              const cell = open.cell;
              const kept: KeptWords = (was) => setCellOps(was, cell, words) as BoardOp[];
              deps.onGone?.(open.was, kept, words);
            } else deps.say('The agent removed the table you were in.', 'info');
          }
          mode = null;
          view.element.focus({ preventScroll: true });
        } else {
          // Rows or columns may have gone: the active cell stays inside the table.
          mode = { ...mode, active: clampCell(item, mode.active), anchor: clampCell(item, mode.anchor) };
          if (field !== null) {
            const was = wasOf(mode.id);
            if (was !== null) field = { ...field, was, cell: clampCell(item, field.cell) };
          }
          const ids = view.selection();
          if (field === null && (ids.length !== 1 || ids[0] !== mode.id)) leave(false);
        }
      }
      placeDom();
      view.requestOverlay();
    },
    followCamera: placeDom,
    typed: () => {
      if (field === null || field.opened.on === null || input.value === field.original || input.value.trim() === '') return null;
      const { on, item, cell } = field.opened;
      const ops = setCellOps(item, cell, input.value);
      return ops.length === 0 ? null : { ops, on };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      closeMenu?.();
      fillBox?.close(false);
      stopOverlay();
      view.element.removeEventListener('keydown', onKey, true);
      view.element.removeEventListener('pointerdown', onDown, true);
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      layer.remove();
    },
  };
};
