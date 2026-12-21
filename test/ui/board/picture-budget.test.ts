// The picture store's decoded-bytes count (QA round 2, finding 9): a picture forgotten (replaced or removed) while its
// pixels are still being decoded must not leave those bytes counted, or the budget shrinks for good and pictures in
// view are let go for room that is not used.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { MediaCache, MediaHandle } from '../../../src/guest/whiteboard/media-cache.ts';
import { createPictureStore } from '../../../src/ui/whiteboard/media/pictures.ts';

type Deferred = { resolve: () => void; reject: (error: Error) => void };

/** A stand-in `Image` whose decode waits until the test says so; its size is 100 by 50. */
const decodes: Deferred[] = [];
class FakeImage {
  decoding = '';
  src = '';
  naturalWidth = 100;
  naturalHeight = 50;
  decode(): Promise<void> {
    return new Promise((resolve, reject) => decodes.push({ resolve, reject }));
  }
}

const settle = async (): Promise<void> => {
  for (let n = 0; n < 20; n += 1) await Promise.resolve();
};

const rig = () => {
  const handle = (): MediaHandle => ({ url: 'blob:pic', sha: 'a'.repeat(64), bytes: 10, mime: 'image/png', facts: { width: 100, height: 50 } as MediaHandle['facts'], release: () => undefined });
  const cache: MediaCache = { load: async () => handle(), bytes: 0, clear: () => undefined };
  const win = {
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
    createImageBitmap: async () => ({ width: 1, height: 1, close: () => undefined }),
  };
  const doc = { defaultView: win } as unknown as Document;
  const client = { call: async () => { throw new Error('no service here'); }, uploadBinary: async () => { throw new Error('no service here'); } } as never;
  return createPictureStore({ slug: 'board', client, cache, phone: false, doc });
};

test('a picture forgotten while it decodes leaves the decoded-bytes count where it was', async () => {
  const before = (globalThis as { Image?: unknown }).Image;
  (globalThis as { Image?: unknown }).Image = FakeImage;
  try {
    const store = rig();
    // First ask starts the read; once read, the next ask starts the decode (the file itself: 100 px is under 512).
    store.source.picture('assets/a.png', 100);
    await settle();
    store.source.picture('assets/a.png', 100);
    await settle();
    assert.equal(decodes.length, 1, 'one decode is waiting');
    store.forget('assets/a.png');
    decodes.shift()?.resolve();
    await settle();
    assert.equal(store.bytes(), 0, 'the forgotten picture’s pixels are not counted');

    // A picture still kept counts its pixels (the count is not simply never raised).
    store.source.picture('assets/b.png', 100);
    await settle();
    store.source.picture('assets/b.png', 100);
    await settle();
    decodes.shift()?.resolve();
    await settle();
    assert.equal(store.bytes(), 100 * 50 * 4);
    store.forget('assets/b.png');
    assert.equal(store.bytes(), 0);
    store.dispose();
  } finally {
    (globalThis as { Image?: unknown }).Image = before;
  }
});
