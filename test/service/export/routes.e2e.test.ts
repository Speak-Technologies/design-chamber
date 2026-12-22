// WP-A2a: the export job routes over a real loopback server (phase-3-technical §4 rows 1 to 5, §17):
// body validation, job ids, and, with a real browser, a PNG, a ZIP of pictures, a PDF with a link
// between screens and comment markers, the whole wall, and a saved version's export. Every file
// lands in the tmp root's export folder; nothing is written anywhere else.

import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { inflateSync } from 'node:zlib';

import { build } from 'esbuild';

import type { ExportJobBody, ExportJobResponse, ExportJobsResponse, ExportJobView, ExportPlanResponse } from '../../../src/shared/api.ts';
import { decodePng } from '../../../src/service/check/png-stitch.ts';
import { ensureExportJobs, type ExportEngineOverrides } from '../../../src/service/export/engine.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { registerExportRoutes } from '../../../src/service/routes/export.ts';
import { ensureVersionsService } from '../../../src/service/versions.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { readZip } from '../render/zip-reader.ts';
import { closureProblems } from './pptx-fixtures.ts';

const TOKEN = 'export-jobs-test-token-0123456789';

let probeCache: Promise<string> | null = null;
const exportProbe = (): Promise<string> => {
  probeCache ??= build({
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    legalComments: 'none',
    logLevel: 'warning',
    entryPoints: [path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'guest', 'probe', 'export-probe.ts')],
    globalName: '__dcExportProbe',
    write: false,
    minify: true,
  }).then((result) => result.outputFiles[0]?.text ?? '');
  return probeCache;
};

const page = (title: string, body: string, background = '#ffffff'): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>html,body{margin:0;background:${background};font:16px sans-serif}</style></head><body>${body}</body></html>`;

const designJson = (comments: unknown[] = []) => ({
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  viewports: [
    { id: 'laptop', label: 'Laptop', width: 640, height: 400 },
    { id: 'phone', label: 'Phone', width: 320, height: 480 },
  ],
  screens: [
    { id: 'cart', title: 'Cart', file: 'screens/cart.html' },
    { id: 'pay', title: 'Payment', file: 'screens/pay.html' },
  ],
  comments,
  designSystem: { confirmed: false },
});

type Harness = {
  ctx: FakeContext;
  tmp: TmpRoot;
  out: string;
  call(pathname: string, init?: { method?: string; body?: unknown; token?: string | null }): Promise<Response>;
  json<T>(pathname: string, init?: { method?: string; body?: unknown }): Promise<T>;
  waitFor(id: string): Promise<ExportJobView>;
};

const start = async (t: TestContext, overrides: ExportEngineOverrides = {}): Promise<Harness> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const out = path.join(tmp.root, '.downloads');
  ensureExportJobs(ctx, { downloadsDir: () => out, ...overrides });
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerExportRoutes(router, ctx);
  registerExportJobRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call: Harness['call'] = (pathname, init = {}) => {
    const headers: Record<string, string> = {};
    const bearer = init.token === undefined ? TOKEN : init.token;
    if (bearer !== null) headers.authorization = `Bearer ${bearer}`;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    return fetch(new URL(pathname, `http://127.0.0.1:${port}`), { method: init.method ?? 'GET', headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: AbortSignal.timeout(60_000) });
  };
  const json = async <T,>(pathname: string, init?: { method?: string; body?: unknown }): Promise<T> => {
    const response = await call(pathname, init);
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  };
  const waitFor = async (id: string): Promise<ExportJobView> => {
    for (let i = 0; i < 600; i += 1) {
      const { job } = await json<ExportJobResponse>(`/export-jobs/${id}`);
      if (job.state !== 'queued' && job.state !== 'running') return job;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('The export did not finish in time.');
  };
  return { ctx, tmp, out, call, json, waitFor };
};

const seed = async (tmp: TmpRoot, comments: unknown[] = []): Promise<void> => {
  await tmp.writeDesign('shop', {
    'design.json': designJson(comments),
    'screens/cart.html': page('Cart', '<h1 id="title">Cart</h1><a id="go" href="pay.html" style="display:block;width:200px;height:40px;background:#c00">Pay</a><a href="https://example.com/help">Help</a><div style="height:1200px"></div>'),
    'screens/pay.html': page('Payment', '<h1>Payment</h1>', '#0050ff'),
  });
};

const pngBody = (over: Partial<Extract<ExportJobBody, { kind: 'png' }>['options']> = {}): ExportJobBody => ({ kind: 'png', slug: 'shop', options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'visible', scale: 1, ...over } });

test('bad bodies are 400 before anything is read; unknown jobs 404; cancel is idempotent', async (t) => {
  const h = await start(t, { browserPath: () => '/usr/bin/fake-chrome' });
  await seed(h.tmp);
  const bad: unknown[] = [
    null,
    [],
    { kind: 'png' },
    { kind: 'png', slug: '../etc', options: pngBody() },
    { ...pngBody(), extra: 1 },
    { kind: 'png', slug: 'shop', options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'visible', scale: 3 } },
    { kind: 'png', slug: 'shop', options: { what: { scope: 'all' }, viewports: [], length: 'visible', scale: 1 } },
    { kind: 'png', slug: 'shop', options: { what: { scope: 'all' }, viewports: ['../x'], length: 'visible', scale: 1 } },
    { kind: 'png', slug: 'shop', options: { what: { scope: 'screens', screens: ['..\\x'] }, viewports: ['laptop'], length: 'visible', scale: 1 } },
    { kind: 'png', slug: 'shop', options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'all', scale: 1 } },
    { kind: 'pdf', slug: 'shop', options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'full', includeComments: 'yes' } },
    { kind: 'wall', slug: 'shop', version: '../v1' },
    { kind: 'zip', slug: 'shop' },
  ];
  for (const body of bad) {
    const answer = await h.call('/export-jobs', { method: 'POST', body });
    assert.equal(answer.status, 400, JSON.stringify(body));
  }
  // The address and the body must name the same design.
  assert.equal((await h.call('/designs/shop/export-plan', { method: 'POST', body: { ...pngBody(), slug: 'other' } })).status, 400);
  // A screen or size the design does not have.
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: pngBody({ viewports: ['tablet'] }) })).status, 400);
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: pngBody({ what: { scope: 'screens', screens: ['nope'] } }) })).status, 400);
  // A design that does not exist.
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: { ...pngBody(), slug: 'gone' } })).status, 404);
  // PPTX options are checked by its handler (WP-D) before anything is read.
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: { kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false } } })).status, 400);

  assert.equal((await h.call('/export-jobs/j_unknownjob1')).status, 404);
  assert.equal((await h.call('/export-jobs/not-a-job-id')).status, 404);
  assert.deepEqual(await h.json('/export-jobs/j_unknownjob1', { method: 'DELETE' }), { ok: true });
  assert.deepEqual(await h.json<ExportJobsResponse>('/export-jobs'), { jobs: [] });
  // Nothing was written.
  assert.deepEqual(await readdir(h.tmp.root).then((names) => names.filter((name) => name !== 'shop')), []);
});

test('the plan route answers counts and refuses without a browser; a job is then refused with the same sentence', async (t) => {
  const h = await start(t, { browserPath: () => null });
  await seed(h.tmp);
  const plan = await h.json<ExportPlanResponse>('/designs/shop/export-plan', { method: 'POST', body: pngBody({ viewports: ['laptop', 'phone'] }) });
  assert.equal(plan.artboards, 4);
  assert.equal(plan.browser, 'missing');
  assert.equal(plan.refusal?.reason, 'no-browser');
  const refused = await h.call('/export-jobs', { method: 'POST', body: pngBody() });
  assert.equal(refused.status, 422);
  assert.equal(((await refused.json()) as { message: string }).message, plan.refusal?.message);
});

test('with a browser: one PNG, a ZIP of pictures, a PDF with links and markers, the wall, and an old version', { timeout: 240_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const probe = await exportProbe();
  const h = await start(t, { browserPath: () => browser, exportProbe: () => probe });
  await seed(h.tmp, [
    {
      id: 'c_first1',
      screen: 'cart',
      viewport: 'laptop',
      anchor: { selector: '#title', text: 'Cart', html: '<h1 id="title">Cart</h1>', rect: { x: 10, y: 10, w: 60, h: 30 }, point: { x: 0.5, y: 0.5 } },
      body: 'Make the title bigger.',
      status: 'open',
      created: '2026-11-02T10:00:00.000Z',
      sentAt: null,
      sentVersion: null,
    },
  ]);
  const run = async (body: ExportJobBody): Promise<ExportJobView> => {
    const { job } = await h.json<ExportJobResponse>('/export-jobs', { method: 'POST', body });
    const done = await h.waitFor(job.id);
    assert.equal(done.state, 'done', JSON.stringify(done));
    return done;
  };

  // One picture, 2x, visible area.
  const one = await run(pngBody({ what: { scope: 'screens', screens: ['pay'] }, scale: 2 }));
  assert.equal(path.basename(one.result?.path ?? ''), 'shop-pay-laptop.png');
  const picture = decodePng(await readFile(one.result?.path ?? ''));
  assert.deepEqual([picture.width, picture.height], [1280, 800]);
  const middle = picture.rows[400];
  assert.ok(middle);
  assert.deepEqual([...middle.subarray(640 * 3, 640 * 3 + 3)], [0x00, 0x50, 0xff], 'the payment screen is blue');
  // Show in folder takes the issued path.
  assert.deepEqual(await h.json('/reveal', { method: 'POST', body: { path: one.result?.path } }), { ok: true });

  // A second identical export gets " (2)".
  const again = await run(pngBody({ what: { scope: 'screens', screens: ['pay'] }, scale: 2 }));
  assert.equal(path.basename(again.result?.path ?? ''), 'shop-pay-laptop (2).png');

  // Every screen at full length: a ZIP named for the design, entries by screen and size.
  const zip = await run(pngBody({ length: 'full' }));
  assert.equal(path.basename(zip.result?.path ?? ''), 'shop-pictures.zip');
  const zipBytes = await readFile(zip.result?.path ?? '');
  for (const name of ['cart-laptop@1x.png', 'pay-laptop@1x.png']) assert.ok(zipBytes.includes(Buffer.from(name)), name);

  // A PDF with comments: two board pages and one list page, a link to the payment page, a web link.
  const pdf = await run({ kind: 'pdf', slug: 'shop', options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'visible', includeComments: true } });
  assert.equal(path.basename(pdf.result?.path ?? ''), 'shop.pdf');
  const pdfText = (await readFile(pdf.result?.path ?? '')).toString('latin1');
  assert.ok(pdfText.startsWith('%PDF-'));
  assert.equal((pdfText.match(/\/Type\s*\/Page\b/g) ?? []).length, 3, 'two screens and one comment list');
  assert.match(pdfText, /\/URI\s*\(https:\/\/example\.com\/help\)/);
  assert.match(pdfText, /\/Dest\s*\[/, 'the Pay link goes to the payment page');

  // A deck (WP-D): a 2x picture a slide, and the Pay link on Cart jumps to the Payment slide (B15-3).
  const deck = await run({ kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false, notes: true } });
  assert.equal(path.basename(deck.result?.path ?? ''), 'shop.pptx');
  const deckParts = new Map(readZip(await readFile(deck.result?.path ?? '')).map((entry) => [entry.name, entry.data.toString('latin1')] as const));
  assert.deepEqual(closureProblems(new Map([...deckParts].map(([name, data]) => [name, Buffer.from(data, 'latin1')] as const))), []);
  const jump = /<a:hlinkClick r:id="(rId\d+)" action="ppaction:\/\/hlinksldjump"\/>/.exec(deckParts.get('ppt/slides/slide1.xml') ?? '');
  assert.ok(jump, 'the Pay link is a slide jump');
  assert.match(deckParts.get('ppt/slides/_rels/slide1.xml.rels') ?? '', new RegExp(`Id="${jump[1]}" Type="[^"]+/slide" Target="slide2\\.xml"`));
  const slidePicture = decodePng(Buffer.from(deckParts.get('ppt/media/image2.png') ?? '', 'latin1'));
  assert.deepEqual([slidePicture.width, slidePicture.height], [1280, 800]);
  assert.deepEqual([...(slidePicture.rows[400] ?? Buffer.alloc(0)).subarray(640 * slidePicture.channels, 640 * slidePicture.channels + 3)], [0x00, 0x50, 0xff], 'the payment slide is blue');

  // The whole wall.
  const wall = await run({ kind: 'wall', slug: 'shop' });
  assert.equal(path.basename(wall.result?.path ?? ''), 'shop-wall.png');
  const wallPicture = decodePng(await readFile(wall.result?.path ?? ''));
  assert.ok(wallPicture.width > 640 && wallPicture.height > 400);
  const blue = wallPicture.rows.some((row) => {
    for (let x = 0; x + 2 < row.length; x += wallPicture.channels) if (row[x] === 0x00 && row[x + 1] === 0x50 && row[x + 2] === 0xff) return true;
    return false;
  });
  assert.ok(blue, 'the payment board is pictured on the wall, not a placeholder');

  // A saved version: snapshot, change the screen, export the version: the old blue, the name -v1.
  const versions = ensureVersionsService(h.ctx);
  const snapshot = await versions.snapshot('shop', 'manual');
  assert.ok(snapshot);
  await h.tmp.write('shop/screens/pay.html', page('Payment', '<h1>Payment</h1>', '#00aa00'));
  const old = await run({ kind: 'png', slug: 'shop', version: snapshot.id, options: { what: { scope: 'screens', screens: ['pay'] }, viewports: ['laptop'], length: 'visible', scale: 1 } });
  assert.match(path.basename(old.result?.path ?? ''), /^shop-v\d+-pay-laptop\.png$/);
  const oldRow = decodePng(await readFile(old.result?.path ?? '')).rows[200];
  assert.deepEqual([...(oldRow ?? Buffer.alloc(0)).subarray(320 * 3, 320 * 3 + 3)], [0x00, 0x50, 0xff], 'the version is the blue one');

  // Nothing but finished files in the export folder; no staging left; nothing written outside it.
  const names = await readdir(h.out);
  assert.ok(names.every((name) => !name.startsWith('.dc-export-')), names.join(', '));
  const rootNames = (await readdir(h.tmp.root)).sort();
  assert.deepEqual(rootNames, ['.downloads', 'shop']);
  assert.ok((await stat(path.join(h.out, 'shop.pdf'))).size > 1000);
  const logs = JSON.stringify(h.ctx.logs);
  assert.ok(!logs.includes(TOKEN));
});

test('PNG, PDF and slides are made with reduced motion on: a fade its styles switch off is finished, one that ignores it is caught on its way', { timeout: 120_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const h = await start(t, { browserPath: () => browser });
  await seed(h.tmp);
  const fade = (css: string): string => page('Fade', `<style>#in{position:fixed;inset:0;background:#000}@keyframes in{from{opacity:0}}${css}</style><div id="in"></div>`);
  await h.tmp.write('shop/screens/cart.html', fade('#in{animation:in 3s}@media (prefers-reduced-motion: reduce){#in{animation:none}}'));
  await h.tmp.write('shop/screens/pay.html', fade('#in{animation:in 30s linear}'));
  const run = async (body: ExportJobBody): Promise<Buffer> => {
    const { job } = await h.json<ExportJobResponse>('/export-jobs', { method: 'POST', body });
    const done = await h.waitFor(job.id);
    assert.equal(done.state, 'done', JSON.stringify(done));
    return readFile(done.result?.path ?? '');
  };
  /** The red of a picture's first pixel. */
  const shade = (png: Buffer): number => decodePng(png).rows[0]?.[0] ?? -1;
  const picture = async (screen: string): Promise<number> => shade(await run(pngBody({ what: { scope: 'screens', screens: [screen] } })));

  assert.equal(await picture('cart'), 0);
  const caught = await picture('pay');
  assert.ok(caught > 100, `still fading in, got ${caught}`);

  const deck = new Map(readZip(await run({ kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false, notes: false } })).map((entry) => [entry.name, entry.data] as const));
  assert.equal(shade(deck.get('ppt/media/image1.png') ?? Buffer.alloc(0)), 0);

  // The PDF's picture is the PNG's own rows: a filter byte, then the first pixel.
  const pdf = await run({ kind: 'pdf', slug: 'shop', options: { what: { scope: 'screens', screens: ['cart'] }, viewports: ['laptop'], length: 'visible', includeComments: false } });
  const image = pdf.indexOf('/Subtype /Image');
  assert.ok(image >= 0);
  assert.equal(inflateSync(pdf.subarray(pdf.indexOf('stream\n', image) + 'stream\n'.length))[1], 0);
});

test('cancel stops a running export and leaves nothing behind', { timeout: 120_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const h = await start(t, { browserPath: () => browser, exportProbe: () => null });
  await seed(h.tmp);
  const { job } = await h.json<ExportJobResponse>('/export-jobs', { method: 'POST', body: pngBody({ viewports: ['laptop', 'phone'], length: 'full', scale: 2 }) });
  assert.deepEqual(await h.json(`/export-jobs/${job.id}`, { method: 'DELETE' }), { ok: true });
  const done = await h.waitFor(job.id);
  assert.equal(done.state, 'cancelled');
  assert.deepEqual(await readdir(h.out).catch(() => []), []);
});
