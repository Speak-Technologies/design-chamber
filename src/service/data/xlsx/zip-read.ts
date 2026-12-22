// The zip layer of the XLSX reader (documentation/specs/phase-4-data-technical.md AD-D5). A workbook is untrusted
// bytes, so this reads only what it must and counts everything it makes:
//
// - The end record is looked for in the last 64 KiB, then the central directory is read whole (it lies inside the
//   file, so it is never bigger than the file). Zip64, more than one disk, encrypted entries, more than
//   `DATA_XLSX_ENTRIES_MAX` entries and two entries with one name are refused before any entry is opened.
// - An entry is opened only by its exact name and only when that name is on the allow-list (`isAllowedEntry`). Names
//   from the archive are compared, never joined to a path, and nothing from the archive is ever written to disk.
// - An entry is inflated as a stream with `node:zlib`, fed 4 KiB of compressed bytes at a time, and every chunk it
//   makes is counted before it is used: against the entry's declared size, `DATA_XLSX_ENTRY_INFLATED_MAX`, the
//   archive's running total `DATA_XLSX_INFLATED_MAX`, and `DATA_XLSX_RATIO_MAX` once past the first MiB. The declared
//   sizes are checked first too, but only as an early answer: the count is what stops a lie. An entry that ends short
//   of its declared size, or whose CRC doesn't match, is damaged.
//
// Every refusal is an `XlsxRefused` carrying the plain sentence the panel shows.

import { constants, open, type FileHandle } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { crc32, createInflateRaw } from 'node:zlib';

import {
  DATA_SHARED_STRINGS_MAX,
  DATA_XLSX_ENTRIES_MAX,
  DATA_XLSX_ENTRY_INFLATED_MAX,
  DATA_XLSX_INFLATED_MAX,
  DATA_XLSX_RATIO_MAX,
  DATA_XLSX_SHARED_CHARS_MAX,
  DATA_XLSX_SHEETS_MAX,
  DATA_XML_DEPTH_MAX,
} from '../../../shared/limits.ts';
import type { ReadRefusal } from '../../../shared/data/read/types.ts';

// ---- the sentences ----

const CSV_INSTEAD = 'Save it as CSV first, then add it.';

/** Any entry over a size, total or ratio cap (a zip bomb, or a workbook that is simply too big once opened). */
export const XLSX_TOO_BIG: ReadRefusal = Object.freeze({ code: 'file-too-big', message: `This file expands to more than Design Chamber reads. ${CSV_INSTEAD}` });
export const XLSX_PASSWORD: ReadRefusal = Object.freeze({ code: 'format', message: 'This workbook has a password. Save it without one, or as CSV.' });
export const XLSX_OLD_OR_PASSWORD: ReadRefusal = Object.freeze({
  code: 'format',
  message: 'This is an older Excel file or a workbook with a password. Save it as XLSX without a password, or as CSV, then add it.',
});
export const XLSX_MACROS: ReadRefusal = Object.freeze({ code: 'format', message: 'This workbook has macros, which Design Chamber never opens. Save it as an XLSX workbook without macros, or as CSV, then add it.' });
export const XLSX_DAMAGED: ReadRefusal = Object.freeze({ code: 'format', message: "This workbook looks damaged, so Design Chamber can't read it. Open it, save it again, then add it. Or save it as CSV." });
export const XLSX_UNSUPPORTED: ReadRefusal = Object.freeze({ code: 'format', message: `This workbook is saved in a way Design Chamber doesn't read. ${CSV_INSTEAD}` });
export const XLSX_NOT_WORKBOOK: ReadRefusal = Object.freeze({ code: 'format', message: `This isn't an Excel workbook Design Chamber can read. ${CSV_INSTEAD}` });
/** Markup a workbook never holds (a DOCTYPE, an entity declaration, nesting past `DATA_XML_DEPTH_MAX`). */
export const XLSX_UNSAFE: ReadRefusal = Object.freeze({ code: 'format', message: `This workbook holds markup Design Chamber won't read. ${CSV_INSTEAD}` });

/** Why a workbook can't be read: thrown inside the reader, answered as a `ReadRefusal` by its entry points. */
export class XlsxRefused extends Error {
  readonly refusal: ReadRefusal;
  constructor(refusal: ReadRefusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

// ---- the caps ----

/** The reader's caps. The defaults are the `DATA_XLSX_*` limits; only tests pass smaller ones. */
export type XlsxLimits = {
  entries: number;
  entryInflated: number;
  inflated: number;
  ratio: number;
  sheets: number;
  xmlDepth: number;
  sharedStrings: number;
  sharedChars: number;
};

export const XLSX_LIMITS: Readonly<XlsxLimits> = Object.freeze({
  entries: DATA_XLSX_ENTRIES_MAX,
  entryInflated: DATA_XLSX_ENTRY_INFLATED_MAX,
  inflated: DATA_XLSX_INFLATED_MAX,
  ratio: DATA_XLSX_RATIO_MAX,
  sheets: DATA_XLSX_SHEETS_MAX,
  xmlDepth: DATA_XML_DEPTH_MAX,
  sharedStrings: DATA_SHARED_STRINGS_MAX,
  sharedChars: DATA_XLSX_SHARED_CHARS_MAX,
});

// ---- the allow-list ----

/** A worksheet part: `xl/worksheets/sheet<N>.xml`, N from 1 to 9999. Matched whole, never as a path. */
export const SHEET_ENTRY = /^xl\/worksheets\/sheet[1-9][0-9]{0,3}\.xml$/;

/** The only entries the reader ever opens, by exact name. */
export const FIXED_ENTRIES: ReadonlySet<string> = new Set([
  '[Content_Types].xml',
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
  'xl/sharedStrings.xml',
  'xl/styles.xml',
]);

export const isAllowedEntry = (name: string): boolean => FIXED_ENTRIES.has(name) || SHEET_ENTRY.test(name);

// ---- reading the bytes ----

/** Random access to a workbook's bytes: a buffer in memory or an open file. */
export type ZipSource = {
  readonly size: number;
  /** Exactly `length` bytes at `position`; a short read is damage (the file changed or lied about its size). */
  read(position: number, length: number): Promise<Uint8Array>;
  close(): Promise<void>;
};

export const bytesSource = (bytes: Uint8Array): ZipSource => ({
  size: bytes.length,
  read: async (position, length) => {
    if (!Number.isSafeInteger(position) || !Number.isSafeInteger(length) || position < 0 || length < 0 || position + length > bytes.length) throw new XlsxRefused(XLSX_DAMAGED);
    return bytes.subarray(position, position + length);
  },
  close: async () => undefined,
});

/** Thrown when the file opened is not the plain file that was checked (a link or another file swapped in). */
export class XlsxFileChanged extends Error {}

/**
 * A checked plain file (`resolveInside` and the plain-file checks already passed): opened without following a final
 * link, and refused when the open handle is not the file that was checked (`ino` 0 skips that comparison).
 */
export const openFileSource = async (checked: { file: string; ino: number }): Promise<ZipSource> => {
  const handle: FileHandle = await open(checked.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || (checked.ino !== 0 && info.ino !== checked.ino)) throw new XlsxFileChanged('the file changed while it was opened');
    const size = info.size;
    return {
      size,
      read: async (position, length) => {
        if (!Number.isSafeInteger(position) || !Number.isSafeInteger(length) || position < 0 || length < 0 || position + length > size) throw new XlsxRefused(XLSX_DAMAGED);
        const buffer = Buffer.alloc(length);
        let got = 0;
        while (got < length) {
          const { bytesRead } = await handle.read(buffer, got, length - got, position + got);
          if (bytesRead === 0) throw new XlsxRefused(XLSX_DAMAGED);
          got += bytesRead;
        }
        return buffer;
      },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
};

// ---- the central directory ----

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const END_BYTES = 22;
const CENTRAL_BYTES = 46;
const LOCAL_BYTES = 30;
const COMMENT_MAX = 0xffff;
const ZIP64_MARK16 = 0xffff;
const ZIP64_MARK32 = 0xffffffff;
const EXTRA_ZIP64 = 0x0001;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTION = 0x0040;
const FLAG_UTF8 = 0x0800;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;
const MIB = 1024 * 1024;
/** Compressed bytes read from the source at a time, and fed to the inflater at a time. */
const READ_BYTES = 256 * 1024;
const FEED_BYTES = 4 * 1024;

export type ZipEntry = {
  name: string;
  nameBytes: Uint8Array;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
};

const u16 = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u32 = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)) + (bytes[at + 3] ?? 0) * 0x1000000;

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, n) => byte === b[n]);

const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');

/** True when an extra field block holds a zip64 record. */
const hasZip64Extra = (extra: Uint8Array): boolean => {
  for (let at = 0; at + 4 <= extra.length; ) {
    const id = u16(extra, at);
    const length = u16(extra, at + 2);
    if (id === EXTRA_ZIP64) return true;
    at += 4 + length;
  }
  return false;
};

/**
 * True past the first MiB when an entry has made more than `DATA_XLSX_RATIO_MAX` bytes per compressed byte. The one
 * place the ratio is judged: before inflating (declared sizes) and on every chunk (counted bytes).
 */
export const ratioExceeded = (inflated: number, compressed: number, ratio: number = DATA_XLSX_RATIO_MAX): boolean => inflated > MIB && inflated > ratio * compressed;

/** A workbook's zip: its directory, and the entries opened so far with what they made in all. */
export class ZipArchive {
  readonly source: ZipSource;
  readonly entries: ReadonlyMap<string, ZipEntry>;
  /** Where the central directory starts: every entry's data lies before it. */
  private readonly directoryStart: number;
  private readonly onEntry: ((name: string) => void) | undefined;
  private readonly limits: Readonly<XlsxLimits>;
  private inflatedTotal = 0;
  private readonly opened: { start: number; end: number }[] = [];

  private constructor(source: ZipSource, entries: Map<string, ZipEntry>, directoryStart: number, onEntry: ((name: string) => void) | undefined, limits: Readonly<XlsxLimits>) {
    this.limits = limits;
    this.source = source;
    this.entries = entries;
    this.directoryStart = directoryStart;
    this.onEntry = onEntry;
  }

  /** Bytes inflated from this archive so far, every entry together. */
  get inflated(): number {
    return this.inflatedTotal;
  }

  /** Reads the end record and the central directory, refusing what the reader never opens. */
  static async open(source: ZipSource, onEntry?: (name: string) => void, limits: Readonly<XlsxLimits> = XLSX_LIMITS): Promise<ZipArchive> {
    const size = source.size;
    if (size < END_BYTES) throw new XlsxRefused(XLSX_DAMAGED);
    const tailStart = Math.max(0, size - (END_BYTES + COMMENT_MAX));
    const tail = await source.read(tailStart, size - tailStart);
    // The end record is the one whose comment runs exactly to the end of the file.
    let end = -1;
    for (let at = tail.length - END_BYTES; at >= 0; at -= 1) {
      if (u32(tail, at) === SIG_END && at + END_BYTES + u16(tail, at + 20) === tail.length) {
        end = at;
        break;
      }
    }
    if (end < 0) throw new XlsxRefused(XLSX_DAMAGED);
    const endOffset = tailStart + end;
    const disk = u16(tail, end + 4);
    const directoryDisk = u16(tail, end + 6);
    const entriesHere = u16(tail, end + 8);
    const total = u16(tail, end + 10);
    const directorySize = u32(tail, end + 12);
    const directoryOffset = u32(tail, end + 16);
    if (total === ZIP64_MARK16 || entriesHere === ZIP64_MARK16 || directorySize === ZIP64_MARK32 || directoryOffset === ZIP64_MARK32) throw new XlsxRefused(XLSX_UNSUPPORTED);
    if (end >= 20 && u32(tail, end - 20) === SIG_ZIP64_LOCATOR) throw new XlsxRefused(XLSX_UNSUPPORTED);
    if (disk !== 0 || directoryDisk !== 0 || entriesHere !== total) throw new XlsxRefused(XLSX_UNSUPPORTED);
    if (total > limits.entries) throw new XlsxRefused(XLSX_TOO_BIG);
    if (total === 0) throw new XlsxRefused(XLSX_NOT_WORKBOOK);
    if (directoryOffset + directorySize > endOffset || directorySize < total * CENTRAL_BYTES) throw new XlsxRefused(XLSX_DAMAGED);
    const directory = await source.read(directoryOffset, directorySize);
    const entries = new Map<string, ZipEntry>();
    const folded = new Set<string>();
    let at = 0;
    for (let n = 0; n < total; n += 1) {
      if (at + CENTRAL_BYTES > directory.length || u32(directory, at) !== SIG_CENTRAL) throw new XlsxRefused(XLSX_DAMAGED);
      const flags = u16(directory, at + 8);
      const method = u16(directory, at + 10);
      const crc = u32(directory, at + 16);
      const compressedSize = u32(directory, at + 20);
      const entrySize = u32(directory, at + 24);
      const nameLength = u16(directory, at + 28);
      const extraLength = u16(directory, at + 30);
      const commentLength = u16(directory, at + 32);
      const startDisk = u16(directory, at + 34);
      const localOffset = u32(directory, at + 42);
      const next = at + CENTRAL_BYTES + nameLength + extraLength + commentLength;
      if (next > directory.length) throw new XlsxRefused(XLSX_DAMAGED);
      const nameBytes = directory.slice(at + CENTRAL_BYTES, at + CENTRAL_BYTES + nameLength);
      const extra = directory.subarray(at + CENTRAL_BYTES + nameLength, at + CENTRAL_BYTES + nameLength + extraLength);
      if (compressedSize === ZIP64_MARK32 || entrySize === ZIP64_MARK32 || localOffset === ZIP64_MARK32 || startDisk === ZIP64_MARK16 || hasZip64Extra(extra)) {
        throw new XlsxRefused(XLSX_UNSUPPORTED);
      }
      if ((flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) !== 0) throw new XlsxRefused(XLSX_PASSWORD);
      if (startDisk !== 0) throw new XlsxRefused(XLSX_UNSUPPORTED);
      let name: string;
      try {
        name = (flags & FLAG_UTF8) !== 0 ? utf8Strict.decode(nameBytes) : latin1.decode(nameBytes);
      } catch {
        throw new XlsxRefused(XLSX_DAMAGED);
      }
      // Two entries whose names differ only in case are one part to Excel (OPC names are case-insensitive): which one
      // counts would depend on the reader, so the archive is refused.
      const key = name.toLowerCase();
      if (folded.has(key)) throw new XlsxRefused(XLSX_DAMAGED);
      folded.add(key);
      entries.set(name, { name, nameBytes, flags, method, crc, compressedSize, size: entrySize, localOffset });
      at = next;
    }
    if (at !== directory.length) throw new XlsxRefused(XLSX_DAMAGED);
    return new ZipArchive(source, entries, directoryOffset, onEntry, limits);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** Every entry name, as the archive spells it. For checks by name only: never opened unless on the allow-list. */
  names(): IterableIterator<string> {
    return this.entries.keys();
  }

  /**
   * The inflated bytes of one allow-listed entry, as they are made, each chunk counted against every cap before it is
   * handed out. Throws `XlsxRefused` for any cap, damage or unsupported storage; the caller stops reading by leaving its
   * loop, which stops the inflater.
   */
  async *chunks(name: string): AsyncGenerator<Uint8Array> {
    if (!isAllowedEntry(name)) throw new Error(`the XLSX reader asked for an entry that is not on its list: ${JSON.stringify(name.slice(0, 80))}`);
    const entry = this.entries.get(name);
    if (entry === undefined) throw new XlsxRefused(XLSX_DAMAGED);
    this.onEntry?.(name);
    // Early answers from the declared sizes; the counts below hold even when they lie.
    const limits = this.limits;
    if (entry.size > limits.entryInflated || this.inflatedTotal + entry.size > limits.inflated || ratioExceeded(entry.size, entry.compressedSize, limits.ratio)) {
      throw new XlsxRefused(XLSX_TOO_BIG);
    }
    const dataStart = await this.dataStart(entry);
    let made = 0;
    let crc = 0;
    const count = (chunk: Uint8Array): void => {
      made += chunk.length;
      this.inflatedTotal += chunk.length;
      if (made > entry.size || made > limits.entryInflated || this.inflatedTotal > limits.inflated || ratioExceeded(made, entry.compressedSize, limits.ratio)) {
        throw new XlsxRefused(XLSX_TOO_BIG);
      }
      crc = crc32(chunk, crc);
    };
    if (entry.method === METHOD_STORED) {
      if (entry.compressedSize !== entry.size) throw new XlsxRefused(XLSX_DAMAGED);
      for await (const chunk of this.compressed(dataStart, entry.compressedSize, READ_BYTES)) {
        count(chunk);
        yield chunk;
      }
    } else if (entry.method === METHOD_DEFLATE) {
      const input = Readable.from(this.compressed(dataStart, entry.compressedSize, FEED_BYTES), { highWaterMark: 4 });
      const inflate = createInflateRaw({ chunkSize: 16 * 1024 });
      input.on('error', (error) => inflate.destroy(error));
      input.pipe(inflate);
      try {
        for await (const chunk of inflate as AsyncIterable<Buffer>) {
          count(chunk);
          yield chunk;
        }
      } catch (error) {
        if (error instanceof XlsxRefused) throw error;
        // zlib's own errors (a bad block, the data ending early) and a short read: the entry is damaged.
        throw new XlsxRefused(XLSX_DAMAGED);
      } finally {
        input.unpipe(inflate);
        input.destroy();
        inflate.destroy();
      }
    } else throw new XlsxRefused(XLSX_UNSUPPORTED);
    if (made !== entry.size || (crc >>> 0) !== (entry.crc >>> 0)) throw new XlsxRefused(XLSX_DAMAGED);
  }

  /** Where an entry's data starts, from its local header, which must agree with the directory. */
  private async dataStart(entry: ZipEntry): Promise<number> {
    if (entry.localOffset + LOCAL_BYTES > this.directoryStart) throw new XlsxRefused(XLSX_DAMAGED);
    const head = await this.source.read(entry.localOffset, LOCAL_BYTES);
    if (u32(head, 0) !== SIG_LOCAL) throw new XlsxRefused(XLSX_DAMAGED);
    const flags = u16(head, 6);
    if ((flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) !== 0) throw new XlsxRefused(XLSX_PASSWORD);
    if (u16(head, 8) !== entry.method) throw new XlsxRefused(XLSX_DAMAGED);
    const nameLength = u16(head, 26);
    const extraLength = u16(head, 28);
    const start = entry.localOffset + LOCAL_BYTES + nameLength + extraLength;
    const end = start + entry.compressedSize;
    if (end > this.directoryStart) throw new XlsxRefused(XLSX_DAMAGED);
    const localName = await this.source.read(entry.localOffset + LOCAL_BYTES, nameLength);
    if (!sameBytes(localName, entry.nameBytes)) throw new XlsxRefused(XLSX_DAMAGED);
    const extra = await this.source.read(entry.localOffset + LOCAL_BYTES + nameLength, extraLength);
    if (hasZip64Extra(extra)) throw new XlsxRefused(XLSX_UNSUPPORTED);
    // Two entries sharing their bytes is how a small zip claims to hold much more: refused.
    for (const range of this.opened) if (start < range.end && range.start < end) throw new XlsxRefused(XLSX_DAMAGED);
    this.opened.push({ start: entry.localOffset, end });
    return start;
  }

  /** The compressed bytes of an entry, read `READ_BYTES` at a time and handed out `piece` bytes at a time. */
  private async *compressed(start: number, length: number, piece: number): AsyncGenerator<Uint8Array> {
    for (let at = 0; at < length; ) {
      const block = await this.source.read(start + at, Math.min(READ_BYTES, length - at));
      for (let off = 0; off < block.length; off += piece) yield block.subarray(off, Math.min(block.length, off + piece));
      at += block.length;
    }
  }
}
