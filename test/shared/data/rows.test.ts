// The rows envelope (`design-chamber/rows@1`) and saved rows (`design-chamber/saved@1`), phase-4-data-technical.md
// AD-D3: a strict envelope, soft cells, tolerant saved rows, and records with no prototype.
// Mutations that must turn it red: accept an envelope with both rows and rowsFile; read a saved value through `in`.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { envelopeTable, parseRowsEnvelope, parseSaved } from '../../../src/shared/data/rows.ts';
import { DATA_CELL_CHARS_MAX, DATA_SAVED_BYTES_MAX, DATA_SAVED_ROWS_MAX } from '../../../src/shared/limits.ts';

const envelope = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: 'design-chamber/rows@1',
  dataset: 'sales',
  run: 'r_ABCDEFGHijklmnop',
  queryHash: 'a'.repeat(64),
  ranAt: '2026-12-20T09:14:00.000Z',
  startedBy: 'refresh',
  columns: [{ name: 'region', type: 'text' }, { name: 'revenue', type: 'money' }],
  rows: [['North', 10], ['South', 20.5]],
  ...extra,
});

const parse = (value: unknown) => parseRowsEnvelope(JSON.stringify(value));

test('a valid envelope parses, rows as arrays, unknown keys kept', () => {
  const result = parse(envelope({ later: 1 }));
  assert.ok(result.ok);
  assert.deepEqual(result.envelope.rows, [['North', 10], ['South', 20.5]]);
  assert.equal((result.envelope as unknown as Record<string, unknown>).later, 1);
  assert.equal(result.readOnly, false);
});

test('object rows are read by column name, own keys only', () => {
  const result = parse(envelope({ rows: [{ region: 'North', revenue: 1 }, { revenue: 2 }, { region: 'x', constructor: 3 }] }));
  assert.ok(result.ok);
  assert.deepEqual(result.envelope.rows, [['North', 1], [null, 2], ['x', null]]);
});

test('a bad cell is blank and counted; a ragged array row is padded and counted', () => {
  const long = 'z'.repeat(DATA_CELL_CHARS_MAX + 1);
  const result = parse(envelope({ rows: [['a', { nested: 1 }], [long, 1], ['short']] }));
  assert.ok(result.ok);
  assert.deepEqual(result.envelope.rows, [['a', null], [null, 1], ['short', null]]);
  assert.equal(result.badCells, 2);
  assert.equal(result.raggedRows, 1);
});

test('the envelope structure is strict: each fault refuses the file with its sentence', () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ schema: 'design-chamber/data@1' }, /needs "schema"/],
    [{ dataset: 'Sales!' }, /id of its dataset/],
    [{ run: 'r_short' }, /"run"/],
    [{ queryHash: 'A'.repeat(64) }, /"queryHash"/],
    [{ ranAt: 'yesterday' }, /"ranAt"/],
    [{ startedBy: 'timer' }, /"startedBy"/],
    [{ verified: 'v'.repeat(201) }, /"verified"/],
    [{ columns: [] }, /"columns"/],
    [{ columns: [{ name: 'a', type: 'colour' }] }, /"type"/],
    [{ rowsFile: 'more.csv' }, /either "rows" or "rowsFile"/],
    [{ rows: undefined }, /either "rows" or "rowsFile"/],
    [{ rows: undefined, rowsFile: '../x.csv' }, /"rowsFile"/],
    [{ rows: undefined, rowsFile: 'x.json' }, /"rowsFile"/],
    [{ rows: [1, 2] }, /list or an object/],
    [{ params: { 'Bad Name': 1 } }, /"params"/],
    [{ query: { tool: '', text: 'x' } }, /"query"/],
  ];
  for (const [change, reason] of cases) {
    const result = parse(envelope(change));
    assert.equal(result.ok, false, JSON.stringify(change));
    if (!result.ok) assert.match(result.reason, reason, JSON.stringify(change));
  }
  assert.equal(parseRowsEnvelope('{"schema":').ok, false);
  assert.equal(parseRowsEnvelope(`${'['.repeat(50)}${']'.repeat(50)}`).ok, false);
});

test('a rows file named instead of inline rows is accepted when its name is plain', () => {
  const result = parse(envelope({ rows: undefined, rowsFile: 'sales-2024.csv', run: null }));
  assert.ok(result.ok);
  assert.equal(result.envelope.rowsFile, 'sales-2024.csv');
  assert.equal(result.envelope.rows, undefined);
});

test('column names are cleaned and made unique; parameters come back with no prototype', () => {
  const result = parse(envelope({ columns: [{ name: 'Re\u202egion' }, { name: 'region' }], params: { from: '2024-01-01', n: 3 } }));
  assert.ok(result.ok);
  assert.deepEqual(result.envelope.columns, [{ name: 'Region' }, { name: 'region (2)' }]);
  assert.equal(Object.getPrototypeOf(result.envelope.params), null);
  assert.equal((result.envelope.params as Record<string, unknown>).toString, undefined);
});

test("an envelope becomes a typed table; the dataset's types win", () => {
  const result = parse(envelope({ rows: [['North', '€10'], ['South', 'N/A']] }));
  assert.ok(result.ok);
  const table = envelopeTable(result.envelope, [{ name: 'revenue', type: 'money', currency: 'EUR' }]);
  assert.ok(table.ok);
  assert.deepEqual([table.table.store.row(0), table.table.store.row(1)], [['North', 10], ['South', null]]);
  assert.equal(table.table.columns[1]?.bad, 1);
});

test('a newer rows@2 is read and marked read-only', () => {
  const result = parse(envelope({ schema: 'design-chamber/rows@2' }));
  assert.ok(result.ok);
  assert.equal(result.readOnly, true);
  assert.equal(result.envelope.schema, 'design-chamber/rows@2');
});

const saved = (rows: unknown[]): string => JSON.stringify({ schema: 'design-chamber/saved@1', dataset: 'targets', rows });

test('saved rows: valid rows kept with values that have no prototype; bad rows left out with a warning', () => {
  const result = parseSaved(saved([
    { id: 's_ABCDEFGHIJ', values: { region: 'North', target: 100, done: true, note: null, constructor: 'kept as a key' }, updated: '2026-12-20T09:00:00.000Z' },
    { id: 's_ABCDEFGHIJ', values: {}, updated: '2026-12-20T09:00:00.000Z' },
    { id: 'row-1', values: {}, updated: '2026-12-20T09:00:00.000Z' },
    { id: 's_0123456789', values: { a: [1] }, updated: '2026-12-20T09:00:00.000Z' },
    { id: 's_9876543210', values: {}, updated: 'today' },
  ]));
  assert.ok(result.ok);
  assert.equal(result.file.rows.length, 1);
  const values = result.file.rows[0]?.values ?? {};
  assert.equal(Object.getPrototypeOf(values), null);
  assert.equal(values.constructor, 'kept as a key');
  assert.equal(values.hasOwnProperty, undefined);
  assert.equal(result.warnings.length, 4);
});

test('saved rows: over 1 MiB refused before parsing; past 5,000 rows only the first are read', () => {
  assert.equal(parseSaved(`{"schema":"design-chamber/saved@1","dataset":"t","rows":[],"pad":"${'x'.repeat(DATA_SAVED_BYTES_MAX)}"}`).ok, false);
  const rows = Array.from({ length: DATA_SAVED_ROWS_MAX + 1 }, (_, n) => ({ id: `s_${String(n).padStart(10, '0')}`, values: {}, updated: '2026-12-20T09:00:00.000Z' }));
  const result = parseSaved(saved(rows));
  assert.ok(result.ok);
  assert.equal(result.file.rows.length, DATA_SAVED_ROWS_MAX);
  assert.equal(result.warnings.length, 1);
});
