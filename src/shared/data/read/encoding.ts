// Which encoding a data file is in, and a streaming decoder for it (phase-4-data-technical.md AD-D4 step 2).
//
// A BOM decides first: EF BB BF is UTF-8, FF FE UTF-16LE, FE FF UTF-16BE. Without one the first 64 KiB must be valid
// UTF-8, else the file is read as Windows 1252 and says so. A NUL anywhere in the text refuses the file: a CSV never
// holds one, a binary file or BOM-less UTF-16 always does.
//
// UTF-16 and Windows 1252 are decoded here rather than by `TextDecoder`, so the guest and the service give the same
// characters whatever their ICU build is. A lone surrogate becomes U+FFFD, as `TextDecoder` does for UTF-8.

import type { Encoding } from './types.ts';

/** How much of the file's start the UTF-8 test reads. */
export const ENCODING_SNIFF_BYTES = 64 * 1024;

export const WINDOWS_1252_NOTE = 'Read as Western (Windows 1252)';

export type DetectedEncoding = { encoding: Encoding; bomBytes: number; note: string | null };

const startsWith = (bytes: Uint8Array, ...lead: number[]): boolean => lead.every((byte, n) => bytes[n] === byte);

/** The BOM's encoding and length, or null when the bytes start with none. */
export const bomOf = (head: Uint8Array): { encoding: Encoding; bomBytes: number } | null => {
  if (startsWith(head, 0xef, 0xbb, 0xbf)) return { encoding: 'utf-8', bomBytes: 3 };
  if (startsWith(head, 0xff, 0xfe)) return { encoding: 'utf-16le', bomBytes: 2 };
  if (startsWith(head, 0xfe, 0xff)) return { encoding: 'utf-16be', bomBytes: 2 };
  return null;
};

/** True when `bytes` is UTF-8 (a sequence cut at the end counts as fine unless the file ends there). */
const isUtf8 = (bytes: Uint8Array, complete: boolean): boolean => {
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: !complete });
    return true;
  } catch {
    return false;
  }
};

/**
 * The encoding of a file from its first bytes. `head` is at least `ENCODING_SNIFF_BYTES` long unless the file is
 * shorter (`complete`). `forced` is the user's or the agent's choice; a BOM that agrees with it is still skipped.
 */
export const detectEncoding = (head: Uint8Array, complete: boolean, forced?: Encoding): DetectedEncoding => {
  const bom = bomOf(head);
  if (forced !== undefined) {
    const bomBytes = bom !== null && bom.encoding === forced ? bom.bomBytes : 0;
    return { encoding: forced, bomBytes, note: forced === 'windows-1252' ? WINDOWS_1252_NOTE : null };
  }
  if (bom !== null) return { ...bom, note: null };
  const sniff = head.subarray(0, ENCODING_SNIFF_BYTES);
  if (isUtf8(sniff, complete && head.length <= ENCODING_SNIFF_BYTES)) return { encoding: 'utf-8', bomBytes: 0, note: null };
  return { encoding: 'windows-1252', bomBytes: 0, note: WINDOWS_1252_NOTE };
};

/** Windows 1252's bytes 0x80 to 0x9F (the WHATWG table: five unassigned bytes map to the C1 control of that number). */
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];

const SLICE = 8192;

/** UTF-16 code units to a string, a slice at a time (no spread of a huge array). */
const unitsToString = (units: Uint16Array, length: number): string => {
  let out = '';
  for (let at = 0; at < length; at += SLICE) out += String.fromCharCode(...units.subarray(at, Math.min(length, at + SLICE)));
  return out;
};

/** A decoder fed chunk by chunk. `last` flushes what a cut sequence left over. */
export type StreamDecoder = { decode: (chunk: Uint8Array, last: boolean) => string };

const utf8Decoder = (): StreamDecoder => {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  return { decode: (chunk, last) => decoder.decode(chunk, { stream: !last }) };
};

const cp1252Decoder = (): StreamDecoder => ({
  decode: (chunk) => {
    const units = new Uint16Array(chunk.length);
    for (let n = 0; n < chunk.length; n += 1) {
      const byte = chunk[n] ?? 0;
      units[n] = byte >= 0x80 && byte <= 0x9f ? (CP1252_HIGH[byte - 0x80] ?? byte) : byte;
    }
    return unitsToString(units, units.length);
  },
});

const utf16Decoder = (bigEndian: boolean): StreamDecoder => {
  let carry: number | null = null;
  let pendingHigh: number | null = null;
  return {
    decode: (chunk, last) => {
      // Each input unit gives at most one unit plus the U+FFFD of a dangling high surrogate before it; the end adds two.
      const units = new Uint16Array(chunk.length + 8);
      let count = 0;
      const emit = (unit: number): void => {
        if (pendingHigh !== null) {
          if (unit >= 0xdc00 && unit <= 0xdfff) {
            units[count++] = pendingHigh;
            units[count++] = unit;
            pendingHigh = null;
            return;
          }
          units[count++] = 0xfffd;
          pendingHigh = null;
        }
        if (unit >= 0xd800 && unit <= 0xdbff) pendingHigh = unit;
        else if (unit >= 0xdc00 && unit <= 0xdfff) units[count++] = 0xfffd;
        else units[count++] = unit;
      };
      let n = 0;
      if (carry !== null && chunk.length > 0) {
        const second = chunk[0] ?? 0;
        emit(bigEndian ? (carry << 8) | second : carry | (second << 8));
        carry = null;
        n = 1;
      }
      for (; n + 1 < chunk.length; n += 2) {
        const a = chunk[n] ?? 0;
        const b = chunk[n + 1] ?? 0;
        emit(bigEndian ? (a << 8) | b : a | (b << 8));
      }
      if (n < chunk.length) carry = chunk[n] ?? 0;
      if (last) {
        if (pendingHigh !== null) {
          units[count++] = 0xfffd;
          pendingHigh = null;
        }
        if (carry !== null) {
          units[count++] = 0xfffd;
          carry = null;
        }
      }
      return unitsToString(units, count);
    },
  };
};

export const createDecoder = (encoding: Encoding): StreamDecoder => {
  if (encoding === 'utf-8') return utf8Decoder();
  if (encoding === 'windows-1252') return cp1252Decoder();
  return utf16Decoder(encoding === 'utf-16be');
};

/** Encodings as the Sources panel and the preview name them. */
export const ENCODING_LABEL: Readonly<Record<Encoding, string>> = Object.freeze({
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16 (little endian)',
  'utf-16be': 'UTF-16 (big endian)',
  'windows-1252': 'Western (Windows 1252)',
});
