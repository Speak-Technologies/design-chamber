// QA: a take-back the user made has to count even when live.json was moved aside, damaged or swapped for an older copy
// with the same number at that moment, and when two services change the page at once (phase-5-data-plan.md §5.2).

import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DataApprovalsResponse, DataPageResponse } from '../../../src/shared/api.ts';
import { approvalCounterPath, readApprovalCounter } from '../../../src/service/data/approval-counter.ts';
import { readPageLive, updateLive } from '../../../src/service/data/live.ts';
import { serveData, sha256, SLUG, type DataRig } from './data-fixtures.ts';

const COLUMNS = [{ name: 'region', type: 'text' }];
const set = (id: string, query: string) => ({ id, title: id, columns: COLUMNS, source: { kind: 'agent', tool: 'warehouse_query', language: 'sql', query } });
const definition = (...datasets: unknown[]) => ({ schema: 'design-chamber/data@1', datasets, parts: [] });
const liveFile = (rig: DataRig): string => path.join(rig.tmp.root, SLUG, '.chamber/data/live.json');
const list = async (rig: DataRig) => ((await rig.call('GET', `/data/${SLUG}/approvals`)).json as DataApprovalsResponse).approvals;
const states = async (rig: DataRig) => (await list(rig)).map((view) => view.state);
const approve = async (rig: DataRig, id: string): Promise<void> => {
  const hash = (await list(rig)).find((view) => view.dataset === id)?.hash;
  const answer = await rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: id, hash, decision: 'approve' }], refreshNow: false, agent: null, project: null });
  assert.equal(answer.status, 200, answer.text);
};
const rigWith = (t: TestContext, ...datasets: unknown[]) => serveData(t, { definition: definition(...datasets), files: {} });

for (const [label, hide] of [
  ['moved away', (file: string) => rm(file)],
  ['damaged', (file: string) => writeFile(file, '{')],
] as const) {
  test(`Remove approval while live.json is ${label} still takes it back when the file returns`, async (t) => {
    const rig = await rigWith(t, set('orders', 'select 1'));
    await approve(rig, 'orders');
    const copy = await readFile(liveFile(rig));
    await hide(liveFile(rig));
    assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/orders`)).status, 200);
    await writeFile(liveFile(rig), copy);
    assert.deepEqual(await states(rig), ['pending']);
  });

  test(`Approving a new query while live.json is ${label} takes the old query's approval back`, async (t) => {
    const rig = await rigWith(t, set('orders', 'select 1'));
    await approve(rig, 'orders');
    const copy = await readFile(liveFile(rig));
    await rig.tmp.write(`${SLUG}/data.json`, definition(set('orders', 'select 2')));
    await hide(liveFile(rig));
    await approve(rig, 'orders');
    await writeFile(liveFile(rig), copy);
    await rig.tmp.write(`${SLUG}/data.json`, definition(set('orders', 'select 1')));
    assert.deepEqual(await states(rig), ['pending']);
  });

  test(`Turning refresh on open off while live.json is ${label} stays off when the file returns`, async (t) => {
    const rig = await rigWith(t, set('orders', 'select 1'));
    const patch = (refreshOnOpen: boolean) => rig.call('PATCH', `/data/${SLUG}/settings`, { refreshOnOpen });
    assert.equal((await patch(true)).status, 200);
    const copy = await readFile(liveFile(rig));
    await hide(liveFile(rig));
    assert.equal((await patch(false)).status, 200);
    await writeFile(liveFile(rig), copy);
    assert.equal(((await rig.call('GET', `/data/${SLUG}`)).json as DataPageResponse).settings.refreshOnOpen, false);
  });
}

test('Remove approval while live.json is moved away and the source is off the page still takes it back when both return', async (t) => {
  const rig = await rigWith(t, set('orders', 'select 1'), set('rates', 'select 2'));
  const remove = () => rig.call('DELETE', `/data/${SLUG}/approvals/orders`);
  await approve(rig, 'orders');
  const copy = await readFile(liveFile(rig));
  await rm(liveFile(rig));
  await rig.tmp.write(`${SLUG}/data.json`, definition(set('rates', 'select 2')));
  assert.equal((await remove()).status, 200);
  // Nothing left to take back: the source really isn't there.
  assert.equal((await remove()).status, 404);
  await writeFile(liveFile(rig), copy);
  await rig.tmp.write(`${SLUG}/data.json`, definition(set('orders', 'select 1'), set('rates', 'select 2')));
  assert.deepEqual(await states(rig), ['pending', 'pending']);
});

test('Remove approval while an older live.json with the same number is in place still takes it back', async (t) => {
  const rig = await rigWith(t, set('orders', 'select 1'), set('rates', 'select 2'));
  await approve(rig, 'orders');
  const first = await readFile(liveFile(rig));
  await approve(rig, 'rates');
  const both = await readFile(liveFile(rig));
  await writeFile(liveFile(rig), first);
  assert.equal((await rig.call('DELETE', `/data/${SLUG}/approvals/rates`)).status, 200);
  await writeFile(liveFile(rig), both);
  assert.equal((await states(rig))[1], 'pending');
});

test('two services: an approval one removed is not signed again by the other', async (t) => {
  const rig = await rigWith(t, set('orders', 'select 1'));
  await approve(rig, 'orders');
  const deps = { keyFile: rig.keyFile, now: Date.now, log: rig.ctx.log };
  await updateLive(deps, SLUG, rig.dir, 'settings', (draft) => (draft.settings.refreshOnOpen = true));
  // Each service has its own page lock, so nothing orders these two.
  const answers = await Promise.allSettled([
    updateLive(deps, SLUG, rig.dir, 'approval', (draft) => delete draft.approvals.orders),
    updateLive(deps, SLUG, rig.dir, 'settings', (draft) => {
      draft.settings.refreshOnOpen = false;
      return true;
    }),
  ]);
  const { live } = await readPageLive(rig.dir, SLUG, rig.keyFile);
  if (answers[0].status === 'fulfilled') assert.equal(live.approvals.orders, undefined);
});

test('discarding held rows raises the counter, so an older live.json does not bring them back', async (t) => {
  const rig = await rigWith(t, set('orders', 'select 1'));
  const deps = { keyFile: rig.keyFile, now: Date.now, log: rig.ctx.log };
  const counter = () => readApprovalCounter(approvalCounterPath(rig.keyFile), SLUG);
  const held = { hash: sha256(''), canonical: '', reason: 'changed-query' as const, at: '2026-12-22T09:00:00.000Z', count: 2 };
  await approve(rig, 'orders');
  await updateLive(deps, SLUG, rig.dir, 'settings', (draft) => {
    draft.held.orders = held;
    return true;
  });
  const [copy, before] = [await readFile(liveFile(rig)), (await counter()) ?? 0];
  assert.deepEqual((await readPageLive(rig.dir, SLUG, rig.keyFile)).live.held.orders, held);
  await updateLive(deps, SLUG, rig.dir, 'settings', (draft) => delete draft.held.orders);
  assert.ok(((await counter()) ?? 0) > before);
  assert.deepEqual(await states(rig), ['approved']);
  await writeFile(liveFile(rig), copy);
  assert.equal((await readPageLive(rig.dir, SLUG, rig.keyFile)).live.held.orders, undefined);
});
