// Where things are in JSON text that has already been parsed: the few steps a change that must keep every other byte
// needs (find-drawings.ts). Only for text `JSON.parse` accepted; nothing here checks the grammar again. Every walk is
// a loop over the text, so depth and size cost time in line with the length and never the call stack.
//
// Positions are UTF-16 offsets. An object's repeated key answers the last one, as `JSON.parse` keeps it.

const isWs = (code: number): boolean => code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;

/** The first character at or after `at` that is not white space. */
const skipWs = (text: string, at: number): number => {
  let n = at;
  while (n < text.length && isWs(text.charCodeAt(n))) n += 1;
  return n;
};

/** Just past the string that starts at `at`. */
const stringEnd = (text: string, at: number): number => {
  let n = at + 1;
  while (n < text.length && text.charCodeAt(n) !== QUOTE) n += text.charCodeAt(n) === BACKSLASH ? 2 : 1;
  return n + 1;
};

/** Just past the value that starts at `at`. */
export const valueEnd = (text: string, at: number): number => {
  const first = text[at];
  if (first === '"') return stringEnd(text, at);
  let n = at;
  if (first !== '{' && first !== '[') {
    while (n < text.length && !isWs(text.charCodeAt(n)) && !',]}'.includes(text[n] ?? '')) n += 1;
    return n;
  }
  let depth = 0;
  while (n < text.length) {
    const char = text[n];
    if (char === '"') {
      n = stringEnd(text, n);
      continue;
    }
    n += 1;
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return n;
};

/** Where the whole value starts (after a byte order mark and white space). */
export const rootStart = (text: string): number => skipWs(text, text.charCodeAt(0) === 0xfeff ? 1 : 0);

/** Where the value of `key` starts in the object at `at`; null when it has no such key or is no object. */
export const memberStart = (text: string, at: number, key: string): number | null => {
  if (text[at] !== '{') return null;
  let found: number | null = null;
  let n = skipWs(text, at + 1);
  while (n < text.length && text.charCodeAt(n) === QUOTE) {
    const end = stringEnd(text, n);
    const same = JSON.parse(text.slice(n, end)) === key;
    n = skipWs(text, skipWs(text, end) + 1); // past the colon
    if (same) found = n;
    n = skipWs(text, valueEnd(text, n));
    if (text[n] !== ',') break;
    n = skipWs(text, n + 1);
  }
  return found;
};

/** Where each entry of the list at `at` starts; empty for anything that is no list. */
export const entryStarts = (text: string, at: number): number[] => {
  const out: number[] = [];
  if (text[at] !== '[') return out;
  let n = skipWs(text, at + 1);
  while (n < text.length && text[n] !== ']') {
    out.push(n);
    n = skipWs(text, valueEnd(text, n));
    if (text[n] !== ',') break;
    n = skipWs(text, n + 1);
  }
  return out;
};

/**
 * Where each character of the string at `at` is written: entry `n` is the offset of the string's `n`th UTF-16 unit
 * (an escape is one unit), and the last entry the closing quote.
 */
export const unitStarts = (text: string, at: number): number[] => {
  const out: number[] = [];
  let n = at + 1;
  while (n < text.length && text.charCodeAt(n) !== QUOTE) {
    out.push(n);
    if (text.charCodeAt(n) !== BACKSLASH) n += 1;
    else n += text[n + 1] === 'u' ? 6 : 2;
  }
  out.push(n);
  return out;
};

/** `value` as it is written between a JSON string's quotes. */
export const stringBody = (value: string): string => JSON.stringify(value).slice(1, -1);
