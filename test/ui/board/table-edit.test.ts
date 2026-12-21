// The table tool's edits (model/board/table/table-edit.ts), each applied with the shared `applyOps` so the ops are
// the ones the service takes: a new 3 × 3 table, spreadsheet moves, a typed number stored as a number, rows and
// columns in and out with the table growing by one line, the caps refused with their sentence, a column's width, the
// header row, heat colours that follow their line, and Delete on a range.
// Mutations that must turn it red: let Tab stop at the row's end; store "12" as text; drop the rows cap; keep the
// table's height when a row is added; let the last column go; leave the heat on a deleted column.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyOps, applyWithInverse } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { parseTsv } from '../../../src/shared/board/table/tsv.ts';
import { BOARD_TABLE_COLS_MAX, BOARD_TABLE_ROWS_MAX } from '../../../src/shared/limits.ts';
import {
  alignColOps,
  clearOps,
  colWidthOps,
  deleteColOps,
  deleteRowOps,
  headerColOps,
  moveColOps,
  moveRowOps,
  moveTarget,
  headerRowOps,
  heatOps,
  insertColOps,
  insertRowOps,
  moveCell,
  newTableOps,
  rangeOf,
  setCellOps,
  TABLE_COLS_FULL,
  TABLE_LAST_COL,
  TABLE_ROWS_FULL,
  tableLabel,
  cellLabel,
} from '../../../src/ui/model/board/table/table-edit.ts';

const frame = (item: BoardItem) => ({ x: item.x as number, y: item.y as number, w: item.w as number, h: item.h as number });
const board = (items: BoardItem[]): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 'P', items }] }) as BoardFile;
const apply = (item: BoardItem, ops: readonly BoardOp[]): BoardItem => {
  const out = applyOps(board([item]), ops);
  assert.deepEqual(out.skipped, [], 'every op lands');
  const next = out.board.pages[0]?.items[0];
  assert.ok(next);
  return next;
};
const t3 = (): BoardItem => ({ id: 'tb', type: 'table', x: 0, y: 0, w: 360, h: 120, rows: [['a', 'b', 'c'], ['1', '2', '3'], ['x', 'y', 'z']] }) as BoardItem;

test('a new table is 3 by 3, centred on the point, with a free id', () => {
  const made = newTableOps({ page: { id: 'p1', title: 'P', items: [] }, at: { x: 500, y: 300 }, taken: (id) => id === 'tb_1' });
  assert.equal(made.id, 'tb_2');
  const op = made.ops[0];
  assert.ok(op && op.op === 'add');
  assert.deepEqual(op.item.rows, [['', '', ''], ['', '', ''], ['', '', '']]);
  assert.equal(op.item.x, 500 - 180);
  assert.equal(op.item.y, 300 - 60);
  const pasted = newTableOps({ page: { id: 'p1', title: 'P', items: [] }, at: { x: 0, y: 0 }, taken: () => false, grid: parseTsv('Name\tScore\nAnn\t12\n'), header: true });
  const add = pasted.ops[0];
  assert.ok(add && add.op === 'add');
  assert.deepEqual(add.item.rows, [['Name', 'Score'], ['Ann', 12]]);
  assert.deepEqual(add.item.header, { row: true });
});

test('moves like a spreadsheet: Tab wraps to the next row, Enter goes down, Shift goes back', () => {
  const item = t3();
  assert.deepEqual(moveCell(item, { r: 0, c: 2 }, { key: 'Tab', shift: false, mod: false }), { r: 1, c: 0 });
  assert.deepEqual(moveCell(item, { r: 1, c: 0 }, { key: 'Tab', shift: true, mod: false }), { r: 0, c: 2 });
  assert.deepEqual(moveCell(item, { r: 2, c: 2 }, { key: 'Tab', shift: false, mod: false }), { r: 2, c: 2 });
  assert.deepEqual(moveCell(item, { r: 0, c: 1 }, { key: 'Enter', shift: false, mod: false }), { r: 1, c: 1 });
  assert.deepEqual(moveCell(item, { r: 0, c: 1 }, { key: 'ArrowUp', shift: false, mod: false }), { r: 0, c: 1 });
  assert.deepEqual(moveCell(item, { r: 1, c: 1 }, { key: 'End', shift: false, mod: true }), { r: 2, c: 2 });
  assert.equal(moveCell(item, { r: 0, c: 0 }, { key: 'x', shift: false, mod: false }), null);
  assert.deepEqual(rangeOf({ r: 2, c: 0 }, { r: 0, c: 1 }), { r0: 0, c0: 0, r1: 2, c1: 1 });
});

test('a typed number is stored as a number; the header keeps its text; the same value is no step', () => {
  let item = t3();
  item = apply(item, setCellOps(item, { r: 1, c: 0 }, '12'));
  assert.equal((item.rows as unknown[][])[1]?.[0], 12);
  item = apply(item, setCellOps(item, { r: 1, c: 1 }, '=SUM(A1)'));
  assert.equal((item.rows as unknown[][])[1]?.[1], '=SUM(A1)');
  assert.deepEqual(setCellOps(item, { r: 1, c: 0 }, '12'), []);
  const headed = { ...t3(), header: { row: true } } as BoardItem;
  assert.equal((apply(headed, setCellOps(headed, { r: 0, c: 0 }, '2024')).rows as unknown[][])[0]?.[0], '2024');
});

test('a row in grows the table by one row, a row out shrinks it; Undo is the inverse', () => {
  const item = t3();
  const added = insertRowOps(item, frame(item), 1);
  assert.ok(added.ok);
  const grown = apply(item, added.ops);
  assert.equal((grown.rows as unknown[]).length, 4);
  assert.deepEqual((grown.rows as unknown[][])[1], ['', '', '']);
  assert.equal(grown.h, 160);
  const out = deleteRowOps(grown, frame(grown), 1);
  assert.ok(out.ok);
  const back = apply(grown, out.ops);
  assert.deepEqual(back.rows, item.rows);
  assert.equal(back.h, 120);
});

test('the caps answer with their sentence; the last column stays', () => {
  const tall = { ...t3(), rows: Array.from({ length: BOARD_TABLE_ROWS_MAX }, () => ['a']), h: 8000, w: 120 } as BoardItem;
  assert.deepEqual(insertRowOps(tall, frame(tall), 0), { ok: false, message: TABLE_ROWS_FULL });
  const wide = { ...t3(), rows: [Array.from({ length: BOARD_TABLE_COLS_MAX }, () => 'a')], w: 3600, h: 40 } as BoardItem;
  assert.deepEqual(insertColOps(wide, frame(wide), 0), { ok: false, message: TABLE_COLS_FULL });
  const one = { ...t3(), rows: [['a'], ['b']], w: 120, h: 80 } as BoardItem;
  assert.deepEqual(deleteColOps(one, frame(one), 0), { ok: false, message: TABLE_LAST_COL });
});

test('a column in takes its neighbour width and widens the table; out narrows it and the heat goes with it', () => {
  const item = { ...t3(), heat: { axis: 'col', index: 2, scale: 'green-red' } } as BoardItem;
  const added = insertColOps(item, frame(item), 1);
  assert.ok(added.ok);
  const wider = apply(item, added.ops);
  assert.equal(wider.w, 480);
  assert.deepEqual((wider.rows as unknown[][])[0], ['a', '', 'b', 'c']);
  assert.deepEqual(wider.heat, { axis: 'col', index: 3, scale: 'green-red' }, 'the heat follows its column');
  const out = deleteColOps(wider, frame(wider), 3);
  assert.ok(out.ok);
  const narrower = apply(wider, out.ops);
  assert.equal(narrower.w, 360);
  assert.equal(narrower.heat, undefined, 'the heat column went, so the heat did');
});

test('a column width, the header row, an alignment and heat on or off are one step each', () => {
  const item = t3();
  const resized = apply(item, colWidthOps(item, frame(item), 0, 200));
  assert.equal(resized.w, 440);
  assert.deepEqual((resized.cols as { w: number }[]).map((col) => col.w), [200, 120, 120]);
  assert.deepEqual(colWidthOps(item, frame(item), 0, 120), [], 'the same width is no step');
  assert.deepEqual(colWidthOps(item, frame(item), 0, 5).length, 1);
  assert.equal((apply(item, colWidthOps(item, frame(item), 0, 5)).cols as { w: number }[])[0]?.w, 40, 'never narrower than the limit');
  assert.deepEqual(apply(item, headerRowOps(item, true)).header, { row: true });
  assert.deepEqual(headerRowOps(item, false), []);
  // The header column, on its own and beside the header row (each keeps the other).
  const both = apply(apply(item, headerRowOps(item, true)), headerColOps(apply(item, headerRowOps(item, true)), true));
  assert.deepEqual(both.header, { row: true, col: true });
  assert.deepEqual(apply(both, headerColOps(both, false)).header, { row: true, col: false });
  assert.deepEqual(headerColOps(item, false), []);
  assert.equal((apply(item, alignColOps(item, frame(item), 1, 'center')).cols as { align?: string }[])[1]?.align, 'center');
  const hot = apply(item, heatOps(item, 'col', 1, 'red-green'));
  assert.deepEqual(hot.heat, { axis: 'col', index: 1, scale: 'red-green' });
  assert.equal(apply(hot, heatOps(hot, 'col', 1, null)).heat, undefined);
});

test('Delete empties the range in one step, and nothing when it is empty', () => {
  const item = t3();
  const cleared = apply(item, clearOps(item, { r0: 0, c0: 0, r1: 1, c1: 1 }));
  assert.deepEqual(cleared.rows, [['', '', 'c'], ['', '', '3'], ['x', 'y', 'z']]);
  assert.deepEqual(clearOps(cleared, { r0: 0, c0: 0, r1: 1, c1: 1 }), []);
});

test('screen reader names say the size and the cell', () => {
  assert.equal(tableLabel(t3()), 'Table, 3 rows and 3 columns');
  assert.equal(cellLabel(t3(), { r: 1, c: 2 }), 'Row 2, column 3: 3');
  assert.equal(cellLabel({ ...t3(), rows: [['']] } as BoardItem, { r: 0, c: 0 }), 'Row 1, column 1, empty');
});

test('a row moves to a new place with its cells, in one step; the heat row follows it', () => {
  const item = { ...t3(), heat: { axis: 'row', index: 2, scale: 'green-red' } } as BoardItem;
  const down = apply(item, moveRowOps(item, 0, 2));
  assert.deepEqual(down.rows, [['1', '2', '3'], ['x', 'y', 'z'], ['a', 'b', 'c']]);
  assert.deepEqual(down.heat, { axis: 'row', index: 1, scale: 'green-red' }, 'the heat row x y z is now the second');
  const up = apply(item, moveRowOps(item, 2, 0));
  assert.deepEqual(up.rows, [['x', 'y', 'z'], ['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(up.heat, { axis: 'row', index: 0, scale: 'green-red' }, 'the moved heat row keeps its colours');
  assert.equal(up.h, item.h, 'the table keeps its size');
  assert.deepEqual(moveRowOps(item, 1, 1), [], 'no move is no step');
  assert.deepEqual(moveRowOps(item, 0, 3), [], 'past the last row is no move');
  assert.deepEqual(moveRowOps(item, -1, 0), []);
});

test('a column moves with its cells, width and alignment; the heat column follows; the width of the table stays', () => {
  const item = { ...t3(), cols: [{ w: 100 }, { w: 120, align: 'center' }, { w: 140 }], heat: { axis: 'col', index: 0, scale: 'red-green' } } as BoardItem;
  const right = apply(item, moveColOps(item, frame(item), 1, 2));
  assert.deepEqual(right.rows, [['a', 'c', 'b'], ['1', '3', '2'], ['x', 'z', 'y']]);
  assert.deepEqual(right.cols, [{ w: 100 }, { w: 140 }, { w: 120, align: 'center' }]);
  assert.deepEqual(right.heat, { axis: 'col', index: 0, scale: 'red-green' }, 'a heat column not moved stays');
  const first = apply(item, moveColOps(item, frame(item), 0, 2));
  assert.deepEqual((first.rows as unknown[][])[0], ['b', 'c', 'a']);
  assert.deepEqual(first.heat, { axis: 'col', index: 2, scale: 'red-green' }, 'the heat column moves with its cells');
  assert.equal(first.w, item.w);
  assert.deepEqual(moveColOps(item, frame(item), 2, 2), []);
  assert.deepEqual(moveColOps(item, frame(item), 2, 3), []);
  // Undo is the inverse ops: the table comes back as it was.
  const out = applyWithInverse(board([item]), moveColOps(item, frame(item), 0, 2));
  const back = applyOps(out.board, out.inverse);
  assert.deepEqual(back.board.pages[0]?.items[0], item);
});

test('a drop point picks the row or column a dragged one goes to', () => {
  const item = t3();
  const geo = { xs: [0, 120, 240, 360], ys: [0, 40, 80, 120] };
  // Dragging column 0 past the middle of column 1 lands it at 1; before the middle keeps it.
  assert.equal(moveTarget(geo.xs, 0, 200), 1);
  assert.equal(moveTarget(geo.xs, 0, 100), 0);
  assert.equal(moveTarget(geo.xs, 0, 500), 2);
  assert.equal(moveTarget(geo.xs, 2, -40), 0);
  assert.equal(moveTarget(geo.ys, 2, 50), 1);
  void item;
});
