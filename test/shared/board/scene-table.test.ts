// A table's geometry and drawing (scene/table.ts): columns by their stored widths scaled to the item, rows even, the
// cell under a point, number cells to the right, header cells bold, heat colours on the heat line only, text cut to one
// line in its cell, and the empty table as its placeholder.
// Mutations that must turn it red: drop the scale to the item's width; let `cellAt` answer outside the table; align
// numbers left; colour a heat cell outside its line; draw the second line of a cell.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildItem, type SceneItem, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { lightLook } from '../../../src/shared/board/scene/look.ts';
import { cellAlign, cellAt, cellBox, tableGeometry, TABLE_COL_W } from '../../../src/shared/board/scene/table.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';

const table = (extra: Record<string, unknown> = {}): BoardItem => ({ id: 'tb', type: 'table', x: 100, y: 50, w: 400, h: 120, rows: [['Name', 'Score'], ['Ann', 12], ['Bo', '1,234']], ...extra }) as BoardItem;

const built = (item: BoardItem): SceneItem => {
  const scene = buildItem(item, { look: lightLook, frameOf: () => undefined });
  assert.ok(scene);
  return scene;
};
const texts = (prims: readonly ScenePrim[]): { text: string; x: number; align: string; bold: boolean; paint: string }[] => {
  const out: { text: string; x: number; align: string; bold: boolean; paint: string }[] = [];
  for (const prim of prims) {
    if (prim.kind === 'group-clip') out.push(...texts(prim.prims));
    if (prim.kind === 'text') {
      const line = prim.layout.lines[0];
      out.push({ text: prim.layout.lines.map((l) => l.spans.map((s) => s.text).join('')).join('|'), x: prim.x + (line?.left ?? 0), align: '', bold: (line?.spans[0]?.face ?? '').includes('bold') || (line?.spans[0]?.face ?? '').includes('700'), paint: prim.paint });
    }
  }
  return out;
};

test('columns take their stored widths scaled to the table, rows share its height', () => {
  const geo = tableGeometry(table({ cols: [{ w: 300 }, { w: 100 }], w: 200 }), { x: 0, y: 0, w: 200, h: 90 });
  assert.deepEqual(geo.xs, [0, 150, 200]);
  assert.deepEqual(geo.ys, [0, 30, 60, 90]);
  const plain = tableGeometry(table(), { x: 10, y: 0, w: 2 * TABLE_COL_W, h: 30 });
  assert.deepEqual(plain.xs, [10, 10 + TABLE_COL_W, 10 + 2 * TABLE_COL_W]);
});

test('the cell under a point, and nothing outside the table', () => {
  const geo = tableGeometry(table(), { x: 100, y: 50, w: 400, h: 120 });
  assert.deepEqual(cellAt(geo, { x: 101, y: 51 }), { r: 0, c: 0 });
  assert.deepEqual(cellAt(geo, { x: 499, y: 169 }), { r: 2, c: 1 });
  assert.deepEqual(cellAt(geo, { x: 310, y: 95 }), { r: 1, c: 1 });
  assert.equal(cellAt(geo, { x: 99, y: 60 }), null);
  assert.equal(cellAt(geo, { x: 200, y: 171 }), null);
  assert.deepEqual(cellBox(geo, 1, 1), { x: 300, y: 90, w: 200, h: 40 });
});

test('numbers sit right, text left, a column choice wins', () => {
  assert.equal(cellAlign(table(), 1, 12), 'right');
  assert.equal(cellAlign(table(), 1, '1,234'), 'right');
  assert.equal(cellAlign(table(), 0, 'Ann'), 'left');
  assert.equal(cellAlign(table({ cols: [{}, { align: 'center' }] }), 1, 12), 'center');
});

test('a table draws every cell once, numbers at the right edge, the header bold', () => {
  const scene = built(table({ header: { row: true } }));
  const cells = texts(scene.prims);
  assert.deepEqual(cells.map((cell) => cell.text), ['Name', 'Score', 'Ann', '12', 'Bo', '1,234']);
  const twelve = cells.find((cell) => cell.text === '12');
  const ann = cells.find((cell) => cell.text === 'Ann');
  assert.ok(twelve && ann);
  assert.ok(twelve.x > 300 + 100, `a number sits at the right of its cell (${twelve.x})`);
  assert.ok(ann.x < 100 + 30, 'text sits at the left');
  const header = scene.prims.filter((prim) => prim.kind === 'rect' && prim.fill === lightLook.placeholder.fill);
  assert.equal(header.length, 1, 'the header row is tinted');
});

test('heat colours only the heat line, and only its number cells', () => {
  const scene = built(table({ heat: { axis: 'col', index: 1, scale: 'green-red' }, rows: [['Name', 'Score'], ['Ann', 12], ['Bo', 40], ['Cy', 'n/a']], h: 160 }));
  const fills = scene.prims.filter((prim): prim is Extract<ScenePrim, { kind: 'rect' }> => prim.kind === 'rect' && typeof prim.fill === 'string' && prim.fill !== lightLook.background && prim.w < 400);
  assert.equal(fills.length, 2, 'two number cells in the heat column');
  for (const fill of fills) assert.ok(fill.x >= 300, 'only in column 2');
});

test('a long cell is one line, cut at its edge; an empty table is its placeholder', () => {
  const scene = built(table({ rows: [['A very long sentence that would wrap onto many lines in a narrow cell', 'b']], h: 40 }));
  const long = texts(scene.prims)[0];
  assert.ok(long && !long.text.includes('|'), 'one line only');
  const empty = built(table({ rows: [] }));
  assert.equal(empty.prims[0]?.kind, 'placeholder');
});
