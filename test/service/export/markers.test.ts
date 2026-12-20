// WP-A2a, B14-2: where a PDF comment marker sits (src/service/export/runners.ts `pinMarkers`).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pinMarkers } from '../../../src/service/export/runners.ts';

const entry = (id: string, rect: { x: number; y: number; w: number; h: number }, number: number) => ({
  comment: { id, anchor: { selector: '#x', text: '', html: '', rect, point: { x: 0, y: 0 } } },
  item: { number },
});

test('a resolved anchor wins; otherwise the stored {x, y, w, h} rect places the marker', () => {
  const markers = pinMarkers(
    [entry('c_aaaa', { x: 5, y: 5, w: 10, h: 10 }, 1), entry('c_bbbb', { x: 40, y: 300, w: 80, h: 20 }, 2), entry('c_cccc', { x: 12, y: 34, w: 0, h: 0 }, 3)],
    [{ id: 'c_aaaa', rect: { x: 100, y: 200 } }],
    640,
    400,
  );
  assert.deepEqual(markers, [
    { x: 100, y: 200, number: 1 },
    { x: 40, y: 300, number: 2 },
    { x: 12, y: 34, number: 3 },
  ]);
});

test('a pin made outside the picture gets no marker', () => {
  assert.deepEqual(pinMarkers([entry('c_dddd', { x: 10, y: 900, w: 20, h: 20 }, 1)], [], 640, 400), []);
});
