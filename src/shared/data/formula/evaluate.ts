// The formula evaluator (documentation/specs/phase-4-data-technical.md AD-D6, AD-D7, AD-D14): it walks a bound tree
// (bind.ts) over columnar data. Nothing is turned into code; the only things it can touch are the typed arrays of the
// frames it is given.
//
// - Row values are worked out a chunk of rows at a time (`CHUNK` rows into small typed arrays), so memory stays small
//   whatever the formula, and the budget is ticked between chunks: a 50 MB dataset never holds the event loop.
// - Each function that adds rows up keeps one accumulator per group, so a formula costs one pass over the rows per
//   such function, however many groups there are.
// - Errors are values: division by zero, a group with no values, two currencies and a missing value give n/a with a
//   reason, never 0 and never a throw.
// - `usedRows` answers which rows made a number (AD-D14): the rows of its groups that each function read, after its
//   `where`, and for a window function the groups the window reads.

import { MISSING_DAY } from '../read/values.ts';
import type { StoreColumn } from '../columns.ts';
import { type Budget } from '../query/budget.ts';
import { sortIndexes } from '../query/sort.ts';
import type { DataTable } from '../query/table.ts';
import type { AggFn, Cond, GExpr, RowArg, RowNum, RowText } from './bind.ts';

/** Rows worked out per step. */
export const CHUNK = 8192;

/** The selected rows of one dataset and how they fall into the part's ordered groups. */
export type Frame = {
  table: DataTable;
  /** Row indexes after filters. */
  sel: Int32Array;
  /** The group of each selected row (0 when the frame is not grouped). */
  gid: Int32Array;
  groups: number;
  /** Window functions run within a partition (a chart's series), groups in order inside it; null is one partition. */
  partition: Int32Array | null;
};

export type EvalEnv = {
  frames: ReadonlyMap<string, Frame>;
  /** The dataset whose frame carries the part's groups, or null when the measure is one value. */
  grouped: string | null;
  budget: Budget;
};

/** One value per group; `na[g]` is the reason group g is n/a. */
export type Values = { v: Float64Array; na: (string | null)[] | null };

export const NA_WINDOW = 'share, runningTotal, rank, first and last need the groups of a chart, a table or a sparkline.';
export const NA_DIVIDE = "Can't divide by zero.";
export const NA_CHANGE = "Can't work out a change from 0.";
export const NA_EMPTY = 'There are no values to work with here.';
export const NA_HUGE = 'This number is too large to show.';
export const NA_TOTAL_ZERO = "The total is 0, so a share can't be worked out.";
export const NA_TOTAL_UNKNOWN = "One of the groups can't be worked out, so the total isn't known.";
export const NA_FAR_BACK = "There's no group that far back.";
export const naRowDivide = (rows: number): string => `Division by zero in ${rows === 1 ? '1 row' : `${rows.toLocaleString('en-US')} rows`}.`;
export const naOtherDataset = (grouped: string, ds: string): string => `This part groups the rows of ${grouped}, so its measures can't read ${ds}.`;
export const NA_NOT_LOADED = "This dataset isn't loaded.";

const lengthOf = (env: EvalEnv): number => (env.grouped === null ? 1 : (env.frames.get(env.grouped)?.groups ?? 0));

const allNa = (n: number, reason: string): Values => ({ v: new Float64Array(n).fill(Number.NaN), na: new Array<string | null>(n).fill(reason) });

const setNa = (out: Values, g: number, reason: string): void => {
  if (out.na === null) out.na = new Array<string | null>(out.v.length).fill(null);
  if (out.na[g] == null) out.na[g] = reason;
};

const reasonAt = (values: Values, g: number): string | null => values.na?.[g] ?? null;

/** A number, or null and the reason. */
export const valueAt = (values: Values, g: number): { value: number | null; reason: string | null } => {
  const reason = reasonAt(values, g);
  const value = values.v[g];
  if (reason !== null) return { value: null, reason };
  if (value === undefined || !Number.isFinite(value)) return { value: null, reason: value === undefined ? NA_EMPTY : NA_HUGE };
  return { value: Object.is(value, -0) ? 0 : value, reason: null };
};

// ---- row values ----

/** A frame's store columns, read once each. */
class Columns {
  private readonly table: DataTable;
  private readonly cache = new Map<number, StoreColumn | null>();
  private readonly lookups = new Map<number, Map<string, number>>();
  private readonly inSets = new Map<object, Uint8Array>();
  constructor(table: DataTable) {
    this.table = table;
  }
  get(col: number): StoreColumn | null {
    let column = this.cache.get(col);
    if (column === undefined) {
      column = this.table.store.column(col);
      this.cache.set(col, column);
    }
    return column;
  }
  /** The dictionary code of `text` in a text column, or -2 when no row holds it. */
  codeOf(col: number, text: string): number {
    const column = this.get(col);
    if (column === null || column.type !== 'text') return -2;
    let lookup = this.lookups.get(col);
    if (lookup === undefined) {
      lookup = new Map();
      column.dictionary.forEach((entry, code) => {
        if (!lookup?.has(entry)) lookup?.set(entry, code);
      });
      this.lookups.set(col, lookup);
    }
    return lookup.get(text) ?? -2;
  }
  /** For a text `in` list: which dictionary codes are in it. */
  inSet(cond: object, col: number, set: ReadonlySet<string>): Uint8Array {
    let flags = this.inSets.get(cond);
    if (flags === undefined) {
      const column = this.get(col);
      const dictionary = column !== null && column.type === 'text' ? column.dictionary : [];
      flags = new Uint8Array(dictionary.length);
      for (let code = 0; code < dictionary.length; code += 1) if (set.has(dictionary[code] as string)) flags[code] = 1;
      this.inSets.set(cond, flags);
    }
    return flags;
  }
}

const gather = (column: StoreColumn | null, sel: Int32Array, start: number, len: number, out: Float64Array): void => {
  if (column === null || column.type === 'text') {
    out.fill(Number.NaN);
    return;
  }
  const values = column.values;
  if (column.type === 'date') {
    for (let i = 0; i < len; i += 1) {
      const day = values[sel[start + i] as number] as number;
      out[i] = day === MISSING_DAY ? Number.NaN : day;
    }
  } else if (column.type === 'yesno') {
    for (let i = 0; i < len; i += 1) {
      const flag = values[sel[start + i] as number] as number;
      out[i] = flag === 255 ? Number.NaN : flag;
    }
  } else {
    for (let i = 0; i < len; i += 1) out[i] = values[sel[start + i] as number] as number;
  }
};

const roundTo = (x: number, digits: number): number => {
  if (!Number.isFinite(x)) return x;
  const p = 10 ** digits;
  const r = (Math.sign(x) * Math.round(Math.abs(x) * p)) / p;
  return Object.is(r, -0) ? 0 : r;
};

/** A row calculation over rows `start` to `start + len` of the selection. `div0[i]` is set where a row divided by zero. */
const rowNum = (e: RowNum, cols: Columns, sel: Int32Array, start: number, len: number, div0: Uint8Array | null): Float64Array => {
  const out = new Float64Array(len);
  switch (e.t) {
    case 'col':
      gather(cols.get(e.col), sel, start, len, out);
      return out;
    case 'k':
      return out.fill(e.v);
    case 'neg': {
      const inner = rowNum(e.e, cols, sel, start, len, div0);
      for (let i = 0; i < len; i += 1) inner[i] = -(inner[i] as number);
      return inner;
    }
    case 'abs': {
      const inner = rowNum(e.e, cols, sel, start, len, div0);
      for (let i = 0; i < len; i += 1) inner[i] = Math.abs(inner[i] as number);
      return inner;
    }
    case 'round': {
      const inner = rowNum(e.e, cols, sel, start, len, div0);
      for (let i = 0; i < len; i += 1) inner[i] = roundTo(inner[i] as number, e.digits);
      return inner;
    }
    default: {
      const l = rowNum(e.l, cols, sel, start, len, div0);
      const r = rowNum(e.r, cols, sel, start, len, div0);
      for (let i = 0; i < len; i += 1) {
        const a = l[i] as number;
        const b = r[i] as number;
        switch (e.op) {
          case '+':
            l[i] = a + b;
            break;
          case '-':
            l[i] = a - b;
            break;
          case '*':
            l[i] = a * b;
            break;
          default:
            if (b === 0) {
              l[i] = Number.NaN;
              if (div0 !== null && !Number.isNaN(a)) div0[i] = 1;
            } else l[i] = a / b;
        }
      }
      return l;
    }
  }
};

/** Text codes of a text column (-1 missing) for the chunk. */
const rowCodes = (e: RowText & { t: 'tcol' }, cols: Columns, sel: Int32Array, start: number, len: number): Int32Array => {
  const out = new Int32Array(len).fill(-1);
  const column = cols.get(e.col);
  if (column === null || column.type !== 'text') return out;
  for (let i = 0; i < len; i += 1) out[i] = column.values[sel[start + i] as number] as number;
  return out;
};

const textAt = (e: RowText, codes: Int32Array | null, cols: Columns, i: number): string | null => {
  if (e.t === 'tk') return e.v;
  const code = codes?.[i] ?? -1;
  if (code < 0) return null;
  const column = cols.get(e.col);
  return column !== null && column.type === 'text' ? (column.dictionary[code] ?? null) : null;
};

const cmpNum = (op: string, a: number, b: number): boolean => {
  switch (op) {
    case '=':
      return a === b;
    case '!=':
      return a !== b;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    default:
      return a >= b;
  }
};

/** A condition over the chunk: 1 where it holds. A missing value makes every test false except `is blank`. */
const rowCond = (c: Cond, cols: Columns, sel: Int32Array, start: number, len: number): Uint8Array => {
  const out = new Uint8Array(len);
  switch (c.t) {
    case 'const':
      return out.fill(c.v ? 1 : 0);
    case 'and':
    case 'or': {
      const l = rowCond(c.l, cols, sel, start, len);
      const r = rowCond(c.r, cols, sel, start, len);
      for (let i = 0; i < len; i += 1) l[i] = c.t === 'and' ? (l[i] as number) & (r[i] as number) : (l[i] as number) | (r[i] as number);
      return l;
    }
    case 'not': {
      const inner = rowCond(c.e, cols, sel, start, len);
      for (let i = 0; i < len; i += 1) inner[i] = inner[i] === 1 ? 0 : 1;
      return inner;
    }
    case 'ncmp': {
      const l = rowNum(c.l, cols, sel, start, len, null);
      const r = rowNum(c.r, cols, sel, start, len, null);
      for (let i = 0; i < len; i += 1) {
        const a = l[i] as number;
        const b = r[i] as number;
        out[i] = !Number.isNaN(a) && !Number.isNaN(b) && cmpNum(c.op, a, b) ? 1 : 0;
      }
      return out;
    }
    case 'tcmp': {
      // A text column against text in quotes with = or !=: compare dictionary codes.
      if ((c.op === '=' || c.op === '!=') && c.l.t === 'tcol' && c.r.t === 'tk') {
        const codes = rowCodes(c.l, cols, sel, start, len);
        const want = cols.codeOf(c.l.col, c.r.v);
        for (let i = 0; i < len; i += 1) {
          const code = codes[i] as number;
          out[i] = code < 0 ? 0 : (code === want) === (c.op === '=') ? 1 : 0;
        }
        return out;
      }
      const lc = c.l.t === 'tcol' ? rowCodes(c.l, cols, sel, start, len) : null;
      const rc = c.r.t === 'tcol' ? rowCodes(c.r, cols, sel, start, len) : null;
      for (let i = 0; i < len; i += 1) {
        const a = textAt(c.l, lc, cols, i);
        const b = textAt(c.r, rc, cols, i);
        if (a === null || b === null) continue;
        out[i] = (c.op === '=' ? a === b : c.op === '!=' ? a !== b : c.op === '<' ? a < b : c.op === '<=' ? a <= b : c.op === '>' ? a > b : a >= b) ? 1 : 0;
      }
      return out;
    }
    case 'nin': {
      const values = rowNum(c.e, cols, sel, start, len, null);
      for (let i = 0; i < len; i += 1) {
        const value = values[i] as number;
        out[i] = !Number.isNaN(value) && c.set.has(value) ? 1 : 0;
      }
      return out;
    }
    case 'tin': {
      if (c.e.t === 'tk') return out.fill(c.set.has(c.e.v) ? 1 : 0);
      const codes = rowCodes(c.e, cols, sel, start, len);
      const flags = cols.inSet(c, c.e.col, c.set);
      for (let i = 0; i < len; i += 1) {
        const code = codes[i] as number;
        out[i] = code >= 0 && flags[code] === 1 ? 1 : 0;
      }
      return out;
    }
    default: {
      // blank
      const e = c.e;
      if (e.t === 'tk') return out.fill(c.not ? 1 : 0);
      if (e.t === 'tcol') {
        const codes = rowCodes(e, cols, sel, start, len);
        for (let i = 0; i < len; i += 1) out[i] = ((codes[i] as number) < 0) !== c.not ? 1 : 0;
        return out;
      }
      const values = rowNum(e, cols, sel, start, len, null);
      for (let i = 0; i < len; i += 1) out[i] = Number.isNaN(values[i] as number) !== c.not ? 1 : 0;
      return out;
    }
  }
};

/** Which selected rows of `table` a condition keeps (1 where it holds). */
export const conditionMask = async (table: DataTable, cond: Cond, sel: Int32Array, budget: Budget): Promise<Uint8Array> => {
  const cols = new Columns(table);
  const out = new Uint8Array(sel.length);
  for (let start = 0; start < sel.length; start += CHUNK) {
    await budget.tick();
    const len = Math.min(CHUNK, sel.length - start);
    out.set(rowCond(cond, cols, sel, start, len), start);
  }
  return out;
};

// ---- aggregates ----

/** Distinct values per group, from (group, value) pairs: sorted by group then value, then counted. */
const countDistinctPairs = async (group: Int32Array, value: Float64Array, count: number, groups: number, budget: Budget): Promise<Float64Array> => {
  const out = new Float64Array(groups);
  const order = new Int32Array(count);
  for (let i = 0; i < count; i += 1) order[i] = i;
  await sortIndexes(order, (a, b) => (group[a] as number) - (group[b] as number) || (value[a] as number) - (value[b] as number), budget);
  for (let i = 0; i < count; i += 1) {
    if ((i & 4095) === 0) await budget.tick();
    const at = order[i] as number;
    const prev = i === 0 ? -1 : (order[i - 1] as number);
    if (prev < 0 || group[prev] !== group[at] || value[prev] !== value[at]) out[group[at] as number] = (out[group[at] as number] as number) + 1;
  }
  return out;
};

/** A compensated sum's total: the running sum plus what rounding took from it, unless the sum is not finite. */
const compensated = (sum: number, lost: number): number => (Number.isFinite(sum) ? sum + lost : sum);

const aggregate = async (fn: AggFn, arg: RowArg | null, where: Cond | null, frame: Frame, groups: number, budget: Budget): Promise<Values> => {
  const cols = new Columns(frame.table);
  const sel = frame.sel;
  const gid = frame.gid;
  const n = sel.length;
  const count = new Float64Array(groups);
  const acc = new Float64Array(groups);
  // Neumaier's compensated sum: what each addition loses to rounding is kept here and added back at the end, so a
  // sum of many decimals (100,000 amounts in cents) comes out at the nearest double to the true sum, not 1e-7 off.
  const lost: Float64Array | null = fn === 'sum' || fn === 'avg' ? new Float64Array(groups) : null;
  if (fn === 'min') acc.fill(Infinity);
  if (fn === 'max') acc.fill(-Infinity);
  // countDistinct keeps (group, value) pairs and counts them sorted, so a large distinct count never grows one big Set
  // (whose rehash would hold the event loop) and the work yields like every other pass.
  const pairGroup: Int32Array | null = fn === 'countDistinct' ? new Int32Array(n) : null;
  const pairValue: Float64Array | null = fn === 'countDistinct' ? new Float64Array(n) : null;
  let pairs = 0;
  const lists: number[][] | null = fn === 'median' ? Array.from({ length: groups }, () => []) : null;
  let div0Groups: Float64Array | null = null;
  for (let start = 0; start < n; start += CHUNK) {
    await budget.tick();
    const len = Math.min(CHUNK, n - start);
    const mask = where === null ? null : rowCond(where, cols, sel, start, len);
    const div0 = arg?.kind === 'num' ? new Uint8Array(len) : null;
    const nums = arg?.kind === 'num' ? rowNum(arg.e, cols, sel, start, len, div0) : null;
    const codes = arg?.kind === 'text' && arg.e.t === 'tcol' ? rowCodes(arg.e, cols, sel, start, len) : null;
    for (let i = 0; i < len; i += 1) {
      if (mask !== null && mask[i] === 0) continue;
      const g = gid[start + i] as number;
      if (g < 0 || g >= groups) continue;
      if (div0 !== null && div0[i] === 1) {
        div0Groups ??= new Float64Array(groups);
        div0Groups[g] = (div0Groups[g] as number) + 1;
        continue;
      }
      let x: number;
      if (nums !== null) {
        x = nums[i] as number;
        if (Number.isNaN(x)) continue;
      } else if (codes !== null) {
        x = codes[i] as number;
        if (x < 0) continue;
      } else if (arg !== null) {
        // Text in quotes can't be an argument (the binder refuses it); counted as present.
        x = 0;
      } else x = 0;
      count[g] = (count[g] as number) + 1;
      switch (fn) {
        case 'sum':
        case 'avg': {
          const before = acc[g] as number;
          const after = before + x;
          // Infinite sums have nothing to compensate (and the difference would be NaN).
          if (lost !== null && Number.isFinite(after)) lost[g] = (lost[g] as number) + (Math.abs(before) >= Math.abs(x) ? before - after + x : x - after + before);
          acc[g] = after;
          break;
        }
        case 'min':
          if (x < (acc[g] as number)) acc[g] = x;
          break;
        case 'max':
          if (x > (acc[g] as number)) acc[g] = x;
          break;
        case 'countDistinct':
          if (pairGroup !== null && pairValue !== null) {
            pairGroup[pairs] = g;
            pairValue[pairs] = x;
            pairs += 1;
          }
          break;
        case 'median':
          lists?.[g]?.push(x);
          break;
        default:
          break;
      }
    }
  }
  const distinct = pairGroup !== null && pairValue !== null ? await countDistinctPairs(pairGroup, pairValue, pairs, groups, budget) : null;
  const out: Values = { v: new Float64Array(groups), na: null };
  // Ticks by work done: a median sorts its group's values, so a few big groups tick as often as many small ones.
  let work = 0;
  for (let g = 0; g < groups; g += 1) {
    work += 1 + (lists?.[g]?.length ?? 0);
    if (work >= CHUNK) {
      work = 0;
      await budget.tick();
    }
    const bad = div0Groups?.[g] ?? 0;
    if (bad > 0) {
      setNa(out, g, naRowDivide(bad));
      continue;
    }
    const c = count[g] as number;
    switch (fn) {
      case 'count':
        out.v[g] = c;
        break;
      case 'countDistinct':
        out.v[g] = distinct?.[g] ?? 0;
        break;
      case 'sum':
        if (c === 0) setNa(out, g, NA_EMPTY);
        else out.v[g] = compensated(acc[g] as number, lost?.[g] ?? 0);
        break;
      case 'avg':
        if (c === 0) setNa(out, g, NA_EMPTY);
        else out.v[g] = compensated(acc[g] as number, lost?.[g] ?? 0) / c;
        break;
      case 'min':
      case 'max':
        if (c === 0) setNa(out, g, NA_EMPTY);
        else out.v[g] = acc[g] as number;
        break;
      default: {
        const list = lists?.[g] ?? [];
        if (list.length === 0) {
          setNa(out, g, NA_EMPTY);
          break;
        }
        const sorted = Float64Array.from(list).sort();
        const mid = sorted.length >> 1;
        out.v[g] = sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
      }
    }
  }
  return out;
};

// ---- group level ----

/** Groups of each partition, in group order. */
const partitions = (frame: Frame): number[][] => {
  if (frame.partition === null) return [Array.from({ length: frame.groups }, (_, g) => g)];
  const out = new Map<number, number[]>();
  for (let g = 0; g < frame.groups; g += 1) {
    const p = frame.partition[g] as number;
    let list = out.get(p);
    if (list === undefined) {
      list = [];
      out.set(p, list);
    }
    list.push(g);
  }
  return [...out.values()];
};

const windowed = async (fn: string, offset: number, inner: Values, frame: Frame, budget: Budget): Promise<Values> => {
  const n = inner.v.length;
  const out: Values = { v: new Float64Array(n), na: null };
  if (fn === 'share') {
    let total = 0;
    for (let g = 0; g < n; g += 1) {
      const { value } = valueAt(inner, g);
      if (value === null) return allNa(n, NA_TOTAL_UNKNOWN);
      total += value;
    }
    for (let g = 0; g < n; g += 1) {
      if (total === 0) setNa(out, g, NA_TOTAL_ZERO);
      else out.v[g] = (inner.v[g] as number) / total;
    }
    return out;
  }
  for (const list of partitions(frame)) {
    await budget.tick();
    if (fn === 'runningTotal') {
      let sum = 0;
      let stop: string | null = null;
      for (const g of list) {
        const { value, reason } = valueAt(inner, g);
        stop ??= reason;
        if (stop !== null) setNa(out, g, stop);
        else {
          sum += value as number;
          out.v[g] = sum;
        }
      }
    } else if (fn === 'rank') {
      const ok = list.filter((g) => valueAt(inner, g).value !== null);
      for (const g of list) {
        const reason = valueAt(inner, g).reason;
        if (reason !== null) setNa(out, g, reason);
      }
      const order = Int32Array.from(ok);
      await sortIndexes(order, (a, b) => (inner.v[b] as number) - (inner.v[a] as number), budget);
      let rank = 0;
      for (let i = 0; i < order.length; i += 1) {
        const g = order[i] as number;
        if (i === 0 || inner.v[g] !== inner.v[order[i - 1] as number]) rank = i + 1;
        out.v[g] = rank;
      }
    } else {
      const target = fn === 'first' ? list[offset] : list[list.length - 1 - offset];
      for (const g of list) {
        if (target === undefined) {
          setNa(out, g, NA_FAR_BACK);
          continue;
        }
        const { value, reason } = valueAt(inner, target);
        if (value === null) setNa(out, g, reason ?? NA_EMPTY);
        else out.v[g] = value;
      }
    }
  }
  return out;
};

const combine = (l: Values, r: Values, f: (a: number, b: number) => number | string): Values => {
  const n = l.v.length;
  const out: Values = { v: new Float64Array(n), na: null };
  for (let g = 0; g < n; g += 1) {
    const reason = reasonAt(l, g) ?? reasonAt(r, g);
    if (reason !== null) {
      setNa(out, g, reason);
      continue;
    }
    const value = f(l.v[g] as number, r.v[g] as number);
    if (typeof value === 'string') setNa(out, g, value);
    else if (!Number.isFinite(value)) setNa(out, g, NA_HUGE);
    else out.v[g] = value;
  }
  return out;
};

const map = (inner: Values, f: (a: number) => number): Values => {
  const out: Values = { v: new Float64Array(inner.v.length), na: inner.na === null ? null : [...inner.na] };
  for (let g = 0; g < inner.v.length; g += 1) out.v[g] = f(inner.v[g] as number);
  return out;
};

/** What each shared formula tree gave in an environment: a formula used many times is worked out once. */
const worked = new WeakMap<EvalEnv, Map<GExpr, Promise<Values>>>();

/** Works out a bound measure: one value per group of the grouped frame, or one value. */
export const evaluate = async (e: GExpr, env: EvalEnv): Promise<Values> => {
  // Every part checks the budget, so a measure over no rows is held to it too.
  await env.budget.tick();
  const n = lengthOf(env);
  switch (e.t) {
    case 'k':
      return { v: new Float64Array(n).fill(e.v), na: null };
    case 'na':
      return allNa(n, e.reason);
    case 'f': {
      let memo = worked.get(env);
      if (memo === undefined) {
        memo = new Map();
        worked.set(env, memo);
      }
      let values = memo.get(e.e);
      if (values === undefined) {
        values = evaluate(e.e, env);
        memo.set(e.e, values);
      }
      return values;
    }
    case 'agg': {
      if (env.grouped !== null && e.ds !== env.grouped) {
        const grouped = env.frames.get(env.grouped)?.table.title ?? env.grouped;
        const other = env.frames.get(e.ds)?.table.title ?? e.ds;
        return allNa(n, naOtherDataset(grouped, other));
      }
      const frame = env.frames.get(e.ds);
      if (frame === undefined) return allNa(n, NA_NOT_LOADED);
      const one = env.grouped === null && frame.groups !== 1 ? { ...frame, gid: new Int32Array(frame.sel.length), groups: 1 } : frame;
      return aggregate(e.fn, e.arg, e.where, one, n, env.budget);
    }
    case 'neg':
      return map(await evaluate(e.e, env), (a) => -a);
    case 'abs':
      return map(await evaluate(e.e, env), (a) => Math.abs(a));
    case 'round':
      return map(await evaluate(e.e, env), (a) => roundTo(a, e.digits));
    case 'bin': {
      const l = await evaluate(e.l, env);
      const r = await evaluate(e.r, env);
      return combine(l, r, (a, b) => (e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : b === 0 ? NA_DIVIDE : a / b));
    }
    case 'ratio': {
      const a = await evaluate(e.a, env);
      const b = await evaluate(e.b, env);
      return combine(a, b, (x, y) => (y === 0 ? NA_DIVIDE : x / y));
    }
    case 'pct': {
      const a = await evaluate(e.a, env);
      const b = await evaluate(e.b, env);
      return combine(a, b, (x, y) => (y === 0 ? NA_CHANGE : (x - y) / y));
    }
    default: {
      // win
      if (env.grouped === null) return allNa(n, NA_WINDOW);
      const frame = env.frames.get(env.grouped);
      if (frame === undefined) return allNa(n, NA_NOT_LOADED);
      const inner = await evaluate(e.e, env);
      return windowed(e.fn, e.offset, inner, frame, env.budget);
    }
  }
};

// ---- which rows made a number ----

/** For each dataset, which of its selected rows (positions in `sel`) the measure read for the groups in `groups`. */
export const usedRows = async (e: GExpr, env: EvalEnv, groups: Uint8Array): Promise<Map<string, Uint8Array>> => {
  const out = new Map<string, Uint8Array>();
  const mark = (ds: string, frame: Frame): Uint8Array => {
    let flags = out.get(ds);
    if (flags === undefined) {
      flags = new Uint8Array(frame.sel.length);
      out.set(ds, flags);
    }
    return flags;
  };
  // A shared formula tree is walked once for each set of groups asked of it.
  const walked = new Map<GExpr, Set<Uint8Array>>();
  const walk = async (node: GExpr, want: Uint8Array): Promise<void> => {
    switch (node.t) {
      case 'k':
      case 'na':
        return;
      case 'f': {
        let asked = walked.get(node.e);
        if (asked === undefined) {
          asked = new Set();
          walked.set(node.e, asked);
        }
        if (asked.has(want)) return;
        asked.add(want);
        await env.budget.tick();
        return walk(node.e, want);
      }
      case 'neg':
      case 'abs':
      case 'round':
        return walk(node.e, want);
      case 'bin':
        await walk(node.l, want);
        return walk(node.r, want);
      case 'ratio':
      case 'pct':
        await walk(node.a, want);
        return walk(node.b, want);
      case 'agg': {
        if (env.grouped !== null && node.ds !== env.grouped) return;
        const frame = env.frames.get(node.ds);
        if (frame === undefined) return;
        const flags = mark(node.ds, frame);
        const cols = new Columns(frame.table);
        const grouped = env.grouped !== null;
        for (let start = 0; start < frame.sel.length; start += CHUNK) {
          await env.budget.tick();
          const len = Math.min(CHUNK, frame.sel.length - start);
          const mask = node.where === null ? null : rowCond(node.where, cols, frame.sel, start, len);
          for (let i = 0; i < len; i += 1) {
            if (mask !== null && mask[i] === 0) continue;
            const g = grouped ? (frame.gid[start + i] as number) : 0;
            if (want[g] === 1) flags[start + i] = 1;
          }
        }
        return;
      }
      default: {
        if (env.grouped === null) return;
        const frame = env.frames.get(env.grouped);
        if (frame === undefined) return;
        const next = new Uint8Array(frame.groups);
        if (node.fn === 'share') next.fill(1);
        else {
          for (const list of partitions(frame)) {
            const asked = list.some((g) => want[g] === 1);
            if (!asked) continue;
            if (node.fn === 'rank') for (const g of list) next[g] = 1;
            else if (node.fn === 'runningTotal') {
              let last = -1;
              list.forEach((g, i) => {
                if (want[g] === 1) last = i;
              });
              for (let i = 0; i <= last; i += 1) next[list[i] as number] = 1;
            } else {
              const target = node.fn === 'first' ? list[node.offset] : list[list.length - 1 - node.offset];
              if (target !== undefined) next[target] = 1;
            }
          }
        }
        return walk(node.e, next);
      }
    }
  };
  await walk(e, groups);
  return out;
};
