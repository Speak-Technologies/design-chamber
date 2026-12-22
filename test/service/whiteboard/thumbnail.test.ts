// A whiteboard's thumbnail (phase-4-whiteboard-technical AD-21): the adapter's trusted render, taken by the offline
// browser and kept only in the board's `.chamber/`. Behind the type's shipped state: in a build that does not ship the
// whiteboard, the thumbnail routes answer the newer-type 409 and nothing is drawn or written.

import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { chmod, mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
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
import { retryHeld } from '../../helpers/retry-held.ts';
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

const thumbsFor = async (
  t: TestContext,
  rig: BoardRig,
  browser: () => BrowserResolution,
  itemOf?: (slug: string) => Promise<ItemOf>,
  timing: { captureTimeoutMs?: number; killGraceMs?: number; writeFile?: typeof writeFile } = {},
): Promise<{ thumbs: ThumbnailServiceFull; osTmp: string }> => {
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
    ...timing,
  });
  return { thumbs, osTmp: osTmp.root };
};

/** How many thumbnail jobs have told the hub they finished. */
const thumbEvents = (rig: BoardRig): number => rig.events.filter((event) => event.kind === 'thumb' && event.slug === SLUG).length;
const waitThumb = async (rig: BoardRig, after: number): Promise<void> => {
  const deadline = Date.now() + 90_000;
  while (thumbEvents(rig) <= after) {
    if (Date.now() > deadline) throw new Error('no thumbnail job finished');
    await sleep(50);
  }
};

/** The fake browser scripts are run by their first line, which Windows does not do; links need rights there too. */
const POSIX_ONLY = process.platform === 'win32' ? { skip: 'needs a script run by its first line and symlinks' } : {};

/**
 * A stand-in browser: a script that notes each start (its pid, one per line, in `runs`) and then does `body`. `shoot()`
 * in the body writes a PNG header of the window's size to the `--screenshot` path, which is all the service reads.
 */
const fakeBrowser = async (t: TestContext, body = 'shoot();'): Promise<{ path: string; runs: () => number[] }> => {
  const tmp = await useTmpRoot(t, 'dc-fake-browser-');
  const log = path.join(tmp.root, 'runs.log');
  const file = path.join(tmp.root, 'browser');
  await writeFile(
    file,
    `#!${process.execPath}
const fs = require('node:fs');
const arg = (name) => (process.argv.find((each) => each.startsWith(name)) ?? '').slice(name.length);
fs.appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');
const shoot = () => {
  const [width, height] = arg('--window-size=').split(',').map(Number);
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12, 'latin1');
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  fs.writeFileSync(arg('--screenshot='), png);
};
${body}
`,
  );
  await chmod(file, 0o755);
  return { path: file, runs: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(Number) : []) };
};

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Every file under a folder with its bytes: what a refused write must leave exactly as it was. */
const snapshot = async (dir: string): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(path.join(dir, rel), { withFileTypes: true })) {
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        out[`${name}/`] = '';
        await walk(name);
      } else out[name] = readFileSync(path.join(dir, name)).toString('base64');
    }
  };
  await walk('');
  return out;
};

const settle = async (thumbs: ThumbnailServiceFull, slug: string, timeoutMs = 90_000): Promise<ThumbnailResponse> => {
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

const WORK_FOLDER_SENTENCE = 'Design Chamber could not create a work folder for the thumbnail.';
const HEAD_DOC = '<!doctype html><html><head><title>x</title></head><body></body></html>';

describe('whiteboard thumbnail: nothing is written or read through a link', POSIX_ONLY, () => {
  const fakeItem = (rig: BoardRig, render: (dir: string, signal: AbortSignal) => Promise<{ html: string; width: number; height: number }>) => async (): Promise<ItemOf> => ({ as: 'artifact', thumbnail: 'render-trusted', dir: rig.dir, render });

  test('the fake browser alone: a picture in .chamber/, as the real one leaves it', async (t) => {
    const rig = await setupBoard(t);
    const browser = await fakeBrowser(t);
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }));
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'ready', got.message);
    assert.equal(browser.runs().length, 1);
    assert.ok(lstatSync(path.join(rig.dir, ITEM_THUMB_FILE)).isFile());
    assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name.includes('.tmp') || name.startsWith('dc-thumb-')), []);
  });

  // Mutations: drop `dataPages` in the render's answer; leave `data` out of the events that redraw.
  test('a change to a data page the board shows draws it again; another page, its comments and its thumbnail do not', async (t) => {
    const rig = await setupBoard(t);
    const browser = await fakeBrowser(t);
    let drawn = 0;
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }), async () => ({
      as: 'artifact',
      thumbnail: 'render-trusted',
      dir: rig.dir,
      render: async () => ((drawn += 1), { html: HEAD_DOC.replace('>x<', `>${drawn}<`), width: 320, height: 200, dataPages: ['sales'] }),
    }));
    assert.equal((await settle(thumbs, SLUG)).state, 'ready');
    assert.equal(drawn, 1);
    for (const kind of ['comments', 'thumb'] as const) rig.ctx.hub.emit({ slug: 'sales', kind });
    rig.ctx.hub.emit({ slug: 'other', kind: 'data' });
    await sleep(2_500);
    assert.equal(drawn, 1);
    const after = thumbEvents(rig);
    for (let n = 0; n < 3; n += 1) rig.ctx.hub.emit({ slug: 'sales', kind: 'data' });
    await waitThumb(rig, after);
    assert.equal(drawn, 2, 'a burst is one drawing');
  });

  // Mutation: ask `memory` whether the picture was checked, as before.
  test('after a restart the list does not make an old picture current: the first ask draws the board again, once', async (t) => {
    const rig = await setupBoard(t);
    const browser = await fakeBrowser(t);
    let numbers = 'old';
    let drawn = 0;
    const itemOf = async (): Promise<ItemOf> => ({
      as: 'artifact',
      thumbnail: 'render-trusted',
      dir: rig.dir,
      render: async () => ((drawn += 1), { html: HEAD_DOC.replace('>x<', `>${numbers}<`), width: 320, height: 200, dataPages: ['sales'] }),
    });
    const found = (): BrowserResolution => ({ path: browser.path, source: 'setting' });
    const old = await settle((await thumbsFor(t, rig, found, itemOf)).thumbs, SLUG);
    numbers = 'new';
    drawn = 0;
    const { thumbs } = await thumbsFor(t, rig, found, itemOf);
    assert.equal(thumbs.peek(SLUG).state, 'ready');
    assert.equal((await thumbs.get(SLUG)).key, old.key, 'the old picture is shown meanwhile');
    const deadline = Date.now() + 20_000;
    while ((await settle(thumbs, SLUG)).key === old.key) {
      assert.ok(Date.now() < deadline, 'the board was not drawn again');
      await sleep(50);
    }
    await sleep(300);
    assert.equal(drawn, 1);
  });

  test('.chamber linked to a folder outside the designs root: failed, the browser never started, the folder untouched', async (t) => {
    const rig = await setupBoard(t);
    const outside = await useTmpRoot(t, 'dc-outside-');
    await writeFile(path.join(outside.root, 'keep.txt'), 'ORIGINAL');
    const before = await snapshot(outside.root);
    await retryHeld(() => rm(path.join(rig.dir, '.chamber'), { recursive: true, force: true }));
    await symlink(outside.root, path.join(rig.dir, '.chamber'));
    const browser = await fakeBrowser(t);
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }));
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'failed');
    assert.equal(got.message, WORK_FOLDER_SENTENCE);
    assert.deepEqual(await snapshot(outside.root), before);
    assert.deepEqual(browser.runs(), []);
    assert.ok(lstatSync(path.join(rig.dir, '.chamber')).isSymbolicLink(), 'the link is left for the user to see');
    // Asked again: the same answer, still nothing written.
    assert.equal((await thumbs.get(SLUG)).state, 'failed');
    await sleep(300);
    assert.deepEqual(await snapshot(outside.root), before);
  });

  test('.chamber linked to another item, or a plain file: failed, the other item byte for byte the same', async (t) => {
    const rig = await setupBoard(t);
    const victim = await rig.tmp.writeDesign('victim', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Victim' }, 'board.json': BOARD_TEXT });
    const before = await snapshot(victim);
    await retryHeld(() => rm(path.join(rig.dir, '.chamber'), { recursive: true, force: true }));
    await symlink(victim, path.join(rig.dir, '.chamber'));
    const browser = await fakeBrowser(t);
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }));
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'failed');
    assert.equal(got.message, WORK_FOLDER_SENTENCE);
    assert.deepEqual(await snapshot(victim), before);
    assert.deepEqual(browser.runs(), []);

    const plain = await setupBoard(t);
    await retryHeld(() => rm(path.join(plain.dir, '.chamber'), { recursive: true, force: true }));
    await writeFile(path.join(plain.dir, '.chamber'), 'a file');
    const second = await thumbsFor(t, plain, () => ({ path: browser.path, source: 'setting' }));
    const refused = await settle(second.thumbs, SLUG);
    assert.equal(refused.state, 'failed');
    assert.equal(refused.message, WORK_FOLDER_SENTENCE);
    assert.equal(readFileSync(path.join(plain.dir, '.chamber'), 'utf8'), 'a file');
    assert.deepEqual(browser.runs(), []);
  });

  test('a linked thumb.png or thumb.json is never served, and the capture replaces the link, not what it points at', async (t) => {
    for (const linked of ['png', 'json', 'both'] as const) {
      const rig = await setupBoard(t);
      const outside = await useTmpRoot(t, 'dc-outside-');
      const browser = await fakeBrowser(t);
      // A real picture and its key outside the root, as another item's `.chamber/` would hold them.
      const secretPng = Buffer.alloc(33);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(secretPng);
      secretPng.writeUInt32BE(77, 16);
      secretPng.writeUInt32BE(77, 20);
      const secretMeta = JSON.stringify({ key: 'k', createdAt: 'x', viewport: 'thumb', scheme: 'light' });
      await writeFile(path.join(outside.root, 'secret.png'), secretPng);
      await writeFile(path.join(outside.root, 'secret.json'), secretMeta);
      const before = await snapshot(outside.root);
      await mkdir(path.join(rig.dir, '.chamber'), { recursive: true });
      if (linked === 'json') await writeFile(path.join(rig.dir, ITEM_THUMB_FILE), secretPng);
      else await symlink(path.join(outside.root, 'secret.png'), path.join(rig.dir, ITEM_THUMB_FILE));
      if (linked === 'png') await writeFile(path.join(rig.dir, '.chamber', 'thumb.json'), secretMeta);
      else await symlink(path.join(outside.root, 'secret.json'), path.join(rig.dir, '.chamber', 'thumb.json'));
      const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }), fakeItem(rig, async () => ({ html: HEAD_DOC, width: 200, height: 100 })));
      assert.notEqual(thumbs.peek(SLUG).key, 'k', `${linked}: the list is not told a key read through a link`);
      const first = await thumbs.get(SLUG);
      assert.equal(first.state, 'pending', `${linked}: not served`);
      const got = await settle(thumbs, SLUG);
      assert.equal(got.state, 'ready', got.message);
      assert.deepEqual([got.width, got.height], [200, 100], 'the picture taken now, not the linked one');
      assert.deepEqual(await snapshot(outside.root), before, linked);
      assert.ok(lstatSync(path.join(rig.dir, ITEM_THUMB_FILE)).isFile() && lstatSync(path.join(rig.dir, '.chamber', 'thumb.json')).isFile(), 'plain files now');
    }
  });

  test('.chamber swapped for a link while the browser runs: failed with the save sentence, nothing saved through the link', async (t) => {
    const rig = await setupBoard(t);
    const outside = await useTmpRoot(t, 'dc-outside-');
    await writeFile(path.join(outside.root, 'keep.txt'), 'ORIGINAL');
    // The browser itself does the swap, so it lands between the check before the run and the save after it: the real
    // `.chamber` is moved away, a link to the outside folder takes its place, and the picture is left where the service
    // will look for it (the work folder, now reached through the link).
    const browser = await fakeBrowser(
      t,
      `const path = require('node:path');
const work = path.dirname(arg('--screenshot='));
const chamber = path.dirname(work);
fs.renameSync(chamber, chamber + '-away');
fs.symlinkSync(${JSON.stringify(outside.root)}, chamber);
fs.mkdirSync(path.join(chamber, path.basename(work)));
shoot();`,
    );
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }), async () => ({ as: 'artifact', thumbnail: 'render-trusted', dir: rig.dir, render: async () => ({ html: HEAD_DOC, width: 200, height: 100 }) }));
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'failed');
    assert.equal(got.message, 'Design Chamber could not save the thumbnail.');
    assert.equal(browser.runs().length, 1);
    assert.ok(lstatSync(path.join(rig.dir, '.chamber')).isSymbolicLink(), 'the swap happened');
    const left = Object.keys(await snapshot(outside.root));
    assert.deepEqual(left.filter((name) => name.includes('thumb.png') || name.includes('thumb.json') || name.includes('.tmp')), [], left.join(', '));
    assert.equal(readFileSync(path.join(outside.root, 'keep.txt'), 'utf8'), 'ORIGINAL');
  });

  test('thumb.png is a folder: failed once with a sentence, and asking again starts no second browser', async (t) => {
    const rig = await setupBoard(t);
    await mkdir(path.join(rig.dir, ITEM_THUMB_FILE), { recursive: true });
    const browser = await fakeBrowser(t);
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }));
    const seen = thumbEvents(rig);
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'failed');
    assert.equal(got.message, 'Design Chamber could not save the thumbnail.');
    assert.ok(thumbEvents(rig) > seen, 'the list is told');
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await thumbs.get(SLUG)).state, 'failed');
      await sleep(50);
    }
    assert.equal(browser.runs().length, 1);
    assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name !== 'thumb.png' && name !== 'facts.json' && name !== 'artifact-state.json' && name !== 'board-facts.json'), [], 'no temp file or work folder left');
    // A refresh tries again.
    assert.deepEqual(await thumbs.refresh(SLUG), { state: 'pending' });
    await waitThumb(rig, thumbEvents(rig));
    assert.equal(browser.runs().length, 2);
  });

  test('a full disk while the document is written: failed once with the sentence, no second job on every ask, no work folder left', async (t) => {
    const rig = await setupBoard(t);
    const browser = await fakeBrowser(t);
    let full = true;
    const failing = (async (...args: Parameters<typeof writeFile>) => {
      if (full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      return writeFile(...args);
    }) as typeof writeFile;
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }), undefined, { writeFile: failing });
    const seen = thumbEvents(rig);
    // Mutation: drop the catch around the write: the job throws, nothing is recorded and `settle` never sees `failed`.
    const got = await settle(thumbs, SLUG);
    assert.equal(got.state, 'failed');
    assert.equal(got.message, 'Design Chamber could not save the thumbnail.');
    assert.ok(thumbEvents(rig) > seen, 'the list is told');
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await thumbs.get(SLUG)).state, 'failed');
      await sleep(50);
    }
    assert.equal(browser.runs().length, 0, 'the browser never ran');
    assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name.startsWith('dc-thumb')), [], 'no work folder left');
    // A refresh tries again, and the disk has room now.
    full = false;
    assert.deepEqual(await thumbs.refresh(SLUG), { state: 'pending' });
    await waitThumb(rig, thumbEvents(rig));
    assert.equal(browser.runs().length, 1);
  });
});

describe('whiteboard thumbnail: the rules a capture keeps', POSIX_ONLY, () => {
  const fakeItem = (rig: BoardRig, render: (dir: string, signal: AbortSignal) => Promise<{ html: string; width: number; height: number }>) => async (): Promise<ItemOf> => ({ as: 'artifact', thumbnail: 'render-trusted', dir: rig.dir, render });

  test('a render 9,000 tall gives a picture 400 tall; a tiny one is not smaller than 16', async (t) => {
    const browser = await fakeBrowser(t);
    for (const [given, taken] of [[{ width: 200, height: 9_000 }, { width: 200, height: ITEM_THUMB_HEIGHT_MAX }], [{ width: 3, height: 2 }, { width: 16, height: 16 }]] as const) {
      const rig = await setupBoard(t);
      const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }), fakeItem(rig, async () => ({ html: HEAD_DOC, ...given })));
      const got = await settle(thumbs, SLUG);
      assert.equal(got.state, 'ready', got.message);
      assert.deepEqual({ width: got.width, height: got.height }, taken);
      assert.deepEqual(pngSize(readFileSync(path.join(rig.dir, ITEM_THUMB_FILE))), taken);
    }
  });

  test('a change to the text alone, with the size the same, is a new key and a new picture', async (t) => {
    const rig = await setupBoard(t);
    const browser = await fakeBrowser(t);
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: browser.path, source: 'setting' }));
    const item = await thumbnailItemOf(rig.ctx)(SLUG);
    assert.ok(item.as === 'artifact' && item.render !== undefined);
    const drawn = await item.render(rig.dir, new AbortController().signal);
    const first = await settle(thumbs, SLUG);
    assert.equal(first.state, 'ready', first.message);

    await rig.tmp.write(`${SLUG}/board.json`, BOARD_TEXT.replace('"Pricing"', '"Costing"'));
    const redrawn = await item.render(rig.dir, new AbortController().signal);
    assert.deepEqual([redrawn.width, redrawn.height], [drawn.width, drawn.height], 'the size did not change');
    assert.notEqual(redrawn.html, drawn.html);
    const seen = thumbEvents(rig);
    await thumbs.refresh(SLUG);
    await waitThumb(rig, seen);
    const second = await thumbs.get(SLUG);
    assert.equal(second.state, 'ready', second.message);
    assert.notEqual(second.key, first.key);
    assert.equal(browser.runs().length, 2);
  });

  test('a capture that fails while an ask is reading the disk is said once: no ask after it starts a second browser', { timeout: 60_000 }, async (t) => {
    // An ask reads the disk before it answers. One that started while the browser ran and came back just after the
    // failure was noted must not wipe it and draw again. The failure lands at a moment the test cannot choose, so asks
    // are started back to back, without waiting for the last, all the way through it.
    const one = async (): Promise<number> => {
      const hung = await fakeBrowser(t, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);");
      const rig = await setupBoard(t);
      const { thumbs } = await thumbsFor(t, rig, () => ({ path: hung.path, source: 'setting' }), fakeItem(rig, async () => ({ html: HEAD_DOC, width: 200, height: 100 })), { captureTimeoutMs: 400, killGraceMs: 200 });
      const seen = thumbEvents(rig);
      assert.equal((await thumbs.get(SLUG)).state, 'pending');
      await sleep(450);
      const asks: Promise<unknown>[] = [];
      const until = Date.now() + 10_000;
      while (thumbEvents(rig) <= seen && Date.now() < until) {
        asks.push(thumbs.get(SLUG));
        await new Promise((resolve) => setImmediate(resolve));
      }
      // The job is still clearing its work folder when the list is told: asked on through that too.
      for (let n = 0; n < 200; n += 1) {
        asks.push(thumbs.get(SLUG));
        await new Promise((resolve) => setImmediate(resolve));
      }
      await Promise.all(asks);
      await sleep(900);
      const after = await thumbs.get(SLUG);
      assert.equal(after.state, 'failed');
      assert.equal(after.message, 'The browser took too long to render this thumbnail.');
      return hung.runs().length;
    };
    for (let round = 0; round < 4; round += 1) assert.deepEqual(await Promise.all([one(), one(), one(), one(), one()]), [1, 1, 1, 1, 1], `round ${round}`);
  });

  test('a browser that ignores the stop signal is killed: the queue moves on, and none is left after the service ends', { timeout: 30_000 }, async (t) => {
    const hung = await fakeBrowser(t, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);");
    const rig = await setupBoard(t);
    const { thumbs } = await thumbsFor(t, rig, () => ({ path: hung.path, source: 'setting' }), fakeItem(rig, async () => ({ html: HEAD_DOC, width: 200, height: 100 })), { captureTimeoutMs: 400, killGraceMs: 200 });
    const started = Date.now();
    const got = await settle(thumbs, SLUG, 10_000);
    assert.equal(got.state, 'failed');
    assert.equal(got.message, 'The browser took too long to render this thumbnail.');
    assert.ok(Date.now() - started < 5_000, 'the queue was not held');
    const [pid] = hung.runs();
    assert.ok(pid !== undefined && !alive(pid), 'the browser is gone');
    await sleep(600);
    assert.equal(hung.runs().length, 1, 'one failure, one browser');
    assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name.startsWith('dc-thumb-')), []);

    // The service ends while a browser that will not stop is running.
    const other = await setupBoard(t);
    const stuck = await fakeBrowser(t, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);");
    const second = await thumbsFor(t, other, () => ({ path: stuck.path, source: 'setting' }), fakeItem(other, async () => ({ html: HEAD_DOC, width: 200, height: 100 })), { captureTimeoutMs: 60_000, killGraceMs: 200 });
    assert.equal((await second.thumbs.get(SLUG)).state, 'pending');
    const deadline = Date.now() + 10_000;
    while (stuck.runs().length < 1 && Date.now() < deadline) await sleep(50);
    const orphan = stuck.runs()[0];
    assert.ok(orphan !== undefined && alive(orphan));
    await sleep(200); // the script has set its signal handler
    await other.ctx.dispose();
    const gone = Date.now() + 5_000;
    while (alive(orphan) && Date.now() < gone) await sleep(50);
    assert.ok(!alive(orphan), 'no browser outlives the service');
  });
});

describe('whiteboard thumbnail with the real browser', () => {
  test('a document whose script would paint is pictured as if it had none: the capture carries the no-script policy', { timeout: 90_000 }, async (t) => {
    const chrome = chromeOrSkip(t);
    if (!chrome) return;
    const doc = (body: string): string => `<!doctype html><html><head><style>body{margin:0;background:#fff}</style></head><body>${body}</body></html>`;
    const red = '<div style="width:200px;height:200px;background:#f00"></div>';
    const shot = async (html: string): Promise<string> => {
      const rig = await setupBoard(t);
      const { thumbs } = await thumbsFor(t, rig, () => ({ path: chrome, source: 'detected' }), async () => ({ as: 'artifact', thumbnail: 'render-trusted', dir: rig.dir, render: async () => ({ html, width: 200, height: 200 }) }));
      const got = await settle(thumbs, SLUG);
      assert.equal(got.state, 'ready', got.message);
      return got.png ?? '';
    };
    const blank = await shot(doc(''));
    assert.notEqual(await shot(doc(red)), blank, 'the picture shows what is drawn');
    assert.equal(await shot(doc(`<script>document.body.innerHTML = '${red}'</script>`)), blank, 'a script does not run');
    assert.equal(await shot(doc(`<svg width="0" height="0" onload="document.body.innerHTML = '${red.replace(/"/g, '&quot;')}'"></svg>`)), blank, 'nor an event handler');
  });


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
    const taken = (await stat(path.join(rig.dir, ITEM_THUMB_FILE))).mtimeMs;
    let seen = thumbEvents(rig);
    await thumbs.refresh(SLUG);
    await waitThumb(rig, seen);
    const again = await thumbs.get(SLUG);
    assert.equal(again.state, 'ready');
    assert.equal(again.key, ready.key);
    assert.equal((await stat(path.join(rig.dir, ITEM_THUMB_FILE))).mtimeMs, taken, 'not taken again');

    // A change to the board: after the debounce, a new key and a new picture.
    await rig.tmp.write(`${SLUG}/board.json`, BOARD_TEXT.replace('"Pricing"', '"Pricing tiers, with a much longer note"').replace('"w":800,"h":600', '"w":1600,"h":600'));
    seen = thumbEvents(rig);
    rig.ctx.hub.emit({ slug: SLUG, kind: 'files', files: ['board.json'] });
    await waitThumb(rig, seen);
    const renewed = await thumbs.get(SLUG);
    assert.equal(renewed.state, 'ready');
    assert.notEqual(renewed.key, ready.key);
    assert.ok((await stat(path.join(rig.dir, ITEM_THUMB_FILE))).mtimeMs > taken);
    assert.deepEqual(await outsideChamber(rig.dir), [...before.filter((entry) => !entry.startsWith('board.json:')), `board.json:${(await stat(rig.file)).size}`].sort());

    // The picture removed from disk: drawn again, not pending for ever.
    await rm(path.join(rig.dir, ITEM_THUMB_FILE));
    assert.equal((await thumbs.get(SLUG)).state, 'pending');
    const back = await settle(thumbs, SLUG);
    assert.equal(back.state, 'ready', back.message);
    assert.equal(back.key, renewed.key);
  });
});
