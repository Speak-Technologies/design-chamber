// Byte caps and the refusal sentences of the data readers (phase-4-data-technical.md AD-D4 steps 1 and 7). Every cap
// here is checked before the bytes it guards are held: a declared size before the first chunk, a running count before
// a chunk is kept. Pure.

import { stripInvisible } from '../../display-text.ts';
import {
  DATA_COLUMNS_MAX,
  DATA_DATASET_CELLS_MAX,
  DATA_FILE_BYTES_MAX,
  DATA_JSON_FILE_BYTES_MAX,
  DATA_PAGE_SOURCES_BYTES_MAX,
  DATA_ROWS_MAX,
} from '../../limits.ts';
import type { ReadRefusal } from './types.ts';

const MIB = 1024 * 1024;
const NAME_SHOWN_MAX = 60;

/** `1234567` as `1,234,567`, the same on every computer (no locale data involved). */
export const groupDigits = (n: number): string => {
  const whole = Math.trunc(Math.abs(n)).toString();
  let out = '';
  for (let at = whole.length; at > 0; at -= 3) out = `${whole.slice(Math.max(0, at - 3), at)}${out === '' ? '' : ','}${out}`;
  return `${n < 0 ? '-' : ''}${out}`;
};

/** Bytes as whole megabytes, rounded up so a file just over a cap never reads as the cap itself. */
export const megabytes = (bytes: number): string => `${groupDigits(Math.ceil(bytes / MIB))} MB`;

/** A file name made safe to quote in a sentence: invisible and control characters gone, at most 60 characters. */
export const shownName = (name: string): string => {
  const flat = Array.from(stripInvisible(name.replace(/\s+/g, ' ')).trim());
  if (flat.length === 0) return 'This file';
  return flat.length > NAME_SHOWN_MAX ? `${flat.slice(0, NAME_SHOWN_MAX - 3).join('')}...` : flat.join('');
};

const ASK_SUMMARY = 'Ask the agent to summarise it first.';

export const refuseFileBytes = (name: string, bytes: number, max: number): ReadRefusal => ({
  code: 'file-too-big',
  message: `${shownName(name)} is ${megabytes(bytes)}. The limit is ${megabytes(max)}. ${ASK_SUMMARY}`,
});

/** A file that turned out bigger than its cap while it was read (it grew, or its size wasn't known). */
export const refuseFileBytesWhileReading = (name: string, max: number): ReadRefusal => ({
  code: 'file-too-big',
  message: `${shownName(name)} is more than ${megabytes(max)}. The limit is ${megabytes(max)}. ${ASK_SUMMARY}`,
});

export const refuseRows = (name: string): ReadRefusal => ({
  code: 'too-many-rows',
  message: `${shownName(name)} has more than ${groupDigits(DATA_ROWS_MAX)} rows. The limit is ${groupDigits(DATA_ROWS_MAX)}. ${ASK_SUMMARY}`,
});

export const refuseColumns = (name: string): ReadRefusal => ({
  code: 'too-many-columns',
  message: `${shownName(name)} has more than ${groupDigits(DATA_COLUMNS_MAX)} columns. The limit is ${groupDigits(DATA_COLUMNS_MAX)}. ${ASK_SUMMARY}`,
});

export const refuseCells = (name: string): ReadRefusal => ({
  code: 'too-many-cells',
  message: `${shownName(name)} has more than ${groupDigits(DATA_DATASET_CELLS_MAX)} values. The limit is ${groupDigits(DATA_DATASET_CELLS_MAX)}. ${ASK_SUMMARY}`,
});

export const NOT_TEXT: ReadRefusal = Object.freeze({ code: 'not-text', message: "This file isn't text." });

export const JSON_NOT_TABLE: ReadRefusal = Object.freeze({
  code: 'json-not-table',
  message: "This JSON isn't a table Design Chamber can read. Ask the agent to flatten it.",
});

export const refuseNotJson = (name: string): ReadRefusal => ({ code: 'json-not-json', message: `${shownName(name)} isn't valid JSON.` });

export const refuseEmpty = (name: string): ReadRefusal => ({ code: 'empty', message: `${shownName(name)} has no rows.` });

export const refuseUnclosedQuote = (line: number): ReadRefusal => ({ code: 'unclosed-quote', message: `An unclosed quote starts on line ${groupDigits(line)}.` });

/** The kinds of file a data source reads, by the name's extension. `.xlsx` is read by the service's own reader. */
export type SourceFormat = 'delimited' | 'tab' | 'json' | 'xlsx';

/**
 * The reader a file name asks for, or the owner's sentence for a format Design Chamber doesn't read. `.txt` is read
 * as delimited text (a plain list reads as one column).
 */
export const sourceFormat = (name: string): { ok: true; format: SourceFormat } | { ok: false; refusal: ReadRefusal } => {
  const dot = name.lastIndexOf('.');
  const extension = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  if (extension === 'csv' || extension === 'txt') return { ok: true, format: 'delimited' };
  if (extension === 'tsv') return { ok: true, format: 'tab' };
  if (extension === 'json') return { ok: true, format: 'json' };
  if (extension === 'xlsx') return { ok: true, format: 'xlsx' };
  return { ok: false, refusal: { code: 'format', message: 'Save it as CSV or XLSX first, then add it.' } };
};

/** The byte cap for a format: JSON is parsed whole, so its cap is lower. */
export const fileBytesMax = (format: SourceFormat): number => (format === 'json' ? DATA_JSON_FILE_BYTES_MAX : DATA_FILE_BYTES_MAX);

/** Step 1 of AD-D4: the size the disk reports, against the file's cap, before the file is opened. */
export const checkFileBytes = (name: string, bytes: number, format: SourceFormat): ReadRefusal | null => {
  const max = fileBytesMax(format);
  return !Number.isFinite(bytes) || bytes > max ? refuseFileBytes(name, Number.isFinite(bytes) ? bytes : Number.MAX_SAFE_INTEGER, max) : null;
};

/** Every source file of one page together, against `DATA_PAGE_SOURCES_BYTES_MAX`, before any is opened. */
export const checkPageSourcesBytes = (sizes: readonly number[]): ReadRefusal | null => {
  let total = 0;
  for (const size of sizes) total += Number.isFinite(size) && size > 0 ? size : 0;
  if (total <= DATA_PAGE_SOURCES_BYTES_MAX) return null;
  return {
    code: 'page-too-big',
    message: `This data page's files add up to ${megabytes(total)}. The limit is ${megabytes(DATA_PAGE_SOURCES_BYTES_MAX)}. Remove a source or ask the agent to summarise one.`,
  };
};
