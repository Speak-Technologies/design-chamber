// A whiteboard's thumbnail (phase-4-whiteboard-technical AD-21): the adapter's trusted render, taken by the offline
// browser and kept only in the board's `.chamber/`. Behind the type's shipped state: in a build that does not ship the
// whiteboard, the thumbnail routes answer the newer-type 409 and nothing is drawn or written.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import type { ThumbnailResponse } from '../../../src/shared/api.ts';
import { THUMB_WIDTH } from '../../../src/shared/limits.ts';
import type { BrowserResolution } from '../../../src/service/chrome.ts';
import { ApiError } from '../../../src/service/http.ts';
import {
  createThumbnailService,
  ensureThumbnailService,
  ITEM_THUMB_CSP,
  ITEM_THUMB_FILE,
  ITEM_THUMB_HEIGHT_MAX,
  pngSize,
  thumbnailItemOf,
  withThumbCsp,
  type ItemOf,
  type ThumbnailServiceFull,
} from '../../../src/service/thumbnails.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { sleep } from '../render/harness.ts';
import { BOARD_TEXT, setupBoard, SLUG, type BoardRig } from './board-fixtures.ts';

const NO_BROWSER: BrowserResolution = { path: null, source: 'none' };

/** Everything in the board folder outside `.chamber/`, with sizes: what the thumbnail must never change. */
const outsideChamber = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(path.join(dir, rel), { withFileTypes: true })) {
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (name === '.chamber') continue;
      if (entry.isDirectory()) await walk(name);
      else out.push(`${name}:${(await stat(path.join(dir, name))).size}`);
    }
  };
  await walk('');
  return out.sort();
};

const thumbsFor = async (t: TestContext, rig: BoardRig, browser: () => BrowserResolution, itemOf?: (slug: string) => Promise<ItemOf>): Promise<{ thumbs: ThumbnailServiceFull; osTmp: string }> => {
  const osTmp = await useTmpRoot(t, 'dc-thumb-os-');
  const thumbs = createThumbnailService({
    store: rig.ctx.store,
    settings: rig.ctx.settings,
    hub: rig.ctx.hub,
    log: rig.ctx.log,
    onDispose: rig.ctx.onDispose,
    renders: rig.ctx.renders,
    resolveBrowser: browser,
    itemOf: itemOf ?? thumbnailItemOf(rig.ctx),
    tmpdir: () => osTmp.root,
    platform: 'linux',
    isRoot: () => false,
  });
  return { thumbs, osTmp: osTmp.root };
};

const settle = async (thumbs: ThumbnailServiceFull, slug: string, timeoutMs = 30_000): Promise<ThumbnailResponse> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await thumbs.get(slug);
    if (state.state !== 'pending') return state;
    if (Date.now() > deadline) throw new Error(`thumbnail still pending after ${timeoutMs} ms`);
    await sleep(100);
  }
};

describe('whiteboard thumbnail: the shipped gate', () => {
  test('a build that does not ship the whiteboard answers the newer-type 409 and writes nothing', async (t) => {
    const rig = await setupBoard(t, { shipped: false });
    const before = await outsideChamber(rig.dir);
    const thumbs = ensureThumbnailService(rig.ctx);
    await assert.rejects(thumbs.get(SLUG), (error: unknown) => error instanceof ApiError && error.code === 'conflict');
    await assert.rejects(thumbs.refresh(SLUG), (error: unknown) => error instanceof ApiError && error.code === 'conflict');
    rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['board.json'] });
    await sleep(2_500);
    assert.deepEqual(await outsideChamber(rig.dir), before);
    assert.equal(existsSync(path.join(rig.dir, '.chamber', 'thumb.png')), false);
    assert.equal(existsSync(path.join(rig.dir, '.chamber', 'thumb.json')), false);
  });

  test('shipped, with no browser: unavailable with the plain sentence, nothing drawn', async (t) => {
    const rig = await setupBoard(t);
    let drawn = 0;
    const real = thumbnailItemOf(rig.ctx);
    const { thumbs } = await thumbsFor(t, rig, () => NO_BROWSER, async (slug) => {
      const item = await real(slug);
      return item.as === 'artifact' && item.render !== undefined ? { ...item, render: (dir, signal) => ((drawn += 1), item.render?.(dir, signal) ?? Promise.reject(new Error('gone'))) } : item;
    });
    const got = await thumbs.get(SLUG);
    assert.equal(got.state, 'unavailable');
    assert.match(got.message ?? '', /No Chrome, Edge or Chromium/);
    assert.deepEqual(await thumbs.refresh(SLUG), { state: 'unavailable' });
    assert.equal(drawn, 0);
    assert.equal(existsSync(path.join(rig.dir, '.chamber', 'thumb.png')), false);
  });

  test('the real adapter answers the whiteboard as a trusted render in its own folder', async (t) => {
    const rig = await setupBoard(t);
    const item = await thumbnailItemOf(rig.ctx)(SLUG);
    assert.ok(item.as === 'artifact' && item.thumbnail === 'render-trusted' && item.render !== undefined);
    assert.equal(item.dir, rig.dir);
    const drawn = await item.render(item.dir, new AbortController().signal);
    assert.ok(drawn.width >= 1 && drawn.width <= THUMB_WIDTH && drawn.html.startsWith('<!doctype html>'));
  });
});

describe('whiteboard thumbnail: what the queue does with a render', () => {
  const fakeItem = (rig: BoardRig, render: (dir: string, signal: AbortSignal) => Promise<{ html: string; width: number; height: number }>) => async (): Promise<ItemOf> => ({ as: 'artifact', thumbnail: 'render-trusted', dir: rig.dir, render });

  test('a render that throws, is too wide or has no head fails with a sentence; nothing is written', async (t) => {
    for (const render of [
      async () => {
        throw new Error("board.json can't be read, so the board can't be pictured.");
      },
      async () => ({ html: '<!doctype html><html><head></head><body></body></html>', width: THUMB_WIDTH + 1, height: 100 }),
      async () => ({ html: '<svg></svg>', width: 100, height: 100 }),
      async () => ({ html: '<!doctype html><html><head></head><body></body></html>', width: Number.NaN, height: 100 }),
    ]) {
      const rig = await setupBoard(t);
      const before = await outsideChamber(rig.dir);
      const { thumbs, osTmp } = await thumbsFor(t, rig, () => ({ path: '/definitely/missing/chrome', source: 'setting' }), fakeItem(rig, render));
      const got = await settle(thumbs, SLUG);
      assert.equal(got.state, 'failed');
      assert.equal(got.message, "Design Chamber couldn't draw this item's picture.");
      assert.deepEqual(await outsideChamber(rig.dir), before);
      assert.equal(existsSync(path.join(rig.dir, ITEM_THUMB_FILE)), false);
      assert.deepEqual(await readdir(osTmp), []);
    }
  });

  test('a browser that does not start: failed, its work folder in .chamber/ removed, nothing outside .chamber/', async (t) => {
    const rig = await setupBoard(t);
    const before = await outsideChamber(rig.dir);
    const html = '<!doctype html><html><head><title>x</title></head><body></body></html>';
    const { thumbs, osTmp } = await thumbsFor(t, rig, () => ({ path: '/definitely/missing/chrome', source: 'setting' }), fakeItem(rig, async () => ({ html, width: 200, height: 9_000 })));
    assert.equal((await thumbs.get(SLUG)).state, 'pending');
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'failed');
    assert.match(got.message ?? '', /The browser did not produce a thumbnail/);
    assert.deepEqual(await outsideChamber(rig.dir), before);
    assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name.startsWith('dc-thumb-')), []);
    assert.deepEqual(await readdir(osTmp), []);
    // Asked again with nothing changed: the same failure, no new run; a refresh tries again.
    assert.equal((await thumbs.get(SLUG)).state, 'failed');
    assert.deepEqual(await thumbs.refresh(SLUG), { state: 'pending' });
  });

  test('withThumbCsp puts the CSP first in the head, and refuses a document with no head', () => {
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><svg></svg></body></html>';
    assert.equal(withThumbCsp(html), `<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="${ITEM_THUMB_CSP}"><meta charset="utf-8"></head><body><svg></svg></body></html>`);
    assert.equal(withThumbCsp('<svg></svg>'), null);
    assert.match(ITEM_THUMB_CSP, /script-src 'none'/);
    assert.match(ITEM_THUMB_CSP, /default-src 'none'/);
  });
});

describe('whiteboard thumbnail with the real browser', () => {
  test('page 1 drawn into .chamber/thumb.png at the render size, kept while the board draws the same, redrawn when it changes', { timeout: 90_000 }, async (t) => {
    const chrome = chromeOrSkip(t);
    if (!chrome) return;
    const rig = await setupBoard(t);
    const before = await outsideChamber(rig.dir);
    const { thumbs, osTmp } = await thumbsFor(t, rig, () => ({ path: chrome, source: 'detected' }));
    const item = await thumbnailItemOf(rig.ctx)(SLUG);
    assert.ok(item.as === 'artifact' && item.render !== undefined);
    const drawn = await item.render(rig.dir, new AbortController().signal);

    assert.equal((await thumbs.get(SLUG)).state, 'pending');
    const ready = await settle(thumbs, SLUG);
    assert.equal(ready.state, 'ready', ready.message);
    const png = Buffer.from(ready.png ?? '', 'base64');
    assert.deepEqual(pngSize(png), { width: drawn.width, height: Math.min(ITEM_THUMB_HEIGHT_MAX, drawn.height) });
    assert.ok(existsSync(path.join(rig.dir, ITEM_THUMB_FILE)));
    const meta = JSON.parse(readFileSync(path.join(rig.dir, '.chamber', 'thumb.json'), 'utf8')) as { key: string; scheme: string };
    assert.equal(meta.key, ready.key);
    assert.deepEqual(thumbs.peek(SLUG), { state: 'ready', key: ready.key });
    assert.deepEqual(await outsideChamber(rig.dir), before, 'nothing beside the board files: no .thumb.png, no work folder');
    assert.equal(existsSync(path.join(rig.dir, '.thumb.png')), false);
    assert.deepEqual(await readdir(osTmp), []);

    // The same board again (a save that changed nothing drawn): the job runs, the key is the same and the picture is not
    // taken again.
    const thumbEvents = (): number => rig.events.filter((event) => event.kind === 'thumb' && event.slug === SLUG).length;
    const waitThumb = async (after: number): Promise<void> => {
      const deadline = Date.now() + 30_000;
      while (thumbEvents() <= after) {
        if (Date.now() > deadline) throw new Error('no thumbnail job finished');
        await sleep(50);
      }
    };
    const taken = (await stat(path.join(rig.dir, ITEM_THUMB_FILE))).mtimeMs;
    let seen = thumbEvents();
    await thumbs.refresh(SLUG);
    await waitThumb(seen);
    const again = await thumbs.get(SLUG);
    assert.equal(again.state, 'ready');
    assert.equal(again.key, ready.key);
    assert.equal((await stat(path.join(rig.dir, ITEM_THUMB_FILE))).mtimeMs, taken, 'not taken again');

    // A change to the board: after the debounce, a new key and a new picture.
    await rig.tmp.write(`${SLUG}/board.json`, BOARD_TEXT.replace('"Pricing"', '"Pricing tiers, with a much longer note"').replace('"w":800,"h":600', '"w":1600,"h":600'));
    seen = thumbEvents();
    rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['board.json'] });
    await waitThumb(seen);
    const renewed = await thumbs.get(SLUG);
    assert.equal(renewed.state, 'ready');
    assert.notEqual(renewed.key, ready.key);
    assert.ok((await stat(path.join(rig.dir, ITEM_THUMB_FILE))).mtimeMs > taken);
    assert.deepEqual(await outsideChamber(rig.dir), [...before.filter((entry) => !entry.startsWith('board.json:')), `board.json:${(await stat(rig.file)).size}`].sort());

    // The picture removed from disk: drawn again, not pending for ever.
    await rm(path.join(rig.dir, ITEM_THUMB_FILE));
    assert.equal((await thumbs.get(SLUG)).state, 'pending');
    assert.equal((await settle(thumbs, SLUG)).key, renewed.key);
  });
});
