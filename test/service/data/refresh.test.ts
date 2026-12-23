// Refreshing web addresses (documentation/specs/phase-5-data-plan.md T12, §4.1), through the real routes and files.
// Nothing here reaches the internet: every name is answered by a fake lookup, and "public" addresses are one server on
// 127.0.0.1 behind the `connect` seam, which counts every connection the service tried to make.
//
// Mutations that must turn these red (each was run, see the T12 report): start a run from a timer in
// `registerDataRoutes`; read `refreshOnOpen` from data.json; skip the check under the lock in `refreshOne`; skip the
// sha256 in `readAcceptedBytes`; write live.json before the rows; leave the new rows when their record fails; no cap on fetches; no
// signal to the fetch; no 5 second gap. For a version on show: read the page's own data.json, sources or saved rows; skip
// the damaged copy check; leave out the note. For an answer: let JSON through for CSV; skip the column check, or judge it
// against the page read before the lock; keep `read` for another address, or not at all.

import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { connect as netConnect, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DataPageResponse, DataPreviewResponse, DataResultsResponse, DataRowsResponse, DatasetView, DataTraceResponse, ExportJobResponse, ExportResponse, RefreshResponse, RefreshRunView } from '../../../src/shared/api.ts';
import { canonicalSource } from '../../../src/shared/data/approval.ts';
import type { DataLive, SourceKind, WebSource } from '../../../src/shared/data/types.ts';
import { readZip } from '../render/zip-reader.ts';
import { createDataCheckAdapter } from '../../../src/service/data/check-adapter.ts';
import { CHANGED_OUTSIDE, ROWS_UNREADABLE } from '../../../src/service/data/accept-rows.ts';
import { DECISION_SENTENCE, OTHER_ROWS } from '../../../src/service/data/page.ts';
import type { FetchSourceDeps } from '../../../src/service/data/fetch-source.ts';
import { AGENT_SENTENCES, noRowsSentence, type AgentRefresh } from '../../../src/service/data/agent-refresh.ts';
import { approvalCounterPath } from '../../../src/service/data/approval-counter.ts';
import { createRefresh, LOCAL_BY_NAME, NO_VALUES, RUN_GONE, SKIP_SENTENCE } from '../../../src/service/data/refresh.ts';
import { PREVIEW_AGAIN } from '../../../src/service/data/sources.ts';
import { DATASET_REASON, FAKE_LIVE_SENTENCES, RUN_MESSAGE, SKIP_MESSAGE } from '../../../src/guest/fakes/data-live.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { registerExportRoutes } from '../../../src/service/routes/export.ts';
import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import { serveData, sha256, SLUG, snapshot, type DataRig } from './data-fixtures.ts';

/** No refresh through the agent in these tests (agent-refresh.test.ts has them). */
const NO_AGENT: AgentRefresh = { start: () => assert.fail('no agent here'), running: () => false, list: () => [], failures: () => new Map(), stop: () => false, wait: () => false, openRuns: () => new Map(), stopped: () => new Set(), settle: () => undefined, onSession: () => undefined, stopAll: async () => undefined };
const KINDS: SourceKind[] = ['file', 'saved', 'calc', 'web'];
const HOST = 'reports.example.com';
const PUBLIC = '93.184.216.34';
const HOUR = 60 * 60_000;
const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'revenue', type: 'number' },
];
const CSV = 'region,revenue\nEU,100\nUS,250\n';
const urlOf = (name: string): string => `https://${HOST}/${name}.csv`.replace('https:', 'http:');
const webSet = (id = 'rates', over: Record<string, unknown> = {}) => ({ id, title: 'Rates', columns: COLUMNS, source: { kind: 'web', url: urlOf(id), format: 'csv', ...over } });
const definition = (datasets: unknown[], more: Record<string, unknown> = {}) => ({
  schema: 'design-chamber/data@1',
  datasets,
  parts: [{ id: 'rows', kind: 'table', title: 'Rows', dataset: 'rates', columns: [{ column: 'region' }, { column: 'revenue' }] }],
  ...more,
});

type Web = { rig: DataRig; net: Partial<FetchSourceDeps>; seen: string[]; dialled: string[]; closed: () => number; clock: { now: number }; body: { text: string; status: number; hold: boolean }; release: () => void };

const webRig = async (t: TestContext, datasets: unknown[] = [webSet()], options: { more?: Record<string, unknown>; kinds?: SourceKind[]; exports?: boolean; linked?: boolean } = {}): Promise<Web> => {
  const seen: string[] = [];
  const dialled: string[] = [];
  const body = { text: CSV, status: 200, hold: false };
  const held: ServerResponse[] = [];
  const open = new Set<Socket>();
  let closed = 0;
  const answer = (response: ServerResponse): void => void response.writeHead(body.status, { 'content-type': 'text/csv' }).end(body.text);
  const server = createServer((request, response) => {
    seen.push(request.url ?? '');
    response.on('close', () => {
      if (!response.writableEnded) closed += 1;
    });
    if (body.hold) held.push(response);
    else answer(response);
  });
  server.on('connection', (socket) => {
    open.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => open.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    for (const socket of open) socket.destroy();
  }));
  const { port } = server.address() as AddressInfo;
  const clock = { now: Date.parse('2026-12-22T10:00:00.000Z') };
  const net: Partial<FetchSourceDeps> = {
    lookup: async (host) => (host === HOST ? [{ address: PUBLIC, family: 4 }] : host === 'inside.example.com' ? [{ address: '10.0.0.5', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]),
    connect: (address, asked) => {
      dialled.push(`${address}:${asked}`);
      const socket = netConnect({ host: '127.0.0.1', port });
      Object.defineProperty(socket, 'remoteAddress', { get: () => address });
      return socket;
    },
  };
  const rig = await serveData(t, {
    definition: definition(datasets, options.more),
    files: {},
    now: () => clock.now,
    kinds: options.kinds ?? KINDS,
    net,
    ...(options.linked === undefined ? {} : { linked: options.linked }),
    ...(options.exports !== true
      ? {}
      : {
          more: (router, ctx, root) => {
            ensureExportJobs(ctx, { downloadsDir: () => path.join(root, '.downloads') });
            registerExportJobRoutes(router, ctx);
            registerExportRoutes(router, ctx);
          },
        }),
  });
  return { rig, net, seen, dialled, closed: () => closed, clock, body, release: () => held.splice(0).forEach(answer) };
};

/** Folder modes stand in for a disk that refuses a write. */
const NEEDS_MODES = { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs folder permissions' : false };

const messageOf = (answer: { json: unknown }): string => (answer.json as { message: string }).message;
const liveFile = (rig: DataRig): string => path.join(rig.dir, '.chamber', 'data', 'live.json');
const rowsFile = (rig: DataRig, id = 'rates'): string => path.join(rig.dir, '.chamber', 'data', 'rows', `${id}.json`);
const liveOf = async (rig: DataRig): Promise<DataLive> => JSON.parse(await readFile(liveFile(rig), 'utf8')) as DataLive;
const until = async (what: string, check: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`never happened: ${what}`);
};
const page = async (rig: DataRig): Promise<DataPageResponse> => {
  const answer = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(answer.status, 200, answer.text);
  return answer.json as DataPageResponse;
};
const view = async (rig: DataRig, id = 'rates'): Promise<DatasetView> => {
  const found = (await page(rig)).datasets.find((one) => one.id === id);
  assert.ok(found, id);
  return found;
};
const approve = async (rig: DataRig, ids: string[] = ['rates'], refreshNow = false): Promise<void> => {
  const list = (await rig.call('GET', `/data/${SLUG}/approvals`)).json as { approvals: { dataset: string; hash: string }[] };
  const decisions = ids.map((dataset) => ({ dataset, hash: list.approvals.find((one) => one.dataset === dataset)?.hash, decision: 'approve' }));
  const answer = await rig.call('POST', `/data/${SLUG}/approvals`, { decisions, refreshNow, agent: null, project: null });
  assert.equal(answer.status, 200, answer.text);
};
const post = (rig: DataRig, more: Record<string, unknown> = {}) => rig.call('POST', `/data/${SLUG}/refresh`, { datasets: 'all', reason: 'click', agent: null, ...more });
const refresh = async (rig: DataRig, more: Record<string, unknown> = {}): Promise<RefreshResponse> => {
  const answer = await post(rig, more);
  assert.equal(answer.status, 200, answer.text);
  return answer.json as RefreshResponse;
};
const runs = async (rig: DataRig): Promise<RefreshRunView[]> => ((await rig.call('GET', `/data/${SLUG}/refresh`)).json as RefreshResponse).runs;
const ended = (run: RefreshRunView | undefined): boolean => run !== undefined && run.datasets.every((one) => ['done', 'failed', 'cancelled', 'held'].includes(one.state));
const finished = async (rig: DataRig): Promise<RefreshRunView> => {
  await until('the run ends', async () => ended((await runs(rig))[0]));
  // Safe: `ended` is false without one.
  return (await runs(rig))[0] as RefreshRunView;
};
const loaded = async (rig: DataRig, more: Record<string, unknown> = {}): Promise<RefreshRunView> => {
  await refresh(rig, more);
  const run = await finished(rig);
  assert.equal(run.datasets[0]?.state, 'done', JSON.stringify(run));
  return run;
};
const rowsOf = async (rig: DataRig, dataset = 'rates') => rig.call('POST', `/data/${SLUG}/rows`, { dataset, filters: {}, offset: 0, limit: 50 });
const cells = async (rig: DataRig): Promise<unknown[][]> => ((await rowsOf(rig)).json as DataRowsResponse).rows;
const write = (rig: DataRig, datasets: unknown[], more: Record<string, unknown> = {}) => rig.tmp.write(`${SLUG}/data.json`, definition(datasets, more));

// ---- what may start a fetch ----

test('no click, no request: an hour on a fake clock with the page approved, stale and set to refresh on open asks for nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = await webRig(t);
  await approve(w.rig);
  assert.equal((await w.rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true, cacheAge: '15m' })).status, 200);
  for (let minute = 0; minute < 60; minute += 1) {
    w.clock.now += 60_000;
    t.mock.timers.tick(60_000);
  }
  // Reading the page, its rows, its runs or its approvals fetches nothing either.
  await page(w.rig);
  await rowsOf(w.rig);
  await w.rig.call('POST', `/data/${SLUG}/query`, { filters: {} });
  assert.deepEqual(await runs(w.rig), []);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual([w.seen, w.dialled], [[], []]);
});

test('a source nobody approved, one declined, one changed since and one of another kind are never asked', async (t) => {
  const w = await webRig(t, [webSet(), webSet('no'), webSet('moved'), { id: 'kept', title: 'Kept', columns: COLUMNS, source: { kind: 'saved' } }, { id: 'query', title: 'Query', columns: COLUMNS, source: { kind: 'agent', tool: 'db', language: 'sql', query: 'select 1' } }]);
  await approve(w.rig, ['moved']);
  const { approvals } = (await w.rig.call('GET', `/data/${SLUG}/approvals`)).json as { approvals: { dataset: string; hash: string }[] };
  assert.equal((await w.rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: 'no', hash: approvals.find((one) => one.dataset === 'no')?.hash, decision: 'decline' }], refreshNow: true, agent: null, project: null })).status, 200);
  await write(w.rig, [webSet(), webSet('no'), webSet('moved', { url: urlOf('elsewhere') }), { id: 'kept', title: 'Kept', columns: COLUMNS, source: { kind: 'saved' } }, { id: 'query', title: 'Query', columns: COLUMNS, source: { kind: 'agent', tool: 'db', language: 'sql', query: 'select 1' } }]);
  const answer = await refresh(w.rig, { datasets: ['rates', 'no', 'moved', 'kept', 'query', 'gone'] });
  assert.deepEqual(answer.skipped.map((one) => [one.dataset, one.reason]), [['rates', 'not-approved'], ['no', 'declined'], ['moved', 'changed'], ['kept', 'not-live'], ['query', 'not-live'], ['gone', 'not-live']]);
  assert.deepEqual([(await view(w.rig)).status, (await view(w.rig, 'no')).status, (await view(w.rig, 'moved')).status], ['not-approved', 'declined', 'query-changed']);
  assert.deepEqual([answer.runs, w.dialled], [[], []]);
});

test('this build offers no web sources yet: an approved address is not asked, previewed or added', async (t) => {
  const w = await webRig(t, [webSet()], { kinds: ['file', 'saved', 'calc'] });
  await approve(w.rig, ['rates'], true);
  assert.equal((await refresh(w.rig)).skipped[0]?.reason, 'not-live');
  assert.equal((await w.rig.call('POST', `/data/${SLUG}/sources/preview`, { web: approvedWeb(urlOf('new')) })).status, 422);
  assert.deepEqual(w.dialled, []);
});

test('Approve with Refresh now loads the approved source and no other', async (t) => {
  const w = await webRig(t, [webSet(), webSet('other')]);
  await approve(w.rig, ['rates'], true);
  const run = await finished(w.rig);
  assert.deepEqual(run.datasets.map((one) => [one.id, one.state]), [['rates', 'done']]);
  assert.deepEqual(w.seen, ['/rates.csv']);
});

test('opening the page: only with the user\'s own setting, only stale approved addresses, only the approved values', async (t) => {
  const source = { url: `http://${HOST}/rates.csv?since={since}`, params: [{ name: 'since', type: 'date', default: '2026-10-01' }] };
  const w = await webRig(t, [webSet('rates', source), webSet('other')], { more: { refreshOnOpen: true, settings: { refreshOnOpen: true } } });
  await approve(w.rig);
  // data.json saying so counts for nothing.
  assert.deepEqual(await refresh(w.rig, { reason: 'open' }), { runs: [], skipped: [] });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(w.dialled, []);
  assert.equal((await w.rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true })).status, 200);
  assert.equal((await post(w.rig, { reason: 'open', params: { since: '2020-01-01' } })).status, 400);
  const first = await refresh(w.rig, { reason: 'open' });
  assert.deepEqual(first.skipped.map((one) => [one.dataset, one.reason]), [['other', 'not-approved']]);
  await finished(w.rig);
  assert.deepEqual(w.seen, ['/rates.csv?since=2026-10-01']);
  // Still within its hour: nothing. Past it: again.
  w.clock.now += HOUR - 1_000;
  assert.equal((await refresh(w.rig, { reason: 'open', datasets: ['rates'] })).skipped[0]?.reason, 'not-stale');
  assert.equal((await view(w.rig)).status, 'fresh');
  w.clock.now += 2_000;
  assert.equal((await view(w.rig)).status, 'stale');
  await refresh(w.rig, { reason: 'open', datasets: ['rates'] });
  await finished(w.rig);
  assert.equal(w.seen.length, 2);
  // A click may choose a value inside the rule, and never one outside it.
  w.clock.now += 6_000;
  await loaded(w.rig, { datasets: ['rates'], params: { since: '2026-11-01' } });
  assert.equal(w.seen[2], '/rates.csv?since=2026-11-01');
  assert.equal((await post(w.rig, { datasets: ['rates'], params: { since: 'x&y=1' } })).status, 422);
  assert.equal((await post(w.rig, { datasets: ['rates'], params: { other: '1' } })).status, 400);
  assert.equal(w.seen.length, 3);
});

// ---- loading ----

test('a click loads the rows, signs for them, and is not agent writing', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  assert.deepEqual([(await view(w.rig)).status, (await view(w.rig)).rows], ['never-loaded', null]);
  const versions = await ensureArtifactVersions(w.rig.ctx).list(SLUG);
  const from = w.rig.events.length;
  const run = await loaded(w.rig);
  assert.match(run.id, /^r_[A-Za-z0-9]{16}$/);
  assert.deepEqual([run.kind, run.sessionId, run.deadline], ['web', null, null]);
  const got = await view(w.rig);
  assert.deepEqual([got.status, got.rows, got.by, got.acceptedAt, got.approval, got.source.summary, got.source.full], ['fresh', 2, 'web', new Date(w.clock.now).toISOString(), 'approved', HOST, urlOf('rates')]);
  assert.deepEqual(await cells(w.rig), [['EU', 100], ['US', 250]]);
  const live = await liveOf(w.rig);
  assert.equal(live.rows.rates?.sha256, sha256(await readFile(rowsFile(w.rig))));
  assert.deepEqual([live.rows.rates?.by, live.rows.rates?.count, live.rows.rates?.run, live.rows.rates?.startedBy], ['web', 2, run.id, 'click']);
  assert.deepEqual(live.history.slice(0, 2).map((one) => [one.what, one.by]), [['refreshed', 'click'], ['approved', 'click']]);
  // Only `data` news: a `files` one is what makes a version, the working line and the unread mark.
  assert.ok(w.rig.events.slice(from).every((event) => event.kind === 'data'));
  assert.ok(w.rig.events.slice(from).some((event) => event.kind === 'data' && event.dataChange === 'rows'));
  assert.deepEqual(await ensureArtifactVersions(w.rig.ctx).list(SLUG), versions);
});

test('approvals, rows and settings work when the designs folder and the settings folder are reached through a link', async (t) => {
  const w = await webRig(t, [webSet()], { linked: true });
  assert.notEqual(path.dirname(w.rig.keyFile), await realpath(path.dirname(w.rig.keyFile)));
  await approve(w.rig);
  assert.equal((await stat(w.rig.keyFile)).size, 32);
  assert.equal((await w.rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true, cacheAge: '1h' })).status, 200);
  await loaded(w.rig);
  assert.deepEqual(await cells(w.rig), [['EU', 100], ['US', 250]]);
  const now = await page(w.rig);
  assert.deepEqual([now.settings.refreshOnOpen, now.settings.cacheAge, now.datasets[0]?.approval, now.datasets[0]?.status], [true, '1h', 'approved', 'fresh']);
  const live = await liveOf(w.rig);
  assert.equal((JSON.parse(await readFile(approvalCounterPath(w.rig.keyFile), 'utf8')) as { pages: Record<string, number> }).pages[SLUG], live.seq);
});

test('a second click joins the running refresh, none repeats within 5 seconds, and at most 4 are asked at once', async (t) => {
  const ids = ['rates', 'b', 'c', 'd', 'e', 'f'];
  const w = await webRig(t, ids.map((id) => webSet(id)));
  await approve(w.rig, ids);
  w.body.hold = true;
  const [one, two] = await Promise.all([refresh(w.rig), refresh(w.rig)]);
  const skipped = [...one.skipped, ...two.skipped];
  assert.deepEqual([skipped.length, new Set(skipped.map((each) => each.reason))], [6, new Set(['running'])]);
  assert.equal((await runs(w.rig)).length, 1);
  await until('four are asked', () => w.seen.length === 4);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(w.seen.length, 4);
  assert.equal((await view(w.rig)).status, 'refreshing');
  w.body.hold = false;
  w.release();
  assert.ok((await finished(w.rig)).datasets.every((each) => each.state === 'done'));
  assert.deepEqual([...w.seen].sort(), ids.map((id) => `/${id}.csv`).sort());
  w.clock.now += 4_000;
  assert.ok((await refresh(w.rig)).skipped.every((each) => each.reason === 'not-stale' && each.message !== SKIP_SENTENCE['not-stale']));
  assert.equal(w.seen.length, 6);
  w.clock.now += 2_000;
  await loaded(w.rig, { datasets: ['rates'] });
  assert.equal(w.seen.length, 7);
});

test('a refresh that fails keeps the old rows and their age, and says why', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  await loaded(w.rig);
  const before = [await readFile(rowsFile(w.rig), 'utf8'), (await view(w.rig)).acceptedAt];
  for (const [text, status, message] of [
    ['gone', 503, /503/],
    ['<!doctype html><title>Sign in</title>', 200, /CSV, TSV or JSON|web page/i],
  ] as const) {
    w.clock.now += 10_000;
    Object.assign(w.body, { text, status });
    await refresh(w.rig);
    const run = await finished(w.rig);
    assert.equal(run.datasets[0]?.state, 'failed');
    assert.match(run.datasets[0]?.message ?? '', message);
    const got = await view(w.rig);
    assert.deepEqual([got.status, got.reason, got.acceptedAt, got.rows], ['failed', run.datasets[0]?.message, before[1], 2]);
    assert.equal(await readFile(rowsFile(w.rig), 'utf8'), before[0]);
  }
  // The history names what happened and never where.
  assert.doesNotMatch(JSON.stringify((await liveOf(w.rig)).history), /example\.com/);
  w.clock.now += 10_000;
  Object.assign(w.body, { text: CSV, status: 200 });
  await loaded(w.rig);
  assert.equal((await view(w.rig)).status, 'fresh');
});

const JSON_ROWS = '[{"region":"EU","revenue":100},{"region":"US","revenue":250}]';

test('an error answered as if all were well keeps the good rows: another format, or a column the page lists is missing', async (t) => {
  for (const [format, good, answers] of [
    ['csv', CSV, [['{"error":"rate limited","retry":30}', /JSON instead of CSV or TSV/], ['[{"region":"EU","revenue":1}]', /JSON instead of CSV or TSV/], ['Rate limit exceeded, try later', /^The rows have no "region" column\.$/], ['a,b\n1,2\n', /^The rows have no "region" column\.$/], ['region\nEU\n', /^The rows have no "revenue" column\.$/]]],
    ['tsv', CSV.replaceAll(',', '\t'), [['{"error":"rate limited"}', /JSON instead of CSV or TSV/]]],
    ['json', JSON_ROWS, [['[{"error":"rate limited"}]', /^The rows have no "region" column\.$/], ['{"error":"rate limited","retry":30}', /./]]],
  ] as const) {
    const w = await webRig(t, [webSet('rates', { format })]);
    w.body.text = good;
    await approve(w.rig);
    await loaded(w.rig);
    const before = [await readFile(rowsFile(w.rig), 'utf8'), (await view(w.rig)).acceptedAt];
    for (const [text, message] of answers) {
      w.clock.now += 10_000;
      w.body.text = text;
      await refresh(w.rig);
      const run = await finished(w.rig);
      assert.equal(run.datasets[0]?.state, 'failed', `${format}: ${text}`);
      assert.match(run.datasets[0]?.message ?? '', message);
      const got = await view(w.rig);
      assert.deepEqual([got.status, got.reason, got.acceptedAt, got.rows], ['failed', run.datasets[0]?.message, before[1], 2], text);
      assert.equal(await readFile(rowsFile(w.rig), 'utf8'), before[0]);
      assert.deepEqual(await cells(w.rig), [['EU', 100], ['US', 250]]);
    }
  }
});

test('an address read without a header row: a sentence that fits its columns keeps the good rows', async (t) => {
  const w = await webRig(t, [webSet()]);
  w.body.text = '1,2\n3,4\n';
  const web = approvedWeb(urlOf('pairs'));
  const read = { header: false };
  const { uploadId, columns } = await preview(w.rig, { web, read });
  const added = await w.rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Pairs', read, columns: columns.map(({ name, type }) => ({ name, type })), baseSha: (await page(w.rig)).definitionSha, web });
  assert.equal(added.status, 200, added.text);
  const rows = async () => ((await rowsOf(w.rig, 'pairs')).json as DataRowsResponse).rows;
  const before = await readFile(rowsFile(w.rig, 'pairs'), 'utf8');
  assert.deepEqual(await rows(), [[1, 2], [3, 4]]);
  w.clock.now += 10_000;
  w.body.text = 'Rate limit exceeded, try later';
  await refresh(w.rig, { datasets: ['pairs'] });
  const run = await finished(w.rig);
  assert.deepEqual(run.datasets, [{ id: 'pairs', state: 'failed', message: NO_VALUES }]);
  assert.deepEqual([await rows(), await readFile(rowsFile(w.rig, 'pairs'), 'utf8')], [[[1, 2], [3, 4]], before]);
  // One readable value among blanks is an answer.
  w.clock.now += 10_000;
  w.body.text = 'n/a,\n,7\n';
  await loaded(w.rig, { datasets: ['pairs'] });
  assert.deepEqual(await rows(), [[null, null], [null, 7]]);
});

test('CSV and TSV stand in for each other, and extra columns, another letter case or no rows at all are good answers', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  for (const [text, rows] of [
    [CSV.replaceAll(',', '\t'), 2],
    ['id,REGION,Revenue,note\n1,EU,5,x\n', 1],
    ['region,revenue\n', 0],
  ] as const) {
    w.clock.now += 10_000;
    w.body.text = text;
    await loaded(w.rig);
    const got = await view(w.rig);
    assert.deepEqual([got.status, got.rows], ['fresh', rows], text);
  }
});

test('the columns an answer must have are the ones the page lists when its rows are kept', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  const service = createRefresh({
    agent: NO_AGENT,
    keyFile: w.rig.keyFile,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    kinds: KINDS,
    net: w.net,
    locate: async () => ({ slug: SLUG, dir: w.rig.dir }),
    // The page gains a column after the answer was read and before its rows are kept.
    locked: async (_slug, run) => {
      await write(w.rig, [{ ...webSet(), columns: [...COLUMNS, { name: 'cost', type: 'number' }] }]);
      return run();
    },
    dateOrder: async () => undefined,
    forget: () => undefined,
    emit: () => undefined,
    now: () => w.clock.now,
  });
  await service.start({ slug: SLUG, dir: w.rig.dir }, { datasets: 'all', reason: 'click' });
  await until('the run ends', () => ended(service.list(SLUG)[0]));
  assert.deepEqual(service.list(SLUG)[0]?.datasets, [{ id: 'rates', state: 'failed', message: 'The rows have no "cost" column.' }]);
  assert.deepEqual((await liveOf(w.rig)).rows, {});
});

test('taking the approval back, or changing the address, while it is fetched: the rows are not used', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  w.body.hold = true;
  await refresh(w.rig);
  await until('asked', () => w.seen.length === 1);
  assert.equal((await w.rig.call('DELETE', `/data/${SLUG}/approvals/rates`)).status, 200);
  w.release();
  assert.equal((await finished(w.rig)).datasets[0]?.state, 'failed');
  assert.equal((await liveOf(w.rig)).rows.rates, undefined);
  await assert.rejects(readFile(rowsFile(w.rig)));

  await approve(w.rig);
  w.clock.now += 6_000;
  await refresh(w.rig);
  await until('asked again', () => w.seen.length === 2);
  await write(w.rig, [webSet('rates', { url: urlOf('elsewhere') })]);
  w.release();
  assert.equal((await finished(w.rig)).datasets[0]?.state, 'failed');
  await assert.rejects(readFile(rowsFile(w.rig)));
  assert.equal(w.seen.length, 2);
});

test('an address approved as public that leads inside is refused before any connection', async (t) => {
  const w = await webRig(t, [webSet('rates', { url: 'http://inside.example.com/a.csv' }), webSet('mine', { url: 'http://mine.example.com/a.csv' })]);
  await approve(w.rig, ['rates', 'mine']);
  await refresh(w.rig);
  const run = await finished(w.rig);
  assert.deepEqual(run.datasets.map((one) => one.state), ['failed', 'failed']);
  assert.equal(run.datasets[1]?.message, LOCAL_BY_NAME);
  assert.deepEqual(w.dialled, []);
});

test('the fake says what the service says', () => {
  assert.deepEqual(SKIP_MESSAGE, SKIP_SENTENCE);
  assert.deepEqual([RUN_MESSAGE['waiting-user'], RUN_MESSAGE.long, RUN_MESSAGE.failed], [AGENT_SENTENCES.waiting, AGENT_SENTENCES.long, noRowsSentence('Orders')]);
  assert.equal(FAKE_LIVE_SENTENCES.busy, AGENT_SENTENCES.busy);
  assert.deepEqual([FAKE_LIVE_SENTENCES.runGone, FAKE_LIVE_SENTENCES.previewAgain], [RUN_GONE, PREVIEW_AGAIN]);
  assert.deepEqual([DATASET_REASON['changed-outside'], DATASET_REASON.unreadable, DATASET_REASON['not-approved'], DATASET_REASON['query-changed'], DATASET_REASON.declined], [CHANGED_OUTSIDE, ROWS_UNREADABLE, DECISION_SENTENCE['not-approved'], DECISION_SENTENCE.changed, DECISION_SENTENCE.declined]);
});

test('rows of one address never look approved under another: a new address approved without a refresh reads as out of date', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  await loaded(w.rig);
  assert.equal((await view(w.rig)).status, 'fresh');
  await write(w.rig, [webSet('rates', { url: urlOf('elsewhere') })]);
  await approve(w.rig);
  const { status, reason } = await view(w.rig);
  assert.deepEqual([status, reason, w.seen.length], ['stale', OTHER_ROWS, 1]);
  await loaded(w.rig);
  assert.equal((await view(w.rig)).status, 'fresh');
});

test('rows loaded with other values say so in every window, in the exports, and until they are loaded as usual', async (t) => {
  const params = [
    { name: 'since', type: 'date', default: '2026-10-01' },
    { name: 'region', type: 'choice', choices: ['EU', 'US'], default: 'EU' },
  ];
  const parts = [{ id: 'list', kind: 'table', title: 'Rates', dataset: 'rates', columns: [{ column: 'region' }] }];
  const filters = [{ id: 'where', label: 'Region', kind: 'select', target: [{ dataset: 'rates', column: 'region' }], rule: { values: ['EU', 'US'] }, default: 'EU', asksSource: { dataset: 'rates', param: 'region' } }];
  const w = await webRig(t, [webSet('rates', { url: `http://${HOST}/rates.csv?since={since}&region={region}`, params }), webSet('other')], { exports: true, more: { parts, filters } });
  await approve(w.rig);
  assert.equal((await view(w.rig)).loadedWith, null);
  await loaded(w.rig, { datasets: ['rates'], params: { region: 'US' } });
  const usual = { name: 'since', value: '2026-10-01', changed: false };
  assert.deepEqual((await view(w.rig)).loadedWith, [usual, { name: 'region', value: 'US', changed: true }]);
  assert.equal((await view(w.rig, 'other')).loadedWith, null);
  assert.deepEqual((await liveOf(w.rig)).rows.rates?.params, { since: '2026-10-01', region: 'US' });

  const out = path.join(w.rig.tmp.root, '.downloads');
  const notes = async (kind: string, options?: Record<string, unknown>): Promise<string[]> => {
    const { job } = (await w.rig.call('POST', '/export-jobs', { kind, slug: SLUG, ...(options === undefined ? {} : { options }) })).json as ExportJobResponse;
    const now = async () => ((await w.rig.call('GET', `/export-jobs/${job.id}`)).json as ExportJobResponse).job;
    await until(`${kind} is written`, async () => (await now()).state === 'done');
    return (await now()).result?.notes ?? [];
  };
  const said = 'Rates was loaded with Region: US, not with its usual values.';
  assert.ok((await notes('data-csv', { dataset: 'rates' })).includes(said));
  assert.ok((await notes('data-html')).includes(said));
  const file = (await readdir(out)).find((name) => name.endsWith('.html'));
  const html = await readFile(path.join(out, file ?? ''), 'utf8');
  assert.match(html, />Region: US</);
  assert.doesNotMatch(html, />Region: EU</);

  // The usual values said by the page now decide what is unusual.
  await write(w.rig, [webSet('rates', { params: [{ ...params[1], default: 'US' }] })]);
  assert.deepEqual((await view(w.rig)).loadedWith, [{ name: 'region', value: 'US', changed: false }, { ...usual, changed: true }]);
  await write(w.rig, [webSet('rates', { url: `http://${HOST}/rates.csv?since={since}&region={region}`, params })]);
  w.clock.now += 6_000;
  await loaded(w.rig, { datasets: ['rates'] });
  assert.deepEqual((await view(w.rig)).loadedWith?.map((one) => one.changed), [false, false]);
  assert.equal((await notes('data-csv', { dataset: 'rates' })).some((note) => note.includes('was loaded with')), false);

  await writeFile(rowsFile(w.rig), '{}');
  assert.equal((await view(w.rig)).loadedWith, null, 'rows that are not drawn were loaded with nothing');
});

test('opening the page loads an address approved without a refresh, however young the old rows are', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  await loaded(w.rig);
  assert.equal((await w.rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen: true, cacheAge: 'never' })).status, 200);
  assert.equal((await refresh(w.rig, { reason: 'open' })).skipped[0]?.reason, 'not-stale');
  await write(w.rig, [webSet('rates', { url: urlOf('elsewhere') })]);
  await approve(w.rig);
  assert.deepEqual((await refresh(w.rig, { reason: 'open' })).skipped, []);
  await finished(w.rig);
  assert.equal(w.seen.length, 2);
  assert.equal((await view(w.rig)).status, 'fresh');
  assert.equal((await refresh(w.rig, { reason: 'open' })).skipped[0]?.reason, 'not-stale');
});

// ---- stopping ----

test('Stop drops the connection and the rows don\'t land; a run it doesn\'t know is gone', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  w.body.hold = true;
  const [run] = (await refresh(w.rig)).runs;
  await until('asked', () => w.seen.length === 1);
  assert.equal((await w.rig.call('POST', `/data/${SLUG}/refresh/${run?.id}/wait`)).status, 200);
  assert.equal((await w.rig.call('DELETE', `/data/${SLUG}/refresh/${run?.id}`)).status, 200);
  await until('the connection is dropped', () => w.closed() === 1);
  assert.equal((await runs(w.rig))[0]?.datasets[0]?.state, 'cancelled');
  assert.equal((await view(w.rig)).status, 'never-loaded');
  await assert.rejects(readFile(rowsFile(w.rig)));
  const gone = await w.rig.call('DELETE', `/data/${SLUG}/refresh/r_0000000000000000`);
  assert.equal(gone.status, 404);
  for (const [method, url] of [['POST', '/refresh'], ['GET', '/refresh'], ['DELETE', `/refresh/${run?.id}`], ['POST', `/refresh/${run?.id}/wait`]] as const) {
    assert.equal((await w.rig.call(method, `/data/${SLUG}${url}`, method === 'POST' ? {} : undefined, 'wrong')).status, 401);
    assert.notEqual((await w.rig.call(method, `/data/..%2F${SLUG}${url}`, method === 'POST' ? {} : undefined)).status, 200);
  }
});

test('Stop while the rows are being saved: they finish, and a save that then fails ends the run too', NEEDS_MODES, async (t) => {
  for (const [saves, state] of [[true, 'done'], [false, 'cancelled']] as const) {
    const w = await webRig(t);
    await approve(w.rig);
    await mkdir(path.join(w.rig.dir, '.chamber', 'data', 'rows'));
    const folder = path.join(w.rig.dir, '.chamber', 'data');
    if (!saves) await chmod(folder, 0o555);
    t.after(() => chmod(folder, 0o755).catch(() => undefined));
    let stopped = false;
    const service = createRefresh({
      agent: NO_AGENT,
      keyFile: w.rig.keyFile,
      log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      kinds: KINDS,
      net: w.net,
      locate: async () => ({ slug: SLUG, dir: w.rig.dir }),
      locked: (_slug, run) => run(),
      dateOrder: async () => undefined,
      forget: () => undefined,
      emit: () => undefined,
      // Once the address has answered, the clock is first read when the rows are being saved.
      now: () => {
        const run = service.list(SLUG)[0];
        if (w.seen.length === 1 && run !== undefined && !stopped) {
          stopped = true;
          service.stop(SLUG, run.id);
        }
        return w.clock.now;
      },
    });
    await service.start({ slug: SLUG, dir: w.rig.dir }, { datasets: 'all', reason: 'click' });
    await until(`the run ends as ${state}`, () => service.list(SLUG)[0]?.datasets[0]?.state === state);
    assert.ok(stopped);
  }
});

test('another designs folder stops every run', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  w.body.hold = true;
  await refresh(w.rig);
  await until('asked', () => w.seen.length === 1);
  const next = path.join(w.rig.tmp.root, 'elsewhere');
  await mkdir(next);
  await w.rig.ctx.settings.update({ root: next });
  await until('the connection is dropped', () => w.closed() === 1);
  await assert.rejects(readFile(rowsFile(w.rig)));
});

// ---- rows that aren't ours, and where they land ----

test('a rows file changed by hand is never drawn, in the window, the check or the ZIP, until it is loaded again', async (t) => {
  const w = await webRig(t, [webSet()], { exports: true });
  await approve(w.rig);
  await loaded(w.rig);
  const text = await readFile(rowsFile(w.rig), 'utf8');
  const signal = AbortSignal.timeout(20_000);
  const check = async () => (await createDataCheckAdapter({ viewFile: null, keyFile: w.rig.keyFile, kinds: KINDS, now: () => w.clock.now }).check.static(w.rig.dir, signal)).findings;
  const zip = async (): Promise<string[]> => {
    const answer = await w.rig.call('POST', `/designs/${SLUG}/export`, { format: 'zip' });
    assert.equal(answer.status, 200, answer.text);
    return readZip(await readFile((answer.json as ExportResponse).path)).map((entry) => entry.name);
  };
  const query = async () => (await w.rig.call('POST', `/data/${SLUG}/query`, { filters: {} })).json as DataResultsResponse;
  assert.equal((await check()).find((one) => one.code === 'data-stale'), undefined);
  assert.ok((await zip()).includes(`${SLUG}/rows/rates.json`));
  // CSV holds them too.
  const started = (await w.rig.call('POST', '/export-jobs', { kind: 'data-csv', slug: SLUG, options: { dataset: 'rates' } })).json as ExportJobResponse;
  await until('the CSV is written', async () => ((await w.rig.call('GET', `/export-jobs/${started.job.id}`)).json as ExportJobResponse).job.state === 'done');
  const out = path.join(w.rig.tmp.root, '.downloads');
  const csv = (await readdir(out)).find((name) => name.endsWith('.csv'));
  assert.match(await readFile(path.join(out, csv ?? ''), 'utf8'), /EU,100/);

  await writeFile(rowsFile(w.rig), text.replace('100', '999'));
  const got = await view(w.rig);
  assert.deepEqual([got.status, got.rows], ['changed-outside', null]);
  assert.match(got.reason ?? '', /^This data changed outside Design Chamber\./);
  assert.notEqual((await rowsOf(w.rig)).status, 200);
  assert.doesNotMatch(JSON.stringify(await query()), /999/);
  assert.match(JSON.stringify(await check()), /changed outside Design Chamber/);
  assert.ok(!(await zip()).includes(`${SLUG}/rows/rates.json`));
  // Taken away: the same.
  await rm(rowsFile(w.rig));
  assert.equal((await view(w.rig)).status, 'changed-outside');
  w.clock.now += 6_000;
  await loaded(w.rig);
  assert.deepEqual([(await view(w.rig)).status, await cells(w.rig)], ['fresh', [['EU', 100], ['US', 250]]]);
});

test('rows never land outside the page: a linked rows folder or file is refused and the old state stays', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  const outside = path.join(w.rig.tmp.root, 'outside');
  await mkdir(outside);
  await symlink(outside, path.join(w.rig.dir, '.chamber', 'data', 'rows'));
  await refresh(w.rig);
  assert.equal((await finished(w.rig)).datasets[0]?.state, 'failed');
  assert.deepEqual(await readdir(outside), []);
  await rm(path.join(w.rig.dir, '.chamber', 'data', 'rows'));
  await mkdir(path.join(w.rig.dir, '.chamber', 'data', 'rows'));
  await writeFile(path.join(outside, 'mine.json'), 'mine');
  await symlink(path.join(outside, 'mine.json'), rowsFile(w.rig));
  w.clock.now += 6_000;
  await refresh(w.rig);
  assert.equal((await finished(w.rig)).datasets[0]?.state, 'failed');
  assert.equal(await readFile(path.join(outside, 'mine.json'), 'utf8'), 'mine');
  assert.equal((await liveOf(w.rig)).rows.rates, undefined);
});

test('a record that can\'t be written puts the old rows back', NEEDS_MODES, async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  await loaded(w.rig);
  const before = [await readFile(rowsFile(w.rig), 'utf8'), await readFile(liveFile(w.rig), 'utf8')];
  // rows/ can still be written, live.json beside it can't.
  const folder = path.dirname(liveFile(w.rig));
  await chmod(folder, 0o555);
  t.after(() => chmod(folder, 0o755).catch(() => undefined));
  t.mock.method(w.rig.ctx.log, 'warn', () => undefined);
  w.body.text = 'region,revenue\nEU,7\n';
  w.clock.now += 6_000;
  await refresh(w.rig);
  assert.equal((await finished(w.rig)).datasets[0]?.state, 'failed');
  assert.deepEqual([await readFile(rowsFile(w.rig), 'utf8'), await readFile(liveFile(w.rig), 'utf8')], before);
  assert.deepEqual(await cells(w.rig), [['EU', 100], ['US', 250]]);
});

test('rows that can\'t be written leave no record of themselves', NEEDS_MODES, async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  await loaded(w.rig);
  const record = (await liveOf(w.rig)).rows.rates;
  const folder = path.dirname(rowsFile(w.rig));
  await chmod(folder, 0o555);
  t.after(() => chmod(folder, 0o755).catch(() => undefined));
  t.mock.method(w.rig.ctx.log, 'warn', () => undefined);
  w.body.text = 'region,revenue\nEU,7\n';
  w.clock.now += 6_000;
  await refresh(w.rig);
  assert.equal((await finished(w.rig)).datasets[0]?.state, 'failed');
  assert.deepEqual((await liveOf(w.rig)).rows.rates, record);
  assert.deepEqual(await cells(w.rig), [['EU', 100], ['US', 250]]);
});

test('restoring a version leaves today\'s loaded rows as they are', async (t) => {
  const w = await webRig(t);
  await approve(w.rig);
  const versions = ensureArtifactVersions(w.rig.ctx);
  const first = await versions.create(SLUG, 'manual');
  assert.ok(first !== null);
  await loaded(w.rig);
  await write(w.rig, [webSet()], { summary: 'changed since' });
  await versions.restore(SLUG, first.id);
  assert.deepEqual(await cells(w.rig), [['EU', 100], ['US', 250]]);
  assert.equal((await view(w.rig)).status, 'fresh');
});

// ---- a version on show ----

const mixed = (title: string) => definition([webSet(), { id: 'orders', title: 'Orders', columns: COLUMNS, source: { kind: 'file', path: 'sources/orders.csv' } }, { id: 'goals', title: 'Goals', columns: [{ name: 'goal', type: 'number' }], source: { kind: 'saved' } }], {
  parts: [
    { id: 'rows', kind: 'table', title, dataset: 'rates', columns: [{ column: 'region' }, { column: 'revenue' }] },
    { id: 'sum', kind: 'number', title: 'Sum', value: { expr: 'sum(orders.revenue)' } },
  ],
});
const saved = (goal: number) => ({ schema: 'design-chamber/saved@1', dataset: 'goals', rows: [{ id: 's_aaaaaaaaaa', values: { goal }, updated: '2026-12-20T09:00:00.000Z' }] });

test('a version on show reads its own page, sources and saved rows with today\'s live rows, says so, and never fetches or writes', async (t) => {
  const w = await webRig(t);
  const { rig } = w;
  const put = async (title: string, revenue: number, goal: number): Promise<void> => {
    await rig.tmp.write(`${SLUG}/data.json`, mixed(title));
    await rig.tmp.write(`${SLUG}/sources/orders.csv`, `region,revenue\nEU,${revenue}\n`);
    await rig.tmp.write(`${SLUG}/saved/goals.json`, saved(goal));
  };
  await put('Then', 10, 1);
  await approve(rig);
  await loaded(rig);
  const versions = ensureArtifactVersions(rig.ctx);
  const first = await versions.create(SLUG, 'manual');
  assert.ok(first !== null);
  const version = first.id;
  await put('Now', 77, 2);
  w.body.text = 'region,revenue\nEU,500\n';
  w.clock.now += 6_000;
  await loaded(rig);

  const before = [await snapshot(rig.dir), w.dialled.length];
  const onShow = { id: version, note: "Shows today's live data" };
  const old = await rig.call('GET', `/data/${SLUG}?version=${version}`);
  assert.equal(old.status, 200, old.text);
  const oldPage = old.json as DataPageResponse;
  assert.deepEqual([oldPage.version, oldPage.runs, oldPage.definition.parts.map((one) => ('title' in one ? one.title : ''))], [onShow, [], ['Then', 'Sum']]);
  assert.deepEqual(oldPage.datasets.map((one) => [one.id, one.rows, one.status]), [['rates', 1, 'fresh'], ['orders', 1, 'fresh'], ['goals', 1, 'fresh']]);
  const query = async (more: Record<string, unknown>) => (await rig.call('POST', `/data/${SLUG}/query`, { filters: {}, ...more })).json as DataResultsResponse;
  const then = await query({ version });
  assert.deepEqual(then.version, onShow);
  assert.match(JSON.stringify(then.results), /500/);
  const sum = async (more: Record<string, unknown>) => ((await rig.call('POST', `/data/${SLUG}/trace`, { ref: { part: 'sum', slot: 'value', key: {} }, filters: {}, ...more })).json as DataTraceResponse).raw;
  assert.deepEqual([await sum({ version }), await sum({})], [10, 77]);
  const rows = async (dataset: string, more: Record<string, unknown>) => ((await rig.call('POST', `/data/${SLUG}/rows`, { dataset, filters: {}, offset: 0, limit: 10, ...more })).json as DataRowsResponse).rows;
  assert.deepEqual([await rows('orders', { version }), await rows('goals', { version }), await rows('rates', { version })], [[['EU', 10]], [[1]], [['EU', 500]]]);
  assert.deepEqual([await rows('orders', {}), await rows('goals', {})], [[['EU', 77]], [[2]]]);
  // Today's page says nothing about a version.
  assert.deepEqual([(await page(rig)).version, (await query({})).version], [undefined, undefined]);
  // Long past its age it is still only read.
  w.clock.now += 48 * HOUR;
  assert.equal((await rig.call('GET', `/data/${SLUG}?version=${version}`)).status, 200);
  assert.deepEqual([await snapshot(rig.dir), w.dialled.length], before);

  // Live rows changed outside aren't drawn on a version either.
  await writeFile(rowsFile(rig), (await readFile(rowsFile(rig), 'utf8')).replace('500', '999'));
  assert.doesNotMatch(JSON.stringify(await query({ version })), /999|500/);
});

test('a version on show: one that isn\'t there, a bad name, a damaged copy, and one with no live source', async (t) => {
  const w = await webRig(t, [{ id: 'rates', title: 'Rates', columns: COLUMNS, source: { kind: 'file', path: 'sources/a.csv' } }]);
  const { rig } = w;
  await rig.tmp.write(`${SLUG}/sources/a.csv`, CSV);
  const first = await ensureArtifactVersions(rig.ctx).create(SLUG, 'manual');
  assert.ok(first !== null);
  await rm(path.join(rig.dir, 'sources', 'a.csv'));
  const got = async () => (await rig.call('GET', `/data/${SLUG}?version=${first.id}`)).json as DataPageResponse;
  assert.deepEqual([(await got()).version, (await got()).datasets[0]?.rows], [{ id: first.id, note: null }, 2]);
  for (const [version, status] of [['v999', 404], ['..%2F..%2Fdata.json', 400], ['v_1', 400], [`${first.id}&version=v2`, 400]] as const) assert.equal((await rig.call('GET', `/data/${SLUG}?version=${version}`)).status, status, version);
  for (const [version, status] of [['v999', 404], ['../v1', 400], [1, 400]] as const) {
    for (const [url, body] of [['query', {}], ['trace', { ref: { part: 'rows', slot: 'value', key: {} } }], ['rows', { dataset: 'rates', offset: 0, limit: 5 }]] as const) {
      assert.equal((await rig.call('POST', `/data/${SLUG}/${url}`, { filters: {}, ...body, version })).status, status, `${url} ${version}`);
    }
  }
  assert.equal((await rig.call('GET', `/data/${SLUG}?version=${first.id}`, undefined, 'wrong')).status, 401);
  // A stored copy that no longer has its own bytes is not the version's.
  const hash = sha256(CSV);
  await writeFile(path.join(rig.dir, '.versions', 'objects', hash.slice(0, 2), hash), CSV.replace('100', '999'));
  // Forgets the table read above, which was the version's own.
  rig.ctx.hub.emit({ slug: SLUG, kind: 'versions' });
  const damaged = await got();
  assert.deepEqual([damaged.datasets[0]?.status, damaged.datasets[0]?.rows], ['unreadable', null]);
});

// ---- an address added by hand ----

const approvedWeb = (url: string, over: Partial<WebSource> = {}, more: Record<string, unknown> = {}) => {
  const source: WebSource = { kind: 'web', url, format: 'csv', ...over };
  return { url, format: source.format, ...(source.jsonPath === undefined ? {} : { jsonPath: source.jsonPath }), hash: canonicalSource(source).hash, ...more };
};
const preview = async (rig: DataRig, body: Record<string, unknown>): Promise<DataPreviewResponse> => {
  const answer = await rig.call('POST', `/data/${SLUG}/sources/preview`, body);
  assert.equal(answer.status, 200, answer.text);
  return answer.json as DataPreviewResponse;
};
const stagedFiles = (rig: DataRig): Promise<string[]> => readdir(path.join(rig.tmp.root, '.chamber', 'uploads')).catch(() => []);

test('an address added by hand: fetched once, read again without fetching, added with its approval and first rows', async (t) => {
  const w = await webRig(t, [webSet()]);
  w.body.text = 'region;revenue\nEU;1,5\nUS;2,5\n';
  const web = approvedWeb(urlOf('prices'));
  const first = await preview(w.rig, { web });
  assert.ok(first.refused === null && first.uploadId !== undefined);
  assert.equal(w.seen.length, 1);
  const again = await preview(w.rig, { uploadId: first.uploadId, read: { header: true, delimiter: ';', decimal: ',' } });
  assert.deepEqual([again.columns.map((one) => one.type), again.decimal, again.uploadId], [['text', 'number'], ',', first.uploadId]);
  assert.equal(w.seen.length, 1);
  const { definitionSha: baseSha } = await page(w.rig);
  const body = { uploadId: first.uploadId, name: 'Prices', read: { header: true, delimiter: ';', decimal: ',' }, columns: [], baseSha, web };
  const added = await w.rig.call('POST', `/data/${SLUG}/sources`, body);
  assert.equal(added.status, 200, added.text);
  const got = await view(w.rig, 'prices');
  assert.deepEqual([got.status, got.rows, got.approval, got.title], ['fresh', 2, 'approved', 'Prices']);
  assert.deepEqual(((await rowsOf(w.rig, 'prices')).json as DataRowsResponse).rows, [['EU', 1.5], ['US', 2.5]]);
  assert.deepEqual(await stagedFiles(w.rig), []);
  assert.equal(w.seen.length, 1);
  // The next refresh reads the answer the way the user chose.
  w.body.text = 'region;revenue\nEU;3,25\n';
  w.clock.now += 6_000;
  await loaded(w.rig, { datasets: ['prices'] });
  assert.deepEqual(((await rowsOf(w.rig, 'prices')).json as DataRowsResponse).rows, [['EU', 3.25]]);
  // Once only.
  assert.equal((await w.rig.call('POST', `/data/${SLUG}/sources`, { ...body, baseSha: (await page(w.rig)).definitionSha })).status, 409);
});

test('how an added address is read outlives its rows file: changed by hand, deleted, or an old live.json put back', async (t) => {
  const w = await webRig(t, [webSet()]);
  w.body.text = 'region;revenue\nEU;1,500\n';
  const web = approvedWeb(urlOf('prices'));
  const read = { header: true, delimiter: ';', decimal: ',' };
  const { uploadId } = await preview(w.rig, { web, read });
  assert.equal((await w.rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Prices', read, columns: [], baseSha: (await page(w.rig)).definitionSha, web })).status, 200);
  const file = rowsFile(w.rig, 'prices');
  const value = async () => ((await rowsOf(w.rig, 'prices')).json as DataRowsResponse).rows;
  assert.deepEqual(await value(), [['EU', 1.5]]);
  const first = await readFile(liveFile(w.rig));
  const again = async (what: string): Promise<void> => {
    assert.notEqual((await view(w.rig, 'prices')).status, 'fresh', what);
    w.clock.now += 10_000;
    await loaded(w.rig, { datasets: ['prices'] });
    assert.deepEqual([(await view(w.rig, 'prices')).status, await value()], ['fresh', [['EU', 1.5]]], what);
  };
  await writeFile(file, (await readFile(file, 'utf8')).replace('1.5', '9.5'));
  await again('changed by hand');
  await rm(file);
  await again('deleted');
  // As when the service stops between the two writes: the rows are newer than their record.
  await writeFile(liveFile(w.rig), first);
  await again('an old live.json');

  // Another address is another answer: it is worked out afresh.
  const text = await readFile(path.join(w.rig.dir, 'data.json'), 'utf8');
  await writeFile(path.join(w.rig.dir, 'data.json'), text.replace(urlOf('prices'), urlOf('others')));
  await approve(w.rig, ['prices']);
  w.clock.now += 10_000;
  await loaded(w.rig, { datasets: ['prices'] });
  assert.deepEqual(await value(), [['EU', 1500]]);
});

test('a preview of an address that answers JSON where CSV was approved is refused and nothing is kept', async (t) => {
  const w = await webRig(t);
  w.body.text = '{"error":"rate limited","retry":30}';
  const got = await preview(w.rig, { web: approvedWeb(urlOf('prices')) });
  assert.match(got.refused ?? '', /JSON instead of CSV or TSV/);
  assert.deepEqual([got.uploadId, await stagedFiles(w.rig)], [undefined, []]);
});

test('an address other than the one approved or previewed is refused, and nothing is left in the page', async (t) => {
  const w = await webRig(t);
  const before = await readFile(path.join(w.rig.dir, 'data.json'), 'utf8');
  const web = approvedWeb(urlOf('prices'));
  const send = (body: unknown) => w.rig.call('POST', `/data/${SLUG}/sources/preview`, body);
  assert.equal((await send({ web: { ...web, url: urlOf('secrets') } })).status, 409);
  assert.equal((await send({ web: { ...web, format: 'json' } })).status, 409);
  assert.equal((await send({ web, uploadId: 'u_0000000000' })).status, 400);
  assert.equal((await send({ web: { ...web, extra: 1 } })).status, 400);
  assert.equal((await send({ web: approvedWeb('http://10.0.0.5/a.csv') })).status, 422);
  assert.equal((await send({ web: approvedWeb('file:///etc/passwd') })).status, 422);
  assert.equal((await send({ web: approvedWeb('http://localhost:8080/a.csv') })).status, 422);
  assert.deepEqual(w.dialled, []);
  assert.match((await preview(w.rig, { web: approvedWeb('http://inside.example.com/a.csv') })).refused ?? '', /private/i);
  assert.deepEqual(w.dialled, []);

  const staged = await preview(w.rig, { web });
  const { definitionSha: baseSha } = await page(w.rig);
  const add = (more: Record<string, unknown>) => w.rig.call('POST', `/data/${SLUG}/sources`, { uploadId: staged.uploadId, name: 'Prices', read: {}, columns: [], baseSha, ...more });
  assert.equal((await add({})).status, 409);
  assert.equal(messageOf(await add({ web: approvedWeb(urlOf('other')) })), 'That address changed since its preview. Preview it again.');
  assert.deepEqual(await stagedFiles(w.rig), []);
  // Cancel leaves nothing, and a second preview takes the first one's place.
  await preview(w.rig, { web });
  const last = await preview(w.rig, { web });
  assert.equal((await stagedFiles(w.rig)).length, 1);
  assert.equal((await w.rig.call('DELETE', `/uploads/${last.uploadId}`)).status, 200);
  assert.deepEqual(await stagedFiles(w.rig), []);
  assert.equal(await readFile(path.join(w.rig.dir, 'data.json'), 'utf8'), before);
});

test('when the first rows can\'t be saved the address isn\'t added either', async (t) => {
  const w = await webRig(t);
  const before = await readFile(path.join(w.rig.dir, 'data.json'), 'utf8');
  const outside = path.join(w.rig.tmp.root, 'outside');
  await mkdir(outside);
  await mkdir(path.join(w.rig.dir, '.chamber', 'data'), { recursive: true });
  await symlink(outside, path.join(w.rig.dir, '.chamber', 'data', 'rows'));
  const web = approvedWeb(urlOf('prices'));
  const { uploadId } = await preview(w.rig, { web });
  const answer = await w.rig.call('POST', `/data/${SLUG}/sources`, { uploadId, name: 'Prices', read: {}, columns: [], baseSha: (await page(w.rig)).definitionSha, web });
  assert.equal(answer.status, 422, answer.text);
  assert.equal(await readFile(path.join(w.rig.dir, 'data.json'), 'utf8'), before);
  assert.deepEqual(await readdir(outside), []);
  await assert.rejects(readFile(liveFile(w.rig)));
});
