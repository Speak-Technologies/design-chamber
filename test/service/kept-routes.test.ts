// The "kept yours" routes (documentation/specs/phase-5-watch.md, part 5, Shapes): the checks in front of them, in order:
// the bearer token, the path parameter, the slug's folder, then a type this build knows. A1 registers both as stubs;
// B3 builds them and keeps these refusals.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { NEWER_TYPE_MESSAGE } from '../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../src/service/artifacts/store.ts';
import type { Logger } from '../../src/service/context.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../src/service/http.ts';
import { registerKeptRoutes } from '../../src/service/routes/kept.ts';
import { ROUTE_KEYS, ROUTE_OWNERS, splitRouteKey, type RouteKey } from '../../src/shared/api.ts';
import { createFakeContext } from '../helpers/fake-context.ts';
import { useServiceProcess } from '../helpers/service-process.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';
import { fakeRegistry } from './artifacts/fake-types.ts';

const TOKEN = 'kept-routes-token-0123456789';
const WATCH = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'WATCH');

const serve = async (t: TestContext) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-kept-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, fakeRegistry());
  registerKeptRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = (key: RouteKey, slug: string, token: string | null = TOKEN) => {
    const { method, pattern } = splitRouteKey(key);
    return fetch(`http://127.0.0.1:${port}${pattern.replace(':slug', slug)}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(method === 'GET' ? {} : { body: JSON.stringify({ action: 'dismiss-all' }) }),
    });
  };
  await tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  await tmp.write('ideas/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' });
  await tmp.write('later/artifact.json', { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Later' });
  await tmp.write('plain/notes.txt', 'mine');
  return { tmp, router, call };
};

/** Every file under a folder with its bytes, so a test can prove nothing was written. */
const snapshot = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    out.push(entry.isFile() ? `${full}:${(await readFile(full)).toString('base64')}` : `${full}/`);
  }
  return out.sort();
};

test('kept: both routes are registered and refuse a missing or wrong token with 401', async (t) => {
  const { router, call } = await serve(t);
  assert.equal(WATCH.length, 2);
  assert.deepEqual([...router.registered()].sort(), [...WATCH].sort());
  for (const key of WATCH) {
    for (const token of [null, 'wrong-token']) {
      const answer = await call(key, 'shop', token);
      assert.equal(answer.status, 401, `${key} ${String(token)}`);
      assert.deepEqual(await answer.json(), { error: 'unauthorized', message: 'This request did not carry the service token.' });
    }
  }
});

test('kept: a slug that steps out is refused, a missing folder is 404, a newer type is 409, and nothing is written', async (t) => {
  const { tmp, call } = await serve(t);
  const before = await snapshot(tmp.root);
  for (const key of WATCH) {
    for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b', '.trash']) {
      assert.equal((await call(key, hostile)).status, 400, `${key} ${hostile}`);
    }
    for (const gone of ['nowhere', 'plain']) assert.equal((await call(key, gone)).status, 404, `${key} ${gone}`);
    const newer = await call(key, 'later');
    assert.equal(newer.status, 409, key);
    assert.deepEqual(await newer.json(), { error: 'conflict', message: NEWER_TYPE_MESSAGE }, key);
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

test('kept: past the checks both answer 500 "Not built yet." on a design and on a board until B3, and write nothing', async (t) => {
  const { tmp, call } = await serve(t);
  const before = await snapshot(tmp.root);
  for (const key of WATCH) {
    for (const slug of ['shop', 'ideas']) {
      const answer = await call(key, slug);
      assert.equal(answer.status, 500, `${key} ${slug}`);
      assert.deepEqual(await answer.json(), { error: 'internal', message: 'Not built yet.' }, `${key} ${slug}`);
    }
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

test('kept: the composed service registers both routes, behind its token', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-kept-composed-');
  const settings = await tmp.write('settings.json', { version: 1, root: path.join(tmp.root, 'designs') });
  const service = await useServiceProcess(t, { DC_SETTINGS_PATH: settings });
  for (const method of ['GET', 'POST'] as const) {
    const init = method === 'POST' ? { method, body: { action: 'dismiss-all' } } : { method };
    assert.equal((await service.request('/designs/nowhere/kept', { ...init, token: 'wrong' })).status, 401, method);
    const answer = await service.request('/designs/nowhere/kept', init);
    assert.equal(answer.status, 404, method);
    assert.notEqual(((await answer.json()) as { message: string }).message, 'There is no such route.', method);
  }
});
