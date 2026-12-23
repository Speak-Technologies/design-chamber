// A live source's accepted rows (documentation/specs/phase-4-data-technical.md AD-D3, AD-D11; phase-5-data-plan.md §4.4,
// T12): `.chamber/data/rows/<dataset>.json`, one file per dataset, and its record in the signed live.json. Web refreshes
// (`refresh.ts`) and the agent's rows (`ingest.ts`) write here.
//
// The rows are written first, then live.json with their sha256. A file whose bytes are not the recorded ones was changed
// by something else (or its record never landed) and is never drawn. When the record can't be written the old rows go
// back, so a full disk leaves the page as it was. Every path is built from a checked dataset id inside the page's own
// `.chamber`, refused through any link, so nothing that was fetched can land outside the item.

import path from 'node:path';
import { rm } from 'node:fs/promises';

import { ColumnStore, type StoreValue } from '../../shared/data/columns.ts';
import type { ScopeColumn } from '../../shared/data/formula/bind.ts';
import type { ReadColumn, ReadTable } from '../../shared/data/read/types.ts';
import { typeCell, type CellNote } from '../../shared/data/read/table-builder.ts';
import { DEFAULT_VALUE_CONTEXT, isoOfDay } from '../../shared/data/read/values.ts';
import { DATA_ROWS_SCHEMA, type CacheAge, type ColumnType, type DataId, type DataJson, type Dataset, type ReadOptions, type RowValue, type StoredRows } from '../../shared/data/types.ts';
import { DATA_ID_PATTERN } from '../../shared/limits.ts';
import { ApiError } from '../http.ts';
import { CHAMBER_REFUSED, ensureChamberFolder, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { ensurePlainFolder, FolderRefusedError, readPlainBytes, sha256Hex, statPlain } from './files.ts';
import { updateLive, type LiveDeps, type LiveRecord } from './live.ts';
import { setImmediateYield, type DatasetSource, type StoreLoad } from './store.ts';

/** Rows as JSON take more room than the 20 MB answer they came from: quotes, brackets and escapes. */
export const ROWS_FILE_BYTES_MAX = 80 * 1024 * 1024;
/** Rows turned into text, or into a table, between two yields. */
const ROWS_PER_TURN = 5_000;

export const CHANGED_OUTSIDE = 'This data changed outside Design Chamber. Refresh to load it again.';
export const ROWS_UNREADABLE = "The loaded rows can't be read. Refresh to load them again.";
export const ROWS_TOO_LARGE = 'The rows take too much room to keep in this page. Ask the source for fewer rows or columns.';
const ROWS_LINKED = "This page's folder for loaded rows is a link or not a folder, so Design Chamber won't write there. Ask the agent to remove it.";
const NO_ROOM = "There's no room left on the disk, so the old rows stay.";
const NOT_SAVED = "Couldn't save the new rows, so the old ones stay.";

export const rowsSegments = (dataset: DataId): string[] => ['.chamber', 'data', 'rows', `${dataset}.json`];

/** `currency` and `wall` (a date and time with no offset) are this build's own. */
type FileColumn = { name: string; type: ColumnType; currency?: string; wall?: true };
export type RowsFile = Omit<StoredRows, 'columns' | 'rows'> & { rows: RowValue[][]; columns: FileColumn[] };

/** What of a table is kept. */
export type RowsTable = Pick<ReadTable, 'store'> & { columns: readonly Pick<ReadColumn, 'name' | 'type' | 'currency' | 'noTimeZone'>[] };

const cellOf = (value: StoreValue, column: FileColumn): RowValue => {
  if (typeof value !== 'number') return value;
  if (column.type === 'date') return isoOfDay(value);
  if (column.type !== 'datetime') return value;
  const iso = new Date(value).toISOString();
  return column.wall === true ? iso.slice(0, -1) : iso;
};

export type AcceptMeta = {
  by: 'web' | 'agent';
  /** The approved text's hash the rows came from, or null when they named none. */
  hash: string | null;
  run: string | null;
  startedBy: string | null;
  verified: string | null;
  /** The history line's "by". */
  history: LiveRecord['history'][number]['by'];
  /** Every parameter value the rows were loaded with, defaults included; absent when they never said. Kept in the signed record. */
  params?: Record<string, string | number>;
  /** How the user had the answer read; kept in the signed record, so it outlives the rows file. */
  read?: ReadOptions;
};

/** The file's text, built a few thousand rows at a time so other requests keep moving. */
export const rowsText = async (dataset: DataId, table: RowsTable, meta: AcceptMeta, acceptedAt: string): Promise<string> => {
  const columns = table.columns.map((column): FileColumn => ({
    name: column.name,
    type: column.type,
    ...(column.currency === undefined ? {} : { currency: column.currency }),
    ...(column.noTimeZone === true ? { wall: true } : {}),
  }));
  const pieces: string[] = [];
  let size = 0;
  for (let row = 0; row < table.store.rowCount; row += 1) {
    const line = JSON.stringify(columns.map((column, col) => cellOf(table.store.value(row, col), column)));
    size += line.length + 2;
    if (size > ROWS_FILE_BYTES_MAX) throw new ApiError('invalid', ROWS_TOO_LARGE);
    pieces.push(line);
    if (row % ROWS_PER_TURN === ROWS_PER_TURN - 1) await setImmediateYield();
  }
  const rows = `[${pieces.join(',\n')}]`;
  const head = {
    schema: DATA_ROWS_SCHEMA,
    dataset,
    run: meta.run,
    ...(meta.hash === null ? {} : { queryHash: meta.hash }),
    ...(meta.params === undefined || Object.keys(meta.params).length === 0 ? {} : { params: meta.params }),
    ...(meta.verified === null ? {} : { verified: meta.verified }),
    columns,
    meta: { by: meta.by, acceptedAt, sha256: sha256Hex(rows) },
  };
  return `${JSON.stringify(head).slice(0, -1)},"rows":${rows}}\n`;
};

/** The dataset's file in real folders of this page: nothing is written through a link. `held`: rows waiting for the user. */
export const rowsTarget = async (dir: string, dataset: DataId, folder: 'rows' | 'held' = 'rows'): Promise<string> => {
  if (!DATA_ID_PATTERN.test(dataset)) throw new ApiError('bad-request', "That isn't a dataset name.");
  try {
    await ensureChamberFolder(dir);
    await ensurePlainFolder(await ensurePlainFolder(path.join(dir, '.chamber'), 'data'), folder);
  } catch (error) {
    if ((error instanceof Error && error.message === CHAMBER_REFUSED) || error instanceof FolderRefusedError) throw new ApiError('invalid', ROWS_LINKED);
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError('not-found', "This data page isn't there any more.");
    throw error;
  }
  return resolvePlainTarget(dir, ['.chamber', 'data', folder, `${dataset}.json`], { allowAbsent: true });
};

/**
 * Makes `table` the dataset's rows; the caller holds the page's lock and has checked that these rows may be shown.
 * `change` adds to the same live.json write (an approval recorded with its first rows). Refused with a sentence, and
 * then the old rows and their record are as they were.
 */
export const acceptRows = async (deps: LiveDeps, page: { slug: string; dir: string }, dataset: DataId, table: RowsTable, meta: AcceptMeta, change: (draft: LiveRecord) => void = () => undefined): Promise<void> => {
  const acceptedAt = new Date(deps.now()).toISOString();
  try {
    const bytes = Buffer.from(await rowsText(dataset, table, meta, acceptedAt), 'utf8');
    if (bytes.byteLength > ROWS_FILE_BYTES_MAX) throw new ApiError('invalid', ROWS_TOO_LARGE);
    const target = await rowsTarget(page.dir, dataset);
    const old = await readPlainBytes(page.dir, rowsSegments(dataset), ROWS_FILE_BYTES_MAX);
    await writeFileAtomic(target, bytes, { createDirs: false });
    try {
      await updateLive(deps, page.slug, page.dir, 'new rows', (draft) => {
        change(draft);
        draft.rows[dataset] = { sha256: sha256Hex(bytes), acceptedAt, by: meta.by, hash: meta.hash, run: meta.run, startedBy: meta.startedBy, verified: meta.verified, count: table.store.rowCount, ...(meta.read === undefined || Object.keys(meta.read).length === 0 ? {} : { read: meta.read }), ...(meta.params === undefined ? {} : { params: meta.params }) };
        draft.history.unshift({ at: acceptedAt, what: 'refreshed', dataset, by: meta.history });
        return true;
      });
    } catch (error) {
      await (old.kind === 'ok' ? writeFileAtomic(target, old.bytes, { createDirs: false }) : rm(target, { force: true })).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    deps.log.warn('data.rows-not-saved', { slug: page.slug, code: code ?? 'error' });
    throw new ApiError('internal', code === 'ENOSPC' || code === 'EDQUOT' ? NO_ROOM : NOT_SAVED);
  }
};

type Checked = { ok: true; bytes: Buffer } | { ok: false; message: string; outside: boolean };

/** The dataset's rows file, only when its bytes are the recorded ones. */
export const readAcceptedBytes = async (dir: string, dataset: DataId, record: LiveRecord['rows'][string]): Promise<Checked> => {
  const read = await readPlainBytes(dir, rowsSegments(dataset), ROWS_FILE_BYTES_MAX);
  if (read.kind === 'unreadable') return { ok: false, message: ROWS_UNREADABLE, outside: false };
  return read.kind === 'ok' && read.sha === record.sha256 ? { ok: true, bytes: read.bytes } : { ok: false, message: CHANGED_OUTSIDE, outside: true };
};

/** The rows as a table. A column whose type data.json changed since is typed again; the rest are taken as stored. */
export const rowsTable = async (dataset: Dataset, file: RowsFile, hash: string): Promise<Extract<StoreLoad, { ok: true }>> => {
  const columns = file.columns.map((stored): ScopeColumn & { stored: ColumnType } => {
    const declared = dataset.columns.find((one) => one.name.toLowerCase() === stored.name.toLowerCase());
    const type = declared?.type ?? stored.type;
    const currency = stored.currency ?? declared?.currency;
    return { name: stored.name, type, stored: stored.type, ...(type === 'money' && currency !== undefined ? { currency } : {}), ...(type === 'datetime' && stored.wall === true ? { noTimeZone: true } : {}) };
  });
  const notes: CellNote[] = columns.map(() => ({}));
  const store = new ColumnStore(columns);
  for (const [at, row] of file.rows.entries()) {
    store.appendRow(
      columns.map((column, col): StoreValue => {
        const value = row[col] ?? null;
        if (value === null || (column.type === column.stored && column.type !== 'date' && column.type !== 'datetime')) return value;
        const typed = typeCell(value, column.type, DEFAULT_VALUE_CONTEXT, column.currency, notes[col]);
        // A value that doesn't fit the new type is blank.
        return typeof typed === 'symbol' ? null : typed;
      }),
    );
    if (at % ROWS_PER_TURN === ROWS_PER_TURN - 1) await setImmediateYield();
  }
  return {
    ok: true,
    table: {
      id: dataset.id,
      title: dataset.title,
      columns: columns.map(({ stored, ...column }, col) => (column.type === 'datetime' && stored !== 'datetime' && notes[col]?.wall === true ? { ...column, noTimeZone: true } : column)),
      store,
      rowIds: null,
      hash,
    },
  };
};

/**
 * A live dataset's rows for the engine. The key follows the file (size, times, inode), the record and the columns. A file
 * that doesn't match is looked at once more after `again`: between the two writes of a refresh it is newer than its record.
 */
export const acceptedSource = async (keyPrefix: string, dir: string, dataset: Dataset, record: LiveRecord['rows'][string], again: () => Promise<LiveRecord>): Promise<{ source: DatasetSource; bytes: number | null }> => {
  const found = await statPlain(dir, rowsSegments(dataset.id));
  const shape = sha256Hex(JSON.stringify(dataset.columns.map((column) => [column.name, column.type, column.currency ?? null]))).slice(0, 16);
  const file = found.kind === 'ok' ? [found.size, found.mtimeMs, found.ctimeMs, found.ino].join('\u0000') : found.kind;
  const load = async (): Promise<StoreLoad> => {
    let sha = record.sha256;
    let read = await readAcceptedBytes(dir, dataset.id, record);
    if (!read.ok && read.outside) {
      const now = (await again()).rows[dataset.id];
      if (now !== undefined) {
        sha = now.sha256;
        read = await readAcceptedBytes(dir, dataset.id, now);
      }
    }
    // Safe: checked against the signed record, so this is what `rowsText` wrote.
    return read.ok ? rowsTable(dataset, JSON.parse(read.bytes.toString('utf8')) as RowsFile, `sha256:${sha}:${shape}`) : { ok: false, message: read.message, ...(read.outside ? { outside: true as const } : {}) };
  };
  return { source: { kind: 'table', key: `${keyPrefix}${dataset.id}\u0000${file}\u0000${record.sha256}\u0000${shape}`, dataset, load }, bytes: found.kind === 'ok' ? found.size : null };
};

const MINUTE = 60_000;
const CACHE_MS: Readonly<Record<CacheAge, number>> = { '15m': 15 * MINUTE, '1h': 60 * MINUTE, '6h': 360 * MINUTE, '1d': 1_440 * MINUTE, '1w': 10_080 * MINUTE, never: Infinity };

/** Older than its cache age: the source's own, the page's, data.json's, then an hour. Rows never loaded are older than any but "never". */
export const isStale = (definition: DataJson, live: Pick<LiveRecord, 'settings' | 'rows'>, dataset: DataId, now: number): boolean => {
  const age = CACHE_MS[live.settings.cacheAgeBySource[dataset] ?? live.settings.cacheAge ?? definition.cacheAge ?? '1h'];
  const record = live.rows[dataset];
  return age !== Infinity && (record === undefined || now - Date.parse(record.acceptedAt) > age);
};
