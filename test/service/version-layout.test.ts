// GET /designs/:slug/versions/:vid/layout (library and canvas §E row 2, "Viewing an old version shows its
// layout"): the version's own layout.json through the versions service, read with the same tolerant parser
// as the live file; a version without one, an unreadable one and a bad id. The bearer and traversal
// refusals for this route stay in p4-stub-routes.test.ts.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import type { VersionLayoutResponse } from '../../src/shared/api.ts';
import { LAYOUT_SCHEMA } from '../../src/shared/layout-json.ts';
import type { Logger } from '../../src/service/context.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../src/service/http.ts';
import { registerVersionsRoutes } from '../../src/service/routes/versions.ts';
import { ensureVersionsService } from '../../src/service/versions.ts';
import { createFakeContext } from '../helpers/fake-context.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';
import { canvasDesign } from './render/harness.ts';

const TOKEN = 'version-layout-token-0123456789';

const serve = async (t: TestContext) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-version-layout-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  registerVersionsRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const get = (url: string) => fetch(`http://127.0.0.1:${port}${url}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  return { tmp, ctx, get };
};

test("an old version shows the arrangement it held, not today's", async (t) => {
  const { tmp, ctx, get } = await serve(t);
  const old = { schema: LAYOUT_SCHEMA, boards: { 'a:home@laptop': { wall: 'main', x: 1, y: 2 } } };
  await tmp.writeDesign('demo', canvasDesign({ 'layout.json': JSON.stringify(old) }) as Parameters<typeof tmp.writeDesign>[1]);
  const versions = ensureVersionsService(ctx);
  const first = await versions.snapshot('demo', 'manual');
  assert.ok(first !== null);
  await writeFile(tmp.at('demo/layout.json'), '{ not json');
  const second = await versions.snapshot('demo', 'manual');
  assert.ok(second !== null);

  const answer = await get(`/designs/demo/versions/${first.id}/layout`);
  assert.equal(answer.status, 200);
  const body = (await answer.json()) as VersionLayoutResponse;
  assert.equal(body.layout.state, 'ok');
  assert.deepEqual(body.layout.layout, old);
  assert.match(body.layout.sha ?? '', /^[0-9a-f]{64}$/);

  const broken = (await (await get(`/designs/demo/versions/${second.id}/layout`)).json()) as VersionLayoutResponse;
  assert.equal(broken.layout.state, 'unreadable');
  assert.equal(broken.layout.layout, null);
});

test('a version without layout.json answers no layout; a bad or unknown id is refused', async (t) => {
  const { tmp, ctx, get } = await serve(t);
  await tmp.writeDesign('demo', canvasDesign() as Parameters<typeof tmp.writeDesign>[1]);
  const version = await ensureVersionsService(ctx).snapshot('demo', 'manual');
  assert.ok(version !== null);
  const body = (await (await get(`/designs/demo/versions/${version.id}/layout`)).json()) as VersionLayoutResponse;
  assert.deepEqual(body.layout, { sha: null, state: 'ok', layout: null, warnings: [] });
  assert.equal((await get('/designs/demo/versions/not-a-version/layout')).status, 400);
  assert.equal((await get('/designs/demo/versions/v999/layout')).status, 404);
  assert.equal((await get(`/designs/gone/versions/${version.id}/layout`)).status, 404);
});
