// Saved rows (documentation/specs/phase-4-data-technical.md AD-D13): the rows a user types into a data page, kept in
// `saved/<dataset>.json` beside the agent's sources and never in them. This is the pure half the service
// (src/service/data/saved.ts) and the guest fake (src/guest/fakes/data.ts) share, so both refuse the same bodies with
// the same sentences:
// - `parseSavedOps` reads the body's ops strictly (known keys only, ids by pattern, values a cell can hold), into
//   records with no prototype, so a column called `__proto__` is just a key;
// - `checkSavedValue` holds a value to its column's type (the reader's own `typeCell`, so what is saved reads back
//   the same) and its `allowed` list; blank is always allowed and kept as null;
// - `savedMisfits` counts the saved values that no longer fit their column (data.json changed a type or an allowed
//   list after the user typed them), for `dc read` and the check;
// - `applySavedOps` applies the ops in order, all or nothing, to the file's own rows list. A row the reader left out
//   (a bad id, a bad value) stays where it is, untouched: the user's ops can only reach rows the page shows.
//
// Every refusal is a plain sentence the window shows as it is. Pure: no filesystem, no Node imports.

import { clip, oneLine } from '../agent/context.ts';
import { stripInvisible } from '../display-text.ts';
import { DATA_CELL_CHARS_MAX, DATA_COLUMNS_MAX, DATA_LABEL_MAX, DATA_SAVED_BYTES_MAX, DATA_SAVED_OPS_MAX, DATA_SAVED_ROWS_MAX } from '../limits.ts';
import type { IsoDate } from '../types.ts';
import { groupDigits } from './read/bytes.ts';
import { typeCell } from './read/table-builder.ts';
import { DEFAULT_VALUE_CONTEXT } from './read/values.ts';
import { DATA_SAVED_ROW_ID_PATTERN } from './rows.ts';
import type { Column, ColumnType, Dataset, RowValue, SavedRowsFile } from './types.ts';

/** One saved-row op as the routes take it (the shape of `SavedRowOp` in src/shared/api.ts). */
export type SavedOp =
  | { op: 'add'; values: Record<string, RowValue> }
  | { op: 'set'; row: string; column: string; value: RowValue }
  | { op: 'delete'; row: string };

export type SavedRefusal = { code: 'bad-request' | 'invalid' | 'not-found'; message: string };

export const SAVED_SENTENCES = {
  stale: "The agent changed these rows while you were editing. Your change wasn't saved; try again.",
  full: `This table is full: ${groupDigits(DATA_SAVED_ROWS_MAX)} rows is the limit.`,
  tooBig: `These rows would be larger than ${DATA_SAVED_BYTES_MAX / (1024 * 1024)} MB, the most a saved table can hold, so the change wasn't saved.`,
  rowGone: "That row isn't in this table any more. Nothing was saved.",
  notSaved: 'Only rows saved in this page can be changed here. Ask the agent to change the file.',
  unreadable: "The saved rows file can't be read right now, so Design Chamber won't change it. Ask the agent to fix it, then try again.",
  linked: "The saved rows file or its folder is a link, so Design Chamber won't change it. Ask the agent to make it a plain file.",
  undoGone: 'That can no longer be undone.',
  undoFull: `These rows can't come back: the table would pass ${groupDigits(DATA_SAVED_ROWS_MAX)} rows. Delete some first.`,
} as const;

const TYPE_WORDS: Readonly<Record<ColumnType, string>> = {
  number: 'numbers',
  money: 'amounts of money',
  percent: 'percentages',
  date: 'dates',
  datetime: 'dates and times',
  text: 'text',
  yesno: 'yes or no',
};

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const bare = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;
const refuse = (code: SavedRefusal['code'], message: string): { ok: false; refusal: SavedRefusal } => ({ ok: false, refusal: { code, message } });

/** A name or a value in a sentence: one line, nothing invisible, short. */
const shown = (text: string): string => clip(stripInvisible(oneLine(text)), 40);

const isCell = (value: unknown): value is RowValue =>
  value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= DATA_CELL_CHARS_MAX);

const CELL_SENTENCE = `A value is text (at most ${groupDigits(DATA_CELL_CHARS_MAX)} characters), a number, yes or no, or empty.`;
const OP_KEYS: Readonly<Record<SavedOp['op'], readonly string[]>> = { add: ['op', 'values'], set: ['op', 'row', 'column', 'value'], delete: ['op', 'row'] };

/** The body's ops, read strictly, or the sentence why not. */
export const parseSavedOps = (value: unknown): { ok: true; ops: SavedOp[] } | { ok: false; refusal: SavedRefusal } => {
  if (!Array.isArray(value)) return refuse('bad-request', 'Send the changes as a list of changes in "ops".');
  if (value.length > DATA_SAVED_OPS_MAX) return refuse('bad-request', `Send at most ${DATA_SAVED_OPS_MAX} changes at a time.`);
  const ops: SavedOp[] = [];
  for (const one of value) {
    if (!isRec(one) || (one.op !== 'add' && one.op !== 'set' && one.op !== 'delete')) return refuse('bad-request', "That change isn't one Design Chamber knows.");
    const allowed = OP_KEYS[one.op];
    const extra = Object.keys(one).find((key) => !allowed.includes(key));
    if (extra !== undefined) return refuse('bad-request', `A change has no "${shown(extra)}".`);
    if (one.op === 'add') {
      if (!isRec(one.values)) return refuse('bad-request', 'A new row\'s values are an object of column names.');
      const keys = Object.keys(one.values);
      if (keys.length > DATA_COLUMNS_MAX) return refuse('bad-request', `A row has at most ${DATA_COLUMNS_MAX} columns.`);
      const values = bare<RowValue>();
      for (const key of keys) {
        const cell = one.values[key];
        if (key.length === 0 || key.length > DATA_LABEL_MAX) return refuse('bad-request', "That isn't a column name.");
        if (!isCell(cell)) return refuse('bad-request', CELL_SENTENCE);
        values[key] = cell;
      }
      ops.push({ op: 'add', values });
      continue;
    }
    if (typeof one.row !== 'string' || !DATA_SAVED_ROW_ID_PATTERN.test(one.row)) return refuse('bad-request', "That isn't a saved row.");
    if (one.op === 'delete') {
      ops.push({ op: 'delete', row: one.row });
      continue;
    }
    if (typeof one.column !== 'string' || one.column.length === 0 || one.column.length > DATA_LABEL_MAX) return refuse('bad-request', "That isn't a column name.");
    if (!isCell(one.value)) return refuse('bad-request', CELL_SENTENCE);
    ops.push({ op: 'set', row: one.row, column: one.column, value: one.value });
  }
  return { ok: true, ops };
};

/**
 * One value held to its column: the type (as the reader types a saved cell, so it reads back the same) and the
 * `allowed` list. Blank (null or only spaces) is always allowed and kept as null; text is kept cleaned (nothing
 * invisible); any other string is kept trimmed.
 */
export const checkSavedValue = (column: Column, value: RowValue): { ok: true; value: RowValue } | { ok: false; message: string } => {
  if (value === null || (typeof value === 'string' && value.trim() === '')) return { ok: true, value: null };
  const typed = typeCell(value, column.type, DEFAULT_VALUE_CONTEXT, column.currency);
  if (typeof typed === 'symbol' || typed === null) {
    return { ok: false, message: `"${shown(String(value))}" doesn't fit the column "${shown(column.name)}", which holds ${TYPE_WORDS[column.type]}. Nothing was saved.` };
  }
  const kept: RowValue = column.type === 'text' ? String(typed) : typeof value === 'string' ? value.trim() : value;
  if (column.allowed !== undefined && !column.allowed.includes(String(kept))) {
    return { ok: false, message: `"${shown(String(kept))}" isn't one of the values the column "${shown(column.name)}" allows. Nothing was saved.` };
  }
  return { ok: true, value: kept };
};

export type SavedCounts = { added: number; changed: number; deleted: number };
export type SavedApplied = {
  ok: true;
  /** The file's next rows list. */
  rows: unknown[];
  counts: SavedCounts;
  /** Rows the user deleted, each at the place it had when it went (for Undo, which puts them back in reverse). */
  removed: { index: number; row: unknown }[];
};

export type SavedApplyInput = {
  dataset: Dataset;
  /** The file's own rows list, as read. */
  rows: readonly unknown[];
  /** For each entry of `rows`, its id when the reader kept it, else null (the user can't reach it). */
  live: readonly (string | null)[];
  ops: readonly SavedOp[];
  now: IsoDate;
  /** A fresh `s_` id; called again when one is already in the file. */
  newId: () => string;
};

/** A row's values as a plain object for the file (own keys only, `__proto__` a plain key). */
const plainValues = (values: Record<string, RowValue>): Rec => {
  const out: Rec = {};
  for (const key of Object.keys(values)) Object.defineProperty(out, key, { value: values[key], enumerable: true, writable: true, configurable: true });
  return out;
};

/** A copy of a raw row object, own keys only. */
const copyRow = (row: Rec): Rec => {
  const out: Rec = {};
  for (const key of Object.keys(row)) Object.defineProperty(out, key, { value: row[key], enumerable: true, writable: true, configurable: true });
  return out;
};

/** Applies the ops in order, all or nothing. Never changes its input. */
export const applySavedOps = (input: SavedApplyInput): SavedApplied | { ok: false; refusal: SavedRefusal } => {
  const columns = new Map(input.dataset.columns.map((column) => [column.name, column]));
  const entries: { raw: unknown; id: string | null }[] = input.rows.map((raw, n) => ({ raw, id: input.live[n] ?? null }));
  const taken = new Set<string>();
  for (const raw of input.rows) if (isRec(raw) && typeof raw.id === 'string') taken.add(raw.id);
  const addedHere = new Set<string>();
  const changed = new Set<string>();
  const removed: SavedApplied['removed'] = [];
  let deleted = 0;

  const valueFor = (name: string, value: RowValue): { ok: true; value: RowValue } | { ok: false; refusal: SavedRefusal } => {
    const column = columns.get(name);
    if (column === undefined) return refuse('invalid', `This table has no column "${shown(name)}". Nothing was saved.`);
    const checked = checkSavedValue(column, value);
    return checked.ok ? checked : refuse('invalid', checked.message);
  };
  const find = (id: string): number => entries.findIndex((entry) => entry.id === id);

  for (const op of input.ops) {
    if (op.op === 'add') {
      if (entries.length >= DATA_SAVED_ROWS_MAX) return refuse('invalid', SAVED_SENTENCES.full);
      const values = bare<RowValue>();
      for (const name of Object.keys(op.values)) {
        const checked = valueFor(name, op.values[name] ?? null);
        if (!checked.ok) return checked;
        values[name] = checked.value;
      }
      let id = input.newId();
      for (let tries = 0; taken.has(id) && tries < 20; tries += 1) id = input.newId();
      if (taken.has(id) || !DATA_SAVED_ROW_ID_PATTERN.test(id)) throw new Error('No free saved row id.');
      taken.add(id);
      addedHere.add(id);
      entries.push({ raw: { id, values: plainValues(values), updated: input.now }, id });
      continue;
    }
    const at = find(op.row);
    const entry = entries[at];
    if (entry === undefined || !isRec(entry.raw) || !isRec(entry.raw.values)) return refuse('not-found', SAVED_SENTENCES.rowGone);
    if (op.op === 'delete') {
      entries.splice(at, 1);
      if (addedHere.delete(op.row)) continue;
      changed.delete(op.row);
      removed.push({ index: at, row: entry.raw });
      deleted += 1;
      continue;
    }
    const checked = valueFor(op.column, op.value);
    if (!checked.ok) return checked;
    const next = copyRow(entry.raw);
    const values = copyRow(entry.raw.values);
    Object.defineProperty(values, op.column, { value: checked.value, enumerable: true, writable: true, configurable: true });
    next.values = values;
    next.updated = input.now;
    entries[at] = { raw: next, id: op.row };
    if (!addedHere.has(op.row)) changed.add(op.row);
  }
  // A deleted row that was changed earlier in the body goes back as it was in the file.
  const original = new Map<string, unknown>();
  input.rows.forEach((raw, n) => {
    const id = input.live[n];
    if (typeof id === 'string') original.set(id, raw);
  });
  const restored = removed.map((one) => {
    const id = isRec(one.row) && typeof one.row.id === 'string' ? one.row.id : null;
    return { index: one.index, row: id !== null && original.has(id) ? original.get(id) : one.row };
  });
  return { ok: true, rows: entries.map((entry) => entry.raw), counts: { added: addedHere.size, changed: changed.size, deleted }, removed: restored };
};

/** The saved rows file's text: its own keys kept, `rows` replaced, two-space JSON and a final newline. */
export const savedFileText = (root: Rec, rows: readonly unknown[]): string => {
  const out = copyRow(root);
  Object.defineProperty(out, 'rows', { value: rows, enumerable: true, writable: true, configurable: true });
  return `${JSON.stringify(out, null, 2)}\n`;
};

/** Columns named in a misfit report before the rest are only counted. */
export const SAVED_MISFIT_COLUMNS_MAX = 5;

/**
 * The saved values that no longer fit their column as data.json now has it (a type or an allowed list changed after
 * the user typed them): how many, and the first columns they are in. Values under a column the dataset no longer has
 * are not counted (the reader doesn't show them). Blank always fits.
 */
export const savedMisfits = (dataset: Dataset, file: SavedRowsFile): { count: number; columns: string[] } => {
  const columns: string[] = [];
  let count = 0;
  for (const row of file.rows) {
    for (const column of dataset.columns) {
      if (!Object.prototype.hasOwnProperty.call(row.values, column.name)) continue;
      const value = row.values[column.name];
      if (value === undefined || checkSavedValue(column, value).ok) continue;
      count += 1;
      if (!columns.includes(column.name) && columns.length < SAVED_MISFIT_COLUMNS_MAX) columns.push(column.name);
    }
  }
  return { count, columns };
};
