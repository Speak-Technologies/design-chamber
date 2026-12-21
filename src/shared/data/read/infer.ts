// What a file's values are (phase-4-data-technical.md AD-D4 steps 4 and 6): the decimal mark, the order of slash dates,
// whether the first row is a header, and each column's type. Decided on a sample (the first `TYPE_SAMPLE_ROWS` data
// rows), then held for the rest of the file: a later value that doesn't fit is a bad value, never a new type. Pure.

import type { ColumnType } from '../types.ts';
import { cleanCell } from './text-clean.ts';
import type { DateOrder, DecimalMark, Delimiter, RawCell, ValueContext } from './types.ts';
import {
  isMissingMarker,
  parseDate,
  parseDateOrDateTime,
  parseDateTime,
  parseMoney,
  parseNumber,
  parsePercent,
  parseYesNo,
  slashDateFields,
} from './values.ts';

/** Rows a column's type is decided on (the spec's 5,000 sample values). */
export const TYPE_SAMPLE_ROWS = 5_000;
/** The share of a column's non-blank sample values that must fit a type for the column to take it. */
export const TYPE_FIT_SHARE = 0.9;

const COMMA_DECIMAL_EVIDENCE = [/^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/, /^[+-]?\d+,(?:\d{1,2}|\d{4,})$/];
const POINT_DECIMAL_EVIDENCE = /^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/;

/** A value's number part without a currency mark, a percent sign or brackets around it. */
const numberCore = (text: string): string => text.trim().replace(/^[^\d+-]+/, '').replace(/[^\d]+$/, '');

/**
 * The decimal mark of a file: a comma when a semicolon file has values like `1.234,5` or `12,5` and none like
 * `1,234.5`; a point otherwise.
 */
export const decideDecimal = (rows: readonly (readonly RawCell[])[], delimiter: Delimiter | null): DecimalMark => {
  if (delimiter !== ';') return '.';
  let comma = 0;
  for (const row of rows) {
    for (const cell of row) {
      if (typeof cell !== 'string' || cell.length > 64) continue;
      const core = numberCore(cell);
      if (core === '') continue;
      if (POINT_DECIMAL_EVIDENCE.test(core)) return '.';
      if (COMMA_DECIMAL_EVIDENCE.some((pattern) => pattern.test(core))) comma += 1;
    }
  }
  return comma > 0 ? ',' : '.';
};

/**
 * The order of `a/b/yyyy` dates: day first when a first field is over 12, month first when a second one is (the side
 * with more such values wins when both appear), else the computer's order. Null when no value has that form.
 */
export const decideDateOrder = (rows: readonly (readonly RawCell[])[], localeOrder: 'dmy' | 'mdy'): DateOrder | null => {
  let seen = 0;
  let firstOver = 0;
  let secondOver = 0;
  for (const row of rows) {
    for (const cell of row) {
      if (typeof cell !== 'string') continue;
      const fields = slashDateFields(cell);
      if (fields === null) continue;
      seen += 1;
      if (fields.first > 12 && fields.first <= 31) firstOver += 1;
      if (fields.second > 12 && fields.second <= 31) secondOver += 1;
    }
  }
  if (seen === 0) return null;
  if (firstOver === 0 && secondOver === 0) return localeOrder;
  return firstOver >= secondOver ? 'dmy' : 'mdy';
};

export type InferredColumn = { type: ColumnType; currency?: string; noTimeZone?: boolean };

const isBlank = (cell: RawCell): boolean => cell === null || (typeof cell === 'string' && cell.trim() === '');

/** One column's type from its sample values. Blanks and markers like `N/A` don't vote. */
export const inferColumn = (values: readonly RawCell[], context: ValueContext): InferredColumn => {
  let considered = 0;
  let yesno = 0;
  let percent = 0;
  let plainNumber = 0;
  let date = 0;
  let dateTime = 0;
  let wallTimes = 0;
  const currencies = new Map<string, number>();
  for (const cell of values) {
    if (isBlank(cell)) continue;
    if (typeof cell === 'string' && isMissingMarker(cell)) continue;
    considered += 1;
    if (typeof cell === 'boolean') {
      yesno += 1;
      continue;
    }
    if (typeof cell === 'number') {
      if (Number.isFinite(cell)) plainNumber += 1;
      continue;
    }
    if (cell === null) continue;
    if (parseYesNo(cell) !== null) yesno += 1;
    if (parsePercent(cell, context.decimal) !== null) percent += 1;
    const money = parseMoney(cell, context.decimal);
    if (money !== null) currencies.set(money.currency, (currencies.get(money.currency) ?? 0) + 1);
    if (parseNumber(cell, context.decimal) !== null) plainNumber += 1;
    if (parseDate(cell, context.dateOrder) !== null) date += 1;
    else {
      const instant = parseDateTime(cell);
      if (instant !== null) {
        dateTime += 1;
        if (!instant.offset) wallTimes += 1;
      }
    }
  }
  if (considered === 0) return { type: 'text' };
  const fits = (count: number): boolean => count > 0 && count >= considered * TYPE_FIT_SHARE;
  if (fits(yesno)) return { type: 'yesno' };
  if (fits(percent)) return { type: 'percent' };
  let currency: string | null = null;
  let marked = 0;
  for (const [code, count] of currencies) {
    if (count > marked) {
      currency = code;
      marked = count;
    }
  }
  if (currency !== null && marked * 2 >= considered && fits(marked + plainNumber)) return { type: 'money', currency };
  if (fits(plainNumber)) return { type: 'number' };
  if (dateTime > 0 && fits(date + dateTime)) return date + wallTimes > 0 ? { type: 'datetime', noTimeZone: true } : { type: 'datetime' };
  if (fits(date)) return { type: 'date' };
  return { type: 'text' };
};

/** True when a header cell reads as a value rather than a name. */
const looksLikeValue = (text: string, context: ValueContext): boolean =>
  parseNumber(text, context.decimal) !== null ||
  parsePercent(text, context.decimal) !== null ||
  parseMoney(text, context.decimal) !== null ||
  parseDateOrDateTime(text, context.dateOrder) !== null;

/**
 * Whether the first row is a header: yes, and sure, when every cell is non-empty text and at least one column below it
 * reads as numbers or dates in most rows. Otherwise not sure, and the default is yes (the preview asks).
 */
export const detectHeader = (first: readonly RawCell[], below: readonly (readonly RawCell[])[], context: ValueContext): { header: boolean; sure: boolean } => {
  const allText = first.length > 0 && first.every((cell) => typeof cell === 'string' && cleanCell(cell).trim() !== '' && !looksLikeValue(cell, context));
  if (!allText || below.length === 0) return { header: true, sure: false };
  for (let col = 0; col < first.length; col += 1) {
    let filled = 0;
    let valued = 0;
    for (const row of below) {
      const cell = row[col] ?? null;
      if (isBlank(cell)) continue;
      filled += 1;
      if (typeof cell === 'number' || (typeof cell === 'string' && (parseNumber(cell, context.decimal) !== null || parsePercent(cell, context.decimal) !== null || parseMoney(cell, context.decimal) !== null || parseDateOrDateTime(cell, context.dateOrder) !== null))) valued += 1;
    }
    if (filled > 0 && valued * 2 > filled) return { header: true, sure: true };
  }
  return { header: true, sure: false };
};
