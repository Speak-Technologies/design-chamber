// QA: hostile sources and targets for `dc board <whiteboard> import <file>`, and two imports at once.
// Mutations that must turn it red: hand `replaceFile` a hash taken again just before the write; open the source without
// checking what it is.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { importIntoBoard } from '../../src/service/whiteboard/board-import.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';

const CLI = path.resolve(import.meta.dirname, '..', '..', 'src', 'cli', 'dc.ts');
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Orders' };
const FLOW = 'flowchart TD\n a --> b\n';

const dc = (tmp: TmpRoot, args: string[]): Promise<{ code: number | null; err: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--root', tmp.root, 'board', ...args], { cwd: tmp.root, timeout: 30_000, env: { ...process.env, DC_SETTINGS_PATH: tmp.at('.no-settings.json') } });
    let err = '';
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, err }));
  });

test('a pipe, a device, a link, a huge file and binary are refused at once and write nothing', { skip: process.platform === 'win32' }, async (t) => {
  const tmp = await useTmpRoot(t);
  await tmp.write('orders/artifact.json', ARTIFACT);
  await tmp.write('flow.mmd', FLOW);
  execFileSync('mkfifo', [tmp.at('pipe.mmd')]);
  await symlink(tmp.at('flow.mmd'), tmp.at('link.mmd'));
  await writeFile(tmp.at('huge.mmd'), '');
  await truncate(tmp.at('huge.mmd'), 2 ** 32);
  await writeFile(tmp.at('binary.mmd'), Buffer.from([0, 255, 254, 1, 2, 3, 200]));
  for (const file of ['pipe.mmd', 'link.mmd', 'huge.mmd', 'binary.mmd', '/dev/zero']) {
    const run = await dc(tmp, ['orders', 'import', file]);
    assert.equal(run.code, 2, `${file}: ${run.err}`);
    assert.equal(run.err.trimEnd().split('\n').length, 1);
  }
  assert.equal((await readdir(tmp.at('orders'))).join(), 'artifact.json');
});

test('a board folder that is a link out of the designs folder, and a newer type, are refused', { skip: process.platform === 'win32' }, async (t) => {
  const tmp = await useTmpRoot(t);
  const outside = await useTmpRoot(t);
  await tmp.write('flow.mmd', FLOW);
  await outside.write('board/artifact.json', ARTIFACT);
  await symlink(outside.at('board'), tmp.at('linked'));
  await mkdir(tmp.at('future'));
  await tmp.write('future/artifact.json', { ...ARTIFACT, type: 'hologram' });
  for (const slug of ['linked', 'future']) assert.equal((await dc(tmp, [slug, 'import', 'flow.mmd'])).code, 2, slug);
  await assert.rejects(stat(outside.at('board/board.json')));
  assert.equal((await readdir(tmp.at('future'))).join(), 'artifact.json');
});

test('the write is held to the bytes that were read, and two imports at once never mix or lose one silently', async (t) => {
  const tmp = await useTmpRoot(t);
  await tmp.write('flow.mmd', FLOW);
  const before = `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [] }] })}\n`;
  await tmp.write('orders/board.json', before);
  let expected: string | null = null;
  await importIntoBoard({ dir: tmp.at('orders'), slug: 'orders', file: tmp.at('flow.mmd'), page: null }, { replaceFile: async (_file, sha) => ((expected = sha), 'replaced') });
  assert.equal(expected, createHash('sha256').update(before).digest('hex'));

  await tmp.write('orders/artifact.json', ARTIFACT);
  const runs = await Promise.all([1, 2, 3].map(() => dc(tmp, ['orders', 'import', 'flow.mmd'])));
  const wrote = runs.filter((run) => run.code === 0).length;
  assert.ok(wrote >= 1);
  const items = (JSON.parse(await tmp.read('orders/board.json')) as { pages: { items: unknown[] }[] }).pages[0]?.items.length;
  assert.equal(items, wrote * 3);
  assert.equal((await readdir(tmp.at('orders'))).sort().join(), 'artifact.json,board.json');
});
