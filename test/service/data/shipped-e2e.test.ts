// Data pages as this build ships them, end to end: the built service (dist/service/main.js, the production registry
// with the real data adapter, no test registry) on a scratch designs folder, then the built `dc` on the same folder.
// Create, list, read, a file added through a staged upload, the agent's parts, query, trace and rows, a file removed
// and put back, the ways out that are not built yet refusing with a sentence and writing nothing, `dc read` and
// `dc check` on the page, and the page moved to the trash. Run `npm run build` first (`npm run check` does).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type {
  CreateArtifactResponse,
  DataPageResponse,
  DataResultsResponse,
  DataRowsResponse,
  DataTraceResponse,
  DeleteDesignResponse,
  DesignListResponse,
  KnownArtifactSummary,
  RemoveDataSourceResponse,
} from '../../../src/shared/api.ts';
import { ARTIFACT_TYPES } from '../../../src/shared/artifact-types.ts';
import { partLink } from '../../../src/ui/model/data-view-model.ts';
import { BUILT_MAIN, useServiceProcess, type RunningService } from '../../helpers/service-process.ts';

const CLI = path.resolve(import.meta.dirname, '..', '..', '..', 'dist', 'cli', 'dc.mjs');
const SALES = 'region,month,revenue\nEU,2024-01-01,100\nEU,2024-02-01,150\nUS,2024-01-01,200\nUS,2024-02-01,250\n';

const start = async (t: TestContext): Promise<{ root: string; settings: string; downloads: string; service: RunningService }> => {
  for (const built of [BUILT_MAIN, CLI]) assert.ok(existsSync(built), `${built} is missing. Run \`npm run build\` first.`);
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-data-e2e-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(root);
  const downloads = path.join(dir, 'downloads');
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root, downloadsDir: downloads }));
  return { root, settings, downloads, service: await useServiceProcess(t, { DC_SETTINGS_PATH: settings }, BUILT_MAIN) };
};

const json = async <T>(answer: Response, status = 200): Promise<T> => {
  const body = (await answer.json()) as T;
  assert.equal(answer.status, status, JSON.stringify(body));
  return body;
};

const dc = (root: string, settings: string, args: string[]): { code: number | null; out: string; err: string } => {
  const ran = spawnSync(process.execPath, [CLI, '--root', root, ...args], { encoding: 'utf8', timeout: 60_000, cwd: root, env: { ...process.env, DC_SETTINGS_PATH: settings } });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
};

test('this build ships data pages: create, list, add a file, the agent\'s parts, query, trace, rows, remove and undo, exports refused, dc read and dc check, trash', { timeout: 120_000 }, async (t) => {
  assert.equal(ARTIFACT_TYPES.find((spec) => spec.id === 'data')?.shipped, true);
  const { root, settings, downloads, service } = await start(t);
  const call = (pathname: string, method = 'GET', body?: unknown) => service.request(pathname, { method, ...(body === undefined ? {} : { body }) });

  // Create: the generic route makes the folder, artifact.json and an empty data.json.
  const made = await json<CreateArtifactResponse>(await call('/artifacts', 'POST', { type: 'data', title: 'Q4 sales', brief: 'Revenue by region', projectDirectory: null }));
  const { slug } = made;
  assert.equal(slug, 'q4-sales');
  assert.equal(made.summary.type, 'data');
  const folder = path.join(root, slug);
  const artifact = JSON.parse(await readFile(path.join(folder, 'artifact.json'), 'utf8')) as { type: string; title: string };
  assert.deepEqual([artifact.type, artifact.title], ['data', 'Q4 sales']);
  assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'data.json'), 'utf8')), { schema: 'design-chamber/data@1', datasets: [], parts: [] });

  // List: under `artifacts`, as its own type, never as a design.
  const list = await json<DesignListResponse>(await call('/designs'));
  assert.deepEqual(list.designs, []);
  assert.deepEqual((list.artifacts ?? []).map((card) => [card.slug, card.type]), [[slug, 'data']]);

  // Read: no sources and no parts yet.
  const empty = await json<DataPageResponse>(await call(`/data/${slug}`));
  assert.equal(empty.title, 'Q4 sales');
  assert.deepEqual(empty.datasets, []);

  // Add a file as the New data page sheet does: a staged upload, then the source on the page's current sha.
  const base64 = Buffer.from(SALES).toString('base64');
  const { uploadId } = await json<{ uploadId: string }>(await call('/uploads', 'POST', { total: base64.length, encoding: 'base64', purpose: 'data-file' }));
  await json(await call(`/uploads/${uploadId}/0`, 'PUT', { data: base64 }));
  const added = await json<DataPageResponse>(
    await call(`/data/${slug}/sources`, 'POST', { uploadId, name: 'sales.csv', read: {}, columns: [{ name: 'revenue', type: 'number' }], baseSha: empty.definitionSha }),
  );
  const dataset = added.datasets[0];
  assert.ok(dataset !== undefined, JSON.stringify(added.datasets));
  assert.equal(dataset.rows, 4);
  assert.deepEqual(await readdir(path.join(folder, 'sources')), ['sales.csv']);

  // The agent lays the page out: data.json gains a formula and three parts over the dataset the sheet added.
  const definition = JSON.parse(await readFile(path.join(folder, 'data.json'), 'utf8')) as { datasets: unknown[] };
  await writeFile(
    path.join(folder, 'data.json'),
    `${JSON.stringify(
      {
        ...definition,
        formulas: [{ id: 'total', label: 'Total revenue', explain: 'All revenue added up', expr: `sum(${dataset.id}.revenue)` }],
        parts: [
          { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'total' } },
          { id: 'by-region', kind: 'bar', title: 'By region', dataset: dataset.id, x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue by region' },
          { id: 'rows', kind: 'table', title: 'Rows', dataset: dataset.id, columns: [{ column: 'region' }, { column: 'revenue' }] },
        ],
      },
      null,
      2,
    )}\n`,
  );

  // Query, trace and rows: the numbers the window draws and where they come from.
  const results = (await json<DataResultsResponse>(await call(`/data/${slug}/query`, 'POST', { filters: {}, view: 'dashboard' }))).results;
  const revenue = results.find((one) => one.part === 'revenue');
  assert.equal(revenue?.state, 'ok', JSON.stringify(results));
  assert.equal(revenue?.data?.kind, 'number');
  assert.equal(results.find((one) => one.part === 'by-region')?.state, 'ok');
  const traced = await json<DataTraceResponse>(await call(`/data/${slug}/trace`, 'POST', { ref: { part: 'revenue', slot: 'value', key: {} }, filters: {} }));
  assert.equal(traced.raw, 700);
  assert.equal(traced.source.kind, 'file');
  assert.equal(traced.source.text, 'sales.csv');
  const rows = await json<DataRowsResponse>(await call(`/data/${slug}/rows`, 'POST', { dataset: dataset.id, filters: {}, offset: 0, limit: 2 }));
  assert.equal(rows.total, 4);
  assert.equal(rows.rows.length, 2);

  // Remove the file, then Undo: it comes back from the trash under the same name.
  const page = await json<DataPageResponse>(await call(`/data/${slug}`));
  const removed = await json<RemoveDataSourceResponse>(await call(`/data/${slug}/sources/${dataset.id}/remove`, 'POST', { baseSha: page.definitionSha }));
  assert.deepEqual(await readdir(path.join(folder, 'sources')), []);
  const undone = await json<DataPageResponse>(await call(`/data/${slug}/sources/undo`, 'POST', { undoId: removed.undoId }));
  assert.ok(undone.datasets.some((one) => one.id === dataset.id));
  assert.deepEqual(await readdir(path.join(folder, 'sources')), ['sales.csv']);

  // Ways out (WP-D8): a body that is not one of the data kinds' shapes is refused with a sentence and writes nothing;
  // the ZIP of the page is its tracked files, never the service's .chamber folder.
  for (const kind of ['data-csv', 'data-png', 'data-pdf', 'data-html']) {
    const refused = await call('/export-jobs', 'POST', { kind, slug, options: {} });
    assert.ok(refused.status >= 400, `${kind}: ${refused.status}`);
    assert.equal(typeof ((await refused.json()) as { message?: unknown }).message, 'string', kind);
  }
  assert.equal(existsSync(downloads) ? (await readdir(downloads)).length : 0, 0);
  const zip = await call(`/designs/${slug}/export`, 'POST', { format: 'zip' });
  assert.equal(zip.status, 200, `zip: ${zip.status}`);
  const zipped = (await zip.json()) as { path: string; format: string };
  assert.equal(zipped.format, 'zip');
  assert.deepEqual(await readdir(downloads), [`${slug}.zip`]);
  assert.doesNotMatch((await readFile(zipped.path)).toString('latin1'), /\.chamber\//, 'no service state in the ZIP');

  // dc read and dc check, on the same folder, through the built command and its own (production) registry.
  const described = dc(root, settings, ['read', slug]);
  assert.equal(described.code, 0, described.err);
  assert.match(described.out, /^Q4 sales \(q4-sales\)$/m);
  assert.match(described.out, /^Type: Data$/m);
  const asJson = dc(root, settings, ['read', '--json', slug]);
  assert.equal(asJson.code, 0, asJson.err);
  assert.match(asJson.out, /"data"/);
  const checked = dc(root, settings, ['check', slug, '--static']);
  assert.equal(checked.code, 0, `${checked.out}\n${checked.err}`);
  assert.match(checked.out, /Q4 sales/);
  assert.match(checked.out, /0 errors/);

  // Copy part link copies `dc-part:<slug>#<part>`. Without the prefix it is what a design embeds
  // (rules/reference/data-show.md), and the built service draws that part into the design.
  const ref = (partLink({ ref: `${slug}#revenue` }) ?? '').replace(/^dc-part:/, '');
  await mkdir(path.join(root, 'shop'));
  await writeFile(path.join(root, 'shop', 'design.json'), JSON.stringify({ version: 1, kind: 'page', title: 'Shop', created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z' }));
  await writeFile(path.join(root, 'shop', 'index.html'), `<!doctype html><html><body><img data-dc-part="${ref}" alt="Revenue"></body></html>`);
  const exported = await json<{ path: string }>(await call('/designs/shop/export', 'POST', { format: 'html' }));
  const html = await readFile(exported.path, 'utf8');
  assert.match(html, /<picture data-dc-part="q4-sales#revenue">/);
  const drawn = [...html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map((found) => Buffer.from(found[1] ?? '', 'base64').toString('utf8'));
  assert.ok(drawn.some((svg) => svg.includes('Revenue') && svg.includes('700')), 'the picture is the part, with its number');
  await json(await call('/designs/shop', 'DELETE'));

  // Delete: the folder moves to the trash; the list is empty.
  const trashed = await json<DeleteDesignResponse>(await call(`/designs/${slug}`, 'DELETE'));
  assert.ok(trashed.trashedTo.includes('.trash'), trashed.trashedTo);
  assert.equal(existsSync(folder), false);
  const after = await json<DesignListResponse>(await call('/designs'));
  assert.deepEqual((after.artifacts ?? []).filter((card): card is KnownArtifactSummary => card.type !== 'unknown').map((card) => card.slug), []);
});
