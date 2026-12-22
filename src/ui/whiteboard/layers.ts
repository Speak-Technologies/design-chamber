// The layers list (documentation/specs/borrowed-features.md section 2): the Layers button, its panel (beside the board
// on the page, a bottom sheet on the rail and phone) and the tree of rows, of which only those in view are drawn. The
// rules are in `model/board/layers.ts`. Each lock, hide, rename or move is one `host.commit`, so one Undo step. Names
// come from the board's file and reach the DOM as text only.

import { BOARD_TITLE_MAX } from '../../shared/limits.ts';
import type { BoardId, BoardItem, BoardPage } from '../../shared/board/schema.ts';
import { trackBottomSheet } from '../components/bottom-sheet.ts';
import { h } from '../components/dom.ts';
import { icon, type IconName } from '../components/icons.ts';
import { openSheet, type SheetHandle } from '../components/kit.ts';
import { matchCamera } from '../model/board/find-model.ts';
import { frameAabb } from '../model/board/geometry.ts';
import { dragPlan, hideOps, layerRows, lockOps, renameOps, stepTarget, type LayerRow } from '../model/board/layers.ts';
import { NOTHING_BEHIND_SENTENCE, NOTHING_IN_FRONT_SENTENCE } from '../model/board/order.ts';
import { INDENT_MAX_LEVELS, INDENT_PX, ROW_PX, ROW_TOUCH_PX, scrollToReveal, windowOf } from '../model/layers-model.ts';
import { typeName } from './chrome/format-model.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';

export type LayersPart = OrganisePart & { el: HTMLElement };

const SAY_KEY = 'organise-layers';
/** A press moves this far before it is a drag. */
const DRAG_PX = 4;
/** The page strip floats over the top of the board. */
const TOP_ROOM = 56;

const ICONS: Readonly<Record<string, IconName>> = Object.freeze({
  sticky: 'sticky',
  text: 'text',
  shape: 'shape-rect',
  section: 'section',
  group: 'layers',
  connector: 'connector',
  mindmap: 'mindmap',
  image: 'image',
  video: 'play',
  table: 'table',
  stroke: 'draw',
  sticker: 'stickers',
  emoji: 'stickers',
  dot: 'shape-ellipse',
  linkcard: 'link',
  illustration: 'brush',
  widget: 'check',
  embed: 'external',
  'data-part': 'chart',
});

type Panel = { sheet: SheetHandle; list: HTMLElement; spacer: HTMLElement; empty: HTMLElement; stop: () => void };

export const mountLayers = (host: OrganiseHost): LayersPart => {
  const { view } = host;
  const doc = host.stage.ownerDocument;
  const docked = host.layout === 'page';
  const rowPx = host.coarse ? ROW_TOUCH_PX : ROW_PX;
  const trigger = h('button', { type: 'button', class: 'oc-sdk dc-pg-trigger dc-wl-trigger', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': 'Layers', title: 'Layers' }, icon('layers', 16), h('span', { class: 'dc-pg-label' }, 'Layers'));
  const dock = h('aside', { class: 'dc-dock dc-wl-dock', hidden: true });

  let panel: Panel | null = null;
  const collapsed = new Set<BoardId>();
  let rows: LayerRow[] = [];
  let rowsFor: { page: BoardPage; closed: string } | null = null;
  let active: BoardId | null = null;
  let selectionSeen = '';
  let renaming: { id: BoardId; input: HTMLInputElement } | null = null;
  /** Rows are being replaced: a field leaving the DOM for that is not the user leaving it. */
  let drawing = false;
  let drag: { pointer: number; id: BoardId; x: number; y: number; on: boolean; over: { id: BoardId; where: 'before' | 'after' } | null } | null = null;
  /** The click that ends a drag is not a pick. */
  let dragged = false;

  const say = (text: string): void => {
    host.say(text, 'info', SAY_KEY);
    host.announce(text);
  };

  const itemOf = (id: BoardId): BoardItem | undefined => view.page()?.items.find((item) => item.id === id);
  const rowOf = (id: BoardId | null): LayerRow | undefined => (id === null ? undefined : rows.find((row) => row.id === id));
  /** Not on the board: nothing to select or to fit to. A hidden section still shows its title. */
  const off = (row: LayerRow): boolean => row.hiddenBy !== null || (row.hidden && row.type !== 'section');

  const read = (): void => {
    const page = view.page();
    if (page === null) {
      rows = [];
      rowsFor = null;
      return;
    }
    const closed = [...collapsed].join(' ');
    if (rowsFor !== null && rowsFor.page === page && rowsFor.closed === closed) return;
    rows = layerRows(page, collapsed);
    rowsFor = { page, closed };
    if (rowOf(active) === undefined) active = rows[0]?.id ?? null;
  };

  // ---------------------------------------------------------------- drawing

  const rowEl = (row: LayerRow, at: number, selected: ReadonlySet<string>): HTMLElement => {
    const picked = selected.has(row.id);
    const current = row.id === active;
    const editable = !host.readOnly();
    const open = !collapsed.has(row.id);
    const folds = row.container && row.holds > 0;
    const twisty = folds
      ? h('button', { type: 'button', class: 'oc-sdk dc-wl-twisty', tabindex: '-1', 'data-act': 'fold', 'data-open': String(open), 'aria-label': `${open ? 'Close' : 'Open'} ${row.label}` }, icon('chevron', 12))
      : h('span', { class: 'dc-wl-twisty', 'aria-hidden': 'true' });
    const toggle = (act: 'hide' | 'lock', on: boolean, name: IconName, label: string): HTMLButtonElement => {
      const button = h('button', { type: 'button', class: 'oc-sdk dc-wl-toggle', 'data-act': act, 'aria-pressed': String(on), 'aria-label': `${label} ${row.label}`, title: label, tabindex: current ? '0' : '-1' }, icon(name, 14));
      button.disabled = !editable;
      return button;
    };
    const what = row.type === 'section' ? (row.hidden ? 'Show contents' : 'Hide contents') : row.hidden ? 'Show' : 'Hide';
    const renames = renaming !== null && renaming.id === row.id;
    const name = renames && renaming !== null ? renaming.input : h('span', { class: 'dc-wl-name' }, row.label);
    const kind = typeName(row.type);
    const words = [row.label === kind ? kind : `${kind}, ${row.label}`, row.holds > 0 ? `holds ${row.holds}` : '', row.locked ? 'locked' : '', row.hiddenBy !== null ? 'hidden with what holds it' : row.hidden ? (row.type === 'section' ? 'contents hidden' : 'hidden') : ''];
    const node = h(
      'div',
      {
        class: 'dc-wl-row',
        role: 'treeitem',
        'data-at': String(at),
        'data-off': String(off(row)),
        'data-drop': drag?.over?.id === row.id ? drag.over.where : 'none',
        'aria-level': String(row.depth + 1),
        'aria-selected': String(picked),
        'aria-label': words.filter((word) => word !== '').join(', '),
        tabindex: current ? '0' : '-1',
        style: `--dc-wl-indent: ${Math.min(row.depth, INDENT_MAX_LEVELS) * INDENT_PX}px`,
      },
      host.coarse && editable && !row.locked ? h('span', { class: 'dc-wl-grip', 'aria-hidden': 'true' }, icon('grip', 14)) : null,
      twisty,
      h('span', { class: 'dc-wl-icon', 'aria-hidden': 'true' }, icon(ICONS[row.type] ?? 'unknown', 14)),
      name,
      row.holds > 0 ? h('span', { class: 'dc-wl-count', 'aria-hidden': 'true' }, row.holds.toLocaleString('en-US')) : null,
      toggle('hide', row.hidden, row.hidden || row.hiddenBy !== null ? 'eye-off' : 'eye', what),
      toggle('lock', row.locked, row.locked ? 'lock' : 'unlock', row.locked ? 'Unlock' : 'Lock'),
    );
    if (folds) node.setAttribute('aria-expanded', String(open));
    return node;
  };

  /** Draw the rows in view. What held the keyboard holds it again. */
  const draw = (): void => {
    if (panel === null) return;
    const { list, spacer, empty } = panel;
    empty.hidden = rows.length > 0;
    empty.textContent = view.page() === null ? 'Loading the page…' : 'Nothing on this page yet.';
    list.hidden = rows.length === 0;
    const range = windowOf(rows.length, list.scrollTop, list.clientHeight || 360, rowPx);
    const selected = new Set(view.selection());
    const had = doc.activeElement;
    const focused = had instanceof HTMLElement && spacer.contains(had) ? { at: had.closest<HTMLElement>('.dc-wl-row'), act: had.dataset.act ?? null, field: had === renaming?.input } : null;
    const focusedId = focused?.at === null || focused?.at === undefined ? null : (focused.at.dataset.id ?? null);
    const next: HTMLElement[] = [];
    for (let at = range.start; at < range.end; at += 1) {
      const row = rows[at];
      if (row === undefined) continue;
      const node = rowEl(row, at, selected);
      node.dataset.id = row.id;
      next.push(node);
    }
    drawing = true;
    spacer.style.paddingTop = `${range.padTop}px`;
    spacer.style.paddingBottom = `${range.padBottom}px`;
    spacer.replaceChildren(...next);
    drawing = false;
    if (focused === null) return;
    if (focused.field && renaming !== null) {
      renaming.input.focus({ preventScroll: true });
      return;
    }
    const again = next.find((node) => node.dataset.id === focusedId);
    const target = focused.act === null ? again : (again?.querySelector<HTMLElement>(`[data-act="${focused.act}"]`) ?? again);
    (target ?? list).focus({ preventScroll: true });
  };

  const scrollTo = (id: BoardId): void => {
    if (panel === null) return;
    const at = rows.findIndex((row) => row.id === id);
    if (at < 0) return;
    const top = scrollToReveal(at, panel.list.scrollTop, panel.list.clientHeight || 360, rowPx);
    if (top !== null) panel.list.scrollTop = top;
  };

  const focusRow = (id: BoardId): void => {
    active = id;
    scrollTo(id);
    draw();
    const at = rows.findIndex((row) => row.id === id);
    panel?.spacer.querySelector<HTMLElement>(`.dc-wl-row[data-at="${at}"]`)?.focus({ preventScroll: true });
  };

  // ---------------------------------------------------------------- the board

  /** Pan (and zoom only when it must) so the item shows in the part of the board the panel leaves free. */
  const bringIntoView = (id: BoardId): void => {
    const frame = view.itemFrame(id);
    if (frame === undefined || panel === null) return;
    const rect = view.element.getBoundingClientRect();
    const sheet = panel.sheet.el.querySelector<HTMLElement>('.dc-sheet-panel');
    const covered = docked || sheet === null ? 0 : Math.max(0, rect.bottom - (host.popupHost().getBoundingClientRect().bottom - sheet.offsetHeight));
    const to = matchCamera(frameAabb(frame), view.camera(), { width: rect.width, height: rect.height }, { top: TOP_ROOM, right: 0, bottom: covered, left: 0 });
    if (to !== null) view.setCamera(to, { animate: true });
  };

  const pick = (row: LayerRow, extend: boolean): void => {
    active = row.id;
    if (off(row)) {
      draw();
      host.announce(`${row.label} is hidden. Show it to select it on the board.`);
      return;
    }
    const now = view.selection();
    const had = now.includes(row.id);
    view.setSelection(extend ? (had ? now.filter((id) => id !== row.id) : [...now, row.id]) : [row.id]);
    selectionSeen = view.selection().join(' ');
    draw();
    if (!extend || !had) bringIntoView(row.id);
  };

  // ---------------------------------------------------------------- changes

  const toggle = (id: BoardId, act: 'hide' | 'lock'): void => {
    const item = itemOf(id);
    if (item === undefined || host.readOnly()) return;
    active = id;
    const label = rowOf(id)?.label ?? '';
    const on = act === 'lock' ? item.lock === true : item.hidden === true;
    const words = act === 'lock' ? (on ? 'Unlock' : 'Lock') : on ? 'Show' : 'Hide';
    if (!host.commit(act === 'lock' ? lockOps(item) : hideOps(item), words)) return;
    const done = act === 'lock' ? (on ? 'Unlocked' : 'Locked') : on ? 'Showing' : 'Hidden:';
    host.announce(`${done} ${item.type === 'section' && act === 'hide' ? `what ${label} holds` : label}.`);
  };

  const move = (id: BoardId, targetId: BoardId, words: string): void => {
    const page = view.page();
    if (page === null || host.readOnly()) return;
    const plan = dragPlan(page, id, targetId);
    if (!plan.ok) {
      say(plan.message);
      return;
    }
    active = id;
    if (host.commit(plan.ops, words)) host.announce(`Moved ${rowOf(id)?.label ?? ''}.`);
  };

  const step = (id: BoardId, way: 'up' | 'down'): void => {
    const target = stepTarget(rows, id, way);
    if (target === null) say(way === 'up' ? NOTHING_IN_FRONT_SENTENCE : NOTHING_BEHIND_SENTENCE);
    else move(id, target, way === 'up' ? 'Bring forward' : 'Send backward');
    if (panel !== null) focusRow(id);
  };

  // ---------------------------------------------------------------- the name field

  const endRename = (save: boolean, refocus: boolean): void => {
    const editing = renaming;
    if (editing === null) return;
    renaming = null;
    const item = itemOf(editing.id);
    if (save && item !== undefined && !host.readOnly()) {
      const ops = renameOps(item, editing.input.value);
      if (ops.length > 0) host.commit(ops, 'Rename layer');
    }
    read();
    if (refocus) focusRow(editing.id);
    else draw();
  };

  const startRename = (id: BoardId): void => {
    const row = rowOf(id);
    if (row === undefined || host.readOnly()) return;
    if (row.locked) {
      say('This item is locked. Unlock it to rename it.');
      return;
    }
    const input = h('input', { type: 'text', class: 'oc-sdk oc-sdk-input dc-wl-field', 'aria-label': `Name of ${row.label}`, maxlength: String(BOARD_TITLE_MAX), autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    input.value = row.label;
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      endRename(event.key === 'Enter', true);
    });
    input.addEventListener('blur', () => {
      if (!drawing && renaming?.input === input) endRename(true, false);
    });
    renaming = { id, input };
    active = id;
    draw();
    input.focus({ preventScroll: true });
    input.select();
  };

  // ---------------------------------------------------------------- keys, clicks and drags

  const rowAt = (target: EventTarget | null): LayerRow | undefined => {
    const node = target instanceof Element ? target.closest<HTMLElement>('.dc-wl-row') : null;
    return node === null ? undefined : rows[Number(node.dataset.at)];
  };

  const fold = (row: LayerRow, open: boolean): void => {
    if (open) collapsed.delete(row.id);
    else collapsed.add(row.id);
    read();
    focusRow(row.id);
  };

  const onKey = (event: KeyboardEvent): void => {
    const row = rowAt(event.target);
    if (row === undefined || event.ctrlKey || event.metaKey || event.target === renaming?.input) return;
    const at = rows.indexOf(row);
    const onButton = event.target instanceof HTMLButtonElement;
    const go = (to: number): void => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (next !== undefined) focusRow(next.id);
    };
    if (event.altKey) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      step(row.id, event.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        go(at + 1);
        break;
      case 'ArrowUp':
        go(at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(rows.length - 1);
        break;
      case 'ArrowRight':
        if (row.container && collapsed.has(row.id)) fold(row, true);
        else if (row.container && row.holds > 0) go(at + 1);
        break;
      case 'ArrowLeft':
        if (row.container && row.holds > 0 && !collapsed.has(row.id)) fold(row, false);
        else if (row.parent !== null) focusRow(row.parent);
        break;
      case 'Enter':
      case ' ':
        if (onButton) return;
        pick(row, event.shiftKey);
        break;
      case 'F2':
        startRename(row.id);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onClick = (event: MouseEvent): void => {
    if (dragged) {
      dragged = false;
      // A press from the keyboard (no click count) is never the end of a drag, and a drag may end with no click at all.
      if (event.detail > 0) return;
    }
    const row = rowAt(event.target);
    if (row === undefined || event.target === renaming?.input) return;
    const act = event.target instanceof Element ? (event.target.closest<HTMLElement>('[data-act]')?.dataset.act ?? null) : null;
    if (act === 'fold') fold(row, collapsed.has(row.id));
    else if (act === 'hide' || act === 'lock') toggle(row.id, act);
    // The second click of a double click renames; the first has picked.
    else if (event.detail >= 2 && event.target instanceof Element && event.target.closest('.dc-wl-name') !== null) startRename(row.id);
    else {
      pick(row, event.shiftKey || event.ctrlKey || event.metaKey);
      panel?.spacer.querySelector<HTMLElement>(`.dc-wl-row[data-at="${rows.findIndex((entry) => entry.id === row.id)}"]`)?.focus({ preventScroll: true });
    }
  };

  const endDrag = (drop: boolean): void => {
    const was = drag;
    if (was === null) return;
    drag = null;
    if (!was.on) return;
    delete panel?.list.dataset.dragging;
    if (drop && was.over !== null) move(was.id, was.over.id, was.over.where === 'before' ? 'Bring forward' : 'Send backward');
    draw();
  };

  const onDown = (event: PointerEvent): void => {
    dragged = false;
    const row = rowAt(event.target);
    if (row === undefined || event.button !== 0 || host.readOnly() || row.locked || renaming !== null) return;
    if (event.target instanceof Element && event.target.closest('button') !== null) return;
    // A finger drags by the grip; anywhere else it scrolls the list.
    if (event.pointerType === 'touch' && !(event.target instanceof Element && event.target.closest('.dc-wl-grip') !== null)) return;
    drag = { pointer: event.pointerId, id: row.id, x: event.clientX, y: event.clientY, on: false, over: null };
  };

  const onMove = (event: PointerEvent): void => {
    if (drag === null || panel === null || event.pointerId !== drag.pointer) return;
    const { list } = panel;
    if (!drag.on) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_PX) return;
      drag.on = true;
      dragged = true;
      list.dataset.dragging = 'true';
      list.setPointerCapture(event.pointerId);
    }
    const box = list.getBoundingClientRect();
    if (event.clientY < box.top + rowPx) list.scrollTop -= rowPx / 2;
    else if (event.clientY > box.bottom - rowPx) list.scrollTop += rowPx / 2;
    const under = rowAt(doc.elementFromPoint(box.left + box.width / 2, event.clientY));
    const from = rowOf(drag.id);
    // Over what a sibling holds, the drop is on that sibling.
    let target = under;
    while (target !== undefined && from !== undefined && target.parent !== from.parent) target = rowOf(target.parent);
    drag.over = target === undefined || from === undefined || target.id === from.id ? null : { id: target.id, where: rows.indexOf(target) < rows.indexOf(from) ? 'before' : 'after' };
    draw();
  };

  // ---------------------------------------------------------------- the panel

  const open = (): void => {
    const spacer = h('div', { class: 'dc-wl-rows' });
    const list = h('div', { class: 'dc-wl-list', role: 'tree', 'aria-label': 'Layers, front first', 'aria-multiselectable': 'true', tabindex: '-1', style: `--dc-wl-row: ${rowPx}px` }, spacer);
    const empty = h('p', { class: 'dc-wl-empty', hidden: true });
    let stopSheet: (() => void) | null = null;
    const observer = new ResizeObserver(() => draw());
    const onClose = (): void => {
      // The sheet is already out of the page here, so focus that was in it has fallen to the body.
      const held = doc.activeElement === null || doc.activeElement === doc.body || panel?.sheet.el.contains(doc.activeElement) === true;
      endRename(true, false);
      drag = null;
      observer.disconnect();
      stopSheet?.();
      panel = null;
      dock.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (held) trigger.focus();
    };
    if (docked) {
      if (!dock.isConnected) host.stage.parentElement?.append(dock);
      dock.hidden = false;
    }
    const sheet = openSheet(docked ? dock : host.popupHost(), { title: 'Layers', variant: docked ? 'dock' : 'bottom', onClose });
    sheet.body.classList.add('dc-wl-body');
    sheet.body.append(empty, list);
    if (!docked) stopSheet = trackBottomSheet(host.popupHost(), sheet, () => undefined);
    list.addEventListener('scroll', () => {
      if (drag === null) draw();
    });
    list.addEventListener('keydown', onKey);
    list.addEventListener('click', onClick);
    list.addEventListener('pointerdown', onDown);
    list.addEventListener('pointermove', onMove);
    list.addEventListener('pointerup', () => endDrag(true));
    list.addEventListener('pointercancel', () => endDrag(false));
    observer.observe(list);
    trigger.setAttribute('aria-expanded', 'true');
    panel = { sheet, list, spacer, empty, stop: () => sheet.close() };
    selectionSeen = '';
    rowsFor = null;
    update();
    const first = (): void => {
      if (panel !== null && active !== null) focusRow(active);
    };
    // After the sheet's own focusing, which would land on a button in the first row.
    queueMicrotask(() => queueMicrotask(first));
  };

  /** A selection made on the board: its row comes into the list and into view. */
  const follow = (): void => {
    const now = view.selection();
    const key = now.join(' ');
    if (key === selectionSeen) return;
    selectionSeen = key;
    const first = now[0];
    const page = view.page();
    if (first === undefined || page === null) return;
    // Open whatever is closed above it.
    let at = page.items.find((item) => item.id === first)?.in;
    for (let steps = 0; typeof at === 'string' && steps < 32; steps += 1) {
      collapsed.delete(at);
      const up: string = at;
      at = page.items.find((item) => item.id === up)?.in;
    }
    read();
    active = first;
    scrollTo(first);
  };

  const update = (): void => {
    if (panel === null) return;
    read();
    if (renaming !== null && itemOf(renaming.id) === undefined) {
      renaming = null;
      say('That item was deleted.');
    }
    follow();
    draw();
  };

  trigger.addEventListener('click', () => {
    if (panel !== null) panel.stop();
    else open();
  });

  return {
    el: trigger,
    update,
    dispose: () => {
      renaming = null;
      panel?.stop();
      dock.remove();
    },
  };
};
