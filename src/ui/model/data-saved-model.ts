// The saved-rows table on a data page (documentation/specs/phase-5-data-plan.md T11; AD-D13): the columns and controls a
// saved dataset offers, how a cell reads and edits by its column type, and the small serial queue that sends saved-row
// ops with compare-and-swap on the file's sha. Pure: no DOM, no network; the view supplies the transport
// (`src/ui/data/saved-table.ts`) and the scheduler, so the queue can be tested without timers.
//
// What it keeps right:
// - one request at a time, so two quick edits never race the same `baseSha`;
// - a 409 (`stale`) reads the file again (`ops: []`), keeps the request as a conflict with the fresh rows and its new sha,
//   and only sends it again when the user says so;
// - a file someone else changed is known by its sha (the table's answer carries it, `seen`): an edit begun after those
//   rows were drawn goes out on the new sha, an edit begun before them only when its own row is as it was, else the
//   service refuses it as a conflict (`mark`, `baseFor`);
// - a service that is not running keeps the typed value and sends it when the service answers again;
// - the table's own limits are said in the service's words (5,000 rows) before the user tries.

import type { SavedRowsBody, SavedRowsResponse, SavedRowOp } from '../../shared/api.ts';
import type { PartResult } from '../../shared/api.ts';
import { SAVED_SENTENCES, checkSavedValue } from '../../shared/data/saved-ops.ts';
import { DEFAULT_VALUE_CONTEXT, parseDateTime } from '../../shared/data/read/values.ts';
import { NO_DATA, NO_ROWS } from '../../shared/data/query/page.ts';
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

const emptyTables = new WeakMap<PartResult, TableResult>();

/**
 * An editable table whose answer holds no rows (none saved yet, all deleted, or the filters leave none): the service then
 * sends a state and no data, but the table still has to offer Add row and Undo. Null when the part is anything else, or
 * its rows couldn't be read. The same answer gives the same object, so a repaint doesn't read as new rows.
 */
export const emptyEditableTableOf = (result: PartResult | null | undefined, definition: unknown): TableResult | null => {
  if (result === null || result === undefined || result.data !== null) return null;
  if (!((result.state === 'empty' && result.message === NO_DATA) || (result.state === 'no-rows' && result.message === NO_ROWS))) return null;
  const known = emptyTables.get(result);
  if (known !== undefined) return known;
  if (!isRec(definition) || !Array.isArray(definition.parts) || !Array.isArray(definition.datasets)) return null;
  const part: unknown = definition.parts.slice(0, 500).find((one) => isRec(one) && one.id === result.part);
  if (!isRec(part) || part.kind !== 'table' || part.editable !== true || typeof part.dataset !== 'string' || !Array.isArray(part.columns)) return null;
  const dataset: unknown = definition.datasets.slice(0, 200).find((one) => isRec(one) && one.id === part.dataset);
  if (!isRec(dataset) || !isRec(dataset.source) || dataset.source.kind !== 'saved') return null;
  const columns: TableResult['columns'] = [];
  for (const one of part.columns.slice(0, DATA_COLUMNS_MAX)) {
    // A table that adds up (a measure) is never editable.
    if (!isRec(one) || typeof one.column !== 'string') return null;
    const own: unknown = Array.isArray(dataset.columns) ? dataset.columns.find((column) => isRec(column) && column.name === one.column) : undefined;
    const type = isRec(own) && typeof own.type === 'string' && COLUMN_TYPES.has(own.type) ? (own.type as ColumnType) : 'text';
    columns.push({ name: one.column, ...(typeof one.label === 'string' && one.label !== '' ? { label: one.label } : {}), format: { type } });
  }
  if (columns.length === 0) return null;
  const table: TableResult = { kind: 'table', part: result.part, title: '', columns, rows: [], total: 0, dataset: part.dataset, editable: true };
  emptyTables.set(result, table);
  return table;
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

/** A raw saved value as the engine types it for the table's rows; one that doesn't fit its column is blank. */
export const cellFromRaw = (value: RowValue | undefined, column: Pick<SavedColumn, 'type' | 'currency'>): RowValue => {
  if (value === null || value === undefined) return null;
  const typed = typeCell(value as Cell, column.type, DEFAULT_VALUE_CONTEXT, column.currency);
  return typeof typed === 'symbol' ? null : (typed as RowValue);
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

const zonedParts = (ms: number, timeZone: string): { y: string; m: string; d: string; h: string; min: string; s: string } | null => {
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? '';
    const out = { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') };
    if (out.s === '' || out.y === '' || out.m === '' || out.d === '' || out.h === '' || out.min === '') return null;
    return out;
  } catch {
    return { y: String(date.getFullYear()), m: pad(date.getMonth() + 1), d: pad(date.getDate()), h: pad(date.getHours()), min: pad(date.getMinutes()), s: pad(date.getSeconds()) };
  }
};

/** Every digit the number has: an edit starts from the value itself, never from a rounded one. */
const plainNumber = (n: number): string => (Number.isFinite(n) ? String(Object.is(n, -0) ? 0 : n) : '');
/** A fraction as its percentage, without the binary noise of the multiplication (0.07 is 7, not 7.000000000000001). */
const percentNumber = (n: number): string => plainNumber(Number((n * 100).toPrecision(15)));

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
    return parts === null ? '' : `${parts.y.padStart(4, '0')}-${parts.m}-${parts.d}T${parts.h}:${parts.min}${parts.s === '00' ? '' : `:${parts.s}`}`;
  }
  if (input.kind === 'number') {
    if (column.type === 'percent') return typeof value === 'number' ? percentNumber(value) : typeof value === 'string' ? value.replace(/\s*%$/, '') : '';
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

const RAW_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}([.,]\d{1,9})?)?\s?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const FIELD_TIME = /^(\d{4,6}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;

/** The offset of a zone written as `Z`, `+02:00`, `+0200` or `+02`, in minutes. */
const offsetMinutes = (zone: string): number => {
  if (zone.toUpperCase() === 'Z') return 0;
  const digits = zone.slice(1).replace(':', '');
  return (zone[0] === '-' ? -1 : 1) * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || '0'));
};

/** The instant a wall time (as if it were UTC, in ms) names in a time zone. */
const instantOf = (wallMs: number, timeZone: string): number => {
  let at = wallMs;
  for (let i = 0; i < 2; i += 1) {
    const parts = zonedParts(at, timeZone);
    if (parts === null) return wallMs;
    const shown = Date.UTC(Number(parts.y), Number(parts.m) - 1, Number(parts.d), Number(parts.h), Number(parts.min), Number(parts.s));
    at += wallMs - shown;
  }
  return at;
};

/** Whether any of a column's saved values names a time zone, so a value typed into a blank cell names one too. */
export const zonedValues = (values: Iterable<RowValue | undefined>): boolean => {
  for (const value of values) if (typeof value === 'string' && parseDateTime(value)?.offset === true) return true;
  return false;
};

/**
 * What a date and time field sends. The field shows the time in the viewer's zone (a wall-time column: as written), so an
 * edit is written back the way the cell was: in the cell's own zone or offset, with its seconds. `raw` is the value in
 * the file; `zoned` says what a cell with none should get (`zonedValues`).
 */
export const datetimeFromEdit = (text: string, cell: { raw: RowValue | undefined; zoned: boolean }, column: Pick<SavedColumn, 'noTimeZone'>, timeZone: string): RowValue => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const field = FIELD_TIME.exec(trimmed);
  if (field === null) return trimmed;
  const written = typeof cell.raw === 'string' ? RAW_TIME.exec(cell.raw.trim()) : null;
  const zone = written === null ? (cell.zoned ? 'Z' : '') : (written[3] ?? '');
  const seconds = field[3] ?? '00';
  // Seconds the cell never had stay out of it; a fraction of a second, which the field doesn't show, stays in.
  const tail = seconds === '00' && written?.[1] === undefined ? '' : `:${seconds}${written?.[2] ?? ''}`;
  if (zone === '') return `${field[1]}T${field[2]}${tail}`;
  const wall = Date.parse(`${field[1]}T${field[2]}:${seconds}Z`);
  if (!Number.isFinite(wall)) return trimmed;
  const there = new Date(instantOf(wall, column.noTimeZone === true ? 'UTC' : timeZone) + offsetMinutes(zone) * 60_000);
  return Number.isNaN(there.getTime()) ? trimmed : `${there.toISOString().slice(0, 16)}${tail}${zone}`;
};

/** Why a field that holds something its type can't read ("50-0" in a number field) stays open. */
export const badInputSentence = (kind: SavedInputKind): string => {
  if (kind === 'date') return 'That date isn’t complete, so it wasn’t saved. Fill in the day, month and year, or press Escape to keep the old one.';
  if (kind === 'datetime') return 'That date and time isn’t complete, so it wasn’t saved. Fill in every part, or press Escape to keep the old one.';
  return 'That isn’t a number, so it wasn’t saved. Type a number, or press Escape to keep the old one.';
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

/** "Rows 101 to 150 of 150": which rows of a long table are on show. */
export const pageLine = (page: number, total: number, size: number, locale: string): string => {
  const n = (value: number): string => {
    try {
      return value.toLocaleString(locale);
    } catch {
      return value.toLocaleString('en-US');
    }
  };
  return `Rows ${n(page * size + 1)} to ${n(Math.min(total, (page + 1) * size))} of ${n(total)}`;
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
  /** `added` is the ids of the rows this request added. */
  | { ok: true; response: SavedRowsResponse; added: string[] }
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

/** How the writes still waiting ended once the table was left; `lost` is the last one that couldn't be saved. */
export type SavedLeft = { saved: boolean; lost: { kind: 'conflict' | 'error'; message: string } | null };

/** Said when the user has left the table and their change didn't make it into the file. */
export const leftUnsavedSentence = (title: string, reason: { kind: 'conflict' | 'error'; message: string } | 'unreadable'): string => {
  const why = reason === 'unreadable' ? 'What you typed doesn’t fit that column.' : reason.kind === 'conflict' ? 'The agent changed these rows while you were editing.' : reason.message;
  return `Your last change to “${title}” wasn’t saved. ${why}`;
};

/** The rows as they were when an edit began: taken with `mark`, handed back with `apply`. */
export type SavedMark = { readonly epoch: number };

export type SavedRowsController = {
  state: () => SavedControllerState;
  /** Every row of the file as the service last answered it (from before, while a changed file is being read), or null. */
  rows: () => SavedRowsResponse['rows'] | null;
  start: () => void;
  /** `ofRows`: the edit is about a row shown from `rows()`, which may still be from before a change. */
  mark: (ofRows?: boolean) => SavedMark;
  /** Without a mark the edit is about the rows as they are now. */
  apply: (ops: SavedRowOp[], mark?: SavedMark) => SavedApply;
  /** New rows are drawn, read from the file with this sha (undefined when the answer doesn't say). */
  seen: (sha: string | undefined) => void;
  retryNow: () => void;
  undo: (undoId: string) => Promise<SavedRowsResponse>;
  subscribe: (listener: () => void) => () => void;
  /** Takes no more edits, but the ones waiting are still sent. `done` is called once, when the last of them has ended. */
  dispose: (done?: (left: SavedLeft) => void) => void;
};

const RETRY_DELAYS_MS = [800, 1_600, 3_000, 5_000];
/** How often a write is tried again once its table was left (about 20 seconds), before the user is told. */
const LEFT_RETRIES_MAX = 6;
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

/** Files seen before the current one, kept to tell what changed under an edit still open. */
const EPOCHS_KEPT = 20;
/** No file has this sha: the service answers it with its conflict. */
const NO_FILE_SHA = '0'.repeat(64);

type QueueEntry = { request: SavedRequest; mark: SavedMark; resolve: (outcome: SavedOutcome) => void };

export const createSavedRowsController = (options: { transport: SavedRowsTransport; schedule?: SavedSchedule }): SavedRowsController => {
  const schedule: SavedSchedule =
    options.schedule ??
    ((fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    });
  const listeners = new Set<() => void>();
  /** The table was left: the waiting writes end, then `disposed`. */
  let closing: { done: (left: SavedLeft) => void; left: SavedLeft; retries: number } | null = null;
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
  /** The current file's rows; null while they aren't read yet (`lastRows` still has the ones before). */
  let rows: SavedRowsResponse['rows'] | null = null;
  let lastRows: SavedRowsResponse['rows'] | null = null;
  /** Goes up each time someone else changed the file; `past` is the file as it was at the end of each earlier one. */
  let epoch = 0;
  const past = new Map<number, { sha: string | null; rows: SavedRowsResponse['rows'] | null }>();
  const known = new Set<string>();
  let refreshing = false;
  let refreshWanted = false;
  let undoing = 0;
  let unread: { sha: string | undefined } | null = null;

  const emit = (): void => {
    if (disposed) return;
    if (closing !== null && queue.length === 0 && sending === null) {
      disposed = true;
      clearRetry();
      closing.done(closing.left);
      return;
    }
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
  const moved = (): void => {
    past.set(epoch, { sha, rows });
    past.delete(epoch - EPOCHS_KEPT);
    epoch += 1;
  };
  /** Takes the file as answered. `own`: the answer to this window's own write, so nobody else changed it. */
  const accept = (response: SavedRowsResponse, own: boolean): void => {
    if (loaded && !own && response.sha !== sha) moved();
    refreshWanted = false;
    known.add(response.sha);
    rows = response.rows;
    lastRows = response.rows;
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

  const rowText = (list: SavedRowsResponse['rows'], id: string): string => JSON.stringify(list.find((one) => one.id === id)?.values ?? null);
  /** The sha an edit goes out on: the current one, or the one it began on when its own row changed since. */
  const baseFor = (entry: QueueEntry): string => {
    if (entry.mark.epoch === epoch) return sha ?? '';
    const was = past.get(entry.mark.epoch);
    const now = rows;
    const before = was?.rows ?? null;
    if (now !== null && before !== null && entry.request.ops.every((op) => op.op === 'add' || rowText(before, op.row) === rowText(now, op.row))) return sha ?? '';
    return was?.sha ?? NO_FILE_SHA;
  };

  let flush: () => void = () => undefined;

  /** The writes of a table that was left can't be sent: they end here, and `done` says so. */
  const giveUp = (message: string): void => {
    const waiting = queue;
    queue = [];
    for (const entry of waiting) {
      entry.request.status = 'error';
      entry.request.message = message;
      entry.resolve({ ok: false, kind: 'error', message });
    }
    emit();
  };

  const scheduleRetry = (): void => {
    if (disposed || cancelRetry !== null) return;
    if (closing !== null) {
      closing.retries += 1;
      if (closing.retries > LEFT_RETRIES_MAX) {
        giveUp('Design Chamber’s service isn’t running.');
        return;
      }
    }
    const delay = RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)] ?? 5_000;
    retryAttempt += 1;
    cancelRetry = schedule(() => {
      cancelRetry = null;
      if (disposed) return;
      if (!loaded) load();
      else if (refreshWanted) refresh();
      else flush();
    }, delay);
  };

  /** Reads the file again (its rows and sha); nothing is sent while that runs. */
  const refresh = (): void => {
    if (disposed || !loaded || refreshing) return;
    refreshWanted = true;
    if (sending !== null || undoing > 0) return;
    refreshing = true;
    options.transport.patch({ baseSha: '', ops: [] }).then(
      (response) => {
        if (disposed) return;
        refreshing = false;
        accept(response, false);
        emit();
        settle();
      },
      (cause: unknown) => {
        if (disposed) return;
        refreshing = false;
        if (isOfflineError(cause)) {
          offline = true;
          emit();
          scheduleRetry();
          return;
        }
        // Not asked again on its own; the edits waiting go out and get the service's own answer.
        refreshWanted = false;
        loadError = messageOf(cause);
        emit();
        flush();
      },
    );
  };

  /** After a write or a read is over: rows drawn meanwhile are looked at, then the next edit goes out. */
  const settle = (): void => {
    if (disposed || sending !== null || undoing > 0) return;
    const late = unread;
    unread = null;
    if (late !== null) seen(late.sha);
    if (refreshWanted) refresh();
    flush();
  };

  const seen = (shown: string | undefined): void => {
    if (disposed) return;
    if (!loaded) {
      if (shown !== undefined) unread = { sha: shown };
      return;
    }
    if (shown === sha) return;
    // The answer to this window's own write may still be on its way: it says whose file this is.
    if (sending !== null || undoing > 0) {
      unread = { sha: shown };
      return;
    }
    if (shown !== undefined && !known.has(shown)) {
      moved();
      sha = shown;
      rows = null;
      known.add(shown);
    }
    refresh();
  };

  const load = (): void => {
    if (disposed || loading) return;
    loading = true;
    emit();
    options.transport.patch({ baseSha: '', ops: [] }).then(
      (response) => {
        if (disposed) return;
        accept(response, false);
        emit();
        settle();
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
        else if (closing !== null) giveUp(loadError ?? '');
      },
    );
  };

  flush = (): void => {
    if (disposed || sending !== null || refreshing || !loaded || queue.length === 0) return;
    const entry = queue[0];
    if (entry === undefined) return;
    const request = entry.request;
    sending = entry;
    request.status = 'sending';
    request.message = null;
    emit();
    options.transport.patch({ baseSha: baseFor(entry), ops: request.ops }).then(
      (response) => {
        if (disposed) return;
        queue.shift();
        sending = null;
        const had = new Set((rows ?? []).map((one) => one.id));
        const adds = request.ops.filter((op) => op.op === 'add').length;
        accept(response, true);
        // Added rows go at the end of the file.
        entry.resolve({ ok: true, response, added: adds === 0 ? [] : response.rows.slice(-adds).flatMap((one) => (had.has(one.id) ? [] : [one.id])) });
        emit();
        settle();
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
              accept(fresh, false);
              queue = queue.filter((one) => one !== entry);
              request.status = 'conflict';
              request.message = messageOf(cause);
              request.freshRows = fresh.rows;
              entry.resolve({ ok: false, kind: 'conflict', message: messageOf(cause), freshRows: fresh.rows, sha: fresh.sha });
              emit();
              settle();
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
              settle();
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
        settle();
      },
    );
  };

  return {
    state: snapshot,
    rows: () => lastRows,
    mark: (ofRows = false) => ({ epoch: ofRows && rows === null && epoch > 0 ? epoch - 1 : epoch }),
    seen,
    start: () => {
      if (!loaded && !loading) load();
    },
    apply: (ops, mark = { epoch }) => {
      nextId += 1;
      const request: SavedRequest = { id: nextId, ops, status: 'queued', message: null, freshRows: null };
      let resolve: (outcome: SavedOutcome) => void = () => undefined;
      const result = new Promise<SavedOutcome>((done) => {
        resolve = done;
      });
      const settled = resolve;
      const entry: QueueEntry = {
        request,
        mark,
        resolve: (outcome) => {
          if (closing !== null) {
            if (outcome.ok) closing.left.saved = true;
            else closing.left.lost = { kind: outcome.kind, message: outcome.message };
          }
          settled(outcome);
        },
      };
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
      else if (refreshWanted || rows === null) refresh();
      else flush();
    },
    undo: async (undoId) => {
      undoing += 1;
      try {
        const response = await options.transport.undo(undoId);
        if (!disposed) {
          accept(response, true);
          emit();
        }
        return response;
      } finally {
        undoing -= 1;
        settle();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: (done = () => undefined) => {
      if (disposed || closing !== null) return;
      listeners.clear();
      closing = { done, left: { saved: false, lost: null }, retries: 0 };
      emit();
      if (!loaded && !loading && cancelRetry === null) load();
    },
  };
};
