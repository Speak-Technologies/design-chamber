// The import preview (documentation/specs/phase-4-data.md "Importing files", technical AD-D4, AD-D22): what a file the
// person adds looks like before it is added. The shared readers (`src/shared/data/read/**`) run here, in the panel, on
// the file's head (its first 200 rows, cut on a whole row), so a change of delimiter, header, encoding, decimal mark,
// date order or a column's type redraws at once; the service reads the whole file again when it is added and is the
// authority. Every cell, name and sentence goes in as text (`h` and `textContent`), never as markup.
//
// `mountImportPreview` is the preview itself (the New data page sheet holds one); `openAddFileSheet` is the sheet that
// adds a file to an open data page: the preview, Add, the upload's progress with Stop, and a failure that keeps the
// file and the choices for Try again.

import { mountBadge, mountProgress, mountSelect, mountSwitch, type ProgressHandle, type SelectHandle } from '@openchamber/sdk/ui';

import type { DataPageResponse, DataPreviewBody, DataPreviewResponse } from '../../shared/api.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { parseSourceFile, typeSourceTable } from '../../shared/data/read/source.ts';
import type { ReadResult, ReadTable } from '../../shared/data/read/types.ts';
import type { ColumnType, ReadOptions } from '../../shared/data/types.ts';
import { errorText, h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, openSheet, type BtnHandle } from '../components/kit.ts';
import { client, host } from '../guest.ts';
import {
  previewStatusLine,
  addFailedLine,
  addReadOptions,
  ADD_STOPPED,
  columnsToAdd,
  DATE_ORDER_OPTIONS,
  DECIMAL_OPTIONS,
  DELIMITER_OPTIONS,
  ENCODING_OPTIONS,
  HEADER_QUESTION,
  previewDateOrder,
  NO_CHOICES,
  previewReader,
  previewHead,
  previewReadOptions,
  previewView,
  PREVIEW_HEAD_BYTES,
  progressLine,
  refusalText,
  TYPE_OPTIONS,
  withChoice,
  firstSheetName,
  orderedSheets,
  sheetMetaLine,
  xlsxPreview,
  type ImportChoices,
  type ImportFormat,
  type PreviewSheet,
  type PreviewTable,
} from '../model/data-import-model.ts';
import { curlyApostrophes, fileSize } from '../model/format.ts';
import type { DataLayout } from '../model/data-view-model.ts';
import { freeUpload, uploadDataFile, UploadCancelled, type DataUpload } from './data-upload.ts';

/** What the preview holds now: still reading, a table ready to add, or the reader's refusal. */
export type PreviewState =
  | { kind: 'reading' }
  | { kind: 'ready'; table: PreviewTable; sheets: PreviewSheet[] | null; sheet: string | null }
  | { kind: 'refused'; message: string };

export type ImportPreviewHandle = {
  el: HTMLElement;
  state: () => PreviewState;
  /** What Add sends with the upload: the read options as the preview read the file, each column's type and the sheet. */
  toAdd: () => { read: ReadOptions; columns: { name: string; type: ColumnType }[]; sheet?: string } | null;
  /** Off while the file is being added: the choices can't change under the upload. */
  setDisabled: (disabled: boolean) => void;
  dispose: () => void;
};

/** A workbook is read by the service: the sheet list and the first rows come from the page's preview route. */
export type XlsxPreviewSource = { slug: string; uploadId: string };

export type ImportPreviewOptions = {
  file: File;
  format: ImportFormat;
  layout: DataLayout;
  onState: (state: PreviewState) => void;
  /** XLSX only: where the staged upload is previewed. CSV, TSV and JSON read their head here. */
  xlsx?: XlsxPreviewSource;
};

const locale = (): string => host.snapshot()?.locale || 'en-US';

/** The bytes the preview reads, and whether they are the whole file. JSON is read whole (its cap is 20 MB). */
const readHead = async (file: File, format: ImportFormat): Promise<{ bytes: Uint8Array; complete: boolean }> => {
  if (format === 'json') return { bytes: new Uint8Array(await file.arrayBuffer()), complete: true };
  const complete = file.size <= PREVIEW_HEAD_BYTES;
  const raw = new Uint8Array(await file.slice(0, PREVIEW_HEAD_BYTES).arrayBuffer());
  const head = previewHead(raw, complete);
  return { bytes: head, complete: complete && head.length === raw.length };
};

export const mountImportPreview = (options: ImportPreviewOptions): ImportPreviewHandle => {
  let choices: ImportChoices = NO_CHOICES;
  let state: PreviewState = { kind: 'reading' };
  let head: { bytes: Uint8Array; complete: boolean } | null = null;
  let seq = 0;
  let disabled = false;
  const dateOrderOfLocale = previewDateOrder(locale());
  let xlsxResponse: DataPreviewResponse | null = null;
  let xlsxSheets: PreviewSheet[] = [];
  let selectedSheet: string | null = null;

  // ---------------------------------------------------------------- controls
  const delimiterHost = h('div', { class: 'dc-data-import-control' });
  const delimiter = mountSelect(delimiterHost, { label: 'Delimiter', value: ',', options: DELIMITER_OPTIONS.map(({ id, label }) => ({ id, label })), onChange: (id) => change('delimiter', DELIMITER_OPTIONS.find((o) => o.id === id)?.id ?? ',') });
  const encodingHost = h('div', { class: 'dc-data-import-control' });
  const encoding = mountSelect(encodingHost, { label: 'Encoding', value: 'utf-8', options: ENCODING_OPTIONS.map(({ id, label }) => ({ id, label })), onChange: (id) => change('encoding', ENCODING_OPTIONS.find((o) => o.id === id)?.id ?? 'utf-8') });
  const decimalHost = h('div', { class: 'dc-data-import-control' });
  const decimal = mountSelect(decimalHost, { label: 'Decimal mark', value: '.', options: DECIMAL_OPTIONS.map(({ id, label }) => ({ id, label })), onChange: (id) => change('decimal', id === ',' ? ',' : '.') });
  const dateHost = h('div', { class: 'dc-data-import-control' });
  const dateOrder = mountSelect(dateHost, { label: 'Dates', value: 'mdy', options: DATE_ORDER_OPTIONS.map(({ id, label }) => ({ id, label })), onChange: (id) => change('dateOrder', DATE_ORDER_OPTIONS.find((o) => o.id === id)?.id ?? 'mdy') });
  const headerHost = h('div', { class: 'dc-data-import-control dc-data-import-switch' });
  const header = mountSwitch(headerHost, { label: 'First row is the column names', checked: true, onChange: (checked) => change('header', checked) });
  const controls = h('div', { class: 'dc-data-import-controls' }, delimiterHost, headerHost, encodingHost, decimalHost, dateHost);

  // ---------------------------------------------------------------- the workbook's sheets
  const sheetsList = h('div', { class: 'dc-sys-options', role: 'radiogroup', 'aria-label': 'Which sheet?' });
  const sheetsBlock = h('div', { class: 'dc-pick' }, h('p', { class: 'dc-data-import-caption' }, 'Which sheet?'), sheetsList);

  // The header question, when the reader had no evidence either way: two plain answers, the switch stays the way back.
  const yes = btn({ label: 'Yes, column names', variant: 'outline', size: options.layout === 'phone' ? 'default' : 'xs', onClick: () => change('header', true) });
  const no = btn({ label: 'No, it is data', variant: 'ghost', size: options.layout === 'phone' ? 'default' : 'xs', onClick: () => change('header', false) });
  const ask = h('div', { class: 'dc-data-import-ask', role: 'group', 'aria-label': HEADER_QUESTION, hidden: true }, h('p', { class: 'dc-data-import-ask-text' }, HEADER_QUESTION), h('div', { class: 'dc-data-import-ask-actions' }, yes.el, no.el));

  const warnings = h('ul', { class: 'dc-data-import-warnings', 'aria-label': 'Things to check', hidden: true });
  const caption = h('p', { class: 'dc-data-import-caption', id: `dc-import-cap-${Math.random().toString(36).slice(2, 8)}` });
  const table = h('table', { class: 'dc-data-import-table', 'aria-describedby': caption.id });
  const tableBox = h('div', { class: 'dc-data-import-scroll', role: 'region', 'aria-label': 'The first rows as read', tabindex: '0' }, table);
  const refusal = h('p', { class: 'dc-data-import-refusal', role: 'alert', hidden: true });
  const status = h('p', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite' });
  const el = h(
    'div',
    { class: 'dc-data-import', 'data-state': 'reading', 'data-layout': options.layout, 'aria-busy': 'true' },
    ...(options.format === 'xlsx' ? [] : [controls]),
    ask,
    warnings,
    refusal,
    tableBox,
    caption,
    status,
  );

  // ---------------------------------------------------------------- the skeleton: the table's own shape while it reads
  const paintSkeleton = (): void => {
    const cols = 5;
    table.replaceChildren(
      h('thead', null, h('tr', null, ...Array.from({ length: cols }, () => h('th', { scope: 'col' }, h('span', { class: 'dc-data-import-skel' }))))),
      h('tbody', null, ...Array.from({ length: 6 }, () => h('tr', null, ...Array.from({ length: cols }, () => h('td', null, h('span', { class: 'dc-data-import-skel' })))))),
    );
    caption.textContent = 'Reading the first rows…';
  };

  // ---------------------------------------------------------------- the sheets of a workbook
  const paintSheetChoices = (): void => {
    if (options.format !== 'xlsx' || xlsxSheets.length <= 1) {
      sheetsBlock.remove();
      return;
    }
    if (!sheetsBlock.isConnected) el.insertBefore(sheetsBlock, tableBox);
    const hadFocus = sheetsList.contains(document.activeElement);
    const nodes = xlsxSheets.map((sheet) => {
      const on = sheet.name === selectedSheet;
      const metaText = sheetMetaLine(sheet, locale());
      const badge = h('span');
      if (on) mountBadge(badge, { label: 'Picked', tone: 'success' });
      return h(
        'button',
        {
          type: 'button',
          class: 'dc-sys-option',
          role: 'radio',
          'aria-checked': on ? 'true' : 'false',
          tabindex: on ? '0' : '-1',
          'data-sheet': sheet.name,
          disabled,
          onClick: () => pickSheet(sheet.name, false),
        },
        h('span', { class: 'dc-data-file-mark', 'aria-hidden': 'true' }, icon('table', 16)),
        h(
          'span',
          { class: 'dc-data-file-text' },
          h('span', { class: 'dc-data-file-name' }, sheet.name),
          metaText === '' ? null : h('span', { class: 'dc-data-file-meta' }, metaText),
        ),
        badge,
      );
    });
    sheetsList.replaceChildren(...nodes);
    if (hadFocus) sheetsList.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  };

  // ---------------------------------------------------------------- the table as read
  const typeSelects: SelectHandle[] = [];
  const paintView = (view: ReturnType<typeof previewView>, read: PreviewTable): void => {
    for (const select of typeSelects.splice(0)) select.dispose();
    const heads = view.columns.map((column) => {
      const holder = h('div', { class: 'dc-data-import-type' });
      const select = mountSelect(holder, {
        label: `Type of ${column.name}`,
        value: column.type,
        options: TYPE_OPTIONS.map(({ id, label }) => ({ id, label })),
        disabled,
        onChange: (id) => {
          const type = TYPE_OPTIONS.find((option) => option.id === id)?.id ?? 'text';
          change('types', { ...choices.types, [column.name]: type });
        },
      });
      typeSelects.push(select);
      const name = h('span', { class: 'dc-data-import-name', title: column.name }, column.name);
      const bad = column.bad > 0 ? h('span', { class: 'dc-data-import-bad' }, `${column.bad} blank`) : null;
      return h('th', { scope: 'col', 'data-picked': String(column.picked) }, name, holder, bad);
    });
    const more = view.moreColumns > 0 ? [h('th', { scope: 'col', class: 'dc-data-import-more' }, `+${view.moreColumns.toLocaleString(locale())} more`)] : [];
    const body = view.rows.map((row) =>
      h('tr', null, ...view.columns.map((column) => {
        const text = row[column.index] ?? '';
        return h('td', { title: text.length > 24 ? text : null }, text);
      }), ...(view.moreColumns > 0 ? [h('td', { class: 'dc-data-import-more' })] : [])),
    );
    table.replaceChildren(h('thead', null, h('tr', null, ...heads, ...more)), h('tbody', null, ...body));
    caption.textContent = view.caption;
    warnings.replaceChildren(...view.warnings.map((line) => h('li', null, line)));
    warnings.hidden = view.warnings.length === 0;
    ask.hidden = !view.askHeader;
    if (options.format !== 'xlsx') {
      delimiterHost.hidden = !view.showDelimiter;
      dateHost.hidden = !view.showDateOrder;
      if (read.delimiter !== null) delimiter.update({ value: read.delimiter });
      encoding.update({ value: read.encoding });
      decimal.update({ value: read.decimal });
      dateOrder.update({ value: read.dateOrder ?? choices.dateOrder ?? dateOrderOfLocale });
      header.update({ checked: read.header });
    }
    status.textContent = previewStatusLine(view.caption, view.columns.length + view.moreColumns, view.warnings.length);
  };

  const paintTable = (read: ReadTable): void => {
    const view = previewView(read, choices, { format: options.format, complete: head?.complete ?? false });
    paintView(view, read);
  };

  const paintXlsx = (response: DataPreviewResponse): PreviewTable => {
    const sheet = xlsxSheets.find((one) => one.name === selectedSheet) ?? null;
    const { table: previewTable, view } = xlsxPreview(response, choices, sheet);
    paintSheetChoices();
    paintView(view, previewTable);
    return previewTable;
  };

  // ---------------------------------------------------------------- reading
  const setState = (next: PreviewState): void => {
    state = next;
    el.dataset.state = next.kind;
    el.setAttribute('aria-busy', String(next.kind === 'reading'));
    options.onState(next);
  };

  const showRefusal = (message: string): void => {
    refusal.textContent = message;
    refusal.hidden = false;
    tableBox.hidden = true;
    caption.hidden = true;
    warnings.hidden = true;
    ask.hidden = true;
    sheetsBlock.remove();
    status.textContent = message;
    setState({ kind: 'refused', message });
    performance.mark('dc-import-drawn');
  };

  // Parsed once per way of reading the file; a column type change only types the rows again (review item 6).
  const reader = previewReader(
    (read) => parseSourceFile([head?.bytes ?? new Uint8Array()], { name: options.file.name, read, localeDateOrder: dateOrderOfLocale }),
    (parsed, columns) => typeSourceTable(parsed, columns),
  );

  const run = async (): Promise<void> => {
    if (head === null) return;
    seq += 1;
    const mine = seq;
    let result: ReadResult;
    try {
      result = await reader.read(choices);
    } catch (error) {
      result = { ok: false, refusal: { code: 'not-text', message: `Couldn’t read this file. ${errorText(error)}` } };
    }
    if (mine !== seq || disposed) return;
    if (!result.ok) {
      showRefusal(refusalText(result.refusal));
      return;
    }
    refusal.hidden = true;
    tableBox.hidden = false;
    caption.hidden = false;
    paintTable(result.table);
    setState({ kind: 'ready', table: result.table, sheets: null, sheet: null });
    performance.mark('dc-import-drawn');
  };

  const runXlsx = async (): Promise<void> => {
    if (options.xlsx === undefined) {
      showRefusal('This workbook can’t be previewed here.');
      return;
    }
    seq += 1;
    const mine = seq;
    xlsxResponse = null;
    refusal.hidden = true;
    if (state.kind !== 'reading') {
      paintSkeleton();
      tableBox.hidden = false;
      caption.hidden = false;
      warnings.hidden = true;
    }
    setState({ kind: 'reading' });
    // Route 6 reads `name` from the body (src/service/routes/data.ts); the shared body type has not caught up yet.
    const body = {
      uploadId: options.xlsx.uploadId,
      name: options.file.name,
      read: previewReadOptions(choices),
      ...(selectedSheet === null ? {} : { sheet: selectedSheet }),
    } as DataPreviewBody;
    let response: DataPreviewResponse;
    try {
      response = await client.call('POST /data/:slug/sources/preview', { params: { slug: options.xlsx.slug }, body });
    } catch (error) {
      if (mine !== seq || disposed) return;
      showRefusal(`Couldn’t read the workbook. ${errorText(error)}`);
      return;
    }
    if (mine !== seq || disposed) return;
    if (response.refused !== null) {
      showRefusal(curlyApostrophes(response.refused));
      return;
    }
    xlsxResponse = response;
    xlsxSheets = orderedSheets(response.sheets ?? []);
    if (selectedSheet === null || !xlsxSheets.some((sheet) => sheet.name === selectedSheet)) {
      selectedSheet = firstSheetName(xlsxSheets);
    }
    const nextTable = paintXlsx(response);
    setState({ kind: 'ready', table: nextTable, sheets: xlsxSheets, sheet: selectedSheet });
    performance.mark('dc-import-drawn');
  };

  const pickSheet = (name: string, focus: boolean): void => {
    if (disabled || name === selectedSheet) return;
    if (!xlsxSheets.some((sheet) => sheet.name === name)) return;
    selectedSheet = name;
    choices = withChoice(choices, 'types', {});
    performance.mark('dc-import-change');
    paintSheetChoices();
    if (focus) sheetsList.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    void runXlsx();
  };

  sheetsList.addEventListener('keydown', (event) => {
    if (options.format !== 'xlsx' || disabled) return;
    if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const items = [...sheetsList.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    let next = at;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (at + 1) % items.length;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (at - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    const name = items[next]?.dataset.sheet;
    if (name !== undefined) pickSheet(name, true);
  });

  const change = <K extends keyof ImportChoices>(key: K, value: ImportChoices[K]): void => {
    if (disabled) return;
    performance.mark('dc-import-change');
    choices = withChoice(choices, key, value);
    if (options.format === 'xlsx') {
      if (xlsxResponse !== null) {
        const nextTable = paintXlsx(xlsxResponse);
        setState({ kind: 'ready', table: nextTable, sheets: xlsxSheets, sheet: selectedSheet });
        performance.mark('dc-import-drawn');
      }
      return;
    }
    void run();
  };

  let disposed = false;
  paintSkeleton();
  if (options.format === 'xlsx') {
    void runXlsx();
  } else {
    readHead(options.file, options.format).then(
      (read) => {
        if (disposed) return;
        head = read;
        void run();
      },
      (error: unknown) => {
        if (disposed) return;
        showRefusal(`Couldn’t read this file. ${errorText(error)}`);
      },
    );
  }

  return {
    el,
    state: () => state,
    toAdd: () => {
      if (state.kind !== 'ready') return null;
      const sheet = state.sheet ?? undefined;
      return { read: addReadOptions(state.table), columns: columnsToAdd(state.table), ...(sheet === undefined ? {} : { sheet }) };
    },
    setDisabled: (next) => {
      disabled = next;
      el.dataset.disabled = String(next);
      for (const select of [delimiter, encoding, decimal, dateOrder]) select.update({ disabled: next });
      header.update({ disabled: next });
      yes.set({ disabled: next });
      no.set({ disabled: next });
      for (const select of typeSelects) select.update({ disabled: next });
      for (const radio of sheetsList.querySelectorAll<HTMLButtonElement>('[role="radio"]')) radio.disabled = next;
    },
    dispose: () => {
      disposed = true;
      seq += 1;
      reader.drop();
      head = null;
      for (const select of typeSelects.splice(0)) select.dispose();
      for (const select of [delimiter, encoding, decimal, dateOrder]) select.dispose();
      header.dispose();
      el.remove();
    },
  };
};

// ---------------------------------------------------------------- the upload's line: progress, Stop, and what went wrong

export type UploadLine = {
  el: HTMLElement;
  /** Starts sending `file`; resolves to its upload id, or null when the person stopped it (the line says so). */
  send: (file: File) => Promise<string | null>;
  fail: (message: string) => void;
  clear: () => void;
  busy: () => boolean;
  /** Stops a send in flight (the sheet closed under it). */
  cancel: () => void;
};

export const mountUploadLine = (options: { compact: boolean }): UploadLine => {
  const text = h('span', { class: 'dc-data-upload-text' });
  const barHost = h('div', { class: 'dc-data-upload-bar' });
  let bar: ProgressHandle | null = null;
  let current: DataUpload | null = null;
  const stop = btn({ label: 'Stop', variant: 'ghost', size: options.compact ? 'default' : 'xs', onClick: () => current?.cancel() });
  // The words and percent are the line's own; the kit's bar draws without its caption, named by the same words.
  const said = h('span', { class: 'dc-sr-only', role: 'status' });
  const progress = h('div', { class: 'dc-data-upload', hidden: true }, h('div', { class: 'dc-data-upload-row' }, text, stop.el), barHost, said);
  const failure = h('p', { class: 'dc-form-error dc-data-upload-failure', role: 'alert', hidden: true });
  const el = h('div', { class: 'dc-data-upload-line' }, progress, failure);
  return {
    el,
    busy: () => current !== null,
    cancel: () => current?.cancel(),
    clear: () => {
      failure.hidden = true;
      progress.hidden = true;
    },
    fail: (message) => {
      progress.hidden = true;
      failure.textContent = message;
      failure.hidden = false;
    },
    send: async (file) => {
      failure.hidden = true;
      progress.hidden = false;
      stop.el.hidden = false;
      text.textContent = progressLine(file.name, 0);
      bar ??= mountProgress(barHost, { value: 0 });
      bar.update({ value: 0 });
      barHost.querySelector('[role=progressbar]')?.setAttribute('aria-label', `Adding ${shownName(file.name)}`);
      said.textContent = `Adding ${shownName(file.name)}.`;
      const upload = uploadDataFile(file, (fraction) => {
        text.textContent = progressLine(file.name, fraction);
        bar?.update({ value: Math.round(fraction * 100) });
      });
      current = upload;
      try {
        const id = await upload.done;
        // The file is in: there is nothing left to stop, so Stop goes rather than doing nothing.
        stop.el.hidden = true;
        return id;
      } catch (error) {
        if (error instanceof UploadCancelled) {
          progress.hidden = true;
          failure.textContent = ADD_STOPPED;
          failure.hidden = false;
          return null;
        }
        throw error;
      } finally {
        current = null;
      }
    },
  };
};

// ---------------------------------------------------------------- adding a file to an open data page

export type AddFileSheetOptions = {
  host: HTMLElement;
  layout: DataLayout;
  slug: string;
  file: File;
  format: ImportFormat;
  /** The page's definition hash now (the add is a compare-and-swap on it). */
  baseSha: () => string;
  onAdded: (page: DataPageResponse, name: string) => void;
};

export const openAddFileSheet = (options: AddFileSheetOptions): { close: () => void } => {
  const compact = options.layout !== 'page';
  const { file } = options;
  const line = mountUploadLine({ compact: options.layout === 'phone' });
  let preview: ImportPreviewHandle | null = null;
  let addButton: BtnHandle | null = null;
  /** The staged workbook the preview reads, until Add takes it or the sheet closes. */
  let previewUploadId: string | null = null;
  /** Closed (Cancel, Escape, the close button, the page going): nothing more is sent. */
  let closed = false;
  const sheet = openSheet(options.host, {
    title: `Add ${shownName(file.name)}`,
    variant: 'dialog',
    subtitle: `${fileSize(file.size, locale())}. Check how it reads, then add it as a source.`,
    onClose: () => {
      closed = true;
      line.cancel();
      preview?.dispose();
      preview = null;
      if (previewUploadId !== null) {
        const id = previewUploadId;
        previewUploadId = null;
        void freeUpload(id);
      }
    },
  });
  sheet.el.classList.add('dc-data-import-sheet');
  sheet.el.dataset.compact = String(compact);
  sheet.el.dataset.layout = options.layout;

  const cancel = btn({ label: 'Cancel', variant: 'ghost', size: options.layout === 'phone' ? 'default' : 'sm', onClick: () => sheet.close() });
  addButton = btn({
    label: 'Add',
    variant: 'default',
    emphasis: 'primary',
    size: options.layout === 'phone' ? 'default' : 'sm',
    disabled: true,
    title: 'Wait for the preview first',
    onClick: () => void add(),
  });
  const previewSlot = h('div', { class: 'dc-data-preview-slot' });

  const mountPreview = (uploadId?: string): void => {
    preview?.dispose();
    preview = mountImportPreview({
      file,
      format: options.format,
      layout: options.layout,
      ...(uploadId === undefined ? {} : { xlsx: { slug: options.slug, uploadId } }),
      onState: (state) => {
        addButton?.set({ disabled: state.kind !== 'ready', title: state.kind === 'refused' ? 'This file can’t be added as it is' : state.kind === 'reading' ? 'Wait for the preview first' : '' });
      },
    });
    previewSlot.replaceChildren(preview.el);
  };

  /** A workbook is sent first so the service can list its sheets; the other readers preview in the panel. */
  const loadPreview = (): void => {
    if (options.format !== 'xlsx') {
      mountPreview();
      return;
    }
    addButton?.set({ label: 'Add', disabled: true, title: 'Wait for the preview first' });
    void (async () => {
      try {
        const uploadId = await line.send(file);
        if (uploadId === null) {
          if (closed) return;
          addButton?.set({ label: 'Try again', disabled: false, title: 'Read the workbook again' });
          return;
        }
        if (closed) {
          void freeUpload(uploadId);
          return;
        }
        previewUploadId = uploadId;
        line.clear();
        mountPreview(uploadId);
      } catch (error) {
        if (closed) return;
        line.fail(`Couldn’t read ${shownName(file.name)}. ${errorText(error)}`);
        addButton?.set({ label: 'Try again', disabled: false, title: 'Read the workbook again' });
      }
    })();
  };

  const add = async (): Promise<void> => {
    if (preview === null) {
      loadPreview();
      return;
    }
    const ready = preview.toAdd();
    if (!ready || !addButton) return;
    addButton.set({ loading: true });
    preview.setDisabled(true);
    try {
      let uploadId = previewUploadId;
      previewUploadId = null;
      if (uploadId === null) {
        uploadId = await line.send(file);
        if (uploadId === null) {
          if (!closed) addButton.set({ label: 'Try again' });
          return;
        }
      } else line.clear();
      // Closed while the file was going up: it isn't added, and the staged copy is freed.
      if (closed) {
        void freeUpload(uploadId);
        return;
      }
      const body = {
        uploadId,
        name: file.name,
        read: ready.read,
        columns: ready.columns,
        baseSha: options.baseSha(),
        ...(ready.sheet === undefined ? {} : { sheet: ready.sheet }),
      };
      const page = await client.call('POST /data/:slug/sources', { params: { slug: options.slug }, body });
      sheet.close();
      options.onAdded(page, file.name);
    } catch (error) {
      if (closed) return;
      // The file and the choices stay: Add again tries again.
      line.fail(addFailedLine(file.name, errorText(error)));
      addButton.set({ label: 'Try again' });
    } finally {
      addButton.set({ loading: false });
      preview?.setDisabled(false);
    }
  };

  sheet.body.append(previewSlot, line.el);
  sheet.foot.append(cancel.el, addButton.el);
  loadPreview();
  return { close: () => sheet.close() };
};
