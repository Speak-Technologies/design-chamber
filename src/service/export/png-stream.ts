// The streaming PNG encoder (documentation/specs/phase-3-technical.md AD-2): an export picture can be
// 3 840 × 16 384 px (63 MP), far past what the check's stitcher holds in memory, so rows are pushed in
// strips, filtered (type Sub), fed into one deflate stream and written out as IDAT chunks as the
// compressor answers. Memory is one strip plus the compressor's window, never the picture.
//
// The output is always 8-bit RGB (colour type 2) with any alpha composited on white, which makes its
// joined IDAT payload a valid PDF image stream as well (`/Predictor 15 /Colors 3`): `readEncodedRows`
// hands that payload to the PDF writer straight from the file (contracts.ts `EncodedRows`). Only a picture asked for
// with no background (a whiteboard's PNG, `alpha`) is written as RGBA (colour type 6), and never goes into a PDF.
//
// Every size is checked before anything is written; the writer counts the bytes it writes and stops
// at `maxBytes`, so a picture that compresses badly cannot pass the export's file cap.

import type { FileHandle } from 'node:fs/promises';
import { open } from 'node:fs/promises';
import { once } from 'node:events';
import { createDeflate, type Deflate } from 'node:zlib';

import { EXPORT_FILE_BYTES_MAX, EXPORT_PICTURE_PIXELS_MAX, EXPORT_PICTURE_SIDE_MAX } from '../../shared/limits.ts';
import { crc32 } from '../zip.ts';
import type { EncodedRows } from './contracts.ts';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Compressed bytes gathered before they are written as one IDAT chunk. */
const IDAT_CHUNK_BYTES = 256 * 1024;
const FILTER_SUB = 1;
/** Bytes `readEncodedRows` yields at a time. */
const READ_CHUNK_BYTES = 1024 * 1024;

/** The picture is bigger than the caps allow, before or while writing. `reason` picks the user's sentence. */
export class PictureTooLarge extends Error {
  readonly reason: 'pixels' | 'bytes';
  constructor(reason: 'pixels' | 'bytes') {
    super(reason === 'bytes' ? 'The export file is over its size limit.' : 'The picture is larger than the export allows.');
    this.name = 'PictureTooLarge';
    this.reason = reason;
  }
}

/** The encoder was used out of shape (wrong row width, too many rows, too few at the end). A bug, never user input. */
export class PngStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PngStreamError';
  }
}

/** Whether a picture of `width` × `height` output px fits the export caps (AD-3). */
export const pictureFits = (width: number, height: number): boolean =>
  Number.isInteger(width) &&
  Number.isInteger(height) &&
  width >= 1 &&
  height >= 1 &&
  width <= EXPORT_PICTURE_SIDE_MAX &&
  height <= EXPORT_PICTURE_SIDE_MAX &&
  width * height <= EXPORT_PICTURE_PIXELS_MAX;

const chunkHeader = (type: string, length: number): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(length, 0);
  head.write(type, 4, 'latin1');
  return head;
};

const chunkCrc = (type: string, data: Uint8Array): Buffer => {
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(data, crc32(Buffer.from(type, 'latin1'))) >>> 0, 0);
  return crc;
};

/** One complete chunk (length, type, data, CRC). */
export const pngChunk = (type: string, data: Buffer): Buffer => Buffer.concat([chunkHeader(type, data.length), data, chunkCrc(type, data)]);

const ihdr = (width: number, height: number, alpha: boolean): Buffer => {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8; // bit depth
  data[9] = alpha ? 6 : 2; // colour type: RGBA or RGB
  data[10] = 0; // deflate
  data[11] = 0; // adaptive filtering
  data[12] = 0; // no interlace
  return data;
};

/**
 * One row as RGB, filtered with Sub: the filter byte, then each byte minus the byte one pixel to its
 * left (mod 256). RGBA rows are composited on white first, rounding to nearest.
 */
export const filterRow = (row: Uint8Array, channels: 3 | 4, width: number): Buffer => {
  if (row.length < width * channels) throw new PngStreamError(`A row is ${row.length} bytes, expected ${width * channels}.`);
  const out = Buffer.alloc(1 + width * 3);
  out[0] = FILTER_SUB;
  let previous = [0, 0, 0];
  for (let x = 0; x < width; x += 1) {
    const at = x * channels;
    let r = row[at] ?? 0;
    let g = row[at + 1] ?? 0;
    let b = row[at + 2] ?? 0;
    if (channels === 4) {
      const alpha = row[at + 3] ?? 255;
      if (alpha !== 255) {
        const white = 255 * (255 - alpha);
        r = Math.round((r * alpha + white) / 255);
        g = Math.round((g * alpha + white) / 255);
        b = Math.round((b * alpha + white) / 255);
      }
    }
    const o = 1 + x * 3;
    out[o] = (r - (previous[0] ?? 0)) & 0xff;
    out[o + 1] = (g - (previous[1] ?? 0)) & 0xff;
    out[o + 2] = (b - (previous[2] ?? 0)) & 0xff;
    previous = [r, g, b];
  }
  return out;
};

/** One row as RGBA, filtered with Sub, its transparency kept (RGB rows are opaque). */
export const filterRowAlpha = (row: Uint8Array, channels: 3 | 4, width: number): Buffer => {
  if (row.length < width * channels) throw new PngStreamError(`A row is ${row.length} bytes, expected ${width * channels}.`);
  const out = Buffer.alloc(1 + width * 4);
  out[0] = FILTER_SUB;
  for (let x = 0; x < width; x += 1) {
    const at = x * channels;
    for (let c = 0; c < 4; c += 1) {
      const value = c < channels ? (row[at + c] ?? 0) : 255;
      const left = x === 0 ? 0 : c < channels ? (row[at - channels + c] ?? 0) : 255;
      out[1 + x * 4 + c] = (value - left) & 0xff;
    }
  }
  return out;
};

export type PngWriter = {
  readonly width: number;
  readonly height: number;
  /** Push the next rows, top to bottom; each holds at least `width × channels` bytes. */
  writeRows: (rows: readonly Uint8Array[], channels: 3 | 4) => Promise<void>;
  rowsWritten: () => number;
  /** File bytes written so far. */
  bytes: () => number;
  /** Flush the compressor, write IEND; throws when fewer than `height` rows came. Answers the file size. */
  finish: () => Promise<{ bytes: number }>;
  /** Stop the compressor (after a failure or cancel); the caller deletes the file. Safe to call twice. */
  abort: () => void;
};

/**
 * A PNG written into `handle` from position 0. Sizes are checked here (`PictureTooLarge` 'pixels');
 * bytes past `maxBytes` (default `EXPORT_FILE_BYTES_MAX`) throw `PictureTooLarge` 'bytes'. `alpha` keeps transparency.
 */
export const createPngWriter = async (handle: FileHandle, width: number, height: number, options: { maxBytes?: number; alpha?: boolean } = {}): Promise<PngWriter> => {
  if (!pictureFits(width, height)) throw new PictureTooLarge('pixels');
  const maxBytes = options.maxBytes ?? EXPORT_FILE_BYTES_MAX;
  const alpha = options.alpha === true;
  const filter = alpha ? filterRowAlpha : filterRow;
  let written = 0;
  let rows = 0;
  let finished = false;
  let failure: Error | null = null;

  const write = async (data: Buffer): Promise<void> => {
    if (written + data.length > maxBytes) throw new PictureTooLarge('bytes');
    let offset = 0;
    while (offset < data.length) {
      const { bytesWritten } = await handle.write(data, offset, data.length - offset, written + offset);
      offset += bytesWritten;
    }
    written += data.length;
  };

  const deflater: Deflate = createDeflate({ level: 6 });
  const pending: Buffer[] = [];
  let pendingBytes = 0;
  deflater.on('data', (chunk: Buffer) => {
    pending.push(chunk);
    pendingBytes += chunk.length;
  });
  deflater.on('error', (error: Error) => {
    failure = error;
  });

  /** Write what the compressor answered so far as one IDAT chunk. */
  const flushIdat = async (): Promise<void> => {
    if (pendingBytes === 0) return;
    const data = Buffer.concat(pending, pendingBytes);
    pending.length = 0;
    pendingBytes = 0;
    await write(Buffer.concat([chunkHeader('IDAT', data.length), data, chunkCrc('IDAT', data)]));
  };

  await write(Buffer.concat([SIGNATURE, pngChunk('IHDR', ihdr(width, height, alpha))]));

  return {
    width,
    height,
    rowsWritten: () => rows,
    bytes: () => written + pendingBytes,
    async writeRows(batch, channels) {
      if (finished) throw new PngStreamError('Rows were written after the picture was finished.');
      if (rows + batch.length > height) throw new PngStreamError(`The picture is ${height} rows tall; ${rows + batch.length} were written.`);
      for (const row of batch) {
        if (failure !== null) throw failure;
        if (!deflater.write(filter(row, channels, width))) await once(deflater, 'drain');
        rows += 1;
        if (pendingBytes >= IDAT_CHUNK_BYTES) await flushIdat();
      }
      if (failure !== null) throw failure;
      // Bound the file early: compressed bytes waiting count against the cap too.
      if (written + pendingBytes > maxBytes) throw new PictureTooLarge('bytes');
    },
    async finish() {
      if (finished) throw new PngStreamError('The picture was finished twice.');
      if (rows !== height) throw new PngStreamError(`The picture is ${height} rows tall; only ${rows} were written.`);
      finished = true;
      const ended = once(deflater, 'end');
      deflater.end();
      await ended;
      if (failure !== null) throw failure;
      await flushIdat();
      await write(pngChunk('IEND', Buffer.alloc(0)));
      return { bytes: written };
    },
    abort() {
      finished = true;
      deflater.destroy();
    },
  };
};

/**
 * The joined IDAT payload of a PNG this module wrote (RGB, 8-bit, not interlaced), as `EncodedRows`
 * for the PDF writer: read from the file in chunks each time `data` is called. Throws
 * `PngStreamError` for any other PNG shape.
 */
export const readEncodedRows = async (file: string): Promise<EncodedRows> => {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(8 + 8 + 13);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (bytesRead < head.length || !head.subarray(0, 8).equals(SIGNATURE) || head.toString('latin1', 12, 16) !== 'IHDR') throw new PngStreamError('Not a picture this export wrote.');
    const width = head.readUInt32BE(16);
    const height = head.readUInt32BE(20);
    if (head[24] !== 8 || head[25] !== 2 || head[28] !== 0) throw new PngStreamError('Not a picture this export wrote.');
    return { width, height, data: () => idatChunks(file) };
  } finally {
    await handle.close();
  }
};

async function* idatChunks(file: string): AsyncGenerator<Uint8Array> {
  const handle = await open(file, 'r');
  try {
    let at = 8;
    const header = Buffer.alloc(8);
    for (;;) {
      const { bytesRead } = await handle.read(header, 0, 8, at);
      if (bytesRead < 8) throw new PngStreamError('The picture file ended early.');
      const length = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      at += 8;
      if (type === 'IEND') return;
      if (type === 'IDAT') {
        let left = length;
        let from = at;
        while (left > 0) {
          const size = Math.min(left, READ_CHUNK_BYTES);
          const buffer = Buffer.alloc(size);
          const read = await handle.read(buffer, 0, size, from);
          if (read.bytesRead < size) throw new PngStreamError('The picture file ended early.');
          yield buffer;
          left -= size;
          from += size;
        }
      }
      at += length + 4; // data and CRC
    }
  } finally {
    await handle.close();
  }
}
