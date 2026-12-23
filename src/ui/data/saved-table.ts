// The saved-rows table on a data page (documentation/specs/phase-5-data-plan.md T11; AD-D13): an editable card drawn in
// place of the read-only table part when a part marks a saved dataset editable. A cell edits by its column's type (a
// number field, a date picker, a list of the column's allowed values, a yes/no box), a row can be deleted and undone
// for 30 seconds, and on the phone a row opens in a sheet. A conflict (409) keeps what the user typed and shows the
// agent's version beside it; a service that is down keeps the typed value and sends it when it answers again.
// Charts and the other parts follow at once: every write calls the view's `onChanged` (which asks the service again).
//
// An open field is the user's: a repaint (a save landing, the agent's write, new numbers) draws every other cell around it
// and never touches its row's place, its text, its caret or its focus. It is saved on Enter, Tab or when the user leaves
// it, and only when its text is not the text it opened with. More than 100 rows are shown a page at a time; a row the user
// just added stays on show, also when the filters on the page hide it.
//
// Every value is drawn with textContent; column names, cells and sentences from the service are data. Host tokens only.

import type { SavedRowOp, SavedRowsBody } from '../../shared/api.ts';
import type { TableResult } from '../../shared/data/result.ts';
import type { RowValue } from '../../shared/data/types.ts';
import type { PlannedPart } from '../../shared/data/view-plan.ts';
import { DATA_CELL_CHARS_MAX, DATA_TABLE_PAGE_ROWS, DATA_UNDO_MS } from '../../shared/limits.ts';
import { toast } from '../components/actions.ts';
import { createScope, errorText, h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { mountUndoNotice } from '../components/folder-actions.ts';
import { btn, iconBtn, openSheet, type BtnHandle, type SheetHandle } from '../components/kit.ts';
import { client, feed } from '../guest.ts';
import { curlyApostrophes } from '../model/format.ts';
import { partMenuEntries, type DataLayout, type PartMenuId } from '../model/data-view-model.ts';
import {
  SAVED_FULL_SENTENCE,
  SAVED_OFFLINE_SENTENCE,
  badInputSentence,
  cellFromRaw,
  createSavedRowsController,
  datetimeFromEdit,
  displayCell,
  displayFromRaw,
  editInitial,
  gridNext,
  inputFor,
  leftUnsavedSentence,
  pageLine,
  rowLabelOf,
  sameSavedValue,
  savedColumnsOf,
  savedTableFull,
  toggleYesNo,
  undoTitleFor,
  validateSavedCell,
  valueFromEdit,
  zonedValues,
  type GridSpot,
  type SavedMark,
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
  /** The filters on the page, as one string: another value and the rows just added are held to them again. */
  filters: () => string;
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
  /** The text the field opens with. */
  text: string;
  openedAt: number;
  /** The rows as they were when the field opened: only a change after that is a conflict. */
  mark: SavedMark;
  /** The row's place on the page and its cells, kept in case it goes while the field is open. */
  rowIndex: number;
  cells: RowValue[];
  /** The field itself, once drawn. It stays the same element until the edit ends. */
  open: { cell: HTMLTableCellElement; control: ControlHandle } | null;
  /** The focus was taken away by the page (it was greyed out), not by the user. */
  heldFocus: boolean;
};

/** One row as the table shows it. */
type ShownRow = { id: string; cells: RowValue[] };

type FocusRequest = { kind: 'editor' } | { kind: 'cell'; rowId: string; col: number } | null;

type ControlHandle = {
  el: HTMLElement;
  input: HTMLInputElement | HTMLSelectElement;
  read: () => RowValue;
  /** The text in the field now; a box says true, false or nothing. */
  text: () => string;
  /** The user changed what the field opened with. */
  changed: () => boolean;
  /** Why what is typed can't be read ("50-0" in a number field), or null. */
  bad: () => string | null;
  /** Shows another value, as if the field had opened with it. */
  reset: (text: string) => void;
  focus: () => void;
  setInvalid: (bad: boolean) => void;
};

type SheetField = {
  column: SavedColumn;
  col: number;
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
  const thead = h('thead');
  const tbody = h('tbody');
  const table = h('table', { class: 'dc-saved-table' }, thead, tbody);
  scroll.append(table);
  const pageText = h('p', { class: 'dc-saved-foot-text' });
  const pagerSize = options.layout === 'phone' ? 'md' : 'sm';
  const previousButton = iconBtn({ icon: 'chevron-left', label: 'Previous rows', size: pagerSize, onClick: () => goToPage(pageIndex - 1) });
  const nextButton = iconBtn({ icon: 'chevron-right', label: 'Next rows', size: pagerSize, onClick: () => goToPage(pageIndex + 1) });
  const pager = h('span', { class: 'dc-saved-pager' }, previousButton, nextButton);
  const foot = h('div', { class: 'dc-saved-foot', hidden: true }, pageText, pager);
  const body = h('div', { class: 'dc-saved-body' }, scroll, foot, statusBar, undoHost);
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
  /** The row just added: the table goes with it to where the next answer puts it. */
  let followRowId: string | null = null;
  /** Rows added here that the answer on show doesn't have: they stay on show until the filters change. */
  const pinned = new Set<string>();
  let filtersKey = options.filters();
  let pageIndex = 0;
  /** The rows on show, in order (one page). */
  let shown: ShownRow[] = [];
  /** The answer whose rows are as new as the file this window knows: the drafts it covers are gone. */
  let settledData: TableResult | null = null;
  let fileRowsFrom: ReturnType<SavedRowsController['rows']> = null;
  let fileRows = new Map<string, Record<string, RowValue>>();
  let addRequest: SavedRequest | null = null;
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
  /** A row's values as the file has them (the service answers every row with each write and read). */
  const rawRow = (rowId: string): Record<string, RowValue> | undefined => {
    const all = controller.rows();
    if (all !== fileRowsFrom) {
      fileRowsFrom = all;
      fileRows = new Map((all ?? []).map((row) => [row.id, row.values]));
    }
    return fileRows.get(rowId);
  };
  const rawCell = (rowId: string, column: string): RowValue | undefined => {
    const values = rawRow(rowId);
    return values !== undefined && Object.hasOwn(values, column) ? values[column] : undefined;
  };
  /** A row's cells: from the answer when it is on its page, else from the file, typed the same way. */
  const cellsOf = (rowId: string): RowValue[] | null => {
    const row = rows().find((one) => one.id === rowId);
    if (row !== undefined) return row.cells;
    if (rawRow(rowId) !== undefined) return columns.map((column) => cellFromRaw(rawCell(rowId, column.name), column));
    return editing?.rowId === rowId ? editing.cells : null;
  };
  const answeredIds = (): readonly string[] => (Array.isArray(data.rowIds) && data.rowIds.length >= rows().length ? data.rowIds : rows().map((row) => row.id));
  /** Every row there is to show, in order: the answer's, then the ones just added that it doesn't have. */
  const allIds = (): string[] => {
    const ids = answeredIds().filter((id) => !deletedIds.has(id));
    if (pinned.size === 0) return ids;
    const have = new Set(ids);
    return [...ids, ...[...pinned].filter((id) => !have.has(id) && !deletedIds.has(id) && rawRow(id) !== undefined)];
  };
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

  const makeControl = (rowId: string, column: SavedColumn, id: string, initial: { text: string; checked: boolean | null; raw: RowValue }): ControlHandle => {
    const kind = inputFor(column);
    if (kind.kind === 'select') {
      const select = h('select', { class: 'oc-sdk oc-sdk-input dc-saved-control', id });
      select.append(h('option', { value: '' }, 'Blank'));
      for (const option of kind.options) if (option !== '') select.append(h('option', { value: option }, option));
      if (initial.text !== '' && !kind.options.includes(initial.text)) select.append(h('option', { value: initial.text }, initial.text));
      select.value = initial.text;
      let start = select.value;
      return {
        el: select,
        input: select,
        focus: () => select.focus(),
        read: () => {
          const value = select.value;
          return value === '' ? null : value;
        },
        text: () => select.value,
        changed: () => select.value !== start,
        bad: () => null,
        reset: (text) => {
          if (text !== '' && ![...select.options].some((option) => option.value === text)) select.append(h('option', { value: text }, text));
          select.value = text;
          start = select.value;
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
      let start = initial.raw;
      const show = (value: RowValue): void => {
        touched = false;
        start = value;
        box.checked = value === true;
        box.indeterminate = value !== true && value !== false;
      };
      show(initial.checked);
      box.addEventListener('change', () => void (touched = true));
      const wrap = h('span', { class: 'dc-saved-boxwrap' }, box);
      return {
        el: wrap,
        input: box,
        focus: () => box.focus(),
        read: () => (touched ? box.checked : start),
        text: () => (box.indeterminate ? '' : String(box.checked)),
        changed: () => touched && box.checked !== start,
        bad: () => null,
        reset: (text) => show(text === 'true' ? true : text === 'false' ? false : null),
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
    let start = '';
    const show = (text: string): void => {
      // A time with seconds shows them, so they can be seen and changed.
      if (kind.kind === 'datetime') input.setAttribute('step', /T\d{2}:\d{2}:/.test(text) ? '1' : '60');
      input.value = text;
      start = input.value;
    };
    show(initial.text);
    let el: HTMLElement = input;
    if (kind.kind === 'number' && column.type !== 'number') {
      const unit = column.type === 'percent' ? '%' : column.currency === undefined ? '' : currencySymbol(column.currency, opts().locale);
      if (unit !== '') el = h('span', { class: 'dc-saved-unitwrap' }, input, h('span', { class: 'dc-saved-unit', 'aria-hidden': 'true' }, unit));
    }
    return {
      el,
      input,
      focus: () => input.focus(),
      read: () => {
        if (kind.kind !== 'datetime') return valueFromEdit(input.value, column);
        const raw = rawCell(rowId, column.name);
        // A blank cell is written the way the column's other cells are: with a time zone when they have one.
        const zoned = typeof raw === 'string' ? false : controller.rows() === null ? initial.raw !== null && column.noTimeZone !== true : zonedValues((controller.rows() ?? []).map((row) => row.values[column.name]));
        return datetimeFromEdit(input.value, { raw, zoned }, column, opts().timeZone);
      },
      text: () => input.value,
      changed: () => input.value !== start || input.validity.badInput,
      bad: () => (input.validity.badInput ? badInputSentence(kind.kind) : null),
      reset: show,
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

  /** The rows as the user sees them now, for an edit to `rowId`. */
  const markOf = (rowId: string): SavedMark => controller.mark(!rows().some((row) => row.id === rowId));

  const sendDraft = (draft: Draft, mark: SavedMark = markOf(draft.rowId)): void => {
    const op: SavedRowOp = { op: 'set', row: draft.rowId, column: draft.column, value: draft.rawValue };
    const applied = controller.apply([op], mark);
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

  const setCell = (rowId: string, column: SavedColumn, col: number, rawValue: RowValue, editText: string, mark: SavedMark = markOf(rowId)): void => {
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
        sendDraft(draft, mark);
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
      sendDraft(draft, mark);
    } else {
      const draft = { ...previous, rawValue: checked.value, display, editText, request: null, saved: false, error: null };
      sendDraft(draft, mark);
    }
  };

  const currentCell = (rowId: string, col: number): RowValue => {
    return cellsOf(rowId)?.[col] ?? null;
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
        const added = outcome.added[0];
        if (added !== undefined) {
          // On show at once, at the end; the next answer says where it belongs (`update`).
          pinned.add(added);
          if (editing === null) {
            followRowId = added;
            pageIndex = Number.MAX_SAFE_INTEGER;
            focusRequest = { kind: 'cell', rowId: added, col: 0 };
          }
        }
        options.onChanged();
        options.say('Row added.');
        paint();
        // A phone edits in a sheet, so a blank row alone looks as if nothing happened.
        if (added !== undefined && options.layout === 'phone' && sheet === null) openRowSheet(added);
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
    const label = rowLabelOf(cellsOf(rowId) ?? [], columns, opts());
    const applied = controller.apply([{ op: 'delete', row: rowId }], markOf(rowId));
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
    if (editing !== null && editing.key !== cellKey(rowId, column.name)) {
      const committed = commitEdit();
      if (!committed) return;
    }
    if (column.type === 'yesno' && inputFor(column).kind === 'checkbox') {
      const key = cellKey(rowId, column.name);
      const draft = drafts.get(key);
      const current = draft?.rawValue ?? currentCell(rowId, col);
      const next = toggleYesNo(current === null ? null : current);
      setCell(rowId, column, col, next, next ? 'true' : 'false');
      return;
    }
    if (editing !== null) return;
    const key = cellKey(rowId, column.name);
    const draft = drafts.get(key);
    editing = {
      rowId,
      column: column.name,
      col,
      key,
      text: draft?.editText ?? editInitial(currentCell(rowId, col), column, opts()),
      openedAt: Date.now(),
      mark: markOf(rowId),
      rowIndex: Math.max(0, shown.findIndex((row) => row.id === rowId)),
      cells: cellsOf(rowId) ?? [],
      open: null,
      heldFocus: false,
    };
    validationError = null;
    clearTransient();
    focusRequest = { kind: 'editor' };
    renderTable();
  };

  const cancelEdit = (focusCell = true): void => {
    if (editing === null) return;
    const cell = { rowId: editing.rowId, col: editing.col };
    editing = null;
    validationError = null;
    focusRequest = focusCell ? { kind: 'cell', rowId: cell.rowId, col: cell.col } : null;
    renderTable();
    renderStatus();
  };

  const commitEdit = (focus: 'cell' | 'none' | GridSpot = 'cell'): boolean => {
    if (editing === null) return true;
    const current = editing;
    const column = columns.find((one) => one.name === current.column);
    if (column === undefined) {
      cancelEdit();
      return true;
    }
    const control = current.open?.control;
    if (control === undefined) {
      cancelEdit();
      return true;
    }
    const changed = control.changed();
    const bad = control.bad();
    const checked = bad !== null ? { ok: false as const, message: bad } : changed ? validateSavedCell(column, control.read()) : null;
    if (checked !== null && !checked.ok) {
      validationError = checked.message;
      control.setInvalid(true);
      renderStatus();
      return false;
    }
    const text = control.text().trim();
    editing = null;
    validationError = null;
    if (focus === 'cell') focusRequest = { kind: 'cell', rowId: current.rowId, col: current.col };
    else if (typeof focus === 'object') {
      const rowId = shown[focus.row]?.id;
      focusRequest = rowId === undefined ? null : { kind: 'cell', rowId, col: focus.col };
    } else {
      focusRequest = null;
    }
    // Opened and left as it was: nothing to save, whatever the value looks like once it is typed again.
    if (checked === null) {
      renderTable();
      renderStatus();
      return true;
    }
    setCell(current.rowId, column, current.col, checked.value, text, current.mark);
    return true;
  };

  /** Puts the focus in the open field; `select` only when it has just opened, so a caret is never lost. */
  const focusEditor = (select: boolean): void => {
    const input = editing?.open?.control.input;
    if (input === undefined) return;
    if (root.ownerDocument.activeElement !== input) input.focus();
    if (select && input instanceof HTMLInputElement) {
      try {
        input.select();
      } catch {
        // A date or number field may refuse selection; focus alone is enough.
      }
    }
  };

  const goToPage = (next: number): void => {
    if (editing !== null && !commitEdit('none')) return;
    pageIndex = Math.max(0, next);
    followRowId = null;
    active = null;
    focusRequest = null;
    renderTable();
    scroll.scrollTop = 0;
    // The button that reached the end is off now: the focus goes to the other one.
    if (nextButton.disabled) previousButton.focus();
    else if (previousButton.disabled) nextButton.focus();
    options.say(pageText.textContent ?? '');
  };

  // ---------------------------------------------------------------- the phone's row sheet

  const openRowSheet = (rowId: string): void => {
    if (disposed) return;
    if (locked() !== null) {
      showLocked();
      return;
    }
    const cells = cellsOf(rowId);
    if (cells === null) return;
    const mark = { now: markOf(rowId) };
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
      const original: RowValue = (draft?.saved === true ? draft.rawValue : null) ?? cells[col] ?? null;
      const id = `${base}-${col}`;
      const control = makeControl(rowId, column, id, { text: draft?.saved === true ? draft.editText : editInitial(original, column, opts()), checked: original === true ? true : original === false ? false : null, raw: original });
      // A value typed before that isn't saved yet is shown again, as a change Save sends.
      if (draft !== undefined && !draft.saved) {
        if (control.input instanceof HTMLInputElement && control.input.type === 'checkbox') {
          if (draft.rawValue !== original) {
            control.input.checked = draft.rawValue === true;
            control.input.indeterminate = false;
            control.input.dispatchEvent(new Event('change'));
          }
        } else control.input.value = draft.editText;
      }
      const errorEl = h('p', { class: 'dc-saved-field-error', hidden: true });
      const agent = h('p', { class: 'dc-saved-field-agent', hidden: true });
      control.input.addEventListener('input', () => {
        control.setInvalid(false);
        errorEl.hidden = true;
        errorEl.textContent = '';
      });
      const field = h('div', { class: 'dc-saved-field oc-sdk-field' }, h('label', { class: 'oc-sdk-field-label', for: id }, column.label), control.el, agent, errorEl);
      fields.push({ column, col, control, error: errorEl, agent });
      form.append(field);
    });

    const deleteButton = btn({ label: 'Delete row', variant: 'ghost', size: 'default', icon: 'trash', onClick: () => void sheetDelete(rowId, handle) });
    deleteButton.el.classList.add('dc-saved-sheet-delete');
    const cancelButton = btn({ label: 'Cancel', variant: 'ghost', size: 'default', onClick: () => handle.close() });
    const saveButton = btn({ label: 'Save', variant: 'default', emphasis: 'primary', size: 'default', onClick: () => void sheetSave(rowId, handle, fields, mark) });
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

  const sheetSave = async (rowId: string, handle: SheetHandle, fields: SheetField[], mark: { now: SavedMark }): Promise<void> => {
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
      // Only what the user changed is sent: a field left as it was could put an old value over the agent's new one.
      if (!field.control.changed()) continue;
      const bad = field.control.bad();
      const checked = bad !== null ? { ok: false as const, message: bad } : validateSavedCell(field.column, field.control.read());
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
        editText: field.control.text(),
        request: null,
        saved: false,
        error: null,
      };
      requestDrafts.push(draft);
    }
    setSheetBusy(handle, true);
    const applied = controller.apply(ops, mark.now);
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
      // The user sees the agent's version now: the next Save is about these rows.
      mark.now = controller.mark();
      for (const field of fields) {
        if (!changed.some((one) => one.field === field)) {
          if (fresh !== undefined && !field.control.changed()) field.control.reset(editInitial(cellFromRaw(fresh.values[field.column.name], field.column), field.column, opts()));
          continue;
        }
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
    // "Saving…" goes here and not in a line of its own: a line that comes and goes moves the rows under the pointer.
    const saving = controller.state().pending > 0 && !controller.state().offline;
    chip.textContent = lockReason !== null ? 'Read only' : saving ? 'Saving…' : 'You can edit this';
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
    if (items.length === 0) statusBar.replaceChildren();
    else statusBar.replaceChildren(...items);
  };

  /** The open field's cell. Built once per edit; `renderTable` draws around it from then on. */
  const editorCell = (current: Editing, column: SavedColumn): HTMLTableCellElement => {
    const cell = h('td', { class: 'dc-saved-cell dc-saved-cell-editing', 'data-type': column.type, 'data-col-index': String(current.col) });
    const control = makeControl(current.rowId, column, nextId('dc-saved-cell'), { text: current.text, checked: null, raw: currentCell(current.rowId, current.col) });
    const input = control.input;
    input.setAttribute('aria-label', `${column.label}, row ${pageStart() + current.rowIndex + 1}`);
    cell.append(control.el);
    current.open = { cell, control };
    const clearError = (): void => {
      if (validationError === null) return;
      validationError = null;
      control.setInvalid(false);
      renderStatus();
    };
    input.addEventListener('input', clearError);
    if (input instanceof HTMLSelectElement) {
      // Picking from the open list is the whole edit; arrows and letters in the closed list only try values on.
      let byKey = false;
      input.addEventListener('pointerdown', () => void (byKey = false));
      input.addEventListener('keydown', (event) => void (byKey = event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End' || event.key.length === 1));
      input.addEventListener('change', () => {
        if (!byKey && editing === current) commitEdit('cell');
      });
    }
    input.addEventListener('blur', () => {
      const timer = setTimeout(() => {
        blurTimers.delete(timer);
        if (disposed || editing !== current) return;
        // Still the page's own focus: another window has it, the user has not left the field.
        if (root.ownerDocument.activeElement === input) return;
        // Taken away, not left: the page greyed the table out.
        if (!input.isConnected || root.closest('[inert]') !== null) {
          current.heldFocus = true;
          return;
        }
        // The press that opened this editor can blur it a moment later; keep the field until the user moves on.
        if (Date.now() - current.openedAt < 200) {
          focusEditor(false);
          return;
        }
        commitEdit('none');
      }, 0);
      blurTimers.add(timer);
    });
    input.addEventListener('keydown', (event) => {
      if (!(event instanceof KeyboardEvent) || editing !== current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelEdit();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        commitEdit('cell');
      } else if (event.key === 'Tab') {
        const next = gridNext({ row: current.rowIndex, col: current.col }, 'Tab', shown.length, columns.length, event.shiftKey);
        event.preventDefault();
        event.stopPropagation();
        commitEdit(next === null || shown[next.row] === undefined ? 'cell' : next);
      }
    });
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
        ? `${column.label}, row ${pageStart() + rowIndex + 1}: ${value === true ? 'yes' : value === false ? 'no' : 'blank'}${statusSuffix}`
        : `${column.label}, row ${pageStart() + rowIndex + 1}: ${text === '' ? 'blank' : text}${statusSuffix}`,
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
      'aria-label': `Delete row ${pageStart() + rowIndex + 1}`,
      title: pending ? 'Removing this row…' : 'Delete row',
      disabled: pending || locked() !== null,
    }, icon('trash', 14));
    return h('td', { class: 'dc-saved-cell dc-saved-act', 'data-col-index': String(columns.length) }, button);
  };

  /** `keepScroll`: the cell had the focus and was only drawn again, so the table stays where the user scrolled it. */
  const focusTarget = (target: { rowId: string; col: number } | null, keepScroll = false): void => {
    if (target === null) return;
    for (const tr of table.querySelectorAll<HTMLTableRowElement>('tbody tr[data-row-id]')) {
      if (tr.dataset.rowId !== target.rowId) continue;
      const td = [...tr.children].find((node): node is HTMLTableCellElement => node instanceof HTMLTableCellElement && node.dataset.colIndex === String(target.col));
      const button = td?.querySelector<HTMLElement>('button');
      if (button !== undefined && button !== null && !button.hidden) {
        button.focus({ preventScroll: keepScroll });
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
        // Pressing Delete leaves the open field; the row it was in goes with its text.
        if (editing?.rowId === rowId) cancelEdit(false);
        else if (editing !== null && !commitEdit('none')) return;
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

  const pageStart = (): number => pageIndex * DATA_TABLE_PAGE_ROWS;

  /** Works out the page of rows on show. The row of an open field is always on it, where it was if it went. */
  const paginate = (): { total: number; loading: boolean } => {
    const ids = allIds();
    pageIndex = Math.max(0, Math.min(pageIndex, Math.ceil(ids.length / DATA_TABLE_PAGE_ROWS) - 1));
    const wanted = ids.slice(pageStart(), pageStart() + DATA_TABLE_PAGE_ROWS);
    if (editing !== null && !wanted.includes(editing.rowId)) wanted.splice(Math.min(editing.rowIndex, wanted.length), 0, editing.rowId);
    const next: ShownRow[] = [];
    for (const id of wanted) {
      const cells = cellsOf(id);
      if (cells !== null) next.push({ id, cells });
    }
    shown = next;
    if (editing !== null) {
      const at = shown.findIndex((row) => row.id === editing?.rowId);
      editing.rowIndex = Math.max(0, at);
      editing.cells = shown[at]?.cells ?? editing.cells;
    }
    return { total: ids.length, loading: next.length < wanted.length && controller.rows() === null };
  };

  /** The nodes around `kept` in its parent, replaced; `kept` itself never leaves the page (that would blur its field). */
  const drawAround = (kept: Element, before: Element[], after: Element[]): void => {
    for (const child of [...(kept.parentElement?.children ?? [])]) if (child !== kept) child.remove();
    kept.before(...before);
    kept.after(...after);
  };

  const renderFoot = (total: number): void => {
    const paged = total > DATA_TABLE_PAGE_ROWS;
    // Said once the answer on show is as new as the row, so a row on its way is never called hidden.
    const have = pinned.size > 0 && settledData === data ? new Set(answeredIds()) : null;
    const hiddenRows = have === null ? 0 : [...pinned].filter((id) => !have.has(id) && rawRow(id) !== undefined && !deletedIds.has(id)).length;
    const words = [
      ...(paged ? [pageLine(pageIndex, total, DATA_TABLE_PAGE_ROWS, options.locale())] : []),
      ...(hiddenRows === 0 ? [] : [hiddenRows === 1 ? 'The row you added doesn’t match the filters. It stays here until you change them.' : `The ${hiddenRows} rows you added don’t match the filters. They stay here until you change them.`]),
    ];
    const text = `${words[0] ?? ''}${words[1] === undefined ? '' : `. ${words[1]}`}`;
    if (pageText.textContent !== text) pageText.textContent = text;
    pager.hidden = !paged;
    previousButton.disabled = pageIndex === 0;
    nextButton.disabled = (pageIndex + 1) * DATA_TABLE_PAGE_ROWS >= total;
    foot.hidden = words.length === 0;
  };

  const renderTable = (): void => {
    if (disposed) return;
    const doc = root.ownerDocument;
    const hadFocus = doc.activeElement instanceof HTMLElement && scroll.contains(doc.activeElement);
    const { scrollTop, scrollLeft } = scroll;
    const page = paginate();
    const canDelete = showDeleteColumn();
    const colCount = columns.length + (canDelete ? 1 : 0);
    table.setAttribute('aria-label', part.title || 'Saved rows');
    table.setAttribute('aria-rowcount', String(page.total + 1));
    table.setAttribute('aria-colcount', String(colCount));
    const headRow = h('tr', { 'aria-rowindex': '1' }, ...columns.map((column) => h('th', { scope: 'col', 'data-type': column.type, title: column.label }, column.label)));
    if (canDelete) headRow.append(h('th', { class: 'dc-saved-act-head', scope: 'col' }, h('span', { class: 'dc-sr-only' }, 'Row actions')));
    thead.replaceChildren(headRow);

    const cellNode = (row: ShownRow, col: number, rowIndex: number): HTMLTableCellElement => {
      const column = columns[col];
      // `col` is always one of `columns`' own indexes.
      return column === undefined ? h('td') : displayCellNode(row.id, column, col, rowIndex, row.cells[col] ?? null);
    };
    const open = editing;
    let keptRow: HTMLTableRowElement | null = null;
    const nodes = shown.map((row, rowIndex): HTMLTableRowElement => {
      const cols = columns.map((_, col) => col);
      const tail = canDelete ? [deleteCellNode(row.id, rowIndex)] : [];
      const column = open !== null && open.rowId === row.id ? columns[open.col] : undefined;
      let tr: HTMLTableRowElement;
      if (open === null || column === undefined) {
        tr = h('tr', { 'data-row-id': row.id }, ...cols.map((col) => cellNode(row, col, rowIndex)), ...tail);
      } else {
        const before = cols.slice(0, open.col).map((col) => cellNode(row, col, rowIndex));
        const after = [...cols.slice(open.col + 1).map((col) => cellNode(row, col, rowIndex)), ...tail];
        const cell = open.open?.cell;
        const parent = cell?.parentElement;
        if (cell !== undefined && parent instanceof HTMLTableRowElement && parent.parentElement === tbody) {
          cell.dataset.colIndex = String(open.col);
          drawAround(cell, before, after);
          keptRow = parent;
          tr = parent;
        } else tr = h('tr', { 'data-row-id': row.id }, ...before, editorCell(open, column), ...after);
      }
      tr.setAttribute('aria-rowindex', String(pageStart() + rowIndex + 2));
      return tr;
    });
    if (nodes.length === 0) {
      const message = page.loading ? 'Loading rows…' : totalRows() === 0 ? (locked() === null ? 'No rows yet. Use Add row to add the first one.' : 'No rows yet.') : 'No rows match the filters on this page.';
      nodes.push(h('tr', { class: 'dc-saved-empty-row' }, h('td', { colspan: String(Math.max(1, colCount)) }, message)));
    }
    if (keptRow === null) tbody.replaceChildren(...nodes);
    else {
      const at = nodes.indexOf(keptRow);
      drawAround(keptRow, nodes.slice(0, at), nodes.slice(at + 1));
    }
    scroll.scrollTop = scrollTop;
    // With no rows the sentence that says so starts at the left edge.
    scroll.scrollLeft = shown.length === 0 ? 0 : scrollLeft;
    renderFoot(page.total);

    // One Tab stop across the grid.
    let target = editing !== null ? { rowId: editing.rowId, col: editing.col } : active;
    if (target === null || !shown.some((row) => row.id === target?.rowId)) target = shown[0] !== undefined ? { rowId: shown[0].id, col: 0 } : null;
    active = target;
    if (target !== null) {
      const at = shown.findIndex((row) => row.id === target?.rowId);
      const button = nodes[at]?.children[target.col]?.querySelector<HTMLButtonElement>('.dc-saved-cellbtn, .dc-saved-del');
      if (button !== undefined && button !== null) button.tabIndex = 0;
    }

    const request = focusRequest;
    focusRequest = null;
    if (editing !== null) {
      // An open field keeps the focus it has; it only gets it when it opens, or back after the page took it.
      if (request?.kind === 'editor') focusEditor(true);
      else if (editing.heldFocus && root.closest('[inert]') === null) {
        editing.heldFocus = false;
        if (doc.activeElement === null || doc.activeElement === doc.body) focusEditor(false);
      }
    } else if (request?.kind === 'cell') focusTarget({ rowId: request.rowId, col: request.col });
    if (hadFocus && !scroll.contains(doc.activeElement)) focusTarget(active, true);
  };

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
    const rowIndex = shown.findIndex((row) => row.id === rowId);
    if (rowIndex < 0 || col < 0) return;
    const next = gridNext({ row: rowIndex, col }, event.key, shown.length, columns.length + (showDeleteColumn() ? 1 : 0), event.shiftKey);
    if (next === null) return;
    const nextRowId = shown[next.row]?.id;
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

  /** The answer on show has everything this window saved: its rows stand on their own again. */
  const settleData = (): void => {
    if (settledData === data || (data.sha !== undefined && data.sha !== controller.state().sha)) return;
    settledData = data;
    for (const [key, draft] of drafts) if (draft.saved && !draft.request) drafts.delete(key);
    deletedIds.clear();
    if (pinned.size === 0) return;
    const ids = answeredIds();
    const at = followRowId === null ? -1 : ids.indexOf(followRowId);
    // Where the added row belongs, unless the user has gone on to something else.
    if (at >= 0 && editing === null && active?.rowId === followRowId) {
      pageIndex = Math.floor(at / DATA_TABLE_PAGE_ROWS);
      if (scroll.contains(root.ownerDocument.activeElement)) focusRequest = { kind: 'cell', rowId: active.rowId, col: active.col };
    }
    followRowId = null;
    const have = new Set(ids);
    for (const id of pinned) if (have.has(id)) pinned.delete(id);
  };

  const paint = (): void => {
    if (disposed) return;
    settleData();
    columns = savedColumnsOf({ definition: options.definition(), partId: part.id, datasetId: options.dataset, columns: data.columns });
    if (editing !== null) {
      const col = colIndex(editing.column);
      if (col >= 0) editing.col = col;
      else {
        const text = oneLine(editing.open?.control.text() ?? '', 40);
        editing = null;
        validationError = null;
        transientError = `The column you were editing is gone${text === '' ? '.' : `, so “${text}” wasn’t saved.`}`;
      }
    }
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
    const nextKey = options.filters();
    if (nextKey !== filtersKey) {
      filtersKey = nextKey;
      pinned.clear();
      if (editing === null) pageIndex = 0;
    }
    if (changed) controller.seen(nextData.sha);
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

  /** The table goes with a field open (a tap on Library ends the page before the field's blur is looked at): save it. */
  const saveOpenField = (): void => {
    const current = editing;
    const control = current?.open?.control;
    const column = columns.find((one) => one.name === current?.column);
    editing = null;
    if (current === null || control === undefined || column === undefined || !control.changed()) return;
    const checked = control.bad() === null ? validateSavedCell(column, control.read()) : null;
    if (checked === null || !checked.ok) {
      toast('error', leftUnsavedSentence(title.textContent ?? '', 'unreadable'));
      return;
    }
    if (!drafts.has(current.key) && sameSavedValue(currentCell(current.rowId, current.col), checked.value)) return;
    controller.apply([{ op: 'set', row: current.rowId, column: column.name, value: checked.value }], current.mark);
  };

  controller.start();
  update(firstPart, firstData);

  return {
    el: root,
    update,
    dispose: () => {
      if (disposed) return;
      const name = title.textContent ?? '';
      disposed = true;
      saveOpenField();
      scope.dispose();
      controller.dispose((left) => {
        // The page may still be open without this table (a part hidden): its numbers follow the save.
        if (left.saved) options.onChanged();
        if (left.lost !== null) toast('error', leftUnsavedSentence(name, left.lost));
      });
      drafts.clear();
      root.remove();
    },
  };
};
