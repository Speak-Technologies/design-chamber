// The page strip (requirement spec "Board pages"): one tab per board page along the top of the board. Pick a page,
// add one, rename (double-click, F2 or the menu), move earlier or later (menu entries, the click alternative to
// dragging a tab) and delete (undoable, never the last one). A `view` mount shows the tabs alone: switching a page
// changes nothing in the file. A name field stays as it is through the agent's changes; a page the agent renames or
// removes closes it. Page titles are agent-written: they reach the DOM through `textContent` only.

import { BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import { h, replaceKeeping } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import { openMenu, type MenuEntry } from '../../components/kit.ts';
import { PAGES_FULL_SENTENCE, canAddPage, checkPageName, pageMenuState, tabLabel, type TypedName } from './page-model.ts';
import type { ChromeActions, ChromeState, PageEntry } from './port.ts';
import { effectiveMode } from './toolbar.ts';
import { watchScrollEdges } from './scroll-edges.ts';

export type PageStripHandle = { el: HTMLElement; update: (state: ChromeState) => void; /** The page name being typed, if any. */ typedName: () => TypedName | null; dispose: () => void };

/** How wide the fade at a cut edge is: `--dc-s5`, as `.dc-wb-tabs[data-more-*]` draws it. */
const EDGE_FADE_PX = 24;

export const mountPageStrip = (actions: ChromeActions, initial: ChromeState): PageStripHandle => {
  let state = initial;
  let renaming: string | null = null;
  /** The open name field's tab: the strip draws around it, never moving it. `drop` closes it without saving. */
  let open: { id: string; title: string; wrap: HTMLElement; drop: () => void } | null = null;
  let drop: () => void = () => undefined;
  /** The name being typed: null when no field is open, nothing was typed, or it is not a name a page can have. */
  let typedName: () => TypedName | null = () => null;
  let closeMenu: (() => void) | null = null;
  const tablist = h('div', { class: 'dc-wb-tabs', role: 'tablist', 'aria-label': 'Board pages' });
  const el = h('div', { class: 'dc-wb-pages' }, tablist);
  const status = h('span', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite' });
  el.append(status);

  const editing = (): boolean => effectiveMode(state) === 'edit';

  const openPageMenu = (anchor: HTMLElement, page: PageEntry): void => {
    closeMenu?.();
    const menu = pageMenuState(state.pages, page.id);
    const entries: MenuEntry[] = [
      { id: 'rename', label: 'Rename', hint: 'F2' },
      { id: 'earlier', label: 'Move earlier', disabled: !menu.canMoveEarlier },
      { id: 'later', label: 'Move later', disabled: !menu.canMoveLater },
      { separator: true },
      menu.canDelete ? { id: 'delete', label: 'Delete page', destructive: true } : { id: 'delete', label: 'Delete page', destructive: true, disabled: true, reason: menu.deleteReason ?? undefined },
    ];
    closeMenu = openMenu(anchor, entries, (id) => {
      if (id === 'rename') startRename(page.id);
      else if (id === 'earlier') actions.movePage(page.id, 'earlier');
      else if (id === 'later') actions.movePage(page.id, 'later');
      else if (id === 'delete') actions.deletePage(page.id);
    });
  };

  const startRename = (id: string): void => {
    renaming = id;
    render();
    const input = tablist.querySelector<HTMLInputElement>('input.dc-wb-tab-input');
    input?.focus();
    input?.select();
  };

  const renameField = (page: PageEntry): HTMLElement => {
    const input = h('input', { type: 'text', class: 'oc-sdk dc-wb-tab-input', 'aria-label': 'Page name', maxlength: BOARD_TITLE_MAX, value: page.title, autocomplete: 'off', spellcheck: 'false' });
    input.value = page.title;
    const opened = input.value;
    const error = h('span', { class: 'dc-wb-tab-error', role: 'alert', hidden: true });
    let done = false;
    typedName = () => {
      const checked = done || input.value === opened ? null : checkPageName(input.value);
      return checked?.ok === true ? { id: page.id, title: checked.title } : null;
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
        if (input.value !== opened && checked.title !== page.title) actions.renamePage(page.id, checked.title);
      } else {
        done = true;
        renaming = null;
        open = null;
      }
      render();
      tablist.querySelector<HTMLElement>(`[data-page="${CSS.escape(page.id)}"] .dc-wb-tab`)?.focus();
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
      // A name that is not allowed goes back to the old one on blur; the typing is only kept while the field is on screen.
      if (!done) finish(checkPageName(input.value).ok);
    });
    drop = () => {
      done = true;
      renaming = null;
      open = null;
    };
    return h('span', { class: 'dc-wb-tab-edit' }, input, error);
  };

  const tabFor = (page: PageEntry, index: number): HTMLElement => {
    const selected = page.id === state.pageId;
    const wrap = open?.id === page.id ? open.wrap : h('span', { class: 'dc-wb-tab-wrap', 'data-page': page.id });
    wrap.dataset.depth = String(Math.min(page.depth, 3));
    wrap.dataset.selected = String(selected);
    if (open?.id === page.id) return wrap;
    if (renaming === page.id) {
      wrap.append(renameField(page));
      open = { id: page.id, title: page.title, wrap, drop };
      return wrap;
    }
    const label = tabLabel(page);
    const tab = h('button', { type: 'button', class: 'oc-sdk dc-wb-tab', role: 'tab', 'aria-selected': String(selected), tabindex: selected ? '0' : '-1', 'data-index': String(index), title: label });
    tab.append(h('span', { class: 'dc-wb-tab-text' }, label));
    tab.addEventListener('click', () => {
      if (!selected) actions.selectPage(page.id);
    });
    tab.addEventListener('dblclick', () => {
      if (editing()) startRename(page.id);
    });
    tab.addEventListener('keydown', (event) => {
      if (event.key === 'F2' && editing()) {
        event.preventDefault();
        startRename(page.id);
      } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        if (!editing()) return;
        event.preventDefault();
        openPageMenu(tab, page);
      }
    });
    tab.addEventListener('contextmenu', (event) => {
      if (!editing()) return;
      event.preventDefault();
      openPageMenu(tab, page);
    });
    wrap.append(tab);
    if (selected && editing()) {
      const more = h('button', { type: 'button', class: 'oc-sdk dc-wb-tab-more', 'aria-label': `Page options: ${label}`, title: 'Page options', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon('more', 14));
      more.addEventListener('click', () => openPageMenu(more, page));
      wrap.append(more);
    }
    return wrap;
  };

  const render = (): void => {
    // Renamed or removed by someone else: their board stands and the typing is let go.
    let closed: string | null = null;
    if (open !== null && state.pages.find((page) => page.id === open?.id)?.title !== open.title) {
      if (open.wrap.contains(document.activeElement)) closed = open.id;
      open.drop();
    }
    const nodes = state.pages.map(tabFor);
    if (editing()) {
      const full = !canAddPage(state.pages);
      const add = h('button', { type: 'button', class: 'oc-sdk dc-wb-tab-add', 'aria-label': 'Add page', title: full ? PAGES_FULL_SENTENCE : 'Add page', 'aria-disabled': full ? 'true' : null }, icon('plus', 14));
      add.addEventListener('click', () => {
        if (full) status.textContent = PAGES_FULL_SENTENCE;
        else actions.addPage();
      });
      nodes.push(add);
    }
    replaceKeeping(tablist, nodes, open?.wrap ?? null);
    el.dataset.single = String(state.pages.length <= 1 && !editing());
    if (closed !== null) (tablist.querySelector<HTMLElement>(`[data-page="${CSS.escape(closed)}"] .dc-wb-tab`) ?? tablist.querySelector<HTMLElement>('[data-selected="true"] .dc-wb-tab'))?.focus({ preventScroll: true });
    reveal();
  };

  /** Keep the selected tab in sight without scrolling anything but the strip, clear of the edge fades. */
  const reveal = (): void => {
    const current = tablist.querySelector<HTMLElement>('[data-selected="true"]');
    if (current && tablist.clientWidth > 0) {
      // Measured against the scroller itself: `offsetLeft` counts from whatever is positioned around it.
      const left = current.getBoundingClientRect().left - tablist.getBoundingClientRect().left + tablist.scrollLeft;
      const right = left + current.offsetWidth;
      if (current.offsetWidth + EDGE_FADE_PX * 2 > tablist.clientWidth) {
        // Too narrow to clear both fades (a rail with the Pages button and the history group beside the strip): the open tab
        // is kept whole in view, and a fade may lie over its edge.
        if (left < tablist.scrollLeft) tablist.scrollLeft = left;
        else if (right > tablist.scrollLeft + tablist.clientWidth) tablist.scrollLeft = right - tablist.clientWidth;
      }
      // Clear of the edge fades too (unless it is the first or the last thing in the strip, where no fade is drawn).
      else if (left - EDGE_FADE_PX < tablist.scrollLeft) tablist.scrollLeft = Math.max(0, left - EDGE_FADE_PX);
      else if (right + EDGE_FADE_PX > tablist.scrollLeft + tablist.clientWidth) tablist.scrollLeft = right + EDGE_FADE_PX - tablist.clientWidth;
    }
    markEdges();
  };

  /** A tab cut by an edge fades out there, so the strip reads as one that scrolls (not as a clipped label). */
  const markEdges = watchScrollEdges(tablist, 'x');
  // Beside the strip, the Pages button and the history group change width (a breadcrumb, a page added): the open tab is
  // kept in sight when the strip's own width changes, not only when its tabs are drawn.
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => reveal()) : null;
  sizes?.observe(tablist);

  tablist.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement) return;
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('button.dc-wb-tab')];
    const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    let next = -1;
    if (event.key === 'ArrowRight') next = Math.min(tabs.length - 1, at + 1);
    else if (event.key === 'ArrowLeft') next = Math.max(0, at - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else if (event.key === 'Enter' || event.key === ' ') {
      const id = state.pages[at]?.id;
      if (id && id !== state.pageId) {
        event.preventDefault();
        actions.selectPage(id);
      }
      return;
    }
    if (next < 0) return;
    event.preventDefault();
    tabs.forEach((tab, i) => (tab.tabIndex = i === next ? 0 : -1));
    tabs[next]?.focus();
  });

  render();

  return {
    el,
    update: (next) => {
      const before = signature(state);
      state = next;
      // A change of width marks the fades from the strip's own size watch; reading the scroll size here, on every camera
      // change, would force a layout.
      if (signature(next) !== before) render();
    },
    typedName: () => typedName(),
    dispose: () => {
      sizes?.disconnect();
      closeMenu?.();
    },
  };
};

const signature = (state: ChromeState): string => JSON.stringify([state.pages, state.pageId, effectiveMode(state)]);
