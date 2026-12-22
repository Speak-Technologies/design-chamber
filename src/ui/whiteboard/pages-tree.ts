// The tree inside the Pages panel (WP-W5): one row per board page, indented by depth, with its item count. A tree widget
// in the usual way: one tab stop, arrows move, Left and Right fold and unfold, Enter opens the page, F2 renames, Shift+F10
// or the Menu key opens the row's menu. The keyboard alternative to dragging is Alt with the arrows (Up and Down reorder,
// Left takes a page out one level, Right puts it inside the page above); the same moves are in the row menu for a
// pointer. A drag shows where the page will land (a line, or the page lit when it goes inside) and says the depth
// sentence when that is not allowed. The tree draws again in place: focus, scroll and a rename in progress survive. A
// page the agent renames or removes while its name is being typed closes the field, and the agent's board stands.
// Page titles are agent-written: they reach the DOM through `textContent` only.

import { BOARD_TITLE_MAX } from '../../shared/limits.ts';
import { h, replaceKeeping } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import type { DropPlace, KeyMove, PageRow } from '../model/board/pages-model.ts';
import { checkPageName, type TypedName } from './chrome/page-model.ts';

export type TreeIo = {
  rows: () => PageRow[];
  /** The board can be changed: rename, menu, drag and the Alt keys are on. */
  editable: () => boolean;
  /** Open the page (the panel closes). */
  open: (id: string) => void;
  toggle: (id: string, expanded: boolean) => void;
  menu: (id: string, anchor: HTMLElement) => void;
  rename: (id: string, title: string) => void;
  move: (id: string, move: KeyMove) => void;
  /** A drag is over a row: the sentence when the drop is not allowed, else null. */
  preview: (dragId: string, overId: string, place: DropPlace) => string | null;
  drop: (dragId: string, overId: string, place: DropPlace) => void;
  /** A passing line for the panel (a refusal or where a drag would land); null clears it. */
  note: (text: string | null) => void;
  /** The row that holds the keyboard changed. */
  activeChanged?: (id: string) => void;
};

export type TreeHandle = {
  el: HTMLElement;
  render: () => void;
  /** The row that takes the keyboard when the tree gets focus (the one on show at first). */
  setActive: (id: string | null) => void;
  active: () => string | null;
  focus: () => void;
  startRename: (id: string) => void;
  /** The page name being typed, if any. */
  typedName: () => TypedName | null;
  dispose: () => void;
};

/** A pointer must travel this far before a press on a row is a drag (px). */
const DRAG_START = 5;

const copyAttributes = (from: Element, to: Element): void => {
  for (const name of to.getAttributeNames()) if (!from.hasAttribute(name)) to.removeAttribute(name);
  for (const name of from.getAttributeNames()) to.setAttribute(name, from.getAttribute(name) ?? '');
};

/** The open name field and its row. `title`: the page's title when it opened. `drop` closes it without saving. */
type OpenName = { id: string; title: string; row: HTMLElement; edit: HTMLElement; drop: () => void };

export const mountPageTree = (io: TreeIo): TreeHandle => {
  const el = h('div', { class: 'dc-pg-tree', role: 'tree', 'aria-label': 'Board pages' });
  const line = h('div', { class: 'dc-pg-dropline', 'aria-hidden': 'true', hidden: true });
  let activeId: string | null = null;
  let renaming: string | null = null;
  /** The open name field: the tree draws around it, never moving it, so what is typed and the caret stay. */
  let open: OpenName | null = null;
  let drop: () => void = () => undefined;
  /** The name being typed: null when no field is open, nothing was typed, or it is not a name a page can have. */
  let typedName: () => TypedName | null = () => null;
  let dragging = false;
  let pending = false;

  const itemOf = (id: string): HTMLElement | null => el.querySelector<HTMLElement>(`.dc-pg-item[data-id="${CSS.escape(id)}"]`);
  const items = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.dc-pg-item')];

  const focusItem = (id: string): void => {
    activeId = id;
    for (const item of items()) item.tabIndex = item.dataset.id === id ? 0 : -1;
    itemOf(id)?.focus();
  };

  const startRename = (id: string): void => {
    if (!io.editable()) return;
    renaming = id;
    render();
    const input = el.querySelector<HTMLInputElement>('.dc-pg-rename');
    input?.focus();
    input?.select();
  };

  const renameField = (row: PageRow): HTMLElement => {
    const input = h('input', { type: 'text', class: 'oc-sdk dc-pg-rename', 'aria-label': 'Page name', maxlength: BOARD_TITLE_MAX, autocomplete: 'off', spellcheck: 'false' });
    input.value = row.title === 'Untitled page' ? '' : row.title;
    const opened = input.value;
    const error = h('span', { class: 'dc-pg-rename-error', role: 'alert', hidden: true });
    let done = false;
    typedName = () => {
      const checked = done || input.value === opened ? null : checkPageName(input.value);
      return checked?.ok === true ? { id: row.id, title: checked.title } : null;
    };
    const finish = (commit: boolean): void => {
      if (done) return;
      if (commit) {
        const checked = checkPageName(input.value);
        if (!checked.ok) {
          // Keep editing: the fix is stated next to the field.
          error.textContent = checked.problem;
          error.hidden = false;
          input.setAttribute('aria-invalid', 'true');
          input.focus();
          return;
        }
        done = true;
        renaming = null;
        open = null;
        if (input.value !== opened && checked.title !== row.title) io.rename(row.id, checked.title);
      } else {
        done = true;
        renaming = null;
        open = null;
      }
      render();
      focusItem(row.id);
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('input', () => {
      error.hidden = true;
      input.removeAttribute('aria-invalid');
    });
    input.addEventListener('blur', () => {
      if (!done) finish(checkPageName(input.value).ok);
    });
    drop = () => {
      done = true;
      renaming = null;
      open = null;
    };
    return h('span', { class: 'dc-pg-edit' }, input, error);
  };

  const nameOfRow = (row: PageRow): HTMLElement => h('span', { class: 'dc-pg-name' }, h('span', { class: 'dc-pg-title' }, row.title), h('span', { class: 'dc-pg-count' }, row.itemsLabel));

  const rowNode = (row: PageRow, editable: boolean, body: HTMLElement): HTMLElement => {
    const twist = row.hasChildren
      ? h('span', { class: 'dc-pg-twist', 'data-open': String(row.expanded), 'aria-hidden': 'true' }, icon('chevron-right', 14))
      : h('span', { class: 'dc-pg-twist', 'aria-hidden': 'true' });
    twist.addEventListener('click', (event) => {
      event.stopPropagation();
      if (row.hasChildren) io.toggle(row.id, !row.expanded);
    });
    const item = h(
      'div',
      {
        class: 'dc-pg-item',
        role: 'treeitem',
        tabindex: row.id === activeId ? '0' : '-1',
        'data-id': row.id,
        'aria-level': row.depth,
        'aria-posinset': row.place,
        'aria-setsize': row.of,
        'aria-expanded': row.hasChildren ? String(row.expanded) : null,
        'aria-selected': String(row.current),
        'aria-label': row.aria,
        'aria-keyshortcuts': editable ? 'F2 Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : null,
        title: row.title,
      },
      editable ? h('span', { class: 'dc-pg-grip', 'aria-hidden': 'true' }, icon('grip', 14)) : null,
      twist,
      body,
    );
    const wrap = h('div', { class: 'dc-pg-row', role: 'none', 'data-id': row.id, 'data-depth': String(row.depth), 'data-current': String(row.current), style: `--dc-pg-depth: ${row.depth - 1}` }, item);
    if (editable && renaming !== row.id) {
      const more = h('button', { type: 'button', class: 'oc-sdk dc-pg-more', tabindex: '-1', 'aria-label': `Page options: ${row.title}`, title: 'Page options', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon('more', 14));
      more.addEventListener('click', () => io.menu(row.id, more));
      wrap.append(more);
    }
    return wrap;
  };

  /** The row being renamed is brought up to date around its field. */
  const keptRow = (held: OpenName, row: PageRow, editable: boolean): HTMLElement => {
    const now = rowNode(row, editable, h('span'));
    const item = held.row.firstElementChild;
    const next = now.firstElementChild;
    if (item !== null && next !== null) {
      copyAttributes(now, held.row);
      copyAttributes(next, item);
      replaceKeeping(item, [...[...next.children].slice(0, -1), held.edit], held.edit);
    }
    return held.row;
  };

  const drawRow = (row: PageRow, editable: boolean): HTMLElement => {
    if (open?.id === row.id) return keptRow(open, row, editable);
    if (renaming !== row.id) return rowNode(row, editable, nameOfRow(row));
    const edit = renameField(row);
    const node = rowNode(row, editable, edit);
    open = { id: row.id, title: row.title, row: node, edit, drop };
    return node;
  };

  function render(): void {
    if (dragging) {
      pending = true;
      return;
    }
    const rows = io.rows();
    const editable = io.editable();
    const had = el.contains(el.ownerDocument.activeElement) && !(el.ownerDocument.activeElement instanceof HTMLInputElement) ? (el.ownerDocument.activeElement as HTMLElement).dataset.id : undefined;
    const scroll = el.scrollTop;
    if (activeId === null || !rows.some((row) => row.id === activeId)) activeId = rows.find((row) => row.current)?.id ?? rows[0]?.id ?? null;
    // Renamed or removed by someone else: their board stands and the typing is let go.
    let closed: string | undefined;
    if (open !== null && rows.find((row) => row.id === open?.id)?.title !== open.title) {
      if (open.edit.contains(el.ownerDocument.activeElement)) closed = open.id;
      open.drop();
    }
    const nodes = rows.map((row) => drawRow(row, editable));
    replaceKeeping(el, [...nodes, line], open?.row ?? null);
    el.scrollTop = scroll;
    const back = had ?? closed;
    if (back !== undefined) {
      const keep = itemOf(back) ?? (activeId === null ? null : itemOf(activeId));
      keep?.focus({ preventScroll: true });
    }
  }

  // ---- keys ----

  const visible = (): PageRow[] => io.rows();

  el.addEventListener('keydown', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.classList.contains('dc-pg-item')) return;
    const id = target.dataset.id;
    if (id === undefined) return;
    const rows = visible();
    const at = rows.findIndex((row) => row.id === id);
    const row = rows[at];
    if (row === undefined) return;
    const editable = io.editable();
    const go = (to: number): void => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (next !== undefined) focusItem(next.id);
    };
    const used = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const map: Partial<Record<string, KeyMove>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'outdent', ArrowRight: 'indent' };
      const move = map[event.key];
      if (move !== undefined) {
        used();
        if (editable) io.move(id, move);
        return;
      }
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowDown':
        used();
        go(at + 1);
        return;
      case 'ArrowUp':
        used();
        go(at - 1);
        return;
      case 'Home':
        used();
        go(0);
        return;
      case 'End':
        used();
        go(rows.length - 1);
        return;
      case 'ArrowRight':
        used();
        if (row.hasChildren && !row.expanded) io.toggle(id, true);
        else if (row.hasChildren) go(at + 1);
        return;
      case 'ArrowLeft': {
        used();
        if (row.hasChildren && row.expanded) {
          io.toggle(id, false);
          return;
        }
        // The parent is the nearest row above that is shallower.
        for (let up = at - 1; up >= 0; up -= 1) {
          if ((rows[up]?.depth ?? 0) < row.depth) {
            go(up);
            return;
          }
        }
        return;
      }
      case 'Enter':
      case ' ':
        used();
        io.open(id);
        return;
      case 'F2':
        used();
        startRename(id);
        return;
      case 'ContextMenu':
        used();
        if (editable) io.menu(id, target.parentElement?.querySelector<HTMLElement>('.dc-pg-more') ?? target);
        return;
      case 'F10':
        if (event.shiftKey) {
          used();
          if (editable) io.menu(id, target.parentElement?.querySelector<HTMLElement>('.dc-pg-more') ?? target);
        }
        return;
      default:
    }
  });

  el.addEventListener('focusin', (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.classList.contains('dc-pg-item') && target.dataset.id !== undefined) {
      const changed = activeId !== target.dataset.id;
      activeId = target.dataset.id;
      for (const item of items()) item.tabIndex = item === target ? 0 : -1;
      if (changed) io.activeChanged?.(activeId);
    }
  });

  // ---- pointer: a click opens, a drag moves ----

  let suppressClick = false;
  el.addEventListener('click', (event) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const item = target.closest<HTMLElement>('.dc-pg-item');
    if (item?.dataset.id !== undefined && !target.closest('.dc-pg-edit')) io.open(item.dataset.id);
  });

  const dropAt = (clientY: number): { id: string; place: DropPlace; row: HTMLElement } | null => {
    for (const row of el.querySelectorAll<HTMLElement>('.dc-pg-row')) {
      const box = row.getBoundingClientRect();
      if (clientY < box.top || clientY > box.bottom || row.dataset.id === undefined) continue;
      const part = (clientY - box.top) / Math.max(1, box.height);
      return { id: row.dataset.id, place: part < 0.28 ? 'before' : part > 0.72 ? 'after' : 'inside', row };
    }
    return null;
  };

  const clearDrop = (): void => {
    line.hidden = true;
    for (const node of el.querySelectorAll('[data-drop]')) node.removeAttribute('data-drop');
    delete el.dataset.invalid;
  };

  el.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !io.editable()) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest('.dc-pg-more, .dc-pg-edit')) return;
    const item = target.closest<HTMLElement>('.dc-pg-item');
    const dragId = item?.dataset.id;
    if (item === null || dragId === undefined) return;
    // On a touch screen a press on the row scrolls the list; only the handle drags.
    if (event.pointerType === 'touch' && !target.closest('.dc-pg-grip')) return;
    const keys = el.ownerDocument.defaultView ?? window;
    const startX = event.clientX;
    const startY = event.clientY;
    let started = false;
    let last: { id: string; place: DropPlace; message: string | null } | null = null;

    const finish = (apply: boolean): void => {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      keys.removeEventListener('keydown', key, true);
      if (!started) return;
      dragging = false;
      clearDrop();
      delete el.dataset.dragging;
      suppressClick = true;
      // The click that follows a drag must not open the page it ended on.
      setTimeout(() => (suppressClick = false), 0);
      if (apply && last !== null && last.message === null && last.id !== dragId) io.drop(dragId, last.id, last.place);
      else if (apply && last !== null && last.message !== null) io.note(last.message);
      else io.note(null);
      if (pending) {
        pending = false;
        render();
      }
    };
    const move = (e: PointerEvent): void => {
      if (!started) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_START) return;
        started = true;
        dragging = true;
        el.dataset.dragging = 'true';
        itemOf(dragId)?.parentElement?.setAttribute('data-drop', 'source');
      }
      e.preventDefault();
      // Near an edge of the list: it scrolls under the pointer.
      const scroller = el.closest<HTMLElement>('.dc-pop-body, .dc-sheet-body');
      if (scroller !== null) {
        const edge = scroller.getBoundingClientRect();
        if (e.clientY < edge.top + 24) scroller.scrollTop -= 10;
        else if (e.clientY > edge.bottom - 24) scroller.scrollTop += 10;
      }
      for (const node of el.querySelectorAll('[data-drop]:not([data-drop="source"])')) node.removeAttribute('data-drop');
      const over = dropAt(e.clientY);
      if (over === null || over.id === dragId) {
        line.hidden = true;
        last = null;
        io.note(null);
        return;
      }
      const message = io.preview(dragId, over.id, over.place);
      last = { id: over.id, place: over.place, message };
      el.dataset.invalid = String(message !== null);
      const depth = Number(over.row.dataset.depth ?? 1) - 1 + (over.place === 'inside' ? 1 : 0);
      if (over.place === 'inside') {
        over.row.setAttribute('data-drop', 'inside');
        line.hidden = true;
      } else {
        const rowBox = over.row.getBoundingClientRect();
        const top = (over.place === 'before' ? rowBox.top : rowBox.bottom) - el.getBoundingClientRect().top;
        line.style.top = `${Math.round(top)}px`;
        line.style.setProperty('--dc-pg-depth', String(depth));
        line.hidden = false;
      }
      io.note(message);
    };
    const up = (): void => finish(true);
    const cancel = (): void => finish(false);
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !started) return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
    // On the window, in the capture phase: the panel's own Escape (on the document) must not see this one.
    keys.addEventListener('keydown', key, true);
  });

  return {
    el,
    render,
    setActive: (id) => {
      activeId = id;
    },
    active: () => activeId,
    focus: () => {
      const id = activeId ?? io.rows().find((row) => row.current)?.id ?? io.rows()[0]?.id ?? null;
      if (id !== null) focusItem(id);
    },
    startRename,
    typedName: () => typedName(),
    dispose: () => {
      dragging = false;
      el.remove();
    },
  };
};
