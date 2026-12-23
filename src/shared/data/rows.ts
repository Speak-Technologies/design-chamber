// Reading the rows envelope (`design-chamber/rows@1`) and saved rows (`design-chamber/saved@1`),
// phase-4-data-technical.md AD-D3. Pure.
//
// The envelope is the agent's drop box (`incoming/<dataset>.json`) and, normalised, the service's store. It is the
// commit marker of an agent's rows, so its structure is strict: anything wrong refuses the whole file with one
// sentence (the Sources panel shows it; the next write is read again). Cells are softer, like a CSV: a cell that
// isn't a string, a finite number, yes/no or null, or a string over `DATA_CELL_CHARS_MAX`, is a bad value (blank,
// counted). Saved rows are the user's, so a bad row is left out with a warning and the rest are kept.
//
// Every record from the file is read through `Object.hasOwn`; the records handed back (parameters, a saved row's
// values) have no prototype, so a column called `constructor` or `__proto__` is just a key.

import { isIsoDate } from '../design-json.ts';
import {
  DATA_CELL_CHARS_MAX,
  DATA_COLUMNS_MAX,
  DATA_DATASET_CELLS_MAX,
  DATA_ID_PATTERN,
  DATA_JSON_DEPTH_MAX,
  DATA_JSON_VALUES_MAX,
  DATA_LABEL_MAX,
  DATA_PARAM_TEXT_MAX,
  DATA_PARAMS_MAX,
  DATA_QUERY_TEXT_MAX,
  DATA_REFRESH_BYTES_MAX,
  DATA_ROWS_MAX,
  DATA_RUN_ID_PATTERN,
  DATA_SAVED_BYTES_MAX,
  DATA_SAVED_ROWS_MAX,
  DATA_TOOL_NAME_MAX,
} from '../limits.ts';
import type { DesignWarning } from '../types.ts';
import { DATA_PARAM_NAME_PATTERN, DATA_VERIFIED_MAX, utf8Bytes } from './data-json.ts';
import { groupDigits } from './read/bytes.ts';
import { jsonShapeWithin, JSON_OBJECT_KEYS_MAX } from './read/json-prescan.ts';
import { cleanName, uniqueNames } from './read/text-clean.ts';
import { OVERLONG, TableBuilder, type Cell } from './read/table-builder.ts';
import type { ColumnHint, ReadResult } from './read/types.ts';
import { DATA_ROWS_SCHEMA, type ColumnType, type RowsEnvelope, type RowValue, type SavedRowsFile } from './types.ts';

export const DATA_ROWS_SCHEMA_PATTERN = /^design-chamber\/rows@([1-9][0-9]{0,5})$/;
export const DATA_SAVED_SCHEMA_PATTERN = /^design-chamber\/saved@([1-9][0-9]{0,5})$/;
export const DATA_ROWS_FILE_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}\.(csv|tsv)$/;
export const DATA_SAVED_ROW_ID_PATTERN = /^s_[A-Za-z0-9]{10}$/;
export const DATA_QUERY_HASH_PATTERN = /^[0-9a-f]{64}$/;

const COLUMN_TYPES: ReadonlySet<string> = new Set(['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno']);
/** A column name as the agent wrote it, before it is cleaned and cut to `DATA_LABEL_MAX`. */
const COLUMN_NAME_RAW_MAX = 1_000;
const STARTED_BY: ReadonlySet<string> = new Set(['refresh', 'build', 'scheduled-task', 'chat']);

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (record: Rec, key: string): unknown => (Object.hasOwn(record, key) ? record[key] : undefined);

/** A record with no prototype: reading a key it doesn't hold gives undefined, never something inherited. */
const bareRecord = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

/** An own-keys copy of `rec`, `__proto__` kept as a plain key. */
const copyOwn = (rec: Rec): Rec => {
  const copy: Rec = {};
  for (const key of Object.keys(rec)) Object.defineProperty(copy, key, { value: rec[key], enumerable: true, writable: true, configurable: true });
  return copy;
};

/** A cell as the files hold it, or OVERLONG when it can't be one. */
const toCell = (value: unknown): Cell => {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : OVERLONG;
  if (typeof value === 'string') return value.length > DATA_CELL_CHARS_MAX ? OVERLONG : value;
  return OVERLONG;
};

/** Parses the text as JSON after the size and shape caps, or says why it can't. */
const parseCapped = (text: string, maxBytes: number, what: string): { ok: true; value: unknown } | { ok: false; reason: string } => {
  if (text.length > maxBytes || utf8Bytes(text) > maxBytes) return { ok: false, reason: `${what} is larger than ${maxBytes / (1024 * 1024)} MB.` };
  if (jsonShapeWithin(text, { depth: DATA_JSON_DEPTH_MAX, values: DATA_JSON_VALUES_MAX, keys: JSON_OBJECT_KEYS_MAX }) !== null) {
    return { ok: false, reason: `${what} is nested too deeply or holds too much to read.` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: `${what} isn't valid JSON yet.` };
  }
};

/** Parameter values: at most `DATA_PARAMS_MAX` names by the parameter pattern, each text or a finite number. */
const readParams = (value: unknown): Record<string, string | number> | null => {
  if (!isRec(value)) return null;
  const keys = Object.keys(value);
  if (keys.length > DATA_PARAMS_MAX) return null;
  const out = bareRecord<string | number>();
  for (const key of keys) {
    const one = value[key];
    if (!DATA_PARAM_NAME_PATTERN.test(key)) return null;
    if (typeof one === 'number' && Number.isFinite(one)) out[key] = one;
    else if (typeof one === 'string' && one.length <= DATA_PARAM_TEXT_MAX) out[key] = one;
    else return null;
  }
  return out;
};

// ---- rows envelope ----

/** An envelope after its checks: rows (when inline) as arrays in column order, column names cleaned and unique. */
export type ParsedRowsEnvelope = Omit<RowsEnvelope, 'rows'> & { rows?: RowValue[][] };

export type ParseRowsResult =
  | {
      ok: true;
      envelope: ParsedRowsEnvelope;
      /** Inline cells that couldn't be a value (blank, counted). */
      badCells: number;
      /** Rows whose length didn't match the columns (padded or cut, counted). */
      raggedRows: number;
      schemaVersion: number;
      /** A newer schema: read what this build knows; never rewrite it. */
      readOnly: boolean;
    }
  | { ok: false; reason: string };

const refuse = (reason: string): ParseRowsResult => ({ ok: false, reason });

/** Reads an agent's rows envelope. Never throws. */
export const parseRowsEnvelope = (text: string): ParseRowsResult => {
  const parsed = parseCapped(text, DATA_REFRESH_BYTES_MAX, 'The rows file');
  if (!parsed.ok) return refuse(parsed.reason);
  const root = parsed.value;
  if (!isRec(root)) return refuse("The rows file isn't an object.");
  const schema = own(root, 'schema');
  const match = typeof schema === 'string' ? DATA_ROWS_SCHEMA_PATTERN.exec(schema) : null;
  if (match === null) return refuse(`The rows file needs "schema": "${DATA_ROWS_SCHEMA}".`);
  const schemaVersion = Number(match[1]);
  const dataset = own(root, 'dataset');
  if (typeof dataset !== 'string' || !DATA_ID_PATTERN.test(dataset)) return refuse('The rows file needs the id of its dataset in "dataset".');
  const run = own(root, 'run');
  if (run !== undefined && run !== null && (typeof run !== 'string' || !DATA_RUN_ID_PATTERN.test(run))) return refuse('The rows file\'s "run" isn\'t the id from the refresh request.');
  const queryHash = own(root, 'queryHash');
  if (queryHash !== undefined && (typeof queryHash !== 'string' || !DATA_QUERY_HASH_PATTERN.test(queryHash))) return refuse('The rows file\'s "queryHash" isn\'t the 64-character hash from the refresh request.');
  const query = own(root, 'query');
  let cleanQuery: RowsEnvelope['query'];
  if (query !== undefined) {
    const tool = isRec(query) ? own(query, 'tool') : undefined;
    const queryText = isRec(query) ? own(query, 'text') : undefined;
    const queryParams = isRec(query) ? own(query, 'params') : undefined;
    if (!isRec(query) || typeof tool !== 'string' || tool.trim() === '' || tool.length > DATA_TOOL_NAME_MAX || typeof queryText !== 'string' || queryText.length > DATA_QUERY_TEXT_MAX) {
      return refuse(`The rows file's "query" needs the tool's name and the query text (at most ${groupDigits(DATA_QUERY_TEXT_MAX)} characters).`);
    }
    const readQueryParams = queryParams === undefined ? undefined : readParams(queryParams);
    if (readQueryParams === null) return refuse('The rows file\'s query "params" aren\'t valid parameter values.');
    cleanQuery = { tool, text: queryText, ...(readQueryParams === undefined ? {} : { params: readQueryParams }) };
  }
  const params = own(root, 'params');
  const cleanParams = params === undefined ? undefined : readParams(params);
  if (cleanParams === null) return refuse('The rows file\'s "params" aren\'t valid parameter values.');
  const ranAt = own(root, 'ranAt');
  if (ranAt !== undefined && !isIsoDate(ranAt)) return refuse('The rows file\'s "ranAt" isn\'t a date and time.');
  const startedBy = own(root, 'startedBy');
  if (startedBy !== undefined && (typeof startedBy !== 'string' || !STARTED_BY.has(startedBy))) return refuse('The rows file\'s "startedBy" isn\'t one of refresh, build, scheduled-task, chat.');
  const verified = own(root, 'verified');
  if (verified !== undefined && (typeof verified !== 'string' || verified.length > DATA_VERIFIED_MAX)) return refuse(`The rows file's "verified" isn't text of at most ${DATA_VERIFIED_MAX} characters.`);

  const columns = own(root, 'columns');
  if (!Array.isArray(columns) || columns.length === 0) return refuse('The rows file needs a "columns" list.');
  if (columns.length > DATA_COLUMNS_MAX) return refuse(`The rows file has more than ${DATA_COLUMNS_MAX} columns.`);
  const rawNames: string[] = [];
  const types: (ColumnType | undefined)[] = [];
  for (let n = 0; n < columns.length; n += 1) {
    const column = columns[n];
    const name = isRec(column) ? own(column, 'name') : undefined;
    const type = isRec(column) ? own(column, 'type') : undefined;
    if (typeof name !== 'string' || name.length > COLUMN_NAME_RAW_MAX) return refuse(`Column ${n + 1} in the rows file needs a "name".`);
    if (type !== undefined && (typeof type !== 'string' || !COLUMN_TYPES.has(type))) return refuse(`Column ${n + 1} in the rows file has a "type" Design Chamber doesn't know.`);
    rawNames.push(cleanName(name, n));
    types.push(type as ColumnType | undefined);
  }
  const names = uniqueNames(rawNames).names;
  const rows = own(root, 'rows');
  const rowsFile = own(root, 'rowsFile');
  if ((rows === undefined) === (rowsFile === undefined)) return refuse('The rows file needs either "rows" or "rowsFile", not both.');
  if (rowsFile !== undefined && (typeof rowsFile !== 'string' || !DATA_ROWS_FILE_PATTERN.test(rowsFile))) {
    return refuse('The rows file\'s "rowsFile" must be a plain .csv or .tsv name in incoming/.');
  }

  let outRows: RowValue[][] | undefined;
  let badCells = 0;
  let raggedRows = 0;
  if (rows !== undefined) {
    if (!Array.isArray(rows)) return refuse('The rows file\'s "rows" isn\'t a list.');
    if (rows.length > DATA_ROWS_MAX) return refuse(`The rows file has more than ${groupDigits(DATA_ROWS_MAX)} rows.`);
    if (rows.length * columns.length > DATA_DATASET_CELLS_MAX) return refuse(`The rows file has more than ${groupDigits(DATA_DATASET_CELLS_MAX)} values.`);
    outRows = [];
    // Object rows are keyed by the names as the agent wrote them; the output uses the cleaned names' order.
    const keys = columns.map((column) => (isRec(column) ? (own(column, 'name') as string) : ''));
    for (const row of rows) {
      let cells: unknown[];
      if (Array.isArray(row)) {
        if (row.length !== keys.length) raggedRows += 1;
        cells = keys.map((_, n) => row[n]);
      } else if (isRec(row)) cells = keys.map((key) => own(row, key));
      else return refuse('Each row in the rows file must be a list or an object.');
      const out: RowValue[] = [];
      for (const value of cells) {
        if (value === undefined) {
          out.push(null);
          continue;
        }
        const cell = toCell(value);
        if (cell === OVERLONG) {
          badCells += 1;
          out.push(null);
        } else out.push(cell);
      }
      outRows.push(out);
    }
  }

  const envelope = copyOwn(root) as ParsedRowsEnvelope;
  envelope.columns = names.map((name, n) => {
    const type = types[n];
    return type === undefined ? { name } : { name, type };
  });
  if (cleanQuery !== undefined) envelope.query = cleanQuery;
  if (cleanParams !== undefined) envelope.params = cleanParams;
  if (outRows !== undefined) envelope.rows = outRows;
  return { ok: true, envelope, badCells, raggedRows, schemaVersion, readOnly: schemaVersion > 1 };
};

/**
 * An envelope's inline rows as a typed table, through the same builder a CSV uses. The dataset's columns (the agent's
 * definition) decide each type, then the envelope's own types, then inference.
 */
export const envelopeTable = (envelope: ParsedRowsEnvelope, datasetColumns: readonly ColumnHint[] = [], options: { localeDateOrder?: 'dmy' | 'mdy' } = {}): ReadResult => {
  const hints: ColumnHint[] = [...datasetColumns];
  for (const column of envelope.columns) if (column.type !== undefined) hints.push({ name: column.name, type: column.type });
  const builder = new TableBuilder({ name: 'The rows file', delimiter: null, header: true, hints, ...(options.localeDateOrder === undefined ? {} : { localeDateOrder: options.localeDateOrder }) });
  const refused = builder.add(envelope.columns.map((column) => column.name));
  if (refused !== null) return { ok: false, refusal: refused };
  for (const row of envelope.rows ?? []) {
    const stop = builder.add(row);
    if (stop !== null) return { ok: false, refusal: stop };
  }
  return builder.finish({ encoding: 'utf-8', encodingNote: null, bytes: 0 });
};

// ---- saved rows ----

export type ParseSavedResult =
  /** `at`: for each kept row, its place in the file's own `rows` list (a write keeps the rows left out where they are). */
  | { ok: true; file: SavedRowsFile; warnings: DesignWarning[]; schemaVersion: number; readOnly: boolean; at: number[] }
  | { ok: false; reason: string };

/** Reads `saved/<dataset>.json`. Rows that aren't valid are left out with a warning. Never throws. */
export const parseSaved = (text: string): ParseSavedResult => {
  const parsed = parseCapped(text, DATA_SAVED_BYTES_MAX, 'The saved rows file');
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const root = parsed.value;
  if (!isRec(root)) return { ok: false, reason: 'The saved rows file holds a list or a single value instead of saved rows.' };
  const schema = own(root, 'schema');
  const match = typeof schema === 'string' ? DATA_SAVED_SCHEMA_PATTERN.exec(schema) : null;
  if (match === null) return { ok: false, reason: 'The saved rows file is missing the line that marks it as saved rows.' };
  const schemaVersion = Number(match[1]);
  const dataset = own(root, 'dataset');
  if (typeof dataset !== 'string' || !DATA_ID_PATTERN.test(dataset)) return { ok: false, reason: "The saved rows file doesn't say which dataset it belongs to." };
  const rows = own(root, 'rows');
  if (!Array.isArray(rows)) return { ok: false, reason: 'The saved rows file has no list of rows.' };
  const warnings: DesignWarning[] = [];
  const warn = (message: string, field: string): void => {
    if (warnings.length < 50) warnings.push({ code: 'data-saved-row', field, message });
  };
  if (rows.length > DATA_SAVED_ROWS_MAX) warn(`The saved rows file has more than ${groupDigits(DATA_SAVED_ROWS_MAX)} rows; only the first ${groupDigits(DATA_SAVED_ROWS_MAX)} are read.`, 'rows');
  const kept: SavedRowsFile['rows'] = [];
  const at: number[] = [];
  const ids = new Set<string>();
  for (let n = 0; n < Math.min(rows.length, DATA_SAVED_ROWS_MAX); n += 1) {
    const row = rows[n];
    const field = `rows[${n}]`;
    const rowId = isRec(row) ? own(row, 'id') : undefined;
    const values = isRec(row) ? own(row, 'values') : undefined;
    const updated = isRec(row) ? own(row, 'updated') : undefined;
    if (typeof rowId !== 'string' || !DATA_SAVED_ROW_ID_PATTERN.test(rowId) || ids.has(rowId)) {
      warn(`Saved row ${n + 1} was left out: its id is missing, not valid, or used twice.`, `${field}.id`);
      continue;
    }
    if (!isIsoDate(updated)) {
      warn(`Saved row ${n + 1} was left out: the time it was last changed is missing or isn't a date and time.`, `${field}.updated`);
      continue;
    }
    if (!isRec(values) || Object.keys(values).length > DATA_COLUMNS_MAX) {
      warn(`Saved row ${n + 1} was left out: its values are missing or cover more than ${DATA_COLUMNS_MAX} columns.`, `${field}.values`);
      continue;
    }
    const out = bareRecord<RowValue>();
    let ok = true;
    for (const key of Object.keys(values)) {
      const cell = toCell(values[key]);
      if (key.length > DATA_LABEL_MAX || cell === OVERLONG) {
        ok = false;
        break;
      }
      out[key] = cell;
    }
    if (!ok) {
      warn(`Saved row ${n + 1} was left out: a value is too long or isn't text, a number, yes/no or empty.`, `${field}.values`);
      continue;
    }
    ids.add(rowId);
    kept.push({ id: rowId, values: out, updated: updated as string });
    at.push(n);
  }
  const file = copyOwn(root) as SavedRowsFile;
  file.rows = kept;
  return { ok: true, file, warnings, schemaVersion, readOnly: schemaVersion > 1, at };
};
