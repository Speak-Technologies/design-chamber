// Grouping rows by one or more columns, with date buckets (documentation/specs/phase-4-data-technical.md AD-D7
// "Dates"): dates bucket on civil days, so they never shift; date and time values are first put on the civil day they
// fall on in the computer's zone, so a daylight saving day is one bucket; weeks start on Monday (ISO). Groups come out
// in key order (numbers and dates ascending, text alphabetical, blank last), which is the x order charts draw and
// first, last and runningTotal follow. Pure and deterministic; every loop ticks the budget.

import { civilFromDays, daysFromCivil, MISSING_DAY } from '../read/values.ts';
import { dayOfInstant } from '../formula/zone.ts';
import type { Bucket } from '../types.ts';
import { type Budget, TICK_MASK } from './budget.ts';
import { compareCodeUnits, sortIndexes } from './sort.ts';
import type { DataTable } from './table.ts';

export type KeySpec = { col: number; bucket?: Bucket };
/** A group's key value: text, a number (a day number for a date or a bucket, ms for a date and time), yes/no. */
export type GroupKey = string | number | boolean | null;

export type Grouping = {
  /** The group of each selected row. */
  gid: Int32Array;
  count: number;
  /** Each group's key values, one per spec. */
  keys: GroupKey[][];
  /** Rows in each group. */
  sizes: Int32Array;
};

/** Text sorted with the locale's collator up to this many distinct values; past it, by code units (fast, the same everywhere). */
export const COLLATE_MAX = 5_000;
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' });
const compareText = (a: string, b: string): number => collator.compare(a, b) || compareCodeUnits(a, b);

/** The first day of the bucket `day` falls in. Weeks start on Monday (1970-01-01 was a Thursday). */
export const bucketStart = (day: number, bucket: Bucket): number => {
  switch (bucket) {
    case 'day':
      return day;
    case 'week':
      return day - ((((day + 3) % 7) + 7) % 7);
    case 'month': {
      const { year, month } = civilFromDays(day);
      return daysFromCivil(year, month, 1);
    }
    case 'quarter': {
      const { year, month } = civilFromDays(day);
      return daysFromCivil(year, month - ((month - 1) % 3), 1);
    }
    default: {
      const { year } = civilFromDays(day);
      return daysFromCivil(year, 1, 1);
    }
  }
};

/** Reads one key column for the selected rows as codes into a list of distinct values (null last when present). */
const keyCodes = async (table: DataTable, sel: Int32Array, spec: KeySpec, timeZone: string, budget: Budget): Promise<{ codes: Int32Array; distinct: GroupKey[] }> => {
  const column = table.store.column(spec.col);
  const n = sel.length;
  const codes = new Int32Array(n);
  const distinct: GroupKey[] = [];
  let nullCode = -1;
  const nullOf = (): number => {
    if (nullCode < 0) {
      nullCode = distinct.length;
      distinct.push(null);
    }
    return nullCode;
  };
  if (column === null) {
    for (let i = 0; i < n; i += 1) codes[i] = nullOf();
    return { codes, distinct };
  }
  if (column.type === 'text') {
    const remap = new Int32Array(column.dictionary.length).fill(-1);
    for (let i = 0; i < n; i += 1) {
      if ((i & TICK_MASK) === 0) await budget.tick();
      const code = column.values[sel[i] as number] as number;
      if (code < 0) {
        codes[i] = nullOf();
        continue;
      }
      let mapped = remap[code] as number;
      if (mapped < 0) {
        mapped = distinct.length;
        distinct.push(column.dictionary[code] ?? '');
        remap[code] = mapped;
      }
      codes[i] = mapped;
    }
    return { codes, distinct };
  }
  // Wall times (a column with no time zone) are kept as UTC and fall on the day they say, on every computer.
  const zone = table.columns[spec.col]?.noTimeZone === true ? 'UTC' : timeZone;
  const seen = new Map<number, number>();
  for (let i = 0; i < n; i += 1) {
    if ((i & TICK_MASK) === 0) await budget.tick();
    const row = sel[i] as number;
    let key: number;
    if (column.type === 'date') {
      const day = column.values[row] as number;
      if (day === MISSING_DAY) {
        codes[i] = nullOf();
        continue;
      }
      key = spec.bucket === undefined ? day : bucketStart(day, spec.bucket);
    } else if (column.type === 'yesno') {
      const flag = column.values[row] as number;
      if (flag === 255) {
        codes[i] = nullOf();
        continue;
      }
      key = flag;
    } else {
      const value = column.values[row] as number;
      if (Number.isNaN(value)) {
        codes[i] = nullOf();
        continue;
      }
      key = column.type === 'datetime' && spec.bucket !== undefined ? bucketStart(dayOfInstant(value, zone), spec.bucket) : value;
    }
    let code = seen.get(key);
    if (code === undefined) {
      code = distinct.length;
      distinct.push(column.type === 'yesno' ? key === 1 : key);
      seen.set(key, code);
    }
    codes[i] = code;
  }
  return { codes, distinct };
};

/** The rank of each distinct value in key order. */
const rankDistinct = async (distinct: GroupKey[], budget: Budget): Promise<Int32Array> => {
  const order = new Int32Array(distinct.length);
  for (let i = 0; i < order.length; i += 1) order[i] = i;
  let texts = 0;
  for (const value of distinct) if (typeof value === 'string') texts += 1;
  const textCompare = texts <= COLLATE_MAX ? compareText : compareCodeUnits;
  await sortIndexes(
    order,
    (a, b) => {
      const x = distinct[a] ?? null;
      const y = distinct[b] ?? null;
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      if (typeof x === 'string' && typeof y === 'string') return textCompare(x, y);
      const nx = typeof x === 'boolean' ? (x ? 1 : 0) : typeof x === 'number' ? x : 0;
      const ny = typeof y === 'boolean' ? (y ? 1 : 0) : typeof y === 'number' ? y : 0;
      return nx - ny;
    },
    budget,
  );
  const rank = new Int32Array(distinct.length);
  for (let i = 0; i < order.length; i += 1) rank[order[i] as number] = i;
  return rank;
};

/** Groups the selected rows by the key specs. No spec: one group holding every selected row (even none). */
export const groupRows = async (table: DataTable, sel: Int32Array, specs: readonly KeySpec[], timeZone: string, budget: Budget): Promise<Grouping> => {
  const n = sel.length;
  if (specs.length === 0) {
    return { gid: new Int32Array(n), count: 1, keys: [[]], sizes: Int32Array.of(n) };
  }
  const columns: { codes: Int32Array; distinct: GroupKey[]; rank: Int32Array }[] = [];
  for (const spec of specs) {
    const read = await keyCodes(table, sel, spec, timeZone, budget);
    columns.push({ ...read, rank: await rankDistinct(read.distinct, budget) });
  }
  const gid = new Int32Array(n);
  if (columns.length === 1) {
    const only = columns[0] as (typeof columns)[number];
    const count = only.distinct.length;
    const keys: GroupKey[][] = new Array<GroupKey[]>(count);
    for (let code = 0; code < count; code += 1) keys[only.rank[code] as number] = [only.distinct[code] ?? null];
    const sizes = new Int32Array(count);
    for (let i = 0; i < n; i += 1) {
      if ((i & TICK_MASK) === 0) await budget.tick();
      const g = only.rank[only.codes[i] as number] as number;
      gid[i] = g;
      sizes[g] = (sizes[g] as number) + 1;
    }
    return { gid, count, keys, sizes };
  }
  // Several keys: each row's rank tuple as one number (or fixed-width text when the product is too large), whose
  // order is the tuples' order.
  let product = 1;
  for (const column of columns) product *= Math.max(1, column.distinct.length);
  const numeric = product <= Number.MAX_SAFE_INTEGER;
  const widths = columns.map((column) => String(Math.max(1, column.distinct.length)).length);
  const combined: (number | string)[] = new Array<number | string>(n);
  const provisional = new Map<number | string, number>();
  const firstRow: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if ((i & TICK_MASK) === 0) await budget.tick();
    let key: number | string = numeric ? 0 : '';
    for (let c = 0; c < columns.length; c += 1) {
      const column = columns[c] as (typeof columns)[number];
      const rank = column.rank[column.codes[i] as number] as number;
      if (numeric) key = (key as number) * Math.max(1, column.distinct.length) + rank;
      else key = `${key as string}${String(rank).padStart(widths[c] as number, '0')}`;
    }
    combined[i] = key;
    if (!provisional.has(key)) {
      provisional.set(key, provisional.size);
      firstRow.push(i);
    }
  }
  const count = provisional.size;
  const order = new Int32Array(count);
  for (let g = 0; g < count; g += 1) order[g] = g;
  const groupKey = [...provisional.keys()];
  await sortIndexes(
    order,
    (a, b) => {
      const x = groupKey[a] as number | string;
      const y = groupKey[b] as number | string;
      return typeof x === 'number' && typeof y === 'number' ? x - y : compareCodeUnits(String(x), String(y));
    },
    budget,
  );
  const finalOf = new Int32Array(count);
  for (let g = 0; g < count; g += 1) finalOf[order[g] as number] = g;
  const keys: GroupKey[][] = new Array<GroupKey[]>(count);
  for (let p = 0; p < count; p += 1) {
    const row = firstRow[p] as number;
    keys[finalOf[p] as number] = columns.map((column) => column.distinct[column.codes[row] as number] ?? null);
  }
  const sizes = new Int32Array(count);
  for (let i = 0; i < n; i += 1) {
    if ((i & TICK_MASK) === 0) await budget.tick();
    const g = finalOf[provisional.get(combined[i] as number | string) as number] as number;
    gid[i] = g;
    sizes[g] = (sizes[g] as number) + 1;
  }
  return { gid, count, keys, sizes };
};
