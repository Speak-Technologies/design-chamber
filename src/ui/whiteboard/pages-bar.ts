// Nested board pages, the panel side (WP-W5, "Board pages"): a compact Pages button beside the page strip, a breadcrumb
// when the page on show is nested, the Pages panel (a tree to reorder, nest, rename, add inside and delete pages) and
// "Move to page" in an item's toolbar. The strip keeps its tabs; this adds the way to organise them. Every change is
// ONE `host.commit`, so it is one Undo step. A refusal (the depth cap, a loop, the last page) is said inline in the panel
// and announced; nothing is changed. The pointer drags a page; the keys do the same with Alt and the arrows, and the row
// menu has each move as a plain entry. Page titles are agent-written: `textContent` only.

import { addPageOps, moveItemsToPageOps, pageTree, removePageOps } from '../../shared/board/pages.ts';
import { freeId } from '../../shared/board/ops.ts';
import type { BoardId, BoardItem } from '../../shared/board/schema.ts';
import { trackBottomSheet } from '../components/bottom-sheet.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, confirmDialog, openMenu, openPopover, openSheet, type MenuEntry } from '../components/kit.ts';
import {
  addReason,
  deleteDone,
  deleteSentence,
  moveDone,
  moveIntoTargets,
  moveItemsReason,
  nameOf,
  newPageTitle,
  pageCrumb,
  pageMenu,
  pageRows,
  pageTargets,
  planDrop,
  planKeyMove,
  planMoveInto,
  type KeyMove,
  type MoveTarget,
  type PageAction,
  type PagePlan,
} from '../model/board/pages-model.ts';
import type { ExtraControl } from './chrome/port.ts';
import { boardTaken, pageAfterDelete, renamePageOps } from './editor/editor-model.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';
import { mountPageTree, type TreeHandle } from './pages-tree.ts';

export type PagesPart = OrganisePart & { el: HTMLElement; open: () => void };

const SAY_KEY = 'organise-pages';

type Panel = { close: () => void; render: () => void; focus: () => void; note: (text: string | null, tone?: 'info' | 'warning') => void };

export const mountPages = (host: OrganiseHost): PagesPart => {
  const phone = host.layout === 'phone';
  const label = h('span', { class: 'dc-pg-label' }, 'Pages');
  const trigger = h('button', { type: 'button', class: 'oc-sdk dc-pg-trigger', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Pages' }, icon('tree', 16), label);
  const crumb = h('nav', { class: 'dc-pg-crumb', hidden: true });
  const el = h('div', { class: 'dc-pg', 'data-layout': host.layout }, trigger, crumb);

  const tree = () => pageTree(host.board());
  const current = (): BoardId | null => host.pageId();
  const collapsed = new Set<BoardId>();
  let panel: Panel | null = null;
  let closeMenu: (() => void) | null = null;

  // ---- what is said ----

  /** In the panel while it is open (its note is a live region); else in the notices band. */
  const tell = (text: string, tone: 'info' | 'warning' = 'info'): void => {
    if (panel !== null) panel.note(text, tone);
    else host.say(text, tone, SAY_KEY);
  };

  // ---- the button and the breadcrumb ----

  const paint = (): void => {
    const t = tree();
    const here = current();
    const name = here === null ? '' : nameOf(t, here);
    // A view mount with a single page has nothing to organise.
    el.hidden = t.nodes.size <= 1 && host.readOnly();
    trigger.setAttribute('aria-label', name === '' ? 'Pages' : `Pages: ${name}`);
    label.textContent = phone && name !== '' ? name : 'Pages';
    const path = pageCrumb(t, here);
    crumb.hidden = !path.nested;
    if (path.nested) {
      crumb.setAttribute('aria-label', path.aria);
      crumb.title = path.text;
      const parts: HTMLElement[] = [];
      path.parts.forEach((part, at) => {
        if (at > 0) parts.push(h('span', { class: 'dc-pg-sep', 'aria-hidden': 'true' }, '/'));
        const last = at === path.parts.length - 1;
        const id = (here === null ? [] : (t.nodes.get(here)?.path ?? []))[at];
        if (last || id === undefined) parts.push(h('span', { class: 'dc-pg-crumb-here', 'aria-current': 'page' }, part));
        else {
          const jump = h('button', { type: 'button', class: 'oc-sdk dc-pg-crumb-part', title: part }, part);
          jump.addEventListener('click', () => host.selectPage(id));
          parts.push(jump);
        }
      });
      crumb.replaceChildren(...parts);
    } else crumb.replaceChildren();
  };

  // ---- changes: each one commit ----

  const apply = (plan: PagePlan, label: string): boolean => {
    if (!plan.ok) {
      tell(plan.message, 'warning');
      return false;
    }
    if (plan.noop) {
      tell(plan.sentence);
      return true;
    }
    if (!host.commit(plan.ops, label)) return false;
    tell(plan.sentence);
    return true;
  };

  const keyMove = (id: BoardId, move: KeyMove): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    panel?.note(null);
    apply(planKeyMove(board, id, move), 'Move page');
    panel?.render();
    panel?.focus();
  };

  const addPage = (parent: BoardId | null): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    panel?.note(null);
    const t = pageTree(board);
    const why = addReason(t, parent);
    if (why !== null) {
      tell(why, 'warning');
      return;
    }
    const id = freeId('page', boardTaken(board));
    const title = newPageTitle(t);
    const edit = addPageOps(board, { id, title, parent });
    if (!edit.ok) {
      tell(edit.message, 'warning');
      return;
    }
    if (!host.commit(edit.ops, parent === null ? 'Add page' : 'Add page inside')) return;
    host.selectPage(id);
    tell(parent === null ? `Added ${title}.` : `Added ${title} inside ${nameOf(t, parent)}.`);
    tree0()?.setActive(id);
    panel?.render();
    panel?.focus();
  };

  const renamePage = (id: BoardId, title: string): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    host.commit(renamePageOps(board, id, title), 'Rename page');
    panel?.render();
  };

  const askDelete = (id: BoardId): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    const t = pageTree(board);
    const plan = removePageOps(board, id);
    if (!plan.ok) {
      tell(plan.message, 'warning');
      return;
    }
    const sentence = deleteSentence(t, id);
    const done = deleteDone(t, id);
    const next = pageAfterDelete(board, id);
    // The dialog is modal and sits over the panel: the panel steps aside first (its Escape would otherwise close it too).
    panel?.close();
    confirmDialog(host.popupHost(), {
      title: 'Delete page',
      body: h('p', null, sentence),
      confirmLabel: 'Delete page',
      destructive: true,
      onConfirm: async () => {
        const fresh = host.board();
        const again = fresh === null ? null : removePageOps(fresh, id);
        if (again === null || !again.ok) throw new Error(again === null ? 'The board is not ready. Try again.' : again.message);
        if (!host.commit(again.ops, 'Delete page')) throw new Error('The page was not deleted. Try again.');
        if (id === current() && next !== null) host.selectPage(next);
        host.say(done, 'info', SAY_KEY);
      },
    });
  };

  const moveInto = (id: BoardId, parent: BoardId | null): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    panel?.note(null);
    apply(planMoveInto(board, id, parent), 'Move page');
    panel?.render();
    panel?.focus();
  };

  // ---- menus (a menu opens over the panel: its pointer and Escape must not close the panel) ----

  const guardPointer = (event: PointerEvent): void => {
    if (closeMenu !== null && event.target instanceof Element && event.target.closest('.dc-popup[role="menu"]')) event.stopImmediatePropagation();
  };
  const guardKey = (event: KeyboardEvent): void => {
    if (closeMenu === null || event.key !== 'Escape') return;
    if (document.querySelector('.dc-popup[role="menu"]') === null) {
      closeMenu = null;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const close = closeMenu;
    closeMenu = null;
    close();
  };
  window.addEventListener('pointerdown', guardPointer, true);
  window.addEventListener('keydown', guardKey, true);

  /** A menu of pages, indented by depth, each with its count; a page that can't be picked says why. */
  const openTargetMenu = (anchor: HTMLElement, targets: readonly MoveTarget[], onPick: (id: BoardId | null) => void): void => {
    const entries: MenuEntry[] = targets.map((target, at) => (target.reason === null ? { id: `t${at}`, label: target.title, hint: target.hint === '' ? undefined : target.hint } : { id: `t${at}`, label: target.title, hint: target.hint === '' ? undefined : target.hint, disabled: true, reason: target.reason }));
    closeMenu?.();
    closeMenu = openMenu(anchor, entries, (picked) => {
      closeMenu = null;
      const target = targets[Number(picked.slice(1))];
      if (target !== undefined) onPick(target.id);
    });
    const popup = [...document.querySelectorAll<HTMLElement>('.dc-popup[role="menu"]')].pop();
    popup?.querySelectorAll<HTMLElement>('[role="menuitem"]').forEach((row, at) => {
      row.dataset.pgDepth = String(targets[at]?.depth ?? 0);
      row.title = targets[at]?.title ?? '';
    });
  };

  const openRowMenu = (id: BoardId, anchor: HTMLElement): void => {
    if (host.readOnly()) return;
    const t = tree();
    const entries = pageMenu(t, id);
    closeMenu?.();
    closeMenu = openMenu(anchor, entries, (action) => {
      closeMenu = null;
      const what = action as PageAction;
      if (what === 'rename') panelTree?.startRename(id);
      else if (what === 'add-inside') addPage(id);
      else if (what === 'up' || what === 'down' || what === 'outdent') keyMove(id, what);
      else if (what === 'move-into') openTargetMenu(anchor.isConnected ? anchor : trigger, moveIntoTargets(tree(), id), (target) => moveInto(id, target));
      else if (what === 'delete') askDelete(id);
    });
  };

  // ---- the panel ----

  let panelTree: TreeHandle | null = null;
  const tree0 = (): TreeHandle | null => panelTree;

  const openPanel = (): void => {
    if (panel !== null) {
      panel.focus();
      return;
    }
    const body = h('div', { class: 'dc-pg-panel' });
    const noteEl = h('p', { class: 'dc-pg-note', role: 'status', 'aria-live': 'polite', hidden: true });
    const empty = h('p', { class: 'dc-pg-empty', hidden: true }, 'This board has no pages to show yet.');
    let noteTimer: ReturnType<typeof setTimeout> | null = null;

    const treeView = mountPageTree({
      rows: () => pageRows(tree(), current(), collapsed),
      editable: () => !host.readOnly(),
      open: (id) => {
        if (id !== current()) host.selectPage(id);
        close();
      },
      toggle: (id, expanded) => {
        if (expanded) collapsed.delete(id);
        else collapsed.add(id);
        treeView.render();
      },
      menu: openRowMenu,
      rename: renamePage,
      move: keyMove,
      preview: (dragId, overId, place) => {
        const board = host.board();
        if (board === null) return 'The board is not ready.';
        const plan = planDrop(board, dragId, overId, place);
        return plan.ok ? null : plan.message;
      },
      drop: (dragId, overId, place) => {
        const board = host.board();
        if (board === null || host.readOnly()) return;
        panel?.note(null);
        apply(planDrop(board, dragId, overId, place), 'Move page');
        treeView.setActive(dragId);
        paintAll();
        treeView.focus();
      },
      note: (text) => note(text, 'warning'),
      activeChanged: () => paintFoot(),
    });
    panelTree = treeView;

    const add = btn({ label: 'Add page', icon: 'plus', variant: 'outline', onClick: () => addPage(null) });
    const addIn = btn({ label: 'Add page inside', icon: 'plus', variant: 'ghost', onClick: () => addPage(treeView.active()) });
    // The note sits in the foot, under the list: when it appears or goes the rows do not move (a drag is aiming at them).
    const foot = h('div', { class: 'dc-pg-foot' }, noteEl, h('div', { class: 'dc-pg-actions' }, add.el, addIn.el));

    const note = (text: string | null, tone: 'info' | 'warning' = 'info'): void => {
      if (noteTimer !== null) clearTimeout(noteTimer);
      noteTimer = null;
      noteEl.textContent = text ?? '';
      noteEl.hidden = text === null || text === '';
      noteEl.dataset.tone = tone;
    };

    const paintFoot = (): void => {
      const editable = !host.readOnly();
      foot.hidden = !editable;
      if (!editable) return;
      const t = tree();
      const here = treeView.active();
      const full = addReason(t, null);
      add.el.setAttribute('aria-disabled', full === null ? 'false' : 'true');
      add.el.title = full ?? 'Add page';
      const inside = here === null ? null : addReason(t, here);
      const name = here === null ? '' : nameOf(t, here);
      addIn.set({ label: name === '' ? 'Add page inside' : `Add inside ${name}`, title: inside ?? (name === '' ? 'Add page inside' : `Add a page inside ${name}`) });
      addIn.el.setAttribute('aria-disabled', inside === null && here !== null ? 'false' : 'true');
      addIn.el.setAttribute('aria-label', name === '' ? 'Add page inside' : `Add page inside ${name}`);
    };
    // A refused add says why (the button looks off but stays reachable, as the strip's add does).
    add.el.addEventListener('click', () => {
      const why = addReason(tree(), null);
      if (why !== null) note(why, 'warning');
    });

    const paintAll = (): void => {
      const t = tree();
      empty.hidden = t.nodes.size > 0;
      treeView.el.hidden = t.nodes.size === 0;
      treeView.render();
      paintFoot();
    };

    body.append(empty, treeView.el);
    let stopSheet: (() => void) | null = null;
    const onClose = (): void => {
      closeMenu?.();
      closeMenu = null;
      panel = null;
      panelTree = null;
      stopSheet?.();
      stopSheet = null;
      trigger.setAttribute('aria-expanded', 'false');
      treeView.dispose();
    };
    let closer: (restoreFocus?: boolean) => void;
    if (phone) {
      const sheet = openSheet(host.popupHost(), { title: 'Pages', variant: 'bottom', onClose });
      sheet.body.append(body);
      sheet.foot.append(foot);
      // The sheet sits in the auto-height app wrapper, where a percentage max-height never resolves: track the host
      // like the rail's other bottom sheet so the panel stays under the screen top, its header and list in reach.
      stopSheet = trackBottomSheet(host.popupHost(), sheet, () => undefined);
      closer = (restore = true) => {
        sheet.close();
        if (restore) trigger.focus();
      };
    } else {
      const pop = openPopover(host.popupHost(), trigger, { title: 'Pages', onClose });
      pop.body.append(body);
      pop.foot.append(foot);
      closer = (restore = true) => pop.close(restore);
      // The popover is placed before its content is in.
      queueMicrotask(() => pop.reposition());
    }
    const close = (): void => closer();
    trigger.setAttribute('aria-expanded', 'true');
    panel = {
      close,
      render: paintAll,
      focus: () => treeView.focus(),
      note,
    };
    paintAll();
    treeView.focus();
    queueMicrotask(() => treeView.focus());
  };

  trigger.addEventListener('click', () => {
    if (panel !== null) panel.close();
    else openPanel();
  });

  // ---- Move to page, in an item's toolbar ----

  const moveItems = (items: readonly BoardItem[], target: BoardId): void => {
    const board = host.board();
    if (board === null || host.readOnly()) return;
    const plan = moveItemsToPageOps(board, items.map((item) => item.id), target);
    if (!plan.ok) {
      host.say(plan.message, 'warning', SAY_KEY);
      return;
    }
    if (!host.commit(plan.ops, 'Move to page')) return;
    const t = pageTree(board);
    host.view.setSelection([]);
    host.say(moveDone(plan.moved.length, plan.skippedLocked, nameOf(t, target)), 'info', SAY_KEY);
    host.focusBoard();
  };

  const controls = (items: readonly BoardItem[]): ExtraControl[] => {
    if (host.readOnly() || items.length === 0) return [];
    const reason = moveItemsReason(items, tree().nodes.size);
    return [
      {
        key: 'move-to-page',
        text: 'Move to page',
        aria: items.length === 1 ? 'Move this item to another page' : `Move ${items.length} items to another page`,
        title: reason ?? 'Move to another board page',
        icon: 'page',
        popup: 'menu',
        disabled: reason,
        run: (anchor) => openTargetMenu(anchor, pageTargets(tree(), current()), (id) => id !== null && moveItems(items, id)),
      },
    ];
  };

  paint();

  return {
    el,
    open: openPanel,
    controls,
    update: () => {
      paint();
      panel?.render();
    },
    typed: () => {
      const board = host.board();
      const name = panelTree?.typedName() ?? null;
      return board === null || name === null ? [] : renamePageOps(board, name.id, name.title);
    },
    dispose: () => {
      window.removeEventListener('pointerdown', guardPointer, true);
      window.removeEventListener('keydown', guardKey, true);
      closeMenu?.();
      closeMenu = null;
      panel?.close();
      el.remove();
    },
  };
};
