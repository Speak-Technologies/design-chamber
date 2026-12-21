// The formula binder and type checker (documentation/specs/phase-4-data-technical.md AD-D6). It turns a parsed tree
// into a bound tree the evaluator runs: every name resolved to a dataset's column index or a named formula (looked
// up in `Map`s, never on an object, so `constructor`, `__proto__` or `process` are just names nobody has), every
// value typed, every unit (money and its currency, percent, date) worked out, and every mistake a plain sentence.
//
// Two levels:
// - row values, inside a function that adds rows up (`sum(price * qty where region = "EU")`) and in a condition;
// - group values: what those functions give for a group of rows, then arithmetic, ratios and the window functions
//   over the part's ordered groups.
// A column named outside a function at group level is a mistake ("wrap it in sum, avg, ..."), except as the value
// of share, runningTotal, rank, first and last, where a bare column means its sum.
//
// A named formula is bound where it is used (its unqualified columns read the part's dataset), at most once per
// (formula, dataset), and a formula that reaches itself is refused with its path: "a → b → a". The bound tree of a
// formula is shared by every place that uses it, so formulas that use each other stay small in memory; what they
// stand for written out is counted as they are bound and refused past `DATA_FORMULA_EXPANDED_MAX`, before anything
// is built (`f1 = f0 + f0`, `f2 = f1 + f1`, ... doubles at every step).

import { DATA_DATASETS_MAX, DATA_FORMULA_EXPANDED_MAX } from '../../limits.ts';
import { parseYesNo, parseDateTime, daysFromCivil, isCivilDate } from '../read/values.ts';
import type { ColumnType } from '../types.ts';
import { FormulaError } from './lex.ts';
import { shownName, tryParseFormula, type ArithOp, type Ast, type CmpOp, type FnName } from './parse.ts';
import { zoneOffsetMs } from './zone.ts';

export type UnitKind = 'number' | 'money' | 'percent' | 'date' | 'datetime';
/** `noTimeZone`: a date and time read from a column of wall times (written as they are, in no zone). */
export type Unit = { kind: UnitKind; currency?: string; noTimeZone?: boolean };

// ---- bound trees ----

/** A row value read as a number: numbers, money, percents, dates (day numbers), datetimes (ms), yes/no (1 or 0). */
export type RowNum =
  | { t: 'col'; ds: string; col: number; type: ColumnType; name: string }
  | { t: 'k'; v: number }
  | { t: 'neg'; e: RowNum }
  | { t: 'abs'; e: RowNum }
  | { t: 'round'; e: RowNum; digits: number }
  | { t: 'bin'; op: ArithOp; l: RowNum; r: RowNum };
/** A row value read as text: a text column or text in quotes. */
export type RowText = { t: 'tcol'; ds: string; col: number; name: string } | { t: 'tk'; v: string };

export type Cond =
  | { t: 'and' | 'or'; l: Cond; r: Cond }
  | { t: 'not'; e: Cond }
  | { t: 'ncmp'; op: CmpOp; l: RowNum; r: RowNum }
  | { t: 'tcmp'; op: CmpOp; l: RowText; r: RowText }
  | { t: 'nin'; e: RowNum; set: ReadonlySet<number> }
  | { t: 'tin'; e: RowText; set: ReadonlySet<string> }
  | { t: 'blank'; e: RowNum | RowText; not: boolean }
  | { t: 'const'; v: boolean };

export type AggFn = 'sum' | 'avg' | 'median' | 'min' | 'max' | 'count' | 'countDistinct';
export type WinFn = 'share' | 'runningTotal' | 'rank' | 'first' | 'last';
export type RowArg = { kind: 'num'; e: RowNum } | { kind: 'text'; e: RowText };

export type GExpr =
  | { t: 'agg'; fn: AggFn; ds: string; arg: RowArg | null; where: Cond | null; unit: Unit }
  | { t: 'k'; v: number; unit: Unit }
  | { t: 'neg'; e: GExpr; unit: Unit }
  | { t: 'abs'; e: GExpr; unit: Unit }
  | { t: 'round'; e: GExpr; digits: number; unit: Unit }
  | { t: 'bin'; op: ArithOp; l: GExpr; r: GExpr; unit: Unit }
  | { t: 'ratio' | 'pct'; a: GExpr; b: GExpr; unit: Unit }
  | { t: 'win'; fn: WinFn; e: GExpr; offset: number; unit: Unit }
  | { t: 'na'; reason: string; unit: Unit }
  | { t: 'f'; id: string; e: GExpr; unit: Unit };

/** A bound measure: its tree, its unit, the datasets and columns it reads, and whether it needs ordered groups. */
export type Bound = {
  e: GExpr;
  unit: Unit;
  datasets: string[];
  columns: { ds: string; name: string }[];
  formulas: string[];
  windows: boolean;
};

// ---- scope ----

/** `noTimeZone`: a date and time column whose values came with no offset (wall times kept as UTC, AD-D4 step 6). */
export type ScopeColumn = { name: string; type: ColumnType; currency?: string; noTimeZone?: boolean };
export type ScopeDataset = { id: string; title: string; columns: readonly ScopeColumn[] };
export type ScopeFormula = { id: string; expr: string };

export type Scope = {
  datasets: ReadonlyMap<string, ScopeDataset>;
  formulas: ReadonlyMap<string, ScopeFormula>;
  /** The part's dataset: unqualified columns read it first. */
  dataset: string | null;
  /** IANA zone used to read a date in quotes compared with a date and time column. */
  timeZone: string;
};

export const FIRST_LAST_OFFSET_MAX = 1_000;
export const ROUND_DIGITS_MAX = 10;

const NUMBER: Unit = Object.freeze({ kind: 'number' });
const PERCENT: Unit = Object.freeze({ kind: 'percent' });

const AGG: ReadonlySet<FnName> = new Set<FnName>(['sum', 'avg', 'median', 'min', 'max', 'count', 'countDistinct']);
const WIN: ReadonlySet<FnName> = new Set<FnName>(['share', 'runningTotal', 'rank', 'first', 'last']);

const columnUnit = (column: ScopeColumn): Unit => {
  switch (column.type) {
    case 'money':
      return column.currency === undefined ? { kind: 'money' } : { kind: 'money', currency: column.currency };
    case 'percent':
      return PERCENT;
    case 'date':
      return { kind: 'date' };
    case 'datetime':
      return column.noTimeZone === true ? { kind: 'datetime', noTimeZone: true } : { kind: 'datetime' };
    default:
      return NUMBER;
  }
};

/** The column's index in `ds` by name: exact first, then the one column that matches ignoring case. */
export const findColumn = (ds: ScopeDataset, name: string): number => {
  const exact = ds.columns.findIndex((column) => column.name === name);
  if (exact >= 0) return exact;
  const lower = name.toLowerCase();
  let found = -1;
  for (let i = 0; i < ds.columns.length; i += 1) {
    if (ds.columns[i]?.name.toLowerCase() === lower) {
      if (found >= 0) return -1;
      found = i;
    }
  }
  return found;
};

const q = (name: string): string => `"${shownName(name)}"`;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const isoDay = (text: string): number | null => {
  const m = ISO_DAY.exec(text);
  if (m === null) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return isCivilDate(y, mo, d) ? daysFromCivil(y, mo, d) : null;
};

type Bucket = { datasets: Set<string>; columns: Map<string, { ds: string; name: string }> };

type RowAny = { kind: 'num'; e: RowNum; type: ColumnType | 'lit' | 'calc'; wall?: boolean } | { kind: 'text'; e: RowText } | { kind: 'str'; v: string; at: number };

class Binder {
  private readonly scope: Scope;
  private readonly stack: string[] = [];
  private readonly cache = new Map<string, { e: GExpr; unit: Unit; windows: boolean; size: number }>();
  /** Group parts bound so far, with every formula used counted in full each time it is used. */
  private expanded = 0;
  private windows = false;
  private readonly formulasUsed = new Set<string>();
  private readonly seen: Bucket = { datasets: new Set(), columns: new Map() };

  constructor(scope: Scope) {
    this.scope = scope;
  }

  private note(ds: string, name: string): void {
    this.seen.datasets.add(ds);
    const key = `${ds}\u0000${name}`;
    if (!this.seen.columns.has(key)) this.seen.columns.set(key, { ds, name });
  }

  bindTop(ast: Ast): Bound {
    const e = this.group(ast);
    return {
      e,
      unit: e.unit,
      datasets: [...this.seen.datasets],
      columns: [...this.seen.columns.values()],
      formulas: [...this.formulasUsed],
      windows: this.windows,
    };
  }

  // ---- names ----

  /** A column by `qual.name` or a bare name (the preferred dataset first, then the one dataset that has it). */
  private column(name: string, qual: string | null, prefer: string | null, at: number): { ds: ScopeDataset; col: number } {
    const { datasets } = this.scope;
    if (qual !== null) {
      const ds = datasets.get(qual);
      if (ds === undefined) throw new FormulaError(`There's no dataset called ${q(qual)}`, at);
      const col = findColumn(ds, name);
      if (col < 0) throw new FormulaError(`Dataset ${q(qual)} has no column called ${q(name)}`, at);
      return { ds, col };
    }
    const preferred = prefer === null ? undefined : datasets.get(prefer);
    if (preferred !== undefined) {
      const col = findColumn(preferred, name);
      if (col >= 0) return { ds: preferred, col };
    }
    let found: { ds: ScopeDataset; col: number } | null = null;
    let many = false;
    for (const ds of datasets.values()) {
      if (ds === preferred) continue;
      const col = findColumn(ds, name);
      if (col < 0) continue;
      if (found !== null) many = true;
      found = found ?? { ds, col };
    }
    if (many) throw new FormulaError(`More than one dataset has a column called ${q(name)}; write it as dataset.column`, at);
    if (found !== null) return found;
    if (this.scope.formulas.has(name)) throw new FormulaError(`${q(name)} is a formula, so it can't go inside a function that adds rows up`, at);
    throw new FormulaError(`There's no column called ${q(name)}`, at, 'A name with a space or a dash goes in backticks.');
  }

  /** The dataset a count with no column reads: the part's, else the page's only one. */
  private defaultDataset(at: number, fn: string): string {
    if (this.scope.dataset !== null && this.scope.datasets.has(this.scope.dataset)) return this.scope.dataset;
    if (this.scope.datasets.size === 1) {
      for (const id of this.scope.datasets.keys()) return id;
    }
    throw new FormulaError(`Name the dataset ${fn} reads, like ${fn}(orders.amount)`, at);
  }

  // ---- row level ----

  private rowAny(ast: Ast, prefer: string | null, used: Set<string>): RowAny {
    switch (ast.t) {
      case 'num':
        return { kind: 'num', e: { t: 'k', v: ast.v }, type: 'lit' };
      case 'str':
        return { kind: 'str', v: ast.v, at: ast.at };
      case 'ref': {
        const { ds, col } = this.column(ast.name, ast.qual, prefer, ast.at);
        const column = ds.columns[col] as ScopeColumn;
        used.add(ds.id);
        this.note(ds.id, column.name);
        if (column.type === 'text') return { kind: 'text', e: { t: 'tcol', ds: ds.id, col, name: column.name } };
        return { kind: 'num', e: { t: 'col', ds: ds.id, col, type: column.type, name: column.name }, type: column.type, ...(column.noTimeZone === true ? { wall: true } : {}) };
      }
      case 'neg': {
        const inner = this.rowNumber(ast.e, prefer, used, 'A minus sign');
        return { kind: 'num', e: { t: 'neg', e: inner }, type: 'calc' };
      }
      case 'bin': {
        const l = this.rowNumber(ast.l, prefer, used, `"${ast.op}"`);
        const r = this.rowNumber(ast.r, prefer, used, `"${ast.op}"`);
        return { kind: 'num', e: { t: 'bin', op: ast.op, l, r }, type: 'calc' };
      }
      case 'call': {
        if (ast.fn === 'abs' || ast.fn === 'round') {
          const [first, second] = ast.args;
          if (first === undefined || ast.args.length > (ast.fn === 'abs' ? 1 : 2)) throw new FormulaError(`${ast.fn} takes ${ast.fn === 'abs' ? 'one value' : 'a value and, if you like, a number of decimals'}`, ast.at);
          if (first.where !== null || second?.where != null) throw new FormulaError(`"where" goes only inside sum, count, avg and the other functions that add rows up`, ast.at);
          const inner = this.rowNumber(first.e, prefer, used, ast.fn);
          if (ast.fn === 'abs') return { kind: 'num', e: { t: 'abs', e: inner }, type: 'calc' };
          return { kind: 'num', e: { t: 'round', e: inner, digits: second === undefined ? 0 : this.wholeLiteral(second.e, 0, ROUND_DIGITS_MAX, 'The decimals of round') }, type: 'calc' };
        }
        throw new FormulaError(`${ast.fn} adds rows up, so it can't go inside another function that does, or inside a where`, ast.at);
      }
      default:
        throw new FormulaError('A yes/no test can only be used after "where"', ast.at);
    }
  }

  private rowNumber(ast: Ast, prefer: string | null, used: Set<string>, what: string): RowNum {
    const value = this.rowAny(ast, prefer, used);
    if (value.kind === 'str') throw new FormulaError(`${what} needs numbers, not text in quotes`, value.at);
    if (value.kind === 'text') throw new FormulaError(`${what} needs numbers, but ${q(value.e.t === 'tcol' ? value.e.name : '')} holds text`, ast.at);
    if (value.type === 'date' || value.type === 'datetime') throw new FormulaError(`${what} can't work on a date; compare dates after "where" instead`, ast.at);
    return value.e;
  }

  private wholeLiteral(ast: Ast, min: number, max: number, what: string): number {
    if (ast.t !== 'num' || !Number.isInteger(ast.v) || ast.v < min || ast.v > max) throw new FormulaError(`${what} must be a whole number from ${min} to ${max}`, ast.at);
    return ast.v;
  }

  /** A condition over row values; the datasets it reads are added to `used`. */
  cond(ast: Ast, prefer: string | null, used: Set<string>): Cond {
    switch (ast.t) {
      case 'and':
      case 'or':
        return { t: ast.t, l: this.cond(ast.l, prefer, used), r: this.cond(ast.r, prefer, used) };
      case 'not':
        return { t: 'not', e: this.cond(ast.e, prefer, used) };
      case 'cmp':
        return this.compare(ast.op, this.rowAny(ast.l, prefer, used), this.rowAny(ast.r, prefer, used), ast.at);
      case 'in': {
        const value = this.rowAny(ast.e, prefer, used);
        if (value.kind === 'text') {
          const set = new Set<string>();
          for (const item of ast.list) {
            if (item.t !== 'str') throw new FormulaError(`${q(value.e.t === 'tcol' ? value.e.name : '')} holds text, so put each value in quotes`, item.at);
            set.add(item.v);
          }
          return { t: 'tin', e: value.e, set };
        }
        if (value.kind === 'str') {
          return { t: 'const', v: ast.list.some((item) => item.t === 'str' && item.v === value.v) };
        }
        const set = new Set<number>();
        for (const item of ast.list) set.add(this.numberFor(value, item.t === 'str' ? { kind: 'str', v: item.v, at: item.at } : { kind: 'num', e: { t: 'k', v: item.v }, type: 'lit' }, item.at));
        return { t: 'nin', e: value.e, set };
      }
      case 'blank': {
        const value = this.rowAny(ast.e, prefer, used);
        if (value.kind === 'str') throw new FormulaError('"is blank" needs a column, not text in quotes', ast.at);
        return { t: 'blank', e: value.e, not: ast.not };
      }
      default:
        throw new FormulaError('After "where" comes a test, like region = "EU" or amount > 100', ast.at);
    }
  }

  /** A literal compared with a typed number value, as that value's kind of number (a day, an instant, 1 or 0). */
  private numberFor(value: RowAny & { kind: 'num' }, other: RowAny, at: number): number {
    const type = value.type;
    if (other.kind === 'num') {
      if (other.e.t !== 'k') throw new FormulaError('Compare with a number or text in quotes here', at);
      if (type === 'date' || type === 'datetime') throw new FormulaError('Compare a date with a date in quotes, like "2026-12-07"', at);
      return other.e.v;
    }
    if (other.kind === 'text') throw new FormulaError('A number can\'t be compared with text', at);
    if (type === 'date') {
      const day = isoDay(other.v);
      if (day === null) throw new FormulaError('Write a date as "2026-12-07"', other.at);
      return day;
    }
    if (type === 'datetime') {
      // A column of wall times (no time zone) holds them as UTC, so a date or a time in quotes is read the same way,
      // on every computer; against instants, it is that day or time in the computer's zone.
      const wall = value.wall === true;
      const day = isoDay(other.v);
      if (day !== null) {
        const utc = day * 86_400_000;
        return wall ? utc : utc - zoneOffsetMs(utc, this.scope.timeZone);
      }
      const parsed = other.v.length <= 40 ? parseDateTime(other.v) : null;
      if (parsed === null) throw new FormulaError('Write a date and time as "2026-12-07T09:30:00Z"', other.at);
      return parsed.offset || wall ? parsed.ms : parsed.ms - zoneOffsetMs(parsed.ms, this.scope.timeZone);
    }
    if (type === 'yesno') {
      const flag = parseYesNo(other.v);
      if (flag === null) throw new FormulaError('Compare a yes/no column with "yes" or "no"', other.at);
      return flag ? 1 : 0;
    }
    throw new FormulaError('This column holds numbers; compare it with a number, not text in quotes', other.at);
  }

  private compare(op: CmpOp, l: RowAny, r: RowAny, at: number): Cond {
    if (l.kind === 'str' && r.kind === 'str') return { t: 'const', v: compareText(op, l.v, r.v) };
    if (l.kind === 'text' || r.kind === 'text') {
      const side = (value: RowAny): RowText => {
        if (value.kind === 'text') return value.e;
        if (value.kind === 'str') return { t: 'tk', v: value.v };
        const named = l.kind === 'text' ? l : r;
        throw new FormulaError(`${q(named.kind === 'text' && named.e.t === 'tcol' ? named.e.name : '')} holds text, so put the value in quotes`, at);
      };
      return { t: 'tcmp', op, l: side(l), r: side(r) };
    }
    if (l.kind === 'str' && r.kind === 'num') return { t: 'ncmp', op, l: { t: 'k', v: this.numberFor(r, l, at) }, r: r.e };
    if (r.kind === 'str' && l.kind === 'num') return { t: 'ncmp', op, l: l.e, r: { t: 'k', v: this.numberFor(l, r, at) } };
    if (l.kind === 'num' && r.kind === 'num') {
      const family = (type: RowAny & { kind: 'num' }): string => (type.type === 'date' ? 'date' : type.type === 'datetime' ? 'datetime' : 'number');
      const lf = family(l);
      const rf = family(r);
      if (lf !== rf) {
        if (r.type === 'lit' || l.type === 'lit') throw new FormulaError('Compare a date with a date in quotes, like "2026-12-07"', at);
        throw new FormulaError('These two values are different kinds (a date and a number), so they can\'t be compared', at);
      }
      return { t: 'ncmp', op, l: l.e, r: r.e };
    }
    throw new FormulaError('These two values can\'t be compared', at);
  }

  // ---- group level ----

  /** Counts parts of the measure as written out, and refuses past the cap before the next one is made. */
  private count(parts: number, at: number): void {
    this.expanded += parts;
    if (this.expanded > DATA_FORMULA_EXPANDED_MAX) {
      throw new FormulaError(`These formulas use each other too many times: written out, this one holds more than ${DATA_FORMULA_EXPANDED_MAX.toLocaleString('en-US')} parts`, at);
    }
  }

  private group(ast: Ast): GExpr {
    this.count(1, ast.at);
    switch (ast.t) {
      case 'num':
        return { t: 'k', v: ast.v, unit: NUMBER };
      case 'str':
        throw new FormulaError('Text in quotes can only be compared after "where"', ast.at);
      case 'ref':
        return this.groupRef(ast);
      case 'neg': {
        const e = this.group(ast.e);
        this.noDates(e.unit, ast.at);
        return { t: 'neg', e, unit: e.unit };
      }
      case 'bin': {
        const l = this.group(ast.l);
        const r = this.group(ast.r);
        this.noDates(l.unit, ast.at);
        this.noDates(r.unit, ast.at);
        const unit = arithUnit(ast.op, l.unit, r.unit);
        if (typeof unit === 'string') return { t: 'na', reason: unit, unit: NUMBER };
        return { t: 'bin', op: ast.op, l, r, unit };
      }
      case 'call':
        return this.call(ast);
      default:
        throw new FormulaError('A yes/no test can only be used after "where", inside a function like sum(amount where region = "EU")', ast.at);
    }
  }

  private noDates(unit: Unit, at: number): void {
    if (unit.kind === 'date' || unit.kind === 'datetime') throw new FormulaError('Dates can\'t be added, taken away or multiplied here', at);
  }

  private groupRef(ast: Ast & { t: 'ref' }): GExpr {
    if (ast.qual === null) {
      const formula = this.scope.formulas.get(ast.name);
      if (formula !== undefined) return this.formula(formula, ast.at);
    }
    if (ast.qual === null && this.scope.datasets.has(ast.name)) throw new FormulaError(`${q(ast.name)} is a dataset; count its rows with count(${shownName(ast.name)})`, ast.at);
    // Checks the column exists for a better sentence, then says what to do with it.
    this.column(ast.name, ast.qual, this.scope.dataset, ast.at);
    throw new FormulaError(`Wrap ${q(ast.name)} in sum, avg, min, max or another function that adds rows up`, ast.at);
  }

  private formula(formula: ScopeFormula, at: number): GExpr {
    const id = formula.id;
    const loop = this.stack.indexOf(id);
    if (loop >= 0) throw new FormulaError(`This formula depends on itself: ${[...this.stack.slice(loop), id].map((one) => shownName(one)).join(' → ')}`, at);
    if (this.stack.length >= DATA_DATASETS_MAX * 4) throw new FormulaError('These formulas use each other too deeply', at);
    this.formulasUsed.add(id);
    const key = `${id}\u0000${this.scope.dataset ?? ''}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      this.count(cached.size, at);
      this.windows ||= cached.windows;
      return { t: 'f', id, e: cached.e, unit: cached.unit };
    }
    const parsed = tryParseFormula(formula.expr);
    if (!parsed.ok) throw new FormulaError(`Formula ${q(id)} can't be read: ${parsed.error.message}`, at);
    this.stack.push(id);
    const sizeBefore = this.expanded;
    const before = this.windows;
    this.windows = false;
    let e: GExpr;
    try {
      e = this.group(parsed.ast);
    } catch (error) {
      if (error instanceof FormulaError && !error.reason.startsWith('Formula ') && !error.reason.startsWith('This formula depends on itself') && !error.reason.startsWith('These formulas use each other')) {
        throw new FormulaError(`Formula ${q(id)}: ${error.message}`, at);
      }
      throw error;
    } finally {
      this.stack.pop();
    }
    const usesWindows = this.windows;
    this.windows = before || usesWindows;
    this.cache.set(key, { e, unit: e.unit, windows: usesWindows, size: this.expanded - sizeBefore });
    return { t: 'f', id, e, unit: e.unit };
  }

  private call(ast: Ast & { t: 'call' }): GExpr {
    const fn = ast.fn;
    const args = ast.args;
    for (let i = 0; i < args.length; i += 1) {
      if (args[i]?.where !== null && !(AGG.has(fn) && i === 0)) throw new FormulaError(`"where" goes only inside sum, count, avg and the other functions that add rows up`, ast.at);
    }
    if (AGG.has(fn)) return this.aggregate(ast);
    if (WIN.has(fn)) {
      const first = args[0];
      const max = fn === 'first' || fn === 'last' ? 2 : 1;
      if (first === undefined || args.length > max) throw new FormulaError(max === 2 ? `${fn} takes a value and, if you like, how many groups back` : `${fn} takes one value`, ast.at);
      const offset = args[1] === undefined ? 0 : this.wholeLiteral(args[1].e, 0, FIRST_LAST_OFFSET_MAX, `How many groups back ${fn} goes`);
      // A bare column here means its sum.
      const e = first.e.t === 'ref' && !(first.e.qual === null && this.scope.formulas.has(first.e.name))
        ? this.aggregate({ t: 'call', fn: 'sum', args: [{ e: first.e, where: null }], at: first.e.at })
        : this.group(first.e);
      if (fn !== 'first' && fn !== 'last') this.noDates(e.unit, ast.at);
      this.windows = true;
      const unit = fn === 'share' ? PERCENT : fn === 'rank' ? NUMBER : e.unit;
      return { t: 'win', fn: fn as WinFn, e, offset, unit };
    }
    if (fn === 'abs' || fn === 'round') {
      const first = args[0];
      if (first === undefined || args.length > (fn === 'abs' ? 1 : 2)) throw new FormulaError(`${fn} takes ${fn === 'abs' ? 'one value' : 'a value and, if you like, a number of decimals'}`, ast.at);
      const e = this.group(first.e);
      this.noDates(e.unit, ast.at);
      if (fn === 'abs') return { t: 'abs', e, unit: e.unit };
      const digits = args[1] === undefined ? 0 : this.wholeLiteral(args[1].e, 0, ROUND_DIGITS_MAX, 'The decimals of round');
      return { t: 'round', e, digits, unit: e.unit };
    }
    // ratio, pctChange
    const [a, b] = args;
    if (a === undefined || b === undefined || args.length !== 2) throw new FormulaError(`${fn} takes two values`, ast.at);
    const ea = this.group(a.e);
    const eb = this.group(b.e);
    this.noDates(ea.unit, ast.at);
    this.noDates(eb.unit, ast.at);
    if (fn === 'pctChange') {
      if (ea.unit.kind === 'money' && eb.unit.kind === 'money' && ea.unit.currency !== eb.unit.currency) return { t: 'na', reason: mixedCurrencies(ea.unit, eb.unit), unit: PERCENT };
      return { t: 'pct', a: ea, b: eb, unit: PERCENT };
    }
    const unit = arithUnit('/', ea.unit, eb.unit);
    if (typeof unit === 'string') return { t: 'na', reason: unit, unit: NUMBER };
    return { t: 'ratio', a: ea, b: eb, unit };
  }

  private aggregate(ast: Ast & { t: 'call' }): GExpr {
    const fn = ast.fn as AggFn;
    const args = ast.args;
    if (args.length > 1) throw new FormulaError(`${fn} takes one value${fn === 'count' ? ' or a dataset' : ''}`, ast.at);
    if (args.length === 0 && fn !== 'count') throw new FormulaError(`${fn} needs a column, like ${fn}(amount)`, ast.at);
    const first = args[0];
    const used = new Set<string>();
    let arg: RowArg | null = null;
    let argType: ColumnType | 'lit' | 'calc' | 'text' = 'lit';
    let countDataset: string | null = null;
    if (first !== undefined) {
      const e = first.e;
      const isDatasetName = fn === 'count' && e.t === 'ref' && e.qual === null && this.scope.datasets.has(e.name) && !this.hasColumn(this.scope.dataset, e.name);
      if (isDatasetName) {
        countDataset = e.name;
        used.add(e.name);
        this.seen.datasets.add(e.name);
      } else {
        const value = this.rowAny(e, this.scope.dataset, used);
        if (value.kind === 'str') throw new FormulaError(`${fn} needs a column, not text in quotes`, value.at);
        if (value.kind === 'text') {
          if (fn !== 'count' && fn !== 'countDistinct') throw new FormulaError(`${fn} needs numbers, but ${q(value.e.t === 'tcol' ? value.e.name : '')} holds text`, e.at);
          arg = { kind: 'text', e: value.e };
          argType = 'text';
        } else {
          if ((value.type === 'date' || value.type === 'datetime') && (fn === 'sum' || fn === 'avg' || fn === 'median')) {
            throw new FormulaError(`${fn} needs numbers, but this column holds dates; min, max and count work on dates`, e.at);
          }
          arg = { kind: 'num', e: value.e };
          argType = value.type;
        }
      }
    }
    const prefer = used.size === 1 ? [...used][0] ?? null : this.scope.dataset;
    const where = first?.where == null ? null : this.cond(first.where, prefer, used);
    if (used.size > 1) throw new FormulaError(`${fn} reads one dataset at a time, but this one names ${[...used].map(q).join(' and ')}`, ast.at);
    const ds = used.size === 1 ? ([...used][0] as string) : this.defaultDataset(ast.at, fn);
    this.seen.datasets.add(ds);
    return { t: 'agg', fn, ds: countDataset ?? ds, arg, where, unit: aggUnit(fn, arg, argType, this.scope.datasets.get(ds)) };
  }

  private hasColumn(ds: string | null, name: string): boolean {
    if (ds === null) return false;
    const dataset = this.scope.datasets.get(ds);
    return dataset !== undefined && findColumn(dataset, name) >= 0;
  }
}

const compareText = (op: CmpOp, a: string, b: string): boolean => {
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

const mixedCurrencies = (a: Unit, b: Unit): string => `These amounts are in different currencies (${a.currency ?? 'unknown'} and ${b.currency ?? 'unknown'}), so they can't be added up. Split them by currency or convert them first.`;

/** The unit of `l op r`, or the n/a reason when two currencies meet. */
const arithUnit = (op: ArithOp, l: Unit, r: Unit): Unit | string => {
  if ((op === '+' || op === '-' || op === '/') && l.kind === 'money' && r.kind === 'money' && l.currency !== r.currency) return mixedCurrencies(l, r);
  if (op === '+' || op === '-') return l.kind === r.kind ? l : l.kind === 'number' ? r : r.kind === 'number' ? l : NUMBER;
  if (op === '*') return l.kind === 'number' ? r : r.kind === 'number' ? l : NUMBER;
  // '/'
  if (r.kind === 'number') return l;
  return NUMBER;
};

const aggUnit = (fn: AggFn, arg: RowArg | null, argType: ColumnType | 'lit' | 'calc' | 'text', ds: ScopeDataset | undefined): Unit => {
  if (fn === 'count' || fn === 'countDistinct' || arg === null || arg.kind === 'text') return NUMBER;
  if (argType === 'yesno') return fn === 'avg' ? PERCENT : NUMBER;
  const e = arg.e;
  if (e.t === 'col') {
    const column = ds?.columns[e.col];
    return column === undefined ? NUMBER : columnUnit(column);
  }
  return rowUnit(e, ds);
};

/** The unit of a row calculation (the same rules as group arithmetic; mixed currencies were refused already). */
const rowUnit = (e: RowNum, ds: ScopeDataset | undefined): Unit => {
  switch (e.t) {
    case 'col': {
      const column = ds?.columns[e.col];
      return column === undefined || column.type === 'yesno' ? NUMBER : columnUnit(column);
    }
    case 'k':
      return NUMBER;
    case 'neg':
    case 'abs':
    case 'round':
      return rowUnit(e.e, ds);
    default: {
      const unit = arithUnit(e.op, rowUnit(e.l, ds), rowUnit(e.r, ds));
      return typeof unit === 'string' ? NUMBER : unit;
    }
  }
};

/** Whether a row calculation adds amounts in two currencies (checked when it is bound, so it is n/a, never a sum). */
const rowCurrencyClash = (e: RowNum, ds: ScopeDataset | undefined): string | null => {
  if (e.t === 'bin') {
    const inner = rowCurrencyClash(e.l, ds) ?? rowCurrencyClash(e.r, ds);
    if (inner !== null) return inner;
    const unit = arithUnit(e.op, rowUnit(e.l, ds), rowUnit(e.r, ds));
    return typeof unit === 'string' ? unit : null;
  }
  if (e.t === 'neg' || e.t === 'abs' || e.t === 'round') return rowCurrencyClash(e.e, ds);
  return null;
};

export type BindResult = { ok: true; bound: Bound } | { ok: false; error: FormulaError };

/** Binds a measure's text (or a parsed tree) in a scope. Never throws. */
export const bindMeasure = (source: string | Ast, scope: Scope): BindResult => {
  try {
    let ast: Ast;
    if (typeof source === 'string') {
      const parsed = tryParseFormula(source);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      ast = parsed.ast;
    } else ast = source;
    const bound = new Binder(scope).bindTop(ast);
    return { ok: true, bound: { ...bound, e: guardCurrencies(bound.e, scope, new Map()) } };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error };
    return { ok: false, error: new FormulaError("This formula can't be worked out", 0) };
  }
};

/**
 * Aggregates whose row calculation mixes currencies become n/a with the reason. A formula's tree is shared by every
 * place that uses it: `shared` keeps it walked once and shared afterwards too.
 */
const guardCurrencies = (e: GExpr, scope: Scope, shared: Map<GExpr, GExpr>): GExpr => {
  switch (e.t) {
    case 'f': {
      let inner = shared.get(e.e);
      if (inner === undefined) {
        inner = guardCurrencies(e.e, scope, shared);
        shared.set(e.e, inner);
      }
      return inner === e.e ? e : { ...e, e: inner };
    }
    case 'agg': {
      if (e.arg?.kind !== 'num') return e;
      const clash = rowCurrencyClash(e.arg.e, scope.datasets.get(e.ds));
      return clash === null ? e : { t: 'na', reason: clash, unit: e.unit };
    }
    case 'neg':
    case 'abs':
    case 'round':
    case 'win':
      return { ...e, e: guardCurrencies(e.e, scope, shared) };
    case 'bin':
      return { ...e, l: guardCurrencies(e.l, scope, shared), r: guardCurrencies(e.r, scope, shared) };
    case 'ratio':
    case 'pct':
      return { ...e, a: guardCurrencies(e.a, scope, shared), b: guardCurrencies(e.b, scope, shared) };
    default:
      return e;
  }
};

export type CondResult = { ok: true; cond: Cond; ds: string | null } | { ok: false; error: FormulaError };

/** Binds a condition (a calc source's `where`) over one dataset. Never throws. */
export const bindCondition = (source: string, scope: Scope): CondResult => {
  try {
    const parsed = tryParseFormula(source);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const used = new Set<string>();
    const cond = new Binder(scope).cond(parsed.ast, scope.dataset, used);
    if (used.size > 1) return { ok: false, error: new FormulaError(`A condition reads one dataset, but this one names ${[...used].map(q).join(' and ')}`, 0) };
    return { ok: true, cond, ds: used.size === 1 ? ([...used][0] as string) : null };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error };
    return { ok: false, error: new FormulaError("This condition can't be worked out", 0) };
  }
};
