// Embedded parts through the composed service (documentation/specs/phase-4-data-technical.md AD-D18): the data routes
// register the picture provider for the designs root, the render service draws a page design's `<img data-dc-part>`
// as a picture, and a change to the data page reaches the design as a `files` change, with the real design index
// telling designs from data pages. The single-file export carries the same picture.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { composeService } from '../../../src/service/compose.ts';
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
