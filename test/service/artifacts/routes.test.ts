// The generic routes for a known item of a new type (documentation/specs/phase-4-library-and-canvas-technical.md
// §A.4 Routes, §E row 1), with a registry where Data and Whiteboard are shipped and fake adapters: create, the
// library list, rename and trash, versions (create, list, restore), checks, and a 409 for what api.ts can't carry
// yet. Behind the real router, so the bearer check and the path gate are the service's own.

import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ArtifactSummary, ChecksResponse, CreateArtifactResponse, DesignListResponse, KnownArtifactSummary, VersionListResponse } from '../../../src/shared/api.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerArtifactsRoutes } from '../../../src/service/routes/artifacts.ts';
import { registerChecksRoutes } from '../../../src/service/routes/checks.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { registerVersionsRoutes } from '../../../src/service/routes/versions.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { beforeBoardRegistry, beforeBoardTypes, fakeRegistry, shippedTypes } from './fake-types.ts';

const TOKEN = 'artifact-routes-token-0123456789';

const serve = async (t: TestContext, options: { shipped?: boolean } = {}): Promise<{ tmp: TmpRoot; ctx: FakeContext; call: (method: string, url: string, body?: unknown, token?: string | null) => Promise<{ status: number; json: unknown }> }> => {
  const tmp = await useTmpRoot(t, 'dc-artifact-routes-');
  const ctx = createFakeContext({
    root: tmp.root,
    overrides: { designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } },
  });
  t.after(() => ctx.dispose());
  // `shipped: false`: a build that ships neither Data nor the whiteboard (as before the whiteboard's release).
  Object.assign(ctx, { store: createDesignStore({ settings: ctx.settings, log: ctx.log, hub: ctx.hub, types: options.shipped === false ? beforeBoardTypes() : shippedTypes() }) });
  configureArtifactRegistry(ctx, options.shipped === false ? beforeBoardRegistry() : fakeRegistry());
  const router = createRouter({ token: TOKEN, log: ctx.log });
  for (const register of [registerArtifactsRoutes, registerDesignsRoutes, registerVersionsRoutes, registerChecksRoutes]) register(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: await answer.json() };
  };
  return { tmp, ctx, call };
};

const NEW_BOARD = { type: 'whiteboard', title: 'Launch plan', brief: 'Sticky notes for the launch', projectDirectory: null, sessionId: 'ses_launch' };

test('POST /artifacts refuses a missing or wrong token and makes nothing', async (t) => {
  const { tmp, call } = await serve(t);
  for (const token of [null, 'wrong-token']) {
    const answer = await call('POST', '/artifacts', NEW_BOARD, token);
    assert.equal(answer.status, 401);
  }
  assert.deepEqual(await readdir(tmp.root), []);
});

test('POST /artifacts checks its body strictly, and a title can never name a path', async (t) => {
  const { tmp, call } = await serve(t);
  for (const body of [null, [], { ...NEW_BOARD, extra: 1 }, { ...NEW_BOARD, type: 'Bad Type' }, { ...NEW_BOARD, title: '' }, { type: 'whiteboard', title: 'x', brief: '' }]) {
    const answer = await call('POST', '/artifacts', body);
    assert.equal(answer.status, 400, JSON.stringify(body));
  }
  assert.deepEqual(await readdir(tmp.root), []);
  // A hostile title is only ever slugified: the folder lands directly under the root.
  const made = await call('POST', '/artifacts', { ...NEW_BOARD, title: '../../etc/passwd' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const { slug } = made.json as CreateArtifactResponse;
  assert.match(slug, /^[a-z0-9-]+$/);
  assert.deepEqual(await readdir(tmp.root), [slug]);
});

test('without a shipped type, POST /artifacts answers 409 for Data and Whiteboard and 400 for anything else', async (t) => {
  const { tmp, call } = await serve(t, { shipped: false });
  const board = await call('POST', '/artifacts', NEW_BOARD);
  assert.equal(board.status, 409);
  assert.deepEqual(board.json, { error: 'conflict', message: "Whiteboards aren't available in this version of Design Chamber yet." });
  assert.equal((await call('POST', '/artifacts', { ...NEW_BOARD, type: 'data' })).status, 409);
  for (const type of ['canvas', 'page', 'system', 'mindmap']) assert.equal((await call('POST', '/artifacts', { ...NEW_BOARD, type })).status, 400, type);
  assert.deepEqual(await readdir(tmp.root), []);
});

test('a known item: create, list, rename, versions, checks and trash through the generic routes', async (t) => {
  const { tmp, ctx, call } = await serve(t);
  const made = await call('POST', '/artifacts', NEW_BOARD);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const { slug, summary } = made.json as CreateArtifactResponse;
  assert.equal(slug, 'launch-plan');
  assert.equal(summary.type, 'whiteboard');
  assert.equal((summary as KnownArtifactSummary).sessionId, 'ses_launch');

  // The library list: the item under `artifacts`, never under `designs`; a kind filter lists only designs.
  const list = (await call('GET', '/designs')).json as DesignListResponse & { artifacts: ArtifactSummary[] };
  assert.deepEqual(list.designs, []);
  assert.deepEqual(list.artifacts.map((card) => [card.slug, card.type]), [['launch-plan', 'whiteboard']]);
  assert.deepEqual(((await call('GET', '/designs?kind=page')).json as { artifacts: ArtifactSummary[] }).artifacts, []);

  // The detail is a type api.ts doesn't carry for new types yet: 409 with the type's sentence. A rename is offered.
  assert.equal((await call('GET', `/designs/${slug}`)).status, 409);
  assert.equal((await call('PATCH', `/designs/${slug}`, { title: 'Renamed' })).status, 200);

  // Versions: a manual version of the item, listed, then restored after an edit.
  await writeFile(tmp.at(`${slug}/board.json`), '{"items":[1]}');
  const created = await call('POST', `/designs/${slug}/versions`, { reason: 'manual', label: 'First board' });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const listed = (await call('GET', `/designs/${slug}/versions`)).json as VersionListResponse;
  assert.equal(listed.versions.length, 1);
  const vid = listed.versions[0]?.id ?? '';
  await writeFile(tmp.at(`${slug}/board.json`), '{"items":[1,2,3]}');
  const restored = await call('POST', `/designs/${slug}/versions/${vid}/restore`, {});
  assert.equal(restored.status, 200, JSON.stringify(restored.json));
  assert.equal(await readFile(tmp.at(`${slug}/board.json`), 'utf8'), '{"items":[1]}');
  // The service's own state is never part of a version or a restore.
  assert.ok(!(await readdir(tmp.at(`${slug}/.versions`), { recursive: true })).map(String).some((rel) => rel.includes('artifact-state')));

  // Checks: the type's own static findings.
  const checks = await call('GET', `/designs/${slug}/checks`);
  assert.equal(checks.status, 200, JSON.stringify(checks.json));
  assert.deepEqual((checks.json as ChecksResponse).static.findings, []);

  // Trash moves the folder into .trash and says so on the hub.
  const trashed = await call('DELETE', `/designs/${slug}`);
  assert.equal(trashed.status, 200, JSON.stringify(trashed.json));
  assert.ok(!(await readdir(tmp.root)).includes(slug));
  assert.ok((await readdir(path.join(tmp.root, '.trash'))).some((name) => name.startsWith(slug)));
  assert.ok(ctx.events.some((event) => event.slug === slug && event.kind === 'removed'));
});

test('a page and a new item share one slug namespace', async (t) => {
  const { tmp, call } = await serve(t);
  await tmp.writeDesign('launch-plan', { 'design.json': { version: 1, kind: 'page', title: 'Launch plan' }, 'index.html': '<!doctype html><title>x</title>' });
  const made = await call('POST', '/artifacts', NEW_BOARD);
  assert.equal(made.status, 200);
  assert.equal((made.json as CreateArtifactResponse).slug, 'launch-plan-2');
  assert.equal(await readFile(tmp.at('launch-plan/design.json'), 'utf8').then((text) => JSON.parse(text).kind), 'page');
});
