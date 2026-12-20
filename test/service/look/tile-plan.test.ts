// The look's tile planner (documentation/specs/phase-4-agent-playbook.md C.3): every picture at most 1,600 px a
// side, never drawn below half size, at most six tiles a target, at most twelve pictures a call.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LOOK_PICTURES_MAX, LOOK_SCALE_MIN, LOOK_SIDE_MAX, LOOK_TILES_MAX } from '../../../src/shared/limits.ts';
import { createPictureBudget, elementRegion, overviewSize, planRowPictures, planTiles, ROW_PICTURE_BAND, ROW_PICTURE_GAP } from '../../../src/service/look/tile-plan.ts';

/** The device px a tile becomes (Chrome rounds each side up). */
const device = (css: number, scale: number): number => Math.ceil(css * scale);

test('a 9,000 px page at Laptop is six tiles of at most 1,600 px, top to bottom, and nothing is left', () => {
  const plan = planTiles({ left: 0, top: 0, width: 1280, height: 9000 });
  assert.equal(plan.scale, 1);
  assert.equal(plan.tiles.length, 6);
  assert.equal(plan.total, 6);
  assert.equal(plan.next, null);
  assert.deepEqual(plan.tiles.map((tile) => tile.y), [0, 1600, 3200, 4800, 6400, 8000]);
  assert.equal(plan.tiles.at(-1)?.height, 1000);
  for (const tile of plan.tiles) {
    assert.ok(device(tile.width, plan.scale) <= LOOK_SIDE_MAX && device(tile.height, plan.scale) <= LOOK_SIDE_MAX, JSON.stringify(tile));
  }
});

test('past six tiles the plan stops and names where the rest starts; --from starts there', () => {
  const plan = planTiles({ left: 0, top: 0, width: 1280, height: 12_000 });
  assert.equal(plan.tiles.length, LOOK_TILES_MAX);
  assert.equal(plan.total, 8);
  assert.equal(plan.next, 9600);
  const rest = planTiles({ left: 0, top: 0, width: 1280, height: 12_000, from: 9600 });
  assert.deepEqual(rest.tiles.map((tile) => [tile.y, tile.height]), [[9600, 1600], [11_200, 800]]);
  assert.equal(rest.next, null);
});

test('a page wider than 1,600 is drawn smaller to fit, and never below half size (then it is cut at the right)', () => {
  const wide = planTiles({ left: 0, top: 0, width: 1920, height: 3000 });
  assert.equal(wide.scale, LOOK_SIDE_MAX / 1920);
  for (const tile of wide.tiles) assert.ok(device(tile.width, wide.scale) <= LOOK_SIDE_MAX && device(tile.height, wide.scale) <= LOOK_SIDE_MAX);
  const huge = planTiles({ left: 0, top: 0, width: 4000, height: 1000 });
  assert.equal(huge.scale, LOOK_SCALE_MIN);
  assert.equal(huge.tiles[0]?.width, 3200);
  assert.ok(device(huge.tiles[0]?.width ?? 0, huge.scale) <= LOOK_SIDE_MAX);
});

test('an element is drawn at 2 device px per CSS px when that stays within 1,600, else at 1', () => {
  const small = planTiles({ ...regionOf(elementRegion({ x: 100, y: 50, width: 200, height: 40 }, { width: 1280, height: 3000 })), prefer: 2 });
  assert.equal(small.scale, 2);
  assert.ok(device(small.tiles[0]?.width ?? 0, 2) <= LOOK_SIDE_MAX);
  const big = planTiles({ ...regionOf(elementRegion({ x: 0, y: 0, width: 1000, height: 300 }, { width: 1280, height: 3000 })), prefer: 2 });
  assert.equal(big.scale, 1);
});

test("an element's region is its box plus 24 px, clipped to the document", () => {
  assert.deepEqual(elementRegion({ x: 100, y: 50, width: 200, height: 40 }, { width: 1280, height: 3000 }), { x: 76, y: 26, width: 248, height: 88 });
  assert.deepEqual(elementRegion({ x: 5, y: 2, width: 20, height: 10 }, { width: 30, height: 20 }), { x: 0, y: 0, width: 30, height: 20 });
});

test('a 12-screen flow of 1,080 px boards splits into pictures of consecutive screens, each at scale 0.5 or more and within 1,600', () => {
  const plan = planRowPictures({ count: 12, cellWidth: 1080, cellHeight: 800 });
  assert.ok(plan.pictures.length > 1);
  let expected = 0;
  for (const picture of plan.pictures) {
    assert.equal(picture.start, expected, 'consecutive screens');
    expected = picture.end;
    assert.ok(picture.scale >= LOOK_SCALE_MIN, `scale ${picture.scale}`);
    const boards = picture.end - picture.start;
    const width = boards * device(picture.cropWidth, picture.scale) + (boards - 1) * ROW_PICTURE_GAP;
    const height = device(picture.cropHeight, picture.scale) + ROW_PICTURE_BAND;
    assert.ok(width <= LOOK_SIDE_MAX && height <= LOOK_SIDE_MAX, `${width}×${height}`);
  }
  // Two boards a picture at 0.73: six pictures, every screen shown.
  assert.deepEqual(plan.pictures.map((picture) => picture.end - picture.start), [2, 2, 2, 2, 2, 2]);
  assert.equal(plan.total, 6);
  assert.equal(expected, 12);
});

test('a row needing more than six pictures shows six and says how many there are', () => {
  const plan = planRowPictures({ count: 20, cellWidth: 1600, cellHeight: 800 });
  assert.equal(plan.pictures.length, LOOK_TILES_MAX);
  assert.equal(plan.total, 20);
  assert.equal(plan.pictures.at(-1)?.end, 6);
});

test('a row that fits at scale 0.5 or more is one picture at the largest scale up to 1', () => {
  const three = planRowPictures({ count: 3, cellWidth: 390, cellHeight: 844 });
  assert.equal(three.pictures.length, 1);
  assert.equal(three.pictures[0]?.scale, 1);
  const two = planRowPictures({ count: 2, cellWidth: 1280, cellHeight: 800 });
  assert.equal(two.pictures.length, 1);
  assert.ok((two.pictures[0]?.scale ?? 0) >= LOOK_SCALE_MIN && (two.pictures[0]?.scale ?? 1) < 1);
});

test('a board too tall at the scale its width allows is cut at the bottom, not drawn smaller than half', () => {
  const plan = planRowPictures({ count: 1, cellWidth: 390, cellHeight: 6000 });
  const [picture] = plan.pictures;
  assert.ok(picture);
  assert.equal(picture.scale, LOOK_SCALE_MIN);
  assert.ok(device(picture.cropHeight, picture.scale) + ROW_PICTURE_BAND <= LOOK_SIDE_MAX);
  assert.ok(picture.cropHeight < 6000);
});

test('the wall overview is drawn down to 1,600 on its longest side and never enlarged', () => {
  assert.deepEqual(overviewSize(3200, 1000), { width: 1600, height: 500, factor: 0.5 });
  assert.deepEqual(overviewSize(800, 600), { width: 800, height: 600, factor: 1 });
});

test('the call allows twelve pictures, then refuses and remembers it did', () => {
  const budget = createPictureBudget();
  for (let index = 0; index < LOOK_PICTURES_MAX; index += 1) assert.equal(budget.take(), true);
  assert.equal(budget.refused, false);
  assert.equal(budget.take(), false);
  assert.equal(budget.used, LOOK_PICTURES_MAX);
  assert.equal(budget.refused, true);
});

const regionOf = (tile: { x: number; y: number; width: number; height: number }) => ({ left: tile.x, top: tile.y, width: tile.width, height: tile.height });
