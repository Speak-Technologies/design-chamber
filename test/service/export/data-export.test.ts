// WP-D8 (documentation/specs/phase-4-data-technical.md AD-D19): the data page's ways out through the real routes and the
// real export job engine, with the browser replaced by a fake render loop (the `render` and `launch` seams). Covers the
// body checks (filters refused with their sentence, `board-import` still "Not built yet."), the CSV (formula guard on
// text and header cells, typed numbers raw, every row before any filter, a part's dataset, gone names), the static
// snapshot (one file, no script, no link, no address, hostile row text kept as text, the date line), PNG and PDF of
// the dashboard and the story (trusted documents with the design system's chart colours), Chrome missing, the ZIP
// (tracked files only: never `.chamber/`, `incoming/` or the agent's system reference), and nothing left behind.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, open, readdir, readFile, rm, symlink, writeFile, type FileHandle } from 'node:fs/promises';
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

// ---- the route's body checks ----

test('every data kind is checked to the last field; a CSV takes no filter; board-import stays not built', async (t) => {
  const r = await rig(t);
  const bad = [
    { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1000, scale: 1 } },
    { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 3 } },
    { kind: 'data-png', slug: SLUG, options: { view: 'page', width: 1280, scale: 1 } },
    { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 1, extra: true } },
    { kind: 'data-pdf', slug: SLUG, options: {} },
    { kind: 'data-html', slug: SLUG, options: {} },
    { kind: 'data-csv', slug: SLUG, options: { dataset: 'Orders!' } },
    { kind: 'data-csv', slug: SLUG, options: { dataset: 'orders', part: 'rows' } },
    { kind: 'data-csv', slug: '../escape', options: { dataset: 'orders' } },
  ];
  for (const body of bad) assert.equal((await r.call('POST', '/export-jobs', body)).status, 400, JSON.stringify(body));
  // A CSV holds the whole table, so a part's CSV takes no filters.
  const refused = await r.call('POST', '/export-jobs', { kind: 'data-csv', slug: SLUG, options: { part: 'rows', filters: { region: 'EU' } } });
  assert.equal(refused.status, 400);
  assert.equal(messageOf(refused.json), DATA_FILTERS_LATER_SENTENCE);
  // A filter value of the wrong shape is refused on the drawn kinds too.
  for (const body of [
    { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 1, filters: { region: 5 } } },
    { kind: 'data-pdf', slug: SLUG, options: { view: 'dashboard', filters: { 'Region!': 'EU' } } },
    { kind: 'data-html', slug: SLUG, filters: ['EU'] },
  ]) assert.equal((await r.call('POST', '/export-jobs', body)).status, 400, JSON.stringify(body));
  // Empty filters are fine.
  assert.equal((await r.run({ kind: 'data-csv', slug: SLUG, options: { part: 'rows', filters: {} } })).state, 'done');
  const board = await r.call('POST', '/export-jobs', { kind: 'board-import', slug: SLUG });
  assert.equal(messageOf(board.json), 'Not built yet.');
  // A board kind asked of a data page: the wrong type, refused before anything is read.
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'board-zip', slug: SLUG })).status, 409);
  // No plan for a data kind.
  assert.equal((await r.call('POST', `/designs/${SLUG}/export-plan`, { kind: 'data-html', slug: SLUG })).status, 400);
  // The token is checked first.
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'data-html', slug: SLUG }, null)).status, 401);
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'data-html', slug: SLUG }, 'wrong-token-0123456789abcdef0123456')).status, 401);
});

test('a page that is not there, or not a data page, is refused before anything is written', async (t) => {
  const r = await rig(t);
  await r.tmp.writeDesign('plain', { 'design.json': { version: 1, kind: 'page', title: 'Plain', created: '2026-11-01T10:00:00.000Z', updated: '2026-11-01T10:00:00.000Z', viewports: [], screens: [], comments: [], designSystem: { confirmed: false } }, 'index.html': '<p>x</p>' });
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'data-html', slug: 'nothing-here' })).status, 404);
  assert.equal((await r.call('POST', '/export-jobs', { kind: 'data-html', slug: 'plain' })).status, 409);
  assert.deepEqual(await outFiles(r.out), []);
});

// ---- CSV ----

test('the CSV guards formulas in text and header cells, keeps typed numbers raw and says it holds your data', async (t) => {
  const r = await rig(t, {
    files: { 'sources/orders.csv': HOSTILE_CSV.replace(/^region,/, '=region,') },
    definition: definition({
      datasets: [
        {
          id: 'orders',
          title: 'Orders',
          columns: [
            { name: '=region', type: 'text' },
            { name: 'note', type: 'text' },
            { name: 'revenue', type: 'number' },
          ],
          source: { kind: 'file', path: 'sources/orders.csv' },
        },
      ],
      parts: [],
    }),
  });
  const job = await r.run({ kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } });
  assert.equal(job.state, 'done', job.error ?? '');
  assert.ok(job.result?.notes.includes(DATA_IN_FILE_NOTE));
  assert.deepEqual(await outFiles(r.out), ['sales-orders.csv']);
  const text = await readFile(path.join(r.out, 'sales-orders.csv'), 'utf8');
  assert.ok(text.startsWith('\ufeff'), 'starts with a BOM');
  const lines = text.slice(1).split('\r\n');
  assert.equal(lines[0], "'=region,note,revenue");
  assert.ok(lines.includes(`EU,"'=HYPERLINK(""http://evil.example/x"")",100`), lines.join('|'));
  assert.ok(lines.includes('US,</script><img src=x onerror=alert(1)><!--,-250'), 'markup is plain text in a CSV; a negative number is raw');
  assert.ok(lines.some((line) => line.startsWith("APAC,'@SUM(A1)")));
  assert.ok(lines.includes(`'=cmd|'/c calc'!A1,'+33 1 23,-0.5`));
  assert.equal(lines.at(-1), '', 'the last line ends with CRLF');
  // Nothing was written in the page's folder, and no staging folder is left.
  assert.deepEqual((await readdir(r.dir)).sort(), ['artifact.json', 'data.json', 'sources']);
});

test("the CSV holds every row, before the page's filters and their defaults", async (t) => {
  const csv = 'region,note,revenue\nEU,a,1\nUS,b,2\nAPAC,c,3\n';
  const r = await rig(t, {
    files: { 'sources/orders.csv': csv },
    definition: definition({ filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'EU' }] }),
  });
  const job = await r.run({ kind: 'data-csv', slug: SLUG, options: { part: 'rows' } });
  assert.equal(job.state, 'done', job.error ?? '');
  const text = await readFile(path.join(r.out, 'sales-rows.csv'), 'utf8');
  assert.equal(text, '\ufeffregion,note,revenue\r\nEU,a,1\r\nUS,b,2\r\nAPAC,c,3\r\n');
});

test('a CSV of a dataset or part that is gone, or a part with no rows, says so plainly', async (t) => {
  const r = await rig(t);
  const gone = await r.call('POST', '/export-jobs', { kind: 'data-csv', slug: SLUG, options: { dataset: 'missing' } });
  assert.equal(gone.status, 404);
  assert.equal(messageOf(gone.json), DATASET_GONE_SENTENCE);
  const part = await r.call('POST', '/export-jobs', { kind: 'data-csv', slug: SLUG, options: { part: 'missing' } });
  assert.equal(messageOf(part.json), PART_GONE_SENTENCE);
  const text = await r.call('POST', '/export-jobs', { kind: 'data-csv', slug: SLUG, options: { part: 'intro' } });
  assert.equal(text.status, 422);
  assert.equal(messageOf(text.json), PART_NO_ROWS_SENTENCE);
  assert.deepEqual(await outFiles(r.out), []);
});

// ---- a disk that takes less than it was given ----

type Write = (this: FileHandle, buffer: Buffer, ...rest: unknown[]) => Promise<{ bytesWritten: number; buffer: Buffer }>;
type WriteFile = (this: FileHandle, data: Buffer, ...rest: unknown[]) => Promise<void>;
type HandleMethods = { write: Write; writeFile: WriteFile };

const handleMethods = async (tmp: TmpRoot): Promise<HandleMethods> => {
  const probe = await open(path.join(tmp.root, '.probe'), 'w');
  await probe.close();
  return Object.getPrototypeOf(probe) as HandleMethods;
};

const startsWith = (start: string) => (data: unknown): boolean => Buffer.isBuffer(data) && data.subarray(0, start.length * 3).toString('utf8').startsWith(start);

const TEXT_EXPORTS = [
  { name: 'CSV', body: { kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } }, file: 'sales-orders.csv', isExport: startsWith('\ufeff') },
  { name: 'snapshot', body: { kind: 'data-html', slug: SLUG }, file: 'sales-snapshot.html', isExport: startsWith('<!') },
];

/** Enough rows that the CSV is written in more than one chunk. */
const LONG_CSV = ['region,note,revenue', ...Array.from({ length: 30_000 }, (_, i) => `EU,row ${i} ${'x'.repeat(40)},${i}`)].join('\n');

for (const { name, body, file, isExport } of TEXT_EXPORTS) {
  test(`the ${name} is complete when a single write comes back short`, async (t) => {
    const r = await rig(t, { files: { 'sources/orders.csv': LONG_CSV } });
    const proto = await handleMethods(r.tmp);
    const real = proto.write;
    let shortened = false;
    t.mock.method(proto, 'write', function (this: FileHandle, buffer: Buffer, ...rest: unknown[]) {
      if (shortened || !isExport(buffer)) return real.call(this, buffer, ...rest);
      shortened = true;
      return real.call(this, buffer.subarray(0, buffer.length >> 1));
    });
    const job = await r.run(body);
    assert.equal(job.state, 'done', job.error ?? '');
    const text = await readFile(path.join(r.out, file), 'utf8');
    if (name === 'CSV') {
      assert.equal(text.split('\r\n').length, 30_002, 'the header, every row and the last line end');
      assert.ok(text.endsWith(`,29999\r\n`));
    } else assert.ok(text.trimEnd().endsWith('</html>'), 'the whole document');
  });

  test(`a ${name} that fills the disk partway fails and places no file`, async (t) => {
    const r = await rig(t);
    const proto = await handleMethods(r.tmp);
    const real = proto.writeFile;
    t.mock.method(proto, 'writeFile', async function (this: FileHandle, data: Buffer, ...rest: unknown[]) {
      if (!isExport(data)) return real.call(this, data, ...rest);
      await real.call(this, data.subarray(0, data.length >> 1));
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    });
    const job = await r.run(body);
    assert.equal(job.state, 'failed');
    assert.equal(job.error, `The drive holding ${r.out} is full. Free some space or pick another drive.`);
    assert.deepEqual(await outFiles(r.out), [], 'no half file and no staging folder');
  });
}

// ---- the filters an export carries ----

const FILTERED_PARTS = {
  filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' } }],
};
const FILTERED = definition({
  ...FILTERED_PARTS,
  story: [
    { id: 'one', title: 'First', text: 'Total {{total}}', parts: ['revenue'] },
    { id: 'two', title: 'Second', text: 'The US alone: {{total}}', parts: ['revenue'], filters: { region: 'US' } },
  ],
});

test('a snapshot says the filters it was made with, a step keeps its own, and the whole page has none', async (t) => {
  const snapshot = async (filters?: Record<string, string>): Promise<string> => {
    const r = await rig(t, { definition: FILTERED });
    const job = await r.run({ kind: 'data-html', slug: SLUG, ...(filters === undefined ? {} : { filters }) });
    assert.equal(job.state, 'done', JSON.stringify(job));
    return readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8');
  };
  const chips = (html: string): string[] => [...html.matchAll(/<li class="dc-data-filter">([^<]*)<\/li>/g)].map((match) => match[1] ?? '');
  assert.deepEqual(chips(await snapshot()), ['Region: All', 'Region: All', 'Region: US'], 'dashboard, step one, step two');
  assert.deepEqual(chips(await snapshot({ region: 'EU' })), ['Region: EU', 'Region: EU', 'Region: US']);
  assert.deepEqual(chips(await snapshot({ region: 'Atlantis' })), ['Region: No longer available', 'Region: No longer available', 'Region: US'], 'a value the data lacks says it is not there');
});

test("a step's value the data does not take is never said as on, nor as All", async (t) => {
  const r = await rig(t, { definition: definition({ ...FILTERED_PARTS, story: [{ id: 'one', title: 'First', text: 'Europe', parts: ['revenue'], filters: { region: 'Europe' } }] }) });
  assert.equal((await r.run({ kind: 'data-html', slug: SLUG })).state, 'done');
  const html = await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8');
  assert.match(html, /Region: No longer available/);
  assert.doesNotMatch(html, /Region: Europe/);
});

test('a refused step value names the default its rows fell back to, only when the data has it', async (t) => {
  for (const [fallback, said] of [['EU', /Region: No longer available, showing EU/], ['Mars', /Region: No longer available(?!, showing)/]] as const) {
    const filters = [{ ...FILTERED_PARTS.filters[0], default: fallback }];
    const r = await rig(t, { definition: definition({ filters, story: [{ id: 'one', title: 'First', text: 'Europe', parts: ['revenue'], filters: { region: 'Europe' } }] }) });
    assert.equal((await r.run({ kind: 'data-html', slug: SLUG })).state, 'done');
    assert.match(await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8'), said, fallback);
  }
});

test("a filter's own default the data does not take is not named over unfiltered numbers", async (t) => {
  const filters = [{ ...FILTERED_PARTS.filters[0], default: 'Mars' }];
  const r = await rig(t, { definition: definition({ filters }) });
  assert.equal((await r.run({ kind: 'data-html', slug: SLUG })).state, 'done');
  const html = await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8');
  assert.match(html, /Region: No longer available(?!, showing)/);
  assert.doesNotMatch(html, /Region: Mars/);
});

test('a filtered picture draws other numbers than the whole page', async (t) => {
  const picture = async (filters: Record<string, string>): Promise<string> => {
    const r = await rig(t, { definition: FILTERED });
    assert.equal((await r.run({ kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 1, filters } })).state, 'done');
    return [...r.ours.values()].join('');
  };
  const eu = await picture({ region: 'EU' });
  assert.match(eu, /Region: EU/);
  assert.notEqual(eu, await picture({}));
});

// ---- the snapshot ----

test('the snapshot is one script-free file with no remote reference, hostile row text kept as text', async (t) => {
  // The agent's own words are untrusted too: a story step that tries to close its paragraph and open a script.
  const hostileStory = [{ ...STORY[0], title: '<b>First</b>', text: '</p><script>alert(1)</script><a href="https://evil.example/">x</a>' }, STORY[1]];
  const r = await rig(t, { definition: definition({ story: hostileStory }) });
  const job = await r.run({ kind: 'data-html', slug: SLUG });
  assert.equal(job.state, 'done', job.error ?? '');
  assert.ok(job.result?.notes.includes(DATA_IN_FILE_NOTE));
  assert.ok(job.result?.notes.some((note) => /^Snapshot from .+\. Numbers don't update\.$/.test(note)));
  assert.deepEqual(await outFiles(r.out), ['sales-snapshot.html']);
  const html = await readFile(path.join(r.out, 'sales-snapshot.html'), 'utf8');
  // Our own writer's markup only (closed tags and attributes, escaped text, CSS that reaches nothing).
  assertTrustedDataDocument(html);
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; script-src &#39;none&#39;`) || html.includes(`content="default-src 'none'; script-src 'none'`));
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<(?:link|img|iframe|object|embed|base|form|a)\b/i);
  // In a tag (the cell text `<img src=x` is escaped, so it is no tag).
  assert.doesNotMatch(html, /<[^>]*\s(?:src|href|srcset|action|poster|xlink:href)\s*=/i);
  assert.doesNotMatch(html, /url\s*\(|@import/i);
  // The hostile row text is there, as text.
  assert.ok(html.includes('&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;&lt;!--'), 'markup in a cell is escaped');
  assert.doesNotMatch(html, /<!--/);
  assert.ok(html.includes('&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;'), 'the story text is escaped');
  assert.ok(html.includes('&lt;b&gt;First&lt;/b&gt;'), 'the step title is escaped');
  assert.doesNotMatch(html, /[\u2028\u2029\u202e]/, 'line and paragraph separators and bidi controls do not reach the file');
  assert.match(html, /Snapshot from .+\. Numbers don(?:'|&#39;)t update\./);
  // The dashboard and both story steps.
  assert.equal(html.match(/class="dc-app dc-data-view"/g)?.length, 3);
  assert.match(html, /Story, step 2 of 2/);
});

// ---- PNG and PDF ----

test('a PNG of the dashboard draws a trusted document with the design system chart colours', async (t) => {
  const r = await rig(t, { files: { 'sources/orders.csv': HOSTILE_CSV, 'system/tokens.css': ':root { --chart-1: #ff00aa; --chart-2: #00aa55; --chart-3: #3355ff; --chart-4: #aa7700; }\n' } });
  const job = await r.run({ kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 2 } });
  assert.equal(job.state, 'done', job.error ?? '');
  assert.deepEqual(await outFiles(r.out), ['sales.png']);
  assert.ok(job.result?.notes.includes(DATA_IN_FILE_NOTE));
  const [doc] = [...r.ours.values()];
  assert.ok(doc !== undefined);
  assertTrustedDataDocument(doc);
  assert.match(doc, /#ff00aa/i, 'the first series colour is the system copy\u2019s --chart-1');
  assert.match(doc, /As of /, 'the "as of" line is drawn');
  assert.doesNotMatch(doc, /class="dc-data-chips"/, 'no filter chips');
  const png = await readFile(path.join(r.out, 'sales.png'));
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
});

test('a PNG of the story is a ZIP of one picture per step; a page with no story is refused', async (t) => {
  const r = await rig(t, { definition: definition({ story: STORY }) });
  const job = await r.run({ kind: 'data-png', slug: SLUG, options: { view: 'story', width: 390, scale: 1 } });
  assert.equal(job.state, 'done', job.error ?? '');
  assert.deepEqual(await outFiles(r.out), ['sales-story.zip']);
  const names = readZip(await readFile(path.join(r.out, 'sales-story.zip'))).map((entry) => entry.name).sort();
  assert.deepEqual(names, ['step-1@1x.png', 'step-2@1x.png']);

  const plain = await rig(t);
  const refused = await plain.call('POST', '/export-jobs', { kind: 'data-png', slug: SLUG, options: { view: 'story', width: 1280, scale: 1 } });
  assert.equal(refused.status, 422);
  assert.equal(messageOf(refused.json), NO_STORY_SENTENCE);
});

test('a PDF of the dashboard and of the story is one PDF file', async (t) => {
  const r = await rig(t, { definition: definition({ story: STORY }) });
  for (const [view, name] of [['dashboard', 'sales.pdf'], ['story', 'sales-story.pdf']] as const) {
    const job = await r.run({ kind: 'data-pdf', slug: SLUG, options: { view } });
    assert.equal(job.state, 'done', job.error ?? '');
    const bytes = await readFile(path.join(r.out, name));
    assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(job.result?.notes.includes(DATA_IN_FILE_NOTE));
  }
  assert.deepEqual(await outFiles(r.out), ['sales-story.pdf', 'sales.pdf']);
});

test("PNG and PDF are refused with Phase 3's sentence when there is no browser; the snapshot and CSV still work", async (t) => {
  const r = await rig(t, { browser: false });
  for (const body of [
    { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 1 } },
    { kind: 'data-pdf', slug: SLUG, options: { view: 'dashboard' } },
  ]) {
    const answer = await r.call('POST', '/export-jobs', body);
    assert.equal(answer.status, 422);
    assert.equal(messageOf(answer.json), NO_BROWSER_SENTENCE);
  }
  assert.equal((await r.run({ kind: 'data-html', slug: SLUG })).state, 'done');
  assert.equal((await r.run({ kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } })).state, 'done');
});

// ---- ZIP ----

test("the ZIP of a data page holds its tracked files, never .chamber, incoming, versions or the agent's system reference", async (t) => {
  const r = await rig(t, {
    files: {
      'sources/orders.csv': HOSTILE_CSV,
      'saved/notes.json': '{"schema":"design-chamber/data-saved@1","dataset":"notes","rows":[]}',
      'system/tokens.css': ':root{--chart-1:#123456}',
      'system/OVERVIEW.md': 'the agent reference',
      'system/COPY.json': '{}',
      'assets/logo.svg': '<svg/>',
      '.chamber/data/live.json': '{"held":{"orders":{"rows":[["secret"]]}}}',
      '.chamber/data/rows/orders.json': '{"rows":[["live"]]}',
      'incoming/drop.csv': 'a,b\n1,2\n',
      '.versions/index.json': '{}',
      'references/brief.md': 'ref',
    },
  });
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-data-zip-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(path.join(outside, 'secret'), { recursive: true });
  await writeFile(path.join(outside, 'secret', 'x.csv'), 'outside');
  await symlink(path.join(outside, 'secret'), path.join(r.dir, 'sources', 'linked'));
  const answer = await r.call('POST', `/designs/${SLUG}/export`, { format: 'zip' });
  assert.equal(answer.status, 200, answer.text);
  const written = answer.json as { path: string; bytes: number; format: string };
  assert.equal(written.format, 'zip');
  assert.equal(path.basename(written.path), 'sales.zip');
  const names = readZip(await readFile(written.path)).map((entry) => entry.name).sort();
  assert.deepEqual(names, ['sales/artifact.json', 'sales/assets/logo.svg', 'sales/data.json', 'sales/saved/notes.json', 'sales/sources/orders.csv', 'sales/system/tokens.css']);
  // A design keeps its own ZIP path.
  assert.deepEqual(await outFiles(r.out), ['sales.zip']);
});
