// The words and rules of adding a data file (documentation/specs/phase-4-data.md "Importing files", technical AD-D4,
// AD-D22): which files are taken and the sentence for the rest, the part of a dropped file the preview reads, the
// choices the person can change and what the preview says about the file. The preview runs the shared readers
// (`src/shared/data/read/**`) on the file's head in the panel for instant feedback; the service reads the whole file
// again when it is added and is the authority. Pure: no DOM.

import { DATA_PREVIEW_BYTES, DATA_PREVIEW_ROWS } from '../../shared/limits.ts';
import type { DataPreviewResponse } from '../../shared/api.ts';
import { checkFileBytes, groupDigits, refuseEmpty, shownName, sourceFormat } from '../../shared/data/read/bytes.ts';
import { ENCODING_LABEL } from '../../shared/data/read/encoding.ts';
import { localeDateOrderOf } from '../../shared/data/read/locale-order.ts';
import type { ColumnHint, DateOrder, DecimalMark, Delimiter, Encoding, ReadRefusal, ReadTable } from '../../shared/data/read/types.ts';
import { refusedWorkbookName } from '../../shared/data/sniff.ts';
import type { ColumnType, ReadOptions } from '../../shared/data/types.ts';
import { curlyApostrophes, plural } from './format.ts';

// ---------------------------------------------------------------- which files

export type ImportFormat = 'delimited' | 'tab' | 'json' | 'xlsx';

/** Any other kind of file. */
export const OTHER_FORMAT = 'Design Chamber reads CSV, TSV, JSON and XLSX files. Save it as CSV or XLSX first, then add it.';
export const ONE_FILE = 'Add one file at a time.';
export const FILE_TYPES_LINE = 'CSV, TSV, JSON or XLSX, up to 50 MB.';
/** The file picker's filter: the kinds the readers take. */
export const DATA_FILE_ACCEPT = '.csv,.tsv,.json,.txt,.xlsx,text/csv,text/tab-separated-values,application/json,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type AcceptResult = { ok: true; format: ImportFormat } | { ok: false; message: string };

/** A dropped or chosen file, before a byte of it is read: its kind by name, then its size against that kind's cap. */
export const acceptDataFile = (name: string, size: number): AcceptResult => {
  const oldWorkbook = refusedWorkbookName(name);
  if (oldWorkbook !== null) return { ok: false, message: `${shownName(name)}: ${oldWorkbook}` };
  const format = sourceFormat(name);
  if (!format.ok) return { ok: false, message: `${shownName(name)}: ${OTHER_FORMAT}` };
  const tooBig = checkFileBytes(name, size, format.format);
  if (tooBig !== null) return { ok: false, message: curlyApostrophes(tooBig.message) };
  if (size <= 0) return { ok: false, message: curlyApostrophes(refuseEmpty(name).message) };
  return { ok: true, format: format.format };
};

/** The one file of a drop or a paste: none, the file, or the sentence for more than one. */
export const pickOneFile = <F>(files: readonly F[]): { kind: 'none' } | { kind: 'one'; file: F } | { kind: 'many'; message: string } => {
  if (files.length === 0) return { kind: 'none' };
  const [first] = files;
  // Safe: the length was checked just above.
  return files.length === 1 ? { kind: 'one', file: first as F } : { kind: 'many', message: ONE_FILE };
};

/** One sheet the workbook lists: hidden ones are marked, and optional sizes show when the service sends them. */
export type PreviewSheet = { name: string; hidden: boolean; rows?: number | null; columns?: number | null; estimated?: boolean };

/** A sheet read earlier keeps its counts when the next answer read another and only has this one's claim. */
export const keepReadSizes = (before: readonly PreviewSheet[], after: readonly PreviewSheet[]): PreviewSheet[] =>
  after.map((sheet) => (sheet.estimated === true ? (before.find((one) => one.name === sheet.name && one.estimated === false) ?? sheet) : sheet));

/** Visible sheets first, keeping their order; hidden ones after, as the workbook lists them. */
export const orderedSheets = (sheets: readonly PreviewSheet[]): PreviewSheet[] => [...sheets.filter((sheet) => !sheet.hidden), ...sheets.filter((sheet) => sheet.hidden)];

/** The sheet picked first: the first visible one, or the first sheet when all are hidden. */
export const firstSheetName = (sheets: readonly PreviewSheet[]): string | null => (sheets.find((sheet) => !sheet.hidden) ?? sheets[0])?.name ?? null;

/** The line under a sheet's name: hidden first, then rows and columns when known. Empty when nothing is known. */
export const sheetMetaLine = (sheet: PreviewSheet, locale: string): string => {
  const parts: string[] = [];
  if (sheet.hidden) parts.push('Hidden');
  const size = (count: number, one: string, many: string): void => {
    const about = sheet.estimated !== true ? '' : parts.length === 0 ? 'About ' : 'about ';
    parts.push(`${about}${count.toLocaleString(locale)} ${count === 1 ? one : many}`);
  };
  if (typeof sheet.rows === 'number') size(sheet.rows, 'row', 'rows');
  if (typeof sheet.columns === 'number') size(sheet.columns, 'column', 'columns');
  return parts.join(' · ');
};

/** A name for pasted text: JSON when it opens like JSON, TSV when its first line has tabs and no commas, else CSV. */
export const pastedFileName = (text: string): string => {
  const trimmed = text.trimStart();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return 'Pasted rows.json';
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  return firstLine.includes('\t') && !firstLine.includes(',') ? 'Pasted rows.tsv' : 'Pasted rows.csv';
};

/** A dataset title from a file name: "sales_2026-q4.csv" → "Sales 2026 q4". Never empty. */
export const datasetTitleOf = (name: string): string => {
  const base = shownName(name).replace(/\.[A-Za-z0-9]{1,8}$/, '');
  const words = base.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (words === '') return 'Data';
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`.slice(0, 120);
};

/** A data page's title from the first file it is made with. */
export const pageTitleOf = (name: string): string => datasetTitleOf(name);

// ---------------------------------------------------------------- the head the preview reads

/** Rows the preview reads (with the header line): types and warnings come from these; the table shows the first 20. */
export const PREVIEW_SAMPLE_ROWS = 200;
/** Bytes read off the file for the preview: the readers' preview budget. */
export const PREVIEW_HEAD_BYTES = DATA_PREVIEW_BYTES;

const QUOTE = 0x22;
const CR = 0x0d;
const LF = 0x0a;
/** Characters after which a quote opens a quoted field: the start of a line and every delimiter the readers know. */
const FIELD_STARTERS = new Set([0x2c, 0x3b, 0x09, 0x7c, CR, LF]);

/**
 * The first `records` records of a delimited file's head, cut after a record end that is outside quotes, so the readers
 * never see half a row or a quote the cut left open. Works on the bytes: one byte per character for UTF-8 and Windows
 * 1252 (every byte of a multi-byte UTF-8 character is above 0x7F, so none is mistaken for a quote or a line end), two
 * for UTF-16 with its BOM. `complete`: `bytes` is the whole file, so a last record with no line end counts.
 */
export const previewHead = (bytes: Uint8Array, complete: boolean, records: number = PREVIEW_SAMPLE_ROWS + 1): Uint8Array => {
  const le = bytes[0] === 0xff && bytes[1] === 0xfe;
  const be = bytes[0] === 0xfe && bytes[1] === 0xff;
  const step = le || be ? 2 : 1;
  const start = le || be ? 2 : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const unitAt = (at: number): number => (step === 1 ? (bytes[at] ?? 0) : le ? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) : ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0));
  const end = bytes.length - (bytes.length - start) % step;
  let quoted = false;
  let previous = LF;
  let filled = false;
  let seen = 0;
  let lastEnd = -1;
  for (let at = start; at < end; at += step) {
    const c = unitAt(at);
    if (quoted) {
      if (c === QUOTE) {
        if (at + step < end && unitAt(at + step) === QUOTE) at += step;
        else quoted = false;
      }
      previous = c;
      continue;
    }
    if (c === QUOTE && FIELD_STARTERS.has(previous)) quoted = true;
    if (c === LF || c === CR) {
      let after = at + step;
      if (c === CR && after < end && unitAt(after) === LF) after += step;
      if (filled) {
        seen += 1;
        lastEnd = after;
        if (seen >= records) return bytes.subarray(0, after);
      }
      filled = false;
      previous = LF;
      at = after - step;
      continue;
    }
    filled = true;
    previous = c;
  }
  if (complete) return bytes;
  // A head with no whole record (one giant line) goes as it is: the reader names what is wrong with it.
  return lastEnd > 0 ? bytes.subarray(0, lastEnd) : bytes;
};

// ---------------------------------------------------------------- the choices

/** What the person changed in the preview; null keeps what the reader found. */
export type ImportChoices = {
  delimiter: Delimiter | null;
  header: boolean | null;
  encoding: Encoding | null;
  decimal: DecimalMark | null;
  dateOrder: DateOrder | null;
  /** Column types the person picked, by column name. */
  types: Readonly<Record<string, ColumnType>>;
};

export const NO_CHOICES: ImportChoices = Object.freeze({ delimiter: null, header: null, encoding: null, decimal: null, dateOrder: null, types: Object.freeze({}) });

/** The read options the readers get for the preview: the person's choices only, so the rest is detected again. */
export const previewReadOptions = (choices: ImportChoices): ReadOptions => ({
  ...(choices.delimiter === null ? {} : { delimiter: choices.delimiter }),
  ...(choices.header === null ? {} : { header: choices.header }),
  ...(choices.encoding === null ? {} : { encoding: choices.encoding }),
  ...(choices.decimal === null ? {} : { decimal: choices.decimal }),
  ...(choices.dateOrder === null ? {} : { dateOrder: choices.dateOrder }),
});

/** The column types the readers type the preview with: the person's picks. */
export const previewColumnHints = (choices: ImportChoices): ColumnHint[] => Object.entries(choices.types).map(([name, type]) => ({ name, type }));

/**
 * The preview's reader: the file is parsed once for each way of reading it (delimiter, header, encoding, decimal mark,
 * date order) and kept, so a column type change only types the rows again (a 17 MB JSON file is not parsed again).
 * `drop` lets the parsed rows go when the sheet closes; a parse that failed is not kept.
 */
export const previewReader = <P, R>(parse: (read: ReadOptions) => Promise<P>, type: (parsed: P, columns: ColumnHint[]) => R): { read: (choices: ImportChoices) => Promise<R>; drop: () => void } => {
  let kept: { key: string; parsed: Promise<P> } | null = null;
  return {
    read: async (choices) => {
      const read = previewReadOptions(choices);
      const key = JSON.stringify(read);
      if (kept === null || kept.key !== key) {
        const mine = { key, parsed: parse(read) };
        kept = mine;
        mine.parsed.catch(() => {
          if (kept === mine) kept = null;
        });
      }
      return type(await kept.parsed, previewColumnHints(choices));
    },
    drop: () => {
      kept = null;
    },
  };
};

/**
 * The read options sent with the file when it is added: everything as the preview showed it, so the service reads the
 * file the way the person saw it. JSON has no delimiter, and a file with no slash or dot dates has no date order.
 */
export const addReadOptions = (table: Pick<PreviewTable, 'delimiter' | 'header' | 'encoding' | 'decimal' | 'dateOrder'>): ReadOptions => ({
  ...(table.delimiter === null ? {} : { delimiter: table.delimiter as Delimiter }),
  header: table.header,
  encoding: table.encoding as Encoding,
  decimal: table.decimal,
  ...(table.dateOrder === null ? {} : { dateOrder: table.dateOrder }),
});

/** A changed choice. A new delimiter, header or encoding makes new columns, so the types picked for the old ones go. */
export const withChoice = <K extends keyof ImportChoices>(choices: ImportChoices, key: K, value: ImportChoices[K]): ImportChoices => {
  const next = { ...choices, [key]: value };
  if (key === 'delimiter' || key === 'header' || key === 'encoding') next.types = {};
  return next;
};

/**
 * The computer's own order for slash dates, used when a file gives no evidence: the shared rule the service uses too
 * (`localeDateOrderOf`), and month first for a tag it has no date data for, the readers' own default (as the service
 * reads with no order). One rule, so the preview and the added file never read `01/02/2024` two ways.
 */
export const previewDateOrder = (locale: string): 'dmy' | 'mdy' => localeDateOrderOf(locale) ?? 'mdy';

// ---------------------------------------------------------------- the labels

export const DELIMITER_OPTIONS: ReadonlyArray<{ id: Delimiter; label: string }> = Object.freeze([
  { id: ',', label: 'Comma' },
  { id: ';', label: 'Semicolon' },
  { id: '\t', label: 'Tab' },
  { id: '|', label: 'Pipe' },
]);
export const DECIMAL_OPTIONS: ReadonlyArray<{ id: DecimalMark; label: string }> = Object.freeze([
  { id: '.', label: 'Point, as in 1,234.5' },
  { id: ',', label: 'Comma, as in 1.234,5' },
]);
export const DATE_ORDER_OPTIONS: ReadonlyArray<{ id: DateOrder; label: string }> = Object.freeze([
  { id: 'dmy', label: 'Day first, as in 31/12/2026' },
  { id: 'mdy', label: 'Month first, as in 12/31/2026' },
  { id: 'ymd', label: 'Year first, as in 2026/12/31' },
]);
export const ENCODING_OPTIONS: ReadonlyArray<{ id: Encoding; label: string }> = Object.freeze((Object.keys(ENCODING_LABEL) as Encoding[]).map((id) => ({ id, label: ENCODING_LABEL[id] })));
export const TYPE_OPTIONS: ReadonlyArray<{ id: ColumnType; label: string }> = Object.freeze([
  { id: 'text', label: 'Text' },
  { id: 'number', label: 'Number' },
  { id: 'money', label: 'Money' },
  { id: 'percent', label: 'Percent' },
  { id: 'date', label: 'Date' },
  { id: 'datetime', label: 'Date and time' },
  { id: 'yesno', label: 'Yes or no' },
]);
export const typeLabel = (type: ColumnType): string => TYPE_OPTIONS.find((option) => option.id === type)?.label ?? 'Text';
export const delimiterLabel = (delimiter: Delimiter): string => DELIMITER_OPTIONS.find((option) => option.id === delimiter)?.label ?? 'Comma';

export const HEADER_QUESTION = 'Header looks uncertain. Is the first row the column names?';

// ---------------------------------------------------------------- what the preview shows

/** The fields the preview view reads: the shared table, or the service's answer for one workbook sheet. */
export type PreviewTable = {
  encoding: string;
  encodingNote: string | null;
  delimiter: string | null;
  header: boolean;
  headerSure: boolean;
  decimal: '.' | ',';
  dateOrder: DateOrder | null;
  columns: { name: string; type: ColumnType; bad: number }[];
  rows: number;
  raggedRows: number;
  duplicateNames: string[];
  preview: string[][];
  bytes: number;
};

/** Columns the preview table draws; past it the table says how many more there are (they are all added). */
export const PREVIEW_COLUMNS_SHOWN = 40;
const DUPLICATES_NAMED = 3;

export type PreviewColumn = { index: number; name: string; type: ColumnType; picked: boolean; bad: number };

export type PreviewView = {
  columns: PreviewColumn[];
  /** Columns past `PREVIEW_COLUMNS_SHOWN`. */
  moreColumns: number;
  rows: string[][];
  /** "First 20 of 200 rows read for the preview." */
  caption: string;
  warnings: string[];
  /** The header guess had no evidence either way and the person hasn't said: ask. */
  askHeader: boolean;
  /** The date order control shows only when a column holds slash or dot dates. */
  showDateOrder: boolean;
  /** The delimiter control shows only for delimited text. */
  showDelimiter: boolean;
};

/**
 * What the preview shows for a read: the columns with their types (the person's picks marked), the first rows as read,
 * and the warnings in plain sentences. `complete`: the rows read are the whole file, not just its head.
 */
export const previewView = (
  table: PreviewTable,
  choices: ImportChoices,
  input: { format: ImportFormat; complete: boolean; sheetRows?: number | null },
): PreviewView => {
  const columns = table.columns.slice(0, PREVIEW_COLUMNS_SHOWN).map((column, index) => ({ index, name: column.name, type: column.type, picked: Object.hasOwn(choices.types, column.name), bad: column.bad }));
  const shown = Math.min(DATA_PREVIEW_ROWS, table.preview.length);
  const rows = table.preview.slice(0, DATA_PREVIEW_ROWS).map((row) => row.slice(0, PREVIEW_COLUMNS_SHOWN));
  const read = input.complete ? `${plural(table.rows, 'row')} in the file` : `${plural(table.rows, 'row')} read for the preview`;
  const sheetRows = input.sheetRows ?? null;
  const rowsLabel = (count: number): string => `${groupDigits(count)} ${count === 1 ? 'row' : 'rows'}`;
  const caption = input.format === 'xlsx'
    ? table.preview.length === 0
      ? 'No rows under the header.'
      : sheetRows !== null
        ? shown < sheetRows
          ? `First ${shown} of ${rowsLabel(sheetRows)} in the sheet.`
          : `All ${rowsLabel(sheetRows)} in the sheet.`
        : input.complete
          ? `All ${rowsLabel(shown)} in the sheet.`
          : `First ${shown} rows in the sheet.`
    : table.rows === 0
      ? 'No rows under the header.'
      : shown < table.rows
        ? `First ${shown} of ${read}.`
        : `All ${read}.`;
  const warnings: string[] = [];
  if (table.encodingNote !== null) warnings.push(`${table.encodingNote}. If letters look wrong, choose another encoding.`);
  if (table.duplicateNames.length > 0) {
    const named = table.duplicateNames.slice(0, DUPLICATES_NAMED).join(', ');
    const more = table.duplicateNames.length > DUPLICATES_NAMED ? ` and ${table.duplicateNames.length - DUPLICATES_NAMED} more` : '';
    warnings.push(`Some columns had the same name, so they were renamed: ${named}${more}.`);
  }
  if (table.raggedRows > 0) warnings.push(`${plural(table.raggedRows, 'row')} ${table.raggedRows === 1 ? 'has' : 'have'} more or fewer values than the first row. Missing values show as blank.`);
  const bad = table.columns.reduce((sum, column) => sum + column.bad, 0);
  if (bad > 0) warnings.push(`${plural(bad, 'value')} couldn’t be read as ${bad === 1 ? 'its' : 'their'} column’s type and ${bad === 1 ? 'shows' : 'show'} as blank${input.complete ? '' : ' in the preview'}.`);
  const moreColumns = Math.max(0, table.columns.length - PREVIEW_COLUMNS_SHOWN);
  if (moreColumns > 0) warnings.push(`The preview shows ${PREVIEW_COLUMNS_SHOWN} of ${table.columns.length} columns. All of them are added.`);
  return {
    columns,
    moreColumns,
    rows,
    caption,
    warnings,
    askHeader: !table.headerSure && choices.header === null && input.format !== 'json',
    showDateOrder: table.dateOrder !== null || choices.dateOrder !== null,
    showDelimiter: input.format === 'delimited',
  };
};

/** A refusal from the readers as the preview says it: the readers' sentence in the UI's apostrophes. */
export const refusalText = (refusal: ReadRefusal): string => curlyApostrophes(refusal.message);

/** What Add sends for each column: its name and the type on show. */
export const columnsToAdd = (table: Pick<PreviewTable, 'columns'>): { name: string; type: ColumnType }[] => table.columns.map((column) => ({ name: column.name, type: column.type }));

/** The service's answer for a workbook sheet as a preview table: the person's column types sit over its own. */
export const xlsxPreview = (response: DataPreviewResponse, choices: ImportChoices, sheet: PreviewSheet | null): { table: PreviewTable; view: PreviewView } => {
  const columns = response.columns.map((column) => ({
    name: column.name,
    type: Object.hasOwn(choices.types, column.name) ? choices.types[column.name] ?? column.type : column.type,
    bad: column.bad,
  }));
  const table: PreviewTable = {
    encoding: response.encoding,
    encodingNote: null,
    delimiter: null,
    header: response.header,
    headerSure: response.headerSure,
    decimal: response.decimal,
    dateOrder: response.dateOrder,
    columns,
    rows: sheet?.rows ?? response.rows.length,
    raggedRows: 0,
    duplicateNames: response.duplicateNames,
    preview: response.rows,
    bytes: 0,
  };
  const complete = sheet?.rows != null ? response.rows.length >= sheet.rows : response.rows.length < DATA_PREVIEW_ROWS;
  return { table, view: previewView(table, choices, { format: 'xlsx', complete, sheetRows: sheet?.rows ?? null }) };
};

// ---------------------------------------------------------------- the upload

/** Bytes per upload chunk: a multiple of 3, so every chunk but the last is whole base64 (as the other uploads). */
export const DATA_UPLOAD_CHUNK_BYTES = 44_997;

export const uploadChunkCount = (size: number): number => (size <= 0 ? 1 : Math.ceil(size / DATA_UPLOAD_CHUNK_BYTES));

/** "Adding sales.csv… 40%". */
export const progressLine = (name: string, fraction: number): string => `Adding ${shownName(name)}… ${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;

/** The line a failed add leaves in the dialog: what happened, and that the file is still there to try again. */
export const addFailedLine = (name: string, reason: string): string => `Couldn’t add ${shownName(name)}. ${curlyApostrophes(reason)} The file is still here, so you can try again.`;

/** New data page was closed once the page was made: it was finished, but no chat was started. */
export const madeClosedLine = (title: string): string => `Made ${shownName(title)}. Open it from the list to ask the agent.`;

/** New data page was closed during the add, and the add was refused: there is no sheet to try again in. */
export const madeNotAddedLine = (title: string, name: string): string => `Made ${shownName(title)}, but ${shownName(name)} wasn’t added. Open it from the list and add the file there.`;

/** Start made the data page but the file wasn't added: Try again goes on from there. */
export const notAddedLine = (name: string, reason: string): string => `The data page was made, but ${shownName(name)} wasn’t added yet. ${curlyApostrophes(reason)} Try again adds it.`;

/** A failed Replace file…: the old file stays, and the person picks the new one again. */
export const replaceFailedLine = (name: string, reason: string): string => `Couldn’t replace it with ${shownName(name)}. ${curlyApostrophes(reason)} The old file is still in use; choose the new one again to try again.`;

export const ADD_STOPPED = 'Stopped. Nothing was added.';

/** A whole number with thousands commas, the same on every computer. */
const counted = (n: number, one: string, many: string): string => `${Math.trunc(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')} ${n === 1 ? one : many}`;

/** The preview's status line: its caption, the columns and the things to check, each counted in plain words. */
export const previewStatusLine = (caption: string, columns: number, warnings: number): string =>
  `${caption} ${counted(columns, 'column', 'columns')}.${warnings > 0 ? ` ${counted(warnings, 'thing', 'things')} to check.` : ''}`;
