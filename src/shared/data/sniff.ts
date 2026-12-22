// What a data file really is, from its first bytes (documentation/specs/phase-4-data-technical.md AD-D4, AD-D22). An
// upload's name and extension say nothing here: a staged file is judged by its content only, so a workbook renamed
// `sales.csv`, a zip, a PDF, a picture or a program is refused with one plain sentence before anything reads it as a
// table, and the name it is saved under gets the extension its content calls for. A zip is the workbook reader's to
// judge, by its entries: one that holds no workbook is refused there.
//
// Pure, no Node imports: the guest's import preview can ask the same question of a dropped file.

import { detectDelimiter } from './read/csv.ts';
import { bomOf, createDecoder, detectEncoding } from './read/encoding.ts';
import type { Encoding } from './read/types.ts';

/** How much of a file's start the sniff reads. */
export const SNIFF_BYTES = 64 * 1024;

/** The kinds of table file Design Chamber reads, by content: delimited text, tab separated text, JSON or a workbook. */
export type SniffedFormat = 'csv' | 'tsv' | 'json' | 'xlsx';

export type SniffRefusal = 'empty' | 'workbook' | 'binary' | 'markup';
export type Sniffed = { ok: true; format: SniffedFormat; encoding: Encoding } | { ok: false; code: SniffRefusal; message: string };

export const SNIFF_EMPTY = 'This file is empty, so there is nothing to add.';
/** An OLE compound file (an old binary Excel workbook, or any other old Office file). */
export const SNIFF_WORKBOOK = "This looks like an old Excel workbook. Save it as CSV first, then add it.";
export const SNIFF_BINARY = "This file isn't text, so Design Chamber can't read it as a table. Save it as CSV first, then add it.";
export const SNIFF_MARKUP = "This file is a web page or XML, not a table. Save the data as CSV first, then add it.";
/** Excel formats the workbook reader doesn't take, refused by their name before their content is read. */
export const SNIFF_WORKBOOK_NAME = "This is an older, macro-enabled or binary Excel workbook. Save it as CSV first, then add it.";

const startsWith = (bytes: Uint8Array, lead: readonly number[]): boolean => bytes.length >= lead.length && lead.every((byte, n) => bytes[n] === lead[n]);

/** A zip archive (XLSX, ODS, DOCX, any archive): the service's workbook reader judges whether it holds a workbook. */
const ZIP_MAGIC: readonly (readonly number[])[] = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

/** An OLE compound file: an old binary Excel workbook or another old Office file. */
const WORKBOOK_MAGIC: readonly (readonly number[])[] = [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]];

/** The sentence for a name whose extension is an Excel format the reader never reads, or null. */
export const refusedWorkbookName = (name: string): string | null => (/\.(xls|xlsm|xlsb)$/i.test(name.trim()) ? SNIFF_WORKBOOK_NAME : null);

/**
 * Other formats that are never a table: PDF, PNG, GIF, JPEG, gzip, 7z, RAR, ELF, SQLite. Only leads no CSV header
 * plausibly starts with; the rest of the binary formats (programs, pictures, archives) hold NUL or control bytes
 * early and are refused by the text test below.
 */
const BINARY_MAGIC: readonly (readonly number[])[] = [
  [0x25, 0x50, 0x44, 0x46, 0x2d],
  [0x89, 0x50, 0x4e, 0x47],
  [0x47, 0x49, 0x46, 0x38],
  [0xff, 0xd8, 0xff],
  [0x1f, 0x8b],
  [0x37, 0x7a, 0xbc, 0xaf],
  [0x52, 0x61, 0x72, 0x21, 0x1a],
  [0x7f, 0x45, 0x4c, 0x46],
  [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66],
];

/** Share of control characters (other than tab, line breaks and form feed) above which the text is binary. */
const CONTROL_SHARE_MAX = 0.01;

const isControl = (code: number): boolean => (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d && code !== 0x0c) || code === 0x7f;

/**
 * Judges a file by its first bytes. `head` is the first `SNIFF_BYTES` (or the whole file when `complete`). Refuses an
 * empty file, an old binary Excel workbook, a known binary format, text with NUL or many control characters, and HTML
 * or XML; a zip is handed to the workbook reader, and anything else is JSON when its first character opens an array or
 * object, tab separated when tabs split its lines, else delimited text.
 */
export const sniffDataFile = (head: Uint8Array, complete: boolean): Sniffed => {
  if (head.length === 0) return { ok: false, code: 'empty', message: SNIFF_EMPTY };
  if (ZIP_MAGIC.some((magic) => startsWith(head, magic))) return { ok: true, format: 'xlsx', encoding: 'utf-8' };
  if (WORKBOOK_MAGIC.some((magic) => startsWith(head, magic))) return { ok: false, code: 'workbook', message: SNIFF_WORKBOOK };
  if (BINARY_MAGIC.some((magic) => startsWith(head, magic))) return { ok: false, code: 'binary', message: SNIFF_BINARY };
  const sample = head.subarray(0, SNIFF_BYTES);
  const bom = bomOf(sample);
  // Without a UTF-16 BOM a NUL byte is never text (BOM-less UTF-16 is not read either; AD-D4 step 2).
  if ((bom === null || bom.encoding === 'utf-8') && sample.includes(0)) return { ok: false, code: 'binary', message: SNIFF_BINARY };
  const detected = detectEncoding(sample, complete && head.length <= SNIFF_BYTES);
  const text = createDecoder(detected.encoding).decode(sample.subarray(detected.bomBytes), complete && head.length <= SNIFF_BYTES);
  if (text.length === 0) return { ok: false, code: 'empty', message: SNIFF_EMPTY };
  let controls = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code === 0) return { ok: false, code: 'binary', message: SNIFF_BINARY };
    if (isControl(code)) controls += 1;
  }
  if (controls > Math.max(0, text.length * CONTROL_SHARE_MAX)) return { ok: false, code: 'binary', message: SNIFF_BINARY };
  const lead = text.trimStart();
  if (lead.length === 0) return { ok: false, code: 'empty', message: SNIFF_EMPTY };
  if (lead.startsWith('<')) return { ok: false, code: 'markup', message: SNIFF_MARKUP };
  if (lead.startsWith('[') || lead.startsWith('{')) return { ok: true, format: 'json', encoding: detected.encoding };
  const format: SniffedFormat = detectDelimiter(text, complete && head.length <= SNIFF_BYTES) === '\t' ? 'tsv' : 'csv';
  return { ok: true, format, encoding: detected.encoding };
};
