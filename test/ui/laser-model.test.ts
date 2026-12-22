import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LASER_TRAIL_MS, LASER_WIDTH, trailOf } from '../../src/ui/model/laser-model.ts';

test('trailOf: only the last second is drawn, thinner with age', () => {
  const points = [
    { x: 0, y: 0, t: 0 },
    { x: 10, y: 0, t: 500 },
    { x: 20, y: 0, t: 1000 },
    { x: 30, y: 0, t: 1500 },
  ];
  const trail = trailOf(points, 1500);
  assert.deepEqual(trail.map((point) => point.x), [20, 30], 'a point a whole second old or more is gone');
  assert.equal(trail.at(-1)?.width, LASER_WIDTH, 'the newest is full width');
  assert.equal(trail[0]?.width, LASER_WIDTH / 2, 'half a second old is half');
});

test('trailOf: a still pointer leaves nothing after the trail time, and a new stroke keeps its break', () => {
  assert.deepEqual(trailOf([{ x: 1, y: 1, t: 0 }], LASER_TRAIL_MS), []);
  const trail = trailOf([{ x: 1, y: 1, t: 0 }, { x: 9, y: 9, t: 10, start: true }], 20);
  assert.equal(trail[1]?.start, true);
  assert.notEqual(trail[0]?.start, true);
});
