// Which item a connector end takes, and where on it: the nearest outline (or the smaller item the pointer is inside),
// and the spot on the edge where the end is dropped.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { endJson, findConnectTarget } from '../../../src/ui/model/board/tools/connect.ts';
import type { ToolItem } from '../../../src/ui/model/board/tools/create.ts';

const item = (id: string, x: number, y: number, w: number, h: number, z = 0, extra: Partial<ToolItem> = {}): ToolItem => ({ id, type: 'sticky', frame: { x, y, w, h, rotation: 0 }, z, locked: false, parent: null, ...extra });

test('just outside one item and inside the reach of another, the nearer outline wins over the one on top', () => {
  const near = item('near', 0, 0, 100, 100, 0);
  const above = item('above', 108, 0, 100, 100, 1);
  assert.equal(findConnectTarget({ x: 101, y: 50 }, [near, above], 1)?.id, 'near');
});

test('inside a small item that lies over a big one, the small one wins near the big one’s edge', () => {
  const big = item('big', 0, 0, 400, 400, 1);
  const small = item('small', 360, 150, 90, 90, 0);
  assert.equal(findConnectTarget({ x: 398, y: 195 }, [big, small], 1)?.id, 'small');
});

test('two items of one size on top of each other: the one on top', () => {
  const under = item('under', 0, 0, 100, 100, 0);
  const over = item('over', 0, 0, 100, 100, 1);
  assert.equal(findConnectTarget({ x: 50, y: 50 }, [under, over], 1)?.id, 'over');
});

test('an end dropped on an edge keeps that spot', () => {
  const found = findConnectTarget({ x: 198, y: 25 }, [item('a', 0, 0, 200, 100)], 1);
  assert.equal(found?.side, 'right');
  assert.equal(found?.at, 0.25);
  assert.deepEqual(found?.point, { x: 200, y: 25 });
  assert.deepEqual(endJson({ target: found! }), { item: 'a', side: 'right', at: 0.25 });
});

test('near the middle of a side it takes the middle, and deep inside it stays free to slide', () => {
  const a = item('a', 0, 0, 200, 100);
  assert.deepEqual(endJson({ target: findConnectTarget({ x: 199, y: 55 }, [a], 1)! }), { item: 'a', side: 'right', at: 0.5 });
  assert.deepEqual(endJson({ target: findConnectTarget({ x: 70, y: 50 }, [a], 1)! }), { item: 'a' });
});
