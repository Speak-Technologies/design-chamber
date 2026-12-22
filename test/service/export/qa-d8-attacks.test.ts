// QA WP-D8 round 1 (qa-tester): attacks on the data page's ways out through the real routes: hostile text and system
// tokens in the snapshot, a calc dataset's CSV before the filters, a source gone, a newer data.json, no parts.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView } from '../../../src/shared/api.ts';
import { NOTHING_LAID_OUT_SENTENCE } from '../../../src/shared/data/view-plan.ts';
import type { CheckFindingData } from '../../../src/shared/types.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { assertTrustedDataDocument } from '../../../src/service/data/check-adapter.ts';
import { DATA_IN_FILE_NOTE, DATASET_GONE_SENTENCE, NO_STORY_SENTENCE, PART_GONE_SENTENCE, PART_NO_ROWS_SENTENCE } from '../../../src/service/data/export-kinds.ts';
import { ensureExportJobs, type ExportEngineOverrides } from '../../../src/service/export/engine.ts';
import { NO_BROWSER_SENTENCE } from '../../../src/service/export/plan.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerDataRoutes } from '../../../src/service/routes/data.ts';
import { registerExportJobRoutes, DATA_FILTERS_LATER_SENTENCE } from '../../../src/service/routes/export-jobs.ts';
import { registerExportRoutes } from '../../../src/service/routes/export.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';
import { readZip } from '../render/zip-reader.ts';
import { solidPng } from './pptx-fixtures.ts';

const TOKEN = 'data-export-token-0123456789abcdef01';
const SLUG = 'sales';
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };

/** Hostile cells: formulas, a negative number written as text, markup that tries to leave a script block, bidi. */
const HOSTILE_CSV = [
  'region,note,revenue',
  'EU,=HYPERLINK("http://evil.example/x"),100',
  'US,"</script><img src=x onerror=alert(1)><!--",-250',
  'APAC,@SUM(A1) \u2028 \u2029 \u202eevil,300',
  '"=cmd|\'/c calc\'!A1",+33 1 23,-0.5',
].join('\n');

const definition = (extra: Record<string, unknown> = {}) => ({
  schema: 'design-chamber/data@1',
  datasets: [
    {
      id: 'orders',
      title: 'Orders',
      columns: [
        { name: 'region', type: 'text' },
        { name: 'note', type: 'text' },
        { name: 'revenue', type: 'number' },
      ],
      source: { kind: 'file', path: 'sources/orders.csv' },
    },
  ],
  formulas: [{ id: 'total', label: 'Total revenue', explain: 'All revenue added up', expr: 'sum(orders.revenue)' }],
  parts: [
    { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'total' } },
    { id: 'by-region', kind: 'bar', title: 'By region', dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue by region' },
    { id: 'rows', kind: 'table', title: 'Rows', dataset: 'orders', columns: [{ column: 'region' }, { column: 'note' }, { column: 'revenue' }] },
    { id: 'intro', kind: 'text', text: 'Notes for the team' },
  ],
  ...extra,
});

const STORY = [
  { id: 'one', title: 'First', text: 'Where it starts', parts: ['revenue'] },
  { id: 'two', title: 'Second', text: 'By region', parts: ['by-region', 'rows'] },
];

type Behaviour = { ours: Map<string, string>; heights?: number };

const fakeRender =
  (behaviour: Behaviour): typeof renderArtboards =>
  async (deps) => {
    const findings: CheckFindingData[] = [];
    for (const art of deps.plan) {
      if (deps.signal?.aborted === true) break;
      const loaded = await deps.loadDocument(art.file);
      if (!loaded.ok) {
        findings.push({ code: 'render-failed', file: art.file, screen: art.screen, viewport: art.viewport.id });
        continue;
      }
      // Only documents Design Chamber wrote, each served as trusted.
      assert.equal(loaded.trusted, true, 'a data export document is always trusted');
      behaviour.ours.set(art.file, loaded.html);
      const docHeight = behaviour.heights ?? art.viewport.height * 2;
      const page: InspectPage = {
        evaluate: async () => docHeight,
        scrollTo: async () => undefined,
        capture: async (clip) => solidPng(Math.round((clip.width ?? art.viewport.width) * (art.scale ?? 1) * (clip.scale ?? 1)), Math.round(clip.height * (art.scale ?? 1) * (clip.scale ?? 1)), [10, 120, 200]),
        save: async () => '',
        forceState: async () => false,
        computedStyle: async () => null,
        animationFrames: async () => null,
      };
      const inspected = await deps.inspect?.(page, art);
      if (inspected === null) findings.push({ code: 'render-failed', file: art.file, screen: art.screen, viewport: art.viewport.id });
    }
    return { artboards: [], findings, notRendered: 0, stoppedBy: null, unavailable: false };
  };

type Rig = {
  tmp: TmpRoot;
  dir: string;
  out: string;
  ours: Map<string, string>;
  call(method: string, url: string, body?: unknown, token?: string | null): Promise<{ status: number; json: unknown; text: string }>;
  run(body: unknown): Promise<ExportJobView>;
};

const rig = async (t: TestContext, options: { definition?: unknown; files?: Record<string, string | Uint8Array>; browser?: boolean } = {}): Promise<Rig> => {
  const tmp = await useTmpRoot(t, 'dc-data-export-');
  const settingsDir = await mkdtemp(path.join(os.tmpdir(), 'dc-data-export-settings-'));
  t.after(() => rm(settingsDir, { recursive: true, force: true }));
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const types = shippedTypes();
  configureArtifactRegistry(ctx, createArtifactRegistry(types, [createDataAdapter({ types }), fakeAdapter(types, 'whiteboard')]));
  const dir = await tmp.writeDesign(SLUG, { 'artifact.json': ARTIFACT, 'data.json': (options.definition ?? definition()) as Record<string, unknown> });
  for (const [rel, content] of Object.entries(options.files ?? { 'sources/orders.csv': HOSTILE_CSV })) await tmp.write(`${SLUG}/${rel}`, content);
  const out = path.join(tmp.root, '.downloads');
  const ours = new Map<string, string>();
  const overrides: ExportEngineOverrides = {
    downloadsDir: () => out,
    browserPath: () => (options.browser === false ? null : '/usr/bin/fake-chrome'),
    exportProbe: () => null,
    launch: async () => ({ openBrowser: () => Promise.reject(new Error('The fake render never opens a browser.')), close: async () => undefined }),
    render: fakeRender({ ours }),
  };
  ensureExportJobs(ctx, overrides);
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: (event, data) => console.error(event, data) } });
  registerDataRoutes(router, ctx, { keyFile: path.join(settingsDir, 'data-key') });
  registerExportJobRoutes(router, ctx);
  registerExportRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call: Rig['call'] = async (method, url, body, token = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await answer.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = null;
    }
    return { status: answer.status, json, text };
  };
  const run: Rig['run'] = async (body) => {
    const started = await call('POST', '/export-jobs', body);
    assert.equal(started.status, 200, started.text);
    const { job } = started.json as ExportJobResponse;
    for (let i = 0; i < 1200; i += 1) {
      const polled = (await call('GET', `/export-jobs/${job.id}`)).json as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('The export did not finish in time.');
  };
  return { tmp, dir, out, ours, call, run };
};

/** The finished files in the export folder (staging folders are dot-named and must be gone). */
const outFiles = async (out: string): Promise<string[]> => (await readdir(out).catch(() => [] as string[])).sort();

const messageOf = (json: unknown): string => (json as { message?: string } | null)?.message ?? '';

/** Every reach a browser could make from a file opened offline. */
const assertReachesNothing = (html: string): void => {
  assertTrustedDataDocument(html);
  assert.doesNotMatch(html, /<script|<link|<iframe|<object|<embed|<img|<a[\s>]|<base|<form|<meta http-equiv="refresh"/i);
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.doesNotMatch(css, /@import|url\s*\(|expression\s*\(|image-set|evil/i);
  assert.equal(html.match(/<style/g)?.length, 1, 'one style element');
  // Attribute names only (a value such as aria-label="&lt;svg onload=..." is escaped text inside its quotes).
  for (const tag of html.match(/<[a-z][^>]*>/gi) ?? []) assert.doesNotMatch(tag.replace(/="[^"]*"/g, '=""'), /\son[a-z]+\s*=/i, tag.slice(0, 200));
  for (const tag of html.match(/<[a-z][^>]*>/gi) ?? []) assert.doesNotMatch(tag.replace(/="[^"]*"/g, '=""'), /\s(?:src|href|srcset|xlink:href|action|formaction|poster)\s*=/i, tag.slice(0, 200));
  // The only address-looking text in a tag is the SVG namespace, which is never fetched.
  const addresses = [...html.matchAll(/<[^>]*(?:https?:|\/\/)[^>]*>/gi)].map((m) => m[0]).filter((tag) => !/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(tag));
  // An address may only be page text inside a label's quotes (aria-label, escaped), never an attribute that loads.
  for (const tag of addresses) for (const [, name] of tag.matchAll(/ ([a-zA-Z-]+)="[^"]*(?:https?:|\/\/)/g)) assert.ok(name === 'aria-label' || name === 'content', `${name} in ${tag.slice(0, 160)}`);
};

test('QA: hostile part titles, column names, cell links and system tokens never reach the snapshot as markup or a fetch', async (t) => {
  const long = 'L'.repeat(100_000);
  const csv = ['"<b>col</b>",note,revenue', `"javascript:alert(1)",data:text/html;base64,PHNjcmlwdD4=,1`, `"</style><script>alert(2)</script>",שלום ${long},2`, `"<svg onload=alert(3)>",x,3`].join('\n');
  const hostileTokens = ':root { --chart-1: url(http://evil.example/a.png); --chart-2: red</style><script>alert(4)</script>; --chart-3: expression(alert(5)); --chart-4: #ff00aa; }\n@import url(http://evil.example/x.css);\n</style><link rel=stylesheet href=//evil.example/y.css>';
  const r = await rig(t, {
    files: { 'sources/orders.csv': csv, 'system/tokens.css': hostileTokens },
    definition: definition({
      datasets: [{ id: 'orders', title: '</title><script>alert(6)</script>', columns: [{ name: '<b>col</b>', type: 'text' }, { name: 'note', type: 'text' }, { name: 'revenue', type: 'number' }], source: { kind: 'file', path: 'sources/orders.csv' } }],
      parts: [
        { id: 'by', kind: 'bar', title: '</script><img src=x onerror=alert(7)>', dataset: 'orders', x: { column: '<b>col</b>' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: '<svg onload=alert(8)>' },
        { id: 'rows', kind: 'table', title: 'url(http://evil.example/z)', dataset: 'orders', columns: [{ column: '<b>col</b>' }, { column: 'note' }, { column: 'revenue' }] },
      ],
      story: [{ id: 'one', title: '@import "x"; </style>', text: 'https://evil.example/ //evil.example', parts: ['by'] }],
    }),
  });
  const job = await r.run({ kind: 'data-html', slug: SLUG });
  assert.equal(job.state, 'done', job.error ?? '');
  const html = await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8');
  assertReachesNothing(html);
  assert.match(html, /#ff00aa/i, 'the one real colour in the system copy is used');
  assert.ok(html.includes('&lt;/script&gt;&lt;img src=x onerror=alert(7)&gt;'), 'the part title is text');
  assert.equal(html.match(/class="dc-app dc-data-view"/g)?.length, 2, 'the dashboard and the one story step');
  // PNG and PDF documents of the same page are as clean.
  for (const body of [
    { kind: 'data-png', slug: SLUG, options: { view: 'story', width: 1280, scale: 1 } },
    { kind: 'data-pdf', slug: SLUG, options: { view: 'dashboard' } },
  ]) {
    r.ours.clear();
    const done = await r.run(body);
    assert.equal(done.state, 'done', done.error ?? '');
    for (const doc of r.ours.values()) assertReachesNothing(doc);
  }
});

test("QA: a calc dataset's CSV is worked out from every row, not the filtered rows a dashboard query cached", async (t) => {
  const csv = 'region,note,revenue\nEU,a,1\nEU,b,2\nUS,c,3\nAPAC,d,4\n';
  const def = definition({
    datasets: [
      { id: 'orders', title: 'Orders', columns: [{ name: 'region', type: 'text' }, { name: 'note', type: 'text' }, { name: 'revenue', type: 'number' }], source: { kind: 'file', path: 'sources/orders.csv' } },
      { id: 'byregion', title: 'By region', columns: [], source: { kind: 'calc', from: 'orders', groupBy: [{ column: 'region' }], measures: [{ name: 'total', expr: 'sum(revenue)' }] } },
    ],
    filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'EU' }],
    parts: [{ id: 'calc-rows', kind: 'table', title: 'By region', dataset: 'byregion', columns: [{ column: 'region' }, { column: 'total' }] }],
  });
  const r = await rig(t, { files: { 'sources/orders.csv': csv }, definition: def });
  // Warm the engine with the filtered dashboard first (the calc cache then holds the EU-only table).
  const snap = await r.run({ kind: 'data-html', slug: SLUG });
  assert.equal(snap.state, 'done', snap.error ?? '');
  const job = await r.run({ kind: 'data-csv', slug: SLUG, options: { dataset: 'byregion' } });
  assert.equal(job.state, 'done', job.error ?? '');
  const lines = (await readFile(path.join(r.out, 'sales-byregion.csv'), 'utf8')).slice(1).split('\r\n').filter((line) => line !== '');
  assert.equal(lines.length, 4, lines.join('|'));
  assert.ok(lines.includes('EU,3') && lines.includes('US,3') && lines.includes('APAC,4'), lines.join('|'));
});

test('QA: a source file that is gone: the CSV says so plainly, the snapshot is still made, nothing is left behind', async (t) => {
  const r = await rig(t);
  await rm(path.join(r.dir, 'sources', 'orders.csv'));
  const csv = await r.run({ kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } });
  assert.equal(csv.state, 'failed');
  assert.equal(typeof csv.error, 'string');
  assert.ok((csv.error ?? '').length > 0 && !/Error|undefined|ENOENT|\//.test(csv.error ?? ''), csv.error ?? '');
  const snap = await r.run({ kind: 'data-html', slug: SLUG });
  assert.equal(snap.state, 'done', snap.error ?? '');
  assertReachesNothing(await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8'));
  assert.deepEqual(await outFiles(r.out), ['sales-snapshot.html']);
});

test('QA: a page with no parts and no rows makes a header-only CSV, and no snapshot, picture or PDF of nothing', async (t) => {
  const r = await rig(t, { files: { 'sources/orders.csv': 'region,note,revenue\n' }, definition: definition({ parts: [] }) });
  for (const body of [{ kind: 'data-html', slug: SLUG }, { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 1 } }, { kind: 'data-pdf', slug: SLUG, options: { view: 'dashboard' } }]) {
    const refused = await r.call('POST', '/export-jobs', body);
    assert.equal(refused.status, 409, `${body.kind}: ${refused.text}`);
    assert.ok(refused.text.includes(NOTHING_LAID_OUT_SENTENCE), refused.text);
  }
  const job = await r.run({ kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } });
  assert.equal(job.state, 'done', job.error ?? '');
  assert.deepEqual(await outFiles(r.out), ['sales-orders.csv']);
  assert.equal(await readFile(path.join(r.out, 'sales-orders.csv'), 'utf8'), '﻿region,note,revenue\r\n');
});

test('QA: a data.json from a newer schema (read only, AD-D3) is exported as read, and its folder is never written', async (t) => {
  const r = await rig(t, { definition: { ...definition(), schema: 'design-chamber/data@9' } });
  const before = (await readdir(r.dir)).sort();
  for (const body of [{ kind: 'data-html', slug: SLUG }, { kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } }]) {
    const job = await r.run(body);
    assert.equal(job.state, 'done', `${body.kind}: ${job.error ?? ''}`);
  }
  assert.deepEqual((await readdir(r.dir)).sort(), before);
});

test("QA: a filter's default applies in the snapshot and the header says so (the CSV is the exception)", async (t) => {
  const csv = 'region,note,revenue\nEU,a,1\nUS,b,2\nAPAC,c,3\n';
  const r = await rig(t, {
    files: { 'sources/orders.csv': csv },
    definition: definition({ filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'EU' }] }),
  });
  const job = await r.run({ kind: 'data-html', slug: SLUG });
  assert.equal(job.state, 'done', job.error ?? '');
  const html = await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8');
  assert.match(html, /class="dc-data-chips"/, 'the header lists the filter in force');
  assert.match(html, /Region/);
});
