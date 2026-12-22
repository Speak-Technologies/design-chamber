import assert from 'node:assert/strict';
import { connectDotPoints } from '../../../src/ui/model/board/tools/handles.ts';
import { describe, test } from 'node:test';

import { centerOf } from '../../../src/ui/model/board/geometry.ts';
import { nearestCandidates, snapMove, snapResize } from '../../../src/ui/model/board/snap.ts';
import {
  handleAt,
  handleCursor,
  handlePoints,
  resizeFrame,
  rotateBy,
  rotateFrames,
  scaleFrames,
  selectionFrame,
} from '../../../src/ui/model/board/transform.ts';
import { board, item, near } from './helpers.ts';

const frame = { x: 100, y: 100, w: 200, h: 100, rotation: 0 };
const free = { proportional: false, fromCenter: false, minW: 8, minH: 8 };

describe('board resize and rotate (AD-14)', () => {
  test('a corner moves while the opposite corner stays', () => {
    const f = resizeFrame(frame, 'se', { x: 350, y: 260 }, free);
    assert.deepEqual(f, { x: 100, y: 100, w: 250, h: 160, rotation: 0 });
    const g = resizeFrame(frame, 'nw', { x: 50, y: 80 }, free);
    assert.deepEqual(g, { x: 50, y: 80, w: 250, h: 120, rotation: 0 });
  });

  test('a side handle changes one side only', () => {
    assert.deepEqual(resizeFrame(frame, 'e', { x: 400, y: 9999 }, free), { x: 100, y: 100, w: 300, h: 100, rotation: 0 });
  });

  test('Shift keeps the proportions; Alt resizes about the centre', () => {
    const p = resizeFrame(frame, 'se', { x: 500, y: 120 }, { ...free, proportional: true });
    assert.ok(near(p.w / p.h, 2));
    assert.equal(p.w, 400);
    const c = resizeFrame(frame, 'se', { x: 320, y: 170 }, { ...free, fromCenter: true });
    assert.deepEqual(centerOf(c), centerOf(frame));
    assert.equal(c.w, 240);
  });

  test('the size never drops under the minimum, even dragged past the other side', () => {
    const f = resizeFrame(frame, 'se', { x: 0, y: 0 }, { ...free, minW: 40, minH: 30 });
    assert.equal(f.w, 40);
    assert.equal(f.h, 30);
    assert.equal(f.x, 100);
  });

  test('a turned frame resizes in its own space, the opposite corner still', () => {
    const turned = { ...frame, rotation: 90 };
    const before = handlePoints(turned, 1, false).find((h) => h.id === 'nw')?.at;
    const out = resizeFrame(turned, 'se', { x: 150, y: 400 }, free);
    const after = handlePoints(out, 1, false).find((h) => h.id === 'nw')?.at;
    assert.ok(before && after && near(before.x, after.x, 1e-6) && near(before.y, after.y, 1e-6));
    assert.equal(out.rotation, 90);
  });

  test('rotating snaps to 15 degrees with Shift and stays in -180..180', () => {
    const c = centerOf(frame);
    const from = { x: c.x, y: c.y - 100 };
    assert.ok(near(rotateBy(frame, from, { x: c.x + 100, y: c.y }, false), 90));
    assert.equal(rotateBy(frame, from, { x: c.x + 100, y: c.y - 7 }, true), 90);
    const back = rotateBy({ ...frame, rotation: 170 }, from, { x: c.x + 100, y: c.y }, false);
    assert.ok(back >= -180 && back <= 180);
  });

  test('several items scale with their frame; turned items by the mean factor', () => {
    const starts = new Map([
      ['a', { x: 0, y: 0, w: 100, h: 100, rotation: 0 }],
      ['b', { x: 100, y: 0, w: 100, h: 100, rotation: 90 }],
    ]);
    const out = scaleFrames(starts, { x: 0, y: 0, w: 200, h: 100 }, { x: 0, y: 0, w: 400, h: 100 });
    assert.deepEqual(out.get('a'), { x: 0, y: 0, w: 200, h: 100, rotation: 0 });
    const b = out.get('b');
    assert.ok(b && near(b.w, Math.SQRT2 * 100) && near(b.h, Math.SQRT2 * 100) && b.rotation === 90);
    const turned = rotateFrames(new Map([['a', { x: 0, y: 0, w: 10, h: 10, rotation: 0 }]]), { x: 105, y: 5 }, 180);
    assert.ok(near(turned.get('a')?.x ?? 0, 200) && turned.get('a')?.rotation === 180);
  });

  test('side handles drop out on a small frame; the rotate handle sits above; hit finds the nearest', () => {
    const big = handlePoints({ x: 0, y: 0, w: 400, h: 300, rotation: 0 }, 1, false).map((h) => h.id);
    assert.deepEqual(big.sort(), ['e', 'n', 'ne', 'nw', 'rotate', 's', 'se', 'sw', 'w']);
    const small = handlePoints({ x: 0, y: 0, w: 40, h: 40, rotation: 0 }, 1, false).map((h) => h.id);
    assert.deepEqual(small.sort(), ['ne', 'nw', 'rotate', 'se', 'sw']);
    const f = { x: 0, y: 0, w: 400, h: 300, rotation: 0 };
    assert.equal(handleAt(f, { x: 402, y: 301 }, 1, false), 'se');
    assert.equal(handleAt(f, { x: 200, y: 150 }, 1, false), null);
    // A touch reaches further (44 px targets).
    assert.equal(handleAt(f, { x: 415, y: 312 }, 1, false), null);
    assert.equal(handleAt(f, { x: 415, y: 312 }, 1, true), 'se');
  });

  test('the cursor follows the handle as the frame turns', () => {
    assert.equal(handleCursor('e', 0), 'ew-resize');
    assert.equal(handleCursor('e', 90), 'ns-resize');
    assert.equal(handleCursor('se', 0), 'nwse-resize');
    assert.equal(handleCursor('se', 90), 'nesw-resize');
    assert.equal(handleCursor('rotate', 30), 'grab');
  });

  test('a single sticky keeps its square; several items get one frame around them', () => {
    const { table } = board([item({ id: 'st', type: 'sticky' }), item({ id: 'sh', type: 'shape', x: 200, y: 50 })]);
    assert.equal(selectionFrame(table, ['st'])?.aspect, true);
    const both = selectionFrame(table, ['st', 'sh']);
    assert.deepEqual(both?.frame, { x: 0, y: 0, w: 300, h: 150, rotation: 0 });
    assert.equal(both?.single, null);
  });
});

describe('board snapping', () => {
  const others = [
    { x: 0, y: 0, w: 100, h: 100 },
    { x: 300, y: 0, w: 100, h: 100 },
  ];

  test('edges and centres line up within the threshold, with a guide', () => {
    const r = snapMove({ x: 150, y: 4, w: 100, h: 100 }, others, { threshold: 6, grid: null });
    assert.equal(r.dy, -4);
    assert.ok(r.guides.some((g) => g.kind === 'align' && g.axis === 'y'));
    const far = snapMove({ x: 150, y: 40, w: 100, h: 100 }, others, { threshold: 6, grid: null });
    assert.equal(far.dy, 0);
  });

  test('equal gaps: a box between two neighbours centres itself', () => {
    const r = snapMove({ x: 147, y: 0, w: 100, h: 100 }, others, { threshold: 6, grid: null });
    assert.equal(r.dx, 3);
    assert.ok(r.guides.some((g) => g.kind === 'gap'));
  });

  test('the grid snaps when nothing nearer does', () => {
    const r = snapMove({ x: 1003, y: 1003, w: 50, h: 50 }, [], { threshold: 6, grid: 24 });
    // The nearest of its lines (an edge or the centre) lands on the grid.
    const x = 1003 + r.dx;
    assert.ok([x, x + 25, x + 50].some((v) => v % 24 === 0), String(x));
    assert.ok(Math.abs(r.dx) <= 6);
  });

  test('a resize snaps only the dragged edge', () => {
    const r = snapResize({ x: 150, y: 200, w: 148, h: 50 }, { x: 2, y: null }, others, { threshold: 6, grid: null });
    assert.equal(r.dx, 2);
    assert.equal(r.dy, 0);
  });

  test('only the nearest candidates are compared', () => {
    const boxes = Array.from({ length: 20 }, (_, i) => ({ x: i * 1000, y: 0, w: 10, h: 10 }));
    const near3 = nearestCandidates({ x: 0, y: 0, w: 10, h: 10 }, boxes, 3);
    assert.deepEqual(near3.map((b) => b.x), [0, 1000, 2000]);
  });
});

test('the rotate handle stands well clear of the connect dot above the same side', () => {
  const frame = { x: 0, y: 0, w: 200, h: 200, rotation: 0 };
  for (const scale of [0.5, 1, 2]) {
    const rotate = handlePoints(frame, scale, false).find((h) => h.id === 'rotate')?.at;
    const dot = connectDotPoints(frame, scale).find((d) => d.side === 'top')?.at;
    assert.ok(rotate && dot);
    assert.ok((dot.y - rotate.y) * scale >= 30, `${(dot.y - rotate.y) * scale} px apart at ${scale}`);
  }
});
