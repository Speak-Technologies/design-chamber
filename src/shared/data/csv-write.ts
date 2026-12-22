// The CSV a data export writes (documentation/specs/phase-4-data-technical.md AD-D19, `data-csv`): RFC 4180, UTF-8
// with a BOM so a spreadsheet reads the accents, CRLF line ends. Typed numbers are written raw (`String(n)`, no
// grouping, no currency), dates as ISO days, dates and times as ISO instants in UTC, yes/no as "yes" and "no".
//
// The formula guard (OWASP CSV injection): every TEXT cell, the header row included, that starts with `=`, `+`, `-`,
// `@`, a tab or a carriage return (or their full-width forms, which some spreadsheets read the same way) gets a leading
// `'`, so a spreadsheet shows it as text instead of running it. A typed number is never prefixed: a negative number
// stays a number. A value of the wrong type for its column (text in a number column) is written as guarded text.
//
// A NUL is dropped (no spreadsheet keeps it and some stop reading the line there); every other character, bidi
// controls included, is the data and is kept. Pure: the service streams `csvLine`s into its file.

import { isoOfDay } from './read/values.ts';
import type { ColumnType, RowValue } from './types.ts';

/** The byte order mark the file starts with. */
export const CSV_BOM = '\ufeff';
/** Every line ends with this, the last one included. */
export const CSV_EOL = '\r\n';

/** A text cell starting with one of these could run as a formula. */
const FORMULA_START = /^[=+\-@\t\r\uff1d\uff0b\uff0d\uff20]/;
/** A cell holding one of these is quoted. */
const NEEDS_QUOTES = /[",\r\n]/;

/** Text with a leading `'` when it would start a formula. */
export const guardText = (text: string): string => (FORMULA_START.test(text) ? `'${text}` : text);

/** One text cell: NUL dropped, guarded, then quoted (inner quotes doubled) when it holds a quote, a comma or a line break. */
export const csvText = (text: string): string => {
  const cell = guardText(text.includes('\u0000') ? text.replace(/\u0000/g, '') : text);
  return NEEDS_QUOTES.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
};

/** A finite number as written: no grouping, `-0` as `0`, anything not finite as an empty cell. */
const numberText = (value: number): string => (Number.isFinite(value) ? String(Object.is(value, -0) ? 0 : value) : '');

/** A date and time (epoch milliseconds) as an ISO instant, or an empty cell when out of range. */
const instantText = (value: number): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
};

/** One cell of a column of `type`. */
export const csvValue = (value: RowValue, type: ColumnType): string => {
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    switch (type) {
      case 'date':
        return Number.isInteger(value) ? isoOfDay(value) : '';
      case 'datetime':
        return instantText(value);
      case 'number':
      case 'money':
      case 'percent':
        return numberText(value);
      default:
        // A number in a text or yes/no column: still a typed number, written raw.
        return numberText(value);
    }
  }
  return csvText(value);
};

/** One line from cells already written. */
export const csvLine = (cells: readonly string[]): string => `${cells.join(',')}${CSV_EOL}`;

/** The header line: every column name is a text cell, guarded and quoted like any other. */
export const csvHeader = (columns: readonly { name: string }[]): string => csvLine(columns.map((column) => csvText(column.name)));

/** One data line. */
export const csvRow = (columns: readonly { type: ColumnType }[], row: readonly RowValue[]): string => csvLine(columns.map((column, index) => csvValue(row[index] ?? null, column.type)));

/** A whole small file: the BOM, the header and the rows. The service streams large ones with `csvHeader` and `csvRow`. */
export const toCsv = (columns: readonly { name: string; type: ColumnType }[], rows: readonly (readonly RowValue[])[]): string =>
  `${CSV_BOM}${csvHeader(columns)}${rows.map((row) => csvRow(columns, row)).join('')}`;
