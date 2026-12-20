import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_CAMERA_SCALE_MAX, BOARD_CAMERA_SCALE_MIN } from '../../../src/shared/limits.ts';
import {
  boardPanBy,
  boardWheelPan,
  boardWheelZoom,
  boardZoomAt,
  clampBoardScale,
  fitBoardBox,
  lerpCamera,
  toScreen,
  toWorld,
  visibleWorld,
  zoomLabel,
} from '../../../src/ui/model/board/camera.ts';
import { createLocalGridIndex, GRID_OVERSIZE_CELLS, GRID_CELL } from '../../../src/ui/model/board/grid-index.ts';
import {
  BASE_ROOM,
  baseCanvasSize,
  baseComposition,
  baseTransform,
  boardDpr,
  LEVEL_KEEP_FACTOR,
  ladderLevel,
  nextLevel,
  TILE_PX,
  tileBox,
  tileDeviceRect,
  tilesFor,
} from '../../../src/ui/model/board/tiles.ts';
import { near } from './helpers.ts';

describe('board camera', () => {
  test('zoom keeps the board point under the cursor still', () => {
    const cam = { x: 40, y: -20, scale: 0.8 };
    const at = { x: 300, y: 200 };
    const before = toWorld(cam, at);
    const next = boardZoomAt(cam, 2.4, at);
    const after = toWorld(next, at);
    assert.equal(next.scale, 2.4);
    assert.ok(near(before.x, after.x) && near(before.y, after.y));
  });

  test('zoom is clamped to the board limits, and bad values leave the camera', () => {
    assert.equal(clampBoardScale(100), BOARD_CAMERA_SCALE_MAX);
    assert.equal(clampBoardScale(0.0001), BOARD_CAMERA_SCALE_MIN);
    assert.equal(clampBoardScale(Number.NaN), 1);
    const cam = { x: 0, y: 0, scale: 1 };
    assert.deepEqual(boardWheelZoom(cam, Number.NaN, { x: 0, y: 0 }), cam);
    assert.deepEqual(boardPanBy(cam, Number.POSITIVE_INFINITY, 0), cam);
  });

  test('Ctrl+wheel down zooms out, up zooms in; a plain wheel pans; Shift turns it sideways', () => {
    const cam = { x: 0, y: 0, scale: 1 };
    assert.ok(boardWheelZoom(cam, 100, { x: 0, y: 0 }).scale < 1);
    assert.ok(boardWheelZoom(cam, -100, { x: 0, y: 0 }).scale > 1);
    assert.deepEqual(boardWheelPan(cam, 0, 30, false), { x: 0, y: -30, scale: 1 });
    assert.deepEqual(boardWheelPan(cam, 0, 30, true), { x: -30, y: 0, scale: 1 });
  });

  test('fit centres the box and never zooms above the maximum', () => {
    const view = { width: 1000, height: 600 };
    const cam = fitBoardBox({ x: 0, y: 0, w: 200, h: 100 }, view, { maxScale: 1 });
    assert.equal(cam.scale, 1);
    const centre = toScreen(cam, { x: 100, y: 50 });
    assert.ok(near(centre.x, 500) && near(centre.y, 300));
    const big = fitBoardBox({ x: 0, y: 0, w: 10_000, h: 2_000 }, view);
    assert.ok(big.scale < 0.1);
  });

  test('visible world matches the screen corners', () => {
    const cam = { x: -100, y: 50, scale: 2 };
    const w = visibleWorld(cam, { width: 800, height: 400 });
    const tl = toWorld(cam, { x: 0, y: 0 });
    assert.ok(near(w.x, tl.x) && near(w.y, tl.y) && near(w.w, 400) && near(w.h, 200));
  });

  test('a camera animation ends exactly on its target', () => {
    const from = { x: 0, y: 0, scale: 1 };
    const to = { x: 300, y: -100, scale: 4 };
    assert.deepEqual(lerpCamera(from, to, 1, { width: 800, height: 600 }), to);
    const mid = lerpCamera(from, to, 0.5, { width: 800, height: 600 });
    assert.ok(near(mid.scale, 2, 1e-9));
  });

  test('the zoom label is a whole percent', () => {
    assert.equal(zoomLabel(0.456), '46%');
    assert.equal(zoomLabel(100), `${BOARD_CAMERA_SCALE_MAX * 100}%`);
  });
});

describe('board spatial index (stand-in for the shared one)', () => {
  test('a query returns what touches the box, once each', () => {
    const index = createLocalGridIndex();
    index.set('a', { x: 0, y: 0, w: 100, h: 100 });
    index.set('b', { x: 2000, y: 2000, w: 100, h: 100 });
    index.set('wide', { x: -400, y: 0, w: GRID_CELL * 3, h: 100 });
    assert.deepEqual(index.query({ x: 50, y: 50, w: 10, h: 10 }).sort(), ['a', 'wide']);
    assert.deepEqual(index.query({ x: 1990, y: 1990, w: 20, h: 20 }), ['b']);
    index.set('a', { x: 5000, y: 5000, w: 10, h: 10 });
    assert.deepEqual(index.query({ x: 50, y: 50, w: 10, h: 10 }), ['wide']);
    index.remove('wide');
    assert.deepEqual(index.query({ x: 50, y: 50, w: 10, h: 10 }), []);
  });

  test('an item over too many cells sits in the oversize list and is still found', () => {
    const index = createLocalGridIndex();
    const side = GRID_CELL * (Math.sqrt(GRID_OVERSIZE_CELLS) + 2);
    index.set('huge', { x: 0, y: 0, w: side, h: side });
    assert.deepEqual(index.query({ x: side / 2, y: side / 2, w: 1, h: 1 }), ['huge']);
    assert.deepEqual(index.query({ x: side + 10, y: 0, w: 1, h: 1 }), []);
  });

  test('a box that is not finite is not filed', () => {
    const index = createLocalGridIndex();
    index.set('bad', { x: Number.NaN, y: 0, w: 10, h: 10 });
    assert.equal(index.size(), 0);
  });
});

describe('board tiles (AD-13)', () => {
  test('tiles cover the view, and neighbours meet without seams when scaled', () => {
    const world = { x: -130, y: 75, w: 900, h: 500 };
    const coords = tilesFor(world, 1, 1);
    for (const corner of [
      { x: world.x, y: world.y },
      { x: world.x + world.w, y: world.y + world.h },
    ]) {
      assert.ok(coords.some((c) => {
        const b = tileBox(1, 1, c);
        return corner.x >= b.x && corner.x <= b.x + b.w && corner.y >= b.y && corner.y <= b.y + b.h;
      }));
    }
    const cam = { x: 13.37, y: -7.1, scale: 0.731 };
    const a = tileDeviceRect(cam, 1, 1, { tx: 3, ty: 2 });
    const b = tileDeviceRect(cam, 1, 1, { tx: 4, ty: 2 });
    assert.equal(a.x + a.w, b.x);
  });

  test('a degenerate view does not ask for millions of tiles', () => {
    assert.deepEqual(tilesFor({ x: 0, y: 0, w: 1e9, h: 1e9 }, 1, 1), []);
  });

  test('during a gesture the level holds within the keep factor, then moves to the ladder', () => {
    assert.equal(nextLevel(null, 0.37, true), 0.37);
    assert.equal(nextLevel(1, 0.37, false), 0.37);
    assert.equal(nextLevel(1, 1.2, true), 1);
    assert.equal(nextLevel(1, 1 / LEVEL_KEEP_FACTOR + 0.01, true), 1);
    const moved = nextLevel(1, 0.3, true);
    assert.ok(near(moved, ladderLevel(0.3)));
    assert.ok(moved / 0.3 <= Math.SQRT2 ** 0.5 + 1e-9 && 0.3 / moved <= Math.SQRT2 ** 0.5 + 1e-9);
  });

  test('the static canvas, moved by its transform, shows every board point where the camera puts it', () => {
    const view = { width: 1400, height: 900 };
    for (const dpr of [1, 2]) {
      const room = baseCanvasSize(view, dpr);
      assert.equal(room.width, Math.ceil(view.width * dpr * BASE_ROOM));
      for (const [camera, level] of [
        [{ x: 120.3, y: -45.8, scale: 0.155 }, 0.155],
        [{ x: 120.3, y: -45.8, scale: 0.12 }, 0.155],
        [{ x: -900, y: 40, scale: 2.7 }, 2],
      ] as const) {
        const comp = baseComposition(camera, view, level, dpr, room);
        // The composition covers the view, even zoomed out by the keep factor.
        const seen = visibleWorld(camera, view);
        assert.ok(comp.world.x <= seen.x && comp.world.y <= seen.y && comp.world.x + comp.world.w >= seen.x + seen.w && comp.world.y + comp.world.h >= seen.y + seen.h);
        // Composed on whole device px, so tiles copy 1:1.
        assert.ok(Number.isInteger(Math.round(comp.camera.x * dpr * 1e6) / 1e6));
        const t = baseTransform(comp.camera, camera, dpr);
        for (const p of [
          { x: 0, y: 0 },
          { x: 3000, y: -1200 },
        ]) {
          const onCanvas = { x: p.x * comp.camera.scale + comp.camera.x, y: p.y * comp.camera.scale + comp.camera.y };
          const shown = { x: onCanvas.x * t.k + t.x, y: onCanvas.y * t.k + t.y };
          const want = toScreen(camera, p);
          // At the level's zoom the picture is moved by whole device px only (sharp), so it may sit up to half a px off.
          assert.ok(Math.abs(shown.x - want.x) <= 0.5 / dpr + 1e-6 && Math.abs(shown.y - want.y) <= 0.5 / dpr + 1e-6, `${dpr} ${JSON.stringify(camera)}`);
        }
        if (camera.scale === level) assert.equal(t.k, 1);
      }
    }
  });

  test('the drawing pixel ratio is the screen one, at most 2', () => {
    assert.equal(boardDpr(3), 2);
    assert.equal(boardDpr(1.5), 1.5);
    assert.equal(boardDpr(Number.NaN), 1);
    assert.equal(boardDpr(0.5), 1);
    assert.equal(TILE_PX % 2, 0);
  });
});
