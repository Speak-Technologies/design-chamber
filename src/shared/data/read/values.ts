// Reading one value as a number, money, a percent, a date, a date and time or yes/no (phase-4-data-technical.md AD-D4
// step 6). Pure and the same on every computer: no locale data, no `Date` in the local zone. A date is a civil day
// number (days since 1970-01-01, never shifted by a zone); a date and time is epoch milliseconds.
//
// A text that starts with `=`, `+`, `-` or `@` is never evaluated here: it is a number only when it is one (`-12`,
// `+3.5`), and anything else (`=1+1`, `@SUM(A1)`, `-x`) stays inert text. Nothing in this module runs a formula.

import type { DateOrder, DecimalMark, ValueContext } from './types.ts';

/** No number, money value, percent or date is longer than this; a longer text is never parsed (and never backtracks). */
export const VALUE_CHARS_MAX = 64;

/** The day number that marks a missing date in an `Int32Array`. */
export const MISSING_DAY = -2147483648;

/** Values that mean "nothing here": blank in a typed column, counted as a value that couldn't be read. Lower case. */
export const MISSING_MARKERS: ReadonlySet<string> = new Set([
  'n/a', 'na', '#n/a', 'null', 'none', 'nan', '-', '--', '?', '#value!', '#div/0!', '#ref!', '#name?', '#num!', '#null!',
]);

export const isMissingMarker = (text: string): boolean => text.length <= 8 && MISSING_MARKERS.has(text.trim().toLowerCase());

// ---- civil days ----

/** Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's `days_from_civil`). */
export const daysFromCivil = (year: number, month: number, day: number): number => {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
};

/** The date of a day number. */
export const civilFromDays = (days: number): { year: number; month: number; day: number } => {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
};

const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const isCivilDate = (year: number, month: number, day: number): boolean =>
  Number.isInteger(year) && year >= 1 && year <= 9999 && Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(day) && day >= 1 &&
  day <= (month === 2 && isLeap(year) ? 29 : (MONTH_DAYS[month - 1] ?? 0));

/** A day number as `YYYY-MM-DD`. */
export const isoOfDay = (days: number): string => {
  const { year, month, day } = civilFromDays(days);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

// ---- numbers ----

const POINT_PLAIN = /^(?:0|[1-9]\d*)?(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/;
const POINT_GROUPED = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/;
const COMMA_PLAIN = /^(?:0|[1-9]\d*)?(?:,\d+)?$/;
const COMMA_GROUPED = /^[1-9]\d{0,2}(?:([. \u00a0\u202f])\d{3})(?:\1\d{3})*(?:,\d+)?$/;

/** The text of a number without its sign, in the file's decimal mark, as a JavaScript number; null when it isn't one. */
const unsignedNumber = (body: string, decimal: DecimalMark): number | null => {
  if (body === '' || body === '.' || body === ',') return null;
  let normal: string | null = null;
  if (decimal === '.') {
    if (POINT_PLAIN.test(body) && /\d/.test(body) && !/^[eE]/.test(body) && !/^\.?[eE]/.test(body)) normal = body;
    else if (POINT_GROUPED.test(body)) normal = body.replace(/,/g, '');
  } else if (COMMA_PLAIN.test(body) && /\d/.test(body)) normal = body.replace(',', '.');
  else if (COMMA_GROUPED.test(body)) normal = body.replace(/[. \u00a0\u202f]/g, '').replace(',', '.');
  if (normal === null) return null;
  if (normal.startsWith('.')) normal = `0${normal}`;
  const value = Number(normal);
  if (!Number.isFinite(value)) return null;
  // Digits alone past 2^53 are an ID (an order or account number), not an amount: `Number` would round it, and two
  // IDs could become one value. Kept as text, like a code with a leading zero.
  if (/^\d+$/.test(body) && !Number.isSafeInteger(value)) return null;
  return value;
};

/** A sign in front (`-`, `+`, the minus sign U+2212) or accounting brackets around: the sign and what is left. */
const splitSign = (text: string): { negative: boolean; body: string } | null => {
  if (text.startsWith('(') && text.endsWith(')')) {
    const inner = text.slice(1, -1).trim();
    return /^[-+\u2212]/.test(inner) ? null : { negative: true, body: inner };
  }
  const first = text[0];
  if (first === '-' || first === '\u2212') return { negative: true, body: text.slice(1).trimStart() };
  if (first === '+') return { negative: false, body: text.slice(1).trimStart() };
  return { negative: false, body: text };
};

/**
 * A plain number: an optional sign or accounting brackets, digits grouped by threes with the other mark (`1,234.5`;
 * `1.234,5` or `1 234,5` with a decimal comma), a fraction, and with a decimal point an exponent. A leading zero
 * (`0123`, a code or a postal code) keeps the value text, and so do digits alone past 2^53 (`1234567890123456789`,
 * an ID that a number would round).
 */
export const parseNumber = (text: string, decimal: DecimalMark): number | null => {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.length > VALUE_CHARS_MAX) return null;
  const signed = splitSign(trimmed);
  if (signed === null) return null;
  const value = unsignedNumber(signed.body, decimal);
  if (value === null) return null;
  return signed.negative ? -value : value;
};

/** `12%`, `-3.5 %`: the fraction (0.12), or null. */
export const parsePercent = (text: string, decimal: DecimalMark): number | null => {
  const trimmed = text.trim();
  if (!trimmed.endsWith('%') || trimmed.length > VALUE_CHARS_MAX) return null;
  const value = parseNumber(trimmed.slice(0, -1), decimal);
  return value === null ? null : value / 100;
};

/** Currency marks and the ISO code each stands for. `$` is read as US dollars; the preview shows it and it can change. */
const CURRENCY_SYMBOLS: readonly (readonly [string, string])[] = [
  ['US$', 'USD'], ['CA$', 'CAD'], ['A$', 'AUD'], ['C$', 'CAD'], ['NZ$', 'NZD'], ['HK$', 'HKD'], ['R$', 'BRL'],
  ['$', 'USD'], ['€', 'EUR'], ['£', 'GBP'], ['¥', 'JPY'], ['₹', 'INR'], ['₩', 'KRW'], ['₽', 'RUB'],
  ['₺', 'TRY'], ['₪', 'ILS'], ['₫', 'VND'], ['₱', 'PHP'], ['฿', 'THB'], ['zł', 'PLN'],
];

/** The ISO 4217 codes read as a currency mark (a closed list, so `ABC 12` stays text). */
export const CURRENCY_CODES: ReadonlySet<string> = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'AUD', 'CAD', 'CHF', 'SEK', 'NOK', 'DKK', 'NZD', 'BRL', 'MXN', 'ZAR', 'SGD',
  'HKD', 'KRW', 'PLN', 'CZK', 'HUF', 'TRY', 'ILS', 'RUB', 'AED', 'SAR', 'THB', 'IDR', 'MYR', 'PHP', 'VND', 'TWD', 'ARS',
  'CLP', 'COP', 'PEN', 'EGP', 'NGN', 'KES', 'UAH', 'RON', 'BGN', 'ISK', 'QAR', 'KWD', 'PKR', 'BDT',
]);

/** A mark at the start or end of `text`: its currency and the text without it. */
const stripCurrency = (text: string): { currency: string; rest: string } | null => {
  const head = text.slice(0, 3);
  if (/^[A-Z]{3}$/.test(head) && CURRENCY_CODES.has(head) && (text.length === 3 || /[\s\d.,(+\-\u2212]/.test(text[3] ?? ''))) {
    return { currency: head, rest: text.slice(3).trim() };
  }
  const tail = text.slice(-3);
  if (/^[A-Z]{3}$/.test(tail) && CURRENCY_CODES.has(tail) && (text.length === 3 || /[\s\d.,)]/.test(text[text.length - 4] ?? ''))) {
    return { currency: tail, rest: text.slice(0, -3).trim() };
  }
  for (const [symbol, currency] of CURRENCY_SYMBOLS) {
    if (text.startsWith(symbol)) return { currency, rest: text.slice(symbol.length).trim() };
    if (text.endsWith(symbol)) return { currency, rest: text.slice(0, -symbol.length).trim() };
  }
  return null;
};

/** A money value: a currency symbol or ISO code before or after a number, a sign on either side of a leading mark. */
export const parseMoney = (text: string, decimal: DecimalMark): { value: number; currency: string } | null => {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.length > VALUE_CHARS_MAX) return null;
  let negative = false;
  let body = trimmed;
  if (body.startsWith('(') && body.endsWith(')')) {
    negative = true;
    body = body.slice(1, -1).trim();
  } else if (body[0] === '-' || body[0] === '\u2212') {
    negative = true;
    body = body.slice(1).trim();
  }
  const marked = stripCurrency(body);
  if (marked === null || marked.rest === '') return null;
  const value = parseNumber(marked.rest, decimal);
  if (value === null || (negative && value < 0)) return null;
  return { value: negative ? -value : value, currency: marked.currency };
};

/** `true`, `false`, `yes`, `no`, any case. */
export const parseYesNo = (text: string): boolean | null => {
  const word = text.trim().toLowerCase();
  if (word === 'true' || word === 'yes') return true;
  if (word === 'false' || word === 'no') return false;
  return null;
};

// ---- dates ----

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const YEAR_FIRST = /^(\d{4})([/.])(\d{1,2})\2(\d{1,2})$/;
const YEAR_LAST = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/;
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/** The two leading fields of a `a/b/yyyy` date, the only form whose order is a guess. */
export const slashDateFields = (text: string): { first: number; second: number } | null => {
  const trimmed = text.trim();
  if (trimmed.length > 10) return null;
  const match = YEAR_LAST.exec(trimmed);
  return match === null ? null : { first: Number(match[1]), second: Number(match[3]) };
};

/** A date only: ISO `YYYY-MM-DD`, `YYYY/MM/DD`, or `a/b/YYYY` (also with dots or dashes) in `order`. A day number, or null. */
export const parseDate = (text: string, order: DateOrder): number | null => {
  const trimmed = text.trim();
  if (trimmed.length > 10 || trimmed.length < 8) return null;
  let year: number;
  let month: number;
  let day: number;
  const iso = ISO_DATE.exec(trimmed) ?? YEAR_FIRST.exec(trimmed);
  if (iso !== null) {
    const isoForm = iso.length === 4;
    year = Number(iso[1]);
    month = Number(isoForm ? iso[2] : iso[3]);
    day = Number(isoForm ? iso[3] : iso[4]);
  } else {
    const match = YEAR_LAST.exec(trimmed);
    if (match === null || order === 'ymd') return null;
    year = Number(match[4]);
    const a = Number(match[1]);
    const b = Number(match[3]);
    month = order === 'dmy' ? b : a;
    day = order === 'dmy' ? a : b;
  }
  return isCivilDate(year, month, day) ? daysFromCivil(year, month, day) : null;
};

const DAY_MS = 86_400_000;

/**
 * An ISO date and time (`T` or a space, seconds and a fraction optional). With `Z` or an offset it is an instant; without
 * one it is a wall time stored as if it were UTC (`offset: false`, labelled "no time zone"). Epoch milliseconds, or null.
 */
export const parseDateTime = (text: string): { ms: number; offset: boolean } | null => {
  const trimmed = text.trim();
  if (trimmed.length > 40) return null;
  const match = ISO_DATE_TIME.exec(trimmed);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const fraction = match[7] === undefined ? 0 : Number(`0.${match[7]}`);
  if (!isCivilDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null;
  let ms = daysFromCivil(year, month, day) * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000 + Math.floor(fraction * 1000);
  const zone = match[8];
  if (zone === undefined) return { ms, offset: false };
  if (zone.toUpperCase() !== 'Z') {
    const digits = zone.slice(1).replace(':', '');
    const hours = Number(digits.slice(0, 2));
    const minutes = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    if (hours > 23 || minutes > 59) return null;
    ms -= (zone[0] === '-' ? -1 : 1) * (hours * 60 + minutes) * 60_000;
  }
  return { ms, offset: true };
};

/** A date or a date and time, for a datetime column: a date alone is midnight, wall time. */
export const parseDateOrDateTime = (text: string, order: DateOrder): { ms: number; offset: boolean } | null => {
  const day = parseDate(text, order);
  if (day !== null) return { ms: day * DAY_MS, offset: false };
  return parseDateTime(text);
};

/** The context a reader starts from before the file has shown its evidence. */
export const DEFAULT_VALUE_CONTEXT: ValueContext = Object.freeze({ decimal: '.', dateOrder: 'mdy' });
