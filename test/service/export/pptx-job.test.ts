// WP-D (phase-3-technical AD-6, AD-11, B15-3; requirement spec §15 "PPTX export"): the PPTX job kind
// through the real routes and engine, with the browser replaced by a fake render loop that pictures
// each screen in its own colour and answers the export probe. The deck follows the Present sequence
// (the same function the stage uses), skipped screens are named in the result, a link to another
// slide becomes a slide jump, a screen that fails becomes a labelled slide, a row over the row cap
// still gives every screen a slide in order, and bad requests are refused before anything is read.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView, ExportPlanResponse } from '../../../src/shared/api.ts';
import { parseDesignJsonText } from '../../../src/shared/design-json.ts';
import { ROW_SCREENS_MAX } from '../../../src/shared/limits.ts';
import { presentSequence } from '../../../src/shared/present-sequence.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { NOTHING_RENDERED_SENTENCE } from '../../../src/service/export/jobs.ts';
import { NO_BROWSER_SENTENCE } from '../../../src/service/export/plan.ts';
import { PPTX_PAGE_SENTENCE, PPTX_PICTURES_NOTE } from '../../../src/service/export/runners.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { readZip } from '../render/zip-reader.ts';
import { closureProblems, relsOf, solidPng, text } from './pptx-fixtures.ts';

const TOKEN = 'pptx-job-test-token-0123456789abcdef';

type Link = { rect: { x: number; y: number; width: number; height: number }; kind: 'screen' | 'web'; target: string };
type Behaviour = { fail?: ReadonlySet<string>; links?: Readonly<Record<string, Link[]>>; probes?: string[] };

/** The render loop, faked: every artboard is loaded and pictured (a solid colour) unless its file is in `fail`. */
const fakeRender =
  (behaviour: Behaviour): typeof renderArtboards =>
  async (deps) => {
    for (const art of deps.plan) {
      if (deps.signal?.aborted === true) break;
      const loaded = await deps.loadDocument(art.file);
      assert.ok(loaded.ok, `${art.file} loads`);
      if (behaviour.fail?.has(art.file) === true) continue;
      const shade = [...art.file].reduce((sum, ch) => sum + (ch.codePointAt(0) ?? 0), 0) % 256;
      const page: InspectPage = {
        evaluate: async (expression) => {
          if (expression.includes('__dcExportProbe')) {
            behaviour.probes?.push(art.file);
            return { docHeight: art.viewport.height, links: behaviour.links?.[art.file] ?? [], copy: [], anchors: [] };
          }
          return art.viewport.height * 3;
        },
        scrollTo: async () => undefined,
        capture: async (clip) => {
          const scale = (art.scale ?? 1) * (clip.scale ?? 1);
          return solidPng(Math.round((clip.width ?? art.viewport.width) * scale), Math.round(clip.height * scale), [shade, 100, 200]);
        },
        save: async () => '',
        forceState: async () => false,
        computedStyle: async () => null,
        animationFrames: async () => null,
      };
      await deps.inspect?.(page, art);
    }
    return { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
  };

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 320, height: 200 };
const TABLET = { id: 'tablet', label: 'Tablet', width: 200, height: 320 };

const designJson = (screens: unknown[], over: Record<string, unknown> = {}) => ({
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  viewports: [LAPTOP, TABLET],
  screens,
  comments: [],
  designSystem: { confirmed: false },
  ...over,
});

const html = (title: string): string => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;

const SCREENS = [
  { id: 'home', title: 'Home', file: 'screens/home.html', description: 'Where it starts.' },
  { id: 'cart', title: 'Cart', file: 'screens/cart.html', flow: 'Checkout' },
  { id: 'shipping', title: 'Shipping', file: 'screens/shipping.html', flow: 'Checkout' },
  { id: 'draft', title: 'Draft', file: 'screens/draft.html' },
  { id: 'pricing', title: 'Pricing', file: 'screens/pricing.html' },
  { id: 'pricing-b', title: 'Pricing bold', file: 'screens/pricing-b.html', direction: { of: 'pricing', letter: 'B', name: 'Bold' } },
  { id: 'kiosk', title: 'Kiosk', file: 'screens/kiosk.html', viewports: ['tablet'] },
];

const seedShop = async (tmp: TmpRoot): Promise<void> => {
  const files: Record<string, string | object> = { 'design.json': designJson(SCREENS) };
  for (const screen of SCREENS) if (screen.id !== 'draft') files[screen.file] = html(screen.title);
  await tmp.writeDesign('shop', files);
};

type Harness = {
  tmp: TmpRoot;
  out: string;
  call(pathname: string, init?: { method?: string; body?: unknown; token?: string | null }): Promise<Response>;
  run(body: unknown): Promise<ExportJobView>;
};

const start = async (t: TestContext, behaviour: Behaviour = {}, browser: string | null = '/usr/bin/fake-chrome'): Promise<Harness> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const out = path.join(tmp.root, '.downloads');
  ensureExportJobs(ctx, {
    downloadsDir: () => out,
    browserPath: () => browser,
    exportProbe: () => 'window.__dcExportProbe = {}',
    launch: async () => ({ openBrowser: () => Promise.reject(new Error('The fake render never opens a browser.')), close: async () => undefined }),
    render: fakeRender(behaviour),
  });
  const router = createRouter({ token: TOKEN, log: ctx.log });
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
    return fetch(new URL(pathname, `http://127.0.0.1:${port}`), { method: init.method ?? 'GET', headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: AbortSignal.timeout(30_000) });
  };
  const run: Harness['run'] = async (body) => {
    const answer = await call('/export-jobs', { method: 'POST', body });
    assert.equal(answer.status, 200, await answer.clone().text());
    const { job } = (await answer.json()) as ExportJobResponse;
    for (let i = 0; i < 400; i += 1) {
      const polled = (await (await call(`/export-jobs/${job.id}`)).json()) as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The export did not finish in time.');
  };
  return { tmp, out, call, run };
};

const pptxBody = (over: Record<string, unknown> = {}, slug = 'shop') => ({ kind: 'pptx', slug, options: { viewport: 'laptop', includeDirections: false, notes: true, ...over } });

const readDeck = async (file: string): Promise<Map<string, Buffer>> => new Map(readZip(await readFile(file)).map((entry) => [entry.name, entry.data] as const));

/** Slide titles in deck order (the title placeholder's text). */
const slideTitles = (parts: Map<string, Buffer>): string[] => {
  const order = [...text(parts, 'ppt/presentation.xml').matchAll(/<p:sldId id="\d+" r:id="(rId\d+)"\/>/g)].map((match) => match[1]);
  const rels = relsOf(text(parts, 'ppt/_rels/presentation.xml.rels'));
  return order.map((id) => {
    const target = rels.find((rel) => rel.id === id)?.target ?? '';
    return /<p:ph type="title"\/>[^]*?<a:t>([^<]*)<\/a:t>/.exec(text(parts, `ppt/${target}`))?.[1] ?? '';
  });
};

test('the deck is the Present sequence: same order, directions only when asked, skipped screens named', async (t) => {
  const h = await start(t);
  await seedShop(h.tmp);

  const plan = (await (await h.call('/designs/shop/export-plan', { method: 'POST', body: pptxBody() })).json()) as ExportPlanResponse;
  assert.equal(plan.refusal, null);
  assert.equal(plan.artboards, 4);
  assert.deepEqual(plan.skipped, { unwritten: ['Draft'], missingSize: ['Kiosk, Laptop'] });

  const job = await h.run(pptxBody());
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.equal(path.basename(job.result?.path ?? ''), 'shop.pptx');
  assert.deepEqual(job.result?.failed, []);
  assert.ok(job.result?.notes.includes(PPTX_PICTURES_NOTE));
  assert.ok(job.result?.notes.includes('Not written yet, so not in the deck: Draft.'), JSON.stringify(job.result?.notes));
  assert.ok(job.result?.notes.includes('Not made at Laptop, so not in the deck: Kiosk.'), JSON.stringify(job.result?.notes));

  const parts = await readDeck(job.result?.path ?? '');
  assert.deepEqual(closureProblems(parts), []);
  const stage = presentSequence({ kind: 'canvas', title: 'Shop', screens: parseDesignJsonText(JSON.stringify(designJson(SCREENS)), { kind: 'canvas', fallbackTitle: 'Shop', fallbackTime: '2026-11-01T10:00:00.000Z' }).design.screens, viewports: [LAPTOP, TABLET], viewport: 'laptop', includeDirections: false, isWritten: (file) => file !== 'screens/draft.html' });
  assert.deepEqual(slideTitles(parts), stage.steps.map((step) => step.title), 'the deck and the stage agree');
  assert.deepEqual(slideTitles(parts), ['Home', 'Cart', 'Shipping', 'Pricing']);
  // Notes: title, blank, description.
  assert.match(text(parts, 'ppt/notesSlides/notesSlide1.xml'), /<a:t>Home<\/a:t>[^]*<a:t>Where it starts\.<\/a:t>/);
  assert.match(text(parts, 'ppt/slides/slide1.xml'), /descr="Shop, Home"/);
  assert.match(text(parts, 'docProps/core.xml'), /<dc:title>Shop<\/dc:title>/);
  // 2x pictures of the visible area.
  const png = parts.get('ppt/media/image1.png');
  assert.ok(png);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [LAPTOP.width * 2, LAPTOP.height * 2]);
  // Nothing but the deck in the export folder.
  assert.deepEqual(await readdir(h.out), ['shop.pptx']);

  const withDirections = await h.run(pptxBody({ includeDirections: true, notes: false }));
  const second = await readDeck(withDirections.result?.path ?? '');
  assert.equal(path.basename(withDirections.result?.path ?? ''), 'shop (2).pptx', 'never replaces the first');
  assert.deepEqual(slideTitles(second), ['Home', 'Cart', 'Shipping', 'Pricing', 'Pricing bold']);
  assert.deepEqual([...second.keys()].filter((name) => /notes/i.test(name)), []);
});

test('a link to a screen in the deck jumps to its slide; links elsewhere are left out (B15-3)', async (t) => {
  const probes: string[] = [];
  const h = await start(t, {
    probes,
    links: {
      'screens/cart.html': [
        { rect: { x: 4, y: 4, width: 20, height: 10 }, kind: 'screen', target: 'screens/shipping.html' },
        { rect: { x: 30, y: 4, width: 20, height: 10 }, kind: 'screen', target: 'screens/kiosk.html' },
        { rect: { x: 30, y: 20, width: 20, height: 10 }, kind: 'web', target: 'https://example.com/' },
        { rect: { x: 0, y: 30, width: 10, height: 10 }, kind: 'screen', target: 'screens/cart.html' },
      ],
    },
  });
  await seedShop(h.tmp);
  const job = await h.run(pptxBody());
  assert.equal(job.state, 'done');
  assert.deepEqual(probes, ['screens/home.html', 'screens/cart.html', 'screens/shipping.html', 'screens/pricing.html'], 'links are asked of every slide');
  const parts = await readDeck(job.result?.path ?? '');
  const cart = text(parts, 'ppt/slides/slide2.xml');
  assert.equal((cart.match(/hlinkClick/g) ?? []).length, 1, 'only the link to a slide in the deck');
  const relId = /<a:hlinkClick r:id="(rId\d+)" action="ppaction:\/\/hlinksldjump"\/>/.exec(cart)?.[1];
  assert.equal(relsOf(text(parts, 'ppt/slides/_rels/slide2.xml.rels')).find((rel) => rel.id === relId)?.target, 'slide3.xml', 'Cart goes to Shipping');
  // 320 css px across 12 192 000 EMU: 38 100 EMU a px.
  assert.match(cart, /<a:off x="152400" y="152400"\/><a:ext cx="762000" cy="381000"\/>/);
  assert.deepEqual(closureProblems(parts), []);
});

test('a screen that fails becomes a labelled slide and is listed; when every one fails nothing is saved', async (t) => {
  const h = await start(t, { fail: new Set(['screens/shipping.html']) });
  await seedShop(h.tmp);
  const job = await h.run(pptxBody());
  assert.equal(job.state, 'done');
  assert.deepEqual(job.result?.failed, [{ screen: 'Shipping', viewport: 'Laptop', reason: "It couldn't be rendered." }]);
  const parts = await readDeck(job.result?.path ?? '');
  assert.deepEqual(slideTitles(parts), ['Home', 'Cart', 'Shipping', 'Pricing'], 'the slide keeps its place');
  assert.match(text(parts, 'ppt/slides/slide3.xml'), /Couldn&apos;t render Shipping at Laptop/);
  assert.ok(!parts.has('ppt/media/image3.png'));
  assert.deepEqual(closureProblems(parts), []);

  const none = await start(t, { fail: new Set(SCREENS.map((screen) => screen.file)) });
  await seedShop(none.tmp);
  const failed = await none.run(pptxBody());
  assert.equal(failed.state, 'failed');
  assert.equal(failed.error, NOTHING_RENDERED_SENTENCE);
  assert.deepEqual(await readdir(none.out).catch(() => []), [], 'nothing saved, no staging left');
});

test(`a row of 20 screens (over the row cap of ${ROW_SCREENS_MAX}) still gives every screen a slide, in list order`, async (t) => {
  const h = await start(t);
  const screens = Array.from({ length: 20 }, (_, n) => ({ id: `s${n + 1}`, title: `Screen ${n + 1}`, file: `screens/s${n + 1}.html`, row: 'Gallery' }));
  const files: Record<string, string | object> = { 'design.json': designJson(screens) };
  for (const screen of screens) files[screen.file] = html(screen.title);
  await h.tmp.writeDesign('gallery', files);
  const job = await h.run(pptxBody({}, 'gallery'));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(slideTitles(await readDeck(job.result?.path ?? '')), screens.map((screen) => screen.title));
});

test('refused before anything is read: no token, a bad slug, bad options, a size the design lacks, a page, no browser, nothing at the size', async (t) => {
  const h = await start(t);
  await seedShop(h.tmp);
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: pptxBody(), token: null })).status, 401);
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: pptxBody(), token: 'wrong-token-wrong-token-wrong-token' })).status, 401);
  assert.equal((await h.call('/designs/shop/export-plan', { method: 'POST', body: pptxBody(), token: null })).status, 401);
  for (const slug of ['../etc', '..\\shop', '/abs', 'C:shop', '%2e%2e']) assert.equal((await h.call('/export-jobs', { method: 'POST', body: pptxBody({}, slug) })).status, 400, slug);
  const bad: unknown[] = [
    { kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false } },
    { kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false, notes: true, version: 'v1' } },
    { kind: 'pptx', slug: 'shop', options: { viewport: '../laptop', includeDirections: false, notes: true } },
    { kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: 'no', notes: true } },
    { kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false, notes: 1 } },
    { kind: 'pptx', slug: 'shop', options: [] },
    { kind: 'pptx', slug: 'shop', options: { viewport: 'laptop', includeDirections: false, notes: true }, version: 'v1' },
    pptxBody({ viewport: 'phone' }),
  ];
  for (const body of bad) assert.equal((await h.call('/export-jobs', { method: 'POST', body })).status, 400, JSON.stringify(body));

  await h.tmp.writeDesign('one-page', { 'design.json': designJson([], { kind: 'page', viewports: [LAPTOP] }), 'index.html': html('One') });
  const page = await h.call('/export-jobs', { method: 'POST', body: pptxBody({}, 'one-page') });
  assert.equal(page.status, 422);
  assert.equal(((await page.json()) as { message: string }).message, PPTX_PAGE_SENTENCE);

  await h.tmp.writeDesign('kiosk', { 'design.json': designJson([{ id: 'k', title: 'K', file: 'screens/k.html', viewports: ['tablet'] }]), 'screens/k.html': html('K') });
  const nothing = await h.call('/export-jobs', { method: 'POST', body: pptxBody({}, 'kiosk') });
  assert.equal(nothing.status, 422);
  assert.equal(((await nothing.json()) as { message: string }).message, "None of these screens is made at Laptop, so there's nothing to export.");

  const noBrowser = await start(t, {}, null);
  await seedShop(noBrowser.tmp);
  const plan = (await (await noBrowser.call('/designs/shop/export-plan', { method: 'POST', body: pptxBody() })).json()) as ExportPlanResponse;
  assert.equal(plan.browser, 'missing');
  assert.equal(plan.refusal?.message, NO_BROWSER_SENTENCE);
  assert.equal((await noBrowser.call('/export-jobs', { method: 'POST', body: pptxBody() })).status, 422);
  assert.deepEqual(await readdir(h.out).catch(() => []), [], 'nothing was written');
});
