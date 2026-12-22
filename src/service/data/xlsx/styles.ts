// `xl/styles.xml` (AD-D5): a workbook stores a date as a plain number, and only the cell's number format says so.

import type { XmlHandler } from './xml.ts';

export type NumberKind = 'number' | 'date' | 'time';

/** Built-in format ids: 14 to 17 and 22 show a date; 18 to 21 and 45 to 47 show a time of day or a duration. */
const BUILTIN_DATE: ReadonlySet<number> = new Set([14, 15, 16, 17, 22]);
const BUILTIN_TIME: ReadonlySet<number> = new Set([18, 19, 20, 21, 45, 46, 47]);
/** A format code longer than this is not a date format anyone wrote. */
const FORMAT_CHARS_MAX = 256;
const FORMATS_MAX = 100_000;

/** A custom format code: the letters left once quoted text, escapes and `[colour]` groups are gone. */
export const formatKind = (code: string): NumberKind => {
  if (code.length > FORMAT_CHARS_MAX) return 'number';
  // `[h]:mm` is a duration, which stays a number.
  if (/\[(h+|m+|s+)\]/i.test(code)) return 'number';
  const bare = code.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, '').split(';')[0] ?? '';
  if (/general/i.test(bare)) return 'number';
  if (/[dy]/i.test(bare)) return 'date';
  if (/[hs]/i.test(bare)) return 'time';
  return /m/i.test(bare) ? 'date' : 'number';
};

/** Collects the kind of every cell style, in order (a cell's `s` is an index into `cellXfs`). */
export const stylesHandler = (): { handler: XmlHandler; kinds: () => NumberKind[] } => {
  const custom = new Map<number, NumberKind>();
  const styles: number[] = [];
  let inCellXfs = false;
  return {
    handler: {
      open(name, attrs) {
        if (name === 'numFmt' && custom.size < FORMATS_MAX) custom.set(Number(attrs.get('numFmtId')), formatKind(attrs.get('formatCode') ?? ''));
        else if (name === 'cellXfs') inCellXfs = true;
        else if (name === 'xf' && inCellXfs && styles.length < FORMATS_MAX) styles.push(Number(attrs.get('numFmtId') ?? 0));
      },
      close(name) {
        if (name === 'cellXfs') inCellXfs = false;
      },
      text() {},
    },
    kinds: () => styles.map((id) => custom.get(id) ?? (BUILTIN_DATE.has(id) ? 'date' : BUILTIN_TIME.has(id) ? 'time' : 'number')),
  };
};
