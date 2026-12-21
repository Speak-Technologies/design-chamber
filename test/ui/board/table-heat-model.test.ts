// The heat colours' words and legend for a table (W2 "Heat map": cells that are not numbers are named in the menu,
// and a legend shows the min and max).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { cellName, heatFacts } from '../../../src/ui/model/board/table/table-heat.ts';

const table = (rows: unknown[][], heat: unknown): BoardItem => ({ id: 'tb', type: 'table', x: 0, y: 0, w: 300, h: 200, rows, heat }) as unknown as BoardItem;

test('a cell is named as a spreadsheet names it', () => {
  assert.equal(cellName({ r: 0, c: 0 }), 'A1');
  assert.equal(cellName({ r: 9, c: 25 }), 'Z10');
  assert.equal(cellName({ r: 0, c: 26 }), 'AA1');
  assert.equal(cellName({ r: 4, c: 29 }), 'AD5');
});

test('cells of the heat column that are not numbers are counted and named; blanks are not', () => {
  const item = table([['Week', 'Visits'], ['1', 1200], ['2', 'n/a'], ['3', ''], ['4', 'soon'], ['5', 2400]], { axis: 'col', index: 1, scale: 'green-red' });
  const facts = heatFacts(item);
  assert.equal(facts?.line, 'Column B');
  assert.equal(facts?.notNumbers, "3 cells aren’t numbers");
  assert.equal(facts?.named, 'B1, B3 and B5 are left without a colour.');
  assert.equal(facts?.min, '1,200');
  assert.equal(facts?.max, '2,400');
  assert.equal(facts?.colors.length, 3);
  assert.ok(facts?.colors.every((color) => /^#[0-9a-f]{6}$/.test(color)));
});

test('a heat row; one cell not a number; many named are cut short', () => {
  const row = table([['Q1', 10, 'x', 30]], { axis: 'row', index: 0, scale: 'red-green' });
  const facts = heatFacts(row);
  assert.equal(facts?.line, 'Row 1');
  assert.equal(facts?.notNumbers, "2 cells aren’t numbers");
  assert.equal(facts?.named, 'A1 and C1 are left without a colour.');
  const many = table([Array.from({ length: 9 }, (_, n) => (n < 7 ? `w${n}` : n))], { axis: 'row', index: 0, scale: 'green-red' });
  assert.equal(heatFacts(many)?.named, 'A1, B1, C1, D1 and 3 more are left without a colour.');
  const one = table([['a', 1, 2]], { axis: 'row', index: 0, scale: 'green-red' });
  assert.equal(heatFacts(one)?.notNumbers, "1 cell isn’t a number");
  assert.equal(heatFacts(one)?.named, 'A1 is left without a colour.');
});

test('every cell a number: no sentence; no numbers at all: no legend; no heat: nothing', () => {
  const all = heatFacts(table([[1, 2, 3]], { axis: 'row', index: 0, scale: 'green-red' }));
  assert.equal(all?.notNumbers, null);
  assert.equal(all?.named, null);
  assert.equal(all?.min, '1');
  const none = heatFacts(table([['a', 'b']], { axis: 'row', index: 0, scale: 'green-red' }));
  assert.equal(none?.min, null);
  assert.equal(none?.max, null);
  assert.deepEqual(none?.colors, []);
  assert.equal(heatFacts(table([[1]], undefined)), null);
});

test('the scale is read back for the menu, an unknown one as green to red', () => {
  assert.equal(heatFacts(table([[1, 2]], { axis: 'row', index: 0, scale: 'red-green' }))?.scale, 'red-green');
  assert.equal(heatFacts(table([[1, 2]], { axis: 'row', index: 0, scale: '#2f6fd6' }))?.scale, 'blue');
  assert.equal(heatFacts(table([[1, 2]], { axis: 'row', index: 0, scale: 'nonsense' }))?.scale, 'green-red');
});
