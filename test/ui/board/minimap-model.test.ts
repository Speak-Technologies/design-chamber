import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_CAMERA_PAN_MAX } from '../../../src/shared/limits.ts';
import {
  MARK_MIN_PX,
  MAP_PAD,
  boxToMap,
  cameraCenteredOn,
  mapDefaults,
  mapKey,
  mapStorageKey,
  mapToWorld,
  mapToggleLabel,
  markOf,
  planMinimap,
} from '../../../src/ui/model/board/minimap-model.ts';

const size = { w: 200, h: 120 };
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

describe('minimap plan', () => {
  test('the content and the view both fit, with the board in proportion and centred', () => {
    const content = { x: 0, y: 0, w: 2000, h: 1000 };
    const visible = { x: 500, y: 200, w: 800, h: 500 };
    const plan = planMinimap(content, visible, size);
    for (const box of [content, visible]) {
      const m = boxToMap(plan, box);
      assert.ok(m.x >= -1e-6 && m.y >= -1e-6 && m.x + m.w <= size.w + 1e-6 && m.y + m.h <= size.h + 1e-6, JSON.stringify(m));
    }
    // 2000 x 1000 plus the padding is wider than tall, so the width decides the scale.
    assert.ok(near(plan.scale, size.w / (2000 * (1 + 2 * MAP_PAD))));
    const c = boxToMap(plan, content);
    assert.ok(near(c.x + c.w / 2, size.w / 2) && near(c.y + c.h / 2, size.h / 2));
  });

  test('a view panned far from the items stays on the map (the map shows both)', () => {
    const plan = planMinimap({ x: 0, y: 0, w: 400, h: 300 }, { x: 5000, y: 4000, w: 800, h: 500 }, size);
    const v = boxToMap(plan, { x: 5000, y: 4000, w: 800, h: 500 });
    assert.ok(v.x + v.w <= size.w + 1e-6 && v.y + v.h <= size.h + 1e-6 && v.x >= 0 && v.y >= 0);
  });

  test('an empty page shows the view alone', () => {
    const plan = planMinimap(null, { x: -100, y: -50, w: 1000, h: 600 }, size);
    const v = boxToMap(plan, { x: -100, y: -50, w: 1000, h: 600 });
    assert.ok(near(v.x + v.w / 2, size.w / 2) && near(v.y + v.h / 2, size.h / 2));
  });

  test('a point on the map is the board point it shows, and back', () => {
    const plan = planMinimap({ x: -300, y: 40, w: 900, h: 500 }, { x: 0, y: 0, w: 640, h: 400 }, size);
    const world = { x: 123.5, y: 301 };
    const on = boxToMap(plan, { ...world, w: 0, h: 0 });
    const back = mapToWorld(plan, { x: on.x, y: on.y });
    assert.ok(near(back.x, world.x, 1e-6) && near(back.y, world.y, 1e-6));
  });

  test('a view of nothing, or a map of no size, still makes a usable plan', () => {
    const plan = planMinimap(null, { x: 0, y: 0, w: 0, h: 0 }, { w: 0, h: 0 });
    assert.ok(Number.isFinite(plan.scale) && plan.scale > 0 && Number.isFinite(plan.ox) && Number.isFinite(plan.oy));
  });

  test('a tiny item is still a visible mark', () => {
    const plan = planMinimap({ x: 0, y: 0, w: 100000, h: 100000 }, { x: 0, y: 0, w: 800, h: 600 }, size);
    const mark = markOf(plan, { x: 10, y: 10, w: 20, h: 20 });
    assert.equal(mark.w, MARK_MIN_PX);
    assert.equal(mark.h, MARK_MIN_PX);
  });
});

describe('minimap moves the camera', () => {
  test('a click puts that board point in the middle of the view, at the zoom it has', () => {
    const camera = { x: 10, y: 20, scale: 2 };
    const next = cameraCenteredOn(camera, { width: 800, height: 600 }, { x: 1000, y: 500 });
    assert.equal(next.scale, 2);
    // screen = world × scale + camera: the point lands on (400, 300).
    assert.ok(near(1000 * next.scale + next.x, 400) && near(500 * next.scale + next.y, 300));
  });

  test('it never goes past the board’s own limits', () => {
    const next = cameraCenteredOn({ x: 0, y: 0, scale: 1 }, { width: 800, height: 600 }, { x: 1e12, y: -1e12 });
    assert.ok(Math.abs(next.x) <= BOARD_CAMERA_PAN_MAX && Math.abs(next.y) <= BOARD_CAMERA_PAN_MAX);
  });
});

describe('minimap keys', () => {
  const view = { width: 1000, height: 600 };
  test('arrows move the view a fifth, Shift half; the camera moves the other way', () => {
    assert.deepEqual(mapKey('ArrowRight', false, view), { kind: 'pan', dx: -200, dy: 0 });
    assert.deepEqual(mapKey('ArrowLeft', false, view), { kind: 'pan', dx: 200, dy: 0 });
    assert.deepEqual(mapKey('ArrowDown', true, view), { kind: 'pan', dx: 0, dy: -300 });
    assert.deepEqual(mapKey('ArrowUp', false, view), { kind: 'pan', dx: 0, dy: 120 });
  });
  test('plus and minus zoom, Home fits, anything else is left alone', () => {
    assert.deepEqual(mapKey('+', false, view), { kind: 'zoom', factor: 1.25 });
    assert.deepEqual(mapKey('-', false, view), { kind: 'zoom', factor: 0.8 });
    assert.deepEqual(mapKey('Home', false, view), { kind: 'fit' });
    assert.equal(mapKey('a', false, view), null);
    assert.equal(mapKey('Tab', false, view), null);
  });
});

describe('minimap by layout', () => {
  test('on for the page, off for the rail, none on the phone', () => {
    assert.deepEqual(mapDefaults('page'), { available: true, on: true });
    assert.deepEqual(mapDefaults('rail'), { available: true, on: false });
    assert.deepEqual(mapDefaults('phone'), { available: false, on: false });
  });
  test('the button says what it will do, and the choice is remembered per layout', () => {
    assert.equal(mapToggleLabel(false), 'Show minimap');
    assert.equal(mapToggleLabel(true), 'Hide minimap');
    assert.notEqual(mapStorageKey('page'), mapStorageKey('rail'));
  });
});
