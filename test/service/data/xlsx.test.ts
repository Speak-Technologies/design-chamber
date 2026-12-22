// The XLSX reader (AD-D5): a workbook is an untrusted file. Hostile cases run against small limits, never against a
// file big enough to hurt the machine running them.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';

import { readXlsx, serialValue, typeXlsxTable, type XlsxOptions, type XlsxResult } from '../../../src/service/data/xlsx/sheet.ts';
import { formatKind } from '../../../src/service/data/xlsx/styles.ts';
import { XmlReader } from '../../../src/service/data/xlsx/xml.ts';
import {
  bytesSource,
  openFileSource,
  XLSX_DAMAGED,
  XLSX_LIMITS,
  XLSX_MACROS,
  XLSX_NOT_WORKBOOK,
  XLSX_OLD_OR_PASSWORD,
  XLSX_PASSWORD,
  XLSX_TOO_BIG,
  XLSX_UNSAFE,
  XLSX_UNSUPPORTED,
  XlsxRefused,
} from '../../../src/service/data/xlsx/zip-read.ts';
import { typeSourceTable } from '../../../src/shared/data/read/source.ts';
import type { ReadRefusal, ReadTable } from '../../../src/shared/data/read/types.ts';
import * as limits from '../../../src/shared/limits.ts';

// ---- a zip writer that can lie ----

type Entry = {
  name: string;
  data: string | Uint8Array;
  stored?: boolean;
  flags?: number;
  size?: number;
  compressedSize?: number;
  crc?: number;
  offset?: number;
};

const zip = (entries: Entry[]): Uint8Array => {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data as Uint8Array);
    const packed = entry.stored === true ? data : deflateRawSync(data);
    const name = Buffer.from(entry.name);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(entry.flags ?? 0, 2);
    fields.writeUInt16LE(entry.stored === true ? 0 : 8, 4);
    fields.writeUInt32LE((entry.crc ?? crc32(data)) >>> 0, 10);
    fields.writeUInt32LE(entry.compressedSize ?? packed.length, 14);
    fields.writeUInt32LE(entry.size ?? data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), fields, name, packed]);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    fields.copy(record, 6, 0, 24);
    record.writeUInt32LE(entry.offset ?? at, 42);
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

// ---- a workbook ----

const MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const types = (main = MAIN): string => `<?xml version="1.0"?><Types xmlns="x"><Override PartName="/xl/workbook.xml" ContentType="${main}"/></Types>`;
const book = (sheets: string, pr = ''): string => `<workbook xmlns:r="r">${pr}<sheets>${sheets}</sheets></workbook>`;
const relation = (id: string, target: string, extra = ''): string => `<Relationship Id="${id}" Type="http://x/worksheet" Target="${target}"${extra}/>`;
const rels = (list: string): string => `<Relationships>${list}</Relationships>`;
const sheetXml = (rows: string, head = ''): string => `<worksheet>${head}<sheetData>${rows}</sheetData></worksheet>`;
const inline = (ref: string, text: string): string => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const num = (ref: string, value: number | string, style?: number): string => `<c r="${ref}"${style === undefined ? '' : ` s="${style}"`}><v>${value}</v></c>`;
const row = (cells: string): string => `<row>${cells}</row>`;

type Book = { sheet?: string; extra?: Entry[]; replace?: Record<string, Partial<Entry> | null> };

const workbook = (options: Book = {}): Uint8Array => {
  const base: Entry[] = [
    { name: '[Content_Types].xml', data: types() },
    { name: 'xl/workbook.xml', data: book('<sheet name="One" sheetId="1" r:id="rId1"/>') },
    { name: 'xl/_rels/workbook.xml.rels', data: rels(relation('rId1', 'worksheets/sheet1.xml')) },
    { name: 'xl/worksheets/sheet1.xml', data: options.sheet ?? sheetXml(row(inline('A1', 'Name')) + row(inline('A2', 'x'))) },
    ...(options.extra ?? []),
  ];
  const replace = options.replace ?? {};
  const kept = base.filter((entry) => replace[entry.name] !== null).map((entry) => ({ ...entry, ...replace[entry.name] }));
  return zip(kept);
};

const read = (bytes: Uint8Array, options: Partial<XlsxOptions> = {}): Promise<XlsxResult> => readXlsx(bytesSource(bytes), { name: 'book.xlsx', ...options });

const table = async (bytes: Uint8Array, options: Partial<XlsxOptions> = {}): Promise<ReadTable> => {
  const result = await read(bytes, options);
  assert.ok(result.ok, result.ok ? '' : result.refusal.message);
  const typed = await typeXlsxTable(result.parsed);
  assert.ok(typed.ok, typed.ok ? '' : typed.refusal.message);
  return typed.table;
};

const refused = async (bytes: Uint8Array, refusal: ReadRefusal, options: Partial<XlsxOptions> = {}): Promise<void> => {
  const result = await read(bytes, options);
  if (!result.ok) return assert.equal(result.refusal.message, refusal.message);
  // Row, column and cell caps are kept with the rows, as the CSV preview keeps them.
  assert.equal(result.parsed.refusal?.message, refusal.message);
};

// ---- the values ----

describe('XLSX values', () => {
  const styles = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd hh:mm"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs></styleSheet>';
  const strings = '<sst><si><t>Label</t></si><si><r><t>Nor</t></r><r><t xml:space="preserve">th </t></r><rPh><t>ignored</t></rPh></si><si><t>A &amp; B &#x1F600; _x000D_</t></si></sst>';
  const extra = [
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/sharedStrings.xml', data: strings },
  ];

  test('shared, inline, number, date, time, yes or no, formula and error cells', async () => {
    const header = row(`<c r="A1" t="s"><v>0</v></c>${inline('B1', 'Day')}${inline('C1', 'At')}${inline('D1', 'Units')}${inline('E1', 'Paid')}`);
    const first = row(`<c r="A2" t="s"><v>1</v></c>${num('B2', 46082, 1)}${num('C2', 46082.5, 2)}<c r="D2"><f>6*2</f><v>12</v></c><c r="E2" t="b"><v>1</v></c>`);
    const second = row(`<c r="A3" t="s"><v>2</v></c>${num('B3', 46083, 1)}${num('C3', 46083.25, 2)}<c r="D3" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="E3" t="b"><v>0</v></c>`);
    const made = await table(workbook({ sheet: sheetXml(header + first + second), extra }));
    assert.deepEqual(made.columns.map((c) => [c.name, c.type, c.bad]), [['Label', 'text', 0], ['Day', 'date', 0], ['At', 'datetime', 0], ['Units', 'number', 1], ['Paid', 'yesno', 0]]);
    assert.deepEqual(made.preview[0], ['North ', '2026-03-01', '2026-03-01T12:00:00', '12', 'true']);
    assert.deepEqual(made.preview[1], ['A & B \u{1F600} \n', '2026-03-02', '2026-03-02T06:00:00', '', 'false']);
  });

  test('both date systems and the 1900 leap day that never was', async () => {
    assert.equal(serialValue(1, 'date', false), '1900-01-01');
    assert.equal(serialValue(59, 'date', false), '1900-02-28');
    assert.equal(typeof serialValue(60, 'date', false), 'symbol');
    assert.equal(serialValue(61, 'date', false), '1900-03-01');
    assert.equal(serialValue(0, 'date', true), '1904-01-01');
    assert.equal(serialValue(0.75, 'time', false), '18:00:00');
    assert.equal(serialValue(1.5, 'time', false), 1.5);
    assert.equal(typeof serialValue(-1, 'date', false), 'symbol');
    assert.equal(typeof serialValue(1e300, 'date', false), 'symbol');
    const made = await table(workbook({ sheet: sheetXml(row(inline('A1', 'Day')) + row(num('A2', 0, 1))), extra, replace: { 'xl/workbook.xml': { data: book('<sheet name="One" r:id="rId1"/>', '<workbookPr date1904="1"/>') } } }));
    assert.equal(made.preview[0]?.[0], '1904-01-01');
  });

  test('which number formats are dates', () => {
    assert.equal(formatKind('d-mmm-yy'), 'date');
    assert.equal(formatKind('mmm'), 'date');
    assert.equal(formatKind('h:mm AM/PM'), 'time');
    assert.equal(formatKind('[h]:mm'), 'number');
    assert.equal(formatKind('#,##0 "days"'), 'number');
    assert.equal(formatKind('[Red]0.00\\d'), 'number');
    assert.equal(formatKind('General'), 'number');
  });

  test('a sheet laid out with prefixes and absolute targets, no cell references', async () => {
    const data = '<x:worksheet xmlns:x="x"><x:sheetData><x:row><x:c t="str"><x:v>A</x:v></x:c><x:c t="str"><x:v>B</x:v></x:c></x:row><x:row/><x:row><x:c><x:v>1</x:v></x:c><x:c t="d"><x:v>2026-01-05</x:v></x:c></x:row></x:sheetData></x:worksheet>';
    const made = await table(workbook({ sheet: data, replace: { 'xl/_rels/workbook.xml.rels': { data: rels(relation('rId1', '/xl/worksheets/sheet1.xml')) } } }));
    assert.equal(made.rows, 1);
    assert.deepEqual(made.preview[0], ['1', '2026-01-05']);
  });

  test('blank rows and leading blank columns are left out, a late wide row widens the table', async () => {
    const data = sheetXml(`<row/>${row(inline('C3', 'A'))}<row r="900000"><c r="C900000"><v>1</v></c><c r="E900000"><v>2</v></c><c r="XFD900000" s="1"/></row>`);
    const made = await table(workbook({ sheet: data }), { read: { header: true } });
    assert.deepEqual(made.columns.map((c) => c.name), ['A', 'Column 2', 'Column 3']);
    assert.deepEqual(made.preview, [['1', '', '2']]);
    assert.equal(made.raggedRows, 0);
  });

  test('the sheets, visible first, with the size each says it has; a sheet that is gone', async () => {
    const bytes = workbook({
      extra: [
        { name: 'xl/worksheets/sheet2.xml', data: sheetXml(row(inline('A1', 'Two'))) },
        { name: 'xl/worksheets/sheet3.xml', data: sheetXml(row(inline('A1', 'Three')), '<dimension ref="B2:D11"/>') },
      ],
      replace: {
        'xl/workbook.xml': { data: book('<sheet name="Old" state="hidden" r:id="rId2"/><sheet name="One" r:id="rId1"/><sheet name="Three" r:id="rId3"/>') },
        'xl/_rels/workbook.xml.rels': { data: rels(relation('rId1', 'worksheets/sheet1.xml') + relation('rId2', 'worksheets/sheet2.xml') + relation('rId3', 'worksheets/sheet3.xml')) },
      },
    });
    const result = await read(bytes);
    assert.ok(result.ok);
    assert.equal(result.sheet, 'One');
    assert.deepEqual(result.sheets, [
      { name: 'One', hidden: false, rows: null, columns: null },
      { name: 'Three', hidden: false, rows: 10, columns: 3 },
      { name: 'Old', hidden: true, rows: null, columns: null },
    ]);
    const hidden = await read(bytes, { sheet: 'Old' });
    assert.ok(hidden.ok);
    assert.equal(hidden.parsed.rows[0]?.[0], 'Two');
    const gone = await read(bytes, { sheet: 'Sales' });
    assert.ok(!gone.ok);
    assert.equal(gone.sheets?.length, 3);
  });

  test('a file LibreOffice wrote', async () => {
    const file = fileURLToPath(new URL('./fixtures-xlsx/libreoffice.xlsx', import.meta.url));
    const result = await readXlsx(await openFileSource({ file, ino: 0 }), { name: 'libreoffice.xlsx' });
    assert.ok(result.ok, result.ok ? '' : result.refusal.message);
    assert.deepEqual(result.sheets.map((sheet) => sheet.name), ['Sales', 'Notes']);
    const typed = typeSourceTable(result.parsed);
    assert.ok(typed.ok);
    assert.deepEqual(typed.table.columns.map((c) => [c.name, c.type]), [['Region', 'text'], ['Day', 'date'], ['Units', 'number'], ['Double', 'number'], ['Paid', 'yesno']]);
    assert.deepEqual(typed.table.preview[0], ['North & East', '2026-03-01', '12', '24', 'true']);
    assert.equal(typed.table.columns[3]?.bad, 1);
  });

  test('the loop gets a turn while a long sheet is read', async () => {
    const rows = Array.from({ length: 12_000 }, (_, n) => row(num(`A${n + 1}`, n))).join('');
    let turns = 0;
    const yieldTurn = async (): Promise<void> => void (turns += 1);
    const result = await read(workbook({ sheet: sheetXml(rows) }), { yieldTurn });
    assert.ok(result.ok);
    assert.ok(turns >= 1, 'while parsing');
    const before = turns;
    await typeXlsxTable(result.parsed, undefined, yieldTurn);
    assert.ok(turns >= before + 5, 'while typing');
  });
});

// ---- what is refused ----

describe('hostile workbooks', () => {
  test('the limits are the DATA_XLSX_* limits', () => {
    assert.deepEqual({ ...XLSX_LIMITS }, {
      entries: limits.DATA_XLSX_ENTRIES_MAX,
      entryInflated: limits.DATA_XLSX_ENTRY_INFLATED_MAX,
      inflated: limits.DATA_XLSX_INFLATED_MAX,
      ratio: limits.DATA_XLSX_RATIO_MAX,
      sheets: limits.DATA_XLSX_SHEETS_MAX,
      xmlDepth: limits.DATA_XML_DEPTH_MAX,
      sharedStrings: limits.DATA_SHARED_STRINGS_MAX,
      sharedChars: limits.DATA_XLSX_SHARED_CHARS_MAX,
    });
  });

  test('not a workbook, an old or locked one, macros', async () => {
    await refused(Buffer.from('a,b\n1,2\n'), XLSX_NOT_WORKBOOK);
    await refused(zip([{ name: 'hello.txt', data: 'hi' }]), XLSX_NOT_WORKBOOK);
    await refused(workbook({ replace: { '[Content_Types].xml': { data: types('application/vnd.oasis.opendocument.text') } } }), XLSX_NOT_WORKBOOK);
    await refused(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), XLSX_OLD_OR_PASSWORD);
    await refused(workbook({ replace: { '[Content_Types].xml': { data: types('application/vnd.ms-excel.sheet.macroEnabled.main+xml') } } }), XLSX_MACROS);
    await refused(workbook({ replace: { 'xl/worksheets/sheet1.xml': { flags: 1 } } }), XLSX_PASSWORD);
    const big = workbook();
    const over = { name: 'book.xlsx', size: limits.DATA_FILE_BYTES_MAX + 1, read: async () => big, close: async () => undefined };
    const result = await readXlsx(over, { name: 'book.xlsx' });
    assert.ok(!result.ok);
    assert.equal(result.refusal.code, 'file-too-big');
  });

  test('zip64, duplicate names, damage', async () => {
    await refused(workbook({ replace: { 'xl/worksheets/sheet1.xml': { size: 0xffffffff } } }), XLSX_UNSUPPORTED);
    await refused(workbook({ extra: [{ name: 'XL/Workbook.xml', data: 'x' }] }), XLSX_DAMAGED);
    await refused(workbook({ replace: { 'xl/worksheets/sheet1.xml': { crc: 1 } } }), XLSX_DAMAGED);
    await refused(workbook().subarray(0, 200), XLSX_DAMAGED);
    // Two entries over the same bytes.
    await refused(workbook({ replace: { 'xl/workbook.xml': { offset: 0 } } }), XLSX_DAMAGED);
  });

  test('a declared size that lies, either way', async () => {
    const data = sheetXml(row(inline('A1', 'Name')));
    const short = await read(workbook({ sheet: data, replace: { 'xl/worksheets/sheet1.xml': { size: 10 } } }));
    assert.ok(!short.ok);
    assert.equal(short.refusal.message, XLSX_TOO_BIG.message);
    await refused(workbook({ sheet: data, replace: { 'xl/worksheets/sheet1.xml': { size: data.length + 10 } } }), XLSX_DAMAGED);
    // It says 10 bytes and holds 3 MiB: stopped by the count, long before the end.
    await refused(workbook({ sheet: ' '.repeat(3 * 1024 * 1024), replace: { 'xl/worksheets/sheet1.xml': { size: 10 } } }), XLSX_TOO_BIG);
  });

  test('every cap, one past it', async () => {
    await refused(workbook(), XLSX_TOO_BIG, { limits: { entries: 3 } });
    assert.ok((await read(workbook(), { limits: { entries: 4 } })).ok);
    const data = sheetXml(row(inline('A1', 'Name')));
    await refused(workbook({ sheet: data }), XLSX_TOO_BIG, { limits: { entryInflated: data.length - 1 } });
    const all = types().length + book('<sheet name="One" sheetId="1" r:id="rId1"/>').length + rels(relation('rId1', 'worksheets/sheet1.xml')).length + data.length;
    await refused(workbook({ sheet: data }), XLSX_TOO_BIG, { limits: { inflated: all - 1 } });
    assert.ok((await read(workbook({ sheet: data }), { limits: { inflated: all } })).ok);
    await refused(workbook({ sheet: sheetXml('<row/>'.repeat(400_000)) }), XLSX_TOO_BIG);
    const two = book('<sheet name="a" r:id="rId1"/><sheet name="b" r:id="rId1"/>');
    await refused(workbook({ replace: { 'xl/workbook.xml': { data: two } } }), XLSX_TOO_BIG, { limits: { sheets: 1 } });
    const strings = { extra: [{ name: 'xl/sharedStrings.xml', data: '<sst><si><t>abc</t></si><si><t>def</t></si></sst>' }] };
    await refused(workbook(strings), XLSX_TOO_BIG, { limits: { sharedStrings: 1 } });
    await refused(workbook(strings), XLSX_TOO_BIG, { limits: { sharedChars: 5 } });
    await refused(workbook(), XLSX_UNSAFE, { limits: { xmlDepth: 4 } });
  });

  test('too many columns, too many cells, a text too long', async () => {
    const wide = await read(workbook({ sheet: sheetXml(row(inline('GS1', 'x'))) }));
    assert.ok(wide.ok);
    assert.equal(wide.parsed.refusal?.code, 'too-many-columns');
    assert.equal(typeSourceTable(wide.parsed).ok, false);
    const sparse = `<row>${inline('A1', 'h')}${inline('GR1', 'h')}</row>${`<row>${num('GR2', 1)}</row>`.repeat(25_001)}`;
    const cells = await read(workbook({ sheet: sheetXml(sparse) }));
    assert.ok(cells.ok);
    assert.equal(cells.parsed.refusal?.code, 'too-many-cells');
    const long = await table(workbook({ sheet: sheetXml(row(inline('A1', 'h')) + row(inline('A2', 'y'.repeat(limits.DATA_CELL_CHARS_MAX + 1)))) }), { read: { header: true } });
    assert.equal(long.columns[0]?.bad, 1);
  });

  test('names and targets that point elsewhere are never opened', async () => {
    const opened: string[] = [];
    const extra = ['../xl/worksheets/sheet1.xml', 'xl/worksheets/../../evil.xml', '/etc/passwd', 'xl/vbaProject.bin', 'xl/externalLinks/externalLink1.xml'].map((name) => ({ name, data: '<a/>' }));
    assert.ok((await read(workbook({ extra }), { onEntry: (name) => opened.push(name) })).ok);
    assert.deepEqual(opened.sort(), ['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    for (const target of ['../../etc/passwd', 'worksheets/../sharedStrings.xml', '/xl/workbook.xml', 'file:///etc/passwd']) {
      await refused(workbook({ replace: { 'xl/_rels/workbook.xml.rels': { data: rels(relation('rId1', target)) } } }), XLSX_UNSUPPORTED);
    }
    const external = rels(relation('rId1', 'worksheets/sheet1.xml', ' TargetMode="External"'));
    await refused(workbook({ replace: { 'xl/_rels/workbook.xml.rels': { data: external } } }), XLSX_UNSUPPORTED);
  });

  test('a doctype, entities and broken XML', async () => {
    const lol = '<!DOCTYPE w [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><worksheet><sheetData/></worksheet>';
    await refused(workbook({ sheet: lol }), XLSX_UNSAFE);
    await refused(workbook({ sheet: '<worksheet><!ENTITY a "b"><sheetData/></worksheet>' }), XLSX_UNSAFE);
    await refused(workbook({ sheet: sheetXml(row(inline('A1', '&a;'))) }), XLSX_DAMAGED);
    await refused(workbook({ sheet: sheetXml(row(inline('A1', '&#xD800;'))) }), XLSX_DAMAGED);
    for (const broken of ['<worksheet><sheetData>', '<worksheet><sheetData></worksheet></sheetData>', '<worksheet><sheetData/></worksheet><worksheet/>', 'text', '', '<worksheet><!-- ', '<worksheet a="<"/>', '<worksheet a=1/>']) {
      await refused(workbook({ sheet: broken }), XLSX_DAMAGED);
    }
    await refused(workbook({ sheet: new Uint8Array([0x3c, 0x61, 0xff, 0xfe, 0x2f, 0x3e]) as unknown as string }), XLSX_DAMAGED);
  });

  test('deep nesting, too many attributes, a tag with no end in sight', async () => {
    await refused(workbook({ sheet: '<a>'.repeat(65) + '</a>'.repeat(65) }), XLSX_UNSAFE);
    const attrs = Array.from({ length: 65 }, (_, n) => `a${n}="1"`).join(' ');
    await refused(workbook({ sheet: `<worksheet ${attrs}><sheetData/></worksheet>` }), XLSX_UNSAFE);
    await refused(workbook({ sheet: `<worksheet a="${'q'.repeat(70_000)}"><sheetData/></worksheet>` }), XLSX_UNSAFE);
  });

  test('slow shapes stay quick, fed in tiny pieces', () => {
    const silent = { open() {}, close() {}, text() {} };
    const feed = (text: string, step: number): void => {
      const reader = new XmlReader(silent, 64);
      for (let at = 0; at < text.length; at += step) reader.push(text.slice(at, at + step));
      reader.end();
    };
    const started = performance.now();
    feed(`<a><!--${'-'.repeat(2_000_000)}--></a>`, 7);
    feed(`<a><![CDATA[${']'.repeat(2_000_000)}]]></a>`, 7);
    feed(`<a>${'x'.repeat(2_000_000)}</a>`, 7);
    feed(`<a>${'&amp;'.repeat(200_000)}</a>`, 7);
    feed(`<a b="${'>'.repeat(60_000)}"/>`, 7);
    assert.throws(() => feed(`<a>${'&'.repeat(200_000)}</a>`, 7), XlsxRefused);
    assert.ok(performance.now() - started < 10_000);
  });

  test('every split of a document reads the same', () => {
    const xml = '<?xml version="1.0"?><!-- c --><a x="1 > 0" y=\'&lt;\'><b>one &amp; &#65;<![CDATA[<two>]]></b><c/></a>';
    const events = (step: number): string => {
      const out: string[] = [];
      let text = '';
      const flush = (): void => {
        if (text !== '') out.push(`t:${text}`);
        text = '';
      };
      const reader = new XmlReader(
        {
          open: (name, attrs) => (flush(), void out.push(`<${name} ${[...attrs.values()].join('|')}`)),
          close: (name) => (flush(), void out.push(`>${name}`)),
          text: (piece) => void (text += piece),
        },
        64,
      );
      for (let at = 0; at < xml.length; at += step) reader.push(xml.slice(at, at + step));
      reader.end();
      return out.join(',');
    };
    const whole = events(xml.length);
    assert.equal(whole, '<a 1 > 0|<,<b ,t:one & A<two>,>b,<c ,>c,>a');
    for (let step = 1; step < 14; step += 1) assert.equal(events(step), whole, `step ${step}`);
  });

  test('a file on disk: a long sheet that was not picked is left part read, then the file is closed', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dc-xlsx-'));
    try {
      const file = path.join(dir, 'b.xlsx');
      const long = sheetXml(Array.from({ length: 30_000 }, (_, n) => row(num(`A${n + 1}`, Math.sin(n)))).join(''), '<dimension ref="A1:A30000"/>');
      await writeFile(
        file,
        workbook({
          extra: [{ name: 'xl/worksheets/sheet2.xml', data: long, stored: true }],
          replace: {
            'xl/workbook.xml': { data: book('<sheet name="One" r:id="rId1"/><sheet name="Long" r:id="rId2"/>') },
            'xl/_rels/workbook.xml.rels': { data: rels(relation('rId1', 'worksheets/sheet1.xml') + relation('rId2', 'worksheets/sheet2.xml')) },
          },
        }),
      );
      const result = await readXlsx(await openFileSource({ file, ino: 0 }), { name: 'b.xlsx' });
      assert.ok(result.ok);
      assert.equal(result.sheets[1]?.rows, 30_000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('a file on disk that is swapped is not read', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dc-xlsx-'));
    try {
      const file = path.join(dir, 'b.xlsx');
      await writeFile(file, workbook());
      await assert.rejects(openFileSource({ file, ino: 1 }));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
