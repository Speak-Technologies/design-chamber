// One entry for a file source (phase-4-data-technical.md AD-D4): the reader its name asks for, after the size cap.
// `.xlsx` is read by the service's own workbook reader (AD-D5, `src/service/data/xlsx/**`), never here.

import { DATA_DATASET_CELLS_MAX, DATA_ROWS_MAX } from '../../limits.ts';
import { checkFileBytes, refuseRows, sourceFormat } from './bytes.ts';
import { delimitedBuilder, readDelimited, tokenizeDelimited } from './csv.ts';
import { jsonBuilder, jsonValueToRows, readJsonRoot, readJsonTable } from './json-table.ts';
import { TableBuilder, type Cell, type StreamMeta, type TableBuilderOptions } from './table-builder.ts';
import type { ByteSource, ColumnHint, ReadFileOptions, ReadRefusal, ReadResult } from './types.ts';

export const readSourceFile = async (source: ByteSource, options: ReadFileOptions & { jsonPath?: string }): Promise<ReadResult> => {
  const format = sourceFormat(options.name);
  if (!format.ok) return { ok: false, refusal: format.refusal };
  if (format.format === 'xlsx') return { ok: false, refusal: { code: 'format', message: 'Save it as CSV first, then add it.' } };
  if (options.declaredBytes !== undefined) {
    const refused = checkFileBytes(options.name, options.declaredBytes, format.format);
    if (refused !== null) return { ok: false, refusal: refused };
  }
  if (format.format === 'json') return readJsonTable(source, options);
  return readDelimited(source, { ...options, tab: format.format === 'tab' });
};

/**
 * A file split into rows once (`parseSourceFile`), to be typed with any column types (`typeSourceTable`): the import
 * preview parses again only when a read option changes (the delimiter, the header, the encoding, the decimal mark, the
 * date order), never for a column type. `rows` are every row a reader would have given its table, as split; `refusal`
 * is what stopped the file after them, if anything did.
 */
export type ParsedSource = {
  name: string;
  rows: (readonly Cell[])[];
  refusal: ReadRefusal | null;
  /** How the rows are built (the read options), null when the file was refused before its first row. */
  builder: TableBuilderOptions | null;
  /** What the stream found, null when the file did not end well. */
  meta: StreamMeta | null;
};

/** The recorder's own stop: enough rows that the builder refuses before the last of them (not a refusal itself). */
const ENOUGH: ReadRefusal = { code: 'too-many-rows', message: '' };

/**
 * Decodes and splits a file into rows, the read options applied and no column typed. Refusals are those
 * `readSourceFile` gives, at the same point: one from the bytes or the tokenizer is kept after the rows read before it,
 * and the caps are the builder's, met again when the rows are typed. A file far past the row or cell cap is not split
 * past the row where the builder will refuse it.
 */
export const parseSourceFile = async (source: ByteSource, options: Omit<ReadFileOptions, 'columns'> & { jsonPath?: string }): Promise<ParsedSource> => {
  const name = options.name;
  const refused = (refusal: ReadRefusal): ParsedSource => ({ name, rows: [], refusal, builder: null, meta: null });
  const format = sourceFormat(name);
  if (!format.ok) return refused(format.refusal);
  if (format.format === 'xlsx') return refused({ code: 'format', message: 'Save it as CSV first, then add it.' });
  if (options.declaredBytes !== undefined) {
    const tooBig = checkFileBytes(name, options.declaredBytes, format.format);
    if (tooBig !== null) return refused(tooBig);
  }
  const rows: (readonly Cell[])[] = [];
  if (format.format === 'json') {
    const read = await readJsonRoot(source, options);
    if (!read.ok) return refused(read.refusal);
    // The reader checks the rows, columns and cells against the caps from the array before a row is made.
    const refusal = jsonValueToRows(read.root, { add: (row) => (rows.push(row), null) }, name, options.jsonPath);
    return { name, rows, refusal, builder: jsonBuilder(options), meta: refusal === null ? read.meta : null };
  }
  let builder: TableBuilderOptions | null = null;
  let bound = Infinity;
  const done = await tokenizeDelimited(source, { ...options, tab: format.format === 'tab' }, (delimiter) => {
    builder = delimitedBuilder(options, delimiter);
    return {
      add: (row) => {
        // Past this many rows the builder has refused, whichever row is the header: the rest of the file is not split.
        if (rows.length === 0) bound = Math.min(DATA_ROWS_MAX, Math.floor(DATA_DATASET_CELLS_MAX / Math.max(1, row.length))) + 2;
        rows.push(row);
        return rows.length >= bound ? ENOUGH : null;
      },
    };
  });
  if (done.ok) return { name, rows, refusal: null, builder, meta: done.meta };
  return { name, rows, refusal: done.refusal === ENOUGH ? null : done.refusal, builder, meta: null };
};

/**
 * A parsed file typed into a table with `columns` (the agent's or the user's types): what `readSourceFile` gives with
 * the same options and columns. The rows are only read, so one parse can be typed again and again.
 */
export const typeSourceTable = (parsed: ParsedSource, columns?: readonly ColumnHint[]): ReadResult => {
  if (parsed.builder !== null) {
    const builder = new TableBuilder({ ...parsed.builder, hints: columns ?? [] });
    for (const row of parsed.rows) {
      const refused = builder.add(row);
      if (refused !== null) return { ok: false, refusal: refused };
    }
    if (parsed.refusal === null && parsed.meta !== null) return builder.finish(parsed.meta);
  }
  // A file the recorder stopped is always refused by its rows above; this is only a floor.
  return { ok: false, refusal: parsed.refusal ?? refuseRows(parsed.name) };
};
