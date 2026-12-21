// Turns raw rows into a typed dataset (phase-4-data-technical.md AD-D4 steps 4 to 9), the one path the CSV reader, the
// JSON reader and the agent's rows envelope share.
//
// The first row and up to `TYPE_SAMPLE_ROWS` rows below it are held as they came; once the sample is full (or the file
// ends) the header, the decimal mark, the date order and every column's type are decided, the held rows are typed into
// the `ColumnStore`, and every later row goes straight in. Caps are checked before a row is held or stored: rows,
// cells (rows times columns) and the width of the first row. A row wider or narrower than the first is kept: extra
// fields are dropped, missing ones are blank, both counted.

import { DATA_COLUMNS_MAX, DATA_DATASET_CELLS_MAX, DATA_PREVIEW_ROWS, DATA_ROWS_MAX } from '../../limits.ts';
import { ColumnStore, type StoreValue } from '../columns.ts';
import type { ColumnType } from '../types.ts';
import { refuseCells, refuseColumns, refuseEmpty, refuseRows } from './bytes.ts';
import { decideDateOrder, decideDecimal, detectHeader, inferColumn, TYPE_SAMPLE_ROWS, type InferredColumn } from './infer.ts';
import { cleanCell, cleanName, cutPoints, uniqueNames } from './text-clean.ts';
import type { ColumnHint, DateOrder, DecimalMark, Delimiter, Encoding, RawCell, ReadColumn, ReadRefusal, ReadTable, ValueContext } from './types.ts';
import { isMissingMarker, parseDate, parseDateOrDateTime, parseMoney, parseNumber, parsePercent, parseYesNo } from './values.ts';

/** A field longer than `DATA_CELL_CHARS_MAX`: never held, read as a bad value. */
export const OVERLONG: unique symbol = Symbol('overlong');
export type Cell = RawCell | typeof OVERLONG;

/** Positions of bad values kept per column for See which. */
export const BAD_POSITIONS_MAX = 200;
/** A preview cell is cut to this many characters (code points). */
export const PREVIEW_CELL_CHARS = 200;

const BAD: unique symbol = Symbol('bad');
/** A field a short row didn't have: blank in the store and counted as a value that couldn't be read. */
const MISSING_FIELD: unique symbol = Symbol('missing-field');
type HeldCell = Cell | typeof MISSING_FIELD;

/** Where a reader's rows go: a `TableBuilder`, or the import preview's recorder (`parseSourceFile`). */
export type RowSink = { add(row: readonly Cell[]): ReadRefusal | null };
/** What the stream found out about a file, which its table carries. */
export type StreamMeta = { encoding: Encoding; encodingNote: string | null; bytes: number };

export type TableBuilderOptions = {
  name: string;
  delimiter: Delimiter | null;
  /** True: the first row is the header. False: it is data. Undefined: detected (default yes). */
  header?: boolean;
  decimal?: DecimalMark;
  dateOrder?: DateOrder;
  localeDateOrder?: 'dmy' | 'mdy';
  hints?: readonly ColumnHint[];
};

type Plan = {
  context: ValueContext;
  dateOrderShown: DateOrder | null;
  header: boolean;
  headerSure: boolean;
  columns: ReadColumn[];
  /** One per column. */
  notes: CellNote[];
  duplicateNames: string[];
};

const isBlank = (cell: Cell): boolean => cell === null || (typeof cell === 'string' && cell.trim() === '');

/**
 * What typing a column's cells needs to know and what it finds out: `inferred` says the type was read off the file's
 * own text (not given by the agent or the user), `wall` is set once a date and time came with no offset.
 */
export type CellNote = { inferred?: boolean; wall?: boolean };

/** One cell as its column's type: a store value, BAD for a value that doesn't fit, null for a blank. */
export const typeCell = (cell: Cell, type: ColumnType, context: ValueContext, currency?: string, note?: CellNote): StoreValue | typeof BAD => {
  if (cell === OVERLONG) return BAD;
  if (isBlank(cell)) return null;
  if (type === 'text') {
    if (typeof cell === 'string') return cleanCell(cell);
    return typeof cell === 'number' ? (Number.isFinite(cell) ? String(cell) : BAD) : String(cell);
  }
  if (typeof cell === 'string' && isMissingMarker(cell)) return BAD;
  switch (type) {
    case 'number':
      if (typeof cell === 'number') return Number.isFinite(cell) ? cell : BAD;
      return typeof cell === 'string' ? (parseNumber(cell, context.decimal) ?? BAD) : BAD;
    case 'money': {
      if (typeof cell === 'number') return Number.isFinite(cell) ? cell : BAD;
      if (typeof cell !== 'string') return BAD;
      const plain = parseNumber(cell, context.decimal);
      if (plain !== null) return plain;
      const money = parseMoney(cell, context.decimal);
      return money !== null && (currency === undefined || money.currency === currency) ? money.value : BAD;
    }
    case 'percent': {
      // A plain number in a percent column is already the fraction (0.12 shows as 12%); `12%` is read as 0.12.
      if (typeof cell === 'number') return Number.isFinite(cell) ? cell : BAD;
      if (typeof cell !== 'string') return BAD;
      // A column that is a percent only because most of its text says `%`: a bare `5` among `12%` can't be told
      // from 5% or 500%, so it is a bad value (blank, counted), never a silent 500%.
      if (note?.inferred === true) return parsePercent(cell, context.decimal) ?? BAD;
      return parsePercent(cell, context.decimal) ?? parseNumber(cell, context.decimal) ?? BAD;
    }
    case 'date':
      return typeof cell === 'string' ? (parseDate(cell, context.dateOrder) ?? BAD) : BAD;
    case 'datetime': {
      if (typeof cell !== 'string') return BAD;
      const instant = parseDateOrDateTime(cell, context.dateOrder);
      if (instant === null) return BAD;
      if (!instant.offset && note !== undefined) note.wall = true;
      return instant.ms;
    }
    case 'yesno':
      if (typeof cell === 'boolean') return cell;
      return typeof cell === 'string' ? (parseYesNo(cell) ?? BAD) : BAD;
  }
  return BAD;
};

const previewText = (cell: HeldCell): string => {
  if (cell === OVERLONG || cell === MISSING_FIELD || cell === null) return '';
  const text = typeof cell === 'string' ? cleanCell(cell) : String(cell);
  if (text.length <= PREVIEW_CELL_CHARS) return text;
  const cut = cutPoints(text, PREVIEW_CELL_CHARS);
  return cut === text ? text : `${cutPoints(text, PREVIEW_CELL_CHARS - 3)}...`;
};

const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

export class TableBuilder {
  private readonly options: TableBuilderOptions;
  private width = -1;
  private first: HeldCell[] | null = null;
  private held: HeldCell[][] = [];
  private plan: Plan | null = null;
  private store: ColumnStore | null = null;
  private dataRows = 0;
  private ragged = 0;
  private readonly preview: string[][] = [];

  constructor(options: TableBuilderOptions) {
    this.options = options;
  }

  /** Data rows taken so far (the header not counted once it is known to be one). */
  get rows(): number {
    return this.plan === null ? this.held.length : this.dataRows;
  }

  /**
   * Takes one row. Returns a refusal when a cap is passed; the row is not held then. The first row fixes the width,
   * which may not pass `DATA_COLUMNS_MAX`. While the sample fills (at most `TYPE_SAMPLE_ROWS` + 1 rows of at most
   * `DATA_COLUMNS_MAX` fields) no row or cell cap can be reached, so the caps are checked once rows go to the store.
   */
  add(row: readonly Cell[]): ReadRefusal | null {
    if (this.width < 0) {
      if (row.length > DATA_COLUMNS_MAX) return refuseColumns(this.options.name);
      this.width = Math.max(1, row.length);
      this.first = row.slice();
      return null;
    }
    if (this.plan === null) {
      this.held.push(this.fit(row));
      if (this.held.length >= TYPE_SAMPLE_ROWS) this.decide();
      return null;
    }
    if (this.dataRows + 1 > DATA_ROWS_MAX) return refuseRows(this.options.name);
    if ((this.dataRows + 1) * this.width > DATA_DATASET_CELLS_MAX) return refuseCells(this.options.name);
    const fitted = this.fit(row);
    this.store?.appendRow(this.typed(fitted, this.dataRows));
    this.dataRows += 1;
    if (this.preview.length < DATA_PREVIEW_ROWS) this.preview.push(fitted.map(previewText));
    return null;
  }

  /** The row at the first row's width: extra fields dropped, missing ones marked, both counted as a ragged row. */
  private fit(row: readonly Cell[]): HeldCell[] {
    if (row.length === this.width) return row.slice();
    this.ragged += 1;
    const out: HeldCell[] = row.slice(0, this.width);
    while (out.length < this.width) out.push(MISSING_FIELD);
    return out;
  }

  private typed(row: readonly HeldCell[], index: number): StoreValue[] {
    const plan = this.plan;
    if (plan === null) return [];
    const out: StoreValue[] = [];
    for (let col = 0; col < this.width; col += 1) {
      const column = plan.columns[col];
      if (column === undefined) continue;
      const cell = row[col] ?? null;
      const note = plan.notes[col];
      const value = cell === MISSING_FIELD ? BAD : typeCell(cell, column.type, plan.context, column.currency, note);
      // A date and time with no offset anywhere in the column makes it a wall-time column, whoever chose its type.
      if (note?.wall === true && column.type === 'datetime') column.noTimeZone = true;
      if (value === BAD) {
        column.bad += 1;
        if (column.badRows.length < BAD_POSITIONS_MAX) column.badRows.push(index);
        out.push(null);
      } else out.push(value);
    }
    return out;
  }

  /** Settles the header, the decimal mark, the date order and the types, then types the held rows into the store. */
  private decide(): void {
    const first = this.first ?? [];
    const options = this.options;
    const locale = options.localeDateOrder ?? 'mdy';
    const sample: HeldCell[][] = [first, ...this.held];
    const rawSample = sample.map((row) => row.map((cell) => (cell === OVERLONG || cell === MISSING_FIELD ? null : cell)));
    const decimal = options.decimal ?? decideDecimal(rawSample, options.delimiter);
    const detectedOrder = decideDateOrder(rawSample, locale);
    const dateOrder = options.dateOrder ?? detectedOrder ?? locale;
    const context: ValueContext = { decimal, dateOrder };
    const guess = detectHeader(rawSample[0] ?? [], rawSample.slice(1), context);
    const header = options.header ?? guess.header;
    const headerSure = options.header !== undefined || guess.sure;
    const rawNames = header ? first.map((cell, n) => (typeof cell === 'string' ? cleanName(cell, n) : typeof cell === 'number' || typeof cell === 'boolean' ? cleanName(String(cell), n) : `Column ${n + 1}`)) : first.map((_, n) => `Column ${n + 1}`);
    while (rawNames.length < this.width) rawNames.push(`Column ${rawNames.length + 1}`);
    const { names, renamed } = uniqueNames(rawNames);
    const dataSample = header ? rawSample.slice(1) : rawSample;
    const hints = new Map<string, ColumnHint>();
    for (const hint of options.hints ?? []) if (!hints.has(nameKey(hint.name))) hints.set(nameKey(hint.name), hint);
    const notes: CellNote[] = [];
    const columns: ReadColumn[] = names.map((name, col) => {
      const hint = hints.get(nameKey(name));
      notes.push({ inferred: hint === undefined });
      const inferred: InferredColumn = hint !== undefined ? { type: hint.type, ...(hint.currency === undefined ? {} : { currency: hint.currency }) } : inferColumn(dataSample.map((row) => row[col] ?? null), context);
      const column: ReadColumn = { name, type: inferred.type, bad: 0, badRows: [] };
      if (inferred.currency !== undefined) column.currency = inferred.currency;
      if (inferred.noTimeZone === true) column.noTimeZone = true;
      return column;
    });
    this.plan = { context, dateOrderShown: detectedOrder === null && options.dateOrder === undefined ? null : dateOrder, header, headerSure, columns, notes, duplicateNames: renamed };
    const store = new ColumnStore(columns.map((column) => ({ name: column.name, type: column.type })));
    this.store = store;
    const rows = header ? this.held : [first, ...this.held];
    this.dataRows = 0;
    for (const row of rows) {
      store.appendRow(this.typed(row, this.dataRows));
      this.dataRows += 1;
      if (this.preview.length < DATA_PREVIEW_ROWS) this.preview.push(row.map(previewText));
    }
    this.held = [];
    this.first = null;
  }

  /** Ends the table. A file with no row at all is refused. */
  finish(meta: StreamMeta): { ok: true; table: ReadTable } | { ok: false; refusal: ReadRefusal } {
    if (this.width < 0) return { ok: false, refusal: refuseEmpty(this.options.name) };
    if (this.plan === null) this.decide();
    const plan = this.plan;
    const store = this.store;
    if (plan === null || store === null) return { ok: false, refusal: refuseEmpty(this.options.name) };
    return {
      ok: true,
      table: {
        encoding: meta.encoding,
        encodingNote: meta.encodingNote,
        delimiter: this.options.delimiter,
        header: plan.header,
        headerSure: plan.headerSure,
        decimal: plan.context.decimal,
        dateOrder: plan.dateOrderShown,
        columns: plan.columns,
        store,
        rows: store.rowCount,
        raggedRows: this.ragged,
        duplicateNames: plan.duplicateNames,
        preview: this.preview,
        bytes: meta.bytes,
      },
    };
  }
}

