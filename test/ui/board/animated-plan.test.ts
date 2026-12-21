// Which animated pictures play in place (W2 "animated GIFs play"): only those in view, at most a few, nearest the
// middle first; a turned one or one with something drawn over it keeps its still frame.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickAnimated, type AnimatedCandidate } from '../../../src/ui/model/board/media/animated-plan.ts';

const view = { w: 1000, h: 800 };
const at = (id: string, x: number, y: number, extra: Partial<AnimatedCandidate> = {}): AnimatedCandidate => ({ id, box: { x, y, w: 100, h: 100 }, rotation: 0, animated: true, ...extra });

test('only animated pictures in view play, nearest the middle first, at most the limit', () => {
  const items = [at('far', 10, 10), at('mid', 450, 350), at('still', 300, 600, { animated: false }), at('out', 1200, 100), at('near', 600, 350), at('edge', 900, 700)];
  assert.deepEqual(pickAnimated(items, view, 2), ['mid', 'near']);
  assert.deepEqual(pickAnimated(items, view, 4), ['mid', 'near', 'far', 'edge']);
});

test('a turned picture, or one with anything after it drawn over it, keeps its still frame', () => {
  const items = [at('turned', 450, 350, { rotation: 15 }), at('under', 100, 100), { id: 'sticky', box: { x: 150, y: 150, w: 200, h: 200 }, rotation: 0, animated: false }, at('free', 600, 300)];
  assert.deepEqual(pickAnimated(items, view, 4), ['free']);
});

test('a tiny picture on screen is not worth playing', () => {
  assert.deepEqual(pickAnimated([at('dot', 500, 400, { box: { x: 500, y: 400, w: 12, h: 12 } })], view, 4), []);
});
