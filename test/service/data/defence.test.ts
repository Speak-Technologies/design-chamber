// The second line of defence in the Data service (documentation/specs/phase-4-data-technical.md §11): checks that
// stand behind another one and so were not reached by the first tests. Fable QA round 1 of WP-D1d, finding 9.
// Each test names the check it holds and the mutation that turns it red.

import assert from 'node:assert/strict';
import { mkdir, readFile, rename, rm, stat, symlink, writeFile, lstat, readlink } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import type { RemoveDataSourceResponse } from '../../../src/shared/api.ts';
import { FileChangedError, plainFileBytes, readPlainBytes, statPlain } from '../../../src/service/data/files.ts';
import { UNDO_GONE } from '../../../src/service/data/sources.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createStagedUploads, STAGED_CHANGED } from '../../../src/service/staged-uploads.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ARTIFACT, definitionWith, SALES_CSV, serveData, sha256, SLUG } from './data-fixtures.ts';

const b64 = (text: string): string => Buffer.from(text).toString('base64');

const staging = async (t: Parameters<typeof useTmpRoot>[0], id: string) => {
  const tmp = await useTmpRoot(t, 'dc-defence-');
  const staged = createStagedUploads({ root: () => tmp.root, randomId: () => id });
  return { tmp, staged, folder: path.join(tmp.root, '.chamber', 'uploads') };
};

test('defence: removeOwn never removes through an uploads folder swapped for a link (mutation: drop its folder check)', async (t) => {
  const { tmp, staged, folder } = await staging(t, 'u_folderswap123');
  const id = await staged.create(4, 'data-file');
  await staged.put(id, 0, b64('abc'));
  // The very same file (same inode) now sits behind a link: only the folder check tells it apart.
  const outside = path.join(tmp.root, '..', `outside-${path.basename(tmp.root)}`);
  t.after(() => rm(outside, { recursive: true, force: true }));
  await rename(folder, outside);
  await symlink(outside, folder, 'junction');
  await staged.discard(id);
  assert.equal(await readFile(path.join(outside, `${id}.part`), 'utf8'), 'abc');
});

test('defence: a finished upload that grew in place is refused (mutation: drop the size check in finished)', async (t) => {
  const { staged, folder } = await staging(t, 'u_grewinplace1');
  const id = await staged.create(4, 'data-file');
  await staged.put(id, 0, b64('abc'));
  // Same inode, more bytes: the identity check passes, only the size tells.
  await writeFile(path.join(folder, `${id}.part`), 'abc and more', { flag: 'a' });
  await assert.rejects(staged.peek(id, 'data-file'), (error: unknown) => error instanceof ApiError && error.code === 'conflict' && error.message === STAGED_CHANGED);
});

test('defence: plainFileBytes stops when the file was swapped after its check (mutation: drop the inode check)', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-defence-');
  await writeFile(path.join(tmp.root, 'a.csv'), 'checked');
  const checked = await statPlain(tmp.root, ['a.csv']);
  assert.equal(checked.kind, 'ok');
  if (checked.kind !== 'ok') return;
  await writeFile(path.join(tmp.root, 'other.csv'), 'swapped in');
  await rename(path.join(tmp.root, 'other.csv'), path.join(tmp.root, 'a.csv'));
  const read = async (): Promise<void> => {
    for await (const _chunk of plainFileBytes(checked, 1_000)) assert.fail('nothing is read from a swapped file');
  };
  await assert.rejects(read(), FileChangedError);
});

test('defence: readPlainBytes holds a file to its cap before reading (mutation: drop the size test)', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-defence-');
  await writeFile(path.join(tmp.root, 'big.json'), 'x'.repeat(101));
  await writeFile(path.join(tmp.root, 'fits.json'), 'x'.repeat(100));
  assert.deepEqual(await readPlainBytes(tmp.root, ['big.json'], 100), { kind: 'too-large', size: 101 });
  const fits = await readPlainBytes(tmp.root, ['fits.json'], 100);
  assert.equal(fits.kind, 'ok');
  assert.equal(fits.kind === 'ok' ? fits.size : 0, 100);
});

test('defence: an undo id from another page is refused and stays good on its own page (mutation: drop the slug check)', async (t) => {
  const rig = await serveData(t);
  await rig.tmp.writeDesign('other', { 'artifact.json': ARTIFACT, 'data.json': definitionWith(), 'sources/sales.csv': SALES_CSV });
  const baseSha = sha256(await readFile(path.join(rig.dir, 'data.json')));
  const removed = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha });
  assert.equal(removed.status, 200, removed.text);
  const { undoId } = removed.json as RemoveDataSourceResponse;
  // The other page has its own `orders`; the undo must not land there.
  const otherBefore = await readFile(path.join(rig.tmp.root, 'other', 'data.json'), 'utf8');
  const elsewhere = await rig.call('POST', '/data/other/sources/undo', { undoId });
  assert.equal(elsewhere.status, 404, elsewhere.text);
  assert.equal((elsewhere.json as { message: string }).message, UNDO_GONE);
  assert.equal(await readFile(path.join(rig.tmp.root, 'other', 'data.json'), 'utf8'), otherBefore);
  const home = await rig.call('POST', `/data/${SLUG}/sources/undo`, { undoId });
  assert.equal(home.status, 200, home.text);
});

test('defence: Remove refuses a source file that is a link and moves nothing (mutation: drop the link refusal)', async (t) => {
  const rig = await serveData(t, { files: {} });
  const outside = path.join(rig.tmp.root, 'elsewhere.csv');
  await writeFile(outside, SALES_CSV);
  await mkdir(path.join(rig.dir, 'sources'));
  await symlink(outside, path.join(rig.dir, 'sources', 'sales.csv'));
  const before = await readFile(path.join(rig.dir, 'data.json'), 'utf8');
  const answer = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: sha256(before) });
  assert.equal(answer.status, 422, answer.text);
  assert.match((answer.json as { message: string }).message, /is a link, so Design Chamber won't move it/);
  assert.equal(await readFile(path.join(rig.dir, 'data.json'), 'utf8'), before);
  assert.ok((await lstat(path.join(rig.dir, 'sources', 'sales.csv'))).isSymbolicLink());
  assert.equal(await readlink(path.join(rig.dir, 'sources', 'sales.csv')), outside);
  assert.equal(await readFile(outside, 'utf8'), SALES_CSV);
  await assert.rejects(stat(path.join(rig.tmp.root, '.trash')));
});
