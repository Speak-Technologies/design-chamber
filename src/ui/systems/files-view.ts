// The Files view of a design system, in the Assets section of the page (Phase 4 S2, contract
// `documentation/specs/phase-4-s-f-ui-contract.md`). Every file under `assets/` and `sources/` in one list: its name, kind,
// size, what in the system uses it and which designs carry it (on tap). Pick one or many and Move to trash: a used file asks
// first with the service's own sentence and names the designs, a changed file keeps the picks and offers a fresh read, and the
// move keeps an Undo for 30 minutes (then says, plainly, that it is gone). A repo's system is listed and never trashed here.
//
// Names are agent written text: `textContent` only, through `fileName` (display controls out, capped), `dir="auto"` so a right
// to left name sits right. A thousand files paint only where they are seen (`content-visibility`), and picking a file changes
// that row and the bar, never the whole list. Keyboard: one Tab stop for the list, arrows move between rows, Space picks,
// Delete moves the picks (or the row) to the trash, Alt+Enter asks about the row, Shift+F10 opens its menu.

import { mountSearchField, mountSelect, type SelectHandle } from '@openchamber/sdk/ui';

import type { SystemEditRequest, SystemEditResponse, SystemFileRow, SystemFilesView } from '../../shared/api.ts';
import { SYSTEM_FILES_CUT_SENTENCE } from '../../shared/system-files.ts';
import { debounce, h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, iconBtn, openMenu, type MenuEntry } from '../components/kit.ts';
import { ASK_ABOUT_LABEL } from '../model/ask-about-model.ts';
import { fileSize } from '../model/format.ts';
import { UNDO_LASTS } from '../model/review-updates-model.ts';
import {
  FILES_EMPTY,
  FILES_EMPTY_LOCKED,
  FILES_FAILED,
  FILES_LOADING,
  FILES_NONE_MATCH,
  FILES_NOT_MOVABLE,
  FILES_NOT_MOVABLE_SHORT,
  FILES_STALE_ACTION,
  FILES_UNDO_FAILED,
  FILES_UNDO_GONE,
  FILE_SORTS,
  KIND_ICON,
  KIND_WORD,
  NO_FILTER,
  SEARCH_MAX,
  SELECT_CAPPED,
  SYSTEM_FILES_TRASH_MAX,
  canPickMore,
  cleanFileSentence,
  countLimitNote,
  designsAmong,
  fileFolder,
  fileName,
  isFiltered,
  keepPicked,
  kindChoices,
  pickState,
  pickable,
  pickedNames,
  pickedText,
  recentMoveLine,
  rowLabel,
  selectAllShown,
  shownText,
  toggled,
  totalsPercent,
  totalsText,
  trashBody,
  trashButtonLabel,
  trashFailure,
  undoOpen,
  undoRemaining,
  usedAmong,
  usedByList,
  usedByText,
  usesLine,
  visibleFiles,
  withoutFiles,
  type FileFilter,
  type FileSort,
  type KindChoice,
  type RecentMove,
} from '../model/system-files-model.ts';

export type TrashAnswer = { ok: true; answer: SystemEditResponse } | { ok: false; code: string; message: string };

/** What the page lends the view. */
export type FilesHost = {
  /** Send the move. The page reloads the system when it went through. */
  trash: (body: Extract<SystemEditRequest, { op: 'files-trash' }>) => Promise<TrashAnswer>;
  /** Undo one edit; null when it went through, else the sentence (and whether the window is over). */
  undo: (editId: string) => Promise<{ sentence: string; gone: boolean } | null>;
  /** Read the list again (a move, an undo, a stale refusal, Try again). */
  reload: () => void;
  /** Put "About mark.svg in Acme:" in the ask bar. */
  ask: (subject: string) => void;
  /** The move went through: the page's notice (with an Undo that calls `undoLast`). */
  moved: (answer: SystemEditResponse) => void;
};

export type FilesInput = {
  state: 'idle' | 'loading' | 'ready' | 'error';
  view: SystemFilesView | null;
  /** The sentence for `error`. */
  failure: string;
  /** Why files can't be moved right now (an old version on show, unsaved values), or null. A repo's system says its own through `view.readOnly`. */
  locked: string | null;
  /** The line a read only (repo) system shows. */
  readOnlyLine: string | null;
  locale: string;
};

export type FilesView = {
  el: HTMLElement;
  update: (input: FilesInput) => void;
  /** Undo the last move (from the page's notice). */
  undoLast: () => void;
  dispose: () => void;
};

const EMPTY_INPUT: FilesInput = { state: 'idle', view: null, failure: '', locked: null, readOnlyLine: null, locale: 'en' };
const SKELETON_ROWS = 4;
/** Screen px left between the sticky bar and what was scrolled out from under it. */
const BAR_GAP = 4;

export const mountFilesView = (host: FilesHost): FilesView => {
  let input: FilesInput = EMPTY_INPUT;
  let filter: FileFilter = NO_FILTER;
  let sort: FileSort = 'name';
  let picked = new Set<string>();
  let expanded = new Set<string>();
  let busy = false;
  let question: { sentence: string; paths: string[] } | null = null;
  let notice: { sentence: string; stale: boolean } | null = null;
  let recent: RecentMove | null = null;
  let recentProblem: string | null = null;
  let undoing = false;
  let activePath: string | null = null;
  let shown: SystemFileRow[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const rowEls = new Map<string, HTMLElement>();
  const byPath = new Map<string, SystemFileRow>();

  const live = h('p', { class: 'dc-fv-live', role: 'status', 'aria-live': 'polite' });
  const head = h('div', { class: 'dc-fv-head' });
  const strip = h('div', { class: 'dc-fv-recent', hidden: true });
  const lockLine = h('p', { class: 'dc-fv-lock dc-muted', hidden: true, 'data-testid': 'files-locked' });
  const alertBox = h('div', { class: 'dc-fv-alert', role: 'alert', hidden: true });

  // The toolbar is built once, so typing in the search box never loses its place.
  const searchHost = h('div', { class: 'dc-fv-search dc-search' });
  const search = mountSearchField(searchHost, {
    value: '',
    placeholder: 'Search files',
    label: 'Search files',
    onChange: (value: string) => {
      search.update({ value });
      applySearch(value.slice(0, SEARCH_MAX));
    },
  });
  searchHost.querySelector('input')?.setAttribute('data-focus-key', 'fv:search');
  const kindHost = h('div', { class: 'dc-inline-select dc-fv-select' });
  const kindSelect: SelectHandle = mountSelect(kindHost, {
    label: 'Kind',
    value: 'all',
    options: [{ id: 'all', label: 'All kinds' }],
    onChange: (id: string) => {
      filter = { ...filter, kind: kindChoices(input.view?.files ?? []).some((choice) => choice.id === id) ? (id as KindChoice) : 'all' };
      paintList();
      paintToolbar();
    },
  });
  const sortHost = h('div', { class: 'dc-inline-select dc-fv-select' });
  const sortSelect: SelectHandle = mountSelect(sortHost, {
    label: 'Sort',
    value: sort,
    options: FILE_SORTS.map(({ id, label }) => ({ id, label })),
    onChange: (id: string) => {
      sort = FILE_SORTS.find((entry) => entry.id === id)?.id ?? 'name';
      paintList();
    },
  });
  const unused = btn({
    label: 'Not used',
    variant: 'outline',
    size: 'xs',
    pressed: false,
    title: 'Show only files nothing in this system uses',
    onClick: () => {
      filter = { ...filter, unusedOnly: !filter.unusedOnly };
      paintList();
      paintToolbar();
    },
  });
  unused.el.classList.add('dc-fv-unused');
  const clearFilters = btn({
    label: 'Clear filters',
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      filter = NO_FILTER;
      search.update({ value: '' });
      paintList();
      paintToolbar();
    },
  });
  const shownCount = h('span', { class: 'dc-fv-shown dc-muted', 'aria-live': 'polite' });
  const toolbar = h('div', { class: 'dc-fv-toolbar', role: 'group', 'aria-label': 'Find files' }, searchHost, h('div', { class: 'dc-fv-filters' }, kindHost, sortHost, unused.el), h('div', { class: 'dc-fv-filterfoot' }, shownCount, clearFilters.el));

  // The bar over the list: select all, how many are picked, Move to trash.
  const every = h('input', { type: 'checkbox', class: 'dc-fv-check', id: nextId('dc-fv-all'), 'aria-label': 'Pick every file shown', 'data-focus-key': 'fv:all' });
  const pickedLine = h('span', { class: 'dc-fv-picked' });
  const trashButton = btn({ label: 'Move to trash', variant: 'outline', size: 'xs', icon: 'trash', onClick: () => void startTrash([...picked], false) });
  trashButton.el.dataset.focusKey = 'fv:trash';
  trashButton.el.classList.add('dc-fv-trash');
  const clearPicks = btn({ label: 'Clear', variant: 'ghost', size: 'xs', onClick: () => setPicked(new Set()) });
  clearPicks.el.setAttribute('aria-label', 'Clear the picked files');
  clearPicks.el.classList.add('dc-fv-clear');
  const bar = h('div', { class: 'dc-fv-bar', role: 'group', 'aria-label': 'Move files to the trash', hidden: true }, h('label', { class: 'dc-fv-allbox' }, every, h('span', { class: 'dc-fv-sr' }, 'Pick every file shown')), pickedLine, h('span', { class: 'dc-spacer' }), clearPicks.el, trashButton.el);

  const askBox = h('div', { class: 'dc-fv-ask', role: 'group', 'aria-label': 'Remove used files?', hidden: true });
  const list = h('ul', { class: 'dc-fv-list', role: 'list', 'aria-label': 'Files' });
  // A focus key lets the page hand the keyboard back after it draws its panel again.
  const message = h('div', { class: 'dc-fv-message', hidden: true, 'data-focus-key': 'fv:message', tabindex: '-1' });
  const ready = h('div', { class: 'dc-fv-ready' }, toolbar, bar, askBox, alertBox, list);
  const el = h('div', { class: 'dc-fv', 'data-state': 'idle' }, live, head, strip, lockLine, message, ready);

  const say = (text: string): void => void (live.textContent = text);
  const readOnly = (): boolean => input.view?.readOnly === true || input.locked !== null;
  const moveReason = (row: SystemFileRow): string | null => {
    if (input.view?.readOnly === true) return input.readOnlyLine ?? 'This design system is read only here.';
    if (input.locked !== null) return input.locked;
    return row.movable ? null : FILES_NOT_MOVABLE;
  };

  // ------------------------------------------------------------ picking
  /** While anything is picked the bar sticks to the top of the panel's scroll box and covers what is there: scroll `node` out from under it. */
  const clearOfBar = (node: HTMLElement): void => {
    if (bar.hidden) return;
    const under = bar.getBoundingClientRect().bottom - node.getBoundingClientRect().top;
    const scroller = el.closest<HTMLElement>('.dc-syspg-scroll');
    if (under > 0 && scroller !== null) scroller.scrollTop -= under + BAR_GAP;
  };
  /** A message above the list may be hundreds of rows away from the press that caused it: bring it on screen. */
  const reveal = (node: HTMLElement): void => {
    node.scrollIntoView({ block: 'nearest' });
    clearOfBar(node);
  };
  const setPicked = (next: Set<string>): void => {
    picked = next;
    for (const [path, row] of rowEls) setRowPicked(row, picked.has(path));
    paintBar();
  };
  const setRowPicked = (row: HTMLElement, on: boolean): void => {
    row.dataset.picked = on ? 'true' : 'false';
    const box = row.querySelector<HTMLInputElement>('.dc-fv-check');
    if (box !== null) box.checked = on;
  };
  const pick = (path: string, on: boolean): void => {
    if (on === picked.has(path)) return;
    if (on && !canPickMore(picked)) {
      notice = { sentence: SELECT_CAPPED, stale: false };
      paintAlert();
      const box = rowEls.get(path)?.querySelector<HTMLInputElement>('.dc-fv-check');
      if (box !== null && box !== undefined) box.checked = false;
      return;
    }
    notice = null;
    paintAlert();
    const next = toggled(picked, path);
    picked = next;
    const row = rowEls.get(path);
    if (row !== undefined) setRowPicked(row, on);
    paintBar();
    // The first tick is what makes the bar stick, right over the row just ticked.
    if (on && row !== undefined) clearOfBar(row);
  };
  every.addEventListener('change', () => {
    // A partly ticked box clears. That is also where a second press at the first tick's spot lands, so it must not pick everything.
    if (every.checked && pickState(shown, picked, readOnly()) !== 'some') {
      const result = selectAllShown(shown, picked, readOnly());
      notice = result.capped ? { sentence: SELECT_CAPPED, stale: false } : null;
      setPicked(result.selected);
      paintAlert();
    } else {
      const next = new Set(picked);
      for (const row of shown) next.delete(row.path);
      notice = null;
      setPicked(next);
      paintAlert();
    }
  });

  // ------------------------------------------------------------ the move
  const startTrash = async (paths: string[], confirmUsed: boolean): Promise<void> => {
    if (busy || input.view === null || readOnly()) return;
    const rows = input.view.files.filter((row) => paths.includes(row.path) && pickable(row, false));
    if (rows.length === 0) return;
    if (rows.length > SYSTEM_FILES_TRASH_MAX) {
      notice = { sentence: SELECT_CAPPED, stale: false };
      paintAlert();
      return;
    }
    busy = true;
    notice = null;
    recentProblem = null;
    if (!confirmUsed) question = null;
    paintBusy();
    const answer = await host.trash(trashBody(rows, new Set(rows.map((row) => row.path)), confirmUsed));
    busy = false;
    if (disposed) return;
    if (answer.ok) {
      question = null;
      const gone = new Set(rows.map((row) => row.path));
      picked = new Set([...picked].filter((path) => !gone.has(path)));
      // The rows leave the list now; the fresh read that follows confirms it.
      const before = shown.map((row) => row.path);
      if (input.view !== null) input = { ...input, view: withoutFiles(input.view, gone) };
      const label = cleanFileSentence(answer.answer.edit.label, paths);
      recent = { editId: answer.answer.edit.id, label, detail: answer.answer.edit.detail ?? '', at: Date.now() };
      say(`${label}.`);
      host.moved({ ...answer.answer, edit: { ...answer.answer.edit, label } });
      host.reload();
      paintAll();
      settleFocus(before, gone);
      return;
    }
    const failure = trashFailure(answer.code, answer.message);
    const sentence = cleanFileSentence(failure.sentence, paths);
    if (failure.kind === 'ask' && !confirmUsed) {
      question = { sentence, paths: rows.map((row) => row.path) };
      paintAll();
      askBox.querySelector<HTMLElement>('[data-focus-key="fv:cancel"]')?.focus();
      reveal(askBox);
      return;
    }
    question = null;
    notice = { sentence, stale: failure.kind === 'stale' };
    paintAll();
    reveal(alertBox);
  };

  /**
   * After rows leave the list the keyboard must not fall to the page: the row that now sits where the first one was, else
   * the one before it, else the search box (or the empty state when there is no list at all).
   */
  const settleFocus = (before: readonly string[], gone: ReadonlySet<string>): void => {
    const now = document.activeElement;
    if (now instanceof HTMLElement && now !== document.body && el.contains(now) && now.closest('[hidden]') === null && !(now instanceof HTMLButtonElement && now.disabled)) return;
    const first = before.findIndex((path) => gone.has(path));
    const live = (path: string): boolean => !gone.has(path) && rowEls.has(path);
    const target = before.slice(first + 1).find(live) ?? before.slice(0, Math.max(0, first)).reverse().find(live);
    if (target !== undefined) {
      setActive(target);
      const li = rowEls.get(target);
      li?.scrollIntoView({ block: 'nearest' });
      // A protected file has no tick: its first control that works takes the keyboard.
      (li?.querySelector<HTMLElement>('[data-ctl="pick"]:not(:disabled)') ?? li?.querySelector<HTMLElement>('.dc-fv-ctl:not(:disabled), .dc-iconbtn:not(:disabled)'))?.focus();
      return;
    }
    const field = searchHost.querySelector<HTMLElement>('input');
    if (field !== null && !ready.hidden) field.focus();
    else {
      message.tabIndex = -1;
      message.focus();
    }
  };

  /** Undo from the strip was pressed with the keyboard: once the files are drawn again, the search box takes it. */
  let focusRestored = false;

  const undoLast = (): void => {
    const move = recent;
    if (move === null || undoing) return;
    if (!undoOpen(move, Date.now())) {
      recentProblem = FILES_UNDO_GONE;
      say(FILES_UNDO_GONE);
      paintStrip();
      return;
    }
    undoing = true;
    recentProblem = null;
    // Taken before the strip draws again: the button the keyboard is on is replaced by its loading look.
    const hadFocus = document.activeElement instanceof HTMLElement && strip.contains(document.activeElement);
    paintStrip();
    void host.undo(move.editId).then((failure) => {
      undoing = false;
      if (disposed) return;
      if (failure === null) {
        recent = null;
        say('Undone. The files are back.');
        // The strip goes with its Undo button: the keyboard waits on the message and lands in the list once the rows are back.
        focusRestored = hadFocus;
        host.reload();
      } else {
        recentProblem = failure.gone ? FILES_UNDO_GONE : `${FILES_UNDO_FAILED} ${failure.sentence}`;
        if (failure.gone) {
          recent = { ...move, at: Date.now() - 31 * 60 * 1000 };
          say(FILES_UNDO_GONE);
        }
      }
      paintStrip();
    });
  };

  // ------------------------------------------------------------ rows
  const rowMenu = (row: SystemFileRow): MenuEntry[] => {
    const reason = moveReason(row);
    return [{ id: 'ask', label: ASK_ABOUT_LABEL }, { separator: true }, reason === null ? { id: 'trash', label: 'Move to trash' } : { id: 'trash', label: 'Move to trash', disabled: true, reason }];
  };
  const openRowMenu = (row: SystemFileRow, anchor: HTMLElement): void => {
    if (busy) return;
    openMenu(anchor, rowMenu(row), (choice) => {
      if (choice === 'ask') host.ask(fileName(row.path));
      else if (choice === 'trash') void startTrash([row.path], false);
    });
  };

  const rowEl = (row: SystemFileRow): HTMLElement => {
    const name = fileName(row.path);
    const folder = fileFolder(row.path);
    const active = row.path === activePath;
    const canPick = pickable(row, readOnly());
    const li = h('li', { class: 'dc-fv-row', 'data-path-kind': row.kind, 'data-picked': picked.has(row.path) ? 'true' : 'false', 'data-movable': row.movable ? 'true' : 'false', 'data-ask-about': name });
    const box = h('input', { type: 'checkbox', class: 'dc-fv-check dc-fv-ctl', 'data-ctl': 'pick', 'data-focus-key': `fv:pick:${row.path}`, 'aria-label': `Pick ${rowLabel(row, input.locale)}`, tabindex: active ? '0' : '-1' });
    box.checked = picked.has(row.path);
    if (!canPick) {
      box.disabled = true;
      box.setAttribute('aria-label', rowLabel(row, input.locale));
    }
    const meta = [KIND_WORD[row.kind], fileSize(row.bytes, input.locale), folder].filter((part) => part !== '').join(' · ');
    const uses = h('span', { class: `dc-fv-uses ${row.uses.length === 0 ? 'dc-muted' : ''}` }, usesLine(row));
    const usedBy = usedByText(row);
    const isOpen = expanded.has(row.path);
    const usedByButton =
      usedBy === null
        ? null
        : h('button', { type: 'button', class: 'dc-fv-usedby dc-fv-ctl', 'data-ctl': 'used', 'data-focus-key': `fv:used:${row.path}`, 'aria-expanded': String(isOpen), tabindex: active ? '0' : '-1', 'aria-label': `${usedBy}. ${isOpen ? 'Hide' : 'Show'} which` }, usedBy);
    usedByButton?.addEventListener('click', () => {
      if (expanded.has(row.path)) expanded.delete(row.path);
      else expanded.add(row.path);
      replaceRow(row.path, 'fv:used:');
    });
    const main = h('div', { class: 'dc-fv-main' }, h('span', { class: 'dc-fv-name', dir: 'auto', title: shownText(row.path, 200) }, name), h('span', { class: 'dc-fv-meta dc-muted', dir: 'auto' }, meta), h('div', { class: 'dc-fv-line' }, uses, usedByButton));
    if (isOpen && usedBy !== null) {
      const { titles, more } = usedByList(row);
      main.append(h('ul', { class: 'dc-fv-designs', 'aria-label': `Designs that use ${name}` }, ...titles.map((title) => h('li', { dir: 'auto' }, title)), more > 0 ? h('li', { class: 'dc-muted' }, `and ${more} more`) : null));
    }
    if (!row.movable && input.view?.readOnly !== true && input.locked === null) main.append(h('span', { class: 'dc-fv-protected dc-muted', title: FILES_NOT_MOVABLE }, icon('lock', 12), FILES_NOT_MOVABLE_SHORT));
    const more = iconBtn({ icon: 'more', label: `Actions for ${name}`, size: 'sm', onClick: () => openRowMenu(row, more) });
    more.classList.add('dc-fv-ctl');
    more.dataset.ctl = 'more';
    more.dataset.focusKey = `fv:more:${row.path}`;
    more.tabIndex = active ? 0 : -1;
    box.addEventListener('change', () => pick(row.path, box.checked));
    li.append(canPick ? h('label', { class: 'dc-fv-pickwrap' }, box) : h('span', { class: 'dc-fv-nobox', 'aria-hidden': 'true' }, icon('lock', 14)), h('span', { class: 'dc-fv-kind', 'aria-hidden': 'true' }, icon(KIND_ICON[row.kind], 16)), main, more);
    if (!canPick) {
      li.setAttribute('role', 'group');
      li.setAttribute('aria-label', rowLabel(row, input.locale));
    }
    return li;
  };

  /** One row drawn again (its design list opened or shut) without touching the rest; the control that was used keeps the keyboard. */
  const replaceRow = (path: string, focusPrefix: string): void => {
    const old = rowEls.get(path);
    const row = byPath.get(path);
    if (old === undefined || row === undefined) return;
    const next = rowEl(row);
    old.replaceWith(next);
    rowEls.set(path, next);
    next.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(`${focusPrefix}${path}`)}"]`)?.focus({ preventScroll: true });
  };

  const setActive = (path: string): void => {
    if (activePath === path) return;
    const old = activePath === null ? undefined : rowEls.get(activePath);
    if (old !== undefined) for (const control of old.querySelectorAll<HTMLElement>('.dc-fv-ctl')) control.tabIndex = -1;
    activePath = path;
    const next = rowEls.get(path);
    if (next !== undefined) for (const control of next.querySelectorAll<HTMLElement>('.dc-fv-ctl')) control.tabIndex = 0;
  };

  list.addEventListener('focusin', (event) => {
    const li = event.target instanceof Element ? event.target.closest<HTMLElement>('.dc-fv-row') : null;
    const path = li === null ? null : [...rowEls].find(([, node]) => node === li)?.[0];
    if (path !== undefined && path !== null) setActive(path);
  });

  const rowOf = (target: EventTarget | null): { li: HTMLElement; path: string } | null => {
    const li = target instanceof Element ? target.closest<HTMLElement>('.dc-fv-row') : null;
    if (li === null) return null;
    for (const [path, node] of rowEls) if (node === li) return { li, path };
    return null;
  };

  list.addEventListener('keydown', (event) => {
    const hit = rowOf(event.target);
    if (hit === null) return;
    const row = byPath.get(hit.path);
    if (row === undefined) return;
    const control = event.target instanceof HTMLElement ? (event.target.dataset.ctl ?? 'pick') : 'pick';
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const more = hit.li.querySelector<HTMLElement>('.dc-iconbtn');
      if (more !== null) openRowMenu(row, more);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      if (pickable(row, readOnly())) void startTrash(picked.size > 0 ? [...picked] : [row.path], false);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const at = shown.findIndex((one) => one.path === hit.path);
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? shown.length - 1 : Math.min(shown.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)));
      const target = shown[to];
      if (target === undefined || target.path === hit.path) return;
      event.preventDefault();
      const li = rowEls.get(target.path);
      if (li === undefined) return;
      setActive(target.path);
      li.scrollIntoView({ block: 'nearest' });
      (li.querySelector<HTMLElement>(`[data-ctl="${control}"]`) ?? li.querySelector<HTMLElement>('.dc-fv-ctl'))?.focus();
    }
  });

  // ------------------------------------------------------------ painting
  const applySearch = debounce((value: string): void => {
    filter = { ...filter, query: value };
    paintList();
    paintToolbar();
  }, 140);

  function paintHead(): void {
    const view = input.view;
    head.replaceChildren();
    if (view === null) return;
    const percent = totalsPercent(view.totals);
    const track = h('span', { class: 'dc-fv-track', role: 'img', 'aria-label': totalsText(view.totals, input.locale) }, h('span', { class: 'dc-fv-fill' }));
    track.style.setProperty('--dc-fraction', String(percent / 100));
    const limit = countLimitNote(view.totals);
    head.append(h('p', { class: 'dc-fv-totals', 'data-testid': 'files-totals' }, totalsText(view.totals, input.locale)), track);
    if (limit !== '') head.append(h('p', { class: 'dc-fv-limit dc-muted' }, limit));
    if (view.cut) head.append(h('p', { class: 'dc-fv-cut', role: 'status', 'data-testid': 'files-cut' }, icon('info', 14), SYSTEM_FILES_CUT_SENTENCE));
  }

  function paintToolbar(): void {
    const files = input.view?.files ?? [];
    const choices = kindChoices(files);
    if (!choices.some((choice) => choice.id === filter.kind)) filter = { ...filter, kind: 'all' };
    kindSelect.update({ options: choices.map(({ id, label }) => ({ id, label })), value: filter.kind });
    sortSelect.update({ value: sort });
    unused.set({ pressed: filter.unusedOnly });
    unused.el.dataset.on = filter.unusedOnly ? 'true' : 'false';
    const on = isFiltered(filter);
    clearFilters.el.hidden = !on;
    shownCount.textContent = on ? `Showing ${shown.length.toLocaleString('en-US')} of ${files.length.toLocaleString('en-US')} files` : '';
  }

  function paintBar(): void {
    const view = input.view;
    const none = view === null || view.files.length === 0 || readOnly();
    bar.hidden = none;
    if (none) return;
    const state = pickState(shown, picked, false);
    every.checked = state === 'all';
    every.indeterminate = state === 'some';
    every.disabled = busy || shown.every((row) => !pickable(row, false));
    pickedLine.textContent = pickedText(picked.size);
    trashButton.set({ label: picked.size > 0 ? trashButtonLabel(picked.size) : 'Move to trash', disabled: picked.size === 0 || busy, loading: busy && question === null });
    trashButton.el.title = picked.size === 0 ? 'Pick at least one file first.' : '';
    if (picked.size === 0) trashButton.el.removeAttribute('title');
    clearPicks.set({ disabled: picked.size === 0 || busy });
    bar.dataset.count = String(picked.size);
  }

  function paintAsk(): void {
    askBox.replaceChildren();
    askBox.hidden = question === null || input.view === null;
    if (question === null || input.view === null) return;
    const names = new Set(question.paths);
    const designs = designsAmong(input.view.files, names);
    const used = usedAmong(input.view.files, names);
    askBox.append(h('p', { class: 'dc-fv-ask-q', dir: 'auto' }, question.sentence));
    if (designs.titles.length > 0) {
      askBox.append(
        h('p', { class: 'dc-fv-ask-designs dc-muted', dir: 'auto' }, `Used by ${designs.titles.slice(0, 5).join(', ')}${designs.titles.length > 5 ? ` and ${designs.titles.length - 5 + designs.more} more` : designs.more > 0 ? ` and ${designs.more} more` : ''}.`),
      );
    } else if (used.length > 0) askBox.append(h('p', { class: 'dc-fv-ask-designs dc-muted' }, 'No design carries a copy of it.'));
    const go = btn({ label: 'Remove anyway', variant: 'default', size: 'xs', loading: busy, onClick: () => void startTrash(question?.paths ?? [], true) });
    go.el.dataset.focusKey = 'fv:confirm';
    const cancel = btn({
      label: 'Cancel',
      variant: 'ghost',
      size: 'xs',
      disabled: busy,
      onClick: () => {
        question = null;
        paintAsk();
        paintBar();
        trashButton.el.focus();
      },
    });
    cancel.el.dataset.focusKey = 'fv:cancel';
    askBox.append(h('div', { class: 'dc-fv-ask-actions' }, cancel.el, go.el));
  }

  function paintAlert(): void {
    alertBox.replaceChildren();
    alertBox.hidden = notice === null;
    if (notice === null) return;
    alertBox.append(h('p', { dir: 'auto' }, notice.sentence));
    if (notice.stale) {
      alertBox.append(
        btn({
          label: FILES_STALE_ACTION,
          variant: 'outline',
          size: 'xs',
          onClick: () => {
            notice = null;
            host.reload();
            paintAlert();
          },
        }).el,
      );
    }
    alertBox.append(
      btn({
        label: 'Dismiss',
        variant: 'ghost',
        size: 'xs',
        onClick: () => {
          notice = null;
          paintAlert();
        },
      }).el,
    );
  }

  function paintStrip(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    strip.replaceChildren();
    strip.hidden = recent === null;
    if (recent === null) return;
    const move = recent;
    const now = Date.now();
    const open = undoOpen(move, now);
    strip.dataset.open = open ? 'true' : 'false';
    const text = h('div', { class: 'dc-fv-recent-text' }, h('p', { class: 'dc-fv-recent-line' }, recentMoveLine(move, now)));
    if (open) text.append(h('p', { class: 'dc-fv-recent-note dc-muted' }, UNDO_LASTS));
    if (move.detail !== '' && open) text.append(h('p', { class: 'dc-fv-recent-notice', 'data-testid': 'files-version-notice' }, move.detail));
    if (recentProblem !== null && recentProblem !== FILES_UNDO_GONE) text.append(h('p', { class: 'dc-fv-recent-problem', role: 'alert' }, recentProblem));
    const actions = h('div', { class: 'dc-fv-recent-actions' });
    if (open) {
      const undo = btn({ label: 'Undo', variant: 'outline', size: 'xs', icon: 'undo', loading: undoing, onClick: () => undoLast() });
      undo.el.dataset.focusKey = 'fv:undo';
      actions.append(undo.el);
    }
    actions.append(
      btn({
        label: 'Dismiss',
        variant: 'ghost',
        size: 'xs',
        onClick: () => {
          recent = null;
          recentProblem = null;
          paintStrip();
        },
      }).el,
    );
    strip.append(h('span', { class: 'dc-fv-recent-icon', 'aria-hidden': 'true' }, icon('trash', 16)), text, actions);
    if (open) timer = setTimeout(() => !disposed && paintStrip(), Math.max(1000, undoRemaining(move, now) + 50));
  }

  /** The controls while a move is on its way: nothing can be picked, asked or moved twice. */
  function paintBusy(): void {
    el.setAttribute('aria-busy', busy ? 'true' : 'false');
    paintBar();
    paintAsk();
    for (const [path, row] of rowEls) {
      const box = row.querySelector<HTMLInputElement>('.dc-fv-check');
      const one = byPath.get(path);
      if (box !== null && one !== undefined) box.disabled = busy || !pickable(one, readOnly());
    }
  }

  function paintList(): void {
    const view = input.view;
    const scroller = el.closest<HTMLElement>('.dc-syspg-scroll');
    const scrollTop = scroller?.scrollTop ?? 0;
    const hadFocus = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? (document.activeElement.dataset.focusKey ?? null) : null;
    rowEls.clear();
    byPath.clear();
    shown = view === null ? [] : visibleFiles(view.files, filter, sort);
    for (const row of view?.files ?? []) byPath.set(row.path, row);
    if (activePath === null || !shown.some((row) => row.path === activePath)) activePath = shown[0]?.path ?? null;
    const frag = document.createDocumentFragment();
    for (const row of shown) {
      const node = rowEl(row);
      rowEls.set(row.path, node);
      frag.append(node);
    }
    list.replaceChildren(frag);
    message.hidden = true;
    if (view !== null && view.files.length > 0 && shown.length === 0) {
      message.hidden = false;
      message.replaceChildren(h('p', { class: 'dc-fv-none dc-muted' }, FILES_NONE_MATCH));
    }
    list.dataset.count = String(shown.length);
    if (scroller !== null) scroller.scrollTop = scrollTop;
    if (hadFocus !== null) list.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(hadFocus)}"]`)?.focus({ preventScroll: true });
    paintBar();
    paintToolbar();
  }

  function paintAll(): void {
    paintHead();
    paintStrip();
    paintAsk();
    paintAlert();
    paintList();
  }

  const showMessage = (...nodes: Array<HTMLElement | null>): void => {
    message.hidden = false;
    message.replaceChildren(...nodes.filter((node): node is HTMLElement => node !== null));
  };

  /** The list went (every file moved, a failed read): what had the keyboard in it moves to the message, never to the page. */
  function paint(): void {
    // The message counts too: it is hidden and shown again on each draw, which drops the keyboard from it.
    const hadFocus = document.activeElement instanceof HTMLElement && (ready.contains(document.activeElement) || document.activeElement === message);
    paintState();
    if (hadFocus && ready.hidden && !message.hidden) {
      message.tabIndex = -1;
      message.focus();
    }
  }

  function paintState(): void {
    if (disposed) return;
    const view = input.view;
    const stateName = input.state === 'ready' && view !== null ? (view.files.length === 0 ? 'empty' : 'ready') : input.state;
    el.dataset.state = stateName;
    const locked = input.view?.readOnly === true ? (input.readOnlyLine ?? 'This design system is read only here.') : input.locked;
    lockLine.hidden = locked === null || stateName === 'loading' || stateName === 'error';
    lockLine.replaceChildren(...(locked === null ? [] : [icon('lock', 12), document.createTextNode(locked)]));
    ready.hidden = stateName !== 'ready';
    head.hidden = view === null || stateName === 'loading' || stateName === 'error';
    strip.hidden = recent === null;
    if (stateName === 'loading' || stateName === 'idle') {
      showMessage(
        h('div', { class: 'dc-fv-loading', 'aria-busy': 'true' }, h('p', { class: 'dc-sr-only dc-fv-sr' }, FILES_LOADING), ...Array.from({ length: SKELETON_ROWS }, () => h('div', { class: 'dc-fv-skel' }, h('span', { class: 'dc-skel dc-fv-skel-icon' }), h('span', { class: 'dc-fv-skel-lines' }, h('span', { class: 'dc-skel dc-skel-line' }), h('span', { class: 'dc-skel dc-skel-line dc-skel-short' }))))),
      );
      paintStrip();
      return;
    }
    if (stateName === 'error') {
      showMessage(
        h('p', { class: 'dc-fv-problem', role: 'alert' }, input.failure === '' ? FILES_FAILED : input.failure.startsWith('The files') ? input.failure : `${FILES_FAILED} ${input.failure}`),
        btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => host.reload() }).el,
      );
      paintStrip();
      return;
    }
    message.hidden = true;
    if (stateName === 'empty') {
      showMessage(h('div', { class: 'dc-fv-emptystate' }, icon('folder', 24), h('p', { class: 'dc-fv-emptytext' }, locked === null ? FILES_EMPTY : FILES_EMPTY_LOCKED)));
      paintHead();
      paintStrip();
      return;
    }
    paintAll();
  }

  el.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && question !== null && !busy) {
      event.preventDefault();
      event.stopPropagation();
      question = null;
      paintAsk();
      paintBar();
      trashButton.el.focus();
    }
  });

  return {
    el,
    update: (next) => {
      input = next;
      // The picks follow the files: what is gone, or can't be moved now, drops out; what stays (a stale refusal) is kept.
      if (next.view !== null) picked = keepPicked(picked, next.view.files, next.view.readOnly || next.locked !== null);
      if (next.view !== null && question !== null) {
        const live = new Set(next.view.files.map((row) => row.path));
        if (!question.paths.every((path) => live.has(path))) question = null;
      }
      paint();
      if (focusRestored) {
        const now = document.activeElement;
        if (!ready.hidden && (now === document.body || now === message || now === null)) searchHost.querySelector<HTMLElement>('input')?.focus();
        if (!ready.hidden || now !== document.body) focusRestored = false;
      }
    },
    undoLast,
    dispose: () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      search.dispose();
      kindSelect.dispose();
      sortSelect.dispose();
      el.remove();
    },
  };
};
