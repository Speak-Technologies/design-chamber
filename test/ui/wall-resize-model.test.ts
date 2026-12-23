import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cameraAfterResize, surfaceChange, type CameraLike } from '../../src/ui/model/wall-model.ts';

// The wall's camera when its surface changes size (camera-controller.ts): fit on the first size and on a new width,
// keep the zoom when only the height changed (a notice came or went) and shift by the top's move, a camera the user
// moved included, and never refit a camera the user moved.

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

test('a notice above a wall the user panned or zoomed keeps what is on screen in place too, zoom and all', () => {
  const moved: CameraLike = { x: -300, y: 120, scale: 0.8 };
  const shown = cameraAfterResize({ camera: moved, userMoved: true, before: { w: 1400, h: 700, top: 48 }, after: { w: 1400, h: 650, top: 98 }, fit });
  assert.deepEqual(shown, { x: -300, y: 70, scale: 0.8 });
  assert.deepEqual(cameraAfterResize({ camera: shown, userMoved: true, before: { w: 1400, h: 650, top: 98 }, after: { w: 1400, h: 700, top: 48 }, fit }), moved);
});

test('an edge easing frame by frame adds up to the whole move, and a pan made meanwhile is kept exactly', () => {
  // The edge goes 48 -> 60.5 -> 80.25 -> 98 over three frames; the user pans 30 px down after the first.
  let camera: CameraLike = { x: 10, y: 100, scale: 0.5 };
  const box = (top: number) => ({ w: 900, h: 700 - (top - 48), top });
  const frames: Array<[number, number]> = [
    [48, 60.5],
    [60.5, 80.25],
    [80.25, 98],
  ];
  frames.forEach(([from, to], i) => {
    camera = cameraAfterResize({ camera, userMoved: true, before: box(from), after: box(to), fit });
    if (i === 0) camera = { ...camera, y: camera.y + 30 };
  });
  // 100 - 50 for the edge, + 30 for the pan: nothing left over.
  assert.deepEqual(camera, { x: 10, y: 80, scale: 0.5 });
});

test('a move of the top with a new width is not followed: a moved camera stays, an untouched one fits', () => {
  const moved: CameraLike = { x: 5, y: 6, scale: 2 };
  const before = { w: 320, h: 700, top: 48 };
  const after = { w: 480, h: 650, top: 98 };
  assert.deepEqual(cameraAfterResize({ camera: moved, userMoved: true, before, after, fit }), moved);
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, before, after, fit }), FITTED);
});

test('a moved camera on a wall that had no size yet (hidden, then shown) is left alone, wherever the top is', () => {
  const moved: CameraLike = { x: 5, y: 6, scale: 2 };
  assert.deepEqual(cameraAfterResize({ camera: moved, userMoved: true, before: { w: 0, h: 0, top: 0 }, after: { w: 480, h: 650, top: 98 }, fit }), moved);
  assert.deepEqual(cameraAfterResize({ camera: moved, userMoved: true, before: { w: 480, h: 0, top: 0 }, after: { w: 480, h: 650, top: 98 }, fit }), moved);
});

test('what changed about the surface: height alone only with a real size before it and the same width', () => {
  assert.equal(surfaceChange(null, { w: 480, h: 600, top: 48 }), 'size');
  assert.equal(surfaceChange({ w: 0, h: 600, top: 48 }, { w: 0, h: 500, top: 48 }), 'size');
  assert.equal(surfaceChange({ w: 480, h: 0, top: 48 }, { w: 480, h: 500, top: 48 }), 'size');
  assert.equal(surfaceChange({ w: 320, h: 600, top: 48 }, { w: 480, h: 600, top: 48 }), 'size');
  assert.equal(surfaceChange({ w: 480, h: 600, top: 48 }, { w: 480, h: 550, top: 98 }), 'height');
  assert.equal(surfaceChange({ w: 480, h: 600, top: 48 }, { w: 480, h: 550, top: 48 }), 'height');
});

test('a wall that grows or shrinks at the bottom only (the bar under it) moves nothing, moved camera or not', () => {
  const moved: CameraLike = { x: 5, y: 6, scale: 2 };
  assert.deepEqual(cameraAfterResize({ camera: moved, userMoved: true, before: { w: 480, h: 600, top: 48 }, after: { w: 480, h: 540, top: 48 }, fit }), moved);
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, before: { w: 480, h: 600, top: 48 }, after: { w: 480, h: 540, top: 48 }, fit }), SHOWN);
});

test('a board in the hand holds the refit of a new width: the camera stays until it is let go', () => {
  const before = { w: 320, h: 700, top: 48 };
  const after = { w: 480, h: 650, top: 98 };
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, held: true, before, after, fit }), SHOWN);
  // Let go, the same change fits as it always did.
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, held: false, before, after, fit }), FITTED);
  // The first real size still fits, and a change of height alone still follows the top edge.
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, held: true, before: null, after, fit }), FITTED);
  assert.deepEqual(cameraAfterResize({ camera: SHOWN, userMoved: false, held: true, before, after: { w: 320, h: 650, top: 98 }, fit }), { ...SHOWN, y: SHOWN.y - 50 });
});
