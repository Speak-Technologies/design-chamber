// A dataset's rows carry the file's own text (browser pass round 3 of PR 4, P5): beside `rows`, cell for cell, `text`
// holds each cell as a CSV wrote it ("10.00", "20/12/2026"), cleaned and cut at 200 characters, for the file's first
// `DATA_PREVIEW_ROWS` rows and null past them, so the page's first rows show the file as written. A JSON file has no
// text of its own and a trace's rows (Show rows) never carry it. The guest fake answers exactly as the service.
//
// Mutations that must turn it red: leave `fileText` off the table; index the text by page position, not store row;
// give a JSON file text; send the text on a trace's rows too.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DataRowsResponse } from '../../../src/shared/api.ts';
import { DATA_PREVIEW_ROWS } from '../../../src/shared/limits.ts';
import { createFakeService } from '../../../src/guest/fake-services.ts';
import { fakeDataPage } from '../../../src/guest/fakes/data.ts';
import { createServiceClient } from '../../../src/guest/service-client.ts';
import { serveData, SLUG } from './data-fixtures.ts';

const LONG = `${'n'.repeat(120)}​${'m'.repeat(130)}`;
/** 25 rows: day-first dates, amounts with two decimals, row 3's note long and with an invisible mark. */
const CSV = (() => {
  const lines = ['day,amount,note'];
  for (let i = 0; i < 25; i += 1) lines.push(`${String(i + 1).padStart(2, '0')}/12/2026,${(10 + i).toFixed(2)},${i === 2 ? LONG : `row ${i + 1}`}`);
  return `${lines.join('\n')}\n`;
})();
const JSON_ROWS = JSON.stringify([{ amount: 10.0, note: 'one' }, { amount: 7.5, note: 'two' }]);

const DEFINITION = {
  schema: 'design-chamber/data@1',
  datasets: [
    { id: 'orders', title: 'Orders', columns: [{ name: 'day', type: 'date' }, { name: 'amount', type: 'number' }, { name: 'note', type: 'text' }], source: { kind: 'file', path: 'sources/orders.csv' } },
    { id: 'list', title: 'List', columns: [{ name: 'amount', type: 'number' }, { name: 'note', type: 'text' }], source: { kind: 'file', path: 'sources/list.json' } },
  ],
  parts: [{ id: 'total', kind: 'number', title: 'Total', value: { expr: 'sum(orders.amount)' } }],
};
const FILES = { 'sources/orders.csv': CSV, 'sources/list.json': JSON_ROWS };

const ASKS: [string, object][] = [
  ['first rows', { dataset: 'orders', filters: {}, offset: 0, limit: 8 }],
  ['across the end of the text', { dataset: 'orders', filters: {}, offset: DATA_PREVIEW_ROWS - 2, limit: 4 }],
  ['a JSON file', { dataset: 'list', filters: {}, offset: 0, limit: 8 }],
  ['a trace', { ref: { part: 'total', slot: 'value', key: {} }, filters: {}, offset: 0, limit: 8 }],
];

const walk = async (rows: (body: object) => Promise<DataRowsResponse>): Promise<Record<string, DataRowsResponse>> => {
  const out: Record<string, DataRowsResponse> = {};
  for (const [label, body] of ASKS) out[label] = await rows(body);
  return out;
};

test('a CSV dataset\'s rows carry each cell as the file wrote it, for its first rows; JSON and traces never; the fake agrees', async (t) => {
  const rig = await serveData(t, { definition: DEFINITION, files: FILES });
  const service = await walk(async (body) => {
    const answer = await rig.call('POST', `/data/${SLUG}/rows`, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    return answer.json as DataRowsResponse;
  });

  const first = service['first rows'];
  assert.ok(first !== undefined);
  assert.deepEqual(first.text?.[0], ['01/12/2026', '10.00', 'row 1']);
  assert.deepEqual(first.text?.[1], ['02/12/2026', '11.00', 'row 2']);
  assert.equal(first.rows[0]?.[1], 10, 'the value beside it is still the number');
  assert.equal(first.text?.length, first.rows.length);
  // Cleaned (the invisible mark gone) and cut at 200 characters.
  const long = first.text?.[2]?.[2] ?? '';
  assert.equal(long.length, 200);
  assert.ok(long.endsWith('...') && !long.includes('​'), long);

  const across = service['across the end of the text'];
  assert.deepEqual(across?.text, [
    [`${DATA_PREVIEW_ROWS - 1}/12/2026`, `${(10 + DATA_PREVIEW_ROWS - 2).toFixed(2)}`, `row ${DATA_PREVIEW_ROWS - 1}`],
    [`${DATA_PREVIEW_ROWS}/12/2026`, `${(10 + DATA_PREVIEW_ROWS - 1).toFixed(2)}`, `row ${DATA_PREVIEW_ROWS}`],
    [null, null, null],
    [null, null, null],
  ]);
  assert.equal(across?.rows.length, 4);
  assert.equal('text' in (service['a JSON file'] ?? {}), false, 'a JSON file has no text of its own');
  assert.equal(service['a JSON file']?.rows.length, 2);
  assert.equal('text' in (service['a trace'] ?? {}), false, 'Show rows answers values only');
  assert.equal(service['a trace']?.total, 25);

  const fake = createFakeService();
  fake.data.pages.set(SLUG, fakeDataPage('Sales', JSON.stringify(DEFINITION), FILES));
  const client = createServiceClient({ serviceRequest: (request) => fake.handle(request) });
  const inFake = await walk((body) => client.call('POST /data/:slug/rows', { params: { slug: SLUG }, body: body as never }));
  assert.deepEqual(JSON.parse(JSON.stringify(inFake)), service);
});
