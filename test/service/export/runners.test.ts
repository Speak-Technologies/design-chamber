// QA round 1 (phase-3-technical §17, `runners.ts`): the picture kinds' notes and failed lists through
// the real routes and engine, with the browser replaced by a fake render loop (the `render` and
// `launch` seams). Covers a page design's names (its label is only the size), a canvas direction's
// name, full length up to the cut and the cut note, a failed screen beside the saved ones, nothing
// rendered, a design file removed while exporting, the whole wall's notes (no "internet" note for its
// own document), the wall's Show at choices, and a write into the export folder that fails.

import assert from 'node:assert/strict';
import { readdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView, ExportPlanResponse } from '../../../src/shared/api.ts';
import { SCREENS_MAX } from '../../../src/shared/limits.ts';
import type { CheckFindingData } from '../../../src/shared/types.ts';
import type { InspectPage, PlannedArtboard, renderArtboards } from '../../../src/service/check/render.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { NOTHING_RENDERED_SENTENCE } from '../../../src/service/export/jobs.ts';
import { asSaveFailure, EXPORT_WALL_GONE_MESSAGE, nameOf, viewChoicesOf } from '../../../src/service/export/runners.ts';
import { DeliveryError } from '../../../src/service/export/deliver.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportJobRoutes, SHOW_AT_ID_MAX } from '../../../src/service/routes/export-jobs.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { readZip } from '../render/zip-reader.ts';
import { solidPng } from './pptx-fixtures.ts';

const TOKEN = 'runners-test-token-0123456789abcdef0123';

type Behaviour = {
  /** `file` or `file@viewport` that fails to render. */
  fail?: ReadonlySet<string>;
  /** Document height per file (default: three viewport heights). */
  heights?: Readonly<Record<string, number>>;
  /** Requests the page made that the offline browser blocked, per file. */
  blocked?: Readonly<Record<string, string[]>>;
  /** Called before a file is loaded (to change the design mid-export). */
  beforeLoad?: (file: string) => Promise<void>;
  /** Every artboard the job asked for, in order. */
  seen?: PlannedArtboard[];
  /** The documents the job wrote itself (comment pages, the wall), by file. */
  ours?: Map<string, string>;
};

/** The render loop, faked as the real one reports: a failed load or a listed failure is a `render-failed` finding. */
const fakeRender =
  (behaviour: Behaviour): typeof renderArtboards =>
  async (deps) => {
    const findings: CheckFindingData[] = [];
    for (const art of deps.plan) {
      if (deps.signal?.aborted === true) break;
      behaviour.seen?.push(art);
      const where = { file: art.file, screen: art.screen, viewport: art.viewport.id };
      await behaviour.beforeLoad?.(art.file);
      const loaded = await deps.loadDocument(art.file);
      if (!loaded.ok) {
        findings.push({ code: 'render-failed', ...where });
        continue;
      }
      if (art.file.startsWith('.dc/')) behaviour.ours?.set(art.file, loaded.html);
      if (behaviour.fail?.has(art.file) === true || behaviour.fail?.has(`${art.file}@${art.viewport.id}`) === true) {
        findings.push({ code: 'render-failed', ...where });
        continue;
      }
      const docHeight = behaviour.heights?.[art.file] ?? art.viewport.height * 3;
      const page: InspectPage = {
        evaluate: async (expression) => (expression.includes('__dcExportProbe') ? { docHeight, links: [], copy: [], anchors: [] } : docHeight),
        scrollTo: async () => undefined,
        capture: async (clip) => {
          const scale = (art.scale ?? 1) * (clip.scale ?? 1);
          return solidPng(Math.round((clip.width ?? art.viewport.width) * scale), Math.round(clip.height * scale), [40, 100, 200]);
        },
        save: async () => '',
        forceState: async () => false,
        computedStyle: async () => null,
        animationFrames: async () => null,
      };
      const inspected = await deps.inspect?.(page, art);
      if (inspected === null) {
        findings.push({ code: 'render-failed', ...where });
        continue;
      }
      for (const url of behaviour.blocked?.[art.file] ?? []) findings.push({ code: 'request-blocked', ...where, detail: url });
    }
    return { artboards: [], findings, notRendered: 0, stoppedBy: null, unavailable: false };
  };

type Harness = {
  ctx: FakeContext;
  tmp: TmpRoot;
  out: string;
  call(pathname: string, init?: { method?: string; body?: unknown; token?: string | null }): Promise<Response>;
  run(body: unknown): Promise<ExportJobView>;
  plan(body: unknown): Promise<ExportPlanResponse>;
};

const start = async (t: TestContext, behaviour: Behaviour = {}, out?: (root: string) => string): Promise<Harness> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const dir = out?.(tmp.root) ?? path.join(tmp.root, '.downloads');
  ensureExportJobs(ctx, {
    downloadsDir: () => dir,
    browserPath: () => '/usr/bin/fake-chrome',
    exportProbe: () => null,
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
    return fetch(new URL(pathname, `http://127.0.0.1:${port}`), { method: init.method ?? 'GET', headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: AbortSignal.timeout(60_000) });
  };
  const run: Harness['run'] = async (body) => {
    const answer = await call('/export-jobs', { method: 'POST', body });
    assert.equal(answer.status, 200, await answer.clone().text());
    const { job } = (await answer.json()) as ExportJobResponse;
    for (let i = 0; i < 1200; i += 1) {
      const polled = (await (await call(`/export-jobs/${job.id}`)).json()) as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The export did not finish in time.');
  };
  const plan: Harness['plan'] = async (body) => {
    const slug = (body as { slug: string }).slug;
    const answer = await call(`/designs/${slug}/export-plan`, { method: 'POST', body });
    assert.equal(answer.status, 200, await answer.clone().text());
    return (await answer.json()) as ExportPlanResponse;
  };
  return { ctx, tmp, out: dir, call, run, plan };
};

const DESKTOP = { id: 'desktop', label: 'Desktop', width: 200, height: 300 };
const PHONE = { id: 'phone', label: 'Phone', width: 200, height: 400 };
const LAPTOP = { id: 'laptop', label: 'Laptop', width: 320, height: 200 };
const TABLET = { id: 'tablet', label: 'Tablet', width: 200, height: 640 };

const html = (title: string): string => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;

const designJson = (kind: 'page' | 'canvas', title: string, viewports: unknown[], screens: unknown[] = [], comments: unknown[] = []) => ({
  version: 1,
  kind,
  title,
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  viewports,
  screens,
  comments,
  designSystem: { confirmed: false },
});

const seedLanding = (tmp: TmpRoot, comments: unknown[] = []) =>
  tmp.writeDesign('landing', { 'design.json': designJson('page', 'Landing', [DESKTOP, PHONE], [], comments), 'index.html': html('Landing') });

const SHOP_SCREENS = [
  { id: 'home', title: 'Home', file: 'screens/home.html' },
  { id: 'cart', title: 'Cart', file: 'screens/cart.html' },
  { id: 'pricing', title: 'Pricing', file: 'screens/pricing.html' },
  { id: 'pricing-b', title: 'Pricing bold', file: 'screens/pricing-b.html', direction: { of: 'pricing', letter: 'B', name: 'Bold' } },
];

const seedShop = async (tmp: TmpRoot): Promise<void> => {
  const files: Record<string, string | object> = { 'design.json': designJson('canvas', 'Shop', [LAPTOP, TABLET], SHOP_SCREENS) };
  for (const screen of SHOP_SCREENS) files[screen.file] = html(screen.title);
  await tmp.writeDesign('shop', files);
};

const pngBody = (slug: string, over: Record<string, unknown> = {}) => ({ kind: 'png', slug, options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'visible', scale: 1, ...over } });
const pdfBody = (slug: string, over: Record<string, unknown> = {}) => ({ kind: 'pdf', slug, options: { what: { scope: 'all' }, viewports: ['desktop'], length: 'visible', includeComments: false, ...over } });

const pngSize = (png: Buffer): [number, number] => [png.readUInt32BE(16), png.readUInt32BE(20)];

test('nameOf: a page is named by its title, a canvas board by its label without the size', () => {
  assert.equal(nameOf({ screen: null, title: 'Landing', label: 'Desktop', viewport: DESKTOP }), 'Landing');
  assert.equal(nameOf({ screen: 'pricing-b', title: 'Pricing bold', label: 'Pricing B, Laptop', viewport: LAPTOP }), 'Pricing B');
});

test('a page design: the cut note and the failed list name the page, never a clipped size label', { timeout: 120_000 }, async (t) => {
  const h = await start(t, { fail: new Set(['index.html@phone']), heights: { 'index.html': 9000 } });
  await seedLanding(h.tmp);

  const job = await h.run(pngBody('landing', { viewports: ['desktop', 'phone'], length: 'full', scale: 2 }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.failed, [{ screen: 'Landing', viewport: 'Phone', reason: "It couldn't be rendered." }]);
  assert.deepEqual(job.result?.notes, ['Landing is taller than this picture allows at 2x, so it stops at 8,192 px. Export at 1x for 16,384 px.']);
  // The one picture that was made is in the ZIP, cut at 8 192 CSS px (16 384 rows at 2x).
  const entries = readZip(await readFile(job.result?.path ?? ''));
  assert.deepEqual(entries.map((entry) => entry.name), ['desktop@2x.png']);
  const only = entries[0];
  assert.ok(only);
  assert.deepEqual(pngSize(only.data), [DESKTOP.width * 2, 16_384]);

  // At 1x the same page is not cut at 9 000 px: full length is the whole page.
  const whole = await h.run(pngBody('landing', { viewports: ['desktop'], length: 'full', scale: 1 }));
  assert.equal(whole.state, 'done', JSON.stringify(whole));
  assert.deepEqual(whole.result?.notes, []);
  assert.deepEqual(pngSize(await readFile(whole.result?.path ?? '')), [DESKTOP.width, 9000]);
});

test('a page design as a PDF: the failed list and the comment page heading name the page', async (t) => {
  const ours = new Map<string, string>();
  const h = await start(t, { fail: new Set(['index.html@phone']), ours });
  await seedLanding(h.tmp, [
    {
      id: 'c_first1',
      screen: null,
      viewport: 'desktop',
      anchor: { selector: 'h1', text: 'Landing', html: '<h1>Landing</h1>', rect: { x: 10, y: 10, w: 60, h: 30 }, point: { x: 0.5, y: 0.5 } },
      body: 'Make the title bigger.',
      status: 'open',
      created: '2026-11-02T10:00:00.000Z',
      sentAt: null,
      sentVersion: null,
    },
  ]);
  const job = await h.run(pdfBody('landing', { viewports: ['desktop', 'phone'], includeComments: true }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.failed, [{ screen: 'Landing', viewport: 'Phone', reason: "It couldn't be rendered." }]);
  const heading = [...ours.values()].join('\n');
  assert.match(heading, /Comments on Landing, Desktop/);
  assert.doesNotMatch(heading, /Deskt\b/);
});

test('a canvas: a direction is named with its letter; a failed screen is listed and the rest are saved', async (t) => {
  const h = await start(t, { fail: new Set(['screens/pricing-b.html']) });
  await seedShop(h.tmp);
  const job = await h.run(pngBody('shop'));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.failed, [{ screen: 'Pricing B', viewport: 'Laptop', reason: "It couldn't be rendered." }]);
  assert.deepEqual(job.result?.notes, []);
  const names = readZip(await readFile(job.result?.path ?? '')).map((entry) => entry.name);
  assert.deepEqual(names, ['home-laptop@1x.png', 'cart-laptop@1x.png', 'pricing-laptop@1x.png']);
});

test('a PDF keeps a failed screen as a placeholder page and saves the rest', async (t) => {
  const h = await start(t, { fail: new Set(['screens/cart.html']) });
  await seedShop(h.tmp);
  const job = await h.run(pdfBody('shop', { viewports: ['laptop'] }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.failed, [{ screen: 'Cart', viewport: 'Laptop', reason: "It couldn't be rendered." }]);
  const pdf = (await readFile(job.result?.path ?? '')).toString('latin1');
  assert.equal((pdf.match(/\/Type\s*\/Page\b/g) ?? []).length, 4, 'every screen keeps its page');
});

test('when every screen fails nothing is saved and the job says nothing could be rendered', async (t) => {
  const h = await start(t, { fail: new Set(SHOP_SCREENS.map((screen) => screen.file)) });
  await seedShop(h.tmp);
  for (const body of [pngBody('shop'), pdfBody('shop', { viewports: ['laptop'] })]) {
    const job = await h.run(body);
    assert.equal(job.state, 'failed', JSON.stringify(job));
    assert.equal(job.error, NOTHING_RENDERED_SENTENCE);
  }
  assert.deepEqual(await readdir(h.out).catch(() => []), [], 'nothing saved, no staging left');
});

test('a screen file removed while exporting fails that screen only', async (t) => {
  let tmp: TmpRoot | null = null;
  const h = await start(t, {
    beforeLoad: async (file) => {
      if (file === 'screens/cart.html' && tmp !== null) await rm(path.join(tmp.root, 'shop', file));
    },
  });
  tmp = h.tmp;
  await seedShop(h.tmp);
  const job = await h.run(pngBody('shop'));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.failed, [{ screen: 'Cart', viewport: 'Laptop', reason: "It couldn't be rendered." }]);
  assert.deepEqual(readZip(await readFile(job.result?.path ?? '')).map((entry) => entry.name), ['home-laptop@1x.png', 'pricing-laptop@1x.png', 'pricing-b-laptop@1x.png']);
});

test('the whole wall: its own document is never named as a file from the internet; a real one is', async (t) => {
  const h = await start(t, { blocked: { '.dc/wall.html': ['https://design.invalid/favicon.ico'], 'screens/home.html': ['https://fonts.example.com/a.woff2'] } });
  await seedShop(h.tmp);
  const job = await h.run({ kind: 'wall', slug: 'shop' });
  assert.equal(job.state, 'done', JSON.stringify(job));
  const internet = (job.result?.notes ?? []).filter((note) => note.startsWith('Files from the internet'));
  assert.deepEqual(internet, ["Files from the internet aren't in the export: https://fonts.example.com/a.woff2."]);

  const quiet = await start(t, { blocked: { '.dc/wall.html': ['https://design.invalid/favicon.ico'] } });
  await seedShop(quiet.tmp);
  const plain = await quiet.run({ kind: 'wall', slug: 'shop' });
  assert.equal(plain.state, 'done', JSON.stringify(plain));
  assert.ok(!(plain.result?.notes ?? []).some((note) => note.includes('internet')), JSON.stringify(plain.result?.notes));
});

test("the wall pictures each row at the user's Show at choice; the plan agrees with the job", async (t) => {
  const seen: PlannedArtboard[] = [];
  const h = await start(t, { seen });
  await seedShop(h.tmp);
  const sizesOf = (file: string): string[] => seen.filter((art) => art.file === file).map((art) => art.viewport.id);

  const plain = await h.plan({ kind: 'wall', slug: 'shop' });
  const chosenBody = { kind: 'wall', slug: 'shop', showAt: { direction: { pricing: 'tablet', nope: 'laptop' }, flow: { 'no such flow': 'tablet' }, row: {} } };
  const chosen = await h.plan(chosenBody);
  assert.equal(chosen.refusal, null);
  assert.notEqual(chosen.estimateBytes, plain.estimateBytes, 'the plan pictures the chosen size');

  const byDefault = await h.run({ kind: 'wall', slug: 'shop' });
  assert.equal(byDefault.state, 'done', JSON.stringify(byDefault));
  assert.deepEqual(sizesOf('screens/pricing-b.html'), ['laptop'], 'a direction row shows at its first size by default');
  seen.length = 0;

  const job = await h.run(chosenBody);
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(sizesOf('screens/pricing.html'), ['tablet']);
  assert.deepEqual(sizesOf('screens/pricing-b.html'), ['tablet']);
  assert.deepEqual(sizesOf('screens/home.html'), ['laptop', 'tablet'], 'a plain screen still shows every size');
  seen.length = 0;

  // A size the row does not offer falls back to its first, as on the wall.
  const unknownSize = await h.run({ kind: 'wall', slug: 'shop', showAt: { direction: { pricing: 'tv' }, flow: {}, row: {} } });
  assert.equal(unknownSize.state, 'done', JSON.stringify(unknownSize));
  assert.deepEqual(sizesOf('screens/pricing-b.html'), ['laptop']);
});

test('viewChoicesOf: absent is the default; a "__proto__" key is a plain key', () => {
  const none = viewChoicesOf(undefined);
  assert.equal(none.direction('pricing'), undefined);
  const choices = viewChoicesOf({ direction: JSON.parse('{"__proto__":"tablet","pricing":"phone"}') as Record<string, string>, flow: { checkout: 'phone' }, row: {} });
  assert.equal(choices.direction('pricing'), 'phone');
  assert.equal(choices.direction('__proto__'), 'tablet');
  assert.equal(choices.direction('toString'), undefined);
  assert.equal(choices.flow('checkout'), 'phone');
  assert.equal(choices.row('checkout'), undefined);
});

test('a wall body with a bad showAt is 400 on the job and the plan route; no token is 401', async (t) => {
  const h = await start(t);
  await seedShop(h.tmp);
  const many = Object.fromEntries(Array.from({ length: SCREENS_MAX + 1 }, (_, n) => [`s${n}`, 'laptop']));
  const long = 'x'.repeat(SHOW_AT_ID_MAX + 1);
  const bad: unknown[] = [
    [],
    'tablet',
    { direction: {}, flow: {} },
    { direction: {}, flow: {}, row: {}, extra: {} },
    { direction: [], flow: {}, row: {} },
    { direction: { pricing: 2 }, flow: {}, row: {} },
    { direction: { pricing: null }, flow: {}, row: {} },
    { direction: { pricing: ['tablet'] }, flow: {}, row: {} },
    { direction: many, flow: {}, row: {} },
    { direction: { [long]: 'tablet' }, flow: {}, row: {} },
    { direction: {}, flow: {}, row: { gallery: long } },
  ];
  for (const showAt of bad) {
    const body = { kind: 'wall', slug: 'shop', showAt };
    assert.equal((await h.call('/export-jobs', { method: 'POST', body })).status, 400, JSON.stringify(showAt));
    assert.equal((await h.call('/designs/shop/export-plan', { method: 'POST', body })).status, 400, JSON.stringify(showAt));
  }
  const good = { kind: 'wall', slug: 'shop', showAt: { direction: { pricing: 'tablet' }, flow: {}, row: {} } };
  assert.equal((await h.call('/export-jobs', { method: 'POST', body: good, token: null })).status, 401);
  assert.equal((await h.call('/designs/shop/export-plan', { method: 'POST', body: good, token: 'wrong-token-wrong-token-wrong-token' })).status, 401);
  for (const slug of ['../shop', '..\\shop', '%2e%2e']) assert.equal((await h.call('/export-jobs', { method: 'POST', body: { ...good, slug } })).status, 400, slug);
  assert.deepEqual(await readdir(h.out).catch(() => []), [], 'nothing was written');
});

test('asSaveFailure: a filesystem write error is "Couldn\'t save"; other errors pass through', () => {
  const full = asSaveFailure(Object.assign(new Error('x'), { code: 'ENOSPC' }), { dir: '/out' });
  assert.ok(full instanceof DeliveryError);
  assert.equal(full.message, 'The drive holding /out is full. Free some space or pick another drive.');
  const other = new Error('boom');
  assert.equal(asSaveFailure(other, { dir: '/out' }), other);
  const missing = Object.assign(new Error('gone'), { code: 'ENOENT' });
  assert.equal(asSaveFailure(missing, { dir: '/out' }), missing, 'not a write the user can fix by freeing space');
});

test('an export folder that stops taking writes mid-export fails with the save sentence, not the generic one', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { chmod } = await import('node:fs/promises');
  let locked: string | null = null;
  let out = '';
  const h = await start(
    t,
    {
      beforeLoad: async (file) => {
        // Once staging exists, make it read-only: the next picture can't be written.
        if (file !== 'screens/cart.html') return;
        const staging = (await readdir(out)).find((name) => name.startsWith('.dc-export-'));
        if (staging === undefined) return;
        locked = path.join(out, staging);
        await chmod(locked, 0o500);
      },
    },
    (root) => {
      out = path.join(root, '.downloads');
      return out;
    },
  );
  await seedShop(h.tmp);
  const job = await h.run(pngBody('shop'));
  // Writable again before the scratch root is removed (the job could not empty its staging folder).
  if (locked !== null) await chmod(locked, 0o700);
  assert.ok(locked !== null, 'the staging folder was locked');
  assert.equal(job.state, 'failed', JSON.stringify(job));
  assert.equal(job.error, `Design Chamber is not allowed to write to ${out}. Pick a folder you own, for example in Documents.`);
  assert.ok(!h.ctx.logs.some((line) => line.event === 'export.unexpected'));
});

test('a wall export (AD-C4) takes the screens of the wall the user arranged; a wall that is gone and a page are refused', { timeout: 120_000 }, async (t) => {
  const seen: PlannedArtboard[] = [];
  const h = await start(t, { seen });
  const screens = [...SHOP_SCREENS.slice(0, 2).map((screen) => ({ ...screen, wall: 'site' })), ...SHOP_SCREENS.slice(2).map((screen) => ({ ...screen, wall: 'deals' }))];
  const files: Record<string, string | object> = {
    'design.json': { ...designJson('canvas', 'Shop', [LAPTOP, TABLET], screens), walls: [{ id: 'site', name: 'Site' }, { id: 'deals', name: 'Deals' }] },
    // The user moved Cart to Deals: the export follows the user.
    'layout.json': `${JSON.stringify({ schema: 'design-chamber/layout@1', screenWall: { cart: 'deals' } })}\n`,
  };
  for (const screen of SHOP_SCREENS) files[screen.file] = html(screen.title);
  await h.tmp.writeDesign('shop', files);
  await seedLanding(h.tmp);

  const plan = await h.plan(pngBody('shop', { what: { scope: 'wall', wall: 'deals' } }));
  assert.equal(plan.artboards, 3);
  const job = await h.run(pngBody('shop', { what: { scope: 'wall', wall: 'deals' } }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(seen.map((art) => art.screen), ['cart', 'pricing', 'pricing-b']);

  const gone = await h.call('/designs/shop/export-plan', { method: 'POST', body: pngBody('shop', { what: { scope: 'wall', wall: 'archive' } }) });
  assert.equal(gone.status, 422);
  assert.deepEqual(await gone.json(), { error: 'invalid', message: EXPORT_WALL_GONE_MESSAGE });
  const page = await h.call('/designs/landing/export-plan', { method: 'POST', body: { ...pngBody('landing', { what: { scope: 'wall', wall: 'main' } }), options: { what: { scope: 'wall', wall: 'main' }, viewports: ['desktop'], length: 'visible', scale: 1 } } });
  assert.equal(page.status, 400);
  for (const what of [{ scope: 'wall' }, { scope: 'wall', wall: '../x' }, { scope: 'wall', wall: 'deals', screens: ['cart'] }, { scope: 'all', wall: 'deals' }]) {
    const refused = await h.call('/designs/shop/export-plan', { method: 'POST', body: pngBody('shop', { what }) });
    assert.equal(refused.status, 400, JSON.stringify(what));
  }
  const noToken = await h.call('/designs/shop/export-plan', { method: 'POST', body: pngBody('shop', { what: { scope: 'wall', wall: 'deals' } }), token: 'wrong' });
  assert.equal(noToken.status, 401);
});
