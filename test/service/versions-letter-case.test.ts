// A board restore between versions whose files differ only by letter case (QA of PR 6b's Windows fix). The first group
// runs on every disk: two names that differ by case are two files on Linux. The second needs a disk that ignores case
// (Windows and macOS CI).
// Mutations that must turn it red: the rename loop in `restoreNow`, or `caseFolds` in `relsToRemoveOnRestore`.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { createChangeHub } from '../../src/service/changes.ts';
import { foldsCase } from '../../src/service/paths.ts';
import { createVersionsService, defaultMediaObjectOps, type MediaObjectOps, type VersionTarget } from '../../src/service/versions.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

const LARGE = 300 * 1024; // past the size from which a picture is linked instead of copied
const refuse = async (): Promise<never> => Promise.reject(Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }));
const OPS: Record<string, MediaObjectOps> = {
  link: { ...defaultMediaObjectOps, clone: refuse },
  copy: { ...defaultMediaObjectOps, clone: refuse, link: refuse },
};

const rig = async (t: TestContext, mediaOps: MediaObjectOps) => {
  const tmp = await useTmpRoot(t, 'dc-versions-case-');
  const dir = path.join(tmp.root, 'ideas');
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'board.json'), '{"schema":"design-chamber/board@1","pages":[]}\n');
  const warnings: string[] = [];
  const target: VersionTarget = { kind: 'artifact', dir: async () => dir, list: async () => [], sessionId: async () => null, liveState: async () => null, emit: () => undefined, onContentChange: () => () => undefined, mediaRule: 'link' };
  const disposers: (() => void | Promise<void>)[] = [];
  t.after(async () => {
    for (const fn of disposers) await fn();
  });
  const log = { info: () => undefined, warn: (event: string) => void warnings.push(event), error: () => undefined };
  const versions = createVersionsService({ target, hub: createChangeHub('vc'), log, onDispose: (fn) => disposers.push(fn), quietMs: 600_000, mediaOps });
  const put = async (rel: string, seed: string, size = 40): Promise<void> => {
    const file = path.join(dir, ...rel.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await rm(file, { force: true });
    await writeFile(file, Buffer.concat([Buffer.from(seed), Buffer.alloc(size)]));
  };
  /** Every file under `assets/` by its listed name, with the text it starts with (a leftover temp file shows too). */
  const tree = async (): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    const walk = async (rel: string): Promise<void> => {
      for (const entry of (await readdir(path.join(dir, rel), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const at = `${rel}/${entry.name}`;
        if (entry.isDirectory()) await walk(at);
        else out[at] = (await readFile(path.join(dir, at))).toString('latin1').split('\0')[0] ?? '';
      }
    };
    await walk('assets');
    return out;
  };
  const snapshot = async () => {
    const entry = await versions.snapshot('ideas', 'manual');
    assert.ok(entry);
    return entry;
  };
  return { dir, versions, put, tree, snapshot, warnings };
};

for (const [name, ops] of Object.entries(OPS)) {
  test(`${name}: two files whose names differ only by case are two files where the disk says so, through restore and its undo`, { skip: foldsCase() ? 'needs a disk where letter case counts' : false }, async (t) => {
    const { versions, put, tree, snapshot } = await rig(t, ops);
    await put('assets/photo.png', 'low', LARGE);
    await put('assets/Photo.png', 'high', LARGE);
    await put('assets/trip/a.png', 'trip');
    await put('assets/Trip/a.png', 'Trip');
    const first = await tree();
    const v1 = await snapshot();
    await put('assets/photo.png', 'low2', LARGE);
    await put('assets/PHOTO.png', 'third');
    await put('assets/TRIP/a.png', 'TRIP');
    const second = await tree();
    const { before } = await versions.restore('ideas', v1.id);
    assert.deepEqual(await tree(), first);
    await versions.restore('ideas', before.id);
    assert.deepEqual(await tree(), second);
  });

  test(`${name}: on a disk that ignores case a restore gives every file its name and bytes back, and so does its undo`, { skip: foldsCase() ? false : 'needs a disk that ignores letter case (Windows, macOS)' }, async (t) => {
    const { dir, versions, put, tree, snapshot, warnings } = await rig(t, ops);
    await put('assets/photo.png', 'one', LARGE);
    await put('assets/same.png', 'same');
    await put('assets/small.png', 'small');
    await put('assets/trip/a.png', 'a');
    await put('assets/trip/b.png', 'b');
    const first = await tree();
    const v1 = await snapshot();
    await rm(path.join(dir, 'assets', 'photo.png'), { force: true });
    await put('assets/Photo.PNG', 'two', LARGE);
    await rename(path.join(dir, 'assets', 'same.png'), path.join(dir, 'assets', 'SAME.png'));
    await rename(path.join(dir, 'assets', 'small.png'), path.join(dir, 'assets', 'Small.png'));
    await rename(path.join(dir, 'assets', 'trip'), path.join(dir, 'assets', 'Trip'));
    await rename(path.join(dir, 'assets', 'Trip', 'a.png'), path.join(dir, 'assets', 'Trip', 'A.png'));
    await put('assets/Trip/new.png', 'new', LARGE);
    const second = await tree();
    assert.ok('assets/Trip/A.png' in second && 'assets/Photo.PNG' in second);
    const { before } = await versions.restore('ideas', v1.id);
    assert.deepEqual(await tree(), first);
    await versions.restore('ideas', before.id);
    assert.deepEqual(await tree(), second);
    assert.deepEqual(warnings, []);
  });
}

test('a link standing under the other letter case is replaced by the restored file, and what it points at is untouched', { skip: process.platform === 'win32' ? 'file links need a right on Windows' : false }, async (t) => {
  const { dir, versions, put, snapshot } = await rig(t, OPS.link ?? defaultMediaObjectOps);
  await put('assets/photo.png', 'one', LARGE);
  const v1 = await snapshot();
  await rm(path.join(dir, 'assets', 'photo.png'));
  const outside = path.join(path.dirname(dir), 'outside.png');
  await writeFile(outside, 'outside');
  await symlink(outside, path.join(dir, 'assets', 'Photo.png'));
  await versions.restore('ideas', v1.id).catch(() => undefined); // refused or done, never through the link
  assert.equal(await readFile(outside, 'utf8'), 'outside');
  assert.deepEqual((await readdir(path.dirname(dir))).sort(), ['ideas', 'outside.png']);
});

test('a large picture whose letter case alone changed comes back by its hard link with no temp file left in assets/', { skip: foldsCase() ? false : 'needs a disk that ignores letter case (Windows, macOS)', todo: 'known issue: a rename onto another link of the same file does nothing on macOS, so the temp name stays' }, async (t) => {
  const { dir, versions, put, tree, snapshot } = await rig(t, OPS.link ?? defaultMediaObjectOps);
  await put('assets/same.png', 'same', LARGE);
  const v1 = await snapshot();
  await rename(path.join(dir, 'assets', 'same.png'), path.join(dir, 'assets', 'Same.png'));
  await versions.restore('ideas', v1.id);
  assert.deepEqual(await tree(), { 'assets/same.png': 'same' });
});
