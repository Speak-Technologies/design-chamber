// Approvals an agent can't forge (documentation/specs/phase-5-data-plan.md §5.2, T7), through the real routes and the
// real files: forged and copied records, a changed query, an older signed live.json put back, a lost counter, a crash
// between the two writes, and what approve, decline and remove do.
//
// Mutations that must turn these red (each was run, see the T7 report): skip the signature in `readLive`; skip the
// counter there; raise the counter after live.json in `updateLive`; leave a changed parameter default out of the hash;
// follow a link at the counter file; approve without comparing the hash.

import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApprovalView, DataApprovalsResponse, DataPageResponse } from '../../../src/shared/api.ts';
import type { DataLive } from '../../../src/shared/data/types.ts';
import { macOf } from '../../../src/service/data/live.ts';
import { serveData, sha256, SLUG, snapshot, type DataRig } from './data-fixtures.ts';

const QUERY = 'select region, sum(revenue) as revenue\nfrom orders\nwhere day >= :since\ngroup by region';
const PARAM = { name: 'since', type: 'date', min: '2026-01-01', default: '2026-10-01' };
const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'revenue', type: 'number' },
];

const agentSet = (over: Record<string, unknown> = {}, id = 'orders') => ({ id, title: 'Orders', columns: COLUMNS, source: { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: QUERY, params: [PARAM], ...over } });
const webSet = (url: string, id = 'rates') => ({ id, title: 'Rates', columns: COLUMNS, source: { kind: 'web', url, format: 'csv' } });
const definition = (...datasets: unknown[]) => ({ schema: 'design-chamber/data@1', datasets, parts: [] });

const LIVE = `${SLUG}/.chamber/data/live.json`;
const liveFile = (rig: DataRig): string => path.join(rig.tmp.root, LIVE);
const counterFile = (rig: DataRig): string => path.join(path.dirname(rig.keyFile), 'data-approvals.json');
const readJson = async <T>(file: string): Promise<T> => JSON.parse(await readFile(file, 'utf8')) as T;
const counterOf = async (rig: DataRig, slug = SLUG): Promise<number | undefined> => (await readJson<{ pages: Record<string, number> }>(counterFile(rig))).pages[slug];
const messageOf = (answer: { json: unknown }): string => (answer.json as { message: string }).message;

const list = async (rig: DataRig, slug = SLUG): Promise<ApprovalView[]> => {
  const answer = await rig.call('GET', `/data/${slug}/approvals`);
  assert.equal(answer.status, 200, answer.text);
  return (answer.json as DataApprovalsResponse).approvals;
};
const one = async (rig: DataRig, id = 'orders', slug = SLUG): Promise<ApprovalView> => {
  const found = (await list(rig, slug)).find((view) => view.dataset === id);
  assert.ok(found, id);
  return found;
};
const decide = (rig: DataRig, decisions: Record<string, unknown>[], more: Record<string, unknown> = {}) => rig.call('POST', `/data/${SLUG}/approvals`, { decisions, refreshNow: false, agent: null, ...more });
const approve = async (rig: DataRig, id = 'orders', more: Record<string, unknown> = {}): Promise<void> => {
  const answer = await decide(rig, [{ dataset: id, hash: (await one(rig, id)).hash, decision: 'approve', ...more }]);
  assert.equal(answer.status, 200, answer.text);
  assert.equal((await one(rig, id)).state, 'approved');
};
const rigWith = (t: TestContext, ...datasets: unknown[]): Promise<DataRig> => serveData(t, { definition: definition(...datasets), files: {} });

// ---- forging ----

test('forged: an approval the agent writes into live.json counts for nothing, signed badly or not at all', async (t) => {
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  const real = await readJson<DataLive>(liveFile(rig));
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 200);
  const counter = (await counterOf(rig)) ?? 0;
  const forged = { ...real, seq: counter + 5 };
  const { mac: _mac, ...unsigned } = forged;
  for (const [label, record] of [
    ['the old signature', forged],
    ['no signature', unsigned],
    ['a signature of the right shape', { ...forged, mac: 'a'.repeat(64) }],
    ['signed with another key', { ...unsigned, mac: macOf(Buffer.alloc(32, 9), SLUG, unsigned) }],
  ] as const) {
    await rig.tmp.write(LIVE, record);
    assert.equal((await one(rig)).state, 'pending', label);
  }
  // The page says so, and a decline made now signs nothing the forged file held.
  const page = (await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse;
  assert.ok(page.warnings.some((warning) => warning.code === 'data-approvals-unverified'));
  assert.equal(page.datasets[0]?.approval, 'none');
  await rig.tmp.write(LIVE, { ...forged, approvals: { ...real.approvals, other: real.approvals.orders } });
  assert.equal((await decide(rig, [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'decline' }])).status, 200);
  const after = await readJson<DataLive>(liveFile(rig));
  assert.deepEqual(Object.keys(after.approvals), ['orders']);
  assert.equal(after.approvals.orders?.decision, 'declined');
});

test('copied: a page folder under another name carries no approval, and neither does another computer\'s key', async (t) => {
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  await cp(rig.dir, path.join(rig.tmp.root, 'copy'), { recursive: true });
  assert.equal((await one(rig, 'orders', 'copy')).state, 'pending');
  await writeFile(rig.keyFile, Buffer.alloc(32, 3));
  assert.equal((await one(rig)).state, 'pending');
});

test('changed: another query, address, parameter or default asks again; a title, a column or a line ending does not', async (t) => {
  const rig = await rigWith(t, agentSet(), webSet('https://reports.example.com/rates.csv'));
  await approve(rig);
  await approve(rig, 'rates');
  const write = (...datasets: unknown[]) => rig.tmp.write(`${SLUG}/data.json`, definition(...datasets));
  for (const [label, over] of [
    ['query', { query: `${QUERY} limit 1` }],
    ['tool', { tool: 'warehouse_admin' }],
    ['parameter limits', { params: [{ ...PARAM, min: '2020-01-01' }] }],
    ['parameter default', { params: [{ ...PARAM, default: '2026-11-01' }] }],
  ] as const) {
    await write(agentSet(over), webSet('https://reports.example.com/other.csv'));
    assert.deepEqual((await list(rig)).map((view) => view.state), ['changed', 'changed'], label);
  }
  await write({ ...agentSet({ query: `${QUERY.replaceAll('\n', '  \r\n')}\n` }), title: 'Renamed', columns: COLUMNS.slice(1) }, webSet('https://reports.example.com/rates.csv#top'));
  assert.deepEqual((await list(rig)).map((view) => view.state), ['approved', 'approved']);
});

test('changed while the sheet is open: a hash that no longer matches is 409 and nothing in the request is recorded', async (t) => {
  const rig = await rigWith(t, agentSet(), webSet('https://reports.example.com/rates.csv'));
  const [orders, rates] = await list(rig);
  await rig.tmp.write(`${SLUG}/data.json`, definition(agentSet({ query: 'drop table orders' }), webSet('https://reports.example.com/rates.csv')));
  const before = await snapshot(rig.tmp.root);
  const answer = await decide(rig, [
    { dataset: 'rates', hash: rates?.hash, decision: 'approve' },
    { dataset: 'orders', hash: orders?.hash, decision: 'approve' },
  ]);
  assert.equal(answer.status, 409, answer.text);
  assert.equal(messageOf(answer), 'The query changed while you were reviewing it. Review it again.');
  assert.deepEqual(await snapshot(rig.tmp.root), before);
  await assert.rejects(stat(counterFile(rig)));
});

// ---- replay and rollback ----

test('replay: an older signed live.json put back does not bring back a removed, declined or replaced approval', async (t) => {
  const rig = await rigWith(t, agentSet(), webSet('https://reports.example.com/rates.csv'));
  await approve(rig);
  await approve(rig, 'rates');
  const copy = await readFile(liveFile(rig));

  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 200);
  // The other approval stays: only what was taken back is gone.
  assert.deepEqual((await list(rig)).map((view) => view.state), ['pending', 'approved']);
  await writeFile(liveFile(rig), copy);
  assert.deepEqual((await list(rig)).map((view) => view.state), ['pending', 'pending']);

  // Approving one again signs only that one, never the rest of the file that was put back.
  await approve(rig);
  assert.deepEqual((await list(rig)).map((view) => view.state), ['approved', 'pending']);

  const second = await readFile(liveFile(rig));
  assert.equal((await decide(rig, [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'decline' }])).status, 200);
  await writeFile(liveFile(rig), second);
  assert.equal((await one(rig)).state, 'pending');

  // Approving a new query takes the old one's approval back.
  await approve(rig);
  const third = await readFile(liveFile(rig));
  await rig.tmp.write(`${SLUG}/data.json`, definition(agentSet({ query: 'select 1' })));
  await approve(rig);
  await writeFile(liveFile(rig), third);
  await rig.tmp.write(`${SLUG}/data.json`, definition(agentSet()));
  assert.equal((await one(rig)).state, 'pending');
});

test('replay: refresh on open stays off when an older signed live.json is put back; the cache age and history still count', async (t) => {
  const rig = await rigWith(t, agentSet());
  const patch = (body: unknown) => rig.call('PATCH', `/data/${SLUG}/settings`, body);
  const settings = async () => ((await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse).settings;
  assert.equal((await patch({ refreshOnOpen: true, cacheAge: '1h' })).status, 200);
  await approve(rig);
  assert.equal((await settings()).refreshOnOpen, true);
  const copy = await readFile(liveFile(rig));
  assert.equal((await patch({ refreshOnOpen: false })).status, 200);
  // Turning it off keeps the approval.
  assert.equal((await one(rig)).state, 'approved');
  await writeFile(liveFile(rig), copy);
  const page = (await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse;
  assert.deepEqual([page.settings.refreshOnOpen, page.settings.cacheAge], [false, '1h']);
  assert.equal(page.history[0]?.what, 'approved');
});

test('rollback: a missing, damaged or older counter file never approves more; approving again starts past every old copy', async (t) => {
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 200);
  await approve(rig);
  const late = await readFile(liveFile(rig));
  for (const [label, damage] of [
    ['missing', () => rm(counterFile(rig))],
    ['not JSON', () => writeFile(counterFile(rig), '{"pages":')],
    ['no entry', () => writeFile(counterFile(rig), '{"version":1,"pages":{"other":3}}')],
    ['not a number', () => writeFile(counterFile(rig), `{"version":1,"pages":{"${SLUG}":"0"}}`)],
    ['negative', () => writeFile(counterFile(rig), `{"version":1,"pages":{"${SLUG}":-1}}`)],
    ['too large', () => writeFile(counterFile(rig), Buffer.alloc(1024 * 1024 + 1, 0x20))],
  ] as const) {
    await approve(rig);
    await damage();
    assert.equal((await one(rig)).state, 'pending', label);
  }
  // The counter starts again higher than anything signed before it was lost.
  assert.equal((await decide(rig, [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'decline' }])).status, 200);
  await writeFile(liveFile(rig), late);
  assert.equal((await one(rig)).state, 'pending');
});

test('a crash between the two writes asks again: the counter is raised before live.json is written', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs a folder that refuses writes');
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  const before = await counterOf(rig);
  const live = await readFile(liveFile(rig));
  // live.json can't be written (its folder refuses), standing in for a service that stopped right there.
  await chmod(path.dirname(liveFile(rig)), 0o500);
  t.after(() => chmod(path.dirname(liveFile(rig)), 0o700).catch(() => undefined));
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 500);
  assert.deepEqual(await readFile(liveFile(rig)), live);
  assert.ok(((await counterOf(rig)) ?? 0) > (before ?? 0));
  assert.equal((await one(rig)).state, 'pending');
});

test('a counter that can\'t be written refuses the change and leaves live.json as it was', async (t) => {
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  const live = await readFile(liveFile(rig));
  await rm(counterFile(rig));
  await mkdir(counterFile(rig));
  const answer = await decide(rig, [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'decline' }]);
  assert.equal(answer.status, 422, answer.text);
  assert.equal(messageOf(answer), "Design Chamber couldn't save your approval: its approvals file isn't one Design Chamber made.");
  assert.deepEqual(await readFile(liveFile(rig)), live);
});

test('the counter file is never followed when it is a link', async (t) => {
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  const outside = path.join(rig.tmp.root, 'outside.json');
  await writeFile(outside, await readFile(counterFile(rig)));
  const kept = await readFile(outside);
  await rm(counterFile(rig));
  await symlink(outside, counterFile(rig));
  assert.equal((await one(rig)).state, 'pending');
  const answer = await decide(rig, [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'approve' }]);
  assert.equal(answer.status, 422, answer.text);
  assert.deepEqual(await readFile(outside), kept);
});

// ---- what the routes do ----

test('approve and decline are safe to repeat: the second one writes nothing and adds no history', async (t) => {
  const rig = await rigWith(t, agentSet());
  const body = [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'approve' }];
  assert.equal((await decide(rig, body)).status, 200);
  assert.ok(rig.events.some((event) => event.slug === SLUG && event.kind === 'data' && event.dataChange === 'approvals'));
  const approved = [await readFile(liveFile(rig)), await readFile(counterFile(rig))];
  const events = rig.events.length;
  assert.equal((await decide(rig, body)).status, 200);
  assert.deepEqual([await readFile(liveFile(rig)), await readFile(counterFile(rig))], approved);
  assert.equal(rig.events.length, events);
  const declined = [{ ...body[0], decision: 'decline' }];
  assert.equal((await decide(rig, declined)).status, 200);
  const after = [await readFile(liveFile(rig)), await readFile(counterFile(rig))];
  assert.equal((await decide(rig, declined)).status, 200);
  assert.deepEqual([await readFile(liveFile(rig)), await readFile(counterFile(rig))], after);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 200);
  const removed = await readFile(liveFile(rig));
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 200);
  assert.deepEqual(await readFile(liveFile(rig)), removed);
  const page = (await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse;
  assert.deepEqual(page.history.map((entry) => entry.what), ['removed-approval', 'declined', 'approved']);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/nothing-here`)).status, 404);
  if (process.platform !== 'win32') assert.equal((await stat(counterFile(rig))).mode & 0o777, 0o600);
});

test('two decisions at once on two pages both land in the counter', async (t) => {
  const rig = await rigWith(t, agentSet());
  const slugs = Array.from({ length: 8 }, (_, n) => `page-${n}`);
  for (const slug of slugs) await cp(rig.dir, path.join(rig.tmp.root, slug), { recursive: true });
  const hash = (await one(rig)).hash;
  const answers = await Promise.all(slugs.map((slug) => rig.call('POST', `/data/${slug}/approvals`, { decisions: [{ dataset: 'orders', hash, decision: 'approve' }], refreshNow: false, agent: null })));
  assert.deepEqual(answers.map((answer) => answer.status), slugs.map(() => 200));
  for (const slug of slugs) assert.equal((await one(rig, 'orders', slug)).state, 'approved', slug);
});

test('the sheet shows what would run, read out of the approved text: the query, every limit and default, the hints', async (t) => {
  const rig = await rigWith(t, agentSet({ query: 'delete from orders\u202E' }), agentSet({ tool: 'sheet', language: 'tool', query: '{}', params: [] }, 'constructor'), webSet('https://reports.example.com/rates.csv?since={since}'), {
    id: 'file',
    title: 'File',
    columns: COLUMNS,
    source: { kind: 'file', path: 'sources/a.csv' },
  });
  const views = await list(rig);
  assert.deepEqual(views.map((view) => view.dataset), ['orders', 'constructor', 'rates']);
  const [orders, tool, rates] = views;
  assert.equal(orders?.text, 'delete from orders\u202E');
  assert.deepEqual(orders?.params, [PARAM]);
  assert.deepEqual(orders?.expectedColumns, ['region', 'revenue']);
  assert.deepEqual([orders?.tool, orders?.language, orders?.looksLikeWrite, orders?.isToolOrScript, orders?.state], ['warehouse_query', 'sql', true, false, 'pending']);
  assert.deepEqual([tool?.isToolOrScript, tool?.state], [true, 'pending']);
  assert.equal(rates?.text, 'https://reports.example.com/rates.csv?since={since}');
  // The address asks for a parameter the source doesn't list.
  assert.match(rates?.refused ?? '', /parameter/);
  // A web address's format and place in the file are approved too, so the sheet gets both.
  assert.deepEqual([orders?.format, orders?.jsonPath, rates?.format, rates?.jsonPath], [null, null, 'csv', null]);
  const json = webSet('https://reports.example.com/rates.json');
  await rig.tmp.write(`${SLUG}/data.json`, definition({ ...json, source: { ...json.source, format: 'json', jsonPath: 'data.rows' } }));
  const [nested] = await list(rig);
  assert.deepEqual([nested?.format, nested?.jsonPath], ['json', 'data.rows']);
});

test('an address that carries a key, a private one or our own can\'t be approved; one on this computer needs its confirm', async (t) => {
  const port = process.env.OPENCHAMBER_SERVICE_PORT;
  process.env.OPENCHAMBER_SERVICE_PORT = '4555';
  t.after(() => {
    if (port === undefined) delete process.env.OPENCHAMBER_SERVICE_PORT;
    else process.env.OPENCHAMBER_SERVICE_PORT = port;
  });
  const refused: [string, RegExp][] = [
    ['https://reports.example.com/a.csv?api_key=abc', /carries a key/],
    ['https://user:secret@reports.example.com/a.csv', /carries a key/],
    ['http://169.254.169.254/latest', /private network/],
    ['http://0x0a.1/a.csv', /private network/],
    ['http://nas.local/a.csv', /private network/],
    ['https://reports.example.com:8443/a.csv', /usual web ports/],
    ['http://localhost:4555/data', /OpenChamber uses itself/],
  ];
  const rig = await rigWith(t, ...refused.map(([url], n) => webSet(url, `bad-${n}`)), webSet('http://127.0.0.1:8080/a.csv', 'local'));
  const views = await list(rig);
  for (const [n, [url, sentence]] of refused.entries()) {
    const view = views.find((entry) => entry.dataset === `bad-${n}`);
    assert.match(view?.refused ?? '', sentence, url);
    assert.doesNotMatch(view?.refused ?? '', /captured/);
    const answer = await decide(rig, [{ dataset: `bad-${n}`, hash: view?.hash, decision: 'approve', allowLoopback: true }]);
    assert.equal(answer.status, 422, url);
  }
  const local = views.find((entry) => entry.dataset === 'local');
  assert.deepEqual(local?.loopback, { host: '127.0.0.1', port: 8080 });
  assert.equal(local?.refused, null);
  assert.equal((await decide(rig, [{ dataset: 'local', hash: local?.hash, decision: 'approve' }])).status, 422);
  await assert.rejects(stat(liveFile(rig)));
  await approve(rig, 'local', { allowLoopback: true });
  assert.deepEqual((await readJson<DataLive>(liveFile(rig))).approvals.local?.loopback, { host: '127.0.0.1', port: 8080 });
});

test('refresh now answers "Not built yet." and records nothing; bad bodies are refused', async (t) => {
  const rig = await rigWith(t, agentSet());
  const good = { dataset: 'orders', hash: (await one(rig)).hash, decision: 'approve' };
  const before = await snapshot(rig.tmp.root);
  const now = await decide(rig, [good], { refreshNow: true });
  assert.equal(now.status, 500);
  assert.equal(messageOf(now), 'Not built yet.');
  for (const [decisions, more, status] of [
    [[], {}, 400],
    [[good, good], {}, 400],
    [[{ ...good, decision: 'approved' }], {}, 400],
    [[{ ...good, hash: 'abc' }], {}, 400],
    [[{ ...good, extra: 1 }], {}, 400],
    [[{ ...good, dataset: '../orders' }], {}, 400],
    [[{ ...good, allowLoopback: 'yes' }], {}, 400],
    [[good], { agent: 'a b' }, 400],
    [[good], { refreshNow: 'no' }, 400],
    [[good], { approve: true }, 400],
    [[{ ...good, dataset: 'gone' }], {}, 404],
  ] as [Record<string, unknown>[], Record<string, unknown>, number][]) {
    const answer = await decide(rig, decisions, more);
    assert.equal(answer.status, status, `${JSON.stringify([decisions, more])}: ${answer.text}`);
  }
  assert.equal((await rig.call('GET', `/data/${SLUG}/approvals`, undefined, 'wrong')).status, 401);
  assert.equal((await rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [good], refreshNow: false, agent: null }, null)).status, 401);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`, undefined, null)).status, 401);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/..%2Forders`)).status, 400);
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a newer data.json or live.json is never approved or written', async (t) => {
  const rig = await rigWith(t, agentSet());
  const hash = (await one(rig)).hash;
  await rig.tmp.write(`${SLUG}/data.json`, { ...definition(agentSet({ runsAs: 'admin' })), schema: 'design-chamber/data@2' });
  const newerData = await decide(rig, [{ dataset: 'orders', hash, decision: 'approve' }]);
  assert.equal(newerData.status, 409, newerData.text);
  await rig.tmp.write(`${SLUG}/data.json`, definition(agentSet()));
  await rig.tmp.write(LIVE, { schema: 'design-chamber/data-live@2', approvals: {} });
  const live = await readFile(liveFile(rig));
  assert.equal((await decide(rig, [{ dataset: 'orders', hash, decision: 'approve' }])).status, 409);
  assert.deepEqual(await readFile(liveFile(rig)), live);
  await assert.rejects(stat(counterFile(rig)));
});

test('choice lists past 1 MiB can be approved and read back; past the cap the approval is refused and the rest stays', async (t) => {
  // JSON inside JSON writes each quote as four characters, the most a choice can grow.
  const choices = Array.from({ length: 1000 }, (_, n) => `${String(n).padStart(4, '0')}${'"'.repeat(96)}`);
  const big = agentSet({ params: Array.from({ length: 6 }, (_, n) => ({ name: `p${n}`, type: 'choice', choices, default: choices[0] })) }, 'big');
  const rig = await rigWith(t, agentSet(), big);
  await approve(rig);
  await approve(rig, 'big');
  assert.ok((await stat(liveFile(rig))).size > 1024 * 1024);
  assert.deepEqual((await list(rig)).map((view) => view.state), ['approved', 'approved']);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/big`)).status, 200);

  // Held rows of another long query fill the file.
  const canonical = `{"kind":"agent","language":"sql","params":[],"query":"${'x'.repeat(2_000_000)}","tool":"warehouse_query"}`;
  const fill = async (id: string): Promise<void> => {
    const { mac: _mac, ...record } = await readJson<DataLive>(liveFile(rig));
    record.held = { [id]: { hash: sha256(canonical), canonical, reason: 'changed-query', at: '2026-12-22T09:00:00.000Z', count: 1 } };
    await rig.tmp.write(LIVE, { ...record, mac: macOf(await readFile(rig.keyFile), SLUG, record) });
  };
  await fill('orders');
  assert.equal((await one(rig)).held?.text.length, 2_000_000);
  const kept = [await readFile(liveFile(rig)), await readFile(counterFile(rig))];
  const answer = await decide(rig, [{ dataset: 'big', hash: (await one(rig, 'big')).hash, decision: 'approve' }]);
  assert.equal(answer.status, 422, answer.text);
  assert.match(messageOf(answer), /too long/);
  assert.deepEqual([await readFile(liveFile(rig)), await readFile(counterFile(rig))], kept);
  // What belongs to a source the page no longer has makes room.
  await fill('gone');
  await approve(rig, 'big');
  assert.equal((await one(rig)).state, 'approved');
});

test('the key, the counter and query text never reach a log', async (t) => {
  const rig = await rigWith(t, agentSet());
  await approve(rig);
  const secrets = [(await readFile(rig.keyFile)).toString('hex'), String(await counterOf(rig)), 'sum(revenue)', 'warehouse_query'];
  await rm(counterFile(rig));
  await mkdir(counterFile(rig));
  assert.equal((await decide(rig, [{ dataset: 'orders', hash: (await one(rig)).hash, decision: 'decline' }])).status, 422);
  const lines = JSON.stringify(rig.ctx.logs);
  assert.match(lines, /data\.counter-unavailable/);
  for (const secret of secrets) assert.ok(!lines.includes(secret), secret.slice(0, 12));
});
