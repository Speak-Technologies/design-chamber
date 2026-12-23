// Helpers for the data reader tests: bytes from text, sources split into chunks, a seeded random generator, and a read
// that fails the test loudly when it is refused.
import assert from 'node:assert/strict';

import { readSourceFile } from '../../../src/shared/data/read/source.ts';
import type { ReadFileOptions, ReadResult, ReadTable } from '../../../src/shared/data/read/types.ts';

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** UTF-16 bytes of `text`, with its BOM. */
export const utf16 = (text: string, bigEndian = false): Uint8Array => {
  const out = new Uint8Array(2 + text.length * 2);
  out.set(bigEndian ? [0xfe, 0xff] : [0xff, 0xfe]);
  for (let n = 0; n < text.length; n += 1) {
    const unit = text.charCodeAt(n);
    out[2 + n * 2] = bigEndian ? unit >> 8 : unit & 0xff;
    out[3 + n * 2] = bigEndian ? unit & 0xff : unit >> 8;
  }
  return out;
};

/** `bytes` as chunks of `size` (the last one shorter). */
export const chunks = (bytes: Uint8Array, size: number): Uint8Array[] => {
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) out.push(bytes.subarray(at, Math.min(bytes.length, at + size)));
  return out;
};

export const read = (name: string, input: string | Uint8Array | Uint8Array[], options: Partial<ReadFileOptions> & { jsonPath?: string } = {}): Promise<ReadResult> => {
  const source = Array.isArray(input) ? input : [typeof input === 'string' ? utf8(input) : input];
  return readSourceFile(source, { name, ...options });
};

export const readOk = async (name: string, input: string | Uint8Array | Uint8Array[], options: Partial<ReadFileOptions> & { jsonPath?: string } = {}): Promise<ReadTable> => {
  const result = await read(name, input, options);
  if (!result.ok) assert.fail(`${name} was refused: ${result.refusal.message}`);
  return result.table;
};

export const readRefused = async (name: string, input: string | Uint8Array | Uint8Array[], options: Partial<ReadFileOptions> & { jsonPath?: string } = {}): Promise<{ code: string; message: string }> => {
  const result = await read(name, input, options);
  if (result.ok) assert.fail(`${name} was read, but it should have been refused`);
  return result.refusal;
};

/** Every row of a table as values. */
export const rowsOf = (table: ReadTable): unknown[][] => Array.from({ length: table.rows }, (_, n) => table.store.row(n));

/** mulberry32: a small seeded generator, the same numbers on every run. */
export const seeded = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** A source that fails the test if anything pulls a chunk from it. */
export const untouchable = (): AsyncIterable<Uint8Array> => ({
  [Symbol.asyncIterator]: () => ({
    next: async () => assert.fail('the source was read before its size was checked'),
  }),
});

/** A lazy source of `total` bytes of `fill`, in chunks of `size`, that counts what was pulled. */
export const lazyBytes = (total: number, size: number, fill: number, head: Uint8Array = new Uint8Array(0)): { source: AsyncIterable<Uint8Array>; pulled: () => number } => {
  let pulled = 0;
  const block = new Uint8Array(size).fill(fill);
  return {
    pulled: () => pulled,
    source: {
      async *[Symbol.asyncIterator]() {
        let left = total;
        if (head.length > 0) {
          pulled += head.length;
          left -= head.length;
          yield head;
        }
        while (left > 0) {
          const piece = left >= size ? block : block.subarray(0, left);
          pulled += piece.length;
          left -= piece.length;
          yield piece;
        }
      },
    },
  };
};
