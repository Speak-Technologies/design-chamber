// XLSX import, service side (phase-5-data-plan.md T8, AD-D5): preview lists and reads sheets, add stores the sheet
// in `source.sheet`, replace asks again when the sheet is gone, old and macro formats keep the CSV sentence, a zip
// that isn't a workbook is refused by content, and the written data.json stays one an older build opens as unreadable.

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';

import type { DataPageResponse, DataPreviewResponse, DataRowsResponse } from '../../../src/shared/api.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { readSourceFile } from '../../../src/shared/data/read/source.ts';
import { createDataStore, type DatasetSource } from '../../../src/service/data/store.ts';
import type { Dataset } from '../../../src/shared/data/types.ts';
import { XLSX_NOT_WORKBOOK } from '../../../src/service/data/xlsx/zip-read.ts';
import { definitionWith, SALES_CSV, serveData, sha256, SLUG } from './data-fixtures.ts';

const CSV_REFUSAL = 'Save it as CSV first, then add it.';
const SHEET_GONE = "The sheet this data came from isn't in the file any more. Pick a sheet.";

type Entry = { name: string; data: string | Uint8Array };

const zip = (entries: readonly Entry[]): Uint8Array => {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data);
    const packed = deflateRawSync(data);
    const name = Buffer.from(entry.name);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0, 2);
    fields.writeUInt16LE(8, 4);
    fields.writeUInt32LE(crc32(data) >>> 0, 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), fields, name, packed]);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    fields.copy(record, 6, 0, 24);
    record.writeUInt32LE(at, 42);
    locals.push(local);
    central.push(Buffer.concat([record, name]));
    at += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, directory, end]);
};

const TYPES = '<?xml version="1.0"?><Types xmlns="x"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>';
const row = (...cells: string[]): string => `<row>${cells.join('')}</row>`;
const text = (ref: string, value: string): string => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const number = (ref: string, value: number): string => `<c r="${ref}"><v>${value}</v></c>`;

type SheetSpec = { name: string; hidden?: boolean; rows: string; dimension?: string; xml?: string };

/** A small workbook whose sheets are in the order given (the hidden one may be anywhere). */
const workbook = (sheets: readonly SheetSpec[]): Uint8Array =>
  zip([
    { name: '[Content_Types].xml', data: TYPES },
    {
      name: 'xl/workbook.xml',
      data: `<workbook xmlns:r="r"><sheets>${sheets.map((sheet, n) => `<sheet name="${sheet.name}"${sheet.hidden === true ? ' state="hidden"' : ''} r:id="rId${n + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<Relationships>${sheets.map((_, n) => `<Relationship Id="rId${n + 1}" Type="http://x/worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join('')}</Relationships>`,
    },
    ...sheets.map((sheet, n) => ({ name: `xl/worksheets/sheet${n + 1}.xml`, data: sheet.xml ?? `<worksheet>${sheet.dimension === undefined ? '' : `<dimension ref="${sheet.dimension}"/>`}<sheetData>${sheet.rows}</sheetData></worksheet>` })),
  ]);

const BOOK = workbook([
  { name: 'Hidden', hidden: true, rows: row(text('A1', 'H'), text('B1', 'Secret')) },
  { name: 'One', rows: row(text('A1', 'Name'), text('B1', 'Value')) + row(text('A2', 'alpha'), number('B2', 1)) },
  { name: 'Two', rows: row(text('A1', 'Other'), text('B1', 'Count')) + row(text('A2', 'beta'), number('B2', 2)) },
]);
const ONE_ONLY = workbook([
  { name: 'One', rows: row(text('A1', 'Name'), text('B1', 'Value')) + row(text('A2', 'alpha'), number('B2', 1)) },
]);

const baseShaOf = async (rig: Awaited<ReturnType<typeof serveData>>): Promise<string> => sha256(await readFile(path.join(rig.dir, 'data.json')));

test('xlsx preview lists visible sheets first, marks hidden ones and reads the chosen sheet', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(BOOK);
  const first = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId });
  assert.equal(first.status, 200, first.text);
  const preview = first.json as DataPreviewResponse;
  assert.equal(preview.refused, null);
  assert.deepEqual(preview.sheets?.map(({ name, hidden }) => [name, hidden]), [
    ['One', false],
    ['Two', false],
    ['Hidden', true],
  ]);
  assert.deepEqual(preview.columns.map((one) => one.name), ['Name', 'Value']);
  assert.deepEqual(preview.rows, [['alpha', '1']]);

  const chosen = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId, sheet: 'Two' });
  assert.equal(chosen.status, 200, chosen.text);
  const two = chosen.json as DataPreviewResponse;
  assert.equal(two.refused, null);
  assert.deepEqual(two.columns.map((one) => one.name), ['Other', 'Count']);
  assert.deepEqual(two.rows, [['beta', '2']]);

  const gone = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId, sheet: 'Missing' });
  assert.equal(gone.status, 200, gone.text);
  assert.equal((gone.json as DataPreviewResponse).refused, SHEET_GONE);
  // A refused preview is still a plain answer, and the upload is still there for another try.
  const again = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId, sheet: 'Two' });
  assert.equal((again.json as DataPreviewResponse).refused, null);
});

test('xlsx add stores the sheet in source.sheet, and replace refuses a workbook without it', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const uploadId = await rig.upload(BOOK);
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Book.xlsx', read: {}, columns: [], sheet: 'Two', baseSha: base });
  assert.equal(added.status, 200, added.text);
  const addedBook = (added.json as DataPageResponse).datasets.find((one) => one.id === 'book');
  assert.equal(addedBook?.status, 'fresh');
  assert.equal(addedBook?.rows, 1);
  const written = JSON.parse(await readFile(path.join(rig.dir, 'data.json'), 'utf8')) as { datasets: { id: string; source: Record<string, unknown> }[] };
  const book = written.datasets.find((one) => one.id === 'book');
  assert.ok(book);
  assert.deepEqual(book.source, { kind: 'file', path: 'sources/Book.xlsx', sheet: 'Two' });
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), ['Book.xlsx', 'sales.csv']);

  // The page's own preview uses the stored sheet when none is asked for.
  const own = await rig.call('POST', `/data/${SLUG}/sources/preview`, { dataset: 'book' });
  assert.equal(own.status, 200, own.text);
  assert.equal((own.json as DataPreviewResponse).refused, null);
  assert.deepEqual((own.json as DataPreviewResponse).rows, [['beta', '2']]);

  const before = await readFile(path.join(rig.dir, 'sources', 'Book.xlsx'));
  const lacking = await rig.upload(ONE_ONLY);
  const refused = await rig.call('POST', `/data/${SLUG}/sources/book/replace`, { uploadId: lacking });
  assert.equal(refused.status, 422, refused.text);
  assert.equal((refused.json as { message: string }).message, SHEET_GONE);
  assert.deepEqual(await readFile(path.join(rig.dir, 'sources', 'Book.xlsx')), before);
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), ['Book.xlsx', 'sales.csv']);

  // A workbook that has the sheet replaces the file and keeps the name.
  const withTwo = await rig.upload(workbook([
    { name: 'Two', rows: row(text('A1', 'Other'), text('B1', 'Count')) + row(text('A2', 'gamma'), number('B2', 3)) },
  ]));
  const replaced = await rig.call('POST', `/data/${SLUG}/sources/book/replace`, { uploadId: withTwo });
  assert.equal(replaced.status, 200, replaced.text);
  const replacedBook = (replaced.json as DataPageResponse).datasets.find((one) => one.id === 'book');
  assert.equal(replacedBook?.status, 'fresh');
  assert.equal(replacedBook?.rows, 1);
  const after = await rig.call('POST', `/data/${SLUG}/sources/preview`, { dataset: 'book' });
  assert.deepEqual((after.json as DataPreviewResponse).rows, [['gamma', '3']]);
  // Numbers and rows read the stored sheet too.
  const rows = await rig.call('POST', `/data/${SLUG}/rows`, { dataset: 'book', filters: {}, offset: 0, limit: 10 });
  assert.equal(rows.status, 200, rows.text);
  assert.deepEqual((rows.json as DataRowsResponse).rows, [['gamma', 3]]);
});

test('xlsx old and macro formats refuse by name with the CSV sentence', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  for (const name of ['Old.xls', 'Macros.xlsm', 'Binary.xlsb']) {
    const uploadId = await rig.upload(BOOK);
    const preview = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId, name });
    assert.equal(preview.status, 200, `${name}: ${preview.text}`);
    const message = (preview.json as DataPreviewResponse).refused ?? '';
    assert.ok(message.endsWith(CSV_REFUSAL), `${name}: ${message}`);
    const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name, read: {}, columns: [], baseSha: base });
    assert.equal(added.status, 422, `${name}: ${added.text}`);
    assert.ok((added.json as { message: string }).message.endsWith(CSV_REFUSAL), `${name}: ${added.text}`);
  }
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), ['sales.csv']);
});

test('xlsx refuses a zip that is not a workbook by its content, whatever its name', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const notBook = zip([{ name: 'hello.txt', data: 'hi' }]);
  for (const name of ['Book.xlsx', 'data.csv']) {
    const uploadId = await rig.upload(notBook);
    const preview = await rig.call('POST', `/data/${SLUG}/sources/preview`, { uploadId, name });
    assert.equal(preview.status, 200, `${name}: ${preview.text}`);
    assert.equal((preview.json as DataPreviewResponse).refused, XLSX_NOT_WORKBOOK.message, name);
    const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name, read: {}, columns: [], baseSha: base });
    assert.equal(added.status, 422, `${name}: ${added.text}`);
    assert.equal((added.json as { message: string }).message, XLSX_NOT_WORKBOOK.message, name);
  }
});

test('an XLSX source whose sheet is gone or whose file is refused says so plainly', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const uploadId = await rig.upload(BOOK);
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Book.xlsx', read: {}, columns: [], sheet: 'Two', baseSha: base });
  assert.equal(added.status, 200, added.text);
  await rig.tmp.write(`${SLUG}/sources/Book.xlsx`, ONE_ONLY);
  const gone = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(gone.status, 200, gone.text);
  const goneBook = (gone.json as DataPageResponse).datasets.find((one) => one.id === 'book');
  assert.equal(goneBook?.status, 'unreadable');
  assert.equal(goneBook?.reason, SHEET_GONE);
  await rig.tmp.write(`${SLUG}/sources/Book.xlsx`, zip([{ name: 'hello.txt', data: 'hi there, not a workbook' }]));
  const refused = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(refused.status, 200, refused.text);
  const refusedBook = (refused.json as DataPageResponse).datasets.find((one) => one.id === 'book');
  assert.equal(refusedBook?.status, 'unreadable');
  assert.equal(refusedBook?.reason, XLSX_NOT_WORKBOOK.message);
});

test('an XLSX page stays readable as unreadable in a build that has no workbook reader', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const uploadId = await rig.upload(BOOK);
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Book.xlsx', read: {}, columns: [], sheet: 'Two', baseSha: base });
  assert.equal(added.status, 200, added.text);
  // data.json is the same contract: no warnings, standard source fields only.
  const text = await readFile(path.join(rig.dir, 'data.json'), 'utf8');
  const parsed = parseDataJson(text);
  assert.equal(parsed.definition !== null, true);
  assert.deepEqual(parsed.warnings, []);
  const book = parsed.definition?.datasets.find((one) => one.id === 'book');
  assert.equal(book?.source.kind === 'file' ? book.source.sheet : null, 'Two');
  // The older build's reader refuses XLSX in its own words; the page opens with that source unreadable, not broken.
  const oldRead = await readSourceFile([await readFile(path.join(rig.dir, 'sources', 'Book.xlsx'))], { name: 'Book.xlsx' });
  assert.equal(oldRead.ok, false);
  assert.equal(oldRead.ok ? '' : oldRead.refusal.message, CSV_REFUSAL);
  // This build reads it through the stored sheet.
  const page = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(page.status, 200, page.text);
  const body = page.json as DataPageResponse;
  assert.equal(body.warnings.some((one) => one.code.startsWith('data-')), false);
  const view = body.datasets.find((one) => one.id === 'book');
  assert.ok(view);
  assert.equal(view.status, 'fresh');
  assert.equal(view.rows, 1);
});

const people = (...names: string[]): string => names.map((name, n) => row(text(`A${n + 1}`, name), text(`B${n + 1}`, `${name} town`))).join('');
const previewOf = async (rig: Awaited<ReturnType<typeof serveData>>, body: unknown): Promise<DataPreviewResponse> => {
  const answer = await rig.call('POST', `/data/${SLUG}/sources/preview`, body);
  assert.equal(answer.status, 200, answer.text);
  return answer.json as DataPreviewResponse;
};
const storedSource = async (rig: Awaited<ReturnType<typeof serveData>>, id: string): Promise<Record<string, unknown> | undefined> =>
  (JSON.parse(await readFile(path.join(rig.dir, 'data.json'), 'utf8')) as { datasets: { id: string; source: Record<string, unknown> }[] }).datasets.find((one) => one.id === id)?.source;

test('xlsx preview gives each sheet its data rows and columns, the header row not counted', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(workbook([
    { name: 'One', dimension: 'A1:B2', rows: row(text('A1', 'Name'), text('B1', 'Value')) + row(text('A2', 'alpha'), number('B2', 1)) },
    { name: 'Two', dimension: 'A1:C4', rows: row(text('A1', 'Other'), text('B1', 'Count'), text('C1', 'Note')) + row(text('A2', 'beta'), number('B2', 2)) },
    { name: 'Unsaid', rows: row(text('A1', 'Name')) },
  ]));
  assert.deepEqual((await previewOf(rig, { uploadId })).sheets, [
    { name: 'One', hidden: false, rows: 1, columns: 2, estimated: false },
    { name: 'Two', hidden: false, rows: 3, columns: 3, estimated: true },
    { name: 'Unsaid', hidden: false, rows: null, columns: null, estimated: true },
  ]);
  // The picked sheet's counts are what was read: its blank rows are not rows, and with no header the first row is one.
  assert.deepEqual((await previewOf(rig, { uploadId, sheet: 'Two' })).sheets?.[1], { name: 'Two', hidden: false, rows: 1, columns: 3, estimated: false });
  assert.deepEqual((await previewOf(rig, { uploadId, read: { header: false } })).sheets?.[0], { name: 'One', hidden: false, rows: 2, columns: 2, estimated: false });
});

test('a sheet that cannot be read still lists the sheets, and another one adds', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const uploadId = await rig.upload(workbook([
    { name: 'Cover', rows: '' },
    { name: 'Broken', rows: '', xml: '<worksheet></worksheet>' },
    { name: 'Data', rows: row(text('A1', 'Name')) + row(text('A2', 'alpha')) },
  ]));
  for (const sheet of ['Cover', 'Broken']) {
    const refused = await previewOf(rig, { uploadId, sheet });
    assert.notEqual(refused.refused, null, sheet);
    if (sheet === 'Cover') {
      assert.equal(refused.refused, 'This sheet has no rows.');
      assert.deepEqual(refused.sheets?.[0], { name: 'Cover', hidden: false, rows: 0, columns: 0, estimated: false });
    }
    assert.deepEqual(refused.sheets?.map((one) => one.name), ['Cover', 'Broken', 'Data'], sheet);
  }
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Book.xlsx', read: {}, columns: [], sheet: 'Data', baseSha: base });
  assert.equal(added.status, 200, added.text);
});

test('xlsx all-text sheet asks about the header, and "it is data" keeps every row', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const uploadId = await rig.upload(workbook([{ name: 'People', rows: people('Ada', 'Grace', 'Edith') }]));
  const asked = await previewOf(rig, { uploadId });
  assert.equal(asked.headerSure, false);
  assert.equal(asked.rows.length, 2);
  const answered = await previewOf(rig, { uploadId, read: { header: false } });
  assert.equal(answered.headerSure, true);
  assert.deepEqual(answered.rows.map((one) => one[0]), ['Ada', 'Grace', 'Edith']);
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'People.xlsx', read: { header: false }, columns: [], baseSha: base });
  assert.equal(added.status, 200, added.text);
  assert.equal((added.json as DataPageResponse).datasets.find((one) => one.id === 'people')?.rows, 3);
});

test('a preview with column types counts the values those types cannot read', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(BOOK);
  assert.equal((await previewOf(rig, { uploadId })).columns[0]?.bad, 0);
  const typed = await previewOf(rig, { uploadId, columns: [{ name: 'Name', type: 'number' }] });
  assert.deepEqual(typed.columns[0], { name: 'Name', type: 'number', bad: 1 });
});

test('replacing a renamed sheet: the old file and data.json stay until a sheet is chosen, which is then stored', async (t) => {
  const rig = await serveData(t);
  const base = await baseShaOf(rig);
  const nov = workbook([{ name: 'Nov', rows: row(text('A1', 'Name'), text('B1', 'Value')) + row(text('A2', 'alpha'), number('B2', 1)) }]);
  const dec = workbook([{ name: 'Dec', rows: row(text('A1', 'Name'), text('B1', 'Value')) + row(text('A2', 'omega'), number('B2', 9)) }]);
  const added = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId: await rig.upload(nov), name: 'Book.xlsx', read: {}, columns: [], baseSha: base });
  assert.equal(added.status, 200, added.text);
  const before = { file: await readFile(path.join(rig.dir, 'sources', 'Book.xlsx')), data: await baseShaOf(rig) };
  const unchanged = async (): Promise<void> => {
    assert.deepEqual(await readFile(path.join(rig.dir, 'sources', 'Book.xlsx')), before.file);
    assert.equal(await baseShaOf(rig), before.data);
  };
  const uploadId = await rig.upload(dec);
  assert.deepEqual((await previewOf(rig, { uploadId, name: 'Book.xlsx' })).sheets?.map((one) => one.name), ['Dec']);
  await unchanged();
  await rig.call('DELETE', `/uploads/${uploadId}`);
  for (const [body, status] of [[{ sheet: 7 }, 400], [{ sheet: 'Jan' }, 422]] as const) {
    const bad = await rig.call('POST', `/data/${SLUG}/sources/book/replace`, { uploadId: await rig.upload(dec), ...body });
    assert.equal(bad.status, status, bad.text);
    await unchanged();
  }
  const replaced = await rig.call('POST', `/data/${SLUG}/sources/book/replace`, { uploadId: await rig.upload(dec), sheet: 'Dec' });
  assert.equal(replaced.status, 200, replaced.text);
  assert.deepEqual(await storedSource(rig, 'book'), { kind: 'file', path: 'sources/Book.xlsx', sheet: 'Dec' });
  const rows = await rig.call('POST', `/data/${SLUG}/rows`, { dataset: 'book', filters: {}, offset: 0, limit: 10 });
  assert.deepEqual((rows.json as DataRowsResponse).rows, [['omega', 9]]);
  const csv = await rig.call('POST', `/data/${SLUG}/sources/orders/replace`, { uploadId: await rig.upload(Buffer.from(SALES_CSV)), sheet: 'Dec' });
  assert.equal(csv.status, 422, csv.text);
});

test('two datasets on one workbook, each its own sheet with the same columns, never share a table', async () => {
  const bytes = workbook([
    { name: 'Nov', rows: row(text('A1', 'Name')) + row(text('A2', 'november')) },
    { name: 'Dec', rows: row(text('A1', 'Name')) + row(text('A2', 'december')) },
  ]);
  const store = createDataStore();
  const load = async (id: string, sheet: string): Promise<{ hash: string; first: unknown }> => {
    const source: DatasetSource = {
      kind: 'file',
      key: 'page/book.xlsx',
      dataset: { id, title: id, source: { kind: 'file', path: 'sources/book.xlsx', sheet }, columns: [{ name: 'Name', type: 'text' }] } as unknown as Dataset,
      name: 'book.xlsx',
      size: bytes.length,
      open: () => ({
        async *[Symbol.asyncIterator]() {
          yield bytes;
        },
      }),
    };
    const loaded = await store.load(source);
    assert.ok(loaded.ok, loaded.ok ? '' : loaded.message);
    const column = loaded.table.store.column(0);
    assert.ok(column !== null && column.type === 'text');
    return { hash: loaded.table.hash, first: column.dictionary[0] };
  };
  const nov = await load('a', 'Nov');
  const dec = await load('b', 'Dec');
  assert.equal(nov.first, 'november');
  assert.equal(dec.first, 'december');
  assert.notEqual(nov.hash, dec.hash);
  assert.equal((await load('a', 'Dec')).first, 'december');
});
