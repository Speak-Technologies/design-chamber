// The Sources panel (documentation/specs/phase-4-data.md "The Sources panel"; technical §8): the data page's sources
// beside the page (a sheet from the right on the full-screen page, the whole rail or phone over the page), each with
// its kind, rows and columns, size, age and status in words, and what it offers: Replace file… (a new file through the
// same upload, its progress and Stop on the row), Show in folder (computer only) and Remove source, which is undone,
// never confirmed: the file goes to the trash and Undo brings it back for 30 seconds. A failed action says so on its own
// row and leaves the others alone. No sources: one sentence and one action, Add file….
//
// Run states (T18): a run says in words where it is, with Stop, Keep waiting or Open chat beside it; held rows open
// their review (held-review.ts).
//
// Live sources (web addresses and queries through the agent; phase-5-data-plan.md T15): the card says the kind, how old
// the rows are and what the status means, with one way forward (Refresh, Stop, Review…, Try again) and the rest in ⋯.
// Refresh all starts what may run and lists what was left out and why. A refresh starts from a press here or in the
// approval sheet, never from drawing the panel; `refreshOnOpen` is the one other caller, for the page's own open rule.
// How long rows stay fresh and Refresh on open are in the settings block under the head, closed to start with.

import { mountSelect, mountSwitch, type SelectHandle } from '@openchamber/sdk/ui';

import type { DataPageResponse, DataSettingsBody, DatasetView, RefreshBody } from '../../shared/api.ts';
import { DATA_UNDO_MS } from '../../shared/limits.ts';
import { isChatFolder } from '../../shared/path-compare.ts';
import { toast } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { mountUndoNotice } from '../components/folder-actions.ts';
import { icon } from '../components/icons.ts';
import { attachMenu, btn, iconBtn, openMenu, openSheet, type SheetHandle } from '../components/kit.ts';
import { foldBlock, foldDetails } from '../components/motion.ts';
import { client, host, store } from '../guest.ts';
import { acceptDataFile, orderedSheets, DATA_FILE_ACCEPT, FILE_TYPES_LINE, replaceFailedLine } from '../model/data-import-model.ts';
import {
  addedLine,
  CACHE_AGE_OPTIONS,
  chatOfSource,
  FIRST_LIVE_DONE,
  FIRST_LIVE_LINE,
  isLiveSource,
  liveSourceRow,
  OPEN_RULE_LABEL,
  OPEN_RULE_NOTE,
  orderSources,
  pageAgeOf,
  pickedAge,
  REFRESH_ALL,
  REFRESH_ALL_OFFLINE,
  refreshAllAnswer,
  refreshAllPlan,
  refreshesOnOpen,
  refreshSettingsLine,
  removedLine,
  runOfSource,
  SOURCE_AGES_LABEL,
  sourceAgeOptions,
  sourceAgeValue,
  sourceRow,
  sourcesHeadLine,
  shownWords,
  sourcesLockLine,
  sourceTitleOf,
  SOURCES_EMPTY,
  SOURCES_EMPTY_ACTION,
  SOURCES_TITLE,
  type LiveMainId,
  type LiveMenuId,
  type LiveRowView,
  type SourceRowView,
  type SourcesLock,
} from '../model/data-sources-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';
import { openCodingChat } from '../handoff/handoff-actions.ts';
import { readProjects } from '../handoff/handoff-sheet.ts';
import { projectOptions } from '../model/handoff-model.ts';
import { openHeldReview } from './held-review.ts';
import { ADD_SOURCE_LABEL, liveKinds, offersLive, openAddSource } from './add-source.ts';
import { ARM_MS, openApprovalSheet } from './approval-sheet.ts';
import { freeUpload } from './data-upload.ts';
import { askSheet } from './sheet-picker.ts';
import { mountUploadLine } from './import-preview.ts';

/** Why a card's Replace and Remove, and Add file…, are off for now. */
const REPLACE_RUNNING = 'Wait for the file going up to finish';

const orderByTitle = (datasets: readonly DatasetView[]): DatasetView[] => [...datasets].sort((a, b) => sourceTitleOf(a).localeCompare(sourceTitleOf(b), 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));

export type SourcesPanelOptions = {
  host: HTMLElement;
  slug: string;
  layout: DataLayout;
  /** The page as last read (null while it loads). */
  page: () => DataPageResponse | null;
  /** A source was added, replaced, removed or put back: the answer is the page as it is now. */
  onChanged: (page: DataPageResponse) => void;
  /** Add file…: the view's own file picker and import preview. */
  onAddFile: () => void;
  /** Sources whose refresh was lost to a service restart. */
  lost: () => ReadonlySet<string>;
  /** Why sources can't be changed here, or null: no Add, Replace or Remove, the chat offered instead. */
  locked: () => SourcesLock | null;
  /** Continue in chat, offered in Add's place on a locked page. */
  onContinue: () => void;
  onClosed: () => void;
};

export type SourcesPanel = {
  /** Draws the list again from `page()`. */
  paint: () => void;
  close: () => void;
};

/** Per-row state that survives a repaint: an action in flight, its error, a replace's upload line. */
type RowState = { busy: 'replace' | 'remove' | 'reveal' | 'refresh' | 'stop' | 'approval' | null; error: string | null; /** When Refresh was pressed: Stop takes its place, so a double click must not stop it. */ pressedAt: number; question?: ReturnType<typeof askSheet> | null };

const online = (): boolean => navigator.onLine !== false;

/**
 * The page's open rule, called once by the data view when it has read the page: asks for a refresh only when the user
 * turned "Refresh web addresses when I open this page" on. The service runs only approved, stale web addresses.
 */
export const refreshOnOpen = (slug: string, page: DataPageResponse): void => {
  if (!refreshesOnOpen(page, online())) return;
  // A refusal changes nothing on the page: its sources still say how old they are and offer Refresh.
  void client.call('POST /data/:slug/refresh', { params: { slug }, body: { datasets: 'all', reason: 'open', agent: null } }).catch(() => undefined);
};

export const openSourcesPanel = (options: SourcesPanelOptions): SourcesPanel => {
  const phone = options.layout === 'phone';
  const touch = phone ? 'default' : 'xs';
  const rows = new Map<string, RowState>();
  const rowOf = (id: string): RowState => {
    let state = rows.get(id);
    if (state === undefined) {
      state = { busy: null, error: null, pressedAt: 0 };
      rows.set(id, state);
    }
    return state;
  };
  let sheet: SheetHandle | null = null;
  /** Set by Undo: focus goes to this source's row once it is drawn again. */
  let focusAfter: string | null = null;
  /** The card whose own button had the keyboard when it was pressed: its next button gets it (Refresh becomes Stop). */
  let mainAfter: string | null = null;
  /** Closed: an action still in flight finishes on the service but sends, opens and moves focus no more. */
  let closed = false;
  /**
   * A file is going up to replace a source. The panel has one upload line, so while it runs no other card can Replace,
   * Remove or Add: each would share its progress and its Stop (KI-124).
   */
  const replaceRunning = (): boolean => [...rows.values()].some((row) => row.busy === 'replace');

  sheet = openSheet(options.host, {
    title: SOURCES_TITLE,
    variant: options.layout === 'page' ? 'side' : 'full',
    onClose: () => {
      closed = true;
      replaceLine.cancel();
      for (const row of rows.values()) row.question?.cancel();
      notice.dispose();
      window.removeEventListener('online', onConnection);
      window.removeEventListener('offline', onConnection);
      options.onClosed();
    },
  });
  sheet.el.classList.add('dc-data-sources-sheet');
  sheet.el.dataset.layout = options.layout;

  const headLine = h('p', { class: 'dc-data-sources-head', role: 'status' });
  const typesLine = h('p', { class: 'dc-data-sources-types' }, FILE_TYPES_LINE);
  // Add file…, or Add source… once this build has a live kind to offer beside a file.
  const addButton = btn({ label: offersLive() ? ADD_SOURCE_LABEL : SOURCES_EMPTY_ACTION, variant: 'default', emphasis: 'primary', size: phone ? 'default' : 'sm', icon: 'plus', onClick: () => {
    if (replaceRunning()) return;
    if (offersLive()) addSource();
    else options.onAddFile();
  } });
  const addSource = (): void =>
    void openAddSource({
      host: options.host,
      slug: options.slug,
      layout: options.layout,
      baseSha: () => options.page()?.definitionSha ?? '',
      onAddFile: options.onAddFile,
      onAdded: (page, name) => {
        const had = new Set(options.page()?.datasets.map((one) => one.id));
        focusAfter = page.datasets.find((one) => !had.has(one.id))?.id ?? null;
        options.onChanged(page);
        toast('success', addedLine(name));
      },
    });
  const chatButton = btn({ label: 'Continue in chat', variant: 'outline', size: phone ? 'default' : 'sm', icon: 'chat', onClick: () => options.onContinue() });
  chatButton.el.hidden = true;
  const allButton = btn({ label: REFRESH_ALL, variant: 'outline', size: phone ? 'default' : 'sm', icon: 'reset', onClick: () => void refreshAll() });
  allButton.el.classList.add('dc-data-sources-all');
  allButton.el.hidden = true;
  const head = h('div', { class: 'dc-data-sources-top' }, h('div', { class: 'dc-data-sources-top-text' }, headLine, typesLine), h('div', { class: 'dc-data-sources-top-actions' }, allButton.el, addButton.el, chatButton.el));
  /** Add file… or, on a locked page, Continue in chat. */
  const showAction = (lock: SourcesLock | null): void => {
    addButton.el.hidden = lock !== null;
    chatButton.el.hidden = lock === null;
  };
  const notice = mountUndoNotice({ local: true, ttlMs: DATA_UNDO_MS });
  const list = h('ul', { class: 'dc-data-sources-list', 'aria-label': 'Sources of this data page', tabindex: '-1' });
  const empty = h('div', { class: 'dc-data-sources-empty', hidden: true });
  const loading = h('p', { class: 'dc-data-sources-loading', hidden: true }, 'Reading the sources…');
  // One file picker for Replace file…, told which source it replaces when it opens.
  const picker = h('input', { type: 'file', accept: DATA_FILE_ACCEPT, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  let replacing: DatasetView | null = null;
  const replaceLine = mountUploadLine({ compact: phone });
  // What Refresh all did, and what it left out.
  const answer = h('div', { class: 'dc-data-live-answer', role: 'status', hidden: true });
  const first = h('div', { class: 'dc-data-live-first', role: 'note', hidden: true });
  const firstDone = btn({ label: FIRST_LIVE_DONE, variant: 'ghost', size: touch, onClick: () => void putFirstAway() });
  first.append(h('p', null, FIRST_LIVE_LINE), firstDone.el);

  // Refresh settings. Built once, so a page read again never closes an open list or takes the keyboard.
  const settingsSummary = h('summary', { class: 'dc-more-summary' });
  const settingsError = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  const pageAgeHost = h('div', { class: 'dc-data-live-control' });
  const openHost = h('div', { class: 'dc-data-live-control' });
  const agesHost = h('div', { class: 'dc-data-live-ages', role: 'group', 'aria-label': `Data goes stale after. ${SOURCE_AGES_LABEL}` }, h('p', null, SOURCE_AGES_LABEL));
  const settingsBody = h('div', { class: 'dc-more-body dc-data-live-settings-body' }, pageAgeHost, agesHost, openHost, settingsError);
  const settings = h('details', { class: 'dc-more dc-data-live-settings', hidden: true }, settingsSummary, settingsBody);
  foldDetails(settings, settingsBody);
  const pageAge = mountSelect(pageAgeHost, {
    label: 'Data goes stale after',
    value: '1h',
    options: CACHE_AGE_OPTIONS.map(({ id, label }) => ({ id, label })),
    onChange: (id) => {
      const cacheAge = pickedAge(id);
      if (cacheAge != null) void saveSettings({ cacheAge });
    },
  });
  const openRule = mountSwitch(openHost, { label: OPEN_RULE_LABEL, description: OPEN_RULE_NOTE, checked: false, onChange: (checked) => void saveSettings({ refreshOnOpen: checked }) });
  const ages = new Map<string, { el: HTMLElement; select: SelectHandle }>();

  sheet.body.append(picker, head, first, answer, settings, notice.el, loading, empty, list);

  // ---------------------------------------------------------------- actions
  const reload = async (): Promise<void> => {
    const page = await client.call('GET /data/:slug', { params: { slug: options.slug } });
    options.onChanged(page);
  };

  const remove = async (dataset: DatasetView): Promise<void> => {
    const state = rowOf(dataset.id);
    const page = options.page();
    if (page === null || state.busy !== null || replaceRunning()) return;
    state.busy = 'remove';
    state.error = null;
    paint();
    try {
      const { undoId } = await client.call('POST /data/:slug/sources/:dataset/remove', { params: { slug: options.slug, dataset: dataset.id }, body: { baseSha: page.definitionSha } });
      rows.delete(dataset.id);
      notice.show({
        title: removedLine(dataset),
        onUndo: async () => {
          try {
            const back = await client.call('POST /data/:slug/sources/undo', { params: { slug: options.slug }, body: { undoId } });
            focusAfter = dataset.id;
            options.onChanged(back);
          } catch (error) {
            const row = rowOf(dataset.id);
            row.error = `Couldn’t put ${sourceTitleOf(dataset)} back. ${errorText(error)}`;
            headLine.textContent = row.error;
          }
        },
      });
      await reload().catch(() => undefined);
    } catch (error) {
      state.error = `Couldn’t remove this source. ${errorText(error)}`;
    } finally {
      const after = rows.get(dataset.id);
      if (after) after.busy = null;
      paint();
      if (closed) return;
      // The removed row and its button are gone: focus goes to the row that took its place, else Add file….
      const stillThere = list.querySelector<HTMLElement>(`[data-source="${CSS.escape(dataset.id)}"]`);
      const now = list.ownerDocument.activeElement;
      if (stillThere === null && (now === null || now === list || now === list.ownerDocument.body)) {
        const next = list.querySelector<HTMLElement>('[data-source]');
        (next ?? (addButton.el.hidden ? list : addButton.el)).focus();
      }
    }
  };

  const reveal = async (dataset: DatasetView): Promise<void> => {
    const state = rowOf(dataset.id);
    state.error = null;
    try {
      // The data page's own folder: its files are in sources/ inside it.
      const { path } = await client.call('GET /designs/:slug', { params: { slug: options.slug } });
      if (closed) return;
      await store.reveal(path);
    } catch (error) {
      state.error = `Couldn’t open the folder. ${errorText(error)}`;
      paint();
    }
  };

  const startReplace = (dataset: DatasetView): void => {
    if (replaceRunning()) return;
    replacing = dataset;
    picker.value = '';
    picker.click();
  };

  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    const dataset = replacing;
    replacing = null;
    if (!file || !dataset) return;
    void replace(dataset, file);
  });

  /**
   * The sheet to send with a workbook replacement: undefined keeps the stored one; a workbook without it asks
   * "Which sheet?" and null is Cancel.
   */
  const sheetForReplace = async (dataset: DatasetView, name: string, uploadId: string): Promise<string | null | undefined> => {
    const stored = dataset.source.file?.sheet ?? null;
    if (stored === null) return undefined;
    const preview = await client.call('POST /data/:slug/sources/preview', { params: { slug: options.slug }, body: { uploadId, name } });
    if (preview.sheets === null || preview.sheets.some((sheet) => sheet.name === stored)) return undefined;
    if (closed) return null;
    replaceLine.clear();
    const state = rowOf(dataset.id);
    const question = askSheet({ sheets: orderedSheets(preview.sheets), missing: stored, phone, locale: host.snapshot()?.locale || 'en-US' });
    state.question = question;
    paint();
    question.focus();
    const picked = await question.answer;
    state.question = null;
    return picked;
  };

  const replace = async (dataset: DatasetView, file: File): Promise<void> => {
    const state = rowOf(dataset.id);
    if (closed || replaceRunning()) return;
    const accepted = acceptDataFile(file.name, file.size);
    if (!accepted.ok) {
      state.error = accepted.message;
      paint();
      return;
    }
    state.busy = 'replace';
    state.error = null;
    paint();
    try {
      const uploadId = await replaceLine.send(file);
      if (uploadId === null) return;
      // Closed while the file was going up: the source isn't replaced, and the staged copy is freed.
      if (closed) {
        void freeUpload(uploadId);
        return;
      }
      const sheet = accepted.format === 'xlsx' ? await sheetForReplace(dataset, file.name, uploadId) : undefined;
      if (sheet === null || closed) {
        void freeUpload(uploadId);
        replaceLine.clear();
        return;
      }
      const page = await client.call('POST /data/:slug/sources/:dataset/replace', { params: { slug: options.slug, dataset: dataset.id }, body: { uploadId, ...(sheet === undefined ? {} : { sheet }) } });
      replaceLine.clear();
      options.onChanged(page);
    } catch (error) {
      replaceLine.clear();
      state.error = replaceFailedLine(file.name, errorText(error));
    } finally {
      state.busy = null;
      paint();
    }
  };

  // ---------------------------------------------------------------- live sources
  const onConnection = (): void => paint();
  window.addEventListener('online', onConnection);
  window.addEventListener('offline', onConnection);

  const askRefresh = (datasets: RefreshBody['datasets']) => client.call('POST /data/:slug/refresh', { params: { slug: options.slug }, body: { datasets, reason: 'click', agent: null } });

  /** One action on a live card: busy while it runs, a failure in its own words, then the page as it is now. */
  const onCard = async (dataset: DatasetView, busy: 'refresh' | 'stop' | 'approval', failed: string, run: (state: RowState) => Promise<void>): Promise<void> => {
    const state = rowOf(dataset.id);
    if (state.busy !== null) return;
    const active = list.ownerDocument.activeElement;
    if (active instanceof HTMLElement && active.dataset.do === 'main' && active.closest<HTMLElement>('[data-source]')?.dataset.source === dataset.id) mainAfter = dataset.id;
    state.busy = busy;
    state.error = null;
    paint();
    try {
      await run(state);
      // The service has done it: a page that can't be read again right now is not this action failing.
      if (!closed) await reload().catch(() => undefined);
    } catch (error) {
      state.error = `${failed} ${errorText(error)}`;
    } finally {
      state.busy = null;
      if (!closed) paint();
    }
  };

  const refreshOne = (dataset: DatasetView): Promise<void> => {
    rowOf(dataset.id).pressedAt = Date.now();
    return onCard(dataset, 'refresh', 'Couldn’t start the refresh.', async (state) => {
      const { skipped } = await askRefresh([dataset.id]);
      // Pressed again too soon, or decided in another window meanwhile: the service's own reason.
      const why = skipped.find((one) => one.dataset === dataset.id);
      if (why !== undefined && why.reason !== 'running') state.error = shownWords(why.message);
    });
  };

  const stopOne = (dataset: DatasetView): void => {
    if (Date.now() - rowOf(dataset.id).pressedAt < ARM_MS) return;
    void onCard(dataset, 'stop', 'Couldn’t stop it.', async () => {
      const running = runOfSource(options.page()?.runs ?? [], dataset.id);
      if (running !== null) await client.call('DELETE /data/:slug/refresh/:runId', { params: { slug: options.slug, runId: running.run.id } });
    });
  };

  const removeApproval = (dataset: DatasetView): Promise<void> =>
    onCard(dataset, 'approval', 'Couldn’t remove the approval.', async () => {
      await client.call('DELETE /data/:slug/approvals/:dataset', { params: { slug: options.slug, dataset: dataset.id } });
    });

  const reread = (): void => void reload().catch(() => undefined);
  const review = (dataset: DatasetView): void => {
    openApprovalSheet({ host: options.host, slug: options.slug, layout: options.layout, dataset: dataset.id, onDecided: reread });
  };
  const reviewRows = (dataset: DatasetView): void => {
    openHeldReview({ host: options.host, slug: options.slug, layout: options.layout, dataset: dataset.id, onDecided: reread });
  };
  const openChatOf = (dataset: DatasetView): void => {
    const sessionId = chatOfSource(options.page()?.runs ?? [], dataset.id);
    if (sessionId !== null) void openCodingChat(sessionId);
  };
  const keepWaiting = (dataset: DatasetView): void =>
    void onCard(dataset, 'approval', 'Couldn’t keep waiting.', async () => {
      const running = runOfSource(options.page()?.runs ?? [], dataset.id);
      if (running !== null) await client.call('POST /data/:slug/refresh/:runId/wait', { params: { slug: options.slug, runId: running.run.id } });
    });

  /** The project this page was just linked to, by name: the last try's reason stays until the next one. */
  let linkedTo: string | null = null;
  /** Link to a project…: the user's own projects under the button, and the pick is kept on the page. */
  const linkProject = async (dataset: DatasetView): Promise<void> => {
    const state = rowOf(dataset.id);
    const say = (error: string | null): void => {
      state.error = error;
      if (!closed) paint();
    };
    let choices: ReturnType<typeof projectOptions>;
    try {
      choices = projectOptions(await readProjects()).filter((one) => !isChatFolder(one.id));
    } catch (error) {
      return say(`Couldn’t read your projects. ${errorText(error)}`);
    }
    if (closed) return;
    if (choices.length === 0) return say('Open a project in OpenChamber first, then link this page to it.');
    // Found now: the card may have been drawn again while OpenChamber answered.
    const button = list.querySelector<HTMLElement>(`[data-source="${dataset.id}"] [data-do="link-project"]`);
    if (button === null) return;
    // The path only where two projects share a name: on the rail it would squeeze the name.
    const entries = choices.map(({ id, label, hint }) => (choices.filter((one) => one.label === label).length > 1 ? { id, label, hint } : { id, label }));
    openMenu(button, entries, (id) => {
      const picked = choices.find((one) => one.id === id);
      if (picked === undefined) return;
      void onCard(dataset, 'approval', 'Couldn’t link the project.', async () => {
        await client.call('PATCH /designs/:slug', { params: { slug: options.slug }, body: { projectDirectory: picked.id } });
        linkedTo = picked.label;
        mainAfter = dataset.id;
      });
    });
  };

  let allBusy = false;
  const refreshAll = async (): Promise<void> => {
    const page = options.page();
    if (page === null || allBusy) return;
    const plan = refreshAllPlan(page.datasets, online());
    allBusy = true;
    paint();
    try {
      const skipped = plan.ask === null ? [] : (await askRefresh(plan.ask)).skipped;
      const said = refreshAllAnswer(page.datasets, plan.ask, [...plan.skipped, ...skipped]);
      sayAnswer(said.line, said.skipped);
      if (!closed) await reload().catch(() => undefined);
    } catch (error) {
      sayAnswer(`Couldn’t refresh. ${errorText(error)}`, []);
    } finally {
      allBusy = false;
      if (!closed) paint();
    }
  };
  const sayAnswer = (line: string, skipped: readonly string[]): void => {
    if (closed) return;
    const dismiss = iconBtn({ icon: 'close', label: 'Dismiss', size: 'sm', onClick: () => {
      allButton.el.focus();
      foldBlock(answer, false);
    } });
    answer.replaceChildren(h('div', { class: 'dc-data-live-answer-text' }, h('p', null, line), skipped.length === 0 ? null : h('ul', null, ...skipped.map((one) => h('li', null, one)))), dismiss);
    if (answer.hidden) foldBlock(answer, true);
  };

  const saveSettings = async (body: DataSettingsBody): Promise<void> => {
    settingsError.hidden = true;
    try {
      options.onChanged(await client.call('PATCH /data/:slug/settings', { params: { slug: options.slug }, body }));
    } catch (error) {
      settingsError.textContent = `Couldn’t save that. ${errorText(error)}`;
      settingsError.hidden = false;
    } finally {
      // The page has the saved values, so a choice that wasn't saved goes back to what is.
      paintSettings();
    }
  };
  const putFirstAway = async (): Promise<void> => {
    firstDone.set({ loading: true });
    try {
      options.onChanged(await client.call('PATCH /data/:slug/settings', { params: { slug: options.slug }, body: { noticeShown: true } }));
      if (!closed) addButton.el.focus();
    } catch (error) {
      toast('error', `Couldn’t save that. ${errorText(error)}`);
    } finally {
      firstDone.set({ loading: false });
    }
  };

  const paintSettings = (): void => {
    const page = options.page();
    const live = page === null || options.locked() !== null ? [] : orderByTitle(page.datasets.filter((one) => isLiveSource(one) && liveKinds[one.kind === 'web' ? 'web' : 'agent']));
    settings.hidden = live.length === 0;
    if (page === null || live.length === 0) return;
    const hasWeb = live.some((one) => one.kind === 'web');
    const age = pageAgeOf(page);
    settingsSummary.textContent = refreshSettingsLine(page, hasWeb);
    pageAge.update({ value: age });
    openHost.hidden = !hasWeb;
    openRule.update({ checked: page.settings.refreshOnOpen });
    for (const [id, one] of ages) {
      if (live.some((dataset) => dataset.id === id)) continue;
      one.el.remove();
      ages.delete(id);
    }
    for (const dataset of live) {
      const props = { label: sourceTitleOf(dataset), value: sourceAgeValue(page, dataset.id), options: sourceAgeOptions(age) };
      const known = ages.get(dataset.id);
      if (known !== undefined) {
        known.select.update(props);
        continue;
      }
      const el = h('div', { class: 'dc-data-live-control' });
      const select = mountSelect(el, {
        ...props,
        onChange: (id) => {
          const own = pickedAge(id);
          if (own !== undefined) void saveSettings({ cacheAgeBySource: { [dataset.id]: own } });
        },
      });
      ages.set(dataset.id, { el, select });
      agesHost.append(el);
    }
  };

  // ---------------------------------------------------------------- drawing
  const liveNode = (dataset: DatasetView, view: LiveRowView): HTMLElement => {
    const state = rowOf(dataset.id);
    const title = h('h3', { class: 'dc-data-source-title', id: `dc-src-${dataset.id}` }, view.title);
    const chip = h('span', { class: 'dc-data-chip', 'data-tone': view.chip.tone }, view.chip.label);
    const run: Record<LiveMainId, () => void> = { refresh: () => void refreshOne(dataset), stop: () => stopOne(dataset), review: () => review(dataset), chat: () => options.onContinue(), rows: () => reviewRows(dataset), wait: () => keepWaiting(dataset), 'open-chat': () => openChatOf(dataset), 'link-project': () => void linkProject(dataset) };
    const menuRun: Record<LiveMenuId, () => void> = { refresh: () => void refreshOne(dataset), show: () => review(dataset), 'remove-approval': () => void removeApproval(dataset), remove: () => void remove(dataset) };
    let more: HTMLElement | null = null;
    if (view.menu.length > 0) {
      const button = iconBtn({ icon: 'more', label: `More for ${view.title}`, size: 'sm', disabled: state.busy !== null, onClick: () => undefined });
      button.dataset.do = 'more';
      attachMenu(button, () => view.menu.flatMap((item, at) => [...(item.destructive && at > 0 ? [{ separator: true as const }] : []), { id: item.id, label: item.label, destructive: item.destructive, ...(item.id === 'remove' && replaceRunning() ? { disabled: true, reason: REPLACE_RUNNING } : {}) }]), (id) => {
        const item = view.menu.find((one) => one.id === id);
        if (item !== undefined) menuRun[item.id]();
      });
      more = button;
    }
    const action = view.action;
    let main: HTMLElement | null = null;
    if (action !== null) {
      const control = btn({ label: action.label, variant: 'outline', size: touch, disabled: action.disabled || state.busy !== null, loading: state.busy !== null && state.busy !== 'remove', onClick: () => run[action.id](), ...(action.id === 'refresh' ? { icon: 'reset' as const } : {}) });
      control.el.dataset.do = 'main';
      control.el.setAttribute('aria-describedby', title.id);
      if (action.reason !== null) control.el.title = action.reason;
      main = control.el;
    }
    const extra = view.extra.map((one) => {
      const control = btn({ label: one.label, variant: 'outline', size: touch, disabled: state.busy !== null, onClick: () => run[one.id](), ...(one.id === 'open-chat' ? { icon: 'chat' as const } : {}) });
      control.el.dataset.do = one.id;
      control.el.setAttribute('aria-describedby', title.id);
      return control.el;
    });
    return h(
      'li',
      { class: 'dc-data-source dc-data-live', 'data-source': dataset.id, 'data-status': dataset.status, 'aria-labelledby': title.id, tabindex: '-1', 'aria-busy': String(state.busy !== null || dataset.status === 'refreshing') },
      h('div', { class: 'dc-data-source-head' }, title, chip, more),
      h('p', { class: 'dc-data-source-detail' }, h('span', { class: 'dc-data-source-kind' }, view.kind), ' · ', view.age),
      view.facts === '' ? null : h('p', { class: 'dc-data-source-meta', title: view.facts }, view.facts),
      view.problem ? h('p', { class: 'dc-data-source-problem' }, icon('alert', 14), h('span', null, view.sentence)) : h('p', { class: 'dc-data-live-says' }, view.sentence),
      ...view.notes.map((note) => h('p', { class: 'dc-data-source-note' }, note)),
      view.usedBy === null ? null : h('p', { class: 'dc-data-source-note' }, view.usedBy),
      state.error === null ? null : h('p', { class: 'dc-form-error dc-data-source-error', role: 'alert' }, state.error),
      main === null ? null : h('div', { class: 'dc-data-source-actions' }, ...extra, main),
    );
  };

  const rowNode = (dataset: DatasetView, view: SourceRowView): HTMLElement => {
    const state = rowOf(dataset.id);
    const chip = view.chip === null ? null : h('span', { class: 'dc-data-chip', 'data-tone': view.chip.tone }, view.chip.label);
    const title = h('h3', { class: 'dc-data-source-title', id: `dc-src-${dataset.id}` }, view.title);
    const facts = [
      h('p', { class: 'dc-data-source-detail', title: view.detail }, h('span', { class: 'dc-data-source-kind' }, view.kind), ' · ', view.detail),
      view.meta === '' ? null : h('p', { class: 'dc-data-source-meta' }, view.meta),
      view.problem === null ? null : h('p', { class: 'dc-data-source-problem' }, icon('alert', 14), h('span', null, view.problem)),
      view.badValues === null ? null : h('p', { class: 'dc-data-source-note' }, view.badValues),
      view.usedBy === null ? null : h('p', { class: 'dc-data-source-note' }, view.usedBy),
    ];
    const actions = view.actions.map((action) => {
      const control = btn({
        label: action.label,
        variant: action.id === 'replace' ? 'outline' : 'ghost',
        size: touch,
        // While a replace runs, only Show in folder stays on (KI-124).
        disabled: action.disabled || state.busy !== null || (action.id !== 'reveal' && replaceRunning()),
        loading: state.busy === action.id && action.id !== 'replace',
        onClick: () => {
          if (action.id === 'replace') startReplace(dataset);
          else if (action.id === 'remove') void remove(dataset);
          else void reveal(dataset);
        },
      });
      control.el.setAttribute('aria-describedby', title.id);
      if (action.destructive) control.el.dataset.tone = 'destructive';
      if (action.reason !== null) control.el.title = action.reason;
      else if (action.id !== 'reveal' && state.busy === null && replaceRunning()) control.el.title = REPLACE_RUNNING;
      return control.el;
    });
    const error = state.error === null ? null : h('p', { class: 'dc-form-error dc-data-source-error', role: 'alert' }, state.error);
    const upload = state.busy === 'replace' ? replaceLine.el : null;
    return h(
      'li',
      { class: 'dc-data-source', 'data-source': dataset.id, 'data-status': dataset.status, 'aria-labelledby': title.id, tabindex: '-1', 'aria-busy': String(state.busy !== null) },
      h('div', { class: 'dc-data-source-head' }, title, chip),
      ...facts,
      upload,
      error,
      state.question?.el ?? null,
      h('div', { class: 'dc-data-source-actions' }, ...actions),
    );
  };

  const paint = (): void => {
    const page = options.page();
    paintSettings();
    const hasLive = page !== null && options.locked() === null && page.datasets.some(isLiveSource) && offersLive();
    first.hidden = !hasLive || page.notice !== 'first-live-source';
    allButton.el.hidden = !hasLive;
    const canAll = page !== null && refreshAllPlan(page.datasets, online()).ask !== null;
    allButton.set({ loading: allBusy, disabled: !canAll, title: canAll ? '' : REFRESH_ALL_OFFLINE });
    if (!hasLive) answer.hidden = true;
    if (page === null) {
      loading.hidden = false;
      empty.hidden = true;
      list.replaceChildren();
      headLine.textContent = '';
      return;
    }
    loading.hidden = true;
    const ordered = orderSources(page.datasets);
    headLine.textContent = sourcesHeadLine(ordered);
    const lock = options.locked();
    typesLine.textContent = lock !== null ? sourcesLockLine(lock) : FILE_TYPES_LINE;
    head.dataset.empty = String(ordered.length === 0);
    // Rows that are gone take their state with them.
    for (const id of [...rows.keys()]) if (!ordered.some((d) => d.id === id) && rows.get(id)?.busy === null) rows.delete(id);
    if (ordered.length === 0) {
      list.replaceChildren();
      list.hidden = true;
      empty.hidden = false;
      empty.replaceChildren(h('p', { class: 'dc-data-sources-empty-text' }, lock !== null ? 'No sources yet.' : SOURCES_EMPTY));
      showAction(lock);
      addButton.set({ disabled: false, title: '' });
      return;
    }
    empty.hidden = true;
    list.hidden = false;
    const now = Date.now();
    // Drawing the rows again replaces them: whatever had focus in the list gets it back in the new row (the page reads
    // itself again after every change, so a row that just got focus is often drawn twice).
    const active = list.ownerDocument.activeElement;
    const held = active instanceof HTMLElement && list.contains(active) ? (active.closest<HTMLElement>('[data-source]')?.dataset.source ?? null) : null;
    const labelOf = (button: HTMLButtonElement): string => button.dataset.do ?? button.textContent ?? '';
    const heldLabel = active instanceof HTMLButtonElement ? labelOf(active) : null;
    showAction(lock);
    addButton.set({ disabled: replaceRunning(), title: replaceRunning() ? REPLACE_RUNNING : '' });
    list.replaceChildren(
      ...ordered.map((dataset) =>
        dataset.kind === 'web' || dataset.kind === 'agent'
          ? liveNode(dataset, liveSourceRow(dataset, { page, nowMs: now, online: online(), runs: liveKinds[dataset.kind], readOnly: lock !== null, lost: options.lost().has(dataset.id), linkedTo }))
          : rowNode(dataset, sourceRow(dataset, { nowMs: now, phone, readOnly: lock !== null })),
      ),
    );
    const target = focusAfter ?? held;
    focusAfter = null;
    if (target !== null) {
      const row = list.querySelector<HTMLElement>(`[data-source="${CSS.escape(target)}"]`);
      const button = held === target && heldLabel !== null ? [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => labelOf(b) === heldLabel && !b.disabled) : undefined;
      // The card's button was off while it worked: the keyboard waits on the card and goes back to its next button.
      const next = mainAfter === target ? row?.querySelector<HTMLButtonElement>('[data-do="main"]:not(:disabled)') : null;
      if (next != null || mainAfter !== target) mainAfter = null;
      (next ?? button ?? row)?.focus();
      // The row went (removed by someone else): the list itself, so focus never falls out of the panel.
      if (row === null && held !== null) list.focus();
    }
  };

  paint();
  return {
    paint,
    close: () => sheet?.close(),
  };
};
