// The Layers panel's body (WP-C5b UI, AD-H4): a filter box, a few actions, and the screen's elements as a tree that only draws the
// rows in view (a 5,000-row screen stays smooth). It draws what `feature-layers.ts` hands it and starts nothing: every key,
// press and hover goes back to the feature, which owns the selection, the highlight and the writes.
//
// The tree follows the ARIA tree pattern: one row is the tab stop, Up and Down move, Right opens, Left closes, Home and End go to the
// ends, Enter selects. Every name, id and word of text from the page's file reaches the DOM as text (`h()` children), never as markup.

import { createScope, h, nextId } from '../components/dom.ts';
import { icon, type IconName } from '../components/icons.ts';
import { btn, loadingRow } from '../components/kit.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { INDENT_MAX_LEVELS, INDENT_PX, LAYERS_COPY, ROW_PX, ROW_TOUCH_PX, rowKeyAction, rowLabel, rowName, rowText, scrollToReveal, windowOf, type VisibleRow } from '../model/layers-model.ts';
import type { LayerRow } from '../../shared/layers.ts';

export type LayersState =
  | { kind: 'loading' }
  | { kind: 'error'; text: string }
  | { kind: 'message'; text: string }
  | { kind: 'ready'; shown: VisibleRow[]; total: number };

export type LayersView = {
  state: LayersState;
  filter: string;
  /** The screens of a canvas (a page has none), and the one the tree is for. */
  screens: { id: string; title: string }[];
  screenId: string | null;
  /** Selected rows by path selector; the first is the one the part panels follow. */
  selected: readonly string[];
  hidden: ReadonlySet<string>;
  locked: ReadonlySet<string>;
  /** Lock, hide and group are off: a phone, an old version on show, a page (locks). */
  canEdit: boolean;
  canLock: boolean;
  /** A sentence under the filter: a part a script made, a row that can't be selected on the board, a refused write. */
  note: { text: string; tone: 'muted' | 'warning' | 'error' } | null;
  busy: boolean;
  actions: { group: string | null; ungroup: string | null; delete: string | null };
  /** True while the user is on a touch screen: rows are 44 px. */
  touch: boolean;
};

export type LayersHandlers = {
  onFilter: (text: string) => void;
  onScreen: (id: string) => void;
  onToggle: (row: LayerRow) => void;
  onSelect: (row: LayerRow, how: { shift: boolean; toggle: boolean }) => void;
  onHover: (row: LayerRow | null) => void;
  onLock: (row: LayerRow) => void;
  onHide: (row: LayerRow) => void;
  onAction: (action: 'group' | 'ungroup' | 'delete') => void;
  onRetry: () => void;
};

export type LayersPanelHandle = {
  el: HTMLElement;
  paint: (view: LayersView) => void;
  /** Bring a row into view and give it the tab stop (a selection made on the board). */
  reveal: (selector: string) => void;
  focus: () => void;
  dispose: () => void;
};

const ICON_OF = (row: LayerRow): IconName => (row.group ? 'tiles' : row.media === 'picture' ? 'image' : row.media === 'video' ? 'play' : row.media === 'svg' ? 'brush' : row.children > 0 ? 'layers' : 'page');

export const mountLayersPanel = (handlers: LayersHandlers): LayersPanelHandle => {
  const scope = createScope();
  const filter = h('input', { type: 'search', class: 'oc-sdk oc-sdk-input dc-layers-filter', id: nextId('dc-layers-filter'), placeholder: LAYERS_COPY.filterPlaceholder, 'aria-label': LAYERS_COPY.filterLabel, autocomplete: 'off', spellcheck: 'false' });
  const screenSelect = h('select', { class: 'oc-sdk oc-sdk-input dc-layers-screen', 'aria-label': 'Screen' });
  const note = h('p', { class: 'dc-layers-note', role: 'status', hidden: true });
  const group = btn({ label: 'Group', variant: 'outline', size: 'xs', onClick: () => handlers.onAction('group') });
  const ungroup = btn({ label: 'Ungroup', variant: 'outline', size: 'xs', onClick: () => handlers.onAction('ungroup') });
  const remove = btn({ label: 'Delete', variant: 'outline', size: 'xs', icon: 'trash', onClick: () => handlers.onAction('delete') });
  remove.el.classList.add('dc-layers-delete');
  const actions = h('div', { class: 'dc-layers-actions', role: 'group', 'aria-label': 'Actions for the selected layers' }, group.el, ungroup.el, remove.el);
  const spacer = h('div', { class: 'dc-layers-rows' });
  const listId = nextId('dc-layers-tree');
  const list = h('div', { class: 'dc-layers-list', id: listId, role: 'tree', 'aria-label': LAYERS_COPY.title, 'aria-multiselectable': 'true', tabindex: '-1' }, spacer);
  const statusHost = h('div', { class: 'dc-layers-state' });
  const el = h('div', { class: 'dc-layers' }, h('div', { class: 'dc-layers-bar' }, screenSelect, filter), actions, note, statusHost, list);

  let view: LayersView | null = null;
  let focusAt = 0;
  let lastWindow = '';
  let frame = 0;
  const rowPx = (): number => (view?.touch === true ? ROW_TOUCH_PX : ROW_PX);

  const setNote = (next: LayersView['note']): void => {
    note.hidden = next === null;
    note.textContent = next?.text ?? '';
    note.dataset.tone = next?.tone ?? 'muted';
  };

  const rowEl = (entry: VisibleRow, at: number, current: LayersView): HTMLElement => {
    const { row } = entry;
    const selector = row.selector ?? '';
    const hidden = current.hidden.has(selector);
    const locked = current.locked.has(selector);
    const picked = current.selected.includes(selector);
    const active = at === focusAt;
    const indent = Math.min(row.depth, INDENT_MAX_LEVELS) * INDENT_PX;
    const twisty = entry.hasChildren
      ? h('button', { type: 'button', class: 'dc-layer-twisty', tabindex: '-1', 'aria-label': `${entry.expanded ? 'Collapse' : 'Expand'} ${rowName(row)}`, 'aria-hidden': 'true' }, icon('chevron', 12))
      : h('span', { class: 'dc-layer-twisty', 'aria-hidden': 'true' });
    twisty.dataset.open = String(entry.expanded);
    const name = h('span', { class: 'dc-layer-name' }, rowName(row));
    const shownText = rowText(row);
    const words = shownText === '' ? null : h('span', { class: 'dc-layer-text' }, shownText);
    const slot = row.slot === null ? null : h('span', { class: 'dc-layer-slot', title: `Picture slot ${stripDisplayControls(row.slot)}` }, stripDisplayControls(row.slot));
    const buttons: HTMLElement[] = [];
    if (row.selector !== null) {
      const lock = h('button', { type: 'button', class: 'dc-layer-toggle', 'data-kind': 'lock', 'aria-pressed': String(locked), 'aria-label': `${locked ? 'Unlock' : 'Lock'} ${rowName(row)}`, title: locked ? 'Unlock' : 'Lock', tabindex: active ? '0' : '-1' }, icon('lock', 14));
      lock.disabled = !current.canEdit || !current.canLock || current.busy;
      if (!current.canLock) lock.title = LAYERS_COPY.lockPage;
      const eye = h('button', { type: 'button', class: 'dc-layer-toggle', 'data-kind': 'hide', 'aria-pressed': String(hidden), 'aria-label': `${hidden ? 'Show' : 'Hide'} ${rowName(row)} on screen`, title: hidden ? 'Show on screen' : 'Hide on screen', tabindex: active ? '0' : '-1' }, icon('eye', 14));
      buttons.push(eye, lock);
    }
    const node = h(
      'div',
      {
        class: 'dc-layer',
        role: 'treeitem',
        id: `${listId}-${row.index}`,
        'aria-level': String(row.depth + 1),
        'aria-selected': String(picked),
        'aria-label': rowLabel(row, { hidden, locked }),
        tabindex: active ? '0' : '-1',
        'data-at': String(at),
        'data-index': String(row.index),
        'data-hidden': String(hidden),
        'data-locked': String(locked),
        'data-dim': String(current.filter.trim() !== '' && !entry.matches),
        style: `--dc-layer-indent: ${indent}px`,
      },
      twisty,
      h('span', { class: 'dc-layer-icon', 'aria-hidden': 'true' }, icon(ICON_OF(row), 14)),
      h('span', { class: 'dc-layer-label' }, name, words, slot),
      locked ? h('span', { class: 'dc-layer-lock', 'aria-hidden': 'true', title: LAYERS_COPY.lockedBadge }, icon('lock', 12)) : null,
      ...buttons,
    );
    if (entry.hasChildren) node.setAttribute('aria-expanded', String(entry.expanded));
    return node;
  };

  let drawn = { start: 0, end: 0 };
  /**
   * Draw the rows in the window. `force` redraws all of them (a selection, a toggle or new rows changed what a row shows). A scroll
   * keeps the rows still in the window and builds only those that came in, so a fast scroll of a 5,000 row tree costs a few rows a frame.
   */
  const drawRows = (force: boolean): void => {
    if (view === null || view.state.kind !== 'ready') return;
    const { shown } = view.state;
    const window = windowOf(shown.length, list.scrollTop, list.clientHeight || 360, rowPx());
    const key = `${window.start}:${window.end}:${shown.length}`;
    if (!force && key === lastWindow) return;
    const current = view;
    const overlaps = !force && lastWindow.endsWith(`:${shown.length}`) && window.start < drawn.end && window.end > drawn.start && spacer.childElementCount > 0;
    lastWindow = key;
    spacer.style.paddingTop = `${window.padTop}px`;
    spacer.style.paddingBottom = `${window.padBottom}px`;
    const make = (from: number, to: number): HTMLElement[] => {
      const out: HTMLElement[] = [];
      for (let at = from; at < to; at += 1) {
        const entry = shown[at];
        if (entry !== undefined) out.push(rowEl(entry, at, current));
      }
      return out;
    };
    const hadFocus = list.contains(document.activeElement);
    const activeId = document.activeElement instanceof HTMLElement ? document.activeElement.id : '';
    if (overlaps) {
      for (let at = drawn.start; at < Math.min(window.start, drawn.end); at += 1) spacer.firstElementChild?.remove();
      for (let at = Math.max(window.end, drawn.start); at < drawn.end; at += 1) spacer.lastElementChild?.remove();
      if (window.start < drawn.start) spacer.prepend(...make(window.start, Math.min(drawn.start, window.end)));
      if (window.end > drawn.end) spacer.append(...make(Math.max(drawn.end, window.start), window.end));
    } else {
      spacer.replaceChildren(...make(window.start, window.end));
    }
    drawn = { start: window.start, end: window.end };
    if (hadFocus && activeId !== '') document.getElementById(activeId)?.focus({ preventScroll: true });
  };

  const rowAt = (target: EventTarget | null): { node: HTMLElement; entry: VisibleRow; at: number } | null => {
    const node = target instanceof Element ? target.closest<HTMLElement>('.dc-layer') : null;
    if (node === null || view === null || view.state.kind !== 'ready') return null;
    const at = Number(node.dataset.at);
    const entry = view.state.shown[at];
    return entry === undefined ? null : { node, entry, at };
  };

  const focusRow = (at: number): void => {
    if (view === null || view.state.kind !== 'ready') return;
    const { shown } = view.state;
    focusAt = Math.max(0, Math.min(shown.length - 1, at));
    const top = scrollToReveal(focusAt, list.scrollTop, list.clientHeight, rowPx());
    if (top !== null) list.scrollTop = top;
    drawRows(true);
    spacer.querySelector<HTMLElement>(`.dc-layer[data-at="${focusAt}"]`)?.focus({ preventScroll: true });
  };

  list.addEventListener('scroll', () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      drawRows(false);
    });
  });
  scope.add(() => cancelAnimationFrame(frame));

  list.addEventListener('click', (event) => {
    const hit = rowAt(event.target);
    if (hit === null) return;
    const target = event.target instanceof Element ? event.target : null;
    const toggle = target?.closest<HTMLElement>('.dc-layer-toggle') ?? null;
    focusAt = hit.at;
    if (toggle !== null) {
      if (!toggle.hasAttribute('disabled')) (toggle.dataset.kind === 'lock' ? handlers.onLock : handlers.onHide)(hit.entry.row);
      return;
    }
    if (target?.closest('.dc-layer-twisty') !== null && hit.entry.hasChildren) {
      handlers.onToggle(hit.entry.row);
      return;
    }
    handlers.onSelect(hit.entry.row, { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
  });
  list.addEventListener('keydown', (event) => {
    if (view === null || view.state.kind !== 'ready') return;
    const hit = rowAt(event.target);
    if (hit === null || event.target instanceof HTMLInputElement) return;
    if ((event.key === 'l' || event.key === 'L') && !event.ctrlKey && !event.metaKey && !event.altKey && hit.entry.row.selector !== null) {
      event.preventDefault();
      if (view.canEdit && view.canLock) handlers.onLock(hit.entry.row);
      return;
    }
    if ((event.key === 'h' || event.key === 'H') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      handlers.onHide(hit.entry.row);
      return;
    }
    if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return;
    const action = rowKeyAction(view.state.shown, hit.at, event.key);
    if (action.kind === 'none') return;
    event.preventDefault();
    if (action.kind === 'focus') {
      focusRow(action.to);
      if (event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        const next = view.state.shown[action.to];
        if (next !== undefined) handlers.onSelect(next.row, { shift: true, toggle: false });
      }
    } else if (action.kind === 'expand' || action.kind === 'collapse') handlers.onToggle(hit.entry.row);
    else handlers.onSelect(hit.entry.row, { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
  });
  // A hover or a keyboard focus on a row shows that element on the board.
  list.addEventListener('pointerover', (event) => {
    const hit = rowAt(event.target);
    if (hit !== null) handlers.onHover(hit.entry.row);
  });
  list.addEventListener('pointerleave', () => handlers.onHover(null));
  list.addEventListener('focusin', (event) => {
    const hit = rowAt(event.target);
    if (hit !== null) {
      focusAt = hit.at;
      handlers.onHover(hit.entry.row);
    }
  });
  list.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node) || !list.contains(event.relatedTarget)) handlers.onHover(null);
  });
  filter.addEventListener('input', () => handlers.onFilter(filter.value));
  filter.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && filter.value !== '') {
      event.preventDefault();
      event.stopPropagation();
      filter.value = '';
      handlers.onFilter('');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusRow(focusAt);
    }
  });
  screenSelect.addEventListener('change', () => handlers.onScreen(screenSelect.value));

  const paint = (next: LayersView): void => {
    const previous = view;
    view = next;
    if (filter.value !== next.filter && document.activeElement !== filter) filter.value = next.filter;
    // The screen list: only a canvas with more than one screen offers a choice.
    const signature = next.screens.map((screen) => `${screen.id}:${screen.title}`).join('|');
    if (screenSelect.dataset.sig !== signature) {
      screenSelect.dataset.sig = signature;
      screenSelect.replaceChildren(...next.screens.map((screen) => h('option', { value: screen.id }, screen.title)));
    }
    screenSelect.hidden = next.screens.length < 2;
    if (next.screenId !== null) screenSelect.value = next.screenId;
    setNote(next.note);
    const ready = next.state.kind === 'ready';
    list.hidden = !ready;
    actions.hidden = !ready;
    group.set({ disabled: next.actions.group !== null || !next.canEdit || next.busy, title: next.actions.group ?? 'Wrap the selected layers in a group' });
    ungroup.set({ disabled: next.actions.ungroup !== null || !next.canEdit || next.busy, title: next.actions.ungroup ?? 'Take the selected group apart' });
    remove.set({ disabled: next.actions.delete !== null || !next.canEdit || next.busy, title: next.actions.delete ?? 'Delete the selected layers' });
    if (next.state.kind === 'loading') statusHost.replaceChildren(loadingRow(LAYERS_COPY.loading));
    else if (next.state.kind === 'error') {
      const retry = btn({ label: LAYERS_COPY.retry, variant: 'outline', size: 'xs', onClick: handlers.onRetry });
      statusHost.replaceChildren(h('p', { class: 'dc-layers-empty', role: 'alert' }, next.state.text), retry.el);
    } else if (next.state.kind === 'message') statusHost.replaceChildren(h('p', { class: 'dc-layers-empty' }, next.state.text));
    else if (next.state.shown.length === 0) {
      statusHost.replaceChildren(h('p', { class: 'dc-layers-empty' }, next.filter.trim() === '' ? LAYERS_COPY.empty : LAYERS_COPY.noMatch(next.filter.trim())));
    } else statusHost.replaceChildren();
    if (ready) {
      const rows = next.state.kind === 'ready' ? next.state.shown.length : 0;
      if (focusAt >= rows) focusAt = Math.max(0, rows - 1);
      // A new tree or a new filter starts from the top; a selection or a toggle keeps the place.
      const same = previous !== null && previous.state.kind === 'ready' && next.state.kind === 'ready' && previous.state.shown.length === next.state.shown.length && previous.filter === next.filter && previous.screenId === next.screenId;
      if (!same) lastWindow = '';
      drawRows(true);
    } else lastWindow = '';
  };

  return {
    el,
    paint,
    reveal: (selector) => {
      if (view === null || view.state.kind !== 'ready') return;
      const at = view.state.shown.findIndex((entry) => entry.row.selector === selector);
      if (at < 0) return;
      focusAt = at;
      const top = scrollToReveal(at, list.scrollTop, list.clientHeight || 360, rowPx());
      if (top !== null) list.scrollTop = top;
      drawRows(true);
    },
    focus: () => {
      if (view?.state.kind === 'ready' && view.state.shown.length > 0) focusRow(focusAt);
      else filter.focus();
    },
    dispose: () => scope.dispose(),
  };
};
