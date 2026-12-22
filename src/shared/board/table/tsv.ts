// Spreadsheet text to table cells (documentation/specs/phase-4-whiteboard.md "Tables", technical spec §8 `table/`).
// Pure and bounded, shared by the editor (paste, a dropped CSV or TSV file) and anything that reads one.
//
// - `parseTsv`: what Excel, Numbers, LibreOffice Calc and Google Sheets put on the clipboard: tab-separated rows, a
//   cell holding a tab, a line break or a quote wrapped in double quotes with `""` for a quote. CRLF and CR read as LF.
// - `parseCsv`: RFC 4180, comma by default (or `;`, which spreadsheets in comma-decimal locales write).
// Both stop at the table caps (`BOARD_TABLE_ROWS_MAX` rows, `BOARD_TABLE_COLS_MAX` columns, `BOARD_TABLE_CELLS_MAX`
// cells, `BOARD_TABLE_CELL_CHARS_MAX` characters a cell) and say so with `cut`, so a huge paste never builds a huge
// table. Nothing is evaluated: a cell starting with `=` is text.
// - `parseNumber`: the number a cell shows, for heat maps and sorting ("1,234.5", "12%", "(40)", "€3", "−2").
// - `cellOfText`: a pasted cell as the board stores it: a plain number as a number, everything else as text.

import { BOARD_TABLE_CELL_CHARS_MAX, BOARD_TABLE_CELLS_MAX, BOARD_TABLE_COLS_MAX, BOARD_TABLE_ROWS_MAX } from '../../limits.ts';

export type TableGrid = {
  /** Rows of cell texts, every row as long as the widest (short rows filled with ''). */
  rows: string[][];
  /** True when rows, columns, cells or characters past a cap were left out. */
  cut: boolean;
};

/** Characters read at most, so a huge clipboard is not walked to its end (a full table is far smaller). */
const TEXT_READ_MAX = BOARD_TABLE_CELLS_MAX * BOARD_TABLE_CELL_CHARS_MAX;

const parseDelimited = (text: string, delimiter: string): TableGrid => {
  let cut = text.length > TEXT_READ_MAX;
  const source = (cut ? text.slice(0, TEXT_READ_MAX) : text).replace(/\r\n?/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let at = 0;
  let cells = 0;
  const pushCell = (): void => {
    if (row.length >= BOARD_TABLE_COLS_MAX) {
      cut = true;
    } else {
      if (cell.length > BOARD_TABLE_CELL_CHARS_MAX) {
        cell = cell.slice(0, BOARD_TABLE_CELL_CHARS_MAX);
        cut = true;
      }
      row.push(cell);
    }
    cell = '';
  };
  /** False once the table is full. */
  const pushRow = (): boolean => {
    pushCell();
    if (rows.length >= BOARD_TABLE_ROWS_MAX || cells + row.length > BOARD_TABLE_CELLS_MAX) {
      cut = true;
      return false;
    }
    rows.push(row);
    cells += row.length;
    row = [];
    return true;
  };
  // A field is quoted only when its first character is a quote (as spreadsheets write it).
  let fieldStart = true;
  while (at < source.length) {
    const char = source[at] ?? '';
    if (quoted) {
      if (char === '"') {
        if (source[at + 1] === '"') {
          cell += '"';
          at += 2;
          continue;
        }
        quoted = false;
        at += 1;
        continue;
      }
      cell += char;
      at += 1;
      continue;
    }
    if (fieldStart && char === '"') {
      quoted = true;
      fieldStart = false;
      at += 1;
      continue;
    }
    fieldStart = false;
    if (char === delimiter) {
      pushCell();
      fieldStart = true;
    } else if (char === '\n') {
      if (!pushRow()) break;
      fieldStart = true;
    } else {
      cell += char;
    }
    at += 1;
  }
  // The last row, unless the text ended with a line break (a copied range always does).
  if (cell !== '' || row.length > 0 || quoted) {
    if (rows.length < BOARD_TABLE_ROWS_MAX) pushRow();
    else cut = true;
  }
  const width = rows.reduce((max, one) => Math.max(max, one.length), 0);
  return { rows: rows.map((one) => (one.length === width ? one : [...one, ...Array.from({ length: width - one.length }, () => '')])), cut };
};

/** A byte order mark at the start (a file saved by Excel, or some clipboards) is not part of the first cell. */
const withoutBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** Tab-separated text (a spreadsheet's clipboard) to rows of cell texts, bounded by the table caps. */
export const parseTsv = (text: string): TableGrid => parseDelimited(withoutBom(text), '\t');

/** CSV text to rows of cell texts, bounded by the table caps. `delimiter` is `,` (default) or `;`. */
export const parseCsv = (text: string, delimiter: ',' | ';' = ','): TableGrid => parseDelimited(withoutBom(text), delimiter);

/** True when the text looks like a range of cells: at least one tab, and every line holding the same number of tabs. */
export const looksLikeTsv = (text: string): boolean => {
  if (!text.includes('\t')) return false;
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  const tabs = (line: string): number => line.split('\t').length;
  const first = tabs(lines[0] ?? '');
  return lines.length <= BOARD_TABLE_ROWS_MAX * 4 && lines.every((line) => tabs(line) === first || line.includes('"'));
};

const CURRENCY = /^[$€£¥₹]|[$€£¥₹]$/u;

/**
 * The number a cell shows, or null: optional sign (`-`, `+`, the minus sign `−`), thousands separators (`,`, a space or
 * a thin space, or `.` when the decimal mark is `,`), one decimal mark, an optional exponent, a currency sign at either
 * end, parentheses for a negative, and `%` (which divides by 100). Text that is not only a number is null.
 */
export const parseNumber = (text: string | number | null | undefined): number | null => {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (typeof text !== 'string') return null;
  let s = text.trim().replace(/−/g, '-');
  if (s === '' || s.length > 64) return null;
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  let percent = false;
  if (s.endsWith('%')) {
    percent = true;
    s = s.slice(0, -1).trim();
  }
  if (s.startsWith('-') || s.startsWith('+')) {
    if (s.startsWith('-')) negative = !negative;
    s = s.slice(1).trim();
  }
  s = s.replace(CURRENCY, '').trim();
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  s = s.replace(/[\s   ']/g, '');
  // Which mark is the decimal one: the last of `.` and `,` when both appear; a lone `,` followed by 1, 2 or 4+ digits
  // (not exactly 3, which is a thousands group) is decimal.
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const groups = s.split(',');
    const thousands = groups.length > 1 && groups.slice(1).every((group) => /^\d{3}$/.test(group)) && /^\d{1,3}$/.test(groups[0] ?? '');
    if (thousands) s = groups.join('');
    else if (groups.length === 2) s = groups.join('.');
    else return null;
  } else if (lastDot >= 0 && s.indexOf('.') !== lastDot) {
    // Several dots: thousands groups only (1.234.567).
    const groups = s.split('.');
    if (!(/^\d{1,3}$/.test(groups[0] ?? '') && groups.slice(1).every((group) => /^\d{3}$/.test(group)))) return null;
    s = groups.join('');
  }
  if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  const signed = negative ? -value : value;
  return percent ? signed / 100 : signed;
};

/** A pasted cell as the board stores it: a plain decimal (`12`, `-3.5`, no leading zero) as a number, else the text. */
export const cellOfText = (text: string): string | number => {
  if (/^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/.test(text)) {
    const value = Number(text);
    if (Number.isFinite(value) && String(value) === text) return value;
  }
  return text;
};
