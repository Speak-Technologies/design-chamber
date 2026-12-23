// The import preview reads in two steps (PR 4 code review): `parseSourceFile` decodes and splits a file once per set of
// read options, and `typeSourceTable` types those rows with the column types the user picks, so a type change never
// parses a 17 MB JSON file again. The two steps give exactly what `readSourceFile` gives, refusals included, and
// typing never touches the bytes.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseSourceFile, readSourceFile, typeSourceTable } from '../../../src/shared/data/read/source.ts';
import type { ColumnHint, ReadFileOptions, ReadResult } from '../../../src/shared/data/read/types.ts';
import type { ColumnType, ReadOptions } from '../../../src/shared/data/types.ts';
import { DATA_COLUMNS_MAX, DATA_ROWS_MAX } from '../../../src/shared/limits.ts';
import { chunks, utf16, utf8 } from './read-helpers.ts';

type Case = { name: string; bytes: Uint8Array; options?: Partial<ReadFileOptions> & { jsonPath?: string } };

/** Both ways, with every set of hints: the two-step path deep-equals the one-step read. */
const same = async (c: Case, hintSets: readonly (readonly ColumnHint[] | undefined)[]): Promise<void> => {
  const base = { name: c.name, ...c.options };
  const parsed = await parseSourceFile(chunks(c.bytes, 7), base);
  for (const columns of hintSets) {
    const one: ReadResult = await readSourceFile(chunks(c.bytes, 7), { ...base, ...(columns === undefined ? {} : { columns }) });
    const two = typeSourceTable(parsed, columns);
    assert.deepEqual(two, one, `${c.name} ${JSON.stringify(c.options ?? {})} with ${JSON.stringify(columns)}`);
  }
};

const HINTS: readonly (readonly ColumnHint[] | undefined)[] = [
  undefined,
  [],
  [{ name: 'amount', type: 'text' }],
  [{ name: 'Amount', type: 'money', currency: 'EUR' }, { name: 'when', type: 'date' }],
  [{ name: 'when', type: 'datetime' }, { name: 'share', type: 'percent' }, { name: 'paid', type: 'yesno' }],
  [{ name: 'region', type: 'number' }, { name: 'nope', type: 'number' }],
];

const CSV = 'region,amount,when,share,paid\nEU,"1,200.50",2026-01-03,12%,yes\nUK,980,03/01/2026,0.4,no\nUS,,2026-01-05T10:00:00,5,maybe\n"Big ""quoted""\nregion",-12,n/a,,true\n';

describe('the two steps read what one read does', () => {
  test('CSV, TSV, semicolons, JSON shapes, encodings and read options', async () => {
    const cases: Case[] = [
      { name: 'sales.csv', bytes: utf8(CSV) },
      { name: 'sales.csv', bytes: utf8(CSV), options: { read: { header: false } } },
      { name: 'sales.csv', bytes: utf8(CSV), options: { read: { delimiter: ';', decimal: ',', dateOrder: 'dmy' } } },
      { name: 'sales.csv', bytes: utf8(CSV), options: { localeDateOrder: 'dmy' } },
      { name: 'sales.tsv', bytes: utf8(CSV.replace(/,/g, '\t')) },
      { name: 'sales.txt', bytes: utf8('region;amount\nEU;1.200,50\nUK;980,1\n') },
      { name: 'sales.csv', bytes: utf16(CSV) },
      { name: 'ragged.csv', bytes: utf8('a,b,c\n1,2\n1,2,3,4,5\n\n7,8,9') },
      { name: 'sales.json', bytes: utf8(JSON.stringify([{ region: 'EU', amount: 1200.5, when: '2026-01-03', paid: true }, { region: 'UK', amount: '980', when: null, extra: { x: 1 } }])) },
      { name: 'sales.json', bytes: utf8(JSON.stringify([['region', 'amount'], ['EU', 1], ['UK', '2', 'extra']])) },
      { name: 'sales.json', bytes: utf8(JSON.stringify({ meta: {}, data: { rows: [{ region: 'EU', amount: 3 }] } })), options: { jsonPath: 'data.rows' } },
      { name: 'sales.json', bytes: utf8(JSON.stringify({ a: [{ x: 1 }] })), options: { read: { decimal: ',', dateOrder: 'dmy' } } },
    ];
    for (const c of cases) await same(c, HINTS);
  });

  test('refusals, wherever they come: the bytes, the tokenizer, the shape and the caps', async () => {
    const cases: Case[] = [
      { name: 'sales.xlsx', bytes: utf8('x') },
      { name: 'sales.pdf', bytes: utf8('x') },
      { name: 'empty.csv', bytes: utf8('') },
      { name: 'quote.csv', bytes: utf8('a,b\n1,"open\n2,3\n') },
      { name: 'binary.csv', bytes: new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x00, 0x01, 0x02, 0x00, 0x00, 0x00]) },
      { name: 'wide.csv', bytes: utf8(`${Array.from({ length: DATA_COLUMNS_MAX + 1 }, (_, i) => `c${i}`).join(',')}\n1\n`) },
      { name: 'big.csv', bytes: utf8('a\n'), options: { declaredBytes: 60 * 1024 * 1024 } },
      { name: 'bad.json', bytes: utf8('{"a": [1, 2') },
      { name: 'flat.json', bytes: utf8('{"a": 1}') },
      { name: 'empty.json', bytes: utf8('[]') },
      { name: 'deep.json', bytes: utf8(`${'['.repeat(200)}${']'.repeat(200)}`) },
      { name: 'path.json', bytes: utf8('{"a": [{"x": 1}]}'), options: { jsonPath: 'b' } },
    ];
    for (const c of cases) await same(c, [undefined, [{ name: 'a', type: 'number' }]]);
  });

  test('a file past the row cap is refused for its rows, as one read refuses it, even with a bad end after the cap', async () => {
    // Past the cap, then an unclosed quote: one read stops at the cap and never sees the quote; so do the two steps.
    const text = `n\n${'1\n'.repeat(DATA_ROWS_MAX + 5)}"open`;
    const bytes = utf8(text);
    const one = await readSourceFile([bytes], { name: 'long.csv' });
    const parsed = await parseSourceFile([bytes], { name: 'long.csv' });
    const two = typeSourceTable(parsed, [{ name: 'n', type: 'text' }]);
    assert.equal(one.ok ? '' : one.refusal.code, 'too-many-rows');
    assert.deepEqual(two, one);
    // The parse stopped where the builder refuses: it holds no more than the cap's rows and the header.
    assert.ok(parsed.rows.length <= DATA_ROWS_MAX + 2, `${parsed.rows.length} rows held`);
    assert.equal(parsed.refusal, null, 'the bad end past the cap was never reached');
  });

  test('seeded random files, read options and hints', async () => {
    let seed = 41;
    const r = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
    const CELLS = ['EU', '1,200.50', '1.200,50', '12%', '0.4', '2026-01-03', '03/01/2026', '3.1.2026', '2026-01-05T10:00', 'yes', 'no', '', 'n/a', '€12', '"quoted, cell"', '"two\nlines"', '-0', '1e3', 'TRUE', '  spaced  '];
    const TYPES: readonly ColumnType[] = ['text', 'number', 'money', 'percent', 'date', 'datetime', 'yesno'];
    for (let round = 0; round < 60; round += 1) {
      const width = 1 + Math.floor(r() * 5);
      const names = Array.from({ length: width }, (_, i) => pick(['region', 'amount', 'when', 'Amount', 'x', `c${i}`]));
      const rows = Array.from({ length: Math.floor(r() * 12) }, () => Array.from({ length: r() < 0.1 ? width + 1 : width }, () => pick(CELLS)));
      const json = r() < 0.3;
      const bytes = json
        ? utf8(JSON.stringify(rows.map((row) => Object.fromEntries(row.map((cell, i) => [names[i] ?? `k${i}`, r() < 0.3 ? Number.parseFloat(cell) || null : cell])))))
        : utf8([names, ...rows].map((row) => row.join(pick([',', ';']))).join(pick(['\n', '\r\n'])));
      const read: ReadOptions = {};
      if (r() < 0.4) read.header = r() < 0.5;
      if (r() < 0.4) read.decimal = pick(['.', ',']);
      if (r() < 0.4) read.dateOrder = pick(['dmy', 'mdy']);
      if (!json && r() < 0.4) read.delimiter = pick([',', ';', '\t', '|']);
      const hints = Array.from({ length: Math.floor(r() * 3) }, () => ({ name: pick(names), type: pick(TYPES) }));
      await same({ name: json ? 'r.json' : 'r.csv', bytes, options: { read, localeDateOrder: pick(['dmy', 'mdy'] as const) } }, [undefined, hints]);
    }
  });
});

describe('typing never parses again', () => {
  test('the bytes are read once; a type change only re-types', async () => {
    const bytes = utf8(JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ region: `R${i}`, amount: String(i * 3), when: '2026-01-03' }))));
    let reads = 0;
    const source: Iterable<Uint8Array> = {
      *[Symbol.iterator]() {
        reads += 1;
        yield* chunks(bytes, 64);
      },
    };
    const parsed = await parseSourceFile(source, { name: 'big.json' });
    assert.equal(reads, 1);
    const asNumber = typeSourceTable(parsed, [{ name: 'amount', type: 'number' }]);
    const asText = typeSourceTable(parsed, [{ name: 'amount', type: 'text' }]);
    const again = typeSourceTable(parsed, [{ name: 'amount', type: 'number' }]);
    assert.equal(reads, 1, 'typing read the bytes again');
    assert.ok(asNumber.ok && asText.ok && again.ok);
    assert.equal(asNumber.table.columns.find((c) => c.name === 'amount')?.type, 'number');
    assert.equal(asText.table.columns.find((c) => c.name === 'amount')?.type, 'text');
    // Typing leaves the parsed rows as they were: the same hints give the same table again.
    assert.deepEqual(again, asNumber);
  });
});
