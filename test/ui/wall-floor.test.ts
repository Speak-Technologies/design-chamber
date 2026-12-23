// The zoom floor (CAMERA_SCALE_MIN, 5 %): when a zoom out lands on it, a quiet hint says this is as far out as the wall
// goes, once per hit (src/ui/model/wall-model.ts `floorHintFor`). Fit alone goes below it, so a tall canvas in a narrow
// rail is still shown whole, and says so only when even that is not enough.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CAMERA_FIT_SCALE_MIN, fitBox, panBy, ZOOM_STEP, zoomBy } from '../../src/guest/camera.ts';
import { CAMERA_SCALE_MIN } from '../../src/shared/limits.ts';
import { FLOOR_HINT, FLOOR_HINT_MS, floorHintFor } from '../../src/ui/model/wall-model.ts';

test('the floor hint is plain words and stays about two seconds', () => {
  assert.equal(FLOOR_HINT, 'This is as far out as the wall goes');
  assert.ok(FLOOR_HINT_MS >= 1500 && FLOOR_HINT_MS <= 2500);
});

test('Fit shows a whole tall wall in a narrow rail, below the zoom floor; buttons and pinch stop at the floor', () => {
  // Sixteen laptop screens in a column (the user test's canvas), in a 320 px rail.
  const wall = { x: 0, y: 0, width: 1280, height: 16 * 896 };
  const rail = { width: 314, height: 661 };
  const camera = fitBox(wall, rail, { padding: 24 });
  assert.ok(wall.height * camera.scale <= rail.height - 48 + 0.001, `the whole column fits (${camera.scale})`);
  assert.ok(camera.scale < CAMERA_SCALE_MIN && camera.scale > CAMERA_FIT_SCALE_MIN);
  const middle = { x: 157, y: 330 };
  assert.equal(zoomBy(camera, 1 / ZOOM_STEP, middle).scale, camera.scale, 'zooming out from there goes no further, and never jumps in');
  assert.ok(zoomBy(camera, ZOOM_STEP, middle).scale > camera.scale, 'zooming in does');
  assert.equal(zoomBy({ x: 0, y: 0, scale: 0.06 }, 1 / ZOOM_STEP, middle).scale, CAMERA_SCALE_MIN, 'the zoom floor is as it was');
  assert.equal(panBy(camera, 10, 10).scale, camera.scale, 'a pan keeps the fitted size');
});

test('Fit that cannot show it all says so, every time it is pressed', () => {
  assert.equal(floorHintFor({ kind: 'fit', from: 0.3, to: CAMERA_FIT_SCALE_MIN }), true);
  assert.equal(floorHintFor({ kind: 'fit', from: CAMERA_FIT_SCALE_MIN, to: CAMERA_FIT_SCALE_MIN }), true, 'Fit again on the floor: a new press, a new hint');
  assert.equal(floorHintFor({ kind: 'fit', from: 0.3, to: 0.04 }), false, 'below the zoom floor but showing everything: nothing to say');
  assert.equal(floorHintFor({ kind: 'fit', from: 0.05, to: 0.06 }), false, 'a Fit that fits the whole wall says nothing');
});

test('a zoom out says so when it reaches the floor, once: panning or zooming on the floor adds nothing', () => {
  assert.equal(floorHintFor({ kind: 'move', from: 0.064, to: CAMERA_SCALE_MIN }), true, 'reaching the floor');
  assert.equal(floorHintFor({ kind: 'move', from: CAMERA_SCALE_MIN, to: CAMERA_SCALE_MIN }), false, 'already there');
  assert.equal(floorHintFor({ kind: 'move', from: 0.1, to: 0.08 }), false, 'still above it');
  assert.equal(floorHintFor({ kind: 'move', from: CAMERA_SCALE_MIN, to: 0.0625 }), false, 'zooming back in');
});
