// QA round 1 of the data page's Export menu (qa-tester): a data.json that can't be read is never exported as an empty file that
// says it was saved, through the real routes; and a hostile or huge design system copy gives plain colours, quickly.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView } from '../../../src/shared/api.ts';
import type { CheckFindingData } from '../../../src/shared/types.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { ensureExportJobs, type ExportEngineOverrides } from '../../../src/service/export/engine.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerDataRoutes } from '../../../src/service/routes/data.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { registerExportRoutes } from '../../../src/service/routes/export.ts';
import { paletteCssVars } from '../../../src/shared/data/scene/palette.ts';
import { dataPaletteOf } from '../../../src/ui/model/data-view-model.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';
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

type Behaviour = { ours: Map<string, string>; heights?: number; gate?: Promise<void> };

const fakeRender =
  (behaviour: Behaviour): typeof renderArtboards =>
  async (deps) => {
    await behaviour.gate;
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
  finished(id: string): Promise<ExportJobView>;
};

const rig = async (t: TestContext, options: { definition?: unknown; files?: Record<string, string | Uint8Array>; browser?: boolean; gate?: Promise<void> } = {}): Promise<Rig> => {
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
    render: fakeRender({ ours, ...(options.gate ? { gate: options.gate } : {}) }),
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
  const finished: Rig['finished'] = async (id) => {
    for (let i = 0; i < 1200; i += 1) {
      const polled = (await call('GET', `/export-jobs/${id}`)).json as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('The export did not finish in time.');
  };
  const run: Rig['run'] = async (body) => {
    const started = await call('POST', '/export-jobs', body);
    assert.equal(started.status, 200, started.text);
    return finished((started.json as ExportJobResponse).job.id);
  };
  return { tmp, dir, out, ours, call, run, finished };
};

/** The finished files in the export folder (staging folders are dot-named and must be gone). */
const outFiles = async (out: string): Promise<string[]> => (await readdir(out).catch(() => [] as string[])).sort();

const PICTURE = { view: 'dashboard', width: 1280, scale: 2, filters: {} };
const EVERY_KIND = [
  { kind: 'data-html', slug: SLUG },
  { kind: 'data-png', slug: SLUG, options: PICTURE },
  { kind: 'data-pdf', slug: SLUG, options: { view: 'dashboard', filters: {} } },
  { kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } },
];
for (const [name, text, sentence] of [
  ['half written', '{ "schema": ', /data\.json isn't valid JSON yet/],
  ['empty', '', /data\.json/],
] as const) {
  test(`QA: a data.json that is ${name} is refused, never saved as an empty file`, async (t) => {
    const r = await rig(t);
    await r.tmp.write(`${SLUG}/data.json`, text);
    for (const body of EVERY_KIND) {
      // Refused at the start, with the page's own sentence.
      const started = await r.call('POST', '/export-jobs', body);
      assert.equal(started.status, 409, `${body.kind}: ${started.text}`);
      assert.match(started.text, sentence, body.kind);
    }
    assert.deepEqual(await outFiles(r.out), [], 'nothing is saved');
    // The ZIP copies the folder as it is, so the page can still be sent to someone to fix.
    const zip = await r.call('POST', `/designs/${SLUG}/export`, { format: 'zip' });
    assert.equal(zip.status, 200, zip.text);
    assert.deepEqual(await outFiles(r.out), ['sales.zip']);
  });
}

for (const body of [EVERY_KIND[0], EVERY_KIND[3]]) {
  test(`QA: a data.json that breaks while its ${body?.kind} export waits in the queue fails the job and saves nothing`, async (t) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const r = await rig(t, { gate });
    t.after(() => release());
    // Another page's picture holds the one export lane, so this job is prepared now and runs later.
    await r.tmp.writeDesign('other', { 'artifact.json': ARTIFACT, 'data.json': definition() });
    await r.tmp.write('other/sources/orders.csv', HOSTILE_CSV);
    const first = await r.call('POST', '/export-jobs', { kind: 'data-png', slug: 'other', options: PICTURE });
    assert.equal(first.status, 200, first.text);
    const queued = await r.call('POST', '/export-jobs', body);
    assert.equal(queued.status, 200, queued.text);
    const { job } = queued.json as ExportJobResponse;
    assert.equal(job.state, 'queued', 'the lane is held by the first job');
    await r.tmp.write(`${SLUG}/data.json`, '{ "schema": ');
    release();
    const done = await r.finished(job.id);
    assert.equal(done.state, 'failed');
    assert.match(JSON.stringify(done), /isn't valid JSON yet/);
    await r.finished((first.json as ExportJobResponse).job.id);
    assert.deepEqual(await outFiles(r.out), ['other.png'], 'only the good page was saved');
  });
}

test('QA: a hostile or 256 KB system copy gives the window plain #rrggbb colours, without hanging', () => {
  const fill = (piece: string): string => piece.repeat(Math.ceil((256 * 1024) / piece.length)).slice(0, 256 * 1024);
  const hostile = [
    ':root{--chart-1:</style><script>alert(1)</script>;--chart-2:url(http://evil.example/x);--chart-3:expression(alert(1));--chart-4:#0b6e4f}',
    ...['{', '@media (prefers-color-scheme: dark){', '/* * ', '"\\', ':root,'].map(fill),
    `:root{${fill('--chart-1:#0b6e4f;')}`,
    `:root{--chart-1:${fill('(')}`,
  ];
  for (const css of hostile) {
    for (const dark of [false, true]) {
      const started = performance.now();
      const vars = paletteCssVars(dataPaletteOf({ hostTokens: undefined, dark, systemTokensCss: css }));
      assert.ok(performance.now() - started < 2_000, css.slice(0, 40));
      for (const [variable, value] of vars) assert.match(value, /^#[0-9a-f]{6}$/, `${variable} from ${css.slice(0, 40)}`);
    }
  }
});
