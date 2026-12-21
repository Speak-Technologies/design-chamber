// `measures.columns.firstWidth`: the first column's width in px, from the table's left edge to where the second
// column starts, so the window can pin that column while the rest scrolls sideways.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { TABLE } from '../../../../src/shared/data/scene/table.ts';
import type { Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { tableInput } from './fixtures.ts';
import { texts } from './geometry.ts';

const at = (width: number, height: number) => ({ width, height, locale: 'en-US' });
const cellX = (scene: Scene, column: string): number[] => scene.marks.filter((m) => m.ref.key.column === column).map((m) => m.x);

describe('the first column width', () => {
  test('a table wider than its card: the first column is its own width, and the second column starts right after it', () => {
    const scene = layoutPart(tableInput(), at(200, 200));
    const first = scene.measures.columns?.firstWidth;
    assert.ok(first !== undefined && first >= TABLE.colMin && first <= TABLE.colMax, `${first}`);
    assert.deepEqual(new Set(cellX(scene, 'revenue')), new Set([first]), 'the second column starts where the first ends');
    assert.deepEqual(new Set(cellX(scene, 'name')), new Set([0]));
  });

  test('a table narrower than its card: the spare width is shared, and the first column still ends where the second begins', () => {
    for (const w of [400, 640, 1000, 1400]) {
      const scene = layoutPart(tableInput(), at(w, 200));
      const first = scene.measures.columns?.firstWidth;
      assert.ok(first !== undefined && Number.isInteger(first), `${w}: ${first}`);
      assert.deepEqual(new Set(cellX(scene, 'revenue')), new Set([first]), `${w}`);
    }
  });

  test('one column: the first column is the whole table', () => {
    const scene = layoutPart(tableInput({ columns: [{ name: 'name', format: { type: 'text' } }], rows: [{ id: 'a', cells: ['Acme'] }], total: 1 }), at(300, 120));
    assert.equal(scene.measures.columns?.firstWidth, scene.width);
  });

  test('a table with no columns has none', () => {
    const scene = layoutPart(tableInput({ columns: [], rows: [] }), at(300, 120));
    assert.equal(scene.measures.columns?.firstWidth, undefined);
  });

  test('the first column text is cut inside it', () => {
    const scene = layoutPart(tableInput(), at(200, 200));
    const first = scene.measures.columns?.firstWidth ?? 0;
    const names = texts(scene).filter((t): t is SceneText => t.ref?.key.column === 'name');
    assert.ok(names.length > 0);
    for (const t of names) assert.ok(t.x + t.w <= first + 0.01, `"${t.text}"`);
  });
});
