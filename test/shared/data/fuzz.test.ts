// Property tests over a few thousand seeds (phase-4-data-technical.md AD-D4): what the readers must hold for any input,
// not only the ones someone thought of. Seeded, so a failure names its seed and replays.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CsvTokenizer } from '../../../src/shared/data/read/csv.ts';
import { JsonPrescan } from '../../../src/shared/data/read/json-prescan.ts';
import { readSourceFile } from '../../../src/shared/data/read/source.ts';
import type { Cell } from '../../../src/shared/data/read/table-builder.ts';
import type { Delimiter } from '../../../src/shared/data/read/types.ts';
import { rowsOf, seeded, utf8 } from './read-helpers.ts';

const PIECES = ['a', 'b', 'Z', '1', '0', '.', ',', ';', '\t', '|', '"', '""', ' ', '\r', '\n', '\r\n', 'é', '\u{1F600}', '=', '-', '%', '$'];
const DELIMITERS: Delimiter[] = [',', ';', '\t', '|'];

const pick = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;

const randomField = (random: () => number): string => {
  const length = Math.floor(random() * 6);
  let out = '';
  for (let n = 0; n < length; n += 1) out += pick(random, PIECES);
  return out;
};

/** RFC 4180 writing: a field is quoted when it holds the delimiter, a quote or a line break, or starts a blank record. */
const writeCsv = (rows: string[][], delimiter: Delimiter): string =>
  rows
    .map((row) =>
      row
        .map((field) => (field.includes(delimiter) || /["\r\n]/.test(field) || (row.length === 1 && field === '') ? `"${field.replace(/"/g, '""')}"` : field))
        .join(delimiter),
    )
    .join('\r\n');

const tokenize = (text: string, delimiter: Delimiter, random: () => number): Cell[][] => {
  const rows: Cell[][] = [];
  const tokenizer = new CsvTokenizer(delimiter, (fields) => {
    rows.push(fields);
    return null;
  });
  let at = 0;
  while (at < text.length) {
    const size = 1 + Math.floor(random() * 9);
    assert.equal(tokenizer.push(text.slice(at, at + size)), null);
    at += size;
  }
  assert.equal(tokenizer.end(), null);
  return rows;
};

test('3,000 seeds: any table written as RFC 4180 reads back exactly, however the text is cut', () => {
  for (let seed = 1; seed <= 3000; seed += 1) {
    const random = seeded(seed);
    const delimiter = pick(random, DELIMITERS);
    const width = 1 + Math.floor(random() * 5);
    const height = 1 + Math.floor(random() * 6);
    const rows = Array.from({ length: height }, () => Array.from({ length: width }, () => randomField(random)));
    const text = writeCsv(rows, delimiter) + (random() < 0.5 ? '\r\n' : '');
    assert.deepEqual(tokenize(text, delimiter, random), rows, `seed ${seed}`);
  }
});

test('1,000 seeds: a file read whole and read in random byte chunks gives the same table', async () => {
  for (let seed = 1; seed <= 1000; seed += 1) {
    const random = seeded(seed * 7919);
    const delimiter = pick(random, DELIMITERS);
    const width = 1 + Math.floor(random() * 4);
    const header = Array.from({ length: width }, (_, n) => `col${n}${random() < 0.2 ? 'é' : ''}`);
    const body = Array.from({ length: 1 + Math.floor(random() * 8) }, () => Array.from({ length: width }, () => (random() < 0.5 ? String(Math.floor(random() * 1000)) : randomField(random))));
    const bytes = utf8((random() < 0.3 ? '\ufeff' : '') + writeCsv([header, ...body], delimiter));
    const whole = await readSourceFile([bytes], { name: 'f.csv' });
    const parts: Uint8Array[] = [];
    for (let at = 0; at < bytes.length; ) {
      const size = 1 + Math.floor(random() * 5);
      parts.push(bytes.subarray(at, at + size));
      at += size;
    }
    const cut = await readSourceFile(parts, { name: 'f.csv' });
    assert.equal(cut.ok, whole.ok, `seed ${seed}`);
    if (whole.ok && cut.ok) {
      assert.deepEqual(rowsOf(cut.table), rowsOf(whole.table), `seed ${seed}`);
      assert.deepEqual(cut.table.columns, whole.table.columns, `seed ${seed}`);
    }
  }
});

const GARBAGE = [0x22, 0x2c, 0x3b, 0x09, 0x0a, 0x0d, 0x7b, 0x7d, 0x5b, 0x5d, 0x3a, 0x61, 0x31, 0x2d, 0x2e, 0x5c, 0x00, 0xff, 0xfe, 0xef, 0xbb, 0xbf, 0xc3, 0xa9, 0xd8, 0x80, 0x25, 0x24];

test('2,000 seeds: random bytes never throw, always end, and answer the same twice', async () => {
  for (let seed = 1; seed <= 2000; seed += 1) {
    const random = seeded(seed * 104729);
    const bytes = new Uint8Array(Math.floor(random() * 300)).map(() => pick(random, GARBAGE));
    for (const name of ['g.csv', 'g.json', 'g.tsv']) {
      const first = await readSourceFile([bytes], { name });
      const second = await readSourceFile([bytes.slice()], { name });
      if (!first.ok) assert.ok(first.refusal.message.length > 0, `seed ${seed} ${name}`);
      assert.deepEqual(
        second.ok ? [rowsOf(second.table), second.table.columns] : second.refusal,
        first.ok ? [rowsOf(first.table), first.table.columns] : first.refusal,
        `seed ${seed} ${name}`,
      );
    }
  }
});

/** A random JSON value at most `depth` deep, with strings that hold brackets, quotes and escapes. */
const randomJson = (random: () => number, depth: number): unknown => {
  const roll = random();
  if (depth <= 1 || roll < 0.35) {
    const scalars = [0, -1.5e-3, 42, true, false, null, '', '[{', '"]}', '\\', 'a\u2028b', '\u{1F600}'];
    return pick(random, scalars);
  }
  const size = Math.floor(random() * 4);
  if (roll < 0.7) return Array.from({ length: size }, () => randomJson(random, depth - 1));
  const out: Record<string, unknown> = {};
  for (let n = 0; n < size; n += 1) Object.defineProperty(out, `${pick(random, ['k', '[', '"', '__proto__'])}${n}`, { value: randomJson(random, depth - 1), enumerable: true });
  return out;
};

const measure = (value: unknown, depth = 1): { values: number; depth: number } => {
  if (Array.isArray(value)) return value.reduce((sum: { values: number; depth: number }, one) => {
    const inner = measure(one, depth + 1);
    return { values: sum.values + inner.values, depth: Math.max(sum.depth, inner.depth) };
  }, { values: 1, depth });
  if (typeof value === 'object' && value !== null) return measure(Object.values(value), depth);
  return { values: 1, depth: depth - 1 };
};

test('1,000 seeds: the prescan counts exactly what JSON.parse builds, cut anywhere', () => {
  for (let seed = 1; seed <= 1000; seed += 1) {
    const random = seeded(seed * 31337);
    const value = randomJson(random, 7);
    const text = JSON.stringify(value, null, random() < 0.5 ? 0 : 2);
    const want = measure(JSON.parse(text));
    const scan = new JsonPrescan();
    for (let at = 0; at < text.length; ) {
      const size = 1 + Math.floor(random() * 6);
      scan.push(text.slice(at, at + size));
      at += size;
    }
    assert.equal(scan.fault, null, `seed ${seed}`);
    assert.equal(scan.values, want.values, `seed ${seed}: values`);
    assert.equal(scan.maxDepth, want.depth, `seed ${seed}: depth`);
  }
});
