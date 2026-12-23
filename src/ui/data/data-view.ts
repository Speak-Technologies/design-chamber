// The data page view (documentation/specs/phase-4-data.md "The page", "Where it shows", "States"; technical AD-D2,
// AD-D14, AD-D16, AD-D24 and §8): `mountDataView` is the `TypeView.mount` of the data type. It reads the page
// (`GET /data/:slug`), asks for its parts' results (`POST /data/:slug/query`), and draws `planDataView`'s plan with the
// DOM backend: the header (title, the page's As of, Stale), the filter bar, and every part at the box the plan gave
// it (four columns on the full-screen page, one on the rail and the phone). It never works out a layout of its own: a
// new width is a new plan.
//
// What it adds around the plan is the window's own: the skeletons while results load, a live region that says what
// changed, the tooltip that follows the pointer over a number, the trace card (click, tap or Enter on a number), the
// rows table, the chart colours from the host theme (set as `--dc-series-<n>` on this view's root, so a theme switch
// repaints without drawing again), and reading the page again when the agent or the service changes it.
//
// Around the page (WP-D1e E2): the Sources panel (`sources-panel.ts`) from the bar's Sources button (in the ⋯ menu on
// a rail too narrow for it), and adding a file: Add file… in the empty page and the panel, or a file dropped anywhere
// on the page, opens the import preview (`import-preview.ts`); once it is added the page says so and offers the agent.
//
// What the service says about data.json (browser pass items 5 and 7): a data.json that can't be drawn (not JSON yet,
// too big, a link) says so in the service's words with Ask the agent to fix it, the last good page dimmed under it
// when there was one, never the no-data screen and its Add file…; other warnings (a newer build's file, a part left
// out) are a quiet notice under the bar. A page with sources but no layout yet shows its first file's first rows.
//
// Story, Present and Read aloud (WP-D6): a Dashboard | Story switch in the bar (`story-view.ts`), Present on the story's
// steps or the page's rows (`data-present.ts`), and Read aloud through the browser's speech feature (`read-aloud.ts`),
// which is offered only where the window has a voice. Present and Read aloud are menu entries on the rail and the phone.
//
// Built for the data type before it ships: the registry entry (`src/ui/types/registry.ts`) and the `shipped` flag are
// the main agent's last commit; the visual harness mounts it with `?ship=data`.

import { mountTabs } from '@openchamber/sdk/ui';
import { mountChecksBadge } from '../components/checks-badge.ts';
import type { DataPageResponse, PartResult } from '../../shared/api.ts';
import { paletteCssVars } from '../../shared/data/scene/palette.ts';
import type { SceneMark } from '../../shared/data/scene/types.ts';
import type { TraceRef } from '../../shared/data/types.ts';
import { dataViewCssVars } from '../../shared/data/view-css.ts';
import { dashboardIsEmpty, dataWindowLocale, planDataView, planFingerprint, type PlannedPart, type ViewPlan } from '../../shared/data/view-plan.ts';
import { DATA_FILTER_DEBOUNCE_MS, DATA_ID_PATTERN, DATA_SHOW_ROWS_MAX } from '../../shared/limits.ts';
import { createScope, errorText, h } from '../components/dom.ts';
import { mountUndoNotice } from '../components/folder-actions.ts';
import { attachMenu, banner, bannerWithActions, btn, confirmDialog, iconBtn, loadingRow, openMenu } from '../components/kit.ts';
import { createNotices } from '../components/notices.ts';
import { copyPath, exportDesign, reveal, revealDesign, toast } from '../components/actions.ts';
import { isBusy, startExport } from '../export/export-jobs.ts';
import { mountExportNotices } from '../export/export-notices.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { acceptDataFile, DATA_FILE_ACCEPT, pickOneFile } from '../model/data-import-model.ts';
import { addedLine, lostRuns, pageChip, RESTARTED_LINE, runOfSource, sourcesHeadLine, type SourcesLock } from '../model/data-sources-model.ts';
import { openDuplicateSheet } from './duplicate-sheet.ts';
import { DATA_EXPORT_FILTERED_ID, DATA_EXPORT_OFF_ID, DATA_EXPORT_PHONE_REASON, DATA_EXPORT_SENTENCE, dataExportBody, dataExportEntries, dataExportNotes, dataExportScopeEntries, dataExportScopeNotes, exportTakesFilters, parseDataExportId, type DataExportChoice, type DataExportInput } from '../model/data-export-model.ts';
import { dataViewerMenuEntries, NARROW_RAIL_QUERY } from '../model/viewer-menu.ts';
import { dragCarriesData, filesOf } from './data-new.ts';
import { openAddFileSheet } from './import-preview.ts';
import { openSourcesPanel, refreshOnOpen, type SourcesPanel } from './sources-panel.ts';
import { client, feed, flows, host, isServiceError, store } from '../guest.ts';
import { placeTooltip } from '../model/data-marks-model.ts';
import { changeAction, dataLayoutOf, dataPaletteOf, pageProblemsOf, loadingSourceOf, loadingWords, partActionFor, partName, partLink, sourceNeedsAttention, PART_LINK_COPIED, PART_LINK_NO_CLIPBOARD, PART_LINK_NO_NAME, viewStatus, type PartAction, type PartMenuId } from '../model/data-view-model.ts';
import { chipsInUse, chipsOf, columnIndexOf, filterDefsOf, filtersSentence, formulaIdsOf, formulaRowsOf, reasonOfTrace, reasonSentence, stepChipsOf, valueFormulaOf, wholePageFilters, type FilterChip, type FilterOptions } from '../model/data-filters-model.ts';
import { mountFilters } from './filters-bar.ts';
import { openFormulaCard, type FormulaCard } from './formula-card.ts';
import { formatValue } from '../../shared/data/scene/format.ts';
import { stepOwnFilters } from '../../shared/data/step-filters.ts';
import type { ColumnType, FilterValue, RowValue } from '../../shared/data/types.ts';
import type { ItemContext, ItemView } from '../types/registry.ts';
import type { ItemLink } from '../../guest/flows.ts';
import { liveKinds } from './add-source.ts';
import { createPartCard, type PartCard, type PartCardDeps } from './part-card.ts';
import { columnDecimals, fileTextOf, firstRowsCell, usedColumnsOf } from '../model/data-rows-model.ts';
import { openRowsSheet } from './rows-table.ts';
import { createSavedTable, type SavedTableView } from './saved-table.ts';
import { editableTableOf, emptyEditableTableOf } from '../model/data-saved-model.ts';
import { openTraceCard, type TraceCard } from './trace-card.ts';
import { TRACE_GONE, TRACE_RELOAD_FAILED, TRACE_UPDATED } from '../model/data-trace-model.ts';
import { omittedNote } from '../../shared/data/view-html.ts';
import { whenIdle } from './idle.ts';
import { presentReason, presentSlidesOf } from '../model/data-present-model.ts';
import { NO_STORY_ASK, storyStepsOf, viewNameOf, viewStateKey, viewStateWith, VIEW_TABS, type DataViewName, type StoryStepRef } from '../model/data-story-model.ts';
import { isReading, type ScriptItem } from '../model/read-aloud-model.ts';
import { mountDataPresent, type DataPresent } from './data-present.ts';
import { createPartEditor } from './part-menu.ts';
import { createPinLayer } from './pin-layer.ts';
import { createReadAloud, type ReadAloud } from './read-aloud.ts';
import { createStoryView, type StoryView } from './story-view.ts';
import { mountDataWatch, type DataWatch } from './watch.ts';
import { markOf } from './render/scene-dom.ts';
import { markRefKey } from '../model/data-marks-model.ts';
import { foldBlock } from '../components/motion.ts';

export const DATA_GONE_MESSAGE = 'This data page isn’t there any more.';
/** The speech check waits this long after the page opens, so it never sits between the numbers and their drawing. */
const READ_ALOUD_PROBE_DELAY_MS = 400;
/** How long "Export saved" for a ZIP stays (it holds while the pointer or focus is on it). */
const ZIP_SAVED_NOTICE_MS = 15_000;
const LOAD_FAILED = 'Couldn’t open this data page.';
const QUERY_FAILED = 'Couldn’t work out the numbers.';
/** At most this many headline numbers without a named formula are asked why they say "n/a". */
const WHY_ASKED_MAX = 12;
/** A click on a bar narrows the numbers on the page; the working and the rows behind a number don't take it yet. */
const CLICKS_NOT_COUNTED = 'Chart clicks aren’t counted here';

type Phase = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'gone' } | { kind: 'ready' };

const timeZoneNow = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** The dataset a part draws from, read from the definition (untrusted): the rows a whole part's Show rows lists. */
const datasetOfPart = (definition: unknown, id: string): string | null => {
  const parts = typeof definition === 'object' && definition !== null ? (definition as { parts?: unknown }).parts : null;
  if (!Array.isArray(parts)) return null;
  for (const raw of parts.slice(0, 10_000)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const part = raw as { id?: unknown; dataset?: unknown };
    if (part.id === id) return typeof part.dataset === 'string' && DATA_ID_PATTERN.test(part.dataset) ? part.dataset : null;
  }
  return null;
};

/** Notes about data.json the user dismissed this session, by page and what they said. */
const dismissedNotices = new Set<string>();

export const mountDataView = (ctx: ItemContext): ItemView => {
  const slug = ctx.slug;
  const layout = dataLayoutOf(ctx.surface, ctx.device);
  const compact = layout !== 'page';
  const coarse = ctx.device.coarse || layout === 'phone';
  const scope = createScope();
  const locale = (): string => dataWindowLocale(host.snapshot()?.locale);
  const timeZone = timeZoneNow();

  // ---------------------------------------------------------------- the frame
  const listed = (): { title: string; sessionId: string | null; projectDirectory: string | null } | null => {
    const item = store.getState().designs.data?.artifacts?.find((entry) => entry.slug === slug);
    return item && item.type !== 'unknown' ? { title: item.title, sessionId: item.sessionId, projectDirectory: item.projectDirectory } : null;
  };
  /** The page's chat link. Undefined while the list doesn't hold the page: unknown, not "no chat", so a send reads the saved link. */
  const linkNow = (): ItemLink | undefined => {
    const item = listed();
    return item === null ? undefined : { sessionId: item.sessionId, projectDirectory: item.projectDirectory };
  };
  const title = h('h1', { class: 'dc-title-text dc-data-title' }, listed()?.title ?? 'Data page');
  const asOf = h('span', { class: 'dc-data-asof', hidden: true });
  const stale = h('span', { class: 'dc-data-chip', 'data-tone': 'warning', hidden: true }, 'Stale');
  const continueChat = async (): Promise<void> => {
    try {
      await flows.continueInChat(slug, linkNow());
    } catch (error) {
      void host.toast({ kind: 'error', message: `Couldn’t open the chat. ${errorText(error)}` });
    }
  };
  const meta = h('div', { class: 'dc-data-meta' }, asOf, stale);
  // Dashboard | Story, the same switch the design view uses for Edit | Play. The choice is kept per page and surface.
  const viewHost = h('div', { class: 'dc-mode dc-data-views' });
  let viewName: DataViewName = 'dashboard';
  const viewTabs = mountTabs(viewHost, { items: VIEW_TABS.map((tab) => ({ id: tab.id, label: tab.label })), activeId: viewName, trackBackground: true, onChange: (id) => setView(id === 'story' ? 'story' : 'dashboard') });
  viewHost.title = 'Dashboard: every part of the page. Story: the agent’s steps, one at a time.';
  scope.add(() => viewTabs.dispose());
  // Present and Read aloud: labelled buttons on the page; on the rail and the phone they are in the ⋯ menu.
  const presentButton = btn({ label: 'Present', variant: 'ghost', size: 'sm', icon: 'play', onClick: () => startPresentNow() });
  const readButton = btn({ label: 'Read aloud', variant: 'ghost', size: 'sm', icon: 'speaker', pressed: false, onClick: () => readAloud?.toggle() });
  readButton.el.classList.add('dc-data-read-btn');
  readButton.el.hidden = true;
  // Sources: a labelled button on the page, an icon on the rail (it moves into ⋯ below 360 px, the same break Tweaks uses).
  const sourcesButton = compact
    ? iconBtn({ icon: 'layers', label: 'Sources', onClick: () => openSources() })
    : btn({ label: 'Sources', variant: 'ghost', size: 'sm', icon: 'layers', onClick: () => openSources() }).el;
  sourcesButton.classList.add('dc-data-sources-btn');
  sourcesButton.setAttribute('aria-haspopup', 'dialog');
  const moreButton = iconBtn({ icon: 'more', label: 'More actions', onClick: () => undefined });
  // Export: a labelled button on the page; the rail and the phone have the same rows in ⋯ (ways out, below).
  const exportButton = btn({ label: 'Export', variant: 'ghost', size: 'sm', icon: 'download', chevron: true, onClick: () => undefined });
  exportButton.el.classList.add('dc-data-export-btn');
  // Named for screen readers even where a narrower page shows the icon alone.
  exportButton.el.setAttribute('aria-label', 'Export');
  // The Checks badge, as on a page or canvas (design-checks.md, "A data page"): what the last check found, the findings
  // on a click, and "Ask the agent to fix it" through the chat's checks ask. The service keeps a data page's checks.
  const checks = mountChecksBadge({ slug, surface: ctx.surface, host: ctx.actions.host, renders: 'picture' });
  const header = compact
    ? h(
        'header',
        { class: 'dc-toolbar dc-toolbar-compact dc-data-bar' },
        h('div', { class: 'dc-toolbar-row' }, iconBtn({ icon: 'back', label: 'Back to the list', onClick: () => ctx.onBack() }), title, checks.el, iconBtn({ icon: 'chat', label: 'Continue in chat', onClick: () => void continueChat() }), sourcesButton, moreButton),
        h('div', { class: 'dc-toolbar-row dc-data-subrow' }, viewHost, meta),
      )
    : h(
        'header',
        { class: 'dc-toolbar dc-data-bar' },
        h('div', { class: 'dc-toolbar-group' }, btn({ label: 'Library', variant: 'ghost', size: 'sm', icon: 'back', onClick: () => ctx.onBack() }).el, title),
        h('div', { class: 'dc-toolbar-group' }, viewHost, meta, checks.el, presentButton.el, readButton.el, sourcesButton, exportButton.el, btn({ label: 'Continue in chat', variant: 'ghost', size: 'sm', icon: 'chat', onClick: () => void continueChat() }).el, moreButton),
      );
  const filtersSlot = h('div', { class: 'dc-data-filters-slot', hidden: true });
  const status = h('p', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite' });
  const grid = h('div', { class: 'dc-data-grid' });
  const note = h('p', { class: 'dc-data-note', hidden: true });
  const screen = h('div', { class: 'dc-data-screen', hidden: true });
  const scroll = h('div', { class: 'dc-data-scroll' }, grid, note, screen);
  // The scroll area (and the Story view in its place): the watch bar and the agent's pointer are laid over it.
  const area = h('div', { class: 'dc-data-body' }, scroll);
  const tipLabel = h('span', { class: 'dc-data-tip-label' });
  const tipValue = h('span', { class: 'dc-data-tip-value' });
  const tipHint = h('span', { class: 'dc-data-tip-hint', hidden: true });
  const tip = h('div', { class: 'dc-data-tip', 'aria-hidden': 'true', hidden: true }, tipLabel, tipValue, tipHint);
  // The notice under the bar (a file was added: Ask the agent), the file picker, and what a drag over the page shows.
  const notice = mountUndoNotice({ local: true });
  notice.el.classList.add('dc-data-notice');
  // The export notice (progress with Cancel, the saved file with Show in folder, or what went wrong with Export again): the same one a design shows.
  const exportNotices = createNotices();
  exportNotices.el.classList.add('dc-data-export-notices');
  const picker = h('input', { type: 'file', accept: DATA_FILE_ACCEPT, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  const dropCover = h('div', { class: 'dc-data-dropcover', 'aria-hidden': 'true', hidden: true }, h('p', { class: 'dc-data-dropcover-text' }, 'Drop to add this file as a source'));
  // What the service says about data.json: the broken-file banner, or the notices about parts it left out.
  const problems = h('div', { class: 'dc-banner dc-data-problems', hidden: true });
  const root = h('div', { class: 'dc-data-view', 'data-layout': layout, 'data-slug': slug, 'data-phase': 'loading', 'data-coarse': String(coarse) }, header, notice.el, exportNotices.el, problems, filtersSlot, status, area, tip, picker, dropCover);
  // The plan's card and text metrics, so the stylesheet draws the boxes the plan measured (never a size of its own). The
  // check's document sets the same list (`view-css.ts`), so a check picture's cards are these cards.
  for (const [name, value] of dataViewCssVars()) root.style.setProperty(name, value);

  // ---------------------------------------------------------------- comment pins and hand edits (pin-layer.ts, part-menu.ts)
  const pins = createPinLayer({
    root,
    scroll,
    grid,
    slug,
    layout,
    link: () => linkNow(),
    partEl: (id) => cards.get(id)?.el ?? savedTables.get(id)?.table.el ?? null,
    marks: (id) => cards.get(id)?.marks() ?? [],
    parts: () => plan?.parts ?? [],
    narrowed: () => filters.clicked() || Object.keys(filters.body()).length > 0,
    blocked: () => phase.kind !== 'ready' || page === null || broken !== null,
    away: () => showingStory || present !== null,
    say: (text) => sayAgain(text),
  });
  scroll.append(pins.layer);
  if (!compact) sourcesButton.before(pins.button);
  const editor = createPartEditor({
    slug,
    host: root,
    layout,
    page: () => page,
    result: (id) => results?.get(id)?.data,
    locked: () => (readOnly() ? 'Update Design Chamber to change this data page.' : broken !== null ? 'This page can’t be changed until data.json can be drawn.' : null),
    onPage: (next) => pageChanged(next),
    reload: () => load(),
    comment: (part) => pins.compose(part, null),
    exportCsv: (dataset) => void startDataExport(`data-csv:${dataset}`),
    ask: async (text) => {
      await flows.ask(slug, { text, link: linkNow() });
    },
    notice,
    say: (text) => sayAgain(text),
  });

  // ---------------------------------------------------------------- the filters
  // The chips under the header, what they open and what they are set to (filters-bar.ts). A change asks for the numbers
  // again after a short wait (a run of picks is one question); the old drawing stays until the new one is in.
  // What the host keeps for this page (`data-view:<surface>:<slug>`): the view chosen and the filters, in one object. One
  // reader and one writer, so choosing Story never drops a filter and a filter never drops the choice.
  let keptState: object | null = null;
  const keptRead = host.storage.get(viewStateKey(ctx.surface, slug)).then((value) => {
    keptState = typeof value === 'object' ? value : null;
    return value;
  });
  const keepState = (change: (now: unknown) => Record<string, unknown>): void => {
    void keptRead.then(() => {
      const next = change(keptState);
      keptState = next;
      void host.storage.set(viewStateKey(ctx.surface, slug), next);
    });
  };
  let queryTimer: ReturnType<typeof setTimeout> | undefined;
  const filters = mountFilters({
    host: root,
    layout,
    stored: keptRead,
    keep: keepState,
    say: (text) => sayAgain(text),
    // Apply and refresh: the one way a filter that asks the source runs anything.
    onApplySource: async (dataset, params) => {
      try {
        const answer = await client.call('POST /data/:slug/refresh', { params: { slug }, body: { datasets: [dataset], reason: 'click', agent: null, params } });
        const skipped = answer.skipped.find((one) => one.dataset === dataset);
        if (skipped !== undefined) return { run: null, message: skipped.message };
        const run = answer.runs.find((one) => one.datasets.some((entry) => entry.id === dataset));
        const entry = run?.datasets.find((one) => one.id === dataset);
        if (run === undefined || entry === undefined) return { run: null, message: 'The refresh didn’t start. Try again.' };
        if (entry.state === 'failed') return { run: null, message: entry.message ?? 'The refresh didn’t start. Try again.' };
        void load();
        return { run: run.id, message: null };
      } catch (error) {
        return { run: null, message: errorText(error) };
      }
    },
    onChange: () => {
      clearTimeout(queryTimer);
      // The words being read are about the numbers as they were.
      readAloud?.stop();
      if (phase.kind !== 'ready' || broken !== null) return;
      root.dataset.refreshing = 'true';
      queryTimer = setTimeout(() => {
        if (phase.kind === 'ready' && broken === null) void query(null);
        else delete root.dataset.refreshing;
      }, DATA_FILTER_DEBOUNCE_MS);
    },
  });
  filtersSlot.append(filters.el);
  scope.add(() => {
    clearTimeout(queryTimer);
    filters.dispose();
  });
  /** The engine's reason for each formula that can't be worked out, from the last answer. */
  let formulaReasons = new Map<string, string | null>();
  /** Why a headline number says "n/a", by part: from the last answer, or from its trace when it has no named formula. */
  const whyMissing = new Map<string, string>();

  // ---------------------------------------------------------------- state
  let phase: Phase = { kind: 'loading' };
  let page: DataPageResponse | null = null;
  /** The parts' results by id; null while the first answer is on its way (the parts show skeletons). */
  let results: Map<string, PartResult> | null = null;
  let plan: ViewPlan | null = null;
  let width = 0;
  let disposed = false;
  let loadSeq = 0;
  const cards = new Map<string, PartCard>();
  const savedTables = new Map<string, { table: SavedTableView; dataset: string }>();
  let story: StoryView | null = null;
  /** The Story view is what is on show now (it is chosen, and the page can be drawn). */
  let showingStory = false;
  let present: DataPresent | null = null;
  let readAloud: ReadAloud | null = null;
  let trace: TraceCard | null = null;
  /** Watch the agent build (watch.ts). */
  let watch: DataWatch | null = null;
  let said = '';
  /** data.json can't be drawn now: the service's sentence. `page` keeps the last good page, drawn dimmed. */
  let broken: string | null = null;
  /** The notes about data.json are open (their sentences shown) or one line. */
  let noticesOpen = false;
  /** A newer Design Chamber wrote data.json: the page is read here and nothing on it writes. */
  const readOnly = (): boolean => page !== null && pageProblemsOf(page.warnings).newer;
  /** Why sources can't be changed here (the service refuses with 409 either way), or null. */
  const locked = (): SourcesLock | null => (readOnly() ? 'newer' : broken !== null ? 'broken' : null);

  const say = (text: string): void => {
    if (text === said) return;
    said = text;
    status.textContent = text;
  };
  /** Says it even when it was the last thing said (a second change to the same number is news too). */
  const sayAgain = (text: string): void => {
    if (text === said) status.textContent = '';
    said = '';
    say(text);
  };

  // ---------------------------------------------------------------- the tooltip
  const hideTip = (): void => {
    tip.hidden = true;
  };
  const showTip = (hint: { mark: SceneMark; button: HTMLButtonElement; pointer: { x: number; y: number } | null } | null): void => {
    if (hint === null || coarse) {
      hideTip();
      return;
    }
    tipLabel.textContent = hint.mark.label;
    tipValue.textContent = hint.mark.value;
    const does = markHint(hint.mark);
    tipHint.hidden = does === null;
    tipHint.textContent = does ?? '';
    tip.hidden = false;
    const bounds = root.getBoundingClientRect();
    const at = hint.pointer ?? (() => {
      const r = hint.button.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom };
    })();
    const place = placeTooltip({ x: at.x - bounds.left, y: at.y - bounds.top }, { w: tip.offsetWidth, h: tip.offsetHeight }, { left: 0, top: 0, right: bounds.width, bottom: bounds.height });
    tip.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)`;
    tip.dataset.flipX = String(place.flipX);
    tip.dataset.flipY = String(place.flipY);
  };
  scope.listen(scroll, 'scroll', hideTip, { passive: true });

  // ---------------------------------------------------------------- trace and rows
  /** The sheets this view opened: closed with it, so nothing they started acts after the page has gone. */
  let rowsSheet: { close: () => void } | null = null;
  let addSheet: { close: () => void } | null = null;
  const rowsFor = (ref: TraceRef | null, dataset: string | null, heading: string, subtitle: string, partId: string, under: Record<string, FilterValue> = filters.body()): void => {
    rowsSheet = openRowsSheet(root, {
      title: heading,
      subtitle: filters.clicked() ? `${subtitle} · ${CLICKS_NOT_COUNTED}` : subtitle,
      // The columns the part reads come first, so the one behind the number is in view.
      usedColumns: (names) => usedColumnsOf(page?.definition, partId, names, ref?.key.column ?? null),
      layout,
      locale: locale(),
      timeZone,
      source: {
        cap: ref !== null ? DATA_SHOW_ROWS_MAX : null,
        load: (offset, limit) => client.call('POST /data/:slug/rows', { params: { slug }, body: { ...(ref !== null ? { ref } : {}), ...(dataset !== null ? { dataset } : {}), filters: under, offset, limit } }),
      },
    });
  };

  /** The mark buttons of a part, from the view on show (the Story view's steps or the dashboard's card). */
  const marksOf = (partId: string): HTMLButtonElement[] => (showingStory && story !== null ? story.marks(partId) : (cards.get(partId)?.marks() ?? []));

  /** Which number the open trace is about, so a redraw can find its new button (KI-125). */
  let traceOn: { partId: string; ref: string } | null = null;
  const openTrace = (button: HTMLButtonElement, mark: SceneMark, part: PlannedPart): void => {
    trace?.close();
    const ref = mark.ref;
    const under = filtersAt(button);
    traceOn = { partId: part.id, ref: markRefKey(ref) };
    // The number says its card is open (and keeps a tint) until the card closes.
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'true');
    trace = openTraceCard({
      host: root,
      anchor: button,
      layout,
      locale: locale(),
      markLabel: mark.label,
      load: () => client.call('POST /data/:slug/trace', { params: { slug }, body: { ref, filters: under } }),
      ...(filters.clicked() ? { note: CLICKS_NOT_COUNTED } : {}),
      onShowRows: (view) => {
        trace?.close();
        rowsFor(ref, null, `Rows behind ${view.shown}`, `${partName(part)} · ${view.dataset}`, part.id, under);
      },
      onClosed: () => {
        (trace?.anchor() ?? button).setAttribute('aria-expanded', 'false');
        trace = null;
        traceOn = null;
      },
    });
  };

  /**
   * The page was read again and the number an open trace hangs from was drawn again: the card moves to the new button.
   * Gone from the page (or not drawn now): the card closes, a screen reader hears why, and focus stays in the page.
   * It is never placed against a button that is no longer there.
   */
  const followTrace = (): void => {
    const open = trace;
    const on = traceOn;
    if (open === null || on === null || open.anchor().isConnected) return;
    const next = marksOf(on.partId).find((b) => {
      const m = markOf(b);
      return m !== undefined && markRefKey(m.ref) === on.ref;
    });
    if (next !== undefined) {
      next.setAttribute('aria-haspopup', 'dialog');
      next.setAttribute('aria-expanded', 'true');
      open.reanchor(next);
      // Drawn again means its part's numbers changed: the working under it is loaded again, never left as it was.
      open.reload((outcome) => {
        if (trace !== open) return;
        if (outcome === 'changed') sayAgain(TRACE_UPDATED);
        else if (outcome === 'failed') closeTrace(open, on.partId, TRACE_RELOAD_FAILED);
      });
      return;
    }
    closeTrace(open, on.partId, TRACE_GONE);
  };
  /** Closes an open trace that can't stay, says why, and keeps focus in the page (never on the body). */
  const closeTrace = (open: TraceCard, partId: string, why: string): void => {
    open.close();
    sayAgain(why);
    const doc = root.ownerDocument;
    const now = doc.activeElement;
    if (now === null || now === doc.body || !now.isConnected) (marksOf(partId).find((b) => b.tabIndex === 0) ?? header.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  };

  const showPartRows = (part: PlannedPart, anchor?: Element): void => {
    const dataset = datasetOfPart(page?.definition, part.id);
    const ref: TraceRef | null = dataset === null ? { part: part.id, slot: 'value', key: {} } : null;
    rowsFor(ref, dataset, `Rows of ${partName(part)}`, partName(part), part.id, anchor === undefined ? filters.body() : filtersAt(anchor));
  };

  const onLink = (href: string): void => {
    confirmDialog(root, {
      title: 'Open this link in your browser?',
      body: h('p', null, h('code', { class: 'dc-path' }, href)),
      confirmLabel: 'Open in browser',
      onConfirm: async () => {
        await host.openUrl(href);
      },
    });
  };

  /** Copy part link: says it was copied, or why not (and then holds the link so it can be copied by hand). */
  const copyPartLink = async (part: PlannedPart): Promise<void> => {
    const link = partLink(part);
    if (link === null) {
      toast('error', PART_LINK_NO_NAME);
      return;
    }
    const copied = await host.writeClipboard(link);
    if (copied) toast('success', PART_LINK_COPIED);
    else toast('error', PART_LINK_NO_CLIPBOARD, link);
    sayAgain(copied ? PART_LINK_COPIED : PART_LINK_NO_CLIPBOARD);
  };

  /** The part's formulas, in words and as written, from its menu. */
  let formulaCard: FormulaCard | null = null;
  const showFormula = (part: PlannedPart, anchor: HTMLElement): void => {
    formulaCard?.close();
    formulaCard = openFormulaCard({
      host: root,
      anchor,
      layout,
      heading: partName(part),
      rows: formulaRowsOf(page?.definition, part.id, formulaReasons),
      onClosed: () => {
        formulaCard = null;
      },
    });
  };

  /**
   * A press on a number. A bar, a slice or a table cell filters the page by what it shows (a second press undoes it;
   * AD-D12); everything else, and the menu of a bar (right click, the menu key, Shift+click, a tap on a touch screen),
   * offers the trace and the rows too, so the two never fight.
   */
  const onMark = (button: HTMLButtonElement, mark: SceneMark, part: PlannedPart, how: 'press' | 'menu'): void => {
    watch?.touch(part.id);
    // A step with filters of its own is held as the agent set it: a press there traces.
    const targets = button.closest('.dc-story-step[data-filtered]') === null ? filters.targetsOf(mark.ref, mark.value) : [];
    // Comments are pinned on the dashboard only; the Story view's numbers trace and filter as before.
    const canComment = !showingStory;
    if (targets.length === 0 && !(how === 'menu' && canComment)) {
      openTrace(button, mark, part);
      return;
    }
    if (how === 'press' && !coarse && targets.length > 0) {
      const first = targets[0];
      if (first !== undefined) filters.toggle(first);
      return;
    }
    openMenu(
      button,
      [
        ...targets.map((target, i) => ({ id: `filter-${i}`, label: filters.menuLabel(target) })),
        ...(targets.length > 0 ? [{ separator: true as const }] : []),
        { id: 'trace', label: 'Where this number comes from' },
        { id: 'rows', label: 'Show rows' },
        ...(canComment ? [{ id: 'comment', label: 'Comment' }] : []),
      ],
      (id) => {
        if (id.startsWith('filter-')) {
          const target = targets[Number(id.slice(7))];
          if (target !== undefined) filters.toggle(target);
        } else if (id === 'trace') openTrace(button, mark, part);
        else if (id === 'comment') pins.compose(part, mark);
        else showPointRows(mark, part, filtersAt(button));
      },
    );
  };
  /** What a press on this number does, for its tooltip and a screen reader; null when it opens the trace. */
  const markHint = (mark: SceneMark): string | null => {
    const target = filters.targetsOf(mark.ref, mark.value)[0];
    return target === undefined ? null : filters.menuLabel(target);
  };
  const showPointRows = (mark: SceneMark, part: PlannedPart, under: Record<string, FilterValue>): void => rowsFor(mark.ref, null, `Rows behind ${mark.value}`, `${partName(part)} · ${mark.label}`, part.id, under);

  const onMenu = (part: PlannedPart, id: PartMenuId, anchor: HTMLElement): void => {
    watch?.touch(part.id);
    if (id === 'copy-link') {
      void copyPartLink(part);
      return;
    }
    if (id === 'show-rows') {
      showPartRows(part, anchor);
      return;
    }
    if (id === 'formula') {
      showFormula(part, anchor);
      return;
    }
    // The same part can sit on two story steps: take the number from the step whose menu this is.
    const step = anchor.closest('.dc-story-step');
    const button = marksOf(part.id).find((b) => (step === null || step.contains(b)) && markOf(b)?.ref.slot === 'value');
    const mark = button ? markOf(button) : undefined;
    if (button && mark) openTrace(button, mark, part);
  };

  // ---------------------------------------------------------------- drawing what is in view first
  // The parts in view (and a quarter of a screen either side) draw at once; the others draw one per idle moment, so every
  // part is drawn soon (a screen reader reads them all) without holding up the first screen.
  const nearby = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const id = entry.target instanceof HTMLElement ? entry.target.dataset.part : undefined;
        if (id !== undefined) cards.get(id)?.setNear(entry.isIntersecting);
        followTrace();
      }
    },
    { root: scroll, rootMargin: '25% 0px' },
  );
  let idle: (() => void) | null = null;
  const drainLater = (): void => {
    if (idle !== null || disposed) return;
    idle = whenIdle(() => {
      idle = null;
      for (const card of cards.values()) {
        if (card.drawNow()) {
          followTrace();
          drainLater();
          return;
        }
      }
    });
  };
  scope.add(() => {
    nearby.disconnect();
    idle?.();
  });

  // ---------------------------------------------------------------- drawing the plan
  const paintScreen = (text: string, actions: HTMLElement[], tone: 'muted' | 'error' = 'muted'): void => {
    screen.hidden = false;
    screen.dataset.tone = tone;
    screen.replaceChildren(h('p', { class: 'dc-data-screen-text', role: tone === 'error' ? 'alert' : null }, text), ...(actions.length > 0 ? [h('div', { class: 'dc-row-actions' }, ...actions)] : []));
  };

  const clearCards = (): void => {
    for (const card of cards.values()) {
      nearby.unobserve(card.el);
      card.dispose();
    }
    cards.clear();
    for (const entry of savedTables.values()) entry.table.dispose();
    savedTables.clear();
  };

  const draw = (): void => {
    checks.holdAsk(page?.datasets.some((one) => one.status === 'refreshing') === true);
    drawView();
    syncView();
    watch?.paint();
    followTrace();
    pins.place();
    paintActionsLater();
  };
  const drawView = (): void => {
    if (disposed) return;
    root.dataset.phase = phase.kind;
    if (phase.kind !== 'ready' || page === null) {
      clearCards();
      grid.style.height = '0px';
      filtersSlot.hidden = true;
      note.hidden = true;
      if (phase.kind === 'loading') {
        screen.hidden = false;
        screen.dataset.tone = 'muted';
        screen.replaceChildren(loadingRow('Loading the data page…'));
        say('Loading the data page.');
      } else if (phase.kind === 'gone') {
        paintScreen(DATA_GONE_MESSAGE, [btn({ label: 'Back to the list', variant: 'outline', size: 'sm', icon: 'back', onClick: () => ctx.onBack() }).el]);
        say(DATA_GONE_MESSAGE);
      } else if (phase.kind === 'error') {
        paintScreen(phase.message, [btn({ label: 'Try again', variant: 'outline', size: 'sm', onClick: () => void load() }).el, btn({ label: 'Back to the list', variant: 'ghost', size: 'sm', onClick: () => ctx.onBack() }).el], 'error');
        say(phase.message);
      }
      return;
    }
    if (width <= 0) return;
    plan = planDataView({ slug, title: page.title, definition: page.definition, results: results === null ? null : [...results.values()], width, locale: locale(), timeZone, touch: coarse });
    // The plan's fingerprint (a hash, no data text): the parity scenario holds it to the check document's own.
    root.dataset.plan = planFingerprint(plan);

    // Header: title, the page's As of, Stale, the filters as they are set.
    if (title.textContent !== plan.header.title) title.textContent = plan.header.title;
    title.title = plan.header.title;
    asOf.hidden = plan.header.asOf === null;
    asOf.textContent = plan.header.asOf ?? '';
    // Refreshing, else Stale: the numbers on show stay either way, with their As of beside the chip.
    const chip = pageChip(page.datasets, plan.header.staleChip);
    stale.hidden = chip === null;
    stale.textContent = chip?.label ?? '';
    stale.dataset.tone = chip?.tone ?? 'warning';
    stale.title = chip?.title ?? '';
    // The filters are the bar's own (filters-bar.ts): the plan's chips only know the agent's defaults. They stay in Story
    // (the steps draw the same numbers) and go with the parts when there are none to narrow.
    filtersSlot.hidden = plan.empty !== null;
    filtersSlot.toggleAttribute('inert', broken !== null);

    // data.json can't be drawn and there is no good page to show under it: the sentence, and the agent to fix it.
    root.dataset.broken = String(broken !== null);
    // The last good page under a broken data.json is a picture of before: dimmed, and nothing in it acts.
    grid.toggleAttribute('inert', broken !== null);
    if (broken !== null && pageProblemsOf(page.warnings).blocked !== null) {
      clearCards();
      grid.style.height = '0px';
      filtersSlot.hidden = true;
      paintScreen(broken, fixActions(), 'error');
      say(broken);
      return;
    }

    // The page with nothing to lay out says why, with one way forward.
    if (plan.empty !== null) {
      clearCards();
      grid.style.height = '0px';
      // One action each: a page with no sources takes a file; one with sources but no layout asks the agent.
      // Read only (a newer Design Chamber wrote it): nothing that writes, so the chat and the folder instead of Add file….
      if (readOnly() && plan.empty.kind === 'no-sources') {
        paintScreen('No data yet. A newer Design Chamber wrote this page, so files can’t be added here.', [
          btn({ label: 'Continue in chat', variant: 'outline', size: layout === 'phone' ? 'default' : 'sm', icon: 'chat', onClick: () => void continueChat() }).el,
          ...(layout === 'phone' ? [] : [btn({ label: 'Show in folder', variant: 'ghost', size: 'sm', onClick: () => void revealDesign(slug) }).el]),
        ]);
        say('No data yet.');
        return;
      }
      const action =
        plan.empty.kind === 'no-sources'
          ? btn({ label: 'Add file…', variant: 'default', emphasis: 'primary', size: layout === 'phone' ? 'default' : 'sm', icon: 'plus', onClick: () => pickFile() }).el
          : btn({ label: 'Ask the agent', variant: 'outline', size: layout === 'phone' ? 'default' : 'sm', icon: 'chat', onClick: () => void continueChat() }).el;
      paintScreen(plan.empty.message, [action]);
      if (plan.empty.kind === 'no-parts') void paintFirstRows();
      say(plan.empty.message);
      return;
    }
    screen.hidden = true;

    // The parts, each at its box: a card per part, kept across plans so nothing redraws that did not change.
    grid.style.height = `${plan.height}px`;
    const seen = new Set<string>();
    for (const part of plan.parts) {
      seen.add(part.id);
      const result = results?.get(part.id) ?? null;
      const tableData = editableTableOf(result) ?? emptyEditableTableOf(result, page.definition);
      const datasetId = tableData !== null && typeof tableData.dataset === 'string' && DATA_ID_PATTERN.test(tableData.dataset) ? tableData.dataset : null;
      if (tableData !== null && datasetId !== null) {
        const existing = savedTables.get(part.id);
        if (existing !== undefined && existing.dataset !== datasetId) {
          existing.table.dispose();
          savedTables.delete(part.id);
        }
        let entry = savedTables.get(part.id);
        if (entry === undefined) {
          const card = cards.get(part.id);
          if (card !== undefined) {
            nearby.unobserve(card.el);
            card.dispose();
            cards.delete(part.id);
          }
          const table = createSavedTable(part, tableData, {
            host: root,
            slug,
            dataset: datasetId,
            layout,
            coarse,
            locale: () => locale(),
            timeZone,
            definition: () => page?.definition,
            filters: () => JSON.stringify(asked()),
            canEdit: () => (readOnly() ? 'Update Design Chamber to change this data page.' : null),
            hasFormula: (id) => formulaIdsOf(page?.definition, id).length > 0,
            onMenu,
            editing: editor,
            onChanged: () => {
              watch?.touch(part.id);
              if (!disposed && phase.kind === 'ready' && broken === null) void query(null);
            },
            say: sayAgain,
          });
          entry = { table, dataset: datasetId };
          savedTables.set(part.id, entry);
          grid.append(table.el);
        }
        entry.table.update(part, tableData);
        continue;
      }
      const existingTable = savedTables.get(part.id);
      if (existingTable !== undefined) {
        existingTable.table.dispose();
        savedTables.delete(part.id);
      }
      let card = cards.get(part.id);
      if (card === undefined) {
        card = createPartCard(part, { ...cardDeps(), editing: editor });
        cards.set(part.id, card);
        grid.append(card.el);
        nearby.observe(card.el);
      }
      card.update(part, plan.header, results?.get(part.id)?.data ?? null);
    }
    for (const [id, card] of cards) {
      if (seen.has(id)) continue;
      nearby.unobserve(card.el);
      card.dispose();
      cards.delete(id);
    }
    for (const [id, entry] of savedTables) {
      if (seen.has(id)) continue;
      entry.table.dispose();
      savedTables.delete(id);
    }
    if ([...cards.values()].some((card) => card.waiting())) drainLater();
    const left = plan.omitted.parts;
    note.hidden = left === 0;
    note.textContent = left === 0 ? '' : omittedNote(left);
    say(`${viewStatus(plan)} ${filters.sentence()}`.trim());
  };

  // ---------------------------------------------------------------- what the service says about data.json
  const ask = async (text: string): Promise<void> => {
    try {
      await flows.ask(slug, { text, link: linkNow() });
    } catch (error) {
      void host.toast({ kind: 'error', message: `Couldn’t open the chat. ${errorText(error)}` });
    }
  };
  const size = layout === 'phone' ? 'default' : 'sm';
  /** A data.json that can't be drawn: the agent fixes it; Show in folder on a computer, to look at it. */
  const fixActions = (): HTMLElement[] => [
    btn({ label: 'Ask the agent to fix it', variant: 'outline', size, icon: 'chat', onClick: () => void ask(`data.json on this data page can’t be drawn: ${broken ?? 'it can’t be read.'} Please fix it.`) }).el,
    ...(layout === 'phone' ? [] : [btn({ label: 'Show in folder', variant: 'ghost', size, onClick: () => void revealDesign(slug) }).el]),
  ];
  const paintProblems = (): void => {
    const read = pageProblemsOf(page?.warnings);
    const dimmed = broken !== null && page !== null && read.blocked === null;
    if (dimmed && broken !== null) {
      problems.hidden = false;
      problems.dataset.tone = 'error';
      problems.replaceChildren(...bannerWithActions('error', 'This page can’t be drawn right now', [h('p', null, broken), h('p', null, 'What it showed last is dimmed below.')], fixActions()));
      return;
    }
    if (broken !== null || read.notices.length === 0) {
      problems.hidden = true;
      problems.replaceChildren();
      return;
    }
    // One quiet line with a count; Show opens the sentences. Dismissed for this session, unless a newer build wrote the
    // page (read only matters while it is open). New warnings come back.
    const key = `${slug}\n${read.newer}\n${read.notices.join('\n')}`;
    if (!read.newer && dismissedNotices.has(key)) {
      problems.hidden = true;
      problems.replaceChildren();
      return;
    }
    problems.hidden = false;
    problems.dataset.tone = read.newer ? 'info' : 'warning';
    const count = read.notices.length + read.more;
    const listId = `dc-data-problems-${slug}`;
    const list = h('ul', { class: 'dc-data-problem-list', id: listId, hidden: !noticesOpen }, ...read.notices.map((line) => h('li', null, line)), ...(read.more > 0 ? [h('li', null, `And ${read.more} more.`)] : []));
    const title = read.newer ? 'Read only here' : 'Some of data.json was left out';
    const toggle = h(
      'button',
      { type: 'button', class: 'dc-data-problems-toggle', 'aria-expanded': String(noticesOpen), 'aria-controls': listId },
      h('span', { class: 'dc-banner-more-chev', 'aria-hidden': 'true' }),
      h('span', { class: 'dc-data-problems-title' }, title),
      h('span', { class: 'dc-data-problems-count' }, `${count} ${count === 1 ? 'note' : 'notes'}`),
    );
    toggle.addEventListener('click', () => {
      noticesOpen = !noticesOpen;
      toggle.setAttribute('aria-expanded', String(noticesOpen));
      foldBlock(list, noticesOpen);
    });
    const close = read.newer
      ? null
      : iconBtn({
          icon: 'close',
          size: 'sm',
          label: 'Dismiss these notes',
          onClick: () => {
            dismissedNotices.add(key);
            paintProblems();
            // Focus would fall out of the page with the notice: the bar's back button keeps it here.
            header.querySelector<HTMLElement>('button')?.focus();
          },
        });
    problems.replaceChildren(h('div', { class: 'dc-data-problems-line' }, toggle, close), list);
  };

  /** A page with sources but no layout yet: its first file's first rows, so there is something to look at. */
  let firstRowsSeq = 0;
  const paintFirstRows = async (): Promise<void> => {
    const dataset = page?.datasets[0];
    if (dataset === undefined) return;
    firstRowsSeq += 1;
    const mine = firstRowsSeq;
    try {
      const rows = await client.call('POST /data/:slug/rows', { params: { slug }, body: { dataset: dataset.id, filters: {}, offset: 0, limit: 8 } });
      if (disposed || mine !== firstRowsSeq || screen.hidden || plan?.empty?.kind !== 'no-parts') return;
      const columns = rows.columns.slice(0, 8);
      // Each cell as the file wrote it: the file's own text when the service sends it ("10.00", "20/12/2026"), else a
      // number with its column's decimals.
      const sample = rows.rows.slice(0, 8);
      const decimals = columns.map((_, i) => columnDecimals(sample.map((row) => row[i])));
      const cell = (r: number, value: RowValue | undefined, type: ColumnType, i: number): string =>
        firstRowsCell(fileTextOf(rows, r, i), value, type, { decimals: decimals[i] ?? 0, locale: locale(), timeZone });
      const table = h(
        'table',
        { class: 'dc-data-first-table' },
        h('thead', null, h('tr', null, ...columns.map((c) => h('th', { scope: 'col', 'data-type': c.type }, c.name)))),
        h('tbody', null, ...sample.map((row, r) => h('tr', null, ...columns.map((c, i) => h('td', { 'data-type': c.type }, cell(r, row[i], c.type, i)))))),
      );
      const card = h(
        'section',
        { class: 'dc-data-first' },
        h('p', { class: 'dc-data-first-title' }, `${dataset.title}: the first ${Math.min(8, rows.rows.length)} of ${rows.total.toLocaleString(locale())} rows`),
        h('div', { class: 'dc-data-first-scroll', role: 'region', 'aria-label': `The first rows of ${dataset.title}`, tabindex: '0' }, table),
        h('div', { class: 'dc-row-actions' }, btn({ label: 'Ask the agent to build the page', variant: 'default', emphasis: 'primary', size, icon: 'chat', onClick: () => void ask('Build this data page from its sources: the headline numbers, a chart or two and a table.') }).el),
      );
      // The card's own action replaces the screen's.
      screen.querySelector('.dc-row-actions')?.remove();
      screen.append(card);
    } catch {
      // The screen's own Ask the agent stays: the rows are a nice-to-have.
    }
  };

  // ---------------------------------------------------------------- reading the page and its results
  const merge = (answer: readonly PartResult[], only: readonly string[] | null): void => {
    const next = new Map(only === null ? [] : (results ?? new Map<string, PartResult>()));
    for (const result of Array.isArray(answer) ? answer : []) {
      if (typeof result?.part === 'string' && (only === null || only.includes(result.part))) next.set(result.part, result);
    }
    results = next;
    answers.clear();
  };

  /** Every part, or only `parts`; the old numbers stay on show until the new ones arrive. */
  let fullSeq = 0;
  /** What every question about the numbers carries: the filters and the bars clicked. */
  const asked = (): { filters: Record<string, FilterValue>; clicks?: { column: string; value: string }[] } => ({ filters: filters.body(), ...(filters.clicked() ? { clicks: filters.clicks() } : {}) });
  const query = async (parts: readonly string[] | null): Promise<void> => {
    const seq = loadSeq;
    // Asked now: a change still waiting its turn is in this question.
    if (parts === null) clearTimeout(queryTimer);
    // A newer question for the whole page makes this one's answer old, however it ends.
    if (parts === null) fullSeq += 1;
    const mine = fullSeq;
    let answered = false;
    const settled = (): void => {
      if (mine === fullSeq) delete root.dataset.refreshing;
    };
    try {
      const answer = await client.call('POST /data/:slug/query', { params: { slug }, body: { ...asked(), view: 'dashboard', ...(parts === null ? {} : { parts: [...parts] }) } });
      if (disposed || seq !== loadSeq || mine !== fullSeq) return;
      merge(answer.results, parts);
      answered = true;
      filters.setAnswer(answer);
      formulaReasons = new Map((Array.isArray(answer.formulas) ? answer.formulas : []).filter((f) => typeof f?.id === 'string').map((f) => [f.id, typeof f.reason === 'string' ? f.reason : null]));
      whyMissing.clear();
      missingRun += 1;
      for (const result of results?.values() ?? []) {
        if (result.state !== 'ok' || result.data?.kind !== 'number' || result.data.value !== null) continue;
        const why = reasonSentence(formulaReasons.get(valueFormulaOf(page?.definition, result.part) ?? '') ?? '');
        if (why !== null) whyMissing.set(result.part, why);
      }
    } catch (error) {
      if (disposed || seq !== loadSeq || mine !== fullSeq) return;
      if (isServiceError(error, 'not-found')) {
        phase = { kind: 'gone' };
      } else {
        const kept = parts === null && results !== null;
        // Each part with no numbers to keep (or a retried one that failed again) says so, with Try again. That counts as
        // loaded, so a part the agent just added isn't waited for while it plays.
        const failed: PartResult[] = (plan?.parts ?? [])
          .filter((p) => (parts === null ? results?.has(p.id) !== true : parts.includes(p.id)))
          .map((p) => ({ part: p.id, state: 'error', message: `${QUERY_FAILED} ${errorText(error)}`, asOf: null, stale: false, data: null }));
        merge(failed, failed.map((r) => r.part));
        if (kept) void host.toast({ kind: 'error', message: `${QUERY_FAILED} The numbers on show are from before. ${errorText(error)}` });
      }
    }
    settled();
    draw();
    watch?.contentReady();
    present?.update();
    if (answered) void explainMissing();
  };

  /** A headline number that can't be worked out says why on its card. A named formula's reason is in the answer; any other is in the number's trace. */
  let missingRun = 0;
  const explainMissing = async (): Promise<void> => {
    missingRun += 1;
    const run = missingRun;
    const missing = [...(results?.values() ?? [])].filter((r) => r.state === 'ok' && r.data?.kind === 'number' && r.data.value === null && !whyMissing.has(r.part)).slice(0, WHY_ASKED_MAX);
    for (const { part } of missing) {
      try {
        const answer = await client.call('POST /data/:slug/trace', { params: { slug }, body: { ref: { part, slot: 'value', key: {} }, filters: filters.body() } });
        if (disposed || run !== missingRun) return;
        const why = reasonOfTrace(answer.shown);
        if (why === null) continue;
        whyMissing.set(part, why);
        draw();
      } catch {
        // The card keeps its plain "n/a"; its trace can still be opened, and says what went wrong.
        if (disposed || run !== missingRun) return;
      }
    }
  };

  let openRuleAsked = false;
  const load = async (): Promise<void> => {
    loadSeq += 1;
    const seq = loadSeq;
    if (page === null) {
      phase = { kind: 'loading' };
      draw();
    }
    try {
      const answer = await client.call('GET /data/:slug', { params: { slug } });
      if (disposed || seq !== loadSeq) return;
      const read = pageProblemsOf(answer.warnings);
      broken = read.blocked;
      // A data.json that can't be drawn keeps the last good page on show (dimmed); there are no numbers to ask for.
      if (broken === null || page === null || pageProblemsOf(page.warnings).blocked !== null) {
        noticeLost(page, answer);
        // Before it is drawn: what the agent added waits its turn (never on the first reading of the page).
        if (broken !== null) watch?.stop();
        else if (page !== null) watch?.save(page.definition, answer.definition);
        page = answer;
      } else watch?.stop();
      repaintPaletteIfChanged();
      filters.setDefinition(page.definition);
      filters.setSource(page);
      pins.setComments(answer.comments);
      phase = { kind: 'ready' };
      paintProblems();
      paintSourcesButton();
      sources?.paint();
      if (broken !== null) {
        openRuleAsked = true;
        delete root.dataset.refreshing;
        draw();
        return;
      }
    } catch (error) {
      if (disposed || seq !== loadSeq) return;
      phase = isServiceError(error, 'not-found') ? { kind: 'gone' } : page === null ? { kind: 'error', message: `${LOAD_FAILED} ${errorText(error)}` } : phase;
      draw();
      return;
    }
    draw();
    // The user's own rule for this page (off to start with): asked once, when the page opens, never on a later read.
    if (!openRuleAsked && locked() === null) refreshOnOpen(slug, page);
    openRuleAsked = true;
    // The filters the user left on this page are read first, so the first numbers are the ones they were looking at.
    await filters.ready;
    if (disposed || seq !== loadSeq) return;
    await query(null);
  };

  const onAction = (part: PlannedPart, action: PartAction): void => {
    if (action === 'retry') void query([part.id]);
    else if (action === 'reset-filters') filters.reset();
    else if (action === 'show-rows') showPartRows(part);
    else if (action === 'review') openSources();
    else if (action === 'stop' || action === 'stop-all') void stopLoading(part);
    else void continueChat();
  };

  // ---------------------------------------------------------------- size and changes
  let frame = 0;
  const measure = (): void => {
    frame = 0;
    const next = Math.round(scroll.clientWidth);
    if (next === width || next <= 0) return;
    width = next;
    hideTip();
    draw();
  };
  const resize = new ResizeObserver(() => {
    if (frame === 0) frame = requestAnimationFrame(measure);
  });
  resize.observe(scroll);
  scope.add(() => {
    resize.disconnect();
    cancelAnimationFrame(frame);
  });

  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  scope.add(
    feed.subscribe((batch) => {
      const action = changeAction(batch, slug);
      if (action === 'gone') {
        loadSeq += 1;
        phase = { kind: 'gone' };
        trace?.close();
        draw();
      } else if (action === 'reload') {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => void load(), 150);
      }
    }),
  );
  scope.add(() => clearTimeout(reloadTimer));

  // ---------------------------------------------------------------- sources and adding a file
  let sources: SourcesPanel | null = null;
  /** Sources whose refresh was lost to a service restart, until they are asked again or get new rows. */
  const lost = new Set<string>();
  const noticeLost = (before: DataPageResponse | null, after: DataPageResponse): void => {
    for (const id of [...lost]) {
      const now = after.datasets.find((one) => one.id === id);
      if (now === undefined || now.acceptedAt !== before?.datasets.find((one) => one.id === id)?.acceptedAt || after.runs.some((run) => run.datasets.some((one) => one.id === id))) lost.delete(id);
    }
    const gone = before === null ? [] : lostRuns(before, after);
    if (gone.length === 0) return;
    for (const id of gone) lost.add(id);
    void host.toast({ kind: 'info', message: RESTARTED_LINE });
  };
  const paintSourcesButton = (): void => {
    const line = page === null ? '' : sourcesHeadLine(page.datasets);
    sourcesButton.setAttribute('aria-label', line === '' ? 'Sources' : `Sources: ${line}`);
    sourcesButton.title = line === '' ? 'Sources' : `Sources: ${line}`;
    sourcesButton.dataset.attention = String(page !== null && page.datasets.some((d) => sourceNeedsAttention(d.status)));
  };
  /** A route answered the page as it is now: draw it, ask for its numbers again, and let the panel follow. */
  const pageChanged = (next: DataPageResponse): void => {
    if (disposed) return;
    noticeLost(page, next);
    watch?.own(page?.definition, next.definition);
    page = next;
    repaintPaletteIfChanged();
    filters.setDefinition(next.definition);
    filters.setSource(next);
    broken = pageProblemsOf(next.warnings).blocked;
    phase = { kind: 'ready' };
    paintProblems();
    paintSourcesButton();
    sources?.paint();
    draw();
    if (broken === null) void query(null);
  };
  const openSources = (): void => {
    if (sources !== null) return;
    sourcesButton.setAttribute('aria-expanded', 'true');
    sources = openSourcesPanel({
      host: root,
      slug,
      layout,
      page: () => page,
      onChanged: pageChanged,
      onAddFile: () => pickFile(),
      locked,
      lost: () => lost,
      onContinue: () => void continueChat(),
      onClosed: () => {
        sources = null;
        sourcesButton.setAttribute('aria-expanded', 'false');
        // The panel gives focus back to what opened it; from the ⋯ menu that is the menu button.
      },
    });
  };
  const addFile = (file: File): void => {
    if (locked() !== null) return;
    const accepted = acceptDataFile(file.name, file.size);
    if (!accepted.ok) {
      void host.toast({ kind: 'error', message: accepted.message, dismiss: true });
      return;
    }
    addSheet = openAddFileSheet({
      host: root,
      layout,
      slug,
      file,
      format: accepted.format,
      baseSha: () => page?.definitionSha ?? '',
      onAdded: (next, name) => {
        if (disposed) return;
        pageChanged(next);
        notice.show({
          title: addedLine(name),
          undoLabel: 'Ask the agent',
          onUndo: async () => {
            try {
              await flows.ask(slug, { text: `I added ${shownName(name)} to this data page. Use it.`, link: linkNow() });
            } catch (error) {
              void host.toast({ kind: 'error', message: `Couldn’t open the chat. ${errorText(error)}` });
            }
          },
        });
      },
    });
  };
  const pickFile = (): void => {
    if (locked() !== null) return;
    picker.value = '';
    picker.click();
  };
  scope.listen(picker, 'change', () => {
    const file = picker.files?.[0];
    if (file) addFile(file);
  });

  // A file dragged over the page: the page says it will take it; dropped, it opens the import preview.
  let dragDepth = 0;
  const canDrop = (event: DragEvent): boolean => dragCarriesData(event) && phase.kind === 'ready' && broken === null && !readOnly() && ctx.mode === 'edit';
  scope.listen(root, 'dragenter', (event) => {
    if (!(event instanceof DragEvent) || !canDrop(event)) return;
    event.preventDefault();
    dragDepth += 1;
    dropCover.hidden = false;
    root.dataset.dropOver = 'true';
  });
  scope.listen(root, 'dragover', (event) => {
    if (!(event instanceof DragEvent) || !canDrop(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  const endDrag = (): void => {
    dragDepth = 0;
    dropCover.hidden = true;
    delete root.dataset.dropOver;
  };
  scope.listen(root, 'dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) endDrag();
  });
  scope.listen(root, 'drop', (event) => {
    endDrag();
    if (!(event instanceof DragEvent) || !canDrop(event)) return;
    event.preventDefault();
    const one = pickOneFile(filesOf(event.dataTransfer));
    if (one.kind === 'many') void host.toast({ kind: 'error', message: one.message, dismiss: true });
    else if (one.kind === 'one') addFile(one.file);
  });

  // ---------------------------------------------------------------- Story, Present and Read aloud (WP-D6)
  const noop = (): void => undefined;
  /** The source a part waits on while it loads, and the run Stop would end: the same runs, and the same Stop, as Sources. */
  const loadingOf = (part: PlannedPart): { title: string; run: ReturnType<typeof runOfSource> } | null => {
    const source = loadingSourceOf(part, page?.datasets ?? [], page?.definition);
    if (source === null) return null;
    const stoppable = locked() === null && liveKinds[source.kind === 'web' ? 'web' : 'agent'];
    return { title: source.title, run: stoppable ? runOfSource(page?.runs ?? [], source.id) : null };
  };
  const partAction = (part: PlannedPart): PartAction | null => {
    const dataset = datasetOfPart(page?.definition, part.id);
    const status = dataset === null ? null : (page?.datasets.find((one) => one.id === dataset)?.status ?? null);
    const loading = loadingOf(part);
    return partActionFor(part, status, loading === null ? null : { stops: loading.run?.going ?? 0 });
  };
  const partWords = (part: PlannedPart): string | null => {
    const loading = loadingOf(part);
    return loading === null ? null : loadingWords(loading.title);
  };
  const stopLoading = async (part: PlannedPart): Promise<void> => {
    const running = loadingOf(part)?.run;
    if (!running) return;
    try {
      await client.call('DELETE /data/:slug/refresh/:runId', { params: { slug, runId: running.run.id } });
    } catch (error) {
      toast('error', `Couldn’t stop the refresh. ${errorText(error)}`);
    }
    void load();
  };
  const cardDeps = (): PartCardDeps => ({ layout, coarse, locale: locale(), timeZone, onMark, hasFormula: (id) => formulaIdsOf(page?.definition, id).length > 0, whyMissing: (id) => whyMissing.get(id) ?? null, markHint, partAction, partWords, onAction, onMenu, onHint: showTip, onLink });

  /** The numbers as one list, the same array until they change (the Story view asks the service again for a new one). */
  let listedFor: Map<string, PartResult> | null = null;
  let listedResults: PartResult[] | null = null;
  const resultList = (): PartResult[] | null => {
    if (results !== listedFor) {
      listedFor = results;
      listedResults = results === null ? null : [...results.values()];
    }
    return listedResults;
  };

  // ---------------------------------------------------------------- a story step's filters
  // A step with no usable id can't be asked about, so it is drawn (and said) as the page is.
  const stepOwn = (step: StoryStepRef | null): Record<string, FilterValue> => (step === null || step.id === null ? {} : stepOwnFilters(page?.definition, step.filters));
  const stepRefAt = (index: number): StoryStepRef | null => storyStepsOf(page?.definition)[index] ?? null;
  /** The filters of what was pressed: the page's, with the step's own on top when it sits on a story step. */
  const filtersAt = (el: Element): Record<string, FilterValue> => {
    const at = el.closest('.dc-story-step[data-filtered]')?.getAttribute('data-step');
    return { ...filters.body(), ...(at === null || at === undefined ? {} : stepOwn(stepRefAt(Number(at)))) };
  };
  /** What the service refused of each step's filters, from its last answer. Kept while the next answer is on its way. */
  const refusals = new Map<string, { rejected: Record<string, string>; options: FilterOptions }>();
  const refusalKey = (stepId: string, own: Record<string, FilterValue>): string => `${stepId}|${JSON.stringify(own)}`;
  /**
   * Chips worded as the bar words them, for a step's own values: a refused one warns, and is never shown as on. Until the
   * service has answered, a chip holds its place unseen.
   */
  const ownChips = (step: StoryStepRef | null, own: Record<string, FilterValue>): (FilterChip & { pending: boolean })[] => {
    const refusal = step?.id == null ? undefined : refusals.get(refusalKey(step.id, own));
    return stepChipsOf({ defs: filterDefsOf(page?.definition), own, columns: columnIndexOf(page?.definition), options: refusal?.options ?? {}, rejected: refusal?.rejected ?? {} }).map((chip) => ({ ...chip, pending: refusal === undefined }));
  };
  const stepFilters = (step: StoryStepRef) => {
    const own = stepOwn(step);
    return { filtered: Object.keys(own).length > 0, chips: ownChips(step, own) };
  };
  /** Present has no filter bar, so a slide says everything it is drawn under. */
  const slideFilters = (step: StoryStepRef | null) => {
    const own = stepOwn(step);
    const shown = chipsInUse(filters.chips()).filter((chip) => !(chip.kind !== 'click' && Object.hasOwn(own, chip.id)));
    return { filtered: Object.keys(own).length > 0, chips: [...shown, ...ownChips(step, own)] };
  };

  /** The service's answers by view, kept until the numbers change: a story step's words, its numbers and Read aloud share them. */
  type Answer = { lines: ScriptItem[]; results: PartResult[] };
  const answers = new Map<string, Promise<Answer>>();
  const answerFor = (key: string, body: { view: 'dashboard' } | { view: 'story'; step: string }): Promise<Answer> => {
    const hit = answers.get(key);
    if (hit !== undefined) return hit;
    const question = asked();
    const own = body.view === 'story' ? stepOwn(storyStepsOf(page?.definition).find((one) => one.id === body.step) ?? null) : {};
    if (body.view === 'story') Object.assign(question, { filters: { ...question.filters, ...own } });
    const run = client.call('POST /data/:slug/query', { params: { slug }, body: { ...question, ...body } }).then((answer) => {
      const lines: ScriptItem[] = [];
      for (const line of Array.isArray(answer.readAloud) ? answer.readAloud.slice(0, 1_000) : []) {
        if (typeof line?.text === 'string' && (line.part === null || typeof line.part === 'string')) lines.push({ part: line.part, text: line.text });
      }
      if (body.view === 'story' && Object.keys(own).length > 0) {
        const rejected: Record<string, string> = {};
        for (const one of Array.isArray(answer.rejected) ? answer.rejected : []) if (typeof one?.message === 'string' && Object.hasOwn(own, one.filter)) rejected[one.filter] = one.message;
        refusals.set(refusalKey(body.step, own), { rejected, options: answer.filterOptions ?? {} });
      }
      return { lines, results: Array.isArray(answer.results) ? answer.results : [] };
    });
    answers.set(key, run);
    run.catch(() => answers.delete(key));
    return run;
  };
  const scriptFor = (key: string, body: { view: 'dashboard' } | { view: 'story'; step: string }): Promise<ScriptItem[]> => answerFor(key, body).then((answer) => answer.lines);
  const stepScript = (stepId: string): Promise<ScriptItem[]> => scriptFor(`story:${stepId}`, { view: 'story', step: stepId });
  const stepResults = (stepId: string): Promise<PartResult[]> => answerFor(`story:${stepId}`, { view: 'story', step: stepId }).then((answer) => answer.results);

  const ensureStory = (): StoryView => {
    if (story === null) {
      story = createStoryView({ cardDeps: cardDeps(), stepScript, stepResults, stepFilters, onStep: hideTip, onAsk: () => void ask(NO_STORY_ASK) });
      scroll.after(story.el);
    }
    return story;
  };

  /** The page can be drawn as a story: it is ready, not broken, and has something laid out. */
  const canShowStory = (): boolean => phase.kind === 'ready' && page !== null && plan !== null && plan.empty === null && pageProblemsOf(page.warnings).blocked === null;

  /** Shows the view that is chosen: the Story view in place of the dashboard's scroll area, or the dashboard (and its screens). */
  const syncView = (): void => {
    const want = viewName === 'story' && canShowStory();
    if (want !== showingStory) {
      readAloud?.stop();
      trace?.close();
      hideTip();
    }
    showingStory = want;
    root.dataset.view = want ? 'story' : 'dashboard';
    scroll.hidden = want;
    if (want && page !== null) {
      const view = ensureStory();
      view.update({ slug, title: page.title, definition: page.definition, results: resultList() });
    } else if (story !== null) story.el.hidden = true;
  };

  let chose = false;
  const setView = (next: DataViewName): void => {
    if (next === viewName) return;
    chose = true;
    viewName = next;
    viewTabs.update({ activeId: next });
    readAloud?.stop();
    watch?.stop();
    keepState((now) => viewStateWith(now, next));
    draw();
    if (showingStory) story?.focus();
  };
  void keptRead.then((value) => {
    if (disposed || chose) return;
    const name = viewNameOf(value);
    if (name === viewName) return;
    viewName = name;
    viewTabs.update({ activeId: name });
    draw();
  });

  // ---------------------------------------------------------------- the chart colours
  // The page's design system copy (`systemTokensCss`, the text of its `system/tokens.css`) first, else the host theme. The
  // colours are CSS variables on the window, so a theme switch or a new page repaints the drawn charts without a query.
  let hostTheme: { tokens: unknown; dark: boolean } | null = null;
  let paintedTokens: string | undefined;
  const paintPalette = (): void => {
    if (hostTheme === null) return;
    const css = page?.systemTokensCss;
    paintedTokens = css;
    const palette = dataPaletteOf({ hostTokens: hostTheme.tokens, dark: hostTheme.dark, systemTokensCss: css });
    for (const [name, value] of paletteCssVars(palette)) root.style.setProperty(name, value);
    root.dataset.scheme = palette.scheme;
    root.dataset.palette = palette.source;
  };
  /** The page was read again: the colours are worked out again only when its design system copy is not the one on show. */
  const repaintPaletteIfChanged = (): void => {
    if (page?.systemTokensCss !== paintedTokens) paintPalette();
  };
  scope.add(
    host.onReady((context) => {
      hostTheme = { tokens: context.theme?.tokens, dark: context.theme?.mode === 'dark' };
      paintPalette();
    }),
  );

  // ---------------------------------------------------------------- Read aloud
  /** The story step being read, which moves on when a step has been said. */
  let readStep = 0;
  const readParts = (): readonly PlannedPart[] => (showingStory && story !== null ? story.partsOf(readStep) : (plan?.parts ?? []));
  readAloud = createReadAloud({
    root,
    returnFocus: () => (compact ? moreButton : readButton.el),
    // The voice is looked for after the first draw, in an idle moment (it costs the page's first screen nothing), and the button shows only once there is one.
    defer: (run) => {
      let cancelIdle: () => void = noop;
      const timer = window.setTimeout(() => {
        cancelIdle = whenIdle(run);
      }, READ_ALOUD_PROBE_DELAY_MS);
      return () => {
        window.clearTimeout(timer);
        cancelIdle();
      };
    },
    load: () => {
      if (showingStory && story !== null) {
        readStep = story.current();
        const id = story.stepId(readStep);
        return id === null ? Promise.resolve([]) : stepScript(id);
      }
      return scriptFor('dashboard', { view: 'dashboard' });
    },
    next: () => {
      if (!showingStory || story === null) return Promise.resolve(null);
      const following = readStep + 1;
      const id = story.stepId(following);
      if (following >= story.steps() || id === null) return Promise.resolve(null);
      readStep = following;
      story.goTo(following);
      return stepScript(id);
    },
    onReading: (reading) => {
      if (showingStory && story !== null) story.setReading(readStep, reading === null ? false : reading.part);
      else {
        // A part being read out is shown, not left as a box.
        if (reading !== null && reading.part !== null) watch?.reach([reading.part]);
        for (const [id, card] of cards) card.el.toggleAttribute('data-reading', reading !== null && reading.part === id);
      }
    },
    nameOf: (reading) => {
      if (reading === null) return null;
      if (reading.part === null) return showingStory && story !== null ? story.titleOf(readStep) : (page?.title ?? null);
      const found = readParts().find((part) => part.id === reading.part);
      return found === undefined ? null : partName(found);
    },
    say: sayAgain,
    onChange: () => paintActions(),
  });
  root.append(readAloud.el);

  // ---------------------------------------------------------------- Present
  let pendingPresent = ctx.startIn === 'present';
  let slideCountFor: { definition: unknown; count: number } | null = null;
  const slideCount = (): number => {
    const definition = page?.definition;
    if (slideCountFor === null || slideCountFor.definition !== definition) slideCountFor = { definition, count: presentSlidesOf(definition).length };
    return slideCountFor.count;
  };
  /** Why Present can't start now, or null. */
  const presentOff = (): string | null => {
    if (phase.kind !== 'ready' || page === null || results === null) return presentReason(0, true);
    if (pageProblemsOf(page.warnings).blocked !== null) return 'Present is ready when this page can be drawn.';
    return presentReason(slideCount(), false);
  };
  const startPresentNow = (): void => {
    if (present !== null || disposed) return;
    if (phase.kind !== 'ready' || page === null || results === null) {
      // Opened to Present before the numbers are in: it starts when they are.
      pendingPresent = true;
      return;
    }
    const why = presentOff();
    if (why !== null) {
      void host.toast({ kind: 'error', message: why });
      return;
    }
    readAloud?.stop();
    trace?.close();
    hideTip();
    watch?.stop();
    present = mountDataPresent({
      surface: ctx.surface === 'page' ? 'page' : 'rail',
      slug,
      title: () => page?.title ?? 'Data page',
      definition: () => page?.definition,
      results: resultList,
      // The numbers in Present are for looking at: a press opens nothing under the stage.
      cardDeps: { ...cardDeps(), onMark: noop, onAction: noop, onMenu: noop, onHint: noop, onLink: noop },
      stepScript,
      stepResults,
      slideFilters,
      startAt: showingStory && story !== null ? story.current() : null,
      onMessage: (text) => void host.toast({ kind: 'error', message: text }),
      onExit: (index) => {
        present = null;
        syncView();
        if (showingStory) story?.goTo(index, 'instant');
        paintActions();
        pins.place();
        (compact ? moreButton : presentButton.el).focus({ preventScroll: true });
      },
    });
    if (present !== null) {
      root.append(present.el);
      paintActions();
      pins.place();
    }
  };

  // ---------------------------------------------------------------- Export
  // The ways out (documentation/features/data-pages.md "Ways out"): the page's Export button, and the same rows in the rail's
  // and the phone's ⋯. Each row is a job through the design export flow (`ui/export/export-jobs.ts`), so the notice at the top
  // shows its progress with Cancel, the saved file with Show in folder, or what went wrong with Export again. The menu says
  // "This file contains your data." itself, because the ZIP's answer has no notes of its own.
  // Whether a browser is set comes from Settings, read again after the first draw (it may have changed there).
  const cancelSettingsRead = whenIdle(() => void store.loadSettings().catch(() => undefined));
  scope.add(cancelSettingsRead);
  const browserSet = (): boolean | null => {
    const settings = store.getState().settings.data;
    return settings ? settings.chrome.path !== null : null;
  };
  let zipping = false;
  const exportInput = (): DataExportInput => ({
    phone: layout === 'phone',
    browser: browserSet(),
    busy: isBusy(slug) || zipping,
    broken: broken !== null,
    missing: page?.warnings.find((warning) => warning.code === 'data-missing')?.message ?? null,
    empty: page !== null && dashboardIsEmpty(page.definition),
    story: page !== null && storyStepsOf(page.definition).length > 0,
    datasets: (page?.datasets ?? []).map((dataset) => ({ id: dataset.id, title: dataset.title })),
    clicked: filters.clicked(),
  });
  const focusExport = (): void => (compact ? moreButton : exportButton.el).focus({ preventScroll: true });
  const exportNoticesHandle = mountExportNotices({
    slug,
    notices: exportNotices,
    // "Run check" after nothing could be drawn opens the Checks badge, where the check runs.
    onRunCheck: () => checks.el.querySelector<HTMLElement>('.dc-checks-badge')?.click(),
    focusWall: focusExport,
  });
  scope.add(() => {
    exportNoticesHandle.dispose();
    exportNotices.dispose();
  });
  /** The page's folder as a ZIP: not a job (the service answers at once), so its notice is made here. */
  const exportZip = async (): Promise<void> => {
    if (zipping) return;
    zipping = true;
    try {
      const done = await exportDesign(slug, 'zip');
      if (done !== null && !disposed) {
        const { path } = done;
        exportNotices.setTransient('export', banner({ tone: 'success', title: 'Export saved', body: `${DATA_EXPORT_SENTENCE} ${path}`, action: { label: 'Show in folder', onClick: () => void reveal(path) } }), ZIP_SAVED_NOTICE_MS);
      }
    } finally {
      zipping = false;
    }
  };
  const startDataExport = async (id: string): Promise<void> => {
    if (id === DATA_EXPORT_OFF_ID) return;
    const choice = parseDataExportId(id);
    if (choice === null || disposed) return;
    // The service does not know the device: a phone has no way to start an export, and says why.
    if (layout === 'phone') {
      void host.toast({ kind: 'info', message: DATA_EXPORT_PHONE_REASON });
      return;
    }
    if (choice.kind === 'zip') {
      await exportZip();
      return;
    }
    // A filtered page asks which numbers go in the file.
    const narrowed = filters.body();
    if (exportTakesFilters(choice) && Object.keys(narrowed).length > 0) {
      const anchor = compact ? moreButton : exportButton.el;
      const whole = wholePageFilters(filterDefsOf(page?.definition));
      // A clicked bar can't go into a file, so the question doesn't name it as one of the filters.
      const said = filtersSentence(filters.chips().filter((chip) => chip.kind !== 'click'));
      // After this pick's own menu has closed.
      queueMicrotask(() => {
        if (disposed) return;
        openMenu(anchor, dataExportScopeEntries(), (answer) => void runDataExport(choice, answer === DATA_EXPORT_FILTERED_ID ? narrowed : whole), dataExportScopeNotes(said, filters.clicked()), focusExport);
      });
      return;
    }
    await runDataExport(choice, {});
  };
  const runDataExport = async (choice: DataExportChoice, chosen: Record<string, FilterValue>): Promise<void> => {
    const body = dataExportBody(choice, slug, chosen);
    if (body === null || disposed) return;
    try {
      await startExport(body);
    } catch (error) {
      void host.toast({ kind: 'error', message: `Couldn’t export. ${errorText(error)}` });
    }
  };
  attachMenu(exportButton.el, () => dataExportEntries(exportInput()), (id) => void startDataExport(id), () => dataExportNotes(exportInput()));

  /** The buttons settle in an idle moment: working out Present's slides must not sit between the numbers and their drawing. */
  let actionsIdle: (() => void) | null = null;
  const paintActionsLater = (): void => {
    if (actionsIdle !== null || disposed) return;
    actionsIdle = whenIdle(() => {
      actionsIdle = null;
      paintActions();
    });
  };
  scope.add(() => actionsIdle?.());

  /** Present, Read aloud and the ⋯ menu follow what the page can do now. */
  const paintActions = (): void => {
    if (disposed) return;
    const why = presentOff();
    presentButton.set({ disabled: why !== null || present !== null, title: why ?? '' });
    exportButton.set({ disabled: page === null, title: page === null ? 'Export is ready when the page has loaded.' : 'Export' });
    const support = readAloud?.support() ?? 'checking';
    const reading = readAloud !== null && isReading(readAloud.state());
    const readable = canShowStory() && broken === null;
    readButton.el.hidden = support !== 'yes';
    readButton.set({ pressed: reading, disabled: !readable || present !== null, title: readable ? 'Read this page aloud' : 'Read aloud is ready when the page has loaded.' });
    if (pendingPresent && present === null && phase.kind === 'ready' && results !== null) {
      pendingPresent = false;
      startPresentNow();
    }
  };

  // ⋯: the page-level actions, plus Continue in chat and (on a narrow rail) Sources.
  attachMenu(
    moreButton,
    () => {
      const base = dataViewerMenuEntries({
        compact,
        phone: layout === 'phone',
        sourcesInMenu: compact && window.matchMedia(NARROW_RAIL_QUERY).matches,
        present: compact ? { reason: presentOff() } : null,
        readAloud: { support: readAloud?.support() ?? 'checking', reading: readAloud !== null && isReading(readAloud.state()) },
        exports: compact ? dataExportEntries(exportInput()) : null,
      });
      // The comments list (a button on the full page) and the hidden parts to bring back.
      const own = showingStory ? [] : [...(compact && pins.count() > 0 ? [{ id: 'comments', label: `Comments (${pins.count()})` }] : []), ...editor.hiddenEntries()];
      const copy = page === null ? [] : [{ separator: true as const }, { id: 'duplicate', label: 'Duplicate…' }];
      return [...(own.length === 0 ? [] : [...own, { separator: true as const }]), ...base, ...copy];
    },
    (id) => {
      if (id === 'comments') pins.openList();
      else if (editor.selectPage(id)) return;
      else if (id === 'chat') void continueChat();
      else if (id === 'present') startPresentNow();
      else if (id === 'read-aloud') readAloud?.toggle();
      else if (id === 'sources') openSources();
      else if (id === 'duplicate' && page !== null)
        openDuplicateSheet({
          host: root,
          slug,
          title: page.title,
          live: page.datasets.some((one) => one.approval === 'approved'),
          onDone: (copy, name, open) => {
            void host.toast({ kind: 'success', message: `Made ${name}.` });
            if (open && !disposed) ctx.actions.onOpen(copy);
          },
          onFailed: (message) => void host.toast({ kind: 'error', message }),
        });
      else if (id === 'reveal') void revealDesign(slug);
      else if (id === 'path') void copyPath(slug);
      else if (id.startsWith('data-')) void startDataExport(id);
    },
    () => (compact ? dataExportNotes(exportInput()) : {}),
  );

  /** The parts the user is in or has something on: Watch again leaves them where they are. */
  const partsInUse = (): ReadonlySet<string> => {
    const ids = new Set<string>();
    const focused = document.activeElement?.closest<HTMLElement>('[data-part]')?.dataset.part;
    if (focused !== undefined) ids.add(focused);
    if (traceOn !== null) ids.add(traceOn.partId);
    // From the pin layer, not `page.comments`: a new comment is read by the pins without the page being read again.
    for (const id of pins.partIds()) ids.add(id);
    return ids;
  };

  watch = mountDataWatch({
    slug,
    area,
    scroll,
    grid,
    compact,
    partEl: (id) => cards.get(id)?.el ?? savedTables.get(id)?.table.el ?? null,
    drawPart: (id) => void cards.get(id)?.drawNow(),
    loaded: (id) => results?.has(id) ?? false,
    inUse: partsInUse,
    source: () => {
      const item = store.getState().designs.data?.artifacts?.find((entry) => entry.slug === slug);
      if (item === undefined || item.type === 'unknown') return null;
      return { sessionId: item.sessionId, projectDirectory: item.projectDirectory, pending: false, created: item.created, screensWritten: 0, screensTotal: 0, isCanvas: false };
    },
    onSource: (listener) => store.subscribe(listener),
    // The chosen view, not the one on screen: an empty page shows the dashboard until the parts arrive and Story covers it.
    away: () => present !== null || viewName === 'story',
    showDashboard: () => setView('dashboard'),
    openChat: () => void continueChat(),
    onMoved: () => pins.place(),
  });

  void load();
  queueMicrotask(measure);

  return {
    el: root,
    beforeLeave: () => Promise.resolve(true),
    startPresent: () => startPresentNow(),
    dispose: () => {
      disposed = true;
      watch?.dispose();
      readAloud?.dispose();
      present?.dispose();
      story?.dispose();
      trace?.close();
      sources?.close();
      editor.dispose();
      pins.dispose();
      addSheet?.close();
      rowsSheet?.close();
      formulaCard?.close();
      notice.dispose();
      checks.dispose();
      scope.dispose();
      for (const card of cards.values()) card.dispose();
      cards.clear();
      for (const entry of savedTables.values()) entry.table.dispose();
      savedTables.clear();
      root.remove();
    },
  };
};
