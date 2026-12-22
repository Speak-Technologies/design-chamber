// WP-D8 (documentation/specs/phase-4-data-technical.md AD-D19, AD-D16): the parts of the data exports that are not
// the route: the design system copy reader (bounded, UTF-8 only, never a link) and the `systemTokensCss` field of
// `GET /data/:slug`, the dashboard cut into PDF pages at row boundaries, the snapshot's cap (later story steps left
// out with a sentence), and the CSV job stopped by cancel or by its byte cap leaving nothing behind.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DataPageResponse, ExportJobBody } from '../../../src/shared/api.ts';
import { DATA_CHECK_STAND_IN_TOKENS } from '../../../src/shared/data/chrome-tokens.ts';
import { planDataView, type ViewPlan } from '../../../src/shared/data/view-plan.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { assertTrustedDataDocument } from '../../../src/service/data/check-adapter.ts';
import { CSV_TOO_LARGE_SENTENCE, createDataExportKinds, STOPPED_SENTENCE } from '../../../src/service/data/export-kinds.ts';
import { dataZipIncludes } from '../../../src/service/data/export-zip.ts';
import { cutPlanIntoPages, snapshotDocument, type ExportLook } from '../../../src/service/data/export-view.ts';
import { readSystemTokensCss, SYSTEM_TOKENS_CSS_MAX, systemCssText } from '../../../src/service/data/system-copy.ts';
import { openDelivery } from '../../../src/service/export/deliver.ts';
import { JobFailed, type JobRun } from '../../../src/service/export/jobs.ts';
import { createRouter } from '../../../src/service/http.ts';
import { registerDataRoutes } from '../../../src/service/routes/data.ts';
import { ensureVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { retryHeld } from '../../helpers/retry-held.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { serveData, SLUG as FIXTURE_SLUG } from './data-fixtures.ts';
import { fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';

const SLUG = 'sales';

// ---- the design system copy ----

test('the system copy reader answers UTF-8 text only, bounded, and never through a link', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-data-system-');
  const dir = await tmp.writeDesign('page', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'data', title: 'Page' } });
  assert.equal(await readSystemTokensCss(dir), null, 'no copy: null');
  await tmp.write('page/system/tokens.css', '﻿:root { --chart-1: #ff00aa; }\n');
  assert.equal(await readSystemTokensCss(dir), ':root { --chart-1: #ff00aa; }\n', 'the BOM is dropped');
  await tmp.write('page/system/tokens.css', `:root{}${' '.repeat(SYSTEM_TOKENS_CSS_MAX)}`);
  assert.equal(await readSystemTokensCss(dir), null, 'over 256 KB: null');
  await tmp.write('page/system/tokens.css', Buffer.from([0x3a, 0xff, 0xfe, 0x7b]));
  assert.equal(await readSystemTokensCss(dir), null, 'not UTF-8: null');
  assert.equal(systemCssText(Buffer.from(':root{}\u0000', 'utf8')), null, 'a NUL: null');
  assert.equal(systemCssText(Buffer.from('  \n', 'utf8')), null, 'blank: null');
  // A link to a file outside the page is never followed.
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-data-system-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'tokens.css'), ':root { --chart-1: #010203; }');
  await rm(path.join(dir, 'system', 'tokens.css'));
  await symlink(path.join(outside, 'tokens.css'), path.join(dir, 'system', 'tokens.css'));
  assert.equal(await readSystemTokensCss(dir), null, 'a link: null');
  await retryHeld(() => rm(path.join(dir, 'system'), { recursive: true }));
  await symlink(outside, path.join(dir, 'system'));
  assert.equal(await readSystemTokensCss(dir), null, 'a linked folder: null');
});

// ---- the rig for the page route and the CSV job ----

const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };
const DEFINITION = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: [{ name: 'region', type: 'text' }, { name: 'revenue', type: 'number' }], source: { kind: 'file', path: 'sources/orders.csv' } }],
  parts: [{ id: 'rows', kind: 'table', title: 'Rows', dataset: 'orders', columns: [{ column: 'region' }, { column: 'revenue' }] }],
};

const setUp = async (t: TestContext, files: Record<string, string>) => {
  const tmp = await useTmpRoot(t, 'dc-data-export-parts-');
  const settingsDir = await mkdtemp(path.join(os.tmpdir(), 'dc-data-export-parts-settings-'));
  t.after(() => rm(settingsDir, { recursive: true, force: true }));
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const types = shippedTypes();
  configureArtifactRegistry(ctx, createArtifactRegistry(types, [createDataAdapter({ types }), fakeAdapter(types, 'whiteboard')]));
  const dir = await tmp.writeDesign(SLUG, { 'artifact.json': ARTIFACT, 'data.json': DEFINITION });
  for (const [rel, content] of Object.entries(files)) await tmp.write(`${SLUG}/${rel}`, content);
  const router = createRouter({ token: 'data-export-parts-token-0123456789abcd', log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerDataRoutes(router, ctx, { keyFile: path.join(settingsDir, 'data-key') });
  const out = path.join(tmp.root, '.downloads');
  return { tmp, ctx, dir, out };
};

test('GET /data/:slug carries the system copy text for the palette, and nothing when there is none or it is a link', async (t) => {
  const plain = await serveData(t);
  const none = await plain.call('GET', `/data/${FIXTURE_SLUG}`);
  assert.equal(none.status, 200, none.text);
  assert.equal('systemTokensCss' in (none.json as DataPageResponse), false);

  const css = ':root { --chart-1: #ff00aa; --success: #00aa55; }\n';
  const linked = await serveData(t, { files: { 'system/tokens.css': css } });
  const answer = await linked.call('GET', `/data/${FIXTURE_SLUG}`);
  assert.equal(answer.status, 200, answer.text);
  assert.equal((answer.json as DataPageResponse).systemTokensCss, css);
  assert.doesNotMatch(answer.text, /system[\\/]tokens\.css/, 'never a path');

  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-data-system-route-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'tokens.css'), css);
  await rm(path.join(linked.dir, 'system', 'tokens.css'));
  await symlink(path.join(outside, 'tokens.css'), path.join(linked.dir, 'system', 'tokens.css'));
  const viaLink = await linked.call('GET', `/data/${FIXTURE_SLUG}`);
  assert.equal(viaLink.status, 200, viaLink.text);
  assert.equal('systemTokensCss' in (viaLink.json as DataPageResponse), false);
});

const jobRun = (controller: AbortController, onProgress: (done: number) => void = () => undefined): JobRun => ({
  id: 'job-1',
  slug: SLUG,
  signal: controller.signal,
  deadlineAt: Date.now() + 60_000,
  progress: (done) => onProgress(done),
});

const csvHandler = (ctx: ReturnType<typeof createFakeContext>, out: string, extra: { csvRowsPerSlice?: number; csvBytesMax?: number }) =>
  createDataExportKinds({
    ctx,
    store: ctx.store,
    versions: ensureVersionsService(ctx),
    log: ctx.log,
    browserPath: () => null,
    exportProbe: () => null,
    openDelivery: () => openDelivery({ settings: ctx.settings, reserved: new Set(), issue: () => undefined, downloadsDir: () => out }),
    ...extra,
  })['data-csv'];

const MANY_ROWS = `region,revenue\n${Array.from({ length: 50 }, (_, n) => `R${n},${n}`).join('\n')}\n`;
const CSV_BODY: ExportJobBody = { kind: 'data-csv', slug: SLUG, options: { dataset: 'orders' } };

test('a CSV job cancelled part way leaves nothing in the export folder', async (t) => {
  const { ctx, out } = await setUp(t, { 'sources/orders.csv': MANY_ROWS });
  const handler = csvHandler(ctx, out, { csvRowsPerSlice: 5 });
  const job = await handler.prepare(CSV_BODY);
  const controller = new AbortController();
  await assert.rejects(
    job.run(jobRun(controller, (done) => (done >= 10 ? controller.abort() : undefined))),
    (error: unknown) => error instanceof JobFailed && error.message === STOPPED_SENTENCE,
  );
  assert.deepEqual(await readdir(out).catch(() => []), []);
});

test('a CSV over its byte cap is not saved and says so; nothing is left behind', async (t) => {
  const { ctx, out } = await setUp(t, { 'sources/orders.csv': MANY_ROWS });
  const handler = csvHandler(ctx, out, { csvBytesMax: 64 });
  const job = await handler.prepare(CSV_BODY);
  await assert.rejects(job.run(jobRun(new AbortController())), (error: unknown) => error instanceof JobFailed && error.message === CSV_TOO_LARGE_SENTENCE);
  assert.deepEqual(await readdir(out).catch(() => []), []);
  // Under the cap it is saved, every row in it.
  const whole = await csvHandler(ctx, out, {}).prepare(CSV_BODY);
  const outcome = await whole.run(jobRun(new AbortController()));
  assert.equal(path.basename(outcome.path ?? ''), 'sales-orders.csv');
  assert.deepEqual(await readdir(out), ['sales-orders.csv']);
});

// ---- the PDF's pages ----

const tallDefinition = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: [], source: { kind: 'file', path: 'sources/orders.csv' } }],
  parts: Array.from({ length: 12 }, (_, n) => ({ id: `chart-${n}`, kind: 'bar', title: `Chart ${n}`, dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'count()' } }], summary: 'Bars' })),
};

const tallPlan = (): ViewPlan => planDataView({ slug: SLUG, title: 'Sales', definition: tallDefinition, results: null, width: 1280, locale: 'en-GB', timeZone: 'UTC' });

test('the dashboard is cut into pages at row boundaries, each with the header, every part once', () => {
  const plan = tallPlan();
  assert.ok(plan.rows.length >= 3, 'the fixture has several rows');
  const pages = cutPlanIntoPages(plan, 800);
  assert.ok(pages.length > 1);
  const seen: string[] = [];
  for (const page of pages) {
    assert.equal(page.header.title, 'Sales');
    assert.ok(page.height <= 800 + plan.padding || page.rows.length === 1, 'a page holds its rows within the cap unless one row is taller');
    assert.equal(page.rows[0]?.y, plan.padding, 'each page starts its first row at the top padding');
    for (const part of page.parts) {
      assert.ok(part.box.y >= 0 && part.box.y + part.box.height <= page.height, `${part.id} lies on its page`);
      seen.push(part.id);
    }
  }
  assert.deepEqual(seen.sort(), plan.parts.map((part) => part.id).sort());
  // A plan that fits is one page, unchanged.
  assert.equal(cutPlanIntoPages(plan, 1_000_000)[0], plan);
});

// ---- the snapshot's cap ----

const look: ExportLook = { scheme: 'light', tokens: DATA_CHECK_STAND_IN_TOKENS.light, system: null, locale: 'en-GB', timeZone: 'UTC' };

test('the snapshot keeps the first view always and leaves later steps out over its cap, with a sentence', () => {
  const view = { plan: tallPlan(), results: null };
  const whole = snapshotDocument([view, view, view], look, { title: 'Sales', line: 'Snapshot from 1 Dec 2026. Numbers don’t update.', bytesMax: 10_000_000, capMb: 30 });
  assert.equal(whole.left, 0);
  const one = Buffer.byteLength(whole.html, 'utf8') / 3;
  const capped = snapshotDocument([view, view, view], look, { title: 'Sales', line: 'Snapshot.', bytesMax: Math.ceil(one * 1.5), capMb: 30 });
  assert.equal(capped.left, 2);
  assert.match(capped.html, /2 story steps aren(?:'|&#39;)t in this file, because it would be over 30 MB\./);
  assertTrustedDataDocument(capped.html);
  const tiny = snapshotDocument([view, view], look, { title: 'Sales', line: 'Snapshot.', bytesMax: 10, capMb: 30 });
  assert.equal(tiny.left, 1, 'the first view is kept even over the cap');
});

// ---- the ZIP's files ----

test("the data ZIP takes the page's tracked files and never the service's state, the drop box or the agent's reference", () => {
  for (const rel of ['artifact.json', 'data.json', 'sources/orders.csv', 'saved/notes.json', 'assets/logo.svg', 'system/tokens.css']) assert.equal(dataZipIncludes(rel, false), true, rel);
  for (const rel of ['.chamber/data/live.json', '.chamber/data/rows/orders.json', '.chamber/data/held/orders.json', 'incoming/drop.csv', '.versions/index.json', 'references/brief.md', 'handoff/x.md', 'system/OVERVIEW.md', 'system/COPY.json', 'sources/.DS_Store', 'sources/._orders.csv']) {
    assert.equal(dataZipIncludes(rel, false), false, rel);
  }
  // On a disk that folds case, a differently cased service folder is still the service's.
  assert.equal(dataZipIncludes('.Chamber/data/live.json', true), false);
  assert.equal(dataZipIncludes('Incoming/drop.csv', true), false);
});
