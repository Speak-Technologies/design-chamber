// The delimited-text reader (phase-4-data-technical.md AD-D4 steps 3 and 4, §17 row 1): delimiters, quotes, line ends,
// the unclosed quote sentence, giant fields and header detection.
// Mutation that must turn it red: treat `""` inside a quoted field as the end of the field.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CsvTokenizer, detectDelimiter } from '../../../src/shared/data/read/csv.ts';
import { OVERLONG, type Cell } from '../../../src/shared/data/read/table-builder.ts';
import { DATA_CELL_CHARS_MAX } from '../../../src/shared/limits.ts';
import { chunks, readOk, readRefused, rowsOf, utf8 } from './read-helpers.ts';

/** The records the tokenizer gives for `text`, fed in pieces of `size` characters. */
const tokens = (text: string, delimiter: ',' | ';' | '\t' | '|' = ',', size = text.length || 1): Cell[][] => {
  const rows: Cell[][] = [];
  const tokenizer = new CsvTokenizer(delimiter, (fields) => {
    rows.push(fields);
    return null;
  });
  for (let at = 0; at < text.length; at += size) assert.equal(tokenizer.push(text.slice(at, at + size)), null);
  assert.equal(tokenizer.end(), null);
  return rows;
};

test('comma, semicolon, tab and pipe files are each detected and split', async () => {
  for (const [delimiter, name] of [[',', 'comma'], [';', 'semicolon'], ['\t', 'tab'], ['|', 'pipe']] as const) {
    const text = ['city', 'people', 'founded'].join(delimiter) + '\n' + ['Leeds', '812000', '1207'].join(delimiter) + '\n' + ['York', '202000', '71'].join(delimiter) + '\n';
    assert.equal(detectDelimiter(text), delimiter, name);
    const table = await readOk(`${name}.csv`, text);
    assert.equal(table.delimiter, delimiter, name);
    assert.deepEqual(table.columns.map((column) => column.name), ['city', 'people', 'founded'], name);
    assert.deepEqual(rowsOf(table), [['Leeds', 812000, 1207], ['York', 202000, 71]], name);
  }
});

test('a tie goes comma, then semicolon, then tab, then pipe', () => {
  assert.equal(detectDelimiter('a,b;c\n1,2;3\n'), ',');
  assert.equal(detectDelimiter('a;b\tc\n1;2\t3\n'), ';');
  assert.equal(detectDelimiter('a\tb|c\n1\t2|3\n'), '\t');
  assert.equal(detectDelimiter('just words\nmore words\n'), ',');
});

test('mixed delimiters: the one most lines agree on wins, commas inside quotes do not vote', () => {
  const text = 'name;note\n"Smith, J";"a, b, c"\n"Jones, K";"d, e"\nLee;plain\n';
  assert.equal(detectDelimiter(text), ';');
  // Commas in the text of an unquoted note still lose to the consistent semicolons.
  assert.equal(detectDelimiter('a;b\n1;x, y, z\n2;p\n3;q, r\n'), ';');
});

test('.tsv forces the tab even when commas would win', async () => {
  const table = await readOk('data.tsv', 'a,b\tc\n1,2\t3\n4,5\t6\n');
  assert.equal(table.delimiter, '\t');
  assert.deepEqual(table.columns.map((column) => column.name), ['a,b', 'c']);
});

test('quoted fields hold the delimiter, doubled quotes and line breaks', () => {
  assert.deepEqual(tokens('"a ""quoted"" word",b\n'), [['a "quoted" word', 'b']]);
  assert.deepEqual(tokens('"x,y",z\n'), [['x,y', 'z']]);
  assert.deepEqual(tokens('"line one\nline two",b\n"crlf\r\ninside",c\n'), [['line one\nline two', 'b'], ['crlf\r\ninside', 'c']]);
  assert.deepEqual(tokens('"",""""\n'), [['', '"']]);
  // A quote that is not at the start of a field is just a character.
  assert.deepEqual(tokens('5" pipe,b\n'), [['5" pipe', 'b']]);
  // Text after a closing quote is kept, as most spreadsheets do.
  assert.deepEqual(tokens('"abc"def,g\n'), [['abcdef', 'g']]);
});

test('CRLF, LF and CR all end a record, and a file without a final line end keeps its last record', () => {
  const want = [['a', 'b'], ['1', '2'], ['3', '4']];
  assert.deepEqual(tokens('a,b\r\n1,2\r\n3,4\r\n'), want);
  assert.deepEqual(tokens('a,b\n1,2\n3,4\n'), want);
  assert.deepEqual(tokens('a,b\r1,2\r3,4\r'), want);
  assert.deepEqual(tokens('a,b\n1,2\n3,4'), want);
  assert.deepEqual(tokens('a,b\r\n\r\n1,2\n\n3,4\n'), want, 'blank lines are skipped');
});

test('the result is the same however the text is cut into pieces', () => {
  const text = 'h1,"h,2",h3\r\n"a ""b""\r\nc",d,\r\n,,\r\n"x"\r\n';
  const whole = tokens(text);
  for (let size = 1; size <= 7; size += 1) assert.deepEqual(tokens(text, ',', size), whole, `pieces of ${size}`);
});

test('an unclosed quote refuses the file and names the line it starts on', async () => {
  assert.equal((await readRefused('a.csv', 'x,y\n1,2\n3,"never closed\n4,5\n')).message, 'An unclosed quote starts on line 3.');
  assert.equal((await readRefused('a.csv', '"open')).message, 'An unclosed quote starts on line 1.');
  // Line breaks inside an earlier quoted field still count as lines.
  assert.equal((await readRefused('a.csv', 'x\n"two\nlines"\n"three\r\nmore\n')).message, 'An unclosed quote starts on line 4.');
});

test('a field over the cell cap is never held: it is a bad value, blank and counted', async () => {
  const long = 'x'.repeat(DATA_CELL_CHARS_MAX + 1);
  assert.deepEqual(tokens(`a,${long},c\n`), [['a', OVERLONG, 'c']]);
  assert.deepEqual(tokens(`"${'y'.repeat(DATA_CELL_CHARS_MAX)}"\n`), [['y'.repeat(DATA_CELL_CHARS_MAX)]], 'exactly the cap is kept');
  const table = await readOk('big.csv', `name,note\nfirst,${long}\nsecond,short\n`);
  assert.deepEqual(rowsOf(table), [['first', null], ['second', 'short']]);
  assert.equal(table.columns[1]?.bad, 1);
  assert.deepEqual(table.columns[1]?.badRows, [0]);
});

test('header detection: a text row over numbers or dates is a header, and sure', async () => {
  const sure = await readOk('a.csv', 'region,sales\nNorth,10\nSouth,20\n');
  assert.equal(sure.header, true);
  assert.equal(sure.headerSure, true);
  // All text everywhere: no evidence, so the preview asks; the default is yes.
  const unsure = await readOk('b.csv', 'alpha,beta\ngamma,delta\n');
  assert.deepEqual([unsure.header, unsure.headerSure], [true, false]);
  // A number in the first row is not a header name: still the default, not sure.
  const numeric = await readOk('c.csv', '1,2\n3,4\n');
  assert.deepEqual([numeric.header, numeric.headerSure], [true, false]);
  // The user's choice wins.
  const chosen = await readOk('d.csv', '1,2\n3,4\n', { read: { header: false } });
  assert.equal(chosen.header, false);
  assert.deepEqual(chosen.columns.map((column) => column.name), ['Column 1', 'Column 2']);
  assert.deepEqual(rowsOf(chosen), [[1, 2], [3, 4]]);
});

test('duplicate and empty names: "name (2)" and "Column N", and the renamed ones are listed', async () => {
  const table = await readOk('a.csv', 'Region,,region,Region (2),\n1,2,3,4,5\n');
  assert.deepEqual(table.columns.map((column) => column.name), ['Region', 'Column 2', 'region (3)', 'Region (2)', 'Column 5']);
  assert.deepEqual(table.duplicateNames, ['region (3)']);
});

test('names lose control, bidi and invisible characters and are cut to 120', async () => {
  const table = await readOk('a.csv', `"Na\u202eme\u200b",${'L'.repeat(200)},"two\nlines"\n1,2,3\n`);
  assert.deepEqual(table.columns.map((column) => column.name), ['Name', 'L'.repeat(120), 'two lines']);
});

test('ragged rows are kept: missing fields blank and counted, extra fields dropped', async () => {
  const table = await readOk('a.csv', 'a,b,c\n1,2,3\n4\n5,6,7,8,9\n');
  assert.deepEqual(rowsOf(table), [[1, 2, 3], [4, null, null], [5, 6, 7]]);
  assert.equal(table.raggedRows, 2);
  assert.equal(table.columns[1]?.bad, 1);
  assert.equal(table.columns[2]?.bad, 1);
});

test('a CSV split into chunks at every awkward place reads the same', async () => {
  const text = 'name,amount\r\n"Smith, ""J""",1.5\r\n"two\r\nlines",2\r\n';
  const whole = rowsOf(await readOk('a.csv', text));
  for (const size of [1, 2, 3, 5]) assert.deepEqual(rowsOf(await readOk('a.csv', chunks(utf8(text), size))), whole, `chunks of ${size}`);
});

test('the preview holds the first 20 rows as text, cells cut', async () => {
  const lines = ['n,text', ...Array.from({ length: 30 }, (_, n) => `${n},${'w'.repeat(n === 0 ? 300 : 3)}`)];
  const table = await readOk('a.csv', lines.join('\n'));
  assert.equal(table.preview.length, 20);
  assert.deepEqual(table.preview[1], ['1', 'www']);
  assert.equal(table.preview[0]?.[1]?.length, 200);
  assert.ok(table.preview[0]?.[1]?.endsWith('...'));
});
