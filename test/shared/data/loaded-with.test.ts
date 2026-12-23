// The values live rows were loaded with, as the windows and the exports say them. Mutations that must turn these red:
// compare with nothing but the names; let a filter keep its default over other values; draw invisible marks.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadedLines, loadedValues, withDefaults } from '../../../src/shared/data/loaded-with.ts';
import type { DataJson, LiveSource } from '../../../src/shared/data/types.ts';
import { planDataView } from '../../../src/shared/data/view-plan.ts';

const source: LiveSource = { kind: 'agent', tool: 'q', language: 'sql', query: 'select 1', params: [{ name: 'region', type: 'text', default: 'EU' }, { name: 'n', type: 'number', default: 5 }] };
const definition: DataJson = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders\u202E', columns: [{ name: 'region', type: 'text' }], source }, { id: 'big', title: 'Big orders', columns: [], source: { kind: 'calc', from: 'orders' } }] as DataJson['datasets'],
  filters: [{ id: 'where', label: 'Region', kind: 'select', target: [], rule: { type: 'list', values: [] }, default: 'EU', asksSource: { dataset: 'orders', param: 'region' } }] as unknown as DataJson['filters'],
  parts: [],
};

test('every value is listed with whether it is the usual one; unknown stays unknown', () => {
  assert.deepEqual(withDefaults(source.params ?? [], { region: 'US' }), { region: 'US', n: 5 });
  assert.deepEqual(loadedValues(source, { n: 5, region: 'US', gone: 'x' }), [
    { name: 'region', value: 'US', changed: true },
    { name: 'n', value: 5, changed: false },
    { name: 'gone', value: 'x', changed: true },
  ]);
  assert.deepEqual(loadedValues(source, { n: '5' }), [{ name: 'n', value: '5', changed: true }]);
  assert.deepEqual([loadedValues(source, undefined), loadedValues({ kind: 'saved' }, {}), loadedValues(source, {})], [null, null, []]);
});

test('the sentence names the filter, or the parameter without one, for a source and what is worked out from it', () => {
  const at = (params: Record<string, string | number>) => [{ id: 'orders', loadedWith: loadedValues(source, params) }];
  const line = 'Orders was loaded with Region: US, n: 7, not with its usual values.';
  assert.deepEqual(loadedLines(definition, at({ region: 'US', n: 7 })), [line]);
  assert.deepEqual(loadedLines(definition, at({ region: 'US', n: 7 }), 'big'), [line]);
  assert.deepEqual(loadedLines(definition, at({ region: 'EU', n: 5 })), []);
  assert.deepEqual(loadedLines(definition, at({ region: 'U\u202ES\u200B', n: 5 })), ['Orders was loaded with Region: US, not with its usual values.']);
  assert.deepEqual(loadedLines(definition, [], 'orders'), []);
});

test('the header chips show what was loaded instead of the filter default, and values no filter names', () => {
  const chips = (loadedWith?: ReturnType<typeof loadedValues>) =>
    planDataView({ slug: 'sales', title: 'Sales', definition, results: null, width: 1280, ...(loadedWith === undefined ? {} : { datasets: [{ id: 'orders', loadedWith }] }) }).header.filters.map((chip) => `${chip.label}: ${chip.value}`);
  assert.deepEqual(chips(), ['Region: EU']);
  assert.deepEqual(chips(loadedValues(source, { region: 'EU', n: 5 })), ['Region: EU']);
  assert.deepEqual(chips(loadedValues(source, { region: 'US', n: 7 })), ['Region: US', 'Orders, n: 7']);
  const hostile = { ...definition, filters: [{ id: 'x', label: 'X', asksSource: { dataset: { toString: 1, valueOf: 1 }, param: 'region' } }] };
  assert.doesNotThrow(() => planDataView({ slug: 'sales', title: 'Sales', definition: hostile, results: null, width: 1280 }));
});
