// A blank whiteboard made without a chat (New dialog → Create blank): the UI sends `POST /artifacts` with no brief and
// no session. Behind the real router and the board adapter this build ships: what is written, two at once, a designs
// folder that is missing, taken names, a folder that can't be written to, and the board living like any other item.

import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, readdir, readFile, rm, stat, symlink } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ArtifactSummary, CreateArtifactResponse, DesignListResponse, KnownArtifactSummary, VersionListResponse } from '../../../src/shared/api.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerArtifactsRoutes } from '../../../src/service/routes/artifacts.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { registerVersionsRoutes } from '../../../src/service/routes/versions.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { boardRegistry } from '../whiteboard/board-fixtures.ts';

const TOKEN = 'blank-board-token-0123456789';
const BLANK = { type: 'whiteboard', title: 'New whiteboard', brief: '', projectDirectory: null };

type Call = (method: string, url: string, body?: unknown, token?: string | null) => Promise<{ status: number; json: unknown }>;

const serve = async (t: TestContext): Promise<{ tmp: TmpRoot; ctx: FakeContext; call: Call }> => {
  const tmp = await useTmpRoot(t, 'dc-blank-board-');
  const ctx = createFakeContext({ root: tmp.root, overrides: { designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } } });
  t.after(() => ctx.dispose());
  Object.assign(ctx, { store: createDesignStore({ settings: ctx.settings, log: ctx.log, hub: ctx.hub }) });
  configureArtifactRegistry(ctx, boardRegistry());
  const router = createRouter({ token: TOKEN, log: ctx.log });
  for (const register of [registerArtifactsRoutes, registerDesignsRoutes, registerVersionsRoutes]) register(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call: Call = async (method, url, body, token = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: await answer.json() };
  };
  return { tmp, ctx, call };
};

const slugOf = (json: unknown): string => (json as CreateArtifactResponse).slug;

test('a blank board: one empty page that parses clean, listed, linked to no chat', async (t) => {
  const { tmp, ctx, call } = await serve(t);
  const made = await call('POST', '/artifacts', BLANK);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(slugOf(made.json), 'new-whiteboard');
  const board = parseBoard(await readFile(tmp.at('new-whiteboard/board.json'), 'utf8'));
  assert.ok(board.ok);
  assert.deepEqual(board.problems, []);
  assert.deepEqual(board.board.pages.map((page) => page.items.length), [0]);
  const state = JSON.parse(await readFile(tmp.at('new-whiteboard/.chamber/artifact-state.json'), 'utf8')) as { sessionId: unknown };
  assert.equal(state.sessionId, null, 'no chat link until something is sent');
  const list = (await call('GET', '/designs')).json as DesignListResponse & { artifacts: ArtifactSummary[] };
  assert.deepEqual(list.artifacts.map((item) => [item.slug, item.type, item.title, (item as KnownArtifactSummary).sessionId]), [['new-whiteboard', 'whiteboard', 'New whiteboard', null]]);
  assert.ok(ctx.events.some((event) => event.slug === 'new-whiteboard' && event.kind === 'added' && event.origin === 'user'), 'the user made it, not the agent');
});

test('a blank board lives like any other: renamed, versioned, moved to the trash', async (t) => {
  const { tmp, call } = await serve(t);
  const slug = slugOf((await call('POST', '/artifacts', BLANK)).json);
  const renamed = await call('PATCH', `/designs/${slug}`, { title: 'Sprint ideas' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.json));
  assert.equal((JSON.parse(await readFile(tmp.at(`${slug}/artifact.json`), 'utf8')) as { title: string }).title, 'Sprint ideas');
  const version = await call('POST', `/designs/${slug}/versions`, { reason: 'manual', label: 'Blank' });
  assert.equal(version.status, 200, JSON.stringify(version.json));
  assert.equal(((await call('GET', `/designs/${slug}/versions`)).json as VersionListResponse).versions.length, 1);
  assert.equal((await call('DELETE', `/designs/${slug}`)).status, 200);
  assert.deepEqual((await readdir(tmp.root)).filter((name) => !name.startsWith('.')), []);
  assert.ok((await readdir(tmp.at('.trash'))).some((name) => name.startsWith(slug)));
});

test('two at once make two boards, and neither writes into the other', async (t) => {
  const { tmp, call } = await serve(t);
  const made = await Promise.all([call('POST', '/artifacts', BLANK), call('POST', '/artifacts', BLANK)]);
  assert.deepEqual(made.map((answer) => answer.status), [200, 200]);
  assert.deepEqual(made.map((answer) => slugOf(answer.json)).sort(), ['new-whiteboard', 'new-whiteboard-2']);
  for (const slug of ['new-whiteboard', 'new-whiteboard-2']) assert.deepEqual((await readdir(tmp.at(slug))).sort(), ['.chamber', 'artifact.json', 'board.json']);
});

test('a name that is taken is never touched, whatever holds it: a folder, a file or a link to nowhere', async (t) => {
  const { tmp, call } = await serve(t);
  await tmp.write('new-whiteboard/notes.txt', 'mine');
  await tmp.write('new-whiteboard-2', 'a file with no ending');
  const linked = await symlink(path.join(path.dirname(tmp.root), 'dc-nowhere-at-all'), tmp.at('new-whiteboard-3')).then(() => true, () => false);
  const made = await call('POST', '/artifacts', BLANK);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(slugOf(made.json), linked ? 'new-whiteboard-4' : 'new-whiteboard-3');
  assert.deepEqual(await readdir(tmp.at('new-whiteboard')), ['notes.txt']);
  assert.equal(await readFile(tmp.at('new-whiteboard-2'), 'utf8'), 'a file with no ending');
  if (linked) assert.ok((await lstat(tmp.at('new-whiteboard-3'))).isSymbolicLink());
});

test('a designs folder that is not there yet is made', async (t) => {
  const { tmp, call } = await serve(t);
  await rm(tmp.root, { recursive: true });
  const made = await call('POST', '/artifacts', BLANK);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.ok((await stat(tmp.at('new-whiteboard/board.json'))).isFile());
});

test('a designs folder that can’t be written to says so in plain words, and makes nothing', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('folder modes do not refuse writes here');
  const { tmp, call } = await serve(t);
  await chmod(tmp.root, 0o555);
  const made = await call('POST', '/artifacts', BLANK).finally(() => chmod(tmp.root, 0o755));
  assert.deepEqual(made.json, { error: 'bad-path', message: `Design Chamber is not allowed to write to ${tmp.root}. Pick a folder you own, for example in Documents.` });
  assert.deepEqual(await readdir(tmp.root), []);
});

test('a blank board needs the token', async (t) => {
  const { tmp, call } = await serve(t);
  for (const token of [null, 'wrong']) assert.equal((await call('POST', '/artifacts', BLANK, token)).status, 401);
  assert.deepEqual(await readdir(tmp.root), []);
});

test('deleting from a designs folder that can’t be written to says so in plain words, and moves nothing', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('folder modes do not refuse writes here');
  const { tmp, call } = await serve(t);
  const board = slugOf((await call('POST', '/artifacts', BLANK)).json);
  await tmp.writeDesign('poster', { 'design.json': JSON.stringify({ schema: 'design-chamber/design@1', kind: 'page', title: 'Poster' }), 'index.html': '<p>hi</p>' });
  const refusal = { error: 'bad-path', message: `Design Chamber is not allowed to write to ${tmp.root}. Pick a folder you own, for example in Documents.` };
  // Without a trash folder yet (making it is refused), then with one (the move itself is refused).
  for (const trashed of [false, true]) {
    if (trashed) await mkdir(tmp.at('.trash'));
    await chmod(tmp.root, 0o555);
    try {
      for (const slug of [board, 'poster']) assert.deepEqual((await call('DELETE', `/designs/${slug}`)).json, refusal, slug);
    } finally {
      await chmod(tmp.root, 0o755);
    }
    assert.deepEqual((await readdir(tmp.root)).filter((name) => !name.startsWith('.')).sort(), [board, 'poster']);
  }
});
