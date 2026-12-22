// The Sources panel (documentation/specs/phase-4-data.md "The Sources panel"; technical §8): the data page's sources
// beside the page (a sheet from the right on the full-screen page, the whole rail or phone over the page), each with
// its kind, rows and columns, size, age and status in words, and what it offers: Replace file… (a new file through the
// same upload, its progress and Stop on the row), Show in folder (computer only) and Remove source, which is undone,
// never confirmed: the file goes to the trash and Undo brings it back for 30 seconds. A failed action says so on its own
// row and leaves the others alone. No sources: one sentence and one action, Add file….
//
// This build lists file, saved and calculated sources; web addresses and sources through the agent (refresh, approval,
// history) join with their slices and add their own rows here.

import type { DataPageResponse, DataPreviewBody, DatasetView } from '../../shared/api.ts';
import { DATA_UNDO_MS } from '../../shared/limits.ts';
import { errorText, h } from '../components/dom.ts';
import { mountUndoNotice } from '../components/folder-actions.ts';
import { icon } from '../components/icons.ts';
import { btn, openSheet, type SheetHandle } from '../components/kit.ts';
import { client, host, store } from '../guest.ts';
import { acceptDataFile, orderedSheets, DATA_FILE_ACCEPT, FILE_TYPES_LINE, replaceFailedLine } from '../model/data-import-model.ts';
import { orderSources, removedLine, sourceTitleOf, sourceRow, sourcesHeadLine, SOURCES_EMPTY, SOURCES_EMPTY_ACTION, sourcesLockLine, SOURCES_TITLE, type SourceRowView, type SourcesLock } from '../model/data-sources-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';
import { freeUpload } from './data-upload.ts';
import { askSheet } from './sheet-picker.ts';
import { mountUploadLine } from './import-preview.ts';

/** Why a card's Replace and Remove, and Add file…, are off for now. */
const REPLACE_RUNNING = 'Wait for the file going up to finish';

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
type RowState = { busy: 'replace' | 'remove' | 'reveal' | null; error: string | null; question?: ReturnType<typeof askSheet> | null };

export const openSourcesPanel = (options: SourcesPanelOptions): SourcesPanel => {
  const phone = options.layout === 'phone';
  const touch = phone ? 'default' : 'xs';
  const rows = new Map<string, RowState>();
  const rowOf = (id: string): RowState => {
    let state = rows.get(id);
    if (state === undefined) {
      state = { busy: null, error: null };
      rows.set(id, state);
    }
    return state;
  };
  let sheet: SheetHandle | null = null;
  /** Set by Undo: focus goes to this source's row once it is drawn again. */
  let focusAfter: string | null = null;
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
      options.onClosed();
    },
  });
  sheet.el.classList.add('dc-data-sources-sheet');
  sheet.el.dataset.layout = options.layout;

  const headLine = h('p', { class: 'dc-data-sources-head', role: 'status' });
  const typesLine = h('p', { class: 'dc-data-sources-types' }, FILE_TYPES_LINE);
  const addButton = btn({ label: SOURCES_EMPTY_ACTION, variant: 'default', emphasis: 'primary', size: phone ? 'default' : 'sm', icon: 'plus', onClick: () => {
    if (!replaceRunning()) options.onAddFile();
  } });
  const chatButton = btn({ label: 'Continue in chat', variant: 'outline', size: phone ? 'default' : 'sm', icon: 'chat', onClick: () => options.onContinue() });
  chatButton.el.hidden = true;
  const head = h('div', { class: 'dc-data-sources-top' }, h('div', { class: 'dc-data-sources-top-text' }, headLine, typesLine), addButton.el, chatButton.el);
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
  sheet.body.append(picker, head, notice.el, loading, empty, list);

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
    // Route 6 reads `name` from the body; the shared body type has not caught up yet.
    const preview = await client.call('POST /data/:slug/sources/preview', { params: { slug: options.slug }, body: { uploadId, name } as DataPreviewBody });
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

  // ---------------------------------------------------------------- drawing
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
    const heldLabel = active instanceof HTMLButtonElement ? (active.textContent ?? '') : null;
    showAction(lock);
    addButton.set({ disabled: replaceRunning(), title: replaceRunning() ? REPLACE_RUNNING : '' });
    list.replaceChildren(...ordered.map((dataset) => rowNode(dataset, sourceRow(dataset, { nowMs: now, phone, readOnly: lock !== null }))));
    const target = focusAfter ?? held;
    focusAfter = null;
    if (target !== null) {
      const row = list.querySelector<HTMLElement>(`[data-source="${CSS.escape(target)}"]`);
      const button = held === target && heldLabel !== null ? [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent === heldLabel && !b.disabled) : undefined;
      (button ?? row)?.focus();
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
