// Disk-staged uploads (documentation/specs/phase-4-data-technical.md AD-D22, §11): the hostile table. Each row names
// the rule and the mutation that turns it red (run for the WP-D1d report).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { link, lstat, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { DATA_UPLOAD_FILE_MAX } from '../../../src/shared/limits.ts';
import { base64CharsFor, createStagedUploads, STAGED_BUSY, STAGED_CHANGED, STAGED_GONE, STAGED_QUIET_MS, STAGING_FOLDER_REFUSED } from '../../../src/service/staged-uploads.ts';
import { ApiError } from '../../../src/service/http.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const b64 = (text: string): string => Buffer.from(text).toString('base64');

const rig = async (t: Parameters<typeof useTmpRoot>[0], options: { now?: () => number; ids?: string[] } = {}) => {
  const tmp = await useTmpRoot(t, 'dc-staged-');
  const ids = [...(options.ids ?? [])];
  let n = 0;
  const staged = createStagedUploads({
    root: () => tmp.root,
    ...(options.now !== undefined ? { now: options.now } : {}),
    randomId: () => ids.shift() ?? `u_test${String((n += 1)).padStart(8, '0')}`,
  });
  const folder = path.join(tmp.root, '.chamber', 'uploads');
  return { tmp, staged, folder };
};

const refusedWith = (code: string, message?: string) => (error: unknown) => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  if (message !== undefined) assert.equal(error.message, message);
  return true;
};

test('staged uploads: a file arrives in order on disk and is claimed whole (mutation: append instead of positional write)', async (t) => {
  const { staged, folder } = await rig(t);
  const text = 'a,b\n1,2\n3,4\n';
  const data = b64(text);
  const id = await staged.create(data.length, 'data-file');
  assert.deepEqual(await staged.put(id, 0, data.slice(0, 8)), { received: 8, complete: false });
  await assert.rejects(staged.put(id, 2, data.slice(8)), refusedWith('conflict'));
  assert.deepEqual(await staged.put(id, 1, data.slice(8)), { received: data.length, complete: true });
  const claimed = await staged.claim(id, 'data-file');
  assert.equal(await readFile(claimed.file, 'utf8'), text);
  assert.equal(path.dirname(claimed.file), folder);
  await claimed.release();
  assert.deepEqual(await readdir(folder), []);
  await assert.rejects(staged.claim(id, 'data-file'), refusedWith('not-found', STAGED_GONE));
});

test('staged uploads: the cap and one open upload per purpose (mutation: drop the openMax check, raise the cap)', async (t) => {
  const { staged, folder } = await rig(t);
  await assert.rejects(staged.create(base64CharsFor(DATA_UPLOAD_FILE_MAX) + 4, 'data-file'), refusedWith('too-large'));
  await assert.rejects(staged.create(0, 'data-file'), refusedWith('bad-request'));
  await assert.rejects(staged.create(1.5, 'data-file'), refusedWith('bad-request'));
  // Nothing was made for a refused size.
  assert.equal(await lstat(folder).catch(() => null), null);
  const first = await staged.create(8, 'data-file');
  await assert.rejects(staged.create(8, 'data-file'), refusedWith('conflict', STAGED_BUSY));
  await staged.discard(first);
  assert.deepEqual(await readdir(folder), []);
  await staged.create(8, 'data-file');
});

test('staged uploads: an upload gone quiet (its frame closed mid-file) gives its slot to a new one; an active one never does (mutation: replace regardless of progress, or never)', async (t) => {
  let now = 1_000_000;
  const { staged, folder } = await rig(t, { now: () => now });
  const data = b64('abcdefgh');
  const old = await staged.create(data.length, 'data-file');
  await staged.put(old, 0, data.slice(0, 4));
  // Progress keeps it: a chunk every 15 s for a minute, and a new upload is refused each time with what to do.
  for (let step = 0; step < 4; step += 1) {
    now += STAGED_QUIET_MS - 1;
    await assert.rejects(staged.create(8, 'data-file'), refusedWith('conflict', STAGED_BUSY));
    assert.equal(STAGED_BUSY, 'Another data file is still uploading. Wait a moment and try again.');
    if (step === 0) await staged.put(old, 1, data.slice(4)); // complete now, waiting for its Add
    else await staged.peek(old, 'data-file'); // a preview of it counts as its frame being alive
  }
  // Then nothing for 20 s: the next upload replaces it, and its file is removed.
  now += STAGED_QUIET_MS;
  const next = await staged.create(8, 'data-file');
  assert.equal(staged.openCount(), 1);
  assert.deepEqual(await readdir(folder), [`${next}.part`]);
  // The replaced upload's late chunks and its Add answer that it is gone, and write nothing.
  await assert.rejects(staged.put(old, 2, 'QUJD'), refusedWith('not-found', STAGED_GONE));
  await assert.rejects(staged.claim(old, 'data-file'), refusedWith('not-found', STAGED_GONE));
  await staged.discard(old);
  assert.deepEqual(await readdir(folder), [`${next}.part`]);
  // A just-made upload with no bytes yet is active too.
  now += STAGED_QUIET_MS - 1;
  await assert.rejects(staged.create(8, 'data-file'), refusedWith('conflict', STAGED_BUSY));
});

test('staged uploads: a chunk still being written keeps its upload, however long it takes (mutation: drop the in-flight count)', async (t) => {
  let now = 1_000_000;
  const { staged } = await rig(t, { now: () => now });
  const data = b64('abcdefgh');
  const id = await staged.create(data.length, 'data-file');
  const writing = staged.put(id, 0, data.slice(0, 4));
  now += STAGED_QUIET_MS * 3;
  await assert.rejects(staged.create(8, 'data-file'), refusedWith('conflict', STAGED_BUSY));
  await writing;
  assert.equal(staged.has(id), true);
});

test('staged uploads: a flood of uploads at once takes one slot, also when a quiet one is replaced (mutation: count the slot after the awaits)', async (t) => {
  let now = 1_000_000;
  const { staged, folder } = await rig(t, { now: () => now });
  const flood = async (): Promise<number> => {
    const settled = await Promise.allSettled(Array.from({ length: 12 }, () => staged.create(8, 'data-file')));
    for (const one of settled) if (one.status === 'rejected') refusedWith('conflict', STAGED_BUSY)(one.reason);
    return settled.filter((one) => one.status === 'fulfilled').length;
  };
  assert.equal(await flood(), 1);
  assert.equal(staged.openCount(), 1);
  now += STAGED_QUIET_MS;
  assert.equal(await flood(), 1);
  assert.equal(staged.openCount(), 1);
  assert.equal((await readdir(folder)).length, 1, 'no orphan .part');
});

test('staged uploads: more than announced, or a chunk that is not base64, drops the upload and its file', async (t) => {
  const { staged, folder } = await rig(t);
  const over = await staged.create(4, 'data-file');
  await assert.rejects(staged.put(over, 0, 'QUJDRA=='), refusedWith('too-large'));
  assert.deepEqual(await readdir(folder), []);
  const bad = await staged.create(8, 'data-file');
  await assert.rejects(staged.put(bad, 0, 'QU*D'), refusedWith('bad-request'));
  assert.deepEqual(await readdir(folder), []);
  await assert.rejects(staged.put(bad, 0, 'QUJD'), refusedWith('not-found'));
});

test('staged uploads: a chunk sent again after a failed write is written once (mutation: drop the truncate)', async (t) => {
  const { staged, folder } = await rig(t);
  const data = b64('abcdefgh');
  const id = await staged.create(data.length, 'data-file');
  await staged.put(id, 0, data.slice(0, 4));
  // A torn write left bytes past what was accepted: the next chunk cuts them off first.
  const part = path.join(folder, `${id}.part`);
  await writeFile(part, Buffer.concat([await readFile(part), Buffer.from('JUNK'.repeat(8))]));
  await staged.put(id, 1, data.slice(4));
  const claimed = await staged.claim(id, 'data-file');
  assert.equal(await readFile(claimed.file, 'utf8'), 'abcdefgh');
  await claimed.release();
});

test('staged uploads: TTL and the start sweep remove .part files, and only those (mutation: skip the sweep, widen its pattern)', async (t) => {
  let now = 1_000_000;
  const { staged, folder, tmp } = await rig(t, { now: () => now });
  const id = await staged.create(8, 'data-file');
  now += 11 * 60_000;
  assert.equal(staged.has(id), false);
  await staged.sweep();
  assert.deepEqual(await readdir(folder), []);
  // An earlier run's leftovers: a .part goes, anything else stays, a folder named like a .part stays.
  await writeFile(path.join(folder, 'u_leftover1234.part'), 'x');
  await writeFile(path.join(folder, 'notes.txt'), 'keep');
  await mkdir(path.join(folder, 'u_folder12345.part'));
  const outside = path.join(tmp.root, 'keep.csv');
  await writeFile(outside, 'keep');
  await symlink(outside, path.join(folder, 'u_linked12345.part'));
  await staged.sweep(true);
  assert.deepEqual((await readdir(folder)).sort(), ['notes.txt', 'u_folder12345.part', 'u_linked12345.part']);
  assert.equal(await readFile(outside, 'utf8'), 'keep');
});

test('staged uploads: a .chamber or uploads folder that is a link is refused, nothing written or swept through it', async (t) => {
  const { staged, tmp } = await rig(t);
  const outside = path.join(tmp.root, '..', `outside-${path.basename(tmp.root)}`);
  await mkdir(outside, { recursive: true });
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'u_victim12345.part'), 'precious');
  await symlink(outside, path.join(tmp.root, '.chamber'), 'junction');
  await assert.rejects(staged.create(8, 'data-file'), refusedWith('invalid', STAGING_FOLDER_REFUSED));
  await staged.sweep(true);
  assert.deepEqual(await readdir(outside), ['u_victim12345.part']);
  // `.chamber` real, `uploads` a link.
  await rm(path.join(tmp.root, '.chamber'));
  await mkdir(path.join(tmp.root, '.chamber'));
  await symlink(outside, path.join(tmp.root, '.chamber', 'uploads'), 'junction');
  await assert.rejects(staged.create(8, 'data-file'), refusedWith('invalid', STAGING_FOLDER_REFUSED));
  await staged.sweep(true);
  assert.equal(await readFile(path.join(outside, 'u_victim12345.part'), 'utf8'), 'precious');
});

test('staged uploads: a .part swapped for a link is never written, read or removed through (mutation: drop the inode check)', async (t) => {
  const { staged, folder, tmp } = await rig(t, { ids: ['u_swapped12345'] });
  const id = await staged.create(8, 'data-file');
  const victim = path.join(tmp.root, 'victim.csv');
  await writeFile(victim, 'precious');
  await rm(path.join(folder, `${id}.part`));
  await symlink(victim, path.join(folder, `${id}.part`));
  await assert.rejects(staged.put(id, 0, 'QUJD'), refusedWith('conflict', STAGED_CHANGED));
  await staged.discard(id);
  assert.equal(await readFile(victim, 'utf8'), 'precious');
  // The link itself is not the store's file, so it stays for the user to see.
  assert.ok((await lstat(path.join(folder, `${id}.part`))).isSymbolicLink());
});

test('staged uploads: a name already taken (a file, a dangling link, a FIFO) is never opened or replaced (O_EXCL)', async (t) => {
  const { staged, folder, tmp } = await rig(t, { ids: ['u_taken0000001', 'u_taken0000002', 'u_taken0000003'] });
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'u_taken0000001.part'), 'agent');
  await assert.rejects(staged.create(8, 'data-file'), (error: unknown) => (error as NodeJS.ErrnoException).code === 'EEXIST');
  assert.equal(await readFile(path.join(folder, 'u_taken0000001.part'), 'utf8'), 'agent');
  await symlink(path.join(tmp.root, 'nowhere.csv'), path.join(folder, 'u_taken0000002.part'));
  await assert.rejects(staged.create(8, 'data-file'));
  assert.equal(await stat(path.join(tmp.root, 'nowhere.csv')).catch(() => null), null);
  if (process.platform !== 'win32') {
    execFileSync('mkfifo', [path.join(folder, 'u_taken0000003.part')]);
    await assert.rejects(staged.create(8, 'data-file'));
  }
});

test('staged uploads: a .part swapped for a hard link to another file is never written (mutation: drop the inode check)', async (t) => {
  const { staged, folder, tmp } = await rig(t, { ids: ['u_hardlink12345'] });
  const id = await staged.create(8, 'data-file');
  const victim = path.join(tmp.root, 'victim.csv');
  await writeFile(victim, 'precious');
  // A hard link is a plain file to the opener, so only the file's identity tells it apart.
  await rm(path.join(folder, `${id}.part`));
  await link(victim, path.join(folder, `${id}.part`));
  await assert.rejects(staged.put(id, 0, 'QUJD'), refusedWith('conflict', STAGED_CHANGED));
  await staged.discard(id);
  assert.equal(await readFile(victim, 'utf8'), 'precious');
});
