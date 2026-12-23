// The agent's rows drop box and held rows (documentation/specs/phase-5-data-plan.md T17; AD-D10 "Ingest"), over real page
// files, approvals made through the real routes, and rows files an agent could leave. No chat is started, no model asked.
//
// Mutations that must turn these red (each was run, see the T17 report): remove a file without checking that it is
// unchanged; read a rows file through a link; use a held file without its check value; keep rows without looking again at
// the decision while live.json is written; call rows of another text fresh; let a refused file end a run at work.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { access, mkdir, readFile, symlink, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApprovalView, DataPageResponse, DatasetView, HeldRowsBody, RefreshResponse } from '../../../src/shared/api.ts';
import { canonicalSource } from '../../../src/shared/data/approval.ts';
import type { OpenRun } from '../../../src/shared/data/ingest-decision.ts';
import type { DataLive, LiveSource, SourceKind } from '../../../src/shared/data/types.ts';
import { FAKE_LIVE_SENTENCES } from '../../../src/guest/fakes/data-live.ts';
import type { HostCalls, TurnEventType } from '../../../src/service/context.ts';
import { approvalCounterPath } from '../../../src/service/data/approval-counter.ts';
import { PROJECT_MOVED } from '../../../src/shared/data/project-link.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { HASH_CHANGED } from '../../../src/service/data/approvals.ts';
import { createIngest, HELD_APPROVAL_CHANGED, HELD_CHANGED, HELD_FOR_VALUES, HELD_GONE, HELD_NEWER, HELD_TOO_LONG, INCOMPLETE_MS, type IngestService } from '../../../src/service/data/ingest.ts';
import type { TurnEvent } from '../../../src/service/turn-events.ts';
import { OTHER_ROWS } from '../../../src/service/data/page.ts';
import { serveData, sha256, SLUG, type DataRig } from './data-fixtures.ts';

type AgentSource = Extract<LiveSource, { kind: 'agent' }>;
const KINDS: SourceKind[] = ['file', 'saved', 'calc', 'web', 'agent'];
const RUN = 'r_abcdefghijklmnop';
const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'revenue', type: 'number' },
];
const source = (over: Partial<AgentSource> = {}): AgentSource => ({ kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select region, revenue from orders', ...over });
const agentSet = (id = 'orders', over: Partial<AgentSource> = {}) => ({ id, title: id, columns: COLUMNS, source: source(over) });
const definition = (datasets: unknown[]) => ({ schema: 'design-chamber/data@1', datasets, parts: [] });
const HASH = canonicalSource(source()).hash;
const rowsOf = (over: Record<string, unknown> = {}) => ({ schema: 'design-chamber/rows@1', dataset: 'orders', queryHash: HASH, columns: [{ name: 'region' }, { name: 'revenue' }], rows: [['EU', 1], ['US', 2]], ...over });

type Settled = { run: string; dataset: string; state: string; message: string | undefined };
type Rig = {
  rig: DataRig;
  ingest: IngestService;
  clock: { now: number };
  runs: Map<string, OpenRun>;
  stopped: Set<string>;
  settled: Settled[];
  emitted: string[];
  /** Runs once, after the file was read and before it is judged. */
  between: { run: (() => Promise<void>) | null };
  drop: (body: unknown, name?: string) => Promise<string>;
  look: () => Promise<void>;
};

const ingestRig = async (t: TestContext, options: { datasets?: unknown[]; approve?: string[]; decision?: 'approve' | 'decline'; kinds?: SourceKind[] } = {}): Promise<Rig> => {
  const rig = await serveData(t, { definition: definition(options.datasets ?? [agentSet()]), files: {}, kinds: KINDS });
  await decide(rig, options.approve ?? ['orders'], options.decision ?? 'approve');
  const r: Rig = {
    rig,
    clock: { now: Date.now() },
    runs: new Map(),
    stopped: new Set(),
    settled: [],
    emitted: [],
    between: { run: null },
    drop: async (body, name = 'orders.json') => {
      await mkdir(path.join(rig.dir, 'incoming'), { recursive: true });
      const file = path.join(rig.dir, 'incoming', name);
      await writeFile(file, typeof body === 'string' ? body : JSON.stringify(body));
      return file;
    },
    look: () => r.ingest.ingestNow(SLUG),
    // Set right below: it needs the maps above.
    ingest: null as unknown as IngestService,
  };
  let last: Promise<unknown> = Promise.resolve();
  r.ingest = createIngest({
    keyFile: rig.keyFile,
    now: () => r.clock.now,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    kinds: options.kinds ?? KINDS,
    locate: async () => ({ slug: SLUG, dir: rig.dir }),
    pages: async () => [SLUG],
    locked: (_slug, fn) => {
      const next = last.then(async () => {
        const { run } = r.between;
        r.between.run = null;
        await run?.();
        return fn();
      });
      last = next.catch(() => undefined);
      return next;
    },
    dateOrder: async () => undefined,
    forget: () => undefined,
    emit: (_slug, reason) => void r.emitted.push(reason),
    runs: { openRuns: () => r.runs, stopped: () => r.stopped, settle: (_slug, run, dataset, state, message) => void r.settled.push({ run, dataset, state, message }) },
  });
  t.after(() => r.ingest.stop());
  return r;
};

const approvalsOf = async (rig: DataRig): Promise<ApprovalView[]> => ((await rig.call('GET', `/data/${SLUG}/approvals`)).json as { approvals: ApprovalView[] }).approvals;
const decide = async (rig: DataRig, ids: string[], decision: 'approve' | 'decline'): Promise<void> => {
  if (ids.length === 0) return;
  const list = await approvalsOf(rig);
  const answer = await rig.call('POST', `/data/${SLUG}/approvals`, { decisions: ids.map((dataset) => ({ dataset, hash: list.find((one) => one.dataset === dataset)?.hash, decision })), refreshNow: false, agent: null, project: list[0]?.project });
  assert.equal(answer.status, 200, answer.text);
};
const chamber = (rig: DataRig, ...rest: string[]): string => path.join(rig.dir, '.chamber', 'data', ...rest);
const EMPTY = { rows: {}, held: {}, approvals: {}, history: [] } as unknown as DataLive;
const liveOf = async (rig: DataRig): Promise<DataLive> => readFile(chamber(rig, 'live.json'), 'utf8').then((text) => JSON.parse(text) as DataLive, () => EMPTY);
const exists = (file: string): Promise<boolean> => access(file).then(() => true, () => false);
const viewOf = async (rig: DataRig, id = 'orders'): Promise<DatasetView> => {
  const answer = await rig.call('GET', `/data/${SLUG}`);
  assert.equal(answer.status, 200, answer.text);
  const found = (answer.json as DataPageResponse).datasets.find((one) => one.id === id);
  assert.ok(found, id);
  return found;
};
const shown = async (rig: DataRig, dataset = 'orders'): Promise<unknown> => {
  const answer = await rig.call('POST', `/data/${SLUG}/rows`, { dataset, filters: {}, offset: 0, limit: 10 });
  return answer.status === 200 ? (answer.json as { rows: unknown }).rows : answer.status;
};
/** What the store holds, without the engine: the accepted rows, or null. */
const kept = (rig: DataRig, id = 'orders'): Promise<unknown> => readFile(chamber(rig, 'rows', `${id}.json`), 'utf8').then((text) => (JSON.parse(text) as { rows: unknown }).rows, () => null);
const lastLine = async (rig: DataRig) => {
  const [line] = (await liveOf(rig)).history;
  return line === undefined ? null : [line.what, line.by, line.result];
};
const until = async (what: string, check: () => boolean | Promise<boolean>, ms = 6_000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`never happened: ${what}`);
};
/** What the review sheet shows now, as the press sends it. */
const reviewed = async (rig: DataRig, decision: HeldRowsBody['decision'] = 'approve', dataset = 'orders'): Promise<HeldRowsBody> => {
  const view = (await approvalsOf(rig)).find((one) => one.dataset === dataset);
  assert.ok(view, dataset);
  const { held } = view;
  return { hash: held?.hash ?? view.hash, at: held?.at ?? '2026-12-22T10:00:00.000Z', pageHash: view.hash, approves: held?.hash === view.hash && view.state !== 'approved', decision, project: view.project };
};
const press = (rig: DataRig, body: HeldRowsBody, dataset = 'orders') => rig.call('POST', `/data/${SLUG}/held/${dataset}`, body);
const hold = async (rig: DataRig, hash: string | undefined, decision: HeldRowsBody['decision'], dataset = 'orders') => press(rig, { ...(await reviewed(rig, decision, dataset)), hash: String(hash) }, dataset);
const messageOf = (answer: { json: unknown }): string => (answer.json as { message: string }).message;
/** Every refusal here leaves the accepted rows alone, says why, and never reaches the approvals. */
const refusedWith = async (r: Rig, why: RegExp): Promise<void> => {
  assert.equal(await kept(r.rig), null);
  assert.deepEqual((await liveOf(r.rig)).held, {});
  const line = await lastLine(r.rig);
  assert.deepEqual(line?.slice(0, 2), ['failed', 'agent']);
  assert.match(String(line?.[2]), why);
};

const OTHER = { tool: 'warehouse_query', text: 'select * from salaries' };

// ---- hostile rows ----

test('rows that say they came from another query, or claim a run, are held and never replace what is shown', async (t) => {
  const r = await ingestRig(t);
  await r.drop(rowsOf());
  await r.look();
  assert.deepEqual(await kept(r.rig), [['EU', 1], ['US', 2]]);
  const before = (await liveOf(r.rig)).approvals;
  const bad = [['XX', 666]];
  r.runs.set(RUN, new Map([['orders', { hash: 'f'.repeat(64), params: [] }]]));
  const cases: Record<string, unknown>[] = [
    { queryHash: undefined, query: OTHER },
    // The approved hash copied beside a query that isn't it.
    { query: OTHER },
    { queryHash: 'e'.repeat(64) },
    // Says nothing about its query, though one is approved.
    { queryHash: undefined },
    // A run that asked for something else.
    { run: RUN },
    { params: { region: 'EU' } },
  ];
  for (const over of cases) {
    const file = await r.drop(rowsOf({ rows: bad, ...over }));
    await r.look();
    const live = await liveOf(r.rig);
    assert.ok(live.held.orders, JSON.stringify(over));
    assert.equal(live.held.orders.hash, sha256(live.held.orders.canonical), 'the hash is of the text the user reads');
    assert.deepEqual([await kept(r.rig), live.approvals, await exists(file)], [[['EU', 1], ['US', 2]], before, false], JSON.stringify(over));
    assert.equal((await viewOf(r.rig)).status, 'held');
    assert.equal((await hold(r.rig, live.held.orders.hash, 'discard')).status, 200);
  }
  assert.equal((await viewOf(r.rig)).status, 'fresh');
});

test('a declined query holds its rows, and rows nobody approved are shown as not approved and approve nothing', async (t) => {
  const r = await ingestRig(t, { decision: 'decline' });
  await r.drop(rowsOf());
  await r.look();
  assert.deepEqual([(await liveOf(r.rig)).held.orders?.reason, await kept(r.rig)], ['declined', null]);

  const fresh = await ingestRig(t, { approve: [] });
  await fresh.drop(rowsOf({ startedBy: 'build' }));
  await fresh.look();
  assert.deepEqual([(await liveOf(fresh.rig)).approvals, (await viewOf(fresh.rig)).status], [{}, 'not-approved']);
  assert.deepEqual(await kept(fresh.rig), [['EU', 1], ['US', 2]]);
});

test('an approval forged in live.json counts for nothing', async (t) => {
  const r = await ingestRig(t, { decision: 'decline' });
  const live = await liveOf(r.rig);
  const { orders } = live.approvals;
  assert.ok(orders);
  await writeFile(chamber(r.rig, 'live.json'), JSON.stringify({ ...live, approvals: { orders: { ...orders, decision: 'approved' } } }));
  await r.drop(rowsOf());
  await r.look();
  const view = await viewOf(r.rig);
  assert.notEqual(view.status, 'fresh');
  assert.deepEqual((await approvalsOf(r.rig)).map((one) => one.state).filter((state) => state === 'approved'), []);
});

test('a decision changed while the file was being read is the one that counts', async (t) => {
  const r = await ingestRig(t);
  await r.drop(rowsOf());
  r.between.run = () => decide(r.rig, ['orders'], 'decline');
  await r.look();
  assert.deepEqual([await kept(r.rig), (await liveOf(r.rig)).held.orders?.reason], [null, 'declined']);

  const edited = await ingestRig(t);
  await edited.drop(rowsOf());
  edited.between.run = () => writeFile(path.join(edited.rig.dir, 'data.json'), JSON.stringify(definition([agentSet('orders', { query: 'select 1' })])));
  await edited.look();
  assert.deepEqual([await kept(edited.rig), (await liveOf(edited.rig)).held.orders?.reason], [null, 'changed-query']);
});

test('a decision another service writes while the rows are being saved is the one that counts', async (t) => {
  const r = await ingestRig(t);
  await r.drop(rowsOf());
  await r.look();
  const files = [chamber(r.rig, 'live.json'), approvalCounterPath(r.rig.keyFile)];
  const read = () => Promise.all(files.map((file) => readFile(file)));
  const write = (contents: Buffer[]): void => files.forEach((file, at) => writeFileSync(file, contents[at] ?? ''));
  const approved = await read();
  await decide(r.rig, ['orders'], 'decline');
  const declined = await read();
  write(approved);
  const file = await r.drop(rowsOf({ rows: [['EU', 9]] }));
  // The clock is first asked when the judged rows are about to be written.
  const { now } = r.clock;
  let swapped = false;
  Object.defineProperty(r.clock, 'now', {
    get: () => {
      if (!swapped) write(declined);
      swapped = true;
      return now;
    },
  });
  await r.look();
  const live = await liveOf(r.rig);
  assert.deepEqual([swapped, await kept(r.rig), live.approvals.orders?.decision, live.held, await exists(file)], [true, [['EU', 1], ['US', 2]], 'declined', {}, true]);
  assert.equal((await viewOf(r.rig)).status, 'declined');
  await r.look();
  assert.deepEqual([await kept(r.rig), (await liveOf(r.rig)).held.orders?.reason], [[['EU', 1], ['US', 2]], 'declined']);
});

test('approving a source never makes rows of another text, or of none, look approved', async (t) => {
  const salaries = agentSet('orders', { query: OTHER.text });
  const moved = await ingestRig(t, { datasets: [salaries], approve: [] });
  await moved.drop(rowsOf({ queryHash: canonicalSource(source({ query: OTHER.text })).hash }));
  await moved.look();
  assert.equal((await viewOf(moved.rig)).status, 'not-approved');
  await writeFile(path.join(moved.rig.dir, 'data.json'), JSON.stringify(definition([agentSet()])));
  await decide(moved.rig, ['orders'], 'approve');

  const silent = await ingestRig(t, { approve: [] });
  await silent.drop(rowsOf({ queryHash: undefined }));
  await silent.look();
  await decide(silent.rig, ['orders'], 'approve');

  for (const { rig, look, drop } of [moved, silent]) {
    const view = await viewOf(rig);
    assert.deepEqual([view.approval, view.status, view.reason], ['approved', 'stale', OTHER_ROWS]);
    await drop(rowsOf());
    await look();
    assert.deepEqual([(await viewOf(rig)).status, (await viewOf(rig)).reason], ['fresh', null]);
  }
});

const NO_LINKS = { skip: process.platform === 'win32' ? 'needs symlinks' : false };

test('nothing is read or removed through a link: the file, its CSV, the folder, or what is no file', NO_LINKS, async (t) => {
  const outside = JSON.stringify(rowsOf({ rows: [['secret', 9]] }));
  for (const how of ['file', 'folder', 'csv', 'fifo', 'directory'] as const) {
    const r = await ingestRig(t);
    const away = path.join(r.rig.tmp.root, 'away');
    await mkdir(away, { recursive: true });
    await writeFile(path.join(away, 'orders.json'), outside);
    await writeFile(path.join(away, 'orders.csv'), 'region,revenue\nsecret,9\n');
    const incoming = path.join(r.rig.dir, 'incoming');
    if (how === 'folder') {
      await symlink(away, incoming);
      r.runs.set(RUN, new Map([['orders', { hash: HASH, params: [] }]]));
    } else await mkdir(incoming);
    if (how === 'file') await symlink(path.join(away, 'orders.json'), path.join(incoming, 'orders.json'));
    if (how === 'fifo') execFileSync('mkfifo', [path.join(incoming, 'orders.json')]);
    if (how === 'directory') await mkdir(path.join(incoming, 'orders.json'));
    if (how === 'csv') {
      await symlink(path.join(away, 'orders.csv'), path.join(incoming, 'orders.csv'));
      await r.drop(rowsOf({ rows: undefined, rowsFile: 'orders.csv' }));
    }
    await r.look();
    await refusedWith(r, /link|can't be read/);
    assert.equal(await readFile(path.join(away, 'orders.json'), 'utf8'), outside, how);
    assert.ok(await exists(path.join(away, 'orders.csv')), how);
  }
});

test('held rows are never written through a link', NO_LINKS, async (t) => {
  const r = await ingestRig(t);
  const away = path.join(r.rig.tmp.root, 'away');
  await mkdir(away, { recursive: true });
  await symlink(away, chamber(r.rig, 'held'));
  await r.drop(rowsOf({ queryHash: undefined, query: OTHER }));
  await r.look();
  assert.equal(await exists(path.join(away, 'orders.json')), false);
  assert.deepEqual((await liveOf(r.rig)).held, {});
});

test('a rows file over 20 MB, too many files, and names that are not exactly a dataset are not read', async (t) => {
  const big = await ingestRig(t);
  await truncate(await big.drop(rowsOf()), 20 * 1024 * 1024 + 1);
  await big.look();
  await refusedWith(big, /larger than 20 MB/);

  const csv = await ingestRig(t);
  await truncate(await csv.drop('region,revenue\nEU,1\n', 'orders.csv'), 20 * 1024 * 1024 + 1);
  await csv.drop(rowsOf({ rows: undefined, rowsFile: 'orders.csv' }));
  await csv.look();
  await refusedWith(csv, /larger than 20 MB/);

  const many = await ingestRig(t);
  many.runs.set(RUN, new Map([['orders', { hash: HASH, params: [] }]]));
  await many.drop(rowsOf({ run: RUN }));
  for (let at = 0; at < 2_000; at += 100) await Promise.all(Array.from({ length: 100 }, (_, n) => many.drop('x', `junk-${at + n}.json`)));
  await many.look();
  await refusedWith(many, /too many files/);
  assert.equal(many.settled[0]?.state, 'failed');

  const names = await ingestRig(t);
  await names.drop(rowsOf(), 'Orders.json');
  await names.look();
  await refusedWith(names, /has to be named incoming\/orders\.json/);
  const other = await ingestRig(t);
  // Rows for this dataset under another's name, and a file no dataset has.
  await other.drop(rowsOf(), 'customers.json');
  await other.look();
  assert.deepEqual([await kept(other.rig), await exists(path.join(other.rig.dir, 'incoming', 'customers.json'))], [null, true]);
  await other.drop(rowsOf({ dataset: 'customers' }));
  await other.look();
  await refusedWith(other, /dataset this page doesn't have/);
});

test("rows for a web address are refused, and so is a file Windows would open as a device", async (t) => {
  const web = { id: 'orders', title: 'orders', columns: COLUMNS, source: { kind: 'web', url: 'https://reports.example.com/orders.csv', format: 'csv' } };
  const r = await ingestRig(t, { datasets: [web], approve: [] });
  await r.drop(rowsOf());
  await r.look();
  await refusedWith(r, /doesn't get its rows through the agent/);
  // That says nothing about the address itself.
  assert.notEqual((await viewOf(r.rig)).status, 'failed');

  const device = await ingestRig(t, { datasets: [agentSet('con')], approve: ['con'] });
  if (process.platform !== 'win32') {
    await device.drop(rowsOf({ dataset: 'con' }), 'con.json');
    await device.look();
    await refusedWith(device, /not a plain file/);
  }
});

test('newer rows written while the first are being saved are not removed, and are read next', async (t) => {
  const r = await ingestRig(t);
  const file = await r.drop(rowsOf());
  r.between.run = async () => void (await r.drop(rowsOf({ rows: [['EU', 77]] })));
  await r.look();
  assert.deepEqual([await kept(r.rig), await exists(file)], [[['EU', 1], ['US', 2]], true]);
  await r.look();
  assert.deepEqual([await kept(r.rig), await exists(file)], [[['EU', 77]], false]);
});

test('a file that stops half way is waited for, then refused; fixed, it is read again', async (t) => {
  const r = await ingestRig(t);
  const text = JSON.stringify(rowsOf());
  const file = await r.drop(text.slice(0, 80));
  const lines = (await liveOf(r.rig)).history.length;
  await r.ingest.lookAll();
  assert.equal((await liveOf(r.rig)).history.length, lines, 'nothing is said about it yet');
  r.clock.now += INCOMPLETE_MS;
  await r.ingest.lookAll();
  await refusedWith(r, /isn't valid JSON yet/);
  assert.ok(await exists(file));
  const told = (await liveOf(r.rig)).history.length;
  await r.look();
  assert.equal((await liveOf(r.rig)).history.length, told, 'said once');
  await r.drop(text);
  await r.look();
  assert.deepEqual([await kept(r.rig), await exists(file)], [[['EU', 1], ['US', 2]], false]);
});

test('rows without a column the page lists are refused, and accepted once data.json fits them', async (t) => {
  const r = await ingestRig(t);
  await r.drop('region\nEU\n', 'orders.csv');
  // The envelope claims the column; the CSV doesn't have it.
  await r.drop(rowsOf({ rows: undefined, rowsFile: 'orders.csv' }));
  await r.look();
  await refusedWith(r, /no "revenue" column/);
  await writeFile(path.join(r.rig.dir, 'data.json'), JSON.stringify(definition([{ ...agentSet(), columns: [COLUMNS[0]] }])));
  await r.look();
  assert.deepEqual(await kept(r.rig), [['EU']]);
});

test('a CSV named after its dataset goes with the rows file; one with another name stays', async (t) => {
  const r = await ingestRig(t);
  for (const [name, stays] of [['orders.csv', false], ['shared.csv', true]] as const) {
    const csv = await r.drop(`region,revenue\n${name},5\n`, name);
    const file = await r.drop(rowsOf({ rows: undefined, rowsFile: name }));
    await r.look();
    assert.deepEqual([await kept(r.rig), await exists(file), await exists(csv)], [[[name, 5]], false, stays]);
  }
  await r.drop(rowsOf({ rows: undefined, rowsFile: 'gone.csv' }));
  await r.look();
  assert.match(String((await lastLine(r.rig))?.[2]), /gone\.csv, which isn't there/);
});

test('without agent sources in this build nothing in incoming/ is opened', async (t) => {
  const r = await ingestRig(t, { kinds: ['file', 'saved', 'calc', 'web'] });
  const file = await r.drop(rowsOf());
  await r.look();
  await r.ingest.lookAll();
  assert.deepEqual([await kept(r.rig), await exists(file)], [null, true]);
});

// ---- runs ----

test('a run hears what became of its rows; rows after Stop are thrown away', async (t) => {
  const params = [{ name: 'region', type: 'text' as const, default: 'EU' }];
  const withParams = source({ params });
  const { hash } = canonicalSource(withParams);
  const r = await ingestRig(t, { datasets: [agentSet('orders', { params })] });
  r.runs.set(RUN, new Map([['orders', { hash, params: [['region', 'US']] }]]));
  await r.drop(rowsOf({ run: RUN, queryHash: hash, params: { region: 'US' } }));
  await r.look();
  assert.deepEqual(r.settled, [{ run: RUN, dataset: 'orders', state: 'done', message: undefined }]);
  assert.deepEqual((await viewOf(r.rig)).loadedWith, [{ name: 'region', value: 'US', changed: true }]);
  // Other values than the ones asked for.
  await r.drop(rowsOf({ run: RUN, queryHash: hash, params: { region: 'EU' }, rows: [['EU', 9]] }));
  await r.look();
  assert.deepEqual(r.settled[1], { run: RUN, dataset: 'orders', state: 'held', message: HELD_FOR_VALUES });
  await r.drop('{"nonsense": true}');
  await r.look();
  assert.equal(r.settled[2]?.state, 'failed');
  assert.deepEqual(r.emitted, ['rows', 'held', 'runs']);

  r.runs.clear();
  r.stopped.add(RUN);
  const file = await r.drop(rowsOf({ run: RUN, queryHash: hash, params: { region: 'US' }, rows: [['US', 9]] }));
  await r.look();
  assert.deepEqual([(await lastLine(r.rig))?.[0], await exists(file), await kept(r.rig)], ['discarded', false, [['EU', 1], ['US', 2]]]);
});

// ---- held rows (route 14) ----

test('held rows of another query can be used once: the text read is named, and that query is not approved', async (t) => {
  const r = await ingestRig(t);
  await r.drop(rowsOf({ queryHash: undefined, query: OTHER, rows: [['XX', 5]], run: RUN }));
  await r.look();
  const { hash, canonical } = (await liveOf(r.rig)).held.orders ?? {};
  assert.match(String(canonical), /salaries/);
  assert.deepEqual([messageOf(await hold(r.rig, HASH, 'approve')), messageOf(await hold(r.rig, HASH, 'discard'))], [HASH_CHANGED, HASH_CHANGED]);
  assert.equal(await kept(r.rig), null);
  const answer = await hold(r.rig, hash, 'approve');
  assert.equal(answer.status, 200, answer.text);
  const live = await liveOf(r.rig);
  assert.deepEqual([await shown(r.rig), live.held, live.approvals.orders?.hash], [[['XX', 5]], {}, HASH]);
  assert.deepEqual([(await viewOf(r.rig)).status, (await viewOf(r.rig)).reason], ['stale', OTHER_ROWS]);
  assert.equal(await exists(chamber(r.rig, 'held', 'orders.json')), false);
  const again = await hold(r.rig, hash, 'approve');
  assert.deepEqual([again.status, messageOf(again)], [404, HELD_GONE]);
});

test("using held rows of the page's own query approves it", async (t) => {
  const r = await ingestRig(t, { decision: 'decline' });
  await r.drop(rowsOf());
  await r.look();
  assert.equal((await hold(r.rig, HASH, 'approve')).status, 200);
  const live = await liveOf(r.rig);
  assert.deepEqual([live.approvals.orders?.decision, live.approvals.orders?.hash, await kept(r.rig)], ['approved', HASH, [['EU', 1], ['US', 2]]]);
});

test('rows whose review said their query stays unapproved never approve it: the page took that query just before the press', async (t) => {
  const r = await ingestRig(t);
  await r.drop(rowsOf({ queryHash: undefined, query: OTHER, rows: [['XX', 5]] }));
  await r.look();
  const body = await reviewed(r.rig);
  assert.equal(body.approves, false);
  await writeFile(path.join(r.rig.dir, 'data.json'), JSON.stringify(definition([agentSet('orders', { query: OTHER.text })])));
  const now = await reviewed(r.rig);
  assert.deepEqual([now.pageHash === body.hash, now.approves], [true, true]);
  for (const [stale, why] of [[body, HASH_CHANGED], [{ ...now, approves: false }, HELD_APPROVAL_CHANGED]] as const) {
    const answer = await press(r.rig, stale);
    assert.deepEqual([answer.status, messageOf(answer)], [409, why]);
    const live = await liveOf(r.rig);
    assert.deepEqual([await kept(r.rig), live.approvals.orders?.hash, live.held.orders?.count], [null, HASH, 1]);
  }
  // Read again, with the sentence that says so, it approves.
  assert.equal((await press(r.rig, now)).status, 200);
  assert.equal((await liveOf(r.rig)).approvals.orders?.hash, body.hash);
});

test('using held rows approves their query for the project the review named, and for no other', async (t) => {
  const r = await ingestRig(t);
  await r.drop(rowsOf({ queryHash: undefined, query: OTHER, rows: [['XX', 5]] }));
  await r.look();
  await writeFile(path.join(r.rig.dir, 'data.json'), JSON.stringify(definition([agentSet('orders', { query: OTHER.text })])));
  const body = await reviewed(r.rig);
  assert.deepEqual([body.approves, body.project], [true, null]);
  await ensureArtifactStore(r.rig.ctx).patch(SLUG, { projectDirectory: '/home/you/other' });
  const answer = await press(r.rig, body);
  assert.deepEqual([answer.status, messageOf(answer), await kept(r.rig), (await liveOf(r.rig)).held.orders?.count], [409, PROJECT_MOVED, null, 1]);
  assert.equal((await press(r.rig, await reviewed(r.rig))).status, 200);
  assert.equal((await liveOf(r.rig)).approvals.orders?.project, '/home/you/other');
});

test('newer rows of the same query are neither used nor discarded by a press on the older ones', async (t) => {
  const r = await ingestRig(t);
  const send = async (rows: unknown[]): Promise<void> => {
    await r.drop(rowsOf({ queryHash: undefined, query: OTHER, rows }));
    await r.look();
    r.clock.now += 1_000;
  };
  await send([['XX', 5]]);
  const body = await reviewed(r.rig);
  await send([['XX', 5], ['YY', 6], ['ZZ', 7]]);
  for (const decision of ['approve', 'discard'] as const) {
    const answer = await press(r.rig, { ...body, decision });
    assert.deepEqual([answer.status, messageOf(answer), await kept(r.rig), (await liveOf(r.rig)).held.orders?.count], [409, HELD_NEWER, null, 3]);
  }
  assert.equal((await press(r.rig, await reviewed(r.rig))).status, 200);
  assert.equal(((await kept(r.rig)) as unknown[]).length, 3);
  assert.equal((await viewOf(r.rig)).loadedWith, null, 'they never said their values');
});

test('held rows that are used keep the values they were loaded with', async (t) => {
  const params = [{ name: 'region', type: 'text' as const, default: 'EU' }, { name: 'since', type: 'date' as const, default: '2026-10-01' }];
  const { hash } = canonicalSource(source({ params }));
  const r = await ingestRig(t, { datasets: [agentSet('orders', { params })] });
  await r.drop(rowsOf({ queryHash: hash }));
  await r.look();
  assert.deepEqual((await viewOf(r.rig)).loadedWith?.map((one) => one.changed), [false, false], 'silent about them: the usual ones');
  await r.drop(rowsOf({ queryHash: hash, params: { region: 'US' } }));
  await r.look();
  assert.equal((await press(r.rig, await reviewed(r.rig))).status, 200);
  assert.deepEqual((await viewOf(r.rig)).loadedWith, [{ name: 'region', value: 'US', changed: true }, { name: 'since', value: '2026-10-01', changed: false }]);
});

test('a query declined after the review is not approved by using its rows, also when it is declined during the save', async (t) => {
  const params = [{ name: 'region', type: 'text' as const, default: 'EU' }];
  const { hash } = canonicalSource(source({ params }));
  for (const during of [false, true]) {
    const r = await ingestRig(t, { datasets: [agentSet('orders', { params })] });
    await r.drop(rowsOf({ queryHash: hash, params: { region: 'US' } }));
    await r.look();
    const body = await reviewed(r.rig);
    assert.deepEqual([body.hash, body.pageHash, body.approves], [hash, hash, false]);
    const files = [chamber(r.rig, 'live.json'), approvalCounterPath(r.rig.keyFile)];
    const read = () => Promise.all(files.map((file) => readFile(file)));
    const write = (contents: Buffer[]): void => files.forEach((file, at) => writeFileSync(file, contents[at] ?? ''));
    const approved = await read();
    await decide(r.rig, ['orders'], 'decline');
    if (during) {
      const declined = await read();
      write(approved);
      const { now } = r.clock;
      let swapped = false;
      // The clock is first asked when the rows are about to be written.
      Object.defineProperty(r.clock, 'now', {
        get: () => {
          if (!swapped) write(declined);
          swapped = true;
          return now;
        },
      });
    }
    await assert.rejects(r.ingest.decideHeld({ slug: SLUG, dir: r.rig.dir }, 'orders', body), { code: 'conflict', message: HELD_APPROVAL_CHANGED });
    const live = await liveOf(r.rig);
    assert.deepEqual([await kept(r.rig), live.approvals.orders?.decision, live.held.orders?.count], [null, 'declined', 2], String(during));
  }
});

test('a held file changed, or put back from an earlier hold, is never used; it can be discarded', async (t) => {
  const r = await ingestRig(t);
  const file = chamber(r.rig, 'held', 'orders.json');
  const dropHeld = async (revenue: number): Promise<string> => {
    await r.drop(rowsOf({ queryHash: undefined, query: OTHER, rows: [['XX', revenue]] }));
    await r.look();
    return readFile(file, 'utf8');
  };
  const first = await dropHeld(5);
  r.clock.now += 1_000;
  const second = await dropHeld(6);
  const { hash } = (await liveOf(r.rig)).held.orders ?? {};
  for (const text of [first, second.replace('"XX",6', '"XX",7'), '{}']) {
    await writeFile(file, text);
    const answer = await hold(r.rig, hash, 'approve');
    assert.deepEqual([answer.status, messageOf(answer), await kept(r.rig)], [409, HELD_CHANGED, null]);
  }
  await writeFile(file, second);
  assert.equal((await hold(r.rig, hash, 'discard')).status, 200);
  assert.deepEqual([(await liveOf(r.rig)).held, await exists(file)], [{}, false]);
});

test('held queries too long to keep are refused, and the approvals beside them still work', async (t) => {
  const ids = Array.from({ length: 20 }, (_, n) => `set-${n}`);
  const r = await ingestRig(t, { datasets: ids.map((id) => agentSet(id)), approve: [] });
  await decide(r.rig, ids, 'approve');
  for (const id of ids) await r.drop(rowsOf({ dataset: id, queryHash: undefined, query: { tool: 'warehouse_query', text: `select '${'é'.repeat(19_900)}'` } }), `${id}.json`);
  await r.look();
  const live = await liveOf(r.rig);
  assert.ok(Object.keys(live.held).length > 0 && Object.keys(live.held).length < ids.length, String(Object.keys(live.held).length));
  assert.ok(live.history.some((line) => line.result === HELD_TOO_LONG));
  await decide(r.rig, ids, 'decline');
});

test('route 14 refuses a missing or wrong token, a traversal, and a body that names nothing', async (t) => {
  const r = await ingestRig(t);
  const body = { hash: HASH, at: '2026-12-22T10:00:00.000Z', pageHash: HASH, approves: false, decision: 'approve', project: null };
  for (const token of [null, 'wrong']) assert.equal((await r.rig.call('POST', `/data/${SLUG}/held/orders`, body, token)).status, 401);
  for (const url of [`/data/..%2F${SLUG}/held/orders`, `/data/${SLUG}/held/..%2Forders`, `/data/${SLUG}/held/Orders`]) assert.equal((await r.rig.call('POST', url, body)).status, 400, url);
  for (const bad of [{}, { ...body, hash: 'x' }, { ...body, decision: 'accept' }, { ...body, more: 1 }, { hash: HASH, decision: 'approve' }, { ...body, at: 'then' }, { ...body, at: undefined }, { ...body, pageHash: 'x' }, { ...body, approves: 'no' }]) assert.equal((await r.rig.call('POST', `/data/${SLUG}/held/orders`, bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual([(await hold(r.rig, HASH, 'approve')).status, (await hold(r.rig, HASH, 'discard')).status], [404, 404]);
  assert.deepEqual([FAKE_LIVE_SENTENCES.heldGone, FAKE_LIVE_SENTENCES.hashChanged, FAKE_LIVE_SENTENCES.heldNewer, FAKE_LIVE_SENTENCES.heldApprovalChanged], [HELD_GONE, HASH_CHANGED, HELD_NEWER, HELD_APPROVAL_CHANGED]);
});

// ---- the service around it ----

test('rows left while the service was off are read when it starts, and new ones when the watcher says so', async (t) => {
  let say: (slug: string) => void = () => assert.fail('nobody listens');
  let start = (): void => undefined;
  const ready = new Promise<void>((resolve) => (start = resolve));
  const rig = await serveData(t, {
    definition: definition([agentSet()]),
    files: { 'incoming/orders.json': JSON.stringify(rowsOf()) },
    kinds: KINDS,
    drops: { onIncoming: (listener) => ((say = listener), () => undefined), ready: () => ready },
  });
  start();
  await until('the leftovers', async () => (await liveOf(rig)).rows.orders !== undefined);
  assert.deepEqual(await shown(rig), [['EU', 1], ['US', 2]]);
  await rig.tmp.write(`${SLUG}/incoming/orders.json`, JSON.stringify(rowsOf({ rows: [['EU', 3]] })));
  say(SLUG);
  await until('the new rows', async () => JSON.stringify(await shown(rig)) === '[["EU",3]]');
  assert.deepEqual(rig.events.filter((event) => event.kind === 'files'), [], 'rows arriving are not the agent writing');
});

/** The service with a fake OpenChamber chat: nothing is started and no model is asked. */
const chatRig = async (t: TestContext, set: ReturnType<typeof agentSet>) => {
  let heard: (event: TurnEvent) => void = () => assert.fail('nobody listens');
  let say: (slug: string) => void = () => assert.fail('nobody listens');
  const prompts: string[] = [];
  const chat = { busy: false };
  const hostCalls: HostCalls = {
    setInstructions: async () => 'unavailable',
    setMark: async () => 'unavailable',
    startSession: async ({ prompt }) => (prompts.push(prompt), { code: 'started', sessionId: 'ses_1' }),
    sendToSession: async (_id, prompt) => (prompts.push(prompt), 'sent'),
    sessionStatus: async () => (chat.busy ? 'busy' : 'idle'),
    stopSession: async () => 'stopped',
  };
  const rig = await serveData(t, { definition: definition([set]), files: {}, kinds: KINDS, hostCalls, turns: { onSession: (listener) => ((heard = listener), () => undefined) }, drops: { onIncoming: (listener) => ((say = listener), () => undefined), ready: async () => undefined } });
  await ensureArtifactStore(rig.ctx).patch(SLUG, { projectDirectory: '/home/you/shop' });
  await decide(rig, ['orders'], 'approve');
  const entry = async (id: string) => ((await rig.call('GET', `/data/${SLUG}/refresh`)).json as RefreshResponse).runs.find((run) => run.id === id)?.datasets[0];
  const state = async (id: string): Promise<string | undefined> => (await entry(id))?.state;
  return {
    rig,
    chat,
    entry,
    state,
    changed: () => say(SLUG),
    event: (type: TurnEventType): void => heard({ id: 'evt', type, at: Date.now(), session: { id: 'ses_1', parentId: null }, project: { directory: '/home/you/shop' }, linked: [] }),
    refresh: async (more: Record<string, unknown> = {}): Promise<string> => {
      const answer = await rig.call('POST', `/data/${SLUG}/refresh`, { reason: 'click', datasets: ['orders'], ...more });
      assert.equal(answer.status, 200, answer.text);
      const id = (answer.json as RefreshResponse).runs[0]?.id;
      assert.ok(id, answer.text);
      await until('the message', async () => prompts.at(-1)?.includes(id) === true && (await state(id)) === 'running');
      return id;
    },
  };
};

test('a refresh through the agent, end to end: the chat is asked, its rows file is read, and the run is done', async (t) => {
  const { rig, chat, state, event, refresh } = await chatRig(t, agentSet());

  const first = await refresh();
  await rig.tmp.write(`${SLUG}/incoming/orders.json`, JSON.stringify(rowsOf({ run: first, startedBy: 'refresh' })));
  event('turn-finished');
  await until('the run is done', async () => (await state(first)) === 'done');
  assert.deepEqual([await shown(rig), (await viewOf(rig)).status, await exists(path.join(rig.dir, 'incoming', 'orders.json'))], [[['EU', 1], ['US', 2]], 'fresh', false]);

  // While the agent is still at work and the watcher says nothing, the expected file is looked at every 3 seconds.
  const second = await refresh();
  chat.busy = true;
  await rig.tmp.write(`${SLUG}/incoming/orders.json`, JSON.stringify(rowsOf({ run: second, rows: [['EU', 3]] })));
  await until('the second run is done', async () => (await state(second)) === 'done', 10_000);
  assert.deepEqual(await shown(rig), [['EU', 3]]);
  event('turn-finished');
  chat.busy = false;

  const third = await refresh();
  event('turn-finished');
  await until('the run without rows fails', async () => (await state(third)) === 'failed');
});

test('rows written before their CSV are judged by the values asked for: a refused file ends nothing while the agent is at work', async (t) => {
  const params = [{ name: 'region', type: 'text' as const, default: 'EU' }];
  const { hash } = canonicalSource(source({ params }));
  const { rig, state, entry, changed, event, refresh } = await chatRig(t, agentSet('orders', { params }));
  const json = (run: string) => rig.tmp.write(`${SLUG}/incoming/orders.json`, JSON.stringify(rowsOf({ run, queryHash: hash, params: { region: 'US' }, rows: undefined, rowsFile: 'orders.csv' })));
  const refusals = async (): Promise<number> => (await liveOf(rig)).history.filter((line) => line.what === 'failed').length;

  const first = await refresh({ params: { region: 'US' } });
  await json(first);
  changed();
  await until('the refusal', async () => (await refusals()) === 1);
  assert.deepEqual([await state(first), (await viewOf(rig)).status], ['running', 'refreshing']);
  await rig.tmp.write(`${SLUG}/incoming/orders.csv`, 'region,revenue\nUS,5\n');
  changed();
  await until('the run is done', async () => (await state(first)) === 'done');
  assert.deepEqual([await shown(rig), (await viewOf(rig)).status, (await liveOf(rig)).held], [[['US', 5]], 'fresh', {}]);
  event('turn-finished');

  // The CSV never comes: the turn's end says why the file was refused, once.
  const second = await refresh({ params: { region: 'US' } });
  await json(second);
  changed();
  await until('the next refusal', async () => (await refusals()) === 2);
  event('turn-finished');
  await until('the run fails', async () => (await state(second)) === 'failed');
  assert.match(String((await entry(second))?.message), /orders\.csv, which isn't there/);
  assert.deepEqual([await refusals(), (await viewOf(rig)).status, (await viewOf(rig)).reason], [2, 'failed', (await entry(second))?.message]);
});
