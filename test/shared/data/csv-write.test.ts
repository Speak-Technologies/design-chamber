// WP-D8 (documentation/specs/phase-4-data-technical.md AD-D19): the CSV writer. RFC 4180 with a BOM and CRLF, numbers
// raw, dates ISO, and the OWASP formula guard on every TEXT cell (the header row included) that starts with `=`, `+`,
// `-`, `@`, a tab or a carriage return; a typed number is never prefixed, so a negative number stays a number.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CSV_BOM, CSV_EOL, csvHeader, csvLine, csvText, csvValue, guardText, toCsv } from '../../../src/shared/data/csv-write.ts';
import { daysFromCivil } from '../../../src/shared/data/read/values.ts';

test('the file starts with a BOM, lines end CRLF, numbers are raw and dates ISO', () => {
  const csv = toCsv(
    [
      { name: 'region', type: 'text' },
      { name: 'day', type: 'date' },
      { name: 'at', type: 'datetime' },
      { name: 'revenue', type: 'number' },
      { name: 'paid', type: 'yesno' },
    ],
    [
      ['EU', daysFromCivil(2024, 2, 29), Date.UTC(2024, 0, 2, 3, 4, 5), 1234.5, true],
      [null, null, null, null, null],
    ],
  );
  assert.ok(csv.startsWith(CSV_BOM));
  assert.equal(csv, `${CSV_BOM}region,day,at,revenue,paid\r\nEU,2024-02-29,2024-01-02T03:04:05.000Z,1234.5,yes\r\n,,,,\r\n`);
  assert.equal(CSV_EOL, '\r\n');
});

test('text cells that start a formula get a leading quote mark, typed numbers never do', () => {
  for (const start of ['=', '+', '-', '@', '\t', '\r']) {
    assert.ok(guardText(`${start}1+1`).startsWith(`'${start}`), `guards ${JSON.stringify(start)}`);
  }
  assert.equal(csvValue('=HYPERLINK("http://x","y")', 'text'), `"'=HYPERLINK(""http://x"",""y"")"`);
  assert.equal(csvValue('-5', 'text'), "'-5");
  assert.equal(csvValue('@SUM(A1)', 'text'), "'@SUM(A1)");
  assert.equal(csvValue('+33 1 23', 'text'), "'+33 1 23");
  assert.equal(csvValue('\tcmd', 'text'), "'\tcmd");
  // A carriage return makes the cell quoted as well as guarded.
  assert.equal(csvValue('\rcmd', 'text'), `"'\rcmd"`);
  // A typed number: raw, a negative one stays a number.
  assert.equal(csvValue(-5, 'number'), '-5');
  assert.equal(csvValue(-0.25, 'percent'), '-0.25');
  assert.equal(csvValue(-1200, 'money'), '-1200');
  assert.equal(csvValue(-0, 'number'), '0');
  // Text in the middle is left alone.
  assert.equal(csvValue('a=b', 'text'), 'a=b');
  assert.equal(csvValue('', 'text'), '');
});

test('full-width formula starts are guarded too', () => {
  for (const start of ['\uff1d', '\uff0b', '\uff0d', '\uff20']) assert.ok(guardText(`${start}1`).startsWith("'"), start);
});

test('the header row is guarded and quoted like any text cell', () => {
  assert.equal(csvHeader([{ name: '=cmd|calc' }, { name: 'a,b' }, { name: 'plain' }]), `'=cmd|calc,"a,b",plain\r\n`);
});

test('quotes, commas, line breaks and a lone CR are quoted and escaped', () => {
  assert.equal(csvText('say "hi"'), '"say ""hi"""');
  assert.equal(csvText('a,b'), '"a,b"');
  assert.equal(csvText('a\nb'), '"a\nb"');
  assert.equal(csvText('a\rb'), '"a\rb"');
  assert.equal(csvText('a\r\nb'), '"a\r\nb"');
  assert.equal(csvLine(['1', '"x"']), '1,"x"\r\n');
});

test('a NUL is dropped, bidi controls and a long cell are kept as they are', () => {
  assert.equal(csvText('a\u0000b'), 'ab');
  // NUL first: dropped, then the guard still sees the formula.
  assert.equal(csvText('\u0000=1'), "'=1");
  const bidi = '\u202eevil\u202c';
  assert.equal(csvText(bidi), bidi);
  const long = 'x'.repeat(100_000);
  const written = csvText(`${long},`);
  assert.equal(written.length, 100_000 + 3);
  assert.ok(written.startsWith('"x') && written.endsWith(',"'));
});

test('a value of the wrong type for its column is written as text, guarded', () => {
  assert.equal(csvValue('=1', 'number'), "'=1");
  assert.equal(csvValue('-3', 'date'), "'-3");
  assert.equal(csvValue(true, 'text'), 'yes');
  assert.equal(csvValue(Number.NaN, 'number'), '');
  assert.equal(csvValue(Number.POSITIVE_INFINITY, 'number'), '');
});
