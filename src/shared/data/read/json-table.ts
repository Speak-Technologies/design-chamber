// The JSON table reader (phase-4-data-technical.md AD-D4 step 8). Three shapes: an array of objects (keys are the
// columns, in the order first seen), an array of arrays whose first row is the header, or an object holding one such
// array (at `jsonPath`, a dotted path of at most 8 keys, or its only array when no path is given).
//
// The text is prescanned for depth and size (`JsonPrescan`) as it arrives, before `JSON.parse` builds anything. Keys are
// only ever read with `Object.hasOwn` and `Object.keys`, so `__proto__` and `constructor` are ordinary column names and
// nothing inherited is ever read as a value. A duplicate key in one object keeps its last value, as `JSON.parse` does.
// A nested object or array where a cell should be is a bad value.

import { DATA_CELL_CHARS_MAX, DATA_COLUMNS_MAX, DATA_DATASET_CELLS_MAX, DATA_ROWS_MAX } from '../../limits.ts';
import { fileBytesMax, JSON_NOT_TABLE, refuseCells, refuseColumns, refuseEmpty, refuseNotJson, refuseRows } from './bytes.ts';
import { JsonPrescan } from './json-prescan.ts';
import { TextStream } from './stream-text.ts';
import { OVERLONG, TableBuilder, type Cell, type RowSink, type StreamMeta, type TableBuilderOptions } from './table-builder.ts';
import type { ByteSource, ReadFileOptions, ReadRefusal, ReadResult } from './types.ts';

/** Segments in a `jsonPath`. */
export const JSON_PATH_SEGMENTS_MAX = 8;
const JSON_PATH_PATTERN = /^[^.\s][^.]{0,119}(?:\.[^.\s][^.]{0,119}){0,7}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** True when `path` is a dotted path the reader takes (1 to 8 non-empty keys of at most 120 characters). */
export const isJsonPath = (path: unknown): path is string => typeof path === 'string' && path.length <= 1000 && JSON_PATH_PATTERN.test(path);

/** The array a table lives in, or the reason there is none. */
export const findRowsArray = (root: unknown, jsonPath?: string): unknown[] | null => {
  if (Array.isArray(root)) return jsonPath === undefined ? root : null;
  if (!isRecord(root)) return null;
  if (jsonPath !== undefined) {
    if (!isJsonPath(jsonPath)) return null;
    let at: unknown = root;
    for (const key of jsonPath.split('.')) {
      if (!isRecord(at) || !Object.hasOwn(at, key)) return null;
      at = at[key];
    }
    return Array.isArray(at) ? at : null;
  }
  let found: unknown[] | null = null;
  for (const key of Object.keys(root)) {
    const value = root[key];
    if (!Array.isArray(value)) continue;
    if (found !== null) return null;
    found = value;
  }
  return found;
};

/** One JSON value as a cell: scalars as they are, a long string or anything nested as unreadable. */
const toCell = (value: unknown): Cell => {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : OVERLONG;
  if (typeof value === 'string') return value.length > DATA_CELL_CHARS_MAX ? OVERLONG : value;
  return OVERLONG;
};

/**
 * Feeds a parsed JSON value to a builder. Every cap is checked from the array's length and the key count before a row
 * is built.
 */
export const jsonValueToRows = (root: unknown, builder: RowSink, name: string, jsonPath?: string): ReadRefusal | null => {
  const rows = findRowsArray(root, jsonPath);
  if (rows === null) return JSON_NOT_TABLE;
  if (rows.length === 0) return refuseEmpty(name);
  const first = rows[0];
  if (isRecord(first)) {
    if (rows.length > DATA_ROWS_MAX) return refuseRows(name);
    const keys = new Map<string, number>();
    for (const row of rows) {
      if (!isRecord(row)) continue;
      for (const key of Object.keys(row)) {
        if (keys.has(key)) continue;
        if (keys.size >= DATA_COLUMNS_MAX) return refuseColumns(name);
        keys.set(key, keys.size);
      }
    }
    if (rows.length * keys.size > DATA_DATASET_CELLS_MAX) return refuseCells(name);
    const header = [...keys.keys()];
    const refused = builder.add(header);
    if (refused !== null) return refused;
    for (const row of rows) {
      const cells: Cell[] = isRecord(row) ? header.map((key) => (Object.hasOwn(row, key) ? toCell(row[key]) : null)) : [];
      const stop = builder.add(cells);
      if (stop !== null) return stop;
    }
    return null;
  }
  if (Array.isArray(first)) {
    if (first.length > DATA_COLUMNS_MAX) return refuseColumns(name);
    if (rows.length - 1 > DATA_ROWS_MAX) return refuseRows(name);
    if ((rows.length - 1) * first.length > DATA_DATASET_CELLS_MAX) return refuseCells(name);
    const header: Cell[] = first.map((cell) => {
      const value = toCell(cell);
      return value === null || value === OVERLONG ? '' : String(value);
    });
    const refused = builder.add(header);
    if (refused !== null) return refused;
    for (let n = 1; n < rows.length; n += 1) {
      const row = rows[n];
      // Only the first row's width plus one is ever copied: a longer row is ragged either way.
      const cells: Cell[] = Array.isArray(row) ? row.slice(0, first.length + 1).map(toCell) : [];
      const stop = builder.add(cells);
      if (stop !== null) return stop;
    }
    return null;
  }
  return JSON_NOT_TABLE;
};

/** How a JSON file's rows are built into a table: the header is always the keys or the first row. */
export const jsonBuilder = (options: ReadFileOptions): TableBuilderOptions => ({
  name: options.name,
  delimiter: null,
  header: true,
  ...(options.read?.decimal === undefined ? {} : { decimal: options.read.decimal }),
  ...(options.read?.dateOrder === undefined ? {} : { dateOrder: options.read.dateOrder }),
  ...(options.localeDateOrder === undefined ? {} : { localeDateOrder: options.localeDateOrder }),
  ...(options.columns === undefined ? {} : { hints: options.columns }),
});

/** A JSON file decoded, prescanned and parsed, with what its stream found; or why it can't be. */
export const readJsonRoot = async (source: ByteSource, options: ReadFileOptions): Promise<{ ok: true; root: unknown; meta: StreamMeta } | { ok: false; refusal: ReadRefusal }> => {
  const opened = await TextStream.open(source, {
    name: options.name,
    maxBytes: fileBytesMax('json'),
    ...(options.declaredBytes === undefined ? {} : { declaredBytes: options.declaredBytes }),
    ...(options.read?.encoding === undefined ? {} : { encoding: options.read.encoding }),
    ...(options.yieldBetweenChunks === undefined ? {} : { yieldBetweenChunks: options.yieldBetweenChunks }),
  });
  if (!opened.ok) return { ok: false, refusal: opened.refusal };
  const stream = opened.stream;
  const scan = new JsonPrescan();
  const pieces: string[] = [];
  for (;;) {
    const piece = await stream.next();
    if (piece === null) break;
    if (scan.push(piece) !== null) {
      await stream.close();
      return { ok: false, refusal: JSON_NOT_TABLE };
    }
    pieces.push(piece);
  }
  if (stream.refusal !== null) return { ok: false, refusal: stream.refusal };
  let root: unknown;
  try {
    root = JSON.parse(pieces.join(''));
  } catch {
    return { ok: false, refusal: refuseNotJson(options.name) };
  }
  pieces.length = 0;
  return { ok: true, root, meta: { encoding: stream.encoding, encodingNote: stream.note, bytes: stream.bytes } };
};

/** Reads a JSON file into a typed table (`readJsonRoot`, then its rows into a `TableBuilder`). */
export const readJsonTable = async (source: ByteSource, options: ReadFileOptions & { jsonPath?: string }): Promise<ReadResult> => {
  const read = await readJsonRoot(source, options);
  if (!read.ok) return { ok: false, refusal: read.refusal };
  const builder = new TableBuilder(jsonBuilder(options));
  const refused = jsonValueToRows(read.root, builder, options.name, options.jsonPath);
  if (refused !== null) return { ok: false, refusal: refused };
  return builder.finish(read.meta);
};
