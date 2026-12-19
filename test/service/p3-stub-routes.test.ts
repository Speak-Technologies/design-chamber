// Phase 3 T0 (documentation/specs/phase-3-technical.md §18): the 15 new routes are registered as stubs,
// behind the same bearer check and path-parameter gate as every other route. Each package that builds
// routes moves them to BUILT below and keeps the refusals.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import { ROUTE_KEYS, ROUTE_OWNERS, splitRouteKey, type RouteKey } from '../../src/shared/api.ts';
import type { Logger, ServiceContext } from '../../src/service/context.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../src/service/http.ts';
import { registerCaptureRoutes } from '../../src/service/routes/capture.ts';
import { registerExportJobRoutes } from '../../src/service/routes/export-jobs.ts';
import { registerHandoffRoutes } from '../../src/service/routes/handoff.ts';
import { registerReferencesRoutes } from '../../src/service/routes/references.ts';
import { createFakeContext } from '../helpers/fake-context.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

const TOKEN = 'p3-stub-routes-token-0123456789';
const P3 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P3');

const serve = async (t: TestContext) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  // The capture routes register their job kind on the context's export engine (WP-H), so the
  // context is a real fake on a scratch root; the stubs never read it.
  const tmp = await useTmpRoot(t, 'dc-p3-stub-');
  const ctx: ServiceContext = createFakeContext({ root: tmp.root });
  t.after(() => (ctx as ReturnType<typeof createFakeContext>).dispose());
  for (const register of [registerExportJobRoutes, registerHandoffRoutes, registerReferencesRoutes, registerCaptureRoutes]) register(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = (key: RouteKey, param: (name: string) => string, token: string | null = TOKEN) => {
    const { method, pattern } = splitRouteKey(key);
    const url = pattern.replace(/:([A-Za-z]+)/g, (_match, name: string) => param(name));
    return fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
    });
  };
  return { router, call };
};

const SAMPLE: Readonly<Record<string, string>> = { slug: 'checkout', jobId: 'j_abcdefgh1234' };
const sample = (name: string): string => SAMPLE[name] ?? 'x';

test('the four Phase 3 route files register exactly the 15 P3 routes', async (t) => {
  const { router } = await serve(t);
  assert.equal(P3.length, 15);
  assert.deepEqual([...router.registered()].sort(), [...P3].sort());
});

test('every Phase 3 route refuses a missing or wrong token with 401', async (t) => {
  const { call } = await serve(t);
  for (const key of P3) {
    for (const token of [null, 'wrong-token']) {
      const answer = await call(key, sample, token);
      assert.equal(answer.status, 401, `${key} ${String(token)}`);
      assert.deepEqual(await answer.json(), { error: 'unauthorized', message: 'This request did not carry the service token.' });
    }
  }
});

test('every Phase 3 route with a path parameter refuses an encoded separator (traversal) with 400', async (t) => {
  const { call } = await serve(t);
  const withParams = P3.filter((key) => key.includes(':'));
  assert.equal(withParams.length, 12, 'all but POST /export-jobs, GET /export-jobs and POST /capture-check carry a param');
  for (const key of withParams) {
    for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b']) {
      const answer = await call(key, () => hostile);
      assert.equal(answer.status, 400, `${key} ${hostile}`);
      assert.equal(((await answer.json()) as { error: string }).error, 'bad-path', `${key} ${hostile}`);
    }
  }
});

// Routes a package has built since T0, each with its own tests.
const BUILT: ReadonlySet<RouteKey> = new Set<RouteKey>([
  // WP-E: test/service/references/*.test.ts
  'GET /designs/:slug/references',
  'POST /designs/:slug/references',
  'PATCH /designs/:slug/references',
  'GET /designs/:slug/references/preview',
  'POST /designs/:slug/references/remove',
  'POST /designs/:slug/references/undo',
  'POST /designs/:slug/references/told',
  // WP-A2a: test/service/export/*.test.ts
  'POST /designs/:slug/export-plan',
  'POST /export-jobs',
  'GET /export-jobs',
  'GET /export-jobs/:jobId',
  'DELETE /export-jobs/:jobId',
  // WP-I: test/service/handoff/*.test.ts
  'GET /designs/:slug/handoff',
  'POST /designs/:slug/handoff/started',
  // WP-H: test/service/capture/*.test.ts
  'POST /capture-check',
]);

test('every Phase 3 route not built yet answers 500 "Not built yet." with the token', async (t) => {
  const { call } = await serve(t);
  for (const key of P3.filter((route) => !BUILT.has(route))) {
    const answer = await call(key, sample);
    assert.equal(answer.status, 500, key);
    assert.deepEqual(await answer.json(), { error: 'internal', message: 'Not built yet.' }, key);
  }
});
