// A design's (page or canvas) thumbnail writes and reads nothing through a link the agent planted: `.chamber`, `.thumb.png`
// or `.chamber/thumb.json` pointing outside the designs root or at another design. A stand-in browser script stands in for
// Chrome (it only writes a PNG header of the window's size where `--screenshot=` says), so the whole capture path runs.

import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { chmod, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import type { ThumbnailResponse } from '../../../src/shared/api.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { createRenderService } from '../../../src/service/render-cache.ts';
import { createThumbnailService, type ThumbnailServiceFull } from '../../../src/service/thumbnails.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { canvasDesign, pageDesign, sleep } from './harness.ts';

const POSIX_ONLY = process.platform === 'win32' ? { skip: 'needs a script run by its first line and symlinks' } : {};
const WORK_FOLDER_SENTENCE = 'Design Chamber could not create a work folder for the thumbnail.';
const SAVE_SENTENCE = 'Design Chamber could not save the thumbnail.';

const fakeBrowser = async (t: TestContext, before = ''): Promise<{ path: string; runs: () => number }> => {
  const tmp = await useTmpRoot(t, 'dc-fake-browser-');
  const log = path.join(tmp.root, 'runs.log');
  const file = path.join(tmp.root, 'browser');
  await writeFile(
    file,
    `#!${process.execPath}
const fs = require('node:fs');
// A browser that cannot be driven: it leaves at once, and the one-shot command is what runs and is counted.
if (process.argv.includes('--remote-debugging-pipe')) process.exit(1);
const arg = (name) => (process.argv.find((each) => each.startsWith(name)) ?? '').slice(name.length);
fs.appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');
${before}
const [width, height] = arg('--window-size=').split(',').map(Number);
const png = Buffer.alloc(33);
Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
png.writeUInt32BE(13, 8);
png.write('IHDR', 12, 'latin1');
png.writeUInt32BE(width, 16);
png.writeUInt32BE(height, 20);
fs.writeFileSync(arg('--screenshot='), png);
`,
  );
  await chmod(file, 0o755);
  return { path: file, runs: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0) };
};

const setup = async (t: TestContext, browserPath: string): Promise<{ tmp: TmpRoot; thumbs: ThumbnailServiceFull; keyOf: (slug: string) => Promise<string> }> => {
  const tmp = await useTmpRoot(t);
  const osTmp = await useTmpRoot(t, 'dc-thumb-os-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 30 });
  const renders = createRenderService({ store: ctx.store, hub: ctx.hub, onDispose: ctx.onDispose, versions });
  const thumbs = createThumbnailService({
    store: ctx.store,
    settings: ctx.settings,
    hub: ctx.hub,
    log: ctx.log,
    onDispose: ctx.onDispose,
    renders,
    resolveBrowser: () => ({ path: browserPath, source: 'setting' }),
    tmpdir: () => osTmp.root,
    platform: 'linux',
    isRoot: () => false,
  });
  return { tmp, thumbs, keyOf: async (slug) => (await renders.render(slug, {})).key };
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

const settle = async (thumbs: ThumbnailServiceFull, slug: string, timeoutMs = 30_000): Promise<ThumbnailResponse> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await thumbs.get(slug);
    if (state.state !== 'pending') return state;
    if (Date.now() > deadline) throw new Error(`thumbnail still pending after ${timeoutMs} ms`);
    await sleep(100);
  }
};

const png = (width: number, height: number): Buffer => {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};

const KINDS = [
  { kind: 'page', files: () => pageDesign() },
  { kind: 'canvas', files: () => canvasDesign() },
] as const;

for (const { kind, files } of KINDS) {
  describe(`a ${kind} thumbnail: nothing is written or read through a link`, POSIX_ONLY, () => {
    test('a normal design still gets its picture, with no temp file or work folder left', async (t) => {
      const browser = await fakeBrowser(t);
      const { tmp, thumbs } = await setup(t, browser.path);
      await tmp.writeDesign('art', files());
      const got = await settle(thumbs, 'art');
      assert.equal(got.state, 'ready', got.message);
      assert.equal(browser.runs(), 1);
      assert.ok(lstatSync(tmp.at('art/.thumb.png')).isFile());
      assert.ok(lstatSync(tmp.at('art/.chamber/thumb.json')).isFile());
      assert.deepEqual((await readdir(tmp.at('art/.chamber'))).filter((name) => name.includes('.tmp') || name.startsWith('dc-thumb-')), []);
      assert.deepEqual((await readdir(tmp.at('art'))).filter((name) => name.includes('.tmp')), []);
      assert.equal((await thumbs.get('art')).state, 'ready');
    });

    test('.chamber linked to a folder outside the designs root: failed, the browser never started, the folder untouched', async (t) => {
      const browser = await fakeBrowser(t);
      const { tmp, thumbs } = await setup(t, browser.path);
      const outside = await useTmpRoot(t, 'dc-outside-');
      await writeFile(path.join(outside.root, 'keep.txt'), 'ORIGINAL');
      await writeFile(path.join(outside.root, 'thumb.json'), 'ORIGINAL JSON');
      const before = await snapshot(outside.root);
      await tmp.writeDesign('art', files());
      await symlink(outside.root, tmp.at('art/.chamber'));
      const got = await settle(thumbs, 'art');
      assert.equal(got.state, 'failed');
      assert.equal(got.message, WORK_FOLDER_SENTENCE);
      assert.deepEqual(await snapshot(outside.root), before);
      assert.equal(browser.runs(), 0);
      assert.ok(lstatSync(tmp.at('art/.chamber')).isSymbolicLink(), 'the link is left for the user to see');
      assert.equal(existsSync(tmp.at('art/.thumb.png')), false, 'no picture written in the design either');
      assert.equal((await thumbs.get('art')).state, 'failed');
      await sleep(300);
      assert.deepEqual(await snapshot(outside.root), before);
    });

    test('.chamber linked to another design: failed, the other design byte for byte the same', async (t) => {
      const browser = await fakeBrowser(t);
      const { tmp, thumbs } = await setup(t, browser.path);
      const victim = await tmp.writeDesign('victim', files());
      await tmp.write('victim/.chamber/thumb.json', 'VICTIM JSON');
      const before = await snapshot(victim);
      await tmp.writeDesign('art', files());
      await symlink(victim + '/.chamber', tmp.at('art/.chamber'));
      const got = await settle(thumbs, 'art');
      assert.equal(got.state, 'failed');
      assert.equal(got.message, WORK_FOLDER_SENTENCE);
      assert.deepEqual(await snapshot(victim), before);
      assert.equal(browser.runs(), 0);
    });

    test('.chamber a plain file: failed, the file is kept', async (t) => {
      const browser = await fakeBrowser(t);
      const { tmp, thumbs } = await setup(t, browser.path);
      await tmp.writeDesign('art', files());
      await tmp.write('art/.chamber', 'a file');
      const got = await settle(thumbs, 'art');
      assert.equal(got.state, 'failed');
      assert.equal(got.message, WORK_FOLDER_SENTENCE);
      assert.equal(readFileSync(tmp.at('art/.chamber'), 'utf8'), 'a file');
      assert.equal(browser.runs(), 0);
    });

    test('a linked .thumb.png or thumb.json is never served, and the capture replaces the link, not what it points at', async (t) => {
      for (const linked of ['png', 'json', 'both'] as const) {
        const browser = await fakeBrowser(t);
        const { tmp, thumbs, keyOf } = await setup(t, browser.path);
        const outside = await useTmpRoot(t, 'dc-outside-');
        await tmp.writeDesign('art', files());
        const rightKey = await keyOf('art');
        const secretMeta = JSON.stringify({ key: rightKey, createdAt: 'x', viewport: 'laptop', scheme: 'light' });
        await writeFile(path.join(outside.root, 'secret.png'), png(77, 77));
        await writeFile(path.join(outside.root, 'secret.json'), secretMeta);
        const before = await snapshot(outside.root);
        await mkdir(tmp.at('art/.chamber'), { recursive: true });
        if (linked === 'json') await writeFile(tmp.at('art/.thumb.png'), png(77, 77));
        else await symlink(path.join(outside.root, 'secret.png'), tmp.at('art/.thumb.png'));
        if (linked === 'png') await writeFile(tmp.at('art/.chamber/thumb.json'), secretMeta);
        else await symlink(path.join(outside.root, 'secret.json'), tmp.at('art/.chamber/thumb.json'));
        assert.notEqual(thumbs.peek('art').key, rightKey, `${linked}: the list is not told a key read through a link`);
        const first = await thumbs.get('art');
        assert.equal(first.state, 'pending', `${linked}: not served`);
        const got = await settle(thumbs, 'art');
        assert.equal(got.state, 'ready', got.message);
        assert.notEqual(got.width, 77, 'the picture taken now, not the linked one');
        assert.deepEqual(await snapshot(outside.root), before, linked);
        assert.ok(lstatSync(tmp.at('art/.thumb.png')).isFile() && lstatSync(tmp.at('art/.chamber/thumb.json')).isFile(), 'plain files now');
      }
    });

    test('a link planted at the old predictable temp name is not written through', async (t) => {
      const browser = await fakeBrowser(t);
      const { tmp, thumbs } = await setup(t, browser.path);
      const outside = await useTmpRoot(t, 'dc-outside-');
      await writeFile(path.join(outside.root, 'keep.txt'), 'ORIGINAL');
      const before = await snapshot(outside.root);
      await tmp.writeDesign('art', files());
      // The old name was `.thumb.<ms>.png`: plant a few around now.
      const now = Date.now();
      for (let ms = now - 50; ms < now + 5_000; ms += 1) await symlink(path.join(outside.root, 'keep.txt'), tmp.at(`art/.thumb.${ms}.png`)).catch(() => undefined);
      const got = await settle(thumbs, 'art');
      assert.equal(got.state, 'ready', got.message);
      assert.deepEqual(await snapshot(outside.root), before);
    });

    test('.chamber swapped for a link while the browser runs: failed with the save sentence, no key saved through the link', async (t) => {
      const outside = await useTmpRoot(t, 'dc-outside-');
      await writeFile(path.join(outside.root, 'keep.txt'), 'ORIGINAL');
      // The browser does the swap, so it lands between the check before the run and the save after it.
      const browser = await fakeBrowser(
        t,
        `const path = require('node:path');
const work = path.dirname(arg('--screenshot='));
const chamber = path.dirname(work);
fs.renameSync(chamber, chamber + '-away');
fs.symlinkSync(${JSON.stringify(outside.root)}, chamber);
fs.mkdirSync(path.join(chamber, path.basename(work)));`,
      );
      const { tmp, thumbs } = await setup(t, browser.path);
      const dir = await tmp.writeDesign('swap', files());
      const got = await settle(thumbs, 'swap');
      assert.equal(got.state, 'failed');
      assert.equal(got.message, SAVE_SENTENCE);
      assert.equal(browser.runs(), 1);
      assert.ok(lstatSync(path.join(dir, '.chamber')).isSymbolicLink(), 'the swap happened');
      const left = Object.keys(await snapshot(outside.root));
      assert.deepEqual(left.filter((name) => name.includes('thumb.png') || name.includes('thumb.json') || name.includes('.tmp')), [], left.join(', '));
      assert.equal(existsSync(path.join(dir, '.thumb.png')), false, 'no picture without its key');
    });

    test('.thumb.png is a folder: failed once with a sentence, and asking again starts no second browser', async (t) => {
      const browser = await fakeBrowser(t);
      const { tmp, thumbs } = await setup(t, browser.path);
      await tmp.writeDesign('art', files());
      await mkdir(tmp.at('art/.thumb.png'), { recursive: true });
      const got = await settle(thumbs, 'art');
      assert.equal(got.state, 'failed');
      assert.equal(got.message, SAVE_SENTENCE);
      for (let i = 0; i < 10; i += 1) {
        assert.equal((await thumbs.get('art')).state, 'failed');
        await sleep(50);
      }
      assert.equal(browser.runs(), 1);
      assert.deepEqual((await readdir(tmp.at('art/.chamber'))).filter((name) => name.includes('.tmp') || name.startsWith('dc-thumb-')), [], 'no temp file or work folder left');
      assert.deepEqual((await readdir(tmp.at('art'))).filter((name) => name.includes('.tmp')), []);
      // A refresh tries again.
      assert.deepEqual(await thumbs.refresh('art'), { state: 'pending' });
      await sleep(500);
      assert.equal(browser.runs(), 2);
      await rm(tmp.at('art/.thumb.png'), { recursive: true, force: true });
    });
  });
}
