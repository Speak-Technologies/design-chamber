// The words and rules of a data page's filters (documentation/specs/phase-4-data-technical.md AD-D12): which filters the
// page declares, what each one is set to, the chips that say so, the value a click on a bar sets, the date presets, and
// the formulas a part shows. Pure: no DOM. The page definition and everything stored in the host are untrusted, so each
// is read defensively; the SERVICE is what refuses a value outside a filter's rule (`checkFilterValue`), this only keeps
// the user from sending one by mistake and says the service's refusal in plain words.

import type { DatasetView } from '../../shared/api.ts';
import type { ParamValue } from '../../shared/data/approval.ts';
import { FILTER_GONE_TEXT, fallsBack } from '../../shared/data/step-filters.ts';
import type { FilterKind, FilterValue, TraceRef } from '../../shared/data/types.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { DATA_FILTER_OPTIONS_MAX, DATA_FILTERS_MAX, DATA_ID_PATTERN, DATA_LABEL_MAX } from '../../shared/limits.ts';
import { curlyApostrophes } from './format.ts';

const KINDS: ReadonlySet<string> = new Set<FilterKind>(['select', 'multi', 'date-range', 'search']);
const PRESETS = ['7d', '30d', '90d', 'month', 'quarter', 'year'] as const;
export type DatePreset = (typeof PRESETS)[number];

/** The service's sentence for a refused value, as the window writes it (curly apostrophe). */
export const FILTER_REFUSED_TEXT = 'That value isn’t allowed here.';
/** A stored value or a chosen value the data no longer has (the same words an export's header uses). */
export { FILTER_GONE_TEXT };
export const FILTER_GONE_NOTE = 'This filter’s column or value isn’t in the data any more. Clear it to see everything.';
/** At most this many clicks narrow a page at once (the service keeps ten). */
export const CLICKS_MAX = 10;
/** The search charset and length (AD-D12); `test/ui/data/data-filters-model.test.ts` holds it equal to the service's. */
export const SEARCH_CHARS = /^[\p{L}\p{N} .,\-_@'&]*$/u;
export const SEARCH_LENGTH_MAX = 100;
/** The most the host keeps for one page's view state (AD-D12: 64 KiB). */
export const VIEW_STATE_BYTES_MAX = 64 * 1024;

const oneLine = (value: unknown, max: number): string => {
  if (typeof value !== 'string') return '';
  const words = stripInvisible(value.slice(0, max * 4)).replace(/\s+/gu, ' ').trim();
  const chars = Array.from(words);
  return chars.length <= max ? words : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
};
const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// ---------------------------------------------------------------- what the page declares

export type FilterDef = {
  id: string;
  label: string;
  kind: FilterKind;
  target: { dataset: string; column: string }[];
  /** select and multi: the listed values, or `column` (the data's own distinct values). */
  values: string[] | 'column';
  from: string | null;
  to: string | null;
  presets: DatePreset[];
  maxLength: number;
  /** The agent's default value, or undefined. */
  default: FilterValue | undefined;
  asksSource: boolean;
  /** The source parameter a filter that asks the source fills in; null for a filter on the rows. */
  asks: { dataset: string; param: string } | null;
};

const valueOf = (kind: FilterKind, raw: unknown): FilterValue | undefined => {
  if (kind === 'select' || kind === 'search') return typeof raw === 'string' ? oneLine(raw, DATA_LABEL_MAX) : undefined;
  if (kind === 'multi') return Array.isArray(raw) ? raw.filter((one): one is string => typeof one === 'string').slice(0, DATA_FILTER_OPTIONS_MAX).map((one) => oneLine(one, DATA_LABEL_MAX)) : undefined;
  if (!isPlain(raw)) return undefined;
  const out: { from?: string; to?: string } = {};
  if (typeof raw.from === 'string') out.from = raw.from.slice(0, 10);
  if (typeof raw.to === 'string') out.to = raw.to.slice(0, 10);
  return out;
};

/** The filters a data.json declares (untrusted): valid ids once each, a known kind, at most `DATA_FILTERS_MAX`. */
export const filterDefsOf = (definition: unknown): FilterDef[] => {
  const list = isPlain(definition) && Array.isArray(definition.filters) ? definition.filters : [];
  const out: FilterDef[] = [];
  const seen = new Set<string>();
  for (const raw of list.slice(0, DATA_FILTERS_MAX * 4)) {
    if (out.length >= DATA_FILTERS_MAX) break;
    if (!isPlain(raw) || typeof raw.id !== 'string' || !DATA_ID_PATTERN.test(raw.id) || seen.has(raw.id)) continue;
    if (typeof raw.kind !== 'string' || !KINDS.has(raw.kind)) continue;
    seen.add(raw.id);
    const kind = raw.kind as FilterKind;
    const rule = isPlain(raw.rule) ? raw.rule : {};
    const targets = Array.isArray(raw.target) ? raw.target : [];
    const values = Array.isArray(rule.values) ? rule.values.filter((one): one is string => typeof one === 'string').slice(0, DATA_FILTER_OPTIONS_MAX).map((one) => oneLine(one, DATA_LABEL_MAX)) : 'column';
    const maxLength = typeof rule.maxLength === 'number' && Number.isInteger(rule.maxLength) ? Math.min(SEARCH_LENGTH_MAX, Math.max(1, rule.maxLength)) : SEARCH_LENGTH_MAX;
    out.push({
      id: raw.id,
      label: oneLine(raw.label, DATA_LABEL_MAX) || raw.id,
      kind,
      target: targets.filter(isPlain).filter((t) => typeof t.dataset === 'string' && typeof t.column === 'string').slice(0, 20).map((t) => ({ dataset: String(t.dataset), column: String(t.column) })),
      values,
      from: typeof rule.from === 'string' && isoDay(rule.from) ? rule.from : null,
      to: typeof rule.to === 'string' && isoDay(rule.to) ? rule.to : null,
      presets: Array.isArray(rule.presets) ? PRESETS.filter((p) => (rule.presets as unknown[]).includes(p)) : [],
      maxLength,
      default: raw.default === undefined ? undefined : valueOf(kind, raw.default),
      asksSource: isPlain(raw.asksSource),
      asks: isPlain(raw.asksSource) && typeof raw.asksSource.dataset === 'string' && typeof raw.asksSource.param === 'string' ? { dataset: raw.asksSource.dataset, param: raw.asksSource.param } : null,
    });
  }
  return out;
};

/** dataset id → its column names → type, from the definition (untrusted). */
export type ColumnIndex = Map<string, Map<string, string>>;
export const columnIndexOf = (definition: unknown): ColumnIndex => {
  const out: ColumnIndex = new Map();
  const list = isPlain(definition) && Array.isArray(definition.datasets) ? definition.datasets : [];
  for (const raw of list.slice(0, 200)) {
    if (!isPlain(raw) || typeof raw.id !== 'string') continue;
    const columns = new Map<string, string>();
    for (const c of (Array.isArray(raw.columns) ? raw.columns : []).slice(0, 500)) if (isPlain(c) && typeof c.name === 'string') columns.set(c.name, typeof c.type === 'string' ? c.type : 'text');
    out.set(raw.id, columns);
  }
  return out;
};

/** Whether the filter still points at data that exists: some target's dataset and column are on the page. */
export const targetsExist = (def: FilterDef, columns: ColumnIndex): boolean => def.target.some((t) => columns.get(t.dataset)?.has(t.column) === true);

// ---------------------------------------------------------------- the state

export type ClickFilter = { column: string; value: string };
/** `values`: what the user set, by filter id (an empty value is a deliberate "All"); an id with no entry has its default. */
export type FilterState = { values: Record<string, FilterValue>; clicks: ClickFilter[] };
export const emptyState = (): FilterState => ({ values: {}, clicks: [] });

export const isEmptyValue = (value: FilterValue | null | undefined): boolean => {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return (value.from === undefined || value.from === '') && (value.to === undefined || value.to === '');
};

/** The value the filter has now: what the user set, else the agent's default; null for "All". */
export const effectiveValue = (def: FilterDef, state: FilterState): FilterValue | null => {
  const set = Object.hasOwn(state.values, def.id) ? state.values[def.id] : def.default;
  return isEmptyValue(set) ? null : (set ?? null);
};

const sameValue = (a: FilterValue | null, b: FilterValue | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether the page is narrowed by anything the agent did not set: the Reset chip shows. */
export const isNarrowed = (defs: readonly FilterDef[], state: FilterState): boolean => {
  if (state.clicks.length > 0) return true;
  for (const id of Object.keys(state.values)) {
    const def = defs.find((d) => d.id === id);
    if (def === undefined) return true;
    if (!sameValue(effectiveValue(def, state), isEmptyValue(def.default) ? null : (def.default ?? null))) return true;
  }
  return false;
};

/** The `filters` of a query or trace: only filters the page declares, set by the user. */
export const bodyFilters = (defs: readonly FilterDef[], state: FilterState, columns: ColumnIndex | null = null): Record<string, FilterValue> => {
  const out: Record<string, FilterValue> = {};
  for (const def of defs) {
    if (!Object.hasOwn(state.values, def.id)) continue;
    if (columns !== null && !targetsExist(def, columns)) continue;
    const value = state.values[def.id];
    if (value !== undefined) out[def.id] = value;
  }
  return out;
};

export const bodyClicks = (state: FilterState): { column: string; value: string }[] => state.clicks.slice(0, CLICKS_MAX).map((c) => ({ column: c.column, value: c.value }));

export const setValue = (state: FilterState, id: string, value: FilterValue): FilterState => ({ ...state, values: { ...state.values, [id]: value } });
/** "All": the filter is turned off (not back to the agent's default: that is Reset). */
export const clearValue = (state: FilterState, def: FilterDef): FilterState => setValue(state, def.id, def.kind === 'multi' ? [] : def.kind === 'date-range' ? {} : '');
export const dropValue = (state: FilterState, id: string): FilterState => {
  const values = { ...state.values };
  delete values[id];
  return { ...state, values };
};
export const resetState = (): FilterState => emptyState();

/** The filters of "The whole page": every filter the agent gave a default is turned off, so nothing is left out. */
export const wholePageFilters = (defs: readonly FilterDef[]): Record<string, FilterValue> =>
  Object.fromEntries(defs.filter((def) => def.asks === null && !isEmptyValue(def.default)).map((def) => [def.id, def.kind === 'multi' ? [] : def.kind === 'date-range' ? {} : '']));

// ---------------------------------------------------------------- what the host keeps

/** The user's filters from what the host stored (untrusted): valid ids and well-shaped values only. */
export const readStoredFilters = (raw: unknown): Record<string, FilterValue> => {
  const stored = isPlain(raw) && isPlain(raw.filters) ? raw.filters : {};
  const out: Record<string, FilterValue> = {};
  for (const [id, value] of Object.entries(stored).slice(0, DATA_FILTERS_MAX * 2)) {
    if (Object.keys(out).length >= DATA_FILTERS_MAX || !DATA_ID_PATTERN.test(id)) continue;
    if (typeof value === 'string') out[id] = oneLine(value, SEARCH_LENGTH_MAX);
    else if (Array.isArray(value)) out[id] = value.filter((one): one is string => typeof one === 'string').slice(0, DATA_FILTER_OPTIONS_MAX).map((one) => oneLine(one, DATA_LABEL_MAX));
    else if (isPlain(value)) {
      const range: { from?: string; to?: string } = {};
      if (typeof value.from === 'string') range.from = value.from.slice(0, 10);
      if (typeof value.to === 'string') range.to = value.to.slice(0, 10);
      out[id] = range;
    }
  }
  return out;
};

/** What to write back: the stored view state with only `filters` replaced (the sources panel and view keep their keys). */
export const storedWithFilters = (raw: unknown, values: Record<string, FilterValue>): Record<string, unknown> => {
  const rest = isPlain(raw) ? { ...raw } : {};
  const next = { ...rest, filters: values };
  return JSON.stringify(next).length > VIEW_STATE_BYTES_MAX ? { ...rest, filters: {} } : next;
};

// ---------------------------------------------------------------- the chips

export type FilterOptions = Record<string, { values: string[]; more: number }>;

export type FilterChip = {
  key: string;
  kind: 'filter' | 'click' | 'gone';
  /** The filter's id ('' for a click). */
  id: string;
  label: string;
  /** What the chip shows after the label. */
  text: string;
  /** What a screen reader hears: "Region filter, 2 of 5 selected". */
  name: string;
  /** Narrowing the page now. */
  active: boolean;
  tone: 'normal' | 'warning';
  /** The refusal or "no longer available" sentence, or null. */
  note: string | null;
  canClear: boolean;
  /** The chip opens an editor. */
  editable: boolean;
};

const joined = (items: readonly string[]): string => (items.length <= 3 ? items.join(', ') : `${items.length} selected`);

const rangeText = (value: { from?: string; to?: string }): string => {
  if (value.from && value.to) return `${value.from} to ${value.to}`;
  if (value.from) return `From ${value.from}`;
  return `Until ${value.to ?? ''}`;
};

type Today = { y: number; m: number; d: number };
/** The quick range these dates are today ("Last 90 days"), only when it is the whole of it: one cut to the data's own dates reads as its dates. */
const presetOf = (def: FilterDef, value: { from?: string; to?: string }, today: Today | undefined): DatePreset | null => {
  if (today === undefined) return null;
  return def.presets.find((preset) => {
    const range = presetRange(preset, today, { from: null, to: null });
    return range !== null && range.from === value.from && range.to === value.to;
  }) ?? null;
};

const valueText = (def: FilterDef, value: FilterValue | null, today?: Today): string => {
  if (value === null) return def.kind === 'date-range' ? 'Any date' : def.kind === 'search' ? 'Any text' : 'All';
  if (typeof value === 'string') return def.kind === 'search' ? `“${value}”` : value;
  if (Array.isArray(value)) return joined(value);
  const preset = presetOf(def, value, today);
  return preset === null ? rangeText(value) : PRESET_LABEL[preset];
};

const totalOf = (def: FilterDef, options: FilterOptions): number | null => {
  if (Array.isArray(def.values)) return def.values.length;
  const known = options[def.id];
  return known === undefined ? null : known.values.length + known.more;
};

const nameOf = (def: FilterDef, value: FilterValue | null, options: FilterOptions): string => {
  if (value === null) return `${def.label} filter, ${def.kind === 'date-range' ? 'any date' : def.kind === 'search' ? 'no text' : 'all'}`;
  if (Array.isArray(value)) {
    const total = totalOf(def, options);
    return `${def.label} filter, ${value.length}${total === null ? '' : ` of ${total}`} selected`;
  }
  if (typeof value === 'string') return def.kind === 'search' ? `${def.label} filter, contains ${value}` : `${def.label} filter, ${value}`;
  return `${def.label} filter, ${rangeText(value).toLowerCase()}`;
};

/** Whether a stored select or multi value is one the data does not have (only when the list is whole). */
export const valueIsGone = (def: FilterDef, value: FilterValue | null, options: FilterOptions): boolean => {
  if (def.kind !== 'select' && def.kind !== 'multi') return false;
  const wanted = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  if (wanted.length === 0) return false;
  const known = Array.isArray(def.values) ? new Set(def.values) : options[def.id] !== undefined && options[def.id]?.more === 0 ? new Set(options[def.id]?.values) : null;
  return known !== null && wanted.some((one) => !known.has(one));
};

export type ChipInput = {
  defs: readonly FilterDef[];
  state: FilterState;
  columns: ColumnIndex;
  options: FilterOptions;
  /** The service's refusals from the last answer, by filter id. */
  rejected: Readonly<Record<string, string>>;
  /** The day it is, so a range that is one of the quick ones is called by its name. */
  today?: Today;
};

/** The chips under the header: one per declared filter, one per click, one for each stored filter the page lost. */
export const chipsOf = (input: ChipInput): FilterChip[] => {
  const { defs, state, columns, options, rejected } = input;
  const out: FilterChip[] = [];
  for (const def of defs) {
    const value = effectiveValue(def, state);
    if (!targetsExist(def, columns) && columns.size > 0) {
      out.push({ key: `f:${def.id}`, kind: 'gone', id: def.id, label: def.label, text: FILTER_GONE_TEXT, name: `${def.label} filter, ${FILTER_GONE_TEXT.toLowerCase()}`, active: false, tone: 'warning', note: FILTER_GONE_NOTE, canClear: Object.hasOwn(state.values, def.id), editable: false });
      continue;
    }
    const refused = Object.hasOwn(rejected, def.id);
    const gone = refused && valueIsGone(def, Object.hasOwn(state.values, def.id) ? (state.values[def.id] ?? null) : null, options);
    const note = gone ? FILTER_GONE_NOTE : refused ? curlyApostrophes(String(rejected[def.id])) : null;
    const text = gone ? FILTER_GONE_TEXT : refused ? note ?? FILTER_REFUSED_TEXT : valueText(def, value, input.today);
    out.push({
      key: `f:${def.id}`,
      kind: 'filter',
      id: def.id,
      label: def.label,
      text,
      name: refused ? `${def.label} filter, ${text}` : nameOf(def, value, options),
      active: value !== null && !refused,
      tone: refused ? 'warning' : 'normal',
      note,
      canClear: value !== null || refused,
      editable: true,
    });
  }
  const ids = new Set(defs.map((d) => d.id));
  for (const id of Object.keys(state.values)) {
    if (ids.has(id)) continue;
    out.push({ key: `g:${id}`, kind: 'gone', id, label: id, text: FILTER_GONE_TEXT, name: `${id} filter, ${FILTER_GONE_TEXT.toLowerCase()}`, active: false, tone: 'warning', note: FILTER_GONE_NOTE, canClear: true, editable: false });
  }
  for (const click of state.clicks) {
    const said = click.column.replace(/[_-]+/g, ' ').replace(/^./u, (c) => c.toUpperCase());
    out.push({ key: `c:${click.column}`, kind: 'click', id: '', label: said, text: click.value, name: `${said} is ${click.value}, from a click on the page`, active: true, tone: 'normal', note: null, canClear: true, editable: false });
  }
  return out;
};

/** The chips that are narrowing the page, named in plain words for the live region and the ask context. */
export const filtersSentence = (chips: readonly FilterChip[]): string => {
  const on = chips.filter((c) => c.active && c.kind !== 'gone');
  if (on.length === 0) return '';
  const shown = on.slice(0, 5).map((c) => `${c.label}: ${c.text}`);
  const more = on.length > 5 ? ` and ${on.length - 5} more` : '';
  return `Filtered by ${shown.join(', ')}${more}.`;
};

/** The chips a narrow rail shows beside its Filters button: only the filters in use, and the ones that need a look. */
export const chipsInUse = (chips: readonly FilterChip[]): FilterChip[] => chips.filter((c) => c.active || c.tone === 'warning');

/** How the Filters button on a narrow rail names itself: "Filters", "Filters (2)". */
export const filtersButtonLabel = (chips: readonly FilterChip[]): { text: string; name: string } => {
  const n = chips.filter((c) => c.active && c.kind !== 'gone').length;
  return n === 0 ? { text: 'Filters', name: 'Filters' } : { text: `Filters (${n})`, name: `Filters, ${n} on` };
};

// ---------------------------------------------------------------- options

/** The values a select or multi offers: the rule's list, else the data's own (the last answer), and how many are cut. */
export const optionsFor = (def: FilterDef, options: FilterOptions): { values: string[]; more: number } => {
  if (Array.isArray(def.values)) return { values: def.values, more: 0 };
  const known = options[def.id];
  return known === undefined ? { values: [], more: 0 } : { values: known.values, more: Math.max(0, known.more) };
};

export const toggleIn = (list: readonly string[], value: string): string[] => (list.includes(value) ? list.filter((one) => one !== value) : [...list, value]);

// ---------------------------------------------------------------- date ranges

export const isoDay = (text: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (m === null) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

export const PRESET_LABEL: Record<DatePreset, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  month: 'This month',
  quarter: 'This quarter',
  year: 'This year',
};

/** A preset's dates around `today` (a UTC calendar day), held inside the rule's own range; null when none of it is allowed. */
export const presetRange = (preset: DatePreset, today: { y: number; m: number; d: number }, bounds: { from: string | null; to: string | null }): { from: string; to: string } | null => {
  const now = Date.UTC(today.y, today.m - 1, today.d);
  let from: number;
  let to = now;
  if (preset === '7d') from = now - 6 * DAY;
  else if (preset === '30d') from = now - 29 * DAY;
  else if (preset === '90d') from = now - 89 * DAY;
  else if (preset === 'month') {
    from = Date.UTC(today.y, today.m - 1, 1);
    to = Date.UTC(today.y, today.m, 0);
  } else if (preset === 'quarter') {
    const q = Math.floor((today.m - 1) / 3) * 3;
    from = Date.UTC(today.y, q, 1);
    to = Date.UTC(today.y, q + 3, 0);
  } else {
    from = Date.UTC(today.y, 0, 1);
    to = Date.UTC(today.y, 11, 31);
  }
  let a = iso(from);
  let b = iso(to);
  if (bounds.from !== null && a < bounds.from) a = bounds.from;
  if (bounds.to !== null && b > bounds.to) b = bounds.to;
  return a <= b ? { from: a, to: b } : null;
};

export type Checked = { ok: true } | { ok: false; message: string };

/** The date range as typed, before it is sent: both ends real days, in order, inside the rule. */
export const checkRange = (value: { from?: string; to?: string }, def: Pick<FilterDef, 'from' | 'to'>): Checked => {
  for (const day of [value.from, value.to]) if (day !== undefined && day !== '' && !isoDay(day)) return { ok: false, message: 'Use a date like 2026-11-30.' };
  if (value.from && value.to && value.from > value.to) return { ok: false, message: 'The start comes after the end.' };
  for (const day of [value.from, value.to]) {
    if (day === undefined || day === '') continue;
    if ((def.from !== null && day < def.from) || (def.to !== null && day > def.to)) return { ok: false, message: `Pick a date ${def.from !== null && def.to !== null ? `from ${def.from} to ${def.to}` : def.from !== null ? `from ${def.from} on` : `up to ${def.to ?? ''}`}.` };
  }
  return { ok: true };
};

/** The search text as typed: the service's charset and length, said before it is sent. */
export const checkSearch = (text: string, def: Pick<FilterDef, 'maxLength'>): Checked => {
  if (Array.from(text).length > def.maxLength) return { ok: false, message: `Keep it to ${def.maxLength} characters or fewer.` };
  if (!SEARCH_CHARS.test(text)) return { ok: false, message: 'Use letters, numbers, spaces and . , - _ @ ’ & only.' };
  return { ok: true };
};

// ---------------------------------------------------------------- click to filter

export type ClickTarget = { dataset: string; column: string; value: string };

const partOf = (definition: unknown, id: string): Record<string, unknown> | null => {
  const list = isPlain(definition) && Array.isArray(definition.parts) ? definition.parts : [];
  for (const raw of list.slice(0, 10_000)) if (isPlain(raw) && raw.id === id) return raw;
  return null;
};
const textColumn = (columns: ColumnIndex, dataset: string, column: unknown): column is string => typeof column === 'string' && columns.get(dataset)?.get(column) === 'text';

/**
 * What a click on this mark could filter by (AD-D12): a bar, point or slice by its category (and its series), a table
 * cell by its own column. Text columns only (a date or a number is not the same text on the page and in the data), a
 * bucketed x (a month) and a grouped slice (Other) are left out. Empty: the mark is a number to trace.
 */
export const clickTargets = (definition: unknown, ref: Pick<TraceRef, 'part' | 'slot' | 'key'>, shown: string, columns: ColumnIndex): ClickTarget[] => {
  const part = partOf(definition, ref.part);
  if (part === null || typeof part.dataset !== 'string') return [];
  const dataset = part.dataset;
  const out: ClickTarget[] = [];
  const key = ref.key;
  if (ref.slot === 'point' && (part.kind === 'bar' || part.kind === 'line' || part.kind === 'area' || part.kind === 'combo')) {
    const x = isPlain(part.x) ? part.x : null;
    if (x !== null && x.bucket === undefined && textColumn(columns, dataset, x.column) && typeof key.x === 'string' && key.x !== '') out.push({ dataset, column: x.column, value: key.x });
    const series = isPlain(part.series) ? part.series : null;
    if (series !== null && textColumn(columns, dataset, series.column) && typeof key.series === 'string' && key.series !== '') out.push({ dataset, column: series.column, value: key.series });
  } else if (ref.slot === 'point' && part.kind === 'donut') {
    const slice = isPlain(part.slice) ? part.slice : null;
    if (slice !== null && textColumn(columns, dataset, slice.column) && typeof key.x === 'string' && key.x !== '' && key.members === undefined && key.rest === undefined) out.push({ dataset, column: slice.column, value: key.x });
  } else if (ref.slot === 'cell' && part.kind === 'table' && typeof key.column === 'string') {
    const spec = (Array.isArray(part.columns) ? part.columns : []).filter(isPlain).find((c) => (typeof c.label === 'string' ? c.label : c.column) === key.column && typeof c.column === 'string' && c.measure === undefined);
    const text = shown.trim();
    if (spec !== undefined && textColumn(columns, dataset, spec.column) && text !== '' && !text.endsWith('…')) out.push({ dataset, column: spec.column as string, value: text });
  }
  return out.filter((t) => t.value.length <= DATA_LABEL_MAX);
};

type Route = { kind: 'filter'; def: FilterDef } | { kind: 'click' };

/** A declared select or multi filter aimed at that column takes the value; else it is a temporary click. */
const routeOf = (defs: readonly FilterDef[], target: ClickTarget): Route => {
  const def = defs.find((d) => (d.kind === 'select' || d.kind === 'multi') && d.asksSource === false && d.target.some((t) => t.dataset === target.dataset && t.column === target.column) && (d.values === 'column' || d.values.includes(target.value)));
  return def === undefined ? { kind: 'click' } : { kind: 'filter', def };
};

/** Whether this target is what the page is filtered by now (a second click undoes it). */
export const targetIsOn = (defs: readonly FilterDef[], state: FilterState, target: ClickTarget): boolean => {
  const route = routeOf(defs, target);
  if (route.kind === 'click') return state.clicks.some((c) => c.column === target.column && c.value === target.value);
  const value = effectiveValue(route.def, state);
  return typeof value === 'string' ? value === target.value : Array.isArray(value) && value.includes(target.value);
};

/** The state after a click on the target: it sets the filter or the click, or takes it off when it is already on. */
export const toggleTarget = (defs: readonly FilterDef[], state: FilterState, target: ClickTarget): FilterState => {
  const route = routeOf(defs, target);
  if (route.kind === 'click') {
    const on = state.clicks.some((c) => c.column === target.column && c.value === target.value);
    // One click per column: a second bar replaces the first.
    const kept = state.clicks.filter((c) => c.column !== target.column);
    return { ...state, clicks: on ? kept : [...kept, { column: target.column, value: target.value }].slice(-CLICKS_MAX) };
  }
  const def = route.def;
  const now = effectiveValue(def, state);
  if (def.kind === 'multi') {
    const list = Array.isArray(now) ? now : typeof now === 'string' ? [now] : [];
    const next = toggleIn(list, target.value);
    return next.length === 0 ? clearValue(state, def) : setValue(state, def.id, next);
  }
  return now === target.value ? clearValue(state, def) : setValue(state, def.id, target.value);
};

export const clearClick = (state: FilterState, column: string): FilterState => ({ ...state, clicks: state.clicks.filter((c) => c.column !== column) });

/** The mark menu's rows for these targets: "Filter to EU", or "Clear the EU filter" when it is on. */
export const targetMenuLabel = (defs: readonly FilterDef[], state: FilterState, target: ClickTarget): string => {
  const value = target.value.length > 40 ? `${target.value.slice(0, 39)}…` : target.value;
  return targetIsOn(defs, state, target) ? `Clear the ${value} filter` : `Filter to ${value}`;
};

// ---------------------------------------------------------------- formulas

export type FormulaRow = { id: string; label: string; explain: string; text: string; reason: string | null };
/** The most formulas one part lists. */
export const FORMULAS_SHOWN_MAX = 8;

const measureFormulas = (measure: unknown, into: Set<string>): void => {
  if (isPlain(measure) && typeof measure.formula === 'string') into.add(measure.formula);
};

/** The named formulas a part draws from (its number, compare, target, sparkline, series measures and table columns). */
export const formulaIdsOf = (definition: unknown, partId: string): string[] => {
  const part = partOf(definition, partId);
  if (part === null) return [];
  const ids = new Set<string>();
  measureFormulas(part.value, ids);
  measureFormulas(part.target, ids);
  if (isPlain(part.compare)) measureFormulas(part.compare.value, ids);
  if (isPlain(part.sparkline)) measureFormulas(part.sparkline.y, ids);
  for (const y of Array.isArray(part.y) ? part.y : []) if (isPlain(y)) measureFormulas(y.measure, ids);
  for (const c of Array.isArray(part.columns) ? part.columns : []) if (isPlain(c)) measureFormulas(c.measure, ids);
  return [...ids];
};

/**
 * The formulas of a part in words and as written. `reasons` is the engine's own sentence for a formula that can't be
 * worked out (a missing column, a divide by zero, "too many times: written out, this one holds more than 2,000 parts").
 */
export const formulaRowsOf = (definition: unknown, partId: string, reasons: ReadonlyMap<string, string | null>): FormulaRow[] => {
  const defined = new Map<string, Record<string, unknown>>();
  for (const raw of (isPlain(definition) && Array.isArray(definition.formulas) ? definition.formulas : []).slice(0, 400)) if (isPlain(raw) && typeof raw.id === 'string') defined.set(raw.id, raw);
  const rows: FormulaRow[] = [];
  for (const id of formulaIdsOf(definition, partId).slice(0, FORMULAS_SHOWN_MAX)) {
    const f = defined.get(id);
    const reason = oneLine(reasons.get(id) ?? '', 400);
    rows.push({ id, label: oneLine(f?.label, DATA_LABEL_MAX) || id, explain: oneLine(f?.explain, 400), text: oneLine(f?.expr, 500), reason: reason === '' ? null : curlyApostrophes(reason) });
  }
  return rows;
};

// ---------------------------------------------------------------- why a number says "n/a"

/** An engine reason as one sentence of its own: "there are no rows" is "There are no rows." Null when there is none. */
export const reasonSentence = (reason: string): string | null => {
  const words = curlyApostrophes(oneLine(reason, 400)).replace(/\.$/u, '');
  return words === '' ? null : `${words.charAt(0).toUpperCase()}${words.slice(1)}${words.endsWith('…') ? '' : '.'}`;
};

/** The reason in a trace's value: the service writes "n/a (The total is 0.)" for a number it can't work out. */
export const reasonOfTrace = (shown: unknown): string | null => {
  const match = typeof shown === 'string' ? /^n\/a \((.*)\)$/su.exec(shown.trim()) : null;
  return match === null ? null : reasonSentence(match[1] ?? '');
};

/** The named formula a headline number shows, or null (it is written as an expression, or it is not a number). */
export const valueFormulaOf = (definition: unknown, partId: string): string | null => {
  const part = partOf(definition, partId);
  return part !== null && part.kind === 'number' && isPlain(part.value) && typeof part.value.formula === 'string' ? part.value.formula : null;
};

// ---------------------------------------------------------------- filters that ask the source

export const ASK_NOTE = 'This filter asks the source, so a change waits for Apply and refresh.';
export const ASK_UNKNOWN = 'This filter asks the source. It isn’t known which value these rows were loaded with.';
export const ASK_PENDING = 'Not applied yet. Press Apply and refresh.';
export const ASK_APPLY = 'Apply and refresh';
export const ASK_RUNNING = 'Refreshing…';
export const ASK_AGENT = 'It asks your agent, so it uses a model turn.';
export const ASK_ONE_VALUE = 'The source takes one value. Pick just one.';

/** The value a source parameter gets for a filter's value. `param` undefined: All, so the approved default is used. */
export const askedParam = (value: FilterValue | null, type: string | undefined): { ok: true; param: string | number | undefined } | { ok: false; message: string } => {
  if (isEmptyValue(value)) return { ok: true, param: undefined };
  if (Array.isArray(value) && value.length > 1) return { ok: false, message: ASK_ONE_VALUE };
  // A date range fills one date: where it starts, or where it ends when only that is set.
  const one = Array.isArray(value) ? value[0] : typeof value === 'object' && value !== null ? value.from || value.to : value;
  if (one === undefined || one === null) return { ok: true, param: undefined };
  return { ok: true, param: type === 'number' && Number.isFinite(Number(one)) ? Number(one) : one };
};

/** The type the source declares for a parameter (the definition is untrusted). */
export const paramTypeOf = (definition: unknown, dataset: string, param: string): { type: string | undefined; agent: boolean } => {
  const list = isPlain(definition) && Array.isArray(definition.datasets) ? definition.datasets : [];
  const found = list.find((one) => isPlain(one) && one.id === dataset) as Record<string, unknown> | undefined;
  const source = found !== undefined && isPlain(found.source) ? found.source : {};
  const params = Array.isArray(source.params) ? source.params : [];
  const one = params.find((entry) => isPlain(entry) && entry.name === param) as Record<string, unknown> | undefined;
  return { type: typeof one?.type === 'string' ? one.type : undefined, agent: source.kind === 'agent' };
};

/**
 * What the rows on the page were loaded with for a filter that asks the source, from the signed record (`loadedWith`), so
 * every window says the same. `value` undefined: the usual rows. `known` false: there are rows and it isn't recorded.
 */
export const loadedParam = (def: FilterDef, datasets: readonly Pick<DatasetView, 'id' | 'loadedWith' | 'acceptedAt'>[]): { known: boolean; value: ParamValue | undefined } => {
  const found = datasets.find((one) => one.id === def.asks?.dataset);
  const one = found?.loadedWith?.find((entry) => entry.name === def.asks?.param);
  return { known: found === undefined || found.acceptedAt === null || found.loadedWith !== null, value: one?.changed === true ? one.value : undefined };
};

/** A loaded value as the filter holds one. What is set already stays when it says the same (a range's end, say). */
export const filterValueOf = (def: FilterDef, loaded: ParamValue, now: FilterValue | null, type: string | undefined): FilterValue => {
  const said = askedParam(now, type);
  if (now !== null && said.ok && said.param !== undefined && String(said.param) === String(loaded)) return now;
  const text = String(loaded);
  return def.kind === 'multi' ? [text] : def.kind === 'date-range' ? { from: text } : text;
};

/** Whether a filter's value asks for other rows than the ones on the page. */
export const asksOther = (def: FilterDef, value: FilterValue | null, loaded: ParamValue | undefined, type: string | undefined): boolean => {
  const usual = isEmptyValue(def.default) ? null : (def.default ?? null);
  const wanted = askedParam(value, type);
  const have = loaded === undefined ? askedParam(usual, type) : ({ ok: true, param: loaded } as const);
  if (!wanted.ok || !have.ok) return loaded !== undefined || JSON.stringify(value) !== JSON.stringify(usual);
  return String(wanted.param ?? '') !== String(have.param ?? '');
};

// ---------------------------------------------------------------- a story step's chips

/**
 * A story step's own filters as chips, in the bar's words. A refused one warns, and names the default when the rows fell
 * back to it. A step's chip has no Clear, so it carries no note that offers one.
 */
export const stepChipsOf = (input: Omit<ChipInput, 'state'> & { own: Readonly<Record<string, FilterValue>> }): FilterChip[] => {
  const defs = input.defs.filter((def) => Object.hasOwn(input.own, def.id));
  return chipsOf({ ...input, defs, state: { values: { ...input.own }, clicks: [] } })
    .filter((chip) => chip.kind === 'filter' || chip.tone === 'warning')
    .map((chip) => {
      if (chip.tone !== 'warning') return chip;
      const def = defs.find((one) => one.id === chip.id);
      if (def === undefined || chip.kind !== 'filter') return { ...chip, note: null };
      const listed = def.kind === 'select' || def.kind === 'multi' ? optionsFor(def, input.options).values : null;
      if (!fallsBack(def.default ?? undefined, input.own[def.id], listed)) return { ...chip, note: null };
      const [shown] = chipsOf({ ...input, defs: [def], state: { values: {}, clicks: [] }, rejected: {} });
      const text = `${chip.text.replace(/\.$/u, '')}, showing ${shown?.text ?? ''}`;
      return { ...chip, text, name: `${def.label} filter, ${text}`, note: null };
    });
};
