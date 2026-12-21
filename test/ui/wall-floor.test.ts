// The zoom floor (CAMERA_SCALE_MIN, 5 %): when Fit or a zoom out lands on it, a quiet hint says this is as far out as the wall
// goes, once per hit (src/ui/model/wall-model.ts `floorHintFor`).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CAMERA_SCALE_MIN } from '../../src/shared/limits.ts';
import { FLOOR_HINT, FLOOR_HINT_MS, floorHintFor } from '../../src/ui/model/wall-model.ts';

test('the floor hint is plain words and stays about two seconds', () => {
  assert.equal(FLOOR_HINT, 'This is as far out as the wall goes');
  assert.ok(FLOOR_HINT_MS >= 1500 && FLOOR_HINT_MS <= 2500);
});

test('Fit that stops on the floor says so, every time it is pressed', () => {
  assert.equal(floorHintFor({ kind: 'fit', from: 0.3, to: CAMERA_SCALE_MIN }), true);
  assert.equal(floorHintFor({ kind: 'fit', from: CAMERA_SCALE_MIN, to: CAMERA_SCALE_MIN }), true, 'Fit again on the floor: a new press, a new hint');
  assert.equal(floorHintFor({ kind: 'fit', from: 0.05, to: 0.06 }), false, 'a Fit that fits the whole wall says nothing');
});

test('a zoom out says so when it reaches the floor, once: panning or zooming on the floor adds nothing', () => {
  assert.equal(floorHintFor({ kind: 'move', from: 0.064, to: CAMERA_SCALE_MIN }), true, 'reaching the floor');
  assert.equal(floorHintFor({ kind: 'move', from: CAMERA_SCALE_MIN, to: CAMERA_SCALE_MIN }), false, 'already there');
  assert.equal(floorHintFor({ kind: 'move', from: 0.1, to: 0.08 }), false, 'still above it');
  assert.equal(floorHintFor({ kind: 'move', from: CAMERA_SCALE_MIN, to: 0.0625 }), false, 'zooming back in');
});
