import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distanceLines, SNAP_GRID, snapMove } from '../../src/ui/model/snap-model.ts';

test('snapMove: an edge near a neighbour edge snaps to it and shows a guide spanning both boards', () => {
  const other = { x: 200, y: 0, w: 100, h: 100 };
  const result = snapMove({ x: 203, y: 150, w: 100, h: 50 }, [other], 6);
  // y 150 meets no line, so it lands on the grid at 152: the guide runs to the moved board's bottom, 202.
  assert.equal(result.dx, -3);
  assert.deepEqual(result.guides[0], { axis: 'x', at: 200, from: 0, to: 202 });
});

test('snapMove: centres snap to centres', () => {
  const result = snapMove({ x: 0, y: 46, w: 100, h: 10 }, [{ x: 500, y: 0, w: 100, h: 100 }], 6);
  assert.equal(result.dy, -1, 'centre 51 snaps to centre 50');
  assert.equal(result.guides.find((guide) => guide.axis === 'y')?.at, 50);
});

test('snapMove: with no neighbour in reach the corner lands on the 8 px grid, and no guide shows', () => {
  const result = snapMove({ x: 13, y: 21, w: 100, h: 100 }, [{ x: 900, y: 900, w: 10, h: 10 }], 6);
  assert.equal((13 + result.dx) % SNAP_GRID, 0);
  assert.equal((21 + result.dy) % SNAP_GRID, 0);
  assert.deepEqual(result.guides, []);
});

test('snapMove: Ctrl or Cmd held turns snapping off', () => {
  assert.deepEqual(snapMove({ x: 203, y: 0, w: 10, h: 10 }, [{ x: 200, y: 0, w: 10, h: 10 }], 6, false), { dx: 0, dy: 0, guides: [] });
});

test('distanceLines: side by side, above and below, diagonal and overlapping', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };
  assert.deepEqual(distanceLines(a, { x: 140, y: 20, w: 50, h: 50 }), [{ x1: 100, y1: 45, x2: 140, y2: 45, value: 40 }]);
  assert.deepEqual(distanceLines(a, { x: 0, y: 130, w: 100, h: 10 }), [{ x1: 50, y1: 100, x2: 50, y2: 130, value: 30 }]);
  assert.equal(distanceLines(a, { x: 200, y: 200, w: 10, h: 10 }).length, 2);
  assert.deepEqual(distanceLines(a, { x: 50, y: 50, w: 100, h: 100 }), []);
});
