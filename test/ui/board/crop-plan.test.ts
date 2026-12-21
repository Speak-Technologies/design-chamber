// Cropping a picture on the board (W2 "Crop (double-click)"): the crop is a window on the whole picture; the item's box
// is that window, so the picture keeps its scale while the window changes. Pure rules.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { cropOps, dragCrop, nudgeCrop, pictureExtent, CROP_MIN } from '../../../src/ui/model/board/media/crop-plan.ts';

const picture = (extra: Record<string, unknown> = {}): BoardItem => ({ id: 'img', type: 'image', x: 100, y: 100, w: 400, h: 200, src: 'assets/a.png', ...extra }) as unknown as BoardItem;
const apply = (item: BoardItem, ops: ReturnType<typeof cropOps>): BoardItem => {
  const board = { schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [item] }] } as BoardFile;
  const out = applyOps(board, ops);
  assert.deepEqual(out.skipped, []);
  const next = out.board.pages[0]?.items[0];
  assert.ok(next);
  return next;
};

test('the whole picture is the box when nothing is cropped, and reaches past the box when it is', () => {
  assert.deepEqual(pictureExtent(picture()), { x: 100, y: 100, w: 400, h: 200 });
  // Showing the middle half across: the whole picture is twice as wide and starts a quarter of it to the left.
  assert.deepEqual(pictureExtent(picture({ crop: { x: 0.25, y: 0, w: 0.5, h: 1 } })), { x: -100, y: 100, w: 800, h: 200 });
});

test('a crop is set as the new box and the window on the picture, in one step; the whole picture again clears it', () => {
  const item = picture();
  const extent = pictureExtent(item);
  const cropped = apply(item, cropOps(item, extent, { x: 200, y: 150, w: 200, h: 100 }));
  assert.deepEqual([cropped.x, cropped.y, cropped.w, cropped.h], [200, 150, 200, 100]);
  assert.deepEqual(cropped.crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  // Back to the whole picture: no crop is kept.
  const whole = apply(cropped, cropOps(cropped, pictureExtent(cropped), pictureExtent(cropped)));
  assert.equal(whole.crop, undefined);
  assert.deepEqual([whole.x, whole.y, whole.w, whole.h], [100, 100, 400, 200]);
  // The same window is no step.
  assert.deepEqual(cropOps(item, extent, extent), []);
});

test('dragging a handle moves that edge inside the picture, never past it or smaller than the least size', () => {
  const extent = { x: 0, y: 0, w: 400, h: 200 };
  const start = { x: 0, y: 0, w: 400, h: 200 };
  assert.deepEqual(dragCrop(start, extent, 'w', 100, 0, false), { x: 100, y: 0, w: 300, h: 200 });
  assert.deepEqual(dragCrop(start, extent, 'se', -100, -50, false), { x: 0, y: 0, w: 300, h: 150 });
  assert.deepEqual(dragCrop(start, extent, 'e', 300, 0, false), start, 'never past the picture');
  assert.deepEqual(dragCrop(start, extent, 'w', 399, 0, false), { x: 400 - CROP_MIN, y: 0, w: CROP_MIN, h: 200 });
  // Shift on a corner keeps the window's shape.
  const kept = dragCrop(start, extent, 'se', -200, 0, true);
  assert.equal(kept.w / kept.h, 2);
});

test('dragging the window moves it inside the picture', () => {
  const extent = { x: 0, y: 0, w: 400, h: 200 };
  const window = { x: 100, y: 50, w: 100, h: 100 };
  assert.deepEqual(dragCrop(window, extent, 'move', 50, 20, false), { x: 150, y: 70, w: 100, h: 100 });
  assert.deepEqual(dragCrop(window, extent, 'move', 900, 900, false), { x: 300, y: 100, w: 100, h: 100 });
});

test('the keyboard moves the window (Shift: further) and Alt grows or shrinks it from its right or bottom edge', () => {
  const extent = { x: 0, y: 0, w: 400, h: 200 };
  const window = { x: 100, y: 50, w: 100, h: 100 };
  assert.deepEqual(nudgeCrop(window, extent, 'ArrowRight', false, false), { x: 104, y: 50, w: 100, h: 100 });
  assert.deepEqual(nudgeCrop(window, extent, 'ArrowUp', true, false), { x: 100, y: 10, w: 100, h: 100 });
  assert.deepEqual(nudgeCrop(window, extent, 'ArrowLeft', false, true), { x: 100, y: 50, w: 96, h: 100 });
  assert.deepEqual(nudgeCrop(window, extent, 'ArrowDown', false, true), { x: 100, y: 50, w: 100, h: 104 });
  assert.equal(nudgeCrop(window, extent, 'Enter', false, false), null);
});
