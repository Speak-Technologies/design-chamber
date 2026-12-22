// A print size in a PDF export (library and canvas AD-C7, WP-C4): one PDF page per printed page, each the
// paper size, captured in strips from each page edge with print styles for that artboard only; the page
// count is decided and capped before anything is captured; the PDF writer refuses a page past its cap
// before it allocates anything; the export sheet's plan counts the printed pages.

import assert from 'node:assert/strict';
import { mkdtemp, open, readdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ExportJobResponse, ExportJobView, ExportPlanResponse } from '../../../src/shared/api.ts';
import { PDF_PAGES_MAX, PRINT_EXPORT_PAGES_MAX } from '../../../src/shared/limits.ts';
import { normalizeDesign } from '../../../src/shared/design-json.ts';
import { docHeightKey, PDF_PAGES_SENTENCE, planExport } from '../../../src/service/export/plan.ts';
import type { Viewport } from '../../../src/shared/types.ts';
import type { InspectPage, PlannedArtboard, renderArtboards } from '../../../src/service/check/render.ts';
import { capturePrintPages, printExportPages, type PageSink } from '../../../src/service/export/capture.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { createPdfWriter, PdfWriterError } from '../../../src/service/export/pdf-writer.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerExportJobRoutes } from '../../../src/service/routes/export-jobs.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { solidPng } from './pptx-fixtures.ts';

const LETTER: Viewport = { id: 'letter', label: 'Letter', width: 816, height: 1056, kind: 'print', paper: 'letter', orientation: 'portrait' };

test('the pages of a print artboard: one per printed page, the first only for "visible", capped, each the paper size', () => {
  const rows: [string, Parameters<typeof printExportPages>[0], { pages: number; total: number; cut: boolean }][] = [
    ['three pages', { viewport: LETTER, length: 'full', docHeight: 3 * 1056 }, { pages: 3, total: 3, cut: false }],
    ['a sub-pixel overrun is rounding', { viewport: LETTER, length: 'full', docHeight: 3 * 1056 + 0.4 }, { pages: 3, total: 3, cut: false }],
    ['one px more is a page', { viewport: LETTER, length: 'full', docHeight: 3 * 1056 + 1 }, { pages: 4, total: 4, cut: false }],
    ['visible is the first page', { viewport: LETTER, length: 'visible', docHeight: 9 * 1056 }, { pages: 1, total: 1, cut: false }],
    ['unmeasured is one page', { viewport: LETTER, length: 'full', docHeight: null }, { pages: 1, total: 1, cut: false }],
    ['past the cap', { viewport: LETTER, length: 'full', docHeight: 100 * 1056 }, { pages: PRINT_EXPORT_PAGES_MAX, total: 100, cut: true }],
    ['a smaller cap', { viewport: LETTER, length: 'full', docHeight: 5 * 1056, pagesMax: 2 }, { pages: 2, total: 5, cut: true }],
    ['a hostile cap', { viewport: LETTER, length: 'full', docHeight: 5 * 1056, pagesMax: -3 }, { pages: 1, total: 5, cut: true }],
  ];
  for (const [name, input, expected] of rows) {
    const plan = printExportPages(input);
    assert.deepEqual({ pages: plan.pages, total: plan.total, cut: plan.cut }, expected, name);
    assert.deepEqual([plan.size.cssWidth, plan.size.cssHeight, plan.size.cut], [816, 1056, false], `${name}: one page, the paper size`);
  }
  assert.deepEqual([printExportPages({ viewport: LETTER, length: 'full', docHeight: 1056 }).size.width, printExportPages({ viewport: LETTER, length: 'full', docHeight: 1056 }).size.height], [1632, 2112], 'at 2x');
});

/** A settled page answering the doc height and handing back a solid PNG of the clip; records every capture. */
const fakePage = (docHeight: number, captures: { y: number; height: number }[]): InspectPage => ({
  evaluate: async () => docHeight,
  scrollTo: async () => undefined,
  capture: async (clip) => {
    captures.push({ y: clip.y, height: clip.height });
    const scale = clip.scale ?? 1;
    return solidPng(Math.round((clip.width ?? 100) * scale), Math.max(1, Math.round(clip.height * scale)), [10, 20, 30]);
  },
  save: async () => '',
  forceState: async () => false,
  computedStyle: async () => null,
  animationFrames: async () => null,
});

const SMALL: Viewport = { id: 'tiny', label: 'Tiny', width: 200, height: 300, kind: 'print' };

test('capturing pages: each page from its own edge, its rows to its own sink, closed before the next opens', async () => {
  const captures: { y: number; height: number }[] = [];
  const opened: number[] = [];
  const rows = new Map<number, number>();
  const order: string[] = [];
  const result = await capturePrintPages(fakePage(2.5 * 300, captures), { viewport: SMALL, length: 'full', deviceScale: 1, stripPx: 100, probe: null }, async (index, size): Promise<PageSink> => {
    opened.push(index);
    order.push(`open ${index}`);
    assert.deepEqual([size.cssWidth, size.cssHeight], [200, 300]);
    return {
      writeRows: async (got) => {
        rows.set(index, (rows.get(index) ?? 0) + got.length);
      },
      done: async () => {
        order.push(`done ${index}`);
      },
    };
  });
  assert.deepEqual([result.pages, result.total, result.cut], [3, 3, false]);
  assert.deepEqual(opened, [0, 1, 2]);
  assert.deepEqual(order, ['open 0', 'done 0', 'open 1', 'done 1', 'open 2', 'done 2']);
  for (const index of opened) assert.equal(rows.get(index), result.size.height, `page ${index + 1} is whole`);
  for (const [index] of opened.entries()) {
    const own = captures.filter((clip) => clip.y >= index * 300 && clip.y < (index + 1) * 300);
    assert.equal(own.reduce((sum, clip) => sum + clip.height, 0), 300, `page ${index + 1} is exactly one page tall`);
  }
});

test('the page count is capped before the first capture: nothing past the cap is captured or opened', async () => {
  const captures: { y: number; height: number }[] = [];
  const opened: number[] = [];
  const result = await capturePrintPages(fakePage(50 * 300, captures), { viewport: SMALL, length: 'full', deviceScale: 1, probe: null, pagesMax: 2 }, async (index) => {
    opened.push(index);
    return { writeRows: async () => undefined, done: async () => undefined };
  });
  assert.deepEqual([result.pages, result.total, result.cut], [2, 50, true]);
  assert.deepEqual(opened, [0, 1]);
  assert.ok(captures.every((clip) => clip.y + clip.height <= 600), 'nothing below page 2 is captured');
});

test(`the PDF writer refuses page ${PDF_PAGES_MAX + 1} before it allocates anything; a refused page does not count`, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-pdf-cap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const handle = await open(path.join(dir, 'x.pdf'), 'w+');
  t.after(() => handle.close());
  const writer = createPdfWriter(handle);
  const page = { cssWidth: 100, cssHeight: 100, bookmark: null, links: [], markers: [] };
  // A refused page (a bad size) leaves the count where it was.
  await assert.rejects(writer.addPlaceholderPage({ ...page, cssWidth: 0 }, 'x'), PdfWriterError);
  const added = await Promise.all(Array.from({ length: PDF_PAGES_MAX }, () => writer.addPlaceholderPage(page, 'x')));
  assert.equal(added.at(-1), PDF_PAGES_MAX - 1);
  const before = writer.bytes();
  await assert.rejects(writer.addPlaceholderPage(page, 'x'), (error: unknown) => error instanceof PdfWriterError && /at most 4000 pages/.test(error.message));
  const image = { width: 1, height: 1, data: async function* () {} };
  await assert.rejects(writer.addImagePage(page, image), PdfWriterError);
  assert.equal(writer.bytes(), before, 'nothing written for a refused page');
});

// ---- a PDF job with a print size, the browser faked (the runners.test.ts pattern) ----

const TOKEN = 'print-pdf-test-token-0123456789abcdef012';

const fakeRender =
  (heights: Record<string, number>, seen: PlannedArtboard[]): typeof renderArtboards =>
  async (deps) => {
    for (const art of deps.plan) {
      seen.push(art);
      const loaded = await deps.loadDocument(art.file);
      assert.ok(loaded.ok);
      const docHeight = heights[art.file] ?? art.viewport.height;
      const page: InspectPage = {
        evaluate: async (expression) => (expression.includes('__dcExportProbe') ? { docHeight, links: [], copy: [], anchors: [] } : docHeight),
        scrollTo: async () => undefined,
        capture: async (clip) => {
          const scale = (art.scale ?? 1) * (clip.scale ?? 1);
          return solidPng(Math.round((clip.width ?? art.viewport.width) * scale), Math.max(1, Math.round(clip.height * scale)), [40, 100, 200]);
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

const startJobs = async (t: TestContext, heights: Record<string, number>, seen: PlannedArtboard[], pdfPagesMax?: number) => {
  const tmp: TmpRoot = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  ensureExportJobs(ctx, {
    downloadsDir: () => path.join(tmp.root, '.downloads'),
    browserPath: () => '/usr/bin/fake-chrome',
    exportProbe: () => null,
    launch: async () => ({ openBrowser: () => Promise.reject(new Error('The fake render never opens a browser.')), close: async () => undefined }),
    render: fakeRender(heights, seen),
    ...(pdfPagesMax !== undefined ? { pdfPagesMax } : {}),
  });
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerExportJobRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = (pathname: string, body?: unknown, token: string = TOKEN) =>
    fetch(new URL(pathname, `http://127.0.0.1:${port}`), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    });
  const run = async (body: unknown): Promise<ExportJobView> => {
    const answer = await call('/export-jobs', body);
    assert.equal(answer.status, 200, await answer.clone().text());
    const { job } = (await answer.json()) as ExportJobResponse;
    for (let i = 0; i < 1200; i += 1) {
      const polled = (await (await call(`/export-jobs/${job.id}`)).json()) as ExportJobResponse;
      if (polled.job.state !== 'queued' && polled.job.state !== 'running') return polled.job;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The export did not finish in time.');
  };
  return { tmp, call, run };
};

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 320, height: 200 };
const seedPrint = (tmp: TmpRoot) =>
  tmp.writeDesign('flyers', {
    'design.json': {
      version: 1,
      kind: 'canvas',
      title: 'Flyers',
      created: '2026-11-01T10:00:00.000Z',
      updated: '2026-11-01T10:00:00.000Z',
      viewports: [LAPTOP, LETTER],
      screens: [
        { id: 'flyer', title: 'Flyer', file: 'screens/flyer.html', viewports: ['letter'] },
        { id: 'home', title: 'Home', file: 'screens/home.html', viewports: ['laptop'] },
      ],
      comments: [],
    },
    'screens/flyer.html': '<!doctype html><title>Flyer</title><p>Flyer</p>',
    'screens/home.html': '<!doctype html><title>Home</title><p>Home</p>',
  });

const pdfPageSizes = (pdf: string): string[] => [...pdf.matchAll(/\/Type \/Page \/Parent \d+ 0 R \/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((match) => `${match[1]}x${match[2]}`);

test('a PDF export: a print size is one page per printed page at the paper size, with print media; a screen is one page', { timeout: 120_000 }, async (t) => {
  const seen: PlannedArtboard[] = [];
  const h = await startJobs(t, { 'screens/flyer.html': 2.5 * 1056 }, seen);
  await seedPrint(h.tmp);
  const job = await h.run({ kind: 'pdf', slug: 'flyers', options: { what: { scope: 'all' }, viewports: ['letter', 'laptop'], length: 'full', includeComments: false } });
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.notes, []);
  assert.deepEqual(
    seen.map((art) => [art.screen, art.viewport.id, art.media ?? null]),
    [
      ['flyer', 'letter', 'print'],
      ['home', 'laptop', null],
    ],
    'print styles for the print artboard only',
  );
  const pdf = (await readFile(job.result?.path ?? '')).toString('latin1');
  const sizes = pdfPageSizes(pdf);
  assert.equal(sizes.length, 4, `three Letter pages and one Laptop page: ${sizes.join(', ')}`);
  assert.deepEqual(sizes.slice(0, 3), ['612x792', '612x792', '612x792'], 'US Letter in points');
  assert.equal((pdf.match(/\/Title <FEFF/g) ?? []).length >= 2, true, 'a bookmark for each artboard, not for each page');
});

test(`a print screen past ${PRINT_EXPORT_PAGES_MAX} pages: the PDF has the first ${PRINT_EXPORT_PAGES_MAX} and the result says how many were left out`, { timeout: 180_000 }, async (t) => {
  const h = await startJobs(t, { 'screens/flyer.html': 52 * 1056 }, []);
  await seedPrint(h.tmp);
  const job = await h.run({ kind: 'pdf', slug: 'flyers', options: { what: { scope: 'all' }, viewports: ['letter'], length: 'full', includeComments: false } });
  assert.equal(job.state, 'done', JSON.stringify(job));
  assert.deepEqual(job.result?.notes, ['Flyer has 52 pages. The PDF has the first 40; the last 12 are left out.']);
  assert.equal(pdfPageSizes((await readFile(job.result?.path ?? '')).toString('latin1')).length, PRINT_EXPORT_PAGES_MAX);
});

test('one page past the cap: the note names the one page left out', { timeout: 180_000 }, async (t) => {
  const h = await startJobs(t, { 'screens/flyer.html': (PRINT_EXPORT_PAGES_MAX + 1) * 1056 }, []);
  await seedPrint(h.tmp);
  const job = await h.run({ kind: 'pdf', slug: 'flyers', options: { what: { scope: 'all' }, viewports: ['letter'], length: 'full', includeComments: false } });
  assert.deepEqual(job.result?.notes, ['Flyer has 41 pages. The PDF has the first 40; the last page is left out.']);
});

test('the export plan counts the printed pages; "visible" is one page each', { timeout: 60_000 }, async (t) => {
  const h = await startJobs(t, {}, []);
  await seedPrint(h.tmp);
  const plan = async (length: 'full' | 'visible'): Promise<ExportPlanResponse> => {
    const answer = await h.call('/designs/flyers/export-plan', { kind: 'pdf', slug: 'flyers', options: { what: { scope: 'all' }, viewports: ['letter', 'laptop'], length, includeComments: false } });
    assert.equal(answer.status, 200, await answer.clone().text());
    return (await answer.json()) as ExportPlanResponse;
  };
  assert.equal((await plan('visible')).pages, 2);
  assert.ok((await plan('full')).pages > 2, 'an unmeasured print artboard is estimated at more than one page');
});

// ---- the 4,000-page cap before anything renders (QA P1) ----

/** `count` print screens on a tiny paper-less print size, so thousands of pages stay cheap to fake. */
const TINY: Viewport = { id: 'tiny', label: 'Tiny', width: 200, height: 200, kind: 'print' };
const manyPrint = (count: number) =>
  normalizeDesign(
    { kind: 'canvas', title: 'Book', viewports: [TINY], screens: Array.from({ length: count }, (_, index) => ({ id: `p${index + 1}`, title: `P${index + 1}`, viewports: ['tiny'] })) },
    { fallbackTitle: 'Book', fallbackTime: '2026-01-01T00:00:00.000Z' },
  ).design;

test(`the export plan refuses a PDF past ${PDF_PAGES_MAX.toLocaleString('en-US')} pages before anything renders; at the cap it goes`, () => {
  const plan = (count: number, pages: number) => {
    const design = manyPrint(count);
    return planExport({
      design,
      exists: () => true,
      kind: 'pdf',
      what: { scope: 'all' },
      viewports: ['tiny'],
      length: 'full',
      scale: 1,
      browser: 'ready',
      docHeights: new Map(design.screens.map((screen) => [docHeightKey(screen.id, 'tiny'), pages * 200])),
    }).response;
  };
  const over = plan(101, PRINT_EXPORT_PAGES_MAX);
  assert.equal(over.pages, 101 * PRINT_EXPORT_PAGES_MAX);
  assert.deepEqual(over.refusal, { reason: 'too-many', message: PDF_PAGES_SENTENCE });
  assert.equal(plan(100, PRINT_EXPORT_PAGES_MAX).refusal, null, 'exactly 4,000 pages');
});

const seedBook = (tmp: TmpRoot, count: number) => {
  const files: Record<string, string | object> = {
    'design.json': {
      version: 1,
      kind: 'canvas',
      title: 'Book',
      created: '2026-11-01T10:00:00.000Z',
      updated: '2026-11-01T10:00:00.000Z',
      viewports: [TINY],
      screens: Array.from({ length: count }, (_, index) => ({ id: `p${index + 1}`, title: `P${index + 1}`, file: `screens/p${index + 1}.html` })),
      comments: [],
    },
  };
  for (let index = 1; index <= count; index += 1) files[`screens/p${index}.html`] = `<!doctype html><title>P${index}</title><p>P${index}</p>`;
  return tmp.writeDesign('book', files);
};

test('a job that finds more pages than the plan guessed stops at the cap, before rendering the rest, with the plain sentence', async (t) => {
  // The job's cap is 30 here (the seam) so the test stays quick; the service's is PDF_PAGES_MAX.
  // No check has measured the screens, so the plan guesses a few pages each and lets the job start.
  const seen: PlannedArtboard[] = [];
  const heights = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`screens/p${index + 1}.html`, 10 * 200]));
  const h = await startJobs(t, heights, seen, 30);
  await seedBook(h.tmp, 6);
  const job = await h.run({ kind: 'pdf', slug: 'book', options: { what: { scope: 'all' }, viewports: ['tiny'], length: 'full', includeComments: false } });
  assert.equal(job.state, 'failed', JSON.stringify(job).slice(0, 400));
  assert.equal(job.error, PDF_PAGES_SENTENCE);
  assert.equal(seen.length, 4, 'ten pages each: it stops on the fourth, which passes 30, and renders none after it');
  assert.deepEqual(await readdir(path.join(h.tmp.root, '.downloads')).catch(() => []), [], 'no PDF is written');
});

test('a job at exactly the cap writes its PDF', async (t) => {
  const seen: PlannedArtboard[] = [];
  const heights = Object.fromEntries(Array.from({ length: 3 }, (_, index) => [`screens/p${index + 1}.html`, 10 * 200]));
  const h = await startJobs(t, heights, seen, 30);
  await seedBook(h.tmp, 3);
  const job = await h.run({ kind: 'pdf', slug: 'book', options: { what: { scope: 'all' }, viewports: ['tiny'], length: 'full', includeComments: false } });
  assert.equal(job.state, 'done', JSON.stringify(job).slice(0, 400));
});
