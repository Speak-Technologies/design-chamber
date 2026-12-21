// The table tool's edits keep a cell's colour (shared/board/table/fill.ts): typing new words, Delete and a paste from a
// spreadsheet change the words only; a screen reader hears the colour after the words.
// Mutations that must turn it red: `setCellOps` writes the typed value as it was before fills; `clearOps` writes ''
// over a coloured cell; `cellLabel` reads an object cell as empty again.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { cellLabel, clearOps, pasteIntoOps, setCellOps } from '../../../src/ui/model/board/table/table-edit.ts';

const table = (rows: unknown[][], extra: Record<string, unknown> = {}): BoardItem => ({ id: 'tb', type: 'table', x: 0, y: 0, w: 240, h: 80, rows, ...extra }) as BoardItem;
const frame = { x: 0, y: 0, w: 240, h: 80 };

test('typing into a coloured cell keeps its colour; a number typed there keeps its digits', () => {
  const item = table([[{ text: 'old', fill: 'green' }, 'b'], ['c', 'd']]);
  assert.deepEqual(setCellOps(item, { r: 0, c: 0 }, 'new'), [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: { text: 'new', fill: 'green' } }] }]);
  assert.deepEqual(setCellOps(item, { r: 0, c: 0 }, '42'), [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: { text: '42', fill: 'green' } }] }]);
  assert.deepEqual(setCellOps(item, { r: 0, c: 0 }, 'old'), [], 'the same words change nothing');
  // A plain cell is written as before.
  assert.deepEqual(setCellOps(item, { r: 1, c: 0 }, '7'), [{ op: 'cells', id: 'tb', cells: [{ r: 1, c: 0, value: 7 }] }]);
});

test('Delete empties the words and leaves the colour; an empty coloured cell is already empty', () => {
  const item = table([[{ text: 'a', fill: 'pink' }, 'b'], [{ text: '', fill: 'blue' }, null]]);
  assert.deepEqual(clearOps(item, { r0: 0, c0: 0, r1: 1, c1: 1 }), [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: { text: '', fill: 'pink' } }, { r: 0, c: 1, value: '' }] }]);
  assert.deepEqual(clearOps(item, { r0: 1, c0: 0, r1: 1, c1: 1 }), []);
});

test('a paste over coloured cells brings words only', () => {
  const item = table([[{ text: 'a', fill: 'yellow' }, 'b']]);
  const { ops } = pasteIntoOps(item, frame, { r: 0, c: 0 }, { rows: [['x', 'y']], cut: false });
  assert.deepEqual(ops, [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: { text: 'x', fill: 'yellow' } }, { r: 0, c: 1, value: 'y' }] }]);
});

test('a screen reader hears a coloured cell’s words and its colour', () => {
  const item = table([[{ text: 'Done', fill: 'green' }, { text: '', fill: 'gray' }, { text: 'x', fill: 'crimson' }]]);
  assert.equal(cellLabel(item, { r: 0, c: 0 }), 'Row 1, column 1: Done, green');
  assert.equal(cellLabel(item, { r: 0, c: 1 }), 'Row 1, column 2, empty, gray');
  assert.equal(cellLabel(item, { r: 0, c: 2 }), 'Row 1, column 3: x', 'a colour off the list is not named');
});
