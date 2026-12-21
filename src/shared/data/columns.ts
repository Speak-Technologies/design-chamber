// The columnar store a read dataset lives in (phase-4-data-technical.md AD-D4 step 7). Numbers, money and percents in
// `Float64Array` (NaN is missing), dates as civil day numbers in `Int32Array` (never shifted by a zone; `MISSING_DAY`
// is missing), dates and times as epoch milliseconds in `Float64Array`, yes/no in `Uint8Array` (255 is missing), text
// as indexes into one dictionary per column (-1 is missing). Pure: the guest preview uses it too.
//
// Rows go in one at a time; the arrays grow by doubling but never past `maxRows`, so a reader that checks its caps
// before it appends never makes the store allocate more than the cap allows.

import { DATA_ROWS_MAX } from '../limits.ts';
import { MISSING_DAY } from './read/values.ts';
import type { ColumnType } from './types.ts';

/** One typed value as the store hands it out: a number (a day number for a date), yes/no, text, or null when missing. */
export type StoreValue = number | boolean | string | null;

export type StoreColumn =
  | { type: 'number' | 'money' | 'percent' | 'datetime'; values: Float64Array }
  | { type: 'date'; values: Int32Array }
  | { type: 'yesno'; values: Uint8Array }
  | { type: 'text'; values: Int32Array; dictionary: readonly string[] };

const YESNO_MISSING = 255;
const FIRST_CAPACITY = 1024;

type Buffer =
  | { type: 'number' | 'money' | 'percent' | 'datetime'; values: Float64Array }
  | { type: 'date'; values: Int32Array }
  | { type: 'yesno'; values: Uint8Array }
  | { type: 'text'; values: Int32Array; dictionary: string[]; index: Map<string, number> };

const makeBuffer = (type: ColumnType, capacity: number): Buffer => {
  switch (type) {
    case 'date':
      return { type, values: new Int32Array(capacity) };
    case 'yesno':
      return { type, values: new Uint8Array(capacity) };
    case 'text':
      return { type, values: new Int32Array(capacity), dictionary: [], index: new Map() };
    default:
      return { type, values: new Float64Array(capacity) };
  }
};

const grown = <T extends Float64Array | Int32Array | Uint8Array>(values: T, capacity: number, make: (n: number) => T): T => {
  const next = make(capacity);
  next.set(values);
  return next;
};

export class ColumnStore {
  readonly names: readonly string[];
  readonly types: readonly ColumnType[];
  readonly maxRows: number;
  private buffers: Buffer[];
  private capacity: number;
  private count = 0;

  constructor(columns: readonly { name: string; type: ColumnType }[], maxRows: number = DATA_ROWS_MAX) {
    this.names = Object.freeze(columns.map((column) => column.name));
    this.types = Object.freeze(columns.map((column) => column.type));
    this.maxRows = Math.max(0, Math.min(maxRows, DATA_ROWS_MAX));
    this.capacity = Math.min(FIRST_CAPACITY, this.maxRows);
    this.buffers = columns.map((column) => makeBuffer(column.type, this.capacity));
  }

  get rowCount(): number {
    return this.count;
  }

  get columnCount(): number {
    return this.names.length;
  }

  private grow(): void {
    if (this.capacity >= this.maxRows) throw new RangeError('The column store is full.');
    const capacity = Math.min(this.maxRows, Math.max(FIRST_CAPACITY, this.capacity * 2));
    for (const buffer of this.buffers) {
      if (buffer.type === 'date' || buffer.type === 'text') buffer.values = grown(buffer.values, capacity, (n) => new Int32Array(n));
      else if (buffer.type === 'yesno') buffer.values = grown(buffer.values, capacity, (n) => new Uint8Array(n));
      else buffer.values = grown(buffer.values, capacity, (n) => new Float64Array(n));
    }
    this.capacity = capacity;
  }

  /**
   * Appends one row of typed values, one per column (a short row is padded with missing). A value of the wrong kind for
   * its column is stored as missing: the reader has already typed and counted it.
   */
  appendRow(values: readonly StoreValue[]): void {
    if (this.count >= this.capacity) this.grow();
    const at = this.count;
    for (let col = 0; col < this.buffers.length; col += 1) {
      const buffer = this.buffers[col];
      if (buffer === undefined) continue;
      const value = values[col] ?? null;
      switch (buffer.type) {
        case 'date':
          buffer.values[at] = typeof value === 'number' && Number.isInteger(value) && value > MISSING_DAY && value <= 2147483647 ? value : MISSING_DAY;
          break;
        case 'yesno':
          buffer.values[at] = typeof value === 'boolean' ? (value ? 1 : 0) : YESNO_MISSING;
          break;
        case 'text': {
          if (typeof value !== 'string') {
            buffer.values[at] = -1;
            break;
          }
          let index = buffer.index.get(value);
          if (index === undefined) {
            index = buffer.dictionary.length;
            buffer.dictionary.push(value);
            buffer.index.set(value, index);
          }
          buffer.values[at] = index;
          break;
        }
        default:
          buffer.values[at] = typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
      }
    }
    this.count += 1;
  }

  /** The value at `row`, `col`, or null when it is missing or out of range. */
  value(row: number, col: number): StoreValue {
    const buffer = this.buffers[col];
    if (buffer === undefined || !Number.isInteger(row) || row < 0 || row >= this.count) return null;
    switch (buffer.type) {
      case 'date': {
        const day = buffer.values[row] ?? MISSING_DAY;
        return day === MISSING_DAY ? null : day;
      }
      case 'yesno': {
        const flag = buffer.values[row] ?? YESNO_MISSING;
        return flag === YESNO_MISSING ? null : flag === 1;
      }
      case 'text': {
        const index = buffer.values[row] ?? -1;
        return index < 0 ? null : (buffer.dictionary[index] ?? null);
      }
      default: {
        const number = buffer.values[row] ?? Number.NaN;
        return Number.isNaN(number) ? null : number;
      }
    }
  }

  /** One row as values, in column order. */
  row(row: number): StoreValue[] {
    return this.names.map((_, col) => this.value(row, col));
  }

  /** A column's values, trimmed to the rows held (views over the store's arrays: read them, never write). */
  column(col: number): StoreColumn | null {
    const buffer = this.buffers[col];
    if (buffer === undefined) return null;
    if (buffer.type === 'text') return { type: 'text', values: buffer.values.subarray(0, this.count), dictionary: buffer.dictionary };
    if (buffer.type === 'date') return { type: 'date', values: buffer.values.subarray(0, this.count) };
    if (buffer.type === 'yesno') return { type: 'yesno', values: buffer.values.subarray(0, this.count) };
    return { type: buffer.type, values: buffer.values.subarray(0, this.count) };
  }

  /** The column's index by name, or -1. */
  indexOf(name: string): number {
    return this.names.indexOf(name);
  }
}
