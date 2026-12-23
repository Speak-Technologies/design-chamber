// Certified queries and Duplicate (documentation/specs/phase-5-data-plan.md T19), through the real routes and files.
// "Certified" is a label and nothing else: a certified query still needs the user's approval. A copy of a page holds no
// approval unless the user asked to keep them, and then only ones this service signed again for the new name.
//
// Mutations that must turn these red: let a certified hash count as approved; follow a link in the certified folder;
// copy live.json as it is instead of signing it for the new name; keep approvals when the box isn't ticked.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DataApprovalsResponse, DataPageResponse, DuplicateDataResponse, RefreshResponse } from '../../../src/shared/api.ts';
import type { DataLive } from '../../../src/shared/data/types.ts';
import { acceptRows, type RowsTable } from '../../../src/service/data/accept-rows.ts';
import { updateLive } from '../../../src/service/data/live.ts';
import { serveData, SLUG, snapshot, type DataRig } from './data-fixtures.ts';

const QUERY = 'select region, sum(revenue) as revenue\nfrom orders\ngroup by region';
const PARAM = { name: 'since', type: 'date', min: '2026-01-01', default: '2026-10-01' };
const AGENT = { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: QUERY, params: [PARAM] };
const COLUMNS = [
  { name: 'region', type: 'text' },
  { name: 'revenue', type: 'number' },
];
const definition = (source: Record<string, unknown> = AGENT) => ({ schema: 'design-chamber/data@1', datasets: [{ id: 'orders', title: 'Orders', columns: COLUMNS, source }], parts: [] });
const certifiedFile = (over: Record<string, unknown> = {}): string => {
  const { kind: _kind, ...source } = AGENT;
  return JSON.stringify({ schema: 'design-chamber/certified-query@1', title: 'Revenue by region', ...source, ...over });
};

const project = async (t: TestContext): Promise<{ dir: string; folder: string }> => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'dc-certified-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = path.join(base, 'acme-app');
  const folder = path.join(dir, '.design-chamber', 'certified-queries');
  await mkdir(folder, { recursive: true });
  return { dir, folder };
};

const stateOf = (projectDirectory: string | null, more: Record<string, unknown> = {}) => ({ version: 1, type: 'data', created: '2026-12-01T10:00:00.000Z', brief: 'Sales', sessionId: 'chat-main', projectDirectory, comments: [], ...more });

const rig = async (t: TestContext, projectDirectory: string | null, source: Record<string, unknown> = AGENT): Promise<DataRig & { started: unknown[] }> => {
  const started: unknown[] = [];
  const record = async (input: unknown): Promise<never> => {
    started.push(input);
    throw new Error('no chat in this test');
  };
  const made = await serveData(t, {
    definition: definition(source),
    files: {},
    kinds: ['file', 'saved', 'calc', 'agent'],
    hostCalls: { startSession: record, sendToSession: record, sessionStatus: record, stopSession: record } as never,
  });
  await made.tmp.write(`${SLUG}/.chamber/artifact-state.json`, stateOf(projectDirectory));
  return { ...made, started };
};

const page = async (r: DataRig, slug = SLUG): Promise<DataPageResponse> => {
  const answer = await r.call('GET', `/data/${slug}`);
  assert.equal(answer.status, 200, answer.text);
  return answer.json as DataPageResponse;
};
const certifiedIn = async (r: DataRig): Promise<string | null | undefined> => (await page(r)).datasets[0]?.certifiedIn;
const stateIn = async (r: DataRig, slug = SLUG): Promise<string | undefined> => ((await r.call('GET', `/data/${slug}/approvals`)).json as DataApprovalsResponse).approvals[0]?.state;
const approve = async (r: DataRig): Promise<void> => {
  const list = (await r.call('GET', `/data/${SLUG}/approvals`)).json as DataApprovalsResponse;
  const answer = await r.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: 'orders', hash: list.approvals[0]?.hash, decision: 'approve' }], refreshNow: false, agent: null });
  assert.equal(answer.status, 200, answer.text);
};

// ---- certified ----

test('certified: a matching query is labelled with the project and still needs approving', async (t) => {
  const made = await project(t);
  await writeFile(path.join(made.folder, 'revenue.json'), certifiedFile({ query: `${QUERY.replaceAll('\n', '  \r\n')}\n` }));
  const r = await rig(t, made.dir);
  const view = (await page(r)).datasets[0];
  assert.equal(view?.certifiedIn, 'acme-app');
  assert.equal(view?.approval, 'none');
  assert.equal(view?.status, 'not-approved');
  assert.equal(await stateIn(r), 'pending');
  const refreshed = (await r.call('POST', `/data/${SLUG}/refresh`, { datasets: 'all', reason: 'click', agent: null })).json as RefreshResponse;
  assert.deepEqual(refreshed.runs, []);
  assert.deepEqual(r.started, []);
});

test('certified: any change drops the label, and a missing folder says nothing', async (t) => {
  const made = await project(t);
  const r = await rig(t, made.dir);
  for (const over of [{ query: `${QUERY} limit 1` }, { tool: 'other' }, { params: [{ ...PARAM, default: '2026-11-01' }] }, { schema: 'design-chamber/certified-query@2' }, { params: 'no' }]) {
    await writeFile(path.join(made.folder, 'revenue.json'), certifiedFile(over));
    assert.equal(await certifiedIn(r), null, JSON.stringify(over));
  }
  await rm(path.join(made.dir, '.design-chamber'), { recursive: true });
  const view = await page(r);
  assert.equal(view.datasets[0]?.certifiedIn, null);
  assert.deepEqual(view.warnings.map((warning) => warning.code), ['data-source-not-shipped']);
});

test('certified: links are not followed, big files and files past 200 are not read, and nothing inside the designs folder counts', async (t) => {
  const made = await project(t);
  const elsewhere = await project(t);
  await writeFile(path.join(elsewhere.folder, 'revenue.json'), certifiedFile());
  const r = await rig(t, made.dir);
  await symlink(path.join(elsewhere.folder, 'revenue.json'), path.join(made.folder, 'linked.json'));
  assert.equal(await certifiedIn(r), null, 'a linked file');
  await rm(made.folder, { recursive: true });
  await symlink(elsewhere.folder, made.folder);
  assert.equal(await certifiedIn(r), null, 'a linked folder');
  await rm(made.folder);
  await mkdir(made.folder);
  await writeFile(path.join(made.folder, 'big.json'), certifiedFile({ title: 'x'.repeat(64 * 1024) }));
  assert.equal(await certifiedIn(r), null, 'over 64 KiB');
  for (let n = 0; n < 200; n += 1) await writeFile(path.join(made.folder, `a${String(n).padStart(3, '0')}.json`), '{}');
  await writeFile(path.join(made.folder, 'z.json'), certifiedFile());
  assert.equal(await certifiedIn(r), null, 'file 201');
  // A "project" that is the page itself, which the agent writes to.
  await r.tmp.write(`${SLUG}/.design-chamber/certified-queries/revenue.json`, certifiedFile());
  await r.tmp.write(`${SLUG}/.chamber/artifact-state.json`, stateOf(r.dir));
  assert.equal(await certifiedIn(r), null, 'inside the designs folder');
});

// ---- duplicate ----

const TABLE = { columns: COLUMNS, store: { rowCount: 1, value: (_row: number, column: number) => (column === 0 ? 'EU' : 5) } } as unknown as RowsTable;

/** An approved page with loaded rows, a refresh chat, a comment, a version, an incoming file and a link out. */
const full = async (t: TestContext) => {
  const r = await rig(t, null);
  await approve(r);
  const deps = { keyFile: r.keyFile, now: Date.now, log: r.ctx.log };
  const hash = ((await r.call('GET', `/data/${SLUG}/approvals`)).json as DataApprovalsResponse).approvals[0]?.hash ?? null;
  await acceptRows(deps, { slug: SLUG, dir: r.dir }, 'orders', TABLE, { by: 'agent', hash, run: null, startedBy: null, verified: null, history: 'agent', params: { since: '2026-11-01' } });
  await updateLive(deps, SLUG, r.dir, 'chat', (draft) => {
    draft.refreshChat = { sessionId: 'chat-refresh', startedAt: '2026-12-01T10:00:00.000Z' };
    draft.settings.refreshOnOpen = true;
    return true;
  });
  const comment = { id: 'c1', text: 'secret note', status: 'open', created: '2026-12-01T10:00:00.000Z', anchor: null };
  await r.tmp.write(`${SLUG}/.chamber/artifact-state.json`, stateOf(null, { comments: [comment] }));
  await r.tmp.write(`${SLUG}/sources/sales.csv`, 'a,b\n1,2\n');
  await r.tmp.write(`${SLUG}/saved/notes.json`, '{}');
  await r.tmp.write(`${SLUG}/incoming/orders.json`, '{}');
  await r.tmp.write(`${SLUG}/.versions/index.json`, '{}');
  await r.tmp.write(`${SLUG}/.chamber/data/held/orders.json`, '{}');
  const outside = await project(t);
  await writeFile(path.join(outside.folder, 'private.txt'), 'private');
  await symlink(path.join(outside.folder, 'private.txt'), path.join(r.dir, 'sources', 'link.txt'));
  await symlink(outside.folder, path.join(r.dir, 'linked-folder'));
  return r;
};

const duplicate = async (r: DataRig, body: Record<string, unknown>): Promise<string> => {
  const answer = await r.call('POST', `/data/${SLUG}/duplicate`, body);
  assert.equal(answer.status, 200, answer.text);
  return (answer.json as DuplicateDataResponse).slug;
};
const filesOf = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true, recursive: true })).filter((entry) => !entry.isDirectory()).map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();
const liveOf = async (r: DataRig, slug: string): Promise<DataLive> => JSON.parse(await readFile(path.join(r.tmp.root, slug, '.chamber/data/live.json'), 'utf8')) as DataLive;

test('duplicate: the copy holds the data and no approval, comment, version, incoming file, refresh chat or link', async (t) => {
  const r = await full(t);
  const before = await snapshot(r.dir);
  const slug = await duplicate(r, { title: 'Sales copy', keepApprovals: false });
  assert.equal(slug, 'sales-copy');
  assert.deepEqual(await snapshot(r.dir), before);
  const copy = path.join(r.tmp.root, slug);
  assert.deepEqual(await filesOf(copy), ['.chamber/artifact-state.json', '.chamber/data/live.json', '.chamber/data/rows/orders.json', 'artifact.json', 'data.json', 'saved/notes.json', 'sources/sales.csv']);
  const view = await page(r, slug);
  assert.equal(view.title, 'Sales copy');
  assert.equal(view.datasets[0]?.rows, 1);
  assert.equal(view.datasets[0]?.status, 'not-approved');
  assert.equal(view.settings.refreshOnOpen, false);
  assert.deepEqual(view.warnings.map((warning) => warning.code), ['data-source-not-shipped']);
  assert.equal(await stateIn(r, slug), 'pending');
  const live = await liveOf(r, slug);
  assert.deepEqual({ ...live.approvals }, {});
  assert.equal(live.refreshChat, null);
  const state = JSON.parse(await readFile(path.join(copy, '.chamber/artifact-state.json'), 'utf8')) as { comments: unknown[]; sessionId: string | null };
  assert.deepEqual(state.comments, []);
  assert.equal(state.sessionId, null);
  assert.deepEqual((await readdir(r.tmp.root)).filter((name) => name.startsWith('.duplicat')), []);
  assert.ok(r.events.some((event) => event.kind === 'added' && event.slug === slug));
});

test('duplicate: kept approvals are signed for the new name, and a second copy gets its own', async (t) => {
  const r = await full(t);
  const slug = await duplicate(r, { title: 'Sales copy', keepApprovals: true });
  assert.equal(await stateIn(r, slug), 'approved');
  const view = await page(r, slug);
  assert.equal(view.datasets[0]?.status, 'fresh');
  assert.equal(view.settings.refreshOnOpen, true);
  assert.deepEqual(view.datasets[0]?.loadedWith, [{ name: 'since', value: '2026-11-01', changed: true }]);
  assert.notEqual((await liveOf(r, slug)).mac, (await liveOf(r, SLUG)).mac);
  assert.equal(await duplicate(r, { title: 'Sales copy', keepApprovals: false }), 'sales-copy-2');
  assert.equal(await stateIn(r, 'sales-copy-2'), 'pending');
  assert.deepEqual((await page(r, 'sales-copy-2')).datasets[0]?.loadedWith, view.datasets[0]?.loadedWith);
  assert.equal(await stateIn(r), 'approved');
});

test('duplicate: an approval the agent wrote into live.json is not copied', async (t) => {
  const r = await full(t);
  const live = await liveOf(r, SLUG);
  await r.tmp.write(`${SLUG}/.chamber/data/live.json`, { ...live, seq: live.seq + 1 });
  const slug = await duplicate(r, { title: 'Forged', keepApprovals: true });
  assert.equal(await stateIn(r, slug), 'pending');
});

test('duplicate: a bad body, a missing token and a path out of the folder are refused, and nothing is made', async (t) => {
  const r = await rig(t, null);
  const before = await snapshot(r.tmp.root);
  for (const body of [{}, { title: '  ', keepApprovals: false }, { title: 'x' }, { title: 'x', keepApprovals: 'yes' }, { title: 'x', keepApprovals: false, slug: 'y' }]) {
    assert.equal((await r.call('POST', `/data/${SLUG}/duplicate`, body)).status, 400, JSON.stringify(body));
  }
  const good = { title: 'x', keepApprovals: false };
  assert.equal((await r.call('POST', `/data/${SLUG}/duplicate`, good, null)).status, 401);
  assert.equal((await r.call('POST', `/data/${SLUG}/duplicate`, good, 'wrong')).status, 401);
  assert.ok((await r.call('POST', '/data/..%2Foutside/duplicate', good)).status >= 400);
  assert.deepEqual(await snapshot(r.tmp.root), before);
});
