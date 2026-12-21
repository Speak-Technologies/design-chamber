// A table narrower than its card spreads the spare width over its columns so it fills the card; one wider than its
// card keeps its own size and scrolls (the minimum 56 px and maximum 240 px of a column still hold on overflow).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { TABLE } from '../../../../src/shared/data/scene/table.ts';
import type { Scene } from '../../../../src/shared/data/scene/types.ts';
import { tableInput } from './fixtures.ts';
import { geometryProblems } from './geometry.ts';

const at = (width: number, height = 240) => ({ width, height, locale: 'en-US' });
/** The cell marks of one row, left to right. */
const rowMarks = (scene: Scene, row: string) => scene.marks.filter((m) => m.ref.slot === 'cell' && m.ref.key.row === row).sort((a, b) => a.x - b.x);

describe('a table fills a card wider than its columns', () => {
  const natural = layoutPart(tableInput(), at(100));

  test('the columns add up to the card width, side by side with no gap', () => {
    for (const w of [480, 640, 900, 1400]) {
      const scene = layoutPart(tableInput(), at(w));
      const cells = rowMarks(scene, 'r1');
      assert.equal(cells.length, 4);
      assert.equal(cells[0]?.x, 0);
      cells.slice(1).forEach((c, i) => assert.equal(c.x, (cells[i]?.x ?? 0) + (cells[i]?.w ?? 0), `${w}: column ${i + 1} starts where the one before ends`));
      const last = cells[3];
      assert.equal((last?.x ?? 0) + (last?.w ?? 0), w, `${w}: the last column ends at the card edge`);
      assert.equal(scene.width, w);
      assert.deepEqual(geometryProblems(scene), []);
    }
  });

  test('every column is at least as wide as before, text columns get the bigger share', () => {
    const before = rowMarks(natural, 'r1').map((m) => m.w);
    const after = rowMarks(layoutPart(tableInput(), at(1400)), 'r1').map((m) => m.w);
    after.forEach((w, i) => assert.ok(w >= (before[i] ?? 0), `column ${i}`));
    const grew = after.map((w, i) => w - (before[i] ?? 0));
    assert.ok((grew[0] ?? 0) > (grew[2] ?? 0), 'the text column grew more than the percent column');
  });

  test('numbers stay right-aligned inside their wider column and the row rules span the card', () => {
    const scene = layoutPart(tableInput(), at(900));
    const cells = rowMarks(scene, 'r1');
    const money = scene.items.flatMap((g) => (g.t === 'group' ? g.children : [])).find((p) => p.t === 'text' && p.ref?.key.column === 'revenue' && p.ref?.key.row === 'r1');
    assert.ok(money?.t === 'text' && money.anchor === 'end');
    assert.equal(money?.t === 'text' ? money.x : 0, (cells[1]?.x ?? 0) + (cells[1]?.w ?? 0) - TABLE.pad);
    const rules = scene.items.flatMap((g) => (g.t === 'group' ? g.children : [])).filter((p) => p.t === 'line');
    assert.ok(rules.length > 0 && rules.every((l) => l.t === 'line' && l.x2 === 900));
  });

  test('the check counts every column as shown once they fill the card', () => {
    const columns = layoutPart(tableInput(), at(900)).measures.columns;
    assert.deepEqual({ shown: columns?.shown, total: columns?.total }, { shown: 4, total: 4 });
  });

  test('two columns as wide as each other: the text one takes twice the spare of the number one', () => {
    const pair = tableInput({ columns: [{ name: 'a', label: 'A', format: { type: 'text' } }, { name: 'b', label: 'B', format: { type: 'number' } }], rows: [{ id: 'r1', cells: ['x', 1] }], total: 1 });
    const [a, b] = rowMarks(layoutPart(pair, at(TABLE.colMin * 2 + 300)), 'r1');
    assert.equal(a?.w, TABLE.colMin + 200);
    assert.equal(b?.w, TABLE.colMin + 100);
  });

  test('a table with only number columns also fills', () => {
    const only = tableInput({ columns: [{ name: 'a', format: { type: 'number' } }, { name: 'b', format: { type: 'number' } }], rows: [{ id: 'r1', cells: [1, 2] }] });
    const cells = rowMarks(layoutPart(only, at(700)), 'r1');
    assert.equal((cells[1]?.x ?? 0) + (cells[1]?.w ?? 0), 700);
  });
});

describe('a table wider than its card keeps its own size', () => {
  test('overflow: the columns do not change with a narrower card, and each stays within 56 to 240 px', () => {
    const a = layoutPart(tableInput(), at(200));
    const b = layoutPart(tableInput(), at(120));
    assert.deepEqual(rowMarks(a, 'r1').map((m) => [m.x, m.w]), rowMarks(b, 'r1').map((m) => [m.x, m.w]));
    assert.ok(a.width > 200, 'the table scrolls in its own box');
    for (const m of rowMarks(a, 'r1')) assert.ok(m.w >= TABLE.colMin && m.w <= TABLE.colMax, `${m.w}`);
  });

  test('a card exactly as wide as the columns changes nothing', () => {
    const natural = layoutPart(tableInput(), at(100));
    const exact = layoutPart(tableInput(), at(natural.width));
    assert.deepEqual(rowMarks(exact, 'r1').map((m) => [m.x, m.w]), rowMarks(natural, 'r1').map((m) => [m.x, m.w]));
  });
});

describe('a fractional card width', () => {
  test('the table still ends exactly at the card edge', () => {
    const scene = layoutPart(tableInput(), at(733.37));
    const cells = rowMarks(scene, 'r1');
    assert.ok(Math.abs((cells[3]?.x ?? 0) + (cells[3]?.w ?? 0) - 733.37) < 1e-9);
  });
});
