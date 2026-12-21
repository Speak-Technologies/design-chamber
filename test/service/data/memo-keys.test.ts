// What a kept table or result depends on is in its key (PR 4 review, the check's memo audit): saved rows are typed by
// the dataset's columns in data.json, so a column type the agent changes, with the saved file untouched, reads the rows
// again in an engine that lives on (the check's adapter has no change watcher to drop it).
// Mutation that must turn it red: key the saved table by its file's hash alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PartResult } from '../../../src/shared/api.ts';
import { DATA_SAVED_SCHEMA } from '../../../src/shared/data/types.ts';
import { createDataEngine } from '../../../src/service/data/engine.ts';
import { pageDatasets, readPage } from '../../../src/service/data/page.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { ARTIFACT } from './data-fixtures.ts';

const definitionOf = (type: 'text' | 'number') => ({
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'notes', title: 'Notes', columns: [{ name: 'n', type }], source: { kind: 'saved' } }],
  formulas: [{ id: 'top', label: 'Biggest', explain: 'The biggest n', expr: 'max(notes.n)' }],
  parts: [{ id: 'count', kind: 'number', title: 'Biggest', value: { formula: 'top' } }],
});

const saved = { schema: DATA_SAVED_SCHEMA, dataset: 'notes', rows: [{ id: 's_aaaaaaaaaa', values: { n: 9 }, updated: '2026-12-01T00:00:00.000Z' }, { id: 's_bbbbbbbbbb', values: { n: 10 }, updated: '2026-12-01T00:00:00.000Z' }] };

test('a saved dataset whose column type changes in data.json is typed again by an engine that lives on (mutation: key it by the file alone)', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-memo-keys-');
  const dir = await tmp.writeDesign('notes', { 'artifact.json': { ...ARTIFACT, title: 'Notes' }, 'data.json': definitionOf('text'), 'saved/notes.json': saved });
  const answer = async (engine: ReturnType<typeof createDataEngine>): Promise<PartResult | undefined> => {
    const page = await readPage('notes', dir);
    const results = await engine.query({ definition: page.definition, datasets: await pageDatasets(page), body: { filters: {}, view: 'dashboard' } });
    return results.results.find((one) => one.part === 'count');
  };
  const kept = createDataEngine({ timeZone: 'UTC' });
  const asText = await answer(kept);
  await tmp.write('notes/data.json', definitionOf('number'));
  const fresh = await answer(createDataEngine({ timeZone: 'UTC' }));
  assert.equal(fresh?.state, 'ok', JSON.stringify(fresh));
  assert.equal((fresh?.data as { value?: unknown } | undefined)?.value, 10, 'as numbers, 10 is the biggest');
  assert.deepEqual(await answer(kept), fresh, 'the engine that read them as text reads them as numbers now');
  assert.notDeepEqual(asText, fresh);
});
