// Numbers, money, percents, dates and yes/no written for a chart, a headline number or a table cell
// (documentation/specs/phase-4-data-technical.md AD-D2, AD-D4 storage, AD-D7 dates). Pure; `Intl` only, with every
// formatter kept once per (locale, options) and a plain fallback when `Intl` refuses an option, so writing a value
// never throws.
//
// Rules:
// - missing (null, NaN, Infinity, not a number) writes "n/a", never 0;
// - money uses the column's ISO 4217 code (three capital letters, else the plain number and the code as written
//   after it when it is a safe code, else just the number);
// - percent values are fractions (0.12 writes 12%);
// - dates are civil day numbers written in UTC, so a date never shifts across time zones; datetimes are epoch
//   milliseconds written in the asked zone, except those of a column with no time zone (`noTimeZone`), which are
//   wall times written as they are; a bucket writes its period ("Mar 2026", "Q1 2026", "2026");
// - `compact` (axis ticks, tight cards) writes 1.2K, 3.4M.

import type { RowValue } from '../types.ts';
import { cleanText } from './text-width.ts';
import type { ValueFormat } from './types.ts';

export const NA = 'n/a';
const DEFAULT_LOCALE = 'en-US';
const DAY_MS = 86_400_000;
/** Day numbers outside this range are not dates JavaScript can write (±100,000,000 days of the epoch). */
const DAY_LIMIT = 100_000_000;

const localeCache = new Map<string, string>();

/** A locale `Intl` accepts, else `en-US`. */
export const safeLocale = (locale: unknown): string => {
  if (typeof locale !== 'string' || locale === '' || locale.length > 64) return DEFAULT_LOCALE;
  const known = localeCache.get(locale);
  if (known !== undefined) return known;
  let out = DEFAULT_LOCALE;
  try {
    out = Intl.getCanonicalLocales(locale)[0] ?? DEFAULT_LOCALE;
    // A canonical tag Intl still cannot format with falls back too.
    new Intl.NumberFormat(out).format(1);
  } catch {
    out = DEFAULT_LOCALE;
  }
  if (localeCache.size < 64) localeCache.set(locale, out);
  return out;
};

const zoneCache = new Map<string, string>();
/** A time zone `Intl` accepts, else UTC. */
export const safeTimeZone = (zone: unknown): string => {
  if (typeof zone !== 'string' || zone === '' || zone.length > 64) return 'UTC';
  const known = zoneCache.get(zone);
  if (known !== undefined) return known;
  let out = 'UTC';
  try {
    out = new Intl.DateTimeFormat(DEFAULT_LOCALE, { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    out = 'UTC';
  }
  if (zoneCache.size < 64) zoneCache.set(zone, out);
  return out;
};

const numberFormats = new Map<string, Intl.NumberFormat>();
const numberFormat = (locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat => {
  const key = `${locale}|${JSON.stringify(options)}`;
  let made = numberFormats.get(key);
  if (made === undefined) {
    try {
      made = new Intl.NumberFormat(locale, options);
    } catch {
      made = new Intl.NumberFormat(DEFAULT_LOCALE, { maximumFractionDigits: 2 });
    }
    if (numberFormats.size > 256) numberFormats.clear();
    numberFormats.set(key, made);
  }
  return made;
};

const dateFormats = new Map<string, Intl.DateTimeFormat>();
const dateFormat = (locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const key = `${locale}|${JSON.stringify(options)}`;
  let made = dateFormats.get(key);
  if (made === undefined) {
    try {
      made = new Intl.DateTimeFormat(locale, options);
    } catch {
      made = new Intl.DateTimeFormat(DEFAULT_LOCALE, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
    }
    if (dateFormats.size > 256) dateFormats.clear();
    dateFormats.set(key, made);
  }
  return made;
};

const CURRENCY = /^[A-Z]{3}$/;

/** A finite number from a cell or a result value, else null (missing). Booleans are 1 and 0. */
export const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return null;
};

const styleOf = (format: ValueFormat): 'number' | 'money' | 'percent' | 'compact' => {
  if (format.as === 'compact' || format.as === 'percent' || format.as === 'money' || format.as === 'number') return format.as;
  if (format.type === 'money') return 'money';
  if (format.type === 'percent') return 'percent';
  return 'number';
};

export type FormatOptions = { locale: string; timeZone?: string; compact?: boolean };

/** Past this size a number is written in scientific notation (1.2E18): compact names run out at trillions. */
const HUGE = 1e15;
/** Under this size (0.01, or 0.01% for a percent) two decimals would write 0. */
const SMALL = 0.01;
const TINY = 1e-6;

const writeNumber = (n: number, format: ValueFormat, opts: FormatOptions): string => {
  const style = styleOf(format);
  const compact = opts.compact === true || style === 'compact';
  const short: Intl.NumberFormatOptions = Math.abs(n) >= HUGE ? { notation: 'scientific', maximumFractionDigits: 2 } : compact ? { notation: 'compact', maximumFractionDigits: 1 } : {};
  // Zero never carries a minus sign (a stored -0, or a value that rounds to it).
  // ('negative' is ES2023: Node 22 and the host's Chromium have it, this project's TypeScript lib does not name it.)
  const sign = { signDisplay: 'negative' } as unknown as Intl.NumberFormatOptions;
  // A value too small for the usual decimals keeps two digits that mean something, instead of writing 0.
  const size = style === 'percent' ? Math.abs(n) * 100 : Math.abs(n);
  // Past six zeros it is written as 1.2E-9, so the text stays short.
  const small: Intl.NumberFormatOptions = size > 0 && size < TINY ? { notation: 'scientific', maximumFractionDigits: 2 } : size > 0 && size < SMALL ? { maximumSignificantDigits: 2 } : {};
  if (style === 'percent') return numberFormat(opts.locale, { style: 'percent', maximumFractionDigits: 1, ...sign, ...short, ...small }).format(n);
  if (style === 'money') {
    const code = typeof format.currency === 'string' && CURRENCY.test(format.currency) ? format.currency : null;
    if (code !== null) return numberFormat(opts.locale, { style: 'currency', currency: code, ...sign, ...short, ...small }).format(n);
  }
  const unit = format.type === 'number' || format.type === 'money' ? cleanText(format.unit ?? '', 12) : '';
  const text = numberFormat(opts.locale, { maximumFractionDigits: 2, ...sign, ...short, ...small }).format(n);
  return unit === '' ? text : `${text} ${unit}`;
};

const QUARTER = (month: number): number => Math.floor(month / 3) + 1;

/** A civil day number as a date, in UTC (never shifted). `bucket` writes the period it starts. */
export const writeDay = (day: number, opts: FormatOptions, bucket?: ValueFormat['bucket']): string => {
  if (!Number.isFinite(day) || Math.abs(day) > DAY_LIMIT) return NA;
  const date = new Date(Math.round(day) * DAY_MS);
  if (bucket === 'year') return dateFormat(opts.locale, { timeZone: 'UTC', year: 'numeric' }).format(date);
  if (bucket === 'quarter') return `Q${QUARTER(date.getUTCMonth())} ${dateFormat(opts.locale, { timeZone: 'UTC', year: 'numeric' }).format(date)}`;
  if (bucket === 'month') return dateFormat(opts.locale, { timeZone: 'UTC', year: 'numeric', month: 'short' }).format(date);
  return dateFormat(opts.locale, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }).format(date);
};

/** `wall`: a time written with no zone is kept as UTC and written as it is, on every computer (AD-D4 step 6). */
const writeInstant = (ms: number, opts: FormatOptions, wall: boolean): string => {
  if (!Number.isFinite(ms) || Math.abs(ms) > DAY_LIMIT * DAY_MS) return NA;
  return dateFormat(opts.locale, { timeZone: wall ? 'UTC' : safeTimeZone(opts.timeZone), year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
};

/**
 * One value as text, by its format. Text values are cleaned and capped; anything that is not a value of the
 * format's type writes "n/a".
 */
export const formatValue = (value: RowValue | undefined, format: ValueFormat, opts: FormatOptions): string => {
  if (value === null || value === undefined) return NA;
  switch (format.type) {
    case 'text':
      return typeof value === 'string' ? cleanText(value) : typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : NA;
    case 'yesno': {
      if (typeof value === 'boolean') return value ? 'Yes' : 'No';
      const n = toNumber(value);
      return n === null ? NA : n !== 0 ? 'Yes' : 'No';
    }
    case 'date': {
      const n = toNumber(value);
      return n === null ? NA : writeDay(n, opts, format.bucket);
    }
    case 'datetime': {
      const n = toNumber(value);
      if (n === null) return NA;
      return format.bucket !== undefined ? writeDay(Math.floor(n / DAY_MS), opts, format.bucket) : writeInstant(n, opts, format.noTimeZone === true);
    }
    default: {
      const n = toNumber(value);
      return n === null ? NA : writeNumber(n, format, opts);
    }
  }
};

/** An x value: a number or date by the format, a string as cleaned text. */
export const formatX = (value: string | number | null | undefined, format: ValueFormat, opts: FormatOptions): string => {
  if (typeof value === 'string') return format.type === 'text' || format.type === 'yesno' ? formatValue(value, { type: 'text' }, opts) : cleanText(value);
  if (value === null || value === undefined) return NA;
  return formatValue(value, format.type === 'text' ? { type: 'number' } : format, opts);
};

/** A signed change as a percent ("+12.5%", "-3%"), or null when there is nothing to compare with. */
export const formatChange = (value: number | null, base: number | null, locale: string): { text: string; sign: -1 | 0 | 1 } | null => {
  if (value === null || base === null || base === 0) return null;
  const change = (value - base) / Math.abs(base);
  if (!Number.isFinite(change)) return null;
  const sign: -1 | 0 | 1 = change > 0 ? 1 : change < 0 ? -1 : 0;
  const size: Intl.NumberFormatOptions = Math.abs(change) >= HUGE ? { notation: 'scientific', maximumFractionDigits: 2 } : Math.abs(change) >= 1e4 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 1 };
  const text = numberFormat(locale, { style: 'percent', signDisplay: 'exceptZero', ...size }).format(change);
  return { text, sign };
};
