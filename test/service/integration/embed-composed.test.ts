// Embedded parts through the composed service (documentation/specs/phase-4-data-technical.md AD-D18): the data routes
// register the picture provider for the designs root, the render service draws a page design's `<img data-dc-part>`
// as a picture, and a change to the data page reaches the design as a `files` change, with the real design index
// telling designs from data pages. The single-file export carries the same picture.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';

import { composeService } from '../../../src/service/compose.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { ensureRenderService } from '../../../src/service/render-cache.ts';
import { bundleDocument, createLiveFileSource } from '../../../src/service/bundle.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith, SALES_CSV } from '../data/data-fixtures.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

test('composed: a design embeds a part as a picture, its export too, and a data change reaches the design', async (t) => {
  const tmp = await useTmpRoot(t);
  const root = tmp.at('designs');
  const at = '2026-12-20T10:00:00.000Z';
  await mkdir(path.join(root, 'sales', 'sources'), { recursive: true });
  await writeFile(path.join(root, 'sales', 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' }));
  await writeFile(path.join(root, 'sales', 'data.json'), JSON.stringify(definitionWith()));
  await writeFile(path.join(root, 'sales', 'sources', 'sales.csv'), SALES_CSV);
  await mkdir(path.join(root, 'shop'), { recursive: true });
  await writeFile(path.join(root, 'shop', 'design.json'), JSON.stringify({ version: 1, kind: 'page', title: 'Shop', created: at, updated: at }));
  await writeFile(path.join(root, 'shop', 'index.html'), '<!doctype html><html><head></head><body><img data-dc-part="sales#revenue" width="400" height="200" alt="Revenue"></body></html>');
  const settingsPath = tmp.at('settings.json');
  await writeFile(settingsPath, `${JSON.stringify({ version: 1, root })}\n`, 'utf8');
  const service = await composeService({ token: 'embed-composed-token', log: quiet, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: settingsPath }, homeDir: tmp.at('home') });
  t.after(() => service.dispose());
  const { ctx } = service;
  assert.ok(await ctx.designIndex.ready(5_000));

  const renders = ensureRenderService(ctx);
  const meta = await renders.render('shop', {});
  let doc = '';
  for (let n = 0; n < meta.chunks; n += 1) doc += renders.chunk(meta.key, n);
  assert.match(doc, /<picture data-dc-part="sales#revenue"><source media="\(prefers-color-scheme: dark\)" srcset="data:image\/svg\+xml;base64,/);
  const svg = Buffer.from(/<img src="data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"/.exec(doc)?.[1] ?? '', 'base64').toString('utf8');
  assert.match(svg, /Revenue/);
  assert.match(svg, /700/);

  // The single-file export is the same bundler, so it carries the picture as it is now.
  const exported = await bundleDocument(createLiveFileSource(path.join(ctx.settings.root(), 'shop')), 'index.html', { mode: 'export' });
  assert.match(exported.html, /<picture data-dc-part="sales#revenue">/);

  const events: ChangeEvent[] = [];
  const off = ctx.hub.subscribe((event) => events.push(event));
  t.after(off);
  ctx.hub.emit({ slug: 'sales', kind: 'files', files: ['data.json'] });
  assert.deepEqual(
    events.filter((one) => one.slug === 'shop').map((one) => [one.kind, one.files, one.origin]),
    [['files', ['index.html'], 'user']],
  );
});

test('composed: POST /open-request opens a known data page too (a click on an embedded part); everything else is refused as before', async (t) => {
  const tmp = await useTmpRoot(t);
  const root = tmp.at('designs');
  const at = '2026-12-20T10:00:00.000Z';
  await mkdir(path.join(root, 'sales', 'sources'), { recursive: true });
  await writeFile(path.join(root, 'sales', 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' }));
  await writeFile(path.join(root, 'sales', 'data.json'), JSON.stringify(definitionWith()));
  await mkdir(path.join(root, 'future'), { recursive: true });
  await writeFile(path.join(root, 'future', 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@9', type: 'hologram', title: 'Later' }));
  await mkdir(path.join(root, 'shop'), { recursive: true });
  await writeFile(path.join(root, 'shop', 'design.json'), JSON.stringify({ version: 1, kind: 'page', title: 'Shop', created: at, updated: at }));
  await writeFile(path.join(root, 'shop', 'index.html'), '<p>shop</p>');
  await mkdir(path.join(root, 'plain'), { recursive: true });
  const settingsPath = tmp.at('settings.json');
  await writeFile(settingsPath, `${JSON.stringify({ version: 1, root })}\n`, 'utf8');
  const token = 'embed-open-token';
  const service = await composeService({ token, log: quiet, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: settingsPath }, homeDir: tmp.at('home') });
  t.after(() => service.dispose());
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, body?: unknown, auth: string | null = token): Promise<{ status: number; json: unknown }> => {
    const answer = await fetch(`http://127.0.0.1:${port}/open-request`, { method, headers: auth === null ? {} : { authorization: `Bearer ${auth}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await answer.text();
    return { status: answer.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  };

  assert.equal((await call('POST', { slug: 'sales' })).status, 200);
  const taken = (await call('DELETE')).json as { request: { slug?: string; intent?: string } | null };
  assert.equal(taken.request?.slug, 'sales');
  assert.equal(taken.request?.intent, 'view');

  assert.equal((await call('POST', { slug: 'shop' })).status, 200, 'a design as before');
  assert.equal((await call('DELETE')).status, 200);
  assert.equal((await call('POST', { slug: 'future' })).status, 409, 'an item of a newer build');
  assert.equal((await call('POST', { slug: 'missing' })).status, 404);
  assert.equal((await call('POST', { slug: 'plain' })).status, 404, 'a folder that is no item');
  for (const slug of ['../sales', 'sales/..', 'C:\\sales', '..\\sales', 'Sales', '']) assert.equal((await call('POST', { slug })).status, 400, slug);
  assert.equal((await call('POST', { slug: 'sales' }, null)).status, 401);
  assert.equal((await call('POST', { slug: 'sales' }, 'wrong')).status, 401);
  assert.equal(((await call('DELETE')).json as { request: unknown }).request, null, 'nothing refused was left');
});
