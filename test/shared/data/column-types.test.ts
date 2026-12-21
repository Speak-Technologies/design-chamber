// Column types and value parsing (phase-4-data-technical.md AD-D4 step 6, §17 row 3): number against decimal comma,
// percent, money, date order by evidence, date-only values that never shift across time zones, and "N/A" as a blank
// that is counted, never 0. (`test/shared/data/types.test.ts` is T0-D's test of the domain types.)
// Mutation that must turn it red: store dates as milliseconds at local midnight.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decideDateOrder, decideDecimal, inferColumn } from '../../../src/shared/data/read/infer.ts';
import { localeDateOrderOf } from '../../../src/shared/data/read/locale-order.ts';
import { civilFromDays, daysFromCivil, isoOfDay, parseDate, parseDateTime, parseMoney, parseNumber, parsePercent } from '../../../src/shared/data/read/values.ts';
import { readOk, rowsOf } from './read-helpers.ts';

test('numbers with a decimal point: signs, grouping, fractions, exponents, accounting brackets', () => {
  const cases: [string, number | null][] = [
    ['12', 12], ['-12', -12], ['+3.5', 3.5], ['\u22124', -4], ['0', 0], ['0.25', 0.25], ['.5', 0.5], ['1,234', 1234], ['1,234,567.89', 1234567.89],
    ['1e3', 1000], ['2.5E-2', 0.025], ['(1,200)', -1200], ['  7  ', 7],
    ['0123', null], ['1,23', null], ['1,2345', null], ['12,34.5', null], ['1.', null], ['e5', null], ['--1', null], ['1e999', null], ['NaN', null], ['Infinity', null], ['0x10', null], ['', null], ['1 234', null],
  ];
  for (const [text, want] of cases) assert.equal(parseNumber(text, '.'), want, text);
});

test('numbers with a decimal comma: dots and spaces group', () => {
  const cases: [string, number | null][] = [['12,5', 12.5], ['1.234,5', 1234.5], ['1 234,5', 1234.5], ['1\u00a0234', 1234], ['12.000', 12000], ['-0,75', -0.75], ['1.5', null], ['1.23,4', null]];
  for (const [text, want] of cases) assert.equal(parseNumber(text, ','), want, text);
});

test('the decimal mark is a comma only for a semicolon file with comma evidence and no point evidence', () => {
  assert.equal(decideDecimal([['1.234,5'], ['12,5']], ';'), ',');
  assert.equal(decideDecimal([['12,5'], ['1,234.5']], ';'), '.', 'one value like 1,234.5 keeps the point');
  assert.equal(decideDecimal([['12,5']], ','), '.', 'only a semicolon file can have decimal commas');
  assert.equal(decideDecimal([['1,234']], ';'), '.', '1,234 is grouping, not evidence');
  assert.equal(decideDecimal([['€ 12,50']], ';'), ',', 'a currency mark around the number still counts');
});

test('percent: 12% is 0.12, with either decimal mark', () => {
  assert.equal(parsePercent('12%', '.'), 0.12);
  assert.equal(parsePercent('-3.5 %', '.'), -0.035);
  assert.equal(parsePercent('7,5%', ','), 0.075);
  assert.equal(parsePercent('12', '.'), null);
  assert.equal(parsePercent('%', '.'), null);
});

test('money: a symbol or an ISO code, before or after, with signs and brackets', () => {
  const cases: [string, { value: number; currency: string } | null][] = [
    ['$3.50', { value: 3.5, currency: 'USD' }], ['-$12', { value: -12, currency: 'USD' }], ['$-12', { value: -12, currency: 'USD' }], ['($1,200.00)', { value: -1200, currency: 'USD' }],
    ['€ 12', { value: 12, currency: 'EUR' }], ['12 €', { value: 12, currency: 'EUR' }], ['£5', { value: 5, currency: 'GBP' }], ['R$ 10', { value: 10, currency: 'BRL' }],
    ['USD 99', { value: 99, currency: 'USD' }], ['99 JPY', { value: 99, currency: 'JPY' }], ['EUR12.5', { value: 12.5, currency: 'EUR' }],
    ['ABC 12', null], ['$', null], ['USD', null], ['--$5', null], ['$abc', null], ['12', null],
  ];
  for (const [text, want] of cases) assert.deepEqual(parseMoney(text, '.'), want, text);
});

test('a column takes the type 90% of its values fit; blanks and N/A do not vote', () => {
  const context = { decimal: '.', dateOrder: 'mdy' } as const;
  assert.deepEqual(inferColumn(['yes', 'No', 'TRUE', 'false'], context), { type: 'yesno' });
  assert.deepEqual(inferColumn(['12%', '5%', null, ''], context), { type: 'percent' });
  assert.deepEqual(inferColumn(['$1', '$2.50', '3'], context), { type: 'money', currency: 'USD' });
  assert.deepEqual(inferColumn(['$1', '€2'], context), { type: 'text' }, 'two currencies are not one money column');
  assert.deepEqual(inferColumn(['1', '2', '3', 'N/A'], context), { type: 'number' });
  assert.deepEqual(inferColumn(['2024-01-01', '2024-02-01'], context), { type: 'date' });
  assert.deepEqual(inferColumn(['2024-01-01T10:00:00Z', '2024-01-02T11:00:00+02:00'], context), { type: 'datetime' });
  assert.deepEqual(inferColumn(['2024-01-01T10:00:00', '2024-01-02'], context), { type: 'datetime', noTimeZone: true });
  assert.deepEqual(inferColumn(['00123', '01234', '10001'], context), { type: 'text' }, 'codes with leading zeros stay text');
  assert.deepEqual(inferColumn(['1', '2', 'three', 'four'], context), { type: 'text' });
  assert.deepEqual(inferColumn(['N/A', '', null], context), { type: 'text' });
});

test('an ID of digits past 2^53 is never a rounded number: the column stays text, the text exactly as written (mutation: drop the safe-integer test)', async () => {
  const context = { decimal: '.', dateOrder: 'mdy' } as const;
  assert.deepEqual(inferColumn(['1234567890123456789', '1234567890123456790', '9007199254740993'], context), { type: 'text' });
  assert.deepEqual(inferColumn(['9007199254740991', '12'], context), { type: 'number' }, 'the largest safe integer is still a number');
  assert.deepEqual(inferColumn(['-9007199254740992', '12'], context), { type: 'text' }, 'a sign does not make it safe');
  assert.deepEqual(inferColumn(['1', '2', '1234567890123456789'], context), { type: 'text' }, 'one huge ID among small numbers keeps the column text');
  assert.equal(parseNumber('9007199254740991', '.'), 9007199254740991);
  for (const text of ['9007199254740992', '-9007199254740993', '+12345678901234567890', '(12345678901234567890)']) assert.equal(parseNumber(text, '.'), null, text);
  assert.equal(parseNumber('12345678901234567890', ','), null, 'a decimal-comma file too');
  // Decimals, grouping and exponents are read as they were.
  assert.equal(parseNumber('12345678901234567890.5', '.'), 12345678901234567890.5);
  assert.equal(parseNumber('1,234,567,890,123,456,789', '.'), 1234567890123456789);
  assert.equal(parseNumber('1e20', '.'), 1e20);
  const table = await readOk('ids.csv', 'id,n\n1234567890123456789,1\n1234567890123456790,2\n');
  assert.equal(table.columns[0]?.type, 'text');
  assert.equal(table.columns[0]?.bad, 0);
  assert.deepEqual(rowsOf(table).map((row) => row[0]), ['1234567890123456789', '1234567890123456790']);
});

test('"N/A" in a number column is blank and counted, never 0', async () => {
  const table = await readOk('a.csv', 'n\n1\n2\nN/A\n4\n');
  assert.equal(table.columns[0]?.type, 'number');
  assert.deepEqual(rowsOf(table).map((row) => row[0]), [1, 2, null, 4]);
  assert.equal(table.columns[0]?.bad, 1);
  assert.deepEqual(table.columns[0]?.badRows, [2]);
  // An empty cell is missing, not bad.
  const blank = await readOk('b.csv', 'n,m\n1,a\n,b\n3,c\n');
  assert.equal(blank.columns[0]?.bad, 0);
  assert.equal(rowsOf(blank)[1]?.[0], null);
});

test('slash dates: day first when a first field is over 12, month first when a second one is, else the computer', () => {
  assert.equal(decideDateOrder([['13/01/2024'], ['02/03/2024']], 'mdy'), 'dmy');
  assert.equal(decideDateOrder([['01/13/2024'], ['02/03/2024']], 'dmy'), 'mdy');
  assert.equal(decideDateOrder([['01/02/2024']], 'dmy'), 'dmy');
  assert.equal(decideDateOrder([['01/02/2024']], 'mdy'), 'mdy');
  assert.equal(decideDateOrder([['2024-01-02']], 'mdy'), null, 'no slash dates: nothing to decide');
});

test("the computer's date order from its locale: day first unless the month comes before the day; a year-first locale by its month and day", () => {
  for (const locale of ['en-GB', 'de-DE', 'fr-FR', 'es-ES', 'en-AU']) assert.equal(localeDateOrderOf(locale), 'dmy', locale);
  for (const locale of ['en-US', 'ja-JP', 'zh-CN', 'ko-KR', 'sv-SE']) assert.equal(localeDateOrderOf(locale), 'mdy', locale);
  for (const locale of ['xx-YY', '', 'not a tag']) assert.equal(localeDateOrderOf(locale), null, locale);
});

test('dates read as the order says, and impossible dates are not dates', () => {
  assert.equal(isoOfDay(parseDate('02/03/2024', 'dmy') ?? 0), '2024-03-02');
  assert.equal(isoOfDay(parseDate('02/03/2024', 'mdy') ?? 0), '2024-02-03');
  assert.equal(isoOfDay(parseDate('2024/3/2', 'dmy') ?? 0), '2024-03-02', 'a year first is always year, month, day');
  assert.equal(isoOfDay(parseDate('31.12.2024', 'dmy') ?? 0), '2024-12-31');
  assert.equal(parseDate('2023-02-29', 'mdy'), null);
  assert.equal(isoOfDay(parseDate('2024-02-29', 'mdy') ?? 0), '2024-02-29');
  assert.equal(parseDate('13/13/2024', 'dmy'), null);
  assert.equal(parseDate('2024-1-1', 'mdy'), null);
});

test('a file with day-first dates reads them all with that order', async () => {
  const table = await readOk('a.csv', 'when,n\n05/01/2024,1\n25/12/2024,2\n');
  assert.equal(table.dateOrder, 'dmy');
  assert.deepEqual(rowsOf(table).map((row) => isoOfDay(row[0] as number)), ['2024-01-05', '2024-12-25']);
});

test('civil day numbers round trip from year 1 to 9999', () => {
  for (const [y, m, d] of [[1970, 1, 1], [1969, 12, 31], [2000, 2, 29], [1900, 3, 1], [1, 1, 1], [9999, 12, 31], [2024, 12, 31]] as const) {
    assert.deepEqual(civilFromDays(daysFromCivil(y, m, d)), { year: y, month: m, day: d });
  }
  assert.equal(daysFromCivil(1970, 1, 1), 0);
  assert.equal(daysFromCivil(2024, 1, 5), 19727);
});

test('a date-only value never shifts a day, in the zones furthest ahead and behind', async () => {
  const before = process.env.TZ;
  try {
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC', 'America/St_Johns']) {
      process.env.TZ = zone;
      const table = await readOk('a.csv', 'when\n2024-01-05\n03/10/2024\n2024-12-31\n');
      assert.deepEqual(rowsOf(table).map((row) => isoOfDay(row[0] as number)), ['2024-01-05', '2024-03-10', '2024-12-31'], zone);
      assert.equal(parseDate('2024-01-05', 'mdy'), 19727, zone);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test('date and time: an offset makes an instant; none is a wall time stored as UTC', () => {
  assert.deepEqual(parseDateTime('2024-01-05T10:30:00Z'), { ms: Date.UTC(2024, 0, 5, 10, 30), offset: true });
  assert.deepEqual(parseDateTime('2024-01-05T10:30:00+02:00'), { ms: Date.UTC(2024, 0, 5, 8, 30), offset: true });
  assert.deepEqual(parseDateTime('2024-01-05 10:30'), { ms: Date.UTC(2024, 0, 5, 10, 30), offset: false });
  assert.deepEqual(parseDateTime('2024-01-05T10:30:15.250-0530'), { ms: Date.UTC(2024, 0, 5, 16, 0, 15, 250), offset: true });
  assert.equal(parseDateTime('2024-01-05T24:00'), null);
  assert.equal(parseDateTime('2024-02-30T10:00'), null);
});

test('cells that look like spreadsheet formulas stay inert text', async () => {
  const table = await readOk('a.csv', 'f\n=1+1\n@SUM(A1)\n+x\n-x\n=HYPERLINK("http://example.com")\n');
  assert.equal(table.columns[0]?.type, 'text');
  assert.deepEqual(rowsOf(table).map((row) => row[0]), ['=1+1', '@SUM(A1)', '+x', '-x', '=HYPERLINK("http://example.com")']);
});

test("the agent's column types win over inference; a value that does not fit is a bad value", async () => {
  const table = await readOk('a.csv', 'code,amount\n00123,5\n00456,x\n', { columns: [{ name: 'Code', type: 'text' }, { name: 'amount', type: 'money', currency: 'EUR' }] });
  assert.deepEqual(table.columns.map((column) => [column.type, column.bad]), [['text', 0], ['money', 1]]);
  assert.deepEqual(rowsOf(table), [['00123', 5], ['00456', null]]);
  const strict = await readOk('b.csv', 'price\n€5\n$6\n7\n', { columns: [{ name: 'price', type: 'money', currency: 'EUR' }] });
  assert.deepEqual(rowsOf(strict).map((row) => row[0]), [5, null, 7], 'another currency does not fit');
});

test('a bare number in a percent column read off the text is a bad value, never 500%', async () => {
  const lines = ['rate', ...Array.from({ length: 19 }, (_, n) => `${n + 1}%`), '5'];
  const table = await readOk('a.csv', `${lines.join('\n')}\n`);
  assert.equal(table.columns[0]?.type, 'percent');
  assert.equal(table.store.row(18)[0], 0.19);
  assert.equal(table.store.row(19)[0], null, 'the bare 5 is blank');
  assert.equal(table.columns[0]?.bad, 1);
});

test('a percent column the agent named keeps plain numbers as fractions, and so do JSON numbers', async () => {
  const hinted = await readOk('a.csv', 'rate\n12%\n0.05\n', { columns: [{ name: 'rate', type: 'percent' }] });
  assert.deepEqual([hinted.store.row(0)[0], hinted.store.row(1)[0], hinted.columns[0]?.bad], [0.12, 0.05, 0]);
  const json = await readOk('a.json', JSON.stringify([...Array.from({ length: 19 }, (_, n) => ({ rate: `${n + 1}%` })), { rate: 0.05 }]));
  assert.equal(json.columns[0]?.type, 'percent');
  assert.deepEqual([json.store.row(19)[0], json.columns[0]?.bad], [0.05, 0]);
});
