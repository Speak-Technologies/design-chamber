// QA round 2 of the data page's Export menu (qa-tester): every export kind on every state data.json can be in, and a page that
// breaks, is fixed or is written over and over while exports start.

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
import { retryHeld } from '../../helpers/retry-held.ts';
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

const pageOf = async (r: Rig): Promise<{ warnings: { code: string; message: string }[] }> => (await r.call('GET', `/data/${SLUG}`)).json as { warnings: { code: string; message: string }[] };
const file = (r: Rig): string => path.join(r.dir, 'data.json');
const good = JSON.stringify(definition());

type Break = [name: string, act: (r: Rig) => Promise<unknown>];
const BREAKS: Break[] = [
  ['missing', (r) => rm(file(r))],
  ['empty', (r) => writeFile(file(r), '')],
  ['only spaces', (r) => writeFile(file(r), ' \n\n ')],
  ['cut in half', (r) => writeFile(file(r), good.slice(0, good.length / 2))],
  ['cut one byte short', (r) => writeFile(file(r), good.slice(0, -1))],
  ['NUL padded', (r) => writeFile(file(r), Buffer.alloc(good.length))],
  ['UTF-16', (r) => writeFile(file(r), Buffer.from(`\ufeff${good}`, 'utf16le'))],
  ['over the parse cap', (r) => writeFile(file(r), good + ' '.repeat(2 * 1024 * 1024))],
  ['over the read cap', (r) => writeFile(file(r), good + ' '.repeat(5 * 1024 * 1024))],
  ['too deep', (r) => writeFile(file(r), `${'['.repeat(5000)}${']'.repeat(5000)}`)],
  ['a list', (r) => writeFile(file(r), '[]')],
  ['null', (r) => writeFile(file(r), 'null')],
  ['no schema', (r) => writeFile(file(r), '{}')],
  ['another schema', (r) => writeFile(file(r), '{"schema":"design-chamber/board@1","datasets":[],"parts":[]}')],
  ['not readable', (r) => chmod(file(r), 0o000)],
  ['a folder', async (r) => { await rm(file(r)); await mkdir(file(r)); }],
  ['a link', async (r) => { await writeFile(path.join(r.dir, 'other.json'), good); await rm(file(r)); await symlink('other.json', file(r)); }],
];

for (const [name, act] of BREAKS) {
  test(`QA r2: data.json ${name}: every kind refused in the page's own words, nothing saved, and the menu's rule agrees`, { skip: process.platform === 'win32' || (name === 'not readable' && process.getuid?.() === 0) }, async (t) => {
    const r = await rig(t);
    await act(r);
    const page = await pageOf(r);
    const problems = pageProblemsOf(page.warnings);
    const menuOff = problems.blocked !== null || page.warnings.some((w) => w.code === 'data-missing');
    assert.equal(menuOff, true, `the menu turns the rows off: ${JSON.stringify(page.warnings)}`);
    for (const body of EVERY_KIND) {
      const answer = await r.call('POST', '/export-jobs', body);
      assert.equal(answer.status, 409, `${body.kind}: ${answer.text}`);
      assert.ok(answer.text.includes(JSON.stringify(page.warnings[0]?.message).slice(1, -1)), `${body.kind}: ${answer.text}`);
    }
    assert.deepEqual(await outFiles(r.out), []);
    const zip = await r.call('POST', `/designs/${SLUG}/export`, { format: 'zip' });
    // The ZIP copies the files whatever data.json says, but never without one that is there and can't be read.
    if (name === 'not readable') {
      assert.equal(zip.status, 409, zip.text);
      assert.match(zip.text, /data\.json can't be read, so the ZIP wasn't saved/);
      assert.deepEqual(await outFiles(r.out), []);
    } else assert.equal(zip.status, 200, zip.text);
    await chmod(file(r), 0o644).catch(() => undefined);
    // Fixed: the same page exports again, in every kind.
    await retryHeld(() => rm(file(r), { recursive: true, force: true }));
    await writeFile(file(r), good);
    for (const body of EVERY_KIND) assert.equal((await r.run(body)).state, 'done', body.kind);
  });
}

// Good pages that look odd: never refused.
for (const [name, text] of [
  ['a BOM', `\ufeff${good}`],
  ['a newer schema', good.replace('data@1', 'data@2')],
  ['one part left out', JSON.stringify(definition({ parts: [...definition().parts, { id: 'bad', kind: 'nope' }] }))],
  ['an unknown field', JSON.stringify(definition({ future: { a: 1 } }))],
  ['exactly at the cap', good + ' '.repeat(DATA_JSON_MAX_BYTES - Buffer.byteLength(good))],
] as const) {
  test(`QA r2: a page with ${name} still exports in every kind`, async (t) => {
    const r = await rig(t);
    await writeFile(file(r), text);
    const page = await pageOf(r);
    assert.equal(pageProblemsOf(page.warnings).blocked, null, JSON.stringify(page.warnings));
    for (const body of EVERY_KIND) {
      const job = await r.run(body);
      assert.equal(job.state, 'done', `${body.kind}: ${JSON.stringify(job)}`);
    }
  });
}

test('QA r2: data.json rewritten in place all the time: every saved CSV and snapshot is whole, every other start is refused', async (t) => {
  const r = await rig(t);
  const whole = await r.run(EVERY_KIND[3]);
  assert.equal(whole.state, 'done');
  const csv = await readFile(path.join(r.out, (await outFiles(r.out))[0] ?? ''), 'utf8');
  let stop = false;
  const writer = (async () => {
    while (!stop) {
      // An agent's plain write: truncated, then the first half, then the rest.
      await writeFile(file(r), '');
      await new Promise((resolve) => setTimeout(resolve, 3));
      await writeFile(file(r), good.slice(0, 300));
      await new Promise((resolve) => setTimeout(resolve, 3));
      await writeFile(file(r), good);
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
  })();
  const seen = { done: 0, failed: 0, refused: 0 };
  for (let n = 0; n < 120; n += 1) {
    const body = n % 2 === 0 ? EVERY_KIND[3] : EVERY_KIND[0];
    const started = await r.call('POST', '/export-jobs', body);
    if (started.status !== 200) {
      assert.equal(started.status, 409, started.text);
      assert.match(started.text, /isn't valid JSON yet/);
      seen.refused += 1;
      continue;
    }
    const job = await r.finished((started.json as ExportJobResponse).job.id);
    if (job.state === 'done') seen.done += 1;
    else {
      assert.match(JSON.stringify(job), /isn't valid JSON yet/);
      seen.failed += 1;
    }
  }
  stop = true;
  await writer;
  assert.ok(seen.done > 0 && seen.refused + seen.failed > 0, JSON.stringify(seen));
  const files = await outFiles(r.out);
  assert.equal(files.length, seen.done + 1, 'one file for each export that said done');
  for (const f of files) {
    const text = await readFile(path.join(r.out, f), 'utf8');
    if (f.endsWith('.csv')) assert.equal(text, csv, f);
    else assert.ok(text.includes('By region') && text.trimEnd().endsWith('</html>'), f);
  }
});

for (const name of ['data.json', 'sources/orders.csv', 'sources']) {
  test(`QA r2: a ZIP of a page whose ${name} can't be read is never saved as if it held the whole page`, { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
    const r = await rig(t);
    const target = path.join(r.dir, ...name.split('/'));
    await chmod(target, 0o000);
    // Readable again before the test ends: the rig's own cleanup (which runs first) removes the folder.
    const zip = await r.call('POST', `/designs/${SLUG}/export`, { format: 'zip' }).finally(() => chmod(target, name === 'sources' ? 0o755 : 0o644));
    const saved = await outFiles(r.out);
    if (zip.status === 200) {
      const bytes = await readFile(path.join(r.out, saved[0] ?? ''));
      assert.ok(bytes.includes(name) || zip.text.includes(name), `the ZIP was saved without ${name} and the answer does not say so: ${zip.text}`);
    } else {
      assert.equal(zip.status, 409, zip.text);
      assert.ok(zip.text.includes(`${name} can't be read`), `the refusal names what can't be read: ${zip.text}`);
      assert.deepEqual(saved, [], 'a refused ZIP leaves nothing');
    }
  });
}

for (const [name, parts, datasets] of [
  ['a new page (no sources, no parts, as the service creates it)', [], []],
  ['a page with a source and no parts yet', [], undefined],
  ['a page whose only part is hidden', [{ id: 'intro', kind: 'text', text: 'Notes', hidden: true }], undefined],
] as const) {
  test(`QA r2: ${name} is never saved as a snapshot, picture or PDF of nothing`, async (t) => {
    const r = await rig(t, { definition: definition({ parts, ...(datasets === undefined ? {} : { datasets, formulas: [] }) }) });
    const saved: string[] = [];
    for (const body of EVERY_KIND.slice(0, 3)) {
      const started = await r.call('POST', '/export-jobs', body);
      assert.ok(started.text.includes(NOTHING_LAID_OUT_SENTENCE), started.text);
      if (started.status === 200 && (await r.finished((started.json as ExportJobResponse).job.id)).state === 'done') saved.push(body.kind);
    }
    assert.deepEqual(saved, [], `saved as done with nothing on them: ${(await outFiles(r.out)).join(', ')}`);
    // The rows a source holds are real: the CSV stays.
    if (datasets === undefined) assert.equal((await r.run(EVERY_KIND[3])).state, 'done');
  });
}

test('a page emptied while its export waits is refused when the job runs, before the export folder is opened', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-data-export-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const dir = await tmp.writeDesign(SLUG, { 'artifact.json': ARTIFACT, 'data.json': definition() });
  const never = (what: string) => (): never => {
    throw new Error(`${what} must not be reached`);
  };
  const source: DataExportSource = { locate: async (slug) => ({ slug, dir }), read: readPage, input: never('the rows'), engine: never('the engine'), viewFile: () => null };
  setDataExportSource(ctx, source);
  // Safe: only what `prepare` and the start of `run` read is given; anything else throws.
  const deps = { ctx, browserPath: () => '/usr/bin/fake-chrome', openDelivery: never('the export folder') } as unknown as Parameters<typeof createDataExportKinds>[0];
  const kinds = createDataExportKinds(deps);
  const bodies: ExportJobBody[] = [
    { kind: 'data-html', slug: SLUG },
    { kind: 'data-png', slug: SLUG, options: { view: 'dashboard', width: 1280, scale: 2, filters: {} } },
    { kind: 'data-pdf', slug: SLUG, options: { view: 'dashboard', filters: {} } },
  ];
  for (const body of bodies) {
    await writeFile(path.join(dir, 'data.json'), good);
    // Safe: the three kinds above are data export kinds.
    const job = await kinds[body.kind as keyof typeof kinds].prepare(body);
    await writeFile(path.join(dir, 'data.json'), JSON.stringify(definition({ parts: [] })));
    await assert.rejects(job.run({ id: 'job', slug: SLUG, signal: new AbortController().signal, deadlineAt: Infinity, progress: () => undefined }), { message: NOTHING_LAID_OUT_SENTENCE }, body.kind);
  }
});
