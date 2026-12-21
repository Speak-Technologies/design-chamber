// Encodings (phase-4-data-technical.md AD-D4 step 2, §17 row 2): UTF-8 with and without a BOM, UTF-16 with a BOM in
// both byte orders, the Windows 1252 fallback, the NUL refusal, and the Excel export on Windows.
// Mutation that must turn it red: skip the BOM check.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDecoder, detectEncoding, ENCODING_SNIFF_BYTES, WINDOWS_1252_NOTE } from '../../../src/shared/data/read/encoding.ts';
import { chunks, readOk, readRefused, rowsOf, utf16, utf8 } from './read-helpers.ts';

test('UTF-8 without a BOM reads as UTF-8', async () => {
  const table = await readOk('a.csv', 'name,city\nZoë,Kraków\n李,東京\n');
  assert.equal(table.encoding, 'utf-8');
  assert.equal(table.encodingNote, null);
  assert.deepEqual(rowsOf(table), [['Zoë', 'Kraków'], ['李', '東京']]);
});

test('a UTF-8 BOM is skipped, so the first name has no stray character', async () => {
  const table = await readOk('a.csv', new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('id,name\n1,a\n')]));
  assert.equal(table.encoding, 'utf-8');
  assert.equal(table.columns[0]?.name, 'id');
});

test('UTF-16 with a BOM, little and big endian', async () => {
  for (const bigEndian of [false, true]) {
    const table = await readOk('a.csv', utf16('name,amount\nÉmile,12\n😀,3\n', bigEndian));
    assert.equal(table.encoding, bigEndian ? 'utf-16be' : 'utf-16le');
    assert.deepEqual(table.columns.map((column) => column.name), ['name', 'amount']);
    assert.deepEqual(rowsOf(table), [['Émile', 12], ['😀', 3]]);
  }
});

test('a BOM split across chunks is still found', async () => {
  const bytes = utf16('a,b\n1,2\n');
  const table = await readOk('a.csv', chunks(bytes, 1));
  assert.equal(table.encoding, 'utf-16le');
  assert.deepEqual(rowsOf(table), [[1, 2]]);
});

test('bytes that are not UTF-8 fall back to Windows 1252, and say so', async () => {
  // "Café" and "€5" in Windows 1252: E9 is é, 80 is the euro sign.
  const bytes = new Uint8Array([...utf8('item,price\nCaf'), 0xe9, ...utf8(',"'), 0x80, ...utf8('5"\n')]);
  const table = await readOk('a.csv', bytes);
  assert.equal(table.encoding, 'windows-1252');
  assert.equal(table.encodingNote, WINDOWS_1252_NOTE);
  assert.deepEqual(rowsOf(table), [['Café', 5]]);
  assert.equal(table.columns[1]?.type, 'money');
  assert.equal(table.columns[1]?.currency, 'EUR');
});

test('the Windows 1252 table covers 0x80 to 0x9F, with the five unassigned bytes as C1 controls', () => {
  const text = createDecoder('windows-1252').decode(new Uint8Array([0x80, 0x81, 0x8a, 0x93, 0x94, 0x9f, 0xa0, 0xff]), true);
  assert.deepEqual(Array.from(text, (char) => char.codePointAt(0)), [0x20ac, 0x81, 0x160, 0x201c, 0x201d, 0x178, 0xa0, 0xff]);
});

test('only the first 64 KiB decide: a UTF-8 character cut at the edge is still UTF-8', () => {
  const head = new Uint8Array(ENCODING_SNIFF_BYTES).fill(0x61);
  head.set([0xe2, 0x82], ENCODING_SNIFF_BYTES - 2);
  assert.equal(detectEncoding(head, false).encoding, 'utf-8');
  assert.equal(detectEncoding(head.subarray(0, ENCODING_SNIFF_BYTES - 1), true).encoding, 'windows-1252', 'cut at the real end of the file is not UTF-8');
});

test('a NUL anywhere refuses the file: it is not text', async () => {
  assert.equal((await readRefused('a.csv', new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x00, 0x01]))).message, "This file isn't text.");
  // UTF-16 written without a BOM is full of NULs.
  const noBom = utf16('a,b\n1,2\n').subarray(2);
  assert.equal((await readRefused('a.csv', noBom)).code, 'not-text');
  // A NUL far past the first chunk.
  const late = [utf8(`a\n${'1\n'.repeat(100_000)}`), new Uint8Array([0x00])];
  assert.equal((await readRefused('a.csv', late)).code, 'not-text');
});

test("Excel's export on Windows (UTF-16LE, semicolons, decimal commas, CRLF) gives the right numbers", async () => {
  const text = 'Region;Revenue;Share;Date\r\nNord;1.234,5;12,5%;31.12.2024\r\nSüd;980,25;7,5%;01.02.2025\r\nOst;12.000;80%;15.03.2025\r\n';
  const table = await readOk('export.csv', utf16(text));
  assert.equal(table.encoding, 'utf-16le');
  assert.equal(table.delimiter, ';');
  assert.equal(table.decimal, ',');
  assert.equal(table.dateOrder, 'dmy');
  assert.deepEqual(table.columns.map((column) => [column.name, column.type, column.bad]), [['Region', 'text', 0], ['Revenue', 'number', 0], ['Share', 'percent', 0], ['Date', 'date', 0]]);
  const rows = rowsOf(table);
  assert.deepEqual(rows.map((row) => row[1]), [1234.5, 980.25, 12000]);
  assert.deepEqual(rows.map((row) => row[2]), [0.125, 0.075, 0.8]);
  assert.equal(rows[0]?.[0], 'Nord');
  assert.equal(rows[1]?.[0], 'Süd');
});

test('UTF-16 lone surrogates become U+FFFD, and an odd last byte too', () => {
  const decoder = createDecoder('utf-16le');
  // A high surrogate, then a letter; a low surrogate alone; a high surrogate at the very end; one stray byte.
  const text = decoder.decode(new Uint8Array([0x3d, 0xd8, 0x61, 0x00, 0x00, 0xdc, 0x62, 0x00, 0x3d, 0xd8, 0x63]), true);
  assert.equal(text, '\ufffda\ufffdb\ufffd\ufffd');
  // A pair split across chunks is kept whole.
  const split = createDecoder('utf-16le');
  assert.equal(split.decode(new Uint8Array([0x3d, 0xd8, 0x00]), false) + split.decode(new Uint8Array([0xde]), true), '😀');
});

test("the user's or the agent's encoding wins over detection", async () => {
  const table = await readOk('a.csv', utf8('name\nCafé\n'), { read: { encoding: 'windows-1252' } });
  assert.equal(table.encoding, 'windows-1252');
  assert.equal(rowsOf(table)[0]?.[0], 'CafÃ©');
});

test('a UTF-8 BOM before a quoted first header is skipped: the name is read as a quoted field', async () => {
  // With the BOM left in, the first field starts with U+FEFF and not a quote, so its quotes stay in the name.
  const table = await readOk('a.csv', new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('"name, full","v"\n"x",1\n')]));
  assert.deepEqual(table.columns.map((column) => column.name), ['name, full', 'v']);
  assert.deepEqual(rowsOf(table), [['x', 1]]);
});
