// The delimited-text reader (phase-4-data-technical.md AD-D4 steps 3 and 4): CSV, TSV and delimited `.txt`.
//
// RFC 4180 plus CR, LF and CRLF line ends: a quote opens a quoted field only at the start of a field, `""` inside one is
// a quote, and a quoted field may hold the delimiter and line breaks. A field longer than `DATA_CELL_CHARS_MAX` is
// never held: it reads as a bad value. An unclosed quote that reaches the end of the file refuses the file with its
// line. The first row may hold at most `DATA_COLUMNS_MAX` fields (refused the moment one more starts); later rows keep
// the first row's width plus one marker, so a row of a million fields never becomes a million strings.
//
// Nothing here evaluates a cell: `=1+1`, `@SUM(A1)` and `+x` are text.

import { DATA_CELL_CHARS_MAX, DATA_COLUMNS_MAX, DATA_PREVIEW_BYTES } from '../../limits.ts';
import { fileBytesMax, refuseColumns, refuseEmpty, refuseUnclosedQuote } from './bytes.ts';
import { TextStream } from './stream-text.ts';
import { OVERLONG, TableBuilder, type Cell, type RowSink, type StreamMeta, type TableBuilderOptions } from './table-builder.ts';
import type { ByteSource, Delimiter, ReadFileOptions, ReadRefusal, ReadResult } from './types.ts';

const QUOTE = 0x22;
const CR = 0x0d;
const LF = 0x0a;

/** Delimiters in the order a tie goes to. */
export const DELIMITERS: readonly Delimiter[] = Object.freeze([',', ';', '\t', '|']);
/** Lines the delimiter is chosen on. */
export const DELIMITER_SAMPLE_LINES = 50;
/** The head is tokenized this many characters at a time. */
const HEAD_SLICE_CHARS = 16 * 1024;

const FIELD_START = 0;
const UNQUOTED = 1;
const QUOTED = 2;
const QUOTE_IN_QUOTED = 3;
const AFTER_CR = 4;

/** Fields per record of `text` with `delimiter`, for up to `max` complete records (the last one only at the end). */
const fieldCounts = (text: string, delimiter: number, max: number, complete: boolean): number[] => {
  const counts: number[] = [];
  let fields = 1;
  let empty = true;
  let state = FIELD_START;
  for (let n = 0; n < text.length && counts.length < max; n += 1) {
    const c = text.charCodeAt(n);
    if (state === QUOTED) {
      if (c === QUOTE) state = QUOTE_IN_QUOTED;
      continue;
    }
    if (state === QUOTE_IN_QUOTED && c === QUOTE) {
      state = QUOTED;
      continue;
    }
    if (c === CR || c === LF) {
      if (!empty) counts.push(fields);
      if (c === CR && text.charCodeAt(n + 1) === LF) n += 1;
      fields = 1;
      empty = true;
      state = FIELD_START;
      continue;
    }
    empty = false;
    if (c === delimiter) {
      fields += 1;
      state = FIELD_START;
    } else if (c === QUOTE && state === FIELD_START) state = QUOTED;
    else state = UNQUOTED;
  }
  if (complete && !empty && state !== QUOTED && counts.length < max) counts.push(fields);
  return counts;
};

/**
 * The delimiter of a file from its first `DELIMITER_SAMPLE_LINES` records, read quote-aware for each candidate: the
 * candidate whose most common field count (above 1) is shared by the most records wins; ties go comma, semicolon, tab,
 * pipe. A file with no such candidate is one column (comma).
 */
export const detectDelimiter = (text: string, complete = true): Delimiter => {
  let best: Delimiter = ',';
  let bestLines = 0;
  for (const delimiter of DELIMITERS) {
    const counts = fieldCounts(text, delimiter.charCodeAt(0), DELIMITER_SAMPLE_LINES, complete);
    const tally = new Map<number, number>();
    for (const count of counts) tally.set(count, (tally.get(count) ?? 0) + 1);
    let lines = 0;
    for (const [count, seen] of tally) if (count > 1 && seen > lines) lines = seen;
    if (lines > bestLines) {
      best = delimiter;
      bestLines = lines;
    }
  }
  return best;
};

/**
 * The streaming tokenizer. `push` text as it is decoded, then `end`. Each finished record goes to `onRow`; a refusal
 * from there (or from the tokenizer) stops it.
 */
export class CsvTokenizer {
  private readonly delimiter: number;
  private readonly onRow: (fields: Cell[]) => ReadRefusal | null;
  private state = FIELD_START;
  private fields: Cell[] = [];
  private parts: string[] = [];
  private length = 0;
  private overlong = false;
  private quoted = false;
  private line = 1;
  private quoteLine = 1;
  private quotedPrevCR = false;
  private width = -1;
  refusal: ReadRefusal | null = null;

  constructor(delimiter: Delimiter, onRow: (fields: Cell[]) => ReadRefusal | null) {
    this.delimiter = delimiter.charCodeAt(0);
    this.onRow = onRow;
  }

  /** True once this field is past the row's useful width: its text is not kept. */
  private get discarding(): boolean {
    return this.width >= 0 && this.fields.length > this.width;
  }

  private append(text: string, from: number, to: number): void {
    if (to <= from || this.overlong || this.discarding) return;
    const size = to - from;
    if (this.length + size > DATA_CELL_CHARS_MAX) {
      this.overlong = true;
      this.parts = [];
      return;
    }
    this.parts.push(text.slice(from, to));
    this.length += size;
  }

  private endField(): void {
    if (this.width < 0 && this.fields.length + 1 > DATA_COLUMNS_MAX) {
      this.refusal = refuseColumns('');
      return;
    }
    if (!this.discarding) this.fields.push(this.overlong ? OVERLONG : this.parts.length === 1 ? (this.parts[0] ?? '') : this.parts.join(''));
    this.parts = [];
    this.length = 0;
    this.overlong = false;
    this.quoted = false;
  }

  private endRecord(): void {
    if (this.refusal !== null) return;
    const fields = this.fields;
    this.fields = [];
    const blank = fields.length === 1 && fields[0] === '' && !this.lastQuoted;
    if (blank) return;
    if (this.width < 0) this.width = fields.length;
    const refused = this.onRow(fields);
    if (refused !== null) this.refusal = refused;
  }

  private lastQuoted = false;

  private closeField(): void {
    this.lastQuoted = this.quoted;
    this.endField();
  }

  push(text: string): ReadRefusal | null {
    const n = text.length;
    let i = 0;
    while (i < n && this.refusal === null) {
      switch (this.state) {
        case AFTER_CR:
          if (text.charCodeAt(i) === LF) i += 1;
          this.state = FIELD_START;
          break;
        case FIELD_START:
          if (text.charCodeAt(i) === QUOTE) {
            this.state = QUOTED;
            this.quoted = true;
            this.quoteLine = this.line;
            this.quotedPrevCR = false;
            i += 1;
          } else this.state = UNQUOTED;
          break;
        case UNQUOTED: {
          let j = i;
          while (j < n) {
            const c = text.charCodeAt(j);
            if (c === this.delimiter || c === CR || c === LF) break;
            j += 1;
          }
          this.append(text, i, j);
          if (j === n) {
            i = n;
            break;
          }
          i = this.afterField(text.charCodeAt(j), j);
          break;
        }
        case QUOTED: {
          let j = i;
          while (j < n) {
            const c = text.charCodeAt(j);
            if (c === QUOTE) break;
            if (c === CR) {
              this.line += 1;
              this.quotedPrevCR = true;
            } else {
              if (c === LF && !this.quotedPrevCR) this.line += 1;
              this.quotedPrevCR = false;
            }
            j += 1;
          }
          this.append(text, i, j);
          if (j === n) {
            i = n;
            break;
          }
          this.state = QUOTE_IN_QUOTED;
          i = j + 1;
          break;
        }
        case QUOTE_IN_QUOTED: {
          const c = text.charCodeAt(i);
          if (c === QUOTE) {
            this.append('"', 0, 1);
            this.state = QUOTED;
            this.quotedPrevCR = false;
            i += 1;
          } else if (c === this.delimiter || c === CR || c === LF) i = this.afterField(c, i);
          else this.state = UNQUOTED;
          break;
        }
      }
    }
    return this.refusal;
  }

  /** A field ended at `at` by a delimiter or a line end; where reading goes on. */
  private afterField(c: number, at: number): number {
    this.closeField();
    if (this.refusal !== null) return at + 1;
    if (c === this.delimiter) {
      this.state = FIELD_START;
      return at + 1;
    }
    this.endRecord();
    this.line += 1;
    this.state = c === CR ? AFTER_CR : FIELD_START;
    return at + 1;
  }

  end(): ReadRefusal | null {
    if (this.refusal !== null) return this.refusal;
    if (this.state === QUOTED) {
      this.refusal = refuseUnclosedQuote(this.quoteLine);
      return this.refusal;
    }
    if (this.fields.length > 0 || this.state === UNQUOTED || this.state === QUOTE_IN_QUOTED) {
      this.closeField();
      this.endRecord();
    }
    return this.refusal;
  }
}

/** How a delimited file's rows are built into a table: its delimiter and the read options. */
export const delimitedBuilder = (options: ReadFileOptions, delimiter: Delimiter): TableBuilderOptions => ({
  name: options.name,
  delimiter,
  ...(options.read?.header === undefined ? {} : { header: options.read.header }),
  ...(options.read?.decimal === undefined ? {} : { decimal: options.read.decimal }),
  ...(options.read?.dateOrder === undefined ? {} : { dateOrder: options.read.dateOrder }),
  ...(options.localeDateOrder === undefined ? {} : { localeDateOrder: options.localeDateOrder }),
  ...(options.columns === undefined ? {} : { hints: options.columns }),
});

/** How tokenizing a delimited file ended: what its stream found, or the refusal that stopped it. */
export type Tokenized = { ok: true; meta: StreamMeta } | { ok: false; refusal: ReadRefusal };

/**
 * Splits a delimited file into rows, each to the sink `sinkFor` makes once the delimiter is known; a refusal from the
 * sink stops it. `tab` forces the tab delimiter (`.tsv`); otherwise the user's or the agent's `read.delimiter`, else
 * the detected one.
 */
export const tokenizeDelimited = async (source: ByteSource, options: ReadFileOptions & { tab?: boolean }, sinkFor: (delimiter: Delimiter) => RowSink): Promise<Tokenized> => {
  const opened = await TextStream.open(source, {
    name: options.name,
    maxBytes: fileBytesMax('delimited'),
    ...(options.declaredBytes === undefined ? {} : { declaredBytes: options.declaredBytes }),
    ...(options.read?.encoding === undefined ? {} : { encoding: options.read.encoding }),
    ...(options.yieldBetweenChunks === undefined ? {} : { yieldBetweenChunks: options.yieldBetweenChunks }),
  });
  if (!opened.ok) return { ok: false, refusal: opened.refusal };
  const stream = opened.stream;
  // Enough text to choose the delimiter on: the preview's budget, or the whole file when it is shorter.
  let head = '';
  let ended = false;
  while (head.length < DATA_PREVIEW_BYTES) {
    const piece = await stream.next();
    if (piece === null) {
      ended = true;
      break;
    }
    head += piece;
  }
  if (stream.refusal !== null) return { ok: false, refusal: stream.refusal };
  const delimiter: Delimiter = options.tab === true ? '\t' : (options.read?.delimiter ?? detectDelimiter(head, ended));
  const sink = sinkFor(delimiter);
  const tokenizer = new CsvTokenizer(delimiter, (fields) => sink.add(fields));
  const named = (refusal: ReadRefusal): ReadRefusal => (refusal.code === 'too-many-columns' ? refuseColumns(options.name) : refusal);
  // The head goes to the tokenizer in slices with a yield between them, like the chunks after it, so the first read
  // (up to the preview's 256 KiB) never holds the event loop in one stretch (WP-D1b's engine yield test).
  let refused: ReadRefusal | null = null;
  for (let at = 0; refused === null && at < head.length; at += HEAD_SLICE_CHARS) {
    if (at > 0 && options.yieldBetweenChunks !== undefined) await options.yieldBetweenChunks();
    refused = tokenizer.push(head.slice(at, at + HEAD_SLICE_CHARS));
  }
  head = '';
  while (refused === null && !ended) {
    const piece = await stream.next();
    if (piece === null) break;
    refused = tokenizer.push(piece);
  }
  if (refused !== null) {
    await stream.close();
    return { ok: false, refusal: named(refused) };
  }
  if (stream.refusal !== null) return { ok: false, refusal: stream.refusal };
  const last = tokenizer.end();
  if (last !== null) return { ok: false, refusal: named(last) };
  return { ok: true, meta: { encoding: stream.encoding, encodingNote: stream.note, bytes: stream.bytes } };
};

/** Reads a delimited file into a typed table (`tokenizeDelimited` into a `TableBuilder`). */
export const readDelimited = async (source: ByteSource, options: ReadFileOptions & { tab?: boolean }): Promise<ReadResult> => {
  const made: { builder: TableBuilder | null } = { builder: null };
  const done = await tokenizeDelimited(source, options, (delimiter) => (made.builder = new TableBuilder(delimitedBuilder(options, delimiter))));
  if (!done.ok) return { ok: false, refusal: done.refusal };
  if (made.builder === null) return { ok: false, refusal: refuseEmpty(options.name) };
  return made.builder.finish(done.meta);
};
