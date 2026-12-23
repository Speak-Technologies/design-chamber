// A data page's Checks badge follows its rows: whatever brings them (the agent, a web address, a file, the user's
// typing), the next GET /designs/:slug/checks describes the page as it is now, not as it was when first asked.
// Real data and checks routes, real ingest and refresh, the real change hub. No model and no internet.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect as netConnect, type AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';

import type { ChecksResponse, DataPageResponse, RefreshResponse } from '../../../src/shared/api.ts';
import { canonicalSource } from '../../../src/shared/data/approval.ts';
import type { LiveSource, SourceKind } from '../../../src/shared/data/types.ts';
import { registerChecksRoutes } from '../../../src/service/routes/checks.ts';
import { serveData, SLUG, type DataRig } from './data-fixtures.ts';

type AgentSource = Extract<LiveSource, { kind: 'agent' }>;
const KINDS: SourceKind[] = ['file', 'saved', 'calc', 'web', 'agent'];
const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'revenue', type: 'number' },
];
const definition = (source: unknown) => ({
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: COLUMNS, source }],
  parts: [{ id: 'rows', kind: 'table', title: 'Rows', dataset: 'orders', columns: [{ column: 'region' }, { column: 'revenue' }] }],
});
const more: NonNullable<Parameters<typeof serveData>[1]>['more'] = (router, ctx) => registerChecksRoutes(router, ctx);

const checks = async (rig: DataRig): Promise<ChecksResponse> => {
  const answer = await rig.call('GET', `/designs/${SLUG}/checks`);
  assert.equal(answer.status, 200, answer.text);
  return answer.json as ChecksResponse;
};
/** The findings that say a part has no rows. */
const empty = async (rig: DataRig): Promise<string[]> => (await checks(rig)).static.findings.map((finding) => finding.message).filter((message) => /has no rows yet|draws nothing/.test(message));

const until = async (what: string, check: () => Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`never happened: ${what}`);
};
const loaded = (rig: DataRig): Promise<void> => until('the rows', async () => ((await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse).datasets[0]?.rows === 2);
const approve = async (rig: DataRig): Promise<void> => {
  const list = (await rig.call('GET', `/data/${SLUG}/approvals`)).json as { approvals: { dataset: string; hash: string; project: string | null }[] };
  const decisions = list.approvals.map((one) => ({ dataset: one.dataset, hash: one.hash, decision: 'approve' }));
  const answer = await rig.call('POST', `/data/${SLUG}/approvals`, { decisions, refreshNow: false, agent: null, project: list.approvals[0]?.project ?? null });
  assert.equal(answer.status, 200, answer.text);
};

test('rows the agent leaves in incoming/ clear the findings, and a picture drawn before them is out of date', async (t) => {
  const source: AgentSource = { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select region, revenue from orders' };
  let look: (slug: string) => void = () => assert.fail('the routes never asked to hear of incoming rows');
  const rig = await serveData(t, { definition: definition(source), files: {}, kinds: KINDS, more, drops: { ready: async () => undefined, onIncoming: (heard) => ((look = heard), () => undefined) } });
  await approve(rig);
  assert.notDeepEqual(await empty(rig), []);
  // A picture checked while the page was empty.
  await mkdir(path.join(rig.dir, '.chamber'), { recursive: true });
  const report = { version: 1, slug: SLUG, kind: 'data', createdAt: new Date().toISOString(), tool: 'cli', static: { findings: [] }, render: { state: 'done', browser: null, keys: { design: '0'.repeat(64), entries: {} }, artboards: [], skipped: 0, findings: [] } };
  await writeFile(path.join(rig.dir, '.chamber', 'check.json'), JSON.stringify(report));
  assert.equal((await checks(rig)).render.state, 'fresh');
  await new Promise((resolve) => setTimeout(resolve, 5));

  await mkdir(path.join(rig.dir, 'incoming'), { recursive: true });
  const rows = { schema: 'design-chamber/rows@1', dataset: 'orders', queryHash: canonicalSource(source).hash, columns: [{ name: 'region' }, { name: 'revenue' }], rows: [['EU', 1], ['US', 2]] };
  await writeFile(path.join(rig.dir, 'incoming', 'orders.json'), JSON.stringify(rows));
  look(SLUG);
  await loaded(rig);
  assert.deepEqual(await empty(rig), []);
  assert.equal((await checks(rig)).render.state, 'stale');
});

test('rows fetched from a web address clear the findings', async (t) => {
  const server = createServer((_request, response) => void response.writeHead(200, { 'content-type': 'text/csv' }).end('region,revenue\nEU,100\nUS,250\n'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => (server.closeAllConnections(), void server.close(() => resolve()))));
  const { port } = server.address() as AddressInfo;
  const net = {
    lookup: async () => [{ address: '93.184.216.34', family: 4 as const }],
    connect: (address: string) => {
      const socket = netConnect({ host: '127.0.0.1', port });
      Object.defineProperty(socket, 'remoteAddress', { get: () => address });
      return socket;
    },
  };
  const rig = await serveData(t, { definition: definition({ kind: 'web', url: 'http://reports.example.com/orders.csv', format: 'csv' }), files: {}, kinds: KINDS, net, more });
  await approve(rig);
  assert.notDeepEqual(await empty(rig), []);
  const started = await rig.call('POST', `/data/${SLUG}/refresh`, { datasets: 'all', reason: 'click', agent: null });
  assert.equal((started.json as RefreshResponse).runs.length, 1, started.text);
  await loaded(rig);
  assert.deepEqual(await empty(rig), []);
});

test('a file put in place of one with no rows clears the findings', async (t) => {
  const rig = await serveData(t, { definition: definition({ kind: 'file', path: 'sources/orders.csv' }), files: { 'sources/orders.csv': 'region,revenue\n' }, more });
  assert.notDeepEqual(await empty(rig), []);
  const uploadId = await rig.upload(Buffer.from('region,revenue\nEU,100\nUS,250\n'));
  const answer = await rig.call('POST', `/data/${SLUG}/sources/orders/replace`, { uploadId });
  assert.equal(answer.status, 200, answer.text);
  assert.deepEqual(await empty(rig), []);
});

test('rows the user types clear the findings', async (t) => {
  const rig = await serveData(t, { definition: definition({ kind: 'saved' }), files: {}, more });
  assert.notDeepEqual(await empty(rig), []);
  const answer = await rig.call('PATCH', `/data/${SLUG}/saved/orders`, { baseSha: '', ops: [{ op: 'add', values: { region: 'EU', revenue: 100 } }] });
  assert.equal(answer.status, 200, answer.text);
  assert.deepEqual(await empty(rig), []);
});
