// Review updates (documentation/specs/phase-4-library-and-canvas-technical.md §L A5, §M, §N, §Q): the list of
// designs on an older revision, the batch (per design a version first, skipped designs named with the reason,
// a failure in one design leaving it whole), the batch Undo guarded per design, and a root change ending it.
// Every test runs on a scratch root.

import assert from 'node:assert/strict';
import { cp, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApiErrorBody, ReviewUpdatesResponse, ReviewUpdatesUndoResponse, ReviewUpdatesView } from '../../../src/shared/api.ts';
import { REVIEW_UPDATES_APPLY_MAX, REVIEW_UPDATES_ROWS } from '../../../src/shared/limits.ts';
import {
  REVIEW_PLAN_STALE_MESSAGE,
  REVIEW_ROOT_CHANGED_MESSAGE,
  REVIEW_ROOT_CHANGED_REASON,
  REVIEW_UNDO_GONE_MESSAGE,
  reviewChangedReason,
  reviewNotListedReason,
  reviewSystemMovedMessage,
  reviewUndoChangedReason,
} from '../../../src/shared/review-updates-text.ts';
import type { ServiceContext } from '../../../src/service/context.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { createDesignStore, readCopyRecord } from '../../../src/service/store.ts';
import { ensureLinkService, LINK_SWAP_BUSY_MESSAGE } from '../../../src/service/systems/link.ts';
import { createReviewUpdatesService, type ReviewUpdatesService } from '../../../src/service/systems/review-updates.ts';
import { ensureSystemStore } from '../../../src/service/systems/store.ts';
import { ensureVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { refuseRenames } from '../../helpers/refuse-rename.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'review-updates-token-0123456789';
const OLD_TOKENS = ':root {\n  --brand-500: #1a73e8;\n  --space-4: 16px;\n}\n';
const NEW_TOKENS = OLD_TOKENS.replace('16px', '18px');
const OWN_TOKENS = ':root {\n  --brand-500: tomato;\n}\n';

type Setup = Awaited<ReturnType<typeof setup>>;

/** A Ready system, `titles.length` designs linked to its first revision, then the system moved on. */
const setup = async (t: TestContext, titles: readonly string[] = ['Pricing', 'Checkout', 'Home'], options: { beforeDesign?: (slug: string) => Promise<void> } = {}) => {
  const tmp = await useTmpRoot(t, 'dc-review-updates-');
  const fake = createFakeContext({ root: tmp.root, overrides: { designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } } });
  t.after(() => fake.dispose());
  const ctx: ServiceContext = Object.assign(fake, { store: createDesignStore({ settings: fake.settings, log: fake.log, hub: fake.hub }) });
  const systems = ensureSystemStore(ctx);
  const { id } = await systems.create({ name: 'Acme' });
  await tmp.write(`_systems/${id}/tokens.css`, OLD_TOKENS);
  await tmp.write(`_systems/${id}/OVERVIEW.md`, 'Acme.\n');
  await systems.patch(id, { status: 'ready' });
  const link = ensureLinkService(ctx);
  const slugs: string[] = [];
  for (const title of titles) {
    const design = await ctx.store.create({ kind: 'page', title, html: '<link rel="stylesheet" href="system/system.css"><p>Hi</p>' });
    await tmp.write(`${design.slug}/tokens.css`, OWN_TOKENS);
    await link.link(design.slug, { to: id, by: 'user', reason: 'system-change' });
    slugs.push(design.slug);
  }
  const oldRevision = (await systems.readState(id)).revision.n;
  await tmp.write(`_systems/${id}/tokens.css`, NEW_TOKENS);
  await systems.settleRevision(id);
  const revision = (await systems.readState(id)).revision.n;
  assert.ok(revision > oldRevision);
  const versions = ensureVersionsService(ctx);
  const service: ReviewUpdatesService = createReviewUpdatesService({ store: ctx.store, systems, link, versions, settings: ctx.settings, log: ctx.log, ...options });
  t.after(() => service.dispose());
  return { tmp, ctx, systems, id, slugs, oldRevision, revision, service, versions };
};

const copyTokens = (s: Setup, slug: string): Promise<string> => s.tmp.read(`${slug}/system/tokens.css`);

test('the list names every design on an older revision, and Apply takes each one a version first', async (t) => {
  const s = await setup(t);
  const view = await s.service.plan(s.id);
  assert.equal(view.revision, s.revision);
  assert.equal(view.more, 0);
  assert.deepEqual(view.rows.map((row) => row.slug).sort(), [...s.slugs].sort());
  // One token moved on (--space-4); the design's own --brand-500 override stays.
  for (const row of view.rows) assert.deepEqual({ revision: row.revision, changes: row.changes, kept: row.kept }, { revision: s.oldRevision, changes: 1, kept: 1 });

  const answer = await s.service.apply(s.id, { revision: view.revision, slugs: s.slugs });
  assert.match(answer.batchId, /^[a-f0-9]{24}$/);
  assert.deepEqual(answer.results, s.slugs.map((slug) => ({ slug, state: 'updated' })));
  for (const slug of s.slugs) {
    assert.equal(await copyTokens(s, slug), NEW_TOKENS);
    assert.equal(await s.tmp.read(`${slug}/tokens.css`), OWN_TOKENS, "the design's own tokens.css (its overrides) is kept");
    // Version first: the design's own chain holds a "system-update" version with the old copy in it.
    const list = await s.versions.list(slug);
    const before = list.versions.find((one) => one.reason === 'system-update');
    assert.ok(before !== undefined, `${slug} has its system-update version`);
    const diff = await s.versions.diff(slug, before.id, 'current');
    assert.ok(diff.files.some((file) => file.path === 'system/tokens.css'), 'the version holds the copy as it was');
  }
  // Nothing left to review: the list is empty now.
  assert.deepEqual((await s.service.plan(s.id)).rows, []);
});

test('a design that changed after the list was made is skipped with its reason; the rest update', async (t) => {
  const s = await setup(t, ['Pricing', 'Checkout', 'Home']);
  const [pricing, checkout, home] = s.slugs as [string, string, string];
  const view = await s.service.plan(s.id);
  // Pricing's design.json changes, Checkout's own tokens.css changes; Home stays.
  const json = JSON.parse(await s.tmp.read(`${pricing}/design.json`)) as Record<string, unknown>;
  await s.tmp.write(`${pricing}/design.json`, { ...json, title: 'Pricing 2' });
  await s.tmp.write(`${checkout}/tokens.css`, `${OWN_TOKENS}/* edited */\n`);

  const answer = await s.service.apply(s.id, { revision: view.revision, slugs: [pricing, checkout, home, 'not-listed'] });
  assert.deepEqual(answer.results, [
    { slug: pricing, state: 'skipped', reason: reviewChangedReason('Pricing') },
    { slug: checkout, state: 'skipped', reason: reviewChangedReason('Checkout') },
    { slug: home, state: 'updated' },
    { slug: 'not-listed', state: 'skipped', reason: reviewNotListedReason('not-listed') },
  ]);
  assert.equal(await copyTokens(s, pricing), OLD_TOKENS, 'a skipped design keeps its copy');
  assert.equal(await copyTokens(s, checkout), OLD_TOKENS);
  assert.equal(await copyTokens(s, home), NEW_TOKENS);
  assert.equal((await s.versions.list(pricing)).versions.some((one) => one.reason === 'system-update'), false, 'a skipped design takes no version');
});

test('a failure inside one design leaves that design whole and the batch goes on', async (t) => {
  const s = await setup(t, ['Pricing', 'Checkout']);
  const [pricing, checkout] = s.slugs as [string, string];
  const view = await s.service.plan(s.id);
  const live = path.join(s.tmp.root, pricing, 'system');
  // The staged copy can't be renamed into place (once, not retried); the old copy goes back.
  refuseRenames(t, (destination, attempt) => destination === live && attempt === 1, 'EINVAL');
  const answer = await s.service.apply(s.id, { revision: view.revision, slugs: [pricing, checkout] });
  assert.deepEqual(answer.results, [
    { slug: pricing, state: 'skipped', reason: LINK_SWAP_BUSY_MESSAGE },
    { slug: checkout, state: 'updated' },
  ]);
  assert.equal(await copyTokens(s, pricing), OLD_TOKENS, 'the failed design still has its whole old copy');
  const copy = await readCopyRecord(path.join(s.tmp.root, pricing));
  assert.equal(copy.kind === 'ok' ? copy.record.revision : null, s.oldRevision);
  assert.equal(await copyTokens(s, checkout), NEW_TOKENS);
});

test('the system moving on after the list, or no list at all, refuses the whole batch and changes nothing', async (t) => {
  const s = await setup(t, ['Pricing']);
  const [pricing] = s.slugs as [string];
  await assert.rejects(s.service.apply(s.id, { revision: s.revision, slugs: [pricing] }), { code: 'stale', message: REVIEW_PLAN_STALE_MESSAGE });
  const view = await s.service.plan(s.id);
  await s.tmp.write(`_systems/${s.id}/tokens.css`, NEW_TOKENS.replace('18px', '20px'));
  await s.systems.settleRevision(s.id);
  await assert.rejects(s.service.apply(s.id, { revision: view.revision, slugs: [pricing] }), { code: 'stale', message: reviewSystemMovedMessage('Acme') });
  assert.equal(await copyTokens(s, pricing), OLD_TOKENS);
});

test('Undo restores each design, and refuses one that changed since the update', async (t) => {
  const s = await setup(t, ['Pricing', 'Checkout']);
  const [pricing, checkout] = s.slugs as [string, string];
  const view = await s.service.plan(s.id);
  const { batchId } = await s.service.apply(s.id, { revision: view.revision, slugs: [pricing, checkout] });
  await s.tmp.write(`${pricing}/index.html`, '<p>The agent changed this after the update.</p>');

  const undone = await s.service.undo(s.id, { batchId });
  assert.deepEqual(undone.results, [
    { slug: pricing, state: 'skipped', reason: reviewUndoChangedReason('Pricing') },
    { slug: checkout, state: 'updated' },
  ]);
  assert.equal(await copyTokens(s, pricing), NEW_TOKENS, 'a design that changed since is left as it is');
  assert.equal(await s.tmp.read(`${pricing}/index.html`), '<p>The agent changed this after the update.</p>');
  assert.equal(await copyTokens(s, checkout), OLD_TOKENS, 'the other design is back on its old copy');
  // Undo runs once, and another system's id never reaches the batch.
  await assert.rejects(s.service.undo(s.id, { batchId }), { code: 'not-found', message: REVIEW_UNDO_GONE_MESSAGE });
});

test('Undo of another system, or after 30 minutes, is refused', async (t) => {
  let clock = 1_000_000;
  const s = await setup(t, ['Pricing']);
  const service = createReviewUpdatesService({ store: s.ctx.store, systems: s.systems, link: ensureLinkService(s.ctx), versions: s.versions, settings: s.ctx.settings, log: s.ctx.log, now: () => clock });
  t.after(() => service.dispose());
  const view = await service.plan(s.id);
  const { batchId } = await service.apply(s.id, { revision: view.revision, slugs: s.slugs });
  await assert.rejects(service.undo('other-system', { batchId }), { code: 'not-found' });
  clock += 30 * 60_000 + 1;
  await assert.rejects(service.undo(s.id, { batchId }), { code: 'not-found', message: REVIEW_UNDO_GONE_MESSAGE });
  assert.equal(await copyTokens(s, s.slugs[0] ?? ''), NEW_TOKENS);
});

test('a root change mid-batch ends it: designs not reached are skipped and the Undo says why', async (t) => {
  const other = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-review-other-')));
  t.after(() => rm(other, { recursive: true, force: true, maxRetries: 3 }));
  let s: Setup | null = null;
  const seen: string[] = [];
  s = await setup(t, ['Pricing', 'Checkout', 'Home'], {
    beforeDesign: async (slug) => {
      seen.push(slug);
      // The user picks another Designs folder while the second design is next.
      if (seen.length === 2 && s !== null) {
        // The new root holds a design with the same slug: it must never be touched.
        await cp(path.join(s.tmp.root, slug), path.join(other, slug), { recursive: true });
        await s.ctx.settings.update({ root: other });
      }
    },
  });
  const [pricing, checkout, home] = s.slugs as [string, string, string];
  const view = await s.service.plan(s.id);
  const answer = await s.service.apply(s.id, { revision: view.revision, slugs: [pricing, checkout, home] });
  assert.deepEqual(answer.results, [
    { slug: pricing, state: 'updated' },
    { slug: checkout, state: 'skipped', reason: REVIEW_ROOT_CHANGED_REASON },
    { slug: home, state: 'skipped', reason: REVIEW_ROOT_CHANGED_REASON },
  ]);
  assert.equal(await copyTokens(s, checkout), OLD_TOKENS);
  assert.equal(await copyTokens(s, home), OLD_TOKENS);
  const copy = await readCopyRecord(path.join(other, checkout));
  assert.equal(copy.kind === 'ok' ? copy.record.revision : null, s.oldRevision, 'the same slug in the new root is untouched');
  await assert.rejects(s.service.undo(s.id, { batchId: answer.batchId }), { code: 'stale', message: REVIEW_ROOT_CHANGED_MESSAGE });
  // The list made in the old root is gone too.
  await assert.rejects(s.service.apply(s.id, { revision: view.revision, slugs: [home] }), { code: 'stale', message: REVIEW_PLAN_STALE_MESSAGE });
});

test('a root change after the batch refuses its Undo and changes nothing', async (t) => {
  const s = await setup(t, ['Pricing']);
  const other = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-review-other-')));
  t.after(() => rm(other, { recursive: true, force: true, maxRetries: 3 }));
  const view = await s.service.plan(s.id);
  const { batchId } = await s.service.apply(s.id, { revision: view.revision, slugs: s.slugs });
  await s.ctx.settings.update({ root: other });
  await assert.rejects(s.service.undo(s.id, { batchId }), { code: 'stale', message: REVIEW_ROOT_CHANGED_MESSAGE });
  assert.equal(await copyTokens(s, s.slugs[0] ?? ''), NEW_TOKENS);
});

test(`the list shows ${REVIEW_UPDATES_ROWS} rows and counts the rest; a draft system has no list`, async (t) => {
  const s = await setup(t, ['Pricing']);
  const [pricing] = s.slugs as [string];
  for (let n = 0; n < REVIEW_UPDATES_ROWS + 2; n += 1) await cp(path.join(s.tmp.root, pricing), path.join(s.tmp.root, `copy-${n}`), { recursive: true });
  const view = await s.service.plan(s.id);
  assert.equal(view.rows.length, REVIEW_UPDATES_ROWS);
  assert.equal(view.more, 3);
  await s.systems.patch(s.id, { status: 'draft' });
  await assert.rejects(s.service.plan(s.id), { code: 'invalid', message: "Acme is a draft, so it can't be used for designs yet." });
  await assert.rejects(s.service.plan('no-such-system'), { code: 'not-found' });
});

test('the counts follow each design: its own overrides and what the system changed; a link leaves both out', async (t) => {
  const s = await setup(t, ['Pricing', 'Checkout', 'Home']);
  const [pricing, checkout, home] = s.slugs as [string, string, string];
  // The system adds --own and drops nothing: 2 changes for every design.
  await s.tmp.write(`_systems/${s.id}/tokens.css`, NEW_TOKENS.replace('}', '  --own: 4px;\n}'));
  await s.systems.settleRevision(s.id);
  // Checkout overrides nothing; Home overrides three, one of them (--own) only now in the system: kept counts against the system now.
  await rm(path.join(s.tmp.root, checkout, 'tokens.css'));
  await s.tmp.write(`${home}/tokens.css`, ':root {\n  --brand-500: navy;\n  --space-4: 2px;\n  --own: 1px;\n}\n');
  const view = await s.service.plan(s.id);
  const counts = new Map(view.rows.map((row) => [row.slug, { changes: row.changes, kept: row.kept }]));
  assert.deepEqual(counts.get(pricing), { changes: 2, kept: 1 });
  assert.deepEqual(counts.get(checkout), { changes: 2, kept: 0 });
  assert.deepEqual(counts.get(home), { changes: 2, kept: 3 });
  // A copy tokens.css that is a link is never read: that row has no counts, the others keep theirs.
  await rm(path.join(s.tmp.root, pricing, 'system', 'tokens.css'));
  await symlink(path.join(s.tmp.root, '_systems', s.id, 'tokens.css'), path.join(s.tmp.root, pricing, 'system', 'tokens.css'));
  const again = await s.service.plan(s.id);
  const row = again.rows.find((one) => one.slug === pricing);
  assert.ok(row !== undefined);
  assert.equal(Object.hasOwn(row, 'changes') || Object.hasOwn(row, 'kept'), false);
  assert.deepEqual(again.rows.find((one) => one.slug === checkout)?.changes, 2);
});

// ---- over HTTP: the bearer check, the path gate and the body checks ----

const serve = async (t: TestContext, s: Setup) => {
  const router = createRouter({ token: TOKEN, log: s.ctx.log });
  registerSystemsRoutes(router, s.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return async (method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as unknown };
  };
};

test('the three routes refuse a missing or wrong token, a traversal and a bad body, and change nothing', async (t) => {
  const s = await setup(t, ['Pricing']);
  const call = await serve(t, s);
  const routes: [string, string, unknown?][] = [
    ['GET', `/systems/${s.id}/review-updates`],
    ['POST', `/systems/${s.id}/review-updates`, { revision: s.revision, slugs: s.slugs }],
    ['POST', `/systems/${s.id}/review-updates/undo`, { batchId: 'a'.repeat(24) }],
  ];
  for (const [method, url, body] of routes) {
    for (const token of [null, 'wrong-token']) assert.equal((await call(method, url, body, token)).status, 401, `${method} ${url}`);
    const hostile = await call(method, url.replace(s.id, '..%2F..%2Fetc'), body);
    assert.equal(hostile.status, 400);
    assert.equal((hostile.json as ApiErrorBody).error, 'bad-path');
  }
  const tooMany = Array.from({ length: REVIEW_UPDATES_APPLY_MAX + 1 }, (_, n) => `d-${n}`);
  for (const body of [null, [], {}, { revision: 0, slugs: s.slugs }, { revision: s.revision, slugs: [] }, { revision: s.revision, slugs: ['../x'] }, { revision: s.revision, slugs: tooMany }, { revision: s.revision, slugs: [3] }]) {
    const answer = await call('POST', `/systems/${s.id}/review-updates`, body);
    assert.equal(answer.status, 400, JSON.stringify(body).slice(0, 80));
  }
  for (const body of [{}, { batchId: '../x' }, { batchId: 'A'.repeat(24) }]) assert.equal((await call('POST', `/systems/${s.id}/review-updates/undo`, body)).status, 400);
  assert.equal(await copyTokens(s, s.slugs[0] ?? ''), OLD_TOKENS);
});

test('list, apply and undo over HTTP', async (t) => {
  const s = await setup(t, ['Pricing']);
  const call = await serve(t, s);
  const view = (await call('GET', `/systems/${s.id}/review-updates`)).json as ReviewUpdatesView;
  assert.deepEqual(view, { revision: s.revision, rows: [{ slug: s.slugs[0], title: 'Pricing', revision: s.oldRevision, changes: 1, kept: 1 }], more: 0 });
  const applied = await call('POST', `/systems/${s.id}/review-updates`, { revision: view.revision, slugs: s.slugs });
  assert.equal(applied.status, 200);
  const { batchId, results } = applied.json as ReviewUpdatesResponse;
  assert.deepEqual(results, [{ slug: s.slugs[0], state: 'updated' }]);
  const undone = await call('POST', `/systems/${s.id}/review-updates/undo`, { batchId });
  assert.equal(undone.status, 200);
  assert.deepEqual((undone.json as ReviewUpdatesUndoResponse).results, [{ slug: s.slugs[0], state: 'updated' }]);
  assert.equal(await copyTokens(s, s.slugs[0] ?? ''), OLD_TOKENS);
  const again = await call('POST', `/systems/${s.id}/review-updates/undo`, { batchId });
  assert.equal(again.status, 404);
  assert.deepEqual(again.json, { error: 'not-found', message: REVIEW_UNDO_GONE_MESSAGE });
});
