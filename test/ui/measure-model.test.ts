import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clipLine, measure } from '../../src/ui/model/measure-model.ts';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

test('measure: boxes side by side give one horizontal gap', () => {
  assert.deepEqual(measure(box(10, 10, 50, 40), box(100, 20, 30, 20)), [{ x1: 60, y1: 30, x2: 100, y2: 30, value: 40 }]);
});

test('measure: boxes apart diagonally give both gaps, in whole CSS px', () => {
  const lines = measure(box(0, 0, 10, 10), box(30.4, 50.6, 10, 10));
  assert.deepEqual(lines.map((line) => line.value), [20, 41]);
});

test('measure: a box inside another gives the inset on each side, from either order', () => {
  const inner = box(20, 30, 40, 20);
  const outer = box(10, 10, 100, 100);
  const expected = [
    { x1: 10, y1: 40, x2: 20, y2: 40, value: 10 },
    { x1: 60, y1: 40, x2: 110, y2: 40, value: 50 },
    { x1: 40, y1: 10, x2: 40, y2: 30, value: 20 },
    { x1: 40, y1: 50, x2: 40, y2: 110, value: 60 },
  ];
  assert.deepEqual(measure(inner, outer), expected);
  assert.deepEqual(measure(outer, inner), expected);
});

test('measure: a side that touches draws no line', () => {
  const lines = measure(box(10, 10, 40, 40), box(10, 10, 100, 100));
  assert.deepEqual(lines.map((line) => line.value), [60, 60]);
  assert.deepEqual(measure(box(0, 0, 10, 10), box(10, 0, 10, 10)), [], 'touching boxes');
  assert.deepEqual(measure(box(5, 5, 20, 20), box(5, 5, 20, 20)), [], 'the same box');
});

test('measure: a sub-pixel difference is not a line', () => {
  assert.deepEqual(measure(box(10.2, 10, 40, 40), box(10, 10, 40.4, 40)), []);
});

test('measure: overlapping boxes with neither inside the other give nothing', () => {
  assert.deepEqual(measure(box(0, 0, 50, 50), box(30, 30, 50, 50)), []);
});

test('clipLine: a line is cut to the visible frame and keeps its real number; one wholly outside goes', () => {
  const area = box(0, 0, 200, 100);
  assert.deepEqual(clipLine({ x1: 50, y1: -40, x2: 50, y2: 30, value: 70 }, area), { x1: 50, y1: 0, x2: 50, y2: 30, value: 70 });
  assert.equal(clipLine({ x1: 50, y1: 110, x2: 50, y2: 150, value: 40 }, area), null);
  assert.equal(clipLine({ x1: -20, y1: 120, x2: 80, y2: 120, value: 100 }, area), null);
});
