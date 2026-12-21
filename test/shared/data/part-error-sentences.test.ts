// The sentence a part that can't be worked out shows (AD-D6) follows the part's kind: a number "can't be worked out",
// a table or a chart "can't be drawn", anything else "can't be worked out" on a part.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../src/shared/api.ts';
import type { StoreValue } from '../../../src/shared/data/columns.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { Budget } from '../../../src/shared/data/query/budget.ts';
import type { NumberResult } from '../../../src/shared/data/result.ts';
import { PageRun, PART_ERROR, type LoadedDataset } from '../../../src/shared/data/query/page.ts';
import { makeTable } from './engine-helpers.ts';

const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'amount', type: 'number' },
] as const;
const dataset = { id: 'orders', title: 'Orders', source: { kind: 'file', path: 'sources/orders.csv' }, columns: COLUMNS };
const rows: StoreValue[][] = [['EU', 1], ['US', 2]];
const loaded: LoadedDataset = { ok: true, table: makeTable('orders', COLUMNS.map((c) => ({ ...c })), rows, { title: 'Orders', hash: 'orders:2' }), asOf: null, stale: false };

const parsed = parseDataJson(JSON.stringify({
  schema: 'design-chamber/data@1',
  datasets: [dataset],
  parts: [
    { id: 'num', kind: 'number', title: 'Bad number', value: { expr: 'sum(nope)' } },
    { id: 'cmp-na', kind: 'number', title: 'Compare n/a', value: { expr: 'sum(amount)' }, compare: { value: { expr: 'sum(amount) / 0' }, label: 'prior week', goodWhen: 'up' } },
    { id: 'cmp-ok', kind: 'number', title: 'Compare ok', value: { expr: 'sum(amount)' }, compare: { value: { expr: 'sum(amount) * 2' }, label: 'prior week', goodWhen: 'up' } },
    { id: 'tbl', kind: 'table', title: 'Bad table', dataset: 'orders', columns: [{ column: 'nope' }] },
    { id: 'bar', kind: 'bar', title: 'Bad bar', summary: 'x', dataset: 'orders', x: { column: 'nope' }, y: [{ measure: { expr: 'sum(amount)' } }] },
    { id: 'line', kind: 'line', title: 'Bad line', summary: 'x', dataset: 'orders', x: { column: 'nope' }, y: [{ measure: { expr: 'sum(amount)' } }] },
    { id: 'pie', kind: 'donut', title: 'Bad donut', summary: 'x', dataset: 'orders', slice: { column: 'nope' }, value: { expr: 'sum(amount)' } },
  ],
}));

const run = async (): Promise<Map<string, PartResult>> => {
  assert.notEqual(parsed.definition, null, 'the test page is a data.json');
  const page = new PageRun({ definition: parsed.definition as NonNullable<typeof parsed.definition>, datasets: new Map([['orders', loaded]]), filters: {}, view: 'dashboard', timeZone: 'UTC', locale: 'en-US' }, new Budget({ budgetMs: 60_000 }));
  const out = new Map<string, PartResult>();
  for (const part of page.input.definition.parts ?? []) {
    const { datasets: _d, ...result } = await page.runPart(part);
    out.set(part.id, result);
  }
  return out;
};

describe('the failed-part sentence follows the part kind', () => {
  test('a number, a table, a bar, a line and a donut each say their own', async () => {
    const results = await run();
    const message = (id: string): string => results.get(id)?.message ?? '';
    for (const id of ['num', 'tbl', 'bar', 'line', 'pie']) assert.equal(results.get(id)?.state, 'error', `${id} fails`);
    assert.match(message('num'), /^This number can't be worked out: /);
    assert.match(message('tbl'), /^This table can't be drawn: /);
    assert.match(message('bar'), /^This chart can't be drawn: /);
    assert.match(message('line'), /^This chart can't be drawn: /);
    assert.match(message('pie'), /^This chart can't be drawn: /);
  });

  test('the sentence helper: the kind picks the words, the reason is lowered and ends in one full stop', () => {
    assert.equal(PART_ERROR('No column.'), "This number can't be worked out: no column.");
    assert.equal(PART_ERROR('No column', 'number'), "This number can't be worked out: no column.");
    assert.equal(PART_ERROR('No column', 'table'), "This table can't be drawn: no column.");
    assert.equal(PART_ERROR('No column', 'chart'), "This chart can't be drawn: no column.");
    assert.equal(PART_ERROR('No column', 'text'), "This part can't be worked out: no column.");
    assert.equal(PART_ERROR('No column', 'filter'), "This part can't be worked out: no column.");
    assert.equal(PART_ERROR('Design Chamber stopped', 'table'), "This table can't be drawn: Design Chamber stopped.");
  });
});

describe('a missing compare carries its reason', () => {
  test('the engine reason rides on the compare when it has no value, and is absent when it worked', async () => {
    const results = await run();
    const missing = (results.get('cmp-na')?.data as NumberResult).compare;
    assert.deepEqual(missing, { value: null, label: 'prior week', goodWhen: 'up', reason: "Can't divide by zero." });
    const worked = (results.get('cmp-ok')?.data as NumberResult).compare;
    assert.equal(worked?.value, 6);
    assert.equal('reason' in (worked ?? {}), false);
  });
});
