// Every reader cap, at the cap and one past it (phase-4-data-technical.md AD-D4 steps 1 and 7, §6, §17 row 5).
// Mutation that must turn it red: `>` to `>=` at any one cap (each cap is its own case).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkFileBytes, checkPageSourcesBytes } from '../../../src/shared/data/read/bytes.ts';
import {
  DATA_CELL_CHARS_MAX,
  DATA_COLUMNS_MAX,
  DATA_DATASET_CELLS_MAX,
  DATA_FILE_BYTES_MAX,
  DATA_JSON_FILE_BYTES_MAX,
  DATA_PAGE_SOURCES_BYTES_MAX,
  DATA_ROWS_MAX,
} from '../../../src/shared/limits.ts';
import { lazyBytes, readOk, readRefused, untouchable, utf8 } from './read-helpers.ts';

const MIB = 1024 * 1024;

test('a 50 MiB file is allowed; 50 MiB + 1 is refused before a byte is read, with the cap named', async () => {
  assert.equal(DATA_FILE_BYTES_MAX, 50 * MIB);
  assert.equal(checkFileBytes('sales.csv', DATA_FILE_BYTES_MAX, 'delimited'), null);
  const refused = await readRefused('sales.csv', [], { declaredBytes: DATA_FILE_BYTES_MAX + 1 });
  assert.equal(refused.message, 'sales.csv is 51 MB. The limit is 50 MB. Ask the agent to summarise it first.');
  // The same refusal never touches the source.
  const { readSourceFile } = await import('../../../src/shared/data/read/source.ts');
  const untouched = await readSourceFile(untouchable(), { name: 'sales.csv', declaredBytes: 80 * MIB });
  assert.equal(untouched.ok ? '' : untouched.refusal.message, 'sales.csv is 80 MB. The limit is 50 MB. Ask the agent to summarise it first.');
  const claimed = await readSourceFile(untouchable(), { name: 'huge.csv', declaredBytes: 1024 * MIB });
  assert.equal(claimed.ok, false, 'a 1 GB claim is refused without reading');
  const nonsense = await readSourceFile(untouchable(), { name: 'odd.csv', declaredBytes: Number.POSITIVE_INFINITY });
  assert.equal(nonsense.ok, false);
});

test('a source bigger than it said stops at the cap while it is read', async () => {
  const { source, pulled } = lazyBytes(DATA_FILE_BYTES_MAX + 1, 256 * 1024, 0x61, utf8('a\n'));
  const { readSourceFile } = await import('../../../src/shared/data/read/source.ts');
  const result = await readSourceFile(source, { name: 'grew.csv', declaredBytes: 10 });
  assert.equal(result.ok ? '' : result.refusal.message, 'grew.csv is more than 50 MB. The limit is 50 MB. Ask the agent to summarise it first.');
  assert.ok(pulled() <= DATA_FILE_BYTES_MAX + 256 * 1024, 'nothing past the chunk that crossed the cap was pulled');
});

test('with no size given, a stream of exactly 50 MiB is read and one byte more is refused', async () => {
  const { readSourceFile } = await import('../../../src/shared/data/read/source.ts');
  const at = await readSourceFile(lazyBytes(DATA_FILE_BYTES_MAX, 256 * 1024, 0x61, utf8('h\n')).source, { name: 'edge.csv' });
  assert.ok(at.ok, 'exactly the cap');
  const over = await readSourceFile(lazyBytes(DATA_FILE_BYTES_MAX + 1, 256 * 1024, 0x61, utf8('h\n')).source, { name: 'edge.csv' });
  assert.equal(over.ok ? '' : over.refusal.code, 'file-too-big');
});

test('a JSON file is capped at 20 MiB', async () => {
  assert.equal(DATA_JSON_FILE_BYTES_MAX, 20 * MIB);
  assert.equal(checkFileBytes('a.json', DATA_JSON_FILE_BYTES_MAX, 'json'), null);
  assert.notEqual(checkFileBytes('a.json', DATA_JSON_FILE_BYTES_MAX + 1, 'json'), null);
  assert.equal((await readRefused('a.json', [], { declaredBytes: DATA_JSON_FILE_BYTES_MAX + 1 })).code, 'file-too-big');
  // A CSV of the same size is fine.
  assert.equal(checkFileBytes('a.csv', DATA_JSON_FILE_BYTES_MAX + 1, 'delimited'), null);
});

test("a page's sources add up to at most 200 MiB", () => {
  assert.equal(checkPageSourcesBytes([DATA_PAGE_SOURCES_BYTES_MAX - 10, 10]), null);
  const over = checkPageSourcesBytes([DATA_PAGE_SOURCES_BYTES_MAX, 1]);
  assert.equal(over?.message, "This data page's files add up to 201 MB. The limit is 200 MB. Remove a source or ask the agent to summarise one.");
});

test('500,000 rows are read; 500,001 stop with the sentence', async () => {
  const at = await readOk('rows.csv', `n\n${'1\n'.repeat(DATA_ROWS_MAX)}`);
  assert.equal(at.rows, DATA_ROWS_MAX);
  const over = await readRefused('rows.csv', `n\n${'1\n'.repeat(DATA_ROWS_MAX + 1)}`);
  assert.equal(over.message, 'rows.csv has more than 500,000 rows. The limit is 500,000. Ask the agent to summarise it first.');
});

test('without a header row the first row counts against the row cap too', async () => {
  const at = await readOk('rows.csv', '1\n'.repeat(DATA_ROWS_MAX), { read: { header: false } });
  assert.equal(at.rows, DATA_ROWS_MAX);
  assert.equal((await readRefused('rows.csv', '1\n'.repeat(DATA_ROWS_MAX + 1), { read: { header: false } })).code, 'too-many-rows');
});

test('200 columns are read; 201 are refused at the header, before the row is built', async () => {
  const header = (count: number): string => Array.from({ length: count }, (_, n) => `c${n}`).join(',');
  const at = await readOk('wide.csv', `${header(DATA_COLUMNS_MAX)}\n${'1,'.repeat(DATA_COLUMNS_MAX - 1)}1\n`);
  assert.equal(at.columns.length, DATA_COLUMNS_MAX);
  const over = await readRefused('wide.csv', `${header(DATA_COLUMNS_MAX + 1)}\n1\n`);
  assert.equal(over.message, 'wide.csv has more than 200 columns. The limit is 200. Ask the agent to summarise it first.');
  // A million columns in one line: refused the same way, at the 201st.
  assert.equal((await readRefused('million.csv', ','.repeat(1_000_000))).code, 'too-many-columns');
  // JSON objects with 201 keys.
  const keys = `[{${Array.from({ length: DATA_COLUMNS_MAX + 1 }, (_, n) => `"k${n}":1`).join(',')}}]`;
  assert.equal((await readRefused('wide.json', keys)).code, 'too-many-columns');
});

test('5,000,000 cells are read; one more row past it stops with the sentence', async () => {
  const width = DATA_COLUMNS_MAX;
  const rows = DATA_DATASET_CELLS_MAX / width;
  const line = `${'1,'.repeat(width - 1)}1\n`;
  const header = `${Array.from({ length: width }, (_, n) => `c${n}`).join(',')}\n`;
  const at = await readOk('cells.csv', header + line.repeat(rows));
  assert.equal(at.rows * at.columns.length, DATA_DATASET_CELLS_MAX);
  const over = await readRefused('cells.csv', header + line.repeat(rows + 1));
  assert.equal(over.message, 'cells.csv has more than 5,000,000 values. The limit is 5,000,000. Ask the agent to summarise it first.');
});

test('a cell of exactly 10,000 characters is kept; 10,001 is a bad value', async () => {
  const table = await readOk('cells.csv', `a,b\n${'x'.repeat(DATA_CELL_CHARS_MAX)},${'y'.repeat(DATA_CELL_CHARS_MAX + 1)}\n`);
  const row = table.store.row(0);
  assert.equal((row[0] as string).length, DATA_CELL_CHARS_MAX);
  assert.equal(row[1], null);
  assert.deepEqual(table.columns.map((column) => column.bad), [0, 1]);
});

test('a 40 MB single cell streams through without being held, and reads as one bad value', async () => {
  const { source } = lazyBytes(40 * MIB, 256 * 1024, 0x7a, utf8('only\n'));
  const { readSourceFile } = await import('../../../src/shared/data/read/source.ts');
  const result = await readSourceFile(source, { name: 'cell.csv' });
  assert.ok(result.ok);
  assert.equal(result.table.rows, 1);
  assert.equal(result.table.store.row(0)[0], null);
  assert.equal(result.table.columns[0]?.bad, 1);
});
