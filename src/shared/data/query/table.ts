// A dataset as the query layer reads it (documentation/specs/phase-4-data-technical.md AD-D7): its columns (names
// and types as the store holds them, with a money column's currency), the columnar store, saved row ids when it is a
// saved dataset, and a content hash the engine keys its memo on. Pure.

import type { ColumnStore, StoreValue } from '../columns.ts';
import type { ScopeColumn, ScopeDataset } from '../formula/bind.ts';
import type { DataId, RowValue } from '../types.ts';

export type DataTable = {
  id: DataId;
  title: string;
  columns: readonly ScopeColumn[];
  store: ColumnStore;
  /** A saved dataset's row ids (`s_...`), in store order; null for every other source. */
  rowIds: readonly string[] | null;
  /** A saved dataset's file sha256 ('' when there is no file yet); absent for every other source. */
  savedSha?: string;
  /** Identifies the rows: the source file's SHA-256, or a hash of what the table was built from. */
  hash: string;
  /**
   * A delimited text file's first `DATA_PREVIEW_ROWS` rows as the file wrote them ("10.00", "20/12/2026"), in store row
   * and column order, each cell cleaned and cut at 200 characters (the reader's preview). Absent for any other source.
   */
  fileText?: readonly (readonly string[])[];
};

export const scopeOf = (table: DataTable): ScopeDataset => ({ id: table.id, title: table.title, columns: table.columns });

/** All of a table's rows, as a selection. */
export const allRows = (table: DataTable): Int32Array => {
  const out = new Int32Array(table.store.rowCount);
  for (let i = 0; i < out.length; i += 1) out[i] = i;
  return out;
};

/** A stored value as a result cell (dates stay day numbers, yes/no booleans). */
export const cellValue = (value: StoreValue): RowValue => value;

/** The id a table row carries for tracing: the saved row id, else `#<row>`. */
export const rowIdOf = (table: DataTable, row: number): string => table.rowIds?.[row] ?? `#${row}`;

/** The row a table row id names, or -1. */
export const rowOfId = (table: DataTable, id: string): number => {
  if (table.rowIds !== null) return table.rowIds.indexOf(id);
  if (!/^#[0-9]{1,7}$/.test(id)) return -1;
  const row = Number(id.slice(1));
  return row < table.store.rowCount ? row : -1;
};
