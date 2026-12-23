// A data page's versions (documentation/specs/phase-4-data-technical.md AD-D3, AD-D17): a version holds data.json,
// the sources and the saved rows together, never the unversioned `incoming/` folder or the service's own state. A
// restore brings all three back as they were, and the restore's own "before" version undoes it exactly.
//
// Mutations that must turn it red (both run): class `saved/` or `sources/` as unversioned in `dataFileClass`.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import type { SavedRowsResponse } from '../../../src/shared/api.ts';
import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import { definitionWith, serveData, sha256, SLUG } from './data-fixtures.ts';

const DEFINITION = () => ({
  ...definitionWith(),
  datasets: [...definitionWith().datasets, { id: 'targets', title: 'Targets', columns: [{ name: 'goal', type: 'number' }], source: { kind: 'saved' } }],
});

/** The three things a version must hold, as text. */
const stateOf = async (dir: string): Promise<[string, string, string]> => [
  await readFile(path.join(dir, 'data.json'), 'utf8'),
  await readFile(path.join(dir, 'sources', 'sales.csv'), 'utf8'),
  await readFile(path.join(dir, 'saved', 'targets.json'), 'utf8'),
];

test('data versions: a restore brings back data.json, the sources and the saved rows together, and its before version undoes it', async (t) => {
  const rig = await serveData(t, { definition: DEFINITION(), files: { 'sources/sales.csv': 'region,month,revenue\nEU,2024-01-01,100\n', 'incoming/note.txt': 'not versioned' } });
  const added = await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { baseSha: '', ops: [{ op: 'add', values: { goal: 10 } }] });
  assert.equal(added.status, 200, added.text);
  const versions = ensureArtifactVersions(rig.ctx);
  const first = await versions.create(SLUG, 'manual');
  assert.ok(first !== null);
  const then = await stateOf(rig.dir);

  // The user hides a part and adds a row; the agent rewrites the source.
  const hidden = await rig.call('POST', `/data/${SLUG}/edits`, { baseSha: sha256(then[0]), ops: [{ op: 'hide', part: 'rows', hidden: true }] });
  assert.equal(hidden.status, 200, hidden.text);
  const more = await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { baseSha: (added.json as SavedRowsResponse).sha, ops: [{ op: 'add', values: { goal: 20 } }] });
  assert.equal(more.status, 200, more.text);
  await writeFile(path.join(rig.dir, 'sources', 'sales.csv'), 'region,month,revenue\nUS,2024-01-01,999\n');
  await writeFile(path.join(rig.dir, 'incoming', 'note.txt'), 'changed since');
  const now = await stateOf(rig.dir);
  assert.notDeepEqual(now, then);

  const restored = await versions.restore(SLUG, first.id);
  assert.deepEqual(await stateOf(rig.dir), then);
  assert.equal(await readFile(path.join(rig.dir, 'incoming', 'note.txt'), 'utf8'), 'changed since', 'incoming/ is not versioned');
  // The table reads the restored rows: one row, not two.
  const read = (await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { ops: [] })).json as SavedRowsResponse;
  assert.deepEqual(read.rows.map((row) => row.values.goal), [10]);
  assert.equal(read.sha, sha256(then[2]));

  // Undo of the restore: the before version puts everything back as it was just before.
  await versions.restore(SLUG, restored.before.id);
  assert.deepEqual(await stateOf(rig.dir), now);
  const back = (await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { ops: [] })).json as SavedRowsResponse;
  assert.deepEqual(back.rows.map((row) => row.values.goal), [10, 20]);
});

test('data versions: a saved file added after the version is removed by the restore, and comes back with its undo', async (t) => {
  const rig = await serveData(t, { definition: DEFINITION() });
  const versions = ensureArtifactVersions(rig.ctx);
  const first = await versions.create(SLUG, 'manual');
  assert.ok(first !== null);
  const added = await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { baseSha: '', ops: [{ op: 'add', values: { goal: 5 } }] });
  assert.equal(added.status, 200, added.text);
  const restored = await versions.restore(SLUG, first.id);
  assert.deepEqual(((await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { ops: [] })).json as SavedRowsResponse).rows, []);
  await versions.restore(SLUG, restored.before.id);
  assert.deepEqual(((await rig.call('PATCH', `/data/${SLUG}/saved/targets`, { ops: [] })).json as SavedRowsResponse).rows.map((row) => row.values.goal), [5]);
});
