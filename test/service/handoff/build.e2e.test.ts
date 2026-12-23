// WP-I (phase-3-technical AD-12, AD-13, B16-1, B16-2, §17 handoff rows): the `handoff` job and the two
// handoff routes through the real router and engine, the browser replaced by a fake render loop that
// pictures each artboard and answers the export probe's copy. Covers every part of the bundle for a
// canvas with a linked system, what stays out (references, unkept directions, unwritten screens,
// `.chamber`), no token / home / designs-root path leaking, the ZIP, the record and Only what changed,
// the token map from a scratch project that is never written, and the refusals.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView, HandoffViewResponse } from '../../../src/shared/api.ts';
import { mdText } from '../../../src/shared/agent/handoff-prompt.ts';
import { toDesignTokensJson } from '../../../src/shared/token-export.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { BUSY_SENTENCE } from '../../../src/service/export/jobs.ts';
import { NO_PICTURES_NOTE } from '../../../src/service/handoff/build.ts';
import { readHandoffRecord } from '../../../src/service/handoff/record.ts';
import type { RepoSystemReader } from '../../../src/service/handoff/repo-system.ts';
import { readHandoffTokens } from '../../../src/service/handoff/tokens.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { registerHandoffRoutes } from '../../../src/service/routes/handoff.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { readZip } from '../render/zip-reader.ts';
import { solidPng } from '../export/pptx-fixtures.ts';

const TOKEN = 'handoff-test-token-0123456789abcdef-SECRET';

/** The render loop, faked: every artboard is pictured; the probe answers two strings, one per size. */
const fakeRender =
  (gate?: Promise<void>): typeof renderArtboards =>
  async (deps) => {
    await gate;
    for (const art of deps.plan) {
      if (deps.signal?.aborted === true) break;
      const loaded = await deps.loadDocument(art.file);
      assert.ok(loaded.ok, `${art.file} loads`);
      const page: InspectPage = {
        evaluate: async (expression) => {
          if (expression.includes('__dcExportProbe')) {
            const name = path.basename(art.file, '.html');
            return { docHeight: art.viewport.height, links: [], copy: [`${name} heading`, `${name} at ${art.viewport.id}`], anchors: [] };
          }
          return art.viewport.height;
        },
        scrollTo: async () => undefined,
        capture: async (clip) => solidPng(Math.round(clip.width ?? art.viewport.width), Math.round(clip.height), [10, 100, 200]),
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
const PHONE = { id: 'phone', label: 'Phone', width: 200, height: 320 };

const SCREENS = [
  { id: 'home', title: 'Home', file: 'screens/home.html', description: 'Where it starts. See /home/alex/notes.txt' },
  { id: 'cart', title: 'Cart', file: 'screens/cart.html', flow: 'Checkout' },
  { id: 'shipping', title: 'Shipping', file: 'screens/shipping.html', flow: 'Checkout' },
  { id: 'draft', title: 'Draft', file: 'screens/draft.html' },
  { id: 'pricing', title: 'Pricing', file: 'screens/pricing.html' },
  { id: 'pricing-b', title: 'Pricing bold', file: 'screens/pricing-b.html', direction: { of: 'pricing', letter: 'B', name: 'Bold' } },
];

const designJson = (over: Record<string, unknown> = {}) => ({
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-11-01T10:00:00.000Z',
  updated: '2026-11-01T10:00:00.000Z',
  viewports: [LAPTOP, PHONE],
  screens: SCREENS,
  comments: [
    {
      id: 'c_open1',
      screen: 'cart',
      viewport: 'phone',
      anchor: { selector: 'button', text: 'Pay', html: '<button>', rect: { x: 1, y: 1, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } },
      body: 'Make the pay button bigger',
      status: 'open',
      created: '2026-11-02T10:00:00.000Z',
      sentAt: null,
      sentVersion: null,
    },
  ],
  designSystem: { confirmed: false },
  tweaks: [{ var: '--radius', label: 'Corners', kind: 'number', min: 0, max: 24, step: 1, unit: 'px' }],
  ...over,
});

const page = (title: string, body = ''): string => `<!doctype html><html><head><title>${title}</title><link rel="stylesheet" href="../tokens.css"></head><body><h1>${title}</h1>${body}</body></html>`;

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

const seedShop = async (tmp: TmpRoot): Promise<string> =>
  tmp.writeDesign('shop', {
    'design.json': designJson(),
    'tokens.css': ':root { --brand: #FF0000; --radius: 8px; --only-here: 3px; }\n',
    'screens/home.html': page('Home', '<img src="../assets/logo.png" alt="Logo"><a href="cart.html">Shop now</a>'),
    'screens/cart.html': page('Cart', '<button data-dc-goto="shipping">Continue</button>'),
    'screens/shipping.html': page('Shipping', '<a href="https://example.com/terms">Terms</a>'),
    'screens/pricing.html': page('Pricing'),
    'screens/pricing-b.html': page('Pricing bold'),
    'assets/logo.png': 'not really a png',
    'assets/unused.png': 'not used by any screen',
    'references/brief.png': 'a reference, never handed off',
    'INTERACTIONS.md': 'The email field shows an error on blur.\n',
    'system/COPY.json': JSON.stringify({ v: 1, id: 'acme', name: 'Acme', revision: 3, treeHash: 'a'.repeat(64), at: '2026-11-01T10:00:00.000Z', by: 'user', before: null, files: {} }),
    'system/tokens.css': ':root { --brand: #00ff00; --space: 8px; }\n',
    'system/system.json': JSON.stringify({ version: 1, components: [{ id: 'button', name: 'Button', purpose: 'The main action.' }] }),
    'system/OVERVIEW.md': 'The agent reference, never handed off.',
    '.chamber/check.json': '{}',
  });

type Harness = {
  tmp: TmpRoot;
  out: string;
  call(pathname: string, init?: { method?: string; body?: unknown; token?: string | null }): Promise<Response>;
  start(body: unknown): Promise<ExportJobView>;
  wait(id: string): Promise<ExportJobView>;
  run(body: unknown): Promise<ExportJobView>;
};

const harness = async (t: TestContext, options: { browser?: string | null; gate?: Promise<void>; projectTokens?: boolean; repoSystem?: RepoSystemReader } = {}): Promise<Harness> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const out = path.join(tmp.root, '.downloads');
  ensureExportJobs(ctx, {
    downloadsDir: () => out,
    browserPath: () => (options.browser === undefined ? '/usr/bin/fake-chrome' : options.browser),
    exportProbe: () => 'window.__dcExportProbe = {}',
    launch: async () => ({ openBrowser: () => Promise.reject(new Error('The fake render never opens a browser.')), close: async () => undefined }),
    render: fakeRender(options.gate),
    ...(options.projectTokens === false ? {} : { projectTokens: async () => [{ name: '--color-primary', light: '#ff0000', file: 'src/tokens.css' }] }),
    ...(options.repoSystem !== undefined ? { repoSystem: options.repoSystem } : {}),
  });
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerExportJobRoutes(router, ctx);
  registerHandoffRoutes(router, ctx);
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
  const start: Harness['start'] = async (body) => {
    const answer = await call('/export-jobs', { method: 'POST', body });
    assert.equal(answer.status, 200, await answer.clone().text());
    return ((await answer.json()) as ExportJobResponse).job;
  };
  const wait: Harness['wait'] = async (id) => {
    for (let i = 0; i < 400; i += 1) {
      const polled = (await (await call(`/export-jobs/${id}`)).json()) as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The handoff did not finish in time.');
  };
  return { tmp, out, call, start, wait, run: async (body) => wait((await start(body)).id) };
};

const handoffBody = (over: Record<string, unknown> = {}, slug = 'shop') => ({ kind: 'handoff', slug, options: { projectDirectory: null, onlyChanged: false, zip: false, ...over } });

/** Every file under `dir`, relative with `/`. */
const walk = async (dir: string, prefix = ''): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await walk(path.join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out.sort();
};

test('the bundle holds every part, and nothing it must not', async (t) => {
  const h = await harness(t);
  const design = await seedShop(h.tmp);
  const job = await h.run(handoffBody({ projectDirectory: '/work/shop-web' }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  const bundle = path.join(design, 'handoff');
  assert.equal(job.result?.path, bundle);
  assert.deepEqual(job.result?.failed, []);

  const files = await walk(bundle);
  assert.deepEqual(files, [
    'HANDOFF.md',
    'assets/logo.png',
    'components.md',
    'copy.md',
    'interactions.md',
    'screens/cart-laptop.png',
    'screens/cart-phone.png',
    'screens/home-laptop.png',
    'screens/home-phone.png',
    'screens/pricing-laptop.png',
    'screens/pricing-phone.png',
    'screens/shipping-laptop.png',
    'screens/shipping-phone.png',
    'source/screens/cart.html',
    'source/screens/home.html',
    'source/screens/pricing.html',
    'source/screens/shipping.html',
    'source/tokens.css',
    'tokens.css',
    'tokens.json',
  ]);
  // Left out: references, the unkept direction, the unwritten screen, unused assets, the system's agent reference.
  for (const absent of ['references', 'pricing-b', 'draft', 'unused', 'OVERVIEW', 'COPY.json', '.chamber']) assert.ok(!files.some((file) => file.includes(absent)), absent);

  const index = await readFile(path.join(bundle, 'HANDOFF.md'), 'utf8');
  assert.match(index, /^> Please build the design "Shop" in this project\.$/m);
  assert.match(index, new RegExp(`Everything you need is in ${bundle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. Start with HANDOFF\\.md\\.`));
  assert.match(index, /^- Project: shop-web$/m);
  assert.match(index, /^- Sizes: Laptop 320 x 200, Phone 200 x 320: build these as responsive breakpoints, not separate pages\.$/m);
  assert.match(index, /^### Home$/m);
  assert.match(index, /^Where it starts\. See \\~\/notes\.txt$/m, 'home folders in design text are masked');
  assert.match(index, /^- Laptop 320 x 200: screens\/home-laptop\.png$/m);
  assert.match(index, /^- Checkout: Cart → Shipping$/m);
  assert.match(index, /^- Pricing has 1 other direction; only the current one is here\.$/m);
  assert.match(index, /^- Not written yet: Draft$/m);
  assert.match(index, /^- `--brand` matches `--color-primary` in src\/tokens\.css$/m);
  assert.match(index, /^1\. \(Cart, Phone\) Make the pay button bigger$/m);
  assert.match(index, /Design system: Acme\./);

  // tokens.json is the system export of the copy with this design's overrides applied.
  const expected = toDesignTokensJson({ tokens: (await readHandoffTokens(design, '2026-12-19T10:00:00.000Z')).tokens }).text;
  assert.equal(await readFile(path.join(bundle, 'tokens.json'), 'utf8'), expected);
  const tokens = JSON.parse(expected) as Record<string, unknown>;
  assert.match(JSON.stringify(tokens), /#ff0000/i, 'the design override wins over the copy');
  assert.match(JSON.stringify(tokens), /space/, 'the copy token is there');
  assert.match(await readFile(path.join(bundle, 'tokens.css'), 'utf8'), /--brand:\s*#FF0000/i);
  assert.match(await readFile(path.join(bundle, 'components.md'), 'utf8'), /^## Button$/m);

  const copy = await readFile(path.join(bundle, 'copy.md'), 'utf8');
  assert.match(copy, /^- "cart heading"$/m);
  assert.match(copy, /^- "cart at phone" \(Phone only\)$/m);
  const interactions = await readFile(path.join(bundle, 'interactions.md'), 'utf8');
  assert.match(interactions, /^- On Home, "Shop now" goes to Cart\.$/m);
  assert.match(interactions, /^- On Cart, "Continue" goes to Shipping\.$/m);
  assert.match(interactions, /^- On Shipping, "Terms" opens https:\/\/example\.com\/terms\.$/m);
  assert.match(interactions, /^- Corners sets `--radius`/m);
  assert.match(interactions, /^> The email field shows an error on blur\.$/m);

  // Nothing left behind in .chamber or the export folder; no record without a chat or a ZIP.
  assert.deepEqual((await readdir(path.join(design, '.chamber'))).filter((name) => name.startsWith('handoff')), []);
  assert.equal(await readHandoffRecord(design), null);
  assert.deepEqual(await readdir(h.out).catch(() => []), []);
});

test('no file of the bundle carries the token, a home folder, the designs root or .chamber', async (t) => {
  const h = await harness(t);
  const design = await seedShop(h.tmp);
  await writeFile(path.join(design, 'screens', 'home.html'), page('Home', `<p>${os.homedir()}/secret C:\\Users\\Alex\\x ${h.tmp.root}/other/.chamber/check.json</p>`));
  const job = await h.run(handoffBody({ zip: true }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  const bundle = path.join(design, 'handoff');
  // source/ keeps the designer's HTML as written; every file Design Chamber writes is checked.
  const written = (await walk(bundle)).filter((rel) => !rel.startsWith('source/') && !rel.startsWith('assets/') && !rel.startsWith('screens/'));
  assert.ok(written.length >= 6);
  for (const rel of written) {
    const text = (await readFile(path.join(bundle, rel), 'utf8')).split(bundle).join('<bundle>');
    assert.ok(!text.includes(TOKEN), `${rel}: token`);
    assert.ok(!text.includes(os.homedir()), `${rel}: home`);
    assert.ok(!/\/home\/|\/Users\/|C:\\\\?Users/i.test(text), `${rel}: a home path`);
    assert.ok(!text.includes(h.tmp.root), `${rel}: the designs root outside the bundle path`);
    assert.ok(!text.includes('.chamber'), `${rel}: .chamber`);
  }
  // The ZIP holds the same set, under one folder, and is in the export folder.
  const zipPath = job.result?.path ?? '';
  assert.equal(path.basename(zipPath), 'shop-handoff.zip');
  assert.equal(path.dirname(zipPath), h.out);
  const entries = readZip(await readFile(zipPath));
  const names = entries.map((entry) => entry.name).sort();
  assert.deepEqual(names, (await walk(bundle)).map((rel) => `shop-handoff/${rel}`).sort());
  // The ZIP is shared: no file Design Chamber wrote into it names this machine's folders, the bundle's
  // absolute path included. Its HANDOFF.md (and the prompt in it) names the ZIP's own folder instead.
  for (const entry of entries) {
    const rel = entry.name.slice('shop-handoff/'.length);
    if (rel.startsWith('source/') || rel.startsWith('assets/') || rel.startsWith('screens/')) continue;
    const text = entry.data.toString('utf8');
    assert.ok(!text.includes(bundle), `zip ${rel}: the bundle's absolute path`);
    assert.ok(!text.includes(design), `zip ${rel}: the design folder`);
    assert.ok(!text.includes(h.tmp.root), `zip ${rel}: the designs root`);
    assert.ok(!text.includes(os.homedir()), `zip ${rel}: home`);
    assert.ok(!/\/home\/|\/Users\/|C:\\\\?Users/i.test(text), `zip ${rel}: a home path`);
    assert.ok(!text.includes(TOKEN), `zip ${rel}: token`);
    assert.ok(!text.includes('.chamber'), `zip ${rel}: .chamber`);
  }
  const zipIndex = entries.find((entry) => entry.name === 'shop-handoff/HANDOFF.md')?.data.toString('utf8') ?? '';
  assert.match(zipIndex, /^> Everything you need is in shop-handoff\/\. Start with HANDOFF\.md\./m, 'the prompt in the ZIP names the ZIP folder');
  // The folder bundle, for the coding chat on this machine, keeps the absolute path.
  assert.ok((await readFile(path.join(bundle, 'HANDOFF.md'), 'utf8')).includes(`Everything you need is in ${bundle}.`));
  // A ZIP export is a handoff without a chat.
  const record = await readHandoffRecord(design);
  assert.equal(record?.sessionId, null);
  assert.equal(record?.promptSent, null, 'no chat, so no prompt state');
  assert.equal(record?.bundlePath, bundle);
});

test('no browser: no pictures and no copy, and the prompt drops their lines', async (t) => {
  const h = await harness(t, { browser: null });
  const design = await seedShop(h.tmp);
  const job = await h.run(handoffBody());
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.ok(job.result?.notes.includes(NO_PICTURES_NOTE));
  const files = await walk(path.join(design, 'handoff'));
  assert.ok(!files.some((file) => file.startsWith('screens/') || file === 'copy.md'), files.join(', '));
  const index = await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8');
  assert.doesNotMatch(index, /Match the pictures|copy\.md/);
  assert.match(index, /No pictures or copy: they need Chrome, Edge or Chromium/);
});

test('the sheet view, Start recorded, then Only what changed', async (t) => {
  const h = await harness(t);
  const design = await seedShop(h.tmp);
  const first = (await (await h.call('/designs/shop/handoff')).json()) as HandoffViewResponse;
  assert.equal(first.bundlePath, path.join(design, 'handoff'));
  assert.equal(first.last, null);
  assert.equal(first.changes, null);
  assert.deepEqual(first.warnings.map((warning) => warning.kind).sort(), ['checks', 'directions', 'open-comments', 'unwritten'], 'the static checks find the unwritten screen too');
  assert.match(first.prompt, /^Please build the design "Shop" in this project\./);
  assert.ok(first.prompt.length < 4000);

  const job = await h.run(handoffBody({ projectDirectory: '/work/shop-web' }));
  assert.equal(job.state, 'done');
  const started = await h.call('/designs/shop/handoff/started', { method: 'POST', body: { jobId: job.id, sessionId: 'ses_coding1', projectDirectory: '/work/shop-web' } });
  assert.equal(started.status, 200, await started.clone().text());
  const view = (await started.json()) as HandoffViewResponse;
  // A second build replaces the folder: the first one can no longer be recorded, the newest can.
  const newer = await h.run(handoffBody({ projectDirectory: '/work/shop-web' }));
  assert.equal(newer.state, 'done');
  const stale = await h.call('/designs/shop/handoff/started', { method: 'POST', body: { jobId: job.id, sessionId: 'ses_old', projectDirectory: '/work/shop-web' } });
  assert.equal(stale.status, 404, 'an older build of the design is refused');
  assert.equal((await readHandoffRecord(design))?.sessionId, 'ses_coding1', 'the refused start wrote nothing');
  // A chat the host left empty: recorded, and the view says the prompt wasn't sent.
  const empty = await h.call('/designs/shop/handoff/started', { method: 'POST', body: { jobId: newer.id, sessionId: 'ses_coding1', projectDirectory: '/work/shop-web', promptSent: false } });
  assert.equal(empty.status, 200);
  assert.equal(((await empty.json()) as HandoffViewResponse).last?.promptSent, false);
  assert.equal((await readHandoffRecord(design))?.promptSent, false);
  assert.equal(((await (await h.call('/designs/shop/handoff')).json()) as HandoffViewResponse).last?.promptSent, false, 'the sheet view reads it back');
  assert.equal((await h.call('/designs/shop/handoff/started', { method: 'POST', body: { jobId: newer.id, sessionId: 'ses_coding1', projectDirectory: '/work/shop-web', promptSent: true } })).status, 200);
  assert.equal(view.last?.sessionId, 'ses_coding1');
  assert.equal(view.last?.promptSent, true, 'an older guest sends no promptSent: the prompt was sent');
  assert.equal(view.last?.projectDirectory, '/work/shop-web');
  assert.equal(view.last?.changedSince, false);
  assert.ok(view.changes?.every((change) => change.state === 'unchanged'));
  const record = await readHandoffRecord(design);
  assert.equal(record?.files['screens/cart.html'], sha(page('Cart', '<button data-dc-goto="shipping">Continue</button>')));
  assert.ok(record?.files['tokens.css'] !== undefined, 'shared files are hashed too');

  // Shipping edited; tokens.css untouched.
  await writeFile(path.join(design, 'screens', 'shipping.html'), page('Shipping', '<p>New terms</p>'));
  const after = (await (await h.call('/designs/shop/handoff')).json()) as HandoffViewResponse;
  assert.equal(after.last?.changedSince, true);
  assert.deepEqual(after.changes, [
    { screen: 'Home', state: 'unchanged' },
    { screen: 'Cart', state: 'unchanged' },
    { screen: 'Shipping', state: 'changed' },
    { screen: 'Pricing', state: 'unchanged' },
  ]);
  assert.match(after.prompt, /Update only these screens: Shipping\. The rest are unchanged since the last handoff\./);

  const again = await h.run(handoffBody({ onlyChanged: true }));
  assert.equal(again.state, 'done');
  const index = await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8');
  assert.match(index, /^### Shipping \(changed\)$/m);
  assert.match(index, /^### Cart$/m);
  assert.match(index, /Update only these screens: Shipping\./);

  // A shared stylesheet change marks every screen that reads it.
  await writeFile(path.join(design, 'tokens.css'), ':root { --brand: #0000ff; }\n');
  const shared = (await (await h.call('/designs/shop/handoff')).json()) as HandoffViewResponse;
  assert.ok(shared.changes?.every((change) => change.state === 'changed'), JSON.stringify(shared.changes));

  // With Only what changed off, nothing is marked.
  await h.run(handoffBody());
  assert.doesNotMatch(await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8'), /\(changed/);
});

test('token map from a scratch project, which is never written', async (t) => {
  const h = await harness(t, { projectTokens: false });
  const design = await seedShop(h.tmp);
  const project = await mkdtemp(path.join(os.tmpdir(), 'dc-handoff-project-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await mkdir(path.join(project, 'src'), { recursive: true });
  await writeFile(path.join(project, 'src', 'tokens.css'), ':root { --color-primary: #ff0000; --gap: 3px; }\n');
  await writeFile(path.join(project, 'package.json'), '{"name":"shop-web"}');
  const treeHash = async (): Promise<string> => {
    const hash = createHash('sha256');
    for (const rel of await walk(project)) {
      const info = await stat(path.join(project, rel));
      hash.update(`${rel}\0${info.size}\0${info.mtimeMs}\0`).update(await readFile(path.join(project, rel)));
    }
    return hash.digest('hex');
  };
  const before = await treeHash();
  const job = await h.run(handoffBody({ projectDirectory: project }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.equal(await treeHash(), before, 'nothing in the project changed');
  const index = await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8');
  assert.match(index, /^## Token map$/m);
  assert.match(index, /`--brand` matches `--color-primary` in src\/tokens\.css/);
  assert.match(index, /`--only-here`/, 'a token with no project match is listed as new');

  // A project folder inside the designs root breaks the scan rules: the plain line, no error.
  const inside = await h.run(handoffBody({ projectDirectory: h.tmp.root }));
  assert.equal(inside.state, 'done');
  assert.match(await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8'), /^No project tokens found; map them by hand\.$/m);
});

test('refusals: busy, nothing written, bad options, unknown job, link, auth and traversal', async (t) => {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const h = await harness(t, { gate });
  const design = await seedShop(h.tmp);
  await h.tmp.writeDesign('empty', { 'design.json': designJson({ title: 'Empty', screens: [{ id: 'a', title: 'A', file: 'screens/a.html' }] }) });

  const running = await h.start(handoffBody());
  const second = await h.call('/export-jobs', { method: 'POST', body: handoffBody() });
  assert.equal(second.status, 409);
  assert.equal(((await second.json()) as { message: string }).message, BUSY_SENTENCE, 'one per design (A4)');
  open();
  assert.equal((await h.wait(running.id)).state, 'done');

  const nothing = await h.call('/export-jobs', { method: 'POST', body: handoffBody({}, 'empty') });
  assert.equal(nothing.status, 422);
  assert.equal(((await nothing.json()) as { message: string }).message, 'Nothing to hand off yet.');

  for (const options of [{ projectDirectory: null, onlyChanged: false }, { projectDirectory: 1, onlyChanged: false, zip: false }, { projectDirectory: null, onlyChanged: 'yes', zip: false }, { projectDirectory: null, onlyChanged: false, zip: false, extra: 1 }]) {
    const answer = await h.call('/export-jobs', { method: 'POST', body: { kind: 'handoff', slug: 'shop', options } });
    assert.equal(answer.status, 400, JSON.stringify(options));
  }

  const started = (body: unknown, slug = 'shop') => h.call(`/designs/${slug}/handoff/started`, { method: 'POST', body });
  assert.equal((await started({ jobId: 'j_unknown000', sessionId: 'ses_x', projectDirectory: '/work' })).status, 404);
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_x', projectDirectory: '/work' }, 'empty')).status, 404, 'a job of another design');
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_x', projectDirectory: 'relative/dir' })).status, 400);
  assert.equal((await started({ jobId: running.id, sessionId: 'ses x\n', projectDirectory: '/work' })).status, 400);
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_\u202ex', projectDirectory: '/work' })).status, 400, 'a bidi control in the session id');
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_x', projectDirectory: '/work/\u202eshop' })).status, 400, 'a bidi control in the folder');
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_x', projectDirectory: '/work/a\nb' })).status, 400, 'a line break in the folder');
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_x', projectDirectory: '/work', more: 1 })).status, 400);
  assert.equal((await started({ jobId: running.id, sessionId: 'ses_x', projectDirectory: '/work', promptSent: 'no' })).status, 400, 'promptSent must be a boolean');

  // Bearer: missing or wrong token is refused before anything runs.
  for (const token of [null, 'wrong-token']) {
    assert.equal((await h.call('/designs/shop/handoff', { token })).status, 401);
    assert.equal((await h.call('/designs/shop/handoff/started', { method: 'POST', body: { jobId: running.id, sessionId: 's', projectDirectory: '/w' }, token })).status, 401);
  }
  // Traversal in the slug never reaches the disk.
  for (const slug of ['..', '..%2f..%2fetc', '%2e%2e', 'shop%5c..']) {
    const view = await h.call(`/designs/${slug}/handoff`);
    assert.ok([400, 404].includes(view.status), `${slug}: ${view.status}`);
  }

  // A handoff folder that is a link is refused with the sentence, and left alone.
  await rm(path.join(design, 'handoff'), { recursive: true });
  const elsewhere = await mkdtemp(path.join(os.tmpdir(), 'dc-handoff-link-'));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  await (await import('node:fs/promises')).symlink(elsewhere, path.join(design, 'handoff'), 'dir');
  const linked = await h.call('/export-jobs', { method: 'POST', body: handoffBody() });
  assert.equal(linked.status, 422);
  assert.equal(((await linked.json()) as { message: string }).message, "This design's handoff folder is a link, so Design Chamber can't replace it.");
  assert.deepEqual(await readdir(elsewhere), []);
});

// QA (WP-I review): the fixture's reference above is read by no screen, so it is absent with or without
// the class filter. A screen that reads references/, handoff/ and .chamber/ files is the case the filter
// (`exportIncludes` in handoff/plan.ts) is there for: none of them may reach the bundle, the ZIP or the record.
test('a screen that reads references/, handoff/ and .chamber/ files hands off none of them', async (t) => {
  const h = await harness(t);
  const design = await seedShop(h.tmp);
  await mkdir(path.join(design, 'handoff'), { recursive: true });
  await writeFile(path.join(design, 'handoff', 'old.png'), 'QA-OLD-BUNDLE-FILE');
  await writeFile(path.join(design, 'references', 'brief.png'), 'QA-REFERENCE-CONTENT');
  await writeFile(path.join(design, 'references', 'theirs.css'), '.qa-reference-style { color: red; }');
  await writeFile(path.join(design, '.chamber', 'secret.png'), 'QA-CHAMBER-CONTENT');
  await writeFile(
    path.join(design, 'screens', 'home.html'),
    page('Home', '<link rel="stylesheet" href="../references/theirs.css"><img src="../references/brief.png"><img src="../handoff/old.png"><img src="../.chamber/secret.png"><img src="../assets/logo.png">'),
  );
  const job = await h.run(handoffBody({ zip: true }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  const bundle = path.join(design, 'handoff');
  const files = await walk(bundle);
  assert.ok(files.includes('assets/logo.png'), 'the design asset is still handed off');
  const kept = /references|old\.png|secret\.png|theirs\.css|\.chamber/;
  for (const rel of files) {
    assert.ok(!kept.test(rel), `${rel} must not be in the bundle`);
    if (rel.startsWith('screens/')) continue;
    const text = await readFile(path.join(bundle, rel), 'utf8');
    // source/ keeps the designer's HTML as written (it names the files), never the files' content.
    for (const leak of ['QA-REFERENCE-CONTENT', 'QA-OLD-BUNDLE-FILE', 'QA-CHAMBER-CONTENT', 'qa-reference-style']) assert.ok(!text.includes(leak), `${rel}: ${leak}`);
  }
  const names = readZip(await readFile(job.result?.path ?? '')).map((entry) => entry.name);
  assert.ok(!names.some((name) => kept.test(name)), names.join(', '));
  const record = await readHandoffRecord(design);
  assert.notEqual(record, null);
  assert.deepEqual(Object.keys(record?.files ?? {}).filter((rel) => /^(references|handoff|\.chamber)\//.test(rel)), []);
});

// KI-49: two sources that join to one bundle name are both handed off, the second with -2.
test('screens and viewports whose names join to the same picture name are all pictured', async (t) => {
  const h = await harness(t);
  const WIDE = { id: 'wide-laptop', label: 'Wide laptop', width: 400, height: 200 };
  const design = await h.tmp.writeDesign('clash', {
    'design.json': designJson({ title: 'Clash', viewports: [WIDE, LAPTOP], screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }, { id: 'home-wide', title: 'Home wide', file: 'screens/home-wide.html' }], comments: [], tweaks: [] }),
    'screens/home.html': page('Home'),
    'screens/home-wide.html': page('Home wide'),
  });
  const job = await h.run(handoffBody({}, 'clash'));
  assert.equal(job.state, 'done', JSON.stringify(job));
  const pictures = (await walk(path.join(design, 'handoff'))).filter((rel) => rel.startsWith('screens/'));
  assert.equal(pictures.length, 4, pictures.join(', '));
  assert.ok(pictures.includes('screens/home-wide-laptop.png') && pictures.includes('screens/home-wide-laptop-2.png'), pictures.join(', '));
  const index = await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8');
  const lines = [...index.matchAll(/^- .+: (screens\/[^\s]+\.png)$/gm)].map((match) => match[1]);
  assert.equal(new Set(lines).size, 4, lines.join(', '));
});

test('a file at the design root and one in assets/ with the same name are both handed off', async (t) => {
  const h = await harness(t);
  const design = await h.tmp.writeDesign('logos', {
    'design.json': designJson({ title: 'Logos', screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }], comments: [], tweaks: [] }),
    'screens/home.html': page('Home', '<img src="../logo.png" alt="Root logo"><img src="../assets/logo.png" alt="Asset logo">'),
    'logo.png': 'ROOT-LOGO',
    'assets/logo.png': 'ASSET-LOGO',
  });
  const job = await h.run(handoffBody({}, 'logos'));
  assert.equal(job.state, 'done', JSON.stringify(job));
  const bundle = path.join(design, 'handoff');
  const assets = (await walk(bundle)).filter((rel) => rel.startsWith('assets/'));
  assert.deepEqual(assets.sort(), ['assets/logo-2.png', 'assets/logo.png']);
  const contents = (await Promise.all(assets.map((rel) => readFile(path.join(bundle, rel), 'utf8')))).sort();
  assert.deepEqual(contents, ['ASSET-LOGO', 'ROOT-LOGO']);
});

// KI-50 (AD-13 B16-2, requirement spec item 16): a repo-backed system is named with its folder, and its
// tokens are a second, named source of the map when its repo is the chosen project.
test('a repo-backed system: HANDOFF.md names its folder, and its tokens match as a named source', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'dc-handoff-repo-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await mkdir(path.join(project, 'src'), { recursive: true });
  await mkdir(path.join(project, 'design-system'), { recursive: true });
  await writeFile(path.join(project, 'src', 'tokens.css'), ':root { --color-primary: #ff0000; }\n');
  await writeFile(path.join(project, 'design-system', 'README.md'), 'The system lives here.\n');
  const asked: string[] = [];
  const repoSystem: RepoSystemReader = async (id) => {
    asked.push(id);
    return { directory: project, repo: path.basename(project), folder: 'design-system', tokens: [{ name: '--sys-gap', light: '3px' }] };
  };
  const h = await harness(t, { projectTokens: false, repoSystem });
  const design = await seedShop(h.tmp);
  const treeHash = async (): Promise<string> => {
    const hash = createHash('sha256');
    for (const rel of await walk(project)) {
      const info = await stat(path.join(project, rel));
      hash.update(`${rel}\0${info.size}\0${info.mtimeMs}\0`).update(await readFile(path.join(project, rel)));
    }
    return hash.digest('hex');
  };
  const before = await treeHash();
  const job = await h.run(handoffBody({ projectDirectory: project }));
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.equal(await treeHash(), before, 'nothing in the project changed');
  assert.deepEqual(asked, ['acme'], 'the system is looked up by the copy\'s id');
  const index = await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8');
  assert.ok(index.includes(`- Design system: Acme, kept in the project repo at ${mdText(`design-system/ in ${path.basename(project)}`, 200)}.`), index);
  assert.ok(index.includes(`- \`--only-here\` matches \`--sys-gap\` in the design system at ${mdText('design-system/', 200)}`), 'a token only the system has matches');
  assert.ok(!index.includes(project), 'never the absolute repo path');

  // Another project: the location is still named, but the system's tokens are not a source there.
  const other = await mkdtemp(path.join(os.tmpdir(), 'dc-handoff-other-'));
  t.after(() => rm(other, { recursive: true, force: true }));
  const second = await h.run(handoffBody({ projectDirectory: other }));
  assert.equal(second.state, 'done');
  const otherIndex = await readFile(path.join(design, 'handoff', 'HANDOFF.md'), 'utf8');
  assert.ok(otherIndex.includes(`kept in the project repo at ${mdText('design-system/', 200)}`));
  assert.doesNotMatch(otherIndex, /--sys-gap/);
});
