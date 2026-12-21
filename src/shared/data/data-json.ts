// Reading `data.json` (`design-chamber/data@1`, phase-4-data-technical.md AD-D3): the agent's page definition. Pure.
//
// The agent writes it and it is untrusted, so:
// - its size is checked before anything is parsed, and its depth and value count (`jsonShapeWithin`) before
//   `JSON.parse` builds it;
// - parsing is tolerant like `design.json`: a dataset, formula, filter, part, layout entry or story step that is not
//   valid is left out with a `DesignWarning` naming it, never fatal; arrays past their caps keep their first entries;
// - every entry kept is the agent's own object, so unknown keys survive; strings are kept exactly as written (the query
//   text keeps every character for approval) and are cleaned for display by whoever shows them;
// - keys are read with `Object.hasOwn` only, so `__proto__` and `constructor` never reach a prototype, and an id must
//   match `DATA_ID_PATTERN`, which neither does.
//
// A file of a newer `data@n` is read for what this build knows and marked `readOnly`: nothing may write it.

import { stripInvisible } from '../display-text.ts';
import {
  DATA_COLUMNS_MAX,
  DATA_DATASETS_MAX,
  DATA_FILTER_OPTIONS_MAX,
  DATA_FILTERS_MAX,
  DATA_FORMULA_MAX,
  DATA_FORMULAS_MAX,
  DATA_ID_PATTERN,
  DATA_JSON_DEPTH_MAX,
  DATA_JSON_MAX_BYTES,
  DATA_JSON_VALUES_MAX,
  DATA_LABEL_MAX,
  DATA_PARAM_TEXT_MAX,
  DATA_PARAMS_MAX,
  DATA_PARTS_MAX,
  DATA_QUERY_TEXT_MAX,
  DATA_ROWS_MAX,
  DATA_SERIES_MAX,
  DATA_STORY_STEPS_MAX,
  DATA_SUMMARY_MAX,
  DATA_TEXT_MAX,
  DATA_TOOL_NAME_MAX,
  DATA_URL_MAX,
} from '../limits.ts';
import type { DesignWarning } from '../types.ts';
import { isJsonPath } from './read/json-table.ts';
import { jsonShapeWithin, JSON_OBJECT_KEYS_MAX } from './read/json-prescan.ts';
import { isCivilDate } from './read/values.ts';
import { DATA_JSON_SCHEMA, DATA_SOURCE_KINDS_SHIPPED, type DataJson, type SourceKind } from './types.ts';

/** Warnings kept per read; the rest are counted in the last one. */
export const DATA_WARNINGS_MAX = 50;
/** The newer-file sentence (AD-D3). */
export const DATA_NEWER_SENTENCE = 'This data page was written by a newer Design Chamber; some parts may not show.';
/** A table part's `format`. */
const FORMAT_TEXT_MAX = 32;
/** A column's `unit`. */
const UNIT_MAX = 32;
/** A rows envelope's `verified`. */
export const DATA_VERIFIED_MAX = 200;
/** Layout: parts in one row (spans fill four columns). */
const LAYOUT_ROW_PARTS_MAX = 4;

export const DATA_SCHEMA_PATTERN = /^design-chamber\/data@([1-9][0-9]{0,5})$/;
export const DATA_PARAM_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,31}$/;
export const DATA_SOURCE_FILE_EXTENSIONS: readonly string[] = Object.freeze(['csv', 'tsv', 'json', 'txt', 'xlsx']);

export const COLUMN_TYPES: ReadonlySet<string> = new Set(['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno']);
const CACHE_AGES: ReadonlySet<string> = new Set(['15m', '1h', '6h', '1d', '1w', 'never']);
export const BUCKETS: ReadonlySet<string> = new Set(['day', 'week', 'month', 'quarter', 'year']);
export const SOURCE_KINDS: ReadonlySet<string> = new Set(['file', 'web', 'agent', 'saved', 'calc']);
export const PART_KINDS: ReadonlySet<string> = new Set(['number', 'line', 'area', 'bar', 'scatter', 'combo', 'donut', 'table', 'filter', 'text']);
const CHART_KINDS: ReadonlySet<string> = new Set(['line', 'area', 'bar', 'scatter', 'combo']);
export const FILTER_KINDS: ReadonlySet<string> = new Set(['select', 'multi', 'date-range', 'search']);
const DATE_PRESETS: ReadonlySet<string> = new Set(['7d', '30d', '90d', 'month', 'quarter', 'year']);
const SOURCE_KIND_NAME: Readonly<Record<SourceKind, string>> = { file: 'file', web: 'web address', agent: 'through the agent', saved: 'saved rows', calc: 'calculated' };

// ---- small readers ----

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (record: Rec, key: string): unknown => (Object.hasOwn(record, key) ? record[key] : undefined);

/** UTF-8 length of `text` without encoding it. */
export const utf8Bytes = (text: string): number => {
  let bytes = 0;
  for (let n = 0; n < text.length; n += 1) {
    const code = text.charCodeAt(n);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(n + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      n += 1;
    } else bytes += 3;
  }
  return bytes;
};

/** An agent string made safe to quote in a warning: one line, nothing invisible, at most 40 characters. */
const quoted = (value: unknown): string => {
  const flat = typeof value === 'string' ? stripInvisible(value.replace(/\s+/g, ' ')).trim() : '';
  const points = Array.from(flat);
  return points.length > 40 ? `${points.slice(0, 40).join('')}...` : points.join('');
};

/** Thrown inside one entry's check: the field and what is wrong with it. Caught per entry. */
class Invalid extends Error {
  readonly field: string;
  constructor(field: string, why: string) {
    super(why);
    this.field = field;
  }
}

const fail = (field: string, why: string): never => {
  throw new Invalid(field, why);
};

const record = (value: unknown, field: string): Rec => (isRec(value) ? value : fail(field, 'is not an object'));

/** A required (or, with `optional`, an absent-or-valid) string of 1 to `max` characters. */
const text = (rec: Rec, key: string, max: number, field: string, optional = false): string | undefined => {
  const value = own(rec, key);
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string' || value.trim() === '') return fail(`${field}.${key}`, 'is missing or empty');
  if (value.length > max) return fail(`${field}.${key}`, `is longer than ${max} characters`);
  return value;
};

/** An optional string that may be empty. */
const optionalAnyText = (rec: Rec, key: string, max: number, field: string): void => {
  const value = own(rec, key);
  if (value === undefined) return;
  if (typeof value !== 'string') fail(`${field}.${key}`, 'is not text');
  else if (value.length > max) fail(`${field}.${key}`, `is longer than ${max} characters`);
};

const id = (rec: Rec, key: string, field: string): string => {
  const value = own(rec, key);
  return typeof value === 'string' && DATA_ID_PATTERN.test(value) ? value : fail(`${field}.${key}`, 'is not a valid id (lower-case letters, digits and dashes, starting with a letter)');
};

const oneOf = (rec: Rec, key: string, allowed: ReadonlySet<string>, field: string, optional = false): string | undefined => {
  const value = own(rec, key);
  if (value === undefined && optional) return undefined;
  return typeof value === 'string' && allowed.has(value) ? value : fail(`${field}.${key}`, `is not one of ${[...allowed].join(', ')}`);
};

const flag = (rec: Rec, key: string, field: string): void => {
  const value = own(rec, key);
  if (value !== undefined && typeof value !== 'boolean') fail(`${field}.${key}`, 'is not true or false');
};

const list = (rec: Rec, key: string, min: number, max: number, field: string, optional = false): unknown[] | undefined => {
  const value = own(rec, key);
  if (value === undefined && optional) return undefined;
  if (!Array.isArray(value)) return fail(`${field}.${key}`, 'is not a list');
  if (value.length < min) return fail(`${field}.${key}`, min === 1 ? 'is empty' : `has fewer than ${min} entries`);
  if (value.length > max) return fail(`${field}.${key}`, `has more than ${max} entries`);
  return value;
};

const isIsoDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return isCivilDate(Number(value.slice(0, 4)), Number(value.slice(5, 7)), Number(value.slice(8, 10)));
};

const httpAddress = (value: unknown, field: string): void => {
  if (typeof value !== 'string' || value.length > DATA_URL_MAX || !/^https?:\/\/[^\s]+$/i.test(value)) fail(field, `is not an http or https address of at most ${DATA_URL_MAX} characters`);
};

/** Windows device names, with or without an extension (`con.csv` is the console); COM and LPT also take a superscript 1, 2 or 3. */
const DEVICE_STEM = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;
const NAME_FORBIDDEN = /[\u0000-\u001f\u007f<>:"/\\|?*]/;

/**
 * A file source's `path`: `sources/` and one file name with a known extension. The name may not hold a separator, a
 * drive letter, a control, bidi or invisible character, or a character Windows refuses; it may not start with a dot or
 * a space, end with a dot or a space, or be a Windows device name. The service still resolves it inside the page.
 */
export const isSourcePath = (path: unknown): path is string => {
  if (typeof path !== 'string' || !path.startsWith('sources/')) return false;
  const name = path.slice('sources/'.length);
  if (name.length === 0 || name.length > 120 || NAME_FORBIDDEN.test(name) || stripInvisible(name) !== name) return false;
  if (/^[. ]/.test(name) || /[. ]$/.test(name)) return false;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return false;
  if (!DATA_SOURCE_FILE_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase())) return false;
  return !DEVICE_STEM.test(name.split('.')[0] ?? name);
};

// ---- entries ----

const checkMeasure = (value: unknown, field: string): void => {
  const rec = record(value, field);
  const hasFormula = Object.hasOwn(rec, 'formula');
  const hasExpr = Object.hasOwn(rec, 'expr');
  if (hasFormula === hasExpr) fail(field, 'needs exactly one of formula and expr');
  if (hasFormula) id(rec, 'formula', field);
  else text(rec, 'expr', DATA_FORMULA_MAX, field);
};

const checkX = (value: unknown, field: string): void => {
  const rec = record(value, field);
  text(rec, 'column', DATA_LABEL_MAX, field);
  oneOf(rec, 'bucket', BUCKETS, field, true);
};

const checkParamValue = (value: unknown, field: string, optional: boolean): void => {
  if (value === undefined && optional) return;
  if (typeof value === 'number' ? !Number.isFinite(value) : typeof value !== 'string' || value.length > DATA_PARAM_TEXT_MAX) {
    fail(field, `is not a number or text of at most ${DATA_PARAM_TEXT_MAX} characters`);
  }
};

const checkParams = (rec: Rec, field: string): void => {
  const params = list(rec, 'params', 0, DATA_PARAMS_MAX, field, true);
  if (params === undefined) return;
  const names = new Set<string>();
  params.forEach((value, n) => {
    const at = `${field}.params[${n}]`;
    const param = record(value, at);
    const name = own(param, 'name');
    if (typeof name !== 'string' || !DATA_PARAM_NAME_PATTERN.test(name)) fail(`${at}.name`, 'is not a valid parameter name');
    if (names.has(name as string)) fail(`${at}.name`, 'is used twice');
    names.add(name as string);
    const type = oneOf(param, 'type', new Set(['date', 'number', 'text', 'choice']), at);
    const choices = list(param, 'choices', type === 'choice' ? 1 : 0, DATA_FILTER_OPTIONS_MAX, at, type !== 'choice');
    choices?.forEach((choice, c) => {
      if (typeof choice !== 'string' || choice.length > DATA_PARAM_TEXT_MAX) fail(`${at}.choices[${c}]`, `is not text of at most ${DATA_PARAM_TEXT_MAX} characters`);
    });
    checkParamValue(own(param, 'min'), `${at}.min`, true);
    checkParamValue(own(param, 'max'), `${at}.max`, true);
    checkParamValue(own(param, 'default'), `${at}.default`, false);
  });
};

const checkReadOptions = (value: unknown, field: string): void => {
  if (value === undefined) return;
  const rec = record(value, field);
  flag(rec, 'header', field);
  oneOf(rec, 'delimiter', new Set([',', ';', '\t', '|']), field, true);
  oneOf(rec, 'decimal', new Set(['.', ',']), field, true);
  oneOf(rec, 'dateOrder', new Set(['dmy', 'mdy', 'ymd']), field, true);
  oneOf(rec, 'encoding', new Set(['utf-8', 'utf-16le', 'utf-16be', 'windows-1252']), field, true);
};

const checkSource = (value: unknown, field: string): SourceKind => {
  const rec = record(value, field);
  const kind = own(rec, 'kind');
  if (typeof kind !== 'string' || !SOURCE_KINDS.has(kind)) return fail(`${field}.kind`, 'is not a kind of source this Design Chamber reads');
  switch (kind) {
    case 'file':
      if (!isSourcePath(own(rec, 'path'))) fail(`${field}.path`, 'is not sources/ followed by a plain file name ending in .csv, .tsv, .json, .txt or .xlsx');
      text(rec, 'sheet', DATA_LABEL_MAX, field, true);
      if (own(rec, 'jsonPath') !== undefined && !isJsonPath(own(rec, 'jsonPath'))) fail(`${field}.jsonPath`, 'is not a dotted path of at most 8 keys');
      checkReadOptions(own(rec, 'read'), `${field}.read`);
      return 'file';
    case 'web':
      httpAddress(own(rec, 'url'), `${field}.url`);
      oneOf(rec, 'format', new Set(['csv', 'tsv', 'json']), field);
      if (own(rec, 'jsonPath') !== undefined && !isJsonPath(own(rec, 'jsonPath'))) fail(`${field}.jsonPath`, 'is not a dotted path of at most 8 keys');
      checkParams(rec, field);
      return 'web';
    case 'agent':
      text(rec, 'tool', DATA_TOOL_NAME_MAX, field);
      oneOf(rec, 'language', new Set(['sql', 'tool', 'script']), field);
      text(rec, 'query', DATA_QUERY_TEXT_MAX, field);
      checkParams(rec, field);
      text(rec, 'connector', DATA_TOOL_NAME_MAX, field, true);
      if (own(rec, 'link') !== undefined) httpAddress(own(rec, 'link'), `${field}.link`);
      return 'agent';
    case 'saved':
      return 'saved';
    default: {
      id(rec, 'from', field);
      text(rec, 'where', DATA_FORMULA_MAX, field, true);
      const groupBy = list(rec, 'groupBy', 0, DATA_COLUMNS_MAX, field);
      groupBy?.forEach((entry, n) => checkX(entry, `${field}.groupBy[${n}]`));
      const measures = list(rec, 'measures', 1, DATA_FORMULAS_MAX, field);
      measures?.forEach((entry, n) => {
        const at = `${field}.measures[${n}]`;
        const measure = record(entry, at);
        text(measure, 'name', DATA_LABEL_MAX, at);
        text(measure, 'expr', DATA_FORMULA_MAX, at);
      });
      const sort = own(rec, 'sort');
      if (sort !== undefined) {
        const sortRec = record(sort, `${field}.sort`);
        text(sortRec, 'by', DATA_LABEL_MAX, `${field}.sort`);
        oneOf(sortRec, 'dir', new Set(['asc', 'desc']), `${field}.sort`);
      }
      const limit = own(rec, 'limit');
      if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > DATA_ROWS_MAX)) {
        fail(`${field}.limit`, `is not a whole number from 1 to ${DATA_ROWS_MAX}`);
      }
      return 'calc';
    }
  }
};

const checkDataset = (rec: Rec, field: string): SourceKind => {
  text(rec, 'title', DATA_LABEL_MAX, field);
  optionalAnyText(rec, 'description', DATA_TEXT_MAX, field);
  const columns = list(rec, 'columns', 0, DATA_COLUMNS_MAX, field);
  const names = new Set<string>();
  columns?.forEach((entry, n) => {
    const at = `${field}.columns[${n}]`;
    const column = record(entry, at);
    const name = text(column, 'name', DATA_LABEL_MAX, at) ?? '';
    const key = name.normalize('NFC').toLowerCase();
    if (names.has(key)) fail(`${at}.name`, 'is used by another column');
    names.add(key);
    oneOf(column, 'type', COLUMN_TYPES, at);
    text(column, 'unit', UNIT_MAX, at, true);
    const currency = own(column, 'currency');
    if (currency !== undefined && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) fail(`${at}.currency`, 'is not a three-letter currency code');
    optionalAnyText(column, 'description', DATA_TEXT_MAX, at);
    list(column, 'allowed', 0, DATA_FILTER_OPTIONS_MAX, at, true)?.forEach((allowed, a) => {
      if (typeof allowed !== 'string' || allowed.length > DATA_LABEL_MAX) fail(`${at}.allowed[${a}]`, `is not text of at most ${DATA_LABEL_MAX} characters`);
    });
  });
  return checkSource(own(rec, 'source'), `${field}.source`);
};

const checkFormula = (rec: Rec, field: string): void => {
  text(rec, 'label', DATA_LABEL_MAX, field);
  text(rec, 'explain', DATA_TEXT_MAX, field);
  text(rec, 'expr', DATA_FORMULA_MAX, field);
  oneOf(rec, 'format', new Set(['number', 'money', 'percent', 'compact']), field, true);
};

const checkFilterValue = (value: unknown, kind: string, maxLength: number, field: string): void => {
  if (kind === 'multi') {
    if (!Array.isArray(value) || value.length > DATA_FILTER_OPTIONS_MAX || !value.every((one) => typeof one === 'string' && one.length <= DATA_LABEL_MAX)) {
      fail(field, `is not a list of at most ${DATA_FILTER_OPTIONS_MAX} values`);
    }
  } else if (kind === 'date-range') {
    const rec = record(value, field);
    for (const key of ['from', 'to']) {
      const day = own(rec, key);
      if (day !== undefined && !isIsoDay(day)) fail(`${field}.${key}`, 'is not a date written YYYY-MM-DD');
    }
  } else if (typeof value !== 'string' || value.length > maxLength) fail(field, `is not text of at most ${maxLength} characters`);
};

const checkFilter = (rec: Rec, field: string): void => {
  text(rec, 'label', DATA_LABEL_MAX, field);
  const kind = oneOf(rec, 'kind', FILTER_KINDS, field) ?? '';
  list(rec, 'target', 1, DATA_DATASETS_MAX, field)?.forEach((entry, n) => {
    const at = `${field}.target[${n}]`;
    const target = record(entry, at);
    id(target, 'dataset', at);
    text(target, 'column', DATA_LABEL_MAX, at);
  });
  const rule = record(own(rec, 'rule'), `${field}.rule`);
  let maxLength = DATA_LABEL_MAX;
  if (kind === 'select' || kind === 'multi') {
    const values = own(rule, 'values');
    if (values !== 'column') {
      const options = list(rule, 'values', 1, DATA_FILTER_OPTIONS_MAX, `${field}.rule`);
      options?.forEach((option, n) => {
        if (typeof option !== 'string' || option.length > DATA_LABEL_MAX) fail(`${field}.rule.values[${n}]`, `is not text of at most ${DATA_LABEL_MAX} characters`);
      });
    }
  } else if (kind === 'date-range') {
    for (const key of ['from', 'to']) {
      const day = own(rule, key);
      if (day !== undefined && !isIsoDay(day)) fail(`${field}.rule.${key}`, 'is not a date written YYYY-MM-DD');
    }
    const presets = list(rule, 'presets', 0, DATE_PRESETS.size, `${field}.rule`, true);
    presets?.forEach((preset, n) => {
      if (typeof preset !== 'string' || !DATE_PRESETS.has(preset) || presets.indexOf(preset) !== n) fail(`${field}.rule.presets[${n}]`, 'is not a preset or is listed twice');
    });
  } else {
    const max = own(rule, 'maxLength');
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 100) fail(`${field}.rule.maxLength`, 'is not a whole number from 1 to 100');
    maxLength = max as number;
  }
  const fallback = own(rec, 'default');
  if (fallback !== undefined) checkFilterValue(fallback, kind, maxLength, `${field}.default`);
  const asks = own(rec, 'asksSource');
  if (asks !== undefined) {
    const at = `${field}.asksSource`;
    const asksRec = record(asks, at);
    id(asksRec, 'dataset', at);
    const param = own(asksRec, 'param');
    if (typeof param !== 'string' || !DATA_PARAM_NAME_PATTERN.test(param)) fail(`${at}.param`, 'is not a valid parameter name');
  }
};

const checkPart = (rec: Rec, field: string): void => {
  const kind = oneOf(rec, 'kind', PART_KINDS, field) ?? '';
  if (kind === 'filter') {
    id(rec, 'filter', field);
    return;
  }
  if (kind === 'text') {
    oneOf(rec, 'style', new Set(['heading', 'body', 'note']), field, true);
    text(rec, 'text', DATA_TEXT_MAX, field);
    return;
  }
  text(rec, 'title', DATA_LABEL_MAX, field);
  if (kind === 'number') {
    checkMeasure(own(rec, 'value'), `${field}.value`);
    const compare = own(rec, 'compare');
    if (compare !== undefined) {
      const at = `${field}.compare`;
      const compareRec = record(compare, at);
      checkMeasure(own(compareRec, 'value'), `${at}.value`);
      text(compareRec, 'label', DATA_LABEL_MAX, at);
      oneOf(compareRec, 'goodWhen', new Set(['up', 'down']), at);
    }
    if (own(rec, 'target') !== undefined) checkMeasure(own(rec, 'target'), `${field}.target`);
    const spark = own(rec, 'sparkline');
    if (spark !== undefined) {
      const at = `${field}.sparkline`;
      const sparkRec = record(spark, at);
      id(sparkRec, 'dataset', at);
      checkX(own(sparkRec, 'x'), `${at}.x`);
      checkMeasure(own(sparkRec, 'y'), `${at}.y`);
    }
    text(rec, 'summary', DATA_SUMMARY_MAX, field, true);
    return;
  }
  id(rec, 'dataset', field);
  if (CHART_KINDS.has(kind)) {
    checkX(own(rec, 'x'), `${field}.x`);
    list(rec, 'y', 1, DATA_SERIES_MAX, field)?.forEach((entry, n) => {
      const at = `${field}.y[${n}]`;
      const y = record(entry, at);
      checkMeasure(own(y, 'measure'), `${at}.measure`);
      text(y, 'label', DATA_LABEL_MAX, at, true);
      oneOf(y, 'as', new Set(['bar', 'line']), at, true);
      oneOf(y, 'axis', new Set(['left', 'right']), at, true);
    });
    const series = own(rec, 'series');
    if (series !== undefined) text(record(series, `${field}.series`), 'column', DATA_LABEL_MAX, `${field}.series`);
    flag(rec, 'stacked', field);
    flag(rec, 'horizontal', field);
    text(rec, 'summary', DATA_SUMMARY_MAX, field);
    return;
  }
  if (kind === 'donut') {
    text(record(own(rec, 'slice'), `${field}.slice`), 'column', DATA_LABEL_MAX, `${field}.slice`);
    checkMeasure(own(rec, 'value'), `${field}.value`);
    text(rec, 'summary', DATA_SUMMARY_MAX, field);
    return;
  }
  list(rec, 'columns', 1, DATA_COLUMNS_MAX, field)?.forEach((entry, n) => {
    const at = `${field}.columns[${n}]`;
    const column = record(entry, at);
    const hasColumn = own(column, 'column') !== undefined;
    const hasMeasure = own(column, 'measure') !== undefined;
    if (hasColumn === hasMeasure) fail(at, 'needs exactly one of column and measure');
    if (hasColumn) text(column, 'column', DATA_LABEL_MAX, at);
    else checkMeasure(own(column, 'measure'), `${at}.measure`);
    text(column, 'label', DATA_LABEL_MAX, at, true);
    text(column, 'format', FORMAT_TEXT_MAX, at, true);
    oneOf(column, 'scale', new Set(['up-good', 'down-good', 'neutral']), at, true);
  });
  const sort = own(rec, 'sort');
  if (sort !== undefined) {
    const sortRec = record(sort, `${field}.sort`);
    text(sortRec, 'by', DATA_LABEL_MAX, `${field}.sort`);
    oneOf(sortRec, 'dir', new Set(['asc', 'desc']), `${field}.sort`);
  }
  flag(rec, 'editable', field);
};

const checkStoryStep = (rec: Rec, field: string): void => {
  text(rec, 'title', DATA_LABEL_MAX, field, true);
  text(rec, 'text', DATA_TEXT_MAX, field);
  list(rec, 'parts', 1, 2, field)?.forEach((part, n) => {
    if (typeof part !== 'string' || !DATA_ID_PATTERN.test(part)) fail(`${field}.parts[${n}]`, 'is not a valid part id');
  });
  const filters = own(rec, 'filters');
  if (filters === undefined) return;
  const filtersRec = record(filters, `${field}.filters`);
  const keys = Object.keys(filtersRec);
  if (keys.length > DATA_FILTERS_MAX) fail(`${field}.filters`, `has more than ${DATA_FILTERS_MAX} entries`);
  for (const key of keys) {
    if (!DATA_ID_PATTERN.test(key)) fail(`${field}.filters`, 'has a key that is not a filter id');
    const value = filtersRec[key];
    if (typeof value === 'string' ? value.length > DATA_LABEL_MAX : Array.isArray(value) ? value.length > DATA_FILTER_OPTIONS_MAX || !value.every((one) => typeof one === 'string' && one.length <= DATA_LABEL_MAX) : !isRec(value) || !['from', 'to'].every((k) => own(value, k) === undefined || isIsoDay(own(value, k)))) {
      fail(`${field}.filters.${key}`, 'is not a filter value');
    }
  }
};

// ---- the parser ----

export type ParseDataJsonResult = {
  /** Null when the file can't be read at all; the warnings say why. */
  definition: DataJson | null;
  warnings: DesignWarning[];
  /** The `n` of `design-chamber/data@n`, or null when the schema is missing or wrong. */
  schemaVersion: number | null;
  /** A newer schema: show it, never write it. */
  readOnly: boolean;
};

class Warnings {
  readonly list: DesignWarning[] = [];
  private dropped = 0;
  add(code: string, message: string, field?: string): void {
    if (this.list.length < DATA_WARNINGS_MAX - 1) this.list.push(field === undefined ? { code, message } : { code, field, message });
    else this.dropped += 1;
  }
  done(): DesignWarning[] {
    if (this.dropped > 0) this.list.push({ code: 'data-more-warnings', message: `${this.dropped} more problems in data.json are not listed.`, data: { count: this.dropped } });
    return this.list;
  }
}

const KIND_LABEL = { datasets: 'Dataset', formulas: 'Formula', filters: 'Filter', parts: 'Part', story: 'Story step' } as const;
type EntryList = keyof typeof KIND_LABEL;

const cannotRead = (warnings: Warnings, code: string, message: string): ParseDataJsonResult => {
  warnings.add(code, message);
  return { definition: null, warnings: warnings.done(), schemaVersion: null, readOnly: false };
};

/** Reads `data.json`'s text. Never throws. */
export const parseDataJson = (text: string): ParseDataJsonResult => {
  const warnings = new Warnings();
  if (text.length > DATA_JSON_MAX_BYTES || utf8Bytes(text) > DATA_JSON_MAX_BYTES) {
    return cannotRead(warnings, 'data-too-big', `data.json is larger than ${DATA_JSON_MAX_BYTES / (1024 * 1024)} MB, so this page can't be shown. Ask the agent to make it smaller.`);
  }
  const fault = jsonShapeWithin(text, { depth: DATA_JSON_DEPTH_MAX, values: DATA_JSON_VALUES_MAX, keys: JSON_OBJECT_KEYS_MAX });
  if (fault !== null) return cannotRead(warnings, 'data-too-deep', "data.json is nested too deeply or holds too much, so this page can't be shown.");
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return cannotRead(warnings, 'data-not-json', "data.json isn't valid JSON yet, so this page can't be shown.");
  }
  if (!isRec(root)) return cannotRead(warnings, 'data-not-json', "data.json isn't an object, so this page can't be shown.");
  const schema = own(root, 'schema');
  const match = typeof schema === 'string' ? DATA_SCHEMA_PATTERN.exec(schema) : null;
  if (match === null) return cannotRead(warnings, 'data-schema', `data.json needs "schema": "${DATA_JSON_SCHEMA}".`);
  const schemaVersion = Number(match[1]);
  const readOnly = schemaVersion > 1;
  if (readOnly) warnings.add('data-newer', DATA_NEWER_SENTENCE, 'schema');

  const out: Rec = {};
  for (const key of Object.keys(root)) Object.defineProperty(out, key, { value: root[key], enumerable: true, writable: true, configurable: true });
  const topText = (key: string, max: number): void => {
    const value = own(root, key);
    if (value !== undefined && (typeof value !== 'string' || value.length > max)) {
      warnings.add('data-field', `data.json's "${key}" was ignored: it is not text of at most ${max} characters.`, key);
      Reflect.deleteProperty(out, key);
    }
  };
  topText('description', DATA_TEXT_MAX);
  for (const [key, allowed] of [['appearance', new Set(['light', 'dark', 'follow'])], ['cacheAge', CACHE_AGES]] as const) {
    const value = own(root, key);
    if (value !== undefined && (typeof value !== 'string' || !allowed.has(value))) {
      warnings.add('data-field', `data.json's "${key}" was ignored: it is not one of ${[...allowed].join(', ')}.`, key);
      Reflect.deleteProperty(out, key);
    }
  }

  const entries = <T>(key: EntryList, max: number, required: boolean, check: (rec: Rec, field: string) => T, after?: (rec: Rec, result: T, field: string) => void): Rec[] => {
    const value = own(root, key);
    if (value === undefined) {
      if (required) warnings.add('data-field', `data.json has no "${key}" list yet.`, key);
      return [];
    }
    if (!Array.isArray(value)) {
      warnings.add('data-field', `data.json's "${key}" was ignored: it is not a list.`, key);
      return [];
    }
    if (value.length > max) warnings.add('data-cap', `data.json has more than ${max} ${key}; only the first ${max} are read.`, key);
    const kept: Rec[] = [];
    const ids = new Set<string>();
    const label = KIND_LABEL[key];
    for (let n = 0; n < Math.min(value.length, max); n += 1) {
      const field = `${key}[${n}]`;
      const entry = value[n];
      const entryId = isRec(entry) ? own(entry, 'id') : undefined;
      const name = typeof entryId === 'string' && DATA_ID_PATTERN.test(entryId) ? `${label} "${entryId}"` : `${label} ${n + 1}`;
      try {
        const rec = record(entry, field);
        const entryKey = id(rec, 'id', field);
        if (ids.has(entryKey)) {
          warnings.add('data-duplicate-id', `${name} was left out: another one already has that id.`, `${field}.id`);
          continue;
        }
        const result = check(rec, field);
        ids.add(entryKey);
        kept.push(rec);
        after?.(rec, result, field);
      } catch (error) {
        if (!(error instanceof Invalid)) throw error;
        warnings.add(`data-${key === 'story' ? 'story' : key.slice(0, -1)}`, `${name} was left out: ${error.field.slice(field.length + 1) || 'it'} ${error.message}.`, error.field);
      }
    }
    return kept;
  };

  out.datasets = entries('datasets', DATA_DATASETS_MAX, true, checkDataset, (rec, kind, field) => {
    if (!DATA_SOURCE_KINDS_SHIPPED.includes(kind)) {
      warnings.add('data-source-not-shipped', `Dataset "${quoted(own(rec, 'id'))}" uses a ${SOURCE_KIND_NAME[kind]} source, which this Design Chamber can't read yet.`, `${field}.source.kind`);
    }
  });
  if (own(root, 'formulas') !== undefined) out.formulas = entries('formulas', DATA_FORMULAS_MAX, false, checkFormula);
  if (own(root, 'filters') !== undefined) out.filters = entries('filters', DATA_FILTERS_MAX, false, checkFilter);
  const parts = entries('parts', DATA_PARTS_MAX, true, checkPart);
  out.parts = parts;
  if (own(root, 'story') !== undefined) out.story = entries('story', DATA_STORY_STEPS_MAX, false, checkStoryStep);

  const layout = own(root, 'layout');
  if (layout !== undefined) {
    const cleaned = cleanLayout(layout, new Set(parts.map((part) => own(part, 'id') as string)), warnings);
    if (cleaned === null) Reflect.deleteProperty(out, 'layout');
    else out.layout = cleaned;
  }
  return { definition: out as DataJson, warnings: warnings.done(), schemaVersion, readOnly };
};

/** The layout with entries for unknown or repeated parts left out; null (and a warning) when its shape is wrong. */
const cleanLayout = (layout: unknown, partIds: ReadonlySet<string>, warnings: Warnings): Rec | null => {
  const rows = isRec(layout) ? own(layout, 'rows') : undefined;
  if (!isRec(layout) || !Array.isArray(rows) || rows.length > DATA_PARTS_MAX) {
    warnings.add('data-layout', "data.json's layout was ignored: it needs a \"rows\" list, so the parts show in order.", 'layout');
    return null;
  }
  const placed = new Set<string>();
  const keptRows: Rec[] = [];
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    const entries = isRec(row) ? own(row, 'parts') : undefined;
    if (!isRec(row) || !Array.isArray(entries) || entries.length > LAYOUT_ROW_PARTS_MAX) {
      warnings.add('data-layout', `Layout row ${r + 1} was left out: it needs a "parts" list of at most ${LAYOUT_ROW_PARTS_MAX}.`, `layout.rows[${r}]`);
      continue;
    }
    const kept: Rec[] = [];
    for (let p = 0; p < entries.length; p += 1) {
      const entry = entries[p];
      const part = isRec(entry) ? own(entry, 'part') : undefined;
      const span = isRec(entry) ? own(entry, 'span') : undefined;
      const field = `layout.rows[${r}].parts[${p}]`;
      if (!isRec(entry) || typeof part !== 'string' || !DATA_ID_PATTERN.test(part) || !(span === 1 || span === 2 || span === 3 || span === 4)) {
        warnings.add('data-layout', `Layout row ${r + 1}, place ${p + 1} was left out: it needs a part id and a span of 1 to 4.`, field);
      } else if (!partIds.has(part)) {
        warnings.add('data-layout', `Layout row ${r + 1} names part "${part}", which data.json doesn't have.`, field);
      } else if (placed.has(part)) {
        warnings.add('data-layout', `Part "${part}" is placed twice in the layout; only the first place is used.`, field);
      } else {
        placed.add(part);
        kept.push(entry);
      }
    }
    keptRows.push(withKey(row, 'parts', kept));
  }
  return withKey(layout, 'rows', keptRows);
};

/** A copy of `rec` (own keys only, `__proto__` kept as a plain key) with `key` set to `value`. */
const withKey = (rec: Rec, key: string, value: unknown): Rec => {
  const copy: Rec = {};
  for (const name of Object.keys(rec)) Object.defineProperty(copy, name, { value: rec[name], enumerable: true, writable: true, configurable: true });
  Object.defineProperty(copy, key, { value, enumerable: true, writable: true, configurable: true });
  return copy;
};
