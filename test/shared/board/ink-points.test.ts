// Ink points: reading a stroke's flat list from an untrusted file, writing it back, and pressure.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { dedupe, hasRealPressure, INK_COORD_MAX, INK_PATH_LENGTH_MAX, INK_RAW_POINTS_MAX, NO_PRESSURE, pressureFor, readPoints, writePoints } from '../../../src/shared/board/ink/points.ts';
import { HOSTILE } from './ink-helpers.ts';

describe('readPoints', () => {
  test('reads triples, offsets by the item origin, and round trips through writePoints', () => {
    const points = readPoints([1, 2, 0.25, 3, 4, 0.75], 10, 20);
    assert.deepEqual(points, [{ x: 11, y: 22, p: 0.25 }, { x: 13, y: 24, p: 0.75 }]);
    assert.deepEqual(writePoints(points, 10, 20), [1, 2, 0.25, 3, 4, 0.75]);
  });

  test('a point with a bad x or y is skipped, a bad pressure becomes "none reported"', () => {
    const points = readPoints([NaN, 1, 0.5, 1, Infinity, 0.5, '3', 4, 0.5, 5, 6, NaN, 7, 8, 9]);
    assert.deepEqual(points, [{ x: 5, y: 6, p: NO_PRESSURE }, { x: 7, y: 8, p: 1 }]);
  });

  test('coordinates are clamped to the board limit and never throw, whatever the value', () => {
    const points = readPoints([1e300, -1e300, 0.5]);
    assert.deepEqual(points, [{ x: INK_COORD_MAX, y: -INK_COORD_MAX, p: 0.5 }]);
    for (const bad of HOSTILE) {
      assert.doesNotThrow(() => readPoints(bad));
      assert.doesNotThrow(() => readPoints([bad, bad, bad, 1, 2, 3], bad as number, bad as number));
    }
    assert.deepEqual(readPoints('abc'), []);
    assert.deepEqual(readPoints(null), []);
  });

  test('a list longer than the raw cap is sampled evenly and keeps its last point', () => {
    const count = INK_RAW_POINTS_MAX * 2 + 7;
    const flat: number[] = [];
    for (let i = 0; i < count; i += 1) flat.push(i, 0, 0.5);
    const points = readPoints(flat);
    assert.ok(points.length <= INK_RAW_POINTS_MAX + 1, `kept ${points.length}`);
    assert.equal(points[0]?.x, 0);
    assert.equal(points[points.length - 1]?.x, count - 1);
  });

  test('a path longer than the length cap is cut there', () => {
    const flat: number[] = [];
    for (let i = 0; i < 40; i += 1) flat.push(i % 2 === 0 ? -INK_COORD_MAX : INK_COORD_MAX, 0, 0.5);
    const points = readPoints(flat);
    assert.ok(points.length < 40);
    let length = 0;
    for (let i = 1; i < points.length; i += 1) length += Math.hypot((points[i]?.x ?? 0) - (points[i - 1]?.x ?? 0), (points[i]?.y ?? 0) - (points[i - 1]?.y ?? 0));
    assert.ok(length <= INK_PATH_LENGTH_MAX);
  });
});

describe('pressure', () => {
  test('0 and 0.5 are "no pressure"; any other value is a device that reports it', () => {
    assert.equal(hasRealPressure([{ p: 0.5 }, { p: 0 }, { p: 0.5 }]), false);
    assert.equal(hasRealPressure([{ p: 0.5 }, { p: 0.31 }]), true);
    assert.equal(hasRealPressure([{ p: NaN }]), false);
  });

  test('pressureFor stores 0.5 until the device has shown it reports pressure', () => {
    assert.equal(pressureFor(0.9, false), NO_PRESSURE);
    assert.equal(pressureFor(0.9, true), 0.9);
    assert.equal(pressureFor(7, true), 1);
    assert.equal(pressureFor(NaN, true), NO_PRESSURE);
  });

  test('writePoints drops non-finite points and rounds', () => {
    assert.deepEqual(writePoints([{ x: 1.23456, y: -0.001, p: 0.123456 }, { x: NaN, y: 1, p: 1 }]), [1.23, 0, 0.123]);
  });
});

describe('dedupe', () => {
  test('drops points closer than the minimum, keeps the first and the last, and a lone point', () => {
    const out = dedupe([{ x: 0, y: 0, p: 1 }, { x: 0.001, y: 0, p: 1 }, { x: 5, y: 0, p: 1 }, { x: 5.001, y: 0, p: 1 }], 0.5);
    assert.deepEqual(out.map((p) => p.x), [0, 5, 5.001]);
    assert.equal(dedupe([{ x: 1, y: 1, p: 1 }], 1).length, 1);
    assert.deepEqual(dedupe([], 1), []);
  });
});
