// Hostile inputs (phase-4-data-technical.md §11 items 6 and 9, AD-D4): every reader and parser, fed files an attacker or
// a confused agent could write. For each one: no throw, a table or a plain refusal, nothing invisible in a name or a
// sentence, no lone surrogate anywhere, nothing written onto `Object.prototype`, and the same answer twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stripInvisible } from '../../../src/shared/display-text.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { readSourceFile } from '../../../src/shared/data/read/source.ts';
import type { ByteSource, ReadFileOptions } from '../../../src/shared/data/read/types.ts';
import { parseRowsEnvelope, parseSaved } from '../../../src/shared/data/rows.ts';
import { DATA_LABEL_MAX } from '../../../src/shared/limits.ts';
import { lazyBytes, rowsOf, utf16, utf8 } from './read-helpers.ts';

type Case =
  | { name: string; file: string; bytes: () => ByteSource; options?: Partial<ReadFileOptions> & { jsonPath?: string } }
  | { name: string; parse: 'data-json' | 'rows' | 'saved'; text: () => string };

const text = (value: string) => (): ByteSource => [utf8(value)];
const raw = (value: number[] | Uint8Array) => (): ByteSource => [value instanceof Uint8Array ? value : new Uint8Array(value)];

const CASES: Case[] = [
  { name: 'empty file', file: 'a.csv', bytes: raw([]) },
  { name: 'only a UTF-8 BOM', file: 'a.csv', bytes: raw([0xef, 0xbb, 0xbf]) },
  { name: 'only line ends', file: 'a.csv', bytes: text('\r\n\n\r\r\n') },
  { name: 'a single quote', file: 'a.csv', bytes: text('"') },
  { name: 'unclosed quote after many rows', file: 'a.csv', bytes: text(`a,b\n${'1,2\n'.repeat(10_000)}"x,y\n`) },
  { name: 'a million commas', file: 'a.csv', bytes: text(','.repeat(1_000_000)) },
  { name: 'a NUL byte', file: 'a.csv', bytes: raw([0x61, 0x00, 0x62]) },
  { name: 'UTF-16 without a BOM', file: 'a.csv', bytes: () => [utf16('a,b\n1,2\n').subarray(2)] },
  { name: 'UTF-16 with a BOM and an odd length', file: 'a.csv', bytes: () => [new Uint8Array([...utf16('a\n1\n'), 0x41])] },
  { name: 'UTF-16 lone surrogates', file: 'a.csv', bytes: raw([0xff, 0xfe, 0x61, 0x00, 0x0a, 0x00, 0x00, 0xd8, 0x0a, 0x00, 0x00, 0xdc, 0x0a, 0x00]) },
  { name: 'bidi override in a header and a cell', file: 'a.csv', bytes: text('na\u202eme,\u2066x\u2069\nva\u202elue,1\n') },
  { name: 'tag characters smuggling text', file: 'a.csv', bytes: text('h\u{E0041}\u{E0042}i,b\nc\u{E0063}d,2\n') },
  { name: 'zero-width and variation selectors', file: 'a.csv', bytes: text('a\u200b\u200c\u200d\ufe0f,b\ufeff\nx\u200by,1\n') },
  { name: 'C0 and C1 controls in cells', file: 'a.csv', bytes: text('a,b\n\u0001\u0007x\u0085,\u009b1\n') },
  { name: 'CR-only lines with quoted CR', file: 'a.csv', bytes: text('a,b\r"x\ry",1\r') },
  { name: 'prototype names as headers', file: 'a.csv', bytes: text('__proto__,constructor,toString,hasOwnProperty\n1,2,3,4\n') },
  { name: '150 columns all named the same', file: 'a.csv', bytes: text(`${'a,'.repeat(149)}a\n${'1,'.repeat(149)}1\n`) },
  { name: 'every header empty', file: 'a.csv', bytes: text(',,,\n1,2,3,4\n') },
  { name: 'a header longer than a cell may be', file: 'a.csv', bytes: text(`${'h'.repeat(20_000)},b\n1,2\n`) },
  { name: 'spreadsheet formulas in cells', file: 'a.csv', bytes: text('f,g\n=cmd|\' /C calc\'!A0,@SUM(1)\n+1+1,-2-2\n') },
  { name: 'rows of every length', file: 'a.csv', bytes: text(`a,b,c\n${Array.from({ length: 300 }, (_, n) => '1,'.repeat(n)).join('\n')}\n`) },
  { name: 'numbers at the edge of a double', file: 'a.csv', bytes: text('n\n1e308\n1e309\n-0\n0x1F\n9007199254740993\n') },
  { name: 'dates at the edge of the calendar', file: 'a.csv', bytes: text('d\n0000-01-01\n0001-01-01\n9999-12-31\n2024-02-30\n') },
  { name: 'decimal evidence both ways', file: 'a.csv', bytes: text('a;b\n1.234,5;1,234.5\n') },
  { name: 'Windows 1252 C1 bytes in a header', file: 'a.csv', bytes: raw([0x61, 0x81, 0x8d, 0x9d, 0x62, 0x0a, 0x31, 0x0a]) },
  { name: 'a 1 GB claimed size', file: 'a.csv', bytes: () => [], options: { declaredBytes: 1024 ** 3 } },
  { name: 'a 100 MB single cell', file: 'a.csv', bytes: () => lazyBytes(100 * 1024 * 1024, 1024 * 1024, 0x78, utf8('h\n')).source },
  { name: 'JSON nested 1,000 deep', file: 'a.json', bytes: text(`${'['.repeat(1000)}${']'.repeat(1000)}`) },
  { name: 'JSON with a million keys in one object', file: 'a.json', bytes: () => [utf8(`[{${Array.from({ length: 1_000_000 }, (_, n) => `"${n}":0`).join(',')}}]`)] },
  { name: 'JSON __proto__ with an object value', file: 'a.json', bytes: text('[{"__proto__":{"isAdmin":true},"a":1}]') },
  { name: 'JSON constructor and prototype keys', file: 'a.json', bytes: text('{"constructor":{"prototype":[{"a":1}]}}'), options: { jsonPath: 'constructor.prototype' } },
  { name: 'JSON duplicate keys', file: 'a.json', bytes: text('[{"a":1,"a":"two","a":null}]') },
  { name: 'JSON lone surrogate escapes', file: 'a.json', bytes: text('[{"\\ud800k":"\\udc00v","b":"\\ud83d"}]') },
  { name: 'JSON NUL and bidi escapes', file: 'a.json', bytes: text('[{"n\\u0000a\\u202eme":"v\\u0000al\\u2066"}]') },
  { name: 'JSON numbers past a double', file: 'a.json', bytes: text('[{"n":1e999},{"n":-1e999},{"n":1}]') },
  { name: 'JSON string longer than a cell', file: 'a.json', bytes: () => [utf8(`[{"s":"${'s'.repeat(10_001)}"}]`)] },
  { name: 'JSON cells that are lists and objects', file: 'a.json', bytes: text('[{"a":[1,2],"b":{"c":1}},{"a":3}]') },
  { name: 'JSON top-level scalar', file: 'a.json', bytes: text('42') },
  { name: 'JSON header row of objects', file: 'a.json', bytes: text('[[{"x":1},null,true],[1,2,3]]') },
  { name: 'JSON with trailing garbage', file: 'a.json', bytes: text('[{"a":1}] trailing') },
  { name: 'JSON with a BOM', file: 'a.json', bytes: raw([0xef, 0xbb, 0xbf, ...utf8('[{"a":1}]')]) },
  { name: 'long emoji cell in the preview', file: 'a.csv', bytes: text(`e\n${'\u{1F600}'.repeat(500)}\n`) },
  { name: 'JSON keys hiding brackets', file: 'a.json', bytes: text('[{"[[[[":"]]]]","{\\"":1}]') },
  { name: 'data.json: __proto__ everywhere', parse: 'data-json', text: () => '{"__proto__":{"x":1},"schema":"design-chamber/data@1","datasets":[{"__proto__":{"id":"a"},"id":"a","title":"A","columns":[{"name":"__proto__","type":"text"}],"source":{"kind":"saved","__proto__":{}}}],"parts":[]}' },
  { name: 'data.json: nested 100 deep', parse: 'data-json', text: () => `{"schema":"design-chamber/data@1","x":${'['.repeat(100)}${']'.repeat(100)}}` },
  { name: 'data.json: look-alike ids', parse: 'data-json', text: () => '{"schema":"design-chamber/data@1","datasets":[{"id":"ѕales","title":"S","columns":[],"source":{"kind":"saved"}}],"parts":[{"id":"kpi\u200b","kind":"text","text":"x"}]}' },
  { name: 'data.json: hostile titles', parse: 'data-json', text: () => JSON.stringify({ schema: 'design-chamber/data@1', datasets: [], parts: [{ id: 'x', kind: 'text', text: '<script>alert(1)</script>\u202e' }, { id: 'y', kind: 'number', title: '"><img onerror=x>', value: { expr: '1' } }] }) },
  { name: 'data.json: duplicate keys at the top', parse: 'data-json', text: () => '{"schema":"design-chamber/data@1","parts":[],"parts":"x","datasets":[]}' },
  { name: 'data.json: not an object', parse: 'data-json', text: () => 'null' },
  { name: 'rows: prototype keys as rows and columns', parse: 'rows', text: () => '{"schema":"design-chamber/rows@1","dataset":"s","columns":[{"name":"__proto__"},{"name":"constructor"}],"rows":[{"__proto__":1,"constructor":2},{"toString":3}]}' },
  { name: 'rows: 201 columns', parse: 'rows', text: () => JSON.stringify({ schema: 'design-chamber/rows@1', dataset: 's', columns: Array.from({ length: 201 }, (_, n) => ({ name: `c${n}` })), rows: [] }) },
  { name: 'rows: bidi and NUL in names', parse: 'rows', text: () => '{"schema":"design-chamber/rows@1","dataset":"s","columns":[{"name":"a\\u202e\\u0000b"}],"rows":[["x"]]}' },
  { name: 'saved: prototype keys in values', parse: 'saved', text: () => '{"schema":"design-chamber/saved@1","dataset":"t","rows":[{"id":"s_ABCDEFGHIJ","values":{"__proto__":{"x":1},"constructor":"c"},"updated":"2026-12-20T09:00:00.000Z"}]}' },
];

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const UNSAFE_IN_CELL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\u{E0000}-\u{E007F}]/u;

const checkSentence = (label: string, sentence: string): void => {
  assert.ok(sentence.length > 0 && sentence.length <= 400, `${label}: sentence length`);
  assert.equal(stripInvisible(sentence), sentence, `${label}: invisible characters in "${sentence}"`);
  assert.ok(!sentence.includes('\u2014'), `${label}: em dash`);
};

/** One run of a case, as plain data, with every check on the way. */
const run = async (item: Case): Promise<unknown> => {
  if ('file' in item) {
    const result = await readSourceFile(item.bytes(), { name: item.file, ...item.options });
    if (!result.ok) {
      checkSentence(item.name, result.refusal.message);
      return { refused: result.refusal };
    }
    const table = result.table;
    for (const column of table.columns) {
      assert.equal(stripInvisible(column.name), column.name, `${item.name}: name ${JSON.stringify(column.name)}`);
      assert.ok(column.name.length > 0 && Array.from(column.name).length <= DATA_LABEL_MAX, `${item.name}: name length`);
      assert.ok(!LONE_SURROGATE.test(column.name), `${item.name}: lone surrogate in a name`);
    }
    const rows = rowsOf(table);
    for (const row of rows) {
      for (const cell of row) {
        if (typeof cell === 'number') assert.ok(Number.isFinite(cell), `${item.name}: number ${cell}`);
        if (typeof cell !== 'string') continue;
        assert.ok(!UNSAFE_IN_CELL.test(cell), `${item.name}: unsafe character in ${JSON.stringify(cell)}`);
        assert.ok(!LONE_SURROGATE.test(cell), `${item.name}: lone surrogate in a cell`);
      }
    }
    for (const line of table.preview) for (const cell of line) assert.ok(Array.from(cell).length <= 200 && !UNSAFE_IN_CELL.test(cell), `${item.name}: preview cell`);
    return { columns: table.columns, rows, preview: table.preview, ragged: table.raggedRows };
  }
  const source = item.text();
  if (item.parse === 'data-json') {
    const result = parseDataJson(source);
    for (const warning of result.warnings) checkSentence(item.name, warning.message);
    return result;
  }
  const result = item.parse === 'rows' ? parseRowsEnvelope(source) : parseSaved(source);
  if (!result.ok) checkSentence(item.name, result.reason);
  else if ('envelope' in result) for (const column of result.envelope.columns) assert.equal(stripInvisible(column.name), column.name, `${item.name}: name`);
  return result;
};

test('the hostile table holds at least 40 inputs', () => {
  assert.ok(CASES.length >= 40, `${CASES.length} cases`);
  assert.equal(new Set(CASES.map((item) => item.name)).size, CASES.length);
});

for (const item of CASES) {
  test(`hostile: ${item.name}`, async () => {
    const first = await run(item);
    const second = await run(item);
    assert.deepEqual(JSON.parse(JSON.stringify(second)), JSON.parse(JSON.stringify(first)), 'the same answer twice');
    for (const key of ['isAdmin', 'x', 'polluted', 'a']) assert.equal(Object.hasOwn(Object.prototype, key), false, `Object.prototype.${key}`);
  });
}

test('hostile outcomes that matter are the ones expected', async () => {
  const outcome = async (name: string): Promise<string> => {
    const item = CASES.find((one) => one.name === name);
    assert.ok(item !== undefined && 'file' in item, name);
    const result = await readSourceFile(item.bytes(), { name: item.file, ...item.options });
    return result.ok ? 'read' : result.refusal.code;
  };
  assert.equal(await outcome('a million commas'), 'too-many-columns');
  assert.equal(await outcome('a NUL byte'), 'not-text');
  assert.equal(await outcome('UTF-16 without a BOM'), 'not-text');
  assert.equal(await outcome('a 1 GB claimed size'), 'file-too-big');
  assert.equal(await outcome('a 100 MB single cell'), 'file-too-big');
  assert.equal(await outcome('JSON nested 1,000 deep'), 'json-not-table');
  assert.equal(await outcome('JSON with a million keys in one object'), 'json-not-table');
  assert.equal(await outcome('JSON with trailing garbage'), 'json-not-json');
  assert.equal(await outcome('unclosed quote after many rows'), 'unclosed-quote');
  assert.equal(await outcome('JSON constructor and prototype keys'), 'read');
});
