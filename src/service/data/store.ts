// The service's dataset store (documentation/specs/phase-4-data-technical.md AD-D4, AD-D7): read datasets kept in
// memory, so a query after the first costs no read. A file is read through D1a's readers, a chunk at a time with a
// yield to the event loop between chunks (a 50 MB file never holds the service), and hashed as it is read, so the
// engine's memo is keyed by the file's content. Kept by the caller's key (path, size and time), least recently used
// first out once the tables pass `DATA_CACHE_BYTES_MAX`; two loads of one key at once share one read. Never throws.
//
// The store opens nothing itself: the caller (the data routes, WP-D1d) resolves every path inside the designs root
// and hands over a way to open the bytes.

import { createHash } from 'node:crypto';

import { DATA_CACHE_BYTES_MAX } from '../../shared/limits.ts';
import { sourceFormat } from '../../shared/data/read/bytes.ts';
import { readSourceFile } from '../../shared/data/read/source.ts';
import type { ByteSource, ColumnHint } from '../../shared/data/read/types.ts';
import { tableFromRead } from '../../shared/data/query/build.ts';
import type { DataTable } from '../../shared/data/query/table.ts';
import type { Dataset, ReadOptions } from '../../shared/data/types.ts';
import { readXlsx, typeXlsxTable } from './xlsx/sheet.ts';
import { bytesSource } from './xlsx/zip-read.ts';

export type DatasetSource =
  /** A file in `sources/` (or a rows file): `key` changes whenever its bytes may have (path, size and time). */
  | {
      kind: 'file';
      key: string;
      dataset: Dataset;
      /** The file's name, for the reader's format and its sentences. */
      name: string;
      size: number;
      open: () => ByteSource;
      read?: ReadOptions;
      jsonPath?: string;
      localeDateOrder?: 'dmy' | 'mdy';
    }
  /** Rows the caller turns into a table itself (saved rows, accepted rows): `key` is their content hash. */
  | { kind: 'table'; key: string; dataset: Dataset; load: () => Promise<StoreLoad> };

/** `outside`: accepted rows whose bytes are not the ones this service wrote. */
export type StoreLoad = { ok: true; table: DataTable } | { ok: false; message: string; outside?: true };

export type DataStore = {
  load: (source: DatasetSource) => Promise<StoreLoad>;
  /** Forgets every table whose key starts with `prefix` (a page's folder), or all of them. */
  drop: (prefix?: string) => void;
  stats: () => { entries: number; bytes: number };
};

export type DataStoreOptions = {
  maxBytes?: number;
  /** Awaited between file chunks; the service passes `setImmediate`. */
  yieldNow?: () => Promise<void>;
};

export const setImmediateYield = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** About how much memory a table holds: its arrays and its text. */
export const tableBytes = (table: DataTable): number => {
  let bytes = 256;
  const rows = table.store.rowCount;
  for (let col = 0; col < table.store.columnCount; col += 1) {
    const column = table.store.column(col);
    if (column === null) continue;
    bytes += column.values.byteLength > 0 ? Math.max(column.values.byteLength, rows) : 0;
    if (column.type === 'text') for (const entry of column.dictionary) bytes += 48 + entry.length * 2;
  }
  if (table.rowIds !== null) bytes += table.rowIds.length * 64;
  for (const line of table.fileText ?? []) for (const cell of line) bytes += 16 + cell.length * 2;
  return bytes;
};

/** The reader is fed at most this many bytes at a time, so each step between yields stays short. */
export const STORE_CHUNK_BYTES = 64 * 1024;

/** The file's bytes, hashed as they go by and cut into pieces of at most `STORE_CHUNK_BYTES`. */
const hashing = (source: ByteSource, hash: ReturnType<typeof createHash>): AsyncIterable<Uint8Array> => ({
  async *[Symbol.asyncIterator]() {
    for await (const chunk of source) {
      hash.update(chunk);
      for (let at = 0; at < chunk.length; at += STORE_CHUNK_BYTES) yield chunk.subarray(at, at + STORE_CHUNK_BYTES);
    }
  },
});

const sheetOf = (source: DatasetSource & { kind: 'file' }): string | undefined => {
  const fileSource = source.dataset.source;
  return fileSource.kind === 'file' ? fileSource.sheet : undefined;
};

/**
 * How a file is read: its read options, JSON path, the computer's date order, its sheet and the column types asked
 * for. Two reads of the same bytes that differ in any of these give different tables, so it is part of the cache key
 * and of the table's hash (AD-D4 step 7).
 */
const howRead = (source: DatasetSource & { kind: 'file' }): string =>
  createHash('sha256')
    .update(JSON.stringify([source.read ?? null, source.jsonPath ?? null, source.localeDateOrder ?? null, source.name, source.dataset.columns.map((column) => [column.name, column.type, column.currency ?? null]), sheetOf(source) ?? null]))
    .digest('hex');

const readWorkbookFile = async (source: DatasetSource & { kind: 'file' }, yieldNow: () => Promise<void>): Promise<StoreLoad> => {
  const hash = createHash('sha256');
  const chunks: Buffer[] = [];
  for await (const chunk of source.open()) {
    hash.update(chunk);
    chunks.push(Buffer.from(chunk));
  }
  const sheet = sheetOf(source);
  const parsed = await readXlsx(bytesSource(Buffer.concat(chunks)), {
    name: source.name,
    ...(sheet === undefined ? {} : { sheet }),
    ...(source.read === undefined ? {} : { read: source.read }),
    ...(source.localeDateOrder === undefined ? {} : { localeDateOrder: source.localeDateOrder }),
    yieldTurn: yieldNow,
  });
  if (!parsed.ok) return { ok: false, message: parsed.refusal.message };
  if (parsed.parsed.refusal !== null) return { ok: false, message: parsed.parsed.refusal.message };
  const columns: ColumnHint[] = source.dataset.columns.map((column) => ({ name: column.name, type: column.type, ...(column.currency === undefined ? {} : { currency: column.currency }) }));
  const typed = await typeXlsxTable(parsed.parsed, columns, yieldNow);
  if (!typed.ok) return { ok: false, message: typed.refusal.message };
  hash.update(howRead(source));
  return { ok: true, table: tableFromRead(source.dataset, typed.table, `sha256:${hash.digest('hex')}`) };
};

const readFile = async (source: DatasetSource & { kind: 'file' }, yieldNow: () => Promise<void>): Promise<StoreLoad> => {
  const format = sourceFormat(source.name);
  if (format.ok && format.format === 'xlsx') return readWorkbookFile(source, yieldNow);
  const hash = createHash('sha256');
  const columns: ColumnHint[] = source.dataset.columns.map((column) => ({ name: column.name, type: column.type, ...(column.currency === undefined ? {} : { currency: column.currency }) }));
  const result = await readSourceFile(hashing(source.open(), hash), {
    name: source.name,
    declaredBytes: source.size,
    columns,
    yieldBetweenChunks: yieldNow,
    ...(source.read === undefined ? {} : { read: source.read }),
    ...(source.jsonPath === undefined ? {} : { jsonPath: source.jsonPath }),
    ...(source.localeDateOrder === undefined ? {} : { localeDateOrder: source.localeDateOrder }),
  });
  if (!result.ok) return { ok: false, message: result.refusal.message };
  hash.update(howRead(source));
  return { ok: true, table: tableFromRead(source.dataset, result.table, `sha256:${hash.digest('hex')}`) };
};

export const createDataStore = (options: DataStoreOptions = {}): DataStore => {
  const maxBytes = Math.max(0, options.maxBytes ?? DATA_CACHE_BYTES_MAX);
  const yieldNow = options.yieldNow ?? setImmediateYield;
  const kept = new Map<string, { table: DataTable; bytes: number }>();
  const loading = new Map<string, Promise<StoreLoad>>();
  let total = 0;

  const evict = (): void => {
    for (const [key, entry] of kept) {
      if (total <= maxBytes) break;
      kept.delete(key);
      total -= entry.bytes;
    }
  };

  const load = async (source: DatasetSource): Promise<StoreLoad> => {
    const id = `${source.kind}\u0000${source.dataset.id}\u0000${source.key}\u0000${source.kind === 'file' ? howRead(source) : ''}`;
    const hit = kept.get(id);
    if (hit !== undefined) {
      kept.delete(id);
      kept.set(id, hit);
      return { ok: true, table: { ...hit.table, id: source.dataset.id, title: source.dataset.title } };
    }
    const running = loading.get(id);
    if (running !== undefined) return running;
    const task = (async (): Promise<StoreLoad> => {
      try {
        const loaded = source.kind === 'file' ? await readFile(source, yieldNow) : await source.load();
        if (loaded.ok) {
          const bytes = tableBytes(loaded.table);
          if (bytes <= maxBytes) {
            kept.set(id, { table: loaded.table, bytes });
            total += bytes;
            evict();
          }
        }
        return loaded;
      } catch {
        return { ok: false, message: "the file couldn't be read" };
      } finally {
        loading.delete(id);
      }
    })();
    loading.set(id, task);
    return task;
  };

  return {
    load,
    drop: (prefix) => {
      for (const [key, entry] of kept) {
        // The whole source key: everything after the kind and the dataset id (a page's keys hold NULs themselves).
        const sourceKey = key.split('\u0000').slice(2).join('\u0000');
        if (prefix === undefined || sourceKey.startsWith(prefix)) {
          kept.delete(key);
          total -= entry.bytes;
        }
      }
    },
    stats: () => ({ entries: kept.size, bytes: total }),
  };
};
