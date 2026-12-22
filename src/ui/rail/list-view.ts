// R1, the rail's designs list: header (Design systems, Settings, New ▾ with every type), search with the
// Filters button on the same line, rows (thumbnails with badges and the type mark before the title, a system chip and a row menu, or
// one line per item in the Titles view; design systems are rows too, with the page's actions, except on a phone), a pinned "Design systems" entry under the list (and the
// header icon) that opens the systems list, an empty state that names every active filter, a notice when an
// earlier folder still holds designs, and the offer to import loose HTML files saved straight into the designs
// folder; both of those notices take one line. The Filters button opens a compact area under the search (hidden
// until asked for, two controls to a row where there is room) with Show (the scope), Type (Phase 4 V1: it
// replaces the kind tabs), the System filter, Sort (with Opened) and the View (Titles or List); a dot on the
// button says the list is narrowed while it is closed, and a chip under the search names what narrows it, with a
// × that clears it. Those are remembered (host.storage `list-scope:panel`, `list-type:panel`,
// `list-system:panel`, `list-sort:panel`, `rail-view:panel`); search lives for the session.
// At 320 px the title keeps its 120 px budget and the selects truncate their values, never the title.
// A **This chat** group leads the list when the chat the rail is open in has linked designs (native-extras §4.2):
// a click on that chat's sidebar mark lands here, so the designs it marks come first. Up to three rows, then
// "Show all" narrows the list to the chat (a "This chat" chip clears it; not remembered, and dropped when the chat changes).

import { mountBanner, mountSearchField, mountSelect } from '@openchamber/sdk/ui';

import type { DesignSummary, SystemSummary } from '../../shared/types.ts';
import { sameDirectory } from '../../shared/path-compare.ts';
import { folderName } from '../model/format.ts';
import { type ActionContext } from '../components/actions.ts';
import { mountDesignRow, type DesignRowView } from '../components/design-row.ts';
import { currentDevice } from '../components/device.ts';
import { loadOpened, openedTimes, subscribeOpened } from '../components/opened-store.ts';
import { mountArtifactItem, mountUnknownItem } from '../components/unknown-card.ts';
import { BLANK_WHITEBOARD, newEntries, newMenuEntries, type NewId } from '../model/new-model.ts';
import { createScope, h } from '../components/dom.ts';
import { deleteFolder, mountUndoNotice, openNewFolder, openRenameFolder, type DesignMenuView, type FolderRef } from '../components/folder-actions.ts';
import { folders as foldersStore, type FoldersState } from '../components/folders-store.ts';
import { icon } from '../components/icons.ts';
import { attachMenu, btn, iconBtn, nameSelect } from '../components/kit.ts';
import { mountLibraryEmpty } from '../components/library-empty.ts';
import { mountLooseBanner } from '../components/loose-banner.ts';
import { noticeLine } from '../components/notice-line.ts';
import { systems as systemsStore } from '../components/systems-store.ts';
import { type ThumbHandle } from '../components/thumb.ts';
import { guestHost, host, store } from '../guest.ts';
import { dismissedTip, shouldShowTip, TIP_KEY } from '../model/findability-model.ts';
import {
  ALL_SCOPE,
  ALL_SYSTEMS,
  DEFAULT_RAIL_VIEW,
  DEFAULT_SORT,
  LIST_SORTS,
  RAIL_FILTER_DEFAULTS,
  RAIL_VIEWS,
  emptyStateOf,
  libraryItems,
  railListSurface,
  heldItems,
  projectGroups,
  railFilterState,
  railSystemStorageKey,
  railViewFromStored,
  railViewStorageKey,
  resolveScope,
  resolveSystemFilter,
  scopeCounts,
  scopeFromId,
  scopeLabel,
  scopeOptions,
  scopeStorageKey,
  scopeToId,
  showSystemOptions,
  systemSelectOptions,
  systemsForFilter,
  sortFromStored,
  sortStorageKey,
  tabStorageKey,
  typeFromStored,
  typeLabel,
  typeOptions,
  typeStorageKey,
  systemFilterFromId,
  systemFilterToId,
  systemsEntryLabel,
  type ListScope,
  type ListSort,
  type ListTab,
  type LibraryItem,
  type ManualProjects,
  type ProjectGroup,
  type ProjectInfo,
  type RailScope,
  type RailView,
  type SystemFilter,
  chatChip,
  chatDesigns,
  thisChatGroup,
  THIS_CHAT_TITLE,
} from '../model/list-model.ts';
import { designCountLabel } from '../model/settings-model.ts';
import { swatchLookup } from '../model/systems-model.ts';
import { openNewSystemSheet } from '../systems/new-system-sheet.ts';
import { mountRailSystemRow, mountSystemTitleRow } from '../systems/system-row.ts';
import { toast } from '../components/actions.ts';
import { foldBlock } from '../components/motion.ts';

export type ListViewOptions = {
  actions: ActionContext;
  /** Start a new item of a type, a blank whiteboard, or Something else (`any`). */
  onNew: (type: NewId) => void;
  onSettings: () => void;
  /** Opens the design systems list (Phase 2.5): from the header icon and from the entry under the list. */
  onSystems: () => void;
  onOpen: (slug: string) => void;
  /** The first-run tip, in this device's words (`openHelp`); null shows none (the phone page is already full screen). */
  firstRunTip: { title: string; body: string } | null;
};

export type ListViewHandle = {
  el: HTMLElement;
  focusRow: (slug: string) => void;
  focusSystems: () => void;
  /** Back from a system opened out of the list: focus the chip that opened it, else the entry that opened the systems list. */
  focusSystemEntry: (id: string) => void;
  /** Show the list filtered to one system: scope All, All types, no search (a used-by link or a chip lands here). */
  filterBySystem: (id: string) => void;
  dispose: () => void;
};

const SKELETON_ROWS = 4;
/** The Show select's last entry: an action, not a scope. Picking it opens the New folder dialog and the select goes back to the current scope. */
const NEW_FOLDER_ID = '__new-folder';

const LOAD_FAILED_BODY = 'The local service didn’t answer. Allow it in Settings, then Extensions, and try again. Your folders and filters are kept.';
const REFRESH_FAILED_BODY = 'You’re seeing the designs from a minute ago. New ones will appear when the refresh works.';

export const mountListView = (options: ListViewOptions): ListViewHandle => {
  const scope = createScope();
  let query = '';
  let tab: ListTab = 'all';
  /** Set by the user (or a reset): the remembered Type no longer applies when it arrives. */
  let typeTouched = false;
  let sort: ListSort = DEFAULT_SORT;
  let systemFilter: SystemFilter = ALL_SYSTEMS;
  /** Titles (one line) or List (thumbnails), remembered with the sort and the System filter (`host.storage`). */
  let railView: RailView = DEFAULT_RAIL_VIEW;
  let filtersOpen = false;
  /** A type or system filter is on, or the scope is narrowed, so a chip has something to say (shown only while Filters is closed). */
  let chipShown = false;
  let scopeChipShown = false;
  /** The Show scope that narrows the list, worded as its select words it; null on All designs. */
  let railScope: RailScope = null;
  /** The remembered view; the one shown is `resolveScope` of it (a project or folder that is gone reads as All designs). */
  let chosen: ListScope = ALL_SCOPE;
  let projects: ProjectInfo[] = [];
  let view: { scope: ListScope; groups: readonly ProjectGroup[]; root: string; manual: ManualProjects; folder: FolderRef | null } = { scope: ALL_SCOPE, groups: [], root: '', manual: [], folder: null };
  /** The first colour of each system, for the chips' dots; refreshed on every paint. */
  let swatches: (id: string) => string | null = () => null;
  const folderStore = foldersStore();
  const systemStore = systemsStore();
  const thumbs = new Map<string, ThumbHandle>();
  /** The This chat rows' own thumbnails: a design there is also a row below, and one element can't sit in both. */
  const groupThumbs = new Map<string, ThumbHandle>();
  /** The chat the list is narrowed to ("Show all" in This chat), or null. Never remembered. */
  let chatOnly: string | null = null;
  /** The last open came from a This chat row, so Back focuses that row rather than its twin below. */
  let openedFromGroup = false;
  /** The last system opened from its own row, so Back focuses the row rather than a design's chip above it. */
  let openedSystemRow = false;
  /** A computer or a tablet lists what the page lists; a phone lists designs only. */
  const surface = (): ReturnType<typeof railListSurface> => railListSurface(currentDevice().form);
  const currentSession = (): string | null => guestHost.session.get()?.id ?? null;
  const fromList = (slug: string): void => {
    openedFromGroup = false;
    options.onOpen(slug);
  };

  const el = h('div', { class: 'dc-list-view' });

  // header: the title keeps its room; the controls sit beside it (the approved canvas's order).
  // Every type this build can make, then Something else; on a phone a type that can't be made there is listed off, with why.
  const entriesNow = (): ReturnType<typeof newEntries> => newEntries({ phone: currentDevice().form === 'phone' });
  const newButton = btn({ label: 'New', variant: 'default', size: 'sm', icon: 'plus', chevron: true, onClick: () => undefined });
  attachMenu(
    newButton.el,
    () => {
      const rows = newMenuEntries(entriesNow());
      return [...rows.filter((row) => row.id !== 'any'), { separator: true as const }, ...rows.filter((row) => row.id === 'any')];
    },
    (id) => {
      const entry = entriesNow().find((candidate) => candidate.id === id);
      if (entry && !entry.disabled) options.onNew(entry.id);
    },
  );
  const settingsButton = iconBtn({ icon: 'gear', label: 'Settings', onClick: () => options.onSettings() });
  /** Which of the two entries opened the systems list, so Back returns focus to it. */
  let systemsOpener: 'icon' | 'foot' = 'icon';
  const systemsButton = iconBtn({ icon: 'system', label: 'Design systems', onClick: () => {
    systemsOpener = 'icon';
    options.onSystems();
  } });
  // Filters: opens the compact area (Show, Type, System, Sort, View). The dot says the list is narrowed while it is closed.
  const filtersButton = iconBtn({ icon: 'tune', label: 'Filters', onClick: () => setFiltersOpen(!filtersOpen) });
  filtersButton.classList.add('dc-filters-btn');
  filtersButton.setAttribute('aria-expanded', 'false');
  filtersButton.setAttribute('aria-controls', 'dc-rail-filter-area');
  const filtersDot = h('span', { class: 'dc-filters-dot', 'aria-hidden': 'true', hidden: true });
  filtersButton.append(filtersDot);
  // The chips under the search: while Filters is closed, what narrows the list is named there, each with its × .
  // The scope's chip is the Show select's answer: × goes back to All designs.
  const scopeChipLabel = h('span', { class: 'dc-filter-chip-name' });
  const scopeChipRemove = h('button', { type: 'button', class: 'dc-filter-chip-x' }, icon('close', 12));
  scopeChipRemove.addEventListener('click', () => {
    setScope(ALL_SCOPE);
    filtersButton.focus();
  });
  const scopeChip = h('span', { class: 'dc-filter-chip dc-scope-chip', hidden: true }, icon('folder', 12), scopeChipLabel, scopeChipRemove);
  const chipLabel = h('span', { class: 'dc-filter-chip-name' });
  const chipRemove = h('button', { type: 'button', class: 'dc-filter-chip-x' }, icon('close', 12));
  // The chip's × clears what it names: the type, the system, or both.
  chipRemove.addEventListener('click', () => {
    tab = 'all';
    typeTouched = true;
    void host.storage.set(typeStorageKey('panel'), 'all');
    setSystemFilter(ALL_SYSTEMS);
    filtersButton.focus();
  });
  const chip = h('span', { class: 'dc-filter-chip' }, icon('tune', 12), chipLabel, chipRemove);
  // The chat chip: the list is narrowed to This chat; its × shows everything again.
  const chatChipLabel = h('span', { class: 'dc-filter-chip-name' }, THIS_CHAT_TITLE);
  const chatChipRemove = h('button', { type: 'button', class: 'dc-filter-chip-x', 'aria-label': chatChip(0).removeLabel, title: chatChip(0).removeLabel }, icon('close', 12));
  chatChipRemove.addEventListener('click', () => {
    setChatOnly(null);
    searchHost.querySelector<HTMLElement>('input')?.focus();
  });
  const chatChipEl = h('span', { class: 'dc-filter-chip' }, icon('chat', 12), chatChipLabel, chatChipRemove);
  const chatChipRow = h('div', { class: 'dc-rail-chiprow dc-chat-chiprow', hidden: true }, chatChipEl);
  const chipRow = h('div', { class: 'dc-rail-chiprow', hidden: true }, scopeChip, chip);
  const chips = h('div', { class: 'dc-rail-chips', hidden: true }, chipRow, chatChipRow);
  const head = h('header', { class: 'dc-rail-head' }, h('h1', { class: 'dc-rail-title' }, 'Designs'), h('span', { class: 'dc-spacer' }), systemsButton, settingsButton, newButton.el);

  // search, the Filters button beside it
  const searchHost = h('div', { class: 'dc-search' });
  const search = mountSearchField(searchHost, { value: '', placeholder: 'Search designs', label: 'Search designs', onChange: (value) => {
    query = value;
    search.update({ value });
    paintList();
  } });
  // Type fills its line in the Filters area, like System (Phase 4 V1: it replaces the kind tabs).
  const typeHost = h('div', { class: 'dc-inline-select dc-rail-pair-select dc-type-select' });
  const typeSelect = mountSelect(typeHost, { label: 'Type', value: 'all', options: [{ id: 'all', label: 'All types' }], onChange: (id) => {
    setTab(typeFromStored(id, undefined, surface()));
  } });
  // Show: the same groups as the page's sidebar (all, each project, No project, each folder) in one select.
  const showHost = h('div', { class: 'dc-rail-show-select dc-inline-select' });
  const showSelect = mountSelect(showHost, { label: 'Show', value: 'all', options: [{ id: 'all', label: 'All designs' }], onChange: (id) => {
    // A system entry is the page sidebar's system row in one select: it sets the System filter and leaves the scope as it is.
    if (id.startsWith('system:')) {
      setSystemFilter(systemFilterFromId(id));
      return;
    }
    if (id !== NEW_FOLDER_ID) {
      setScope(scopeFromId(id));
      return;
    }
    // Not a scope: put the select back on the current one before the dialog opens, so closing it changes nothing.
    paintList();
    openNewFolder(options.actions.host);
  } });
  const folderMore = iconBtn({ icon: 'more', label: 'Folder actions', size: 'md', onClick: () => undefined });
  folderMore.hidden = true;
  attachMenu(
    folderMore,
    () => [
      { id: 'new-folder', label: 'New folder…' },
      { separator: true },
      { id: 'rename', label: 'Rename folder' },
      { separator: true },
      { id: 'delete', label: 'Delete folder', destructive: true },
    ],
    (id) => {
      const folder = view.folder;
      if (id === 'new-folder') {
        openNewFolder(options.actions.host);
        return;
      }
      if (!folder) return;
      if (id === 'rename') openRenameFolder(options.actions.host, folder);
      // The view falls back to All designs while the folder is gone, and returns to it with Undo.
      else void deleteFolder(folder, undo);
    },
  );
  const showRow = h('div', { class: 'dc-rail-show' }, showHost, folderMore);
  // The System select fills its line in the Filters area; at 320 px its value truncates.
  const systemHost = h('div', { class: 'dc-inline-select dc-rail-pair-select dc-system-select' });
  const systemSelect = mountSelect(systemHost, { label: 'System', value: 'all', options: [{ id: 'all', label: 'All systems' }, { id: 'none', label: 'No system' }], onChange: (id) => {
    setSystemFilter(systemFilterFromId(id));
  } });
  const sortHost = h('div', { class: 'dc-inline-select dc-rail-pair-select dc-sort-select' });
  const sortSelect = mountSelect(sortHost, { label: 'Sort', value: sort, options: LIST_SORTS.map(({ id, label }) => ({ id, label })), onChange: (id) => {
    setSort(LIST_SORTS.find((entry) => entry.id === id)?.id ?? DEFAULT_SORT);
  } });
  // View: the page's segmented toggle, two choices.
  const viewButtons = RAIL_VIEWS.map((entry) => {
    const button = h('button', { type: 'button', class: 'dc-view-toggle-btn', 'data-view': entry.id, 'aria-pressed': 'false', 'aria-label': `View as ${entry.label.toLowerCase()}. ${entry.hint}`, title: entry.hint }, entry.label);
    button.addEventListener('click', () => setRailView(entry.id));
    return button;
  });
  const viewToggle = h('div', { class: 'dc-view-toggle dc-rail-view-toggle', role: 'group', 'aria-label': 'View' }, ...viewButtons);
  const resetFilters = btn({ label: 'Reset filters', variant: 'ghost', size: 'xs', onClick: () => resetRailFilters() });
  const resetRow = h('div', { class: 'dc-rail-filter-reset', hidden: true }, resetFilters.el);
  const filterArea = h('section', { class: 'dc-rail-filter-area', id: 'dc-rail-filter-area', 'aria-label': 'Filters', hidden: true }, showRow, typeHost, systemHost, sortHost, viewToggle, resetRow);
  // Folders that can't be read: projects still work, and the way out sits next to the select.
  const foldersNote = h('div', { class: 'dc-rail-folders-note', hidden: true }, h('p', { class: 'dc-form-error' }, 'Folders couldn’t load. Try again.'), btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => void folderStore.load() }).el);
  const filters = h('div', { class: 'dc-rail-filters' }, h('div', { class: 'dc-rail-searchrow' }, searchHost, filtersButton), filterArea, chips, foldersNote);

  // First-run tip (feat/findability): where the full-screen page is. The rail cannot open it
  // from code (an extension has no such API), so it points at the sidebar menu that does.
  const tipHost = h('div', { class: 'dc-rail-tip', hidden: true });
  let tipWanted: boolean | null = null;
  let tipHidden = false;
  const paintTip = (): void => {
    const state = store.getState().designs;
    const failed = state.status === 'error' && !state.data;
    const tip = options.firstRunTip;
    const show = tip !== null && tipWanted === true && !tipHidden && !failed;
    tipHost.hidden = !show;
    if (!show || tip === null) {
      tipHost.replaceChildren();
      return;
    }
    if (tipHost.firstElementChild) return;
    mountBanner(tipHost, {
      tone: 'info',
      title: tip.title,
      body: tip.body,
      action: { label: 'Got it', onClick: dismissTip },
    });
  };
  const dismissTip = (): void => {
    tipHidden = true;
    paintTip();
    searchHost.querySelector<HTMLElement>('input')?.focus();
    // A failed write is swallowed by the host wrapper: the tip stays gone for this session and returns next time.
    void host.storage.set(TIP_KEY, dismissedTip(new Date()));
  };
  void host.storage.get(TIP_KEY).then((stored) => {
    tipWanted = shouldShowTip(stored);
    paintTip();
  });

  const notices = h('div', { class: 'dc-rail-notices' });
  // Long-lived: repaints of the other notices never detach it, so focus and an import in flight survive.
  const syncNotices = (): void => {
    notices.hidden = ![...notices.children].some((child) => child instanceof HTMLElement && !child.hidden);
  };
  const looseBanner = mountLooseBanner({ sheetHost: options.actions.host, onOpen: options.onOpen, onPaint: syncNotices, compact: true });
  notices.append(looseBanner.el);
  /** The earlier folder's line, kept across repaints (opened stays opened, focus stays) until its words change. */
  let earlier: { key: string; el: HTMLElement } | null = null;
  let earlierOpen = false;
  const undo = mountUndoNotice();
  const list = h('ul', { class: 'dc-rows', role: 'list', 'aria-label': 'Designs' });
  // This chat: a heading, its rows and Show all, first in the scroller (a mark click came for these); the notices
  // follow, then a heading that names what the list below shows.
  const groupHeadingId = 'dc-this-chat-h';
  const groupRows = h('ul', { class: 'dc-rows', role: 'list', 'aria-labelledby': groupHeadingId });
  const groupMore = h('div', { class: 'dc-this-chat-more' });
  const group = h('section', { class: 'dc-this-chat', 'aria-labelledby': groupHeadingId, hidden: true }, h('h2', { class: 'dc-rail-group-h', id: groupHeadingId }, THIS_CHAT_TITLE), groupRows, groupMore);
  const restHeading = h('h2', { class: 'dc-rail-group-h dc-rail-rest-h', hidden: true });
  const scroller = h('div', { class: 'dc-rail-scroll' }, h('div', { class: 'dc-rail-undo' }, undo.el), group, notices, restHeading, list);
  // The pinned entry under the list opens the Design systems view (the approved canvas's rail-nav); on a phone, where systems are not rows, it is the way to them.
  const footCount = h('span', { class: 'dc-rail-nav-count' });
  const foot = h(
    'button',
    { type: 'button', class: 'dc-rail-nav', 'aria-label': systemsEntryLabel(null), title: 'Design systems', onClick: () => {
      systemsOpener = 'foot';
      options.onSystems();
    } },
    icon('system', 16),
    h('span', { class: 'dc-rail-nav-name' }, 'Design systems'),
    footCount,
    icon('chevron-right', 16),
  );
  el.append(head, filters, tipHost, scroller, foot);

  const switchBack = async (path: string): Promise<void> => {
    try {
      await store.updateSettings({ root: path });
      await store.refreshDesigns();
    } catch (error) {
      toast('error', `Couldn’t switch back. ${error instanceof Error ? error.message : ''}`);
    }
  };

  /** What the row menus offer here: the folder being viewed, or a project this design is a manual member of. */
  let manualSlugs = new Set<string>();
  const menuFor = (design: DesignSummary): DesignMenuView => {
    if (view.folder) return { folder: view.folder, project: null };
    if (view.scope.kind === 'project') {
      const label = scopeLabel(view.scope, view.groups, folderStore.get().folders);
      return { folder: null, project: { directory: view.scope.directory, label: label ?? view.scope.directory, manual: manualSlugs.has(design.slug) } };
    }
    return { folder: null, project: null };
  };

  const skeleton = (): HTMLElement[] =>
    Array.from({ length: SKELETON_ROWS }, () => h('li', { class: 'dc-row dc-row-skeleton', 'aria-hidden': 'true' }, h('span', { class: 'dc-skel dc-skel-thumb' }), h('span', { class: 'dc-skel-lines' }, h('span', { class: 'dc-skel dc-skel-line' }), h('span', { class: 'dc-skel dc-skel-line dc-skel-short' }))));

  const showLoading = (): void => {
    scroller.setAttribute('aria-busy', 'true');
    list.append(...skeleton(), h('li', { class: 'dc-list-message dc-sr-only', role: 'status' }, 'Loading your designs'));
  };

  const newSystem = (source?: 'existing'): void => openNewSystemSheet(options.actions.host, { ...(source ? { source } : {}), onMade: (result) => options.actions.onOpenSystem?.(result.id) });

  const setFiltersOpen = (open: boolean): void => {
    const changes = filtersOpen !== open;
    filtersOpen = open;
    if (changes) foldBlock(filterArea, open);
    else filterArea.hidden = !open;
    filtersButton.setAttribute('aria-expanded', String(open));
    syncChips();
  };

  /** The scope and filter chips show while Filters is closed; the chat chip whenever the list is narrowed to the chat. */
  const syncChips = (): void => {
    chip.hidden = !chipShown;
    scopeChip.hidden = !scopeChipShown;
    chipRow.hidden = filtersOpen || (!chipShown && !scopeChipShown);
    chatChipRow.hidden = chatOnly === null;
    chips.hidden = chipRow.hidden && chatChipRow.hidden;
  };

  /** Narrow the list to one chat's designs ("Show all"), from the top: scope, tab, search and system as they come. */
  const setChatOnly = (next: string | null): void => {
    chatOnly = next;
    if (next !== null) {
      chosen = ALL_SCOPE;
      query = '';
      tab = 'all';
      systemFilter = ALL_SYSTEMS;
      search.update({ value: '' });
    }
    paintList();
  };

  const setSystemFilter = (next: SystemFilter): void => {
    systemFilter = next;
    void host.storage.set(railSystemStorageKey, systemFilterToId(next));
    paintList();
  };
  const setSort = (next: ListSort): void => {
    sort = next;
    void host.storage.set(sortStorageKey('panel'), next);
    if (next === 'opened') void loadOpened();
    paintList();
  };
  const setRailView = (next: RailView): void => {
    if (railView === next) return;
    railView = next;
    void host.storage.set(railViewStorageKey, next);
    paintList();
  };
  /** The Type is remembered with the rest (`list-type:panel`). */
  const setTab = (next: ListTab): void => {
    tab = next;
    typeTouched = true;
    void host.storage.set(typeStorageKey('panel'), next);
    paintList();
  };
  const resetRailFilters = (): void => {
    chosen = ALL_SCOPE;
    void host.storage.set(scopeStorageKey('panel'), scopeToId(chosen));
    tab = RAIL_FILTER_DEFAULTS.type;
    typeTouched = true;
    void host.storage.set(typeStorageKey('panel'), tab);
    systemFilter = RAIL_FILTER_DEFAULTS.system;
    sort = RAIL_FILTER_DEFAULTS.sort;
    railView = RAIL_FILTER_DEFAULTS.view;
    void host.storage.set(railSystemStorageKey, systemFilterToId(systemFilter));
    void host.storage.set(sortStorageKey('panel'), sort);
    void host.storage.set(railViewStorageKey, railView);
    paintList();
    // The Reset row hides itself now that nothing differs, so focus moves to the first control in the area rather than to the page.
    showHost.querySelector('button')?.focus();
  };

  /** The dot on the Filters button, the View toggle's pressed state and the Reset offer. */
  const paintFilterControls = (systemList: Parameters<typeof railFilterState>[0]['systems']): void => {
    const state = railFilterState({ system: systemFilter, sort, view: railView, systems: systemList, type: tab, scope: railScope });
    filtersDot.hidden = !state.filtering;
    filtersButton.setAttribute('aria-label', state.buttonLabel);
    filtersButton.title = state.filtering ? state.summary : 'Filters';
    filtersButton.dataset.filtered = state.filtering ? 'true' : 'false';
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === railView));
    resetRow.hidden = state.changed === 0;
    chipShown = state.chip !== null;
    scopeChipShown = state.scopeChip !== null;
    syncChips();
    chipLabel.textContent = state.chip?.label ?? '';
    scopeChipLabel.textContent = state.scopeChip?.label ?? '';
    if (state.chip) {
      chip.title = state.summary;
      chipRemove.setAttribute('aria-label', state.chip.removeLabel);
      chipRemove.title = state.chip.removeLabel;
    }
    if (state.scopeChip) {
      scopeChip.title = state.scopeChip.label;
      scopeChipRemove.setAttribute('aria-label', state.scopeChip.removeLabel);
      scopeChipRemove.title = state.scopeChip.removeLabel;
    }
  };

  /** The Type select's options with their counts ("…" while the list loads) and its trigger's name. */
  const paintTypeSelect = (counts: Parameters<typeof typeOptions>[0]['counts'], systems: 'ready' | 'loading' | 'failed' = 'loading'): void => {
    const entries = typeOptions({ counts, surface: surface(), current: tab, systems });
    typeSelect.update({ value: tab, options: entries.map(({ id, label, hint }) => ({ id, label, hint })) });
    nameSelect(typeHost, 'Type', typeLabel(tab));
  };

  /** A used-by link or a chip: every design that uses this system, nothing else in the way. */
  const filterBySystem = (id: string): void => {
    chosen = ALL_SCOPE;
    query = '';
    tab = 'all';
    typeTouched = true;
    void host.storage.set(typeStorageKey('panel'), 'all');
    search.update({ value: '' });
    setSystemFilter({ kind: 'system', id });
  };

  const clearFilters = (): void => {
    query = '';
    tab = 'all';
    typeTouched = true;
    void host.storage.set(typeStorageKey('panel'), 'all');
    search.update({ value: '' });
    setSystemFilter(ALL_SYSTEMS);
  };

  const paintNotices = (): void => {
    const state = store.getState();
    const first = state.settings.data?.previousRoots.find((root) => root.exists && root.designCount > 0);
    const key = first ? `${first.designCount}\n${first.path}` : '';
    if (earlier && earlier.key !== key) {
      earlier.el.remove();
      earlier = null;
    }
    for (const child of [...notices.children]) if (child !== looseBanner.el && child !== earlier?.el) child.remove();
    if (first && !earlier) {
      const wrap = h('div', { class: 'dc-banner' });
      wrap.append(noticeLine({
        tone: 'info',
        title: `${designCountLabel(first.designCount)} remain in your earlier folder`,
        detail: [h('code', { class: 'dc-path' }, first.path)],
        actions: [btn({ label: 'Switch back', variant: 'outline', size: 'xs', onClick: () => void switchBack(first.path) }).el],
        open: earlierOpen,
        onToggle: (open) => (earlierOpen = open),
      }));
      earlier = { key, el: wrap };
      looseBanner.el.before(wrap);
    }
    if (state.designs.status === 'error' && state.designs.data) {
      const wrap = h('div', { class: 'dc-banner' });
      mountBanner(wrap, { tone: 'warning', title: 'Couldn’t refresh the list', body: REFRESH_FAILED_BODY, action: { label: 'Try again', onClick: () => void store.refreshDesigns() } });
      // The failed refresh leads: it is about the whole list, and the earlier line under it keeps its place.
      (earlier?.el ?? looseBanner.el).before(wrap);
    }
    looseBanner.update(state.designs.data?.loose ?? null);
    syncNotices();
  };

  const paintShow = (scope: ListScope, groups: readonly ProjectGroup[], folderList: FoldersState['folders'], counts: ReturnType<typeof scopeCounts>, foldersState: FoldersState, systemList: readonly SystemSummary[]): void => {
    const entries = scopeOptions(groups, counts, folderList);
    // The Design systems group (the page sidebar's system rows): left out while there are none or they have not loaded.
    const systemEntries = showSystemOptions(systemList);
    showSelect.update({ value: scopeToId(scope), options: [...entries, ...systemEntries, { id: NEW_FOLDER_ID, label: 'New folder…', hint: '' }].map(({ id, label, hint }) => ({ id, label, ...(hint ? { hint } : {}) })) });
    const current = entries.find((entry) => entry.id === scopeToId(scope));
    railScope = scope.kind === 'all' || !current ? null : { kind: scope.kind, label: current.label };
    nameSelect(showHost, 'Show', current?.label ?? 'All designs');
    folderMore.hidden = view.folder === null;
    showRow.dataset.folders = foldersState.status === 'error' ? 'error' : 'ok';
    foldersNote.hidden = foldersState.status !== 'error';
  };

  const setScope = (next: ListScope): void => {
    chosen = next;
    void host.storage.set(scopeStorageKey('panel'), scopeToId(next));
    paintList();
  };

  /** The entry under the list counts every system, whatever the designs are doing; while they load or when they failed it shows no number and still opens the list, which says which. */
  const paintFoot = (): void => {
    const systems = systemStore.get().systems;
    const count = systems === null ? null : systems.length;
    footCount.textContent = count === null ? '' : String(count);
    foot.setAttribute('aria-label', systemsEntryLabel(count));
  };

  const paintList = (): void => {
    const state = store.getState().designs;
    paintFoot();
    list.replaceChildren();
    for (const handle of [...thumbs.values()]) handle.el.remove();
    groupRows.replaceChildren();
    groupMore.replaceChildren();
    for (const handle of [...groupThumbs.values()]) handle.el.remove();
    group.hidden = true;
    restHeading.hidden = true;
    paintNotices();
    paintTip();
    scroller.removeAttribute('aria-busy');
    if ((state.status === 'idle' || state.status === 'loading') && !state.data) {
      paintTypeSelect(null);
      showLoading();
      return;
    }
    if (!state.data) {
      paintTypeSelect(null);
      const wrap = h('div', { class: 'dc-banner dc-banner-block' });
      mountBanner(wrap, { tone: 'error', title: 'Your designs didn’t load', body: state.error?.message ? `${state.error.message} Your folders and filters are kept.` : LOAD_FAILED_BODY, action: { label: 'Try again', onClick: () => void store.refreshDesigns() } });
      list.append(h('li', { class: 'dc-list-message' }, wrap));
      return;
    }
    const everything = state.data.designs;
    const session = currentSession();
    // A narrowed list follows its chat: another chat, or none of its designs left, shows everything again.
    if (chatOnly !== null && (chatOnly !== session || chatDesigns(everything, chatOnly).length === 0)) chatOnly = null;
    syncChips();
    const all = chatOnly === null ? everything : chatDesigns(everything, chatOnly);
    if (chatOnly !== null) chatChipEl.title = chatChip(all.length).title;
    const root = state.data.root;
    const foldersState: FoldersState = folderStore.get();
    const folderList = foldersState.status === 'error' ? [] : foldersState.folders;
    const manualProjects: ManualProjects = foldersState.projects;
    const held = heldItems(all, state.data.artifacts);
    const groups = projectGroups(held, projects, root, state.data.projectFolders, manualProjects);
    const foldersPending = chosen.kind === 'folder' && (foldersState.status === 'idle' || foldersState.status === 'loading') && foldersState.folders.length === 0;
    const effective = foldersPending ? chosen : resolveScope(chosen, groups, folderList);
    const folder = effective.kind === 'folder' ? folderList.find((entry) => entry.id === effective.id) ?? null : null;
    view = { scope: effective, groups, root, manual: manualProjects, folder: folder ? { id: folder.id, name: folder.name } : null };
    manualSlugs = new Set(effective.kind === 'project' ? foldersState.projects.find((entry) => sameDirectory(entry.directory, effective.directory))?.slugs ?? [] : []);
    // Systems: the filter's options are every system (a design in any scope can carry any
    // system's copy); a failed load leaves All systems / No system only.
    const systemsState = systemStore.get();
    // The last good list stays in use when a refresh fails; only a ready list can say a remembered system is gone (KI-31).
    const { list: systemList, canResolve, failed: systemsFailed } = systemsForFilter(systemsState);
    // A remembered system waits for the list before it can read as gone; until then it stays as chosen.
    if (canResolve) systemFilter = resolveSystemFilter(systemFilter, systemList);
    swatches = swatchLookup(systemList);
    paintShow(effective, groups, folderList, scopeCounts(held, folderList, root, manualProjects), foldersState, systemList);
    // A remembered system the list cannot name yet (not loaded, or failed) still gets an entry, so the select, its name and the Filters button agree.
    const systemEntries = systemSelectOptions(systemList, systemFilter);
    systemSelect.update({ value: systemFilterToId(systemFilter), options: systemEntries });
    nameSelect(systemHost, 'System', systemEntries.find((entry) => entry.id === systemFilterToId(systemFilter))?.label ?? 'All systems');
    sortSelect.update({ value: sort });
    nameSelect(sortHost, 'Sort', LIST_SORTS.find((entry) => entry.id === sort)?.label ?? 'Updated');
    paintFilterControls(systemList);
    list.dataset.view = railView;

    const systemsStatus = systemsFailed ? 'failed' : systemsState.systems === null ? 'loading' : 'ready';
    // Systems chosen and not read yet: the skeleton, as the page shows, not "none yet".
    if (foldersPending || (tab === 'system' && surface() === 'rail' && systemsStatus === 'loading')) {
      paintTypeSelect(null, systemsStatus);
      showLoading();
      return;
    }
    const label = scopeLabel(effective, groups, folderList);
    // The rail lists what was made for a chat with the designs only while it is narrowed to that chat.
    const artifacts = chatOnly === null ? state.data.artifacts ?? [] : [];
    const filters = { query, tab, system: systemFilter };
    const { scoped, items, lead, shownDesigns, shownSystems, shownArtifacts, scopedArtifacts, counts, tab: shownTab } = libraryItems({ designs: all, systems: systemList, artifacts, scope: effective, folders: folderList, designsRoot: root, filters, sort, opened: openedTimes(), manual: manualProjects, surface: surface() });
    // A remembered type this build no longer lists (or the old Systems tab) reads as All types.
    if (shownTab !== tab) tab = shownTab;
    paintTypeSelect(counts, systemsStatus);
    paintFilterControls(systemList);
    const rowView: DesignRowView = { scope: effective, groups, root, manual: manualProjects, menu: { folder: null, project: null } };
    // This chat leads whatever the list below shows, an empty filter result included.
    const chat = thisChatGroup(everything, session, { searching: query.trim() !== '', chatOnly: chatOnly !== null });
    if (chat) {
      const fromGroup = (slug: string): void => {
        openedFromGroup = true;
        options.onOpen(slug);
      };
      groupRows.dataset.view = railView;
      groupRows.append(...chat.designs.map((design) => mountDesignRow(design, { variant: railView === 'titles' ? 'titles' : 'rail', view: { ...rowView, menu: menuFor(design) }, actions: options.actions, onOpen: fromGroup, thumbs: groupThumbs, swatchOf: swatches, sort, opened: openedTimes() })));
      if (chat.showAll) {
        const showAll = btn({ label: chat.showAll.label, variant: 'ghost', size: 'xs', onClick: () => setChatOnly(session) });
        showAll.el.setAttribute('aria-label', chat.showAll.aria);
        groupMore.append(showAll.el);
      }
      group.hidden = false;
      restHeading.textContent = label ?? 'All designs';
      restHeading.hidden = false;
    }
    const empty = emptyStateOf({ all, scoped, shown: shownDesigns, shownSystems, artifacts, scopedArtifacts, shownArtifacts, scope: effective, scopeLabel: label, folderName: folder?.name ?? null, filters: { ...filters, tab }, systems: systemList, systemsFailed, draggable: false, surface: surface() });
    if (empty) {
      const wrap = h('div');
      mountLibraryEmpty(wrap, empty, {
        onBlankBoard: () => options.onNew(BLANK_WHITEBOARD),
        ...(systemsState.systems !== null && systemList.length === 0 && !systemsFailed ? { firstRun: { onNewSystem: () => newSystem(), onExistingSystem: () => newSystem('existing') } } : {}),
        onAction: () => {
          if (empty.action === 'new') options.onNew('canvas');
          else if (empty.action === 'new-type') options.onNew(empty.type ?? 'canvas');
          else if (empty.action === 'show-all') setScope(ALL_SCOPE);
          else if (empty.action === 'new-system') newSystem();
          else if (empty.action === 'retry-systems') void systemStore.load();
          else clearFilters();
        },
        onClearChip: (id) => {
          if (id === 'system') {
            setSystemFilter(ALL_SYSTEMS);
            return;
          }
          if (id === 'search') {
            query = '';
            search.update({ value: '' });
            paintList();
          } else if (id === 'tab') setTab('all');
        },
      });
      list.append(h('li', { class: 'dc-list-message' }, wrap));
    } else {
      const variant = railView === 'titles' ? 'titles' : 'rail';
      list.append(
        ...items.flatMap((item) => {
          switch (item.kind) {
            case 'design':
              return [mountDesignRow(item.design, { variant, view: { ...rowView, menu: menuFor(item.design) }, actions: options.actions, onOpen: fromList, thumbs, swatchOf: swatches, sort, opened: openedTimes() })];
            case 'artifact':
              return [mountArtifactItem(item.artifact, variant, fromList, options.actions)];
            case 'unknown':
              return [mountUnknownItem(item.artifact, variant)];
            case 'system':
              return [systemRowFor(item, item.system === lead)];
          }
        }),
      );
    }
    const live = new Set(all.map((design) => design.slug));
    for (const [slug, handle] of thumbs) {
      if (!live.has(slug)) {
        handle.dispose();
        thumbs.delete(slug);
      }
    }
    const inGroup = new Set([...groupRows.querySelectorAll<HTMLElement>('[data-slug]')].map((row) => row.dataset.slug));
    for (const [slug, handle] of groupThumbs) {
      if (!inGroup.has(slug)) {
        handle.dispose();
        groupThumbs.delete(slug);
      }
    }
  };

  /** A system among the rows: the page's tile, as this view draws it. */
  const systemRowFor = (item: Extract<LibraryItem, { kind: 'system' }>, lead: boolean): HTMLElement => {
    const open = (id: string, target?: 'preview'): void => {
      openedSystemRow = true;
      options.actions.onOpenSystem?.(id, target);
    };
    const actions = {
      label: (directory: string): string => projects.find((project) => sameDirectory(project.directory, directory))?.name ?? folderName(directory),
      onOpen: (id: string) => open(id),
      onPreview: (id: string) => open(id, 'preview'),
      onShowDesigns: (id: string) => filterBySystem(id),
    };
    return railView === 'titles' ? mountSystemTitleRow(item.system, actions) : mountRailSystemRow(item.system, { ...actions, lead });
  };

  // Settings and designs can change under us (a folder switch, an agent writing a file).
  let signature = '';
  scope.add(
    store.subscribe(() => {
      const state = store.getState();
      const next = `${state.designs.status}:${state.designs.data?.root ?? ''}:${JSON.stringify(state.designs.data?.projectFolders ?? null)}:${JSON.stringify(state.designs.data?.designs ?? null)}:${JSON.stringify(state.designs.data?.artifacts ?? null)}:${JSON.stringify(state.designs.data?.loose ?? null)}:${state.designs.error?.message ?? ''}:${JSON.stringify(state.settings.data?.previousRoots ?? null)}`;
      if (next === signature) return;
      signature = next;
      paintList();
    }),
  );
  const minute = setInterval(paintList, 60_000);
  scope.add(() => clearInterval(minute));
  scope.add(folderStore.subscribe(paintList));
  scope.add(systemStore.subscribe(paintList));
  // Opened times only change the order while the list is sorted by them.
  scope.add(subscribeOpened(() => {
    if (sort === 'opened') paintList();
  }));
  // The chat the rail is open in: a mark click opens the rail in that chat, and the user can switch chats with it open.
  let sessionSeen = currentSession();
  scope.add(
    guestHost.session.subscribe((next) => {
      const id = next?.id ?? null;
      if (id === sessionSeen) return;
      sessionSeen = id;
      paintList();
    }),
  );

  // The remembered scope and sort, and the host's project names, arrive after the first paint;
  // a failure of any only costs the memory or the nicer name.
  void host.storage.get(scopeStorageKey('panel')).then((stored) => {
    chosen = scopeFromId(stored);
    paintList();
  });
  void host.storage.get(sortStorageKey('panel')).then((stored) => {
    sort = sortFromStored(stored);
    sortSelect.update({ value: sort });
    if (sort === 'opened') void loadOpened();
    paintList();
  });
  void host.storage.get(railViewStorageKey).then((stored) => {
    railView = railViewFromStored(stored);
    paintList();
  });
  // The Type reads `list-type:panel`, else the old kind tab mapped (AD-L2); the old key is only read.
  void Promise.all([host.storage.get(typeStorageKey('panel')), host.storage.get(tabStorageKey('panel'))]).then(([stored, legacy]) => {
    // Only an untouched Type takes the remembered one: a choice made while this was loading wins.
    if (!typeTouched) tab = typeFromStored(stored, legacy, surface());
    paintList();
  });
  void host.storage.get(railSystemStorageKey).then((stored) => {
    // Only an untouched filter takes the remembered one: a choice made while this was loading wins.
    if (systemFilter.kind === 'all') systemFilter = systemFilterFromId(stored);
    paintList();
  });
  void guestHost.client.listProjects().then(
    (answer) => {
      projects = answer.projects.map((project) => ({ directory: project.directory, name: project.name }));
      paintList();
    },
    (error: unknown) => console.warn('Design Chamber: the project names could not be read; folders show their own names', error),
  );

  void store.refreshDesigns();
  void store.loadSettings();
  paintList();

  return {
    el,
    focusRow: (slug) => {
      const selector = `[data-slug="${CSS.escape(slug)}"] .dc-row-main`;
      const fromGroup = openedFromGroup ? groupRows.querySelector<HTMLElement>(selector) : null;
      openedFromGroup = false;
      (fromGroup ?? list.querySelector<HTMLElement>(selector))?.focus();
    },
    focusSystems: () => (systemsOpener === 'foot' ? foot : systemsButton).focus(),
    focusSystemEntry: (id) => {
      const escaped = CSS.escape(id);
      const row = list.querySelector<HTMLElement>(`[data-id="${escaped}"] :is(.dc-sys-main, .dc-row-main)`);
      const chip = list.querySelector<HTMLElement>(`.dc-design-system-chip[data-system-id="${escaped}"]`);
      const fromRow = openedSystemRow;
      openedSystemRow = false;
      ((fromRow ? row ?? chip : chip ?? row) ?? (systemsOpener === 'foot' ? foot : systemsButton)).focus();
    },
    filterBySystem,
    dispose: () => {
      scope.dispose();
      looseBanner.dispose();
      for (const handle of thumbs.values()) handle.dispose();
      thumbs.clear();
      for (const handle of groupThumbs.values()) handle.dispose();
      groupThumbs.clear();
      search.dispose();
      typeSelect.dispose();
      showSelect.dispose();
      systemSelect.dispose();
      sortSelect.dispose();
      undo.dispose();
      el.remove();
    },
  };
};
