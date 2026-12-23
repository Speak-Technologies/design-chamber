// Tables the query layer builds itself (documentation/specs/phase-4-data-technical.md AD-D3, AD-D7, AD-D13): a
// `calc` dataset from another dataset (where, group by with buckets, measures, sort, top N), a `saved` dataset from
// the user's saved rows, and a read file or rows envelope as a table. Pure.

import { DATA_ROWS_MAX } from '../../limits.ts';
import { ColumnStore, type StoreValue } from '../columns.ts';
import { bindCondition, bindMeasure, findColumn, type Cond, type Scope, type ScopeColumn, type Unit } from '../formula/bind.ts';
import { conditionMask, evaluate, valueAt, type Frame } from '../formula/evaluate.ts';
import { shownName } from '../formula/parse.ts';
import { typeCell, type CellNote } from '../read/table-builder.ts';
import { DEFAULT_VALUE_CONTEXT } from '../read/values.ts';
import type { ReadTable } from '../read/types.ts';
import type { ColumnType, Dataset, SavedRowsFile } from '../types.ts';
import { type Budget, TICK_MASK } from './budget.ts';
import { groupRows, type GroupKey, type KeySpec } from './group.ts';
import { compareCodeUnits, sortIndexes } from './sort.ts';
import type { DataTable } from './table.ts';

/** A read file or a rows envelope as a table. A money column's currency comes from the file, else from data.json. */
export const tableFromRead = (dataset: Dataset, read: ReadTable, hash: string): DataTable => ({
  id: dataset.id,
  title: dataset.title,
  columns: read.columns.map((column): ScopeColumn => {
    const declared = dataset.columns.find((one) => one.name.toLowerCase() === column.name.toLowerCase());
    const currency = column.currency ?? declared?.currency;
    return { name: column.name, type: column.type, ...(column.type === 'money' && currency !== undefined ? { currency } : {}), ...(column.type === 'datetime' && column.noTimeZone === true ? { noTimeZone: true } : {}) };
  }),
  store: read.store,
  rowIds: null,
  hash,
  // A JSON value's preview is the value as text, not the file's: only a delimited file has words of its own.
  ...(read.delimiter === null ? {} : { fileText: read.preview }),
});

/**
 * Saved rows as a table typed by the dataset's columns; a value that doesn't fit its type is blank. `hash` starts with the
 * file's sha256 (`none` when there is no file), then anything else the caller keys by after a `:`.
 */
export const savedTable = (dataset: Dataset, file: SavedRowsFile, hash: string): DataTable => {
  const columns: ScopeColumn[] = dataset.columns.map((column) => ({ name: column.name, type: column.type, ...(column.type === 'money' && column.currency !== undefined ? { currency: column.currency } : {}) }));
  const store = new ColumnStore(columns);
  const notes: CellNote[] = columns.map(() => ({}));
  const ids: string[] = [];
  for (const row of file.rows) {
    if (store.rowCount >= store.maxRows) break;
    const values: StoreValue[] = columns.map((column, col) => {
      const raw = Object.hasOwn(row.values, column.name) ? row.values[column.name] : undefined;
      if (raw === undefined || raw === null) return null;
      const typed = typeCell(raw, column.type, DEFAULT_VALUE_CONTEXT, column.currency, notes[col]);
      // A value that doesn't fit its type comes back as the builder's marker symbol: blank.
      return typeof typed === 'symbol' ? null : typed;
    });
    store.appendRow(values);
    ids.push(row.id);
  }
  // A saved date and time with no offset is a wall time, like one read from a file.
  columns.forEach((column, col) => {
    if (column.type === 'datetime' && notes[col]?.wall === true) column.noTimeZone = true;
  });
  const sha = hash.split(':', 1)[0] ?? '';
  return { id: dataset.id, title: dataset.title, columns, store, rowIds: ids, savedSha: sha === 'none' ? '' : sha, hash };
};

const unitType = (unit: Unit): ColumnType => (unit.kind === 'money' ? 'money' : unit.kind === 'percent' ? 'percent' : unit.kind === 'date' ? 'date' : unit.kind === 'datetime' ? 'datetime' : 'number');

export type CalcBuilt = { ok: true; table: DataTable } | { ok: false; message: string };

/**
 * A calc dataset (AD-D3): the `from` table's selected rows, kept by `where`, grouped by `groupBy` (a bucket turns a
 * date or a date and time into the bucket's first day), one column per measure, sorted and cut to `limit`.
 */
export const buildCalc = async (
  dataset: Dataset,
  from: DataTable,
  fromSel: Int32Array,
  scope: Scope,
  timeZone: string,
  budget: Budget,
  hash: string,
): Promise<CalcBuilt> => {
  const source = dataset.source;
  if (source.kind !== 'calc') return { ok: false, message: `Dataset "${shownName(dataset.id)}" isn't a calculation.` };
  const name = `Calculation "${shownName(dataset.title || dataset.id)}"`;
  const local: Scope = { ...scope, dataset: from.id };
  let sel = fromSel;
  if (source.where !== undefined && source.where.trim() !== '') {
    const bound = bindCondition(source.where, local);
    if (!bound.ok) return { ok: false, message: `${name} can't be worked out: ${bound.error.message}` };
    if (bound.ds !== null && bound.ds !== from.id) return { ok: false, message: `${name} can't be worked out: its condition reads another dataset.` };
    sel = await keepWhere(from, sel, bound.cond, budget);
  }
  const specs: KeySpec[] = [];
  const outColumns: ScopeColumn[] = [];
  const seen = new Set<string>();
  for (const by of source.groupBy) {
    const col = findColumn({ id: from.id, title: from.title, columns: from.columns }, by.column);
    if (col < 0) return { ok: false, message: `${name} can't be worked out: ${shownName(from.title)} has no column called "${shownName(by.column)}".` };
    const column = from.columns[col] as ScopeColumn;
    const bucketed = by.bucket !== undefined && (column.type === 'date' || column.type === 'datetime');
    specs.push(bucketed ? { col, bucket: by.bucket } : { col });
    if (seen.has(column.name.toLowerCase())) return { ok: false, message: `${name} groups by "${shownName(column.name)}" twice.` };
    seen.add(column.name.toLowerCase());
    outColumns.push({ name: column.name, type: bucketed ? 'date' : column.type, ...(column.currency === undefined ? {} : { currency: column.currency }), ...(!bucketed && column.noTimeZone === true ? { noTimeZone: true } : {}) });
  }
  const grouping = await groupRows(from, sel, specs, timeZone, budget);
  const frame: Frame = { table: from, sel, gid: grouping.gid, groups: grouping.count, partition: null };
  const measures: { values: (number | null)[] }[] = [];
  for (const measure of source.measures) {
    if (seen.has(measure.name.toLowerCase())) return { ok: false, message: `${name} has two columns called "${shownName(measure.name)}".` };
    seen.add(measure.name.toLowerCase());
    const bound = bindMeasure(measure.expr, local);
    if (!bound.ok) return { ok: false, message: `${name} can't be worked out: ${bound.error.message}` };
    const values = await evaluate(bound.bound.e, { frames: new Map([[from.id, frame]]), grouped: from.id, budget });
    const unit = bound.bound.unit;
    outColumns.push({ name: measure.name, type: unitType(unit), ...(unit.currency === undefined ? {} : { currency: unit.currency }), ...(unit.kind === 'datetime' && unit.noTimeZone === true ? { noTimeZone: true } : {}) });
    measures.push({ values: Array.from({ length: grouping.count }, (_, g) => valueAt(values, g).value) });
  }
  // A group with no rows (only possible with no group by and no rows) gives no row.
  const groups = specs.length === 0 && sel.length === 0 ? 0 : grouping.count;
  const order = Int32Array.from({ length: groups }, (_, g) => g);
  if (source.sort !== undefined) {
    const by = outColumns.findIndex((column) => column.name.toLowerCase() === source.sort?.by.toLowerCase());
    if (by < 0) return { ok: false, message: `${name} sorts by "${shownName(source.sort.by)}", which isn't one of its columns.` };
    const dir = source.sort.dir === 'desc' ? -1 : 1;
    const keyOf = (g: number): GroupKey => (by < specs.length ? (grouping.keys[g]?.[by] ?? null) : (measures[by - specs.length]?.values[g] ?? null));
    await sortIndexes(order, (a, b) => {
      const x = keyOf(a);
      const y = keyOf(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      if (typeof x === 'string' || typeof y === 'string') return dir * compareCodeUnits(String(x), String(y));
      return dir * (Number(x) - Number(y));
    }, budget);
  }
  const limit = source.limit !== undefined && Number.isInteger(source.limit) && source.limit >= 0 ? Math.min(source.limit, DATA_ROWS_MAX) : DATA_ROWS_MAX;
  const kept = Math.min(groups, limit);
  const store = new ColumnStore(outColumns, Math.max(1, kept));
  for (let i = 0; i < kept; i += 1) {
    if ((i & TICK_MASK) === 0) await budget.tick();
    const g = order[i] as number;
    const keys = grouping.keys[g] ?? [];
    store.appendRow([...keys.map((key) => key as StoreValue), ...measures.map((measure) => measure.values[g] ?? null)]);
  }
  return { ok: true, table: { id: dataset.id, title: dataset.title, columns: outColumns, store, rowIds: null, hash } };
};

/** The selected rows a condition keeps. */
const keepWhere = async (table: DataTable, sel: Int32Array, cond: Cond, budget: Budget): Promise<Int32Array> => {
  const mask = await conditionMask(table, cond, sel, budget);
  const out = new Int32Array(sel.length);
  let kept = 0;
  for (let i = 0; i < sel.length; i += 1) if (mask[i] === 1) out[kept++] = sel[i] as number;
  return out.slice(0, kept);
};
