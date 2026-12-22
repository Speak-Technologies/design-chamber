// QA round 3 of the data page's exports (qa-tester): what still counts as something to draw, and which unreadable files stop a ZIP.

import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobBody, ExportJobResponse, ExportJobView } from '../../../src/shared/api.ts';
import type { CheckFindingData } from '../../../src/shared/types.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { createDataExportKinds, setDataExportSource } from '../../../src/service/data/export-kinds.ts';
import type { DataExportSource } from '../../../src/service/data/export-view.ts';
import { readPage } from '../../../src/service/data/page.ts';
import { ensureExportJobs, type ExportEngineOverrides } from '../../../src/service/export/engine.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerDataRoutes } from '../../../src/service/routes/data.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { registerExportRoutes } from '../../../src/service/routes/export.ts';
import { NOTHING_LAID_OUT_SENTENCE } from '../../../src/shared/data/view-plan.ts';
import { DATA_JSON_MAX_BYTES } from '../../../src/shared/limits.ts';
import { pageProblemsOf } from '../../../src/ui/model/data-view-model.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { computeTree, listTracked } from '../../../src/service/versions.ts';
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

const pageOf = async (r: Rig): Promise<{ warnings: { code: string; message: string }[] }> => (await r.call('GET', `/data/${SLUG}`)).json as { warnings: { code: string; message: string }[] };
const file = (r: Rig): string => path.join(r.dir, 'data.json');
const good = JSON.stringify(definition());


const skipModes = { skip: process.platform === 'win32' || process.getuid?.() === 0 };
const INTRO = { id: 'intro', kind: 'text', text: 'Notes for the team' };
const FILTERS = [{ id: 'reg', label: 'Region', kind: 'select', column: { dataset: 'orders', column: 'region' } }];
const all = definition().parts;

const states: [string, Record<string, unknown>, Record<string, string>?][] = [
  ['only a filter', { filters: FILTERS, parts: [{ id: 'pick', kind: 'filter', filter: 'reg' }] }],
  ['all hidden', { parts: all.map((p) => ({ ...p, hidden: true })) }],
  ['all hidden with a story', { parts: all.map((p) => ({ ...p, hidden: true })), story: STORY }],
  ['no parts, a text-only story', { parts: [], story: [{ id: 'one', title: 'First', text: 'Only words', parts: [] }] }],
  ['blank text', { parts: [{ id: 'intro', kind: 'text', text: '' }] }],
  ['spaces text', { parts: [{ id: 'intro', kind: 'text', text: '  \n ' }] }],
  ['malformed parts', { parts: [{}, 7, null, { id: 'BAD ID', kind: 'text', text: 'x' }] }],
  ['newer kind', { parts: [{ id: 'x', kind: 'from-the-future', title: 'X' }] }],
  ['one text part', { parts: [INTRO] }],
  ['one shown of many hidden', { parts: [INTRO, ...all.slice(0, 3).map((p) => ({ ...p, hidden: true }))] }],
  ['parts but a layout naming none', { layout: { rows: [{ parts: [{ part: 'gone' }] }] } }],
  ['story of gone and hidden parts', { parts: [INTRO, { ...all[0], hidden: true }], story: [{ id: 'one', title: 'First', text: 'Words', parts: ['revenue'] }, { id: 'two', title: 'T', text: 'W', parts: ['nope'] }] }],
  ['zero rows', {}, { 'sources/orders.csv': 'region,note,revenue\n' }],
  ['source gone', {}, {}],
  ['parts with no dataset', { datasets: [], formulas: [], parts: all.slice(0, 3) }],
  ['60 parts, 20 steps', { parts: Array.from({ length: 60 }, (_, i) => ({ ...all[1], id: `p${i}` })), story: Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, title: `S${i}`, text: 'w', parts: [`p${i}`] })) }],
];
/** The states with something to draw: a card that says why it is empty counts, a page without cards doesn't. */
const DRAWN: Record<string, RegExp> = {
  'one text part': /Notes for the team/,
  'one shown of many hidden': /Notes for the team/,
  'parts but a layout naming none': /By region/,
  'story of gone and hidden parts': /Story, step 2 of 2/,
  'zero rows': /No data yet\./,
  'source gone': /orders\.csv isn&#39;t in this page&#39;s sources folder/,
  'parts with no dataset': /there&#39;s no dataset called/,
  '60 parts, 20 steps': /Story, step 20 of 20/,
};
for (const [name, extra, files] of states) {
  test(`QA r3: ${name}: ${name in DRAWN ? 'every drawn kind is saved, with what the page shows' : 'no drawn kind is saved'}, and the CSV does not care`, async (t) => {
    const r = await rig(t, { definition: definition(extra), ...(files ? { files } : {}) });
    const says = DRAWN[name];
    const names: string[] = [];
    for (const body of EVERY_KIND.slice(0, 3)) {
      const started = await r.call('POST', '/export-jobs', body);
      if (says === undefined) {
        assert.equal(started.status, 409, `${body.kind}: ${started.text}`);
        assert.ok(started.text.includes(NOTHING_LAID_OUT_SENTENCE), started.text);
      } else assert.equal((await r.finished((started.json as ExportJobResponse).job.id)).state, 'done', body.kind);
    }
    if (says !== undefined) {
      names.push('sales-snapshot.html', 'sales.pdf', 'sales.png');
      assert.match(await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8'), says);
    }
    if (name !== 'source gone' && name !== 'parts with no dataset') {
      assert.equal((await r.run(EVERY_KIND[3])).state, 'done');
      names.push('sales-orders.csv');
    }
    assert.deepEqual(await outFiles(r.out), names.sort());
  });
}

const LOCKS: [string, number, boolean][] = [
  ['.chamber', 0, true], ['incoming', 0, true], ['.versions', 0, true], ['references', 0, true], ['handoff', 0, true],
  ['system/README.md', 0, true], ['system/tokens.css', 0, false], ['assets', 0o444, false], ['saved', 0, false], ['assets/.DS_Store', 0, true],
];
for (const [rel, mode, ok] of LOCKS) {
  test(`QA r3: ${rel} that can't be read (${mode.toString(8)}): the ZIP is ${ok ? 'saved, it never holds it' : 'refused by name'}`, skipModes, async (t) => {
    const isFile = /\.(md|css|DS_Store)$/.test(rel);
    const r = await rig(t, { files: { 'sources/orders.csv': HOSTILE_CSV, [isFile ? rel : `${rel}/a.md`]: 'x' } });
    const target = path.join(r.dir, ...rel.split('/'));
    await chmod(target, mode);
    const zip = await r.call('POST', `/designs/${SLUG}/export`, { format: 'zip' }).finally(() => chmod(target, isFile ? 0o644 : 0o755));
    assert.equal(zip.status, ok ? 200 : 409, zip.text);
    if (!ok) assert.ok(zip.text.includes(`${rel}`) && zip.text.includes("can't be read, so the ZIP wasn't saved"), zip.text);
    assert.deepEqual(await outFiles(r.out), ok ? ['sales.zip'] : []);
  });
}

test("QA r3: a version snapshot's file list is as before when a folder can't be listed: left out, never thrown", skipModes, async (t) => {
  const r = await rig(t, { files: { 'sources/orders.csv': HOSTILE_CSV, 'saved/a.json': '{}' } });
  await chmod(path.join(r.dir, 'sources'), 0);
  const [rels, tree] = await Promise.all([listTracked(r.dir), computeTree(r.dir)]).finally(() => chmod(path.join(r.dir, 'sources'), 0o755));
  assert.deepEqual(rels, ['artifact.json', 'data.json', 'saved/a.json']);
  assert.deepEqual(Object.keys(tree.files), rels);
  assert.deepEqual(await listTracked(path.join(r.dir, 'gone')), []);
});
