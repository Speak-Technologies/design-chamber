// Shapes the data file readers share (documentation/specs/phase-4-data-technical.md AD-D4). Types only, plus the
// refusal codes. Pure: the guest preview and the service use the same module, so no `node:` import here.

import type { ColumnStore } from '../columns.ts';
import type { ColumnType, ReadOptions } from '../types.ts';

/** Bytes as they come off the disk or a staged upload: the service feeds 256 KiB chunks, a test an array. */
export type ByteSource = AsyncIterable<Uint8Array> | Iterable<Uint8Array>;

/** One cell before it is typed: CSV gives text, JSON gives text, numbers, yes/no and null. */
export type RawCell = string | number | boolean | null;

export type ReadRefusalCode =
  | 'file-too-big'
  | 'page-too-big'
  | 'not-text'
  | 'unclosed-quote'
  | 'too-many-columns'
  | 'too-many-rows'
  | 'too-many-cells'
  | 'json-not-table'
  | 'json-not-json'
  | 'format'
  | 'empty';

/** Why a file can't be read, as one plain sentence the panel shows and the agent reads. */
export type ReadRefusal = { code: ReadRefusalCode; message: string };

export type Encoding = NonNullable<ReadOptions['encoding']>;
export type Delimiter = NonNullable<ReadOptions['delimiter']>;
export type DecimalMark = NonNullable<ReadOptions['decimal']>;
export type DateOrder = NonNullable<ReadOptions['dateOrder']>;

/** How the value parsers read a file: the decimal mark and the order of slash and dot dates. */
export type ValueContext = { decimal: DecimalMark; dateOrder: DateOrder };

/** One read column: its cleaned name, its type and what couldn't be read in it. */
export type ReadColumn = {
  name: string;
  type: ColumnType;
  /** ISO 4217, for a money column whose values all named one currency. */
  currency?: string;
  /** A datetime column with at least one value that had no offset: shown labelled "no time zone". */
  noTimeZone?: boolean;
  /** Values that didn't fit the type (blank, counted, never 0). */
  bad: number;
  /** The first `BAD_POSITIONS_MAX` data row indexes (0-based) of those values, for See which. */
  badRows: number[];
};

/** What a reader made of a file. Every string in it is cleaned for display; `store` holds the typed values. */
export type ReadTable = {
  encoding: Encoding;
  /** "Read as Western (Windows 1252)" when the file wasn't UTF-8; null otherwise. */
  encodingNote: string | null;
  /** Null for JSON. */
  delimiter: Delimiter | null;
  header: boolean;
  /** False when the header guess had no evidence either way (the preview asks; the default is yes). */
  headerSure: boolean;
  decimal: DecimalMark;
  /** Null when no column holds slash or dot dates. */
  dateOrder: DateOrder | null;
  columns: ReadColumn[];
  store: ColumnStore;
  /** Data rows read (the header not counted). */
  rows: number;
  /** Rows with more or fewer fields than the first row. Missing fields are blank and counted as bad values. */
  raggedRows: number;
  /** Names that were renamed because they were taken, as renamed ("Region (2)"). */
  duplicateNames: string[];
  /** The first `DATA_PREVIEW_ROWS` data rows as text, each cell cut for the preview. */
  preview: string[][];
  bytes: number;
};

export type ReadResult = { ok: true; table: ReadTable } | { ok: false; refusal: ReadRefusal };

/** The agent's column types (from `data.json`), matched to the file's columns by cleaned name. */
export type ColumnHint = { name: string; type: ColumnType; currency?: string };

export type ReadFileOptions = {
  /** The file's name, used in sentences (cleaned before it is quoted). */
  name: string;
  /** The size the disk reported, refused before the first byte is read when over the cap. */
  declaredBytes?: number;
  read?: ReadOptions;
  columns?: readonly ColumnHint[];
  /** The computer's date order, used when a file's slash dates give no evidence. Default `mdy`. */
  localeDateOrder?: 'dmy' | 'mdy';
  /** Awaited between chunks, so the service's event loop keeps moving on a big file. */
  yieldBetweenChunks?: () => Promise<void>;
};
