// The saved-rows table on a data page (documentation/specs/phase-5-data-plan.md T11; AD-D13): the columns and controls a
// saved dataset offers, how a cell reads and edits by its column type, and the small serial queue that sends saved-row
// ops with compare-and-swap on the file's sha. Pure: no DOM, no network; the view supplies the transport
// (`src/ui/data/saved-table.ts`) and the scheduler, so the queue can be tested without timers.
//
// What it keeps right:
// - one request at a time, so two quick edits never race the same `baseSha`;
// - a 409 (`stale`) reads the file again (`ops: []`), keeps the request as a conflict with the fresh rows and its new sha,
//   and only sends it again when the user says so;
// - a service that is not running keeps the typed value and sends it when the service answers again;
// - the table's own limits are said in the service's words (5,000 rows) before the user tries.

import type { SavedRowsBody, SavedRowsResponse, SavedRowOp } from '../../shared/api.ts';
import type { PartResult } from '../../shared/api.ts';
import { SAVED_SENTENCES, checkSavedValue } from '../../shared/data/saved-ops.ts';
import { DEFAULT_VALUE_CONTEXT } from '../../shared/data/read/values.ts';
import { typeCell, type Cell } from '../../shared/data/read/table-builder.ts';
import { formatValue, type FormatOptions } from '../../shared/data/scene/format.ts';
import type { ValueFormat } from '../../shared/data/scene/types.ts';
import type { Column, ColumnType, RowValue } from '../../shared/data/types.ts';
import type { TableResult } from '../../shared/data/result.ts';
import { DATA_CELL_CHARS_MAX, DATA_COLUMNS_MAX, DATA_SAVED_OPS_MAX, DATA_SAVED_ROWS_MAX } from '../../shared/limits.ts';
import { stripDisplayControls, stripInvisible } from '../../shared/display-text.ts';
import { curlyApostrophes } from './format.ts';

export const SAVED_FULL_SENTENCE = SAVED_SENTENCES.full;
export const SAVED_OFFLINE_SENTENCE = 'Design Chamber’s service isn’t running. Your change is kept here and sent when it comes back.';
export const SAVED_ACTION_HEAD = 'Actions';

const COLUMN_TYPES: ReadonlySet<string> = new Set<ColumnType>(['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno']);
const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown, max: number): string => (typeof value === 'string' ? stripDisplayControls(value).slice(0, max) : '');

// ---------------------------------------------------------------- columns of the table

export type SavedColumn = {
  /** The dataset column's name: what a saved-row op names. */
  name: string;
  label: string;
  type: ColumnType;
  currency?: string;
  allowed?: string[];
  /** A wall-time date and time column (written as it is, never shifted). */
  noTimeZone?: boolean;
};

const formatOf = (column: Pick<SavedColumn, 'type' | 'currency' | 'noTimeZone'>): ValueFormat => ({
  type: column.type,
  ...(column.type === 'money' && column.currency !== undefined ? { currency: column.currency } : {}),
  ...(column.type === 'datetime' && column.noTimeZone === true ? { noTimeZone: true } : {}),
});

/** The table part's columns against the saved dataset's own columns (both from data.json, untrusted). */
export const savedColumnsOf = (input: { definition: unknown; partId: string; datasetId: string; columns: TableResult['columns'] }): SavedColumn[] => {
  const definition = isRec(input.definition) ? input.definition : {};
  const datasets = Array.isArray(definition.datasets) ? definition.datasets : [];
  const dataset = datasets.slice(0, 200).find((one) => isRec(one) && one.id === input.datasetId);
  const rawColumns = isRec(dataset) && Array.isArray(dataset.columns) ? dataset.columns.slice(0, DATA_COLUMNS_MAX) : [];
  const declared = new Map<string, Column>();
  for (const raw of rawColumns) {
    if (!isRec(raw) || typeof raw.name !== 'string') continue;
    const type = typeof raw.type === 'string' && COLUMN_TYPES.has(raw.type) ? (raw.type as ColumnType) : 'text';
    const allowed = Array.isArray(raw.allowed) ? raw.allowed.filter((one): one is string => typeof one === 'string').slice(0, 500) : undefined;
    declared.set(raw.name, {
      name: raw.name,
      type,
      ...(typeof raw.currency === 'string' ? { currency: raw.currency } : {}),
      ...(allowed !== undefined && allowed.length > 0 ? { allowed } : {}),
    });
  }
  const parts = Array.isArray(definition.parts) ? definition.parts : [];
  const rawPart = parts.slice(0, 500).find((one) => isRec(one) && one.id === input.partId);
  const partColumns = isRec(rawPart) && Array.isArray(rawPart.columns) ? rawPart.columns : [];
  const out: SavedColumn[] = [];
  const shown = Array.isArray(input.columns) ? input.columns.slice(0, DATA_COLUMNS_MAX) : [];
  shown.forEach((column, index) => {
    const spec = isRec(partColumns[index]) ? partColumns[index] : null;
    const specName = spec !== null && typeof spec.column === 'string' ? spec.column : null;
    const resultName = typeof column?.name === 'string' ? column.name : '';
    const name = specName ?? resultName;
    if (name === '') return;
    const own = declared.get(name);
    const resultType = isRec(column) && isRec(column.format) && typeof column.format.type === 'string' && COLUMN_TYPES.has(column.format.type) ? (column.format.type as ColumnType) : null;
    const type = own?.type ?? resultType ?? 'text';
    const resultFormat: Record<string, unknown> = isRec(column) && isRec(column.format) ? column.format : {};
    const currency = own?.currency ?? (typeof resultFormat.currency === 'string' ? resultFormat.currency : undefined);
    const label = textOf(column?.label, 120) || textOf(resultName, 120) || name;
    out.push({
      name,
      label,
      type,
      ...(type === 'money' && currency !== undefined ? { currency } : {}),
      ...(own?.allowed !== undefined ? { allowed: own.allowed } : {}),
      ...(type === 'datetime' && resultFormat.noTimeZone === true ? { noTimeZone: true } : {}),
    });
  });
  return out;
};

/** The editable table a part result holds, or null when it is not one. */
export const editableTableOf = (result: PartResult | null | undefined): TableResult | null => {
  if (result === null || result === undefined || result.state !== 'ok') return null;
  const data = result.data;
  if (data === null || typeof data !== 'object' || data.kind !== 'table') return null;
  const table = data as TableResult;
  return table.editable === true ? table : null;
};

// ---------------------------------------------------------------- controls and values

export type SavedInputKind = 'text' | 'number' | 'select' | 'checkbox' | 'date' | 'datetime';

export type SavedInput = {
  kind: SavedInputKind;
  /** For a select made from the column's allowed values. */
  options: string[];
};

/** The control a column's type gets: allowed values pick from a list, yes/no a box, dates a date picker, numbers a number field. */
export const inputFor = (column: Pick<SavedColumn, 'type' | 'allowed'>): SavedInput => {
  const options = column.allowed !== undefined ? column.allowed.map((one) => one) : [];
  if (options.length > 0) return { kind: 'select', options };
  switch (column.type) {
    case 'yesno':
      return { kind: 'checkbox', options: [] };
    case 'date':
      return { kind: 'date', options: [] };
    case 'datetime':
      return { kind: 'datetime', options: [] };
    case 'number':
    case 'money':
    case 'percent':
      return { kind: 'number', options: [] };
    default:
      return { kind: 'text', options: [] };
  }
};

const safeFormatOptions = (opts: { locale: string; timeZone: string }): FormatOptions => ({ locale: opts.locale, timeZone: opts.timeZone });

/** A cell as the table shows it; a blank cell is empty, never "n/a". */
export const displayCell = (value: RowValue | undefined, column: Pick<SavedColumn, 'type' | 'currency' | 'noTimeZone'>, opts: { locale: string; timeZone: string }): string => {
  if (value === null || value === undefined) return '';
  if (column.type === 'text' && typeof value === 'string') return stripInvisible(value);
  return formatValue(value, formatOf(column), safeFormatOptions(opts));
};

/** A raw saved value (from the file, maybe a string) typed by its column, for showing beside a draft or after an edit. */
export const displayFromRaw = (value: RowValue | undefined, column: Pick<SavedColumn, 'type' | 'currency' | 'noTimeZone'>, opts: { locale: string; timeZone: string }): string => {
  if (value === null || value === undefined) return '';
  if (column.type === 'text') return typeof value === 'string' ? stripInvisible(value) : displayCell(value, column, opts);
  const typed = typeCell(value as Cell, column.type, DEFAULT_VALUE_CONTEXT, column.currency);
  if (typeof typed === 'symbol') return typeof value === 'string' ? stripInvisible(value) : displayCell(value, column, opts);
  return displayCell(typed as RowValue, column, opts);
};

const DAY_MS = 86_400_000;
const pad = (n: number): string => String(Math.abs(Math.trunc(n))).padStart(2, '0');

const isoDayOf = (day: number): string => {
  if (!Number.isFinite(day)) return '';
  const d = new Date(Math.round(day) * DAY_MS);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

const zonedParts = (ms: number, timeZone: string): { y: string; m: string; d: string; h: string; min: string } | null => {
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? '';
    const out = { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute') };
    if (out.y === '' || out.m === '' || out.d === '' || out.h === '' || out.min === '') return null;
    return out;
  } catch {
    return { y: String(date.getFullYear()), m: pad(date.getMonth() + 1), d: pad(date.getDate()), h: pad(date.getHours()), min: pad(date.getMinutes()) };
  }
};

const plainNumber = (n: number): string => {
  if (!Number.isFinite(n)) return '';
  const rounded = Math.round(n * 1e6) / 1e6;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};

/** The text an edit control starts with for a typed cell value. */
export const editInitial = (value: RowValue | undefined, column: Pick<SavedColumn, 'type' | 'allowed' | 'noTimeZone'>, opts: { locale: string; timeZone: string }): string => {
  if (value === null || value === undefined) return '';
  const input = inputFor(column);
  if (input.kind === 'select') return typeof value === 'boolean' ? String(value) : String(value);
  if (input.kind === 'checkbox') return value === true ? 'true' : value === false ? 'false' : '';
  if (input.kind === 'date') return typeof value === 'number' ? isoDayOf(value) : typeof value === 'string' ? value : '';
  if (input.kind === 'datetime') {
    if (typeof value !== 'number') return typeof value === 'string' ? value : '';
    const parts = zonedParts(value, column.noTimeZone === true ? 'UTC' : opts.timeZone);
    return parts === null ? '' : `${parts.y}-${parts.m}-${parts.d}T${parts.h}:${parts.min}`;
  }
  if (input.kind === 'number') {
    if (column.type === 'percent') return typeof value === 'number' ? plainNumber(value * 100) : typeof value === 'string' ? value.replace(/\s*%$/, '') : '';
    return typeof value === 'number' ? plainNumber(value) : typeof value === 'string' ? value : '';
  }
  return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
};

/** What one edit control sends as a saved value, before the column's own check. */
export const valueFromEdit = (text: string, column: Pick<SavedColumn, 'type' | 'allowed'>): RowValue => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const input = inputFor(column);
  switch (input.kind) {
    case 'text':
      return trimmed;
    case 'select':
      return trimmed;
    case 'number':
      if (column.type === 'percent') return trimmed.endsWith('%') ? trimmed : `${trimmed}%`;
      return trimmed;
    case 'date':
    case 'datetime':
      return trimmed;
    case 'checkbox':
      return trimmed === 'true';
  }
};

/** One value held to its column as the service would hold it, or the service's sentence. */
export const validateSavedCell = (column: Pick<SavedColumn, 'name' | 'type' | 'currency' | 'allowed'>, value: RowValue): { ok: true; value: RowValue } | { ok: false; message: string } => {
  if (typeof value === 'string' && value.length > DATA_CELL_CHARS_MAX) {
    return { ok: false, message: `A value is text (at most ${DATA_CELL_CHARS_MAX.toLocaleString('en-US')} characters), a number, yes or no, or empty.` };
  }
  return checkSavedValue({ name: column.name, type: column.type, ...(column.currency === undefined ? {} : { currency: column.currency }), ...(column.allowed === undefined ? {} : { allowed: column.allowed }) }, value);
};

export const toggleYesNo = (value: RowValue | undefined): boolean => value !== true;

/** Two raw cell values the same, for "did this field change?" in a row sheet. */
export const sameSavedValue = (a: RowValue | undefined, b: RowValue | undefined): boolean => {
  const norm = (v: RowValue | undefined): RowValue => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') {
      const t = v.trim();
      return t === '' ? null : t;
    }
    return typeof v === 'number' && !Number.isFinite(v) ? null : v;
  };
  const x = norm(a);
  const y = norm(b);
  return x === y;
};

export const SAVED_OPS_MAX = DATA_SAVED_OPS_MAX;
export const savedTableFull = (total: number): boolean => total >= DATA_SAVED_ROWS_MAX;

// ---------------------------------------------------------------- the grid's keyboard model

/** Where the focus is in the grid: row index, and column index (the last one is the Delete column). */
export type GridSpot = { row: number; col: number };

/**
 * The next spot for a key: arrows move by one, Home and End go to the ends of the row, Tab and Shift+Tab move through
 * the grid (null past the last or first cell, so focus leaves the table as it does on any page).
 */
export const gridNext = (spot: GridSpot, key: string, rows: number, cols: number, shift = false): GridSpot | null => {
  if (rows <= 0 || cols <= 0) return null;
  const r = Math.max(0, Math.min(rows - 1, spot.row));
  const c = Math.max(0, Math.min(cols - 1, spot.col));
  switch (key) {
    case 'ArrowLeft':
      return { row: r, col: Math.max(0, c - 1) };
    case 'ArrowRight':
      return { row: r, col: Math.min(cols - 1, c + 1) };
    case 'ArrowUp':
      return { row: Math.max(0, r - 1), col: c };
    case 'ArrowDown':
      return { row: Math.min(rows - 1, r + 1), col: c };
    case 'Home':
      return { row: r, col: 0 };
    case 'End':
      return { row: r, col: cols - 1 };
    case 'Tab': {
      const at = r * cols + c + (shift ? -1 : 1);
      if (at < 0 || at >= rows * cols) return null;
      return { row: Math.floor(at / cols), col: at % cols };
    }
    default:
      return null;
  }
};

/** The words for the Undo notice after a delete: the row's first readable cell, or just "Row removed". */
export const undoTitleFor = (label: string): string => {
  const clean = stripDisplayControls(label).replace(/\s+/g, ' ').trim();
  return clean === '' ? 'Row removed' : `Row removed: ${clean}`;
};

export const rowLabelOf = (cells: readonly (RowValue | undefined)[], columns: readonly Pick<SavedColumn, 'type' | 'currency' | 'noTimeZone'>[], opts: { locale: string; timeZone: string }): string => {
  for (let i = 0; i < columns.length; i += 1) {
    const column = columns[i];
    if (column === undefined) continue;
    const text = displayCell(cells[i], column, opts);
    if (text !== '') {
      const chars = Array.from(stripInvisible(text));
      return chars.length > 36 ? `${chars.slice(0, 35).join('').trimEnd()}…` : text;
    }
  }
  return '';
};

// ---------------------------------------------------------------- the saved-rows controller

export type SavedRowsTransport = {
  patch: (body: SavedRowsBody) => Promise<SavedRowsResponse>;
  undo: (undoId: string) => Promise<SavedRowsResponse>;
};

/** Runs `fn` after `ms` and returns its cancel; the view passes timers, a test passes its own queue. */
export type SavedSchedule = (fn: () => void, ms: number) => () => void;

export type SavedRequestStatus = 'queued' | 'sending' | 'offline' | 'conflict' | 'error';

export type SavedRequest = {
  readonly id: number;
  readonly ops: SavedRowOp[];
  status: SavedRequestStatus;
  /** The service's sentence (or the offline one) for this request. */
  message: string | null;
  /** After a conflict: the file as the service now has it. */
  freshRows: SavedRowsResponse['rows'] | null;
};

export type SavedOutcome =
  | { ok: true; response: SavedRowsResponse }
  | { ok: false; kind: 'conflict'; message: string; freshRows: SavedRowsResponse['rows']; sha: string }
  | { ok: false; kind: 'error'; message: string };

export type SavedControllerState = {
  loaded: boolean;
  loading: boolean;
  offline: boolean;
  loadError: string | null;
  error: string | null;
  sha: string | null;
  total: number;
  pending: number;
};

export type SavedApply = { request: SavedRequest; result: Promise<SavedOutcome> };

export type SavedRowsController = {
  state: () => SavedControllerState;
  start: () => void;
  apply: (ops: SavedRowOp[]) => SavedApply;
  retryNow: () => void;
  undo: (undoId: string) => Promise<SavedRowsResponse>;
  subscribe: (listener: () => void) => () => void;
  dispose: () => void;
};

const RETRY_DELAYS_MS = [800, 1_600, 3_000, 5_000];
const OFFLINE_CODES: ReadonlySet<string> = new Set(['REQUEST_FAILED', 'NO_SERVICE', 'SERVICE_FAILED', 'HOST_TIMEOUT', 'HOST_UNAVAILABLE']);

const codeOf = (error: unknown): string | null => (isRec(error) && typeof error.code === 'string' ? error.code : null);
const messageOf = (error: unknown): string => {
  const text = error instanceof Error && error.message !== '' ? error.message : 'Something unexpected happened. Try again.';
  return curlyApostrophes(text);
};
const isOfflineError = (error: unknown): boolean => {
  const code = codeOf(error);
  return code !== null && OFFLINE_CODES.has(code);
};

type QueueEntry = { request: SavedRequest; resolve: (outcome: SavedOutcome) => void };

export const createSavedRowsController = (options: { transport: SavedRowsTransport; schedule?: SavedSchedule }): SavedRowsController => {
  const schedule: SavedSchedule =
    options.schedule ??
    ((fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    });
  const listeners = new Set<() => void>();
  let disposed = false;
  let loaded = false;
  let loading = false;
  let offline = false;
  let loadError: string | null = null;
  let error: string | null = null;
  let sha: string | null = null;
  let total = 0;
  let nextId = 0;
  let queue: QueueEntry[] = [];
  let sending: QueueEntry | null = null;
  let cancelRetry: (() => void) | null = null;
  let retryAttempt = 0;

  const emit = (): void => {
    if (disposed) return;
    for (const listener of [...listeners]) listener();
  };
  const snapshot = (): SavedControllerState => ({
    loaded,
    loading,
    offline,
    loadError,
    error,
    sha,
    total,
    pending: queue.length + (sending === null ? 0 : 1),
  });
  const clearRetry = (): void => {
    cancelRetry?.();
    cancelRetry = null;
  };
  const accept = (response: SavedRowsResponse): void => {
    loaded = true;
    loading = false;
    offline = false;
    loadError = null;
    error = null;
    sha = response.sha;
    total = response.rows.length;
    retryAttempt = 0;
    clearRetry();
  };

  let flush: () => void = () => undefined;

  const scheduleRetry = (): void => {
    if (disposed || cancelRetry !== null) return;
    const delay = RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)] ?? 5_000;
    retryAttempt += 1;
    cancelRetry = schedule(() => {
      cancelRetry = null;
      if (disposed) return;
      if (!loaded) load();
      else flush();
    }, delay);
  };

  const load = (): void => {
    if (disposed || loading) return;
    loading = true;
    emit();
    options.transport.patch({ baseSha: '', ops: [] }).then(
      (response) => {
        if (disposed) return;
        accept(response);
        emit();
        flush();
      },
      (cause: unknown) => {
        if (disposed) return;
        loading = false;
        if (isOfflineError(cause)) {
          offline = true;
          loadError = null;
        } else {
          offline = false;
          loadError = messageOf(cause);
        }
        emit();
        if (offline) scheduleRetry();
      },
    );
  };

  flush = (): void => {
    if (disposed || sending !== null || !loaded || queue.length === 0) return;
    const entry = queue[0];
    if (entry === undefined) return;
    const request = entry.request;
    sending = entry;
    request.status = 'sending';
    request.message = null;
    emit();
    options.transport.patch({ baseSha: sha ?? '', ops: request.ops }).then(
      (response) => {
        if (disposed) return;
        queue.shift();
        sending = null;
        accept(response);
        entry.resolve({ ok: true, response });
        emit();
        flush();
      },
      (cause: unknown) => {
        if (disposed) return;
        if (codeOf(cause) === 'stale') {
          // Read the file as the agent left it, then keep the request as a conflict for the user to settle. The
          // queue stays held while that read runs, so no other edit goes out with the old sha.
          options.transport.patch({ baseSha: '', ops: [] }).then(
            (fresh) => {
              if (disposed) return;
              sending = null;
              accept(fresh);
              queue = queue.filter((one) => one !== entry);
              request.status = 'conflict';
              request.message = messageOf(cause);
              request.freshRows = fresh.rows;
              entry.resolve({ ok: false, kind: 'conflict', message: messageOf(cause), freshRows: fresh.rows, sha: fresh.sha });
              emit();
              flush();
            },
            (refreshCause: unknown) => {
              if (disposed) return;
              sending = null;
              if (isOfflineError(refreshCause)) {
                offline = true;
                request.status = 'offline';
                request.message = messageOf(refreshCause);
                emit();
                scheduleRetry();
                return;
              }
              queue = queue.filter((one) => one !== entry);
              const message = messageOf(cause);
              request.status = 'conflict';
              request.message = message;
              request.freshRows = [];
              entry.resolve({ ok: false, kind: 'conflict', message, freshRows: [], sha: sha ?? '' });
              emit();
              flush();
            },
          );
          return;
        }
        sending = null;
        if (isOfflineError(cause)) {
          offline = true;
          request.status = 'offline';
          request.message = messageOf(cause);
          emit();
          scheduleRetry();
          return;
        }
        queue.shift();
        const message = messageOf(cause);
        request.status = 'error';
        request.message = message;
        entry.resolve({ ok: false, kind: 'error', message });
        emit();
        flush();
      },
    );
  };

  return {
    state: snapshot,
    start: () => {
      if (!loaded && !loading) load();
    },
    apply: (ops) => {
      nextId += 1;
      const request: SavedRequest = { id: nextId, ops, status: 'queued', message: null, freshRows: null };
      let resolve: (outcome: SavedOutcome) => void = () => undefined;
      const result = new Promise<SavedOutcome>((done) => {
        resolve = done;
      });
      const entry: QueueEntry = { request, resolve };
      queue.push(entry);
      emit();
      if (!loaded && !loading) load();
      flush();
      return { request, result };
    },
    retryNow: () => {
      clearRetry();
      offline = false;
      if (!loaded) load();
      else flush();
    },
    undo: async (undoId) => {
      const response = await options.transport.undo(undoId);
      if (!disposed) {
        accept(response);
        emit();
      }
      return response;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      disposed = true;
      clearRetry();
      listeners.clear();
    },
  };
};
