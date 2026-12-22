// The data key file (AD-D8, §11 item 11), the content sniff (AD-D4, AD-D22), safe source names (AD-D3, §13) and the
// data adapter (AD-D1, AD-D3). Each test names the mutation that turns it red.

import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { isSourcePath, parseDataJson } from '../../../src/shared/data/data-json.ts';
import { SNIFF_BINARY, SNIFF_EMPTY, SNIFF_MARKUP, SNIFF_WORKBOOK, sniffDataFile } from '../../../src/shared/data/sniff.ts';
import { dataFileClass, scaffoldDataText, summarizeData } from '../../../src/service/data/adapter.ts';
import { DATA_KEY_FILE, dataKeyFilePath, DataKeyError, ensureDataKey, readDataKey } from '../../../src/service/data/key.ts';
import { canonicalJson, macOf, readLive, writeLive } from '../../../src/service/data/live.ts';
import { datasetIdFor, datasetTitleFor, sourceNameFor } from '../../../src/service/data/sources.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const scratch = async (t: { after: (fn: () => Promise<void>) => void }): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-key-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

test('data key: made once, 32 bytes, mode 0600, and the same key read back (mutation: mode 0644, a fresh key per call)', async (t) => {
  const dir = await scratch(t);
  const file = path.join(dir, 'nested', DATA_KEY_FILE);
  assert.equal(await readDataKey(file), null);
  const key = await ensureDataKey(file);
  assert.equal(key.length, 32);
  const info = await stat(file);
  assert.equal(info.size, 32);
  if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o600);
  assert.deepEqual(await ensureDataKey(file), key);
  assert.deepEqual(await readDataKey(file), key);
  // A key readable by others is tightened back to the user only.
  if (process.platform !== 'win32') {
    await chmod(file, 0o644);
    await readDataKey(file);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
});

test('data key: a link, a folder or a file of the wrong size is no key, and is never replaced (mutation: overwrite a bad key)', async (t) => {
  const dir = await scratch(t);
  const outside = path.join(dir, 'outside');
  await writeFile(outside, Buffer.alloc(32, 7));
  const linked = path.join(dir, 'linked-key');
  await symlink(outside, linked);
  assert.equal(await readDataKey(linked), null);
  await assert.rejects(ensureDataKey(linked), DataKeyError);
  assert.deepEqual(await readFile(outside), Buffer.alloc(32, 7));
  const short = path.join(dir, 'short-key');
  await writeFile(short, 'abc');
  assert.equal(await readDataKey(short), null);
  await assert.rejects(ensureDataKey(short), DataKeyError);
  assert.equal(await readFile(short, 'utf8'), 'abc');
});

test('data key: the file sits beside settings.json, so DC_SETTINGS_PATH moves it (mutation: a fixed home path)', () => {
  const settings = path.join(os.tmpdir(), 'dc-somewhere', 'settings.json');
  assert.equal(dataKeyFilePath({ DC_SETTINGS_PATH: settings }, 'linux'), path.join(path.dirname(settings), DATA_KEY_FILE));
});

test('live state: a record whose MAC fails, or with no key, reads as the defaults (mutation: skip the MAC check)', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-live-');
  const key = Buffer.alloc(32, 1);
  const record: Record<string, unknown> = { schema: 'design-chamber/data-live@1', settings: { cacheAge: '1h', cacheAgeBySource: {}, refreshOnOpen: true }, approvals: {}, rows: {}, held: {}, history: [], refreshChat: null, noticeShown: true };
  record.mac = macOf(key, 'sales', record);
  await tmp.write('sales/.chamber/data/live.json', record);
  const dir = path.join(tmp.root, 'sales');
  assert.equal((await readLive(dir, 'sales', key)).live.settings.cacheAge, '1h');
  // Another page's slug, another key, no key, and a tampered value all fail.
  assert.equal((await readLive(dir, 'other', key)).state, 'unverified');
  assert.equal((await readLive(dir, 'sales', Buffer.alloc(32, 2))).state, 'unverified');
  assert.equal((await readLive(dir, 'sales', null)).live.settings.cacheAge, null);
  await tmp.write('sales/.chamber/data/live.json', { ...record, settings: { cacheAge: 'never', cacheAgeBySource: {}, refreshOnOpen: true } });
  assert.equal((await readLive(dir, 'sales', key)).live.settings.cacheAge, null);
  await tmp.write('sales/.chamber/data/live.json', { ...record, schema: 'design-chamber/data-live@2' });
  assert.equal((await readLive(dir, 'sales', key)).state, 'newer');
  assert.equal(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] }), '{"a":[{"c":2,"d":1}],"b":1}');
});

test('sniff: a file is judged by its content, never its name (mutation: drop the zip magic, drop the NUL test)', () => {
  const cases: [string, Uint8Array, boolean, string | null][] = [
    ['xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]), true, null],
    ['old excel', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]), true, SNIFF_WORKBOOK],
    ['pdf', Buffer.from('%PDF-1.7\n'), true, SNIFF_BINARY],
    ['png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), true, SNIFF_BINARY],
    ['gzip', Buffer.from([0x1f, 0x8b, 8, 0]), true, SNIFF_BINARY],
    ['elf', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]), true, SNIFF_BINARY],
    ['nul in text', Buffer.from('a,b\n1,\u00002\n'), true, SNIFF_BINARY],
    // One NUL in a long file is under the control-character share, so only the NUL rule refuses it.
    ['one nul in a long file', Buffer.from(`a,b\n${'1,2\n'.repeat(500)}3,\u0000\n`), true, SNIFF_BINARY],
    ['controls', Buffer.from(`a,b\n${'\u0001\u0002\u0003'.repeat(10)}\n`), true, SNIFF_BINARY],
    ['html', Buffer.from('  <!doctype html><p>hi'), true, SNIFF_MARKUP],
    ['xml', Buffer.from('<?xml version="1.0"?><a/>'), true, SNIFF_MARKUP],
    ['empty', Buffer.alloc(0), true, SNIFF_EMPTY],
    ['spaces', Buffer.from('   \n\n'), true, SNIFF_EMPTY],
    ['csv', Buffer.from('a,b\n1,2\n'), true, null],
    ['utf-16 csv with BOM', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a,b\r\n1,2\r\n', 'utf16le')]), true, null],
    ['windows 1252', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x31, 0x0a]), true, null],
  ];
  for (const [label, bytes, complete, refused] of cases) {
    const sniffed = sniffDataFile(bytes, complete);
    assert.equal(sniffed.ok ? null : sniffed.message, refused, label);
  }
  const json = sniffDataFile(Buffer.from(' [{"a":1}]'), true);
  assert.ok(json.ok && json.format === 'json');
  const tsv = sniffDataFile(Buffer.from('a\tb\n1\t2\n3\t4\n'), true);
  assert.ok(tsv.ok && tsv.format === 'tsv');
  const xlsx = sniffDataFile(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]), true);
  assert.ok(xlsx.ok && xlsx.format === 'xlsx');
});

test('source names: cleaned, contained, the extension from the content, always a valid source path (mutation: keep the given extension)', () => {
  const cases: [string, 'csv' | 'tsv' | 'json', string][] = [
    ['sales.csv', 'csv', 'sales.csv'],
    ['../../etc/passwd', 'csv', 'passwd.csv'],
    ['..\\..\\Windows\\win.ini', 'csv', 'win.csv'],
    ['C:\\Users\\me\\book.xlsx', 'csv', 'book.csv'],
    ['CON.csv', 'csv', 'CON-file.csv'],
    ['lpt1', 'tsv', 'lpt1-file.tsv'],
    ['report. ', 'csv', 'report.csv'],
    ['.hidden.csv', 'csv', 'hidden.csv'],
    ['a<b>c:d|e?.json', 'json', 'a-b-c-d-e-.json'],
    ['Cafe\u0301.csv', 'csv', 'Café.csv'],
    ['evil\u202Egnp.csv', 'csv', 'evilgnp.csv'],
    ['', 'csv', 'file.csv'],
    ['notes.txt', 'csv', 'notes.csv'],
    ['data.csv', 'json', 'data.json'],
  ];
  for (const [given, format, expected] of cases) {
    const name = sourceNameFor(given, format);
    assert.equal(name, expected, given);
    assert.ok(isSourcePath(`sources/${name}`), name);
  }
  const long = sourceNameFor(`${'x'.repeat(300)}.csv`, 'csv');
  assert.ok(isSourcePath(`sources/${long}`) && long.length <= 120);
  assert.equal(datasetIdFor('Sales 2024.csv', []), 'sales-2024');
  assert.equal(datasetIdFor('2024.csv', []), 'data-2024');
  assert.equal(datasetIdFor('Café.csv', ['cafe']), 'cafe-2');
  assert.equal(datasetIdFor('!!!.csv', []), 'data');
  assert.equal(datasetTitleFor('Sales\u202E 2024.csv'), 'Sales 2024');
});

test('data adapter: a new page parses with no warning, incoming/ is the drop box, and the card counts (mutation: incoming as design)', async (t) => {
  const parsed = parseDataJson(scaffoldDataText());
  assert.ok(parsed.definition !== null);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(dataFileClass('incoming/orders.json', false), 'incoming');
  assert.equal(dataFileClass('Incoming/orders.json', true), 'incoming');
  assert.equal(dataFileClass('Incoming/orders.json', false), 'design');
  assert.equal(dataFileClass('sources/a.csv', false), 'design');
  assert.equal(dataFileClass('.chamber/data/live.json', false), 'service');
  const tmp = await useTmpRoot(t, 'dc-data-adapter-');
  await tmp.write('none/artifact.json', { schema: 'design-chamber/artifact@1', type: 'data', title: 'None' });
  assert.deepEqual(await summarizeData(path.join(tmp.root, 'none')), { pending: true, counts: [], warnings: [] });
  await tmp.write('page/data.json', scaffoldDataText());
  assert.equal((await summarizeData(path.join(tmp.root, 'page'))).pending, true);
  await tmp.write('page/data.json', { schema: 'design-chamber/data@1', datasets: [], parts: [{ id: 'x', kind: 'text', text: 'Hi' }] });
  const facts = await summarizeData(path.join(tmp.root, 'page'));
  assert.equal(facts.pending, false);
  assert.deepEqual(facts.counts, [{ label: 'sources', n: 0 }, { label: 'part', n: 1 }]);
  await rm(path.join(tmp.root, 'page', 'data.json'));
  await symlink(path.join(tmp.root, 'elsewhere.json'), path.join(tmp.root, 'page', 'data.json'));
  assert.equal((await summarizeData(path.join(tmp.root, 'page'))).warnings[0]?.code, 'data-link');
});

test('live.json: the approval counter reads as 0 when absent or not a count, and a write carries it on', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-live-seq-');
  const dir = path.join(tmp.root, 'sales');
  const key = Buffer.alloc(32, 1);
  const put = (fields: Record<string, unknown>): Promise<unknown> => {
    const record = { schema: 'design-chamber/data-live@1', settings: {}, ...fields };
    return tmp.write('sales/.chamber/data/live.json', { ...record, mac: macOf(key, 'sales', record) });
  };
  await put({});
  assert.equal((await readLive(dir, 'sales', key)).live.seq, 0);
  for (const seq of [-1, 1.5, '3', null]) {
    await put({ seq });
    assert.equal((await readLive(dir, 'sales', key)).live.seq, 0, JSON.stringify(seq));
  }
  await put({ seq: 7 });
  const read = await readLive(dir, 'sales', key);
  assert.equal(read.live.seq, 7);
  await writeLive(dir, 'sales', key, read, { ...read.live, noticeShown: true });
  const after = await readLive(dir, 'sales', key);
  assert.deepEqual([after.state, after.live.seq, after.live.noticeShown], ['ok', 7, true]);
});
