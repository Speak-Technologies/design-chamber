// The live half of the data fake (src/guest/fakes/data-live.ts, phase-5-data-plan.md §4): every status and state can be
// shown, routes 11 to 18 answer over them, and a web address goes preview, approve, add. A page nobody seeded still
// answers as the service does today. Mutation that must turn it red: skip the hash check in the approvals handler.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { fakeDataPage } from '../../src/guest/fakes/data.ts';
import { FAKE_LIVE_SENTENCES, LIVE_APPROVAL_STATES, LIVE_RUN_STATES, LIVE_STATUSES, liveApproval, liveDataset, liveRun } from '../../src/guest/fakes/data-live.ts';
import type { HeldRowsBody } from '../../src/shared/api.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';

const params = { slug: 'sales' };
const failsWith = (code: string, message?: string) => (error: unknown) => error instanceof ServiceError && error.code === code && (message === undefined || error.message === message);
const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  service.data.pages.set('sales', fakeDataPage('Sales'));
  const page = () => client.call('GET /data/:slug', { params });
  const statusOf = async (id: string) => (await page()).datasets.find((one) => one.id === id)?.status;
  return { client, live: service.data.live, page, statusOf };
};

test('every dataset status, run state and approval state can be shown on a page', async () => {
  const { client, live, page } = rig();
  assert.deepEqual([LIVE_STATUSES.length, LIVE_RUN_STATES.length, LIVE_APPROVAL_STATES.length], [11, 9, 4]);
  live.seed('sales', {
    datasets: LIVE_STATUSES.map((status) => liveDataset(status, { id: status })),
    runs: LIVE_RUN_STATES.map((state) => liveRun(state)),
    approvals: LIVE_APPROVAL_STATES.map((state) => liveApproval(state, { dataset: state })),
    notice: 'first-live-source',
  });
  const answer = await page();
  assert.deepEqual(answer.datasets.map((one) => one.status), LIVE_STATUSES);
  assert.deepEqual(answer.runs.map((one) => one.datasets[0]?.state), LIVE_RUN_STATES);
  assert.equal(answer.notice, 'first-live-source');
  assert.deepEqual((await client.call('GET /data/:slug/approvals', { params })).approvals.map((one) => one.state), LIVE_APPROVAL_STATES);
});

test('approve: a changed hash is a 409 that changes nothing; Refresh now starts a run that settles', async () => {
  const { client, live, page, statusOf } = rig();
  const approval = liveApproval('pending');
  live.seed('sales', { datasets: [liveDataset('not-approved')], approvals: [approval] });
  const decide = (hash: string, decision: 'approve' | 'decline', refreshNow = false) => client.call('POST /data/:slug/approvals', { params, body: { decisions: [{ dataset: 'orders', hash, decision }], refreshNow, agent: null, project: approval.project } });
  await assert.rejects(client.call('POST /data/:slug/approvals', { params, body: { decisions: [{ dataset: 'orders', hash: approval.hash, decision: 'approve' }], refreshNow: false, agent: null, project: '/home/you/other' } }), failsWith('conflict', FAKE_LIVE_SENTENCES.projectMoved));
  await assert.rejects(decide('0'.repeat(64), 'approve'), failsWith('conflict', FAKE_LIVE_SENTENCES.hashChanged));
  assert.equal(await statusOf('orders'), 'not-approved');
  await decide(approval.hash, 'approve', true);
  assert.equal(await statusOf('orders'), 'refreshing');
  const run = (await page()).runs[0];
  assert.ok(run);
  assert.match(run.id, /^r_[A-Za-z0-9]{16}$/);
  live.settle('sales', run.id, 'orders', 'waiting-user');
  live.settle('sales', run.id, 'orders', 'done');
  assert.equal(await statusOf('orders'), 'fresh');
  await decide(approval.hash, 'decline');
  assert.equal(await statusOf('orders'), 'declined');
  await client.call('DELETE /data/:slug/approvals/:dataset', { params: { ...params, dataset: 'orders' } });
  assert.equal(await statusOf('orders'), 'not-approved');
});

test('refresh: skips say why, a second click joins, Stop puts the status back and late rows change nothing', async () => {
  const { client, live, statusOf } = rig();
  live.seed('sales', { datasets: [liveDataset('stale'), liveDataset('declined', { id: 'costs' }), liveDataset('stale', { id: 'rates', kind: 'web' })] });
  const refresh = (reason: 'click' | 'open') => client.call('POST /data/:slug/refresh', { params, body: { datasets: 'all', reason, agent: null } });
  assert.deepEqual((await refresh('open')).runs, [], 'nothing runs on open until the user turns it on');
  const first = await refresh('click');
  assert.deepEqual(first.runs.map((one) => one.kind).sort(), ['agent', 'web']);
  assert.deepEqual(first.skipped.map((one) => [one.dataset, one.reason]), [['costs', 'declined']]);
  const second = await refresh('click');
  assert.equal(second.runs.length, 2);
  assert.deepEqual(second.skipped.map((one) => one.reason), ['running', 'declined', 'running']);
  const runId = first.runs.find((one) => one.kind === 'agent')?.id ?? '';
  await client.call('DELETE /data/:slug/refresh/:runId', { params: { ...params, runId } });
  live.settle('sales', runId, 'orders', 'done');
  assert.equal(await statusOf('orders'), 'stale');
  await assert.rejects(client.call('POST /data/:slug/refresh/:runId/wait', { params: { ...params, runId: 'r_zzzzzzzzzzzzzzzz' } }), failsWith('not-found'));
});

test('refresh: a second source is refused while the refresh chat is busy, with the chat to open', async () => {
  const { client, live, statusOf } = rig();
  live.seed('sales', { datasets: [liveDataset('stale'), liveDataset('stale', { id: 'costs' })] });
  const refresh = (id: string) => client.call('POST /data/:slug/refresh', { params, body: { datasets: [id], reason: 'click', agent: null } });
  await refresh('orders');
  const [run] = (await refresh('costs')).runs;
  assert.deepEqual([run?.datasets, run?.sessionId], [[{ id: 'costs', state: 'failed', message: FAKE_LIVE_SENTENCES.busy }], 'ses_refresh']);
  assert.deepEqual([await statusOf('orders'), await statusOf('costs')], ['refreshing', 'failed']);
});

test('held rows: used or discarded by the hash the user saw; using them approves the query only when it is the page\'s own', async () => {
  const { client, live, page } = rig();
  const own = liveApproval('pending');
  const held = { text: 'select 1', hash: 'a'.repeat(64), count: 3, at: '2026-12-22T10:00:00.000Z' };
  const decide = (hash: string, decision: 'approve' | 'discard', over: Partial<HeldRowsBody> = {}) => client.call('POST /data/:slug/held/:dataset', { params: { ...params, dataset: 'orders' }, body: { hash, at: held.at, pageHash: own.hash, approves: hash === own.hash, decision, project: own.project, ...over } });
  live.seed('sales', { datasets: [liveDataset('held')], approvals: [{ ...own, held }] });
  await assert.rejects(decide('b'.repeat(64), 'approve'), failsWith('conflict'));
  await assert.rejects(decide(held.hash, 'discard', { at: '2026-12-22T10:00:01.000Z' }), failsWith('conflict', FAKE_LIVE_SENTENCES.heldNewer));
  await assert.rejects(decide(held.hash, 'approve', { pageHash: held.hash }), failsWith('conflict', FAKE_LIVE_SENTENCES.hashChanged));
  await assert.rejects(decide(held.hash, 'approve', { approves: true }), failsWith('conflict', FAKE_LIVE_SENTENCES.heldApprovalChanged));
  assert.deepEqual((await decide(held.hash, 'approve')).datasets.map((one) => [one.status, one.rows]), [['not-approved', 3]]);
  live.seed('sales', { datasets: [liveDataset('held')], approvals: [{ ...own, held: { ...held, hash: own.hash } }] });
  assert.equal((await decide(own.hash, 'approve')).datasets[0]?.status, 'fresh');
  await assert.rejects(decide(own.hash, 'discard'), failsWith('not-found', FAKE_LIVE_SENTENCES.heldGone));
  assert.equal((await page()).datasets[0]?.approval, 'approved');
});

test('a web address: previewed and staged under its hash, added with the same hash, approved and loaded', async () => {
  const { client, live, page } = rig();
  const web = { url: 'https://reports.example.com/orders.csv', format: 'csv' as const, hash: 'c'.repeat(64) };
  const preview = () => client.call('POST /data/:slug/sources/preview', { params, body: { web } });
  await assert.rejects(preview(), failsWith('bad-request', 'This request has no "web".'), 'as the service answers today');
  live.seed('sales');
  assert.equal((await preview()).refused, "Couldn't reach reports.example.com.");
  live.answers.set(web.url, 'region,revenue\nEU,100\nUS,200\n');
  const { uploadId, columns, refused } = await preview();
  assert.equal(refused, null);
  assert.deepEqual((await page()).datasets, [], 'a preview leaves nothing in the page');
  const add = (hash: string) => client.call('POST /data/:slug/sources', { params, body: { uploadId: uploadId ?? '', name: 'Orders', read: {}, columns: columns.map(({ name, type }) => ({ name, type })), baseSha: '', web: { ...web, hash } } });
  await assert.rejects(add('d'.repeat(64)), failsWith('conflict', FAKE_LIVE_SENTENCES.previewAgain));
  const added = await add(web.hash);
  assert.deepEqual(added.definition.datasets[0]?.source, { kind: 'web', url: web.url, format: 'csv' });
  assert.deepEqual(added.datasets.map((one) => [one.status, one.approval, one.rows]), [['fresh', 'approved', 2]]);
});
