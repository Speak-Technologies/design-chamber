// The data page's ways out on Phase 3's export job engine (documentation/specs/phase-4-data-technical.md AD-D19; build
// plan WP-D8): `data-png`, `data-pdf`, `data-html` (the single-file snapshot) and `data-csv`. Each is a registered
// `ExportKindHandler`, so the engine's rules hold unchanged: one export per item at a time, the queue cap, cancel and
// the job budget, a removed page stops its job, and every file is written in a staging folder inside the export folder
// and moved into place under a name that never replaces a file (`deliver.ts`). A cancelled or failed job leaves
// nothing behind.
//
// - PNG and PDF draw the page's trusted HTML (`export-view.ts`: grid CSS and inline SVG, the title and "as of" lines,
//   the design system palette) in the offline browser exactly as Phase 3's pictures do (`renderItems`); Chrome missing
//   refuses them with Phase 3's sentence. The dashboard, or one picture or page per story step.
// - The snapshot is the STATIC variant: the dashboard and the story steps as one script-free document (no script, no
//   link, no address, the charts inline SVG) under the check's CSP, with "Snapshot from <date>. Numbers don't update."
//   It needs no browser. It stays within `DATA_SNAPSHOT_BYTES_MAX`, leaving later story steps out with a sentence.
// - The CSV is one dataset's whole table, before any filter (`toCsv`'s rules: BOM, CRLF, numbers raw, dates ISO, the
//   formula guard), streamed to disk in chunks within `EXPORT_FILE_BYTES_MAX`. `{ part }` exports the dataset that part
//   reads.
// - Filters chosen in the window are not part of any export in this version (they come with Phase 5): the route refuses
//   a body that names one.
//
// Every data export says "This file contains your data." in its notes. Nothing here writes in the page's folder except
// the browser's throwaway profile under `.chamber/` on Linux, as every picture export does.

import { open, readFile, rm, stat } from 'node:fs/promises';

import type { DataExportKind, ExportJobBody } from '../../shared/api.ts';
import { CSV_BOM, csvHeader, csvRow } from '../../shared/data/csv-write.ts';
import { loadedLines } from '../../shared/data/loaded-with.ts';
import type { FilterValue } from '../../shared/data/types.ts';
import type { DrawnView } from '../../shared/data/view-html.ts';
import { dashboardIsEmpty, NOTHING_LAID_OUT_SENTENCE, type ViewPlanView } from '../../shared/data/view-plan.ts';
import { cleanFileStem } from '../../shared/export-names.ts';
import { DATA_SNAPSHOT_BYTES_MAX, EXPORT_FILE_BYTES_MAX, EXPORT_JOB_BUDGET_MS } from '../../shared/limits.ts';
import type { Viewport } from '../../shared/types.ts';
import { createLiveFileSource } from '../bundle.ts';
import type { ServiceContext } from '../context.ts';
import type { Delivery } from '../export/deliver.ts';
import { JobFailed, NOTHING_RENDERED_SENTENCE, type ExportKindHandler, type JobFailure, type JobOutcome, type JobRun, type PreparedJob } from '../export/jobs.ts';
import { createPdfWriter } from '../export/pdf-writer.ts';
import { NO_BROWSER_SENTENCE } from '../export/plan.ts';
import { PictureTooLarge, readEncodedRows } from '../export/png-stream.ts';
import { asSaveFailure, renderItems, type ItemDone, type PictureKindsDeps, type RenderItem, type RenderRun } from '../export/runners.ts';
import { ApiError } from '../http.ts';
import { writeZipFile, type ZipSource } from '../zip.ts';
import type { PageFiles } from './page.ts';
import { cutPlanIntoPages, exportLook, planView, snapshotDocument, snapshotLine, viewDocument, viewsOf, type DataExportSource, type ExportLook } from './export-view.ts';

// ---- sentences ----

/** Every data export says this in its notice (AD-D19). */
export const DATA_IN_FILE_NOTE = 'This file contains your data.';
export const NOT_SET_UP_SENTENCE = "Data pages can't be exported in this version of Design Chamber.";
export const DATASET_GONE_SENTENCE = "That dataset isn't on this page any more.";
export const PART_GONE_SENTENCE = "That part isn't on this page any more.";
export const PART_NO_ROWS_SENTENCE = 'That part has no rows behind it to export.';
export const NO_STORY_SENTENCE = 'This page has no story yet. Ask the agent to write one.';
export const CSV_TOO_LARGE_SENTENCE = 'This CSV would be over 500 MB, so it was not saved. Ask the agent to group the data first.';
export const STOPPED_SENTENCE = 'The export was stopped.';

// ---- the source the data routes set ----

const sources = new WeakMap<object, DataExportSource>();

/** Called by `registerDataRoutes`: how the export kinds read a page (the same guard and readers as the routes). */
export const setDataExportSource = (ctx: ServiceContext, source: DataExportSource): void => {
  sources.set(ctx, source);
};

export type DataExportKindsDeps = PictureKindsDeps & {
  ctx: ServiceContext;
  now?: () => Date;
  timeZone?: string;
  /** Rows written between two looks at the signal and a yield (a test seam). */
  csvRowsPerSlice?: number;
  /** The CSV's byte cap (default `EXPORT_FILE_BYTES_MAX`; a test seam). */
  csvBytesMax?: number;
};

// ---- shared ----

const prepared = (title: string, total: number, label: string, run: (job: JobRun) => Promise<JobOutcome>): PreparedJob => ({ title, total, label, run });

const sourceOf = (deps: DataExportKindsDeps): DataExportSource => {
  const source = sources.get(deps.ctx);
  if (source === undefined) throw new ApiError('invalid', NOT_SET_UP_SENTENCE);
  return source;
};

/** Said when data.json can't be read and carries no sentence of its own. */
export const UNREADABLE_SENTENCE = "data.json can't be read, so there is nothing to export.";

/**
 * The page, read under the data guard: 404 for no item, 409 for another type, one this build can't read, or a data.json
 * that can't be read (half written, too big, a link, none yet): reading that gives an empty definition. A data.json that
 * reads well can still have nothing on it (every new page): `loadDrawnPage` refuses that for the kinds that draw. The ZIP
 * is not one of these kinds: it copies the files whatever data.json says, and is refused only when a file can't be read
 * (`export-zip.ts`).
 */
const loadPage = async (source: DataExportSource, slug: string): Promise<PageFiles> => {
  const item = await source.locate(slug);
  const page = await source.read(item.slug, item.dir);
  if (page.parsed.definition === null) throw new ApiError('conflict', page.parsed.warnings[0]?.message ?? UNREADABLE_SENTENCE);
  return page;
};

/** The page for a kind that draws it (snapshot, picture, PDF): 409 while nothing shows on it. The CSV needs only a source. */
const loadDrawnPage = async (source: DataExportSource, slug: string): Promise<PageFiles> => {
  const page = await loadPage(source, slug);
  if (dashboardIsEmpty(page.definition)) throw new ApiError('conflict', NOTHING_LAID_OUT_SENTENCE);
  return page;
};

const stopIfAborted = (job: JobRun): void => {
  if (job.signal.aborted) throw new JobFailed('aborted', STOPPED_SENTENCE);
};

const yieldNow = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Run a write into the staging folder; a filesystem failure becomes "Couldn't save to <folder>". */
const saving = async <T>(delivery: Pick<Delivery, 'dir'>, write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    throw asSaveFailure(error, delivery);
  }
};

/** The file names: `<slug>`, then what was exported, cleaned for every disk. */
const fileName = (slug: string, rest: string | null, ext: string): string => `${cleanFileStem(rest === null ? slug : `${slug}-${rest}`)}.${ext}`;

/** What every export says: it holds data, and which sources were loaded with other values than usual. */
const baseNotes = (delivery: Pick<Delivery, 'note'>, loaded: readonly string[]): string[] => [DATA_IN_FILE_NOTE, ...loaded, ...(delivery.note !== null ? [delivery.note] : [])];

// ---- CSV ----

type CsvBody = Extract<ExportJobBody, { kind: 'data-csv' }>;

/** The dataset a CSV body names: its own id, or the dataset the part reads. Throws the plain sentence when gone. */
const csvDataset = (page: PageFiles, options: CsvBody['options']): string => {
  if ('dataset' in options) {
    if (!page.definition.datasets.some((one) => one.id === options.dataset)) throw new ApiError('not-found', DATASET_GONE_SENTENCE);
    return options.dataset;
  }
  const part = page.definition.parts.find((one) => one.id === options.part);
  if (part === undefined) throw new ApiError('not-found', PART_GONE_SENTENCE);
  const dataset = 'dataset' in part && typeof part.dataset === 'string' ? part.dataset : part.kind === 'number' ? (part.sparkline?.dataset ?? null) : null;
  if (dataset === null) throw new ApiError('invalid', PART_NO_ROWS_SENTENCE);
  if (!page.definition.datasets.some((one) => one.id === dataset)) throw new ApiError('not-found', DATASET_GONE_SENTENCE);
  return dataset;
};

/** Write chunks of about this many UTF-16 units. */
const CSV_CHUNK_CHARS = 512 * 1024;

const runCsv = async (deps: DataExportKindsDeps, slug: string, options: CsvBody['options'], job: JobRun): Promise<JobOutcome> => {
  const source = sourceOf(deps);
  // Read again now: the page may have changed while the job waited.
  const page = await loadPage(source, slug);
  let dataset: string;
  try {
    dataset = csvDataset(page, options);
  } catch (error) {
    throw error instanceof ApiError ? new JobFailed('gone', error.message) : error;
  }
  const input = await source.input(page);
  const loaded = await source.engine().table(input, dataset);
  if (!loaded.ok) throw new JobFailed('no-rows', loaded.message);
  const table = loaded.table;
  const columns = table.columns;
  const total = table.store.rowCount;
  const perSlice = Math.max(1, deps.csvRowsPerSlice ?? 2_000);
  const bytesMax = deps.csvBytesMax ?? EXPORT_FILE_BYTES_MAX;
  const delivery = await deps.openDelivery();
  try {
    const file = await delivery.staged('export.csv');
    const handle = await saving(delivery, () => open(file, 'wx'));
    let bytes = 0;
    try {
      let chunk = CSV_BOM + csvHeader(columns);
      const flush = async (): Promise<void> => {
        if (chunk === '') return;
        const buffer = Buffer.from(chunk, 'utf8');
        chunk = '';
        bytes += buffer.length;
        // Checked before the bytes go to disk, so the staging folder never holds more than the cap and a chunk.
        if (bytes > bytesMax) throw new JobFailed('too-large', CSV_TOO_LARGE_SENTENCE);
        await saving(delivery, () => handle.writeFile(buffer));
      };
      for (let row = 0; row < total; row += 1) {
        chunk += csvRow(columns, table.store.row(row));
        if (chunk.length >= CSV_CHUNK_CHARS) await flush();
        if ((row + 1) % perSlice === 0) {
          stopIfAborted(job);
          job.progress(row + 1, total, `Exporting ${(row + 1).toLocaleString('en-US')} of ${total.toLocaleString('en-US')} rows`);
          await yieldNow();
        }
      }
      await flush();
    } finally {
      await handle.close();
    }
    stopIfAborted(job);
    const name = fileName(page.slug, 'dataset' in options ? dataset : options.part, 'csv');
    const target = await delivery.place(file, name);
    return { path: target, bytes, failed: [], notes: baseNotes(delivery, loadedLines(page.definition, input.datasets, dataset)) };
  } finally {
    await delivery.cleanup();
  }
};

// ---- PNG and PDF: views in the offline browser ----

const VIEWPORT_HEIGHT: Readonly<Record<number, number>> = { 1280: 800, 390: 844 };
/** The PDF's page width and the grid height a page holds (about A4 portrait at 1,280 px, less the header). */
export const DATA_PDF_WIDTH = 1280;
export const DATA_PDF_GRID_MAX = 1600;

const viewportOf = (width: number): Viewport => ({ id: `w${width}`, label: width === 390 ? 'Phone' : 'Computer', width, height: VIEWPORT_HEIGHT[width] ?? 800 });

const requireBrowser = (deps: PictureKindsDeps): string => {
  const browserPath = deps.browserPath();
  if (browserPath === null) throw new JobFailed('no-browser', NO_BROWSER_SENTENCE);
  return browserPath;
};

/** What a view is called in a notice and a file name. */
const viewName = (view: ViewPlanView): string => (view.kind === 'step' ? `Story step ${view.step}` : 'The dashboard');
const viewStem = (view: ViewPlanView): string | null => (view.kind === 'step' ? `step-${view.step}` : null);

type Drawn = { view: ViewPlanView; html: string; title: string };

const drawViews = async (source: DataExportSource, page: PageFiles, views: readonly ViewPlanView[], width: number, look: ExportLook, job: JobRun, filters: Record<string, FilterValue>): Promise<{ drawn: DrawnView[]; loaded: string[] }> => {
  const input = await source.input(page);
  const out: DrawnView[] = [];
  for (const view of views) {
    stopIfAborted(job);
    out.push(await planView(source, page, input, view, width, look, filters));
  }
  return { drawn: out, loaded: loadedLines(page.definition, input.datasets) };
};

const renderDocs = async (deps: DataExportKindsDeps, input: { dir: string; docs: readonly Drawn[]; viewport: Viewport; scale: 1 | 2; mode: 'picture' | 'pdf'; scheme: 'light' | 'dark'; job: JobRun; delivery: Delivery; noun: string }): Promise<RenderRun> => {
  const browserPath = requireBrowser(deps);
  const items: RenderItem[] = input.docs.map((doc, index) => ({
    art: { file: `.dc/data-${index}.html`, screen: null, viewport: input.viewport, scale: input.mode === 'pdf' ? 1 : input.scale, scheme: input.scheme },
    html: () => doc.html,
    trusted: true,
    output: { kind: 'file', stagedName: `${input.mode === 'pdf' ? 'p' : 'a'}${index}.png`, spec: { viewport: input.viewport, length: 'full', deviceScale: input.mode === 'pdf' ? 1 : input.scale, mode: input.mode, probe: null } },
  }));
  return renderItems(deps, {
    // Only documents Design Chamber wrote are rendered: the folder is named for the browser profile, never read.
    src: { record: { path: input.dir }, design: { kind: 'page' }, source: createLiveFileSource(input.dir), live: false },
    items,
    job: input.job,
    delivery: input.delivery,
    browserPath,
    counted: items.length,
    ...(input.mode === 'picture' ? { bytesMax: EXPORT_FILE_BYTES_MAX } : {}),
    progressLabel: (done, total) => `Exporting ${Math.min(done + 1, total)} of ${total} ${total === 1 ? input.noun : `${input.noun}s`}`,
  });
};

const runNotes = (run: RenderRun, delivery: Delivery, loaded: readonly string[], notMade: number, noun: string): string[] => {
  const notes = baseNotes(delivery, loaded);
  if (run.stoppedByBudget && notMade > 0) notes.push(`Stopped at ${EXPORT_JOB_BUDGET_MS / 60_000} minutes. ${notMade} ${noun}${notMade === 1 ? " wasn't" : "s weren't"} made.`);
  return notes;
};

const failedOf = (docs: readonly Drawn[], run: RenderRun, viewport: Viewport): JobFailure[] =>
  docs.flatMap((doc, index) => (run.done.get(index)?.staged != null ? [] : [{ screen: doc.title, viewport: viewport.label, reason: run.reasons.get(index) ?? "It couldn't be rendered." }]));

type PictureBody = Extract<ExportJobBody, { kind: 'data-png' }>;
type PdfBody = Extract<ExportJobBody, { kind: 'data-pdf' }>;

const runPng = async (deps: DataExportKindsDeps, slug: string, options: PictureBody['options'], job: JobRun): Promise<JobOutcome> => {
  const source = sourceOf(deps);
  const page = await loadDrawnPage(source, slug);
  const views = viewsOf(page, options.view);
  if (views.length === 0) throw new JobFailed('no-story', NO_STORY_SENTENCE);
  const look = await exportLook(source, page, deps.timeZone);
  const { drawn, loaded } = await drawViews(source, page, views, options.width, look, job, options.filters);
  const docs: Drawn[] = drawn.map((one, index) => ({ view: views[index] ?? { kind: 'dashboard' }, html: viewDocument(one, look), title: viewName(views[index] ?? { kind: 'dashboard' }) }));
  const viewport = viewportOf(options.width);
  const delivery = await deps.openDelivery();
  try {
    const run = await renderDocs(deps, { dir: page.dir, docs, viewport, scale: options.scale, mode: 'picture', scheme: look.scheme, job, delivery, noun: 'picture' });
    stopIfAborted(job);
    const made = docs.map((doc, index) => ({ doc, done: run.done.get(index) })).filter((entry): entry is { doc: Drawn; done: ItemDone & { staged: string } } => entry.done?.staged != null);
    if (made.length === 0) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
    const failed = failedOf(docs, run, viewport);
    const notes = runNotes(run, delivery, loaded, failed.length, 'picture');
    for (const entry of made) if (entry.done.size?.cut === true) notes.push(`${entry.doc.title} is taller than this picture allows, so it stops at ${entry.done.size.cssHeight.toLocaleString('en-US')} px.`);
    let staged: string;
    let name: string;
    if (docs.length === 1 && made[0] !== undefined) {
      staged = made[0].done.staged;
      name = fileName(page.slug, viewStem(made[0].doc.view), 'png');
    } else {
      let total = 0;
      for (const entry of made) total += (await stat(entry.done.staged)).size;
      if (total > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      const zipped: ZipSource[] = made.map((entry) => ({ name: `${cleanFileStem(viewStem(entry.doc.view) ?? 'dashboard')}@${options.scale}x.png`, read: () => readFile(entry.done.staged) }));
      staged = await delivery.staged('pictures.zip');
      const file = staged;
      const { bytes: zipBytes } = await saving(delivery, () => writeZipFile(file, zipped));
      if (zipBytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      name = fileName(page.slug, 'story', 'zip');
    }
    stopIfAborted(job);
    const bytes = (await stat(staged)).size;
    const target = await delivery.place(staged, name);
    return { path: target, bytes, failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

const runPdf = async (deps: DataExportKindsDeps, slug: string, options: PdfBody['options'], job: JobRun): Promise<JobOutcome> => {
  const source = sourceOf(deps);
  const page = await loadDrawnPage(source, slug);
  const views = viewsOf(page, options.view);
  if (views.length === 0) throw new JobFailed('no-story', NO_STORY_SENTENCE);
  const look = await exportLook(source, page, deps.timeZone);
  const { drawn, loaded } = await drawViews(source, page, views, DATA_PDF_WIDTH, look, job, options.filters);
  // The dashboard cut into pages at row boundaries; a story step is one page.
  const docs: Drawn[] = [];
  drawn.forEach((one, index) => {
    const view = views[index] ?? { kind: 'dashboard' };
    const pages = view.kind === 'dashboard' ? cutPlanIntoPages(one.plan, DATA_PDF_GRID_MAX) : [one.plan];
    pages.forEach((plan, at) => docs.push({ view, html: viewDocument({ plan, results: one.results }, look), title: pages.length > 1 ? `${viewName(view)}, page ${at + 1}` : viewName(view) }));
  });
  const viewport = viewportOf(DATA_PDF_WIDTH);
  const delivery = await deps.openDelivery();
  try {
    const run = await renderDocs(deps, { dir: page.dir, docs, viewport, scale: 1, mode: 'pdf', scheme: look.scheme, job, delivery, noun: 'page' });
    stopIfAborted(job);
    if (!docs.some((_, index) => run.done.get(index)?.staged != null)) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
    const failed = failedOf(docs, run, viewport);
    const notes = runNotes(run, delivery, loaded, failed.length, 'page');
    const file = await delivery.staged('export.pdf');
    const handle = await saving(delivery, () => open(file, 'wx'));
    let bytes = 0;
    try {
      const writer = createPdfWriter(handle);
      for (const [index, doc] of docs.entries()) {
        stopIfAborted(job);
        const done = run.done.get(index);
        if (done?.staged == null || done.size === null) {
          await writer.addPlaceholderPage({ cssWidth: viewport.width, cssHeight: viewport.height, bookmark: doc.title, links: [], markers: [] }, `Couldn't draw ${doc.title}`);
          continue;
        }
        if (done.size.cut) notes.push(`${doc.title} is taller than a PDF page allows, so its page stops at ${done.size.cssHeight.toLocaleString('en-US')} px.`);
        await writer.addImagePage({ cssWidth: done.size.cssWidth, cssHeight: done.size.cssHeight, bookmark: doc.title, links: [], markers: [] }, await readEncodedRows(done.staged));
        await rm(done.staged, { force: true });
        if (writer.bytes() > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      }
      bytes = (await writer.finish(page.title)).bytes;
      if (bytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
    } catch (error) {
      throw asSaveFailure(error, delivery);
    } finally {
      await handle.close();
    }
    stopIfAborted(job);
    const target = await delivery.place(file, fileName(page.slug, options.view === 'story' ? 'story' : null, 'pdf'));
    return { path: target, bytes, failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- the snapshot ----

const runSnapshot = async (deps: DataExportKindsDeps, slug: string, filters: Record<string, FilterValue>, job: JobRun): Promise<JobOutcome> => {
  const source = sourceOf(deps);
  const page = await loadDrawnPage(source, slug);
  const look = await exportLook(source, page, deps.timeZone);
  const views: ViewPlanView[] = [{ kind: 'dashboard' }, ...viewsOf(page, 'story')];
  const drawn: DrawnView[] = [];
  const input = await source.input(page);
  for (const [index, view] of views.entries()) {
    stopIfAborted(job);
    job.progress(index, views.length, `Drawing ${index + 1} of ${views.length} ${views.length === 1 ? 'view' : 'views'}`);
    drawn.push(await planView(source, page, input, view, DATA_PDF_WIDTH, look, filters));
  }
  const line = snapshotLine((deps.now ?? (() => new Date()))(), look);
  const capMb = Math.round(DATA_SNAPSHOT_BYTES_MAX / (1024 * 1024));
  const { html, left } = snapshotDocument(drawn, look, { title: page.title, line, bytesMax: DATA_SNAPSHOT_BYTES_MAX, capMb });
  const bytes = Buffer.from(html, 'utf8');
  const delivery = await deps.openDelivery();
  try {
    const file = await delivery.staged('snapshot.html');
    await saving(delivery, async () => {
      const handle = await open(file, 'wx');
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
    });
    stopIfAborted(job);
    const target = await delivery.place(file, fileName(page.slug, 'snapshot', 'html'));
    const notes = [line, ...baseNotes(delivery, loadedLines(page.definition, input.datasets))];
    if (left > 0) notes.push(`${left} story ${left === 1 ? "step isn't" : "steps aren't"} in the file, because it would be over ${capMb} MB.`);
    return { path: target, bytes: bytes.length, failed: [], notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- the handlers ----

/** Check the body's kind, then the page (and what it names) before the job is queued; nothing is written. */
const preparePage = async (deps: DataExportKindsDeps, body: ExportJobBody, kind: DataExportKind): Promise<PageFiles> => {
  if (body.kind !== kind) throw new ApiError('bad-request', 'That is not this kind of export.');
  return (kind === 'data-csv' ? loadPage : loadDrawnPage)(sourceOf(deps), body.slug);
};

/** `data-png`, `data-pdf`, `data-html` and `data-csv` for `createExportJobs` (they replace the "Not built yet." entries). */
export const createDataExportKinds = (deps: DataExportKindsDeps): Record<DataExportKind, ExportKindHandler> => ({
  'data-png': {
    lane: 'export',
    prepare: async (body) => {
      const page = await preparePage(deps, body, 'data-png');
      if (body.kind !== 'data-png') throw new ApiError('bad-request', 'That is not this kind of export.');
      if (deps.browserPath() === null) throw new ApiError('invalid', NO_BROWSER_SENTENCE);
      const total = viewsOf(page, body.options.view).length;
      if (total === 0) throw new ApiError('invalid', NO_STORY_SENTENCE);
      const options = body.options;
      return prepared(page.title, total, `Waiting to export ${total} ${total === 1 ? 'picture' : 'pictures'}`, (job) => runPng(deps, page.slug, options, job));
    },
  },
  'data-pdf': {
    lane: 'export',
    prepare: async (body) => {
      const page = await preparePage(deps, body, 'data-pdf');
      if (body.kind !== 'data-pdf') throw new ApiError('bad-request', 'That is not this kind of export.');
      if (deps.browserPath() === null) throw new ApiError('invalid', NO_BROWSER_SENTENCE);
      const total = viewsOf(page, body.options.view).length;
      if (total === 0) throw new ApiError('invalid', NO_STORY_SENTENCE);
      const options = body.options;
      return prepared(page.title, total, 'Waiting to export the PDF', (job) => runPdf(deps, page.slug, options, job));
    },
  },
  'data-html': {
    lane: 'export',
    prepare: async (body) => {
      const page = await preparePage(deps, body, 'data-html');
      const filters = body.kind === 'data-html' ? (body.filters ?? {}) : {};
      return prepared(page.title, 1 + viewsOf(page, 'story').length, 'Waiting to make the snapshot', (job) => runSnapshot(deps, page.slug, filters, job));
    },
  },
  'data-csv': {
    lane: 'export',
    prepare: async (body) => {
      const page = await preparePage(deps, body, 'data-csv');
      if (body.kind !== 'data-csv') throw new ApiError('bad-request', 'That is not this kind of export.');
      // The dataset or part must be on the page now; the job checks again when it runs.
      csvDataset(page, body.options);
      const options = body.options;
      return prepared(page.title, 1, 'Waiting to export the CSV', (job) => runCsv(deps, page.slug, options, job));
    },
  },
});
