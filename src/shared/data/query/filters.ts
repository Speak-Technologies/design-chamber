// Filters and their rules (documentation/specs/phase-4-data-technical.md AD-D12). Pure.
//
// `checkFilterValue` checks one value against its filter's rule in the service: select and multi only values in the
// rule's list or the column's distinct values; date ranges ISO dates inside `from`/`to`; search at most the rule's
// length (≤ 100) of letters, digits, spaces and `. , - _ @ ' &`. A refused value is "That value isn't allowed here."
// and the filter falls back to its default. Matching never builds a regular expression from a value: select and
// multi compare text, search is a lower-case `includes`.

import { DATA_FILTER_OPTIONS_MAX, DATA_LABEL_MAX } from '../../limits.ts';
import { stripInvisible } from '../../display-text.ts';
import { findColumn } from '../formula/bind.ts';
import { dayOfInstant } from '../formula/zone.ts';
import { daysFromCivil, isCivilDate, isoOfDay, MISSING_DAY } from '../read/values.ts';
import type { StoreColumn } from '../columns.ts';
import type { Filter, FilterValue } from '../types.ts';
import { type Budget, TICK_MASK } from './budget.ts';
import { compareCodeUnits, sortIndexes } from './sort.ts';
import type { DataTable } from './table.ts';

export const FILTER_REFUSED = "That value isn't allowed here.";
export const SEARCH_MAX = 100;
/** The search charset (AD-D12). Fixed: never built from a value. */
export const SEARCH_PATTERN = /^[\p{L}\p{N} .,\-_@'&]{0,100}$/u;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const dayOfIso = (text: unknown): number | null => {
  if (typeof text !== 'string') return null;
  const m = ISO_DAY.exec(text);
  if (m === null) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return isCivilDate(y, mo, d) ? daysFromCivil(y, mo, d) : null;
};

export type CheckedValue = { ok: true; value: FilterValue | null } | { ok: false; message: string };

const refused: CheckedValue = Object.freeze({ ok: false, message: FILTER_REFUSED });

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Checks one filter value against the filter's rule (AD-D12). `columnValues` are the distinct values of the filter's
 * target columns, for a rule of `values: 'column'`. An empty value (`""`, `[]`, `{}`) clears the filter (null).
 */
export const checkFilterValue = (filter: Filter, value: unknown, columnValues: ReadonlySet<string> | null = null): CheckedValue => {
  const rule = filter.rule as Record<string, unknown>;
  const listed = (one: string): boolean => {
    const values = Object.hasOwn(rule, 'values') ? rule.values : undefined;
    if (Array.isArray(values)) return values.includes(one);
    if (values === 'column') return columnValues !== null && columnValues.has(one);
    return false;
  };
  switch (filter.kind) {
    case 'select':
      if (typeof value !== 'string' || value.length > DATA_LABEL_MAX) return refused;
      if (value === '') return { ok: true, value: null };
      return listed(value) ? { ok: true, value } : refused;
    case 'multi': {
      if (!Array.isArray(value) || value.length > DATA_FILTER_OPTIONS_MAX) return refused;
      if (value.length === 0) return { ok: true, value: null };
      const out: string[] = [];
      for (const one of value) {
        if (typeof one !== 'string' || one.length > DATA_LABEL_MAX || !listed(one)) return refused;
        if (!out.includes(one)) out.push(one);
      }
      return { ok: true, value: out };
    }
    case 'date-range': {
      if (!isPlain(value)) return refused;
      for (const key of Object.keys(value)) if (key !== 'from' && key !== 'to') return refused;
      const from = value.from === undefined ? undefined : dayOfIso(value.from);
      const to = value.to === undefined ? undefined : dayOfIso(value.to);
      if (from === null || to === null) return refused;
      if (from !== undefined && to !== undefined && from > to) return refused;
      const min = typeof rule.from === 'string' ? dayOfIso(rule.from) : null;
      const max = typeof rule.to === 'string' ? dayOfIso(rule.to) : null;
      for (const day of [from, to]) {
        if (day === undefined) continue;
        if ((min !== null && day < min) || (max !== null && day > max)) return refused;
      }
      if (from === undefined && to === undefined) return { ok: true, value: null };
      return { ok: true, value: { ...(from === undefined ? {} : { from: value.from as string }), ...(to === undefined ? {} : { to: value.to as string }) } };
    }
    default: {
      // search
      if (typeof value !== 'string') return refused;
      const maxLength = typeof rule.maxLength === 'number' && Number.isInteger(rule.maxLength) ? Math.min(SEARCH_MAX, Math.max(0, rule.maxLength)) : SEARCH_MAX;
      if (value.length > maxLength || !SEARCH_PATTERN.test(value)) return refused;
      return value.trim() === '' ? { ok: true, value: null } : { ok: true, value };
    }
  }
};

// ---- values as text ----

/** A stored value as the text filters, options and clicks use: dates `YYYY-MM-DD`, yes/no `yes` or `no`. */
export const keyText = (column: StoreColumn, row: number): string | null => {
  switch (column.type) {
    case 'text': {
      const code = column.values[row] as number;
      return code < 0 ? null : (column.dictionary[code] ?? null);
    }
    case 'date': {
      const day = column.values[row] as number;
      return day === MISSING_DAY ? null : isoOfDay(day);
    }
    case 'yesno': {
      const flag = column.values[row] as number;
      return flag === 255 ? null : flag === 1 ? 'yes' : 'no';
    }
    case 'datetime': {
      const ms = column.values[row] as number;
      if (Number.isNaN(ms)) return null;
      const date = new Date(ms);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    default: {
      const value = column.values[row] as number;
      return Number.isNaN(value) ? null : String(value);
    }
  }
};

// ---- applying ----

/** A filter with its checked value. */
export type ActiveFilter = { filter: Filter; value: FilterValue };
export type Click = { column: string; value: string };

type Test = (row: number) => boolean;

const testFor = (active: ActiveFilter, column: StoreColumn, timeZone: string): Test | null => {
  const { filter, value } = active;
  if (filter.kind === 'select' || filter.kind === 'multi') {
    const wanted = new Set(typeof value === 'string' ? [value] : Array.isArray(value) ? value : []);
    if (column.type === 'text') {
      const flags = new Uint8Array(column.dictionary.length);
      column.dictionary.forEach((entry, code) => {
        if (wanted.has(entry)) flags[code] = 1;
      });
      return (row) => {
        const code = column.values[row] as number;
        return code >= 0 && flags[code] === 1;
      };
    }
    return (row) => {
      const text = keyText(column, row);
      return text !== null && wanted.has(text);
    };
  }
  if (filter.kind === 'date-range') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const from = value.from === undefined ? -Infinity : (dayOfIso(value.from) ?? -Infinity);
    const to = value.to === undefined ? Infinity : (dayOfIso(value.to) ?? Infinity);
    if (column.type === 'date') {
      return (row) => {
        const day = column.values[row] as number;
        return day !== MISSING_DAY && day >= from && day <= to;
      };
    }
    if (column.type === 'datetime') {
      return (row) => {
        const ms = column.values[row] as number;
        if (Number.isNaN(ms)) return false;
        const day = dayOfInstant(ms, timeZone);
        return day >= from && day <= to;
      };
    }
    return null;
  }
  // search
  if (typeof value !== 'string') return null;
  const needle = value.toLowerCase();
  if (column.type === 'text') {
    const flags = new Uint8Array(column.dictionary.length);
    column.dictionary.forEach((entry, code) => {
      if (entry.toLowerCase().includes(needle)) flags[code] = 1;
    });
    return (row) => {
      const code = column.values[row] as number;
      return code >= 0 && flags[code] === 1;
    };
  }
  return (row) => {
    const text = keyText(column, row);
    return text !== null && text.toLowerCase().includes(needle);
  };
};

/**
 * The rows of `table` that pass every filter aimed at it and every click on one of its columns. A filter with several
 * targets in this dataset keeps a row when any of them matches. Filters that ask the source are not applied here: the
 * source answers for their value.
 */
export const filterRows = async (table: DataTable, active: readonly ActiveFilter[], clicks: readonly Click[], timeZone: string, budget: Budget): Promise<Int32Array> => {
  const tests: Test[][] = [];
  for (const one of active) {
    if (one.filter.asksSource !== undefined) continue;
    const any: Test[] = [];
    for (const target of one.filter.target) {
      if (target.dataset !== table.id) continue;
      const col = findColumn({ id: table.id, title: table.title, columns: table.columns }, target.column);
      const column = col < 0 ? null : table.store.column(col);
      if (column === null) continue;
      // Wall times (a column with no time zone) are kept as UTC: their days are the days they say.
      const test = testFor(one, column, table.columns[col]?.noTimeZone === true ? 'UTC' : timeZone);
      if (test !== null) any.push(test);
    }
    if (any.length > 0) tests.push(any);
  }
  for (const click of clicks) {
    const col = findColumn({ id: table.id, title: table.title, columns: table.columns }, click.column);
    const column = col < 0 ? null : table.store.column(col);
    if (column === null) continue;
    const test = testFor({ filter: { id: 'click', label: click.column, kind: 'select', target: [], rule: { values: [click.value] } }, value: click.value }, column, timeZone);
    if (test !== null) tests.push([test]);
  }
  const n = table.store.rowCount;
  const keep = new Int32Array(n);
  let kept = 0;
  for (let row = 0; row < n; row += 1) {
    if ((row & TICK_MASK) === 0) await budget.tick();
    let ok = true;
    for (const any of tests) {
      let one = false;
      for (const test of any) {
        if (test(row)) {
          one = true;
          break;
        }
      }
      if (!one) {
        ok = false;
        break;
      }
    }
    if (ok) keep[kept++] = row;
  }
  return keep.slice(0, kept);
};

/** Whether any filter or click is aimed at this table (so "no rows" means the filters removed them). */
export const isFiltered = (table: DataTable, active: readonly ActiveFilter[], clicks: readonly Click[]): boolean => {
  const scope = { id: table.id, title: table.title, columns: table.columns };
  return active.some((one) => one.filter.asksSource === undefined && one.filter.target.some((target) => target.dataset === table.id && findColumn(scope, target.column) >= 0)) || clicks.some((click) => findColumn(scope, click.column) >= 0);
};

/** The distinct values of the filter's target columns (every row, before filters), sorted, at most `max`. */
export const columnValues = async (filter: Filter, tables: ReadonlyMap<string, DataTable>, budget: Budget, max: number = DATA_FILTER_OPTIONS_MAX): Promise<{ values: string[]; more: number; all: Set<string> }> => {
  const all = new Set<string>();
  for (const target of filter.target) {
    const table = tables.get(target.dataset);
    if (table === undefined) continue;
    const col = findColumn({ id: table.id, title: table.title, columns: table.columns }, target.column);
    const column = col < 0 ? null : table.store.column(col);
    if (column === null) continue;
    if (column.type === 'text') {
      for (const entry of column.dictionary) all.add(entry);
      continue;
    }
    const n = table.store.rowCount;
    for (let row = 0; row < n; row += 1) {
      if ((row & TICK_MASK) === 0) await budget.tick();
      const text = keyText(column, row);
      if (text !== null) all.add(text);
    }
  }
  const list = [...all];
  const order = Int32Array.from(list.keys());
  const numeric = list.every((one) => one !== '' && Number.isFinite(Number(one)));
  await sortIndexes(order, (a, b) => (numeric ? Number(list[a]) - Number(list[b]) : compareCodeUnits((list[a] as string).toLowerCase(), (list[b] as string).toLowerCase()) || compareCodeUnits(list[a] as string, list[b] as string)), budget);
  const sorted = Array.from(order, (i) => list[i] as string);
  return { values: sorted.slice(0, max), more: Math.max(0, sorted.length - max), all };
};

// ---- words ----

const clean = (text: string, max: number): string => {
  const one = stripInvisible(text).replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 3)}...` : one;
};

/** How a filter reads in a trace: "Region is EU", "Date from 2026-11-01 to 2026-11-30". */
export const describeFilter = (active: ActiveFilter): string => {
  const label = clean(active.filter.label, 60) || 'Filter';
  const value = active.value;
  if (typeof value === 'string') return active.filter.kind === 'search' ? `${label} contains "${clean(value, 100)}"` : `${label} is ${clean(value, 60)}`;
  if (Array.isArray(value)) {
    const shown = value.slice(0, 5).map((one) => clean(one, 40));
    return `${label} is ${shown.join(' or ')}${value.length > 5 ? ` or ${value.length - 5} more` : ''}`;
  }
  if (value.from !== undefined && value.to !== undefined) return `${label} from ${value.from} to ${value.to}`;
  if (value.from !== undefined) return `${label} from ${value.from}`;
  return `${label} up to ${value.to ?? ''}`;
};
