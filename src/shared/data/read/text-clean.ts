// Cleaning the text a data file brings in (phase-4-data-technical.md AD-D4 step 5, §11). Column names reach the chat,
// the check and `design_read`, so they lose every control, bidi and invisible character (`stripInvisible`); cells keep
// their tabs and line breaks (a quoted cell may hold several lines) and lose the rest of that set. A lone surrogate
// (a JSON `\ud800`, a cut UTF-16 pair) becomes U+FFFD everywhere. Pure.

import { INVISIBLE_PATTERN, stripInvisible } from '../../display-text.ts';
import { DATA_LABEL_MAX } from '../../limits.ts';

const SURROGATE = /[\ud800-\udfff]/;

/** `text` with every lone surrogate replaced by U+FFFD (pairs kept). */
export const wellFormed = (text: string): string => {
  if (!SURROGATE.test(text)) return text;
  let out = '';
  for (let n = 0; n < text.length; n += 1) {
    const code = text.charCodeAt(n);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = n + 1 < text.length ? text.charCodeAt(n + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[n] ?? '';
        out += text[n + 1] ?? '';
        n += 1;
      } else out += '\ufffd';
    } else if (code >= 0xdc00 && code <= 0xdfff) out += '\ufffd';
    else out += text[n] ?? '';
  }
  return out;
};

/** A cell's text, safe to show and to hand an agent: line breaks as `\n`, tabs kept, nothing invisible. */
export const cleanCell = (text: string): string => {
  const whole = wellFormed(text);
  if (!INVISIBLE_PATTERN.test(whole)) return whole;
  return whole
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.split('\t').map(stripInvisible).join('\t'))
    .join('\n');
};

/** `text` cut to `max` code points, never half a surrogate pair. */
export const cutPoints = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join('');
};

/** A column name: one line, nothing invisible, trimmed, at most `DATA_LABEL_MAX` characters; empty becomes `Column N`. */
export const cleanName = (raw: string, index: number): string => {
  const flat = stripInvisible(wellFormed(raw).normalize('NFC').replace(/[\s\u0085]+/gu, ' ')).trim();
  const cut = cutPoints(flat, DATA_LABEL_MAX).trim();
  return cut === '' ? `Column ${index + 1}` : cut;
};

/** How names compare for a clash: NFC and case folded, so `Region` and `region` can't both be a column. */
const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

/**
 * Names made unique in order: a taken name becomes `name (2)`, then `(3)`, its base shortened so the result stays within
 * `DATA_LABEL_MAX`. Returns the names and the ones that were renamed, as renamed.
 */
export const uniqueNames = (names: readonly string[]): { names: string[]; renamed: string[] } => {
  const taken = new Set<string>();
  for (const name of names) taken.add(nameKey(name));
  const used = new Set<string>();
  const out: string[] = [];
  const renamed: string[] = [];
  for (const name of names) {
    let chosen = name;
    if (used.has(nameKey(name))) {
      for (let n = 2; ; n += 1) {
        const tail = ` (${n})`;
        const candidate = `${cutPoints(name, DATA_LABEL_MAX - tail.length).trimEnd()}${tail}`;
        const key = nameKey(candidate);
        if (!used.has(key) && !taken.has(key)) {
          chosen = candidate;
          break;
        }
      }
      renamed.push(chosen);
    }
    used.add(nameKey(chosen));
    out.push(chosen);
  }
  return { names: out, renamed };
};
