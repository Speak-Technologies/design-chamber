// The JSON prescan (phase-4-data-technical.md AD-D4 step 8): one string-aware pass over the text before `JSON.parse`
// runs, refusing what would be too deep or too many values to build. It is not a validator: `JSON.parse` still decides
// whether the text is JSON. For valid JSON the counts are exact; on invalid JSON the two agree up to the first fault,
// where `JSON.parse` throws, so nothing deeper than the cap is ever built.
//
// A value is every object, array, string (not a key), number, `true`, `false` and `null`. Keys are counted per object
// against `JSON_OBJECT_KEYS_MAX`.

import { DATA_JSON_DEPTH_MAX, DATA_JSON_VALUES_MAX } from '../../limits.ts';

/** Keys in one object (a row of a table has at most 200; this only stops a million-key object before it is built). */
export const JSON_OBJECT_KEYS_MAX = 10_000;

export type JsonPrescanCaps = { depth: number; values: number; keys: number };

export const JSON_TABLE_CAPS: JsonPrescanCaps = Object.freeze({ depth: DATA_JSON_DEPTH_MAX, values: DATA_JSON_VALUES_MAX, keys: JSON_OBJECT_KEYS_MAX });

export type JsonPrescanFault = 'depth' | 'values' | 'keys';

const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;

const isScalarStart = (c: number): boolean => c === 0x2d || (c >= 0x30 && c <= 0x39) || c === 0x74 || c === 0x66 || c === 0x6e;
const isSpace = (c: number): boolean => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/** The streaming pass: `push` text, then `end`. The first fault stops it and stays. */
export class JsonPrescan {
  private readonly caps: JsonPrescanCaps;
  private inString = false;
  private escape = false;
  private inScalar = false;
  /** Per open container: is it an object, does it expect a key next, keys so far. */
  private readonly stack: { object: boolean; expectKey: boolean; keys: number }[] = [];
  values = 0;
  maxDepth = 0;
  fault: JsonPrescanFault | null = null;

  constructor(caps: JsonPrescanCaps = JSON_TABLE_CAPS) {
    this.caps = caps;
  }

  private countValue(): boolean {
    this.values += 1;
    if (this.values > this.caps.values) {
      this.fault = 'values';
      return false;
    }
    return true;
  }

  push(text: string): JsonPrescanFault | null {
    for (let n = 0; n < text.length && this.fault === null; n += 1) {
      const c = text.charCodeAt(n);
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (c === BACKSLASH) this.escape = true;
        else if (c === QUOTE) this.inString = false;
        continue;
      }
      if (this.inScalar) {
        if (c === COMMA || c === CLOSE_ARRAY || c === CLOSE_OBJECT || c === COLON || isSpace(c) || c === QUOTE || c === OPEN_ARRAY || c === OPEN_OBJECT) this.inScalar = false;
        else continue;
      }
      const top = this.stack[this.stack.length - 1];
      if (c === QUOTE) {
        this.inString = true;
        if (top !== undefined && top.object && top.expectKey) {
          top.keys += 1;
          top.expectKey = false;
          if (top.keys > this.caps.keys) this.fault = 'keys';
        } else this.countValue();
      } else if (c === OPEN_OBJECT || c === OPEN_ARRAY) {
        if (!this.countValue()) break;
        const depth = this.stack.length + 1;
        if (depth > this.caps.depth) {
          this.fault = 'depth';
          break;
        }
        if (depth > this.maxDepth) this.maxDepth = depth;
        this.stack.push({ object: c === OPEN_OBJECT, expectKey: c === OPEN_OBJECT, keys: 0 });
      } else if (c === CLOSE_OBJECT || c === CLOSE_ARRAY) {
        this.stack.pop();
      } else if (c === COMMA) {
        if (top !== undefined && top.object) top.expectKey = true;
      } else if (isScalarStart(c)) {
        this.inScalar = true;
        this.countValue();
      }
    }
    return this.fault;
  }

  end(): JsonPrescanFault | null {
    return this.fault;
  }
}

/**
 * `jsonShapeWithin`: does `text` stay within the caps? Null when it does, else which cap it passed. One pass, nothing
 * built.
 */
export const jsonShapeWithin = (text: string, caps: JsonPrescanCaps = JSON_TABLE_CAPS): JsonPrescanFault | null => {
  const scan = new JsonPrescan(caps);
  scan.push(text);
  return scan.end();
};
