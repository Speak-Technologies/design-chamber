// A data file as a stream of text (phase-4-data-technical.md AD-D4 steps 1 and 2): the size cap before the first
// byte, the running byte count against the same cap, the encoding from the first 64 KiB, and the NUL refusal. The
// CSV and JSON readers pull text from here a piece at a time, so a 50 MB file is never held as bytes and text at once.

import { NOT_TEXT, refuseFileBytes, refuseFileBytesWhileReading } from './bytes.ts';
import { createDecoder, detectEncoding, ENCODING_SNIFF_BYTES, type StreamDecoder } from './encoding.ts';
import type { ByteSource, Encoding, ReadRefusal } from './types.ts';

const toAsync = (source: ByteSource): AsyncIterator<Uint8Array> => {
  if (Symbol.asyncIterator in source) return source[Symbol.asyncIterator]();
  const sync = source[Symbol.iterator]();
  return { next: async () => sync.next() };
};

export type OpenTextOptions = {
  name: string;
  maxBytes: number;
  declaredBytes?: number;
  encoding?: Encoding;
  yieldBetweenChunks?: () => Promise<void>;
};

export class TextStream {
  readonly encoding: Encoding;
  readonly note: string | null;
  private readonly iterator: AsyncIterator<Uint8Array>;
  private readonly decoder: StreamDecoder;
  private readonly options: OpenTextOptions;
  private first: Uint8Array | null;
  private done: boolean;
  private total: number;
  private ended = false;
  refusal: ReadRefusal | null = null;

  private constructor(args: { iterator: AsyncIterator<Uint8Array>; head: Uint8Array; done: boolean; total: number; options: OpenTextOptions }) {
    this.iterator = args.iterator;
    this.options = args.options;
    this.done = args.done;
    this.total = args.total;
    const detected = detectEncoding(args.head, args.done, args.options.encoding);
    this.encoding = detected.encoding;
    this.note = detected.note;
    this.decoder = createDecoder(detected.encoding);
    this.first = args.head.subarray(detected.bomBytes);
  }

  /** Bytes read so far. */
  get bytes(): number {
    return this.total;
  }

  /**
   * Opens `source`: refuses a declared size over the cap before reading anything, then reads up to 64 KiB (or the
   * whole file when it is shorter) to choose the encoding.
   */
  static async open(source: ByteSource, options: OpenTextOptions): Promise<{ ok: true; stream: TextStream } | { ok: false; refusal: ReadRefusal }> {
    const declared = options.declaredBytes;
    if (declared !== undefined && (!Number.isFinite(declared) || declared > options.maxBytes)) {
      return { ok: false, refusal: refuseFileBytes(options.name, Number.isFinite(declared) ? declared : Number.MAX_SAFE_INTEGER, options.maxBytes) };
    }
    const iterator = toAsync(source);
    const parts: Uint8Array[] = [];
    let total = 0;
    let done = false;
    while (total < ENCODING_SNIFF_BYTES) {
      const step = await iterator.next();
      if (step.done === true) {
        done = true;
        break;
      }
      const chunk = step.value;
      if (chunk.length === 0) continue;
      total += chunk.length;
      if (total > options.maxBytes) {
        await iterator.return?.();
        return { ok: false, refusal: refuseFileBytesWhileReading(options.name, options.maxBytes) };
      }
      parts.push(chunk);
    }
    const head = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      head.set(part, at);
      at += part.length;
    }
    return { ok: true, stream: new TextStream({ iterator, head, done, total, options }) };
  }

  private decode(bytes: Uint8Array, last: boolean): string | null {
    const text = this.decoder.decode(bytes, last);
    if (text.includes('\u0000')) {
      this.refusal = NOT_TEXT;
      return null;
    }
    return text;
  }

  /** The next piece of text, or null at the end of the file or on a refusal (then `refusal` says why). */
  async next(): Promise<string | null> {
    if (this.refusal !== null || this.ended) return null;
    if (this.first !== null) {
      const head = this.first;
      this.first = null;
      return this.decode(head, this.done);
    }
    if (this.done) {
      this.ended = true;
      return null;
    }
    if (this.options.yieldBetweenChunks !== undefined) await this.options.yieldBetweenChunks();
    for (;;) {
      const step = await this.iterator.next();
      if (step.done === true) {
        this.done = true;
        this.ended = true;
        const tail = this.decode(new Uint8Array(0), true);
        return tail === null || tail === '' ? null : tail;
      }
      const chunk = step.value;
      if (chunk.length === 0) continue;
      this.total += chunk.length;
      if (this.total > this.options.maxBytes) {
        this.refusal = refuseFileBytesWhileReading(this.options.name, this.options.maxBytes);
        await this.iterator.return?.();
        return null;
      }
      return this.decode(chunk, false);
    }
  }

  /** Stops reading early (a refusal further up): lets the source close its file. */
  async close(): Promise<void> {
    this.ended = true;
    await this.iterator.return?.();
  }
}
