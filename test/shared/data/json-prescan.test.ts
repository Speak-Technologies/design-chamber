// The JSON prescan and the JSON table reader (phase-4-data-technical.md AD-D4 step 8, §17 row 4): depth 33 refused,
// 6,000,001 values refused, brackets inside strings ignored, the three table shapes, and `__proto__` as a column.
// Mutation that must turn it red: count brackets inside strings.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { JsonPrescan, jsonShapeWithin, JSON_OBJECT_KEYS_MAX } from '../../../src/shared/data/read/json-prescan.ts';
import { DATA_JSON_DEPTH_MAX, DATA_JSON_VALUES_MAX } from '../../../src/shared/limits.ts';
import { readOk, readRefused, rowsOf } from './read-helpers.ts';

const nested = (depth: number): string => `${'['.repeat(depth)}${']'.repeat(depth)}`;
const NOT_TABLE = "This JSON isn't a table Design Chamber can read. Ask the agent to flatten it.";

test('depth 32 passes and depth 33 is refused, arrays and objects alike', () => {
  assert.equal(DATA_JSON_DEPTH_MAX, 32);
  assert.equal(jsonShapeWithin(nested(32)), null);
  assert.equal(jsonShapeWithin(nested(33)), 'depth');
  const objects = (depth: number): string => `${'{"a":'.repeat(depth - 1)}{}${'}'.repeat(depth - 1)}`;
  assert.equal(jsonShapeWithin(objects(32)), null);
  assert.equal(jsonShapeWithin(objects(33)), 'depth');
});

test('6,000,000 values pass and 6,000,001 are refused (every container and scalar counts)', () => {
  assert.equal(DATA_JSON_VALUES_MAX, 6_000_000);
  // The array itself is one value, so 5,999,999 numbers make 6,000,000.
  const within = `[${'0,'.repeat(DATA_JSON_VALUES_MAX - 2)}0]`;
  assert.equal(jsonShapeWithin(within), null);
  const over = `[${'0,'.repeat(DATA_JSON_VALUES_MAX - 1)}0]`;
  assert.equal(jsonShapeWithin(over), 'values');
});

test('the values count is exact on scalars of every kind, and keys are not values', () => {
  const scan = new JsonPrescan();
  scan.push('{"a": [1, -2.5e3, true, false, null, "s"], "b": {}}');
  assert.equal(scan.fault, null);
  assert.equal(scan.values, 9);
  assert.equal(scan.maxDepth, 2);
});

test('brackets, quotes and escapes inside strings never count', () => {
  const deepInString = `["${'['.repeat(100)}", "\\"[[[", "\\\\", "]]]{{{"]`;
  assert.equal(jsonShapeWithin(deepInString), null);
  const scan = new JsonPrescan();
  scan.push(deepInString);
  assert.equal(scan.maxDepth, 1);
  assert.equal(scan.values, 5);
});

test('a string or a scalar cut across pushes counts once', () => {
  const text = '[{"k":"a[b]c","n":-12.5e2,"t":true},[null]]';
  const whole = new JsonPrescan();
  whole.push(text);
  for (let size = 1; size <= 5; size += 1) {
    const scan = new JsonPrescan();
    for (let at = 0; at < text.length; at += size) scan.push(text.slice(at, at + size));
    assert.deepEqual([scan.values, scan.maxDepth, scan.fault], [whole.values, whole.maxDepth, whole.fault], `pieces of ${size}`);
  }
});

test('one object with more keys than the cap is refused before it is built', () => {
  const keys = (count: number): string => `{${Array.from({ length: count }, (_, n) => `"k${n}":0`).join(',')}}`;
  assert.equal(jsonShapeWithin(keys(JSON_OBJECT_KEYS_MAX)), null);
  assert.equal(jsonShapeWithin(keys(JSON_OBJECT_KEYS_MAX + 1)), 'keys');
});

test('shape 1: an array of objects, keys as columns in the order first seen', async () => {
  const table = await readOk('a.json', '[{"region":"North","sales":10},{"sales":20,"region":"South","extra":true},{"region":"East"}]');
  assert.deepEqual(table.columns.map((column) => [column.name, column.type]), [['region', 'text'], ['sales', 'number'], ['extra', 'yesno']]);
  assert.deepEqual(rowsOf(table), [['North', 10, null], ['South', 20, true], ['East', null, null]]);
  assert.equal(table.delimiter, null);
  assert.equal(table.header, true);
});

test('shape 2: an array of arrays with a header row', async () => {
  const table = await readOk('a.json', '[["when","n"],["2024-01-01",1],["2024-01-02",2]]');
  assert.deepEqual(table.columns.map((column) => [column.name, column.type]), [['when', 'date'], ['n', 'number']]);
  assert.equal(table.rows, 2);
});

test('shape 3: an object holding one such array, found alone or by jsonPath', async () => {
  const alone = await readOk('a.json', '{"meta":{"v":1},"rows":[{"a":1}]}');
  assert.deepEqual(rowsOf(alone), [[1]]);
  const byPath = await readOk('b.json', '{"one":[{"a":1}],"data":{"items":[{"a":2},{"a":3}]}}', { jsonPath: 'data.items' });
  assert.deepEqual(rowsOf(byPath), [[2], [3]]);
  assert.equal((await readRefused('c.json', '{"one":[{"a":1}],"two":[{"a":2}]}')).message, NOT_TABLE, 'two arrays and no path: which one?');
  assert.equal((await readRefused('d.json', '{"a":{"b":[]}}', { jsonPath: 'a.c' })).message, NOT_TABLE);
  assert.equal((await readRefused('e.json', '[1,2,3]')).message, NOT_TABLE, 'a list of numbers is not a table');
  assert.equal((await readRefused('f.json', '"just text"')).message, NOT_TABLE);
});

test('__proto__ and constructor keys stay ordinary columns, and nothing reaches a prototype', async () => {
  const table = await readOk('a.json', '[{"__proto__":{"polluted":1},"constructor":"x","toString":"y","n":1},{"n":2}]');
  assert.deepEqual(table.columns.map((column) => column.name), ['__proto__', 'constructor', 'toString', 'n']);
  assert.deepEqual(rowsOf(table), [[null, 'x', 'y', 1], [null, null, null, 2]]);
  assert.equal(table.columns[0]?.bad, 1, 'a nested object is a bad value');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // A key the second row lacks is blank, never the inherited `Object.prototype.constructor`.
  assert.equal(rowsOf(table)[1]?.[1], null);
});

test('a duplicate key keeps its last value, every time', async () => {
  const first = rowsOf(await readOk('a.json', '[{"a":1,"a":2}]'));
  const second = rowsOf(await readOk('a.json', '[{"a":1,"a":2}]'));
  assert.deepEqual(first, [[2]]);
  assert.deepEqual(second, first);
});

test('a deep or huge JSON file is refused with the sentence, and broken JSON with its own', async () => {
  assert.equal((await readRefused('deep.json', `[${nested(40)}]`)).message, NOT_TABLE);
  assert.equal((await readRefused('broken.json', '[{"a":1},')).message, "broken.json isn't valid JSON.");
});
