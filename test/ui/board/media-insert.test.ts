// Pictures and videos the user adds (model/board/media/insert-plan.ts): their size keeps the file's shape in a bounded
// box, several land in rows around the point, a CSV is a table, a finished upload is an item in its tile's box, and
// the words a tile, a screen reader and the leave notice use.
// Mutations that must turn it red: upscale a small picture; drop the 480 bound; lay files out without the gap; treat a
// CSV as an upload; ignore the asset's size for a tile planned without one.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { MediaAsset } from '../../../src/shared/api.ts';
import {
  clockOf,
  fileRole,
  fitMediaBox,
  guessKind,
  insertLabel,
  layoutMedia,
  leftUploadsSentence,
  looksLikeHeader,
  MEDIA_BOX_MAX,
  MEDIA_GAP,
  mediaItemOps,
  mediaLabel,
  pictureLevel,
  progressLabel,
  tileStatus,
} from '../../../src/ui/model/board/media/insert-plan.ts';

test('a picture keeps its shape inside 480, never grows past its own size, and a sliver stays grabbable', () => {
  assert.deepEqual(fitMediaBox(4000, 3000, 'picture'), { w: MEDIA_BOX_MAX, h: 360 });
  assert.deepEqual(fitMediaBox(1080, 1920, 'video'), { w: 270, h: 480 });
  assert.deepEqual(fitMediaBox(64, 32, 'picture'), { w: 96, h: 48 });
  assert.deepEqual(fitMediaBox(200, 150, 'picture'), { w: 200, h: 150 });
  assert.deepEqual(fitMediaBox(null, null, 'video'), { w: 480, h: 270 });
  assert.deepEqual(fitMediaBox(0, 100, 'picture'), { w: 320, h: 240 });
});

test('files added together land in rows of four around the point, with a gap', () => {
  const boxes = layoutMedia([{ w: 100, h: 100 }, { w: 100, h: 50 }], { x: 0, y: 0 });
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0]?.x, -(200 + MEDIA_GAP) / 2);
  assert.equal((boxes[1]?.x ?? 0) - ((boxes[0]?.x ?? 0) + 100), MEDIA_GAP);
  assert.equal(boxes[1]?.y, -25, 'a shorter one sits in the middle of its row');
  const five = layoutMedia(Array.from({ length: 5 }, () => ({ w: 10, h: 10 })), { x: 0, y: 0 });
  assert.equal(five[4]?.y, (five[0]?.y ?? 0) + 10 + MEDIA_GAP, 'the fifth starts a new row');
  assert.deepEqual(layoutMedia([], { x: 0, y: 0 }), []);
});

test('a CSV or TSV is a table; anything else goes to the service', () => {
  assert.equal(fileRole('Q3.csv', ''), 'table');
  assert.equal(fileRole('data.TSV', ''), 'table');
  assert.equal(fileRole('x', 'text/csv'), 'table');
  assert.equal(fileRole('photo.heic', 'image/heic'), 'media');
  assert.equal(guessKind('clip.webm', ''), 'video');
  assert.equal(guessKind('x', 'image/png'), 'picture');
});

const asset = (extra: Partial<MediaAsset> = {}): MediaAsset => ({ rel: 'assets/sunset.png', sha: 'a'.repeat(64), bytes: 10, kind: 'picture', type: 'png', width: 800, height: 400, seconds: null, codec: null, reused: false, ...extra });

test('a finished upload is an item in its tile; a tile planned without a size takes the file shape around its middle', () => {
  const sized = mediaItemOps({ page: 'p1', asset: asset(), box: { x: 10, y: 20, w: 300, h: 150 }, sized: true, taken: () => false });
  assert.deepEqual(sized.op, { op: 'add', page: 'p1', item: { id: 'pic_1', type: 'image', x: 10, y: 20, w: 300, h: 150, src: 'assets/sunset.png' } });
  const guessed = mediaItemOps({ page: 'p1', asset: asset(), box: { x: 0, y: 0, w: 320, h: 240 }, sized: false, taken: (id) => id === 'pic_1' });
  assert.ok(guessed.op.op === 'add');
  assert.deepEqual([guessed.id, guessed.op.item.w, guessed.op.item.h, guessed.op.item.x, guessed.op.item.y], ['pic_2', 480, 240, -80, 0]);
  const video = mediaItemOps({ page: 'p1', asset: asset({ kind: 'video', type: 'mp4', rel: 'assets/clip.mp4' }), box: { x: 0, y: 0, w: 480, h: 270 }, sized: true, taken: () => false });
  assert.ok(video.op.op === 'add' && video.op.item.type === 'video');
});

test('the words: tile, progress, labels, leave, undo step, clock, level', () => {
  assert.equal(tileStatus('sending', 0.404, null), 'Uploading, 40%');
  assert.equal(tileStatus('refused', 0, 'photo.heic isn’t a picture.'), 'photo.heic isn’t a picture.');
  assert.equal(progressLabel(0.4), 'Upload progress 40 percent');
  assert.equal(mediaLabel('image', 'assets/sunset.png', 'Sunset over the bay'), 'Picture: sunset.png, alt text Sunset over the bay');
  assert.equal(mediaLabel('video', 'assets/clip.mp4', '', 'missing'), 'Video: clip.mp4, no alt text, file missing');
  assert.equal(leftUploadsSentence(2), '2 uploads were stopped because you left the board. Add the files again to finish them.');
  assert.equal(insertLabel(['picture', 'video']), 'Add 2 pictures and videos');
  assert.equal(insertLabel(['video']), 'Add video');
  assert.equal(clockOf(65), '1:05');
  assert.equal(clockOf(3725), '1:02:05');
  assert.equal(pictureLevel(300), 512);
  assert.equal(pictureLevel(2500), 2048);
  assert.equal(pictureLevel(4000), 0);
});

test('pasted cells get a header row only when a first row of words sits over numbers', () => {
  const grid = (rows: string[][]) => ({ rows, cut: false });
  assert.equal(looksLikeHeader(grid([['Name', 'Visits'], ['Home', '1,200'], ['Docs', '410']])), true);
  assert.equal(looksLikeHeader(grid([['Region', 'Share'], ['North', '42%'], ['South', '−€3.50']])), true);
  // All words: no way to tell a header from a row, so none.
  assert.equal(looksLikeHeader(grid([['Name', 'Team'], ['Ann', 'Red'], ['Bo', 'Blue']])), false);
  // A number or an empty cell in the first row: it is data.
  assert.equal(looksLikeHeader(grid([['2024', 'Visits'], ['Home', '1200']])), false);
  assert.equal(looksLikeHeader(grid([['Name', ''], ['Home', '1200']])), false);
  // One row only.
  assert.equal(looksLikeHeader(grid([['Name', 'Visits']])), false);
});
