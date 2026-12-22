// One sheet of a workbook as rows (AD-D5), the values only. A formula is never read, its saved value is. The rows come
// out as the `ParsedSource` the CSV preview uses, so `typeSourceTable` builds the table with the same types, caps and
// counts. A date is written as ISO text, an error cell reads as a value that couldn't be read, and rows with nothing in
// them are left out, as blank lines are in a CSV.

import { setImmediate as nextTurn } from 'node:timers/promises';

import { checkFileBytes, refuseCells, refuseColumns, refuseRows } from '../../../shared/data/read/bytes.ts';
import { typeSourceTable, type ParsedSource } from '../../../shared/data/read/source.ts';
import { OVERLONG, TableBuilder, type Cell } from '../../../shared/data/read/table-builder.ts';
import type { ColumnHint, ReadFileOptions, ReadRefusal, ReadResult } from '../../../shared/data/read/types.ts';
import { daysFromCivil, isoOfDay } from '../../../shared/data/read/values.ts';
import { DATA_CELL_CHARS_MAX, DATA_COLUMNS_MAX, DATA_DATASET_CELLS_MAX, DATA_ROWS_MAX } from '../../../shared/limits.ts';
import { stylesHandler, type NumberKind } from './styles.ts';
import type { XmlHandler } from './xml.ts';
import { openWorkbook, readXml, type ReadContext, type WorkbookSheet } from './workbook.ts';
import { XLSX_DAMAGED, XLSX_LIMITS, XLSX_NOT_WORKBOOK, XLSX_OLD_OR_PASSWORD, XLSX_TOO_BIG, XlsxRefused, ZipArchive, type XlsxLimits, type ZipSource } from './zip-read.ts';

/** `rows` and `columns` are what the sheet says about itself (its `dimension`), for the picker only; null if unsaid. */
export type XlsxSheet = { name: string; hidden: boolean; rows: number | null; columns: number | null };

export type XlsxResult =
  | { ok: true; sheets: XlsxSheet[]; sheet: string; parsed: ParsedSource }
  /** `sheets` is there when the workbook's list was read, so another sheet can still be picked. */
  | { ok: false; refusal: ReadRefusal; sheets?: XlsxSheet[] };

export type XlsxOptions = Pick<ReadFileOptions, 'name' | 'read' | 'localeDateOrder'> & {
  /** A name from `sheets`. Left out: the first visible sheet. */
  sheet?: string;
  limits?: Partial<XlsxLimits>;
  yieldTurn?: () => Promise<void>;
  /** Told each archive entry as it is opened (tests). */
  onEntry?: (name: string) => void;
};

/** Excel's last column, XFD. */
const SHEET_COLUMNS = 16_384;
const DAY_SECONDS = 86_400;
/** 9999-12-31 as a 1900 serial. */
const SERIAL_MAX = 2_958_465;
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** The 0-based column of a reference such as `AB12`, or null. */
const columnOf = (ref: string): number | null => {
  let column = 0;
  let n = 0;
  for (; n < ref.length && n < 4; n += 1) {
    const code = ref.charCodeAt(n);
    if (code < 65 || code > 90) break;
    column = column * 26 + (code - 64);
  }
  return n === 0 || column > SHEET_COLUMNS ? null : column - 1;
};

const pad = (value: number): string => String(value).padStart(2, '0');

const clock = (seconds: number): string => `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;

/** A date-formatted serial as ISO text. A date the calendar doesn't have (and 1900-02-29) can't be read. */
export const serialValue = (serial: number, kind: NumberKind, date1904: boolean): Cell => {
  if (kind === 'number') return serial;
  if (kind === 'time' && (serial < 0 || serial >= 1)) return serial;
  if (!(serial >= 0 && serial <= SERIAL_MAX)) return OVERLONG;
  const total = Math.round(serial * DAY_SECONDS);
  const day = Math.floor(total / DAY_SECONDS);
  const seconds = total % DAY_SECONDS;
  if (kind === 'time') return clock(seconds);
  // Excel counts a 29 February 1900 that never was: serials below it are one day later than the rest.
  if (!date1904 && (day === 60 || day === 0)) return day === 0 ? clock(seconds) : OVERLONG;
  const epoch = date1904 ? daysFromCivil(1904, 1, 1) : daysFromCivil(1899, 12, day < 60 ? 31 : 30);
  if (epoch + day > daysFromCivil(9999, 12, 31)) return OVERLONG;
  const date = isoOfDay(epoch + day);
  return seconds === 0 ? date : `${date}T${clock(seconds)}`;
};

/** OOXML writes characters XML can't hold as `_x000D_`. */
const unescapeCells = (text: string): string => (text.includes('_x') ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))) : text);

/** The text of an element that may be cut into pieces, never held past `DATA_CELL_CHARS_MAX`. */
class Collected {
  private parts: string[] = [];
  private length = 0;
  private over = false;

  add(piece: string): void {
    if (this.over) return;
    this.length += piece.length;
    // Room for the `_xHHHH_` escapes, which shrink.
    if (this.length > DATA_CELL_CHARS_MAX * 7) {
      this.over = true;
      this.parts = [];
    } else this.parts.push(piece);
  }

  take(): Cell {
    const text = this.over ? null : unescapeCells(this.parts.join(''));
    this.parts = [];
    this.length = 0;
    this.over = false;
    return text === null || text.length > DATA_CELL_CHARS_MAX ? OVERLONG : text;
  }
}

/** The text runs of a shared or inline string: `t`, or `r/t`; phonetic guides (`rPh`) are not part of it. */
const textRuns = (into: Collected): { open(name: string): void; close(name: string): void; text(piece: string): void } => {
  let phonetic = 0;
  let inText = false;
  return {
    open(name) {
      if (name === 'rPh') phonetic += 1;
      else if (name === 't') inText = phonetic === 0;
    },
    close(name) {
      if (name === 'rPh') phonetic -= 1;
      else if (name === 't') inText = false;
    },
    text(piece) {
      if (inText) into.add(piece);
    },
  };
};

const sharedStrings = async (context: ReadContext): Promise<Cell[]> => {
  const out: Cell[] = [];
  if (!context.zip.has('xl/sharedStrings.xml')) return out;
  const collected = new Collected();
  const runs = textRuns(collected);
  let chars = 0;
  await readXml(context, 'xl/sharedStrings.xml', {
    open: (name) => runs.open(name),
    close(name) {
      runs.close(name);
      if (name !== 'si') return;
      const value = collected.take();
      if (typeof value === 'string') chars += value.length;
      if (out.length + 1 > context.limits.sharedStrings || chars > context.limits.sharedChars) throw new XlsxRefused(XLSX_TOO_BIG);
      out.push(value);
    },
    text: (piece) => runs.text(piece),
  });
  return out;
};

/** A `dimension` such as `A1:D20` as a size. */
const sizeOf = (ref: string): { rows: number; columns: number } | null => {
  const match = /^([A-Z]{1,3})([0-9]{1,7}):([A-Z]{1,3})([0-9]{1,7})$/.exec(ref);
  if (match === null) return null;
  const first = columnOf(match[1] ?? '');
  const last = columnOf(match[3] ?? '');
  const rows = Number(match[4]) - Number(match[2]) + 1;
  return first === null || last === null || last < first || rows < 1 ? null : { rows, columns: last - first + 1 };
};

/** Reads only the head of a sheet that wasn't picked. A sheet that can't be read has no size. */
const headSize = async (context: ReadContext, sheet: WorkbookSheet): Promise<{ rows: number; columns: number } | null> => {
  let size: { rows: number; columns: number } | null = null;
  let done = false;
  try {
    await readXml(
      context,
      sheet.entry,
      {
        open(name, attrs) {
          if (name === 'dimension') size = sizeOf(attrs.get('ref') ?? '');
          if (name === 'dimension' || name === 'sheetData') done = true;
        },
        close() {},
        text() {},
      },
      () => done,
    );
  } catch (error) {
    if (!(error instanceof XlsxRefused)) throw error;
    return null;
  }
  return size;
};

type Rows = { rows: Cell[][]; size: { rows: number; columns: number } | null; refusal: ReadRefusal | null };

/** The sheet's rows, padded to one width, blank rows and leading blank columns left out. Caps stop it early. */
const sheetRows = async (context: ReadContext, sheet: WorkbookSheet, name: string, date1904: boolean, kinds: readonly NumberKind[], strings: readonly Cell[]): Promise<Rows> => {
  const rows: { at: number; values: Cell[] }[] = [];
  let size: Rows['size'] = null;
  let width = 0;
  let leftmost = DATA_COLUMNS_MAX;
  // One scratch row, copied out as just the span it used: a lone value far to the right never costs a wide array.
  const scratch: Cell[] = new Array<Cell>(DATA_COLUMNS_MAX).fill(null);
  let inRow = false;
  let low = DATA_COLUMNS_MAX;
  let high = -1;
  let cell: { column: number; type: string; style: number } | null = null;
  let previous = -1;
  let inValue = false;
  let inInline = false;
  let hasValue = false;
  const value = new Collected();
  const inline = new Collected();
  const runs = textRuns(inline);
  let refusal: ReadRefusal | null = null;
  let seenData = false;

  const cellValue = (type: string, style: number): Cell => {
    if (type === 'inlineStr') return inline.take();
    const raw = value.take();
    if (!hasValue) return null;
    if (type === 'e' || raw === OVERLONG || typeof raw !== 'string') return OVERLONG;
    if (type === 'str' || type === 'd') return raw;
    if (type === 'b') return raw.trim() === '1' || raw.trim() === 'true';
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    if (type === 's') {
      const index = /^[0-9]{1,7}$/.test(trimmed) ? Number(trimmed) : -1;
      const shared = strings[index];
      if (shared === undefined) throw new XlsxRefused(XLSX_DAMAGED);
      return shared;
    }
    const number = trimmed.length <= 64 && NUMBER.test(trimmed) ? Number(trimmed) : NaN;
    return Number.isFinite(number) ? serialValue(number, kinds[style] ?? 'number', date1904) : OVERLONG;
  };

  const handler: XmlHandler = {
    open(tag, attrs) {
      if (tag === 'dimension') size = sizeOf(attrs.get('ref') ?? '');
      else if (tag === 'sheetData') seenData = true;
      else if (tag === 'row') {
        inRow = true;
        previous = -1;
      } else if (tag === 'c' && inRow) {
        const ref = attrs.get('r');
        const column = ref === undefined ? previous + 1 : columnOf(ref);
        if (column === null) throw new XlsxRefused(XLSX_DAMAGED);
        previous = column;
        cell = { column, type: attrs.get('t') ?? 'n', style: Number(attrs.get('s') ?? 0) };
        hasValue = false;
        value.take();
        inline.take();
      } else if (cell !== null && tag === 'v') {
        inValue = true;
        hasValue = true;
      } else if (cell !== null && tag === 'is') inInline = true;
      else if (inInline) runs.open(tag);
    },
    close(tag) {
      if (tag === 'v') inValue = false;
      else if (tag === 'is') inInline = false;
      else if (tag === 'c' && cell !== null) {
        const read = cellValue(cell.type, cell.style);
        if (read !== null && read !== '') {
          // A styled but empty cell far to the right is nothing; a value there is a column too many.
          if (cell.column >= DATA_COLUMNS_MAX) refusal = refuseColumns(name);
          else {
            scratch[cell.column] = read;
            low = Math.min(low, cell.column);
            high = Math.max(high, cell.column);
          }
        }
        cell = null;
      } else if (tag === 'row' && inRow) {
        if (high >= 0) {
          leftmost = Math.min(leftmost, low);
          width = Math.max(width, high + 1);
          rows.push({ at: low, values: scratch.slice(low, high + 1) });
          scratch.fill(null, low, high + 1);
          low = DATA_COLUMNS_MAX;
          high = -1;
          // The first row is the header more often than not, so it is not counted against the cells.
          if (rows.length > DATA_ROWS_MAX + 1) refusal = refuseRows(name);
          else if ((rows.length - 1) * (width - leftmost) > DATA_DATASET_CELLS_MAX) refusal = refuseCells(name);
        }
        inRow = false;
      } else if (inInline) runs.close(tag);
    },
    text(piece) {
      if (inValue) value.add(piece);
      else if (inInline) runs.text(piece);
    },
  };
  await readXml(context, sheet.entry, handler, () => refusal !== null);
  if (refusal !== null) return { rows: [], size, refusal };
  if (!seenData) throw new XlsxRefused(XLSX_DAMAGED);
  const padded = rows.map((found) => Array.from({ length: width - leftmost }, (_, n) => found.values[leftmost + n - found.at] ?? null));
  return { rows: padded, size, refusal: null };
};

const startsWith = (bytes: Uint8Array, head: readonly number[]): boolean => head.every((byte, n) => bytes[n] === byte);
/** An OLE compound file: an old `.xls`, or a workbook with a password. */
const COMPOUND = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/**
 * Reads one sheet of a workbook, and the list of its sheets. Closes `source`. A refusal is an answer; anything else
 * thrown (a disk error, `XlsxFileChanged`) is the caller's.
 */
export const readXlsx = async (source: ZipSource, options: XlsxOptions): Promise<XlsxResult> => {
  const limits: XlsxLimits = { ...XLSX_LIMITS, ...options.limits };
  let listed: XlsxSheet[] | undefined;
  try {
    const tooBig = checkFileBytes(options.name, source.size, 'xlsx');
    if (tooBig !== null) return { ok: false, refusal: tooBig };
    const head = await source.read(0, Math.min(8, source.size));
    if (startsWith(head, COMPOUND)) return { ok: false, refusal: XLSX_OLD_OR_PASSWORD };
    if (!startsWith(head, [0x50, 0x4b])) return { ok: false, refusal: XLSX_NOT_WORKBOOK };
    const zip = await ZipArchive.open(source, options.onEntry, limits);
    const context: ReadContext = { zip, limits, ...(options.yieldTurn === undefined ? {} : { yieldTurn: options.yieldTurn }) };
    const workbook = await openWorkbook(context);
    const picked = options.sheet === undefined ? workbook.sheets[0] : workbook.sheets.find((sheet) => sheet.name === options.sheet);
    const sheets: XlsxSheet[] = [];
    for (const sheet of workbook.sheets) {
      const size = sheet === picked ? null : await headSize(context, sheet);
      sheets.push({ name: sheet.name, hidden: sheet.hidden, rows: size?.rows ?? null, columns: size?.columns ?? null });
    }
    listed = sheets;
    if (picked === undefined) return { ok: false, refusal: { code: 'format', message: "The sheet this data came from isn't in the file any more. Pick a sheet." }, sheets };
    const styles = stylesHandler();
    if (zip.has('xl/styles.xml')) await readXml(context, 'xl/styles.xml', styles.handler);
    const read = await sheetRows(context, picked, options.name, workbook.date1904, styles.kinds(), await sharedStrings(context));
    const entry = sheets[workbook.sheets.indexOf(picked)];
    if (entry !== undefined && read.size !== null) Object.assign(entry, read.size);
    const parsed: ParsedSource = {
      name: options.name,
      rows: read.rows,
      refusal: read.refusal,
      builder: {
        name: options.name,
        delimiter: null,
        ...(options.read?.header === undefined ? {} : { header: options.read.header }),
        ...(options.read?.decimal === undefined ? {} : { decimal: options.read.decimal }),
        ...(options.read?.dateOrder === undefined ? {} : { dateOrder: options.read.dateOrder }),
        ...(options.localeDateOrder === undefined ? {} : { localeDateOrder: options.localeDateOrder }),
      },
      meta: read.refusal === null ? { encoding: 'utf-8', encodingNote: null, bytes: source.size } : null,
    };
    return { ok: true, sheets, sheet: picked.name, parsed };
  } catch (error) {
    if (error instanceof XlsxRefused) return { ok: false, refusal: error.refusal, ...(listed === undefined ? {} : { sheets: listed }) };
    throw error;
  } finally {
    await source.close();
  }
};

/** Rows typed between two turns of the event loop. */
const YIELD_ROWS = 2_000;

/**
 * The typed table of a sheet: the CSV reader's `TableBuilder`, giving the event loop a turn as it goes. The preview,
 * which types one parse again and again, can use `typeSourceTable` instead.
 */
export const typeXlsxTable = async (parsed: ParsedSource, columns?: readonly ColumnHint[], yieldTurn: () => Promise<void> = () => nextTurn()): Promise<ReadResult> => {
  if (parsed.refusal !== null || parsed.builder === null || parsed.meta === null) return typeSourceTable(parsed, columns);
  const builder = new TableBuilder({ ...parsed.builder, hints: columns ?? [] });
  for (let n = 0; n < parsed.rows.length; n += 1) {
    const refused = builder.add(parsed.rows[n] ?? []);
    if (refused !== null) return { ok: false, refusal: refused };
    if (n % YIELD_ROWS === YIELD_ROWS - 1) await yieldTurn();
  }
  const table = builder.finish(parsed.meta);
  // The CSV reader's sentence names the file; here it is one sheet of it that is empty.
  return !table.ok && table.refusal.code === 'empty' ? { ok: false, refusal: { ...table.refusal, message: 'This sheet has no rows.' } } : table;
};
