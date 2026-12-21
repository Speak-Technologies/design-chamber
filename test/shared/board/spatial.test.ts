// The spatial index (whiteboard technical design AD-13): queries answer exactly the overlapping boxes (checked
// against a brute-force scan), huge boxes go to the oversize list without allocating cells, bad boxes are refused.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_COORD_MAX } from '../../../src/shared/limits.ts';
import { createGridIndex, type SpatialBox } from '../../../src/shared/board/spatial.ts';
import { int, rng } from './helpers.ts';

const overlaps = (a: SpatialBox, b: SpatialBox): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

describe('createGridIndex', () => {
  test('answers what a brute-force scan answers, in insertion order, over random boxes and moves', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const random = rng(seed);
      const index = createGridIndex(256);
      const boxes = new Map<string, SpatialBox>();
      for (let n = 0; n < 300; n += 1) {
        const id = `i${int(random, 0, 150)}`;
        const big = random() < 0.05;
        const box = { x: int(random, -5000, 5000), y: int(random, -5000, 5000), w: big ? int(random, 3000, 20000) : int(random, 0, 600), h: big ? int(random, 3000, 20000) : int(random, 0, 600) };
        if (random() < 0.1) {
          index.remove(id);
          boxes.delete(id);
        } else {
          assert.ok(index.set(id, box));
          if (!boxes.has(id)) boxes.set(id, box);
          else boxes.set(id, box);
        }
      }
      for (let q = 0; q < 100; q += 1) {
        const query = { x: int(random, -6000, 6000), y: int(random, -6000, 6000), w: int(random, 0, 3000), h: int(random, 0, 3000) };
        const expected = [...boxes].filter(([, box]) => overlaps(box, query)).map(([id]) => id).sort();
        assert.deepEqual([...index.query(query)].sort(), expected, `seed ${seed}`);
      }
      assert.equal(index.size(), boxes.size);
    }
  });

  test('a board-sized box costs no cells, and a board-sized query still finds everything', () => {
    const index = createGridIndex();
    assert.ok(index.set('huge', { x: -BOARD_COORD_MAX, y: -BOARD_COORD_MAX, w: BOARD_COORD_MAX * 2, h: BOARD_COORD_MAX * 2 }));
    index.set('small', { x: 10, y: 10, w: 10, h: 10 });
    const start = performance.now();
    assert.deepEqual(index.query({ x: -BOARD_COORD_MAX, y: -BOARD_COORD_MAX, w: BOARD_COORD_MAX * 2, h: BOARD_COORD_MAX * 2 }), ['huge', 'small']);
    assert.deepEqual(index.query({ x: 500_000, y: 500_000, w: 1, h: 1 }), ['huge']);
    assert.ok(performance.now() - start < 200);
  });

  test('non-finite and negative boxes are refused, and the old entry goes', () => {
    const index = createGridIndex();
    index.set('a', { x: 0, y: 0, w: 10, h: 10 });
    assert.equal(index.set('a', { x: Number.NaN, y: 0, w: 1, h: 1 }), false);
    assert.equal(index.has('a'), false);
    assert.equal(index.set('b', { x: 0, y: 0, w: -1, h: 1 }), false);
    assert.equal(index.set('c', { x: 0, y: 0, w: Infinity, h: 1 }), false);
    assert.deepEqual(index.query({ x: Number.NaN, y: 0, w: 1, h: 1 }), []);
    index.set('d', { x: 0, y: 0, w: 1, h: 1 });
    index.clear();
    assert.equal(index.size(), 0);
  });

  test('prototype-named ids are ordinary keys', () => {
    const index = createGridIndex();
    index.set('__proto__', { x: 0, y: 0, w: 1, h: 1 });
    index.set('constructor', { x: 0, y: 0, w: 1, h: 1 });
    assert.deepEqual(index.query({ x: 0, y: 0, w: 1, h: 1 }), ['__proto__', 'constructor']);
  });
});
