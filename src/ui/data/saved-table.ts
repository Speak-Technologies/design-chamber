// The saved-rows table on a data page (documentation/specs/phase-5-data-plan.md T11; AD-D13): an editable card drawn in
// place of the read-only table part when a part marks a saved dataset editable. A cell edits by its column's type (a
// number field, a date picker, a list of the column's allowed values, a yes/no box), a row can be deleted and undone
// for 30 seconds, and on the phone a row opens in a sheet. A conflict (409) keeps what the user typed and shows the
// agent's version beside it; a service that is down keeps the typed value and sends it when it answers again.
// Charts and the other parts follow at once: every write calls the view's `onChanged` (which asks the service again).
//
// Every value is drawn with textContent; column names, cells and sentences from the service are data. Host tokens only.

import type { SavedRowOp, SavedRowsBody } from '../../shared/api.ts';
import type { TableResult } from '../../shared/data/result.ts';
import type { RowValue } from '../../shared/data/types.ts';
import type { PlannedPart } from '../../shared/data/view-plan.ts';
import { DATA_CELL_CHARS_MAX, DATA_UNDO_MS } from '../../shared/limits.ts';
import { createScope, errorText, h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { mountUndoNotice } from '../components/folder-actions.ts';
import { btn, openSheet, type BtnHandle, type SheetHandle } from '../components/kit.ts';
import { client, feed } from '../guest.ts';
import { curlyApostrophes } from '../model/format.ts';
import { partMenuEntries, type DataLayout, type PartMenuId } from '../model/data-view-model.ts';
import {
  SAVED_FULL_SENTENCE,
  SAVED_OFFLINE_SENTENCE,
  createSavedRowsController,
  displayCell,
  displayFromRaw,
  editInitial,
  gridNext,
  inputFor,
  rowLabelOf,
  sameSavedValue,
  savedColumnsOf,
  savedTableFull,
  toggleYesNo,
  undoTitleFor,
  validateSavedCell,
  valueFromEdit,
  type GridSpot,
  type SavedColumn,
  type SavedRequest,
  type SavedRowsController,
  type SavedOutcome,
  type SavedRowsTransport,
} from '../model/data-saved-model.ts';
import { partMenuButton, type PartEditing } from './part-menu.ts';

export type SavedTableOptions = {
  /** The view's root, where the phone's row sheet opens. */
  host: HTMLElement;
  slug: string;
  dataset: string;
  layout: DataLayout;
  coarse: boolean;
  locale: () => string;
  timeZone: string;
  definition: () => unknown;
  /** Why editing is off here (a newer build's page), or null when it can be edited. */
  canEdit: () => string | null;
  hasFormula: (partId: string) => boolean;
  onMenu: (part: PlannedPart, id: PartMenuId, anchor: HTMLElement) => void;
  /** Hand edits to the part: its menu rows, and a double-click on its title. */
  editing?: PartEditing;
  /** A write or an undo succeeded: the numbers and charts on the page ask again. */
  onChanged: () => void;
  say: (text: string) => void;
};

export type SavedTableView = {
  el: HTMLElement;
  update: (part: PlannedPart, data: TableResult) => void;
  dispose: () => void;
};

type Draft = {
  key: string;
  rowId: string;
  column: string;
  rawValue: RowValue;
  display: string;
  editText: string;
  request: SavedRequest | null;
  saved: boolean;
  error: string | null;
};

type DraftState = 'pending' | 'offline' | 'conflict' | 'error' | 'saved';

type Editing = {
  rowId: string;
  column: string;
  col: number;
  key: string;
  text: string;
  initial: string;
  openedAt: number;
  read: () => RowValue;
  setInvalid: (bad: boolean) => void;
  invalid: boolean;
};

type FocusRequest = { kind: 'editor' } | { kind: 'cell'; rowId: string; col: number } | null;

type ControlHandle = {
  el: HTMLElement;
  input: HTMLInputElement | HTMLSelectElement;
  read: () => RowValue;
  focus: () => void;
  setInvalid: (bad: boolean) => void;
};

type SheetField = {
  column: SavedColumn;
  col: number;
  original: RowValue;
  control: ControlHandle;
  error: HTMLElement;
  agent: HTMLElement;
};

const cellKey = (rowId: string, column: string): string => `${rowId}\u0000${column}`;
const oneLine = (text: string, max: number): string => {
  const chars = Array.from(curlyApostrophes(text).replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : chars.join('');
};

const currencySymbol = (code: string, locale: string): string => {
  try {
    const parts = new Intl.NumberFormat(locale, { style: 'currency', currency: code }).formatToParts(0);
    return parts.find((part) => part.type === 'currency')?.value ?? code;
  } catch {
    return code;
  }
};

export const createSavedTable = (firstPart: PlannedPart, firstData: TableResult, options: SavedTableOptions): SavedTableView => {
  const root = h('section', { class: 'dc-data-part dc-saved-part', role: 'group', 'data-kind': 'table', 'data-state': 'ok', 'data-editable': 'true' });
  root.dataset.part = firstPart.id;
  const title = h('h2', { class: 'dc-data-part-title' });
  title.addEventListener('dblclick', () => options.editing?.rename(part, root));
  const chip = h('span', { class: 'dc-data-chip dc-saved-chip', 'data-tone': 'info' }, 'You can edit this');
  const addButton: BtnHandle = btn({
    label: 'Add row',
    variant: 'outline',
    size: options.layout === 'phone' ? 'default' : 'xs',
    icon: 'plus',
    onClick: () => void addRow(),
  });
  addButton.el.classList.add('dc-saved-add');
  const menuSlot = h('span', { class: 'dc-data-part-menu' });
  const head = h('header', { class: 'dc-data-part-head dc-saved-head' }, title, chip, addButton.el, menuSlot);
  const whyId = nextId('dc-saved-why');
  const why = h('p', { class: 'dc-saved-why', id: whyId, hidden: true });
  const scroll = h('div', { class: 'dc-saved-scroll' });
  const statusBar = h('div', { class: 'dc-saved-status', role: 'status', 'aria-live': 'polite' });
  const undoHost = h('div', { class: 'dc-saved-undo' });
  const body = h('div', { class: 'dc-saved-body' }, scroll, statusBar, undoHost);
  root.append(head, why, body);

  const undo = mountUndoNotice({ local: true, ttlMs: DATA_UNDO_MS });
  undoHost.append(undo.el);
  const scope = createScope();

  const transport: SavedRowsTransport = {
    patch: (input: SavedRowsBody) => client.call('PATCH /data/:slug/saved/:dataset', { params: { slug: options.slug, dataset: options.dataset }, body: input }),
    undo: (undoId: string) => client.call('POST /data/:slug/saved/:dataset/undo', { params: { slug: options.slug, dataset: options.dataset }, body: { undoId } }),
  };
  const controller: SavedRowsController = createSavedRowsController({ transport });

  let part: PlannedPart = firstPart;
  let data: TableResult = firstData;
  let lastData: TableResult | null = null;
  let columns: SavedColumn[] = [];
  const drafts = new Map<string, Draft>();
  const deletedIds = new Set<string>();
  const pendingDeletes = new Map<string, number>();
  let editing: Editing | null = null;
  let validationError: string | null = null;
  let transientError: string | null = null;
  let active: { rowId: string; col: number } | null = null;
  let focusRequest: FocusRequest = null;
  let focusRowId: string | null = null;
  let addRequest: SavedRequest | null = null;
  let dirty = false;
  let disposed = false;
  let menuKey = '';
  let menuButton: HTMLElement | null = null;
  let sheet: SheetHandle | null = null;
  let sheetCleanup: (() => void) | null = null;
  let opNotes = new Map<number, { message: string; retry: () => void; discard: () => void }>();
  const blurTimers = new Set<ReturnType<typeof setTimeout>>();
  let pointerHandled = false;
  let pointerHandledTimer: ReturnType<typeof setTimeout> | null = null;

  const opts = (): { locale: string; timeZone: string } => ({ locale: options.locale(), timeZone: options.timeZone });
  const rows = (): TableResult['rows'] => (Array.isArray(data.rows) ? data.rows : []);
  const visibleRows = (): TableResult['rows'] => rows().filter((row) => !deletedIds.has(row.id));
  const totalRows = (): number => {
    const state = controller.state();
    if (state.loaded) return state.total;
    const total = typeof data.total === 'number' && Number.isFinite(data.total) ? Math.floor(data.total) : rows().length;
    return Math.max(total, rows().length);
  };
  const colIndex = (name: string): number => columns.findIndex((column) => column.name === name);

  const draftState = (draft: Draft): DraftState => {
    if (draft.error !== null) return 'error';
    if (draft.saved) return 'saved';
    const request = draft.request;
    if (request === null) return 'pending';
    if (request.status === 'conflict') return 'conflict';
    if (request.status === 'error') return 'error';
    if (request.status === 'offline' || (request.status !== 'sending' && controller.state().offline)) return 'offline';
    return 'pending';
  };

  // ---------------------------------------------------------------- controls

  const makeControl = (column: SavedColumn, id: string, initial: { text: string; checked: boolean | null; raw: RowValue }): ControlHandle => {
    const kind = inputFor(column);
    if (kind.kind === 'select') {
      const select = h('select', { class: 'oc-sdk oc-sdk-input dc-saved-control', id });
      select.append(h('option', { value: '' }, 'Blank'));
      for (const option of kind.options) if (option !== '') select.append(h('option', { value: option }, option));
      if (initial.text !== '' && !kind.options.includes(initial.text)) select.append(h('option', { value: initial.text }, initial.text));
      select.value = initial.text;
      return {
        el: select,
        input: select,
        focus: () => select.focus(),
        read: () => {
          const value = select.value;
          return value === '' ? null : value;
        },
        setInvalid: (bad) => {
          if (bad) select.setAttribute('aria-invalid', 'true');
          else select.removeAttribute('aria-invalid');
        },
      };
    }
    if (kind.kind === 'checkbox') {
      const box = h('input', { type: 'checkbox', class: 'dc-saved-box', id });
      let touched = false;
      box.checked = initial.checked === true;
      if (initial.checked === null) box.indeterminate = true;
      box.addEventListener('change', () => void (touched = true));
      const wrap = h('span', { class: 'dc-saved-boxwrap' }, box);
      return {
        el: wrap,
        input: box,
        focus: () => box.focus(),
        read: () => (touched ? box.checked : initial.raw),
        setInvalid: (bad) => {
          if (bad) box.setAttribute('aria-invalid', 'true');
          else box.removeAttribute('aria-invalid');
        },
      };
    }
    const type = kind.kind === 'date' ? 'date' : kind.kind === 'datetime' ? 'datetime-local' : kind.kind === 'number' ? 'number' : 'text';
    const input = h('input', { type, class: 'oc-sdk oc-sdk-input dc-saved-control', id });
    if (kind.kind === 'number') {
      input.setAttribute('step', 'any');
      input.setAttribute('inputmode', 'decimal');
    }
    if (column.type === 'text') input.setAttribute('maxlength', String(DATA_CELL_CHARS_MAX));
    input.value = initial.text;
    let el: HTMLElement = input;
    if (kind.kind === 'number' && column.type !== 'number') {
      const unit = column.type === 'percent' ? '%' : column.currency === undefined ? '' : currencySymbol(column.currency, opts().locale);
      if (unit !== '') el = h('span', { class: 'dc-saved-unitwrap' }, input, h('span', { class: 'dc-saved-unit', 'aria-hidden': 'true' }, unit));
    }
    return {
      el,
      input,
      focus: () => input.focus(),
      read: () => valueFromEdit(input.value, column),
      setInvalid: (bad) => {
        if (bad) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      },
    };
  };

  // ---------------------------------------------------------------- writing

  const locked = (): string | null => options.canEdit();

  const showLocked = (): void => {
    const reason = locked();
    if (reason === null) return;
    transientError = reason;
    renderStatus();
  };

  const clearTransient = (): void => {
    if (transientError !== null) {
      transientError = null;
      renderStatus();
    }
  };

  const sendDraft = (draft: Draft): void => {
    const op: SavedRowOp = { op: 'set', row: draft.rowId, column: draft.column, value: draft.rawValue };
    const applied = controller.apply([op]);
    draft.request = applied.request;
    draft.saved = false;
    draft.error = null;
    drafts.set(draft.key, draft);
    paint();
    void applied.result.then((outcome) => {
      if (disposed || drafts.get(draft.key) !== draft) return;
      if (outcome.ok) {
        draft.request = null;
        draft.saved = true;
        draft.rawValue = draft.rawValue;
        draft.display = draft.display;
        options.onChanged();
        options.say('Saved.');
        paint();
      } else if (outcome.kind === 'conflict') {
        paint();
        options.onChanged();
        options.say(outcome.message);
      } else {
        paint();
      }
    });
  };

  const setCell = (rowId: string, column: SavedColumn, col: number, rawValue: RowValue, editText: string): void => {
    const key = cellKey(rowId, column.name);
    const checked = validateSavedCell(column, rawValue);
    if (!checked.ok) {
      validationError = checked.message;
      renderStatus();
      return;
    }
    const previous = drafts.get(key);
    if (previous !== undefined && sameSavedValue(previous.rawValue, checked.value) && draftState(previous) !== 'error') {
      if (previous.request?.status === 'conflict' || previous.request?.status === 'error') {
        const draft = { ...previous, rawValue: checked.value, display: displayFromRaw(checked.value, column, opts()), editText, error: null };
        drafts.set(key, draft);
        sendDraft(draft);
        return;
      }
      editing = null;
      validationError = null;
      renderTable();
      return;
    }
    const cellValue = currentCell(rowId, col);
    if (previous === undefined && sameSavedValue(cellValue, checked.value)) {
      editing = null;
      validationError = null;
      renderTable();
      return;
    }
    validationError = null;
    const display = displayFromRaw(checked.value, column, opts());
    if (previous === undefined) {
      const draft: Draft = { key, rowId, column: column.name, rawValue: checked.value, display, editText, request: null, saved: false, error: null };
      sendDraft(draft);
    } else {
      const draft = { ...previous, rawValue: checked.value, display, editText, request: null, saved: false, error: null };
      sendDraft(draft);
    }
  };

  const currentCell = (rowId: string, col: number): RowValue => {
    const row = rows().find((one) => one.id === rowId);
    const value = row?.cells[col];
    return value === undefined ? null : value;
  };

  const resubmitDraft = (draft: Draft): void => {
    const column = columns.find((one) => one.name === draft.column);
    if (column === undefined) return;
    const checked = validateSavedCell(column, draft.rawValue);
    if (!checked.ok) {
      draft.error = checked.message;
      paint();
      return;
    }
    draft.error = null;
    opNotes.delete(draft.request?.id ?? -1);
    const next = { ...draft, rawValue: checked.value, request: null, saved: false };
    sendDraft(next);
  };

  const useAgentVersion = (draft: Draft): void => {
    drafts.delete(draft.key);
    if (editing?.key === draft.key) editing = null;
    validationError = null;
    focusRequest = { kind: 'cell', rowId: draft.rowId, col: Math.max(0, colIndex(draft.column)) };
    paint();
    options.onChanged();
  };

  const addRow = (): void => {
    if (disposed) return;
    const reason = locked();
    if (reason !== null) {
      transientError = reason;
      renderStatus();
      return;
    }
    if (savedTableFull(totalRows())) {
      transientError = SAVED_FULL_SENTENCE;
      renderStatus();
      return;
    }
    if (addRequest !== null) return;
    clearTransient();
    const applied = controller.apply([{ op: 'add', values: {} }]);
    addRequest = applied.request;
    paint();
    void applied.result.then((outcome) => {
      if (disposed) return;
      if (addRequest === applied.request) addRequest = null;
      if (outcome.ok) {
        const before = new Set(rows().map((one) => one.id));
        const added = [...outcome.response.rows].reverse().find((one) => !before.has(one.id));
        if (added !== undefined) focusRowId = added.id;
        options.onChanged();
        options.say('Row added.');
        paint();
      } else {
        const id = applied.request.id;
        opNotes.set(id, {
          message: outcome.message,
          retry: () => {
            opNotes.delete(id);
            addRow();
          },
          discard: () => {
            opNotes.delete(id);
            renderStatus();
          },
        });
        paint();
      }
    });
  };

  const deleteRow = (rowId: string): { request: SavedRequest; result: Promise<SavedOutcome> } => {
    const column = columns[0];
    const index = rows().findIndex((one) => one.id === rowId);
    const row = rows()[index];
    const label = row === undefined || column === undefined ? '' : rowLabelOf(row.cells, columns, opts());
    const applied = controller.apply([{ op: 'delete', row: rowId }]);
    pendingDeletes.set(rowId, applied.request.id);
    paint();
    void applied.result.then((outcome) => {
      if (disposed) return;
      if (pendingDeletes.get(rowId) === applied.request.id) pendingDeletes.delete(rowId);
      if (outcome.ok) {
        deletedIds.add(rowId);
        const undoId = outcome.response.undoId;
        if (undoId !== null) {
          undo.show({
            title: undoTitleFor(label),
            onUndo: async () => {
              try {
                await controller.undo(undoId);
                deletedIds.delete(rowId);
                options.onChanged();
                options.say('Row put back.');
                paint();
              } catch (error) {
                transientError = `Couldn’t undo that. ${errorText(error)}`;
                paint();
              }
            },
          });
        }
        options.onChanged();
        options.say('Row removed.');
        paint();
      } else {
        const id = applied.request.id;
        opNotes.set(id, {
          message: outcome.message,
          retry: () => {
            opNotes.delete(id);
            deleteRow(rowId);
          },
          discard: () => {
            opNotes.delete(id);
            renderStatus();
          },
        });
        paint();
      }
    });
    return { request: applied.request, result: applied.result };
  };

  // ---------------------------------------------------------------- editing inline

  const startEdit = (rowId: string, column: SavedColumn, col: number): void => {
    if (locked() !== null) {
      showLocked();
      return;
    }
    if (options.layout === 'phone') {
      openRowSheet(rowId);
      return;
    }
    if (column.type === 'yesno' && inputFor(column).kind === 'checkbox') {
      const key = cellKey(rowId, column.name);
      const draft = drafts.get(key);
      const current = draft?.rawValue ?? currentCell(rowId, col);
      const next = toggleYesNo(current === null ? null : current);
      setCell(rowId, column, col, next, next ? 'true' : 'false');
      return;
    }
    if (editing !== null && editing.key !== cellKey(rowId, column.name)) {
      const committed = commitEdit();
      if (!committed) return;
    }
    const key = cellKey(rowId, column.name);
    const draft = drafts.get(key);
    const initial = draft?.editText ?? editInitial(currentCell(rowId, col), column, opts());
    editing = {
      rowId,
      column: column.name,
      col,
      key,
      text: initial,
      initial,
      openedAt: Date.now(),
      read: () => valueFromEdit(initial, column),
      setInvalid: () => undefined,
      invalid: false,
    };
    validationError = null;
    clearTransient();
    focusRequest = { kind: 'editor' };
    renderTable();
    focusEditor();
  };

  const cancelEdit = (focusCell = true): void => {
    if (editing === null) return;
    const cell = { rowId: editing.rowId, col: editing.col };
    editing = null;
    validationError = null;
    applyCellInvalid();
    focusRequest = focusCell ? { kind: 'cell', rowId: cell.rowId, col: cell.col } : null;
    renderTable();
  };

  const commitEdit = (focus: 'cell' | 'none' | GridSpot = 'cell'): boolean => {
    if (editing === null) return true;
    const current = editing;
    const column = columns.find((one) => one.name === current.column);
    if (column === undefined) {
      cancelEdit();
      return true;
    }
    const raw = current.read();
    const checked = validateSavedCell(column, raw);
    if (!checked.ok) {
      validationError = checked.message;
      editing.invalid = true;
      current.setInvalid(true);
      renderStatus();
      return false;
    }
    editing = null;
    validationError = null;
    if (focus === 'cell') focusRequest = { kind: 'cell', rowId: current.rowId, col: current.col };
    else if (typeof focus === 'object') {
      const visible = visibleRows();
      const rowId = visible[focus.row]?.id;
      focusRequest = rowId === undefined ? null : { kind: 'cell', rowId, col: focus.col };
    } else {
      focusRequest = null;
    }
    setCell(current.rowId, column, current.col, checked.value, current.text.trim());
    return true;
  };

  const applyCellInvalid = (): void => {
    // The editor is rebuilt by renderTable; nothing else holds the invalid mark.
  };

  const focusEditor = (): void => {
    const activeEl = root.ownerDocument.activeElement;
    if (editing === null) return;
    const input = scroll.querySelector<HTMLElement>('.dc-saved-cell-editing .dc-saved-control');
    if (input === null) return;
    if (activeEl instanceof HTMLElement && input === activeEl) return;
    input.focus();
    if (input instanceof HTMLInputElement && input.type !== 'checkbox') {
      try {
        input.select();
      } catch {
        // A date or number field may refuse selection; focus alone is enough.
      }
    }
  };

  // ---------------------------------------------------------------- the phone's row sheet

  const openRowSheet = (rowId: string): void => {
    if (disposed) return;
    if (locked() !== null) {
      showLocked();
      return;
    }
    const row = rows().find((one) => one.id === rowId);
    if (row === undefined) return;
    sheetCleanup?.();
    sheet?.close();
    let stopListening: () => void = () => undefined;
    const cleanup = (): void => {
      stopListening();
      stopListening = () => undefined;
    };
    const handle = openSheet(options.host, {
      title: 'Edit row',
      subtitle: part.title || 'Saved rows',
      variant: options.layout === 'phone' ? 'full' : 'dialog',
      onClose: () => {
        cleanup();
        if (sheet === handle) {
          sheet = null;
          sheetCleanup = null;
        }
      },
    });
    sheet = handle;
    sheetCleanup = cleanup;
    handle.el.classList.add('dc-saved-sheet');
    const sheetMessage = h('p', { class: 'dc-saved-sheet-message', hidden: true, role: 'alert' });
    const form = h('form', { class: 'dc-saved-sheet-form', novalidate: true });
    const fields: SheetField[] = [];
    const base = nextId('dc-saved-field');
    columns.forEach((column, col) => {
      const key = cellKey(rowId, column.name);
      const draft = drafts.get(key);
      const original: RowValue = draft?.rawValue ?? row.cells[col] ?? null;
      const text = draft?.editText ?? editInitial(row.cells[col] ?? null, column, opts());
      const id = `${base}-${col}`;
      const control = makeControl(column, id, { text, checked: original === true ? true : original === false ? false : null, raw: original });
      const errorEl = h('p', { class: 'dc-saved-field-error', hidden: true });
      const agent = h('p', { class: 'dc-saved-field-agent', hidden: true });
      control.input.addEventListener('input', () => {
        control.setInvalid(false);
        errorEl.hidden = true;
        errorEl.textContent = '';
      });
      const field = h('div', { class: 'dc-saved-field oc-sdk-field' }, h('label', { class: 'oc-sdk-field-label', for: id }, column.label), control.el, agent, errorEl);
      fields.push({ column, col, original, control, error: errorEl, agent });
      form.append(field);
    });

    const deleteButton = btn({ label: 'Delete row', variant: 'ghost', size: 'default', icon: 'trash', onClick: () => void sheetDelete(rowId, handle) });
    deleteButton.el.classList.add('dc-saved-sheet-delete');
    const cancelButton = btn({ label: 'Cancel', variant: 'ghost', size: 'default', onClick: () => handle.close() });
    const saveButton = btn({ label: 'Save', variant: 'default', emphasis: 'primary', size: 'default', onClick: () => void sheetSave(rowId, handle, fields) });
    const spacer = h('span', { class: 'dc-saved-sheet-spacer' });
    handle.body.append(sheetMessage, form);
    handle.foot.append(deleteButton.el, spacer, cancelButton.el, saveButton.el);
    handle.el.dataset.sheetRow = rowId;
    handle.el.dataset.sheetBusy = 'false';

    stopListening = controller.subscribe(() => {
      if (sheet !== handle || handle.el.dataset.sheetBusy !== 'true') return;
      if (controller.state().offline) {
        sheetMessage.hidden = false;
        sheetMessage.textContent = SAVED_OFFLINE_SENTENCE;
      }
    });
  };

  const setSheetBusy = (handle: SheetHandle, busy: boolean): void => {
    handle.el.dataset.sheetBusy = String(busy);
    for (const button of handle.foot.querySelectorAll<HTMLButtonElement>('button')) button.disabled = busy;
  };

  const sheetMessageOf = (handle: SheetHandle): HTMLElement | null => handle.el.querySelector<HTMLElement>('.dc-saved-sheet-message');

  const sheetSave = async (rowId: string, handle: SheetHandle, fields: SheetField[]): Promise<void> => {
    if (handle.el.dataset.sheetBusy === 'true') return;
    const message = sheetMessageOf(handle);
    if (message !== null) {
      message.hidden = true;
      message.textContent = '';
    }
    const changed: { field: SheetField; value: RowValue }[] = [];
    let firstBad: SheetField | null = null;
    for (const field of fields) {
      field.error.hidden = true;
      field.error.textContent = '';
      field.agent.hidden = true;
      field.control.setInvalid(false);
      const value = field.control.read();
      if (sameSavedValue(value, field.original)) continue;
      const checked = validateSavedCell(field.column, value);
      if (!checked.ok) {
        field.error.hidden = false;
        field.error.textContent = checked.message;
        field.control.setInvalid(true);
        if (firstBad === null) firstBad = field;
        continue;
      }
      changed.push({ field, value: checked.value });
    }
    if (firstBad !== null) {
      firstBad.control.focus();
      return;
    }
    if (changed.length === 0) {
      handle.close();
      return;
    }
    const ops: SavedRowOp[] = changed.map(({ field, value }) => ({ op: 'set', row: rowId, column: field.column.name, value }));
    const requestDrafts: Draft[] = [];
    for (const { field, value } of changed) {
      const key = cellKey(rowId, field.column.name);
      const draft: Draft = {
        key,
        rowId,
        column: field.column.name,
        rawValue: value,
        display: displayFromRaw(value, field.column, opts()),
        editText: editInitial(value, field.column, opts()),
        request: null,
        saved: false,
        error: null,
      };
      requestDrafts.push(draft);
    }
    setSheetBusy(handle, true);
    const applied = controller.apply(ops);
    for (const draft of requestDrafts) {
      draft.request = applied.request;
      drafts.set(draft.key, draft);
    }
    paint();
    const outcome = await applied.result;
    if (disposed) return;
    if (outcome.ok) {
      // The sheet may have been closed while the service was down: the saved value still settles in the table.
      for (const draft of requestDrafts) {
        if (drafts.get(draft.key) === draft) {
          draft.request = null;
          draft.saved = true;
        }
      }
      options.onChanged();
      options.say('Saved.');
      paint();
      if (sheet === handle) handle.close();
      return;
    }
    if (sheet !== handle) return;
    setSheetBusy(handle, false);
    const messageEl = sheetMessageOf(handle);
    if (outcome.kind === 'conflict') {
      const fresh = outcome.freshRows.find((one) => one.id === rowId);
      for (const field of fields) {
        if (!changed.some((one) => one.field === field)) continue;
        field.agent.hidden = false;
        const raw = fresh?.values[field.column.name];
        const shown = raw === undefined ? 'Blank' : displayFromRaw(raw, field.column, opts()) || 'Blank';
        field.agent.textContent = `Agent’s version: ${shown}`;
      }
      if (messageEl !== null) {
        messageEl.hidden = false;
        messageEl.textContent = outcome.message;
      }
      options.onChanged();
      paint();
      return;
    }
    if (messageEl !== null) {
      messageEl.hidden = false;
      messageEl.textContent = outcome.message;
    }
    paint();
  };

  const sheetDelete = async (rowId: string, handle: SheetHandle): Promise<void> => {
    if (handle.el.dataset.sheetBusy === 'true') return;
    const message = sheetMessageOf(handle);
    if (message !== null) {
      message.hidden = true;
      message.textContent = '';
    }
    setSheetBusy(handle, true);
    const { result } = deleteRow(rowId);
    const outcome = await result;
    if (disposed || sheet !== handle) return;
    if (outcome.ok) {
      handle.close();
      return;
    }
    setSheetBusy(handle, false);
    const messageEl = sheetMessageOf(handle);
    if (messageEl !== null) {
      messageEl.hidden = false;
      messageEl.textContent = outcome.message;
    }
  };

  // ---------------------------------------------------------------- rendering

  const showDeleteColumn = (): boolean => options.layout !== 'phone';

  const paintHeader = (): void => {
    root.style.left = `${part.box.x}px`;
    root.style.top = `${part.box.y}px`;
    root.style.width = `${part.box.width}px`;
    root.style.height = `${part.box.height}px`;
    root.dataset.part = part.id;
    root.dataset.state = part.state;
    root.setAttribute('aria-label', part.label || part.title || 'Saved table');
    const heading = part.title || 'Untitled table';
    if (title.textContent !== heading) {
      title.textContent = heading;
      title.title = heading;
    }
    const lockReason = locked();
    chip.textContent = lockReason === null ? 'You can edit this' : 'Read only';
    chip.dataset.tone = lockReason === null ? 'info' : 'warning';
    const full = savedTableFull(totalRows());
    const reason = lockReason ?? (full ? SAVED_FULL_SENTENCE : null);
    why.hidden = reason === null;
    if (reason !== null) why.textContent = reason;
    const state = controller.state();
    const addBusy = addRequest !== null;
    addButton.set({
      disabled: reason !== null || addBusy,
      loading: addBusy && !state.offline,
      title: reason ?? 'Add a row',
    });
    if (reason !== null) addButton.el.setAttribute('aria-describedby', whyId);
    else addButton.el.removeAttribute('aria-describedby');
    const entries = partMenuEntries(part, { hasValueMark: false, hasFormula: options.hasFormula(part.id) });
    const key = `${part.id}:${heading}:${entries.map((entry) => entry.id).join(',')}`;
    if (key !== menuKey) {
      menuKey = key;
      menuButton?.remove();
      menuButton = entries.length > 0 || options.editing ? partMenuButton(part, entries, (selected, id, anchor) => options.onMenu(selected, id, anchor), options.editing) : null;
      menuSlot.replaceChildren(...(menuButton === null ? [] : [menuButton]));
    }
  };

  const draftAgentText = (draft: Draft): string | null => {
    if (draftState(draft) !== 'conflict') return null;
    const column = columns.find((one) => one.name === draft.column);
    if (column === undefined) return null;
    const fresh = draft.request?.freshRows?.find((one) => one.id === draft.rowId);
    const raw = fresh?.values[draft.column];
    return raw === undefined ? 'Blank' : displayFromRaw(raw, column, opts()) || 'Blank';
  };

  const messageRow = (text: string, tone: 'error' | 'info', actions: HTMLElement[] = []): HTMLElement =>
    h(
      'div',
      { class: 'dc-saved-message', 'data-tone': tone, role: tone === 'error' ? 'alert' : 'status' },
      h('p', { class: 'dc-saved-message-text' }, text),
      ...(actions.length > 0 ? [h('span', { class: 'dc-saved-message-actions' }, ...actions)] : []),
    );

  const renderStatus = (): void => {
    const items: HTMLElement[] = [];
    const state = controller.state();
    if (transientError !== null) {
      items.push(messageRow(transientError, 'error'));
    }
    if (validationError !== null) {
      items.push(messageRow(validationError, 'error'));
    }
    if (state.loadError !== null) {
      const retry = btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => controller.retryNow() });
      items.push(messageRow(`Couldn’t read the saved rows. ${state.loadError}`, 'error', [retry.el]));
    }
    let offlineShown = false;
    const offlineRow = (): HTMLElement => {
      offlineShown = true;
      const retry = btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => controller.retryNow() });
      return messageRow(SAVED_OFFLINE_SENTENCE, 'info', [retry.el]);
    };
    if (state.offline && (drafts.size > 0 || addRequest !== null || pendingDeletes.size > 0 || state.pending > 0)) {
      items.push(offlineRow());
    }
    for (const draft of drafts.values()) {
      const status = draftState(draft);
      if (status === 'conflict') {
        const save = btn({ label: 'Save again', variant: 'outline', size: 'xs', onClick: () => resubmitDraft(draft) });
        const theirs = btn({ label: 'Use agent’s version', variant: 'ghost', size: 'xs', onClick: () => useAgentVersion(draft) });
        items.push(messageRow(draft.request?.message ?? 'The agent changed these rows while you were editing. Your change wasn’t saved; try again.', 'error', [save.el, theirs.el]));
      } else if (status === 'error' && draft.request?.status === 'error') {
        const retry = btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => resubmitDraft(draft) });
        const discard = btn({ label: 'Discard', variant: 'ghost', size: 'xs', onClick: () => useAgentVersion(draft) });
        items.push(messageRow(draft.request.message ?? 'Couldn’t save this value.', 'error', [retry.el, discard.el]));
      }
    }
    for (const [id, note] of opNotes) {
      const retry = btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => note.retry() });
      const discard = btn({ label: 'Discard', variant: 'ghost', size: 'xs', onClick: () => note.discard() });
      items.push(messageRow(note.message, 'error', [retry.el, discard.el]));
      void id;
    }
    if (!offlineShown && state.offline && (state.pending > 0 || state.loading)) items.push(offlineRow());
    if (items.length === 0 && state.pending > 0) {
      items.push(messageRow('Saving…', 'info'));
    }
    if (items.length === 0) statusBar.replaceChildren();
    else statusBar.replaceChildren(...items);
  };

  const buildCellControl = (rowId: string, column: SavedColumn, col: number, editingCell: Editing | null): ControlHandle => {
    const id = nextId('dc-saved-cell');
    if (editingCell !== null) {
      const control = makeControl(column, id, { text: editingCell.text, checked: null, raw: null });
      editingCell.read = control.read;
      editingCell.setInvalid = control.setInvalid;
      return control;
    }
    const key = cellKey(rowId, column.name);
    const draft = drafts.get(key);
    const text = draft?.editText ?? editInitial(currentCell(rowId, col), column, opts());
    return makeControl(column, id, { text, checked: null, raw: null });
  };

  const editorCell = (rowId: string, column: SavedColumn, col: number, rowIndex: number): HTMLTableCellElement => {
    const cell = h('td', { class: 'dc-saved-cell dc-saved-cell-editing', 'data-type': column.type, 'data-col-index': String(col) });
    const control = buildCellControl(rowId, column, col, editing);
    cell.append(control.el);
    if (editing !== null) {
      if (editing.invalid) control.setInvalid(true);
      const input = control.input;
      const settle = (): void => {
        if (editing !== null) editing.text = input.value;
      };
      if (input instanceof HTMLSelectElement) {
        input.addEventListener('change', () => {
          if (commitEdit('cell')) {
            const cellKeyNow = cellKey(rowId, column.name);
            if (!drafts.has(cellKeyNow)) return;
          }
        });
      } else {
        input.addEventListener('input', () => {
          settle();
          if (validationError !== null) {
            validationError = null;
            control.setInvalid(false);
            renderStatus();
          }
        });
        input.addEventListener('change', () => {
          settle();
          if (input.type === 'date' || input.type === 'datetime-local') commitEdit('cell');
        });
        input.addEventListener('blur', () => {
          const timer = setTimeout(() => {
            blurTimers.delete(timer);
            if (disposed || editing === null || editing.key !== cellKey(rowId, column.name)) return;
            // The press that opened this editor can blur it a moment later; keep the field until the user moves on.
            if (Date.now() - editing.openedAt < 200) {
              focusEditor();
              return;
            }
            commitEdit('none');
          }, 0);
          blurTimers.add(timer);
        });
      }
      input.addEventListener('keydown', (event) => {
        if (!(event instanceof KeyboardEvent)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancelEdit();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          commitEdit('cell');
        } else if (event.key === 'Tab') {
          const visible = visibleRows();
          const next = gridNext({ row: rowIndex, col }, 'Tab', visible.length, columns.length, event.shiftKey);
          event.preventDefault();
          event.stopPropagation();
          if (next === null) {
            commitEdit('cell');
          } else {
            const rowIdNext = visible[next.row]?.id;
            if (rowIdNext !== undefined) commitEdit(next);
          }
        }
      });
    }
    return cell;
  };

  const displayCellNode = (rowId: string, column: SavedColumn, col: number, rowIndex: number, raw: RowValue): HTMLTableCellElement => {
    const key = cellKey(rowId, column.name);
    const draft = drafts.get(key);
    const status = draft === undefined ? null : draftState(draft);
    const cell = h('td', { class: 'dc-saved-cell', 'data-type': column.type, 'data-col-index': String(col) });
    const value = draft?.rawValue ?? raw;
    const text = draft?.display ?? displayCell(raw, column, opts());
    const kind = inputFor(column);
    const isCheck = kind.kind === 'checkbox';
    const statusSuffix = status === 'pending' ? ', not saved yet' : status === 'offline' ? ', waiting for the service' : status === 'conflict' ? ', your change' : status === 'error' ? ', not saved' : '';
    const button = h('button', {
      type: 'button',
      class: 'dc-saved-cellbtn',
      tabindex: '-1',
      'data-draft': status ?? '',
      ...(isCheck ? { role: 'checkbox', 'aria-checked': String(value === true) } : {}),
      'aria-label': isCheck
        ? `${column.label}, row ${rowIndex + 1}: ${value === true ? 'yes' : value === false ? 'no' : 'blank'}${statusSuffix}`
        : `${column.label}, row ${rowIndex + 1}: ${text === '' ? 'blank' : text}${statusSuffix}`,
    });
    if (isCheck) {
      button.append(h('span', { class: 'dc-saved-check', 'aria-hidden': 'true' }, ...(value === true ? [icon('check', 12)] : [])));
    } else {
      button.textContent = text;
    }
    cell.append(button);
    if (draft !== undefined && status === 'conflict') {
      const agent = draftAgentText(draft);
      if (agent !== null) cell.append(h('span', { class: 'dc-saved-agent' }, `Agent’s version: ${agent}`));
    }
    return cell;
  };

  const deleteCellNode = (rowId: string, rowIndex: number): HTMLTableCellElement => {
    const pending = pendingDeletes.has(rowId);
    const button = h('button', {
      type: 'button',
      class: 'oc-sdk dc-iconbtn dc-saved-del',
      'data-size': 'sm',
      tabindex: '-1',
      'aria-label': `Delete row ${rowIndex + 1}`,
      title: pending ? 'Removing this row…' : 'Delete row',
      disabled: pending || locked() !== null,
    }, icon('trash', 14));
    return h('td', { class: 'dc-saved-cell dc-saved-act', 'data-col-index': String(columns.length) }, button);
  };

  const focusTarget = (target: { rowId: string; col: number } | null): void => {
    if (target === null) return;
    const table = scroll.querySelector<HTMLTableElement>('.dc-saved-table');
    if (table === null) return;
    for (const tr of table.querySelectorAll<HTMLTableRowElement>('tbody tr[data-row-id]')) {
      if (tr.dataset.rowId !== target.rowId) continue;
      const td = [...tr.children].find((node): node is HTMLTableCellElement => node instanceof HTMLTableCellElement && node.dataset.colIndex === String(target.col));
      const button = td?.querySelector<HTMLElement>('button');
      if (button !== undefined && button !== null && !button.hidden) {
        button.focus();
        const cell = td?.querySelector<HTMLButtonElement>('.dc-saved-cellbtn');
        if (cell !== null && cell !== undefined) {
          for (const one of scroll.querySelectorAll<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del')) one.tabIndex = one === cell ? 0 : -1;
          active = { rowId: target.rowId, col: target.col };
        } else {
          active = { rowId: target.rowId, col: target.col };
        }
      }
      return;
    }
  };

  const activateTableButton = (button: HTMLButtonElement): void => {
    if (button.classList.contains('dc-saved-del')) {
      const tr = button.closest<HTMLTableRowElement>('tr[data-row-id]');
      const rowId = tr?.dataset.rowId;
      if (rowId !== undefined && locked() === null) {
        clearTransient();
        deleteRow(rowId);
      } else if (locked() !== null) showLocked();
      return;
    }
    if (locked() !== null) {
      showLocked();
      return;
    }
    const tr = button.closest<HTMLTableRowElement>('tr[data-row-id]');
    const td = button.closest<HTMLTableCellElement>('td[data-col-index]');
    const rowId = tr?.dataset.rowId;
    const col = Number(td?.dataset.colIndex ?? -1);
    const column = columns[col];
    if (rowId === undefined || column === undefined) return;
    if (options.layout === 'phone') {
      openRowSheet(rowId);
      return;
    }
    startEdit(rowId, column, col);
  };

  const renderTable = (): void => {
    if (disposed) return;
    const doc = root.ownerDocument;
    const hadFocus = doc.activeElement instanceof HTMLElement && scroll.contains(doc.activeElement);
    const scrollTop = scroll.scrollTop;
    const visible = visibleRows();
    const canDelete = showDeleteColumn();
    const colCount = columns.length + (canDelete ? 1 : 0);
    const table = h('table', {
      class: 'dc-saved-table',
      'aria-label': part.title || 'Saved rows',
      'aria-rowcount': String(visible.length + 1),
      'aria-colcount': String(colCount),
    });
    const headRow = h('tr', null, ...columns.map((column) => h('th', { scope: 'col', 'data-type': column.type, title: column.label }, column.label)));
    if (canDelete) headRow.append(h('th', { class: 'dc-saved-act-head', scope: 'col' }, h('span', { class: 'dc-sr-only' }, 'Row actions')));
    const thead = h('thead', null, headRow);
    const tbody = h('tbody');
    if (visible.length === 0) {
      const message = totalRows() === 0 ? 'No rows yet. Use Add row to add the first one.' : 'No rows match the filters on this page.';
      tbody.append(h('tr', { class: 'dc-saved-empty-row' }, h('td', { colspan: String(Math.max(1, colCount)) }, message)));
    }
    visible.forEach((row, rowIndex) => {
      const tr = h('tr', { 'data-row-id': row.id });
      columns.forEach((column, col) => {
        const isEditing = editing !== null && editing.rowId === row.id && editing.column === column.name;
        tr.append(isEditing ? editorCell(row.id, column, col, rowIndex) : displayCellNode(row.id, column, col, rowIndex, row.cells[col] ?? null));
      });
      if (canDelete) tr.append(deleteCellNode(row.id, rowIndex));
      tbody.append(tr);
    });
    table.append(thead, tbody);
    scroll.replaceChildren(table);
    scroll.scrollTop = scrollTop;

    // One Tab stop across the grid.
    const buttons = [...table.querySelectorAll<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del')];
    for (const button of buttons) button.tabIndex = -1;
    let target = active;
    if (editing !== null) target = { rowId: editing.rowId, col: editing.col };
    const found = target !== null && visible.some((row) => row.id === target?.rowId);
    if (!found) target = visible[0] !== undefined ? { rowId: visible[0].id, col: 0 } : null;
    if (target !== null) {
      active = target;
      for (const tr of tbody.querySelectorAll<HTMLTableRowElement>('tr[data-row-id]')) {
        if (tr.dataset.rowId !== target.rowId) continue;
        const td = [...tr.children].find((node): node is HTMLTableCellElement => node instanceof HTMLTableCellElement && node.dataset.colIndex === String(target.col));
        const button = td?.querySelector<HTMLButtonElement>('button');
        if (button !== undefined && button !== null) {
          button.tabIndex = 0;
          break;
        }
      }
    }

    // Table interactions by delegation. A mouse press acts at once, so a repaint between press and release (the
    // numbers arriving from a save) can never swallow the click; a touch, a pen or the keyboard still clicks.
    table.addEventListener('pointerdown', (event) => {
      if (!(event instanceof PointerEvent) || event.pointerType !== 'mouse' || event.button !== 0) return;
      const targetEl = event.target instanceof Element ? event.target : null;
      const button = targetEl?.closest<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del');
      if (button === null || button === undefined) return;
      event.preventDefault();
      pointerHandled = true;
      if (pointerHandledTimer !== null) clearTimeout(pointerHandledTimer);
      pointerHandledTimer = setTimeout(() => {
        pointerHandled = false;
        pointerHandledTimer = null;
      }, 250);
      activateTableButton(button);
    });
    table.addEventListener('click', (event) => {
      if (pointerHandled) {
        pointerHandled = false;
        if (pointerHandledTimer !== null) {
          clearTimeout(pointerHandledTimer);
          pointerHandledTimer = null;
        }
        return;
      }
      const targetEl = event.target instanceof Element ? event.target : null;
      const button = targetEl?.closest<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del');
      if (button !== null && button !== undefined) activateTableButton(button);
    });

    table.addEventListener('keydown', (event) => {
      if (editing !== null) return;
      const targetEl = event.target instanceof Element ? event.target : null;
      const button = targetEl?.closest<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del');
      if (button === null || button === undefined) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'Home' && event.key !== 'End' && event.key !== 'Tab') return;
      const tr = button.closest<HTMLTableRowElement>('tr[data-row-id]');
      const td = button.closest<HTMLTableCellElement>('td[data-col-index]');
      const rowId = tr?.dataset.rowId;
      const col = Number(td?.dataset.colIndex ?? -1);
      const rowIndex = visible.findIndex((row) => row.id === rowId);
      if (rowIndex < 0 || col < 0) return;
      const next = gridNext({ row: rowIndex, col }, event.key, visible.length, colCount, event.shiftKey);
      if (next === null) return;
      const nextRowId = visible[next.row]?.id;
      if (nextRowId === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      focusTarget({ rowId: nextRowId, col: next.col });
    });

    table.addEventListener('focusin', (event) => {
      const targetEl = event.target instanceof Element ? event.target : null;
      const button = targetEl?.closest<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del');
      if (button === null || button === undefined) return;
      const tr = button.closest<HTMLTableRowElement>('tr[data-row-id]');
      const td = button.closest<HTMLTableCellElement>('td[data-col-index]');
      const rowId = tr?.dataset.rowId;
      const col = Number(td?.dataset.colIndex ?? -1);
      if (rowId !== undefined && col >= 0) {
        active = { rowId, col };
        for (const one of table.querySelectorAll<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del')) one.tabIndex = one === button ? 0 : -1;
      }
    });

    const request = focusRequest;
    focusRequest = null;
    if (request !== null) {
      if (request.kind === 'editor') focusEditor();
      else focusTarget({ rowId: request.rowId, col: request.col });
    } else if (hadFocus) {
      if (editing !== null) focusEditor();
      else if (active !== null) focusTarget(active);
    }
  };

  const paint = (): void => {
    if (disposed) return;
    if (editing !== null) {
      const stillThere = columns.some((column) => column.name === editing?.column) && visibleRows().some((row) => row.id === editing?.rowId);
      if (!stillThere) {
        editing = null;
        validationError = null;
      }
    }
    columns = savedColumnsOf({ definition: options.definition(), partId: part.id, datasetId: options.dataset, columns: data.columns });
    paintHeader();
    renderTable();
    renderStatus();
  };

  const update = (nextPart: PlannedPart, nextData: TableResult): void => {
    if (disposed) return;
    part = nextPart;
    const changed = nextData !== lastData;
    data = nextData;
    lastData = nextData;
    if (changed) {
      for (const [key, draft] of drafts) if (draft.saved && !draft.request) drafts.delete(key);
      deletedIds.clear();
      if (focusRowId !== null) {
        if (nextData.rows.some((row) => row.id === focusRowId)) focusRequest = { kind: 'cell', rowId: focusRowId, col: 0 };
        focusRowId = null;
      }
    }
    paint();
  };

  const unsubscribeController = controller.subscribe(() => {
    if (!disposed) paint();
  });
  const unsubscribeFeed = feed.onStatus((status) => {
    if (disposed) return;
    if (status.state === 'live') {
      const state = controller.state();
      if (state.offline || state.pending > 0 || !state.loaded) controller.retryNow();
    }
  });
  const unsubscribeReset = feed.subscribe((batch) => {
    if (disposed) return;
    if (batch.reset) {
      const state = controller.state();
      if (state.offline || state.pending > 0 || !state.loaded) controller.retryNow();
    }
  });
  scope.add(() => unsubscribeController());
  scope.add(() => unsubscribeFeed());
  scope.add(() => unsubscribeReset());
  scope.add(() => {
    for (const timer of blurTimers) clearTimeout(timer);
    blurTimers.clear();
    if (pointerHandledTimer !== null) clearTimeout(pointerHandledTimer);
  });
  scope.add(() => sheetCleanup?.());
  scope.add(() => sheet?.close());
  scope.add(() => undo.dispose());

  controller.start();
  update(firstPart, firstData);

  return {
    el: root,
    update,
    dispose: () => {
      disposed = true;
      scope.dispose();
      controller.dispose();
      for (const draft of drafts.values()) void draft;
      drafts.clear();
      root.remove();
    },
  };
};
