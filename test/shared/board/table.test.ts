// Tables (documentation/specs/phase-4-whiteboard.md "Tables"; technical §8 `table/`, §12 safe copy): spreadsheet
// paste and CSV within the caps, numbers as cells show them, heat map colours, formula-safe copy, and a paste into a
// table as board ops that `applyOps` takes.
// Mutations that must turn it red: drop the `'` guard for `-` or `@`; let a quoted field end at a tab; drop the row cap.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOARD_TABLE_CELLS_MAX, BOARD_TABLE_COLS_MAX, BOARD_TABLE_ROWS_MAX } from '../../../src/shared/limits.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { TableItem } from '../../../src/shared/board/schema.ts';
import { pasteOps, safeTsvCell, tableFromGrid, toSafeTsv } from '../../../src/shared/board/table/copy.ts';
import { heatColors, notNumbersSentence, tableHeat, textOnHeat } from '../../../src/shared/board/table/heat.ts';
import { cellOfText, looksLikeTsv, parseCsv, parseNumber, parseTsv } from '../../../src/shared/board/table/tsv.ts';

test('TSV from a spreadsheet: rows, quoted cells with tabs, line breaks and quotes, CRLF, the trailing break', () => {
  const text = 'Name\tNote\tScore\r\n"Ann"\t"two\tparts"\t12\r\nBo\t"line one\nline two"\t-3\r\nCy\t"say ""hi"""\t\r\n';
  assert.deepEqual(parseTsv(text), {
    rows: [
      ['Name', 'Note', 'Score'],
      ['Ann', 'two\tparts', '12'],
      ['Bo', 'line one\nline two', '-3'],
      ['Cy', 'say "hi"', ''],
    ],
    cut: false,
  });
  assert.deepEqual(parseTsv('a\tb\nc').rows, [['a', 'b'], ['c', '']], 'short rows are filled');
  assert.equal(looksLikeTsv('a\tb\nc\td\n'), true);
  assert.equal(looksLikeTsv('just a sentence'), false);
});

test('CSV: commas, semicolons, a BOM, quotes; formulas are text', () => {
  assert.deepEqual(parseCsv('﻿a,b,c\n1,"x,y",=SUM(A1:A9)\n').rows, [['a', 'b', 'c'], ['1', 'x,y', '=SUM(A1:A9)']]);
  assert.deepEqual(parseCsv('a;b\n1,5;2\n', ';').rows, [['a', 'b'], ['1,5', '2']]);
});

test('a BOM is not part of the first cell, in TSV as in CSV', () => {
  assert.deepEqual(parseTsv('\ufeffa\tb\n1\t2').rows, [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('\ufeffa,b').rows, [['a', 'b']]);
});

test('heat colours at the ends of the number range are colours, never NaN', () => {
  const { colors } = heatColors([-1e308, 0, 1e308], 'green-red');
  for (const color of colors) assert.match(color ?? '', /^#[0-9a-f]{6}$/);
  assert.equal(colors[0], heatColors([0, 1, 2], 'green-red').colors[0], 'the lowest is the low end');
  assert.equal(colors[2], heatColors([0, 1, 2], 'green-red').colors[2], 'the highest is the high end');
  assert.equal(colors[1], heatColors([0, 1, 2], 'green-red').colors[1], 'zero is the middle');
});

test('the caps: 200 rows, 30 columns, 5,000 cells, 1,000 characters a cell, and cut says so', () => {
  const tall = parseTsv(Array.from({ length: 250 }, (_, n) => `r${n}`).join('\n'));
  assert.equal(tall.rows.length, BOARD_TABLE_ROWS_MAX);
  assert.equal(tall.cut, true);
  const wide = parseTsv(Array.from({ length: 40 }, (_, n) => `c${n}`).join('\t'));
  assert.equal(wide.rows[0]?.length, BOARD_TABLE_COLS_MAX);
  assert.equal(wide.cut, true);
  const many = parseTsv(Array.from({ length: 200 }, () => Array.from({ length: 30 }, () => 'x').join('\t')).join('\n'));
  assert.ok(many.rows.length * (many.rows[0]?.length ?? 0) <= BOARD_TABLE_CELLS_MAX);
  assert.equal(many.cut, true);
  const long = parseTsv('y'.repeat(1500));
  assert.equal(long.rows[0]?.[0]?.length, 1000);
  assert.equal(long.cut, true);
  assert.equal(parseTsv('a\tb\n').cut, false);
});

test('numbers as cells show them', () => {
  const cases: [string, number | null][] = [
    ['12', 12],
    ['-3.5', -3.5],
    ['1,234.5', 1234.5],
    ['1.234,5', 1234.5],
    ['1 234', 1234],
    ['12%', 0.12],
    ['(40)', -40],
    ['$1,000', 1000],
    ['3 €', 3],
    ['−2', -2],
    ['1e3', 1000],
    ['0,5', 0.5],
    ['1.234.567', 1234567],
    ['abc', null],
    ['', null],
    ['12 apples', null],
    ['=1+1', null],
    ['1,23,4', null],
  ];
  for (const [text, value] of cases) assert.equal(parseNumber(text), value, text);
  assert.equal(cellOfText('12'), 12);
  assert.equal(cellOfText('007'), '007');
  assert.equal(cellOfText('1,234'), '1,234');
  assert.equal(cellOfText('=SUM(A1)'), '=SUM(A1)');
});

test('heat map: low to high on each scale; non-numbers left out and counted', () => {
  const line = [10, '20', 'n/a', '', null, 30];
  const green = heatColors(line, 'green-red');
  assert.equal(green.min, 10);
  assert.equal(green.max, 30);
  assert.equal(green.colors[0], '#63be7b');
  assert.equal(green.colors[5], '#f8696b');
  assert.equal(green.colors[1], '#ffeb84', 'the middle is the middle stop');
  assert.deepEqual([green.colors[2], green.colors[3], green.colors[4]], [null, null, null]);
  assert.equal(green.notNumbers, 1, 'blank cells are not counted');
  assert.equal(heatColors(line, 'red-green').colors[0], '#f8696b');
  const blue = heatColors([1, 2], '#3366ff');
  assert.equal(blue.colors[1], '#3366ff');
  assert.notEqual(blue.colors[0], '#3366ff');
  assert.equal(heatColors([5, 5], 'green-red').colors[0], '#ffeb84', 'all equal is the middle');
  assert.equal(heatColors([1, 2], 'blue', { colorOf: (name) => (name === 'blue' ? '#0000ff' : null) }).colors[1], '#0000ff');
  assert.equal(notNumbersSentence(3), "3 cells aren't numbers");
  assert.equal(notNumbersSentence(0), null);
  assert.equal(textOnHeat('#63be7b'), 'dark');
  assert.equal(textOnHeat('#102030'), 'light');
  const table: Pick<TableItem, 'rows' | 'heat'> = { rows: [['a', 'b'], [1, 2], [3, 4]], heat: { axis: 'col', index: 1, scale: 'green-red' } };
  assert.deepEqual(tableHeat(table)?.colors, [null, '#63be7b', '#f8696b']);
});

test('safe copy: a cell starting with = + - @ tab or CR is text; quotes and breaks are quoted; numbers stay numbers', () => {
  for (const text of ['=HYPERLINK("http://evil.example","x")', '+1', '-1+2', '@SUM(A1)', '\tx', '\rx']) {
    assert.ok(safeTsvCell(text).replace(/^"/, '').startsWith("'"), JSON.stringify(text));
  }
  assert.equal(safeTsvCell(-5), '-5');
  assert.equal(safeTsvCell('plain'), 'plain');
  assert.equal(safeTsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(safeTsvCell('two\nlines'), '"two\nlines"');
  assert.equal(safeTsvCell({ text: { blocks: [{ type: 'p', runs: [{ t: '=1+1' }] }] } }), "'=1+1");
  const rows = [['a', 'b', 'c'], [1, '=2', null], ['x', 'y', 'z']];
  assert.equal(toSafeTsv(rows), "a\tb\tc\n1\t'=2\t\nx\ty\tz\n");
  assert.equal(toSafeTsv(rows, { r0: 1, c0: 1, r1: 2, c1: 2 }), "'=2\t\ny\tz\n");
  // What safe copy writes reads back as the same texts (with the guard).
  assert.deepEqual(parseTsv(toSafeTsv([['two\tparts', 'x']])).rows, [['two\tparts', 'x']]);
});

test('a pasted range makes a table; a dropped CSV gets a header row', () => {
  assert.deepEqual(tableFromGrid(parseTsv('a\t1\nb\t2\n')), { rows: [['a', 1], ['b', 2]] });
  assert.deepEqual(tableFromGrid(parseCsv('n,v\nx,3\n'), { header: true }), { rows: [['n', 'v'], ['x', 3]], header: { row: true } });
});

test('paste into a table fills from the cell and grows it, through applyOps', () => {
  const board = parseBoard(
    JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'P', items: [{ id: 'tb_1', type: 'table', x: 0, y: 0, w: 300, h: 100, rows: [['a', 'b'], ['c', 'd']] }] }] }),
  );
  assert.ok(board.ok);
  const table = board.board.pages[0]?.items[0] as TableItem;
  const { ops, cut } = pasteOps(table, { r: 1, c: 1 }, parseTsv('1\t2\t3\n4\t5\t6\n'));
  assert.equal(cut, false);
  const after = applyOps(board.board, ops).board.pages[0]?.items[0] as TableItem;
  assert.deepEqual(after.rows, [
    ['a', 'b', '', ''],
    ['c', 1, 2, 3],
    ['', 4, 5, 6],
  ]);
  // Pasting the same again changes nothing.
  assert.deepEqual(pasteOps(after, { r: 1, c: 1 }, parseTsv('1\t2\t3\n4\t5\t6\n')).ops, []);
});

test('paste never grows a table past the caps', () => {
  const rows = Array.from({ length: 190 }, () => Array.from({ length: 20 }, () => ''));
  const { ops, cut } = pasteOps({ id: 'tb_1', rows }, { r: 189, c: 19 }, parseTsv(Array.from({ length: 30 }, () => Array.from({ length: 20 }, () => '1').join('\t')).join('\n')));
  assert.equal(cut, true);
  let height = 190;
  let width = 20;
  for (const op of ops) {
    if (op.op === 'rows') height += op.insert;
    if (op.op === 'cols') width += op.insert;
  }
  assert.ok(height <= BOARD_TABLE_ROWS_MAX && width <= BOARD_TABLE_COLS_MAX && height * width <= BOARD_TABLE_CELLS_MAX, `${height} x ${width}`);
});
