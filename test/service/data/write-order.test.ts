// The order of a source write (documentation/specs/phase-4-data-technical.md §4 rows 7 to 10, §10): every refusal
// that can be known before a file moves is known before it moves, and a write that fails afterwards puts every file
// back where it was. Fable QA round 1 of WP-D1d, findings 1, 3 and 4.
//
// Mutations that must turn these red: build data.json's next bytes after the move again (add, replace, remove); drop
// Remove's `baseSha` check; drop the put-back in Replace's failed write; delete the undo before its write.

import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { RemoveDataSourceResponse } from '../../../src/shared/api.ts';
import { ensureDataService } from '../../../src/service/data/service.ts';
import { PAGE_CHANGED, replaceSource, undoRemove, type SourceDeps } from '../../../src/service/data/sources.ts';
import type { VersionsService } from '../../../src/service/versions.ts';
import { definitionWith, SALES_CSV, serveData, sha256, SLUG, snapshot, type DataRig } from './data-fixtures.ts';

/** The page folder and the trash, byte for byte (the trash may not exist). */
const stateOf = async (rig: DataRig): Promise<string[][]> => {
  // Each file as its path and a hash of its bytes, so a failure prints short.
  const short = (entries: string[]): string[] => entries.map((entry) => (entry.endsWith('/') ? entry : `${entry.slice(0, entry.lastIndexOf(':'))}:${sha256(entry.slice(entry.lastIndexOf(':') + 1)).slice(0, 12)}`));
  return [short(await snapshot(rig.dir)), short(await snapshot(path.join(rig.tmp.root, '.trash')).catch(() => []))];
};

/** A data page whose data.json is compact and pretty-prints past the 2 MB cap. */
const bloated = async (t: TestContext): Promise<DataRig> => {
  const rig = await serveData(t, { definition: null });
  const definition = { ...definitionWith(), notes: Array.from({ length: 330_000 }, () => 0) };
  await writeFile(path.join(rig.dir, 'data.json'), JSON.stringify(definition));
  return rig;
};

const shaOf = async (rig: DataRig): Promise<string> => sha256(await readFile(path.join(rig.dir, 'data.json')));

test('write order: a remove whose data.json would pass 2 MB is refused before the file moves', async (t) => {
  const rig = await bloated(t);
  const before = await stateOf(rig);
  const answer = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: await shaOf(rig) });
  assert.equal(answer.status, 422, answer.text);
  assert.match((answer.json as { message: string }).message, /larger than 2 MB/);
  assert.deepEqual(await stateOf(rig), before);
});

test('write order: an add whose data.json would pass 2 MB is refused before the file moves, and the upload is gone', async (t) => {
  const rig = await bloated(t);
  const uploadId = await rig.upload(Buffer.from('city,people\nParis,2\n'));
  const before = await stateOf(rig);
  const answer = await rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'cities.csv', read: {}, columns: [], baseSha: await shaOf(rig) });
  assert.equal(answer.status, 422, answer.text);
  assert.deepEqual(await stateOf(rig), before);
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);
});

test('write order: a replace with another kind whose data.json would pass 2 MB is refused before either file moves', async (t) => {
  const rig = await bloated(t);
  const uploadId = await rig.upload(Buffer.from('[{"region":"EU","month":"2024-01-01","revenue":1}]'));
  const before = await stateOf(rig);
  const answer = await rig.call('POST', `/data/${SLUG}/sources/orders/replace`, { uploadId });
  assert.equal(answer.status, 422, answer.text);
  assert.deepEqual(await stateOf(rig), before);
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);
});

test('write order: a remove with a stale baseSha is 409 and nothing moves (mutation: drop the check)', async (t) => {
  const rig = await serveData(t);
  const before = await stateOf(rig);
  const answer = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: 'b'.repeat(64) });
  assert.equal(answer.status, 409, answer.text);
  assert.equal((answer.json as { message: string }).message, PAGE_CHANGED);
  assert.deepEqual(await stateOf(rig), before);
});

/** Versions that run the step's checks, then let the agent write data.json, then the step's writes. */
const agentWritesBetween = (agent: () => Promise<void>): VersionsService =>
  ({
    userEdit: async (_slug: string, _reason: string, steps: { precheck: () => Promise<unknown>; apply: (plan: unknown, tree: unknown, version: unknown) => Promise<{ response: unknown }> }) => {
      const plan = await steps.precheck();
      await agent();
      const applied = await steps.apply(plan, [], null);
      return { version: null, coalesced: false, response: applied.response };
    },
  }) as unknown as VersionsService;

const depsFor = (rig: DataRig, agent: () => Promise<void>): SourceDeps => {
  const data = ensureDataService(rig.ctx, { keyFile: rig.keyFile });
  return { ctx: rig.ctx, staged: data.staged, versions: agentWritesBetween(agent), forget: () => undefined, now: Date.now };
};

const agentEdit = (rig: DataRig) => async (): Promise<void> => {
  const text = await readFile(path.join(rig.dir, 'data.json'), 'utf8');
  await writeFile(path.join(rig.dir, 'data.json'), text.replace('"Orders"', '"Orders, by the agent"'));
};

test('write order: a replace with another kind that meets an agent write puts the old file back and keeps nothing new', async (t) => {
  const rig = await serveData(t);
  const uploadId = await rig.upload(Buffer.from('[{"region":"EU","month":"2024-01-01","revenue":1}]'));
  await assert.rejects(
    replaceSource(depsFor(rig, agentEdit(rig)), SLUG, rig.dir, 'orders', { uploadId }),
    (error: unknown) => (error as { code?: string }).code === 'stale',
  );
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), ['sales.csv']);
  assert.equal(await readFile(path.join(rig.dir, 'sources', 'sales.csv'), 'utf8'), SALES_CSV);
  assert.match(await readFile(path.join(rig.dir, 'data.json'), 'utf8'), /Orders, by the agent/);
  const trash = await snapshot(path.join(rig.tmp.root, '.trash')).catch(() => []);
  assert.deepEqual(trash.filter((entry) => !entry.endsWith('/')), []);
  assert.deepEqual(await readdir(path.join(rig.tmp.root, '.chamber', 'uploads')), []);
});

test('write order: an undo that meets an agent write leaves the file in the trash and can be used again', async (t) => {
  const rig = await serveData(t);
  const removed = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: await shaOf(rig) });
  assert.equal(removed.status, 200, removed.text);
  const { undoId } = removed.json as RemoveDataSourceResponse;
  const data = ensureDataService(rig.ctx, { keyFile: rig.keyFile });
  await assert.rejects(
    undoRemove(depsFor(rig, async () => writeFile(path.join(rig.dir, 'data.json'), `${(await readFile(path.join(rig.dir, 'data.json'), 'utf8')).trimEnd()} \n`)), data.undos, SLUG, rig.dir, { undoId }),
    (error: unknown) => (error as { code?: string }).code === 'stale',
  );
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), []);
  const again = await rig.call('POST', `/data/${SLUG}/sources/undo`, { undoId });
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), ['sales.csv']);
  assert.equal(await readFile(path.join(rig.dir, 'sources', 'sales.csv'), 'utf8'), SALES_CSV);
});
