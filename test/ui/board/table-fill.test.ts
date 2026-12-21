// Cell colours in the table tool (W2 "Tables": cell colours from the block palette): what the colour control shows
// for a range (one colour, none, or mixed), the one-step change for a range (500 cells in one `cells` op, and its
// inverse gives every cell back in its exact form), the whole table, the words a screen reader hears, and the heat
// legend's note on cells that keep their own colour.
// Mutations that must turn it red: call a range of one colour and no colour "mixed"; split the change into one op a
// cell; drop the note on coloured cells in a heat line.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyOps, applyWithInverse } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { allCells, cellLabel, fillRangeOps, fillSentence, rangeFill, setCellOps, clearOps } from '../../../src/ui/model/board/table/table-edit.ts';
import { heatFacts } from '../../../src/ui/model/board/table/table-heat.ts';

const table = (rows: unknown[][], extra: Record<string, unknown> = {}): BoardItem => ({ id: 'tb', type: 'table', x: 0, y: 0, w: 300, h: 200, rows, ...extra }) as unknown as BoardItem;
const fileOf = (item: BoardItem): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [item] }] }) as BoardFile;

test('the control shows the range’s colour, no colour, or mixed', () => {
  const item = table([[{ text: 'a', fill: 'green' }, { text: 'b', fill: 'green' }], ['c', { text: 'd', fill: 'pink' }]]);
  assert.equal(rangeFill(item, { r0: 0, c0: 0, r1: 0, c1: 1 }), 'green');
  assert.equal(rangeFill(item, { r0: 1, c0: 0, r1: 1, c1: 0 }), null);
  assert.equal(rangeFill(item, { r0: 0, c0: 0, r1: 1, c1: 1 }), 'mixed');
  assert.equal(rangeFill(item, { r0: 0, c0: 1, r1: 1, c1: 1 }), 'mixed');
  // A name off the palette reads as no colour (it is never drawn).
  assert.equal(rangeFill(table([[{ text: 'x', fill: 'url(evil)' }]]), { r0: 0, c0: 0, r1: 0, c1: 0 }), null);
});

test('a range is coloured in one step, and undoing it gives every cell back exactly', () => {
  const rows: unknown[][] = Array.from({ length: 25 }, (_, r) => Array.from({ length: 20 }, (_, c) => (c % 3 === 0 ? r * c : c % 3 === 1 ? `w${r}` : null)));
  rows[0]![1] = { text: 'kept', fill: 'pink' };
  const item = table(rows);
  const ops = fillRangeOps(item, allCells(item), 'green');
  assert.equal(ops.length, 1);
  const op = ops[0] as { op: string; cells: unknown[] };
  assert.equal(op.op, 'cells');
  assert.equal(op.cells.length, 500);
  const done = applyWithInverse(fileOf(item), ops);
  const coloured = done.board.pages[0]?.items[0] as BoardItem;
  assert.equal(rangeFill(coloured, allCells(coloured)), 'green');
  // A number keeps its digits; a blank keeps nothing but the colour.
  assert.deepEqual((coloured.rows as unknown[][])[2]?.[3], { text: '6', fill: 'green' });
  assert.deepEqual((coloured.rows as unknown[][])[0]?.[2], { text: '', fill: 'green' });
  const back = applyOps(done.board, done.inverse).board.pages[0]?.items[0] as BoardItem;
  assert.deepEqual(back.rows, item.rows);
  // Clearing gives the plain forms back.
  const cleared = applyOps(done.board, fillRangeOps(coloured, allCells(coloured), null)).board.pages[0]?.items[0] as BoardItem;
  assert.equal((cleared.rows as unknown[][])[1]?.[1], 'w1');
  assert.equal(rangeFill(cleared, allCells(cleared)), null);
  // The same colour again is no step.
  assert.deepEqual(fillRangeOps(coloured, allCells(coloured), 'green'), []);
});

test('typing and Delete keep the colour; the cell’s name says it', () => {
  const item = table([[{ text: 'Done', fill: 'green' }, 'b']]);
  assert.equal(cellLabel(item, { r: 0, c: 0 }), 'Row 1, column 1: Done, green');
  const typed = applyOps(fileOf(item), setCellOps(item, { r: 0, c: 0 }, 'Shipped')).board.pages[0]?.items[0] as BoardItem;
  assert.deepEqual((typed.rows as unknown[][])[0]?.[0], { text: 'Shipped', fill: 'green' });
  const emptied = applyOps(fileOf(item), clearOps(item, { r0: 0, c0: 0, r1: 0, c1: 1 })).board.pages[0]?.items[0] as BoardItem;
  assert.deepEqual((emptied.rows as unknown[][])[0], [{ text: '', fill: 'green' }, '']);
});

test('what a screen reader hears after a change', () => {
  assert.equal(fillSentence('green', 1), 'Green on 1 cell');
  assert.equal(fillSentence('blue', 9), 'Blue on 9 cells');
  assert.equal(fillSentence(null, 3), 'Colour taken off 3 cells');
});

test('the heat legend names the cells that keep their own colour', () => {
  const item = table([['Week', 'Visits'], ['1', { text: '1200', fill: 'pink' }], ['2', 1850], ['3', { text: '2400', fill: 'blue' }], ['4', { text: '', fill: 'green' }]], { heat: { axis: 'col', index: 1, scale: 'green-red' } });
  const facts = heatFacts(item);
  assert.equal(facts?.ownColour, 'B2, B4 and B5 keep their own colour.');
  // A coloured blank is still a blank: not "not a number".
  assert.equal(facts?.notNumbers, "1 cell isn’t a number");
  const one = heatFacts(table([['a', { text: '5', fill: 'pink' }], ['b', 7]], { heat: { axis: 'col', index: 1 } }));
  assert.equal(one?.ownColour, 'B1 keeps its own colour.');
  assert.equal(heatFacts(table([['a', 5], ['b', 7]], { heat: { axis: 'col', index: 1 } }))?.ownColour, null);
});
