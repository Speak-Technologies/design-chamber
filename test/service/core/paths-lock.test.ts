// `replaceFileIfHashUnchanged` between processes (the service, `dc` commands and a second window write the same files):
// writers that start together on the same bytes, exactly one is told it replaced them. Its lock is never left behind,
// one a killed process left is taken over, and nothing of it is news to the watcher or part of a design.
//
// Mutations that must turn this red: take no lock; never look at a lock's age; do not check the lock is still held
// before the rename; leave the lock on the `changed` answer.

import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { designFileClass, isAtomicTempName } from '../../../src/shared/design-files.ts';
import { replaceFileIfHashUnchanged, replaceLockPath } from '../../../src/service/paths.ts';
import { refuseSyncReads, refuseSyncRenames } from '../../helpers/refuse-rename.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const startWriters = async (t: TestContext, count: number): Promise<(ask: { file: string; sha: string | null }, round: number) => Promise<string[]>> => {
  const said = (child: ChildProcess): Promise<string> => new Promise((resolve, reject) => {
    child.once('message', (message) => resolve(String(message)));
    child.once('exit', () => reject(new Error('a writer stopped')));
  });
  const writers = Array.from({ length: count }, () => fork(path.resolve(import.meta.dirname, '..', '..', 'helpers', 'replace-worker.ts')));
  for (const one of writers) one.setMaxListeners(0);
  t.after(() => writers.forEach((one) => one.kill()));
  await Promise.all(writers.map(said));
  return (ask, round) =>
    Promise.all(
      writers.map((one, n) => {
        const answer = said(one);
        one.send({ ...ask, at: Date.now() + 6, text: `round ${round}, writer ${n}` });
        return answer;
      }),
    );
};

for (const [what, stale] of [['', false], [', with a lock a killed process left', true]] as const) {
  test(`three processes at the same moment${what}: one is told it wrote, every round, and its bytes are the file`, async (t) => {
    const tmp = await useTmpRoot(t);
    const file = await tmp.write('d/board.json', 'start');
    const write = await startWriters(t, 3);
    for (let round = 0; round < 150; round += 1) {
      const before = `start ${round}`;
      await writeFile(file, before);
      if (stale) {
        await writeFile(replaceLockPath(file), 'someone gone');
        await utimes(replaceLockPath(file), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
      }
      const outcomes = await write({ file, sha: sha256(before) }, round);
      assert.equal(outcomes.filter((one) => one === 'replaced').length, 1, `round ${round}: ${outcomes.join(', ')}`);
      assert.ok(outcomes.every((one) => one === 'replaced' || one === 'changed' || one === 'busy'), outcomes.join(', '));
      assert.equal(await readFile(file, 'utf8'), `round ${round}, writer ${outcomes.indexOf('replaced')}`);
      assert.deepEqual(await readdir(tmp.at('d')), ['board.json'], 'no lock and no temp file is left');
    }
  });
}

test('a lock somebody holds now: busy, nothing written, their lock left alone; an old one, or one from the future, is taken over', async (t) => {
  const tmp = await useTmpRoot(t);
  const file = await tmp.write('d/board.json', 'before');
  const lock = replaceLockPath(file);
  await writeFile(lock, 'held');
  assert.equal(await replaceFileIfHashUnchanged(file, sha256('before'), bytes('after')), 'busy');
  assert.equal(await readFile(file, 'utf8'), 'before');
  assert.equal(await readFile(lock, 'utf8'), 'held');
  assert.deepEqual((await readdir(tmp.at('d'))).sort(), [path.basename(lock), 'board.json'].sort());
  let text = 'before';
  for (const away of [-60_000, 60_000]) {
    await writeFile(lock, 'left');
    await utimes(lock, new Date(Date.now() + away), new Date(Date.now() + away));
    assert.equal(await replaceFileIfHashUnchanged(file, sha256(text), bytes(`${text}+`)), 'replaced');
    text += '+';
    assert.deepEqual(await readdir(tmp.at('d')), ['board.json']);
  }
});

test('the lock goes on every answer: changed, busy, a failure, and a disk that is full', async (t) => {
  const tmp = await useTmpRoot(t);
  const file = await tmp.write('d/board.json', 'before');
  const clean = async (): Promise<void> => assert.deepEqual(await readdir(tmp.at('d')), ['board.json']);
  assert.equal(await replaceFileIfHashUnchanged(file, sha256('other'), bytes('after')), 'changed');
  await clean();
  await t.test('the file is held open', async (inner) => {
    refuseSyncReads(inner, (target) => target === file);
    assert.equal(await replaceFileIfHashUnchanged(file, sha256('before'), bytes('after')), 'busy');
    await clean();
  });
  await t.test('the rename fails', async (inner) => {
    refuseSyncRenames(inner, (destination) => destination === file, 'EIO');
    await assert.rejects(replaceFileIfHashUnchanged(file, sha256('before'), bytes('after')), { code: 'EIO' });
    await clean();
  });
  await t.test('the lock itself does not fit', async (inner) => {
    const original = fs.writeSync;
    fs.writeSync = (() => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }) as typeof fs.writeSync;
    syncBuiltinESMExports();
    inner.after(() => {
      fs.writeSync = original;
      syncBuiltinESMExports();
    });
    await assert.rejects(replaceFileIfHashUnchanged(file, sha256('before'), bytes('after')), { code: 'ENOSPC' });
    await clean();
  });
});

test('Windows: a lock being deleted refuses its maker for a moment (EPERM, EACCES, EBUSY), which is ridden out', async (t) => {
  const tmp = await useTmpRoot(t);
  const file = await tmp.write('d/board.json', '0');
  const original = fs.openSync;
  let refusals: string[] = [];
  fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
    const code = String(args[0]) === replaceLockPath(file) ? refusals.shift() : undefined;
    if (code !== undefined) throw Object.assign(new Error(code), { code });
    return original(...args);
  }) as typeof fs.openSync;
  syncBuiltinESMExports();
  t.after(() => {
    fs.openSync = original;
    syncBuiltinESMExports();
  });
  refusals = ['EPERM', 'EACCES', 'EBUSY'];
  assert.equal(await replaceFileIfHashUnchanged(file, sha256('0'), bytes('1')), 'replaced');
  refusals = Array.from({ length: 1_000 }, () => 'EPERM');
  assert.equal(await replaceFileIfHashUnchanged(file, sha256('1'), bytes('2')), 'busy');
  assert.equal(await readFile(file, 'utf8'), '1');
});

test('a holder whose lock was taken away while it was stopped does not write over the one who took it', async (t) => {
  const tmp = await useTmpRoot(t);
  const file = await tmp.write('d/board.json', 'before');
  const original = fs.readFileSync;
  let taken = 0;
  fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    const out = original(...args);
    // Between the read and the rename: the lock is somebody else's from now on.
    if (String(args[0]) === file) {
      taken += 1;
      fs.writeFileSync(replaceLockPath(file), 'theirs');
    }
    return out;
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  t.after(() => {
    fs.readFileSync = original;
    syncBuiltinESMExports();
  });
  assert.equal(await replaceFileIfHashUnchanged(file, sha256('before'), bytes('after')), 'busy');
  assert.equal(taken, 1);
  assert.equal(original(file, 'utf8'), 'before');
  assert.equal(original(replaceLockPath(file), 'utf8'), 'theirs', 'and leaves their lock');
});

test('the lock is a service file to everyone who lists a folder, and one name whatever the letter case', () => {
  const name = path.basename(replaceLockPath(path.join('d', 'Board.json')));
  assert.ok(name.startsWith('.') && isAtomicTempName(name), name);
  assert.equal(designFileClass(name, false), 'service');
  assert.equal(designFileClass(`assets/${name}`, false), 'service');
  assert.equal(replaceLockPath(path.join('d', 'board.json')), replaceLockPath(path.join('d', 'BOARD.JSON')));
  assert.notEqual(replaceLockPath(path.join('d', 'board.json')), replaceLockPath(path.join('d', 'data.json')));
});
