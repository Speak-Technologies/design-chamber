// Read-only marks (src/service/read-only.ts, Whiteboard AD-11): only a plain file's mode changes, never through a link
// (an agent can swap an asset for a link to a file outside the designs folder), never blocking on a FIFO.
// Mutation that must turn it red: open without O_NOFOLLOW, or chmod by path.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { isReadOnly, setReadOnly } from '../../src/service/read-only.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

const posix = process.platform !== 'win32';

test('a plain file is made read-only and writable again; absent is false', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-read-only-');
  const file = path.join(tmp.root, 'clip.mp4');
  await writeFile(file, 'bytes');
  assert.equal(await setReadOnly(file, true), true);
  assert.equal(await isReadOnly(file), true);
  assert.equal(await setReadOnly(file, true), true, 'already read-only is fine');
  assert.equal(await setReadOnly(file, false), true);
  assert.equal(await isReadOnly(file), false);
  assert.equal(await setReadOnly(path.join(tmp.root, 'gone.mp4'), true), false);
  await mkdir(path.join(tmp.root, 'folder'));
  assert.equal(await setReadOnly(path.join(tmp.root, 'folder'), true), false);
});

test('a link is never followed: the file it points at keeps its mode', { skip: !posix }, async (t) => {
  const tmp = await useTmpRoot(t, 'dc-read-only-');
  const outside = path.join(tmp.root, 'outside.txt');
  await writeFile(outside, 'not ours');
  await chmod(outside, 0o644);
  await mkdir(path.join(tmp.root, 'board', 'assets'), { recursive: true });
  const asset = path.join(tmp.root, 'board', 'assets', 'clip.mp4');
  await symlink(outside, asset);
  assert.equal(await setReadOnly(asset, true), false);
  assert.equal((await stat(outside)).mode & 0o777, 0o644, 'outside the board, untouched');
  await chmod(outside, 0o444);
  assert.equal(await setReadOnly(asset, false), false);
  assert.equal((await stat(outside)).mode & 0o777, 0o444);
  assert.equal(await isReadOnly(asset), false, 'a link is not a read-only file');
});

test('a FIFO put where a file was never blocks', { skip: !posix }, async (t) => {
  const tmp = await useTmpRoot(t, 'dc-read-only-');
  const fifo = path.join(tmp.root, 'clip.mp4');
  try {
    execFileSync('mkfifo', [fifo]);
  } catch {
    t.skip('no mkfifo here');
    return;
  }
  assert.equal(await setReadOnly(fifo, true), false);
});
