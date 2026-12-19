import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cameraAfterResize, type CameraLike } from '../../src/ui/model/wall-model.ts';

// The wall's camera when its surface changes size (camera-controller.ts): fit on the first size and on a new width,
// keep the zoom when only the height changed (a notice came or went), and leave a camera the user moved alone.

const FITTED: CameraLike = { x: 40, y: 30, scale: 0.16 };
const SHOWN: CameraLike = { x: 40, y: 60, scale: 0.19 };
const fit = (): CameraLike => FITTED;

test('the first real size fits everything', () => {
  assert.deepEqual(cameraAfterResize({ camera: { x: 0, y: 0, scale: 1 }, userMoved: false, before: null, after: { w: 1400, h: 700, top: 48 }, fit }), FITTED);
  assert.deepEqual(cameraAfterResize({ camera: { x: 0, y: 0, scale: 1 }, userMoved: false, before: { w: 0, h: 0, top: 0 }, after: { w: 1400, h: 700, top: 48 }, fit }), FITTED);
});

test('a new width (the rail dragged) fits everything again', () => {
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, before: { w: 320, h: 700, top: 48 }, after: { w: 480, h: 700, top: 48 }, fit }), FITTED);
});

test('a notice above the wall keeps the zoom and keeps what is on screen in place', () => {
  // The notice pushes the wall's top 52 px down: the view shifts up by as much, the scale stays.
  const shown = cameraAfterResize({ camera: SHOWN, userMoved: false, before: { w: 1400, h: 700, top: 48 }, after: { w: 1400, h: 648, top: 100 }, fit });
  assert.deepEqual(shown, { x: 40, y: 8, scale: 0.19 });
  // And when it goes, the wall is exactly where it was.
  assert.deepEqual(cameraAfterResize({ camera: shown, userMoved: false, before: { w: 1400, h: 648, top: 100 }, after: { w: 1400, h: 700, top: 48 }, fit }), SHOWN);
});

test('a notice below the wall changes nothing on screen', () => {
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, before: { w: 1400, h: 700, top: 48 }, after: { w: 1400, h: 640, top: 48 }, fit }), SHOWN);
});

test('a camera the user moved is never refitted', () => {
  const moved: CameraLike = { x: -300, y: 120, scale: 0.8 };
  assert.deepEqual(cameraAfterResize({ camera: moved, userMoved: true, before: { w: 320, h: 700, top: 48 }, after: { w: 480, h: 600, top: 48 }, fit }), moved);
  assert.deepEqual(cameraAfterResize({ camera: moved, userMoved: true, before: null, after: { w: 480, h: 600, top: 48 }, fit }), moved);
});
