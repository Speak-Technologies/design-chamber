// Versions keep a whiteboard's media without copying it (documentation/specs/phase-4-whiteboard-technical.md AD-11):
// with injected filesystem calls, a clone first, then a hard link (the asset made read-only), then a copy within the
// 100 MB cap, then by reference; a 150 MB board is snapshotted (linked media outside `SNAPSHOT_BYTES_MAX`); every
// object is verified and a torn one redone; restore clears read-only, brings media back the same way and reports media
// it can't; GC of a linked object keeps the asset. A target without the rule behaves as before.
// Mutations that must turn it red: count linked media in SNAPSHOT_BYTES_MAX; skip the read-only mark; skip the verify.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { SNAPSHOT_BYTES_MAX, VERSIONS_KEEP } from '../../src/shared/limits.ts';
import { createChangeHub } from '../../src/service/changes.ts';
import { foldsCase } from '../../src/service/paths.ts';
import { createVersionsService, defaultMediaObjectOps, isLinkedMedia, letterCaseRenames, missingMediaMessage, type MediaObjectOps, type VersionTarget } from '../../src/service/versions.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const MB = 1024 * 1024;
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const refuse = (code: string) => async (): Promise<never> => Promise.reject(Object.assign(new Error(code), { code }));

/** The real calls, with a plain copy standing in for a clone (the test disk may not clone). */
const cloneOps: MediaObjectOps = { ...defaultMediaObjectOps, clone: (src, dest) => copyFile(src, dest) };
const linkOps: MediaObjectOps = { ...defaultMediaObjectOps, clone: refuse('ENOTSUP') };
const copyOps: MediaObjectOps = { ...defaultMediaObjectOps, clone: refuse('ENOTSUP'), link: refuse('EPERM') };

const rig = async (t: TestContext, options: { ops?: MediaObjectOps; rule?: boolean } = {}) => {
  const tmp = await useTmpRoot(t, 'dc-versions-media-');
  const dir = path.join(tmp.root, 'ideas');
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'board.json'), '{"schema":"design-chamber/board@1","pages":[]}\n');
  const target: VersionTarget = {
    kind: 'artifact',
    dir: async () => dir,
    list: async () => [],
    sessionId: async () => null,
    liveState: async () => null,
    emit: () => undefined,
    onContentChange: () => () => undefined,
    ...(options.rule === false ? {} : { mediaRule: 'link' as const }),
  };
  const disposers: (() => void | Promise<void>)[] = [];
  t.after(async () => {
    for (const fn of disposers) await fn();
  });
  const versions = createVersionsService({ target, hub: createChangeHub('vm'), log: quiet, onDispose: (fn) => disposers.push(fn), quietMs: 600_000, mediaOps: options.ops ?? cloneOps });
  const objectOf = (hash: string): string => path.join(dir, '.versions', 'objects', hash.slice(0, 2), hash);
  return { tmp, dir, versions, objectOf };
};

/** A real file of `size` bytes with a recognisable start (fast to make, unique per seed). */
const media = async (file: string, size: number, seed: string): Promise<string> => {
  const handle = await open(file, 'w');
  await handle.write(Buffer.from(seed));
  await handle.truncate(size);
  await handle.close();
  return sha(await readFile(file));
};

test('which files are linked: large pictures and videos in assets/ only', () => {
  assert.equal(isLinkedMedia('assets/clip.mp4', 256 * 1024), true);
  assert.equal(isLinkedMedia('assets/clip.mp4', 256 * 1024 - 1), false);
  assert.equal(isLinkedMedia('assets/photo.JPG', MB), true);
  assert.equal(isLinkedMedia('assets/notes.txt', MB), false);
  assert.equal(isLinkedMedia('board.json', MB), false);
  assert.equal(isLinkedMedia('embeds/x.png', MB), false);
});

test('a clone first: the object is the bytes, the asset stays writable', async (t) => {
  const { dir, versions, objectOf } = await rig(t, { ops: cloneOps });
  const hash = await media(path.join(dir, 'assets', 'clip.mp4'), MB, 'clone');
  const entry = await versions.snapshot('ideas', 'manual');
  assert.ok(entry);
  assert.equal(entry.files['assets/clip.mp4'], hash);
  const [asset, object] = await Promise.all([stat(path.join(dir, 'assets', 'clip.mp4')), stat(objectOf(hash))]);
  assert.notEqual(asset.ino, object.ino, 'a clone is its own file');
  assert.notEqual(asset.mode & 0o200, 0, 'a cloned asset is never made read-only');
  assert.equal(sha(await readFile(objectOf(hash))), hash);
});

test('no clone: a hard link, and the asset is marked read-only', async (t) => {
  const { dir, versions, objectOf } = await rig(t, { ops: linkOps });
  const file = path.join(dir, 'assets', 'clip.mp4');
  const hash = await media(file, MB, 'link');
  await versions.snapshot('ideas', 'manual');
  const [asset, object] = await Promise.all([stat(file), stat(objectOf(hash))]);
  assert.equal(asset.ino, object.ino, 'the object shares the asset');
  assert.equal(asset.mode & 0o222, 0, 'read-only, so nothing changes the stored version in place');
});

test('an asset hard-linked to a file outside the designs folder is copied, never linked: the outside file keeps its mode', async (t) => {
  const { tmp, dir, versions, objectOf } = await rig(t, { ops: linkOps });
  const outside = path.join(tmp.root, '..', `outside-link-${process.pid}-${Date.now()}.mp4`);
  t.after(() => rm(outside, { force: true }));
  const hash = await media(outside, MB, 'outside');
  await chmod(outside, 0o644);
  // What this system makes of that: Windows has no unix modes, only a read-only mark, and says 0o666 for a writable file.
  const modeBefore = (await stat(outside)).mode & 0o777;
  assert.notEqual(modeBefore & 0o222, 0, 'the outside file starts writable');
  const file = path.join(dir, 'assets', 'clip.mp4');
  await link(outside, file);
  const v1 = await versions.snapshot('ideas', 'manual');
  assert.ok(v1);
  assert.equal(v1.files['assets/clip.mp4'], hash);
  assert.equal((await stat(outside)).mode & 0o777, modeBefore, 'the outside file is not made read-only');
  assert.notEqual((await stat(objectOf(hash))).ino, (await stat(outside)).ino, 'the object is its own copy');
  assert.equal(sha(await readFile(objectOf(hash))), hash);
  // A restore over it changes nothing outside either.
  await writeFile(path.join(dir, 'board.json'), '{"schema":"design-chamber/board@1","pages":[],"changed":true}\n');
  await versions.restore('ideas', v1.id);
  assert.equal((await stat(outside)).mode & 0o777, modeBefore);
  assert.equal(sha(await readFile(outside)), hash);
  await (await open(outside, 'r+')).close(); // still opens for writing, whatever the mode says
});

test('no clone and no link: a copy, then past 100 MB by reference', async (t) => {
  const { dir, versions, objectOf } = await rig(t, { ops: copyOps });
  const small = await media(path.join(dir, 'assets', 'a.mp4'), MB, 'copy');
  const big = await media(path.join(dir, 'assets', 'b.mp4'), 101 * MB, 'reference');
  const entry = await versions.snapshot('ideas', 'manual');
  assert.ok(entry, 'the version is saved');
  assert.equal(entry.files['assets/b.mp4'], big, 'by reference: the hash is in the file map');
  assert.ok((await lstat(objectOf(small))).isFile(), 'copied');
  assert.equal(await lstat(objectOf(big)).catch(() => null), null, 'no object for the by-reference file');
  assert.notEqual((await stat(path.join(dir, 'assets', 'a.mp4'))).mode & 0o200, 0, 'a copied asset stays writable');
});

test('a 150 MB board is snapshotted: linked media is outside SNAPSHOT_BYTES_MAX; without the rule it is skipped', async (t) => {
  const linked = await rig(t, { ops: linkOps });
  await media(path.join(linked.dir, 'assets', 'one.mp4'), 75 * MB, 'one');
  await media(path.join(linked.dir, 'assets', 'two.mp4'), 75 * MB, 'two');
  assert.ok(150 * MB > SNAPSHOT_BYTES_MAX);
  assert.ok(await linked.versions.snapshot('ideas', 'manual'), 'linked media does not count against the snapshot cap');

  const plain = await rig(t, { rule: false });
  await media(path.join(plain.dir, 'assets', 'one.mp4'), 75 * MB, 'one');
  await media(path.join(plain.dir, 'assets', 'two.mp4'), 75 * MB, 'two');
  assert.equal(await plain.versions.snapshot('ideas', 'manual'), null, 'a design target is unchanged: over the cap, skipped');
});

test('over 275 MB of linked media no version is kept, board.json included, and a restore says why', async (t) => {
  const { dir, versions } = await rig(t, { ops: linkOps });
  const v1 = await versions.snapshot('ideas', 'manual');
  assert.ok(v1);
  await media(path.join(dir, 'assets', 'one.mp4'), 140 * MB, 'one');
  await media(path.join(dir, 'assets', 'two.mp4'), 140 * MB, 'two');
  await writeFile(path.join(dir, 'board.json'), '{"schema":"design-chamber/board@1","pages":[],"changed":true}\n');
  assert.equal(await versions.snapshot('ideas', 'manual'), null, 'skipped whole');
  await assert.rejects(versions.restore('ideas', v1.id), (error: unknown) => {
    const message = error instanceof Error ? error.message : '';
    return message === "This board's pictures and videos come to more than 275 MB, too much to keep a restore point, so restoring now would lose your current files. Nothing was changed. Clean up unused pictures and videos, then try again.";
  });
  assert.match(await readFile(path.join(dir, 'board.json'), 'utf8'), /changed/, 'nothing was restored');
});

test('a file changed between hashing and placing tears the snapshot; the retry stores the right bytes', async (t) => {
  let first = true;
  const ops: MediaObjectOps = {
    ...cloneOps,
    clone: async (src, dest) => {
      await copyFile(src, dest);
      if (first) {
        first = false;
        await writeFile(dest, 'not the bytes that were hashed');
      }
    },
  };
  const { dir, versions, objectOf } = await rig(t, { ops });
  const hash = await media(path.join(dir, 'assets', 'clip.mp4'), MB, 'torn');
  const entry = await versions.snapshot('ideas', 'manual');
  assert.ok(entry);
  assert.equal(sha(await readFile(objectOf(hash))), hash, 'the stored object is verified');
});

test('restore: clears read-only, links media back, and skips files whose bytes already match', async (t) => {
  const { dir, versions } = await rig(t, { ops: linkOps });
  const file = path.join(dir, 'assets', 'clip.mp4');
  const hash = await media(file, MB, 'restore');
  const v1 = await versions.snapshot('ideas', 'manual');
  assert.ok(v1);
  // The agent replaces the read-only video by rename (how tools write), then removes it from the board.
  await rm(file, { force: true });
  await writeFile(path.join(dir, 'board.json'), '{"schema":"design-chamber/board@1","pages":[],"changed":true}\n');
  await versions.snapshot('ideas', 'manual');
  const answer = await versions.restore('ideas', v1.id);
  assert.equal(answer.missingMedia, undefined);
  assert.equal(sha(await readFile(file)), hash);
  // Restoring again over the read-only file works (it is made writable first, or skipped when it matches).
  await versions.restore('ideas', v1.id);
  assert.equal(sha(await readFile(file)), hash);
});

test('restore reports by-reference media that is gone since, and still brings back everything else', async (t) => {
  const { dir, versions } = await rig(t, { ops: copyOps });
  const big = path.join(dir, 'assets', 'big.mp4');
  await media(big, 101 * MB, 'gone');
  await writeFile(path.join(dir, 'notes.md'), 'v1 notes');
  const v1 = await versions.snapshot('ideas', 'manual');
  assert.ok(v1);
  await unlink(big);
  await writeFile(path.join(dir, 'notes.md'), 'v2 notes');
  const answer = await versions.restore('ideas', v1.id);
  assert.deepEqual(answer.missingMedia, { count: 1, message: missingMediaMessage(['assets/big.mp4']) });
  assert.equal(answer.missingMedia?.message, "1 video in this version was changed or deleted since, so it couldn't be brought back.");
  assert.equal(await readFile(path.join(dir, 'notes.md'), 'utf8'), 'v1 notes');
});

test('restore removes a read-only file the version does not have', async (t) => {
  const { dir, versions } = await rig(t, { ops: linkOps });
  const v1 = await versions.snapshot('ideas', 'manual');
  assert.ok(v1);
  const file = path.join(dir, 'assets', 'later.mp4');
  await media(file, MB, 'later');
  await versions.snapshot('ideas', 'manual');
  assert.equal((await stat(file)).mode & 0o222, 0);
  await versions.restore('ideas', v1.id);
  assert.equal(await lstat(file).catch(() => null), null);
});

test('restore gives a file the letter case its version lists, where the disk kept the current one', () => {
  assert.deepEqual(letterCaseRenames('assets/photo.png', 'assets/photo.png'), []);
  assert.deepEqual(letterCaseRenames('assets/photo.png', 'assets/Photo.PNG'), [{ from: 'assets/Photo.PNG', to: 'assets/photo.png' }]);
  assert.deepEqual(letterCaseRenames('assets/trip/a.png', 'assets/Trip/A.png'), [
    { from: 'assets/Trip', to: 'assets/trip' },
    { from: 'assets/trip/A.png', to: 'assets/trip/a.png' },
  ]);
  assert.deepEqual(letterCaseRenames('assets/photo.png', 'assets/other.png'), [], 'another file (a link on the way) is never renamed');
});

test(
  'restore on a disk that ignores letter case: the picture is back under the name the board uses',
  { skip: foldsCase() ? false : 'needs a disk that ignores letter case (Windows, macOS)' },
  async (t) => {
    const { dir, versions } = await rig(t, { ops: linkOps });
    const hash = await media(path.join(dir, 'assets', 'photo.png'), MB, 'one');
    await media(path.join(dir, 'assets', 'small.png'), 1000, 'small');
    const v1 = await versions.snapshot('ideas', 'manual');
    assert.ok(v1);
    for (const name of ['photo.png', 'small.png']) await rm(path.join(dir, 'assets', name), { force: true });
    await media(path.join(dir, 'assets', 'Photo.png'), MB, 'two');
    await media(path.join(dir, 'assets', 'Small.png'), 1000, 'other');
    await versions.restore('ideas', v1.id);
    assert.deepEqual((await readdir(path.join(dir, 'assets'))).sort(), ['photo.png', 'small.png']);
    assert.equal(sha(await readFile(path.join(dir, 'assets', 'photo.png'))), hash);
  },
);

test('GC drops a linked object and keeps the asset that shared it', async (t) => {
  const { tmp, dir, versions, objectOf } = await rig(t, { ops: linkOps });
  const file = path.join(dir, 'assets', 'clip.mp4');
  const hash = await media(file, MB, 'gc');
  await versions.snapshot('ideas', 'manual');
  assert.equal((await stat(objectOf(hash))).ino, (await stat(file)).ino);
  // Cleaned up to the trash (a rename keeps the inode), then enough versions that the one holding it is pruned.
  const trashed = path.join(tmp.root, 'trashed-clip.mp4');
  await rename(file, trashed);
  for (let n = 0; n <= VERSIONS_KEEP; n += 1) {
    await writeFile(path.join(dir, 'notes.md'), `change ${n}`);
    await versions.snapshot('ideas', 'manual');
  }
  assert.equal(await lstat(objectOf(hash)).catch(() => null), null, 'the object is gone');
  assert.equal(sha(await readFile(trashed)), hash, 'the asset that shared it is intact');
});

test('missing-media sentences', () => {
  assert.equal(missingMediaMessage(['assets/a.png', 'assets/b.jpg']), "2 pictures in this version were changed or deleted since, so they couldn't be brought back.");
  assert.equal(missingMediaMessage(['assets/a.png', 'assets/b.mp4']), "2 pictures and videos in this version were changed or deleted since, so they couldn't be brought back.");
});
