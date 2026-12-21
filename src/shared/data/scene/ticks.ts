// Nice numbers, nice ticks and calendar ticks for the data scene's axes (documentation/specs/phase-4-data-technical.md
// AD-D2). Pure and deterministic: the same domain and count always give the same ticks, every tick is finite, and
// no input (NaN, Infinity, equal ends, reversed ends, 1e308) throws.

/** Values are clamped to this before any axis maths, so a span never overflows to Infinity. */
export const VALUE_LIMIT = 1e300;
/** At most this many ticks on any axis, whatever the caller asks. */
export const TICKS_MAX = 12;

export const clampValue = (n: number): number => Math.min(VALUE_LIMIT, Math.max(-VALUE_LIMIT, n));

/** Heckbert's nice number: 1, 2, 5 or 10 times a power of ten, rounded or taken as the ceiling. */
export const niceNumber = (value: number, round: boolean): number => {
  if (!(value > 0) || !Number.isFinite(value)) return 1;
  const exponent = Math.floor(Math.log10(value));
  const power = 10 ** exponent;
  if (!Number.isFinite(power) || power === 0) return 1;
  const fraction = value / power;
  let nice: number;
  if (round) nice = fraction < 1.5 ? 1 : fraction < 3 ? 2 : fraction < 7 ? 5 : 10;
  else nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
};

/** A tick value without floating dust (0.30000000000000004 is 0.3). */
const tidy = (n: number): number => {
  const out = Number(n.toPrecision(12));
  return Object.is(out, -0) ? 0 : out;
};

export type NiceTicks = { min: number; max: number; step: number; ticks: number[] };

/**
 * A nice domain covering `[lo, hi]` and its ticks, about `count` of them (2 to `TICKS_MAX`). Equal ends widen to a
 * range around the value; non-finite ends become 0 and 1.
 */
export const niceTicks = (lo: number, hi: number, count: number): NiceTicks => {
  let a = Number.isFinite(lo) ? clampValue(lo) : 0;
  let b = Number.isFinite(hi) ? clampValue(hi) : 1;
  if (a > b) [a, b] = [b, a];
  if (a === b) {
    const pad = a === 0 ? 1 : Math.abs(a) * 0.1;
    a -= pad;
    b += pad;
  }
  const wanted = Math.min(TICKS_MAX, Math.max(2, Math.floor(Number.isFinite(count) ? count : 5)));
  const range = niceNumber(b - a, false);
  let step = niceNumber(range / (wanted - 1), true);
  let min = Math.floor(a / step) * step;
  let max = Math.ceil(b / step) * step;
  // Rounding can still give more ticks than asked: step up the ladder until it fits.
  for (let guard = 0; guard < 8 && (max - min) / step + 1 > TICKS_MAX; guard += 1) {
    step = niceNumber(step * 2, true);
    min = Math.floor(a / step) * step;
    max = Math.ceil(b / step) * step;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return { min: a, max: b, step: b - a, ticks: [a, b] };
  const ticks: number[] = [];
  const n = Math.round((max - min) / step);
  for (let i = 0; i <= n && i <= TICKS_MAX; i += 1) ticks.push(tidy(min + i * step));
  return { min: tidy(min), max: tidy(max), step, ticks };
};

// ---- calendar ticks on civil day numbers ----

export type CalendarUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';
export type CalendarTicks = { unit: CalendarUnit; ticks: number[] };

const DAY_STEPS: readonly { unit: CalendarUnit; days: number; every: number }[] = [
  { unit: 'day', days: 1, every: 1 },
  { unit: 'day', days: 2, every: 2 },
  { unit: 'week', days: 7, every: 1 },
  { unit: 'week', days: 14, every: 2 },
  { unit: 'month', days: 30, every: 1 },
  { unit: 'quarter', days: 91, every: 3 },
  { unit: 'month', days: 182, every: 6 },
  { unit: 'year', days: 365, every: 1 },
];
/** 1970-01-05 was a Monday: weeks start Monday (ISO). */
const MONDAY = 4;
const DAY_MS = 86_400_000;

const monthIndex = (day: number): number => {
  const d = new Date(day * DAY_MS);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};
const dayOfMonthIndex = (index: number): number => Date.UTC(Math.floor(index / 12), ((index % 12) + 12) % 12, 1) / DAY_MS;

/**
 * Ticks on whole civil days, weeks (Mondays), months, quarters or years between `lo` and `hi` (day numbers), at most
 * `count` of them (2 to `TICKS_MAX`). Years step by 1, 2, 5, 10 and up as the span needs.
 */
export const calendarTicks = (lo: number, hi: number, count: number): CalendarTicks => {
  const a = Number.isFinite(lo) ? Math.max(-1e8, Math.min(1e8, lo)) : 0;
  const b = Number.isFinite(hi) ? Math.max(-1e8, Math.min(1e8, hi)) : a + 1;
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  const wanted = Math.min(TICKS_MAX, Math.max(2, Math.floor(Number.isFinite(count) ? count : 5)));
  const span = Math.max(1, end - start);
  const pick = DAY_STEPS.find((s) => span / s.days <= wanted - 1);
  if (pick !== undefined && (pick.unit === 'day' || pick.unit === 'week')) {
    const offset = pick.unit === 'week' ? MONDAY : 0;
    const first = Math.ceil((start - offset) / pick.days) * pick.days + offset;
    const ticks: number[] = [];
    for (let t = first; t <= end && ticks.length < TICKS_MAX; t += pick.days) ticks.push(t);
    return { unit: pick.unit, ticks };
  }
  if (pick !== undefined && pick.unit !== 'year') {
    const every = pick.every;
    let index = Math.ceil(monthIndex(Math.ceil(start)) / every) * every;
    if (dayOfMonthIndex(index) < start) index += every;
    const ticks: number[] = [];
    for (; dayOfMonthIndex(index) <= end && ticks.length < TICKS_MAX; index += every) ticks.push(dayOfMonthIndex(index));
    return { unit: pick.unit === 'quarter' || every === 3 ? 'quarter' : 'month', ticks };
  }
  const years = span / 365.25;
  const every = niceNumber(Math.max(1, years / (wanted - 1)), false);
  const firstYear = Math.ceil(new Date(Math.ceil(start) * DAY_MS).getUTCFullYear() / every) * every;
  const ticks: number[] = [];
  for (let y = firstYear; ticks.length < TICKS_MAX; y += every) {
    const t = Date.UTC(y, 0, 1) / DAY_MS;
    if (!Number.isFinite(t) || t > end) break;
    if (t >= start) ticks.push(t);
  }
  return { unit: 'year', ticks };
};
