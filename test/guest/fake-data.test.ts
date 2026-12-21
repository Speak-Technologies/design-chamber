// The guest fake answers the built data routes as the real service does (data technical §4 rows 1 to 10 and 19), over
// pages in memory with the shared engine: the page with its datasets, a query worked out by `PageRun`, a trace, rows,
// a picture, preview, add with the compare-and-swap, a workbook refused by its content, remove and undo, settings,
// and the stubs that are still stubs (routes 20 to 22 are held to the service in fake-data-parity.test.ts). The fake's sentences equal the service's.
// Mutation that must turn it red: skip the `baseSha` check in the fake's add.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { FAKE_DATA_SENTENCES, fakeDataPage } from '../../src/guest/fakes/data.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import { SNIFF_WORKBOOK } from '../../src/shared/data/sniff.ts';
import { NOT_A_DATA_PAGE_MESSAGE } from '../../src/service/routes/data.ts';
import { DATA_JSON_BROKEN, DATASET_GONE, DATASETS_FULL, PAGE_CHANGED, PAGE_CHANGED_ADD, SHEETS_LATER, UNDO_GONE } from '../../src/service/data/sources.ts';
import { PAGE_GONE } from '../../src/service/data/page.ts';
import { DATA_NEWER_WRITE } from '../../src/service/data/live.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const CSV = 'region,revenue\nEU,100\nEU,150\nUS,200\n';
const DEFINITION = `${JSON.stringify({
  schema: 'design-chamber/data@1',
  agentNote: 'keep me',
  datasets: [{ id: 'orders', title: 'Orders', columns: [{ name: 'region', type: 'text' }, { name: 'revenue', type: 'number' }], source: { kind: 'file', path: 'sources/orders.csv' } }],
  formulas: [{ id: 'total', label: 'Total', explain: 'All revenue', expr: 'sum(orders.revenue)' }],
  parts: [
    { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'total' } },
    { id: 'by-region', kind: 'bar', title: 'By region', dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue by region' },
  ],
})}\n`;

const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  service.data.pages.set('sales', fakeDataPage('Sales', DEFINITION, { 'sources/orders.csv': CSV }));
  const upload = async (bytes: Uint8Array): Promise<string> => {
    const data = Buffer.from(bytes).toString('base64');
    const { uploadId } = await client.call('POST /uploads', { body: { total: data.length, encoding: 'base64', purpose: 'data-file' } });
    await client.call('PUT /uploads/:id/:index', { params: { id: uploadId, index: '0' }, body: { data } });
    return uploadId;
  };
  return { service, client, upload };
};

const failsWith = (code: string, message?: string) => (error: unknown) => error instanceof ServiceError && error.code === code && (message === undefined || error.message === message);

test('the fake data page: its sentences are the service\'s', () => {
  assert.deepEqual(
    { ...FAKE_DATA_SENTENCES, uploadGone: undefined },
    { notDataPage: NOT_A_DATA_PAGE_MESSAGE, gone: PAGE_GONE, pageChangedAdd: PAGE_CHANGED_ADD, pageChanged: PAGE_CHANGED, broken: DATA_JSON_BROKEN, undoGone: UNDO_GONE, datasetGone: DATASET_GONE, sheetsLater: SHEETS_LATER, datasetsFull: DATASETS_FULL, uploadGone: undefined, newer: DATA_NEWER_WRITE },
  );
});

test('the fake data page: read, query, trace, rows and a picture through the shared engine', async () => {
  const { client } = rig();
  const page = await client.call('GET /data/:slug', { params: { slug: 'sales' } });
  assert.equal(page.definitionSha, sha(DEFINITION));
  assert.equal(page.datasets[0]?.rows, 3);
  assert.deepEqual(page.datasets[0]?.usedBy, ['by-region']);
  const { results } = await client.call('POST /data/:slug/query', { params: { slug: 'sales' }, body: { filters: {}, view: 'dashboard' } });
  assert.deepEqual(results.map((one) => [one.part, one.state]), [['revenue', 'ok'], ['by-region', 'ok']]);
  const trace = await client.call('POST /data/:slug/trace', { params: { slug: 'sales' }, body: { ref: { part: 'revenue', slot: 'value', key: {} }, filters: {} } });
  assert.equal(trace.raw, 450);
  assert.equal(trace.source.text, 'orders.csv');
  const rows = await client.call('POST /data/:slug/rows', { params: { slug: 'sales' }, body: { dataset: 'orders', filters: {}, offset: 1, limit: 5 } });
  assert.deepEqual({ total: rows.total, n: rows.rows.length }, { total: 3, n: 2 });
  const picture = await client.call('GET /data/:slug/parts/:part/picture', { params: { slug: 'sales', part: 'by-region' }, query: { scheme: 'light', width: '400', height: '300' } });
  assert.match(picture.svg, /^<svg /);
  // Room inside the picture, which keeps the size asked for.
  assert.match(picture.svg, /width="400" height="300" viewBox="-12 -12 400 300"/);
  await assert.rejects(client.call('GET /data/:slug', { params: { slug: 'nowhere' } }), failsWith('not-found'));
});

test('the fake data page: add with the compare-and-swap, a workbook refused, remove, undo, settings and their events', async () => {
  const { service, client, upload } = rig();
  const start = await client.call('GET /changes', { query: { since: '0', epoch: '' } });
  const preview = await client.call('POST /data/:slug/sources/preview', { params: { slug: 'sales' }, body: { uploadId: await upload(Buffer.from('city;people\nParis;2\n')) } });
  assert.equal(preview.delimiter, ';');
  const id = await upload(Buffer.from('city,people\nParis,2\nLyon,1\n'));
  await assert.rejects(client.call('POST /data/:slug/sources', { params: { slug: 'sales' }, body: { uploadId: id, name: 'Cities.csv', read: {}, columns: [], baseSha: 'f'.repeat(64) } }), failsWith('conflict', PAGE_CHANGED_ADD));
  const again = await upload(Buffer.from('city,people\nParis,2\nLyon,1\n'));
  const added = await client.call('POST /data/:slug/sources', { params: { slug: 'sales' }, body: { uploadId: again, name: 'Cities.txt', read: {}, columns: [], baseSha: sha(DEFINITION) } });
  assert.deepEqual(added.datasets.map((one) => [one.id, one.rows]), [['orders', 3], ['cities', 2]]);
  const stored = service.data.pages.get('sales');
  assert.ok(stored?.files.has('sources/Cities.csv'));
  assert.match(stored?.text ?? '', /"agentNote": "keep me"/);

  const zip = await upload(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
  await assert.rejects(client.call('POST /data/:slug/sources', { params: { slug: 'sales' }, body: { uploadId: zip, name: 'book.csv', read: {}, columns: [], baseSha: added.definitionSha } }), failsWith('invalid', SNIFF_WORKBOOK));

  const { undoId } = await client.call('POST /data/:slug/sources/:dataset/remove', { params: { slug: 'sales', dataset: 'cities' }, body: { baseSha: added.definitionSha } });
  assert.equal(stored?.files.has('sources/Cities.csv'), false);
  const back = await client.call('POST /data/:slug/sources/undo', { params: { slug: 'sales' }, body: { undoId } });
  assert.ok(back.datasets.some((one) => one.id === 'cities'));
  await assert.rejects(client.call('POST /data/:slug/sources/undo', { params: { slug: 'sales' }, body: { undoId } }), failsWith('not-found', UNDO_GONE));

  const set = await client.call('PATCH /data/:slug/settings', { params: { slug: 'sales' }, body: { cacheAge: '1h', refreshOnOpen: true } });
  assert.deepEqual(set.settings, { cacheAge: '1h', cacheAgeBySource: {}, refreshOnOpen: true });
  const { events } = await client.call('GET /changes', { query: { since: String(start.seq), epoch: start.epoch } });
  assert.ok(events.some((event) => event.kind === 'files' && event.files?.includes('data.json') && event.origin === 'user'));
  assert.ok(events.some((event) => event.kind === 'data' && event.dataChange === 'settings'));
});

test('the fake data page: routes not built yet still answer "Not built yet."', async () => {
  const { client } = rig();
  await assert.rejects(client.call('POST /data/:slug/duplicate', { params: { slug: 'sales' }, body: { title: 'Copy', keepApprovals: false } }), failsWith('internal', 'Not built yet.'));
  await assert.rejects(client.call('GET /data/:slug/approvals', { params: { slug: 'sales' } }), failsWith('internal', 'Not built yet.'));
});
