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
// - `compact` (axis ticks, tight cards) writes 1.2K, 3.4M;
// - from a thousand trillion up, and under a millionth, a number is a power of ten (5.98×10¹⁸, 1.2×10⁻⁹) in every
//   place it is written (axis, headline number, table, change), never E notation.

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

/**
 * `compact` writes 1.2K; `digits` (0 to 4) sets the most decimals of a compact, plain or power-of-ten number, so an
 * axis can ask for 1.02K when 1K would repeat (`tickLabels`).
 */
export type FormatOptions = { locale: string; timeZone?: string; compact?: boolean; digits?: number };

/** Past this size a number is written as a power of ten (5.98×10¹⁸): compact names run out at trillions. */
const HUGE = 1e15;
/** Under this size (0.01, or 0.01% for a percent) two decimals would write 0. */
const SMALL = 0.01;
const TINY = 1e-6;

const SUPERSCRIPT: Readonly<Record<string, string>> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

/**
 * A number `Intl` wrote in scientific notation, rewritten as a power of ten: "5.98E18" is "5.98×10¹⁸", "1.2E-9" is
 * "1.2×10⁻⁹". Every other part (sign, currency, percent, the locale's decimal mark) stays as `Intl` wrote it. An
 * exponent in digits other than 0 to 9 keeps them, after "×10^".
 */
const writePower = (formatter: Intl.NumberFormat, n: number): string => {
  const parts = formatter.formatToParts(n);
  const exponent = parts.filter((p) => p.type === 'exponentMinusSign' || p.type === 'exponentInteger').map((p) => p.value).join('');
  const plain = /^-?[0-9]+$/.test(exponent);
  const power = plain ? `×10${Array.from(exponent, (ch) => (ch === '-' ? '⁻' : (SUPERSCRIPT[ch] ?? ch))).join('')}` : `×10^${exponent}`;
  let out = '';
  for (const p of parts) {
    if (p.type === 'exponentSeparator') out += power;
    else if (p.type !== 'exponentMinusSign' && p.type !== 'exponentInteger') out += p.value;
  }
  return out;
};

const digitsOf = (opts: FormatOptions): number | undefined => (typeof opts.digits === 'number' && Number.isFinite(opts.digits) ? Math.min(4, Math.max(0, Math.floor(opts.digits))) : undefined);

const writeNumber = (n: number, format: ValueFormat, opts: FormatOptions): string => {
  const style = styleOf(format);
  const compact = opts.compact === true || style === 'compact';
  const digits = digitsOf(opts);
  const huge = Math.abs(n) >= HUGE;
  // Compact names its minimum: Node 22's Intl takes a currency's two decimals as the floor ($30.0) where newer engines
  // and the spec's compact default take none ($30), so the same value reads the same everywhere.
  const short: Intl.NumberFormatOptions = huge ? { notation: 'scientific', maximumFractionDigits: digits ?? 2 } : compact ? { notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: digits ?? 1 } : {};
  // Zero never carries a minus sign (a stored -0, or a value that rounds to it).
  // ('negative' is ES2023: Node 22 and the host's Chromium have it, this project's TypeScript lib does not name it.)
  const sign = { signDisplay: 'negative' } as unknown as Intl.NumberFormatOptions;
  // A value too small for the usual decimals keeps two digits that mean something, instead of writing 0.
  const size = style === 'percent' ? Math.abs(n) * 100 : Math.abs(n);
  // Past six zeros it is written as a power of ten (1.2×10⁻⁹), so the text stays short.
  const tiny = size > 0 && size < TINY;
  const small: Intl.NumberFormatOptions = tiny ? { notation: 'scientific', maximumFractionDigits: 2 } : size > 0 && size < SMALL ? { maximumSignificantDigits: 2 } : {};
  const write = (options: Intl.NumberFormatOptions): string => {
    const formatter = numberFormat(opts.locale, options);
    return huge || tiny ? writePower(formatter, n) : formatter.format(n);
  };
  // An asked number of decimals on a plain number (an axis that needs them to tell its ticks apart).
  const plainDigits: Intl.NumberFormatOptions = digits !== undefined && !huge && !compact ? { minimumFractionDigits: 0, maximumFractionDigits: digits } : {};
  if (style === 'percent') return write({ style: 'percent', maximumFractionDigits: 1, ...sign, ...plainDigits, ...short, ...small });
  if (style === 'money') {
    const code = typeof format.currency === 'string' && CURRENCY.test(format.currency) ? format.currency : null;
    if (code !== null) return write({ style: 'currency', currency: code, ...sign, ...plainDigits, ...short, ...small });
  }
  const unit = format.type === 'number' || format.type === 'money' ? cleanText(format.unit ?? '', 12) : '';
  const text = write({ maximumFractionDigits: 2, ...sign, ...plainDigits, ...short, ...small });
  return unit === '' ? text : `${text} ${unit}`;
};

const allDifferent = (labels: readonly string[]): boolean => new Set(labels).size === labels.length;
const widest = (labels: readonly string[]): number => Math.max(0, ...labels.map((l) => Array.from(l).length));

/**
 * The labels of one value axis's ticks. Compact first (2K, 1.5M), as before; when two ticks would read the same
 * (1,000 and 1,020 both "1K"), the fewest extra decimals that tell every tick apart, compact (1.02K) or plain
 * (1,020), whichever is narrower, plain on a tie. Never throws; the same ticks always give the same labels.
 */
export const tickLabels = (ticks: readonly number[], format: ValueFormat, opts: FormatOptions): string[] => {
  const write = (o: FormatOptions): string[] => ticks.map((t) => formatValue(t, format, o));
  const first = write({ ...opts, compact: true });
  if (allDifferent(first)) return first;
  let compact: string[] | null = null;
  for (let digits = 2; digits <= 4 && compact === null; digits += 1) {
    const labels = write({ ...opts, compact: true, digits });
    if (allDifferent(labels)) compact = labels;
  }
  let plain: string[] | null = null;
  // A compact format (format.as) stays compact: only its decimals can change.
  if (format.as !== 'compact') {
    for (let digits = 0; digits <= 4 && plain === null; digits += 1) {
      const labels = write({ ...opts, compact: false, digits });
      if (allDifferent(labels)) plain = labels;
    }
  }
  if (plain !== null && (compact === null || widest(plain) <= widest(compact))) return plain;
  return compact ?? first;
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

/**
 * Days and weeks written without their year ("Sep 28"), for a category axis too narrow for the full dates. Only when
 * they all fall in one year, so no two read the same; null for anything else.
 */
export const datesWithoutYear = (values: readonly (string | number | null)[], format: ValueFormat, opts: FormatOptions): string[] | null => {
  const byDay = format.bucket === 'day' || format.bucket === 'week';
  if (format.type === 'date' ? format.bucket !== undefined && !byDay : format.type !== 'datetime' || !byDay) return null;
  const days: Date[] = [];
  for (const value of values) {
    const n = toNumber(value);
    const day = n === null ? NaN : format.type === 'datetime' ? Math.floor(n / DAY_MS) : Math.round(n);
    if (!(Math.abs(day) <= DAY_LIMIT)) return null;
    days.push(new Date(day * DAY_MS));
  }
  if (new Set(days.map((day) => day.getUTCFullYear())).size !== 1) return null;
  const written = dateFormat(opts.locale, { timeZone: 'UTC', month: 'short', day: 'numeric' });
  return days.map((day) => written.format(day));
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
  const huge = Math.abs(change) >= HUGE;
  const size: Intl.NumberFormatOptions = huge ? { notation: 'scientific', maximumFractionDigits: 2 } : Math.abs(change) >= 1e4 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 1 };
  const formatter = numberFormat(locale, { style: 'percent', signDisplay: 'exceptZero', ...size });
  const text = huge ? writePower(formatter, change) : formatter.format(change);
  return { text, sign };
};
