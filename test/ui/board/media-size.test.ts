// The size a dropped, pasted or replacing file takes on the board (`sizeUpload` in src/ui/whiteboard/media-layer.ts):
// its bytes are judged before the browser decodes them, so a tiny GIF that asks for a huge frame is never decoded (KI-206).
// Mutation that must turn it red: `isDecodablePicture` dropped from `sizeUpload`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { UploadFile } from '../../../src/guest/whiteboard/media-cache.ts';
import { sizeUpload } from '../../../src/ui/whiteboard/media-layer.ts';
import { gif } from '../../shared/board/media-fixtures.ts';

const file = (bytes: Uint8Array, name: string): UploadFile => Object.assign(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/gif' }), { name });

const decoder = () => {
  const seen: string[] = [];
  const decode = (picture: UploadFile) => {
    seen.push(picture.name);
    return Promise.resolve({ width: 200, height: 100, close: () => undefined });
  };
  return { seen, decode };
};

test('a GIF whose frame is far bigger than its screen is never decoded to size its tile', async () => {
  const { seen, decode } = decoder();
  // A 1x1 screen with a 65,535 px first frame.
  const bomb = Uint8Array.from([...new TextEncoder().encode('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 255, 255, 255, 255, 0, 2, 1, 0, 0, 0x3b]);
  assert.equal((await sizeUpload(file(bomb, 'bomb.gif'), decode)).sized, false, 'it takes the default size');
  assert.deepEqual(seen, [], 'the browser is never asked to decode it');
});

test('a sound GIF is sized from its pixels, and the default is used when the browser cannot read it', async () => {
  const { seen, decode } = decoder();
  const size = await sizeUpload(file(gif(200, 100), 'ok.gif'), decode);
  assert.equal(size.sized, true);
  assert.equal(size.w / size.h, 2);
  assert.deepEqual(seen, ['ok.gif']);
  assert.equal((await sizeUpload(file(gif(200, 100), 'ok.gif'), () => Promise.reject(new Error('no')))).sized, false);
});
