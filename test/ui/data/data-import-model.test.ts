// The pure rules of adding a data file (WP-D1e E2): which files are taken and what the rest are told, the head of a
// file the preview reads (quote-aware, UTF-16 aware, never half a row), the choices and the read options they make,
// what the preview says, and the upload's words. Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { readSourceFile } from '../../../src/shared/data/read/source.ts';
import type { ReadTable } from '../../../src/shared/data/read/types.ts';
import {
  previewDateOrder,
  madeNotAddedLine,
  previewReader,
  madeClosedLine,
  acceptDataFile,
  FILE_TYPES_LINE,
  addFailedLine,
  addReadOptions,
  columnsToAdd,
  datasetTitleOf,
  HEADER_QUESTION,
  NO_CHOICES,
  OTHER_FORMAT,
  pastedFileName,
  pickOneFile,
  previewColumnHints,
  previewHead,
  previewReadOptions,
  previewView,
  PREVIEW_COLUMNS_SHOWN,
  PREVIEW_SAMPLE_ROWS,
  progressLine,
  uploadChunkCount,
  withChoice,
  firstSheetName,
  orderedSheets,
  keepReadSizes,
  sheetMetaLine,
  xlsxPreview,
} from '../../../src/ui/model/data-import-model.ts';

const MB = 1024 * 1024;
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const read = async (bytes: Uint8Array, name = 'sales.csv', options = {}): Promise<ReadTable> => {
  const result = await readSourceFile([bytes], { name, ...options });
  assert.ok(result.ok, result.ok ? '' : result.refusal.message);
  return result.table;
};

describe('which files are taken', () => {
  test('CSV, TSV, JSON and delimited text pass; their kind decides the reader', () => {
    assert.deepEqual(acceptDataFile('sales.csv', 10), { ok: true, format: 'delimited' });
    assert.deepEqual(acceptDataFile('notes.TXT', 10), { ok: true, format: 'delimited' });
    assert.deepEqual(acceptDataFile('people.tsv', 10), { ok: true, format: 'tab' });
    assert.deepEqual(acceptDataFile('orders.json', 10), { ok: true, format: 'json' });
  });

  test('XLSX is taken as a workbook and read by the service when added', () => {
    assert.deepEqual(acceptDataFile('Q4.xlsx', 10), { ok: true, format: 'xlsx' });
    const tooBig = acceptDataFile('Q4.xlsx', 50 * MB + 1);
    assert.match(tooBig.ok ? '' : tooBig.message, /Q4\.xlsx is 51 MB\. The limit is 50 MB\./);
  });

  test('old and macro workbooks say to save as CSV; other kinds are refused by name', () => {
    for (const name of ['report.xls', 'macro.xlsm', 'binary.xlsb']) {
      const answer = acceptDataFile(name, 10);
      assert.equal(answer.ok, false, name);
      assert.equal(answer.ok ? '' : answer.message, `${name}: This is an older, macro-enabled or binary Excel workbook. Save it as CSV first, then add it.`);
    }
    for (const name of ['budget.numbers', 'sheet.ods', 'photo.png', 'noextension']) {
      const answer = acceptDataFile(name, 10);
      assert.equal(answer.ok, false, name);
      assert.equal(answer.ok ? '' : answer.message, `${name}: ${OTHER_FORMAT}`);
    }
  });

  test('the size cap is checked before a byte is read: 50 MB for text, 20 MB for JSON, with the cap named', () => {
    assert.equal(acceptDataFile('big.csv', 50 * MB).ok, true);
    const csv = acceptDataFile('big.csv', 50 * MB + 1);
    assert.equal(csv.ok ? '' : csv.message, 'big.csv is 51 MB. The limit is 50 MB. Ask the agent to summarise it first.');
    assert.equal(acceptDataFile('big.json', 20 * MB).ok, true);
    const json = acceptDataFile('big.json', 20 * MB + 1);
    assert.match(json.ok ? '' : json.message, /The limit is 20 MB/);
  });

  test('an empty file says it has no rows', () => {
    const answer = acceptDataFile('empty.csv', 0);
    assert.equal(answer.ok ? '' : answer.message, 'empty.csv has no rows.');
  });

  test('a hostile name is cleaned before it is quoted: no bidi or control characters, at most 60 characters', () => {
    const answer = acceptDataFile(`evil‮gnp.exe\u0000${'x'.repeat(200)}.xls`, 10);
    const message = answer.ok ? '' : answer.message;
    assert.doesNotMatch(message, /[‮\u0000]/);
    assert.ok(message.indexOf(':') <= 60, message);
  });

  test('one file at a time', () => {
    assert.deepEqual(pickOneFile([]), { kind: 'none' });
    assert.deepEqual(pickOneFile(['a']), { kind: 'one', file: 'a' });
    assert.deepEqual(pickOneFile(['a', 'b']), { kind: 'many', message: 'Add one file at a time.' });
  });

  test('pasted text is named by what it looks like', () => {
    assert.equal(pastedFileName('  [{"a":1}]'), 'Pasted rows.json');
    assert.equal(pastedFileName('{"rows":[]}'), 'Pasted rows.json');
    assert.equal(pastedFileName('a\tb\n1\t2'), 'Pasted rows.tsv');
    assert.equal(pastedFileName('a,b\n1,2'), 'Pasted rows.csv');
    assert.equal(pastedFileName('a,b\tc\n'), 'Pasted rows.csv');
  });

  test('a dataset title from a file name', () => {
    assert.equal(datasetTitleOf('sales_2026-q4.csv'), 'Sales 2026 q4');
    assert.equal(datasetTitleOf('.csv'), 'Data');
    assert.equal(datasetTitleOf('‮\u0000.json'), 'Data');
  });
});

describe('the head the preview reads', () => {
  const lines = (n: number): string => ['id,name,amount', ...Array.from({ length: n }, (_, i) => `${i},Name ${i},${i * 1.5}`)].join('\n');

  test('a partial head is cut after the 201st record: the header and 200 rows, never half a row', async () => {
    const bytes = utf8(`${lines(1000)}\n`);
    const head = previewHead(bytes.subarray(0, 20_000), false);
    const text = new TextDecoder().decode(head);
    assert.equal(text.split('\n').filter(Boolean).length, PREVIEW_SAMPLE_ROWS + 1);
    assert.ok(text.endsWith('\n'));
    const table = await read(head);
    assert.equal(table.rows, PREVIEW_SAMPLE_ROWS);
  });

  test('a line break inside quotes is not a record end', () => {
    const text = 'a,b\n1,"two\nlines"\n2,x\n3,y\n';
    const head = new TextDecoder().decode(previewHead(utf8(text), false, 2));
    assert.equal(head, 'a,b\n1,"two\nlines"\n');
  });

  test('a doubled quote inside quotes stays inside; a quote mid-field opens nothing', () => {
    const text = 'a,b\n1,"say ""hi""\nthere"\n2,5" screen\n3,z\n';
    assert.equal(new TextDecoder().decode(previewHead(utf8(text), false, 3)), 'a,b\n1,"say ""hi""\nthere"\n2,5" screen\n');
  });

  test('CRLF ends one record, and the cut keeps the LF', () => {
    const text = 'a,b\r\n1,2\r\n3,4\r\n';
    assert.equal(new TextDecoder().decode(previewHead(utf8(text), false, 2)), 'a,b\r\n1,2\r\n');
  });

  test('a cut never leaves an open quote for the reader: a partial head with an unfinished quoted row drops that row', async () => {
    const text = 'a,b\n1,ok\n2,"never closed\nmore';
    const head = previewHead(utf8(text), false);
    assert.equal(new TextDecoder().decode(head), 'a,b\n1,ok\n');
    assert.equal((await read(head)).rows, 1);
  });

  test('a complete small file goes whole, also without a last line end', () => {
    const bytes = utf8('a,b\n1,2');
    assert.equal(previewHead(bytes, true), bytes);
  });

  test('UTF-16 with its BOM is cut on whole characters', async () => {
    const text = 'name;amount\r\nÄpfel;1,5\r\nBirnen;2,25\r\nKirschen;3\r\n';
    const body = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      body[i * 2] = text.charCodeAt(i) & 0xff;
      body[i * 2 + 1] = text.charCodeAt(i) >> 8;
    }
    const bytes = new Uint8Array([0xff, 0xfe, ...body]);
    const head = previewHead(bytes, false, 3);
    assert.equal(head.length % 2, 0);
    const table = await read(head);
    assert.equal(table.encoding, 'utf-16le');
    assert.equal(table.rows, 2);
    assert.equal(table.preview[0]?.[0], 'Äpfel');
  });

  test('one giant line with no record end goes as it is (the reader names the problem)', () => {
    const bytes = utf8('x'.repeat(5000));
    assert.equal(previewHead(bytes, false).length, 5000);
  });
});

describe('the choices', () => {
  test('the preview passes only what the person chose; the rest is detected again', () => {
    assert.deepEqual(previewReadOptions(NO_CHOICES), {});
    const chosen = withChoice(withChoice(NO_CHOICES, 'delimiter', ';'), 'decimal', ',');
    assert.deepEqual(previewReadOptions(chosen), { delimiter: ';', decimal: ',' });
  });

  test('a new delimiter, header or encoding makes new columns, so picked types go; a decimal change keeps them', () => {
    const typed = withChoice(NO_CHOICES, 'types', { amount: 'money' });
    assert.deepEqual(withChoice(typed, 'delimiter', ';').types, {});
    assert.deepEqual(withChoice(typed, 'header', false).types, {});
    assert.deepEqual(withChoice(typed, 'encoding', 'windows-1252').types, {});
    assert.deepEqual(withChoice(typed, 'decimal', ',').types, { amount: 'money' });
    assert.deepEqual(previewColumnHints(typed), [{ name: 'amount', type: 'money' }]);
  });

  test('Add sends the file as the preview read it: delimiter, header, encoding, decimal and the date order when there is one', async () => {
    const table = await read(utf8('day;amount\n31/12/2026;1,5\n30/12/2026;2,5\n'));
    assert.deepEqual(addReadOptions(table), { delimiter: ';', header: true, encoding: 'utf-8', decimal: ',', dateOrder: 'dmy' });
    const json = await read(utf8('[{"a":1}]'), 'rows.json');
    assert.deepEqual(addReadOptions(json), { header: true, encoding: 'utf-8', decimal: '.' });
  });

  test('a delimiter the person picks is what the reader uses', async () => {
    const bytes = utf8('a;b;c\n1;2,5;3\n4;5;6\n');
    assert.equal((await read(bytes)).delimiter, ';');
    const forced = await read(bytes, 'x.csv', { read: previewReadOptions(withChoice(NO_CHOICES, 'delimiter', ',')) });
    assert.equal(forced.delimiter, ',');
    assert.deepEqual(forced.columns.map((c) => c.name), ['a;b;c']);
  });

  test('a type the person picks is the column’s type, and values that do not fit are counted', async () => {
    const bytes = utf8('name,amount\nA,12\nB,13\nC,14\n');
    const table = await read(bytes, 'x.csv', { columns: previewColumnHints(withChoice(NO_CHOICES, 'types', { name: 'number' })) });
    const view = previewView(table, withChoice(NO_CHOICES, 'types', { name: 'number' }), { format: 'delimited', complete: true });
    assert.deepEqual(view.columns.map((c) => [c.name, c.type, c.picked]), [['name', 'number', true], ['amount', 'number', false]]);
    assert.ok(view.warnings.some((w) => /^3 values couldn’t be read as their column’s type and show as blank\.$/.test(w)), view.warnings.join(' | '));
  });
});

describe('what the preview says', () => {
  test('the first 20 rows, the caption and nothing to warn about for a clean file', async () => {
    const table = await read(utf8(['n,v', ...Array.from({ length: 50 }, (_, i) => `${i},${i}`)].join('\n')));
    const view = previewView(table, NO_CHOICES, { format: 'delimited', complete: false });
    assert.equal(view.rows.length, 20);
    assert.equal(view.caption, 'First 20 of 50 rows read for the preview.');
    assert.deepEqual(view.warnings, []);
    assert.equal(view.showDelimiter, true);
    assert.equal(previewView(table, NO_CHOICES, { format: 'delimited', complete: true }).caption, 'First 20 of 50 rows in the file.');
  });

  test('duplicate names, ragged rows and the Windows 1252 note are plain sentences', async () => {
    const latin = new Uint8Array([...utf8('Region,Region,Name\nEU,1,Caf'), 0xe9, ...utf8('\nUK,2\nUS,3,x,extra\n')]);
    const table = await read(latin);
    const view = previewView(table, NO_CHOICES, { format: 'delimited', complete: true });
    assert.ok(view.warnings.includes('Read as Western (Windows 1252). If letters look wrong, choose another encoding.'), view.warnings.join(' | '));
    assert.ok(view.warnings.includes('Some columns had the same name, so they were renamed: Region (2).'), view.warnings.join(' | '));
    assert.ok(view.warnings.includes('2 rows have more or fewer values than the first row. Missing values show as blank.'), view.warnings.join(' | '));
    assert.equal(view.rows[0]?.[2], 'Café');
  });

  test('an uncertain header asks, until the person answers; JSON never asks', async () => {
    const table = await read(utf8('alpha,beta\ngamma,delta\n'));
    assert.equal(table.headerSure, false);
    assert.equal(previewView(table, NO_CHOICES, { format: 'delimited', complete: true }).askHeader, true);
    assert.equal(previewView(table, withChoice(NO_CHOICES, 'header', true), { format: 'delimited', complete: true }).askHeader, false);
    assert.equal(previewView({ ...table, headerSure: false }, NO_CHOICES, { format: 'json', complete: true }).askHeader, false);
    assert.match(HEADER_QUESTION, /^Header looks uncertain\./);
  });

  test('the date order control shows only when there are slash or dot dates; JSON hides the delimiter', async () => {
    const dated = await read(utf8('d,v\n31/12/2026,1\n'));
    assert.equal(previewView(dated, NO_CHOICES, { format: 'delimited', complete: true }).showDateOrder, true);
    const plain = await read(utf8('d,v\n2026-12-31,1\n'));
    assert.equal(previewView(plain, NO_CHOICES, { format: 'delimited', complete: true }).showDateOrder, false);
    const json = await read(utf8('[{"a":1}]'), 'r.json');
    assert.equal(previewView(json, NO_CHOICES, { format: 'json', complete: true }).showDelimiter, false);
  });

  test('a wide file shows its first 40 columns and says all of them are added', async () => {
    const width = 180;
    const header = Array.from({ length: width }, (_, i) => `c${i}`).join(',');
    const row = Array.from({ length: width }, (_, i) => String(i)).join(',');
    const table = await read(utf8(`${header}\n${row}\n`));
    const view = previewView(table, NO_CHOICES, { format: 'delimited', complete: true });
    assert.equal(view.columns.length, PREVIEW_COLUMNS_SHOWN);
    assert.equal(view.rows[0]?.length, PREVIEW_COLUMNS_SHOWN);
    assert.equal(view.moreColumns, width - PREVIEW_COLUMNS_SHOWN);
    assert.ok(view.warnings.includes(`The preview shows 40 of ${width} columns. All of them are added.`));
    assert.equal(columnsToAdd(table).length, width);
  });
});

describe('the upload', () => {
  test('chunks of 44,997 bytes, at least one', () => {
    assert.equal(uploadChunkCount(0), 1);
    assert.equal(uploadChunkCount(44_997), 1);
    assert.equal(uploadChunkCount(44_998), 2);
    assert.equal(uploadChunkCount(50 * MB), Math.ceil((50 * MB) / 44_997));
  });

  test('the progress line and the failure line keep the file', () => {
    assert.equal(progressLine('sales.csv', 0.4), 'Adding sales.csv… 40%');
    assert.equal(progressLine('sales.csv', 7), 'Adding sales.csv… 100%');
    assert.equal(addFailedLine('sales.csv', "The service isn't running."), 'Couldn’t add sales.csv. The service isn’t running. The file is still here, so you can try again.');
  });
});

test('the file types line names XLSX and the cap', () => {
  assert.match(FILE_TYPES_LINE, /CSV, TSV, JSON or XLSX/);
  assert.match(FILE_TYPES_LINE, /50 MB/);
});

describe('the workbook sheets', () => {
  const sheets = [
    { name: 'Hidden', hidden: true, rows: 2, columns: 1, estimated: false },
    { name: 'Orders', hidden: false, rows: 12_400, columns: 6, estimated: false },
    { name: 'Targets', hidden: false, rows: 5, columns: 3, estimated: false },
  ];

  test('visible sheets come first in their order, hidden ones last', () => {
    assert.deepEqual(orderedSheets(sheets).map((sheet) => sheet.name), ['Orders', 'Targets', 'Hidden']);
    assert.equal(firstSheetName(sheets), 'Orders');
    assert.equal(firstSheetName([{ name: 'Hidden', hidden: true }]), 'Hidden');
  });

  test('a size taken from the sheet’s own claim says About', () => {
    const claim = { name: 'Orders', hidden: false, rows: 12_400, columns: 6, estimated: true };
    assert.equal(sheetMetaLine(claim, 'en-US'), 'About 12,400 rows · about 6 columns');
    assert.equal(sheetMetaLine({ ...claim, hidden: true, rows: 1, columns: 1 }, 'en-US'), 'Hidden · about 1 row · about 1 column');
    assert.equal(sheetMetaLine({ ...claim, estimated: false }, 'en-US'), '12,400 rows · 6 columns');
  });

  test('a sheet once read keeps its counts when the next answer only has its claim', () => {
    const read = [{ name: 'Orders', hidden: false, rows: 3, columns: 2, estimated: false }, { name: 'Targets', hidden: false, rows: 90, columns: 9, estimated: true }];
    const next = [{ name: 'Orders', hidden: false, rows: 1_048_575, columns: 16_384, estimated: true }, { name: 'Targets', hidden: false, rows: 5, columns: 3, estimated: false }];
    assert.deepEqual(keepReadSizes(read, next), [read[0], next[1]]);
  });

  test('a sheet line names hidden sheets, rows and columns in plain words', () => {
    assert.equal(sheetMetaLine({ name: 'Orders', hidden: false, rows: 12_400, columns: 6, estimated: false }, 'en-US'), '12,400 rows · 6 columns');
    assert.equal(sheetMetaLine({ name: 'Targets', hidden: false, rows: 1, columns: 1, estimated: false }, 'en-US'), '1 row · 1 column');
    assert.equal(sheetMetaLine({ name: 'Notes', hidden: true, rows: 2, columns: 1, estimated: false }, 'en-US'), 'Hidden · 2 rows · 1 column');
    assert.equal(sheetMetaLine({ name: 'Plain', hidden: false }, 'en-US'), '');
  });

  test('a sheet preview applies the picked column types and keeps the caption in rows', () => {
    const response = {
      refused: null,
      encoding: 'utf-8',
      delimiter: null,
      header: true,
      headerSure: true,
      decimal: '.' as const,
      dateOrder: null,
      sheets,
      columns: [
        { name: 'date', type: 'date' as const, bad: 0 },
        { name: 'amount', type: 'number' as const, bad: 0 },
      ],
      rows: [['2026-11-01', '10.00']],
      duplicateNames: [],
    };
    const picked = withChoice(NO_CHOICES, 'types', { amount: 'money' });
    const { table, view } = xlsxPreview(response, picked, sheets[1] ?? null);
    assert.equal(table.columns[1]?.type, 'money');
    assert.equal(view.caption, 'First 1 of 12,400 rows in the sheet.');
    assert.equal(columnsToAdd(table)[1]?.type, 'money');
    const one = xlsxPreview(response, NO_CHOICES, { name: 'Orders', hidden: false, rows: 1, columns: 2, estimated: false });
    assert.equal(one.view.caption, 'All 1 row in the sheet.');
  });

  test('a workbook asks about its header when the service had no evidence', () => {
    const response = { refused: null, encoding: 'utf-8', delimiter: null, header: true, headerSure: false, decimal: '.' as const, dateOrder: null, sheets: null, columns: [{ name: 'Ada', type: 'text' as const, bad: 0 }], rows: [['Grace']], duplicateNames: [] };
    assert.equal(xlsxPreview(response, NO_CHOICES, null).view.askHeader, true);
    assert.equal(xlsxPreview({ ...response, headerSure: true }, NO_CHOICES, null).view.askHeader, false);
    assert.equal(xlsxPreview(response, withChoice(NO_CHOICES, 'header', true), null).view.askHeader, false);
  });
});

describe('the preview’s status line counts in plain words (browser pass item 13)', () => {
  test('one column and one thing to check are singular; more are plural', async () => {
    const { previewStatusLine } = await import('../../../src/ui/model/data-import-model.ts');
    assert.equal(previewStatusLine('3 rows read.', 1, 1), '3 rows read. 1 column. 1 thing to check.');
    assert.equal(previewStatusLine('3 rows read.', 4, 2), '3 rows read. 4 columns. 2 things to check.');
    assert.equal(previewStatusLine('3 rows read.', 1200, 0), '3 rows read. 1,200 columns.');
  });
});

test('closing New data page after the page is made says where it went (review item 1)', () => {
  assert.equal(madeClosedLine('Sales 2026'), 'Made Sales 2026. Open it from the list to ask the agent.');
  // A title is shown as words: no controls, bounded.
  assert.equal(madeClosedLine('A‮b'), 'Made Ab. Open it from the list to ask the agent.');
  assert.ok(madeClosedLine('x'.repeat(500)).length < 200);
  assert.ok(!madeClosedLine('a').includes('—'));
});

test('the preview parses a file once per way of reading it; a column type change only types it again (review item 6)', async () => {
  const parses: string[] = [];
  const typed: string[] = [];
  let fail = false;
  const reader = previewReader(
    async (read) => {
      parses.push(JSON.stringify(read));
      if (fail) throw new Error('unreadable');
      return { rows: 3 };
    },
    (parsed: { rows: number }, columns) => {
      typed.push(columns.map((c) => `${c.name}:${c.type}`).join());
      return parsed.rows;
    },
  );
  assert.equal(await reader.read(NO_CHOICES), 3);
  await reader.read(withChoice(NO_CHOICES, 'types', { amount: 'text' }));
  await reader.read(withChoice(NO_CHOICES, 'types', { amount: 'number', region: 'text' }));
  assert.equal(parses.length, 1, 'type changes do not parse the file again');
  assert.deepEqual(typed, ['', 'amount:text', 'amount:number,region:text']);
  await reader.read(withChoice(NO_CHOICES, 'delimiter', ';'));
  assert.equal(parses.length, 2, 'a read option change parses again');
  await reader.read(withChoice(NO_CHOICES, 'delimiter', ';'));
  assert.equal(parses.length, 2, 'and is kept');
  reader.drop();
  await reader.read(withChoice(NO_CHOICES, 'delimiter', ';'));
  assert.equal(parses.length, 3, 'dropped (the sheet closed): nothing is kept');
  // A parse that failed is not kept: the next read tries again.
  fail = true;
  await assert.rejects(reader.read(withChoice(NO_CHOICES, 'header', false)));
  fail = false;
  assert.equal(await reader.read(withChoice(NO_CHOICES, 'header', false)), 3);
  assert.equal(parses.length, 5);
});

test('closed during the add and the add refused: the line says where to add the file, not Try again (QA round 3 item 2)', () => {
  assert.equal(madeNotAddedLine('Sales 2026', 'sales.csv'), 'Made Sales 2026, but sales.csv wasn’t added. Open it from the list and add the file there.');
  assert.equal(madeNotAddedLine('A‮b', 'x​y.csv'), 'Made Ab, but xy.csv wasn’t added. Open it from the list and add the file there.');
  const long = madeNotAddedLine('t'.repeat(500), 'f'.repeat(500));
  assert.ok(long.length < 250 && !/Try again|—/.test(long));
});

test('the window and the service read an ambiguous slash date the same way for every locale tag (QA round 3 item 3)', async () => {
  const { localeDateOrderOf } = await import('../../../src/shared/data/read/locale-order.ts');
  const real = ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'de-DE', 'fr-FR', 'fr-CA', 'es-ES', 'es-MX', 'it-IT', 'nl-NL', 'pt-BR', 'pt-PT', 'pl-PL', 'ru-RU', 'tr-TR', 'ja-JP', 'zh-CN', 'zh-TW', 'ko-KR', 'sv-SE', 'da-DK', 'fi-FI'];
  const odd = ['xx-YY', 'zz', 'qaa', 'en-XX', 'und', 'x-private', 'not a tag', ''];
  const bytes = new TextEncoder().encode('day\n01/02/2024\n03/04/2025\n');
  for (const tag of [...real, ...odd]) {
    // The service (src/service/data/date-order.ts): the shared order, or none, and then the reader's own default.
    const service = localeDateOrderOf(tag) ?? undefined;
    const window = previewDateOrder(tag);
    const read = async (order: 'dmy' | 'mdy' | undefined) => {
      const result = await readSourceFile([bytes], { name: 'd.csv', ...(order === undefined ? {} : { localeDateOrder: order }) });
      assert.ok(result.ok, tag);
      return { order: result.table.dateOrder, first: result.table.columns[0]?.type };
    };
    assert.deepEqual(await read(window), await read(service), `${tag}: the window reads it as the service does`);
  }
  assert.equal(previewDateOrder('en-GB'), 'dmy');
  assert.equal(previewDateOrder('en-US'), 'mdy');
  assert.equal(previewDateOrder('xx-YY'), 'mdy', 'an unknown tag keeps month first, as the service does');
});
