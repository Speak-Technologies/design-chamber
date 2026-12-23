// The user's own folders may be reached through a link: a redirected Documents folder, Fedora Silverblue's /home, macOS'
// /var, a junction or an 8.3 short name on Windows. The way TO the designs folder and the settings folder may be a link;
// nothing INSIDE them may. Refreshing a web address that way is in refresh.test.ts.
//
// Mutations that must turn these red: compare with the folder as it is written; follow a link in the folder itself.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApprovalView, DataApprovalsResponse, DesignListResponse, RemoveDataSourceResponse } from '../../../src/shared/api.ts';
import { readViewFile } from '../../../src/service/agent-read.ts';
import { approvalCounterPath } from '../../../src/service/data/approval-counter.ts';
import { classifyDir } from '../../../src/service/root.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { useTmpRoot, linkTo } from '../../helpers/tmp-root.ts';
import { shippedTypes } from '../artifacts/fake-types.ts';
import { pageDesign } from '../render/harness.ts';
import { definitionWith, SALES_CSV, serveData, SLUG, snapshot, type DataRig } from './data-fixtures.ts';

const AGENT = { id: 'orders', title: 'Orders', columns: [{ name: 'region', type: 'text' }], source: { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select region from orders' } };
const linkedRig = (t: TestContext, definition?: unknown): Promise<DataRig> =>
  serveData(t, {
    linked: true,
    kinds: ['file', 'saved', 'calc', 'web', 'agent'],
    ...(definition === undefined ? {} : { definition }),
    more: (router, ctx) => {
      // The real store: the list and the folders are what the app shows.
      Object.assign(ctx, { store: createDesignStore({ settings: ctx.settings, log: ctx.log, types: shippedTypes() }) });
      registerDesignsRoutes(router, ctx);
    },
  });
const agentRig = (t: TestContext): Promise<DataRig> => linkedRig(t, { schema: 'design-chamber/data@1', datasets: [AGENT], parts: [] });
const approvals = async (rig: DataRig): Promise<ApprovalView[]> => ((await rig.call('GET', `/data/${SLUG}/approvals`)).json as DataApprovalsResponse).approvals;
const approve = async (rig: DataRig) => {
  const [view] = await approvals(rig);
  return rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: 'orders', hash: view?.hash, decision: 'approve' }], refreshNow: false, agent: null, project: view?.project ?? null });
};

test('a query is approved, and stays approved, through linked folders', async (t) => {
  const rig = await agentRig(t);
  assert.equal((await approve(rig)).status, 200);
  assert.deepEqual((await approvals(rig)).map((one) => one.state), ['approved']);
});

test('the list shows a data page and a design of a linked designs folder as what they are', async (t) => {
  const rig = await linkedRig(t);
  await rig.tmp.writeDesign('home', pageDesign());
  assert.equal((await rig.call('PATCH', `/designs/${SLUG}`, { sessionId: 'ses_mine' })).status, 200);
  const { root, designs, artifacts } = (await rig.call('GET', '/designs')).json as DesignListResponse;
  assert.notEqual(root, rig.tmp.root);
  assert.deepEqual([designs.map((one) => one.slug), (artifacts ?? []).map((one) => [one.slug, one.type])], [['home'], [[SLUG, 'data']]]);
  // Its chat and its facts too, or a comment would start a new chat.
  const [card] = artifacts ?? [];
  assert.ok(card !== undefined && card.type !== 'unknown');
  assert.equal(card.sessionId, 'ses_mine');
  await rig.ctx.settings.update({ root: rig.tmp.root });
  assert.deepEqual(card, ((await rig.call('GET', '/designs')).json as DesignListResponse).artifacts?.[0]);
});

test('a removed source comes back with Undo through a linked designs folder', async (t) => {
  const rig = await linkedRig(t, definitionWith());
  const sha = ((await rig.call('GET', `/data/${SLUG}`)).json as { definitionSha: string }).definitionSha;
  const removed = await rig.call('POST', `/data/${SLUG}/sources/orders/remove`, { baseSha: sha });
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual(await readdir(path.join(rig.dir, 'sources')), []);
  const undone = await rig.call('POST', `/data/${SLUG}/sources/undo`, { undoId: (removed.json as RemoveDataSourceResponse).undoId });
  assert.equal(undone.status, 200, undone.text);
  assert.equal(await readFile(path.join(rig.dir, 'sources', 'sales.csv'), 'utf8'), SALES_CSV);
});

test('what the user has open is read through a linked settings folder', async (t) => {
  const tmp = await useTmpRoot(t);
  const at = new Date().toISOString();
  await tmp.write('view.json', { v: 1, at, surface: 'page', slug: SLUG });
  assert.equal((await readViewFile(await linkTo(t, tmp.root), Date.parse(at)))?.slug, SLUG);
});

test('a link inside the linked folders is still refused, and nothing is written through it', async (t) => {
  /** Each swaps one real thing for a link to a copy of it elsewhere; the approval is then refused. */
  const places: [string, (rig: DataRig) => string][] = [
    ['the approvals file', (rig) => approvalCounterPath(rig.keyFile)],
    ['the key file', (rig) => rig.keyFile],
    ['live.json', (rig) => path.join(rig.dir, '.chamber', 'data', 'live.json')],
    ['the data folder', (rig) => path.join(rig.dir, '.chamber', 'data')],
    ['.chamber', (rig) => path.join(rig.dir, '.chamber')],
    ['the page', (rig) => rig.dir],
  ];
  for (const [what, placeOf] of places) {
    const rig = await agentRig(t);
    const elsewhere = await useTmpRoot(t, 'dc-elsewhere-');
    assert.equal((await approve(rig)).status, 200, what);
    const [view] = await approvals(rig);
    const place = placeOf(rig);
    await rename(place, elsewhere.at('moved'));
    try {
      await symlink(elsewhere.at('moved'), place, 'junction');
    } catch (error) {
      // Windows without the right to make a link to a file.
      if ((error as NodeJS.ErrnoException).code === 'EPERM') continue;
      throw error;
    }
    const before = await snapshot(elsewhere.root);
    const declined = await rig.call('POST', `/data/${SLUG}/approvals`, { decisions: [{ dataset: 'orders', hash: view?.hash, decision: 'decline' }], refreshNow: false, agent: null, project: null });
    assert.ok(declined.status >= 400 && declined.status < 500, `${what}: ${declined.status} ${declined.text}`);
    assert.deepEqual(await snapshot(elsewhere.root), before, what);
  }
});

test('a folder that is itself a link, or a file in it that is one, is never read as an item', async (t) => {
  const tmp = await useTmpRoot(t);
  const linked = await linkTo(t, tmp.root);
  const elsewhere = await useTmpRoot(t, 'dc-elsewhere-');
  await elsewhere.writeDesign('page', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'data', title: 'Private' } });
  await symlink(elsewhere.at('page'), tmp.at('page'), 'junction');
  const types = shippedTypes();
  assert.equal((await classifyDir(path.join(linked, 'page'), 'page', types)).as, 'unknown');
  await mkdir(tmp.at('mine'));
  await writeFile(tmp.at('mine/artifact.json'), await readFile(elsewhere.at('page/artifact.json')));
  assert.equal((await classifyDir(path.join(linked, 'mine'), 'mine', types)).as, 'artifact');
  await rm(tmp.at('mine/artifact.json'));
  await symlink(elsewhere.at('page/artifact.json'), tmp.at('mine/artifact.json')).catch(() => undefined);
  assert.notEqual((await classifyDir(path.join(linked, 'mine'), 'mine', types)).as, 'artifact');
});
