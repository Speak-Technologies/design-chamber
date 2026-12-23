// The picture kinds of the export job engine (documentation/specs/phase-3-technical.md AD-2 to AD-5,
// B14-1, B14-2, B14-3, §10): PNG (one picture, or a ZIP of several), the whole-wall picture and the
// PDF. Each plans with `plan.ts`, renders on the check's offline browser (`renderArtboards` with an
// `inspect` hook, so the network stays cut exactly as for a check), streams each picture into a
// staging file (`capture.ts`, `png-stream.ts`), then builds the one output file in staging and moves
// it into the export folder (`deliver.ts`). The design's files are read through the bundler (the live
// folder, or a saved version's objects for B14-3); nothing is written in the design except the
// browser's throwaway profile under `.chamber/` on Linux, as the check does.

import { lstat, mkdir, mkdtemp, open, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ExportJobBody, ExportLength, ExportPlanBody, ExportPlanResponse, ExportWhat, PptxOptions, WallShowAt } from '../../shared/api.ts';
import { cleanDetail, normalizeExternalUrl, parseCheckReportText } from '../../shared/checks.ts';
import { ENTRY_FILE, parseDesignJsonText, screenFileOf } from '../../shared/design-json.ts';
import { exportFileName, pictureEntryName } from '../../shared/export-names.ts';
import {
  CHECK_FILE_MAX_BYTES,
  EXPORT_ARTBOARD_TIMEOUT_MS,
  EXPORT_FILE_BYTES_MAX,
  EXPORT_JOB_BUDGET_MS,
  EXPORT_PICTURE_SIDE_MAX,
  PDF_LINKS_PER_PAGE_MAX,
  PDF_PAGES_MAX,
  PPTX_SLIDES_MAX,
  THUMB_WIDTH,
  VIEWPORT_ID_PATTERN,
  VIEWPORTS_MAX,
  WALL_EXPORT_PIXELS_MAX,
  WALL_EXPORT_SIDE_MAX,
} from '../../shared/limits.ts';
import { LINK_CARD_MISSING, LINK_CARD_UNSUPPORTED } from '../../shared/link-card.ts';
import { presentSequence, type PresentStep } from '../../shared/present-sequence.ts';
import type { Comment, DesignJson, Viewport } from '../../shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans, type ViewChoices } from '../../shared/wall-rows.ts';
import { BundleMissingEntry, BundleTooLarge, bundleDocument, createLiveFileSource, type FileSource } from '../bundle.ts';
import { checkBrowserArgs, launchOpenOptions, openCdp, type CdpSession, type OpenBrowserOptions } from '../check/cdp.ts';
import { PngStitchError } from '../check/png-stitch.ts';
import { DOCUMENT_ORIGIN, renderArtboards, type InspectPage, type InspectResult, type LoadedDocument, type PlannedArtboard } from '../check/render.ts';
import type { DesignRecord, DesignStore, Logger } from '../context.ts';
import { ApiError } from '../http.ts';
import { resolveInside, resolvePlainTarget } from '../paths.ts';
import { NotADesignError } from '../artifacts/registry.ts';
import { pngSize, removeStaleWorkDirs, THUMB_FILE, thumbWorkParent } from '../thumbnails.ts';
import type { VersionsService } from '../versions.ts';
import { writeZipFile, type ZipSource } from '../zip.ts';
import { captureArtboard, capturePrintPages, type CaptureSpec, type PictureSize } from './capture.ts';
import { commentsForArtboard, commentsPageHtml } from './comments-page.ts';
import type { ArrangedWallInput, PdfLink, PdfMarker, WallBoardFill, WallLinkFill } from './contracts.ts';
import { DeliveryError, saveFailedSentence, type Delivery } from './deliver.ts';
import { JobFailed, NOTHING_RENDERED_SENTENCE, type ExportKindHandler, type JobFailure, type JobOutcome, type JobRun, type PreparedJob } from './jobs.ts';
import { createPdfWriter } from './pdf-writer.ts';
import { docHeightKey, NO_BROWSER_SENTENCE, NO_SCREENS_SENTENCE, NOTHING_WRITTEN_SENTENCE, PDF_PAGES_SENTENCE, pictureBytes, planExport, pngBytesPerPixel, TOO_LARGE_SENTENCE, type ExportArtboard, type ExportPlan } from './plan.ts';
import { createPngWriter, PictureTooLarge, PngStreamError, readEncodedRows, type PngWriter } from './png-stream.ts';
import { clampRect, sanitizeExportProbe } from './probe-sanitize.ts';
import { buildPptxEntries, slideSize, type PptxDeck, type PptxSlide } from './pptx-writer.ts';
import { composeWallHtml, planWallExport, wallPictureSrc, wallScaleNote } from './wall-compose.ts';
import { arrangedWallOf, placeWall, readLayoutFrom } from '../wall-geometry.ts';
import { drawingFonts } from '../drawings/raster.ts';
import { readDrawingsFrom } from '../drawings/read.ts';
import { resolveWalls, type WallsResolution } from '../../shared/walls.ts';

const WORK_PREFIX = 'dc-export-';
const BROWSER_START_MS = 20_000;
/** At most this many internet addresses are named in the "Files from the internet" note. */
const BLOCKED_NAMED_MAX = 3;
export const WALL_FAILED_SENTENCE = "The wall picture couldn't be made. Run Check to see why.";
export const WALL_TOO_LARGE_SENTENCE = 'This wall is too large for one picture. Export every screen instead.';
export const UNDRIVABLE_SENTENCE = "This browser can't be driven. Choose another one in Settings, Browser for thumbnails.";

/** A browser for one job: the offline check browser on a throwaway profile, removed by `close`. */
export type BrowserLaunch = { openBrowser: (launch?: OpenBrowserOptions) => Promise<CdpSession>; close: () => Promise<void> };

export type PictureKindsDeps = {
  store: DesignStore;
  versions: Pick<VersionsService, 'readTree'>;
  log: Logger;
  /** The browser to render with, or null (Settings, Browser for thumbnails). */
  browserPath: () => string | null;
  /** The embedded export probe (`__DC_EXPORT_PROBE__`); null renders without links or anchors. */
  exportProbe: () => string | null;
  /** The title of an item that is no design (a data page, a whiteboard), for a link card; null when it has none. */
  itemTitle?: (slug: string) => Promise<string | null>;
  openDelivery: () => Promise<Delivery>;
  /** Start the browser for a job; default: `checkBrowserArgs` on a throwaway profile. Test seam. */
  launch?: (browserPath: string, designDir: string) => Promise<BrowserLaunch>;
  render?: typeof renderArtboards;
  artboardTimeoutMs?: number;
  /** The pages one PDF holds while the job renders; default `PDF_PAGES_MAX`. Test seam (the plan always uses the limit). */
  pdfPagesMax?: number;
  clock?: () => number;
  platform?: NodeJS.Platform;
  isRoot?: () => boolean;
  tmpdir?: () => string;
};

// ---- the design's files: the live folder or a saved version ----

/**
 * What `renderItems` reads of the thing it renders: the folder the browser profile may live in, the kind, the files
 * (for documents not given as `html`) and whether they are live. A design passes its `DesignSource`; a data page its
 * folder and only documents Design Chamber wrote (WP-D8).
 */
export type RenderSource = { record: Pick<DesignRecord, 'path'>; design: Pick<DesignJson, 'kind'>; source: FileSource; live: boolean } & Partial<Pick<DesignSource, 'exists' | 'versionNumber'>>;

export type DesignSource = {
  record: DesignRecord;
  design: DesignJson;
  source: FileSource;
  exists: (rel: string) => boolean;
  /** The saved version's number (B14-3), named in file names; null for the current design. */
  versionNumber: number | null;
  live: boolean;
};

export const loadSource = async (deps: PictureKindsDeps, slug: string, version: string | undefined): Promise<DesignSource> => {
  const record = await deps.store.get(slug);
  if (record.designJson === 'invalid') throw new ApiError('invalid', "This design's design.json can't be read, so it can't be exported. Ask the agent to fix it.");
  if (version === undefined) {
    const design = record.design;
    const exists = (rel: string): boolean => {
      if (rel === ENTRY_FILE) return record.files.entry?.exists === true;
      const screen = design.screens.find((candidate) => screenFileOf(candidate.id) === rel);
      return screen !== undefined && record.files.screens[screen.id]?.exists === true;
    };
    return { record, design, source: createLiveFileSource(record.path), exists, versionNumber: null, live: true };
  }
  const tree = await deps.versions.readTree(slug, version); // 404 when unknown
  let design = record.design;
  const stored = await tree.source.read('design.json').catch(() => null);
  if (stored !== null) {
    const parsed = parseDesignJsonText(stored.bytes.toString('utf8'), { kind: record.design.kind, fallbackTitle: record.design.title, fallbackTime: record.design.created });
    design = { ...record.design, ...parsed.design };
  }
  return { record, design, source: tree.source, exists: (rel) => tree.entry.files[rel] !== undefined, versionNumber: tree.entry.n, live: false };
};

/** Document heights the last check measured, so a full-length estimate is close (AD-3). Never fails: absent is fine. */
const measuredHeights = async (designDir: string): Promise<Map<string, number>> => {
  const heights = new Map<string, number>();
  try {
    const file = await resolvePlainTarget(designDir, ['.chamber', 'check.json']);
    const info = await lstat(file);
    if (!info.isFile() || info.size > CHECK_FILE_MAX_BYTES) return heights;
    const report = parseCheckReportText(await readFile(file, 'utf8'));
    for (const artboard of report?.render?.artboards ?? []) {
      if (artboard.ok && artboard.docHeight > 0) heights.set(docHeightKey(artboard.screen, artboard.viewport), artboard.docHeight);
    }
  } catch {
    // No check yet, a link, unreadable: estimate without it.
  }
  return heights;
};

// ---- body checks against the design (the route checked the shape) ----

const checkViewports = (design: DesignJson, viewports: readonly string[]): void => {
  if (viewports.length === 0) throw new ApiError('bad-request', 'Choose at least one size.');
  if (viewports.length > VIEWPORTS_MAX) throw new ApiError('bad-request', 'That is more sizes than a design has.');
  for (const id of viewports) if (!design.viewports.some((viewport) => viewport.id === id)) throw new ApiError('bad-request', `There is no size "${id}" in this design.`);
};

export const EXPORT_WALL_GONE_MESSAGE = "That wall isn't on this canvas any more. Choose another wall or All walls.";

const checkWhat = (design: DesignJson, what: ExportWhat, walls: WallsResolution | null): void => {
  if (what.scope === 'all') return;
  // Phase 4 walls (AD-C4): the open wall, checked against the walls of the version being exported.
  if (what.scope === 'wall') {
    if (design.kind === 'page' || walls === null) throw new ApiError('bad-request', 'This design is a page, so it has no walls to pick.');
    if (!walls.walls.some((wall) => wall.id === what.wall)) throw new ApiError('invalid', EXPORT_WALL_GONE_MESSAGE);
    return;
  }
  if (design.kind === 'page') throw new ApiError('bad-request', 'This design is a page, so it has no screens to pick.');
  for (const id of what.screens) if (!design.screens.some((screen) => screen.id === id)) throw new ApiError('bad-request', `There is no screen "${id}" in this design.`);
};

// ---- rendering ----

/** One thing to render. `html` is a document we wrote (comment pages, the wall); else the design's file through the bundler. */
export type RenderItem = {
  art: PlannedArtboard;
  html?: () => string;
  trusted?: boolean;
  /** `file`: streamed into the staging file `stagedName`; `board`: one PNG of the visible area kept in memory (wall boards). */
  output: { kind: 'file'; stagedName: string; spec: CaptureSpec } | { kind: 'board' };
};

/**
 * `pages` (a print artboard, Phase 4 AD-C7): each print page's staged PNG in order, `size` being one page;
 * `total` the document's own page count, so a PDF capped short of it says so.
 */
export type ItemDone = { staged: string | null; png: Buffer | null; size: PictureSize | null; probe: unknown; pages?: { staged: string; size: PictureSize }[]; total?: number };

export type RenderRun = {
  done: Map<number, ItemDone>;
  /** Why each item that did not finish failed, in the notice's words. */
  reasons: Map<number, string>;
  blocked: string[];
  stoppedByBudget: boolean;
  /** A file the render read changed on disk before the job ended (live designs only). */
  changed: boolean;
};

const isDocumentOrigin = (url: string): boolean => {
  try {
    return new URL(url).origin === DOCUMENT_ORIGIN;
  } catch {
    return false;
  }
};

const reasonOf = (code: string | undefined, detail: string | undefined): string => {
  if (code === 'render-timeout') return `It took longer than ${EXPORT_ARTBOARD_TIMEOUT_MS / 1000} seconds to render.`;
  if (detail === 'over 60 MB') return "It's too large to render.";
  return "It couldn't be rendered.";
};

const defaultLaunch = (deps: PictureKindsDeps) => async (browserPath: string, designDir: string): Promise<BrowserLaunch> => {
  const platform = deps.platform ?? process.platform;
  const tmp = deps.tmpdir?.() ?? os.tmpdir();
  let parent = thumbWorkParent(platform, designDir, tmp);
  if (parent !== tmp) {
    // Linux: Snap and Flatpak browsers have their own /tmp, so the profile lives in the design's `.chamber/` as the check's does.
    parent = await resolveInside(designDir, ['.chamber']);
    await mkdir(parent, { recursive: true });
    await removeStaleWorkDirs(parent, WORK_PREFIX);
  }
  const workDir = await mkdtemp(path.join(parent, WORK_PREFIX));
  const isRoot = deps.isRoot?.() ?? process.getuid?.() === 0;
  return {
    openBrowser: (launch) => openCdp(browserPath, checkBrowserArgs({ workDir, platform, isRoot, join: path.join }), launchOpenOptions(launch, BROWSER_START_MS)),
    close: () => rm(workDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined),
  };
};

/** Error codes of a write into the export folder that failed for a reason the user can act on. */
const SAVE_FAILURE_CODES = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EFBIG']);

/**
 * A filesystem error while staging or building the export file, as "Couldn't save to <folder>"
 * (`DeliveryError`); anything else as it is. Used only around writes into the staging folder, so a
 * failed read of the design is never called a save failure.
 */
export const asSaveFailure = (error: unknown, delivery: Pick<Delivery, 'dir'>): unknown => {
  if (error instanceof JobFailed || error instanceof ApiError || error instanceof DeliveryError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && SAVE_FAILURE_CODES.has(code) ? new DeliveryError(saveFailedSentence(error, delivery.dir)) : error;
};

/** Run a write into the staging folder; a filesystem failure becomes the save-failed sentence. */
const saving = async <T>(delivery: Pick<Delivery, 'dir'>, write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    throw asSaveFailure(error, delivery);
  }
};

/** Close what `createPngWriter` opened after a failure: stop the writer, close the handle, remove the half file. */
const discard = async (writer: PngWriter | null, handle: { close: () => Promise<void> } | null, file: string): Promise<void> => {
  writer?.abort();
  await handle?.close().catch(() => undefined);
  await rm(file, { force: true }).catch(() => undefined);
};

export const renderItems = async (
  deps: PictureKindsDeps,
  input: {
    src: RenderSource;
    items: readonly RenderItem[];
    job: JobRun;
    delivery: Delivery;
    browserPath: string;
    resources?: Map<string, { mime: string; body: Buffer }>;
    onBoard?: (index: number, png: Buffer) => void;
    progressLabel: (done: number, total: number) => string;
    /** Items counted in progress (the wall's own composed page is not a picture the user asked for). */
    counted: number;
    /** Stop the job (`PictureTooLarge`) as soon as the staged pictures together pass this many bytes. */
    bytesMax?: number;
    /** Stop the job (`PDF_PAGES_SENTENCE`) before a print page past this many is captured (WP-C4: the PDF's page cap less its other pages). */
    printPagesMax?: number;
  },
): Promise<RenderRun> => {
  const { src, items, job, delivery } = input;
  const clock = deps.clock ?? Date.now;
  const launch = await (deps.launch ?? defaultLaunch(deps))(input.browserPath, src.record.path);
  const plan = items.map((item) => ({ ...item.art }));
  const indexOf = new Map<PlannedArtboard, number>(plan.map((art, index) => [art, index] as const));
  const htmlOf = new Map<string, () => string>();
  const trustedFiles = new Set<string>();
  items.forEach((item, index) => {
    const art = plan[index];
    if (art === undefined || item.html === undefined) return;
    htmlOf.set(art.file, item.html);
    if (item.trusted === true) trustedFiles.add(art.file);
  });
  const done = new Map<number, ItemDone>();
  const read = new Map<string, { size: number; mtimeMs: number }>();
  let cached: { file: string; html: string } | null = null;
  let started = 0;
  let written = 0;
  let printPages = 0;

  const loadDocument = async (file: string): Promise<LoadedDocument> => {
    const shown = Math.min(started, input.counted);
    job.progress(shown, input.counted, input.progressLabel(shown, input.counted));
    started += 1;
    const ours = htmlOf.get(file);
    if (ours !== undefined) return { ok: true, html: ours(), ...(trustedFiles.has(file) ? { trusted: true } : {}) };
    if (cached?.file === file) return { ok: true, html: cached.html };
    try {
      const bundle = await bundleDocument(src.source, file, { mode: 'export' });
      for (const one of bundle.inputs) read.set(one.rel, { size: one.size, mtimeMs: one.mtimeMs });
      cached = { file, html: bundle.html };
      return { ok: true, html: bundle.html };
    } catch (error) {
      if (error instanceof BundleTooLarge) return { ok: false, reason: 'too-large' };
      if (error instanceof BundleMissingEntry) return { ok: false, reason: 'missing' };
      throw error;
    }
  };

  /**
   * A print artboard (Phase 4 AD-C7): one staged PNG per print page (`p3-1.png`, `p3-2.png`…), each
   * finished and closed before the next opens. A failure removes every page this artboard staged.
   */
  const inspectPrint = async (page: InspectPage, art: PlannedArtboard, index: number, stagedName: string, spec: CaptureSpec): Promise<InspectResult | null> => {
    const stem = stagedName.replace(/\.png$/, '');
    const staged: { staged: string; size: PictureSize }[] = [];
    const current: { file: string | null; handle: Awaited<ReturnType<typeof open>> | null; writer: PngWriter | null } = { file: null, handle: null, writer: null };
    try {
      const result = await capturePrintPages(page, spec, async (at, size) => {
        // Counted before the page's file is opened, so the PDF never grows past its cap.
        printPages += 1;
        if (input.printPagesMax !== undefined && printPages > input.printPagesMax) throw new JobFailed('too-large', PDF_PAGES_SENTENCE);
        const file = await delivery.staged(`${stem}-${at + 1}.png`);
        current.file = file;
        const handle = await open(file, 'wx');
        current.handle = handle;
        const writer = await createPngWriter(handle, size.width, size.height);
        current.writer = writer;
        return {
          writeRows: (rows, channels) => writer.writeRows(rows, channels),
          done: async () => {
            await writer.finish();
            await handle.close();
            current.file = null;
            current.handle = null;
            current.writer = null;
            staged.push({ staged: file, size });
            if (input.bytesMax !== undefined) {
              written += (await stat(file)).size;
              if (written > input.bytesMax) throw new PictureTooLarge('bytes');
            }
          },
        };
      });
      done.set(index, { staged: staged[0]?.staged ?? null, png: null, size: result.size, probe: result.probe, pages: staged, total: result.total });
      return { findings: [], docHeight: result.docHeight ?? art.viewport.height, pngs: [] };
    } catch (error) {
      if (current.file !== null) await discard(current.writer, current.handle, current.file);
      for (const one of staged) await rm(one.staged, { force: true }).catch(() => undefined);
      if (error instanceof PngStitchError || error instanceof PngStreamError) return null;
      throw asSaveFailure(error, delivery);
    }
  };

  const inspect = async (page: InspectPage, art: PlannedArtboard): Promise<InspectResult | null> => {
    const index = indexOf.get(art);
    const item = index === undefined ? undefined : items[index];
    if (index === undefined || item === undefined) return null;
    if (item.output.kind === 'board') {
      const png = await page.capture({ y: 0, height: art.viewport.height, x: 0, width: art.viewport.width, scale: 1 });
      done.set(index, { staged: null, png, size: null, probe: null });
      input.onBoard?.(index, png);
      return { findings: [], docHeight: art.viewport.height, pngs: [] };
    }
    const { spec, stagedName } = item.output;
    if (spec.mode === 'print') return inspectPrint(page, art, index, stagedName, spec);
    const file = await delivery.staged(stagedName);
    let handle: Awaited<ReturnType<typeof open>> | null = null;
    let writer: PngWriter | null = null;
    try {
      const result = await captureArtboard(page, spec, async (size) => {
        handle = await open(file, 'wx');
        writer = await createPngWriter(handle, size.width, size.height, spec.alpha === true ? { alpha: true } : {});
        const target = writer;
        return { writeRows: (rows, channels) => target.writeRows(rows, channels) };
      });
      // Both were set by the sink callback, which `captureArtboard` always calls before it returns.
      const opened = writer as PngWriter | null;
      if (opened === null) throw new PngStreamError('The picture was never opened.');
      await opened.finish();
      await (handle as Awaited<ReturnType<typeof open>> | null)?.close();
      handle = null;
      // The running total of the pictures written: past the cap the job stops now, not after every picture.
      if (input.bytesMax !== undefined) {
        written += (await stat(file)).size;
        if (written > input.bytesMax) throw new PictureTooLarge('bytes');
      }
      done.set(index, { staged: file, png: null, size: result, probe: result.probe });
      return { findings: [], docHeight: result.docHeight ?? art.viewport.height, pngs: [] };
    } catch (error) {
      await discard(writer, handle, file);
      // A strip Chrome sent that the decoder refuses fails this artboard only; anything else (disk, cap) ends the job.
      if (error instanceof PngStitchError || error instanceof PngStreamError) return null;
      throw asSaveFailure(error, delivery);
    }
  };

  try {
    const outcome = await (deps.render ?? renderArtboards)({
      openBrowser: launch.openBrowser,
      plan,
      kind: src.design.kind,
      loadDocument,
      probeSource: '',
      knownExternal: new Set(),
      savePng: async () => {
        throw new Error('Export renders never save check slices.');
      },
      inspect,
      signal: job.signal,
      artboardTimeoutMs: deps.artboardTimeoutMs ?? EXPORT_ARTBOARD_TIMEOUT_MS,
      runBudgetMs: EXPORT_JOB_BUDGET_MS,
      deadlineAt: job.deadlineAt,
      clock,
      ...(input.resources !== undefined ? { resources: input.resources } : {}),
    });
    if (outcome.unavailable) throw new JobFailed('no-browser', UNDRIVABLE_SENTENCE);
    const reasons = new Map<number, string>();
    plan.forEach((art, index) => {
      if (done.has(index)) return;
      const finding = outcome.findings.find((one) => (one.code === 'render-timeout' || one.code === 'render-failed') && one.file === art.file && one.viewport === art.viewport.id);
      if (finding !== undefined) reasons.set(index, reasonOf(finding.code, finding.detail));
      else if (outcome.stoppedBy === 'budget') reasons.set(index, `Stopped at ${EXPORT_JOB_BUDGET_MS / 60_000} minutes.`);
      else if (outcome.stoppedBy === 'failures') reasons.set(index, "The browser kept failing, so it wasn't tried.");
      else reasons.set(index, "It couldn't be rendered.");
    });
    const blocked: string[] = [];
    for (const finding of outcome.findings) {
      if (finding.code !== 'request-blocked' || finding.detail === undefined) continue;
      const url = normalizeExternalUrl(finding.detail) ?? finding.detail;
      // A request under the document's own origin (the wall page's favicon, a file the page asked for
      // from its own folder) never left the computer, so it is not a file from the internet.
      if (isDocumentOrigin(url)) continue;
      if (!blocked.includes(url)) blocked.push(url);
    }
    let changed = false;
    const statFile = src.source.stat?.bind(src.source);
    if (src.live && statFile !== undefined) {
      for (const [rel, before] of read) {
        const now = await statFile(rel).catch(() => null);
        if (now === null || now.size !== before.size || now.mtimeMs !== before.mtimeMs) {
          changed = true;
          break;
        }
      }
    }
    return { done, reasons, blocked, stoppedByBudget: outcome.stoppedBy === 'budget', changed };
  } finally {
    await launch.close();
  }
};

// ---- notes ----

const formatPx = (value: number): string => value.toLocaleString('en-US');

const cutNote = (name: string, size: PictureSize): string =>
  size.scale >= 2
    ? `${name} is taller than this picture allows at 2x, so it stops at ${formatPx(size.cssHeight)} px. Export at 1x for ${formatPx(EXPORT_PICTURE_SIDE_MAX)} px.`
    : `${name} is taller than ${formatPx(size.cssHeight)} px, so the picture stops there.`;

const commonNotes = (run: RenderRun, delivery: Delivery, notMade: number, noun: string): string[] => {
  const notes: string[] = [];
  if (run.stoppedByBudget && notMade > 0) notes.push(`Stopped at ${EXPORT_JOB_BUDGET_MS / 60_000} minutes. ${notMade} ${noun}${notMade === 1 ? " wasn't" : " weren't"} made.`);
  if (run.blocked.length > 0) {
    const named = run.blocked.slice(0, BLOCKED_NAMED_MAX).map((url) => cleanDetail(url, 200));
    const more = run.blocked.length - named.length;
    notes.push(`Files from the internet aren't in the export: ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`);
  }
  if (run.changed) notes.push('The design changed while exporting. Export again for the latest.');
  if (delivery.note !== null) notes.push(delivery.note);
  return notes;
};

/**
 * The board's name without its size: "Payment B" from "Payment B, Phone". A page's label is only the
 * size ("Desktop"), so a page is named by its title.
 */
export const nameOf = (artboard: Pick<ExportArtboard, 'screen' | 'title' | 'label' | 'viewport'>): string =>
  artboard.screen === null ? artboard.title : artboard.label.slice(0, artboard.label.length - artboard.viewport.label.length - 2) || artboard.title;

const failureOf = (artboard: ExportArtboard, reason: string): JobFailure => ({ screen: nameOf(artboard), viewport: artboard.viewport.label, reason });

// ---- PNG and PDF: shared preparation ----

type PicturePrep = { src: DesignSource; plan: ExportPlan; length: ExportLength; scale: 1 | 2; includeComments: boolean };

const preparePictures = async (deps: PictureKindsDeps, body: Extract<ExportPlanBody, { kind: 'png' | 'pdf' }>): Promise<PicturePrep> => {
  const src = await loadSource(deps, body.slug, body.version);
  checkViewports(src.design, body.options.viewports);
  // AD-C4: the walls as the user arranged them in the version being exported.
  const walls = src.design.kind === 'canvas' ? resolveWalls(src.design, await readLayoutFrom(src.source)) : null;
  checkWhat(src.design, body.options.what, walls);
  const scale: 1 | 2 = body.kind === 'png' ? body.options.scale : 2;
  const plan = planExport({
    design: src.design,
    exists: src.exists,
    kind: body.kind,
    what: body.options.what,
    viewports: body.options.viewports,
    length: body.options.length,
    scale,
    browser: deps.browserPath() === null ? 'missing' : 'ready',
    ...(src.live ? { docHeights: await measuredHeights(src.record.path) } : {}),
    ...(walls !== null ? { walls } : {}),
  });
  return { src, plan, length: body.options.length, scale, includeComments: body.kind === 'pdf' && body.options.includeComments };
};

const refuseIfRefused = (plan: ExportPlanResponse): void => {
  if (plan.refusal !== null) throw new ApiError('invalid', plan.refusal.message);
};

const requireBrowser = (deps: PictureKindsDeps): string => {
  const browserPath = deps.browserPath();
  if (browserPath === null) throw new JobFailed('no-browser', NO_BROWSER_SENTENCE);
  return browserPath;
};

// ---- PNG ----

const runPictures = async (deps: PictureKindsDeps, prep: PicturePrep, job: JobRun): Promise<JobOutcome> => {
  const { src, plan, scale, length } = prep;
  const artboards = plan.artboards;
  const browserPath = requireBrowser(deps);
  const delivery = await deps.openDelivery();
  try {
    const items: RenderItem[] = artboards.map((artboard, index) => ({
      art: { file: artboard.file, screen: artboard.screen, viewport: artboard.viewport, scale },
      output: { kind: 'file', stagedName: `a${index}.png`, spec: { viewport: artboard.viewport, length, deviceScale: scale, mode: 'picture', probe: null } },
    }));
    const run = await renderItems(deps, {
      src,
      items,
      job,
      delivery,
      browserPath,
      counted: items.length,
      bytesMax: EXPORT_FILE_BYTES_MAX,
      progressLabel: (done, total) => `Exporting ${Math.min(done + 1, total)} of ${total} ${total === 1 ? 'picture' : 'pictures'}`,
    });
    const made = artboards.map((artboard, index) => ({ artboard, index, done: run.done.get(index) })).filter((entry): entry is { artboard: ExportArtboard; index: number; done: ItemDone & { staged: string; size: PictureSize } } => entry.done?.staged != null && entry.done.size != null);
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    if (made.length === 0) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
    const failed: JobFailure[] = artboards.flatMap((artboard, index) => (run.done.has(index) ? [] : [failureOf(artboard, run.reasons.get(index) ?? "It couldn't be rendered.")]));
    const notes = made.filter((entry) => entry.done.size.cut).map((entry) => cutNote(nameOf(entry.artboard), entry.done.size));
    notes.push(...commonNotes(run, delivery, failed.length, 'pictures'));

    let staged: string;
    let baseName: string;
    if (artboards.length === 1) {
      const only = made[0];
      // Checked above: exactly one artboard was planned and at least one was made.
      if (only === undefined) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
      staged = only.done.staged;
      const pageOneSize = src.design.kind === 'page' && src.design.viewports.length === 1;
      baseName = exportFileName('png', pageOneSize ? { slug: src.record.slug, version: src.versionNumber } : { slug: src.record.slug, screen: only.artboard.nameScreen, letter: only.artboard.letter, viewport: only.artboard.viewport.id, version: src.versionNumber });
    } else {
      let total = 0;
      for (const entry of made) total += (await stat(entry.done.staged)).size;
      if (total > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      const names = new Set<string>();
      const sources: ZipSource[] = made.map((entry) => {
        let name = pictureEntryName({ screen: entry.artboard.nameScreen, letter: entry.artboard.letter, viewport: entry.artboard.viewport.id }, scale);
        // Ids are unique per design, so a clash is not expected; a second one still never replaces the first.
        if (names.has(name)) name = name.replace(/\.png$/, `-${entry.index + 1}.png`);
        names.add(name);
        return { name, read: () => readFile(entry.done.staged) };
      });
      staged = await delivery.staged('pictures.zip');
      const zipped = staged;
      const { bytes: zipBytes } = await saving(delivery, () => writeZipFile(zipped, sources));
      if (zipBytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      baseName = exportFileName('pictures', { slug: src.record.slug, version: src.versionNumber });
    }
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    const bytes = (await stat(staged)).size;
    const target = await delivery.place(staged, baseName);
    return { path: target, bytes, failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- PDF ----

/**
 * B14-2: a marker where each listed pin sits, numbered as the list page: where its anchor resolved in
 * this render, else where it was made (the stored `{ x, y, w, h }`, a zero-size one marking its
 * corner); a pin outside the picture gets none. Pure.
 */
export const pinMarkers = (
  entries: readonly { comment: Pick<Comment, 'id' | 'anchor'>; item: { number: number } }[],
  resolved: readonly { id: string; rect: { x: number; y: number } }[],
  width: number,
  height: number,
): PdfMarker[] =>
  entries.flatMap(({ comment, item }): PdfMarker[] => {
    const made = comment.anchor.rect;
    const rect = resolved.find((anchor) => anchor.id === comment.id)?.rect ?? clampRect({ x: made.x, y: made.y, width: Math.max(1, made.w), height: Math.max(1, made.h) }, width, height);
    return rect === null ? [] : [{ x: rect.x, y: rect.y, number: item.number }];
  });

type PdfPagePlan = { kind: 'board'; artboard: number; item: number } | { kind: 'comments'; artboard: number; item: number };

/**
 * A print artboard's PDF pages (AD-C7): each print page the job made, in order, at the paper size; the
 * bookmark on the first. A link or pin marker goes on the page its top is on, moved up by that page's
 * edge. When the export stopped short of the document's pages, the notice says how many were left out.
 */
const writePrintPages = async (
  writer: ReturnType<typeof createPdfWriter>,
  artboard: ExportArtboard,
  made: readonly { staged: string; size: PictureSize }[],
  total: number,
  rawProbe: unknown,
  entries: ReturnType<typeof commentsForArtboard>,
  files: ReadonlySet<string>,
  pageOfBoard: ReadonlyMap<string, number>,
  notes: string[],
): Promise<void> => {
  const first = made[0];
  if (first === undefined) return;
  const pageHeight = first.size.cssHeight;
  const width = first.size.cssWidth;
  const height = pageHeight * made.length;
  const probe = sanitizeExportProbe(rawProbe, { files, width, height, anchorIds: new Set(entries.map(({ comment }) => comment.id)) });
  const links = probe.links
    .flatMap((link): PdfLink[] => {
      if (link.kind === 'web') return [{ rect: link.rect, target: { kind: 'uri', uri: link.target } }];
      const target = pageOfBoard.get(`${link.target}@${artboard.viewport.id}`);
      return target === undefined ? [] : [{ rect: link.rect, target: { kind: 'page', page: target } }];
    });
  const markers = pinMarkers(entries, probe.anchors, width, height);
  const onPage = (y: number): number => Math.min(made.length - 1, Math.max(0, Math.floor(y / pageHeight)));
  if (made.length < total) {
    const left = total - made.length;
    notes.push(`${nameOf(artboard)} has ${total.toLocaleString('en-US')} pages. The PDF has the first ${made.length}; ${left === 1 ? 'the last page is' : `the last ${left.toLocaleString('en-US')} are`} left out.`);
  }
  for (const [index, page] of made.entries()) {
    const top = index * pageHeight;
    const pageLinks = links
      .filter((link) => onPage(link.rect.y) === index)
      .map((link) => ({ ...link, rect: { ...link.rect, y: link.rect.y - top } }))
      .slice(0, PDF_LINKS_PER_PAGE_MAX);
    const pageMarkers = markers.filter((marker) => onPage(marker.y) === index).map((marker) => ({ ...marker, y: marker.y - top }));
    const image = await readEncodedRows(page.staged);
    await writer.addImagePage({ cssWidth: page.size.cssWidth, cssHeight: page.size.cssHeight, bookmark: index === 0 ? artboard.label : null, links: pageLinks, markers: pageMarkers }, image);
    await rm(page.staged, { force: true });
  }
};

const runPdf = async (deps: PictureKindsDeps, prep: PicturePrep, job: JobRun): Promise<JobOutcome> => {
  const { src, plan, length, includeComments } = prep;
  const artboards = plan.artboards;
  const browserPath = requireBrowser(deps);
  const probeSource = deps.exportProbe();
  const comments: readonly Comment[] = src.record.design.comments;
  const delivery = await deps.openDelivery();
  try {
    const items: RenderItem[] = [];
    const pages: PdfPagePlan[] = [];
    const numbered = artboards.map((artboard) => (includeComments ? commentsForArtboard(comments, artboard.screen, artboard.viewport.id) : []));
    artboards.forEach((artboard, index) => {
      const anchors = (numbered[index] ?? []).map(({ comment }) => ({ id: comment.id, selector: comment.anchor.selector, text: comment.anchor.text, html: comment.anchor.html }));
      pages.push({ kind: 'board', artboard: index, item: items.length });
      // A print size (AD-C7) renders with its print styles, for this artboard only, as one PDF page per print page.
      const print = artboard.viewport.kind === 'print';
      items.push({
        art: { file: artboard.file, screen: artboard.screen, viewport: artboard.viewport, scale: 1, ...(print ? { media: 'print' as const } : {}) },
        output: {
          kind: 'file',
          stagedName: `p${items.length}.png`,
          spec: { viewport: artboard.viewport, length, deviceScale: 1, mode: print ? 'print' : 'pdf', probe: probeSource === null ? null : { source: probeSource, options: { file: artboard.file, links: true, copy: false, anchors } } },
        },
      });
      const listed = (numbered[index] ?? []).map(({ item }) => item);
      if (listed.length === 0) return;
      const htmls = commentsPageHtml({ screenTitle: nameOf(artboard), viewportLabel: artboard.viewport.label, items: listed }, artboard.viewport.width);
      htmls.forEach((html, part) => {
        pages.push({ kind: 'comments', artboard: index, item: items.length });
        items.push({
          art: { file: `.dc/comments-${index}-${part}.html`, screen: artboard.screen, viewport: artboard.viewport, scale: 1 },
          html: () => html,
          output: { kind: 'file', stagedName: `p${items.length}.png`, spec: { viewport: artboard.viewport, length: 'full', deviceScale: 1, mode: 'pdf', probe: null } },
        });
      });
    });

    // Every other item is one PDF page; the print pages share what is left of the cap, checked as they are captured.
    const otherPages = items.filter((item) => item.output.kind !== 'file' || item.output.spec.mode !== 'print').length;
    const run = await renderItems(deps, {
      src,
      items,
      job,
      delivery,
      browserPath,
      counted: items.length,
      bytesMax: EXPORT_FILE_BYTES_MAX,
      printPagesMax: Math.max(0, (deps.pdfPagesMax ?? PDF_PAGES_MAX) - otherPages),
      progressLabel: (done, total) => `Exporting ${Math.min(done + 1, total)} of ${total} ${total === 1 ? 'page' : 'pages'}`,
    });
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    const boardsMade = pages.filter((page) => page.kind === 'board' && run.done.get(page.item)?.staged != null).length;
    if (boardsMade === 0) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);

    // Where each planned page starts in the PDF: a print artboard (AD-C7) takes one PDF page per print page it made.
    const firstPdfPage: number[] = [];
    let pdfPages = 0;
    for (const page of pages) {
      firstPdfPage.push(pdfPages);
      const made = run.done.get(page.item)?.pages;
      pdfPages += page.kind === 'board' && made !== undefined && made.length > 0 ? made.length : 1;
    }
    if (pdfPages > PDF_PAGES_MAX) throw new JobFailed('too-large', PDF_PAGES_SENTENCE);
    // B14-1: a link to another screen in this PDF at the same size goes to that screen's (first) page.
    const pageOfBoard = new Map<string, number>();
    pages.forEach((page, at) => {
      if (page.kind !== 'board') return;
      const artboard = artboards[page.artboard];
      if (artboard !== undefined && !pageOfBoard.has(`${artboard.file}@${artboard.viewport.id}`)) pageOfBoard.set(`${artboard.file}@${artboard.viewport.id}`, firstPdfPage[at] ?? at);
    });
    const files = new Set(artboards.map((artboard) => artboard.file));

    const failed: JobFailure[] = [];
    const notes: string[] = [];
    const file = await delivery.staged('export.pdf');
    const handle = await saving(delivery, () => open(file, 'wx'));
    let bytes = 0;
    try {
      const writer = createPdfWriter(handle);
      for (const page of pages) {
        if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
        const artboard = artboards[page.artboard];
        if (artboard === undefined) continue;
        const done = run.done.get(page.item);
        const vw = artboard.viewport.width;
        if (done?.staged == null || done.size === null) {
          const reason = run.reasons.get(page.item) ?? "It couldn't be rendered.";
          if (page.kind === 'board') {
            failed.push(failureOf(artboard, reason));
            await writer.addPlaceholderPage({ cssWidth: vw, cssHeight: artboard.viewport.height, bookmark: artboard.label, links: [], markers: [] }, `Couldn't render ${nameOf(artboard)} at ${artboard.viewport.label}`);
          } else {
            await writer.addPlaceholderPage({ cssWidth: vw, cssHeight: artboard.viewport.height, bookmark: null, links: [], markers: [] }, `Couldn't list the comments on ${nameOf(artboard)} at ${artboard.viewport.label}`);
          }
          continue;
        }
        const size = done.size;
        if (page.kind === 'board' && done.pages !== undefined) {
          await writePrintPages(writer, artboard, done.pages, done.total ?? done.pages.length, done.probe, numbered[page.artboard] ?? [], files, pageOfBoard, notes);
          if (writer.bytes() > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
          continue;
        }
        let links: PdfLink[] = [];
        let markers: PdfMarker[] = [];
        if (page.kind === 'board') {
          if (size.cut) notes.push(`${nameOf(artboard)} is taller than a PDF page allows, so its page stops at ${formatPx(size.cssHeight)} px.`);
          const entries = numbered[page.artboard] ?? [];
          const probe = sanitizeExportProbe(done.probe, { files, width: size.cssWidth, height: size.cssHeight, anchorIds: new Set(entries.map(({ comment }) => comment.id)) });
          links = probe.links
            .flatMap((link): PdfLink[] => {
              if (link.kind === 'web') return [{ rect: link.rect, target: { kind: 'uri', uri: link.target } }];
              const target = pageOfBoard.get(`${link.target}@${artboard.viewport.id}`);
              return target === undefined ? [] : [{ rect: link.rect, target: { kind: 'page', page: target } }];
            })
            .slice(0, PDF_LINKS_PER_PAGE_MAX);
          // B14-2: a marker where each pin sits (where its anchor resolved, else where it was made), numbered as the list page.
          markers = pinMarkers(entries, probe.anchors, size.cssWidth, size.cssHeight);
        }
        const image = await readEncodedRows(done.staged);
        await writer.addImagePage({ cssWidth: size.cssWidth, cssHeight: size.cssHeight, bookmark: page.kind === 'board' ? artboard.label : null, links, markers }, image);
        await rm(done.staged, { force: true });
        if (writer.bytes() > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      }
      bytes = (await writer.finish(src.design.title)).bytes;
      if (bytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
    } catch (error) {
      // Only staging is touched in here: the pictures this job wrote and the PDF it is writing.
      throw asSaveFailure(error, delivery);
    } finally {
      await handle.close();
    }
    notes.push(...commonNotes(run, delivery, failed.length, 'pages'));
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    const only = artboards[0];
    // `<slug>-<screen>-<viewport>.pdf` for one canvas artboard; `<slug>.pdf` otherwise (requirement spec item 14).
    const parts =
      artboards.length === 1 && only !== undefined && src.design.kind === 'canvas'
        ? { slug: src.record.slug, screen: only.nameScreen, letter: only.letter, viewport: only.viewport.id, version: src.versionNumber }
        : { slug: src.record.slug, version: src.versionNumber };
    const target = await delivery.place(file, exportFileName('pdf', parts));
    return { path: target, bytes, failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- Whole wall ----

type WallPrep = { src: DesignSource; response: ExportPlanResponse; wall: ReturnType<typeof planWallExport>; drawingsUnread: boolean };

/** The export's note when the drawings file is damaged: the picture is made, without them. */
export const WALL_DRAWINGS_UNREAD_SENTENCE = "The drawings file can't be read, so this picture has no drawings.";

/**
 * The user's Show at choices (the route checked their shape) as the row planner asks for them. An id
 * the design does not have is never asked for, and a viewport a row does not offer falls back to the
 * row's first (`pickViewport`), as on the wall.
 */
export const viewChoicesOf = (showAt: WallShowAt | undefined): ViewChoices => {
  if (showAt === undefined) return NO_CHOICES;
  const direction = new Map(Object.entries(showAt.direction));
  const flow = new Map(Object.entries(showAt.flow));
  const row = new Map(Object.entries(showAt.row));
  return { direction: (of) => direction.get(of), flow: (key) => flow.get(key), row: (key) => row.get(key) };
};

const prepareWall = async (deps: PictureKindsDeps, body: Extract<ExportPlanBody, { kind: 'wall' }>): Promise<WallPrep> => {
  const src = await loadSource(deps, body.slug, body.version);
  const browser = deps.browserPath() === null ? 'missing' : 'ready';
  const written = src.design.kind === 'canvas' ? src.design.screens.filter((screen) => src.exists(screenFileOf(screen.id))) : [];
  const unwritten = src.design.kind === 'canvas' ? src.design.screens.filter((screen) => !src.exists(screenFileOf(screen.id))).map((screen) => screen.title) : [];
  const choices = viewChoicesOf(body.showAt);
  const rows = wallRowPlans(src.design.screens, planWall(src.design.screens, src.design.viewports, choices));
  // Phase 4 AD-C2: a wall the user arranged (or with notes) is pictured as placed, from the same version's layout.json.
  const drawings = src.design.kind === 'canvas' ? await readDrawingsFrom(src.source) : { state: 'none' as const };
  const arranged = src.design.kind === 'canvas'
    ? arrangedWallOf(placeWall(src.design, await readLayoutFrom(src.source), null, choices, drawings.state === 'ok' ? drawings.file : null), src.design.viewports)
    : undefined;
  const wall = planWallExport({ title: src.design.title, rows, viewports: src.design.viewports, ...(arranged === undefined ? {} : { arranged }) });
  const boards = 'error' in wall ? 0 : wall.boards.filter((board) => src.exists(screenFileOf(board.screen))).length;
  const refusal: ExportPlanResponse['refusal'] =
    src.design.kind === 'page'
      ? { reason: 'no-screens', message: 'A page has no wall to picture. Export a picture of the page instead.' }
      : src.design.screens.length === 0
        ? { reason: 'no-screens', message: NO_SCREENS_SENTENCE }
        : written.length === 0
          ? { reason: 'no-screens', message: NOTHING_WRITTEN_SENTENCE }
          : browser === 'missing'
            ? { reason: 'no-browser', message: NO_BROWSER_SENTENCE }
            : 'error' in wall
              ? { reason: 'too-large', message: WALL_TOO_LARGE_SENTENCE }
              : null;
  const response: ExportPlanResponse = {
    browser,
    artboards: boards,
    files: refusal === null ? 1 : 0,
    pages: 0,
    estimateBytes: 'error' in wall ? 0 : Math.round(wall.width * wall.height * pngBytesPerPixel(wall.scale)),
    refusal,
    skipped: { unwritten, missingSize: [] },
    ...('error' in wall ? {} : { wallScale: wall.scale }),
  };
  return { src, response, wall, drawingsUnread: drawings.state === 'unreadable' };
};

/** A thumbnail is `THUMB_WIDTH` wide: anything far past that is not one, and is never handed to the browser. */
const LINK_PICTURE_WIDTH_MAX = THUMB_WIDTH * 2;
const LINK_PICTURE_HEIGHT_MAX = THUMB_WIDTH * 24;
const LINK_PICTURE_BYTES_MAX = 4 * 1024 * 1024;

/** The target's thumbnail as it stands on disk (never rendered here): a plain file, a PNG of a thumbnail's size. */
const linkPicture = async (designDir: string): Promise<Buffer | null> => {
  try {
    const file = await resolvePlainTarget(designDir, [THUMB_FILE]);
    if ((await lstat(file)).size > LINK_PICTURE_BYTES_MAX) return null;
    const png = await readFile(file);
    const size = pngSize(png);
    return size === null || size.width > LINK_PICTURE_WIDTH_MAX || size.height > LINK_PICTURE_HEIGHT_MAX ? null : png;
  } catch {
    return null;
  }
};

/**
 * What each link card of an arranged wall shows, by target: the design's title and thumbnail, looked up through the store
 * (so only a design inside the designs folder is ever read). The target itself is never rendered or run.
 */
const linkFills = async (deps: PictureKindsDeps, links: ArrangedWallInput['links'], firstPicture: number, resources: Map<string, { mime: string; body: Buffer }>): Promise<Map<string, WallLinkFill>> => {
  const fills = new Map<string, WallLinkFill>();
  for (const { target } of links) {
    if (fills.has(target)) continue;
    try {
      const record = await deps.store.get(target);
      const png = await linkPicture(record.path);
      if (png === null) fills.set(target, { title: record.design.title });
      else {
        const picture = wallPictureSrc(firstPicture + fills.size);
        resources.set(picture, { mime: 'image/png', body: png });
        fills.set(target, { title: record.design.title, picture });
      }
    } catch (error) {
      // Headed as on the wall: the item's own title, its folder name only when it has none.
      if (error instanceof NotADesignError) fills.set(target, { title: (await deps.itemTitle?.(target)) ?? target, say: LINK_CARD_UNSUPPORTED });
      else if (error instanceof ApiError && error.code === 'not-found') fills.set(target, { title: target, say: LINK_CARD_MISSING });
      else {
        deps.log.warn('export.link-target-unreadable', { slug: target, error: error instanceof Error ? error.message : String(error) });
        fills.set(target, { title: target });
      }
    }
  }
  return fills;
};

const runWall = async (deps: PictureKindsDeps, prep: WallPrep, job: JobRun): Promise<JobOutcome> => {
  const { src, wall } = prep;
  if ('error' in wall) throw new JobFailed('too-large', WALL_TOO_LARGE_SENTENCE);
  const browserPath = requireBrowser(deps);
  const delivery = await deps.openDelivery();
  try {
    const resources = new Map<string, { mime: string; body: Buffer }>();
    const items: RenderItem[] = [];
    const boardItem = new Map<number, number>();
    const titleOf = (screen: string): string => src.design.screens.find((one) => one.id === screen)?.title ?? screen;
    wall.boards.forEach((board, index) => {
      if (!src.exists(screenFileOf(board.screen))) return;
      boardItem.set(index, items.length);
      items.push({ art: { file: screenFileOf(board.screen), screen: board.screen, viewport: board.viewport, scale: wall.scale }, output: { kind: 'board' } });
    });
    const counted = items.length;
    const composedIndex = items.length;
    const fills: WallBoardFill[] = [];
    // The cards' pictures are numbered after the boards', so neither takes the other's address.
    const cards = await linkFills(deps, wall.input.arranged?.links ?? [], wall.boards.length, resources);
    const composed: Viewport = { id: 'wall', label: 'Wall', width: wall.width, height: wall.height };
    const fonts = wall.input.arranged?.drawings === undefined ? new Map<string, string>() : await drawingFonts();
    items.push({
      art: { file: '.dc/wall.html', screen: null, viewport: composed, scale: 1 },
      trusted: true,
      html: () =>
        composeWallHtml(wall, {
          fonts,
          link: (target) => cards.get(target) ?? { title: target },
          fill: (board, index) => {
            const item = boardItem.get(index);
            const fill: WallBoardFill =
              item === undefined
                ? { kind: 'placeholder', text: 'Not written yet' }
                : resources.has(wallPictureSrc(index))
                  ? { kind: 'picture', src: wallPictureSrc(index) }
                  : { kind: 'placeholder', text: `Couldn't render ${titleOf(board.screen)} at ${board.viewport.label}` };
            fills[index] = fill;
            return fill;
          },
        }),
      output: { kind: 'file', stagedName: 'wall.png', spec: { viewport: composed, length: 'full', deviceScale: 1, mode: 'picture', sideMax: WALL_EXPORT_SIDE_MAX, pixelsMax: WALL_EXPORT_PIXELS_MAX, probe: null } },
    });
    const itemToBoard = new Map<number, number>([...boardItem].map(([board, item]) => [item, board] as const));
    const run = await renderItems(deps, {
      src,
      items,
      job,
      delivery,
      browserPath,
      resources,
      onBoard: (item, png) => {
        const board = itemToBoard.get(item);
        if (board !== undefined) resources.set(wallPictureSrc(board), { mime: 'image/png', body: png });
      },
      counted,
      progressLabel: (done, total) => `Exporting the wall: ${Math.min(done + 1, total)} of ${total} ${total === 1 ? 'screen' : 'screens'}`,
    });
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    const picture = run.done.get(composedIndex);
    if (picture?.staged == null || picture.size === null) throw new JobFailed(boardItem.size > 0 && [...boardItem.values()].every((item) => !run.done.has(item)) ? 'nothing-rendered' : 'wall-failed', [...boardItem.values()].every((item) => !run.done.has(item)) ? NOTHING_RENDERED_SENTENCE : WALL_FAILED_SENTENCE);
    const failed: JobFailure[] = [];
    for (const [board, item] of boardItem) {
      if (run.done.has(item)) continue;
      const slot = wall.boards[board];
      if (slot !== undefined) failed.push({ screen: titleOf(slot.screen), viewport: slot.viewport.label, reason: run.reasons.get(item) ?? "It couldn't be rendered." });
    }
    const notes: string[] = [];
    const scaleNote = wallScaleNote(wall.scale);
    if (scaleNote !== null) notes.push(scaleNote);
    if (prep.drawingsUnread) notes.push(WALL_DRAWINGS_UNREAD_SENTENCE);
    notes.push(...commonNotes(run, delivery, failed.length, 'screens'));
    const bytes = (await stat(picture.staged)).size;
    const target = await delivery.place(picture.staged, exportFileName('wall', { slug: src.record.slug, version: src.versionNumber }));
    return { path: target, bytes, failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- PPTX (AD-6, AD-11, B15-3) ----

export const PPTX_PAGE_SENTENCE = 'Slides are made from the screens of a canvas. Export a PDF of this page instead.';
export const PPTX_TOO_MANY_SENTENCE = `A deck can hold at most ${PPTX_SLIDES_MAX} slides. Export fewer screens.`;
export const PPTX_PICTURES_NOTE = "Slides are pictures of each screen. Text isn't editable in PowerPoint.";
const PPTX_SCALE = 2;
const BAD_PPTX_OPTIONS = "That export request isn't one Design Chamber understands.";

const notMadeAtSentence = (viewport: Viewport): string => `None of these screens is made at ${viewport.label}, so there's nothing to export.`;

/** The PPTX options, checked to the last field (the route checked only the envelope). */
const parsePptxOptions = (raw: unknown): PptxOptions => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ApiError('bad-request', BAD_PPTX_OPTIONS);
  const options = raw as Record<string, unknown>;
  const keys = ['viewport', 'includeDirections', 'notes'];
  if (Object.keys(options).some((key) => !keys.includes(key)) || keys.some((key) => !Object.hasOwn(options, key))) throw new ApiError('bad-request', BAD_PPTX_OPTIONS);
  const { viewport, includeDirections, notes } = options;
  if (typeof viewport !== 'string' || !VIEWPORT_ID_PATTERN.test(viewport) || typeof includeDirections !== 'boolean' || typeof notes !== 'boolean') throw new ApiError('bad-request', BAD_PPTX_OPTIONS);
  return { viewport, includeDirections, notes };
};

/** Names a list in a note: "Cart, Payment and 3 more". */
const namedList = (names: readonly string[]): string => {
  const shown = names.slice(0, BLOCKED_NAMED_MAX);
  const more = names.length - shown.length;
  return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
};

type PptxPrep = {
  src: DesignSource;
  options: PptxOptions;
  viewport: Viewport;
  steps: PresentStep[];
  /** Titles of the screens not made at the chosen size (the plan names them "Title, Size"). */
  missingTitles: string[];
  response: ExportPlanResponse;
};

const preparePptx = async (deps: PictureKindsDeps, body: Extract<ExportPlanBody, { kind: 'pptx' }>): Promise<PptxPrep> => {
  const options = parsePptxOptions(body.options);
  const src = await loadSource(deps, body.slug, undefined);
  const design = src.design;
  const viewport = design.viewports.find((entry) => entry.id === options.viewport);
  if (viewport === undefined) throw new ApiError('bad-request', `There is no size "${options.viewport}" in this design.`);
  // The deck is the Present sequence at this size (AD-11): same order, same skips.
  const sequence = presentSequence({ kind: design.kind, title: design.title, screens: design.screens, viewports: design.viewports, viewport: viewport.id, includeDirections: options.includeDirections, isWritten: src.exists });
  const steps = design.kind === 'canvas' ? sequence.steps : [];
  const titleOf = (id: string): string => design.screens.find((screen) => screen.id === id)?.title ?? id;
  const unwritten = sequence.skipped.unwritten.map(titleOf);
  const missingTitles = sequence.skipped.missingSize.map(titleOf);
  const missingSize = missingTitles.map((title) => `${title}, ${viewport.label}`);
  const browser = deps.browserPath() === null ? 'missing' : 'ready';
  const estimate = steps.length * pictureBytes({ width: Math.round(viewport.width * PPTX_SCALE), height: Math.round(viewport.height * PPTX_SCALE), scale: PPTX_SCALE });
  const refusal: ExportPlanResponse['refusal'] =
    design.kind === 'page'
      ? { reason: 'no-screens', message: PPTX_PAGE_SENTENCE }
      : design.screens.length === 0
        ? { reason: 'no-screens', message: NO_SCREENS_SENTENCE }
        : steps.length === 0
          ? { reason: 'no-screens', message: unwritten.length > 0 && missingSize.length === 0 ? NOTHING_WRITTEN_SENTENCE : notMadeAtSentence(viewport) }
          : browser === 'missing'
            ? { reason: 'no-browser', message: NO_BROWSER_SENTENCE }
            : steps.length > PPTX_SLIDES_MAX
              ? { reason: 'too-many', message: PPTX_TOO_MANY_SENTENCE }
              : estimate > EXPORT_FILE_BYTES_MAX
                ? { reason: 'too-large', message: TOO_LARGE_SENTENCE }
                : null;
  const response: ExportPlanResponse = {
    browser,
    artboards: steps.length,
    files: refusal === null ? 1 : 0,
    pages: steps.length,
    estimateBytes: estimate,
    refusal,
    skipped: { unwritten, missingSize },
  };
  return { src, options, viewport, steps, missingTitles, response };
};

const runPptx = async (deps: PictureKindsDeps, prep: PptxPrep, job: JobRun): Promise<JobOutcome> => {
  const { src, options, viewport, steps } = prep;
  const browserPath = requireBrowser(deps);
  const probeSource = deps.exportProbe();
  const delivery = await deps.openDelivery();
  try {
    const items: RenderItem[] = steps.map((step, index) => ({
      art: { file: step.file, screen: step.screen, viewport, scale: PPTX_SCALE },
      output: {
        kind: 'file',
        stagedName: `s${index}.png`,
        // A slide is a frame: the visible area only (requirement spec §15).
        spec: { viewport, length: 'visible', deviceScale: PPTX_SCALE, mode: 'picture', probe: probeSource === null ? null : { source: probeSource, options: { file: step.file, links: true, copy: false, anchors: [] } } },
      },
    }));
    const run = await renderItems(deps, {
      src,
      items,
      job,
      delivery,
      browserPath,
      counted: items.length,
      bytesMax: EXPORT_FILE_BYTES_MAX,
      progressLabel: (done, total) => `Exporting ${Math.min(done + 1, total)} of ${total} ${total === 1 ? 'slide' : 'slides'}`,
    });
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    if (!steps.some((_, index) => run.done.get(index)?.staged != null)) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);

    // B15-3: a link to a screen that is a slide in this deck jumps to that slide (the first, if a file is in it twice).
    const slideOfFile = new Map<string, number>();
    steps.forEach((step, index) => {
      if (!slideOfFile.has(step.file)) slideOfFile.set(step.file, index);
    });
    const files = new Set(slideOfFile.keys());
    const failed: JobFailure[] = [];
    const slides: PptxSlide[] = steps.map((step, index) => {
      const done = run.done.get(index);
      const name = step.title;
      const description = step.screen === null ? '' : (src.design.screens.find((screen) => screen.id === step.screen)?.description ?? '');
      const base = { title: name, alt: `${src.design.title}, ${name}`, description, placeholder: `Couldn't render ${name} at ${viewport.label}` };
      if (done?.staged == null || done.size === null) {
        failed.push({ screen: name, viewport: viewport.label, reason: run.reasons.get(index) ?? "It couldn't be rendered." });
        return { ...base, picture: null, links: [] };
      }
      const staged = done.staged;
      const probe = sanitizeExportProbe(done.probe, { files, width: done.size.cssWidth, height: done.size.cssHeight, anchorIds: new Set() });
      const links = probe.links.flatMap((link) => {
        if (link.kind !== 'screen') return [];
        const slide = slideOfFile.get(link.target);
        return slide === undefined || slide === index ? [] : [{ rect: link.rect, slide }];
      });
      return { ...base, picture: { read: () => readFile(staged) }, links };
    });

    let total = 0;
    for (const slide of steps.map((_, index) => run.done.get(index)?.staged).filter((staged): staged is string => typeof staged === 'string')) total += (await stat(slide)).size;
    if (total > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
    const deck: PptxDeck = { title: src.design.title, cssWidth: viewport.width, cssHeight: viewport.height, notes: options.notes, slides, now: new Date((deps.clock ?? Date.now)()) };
    const file = await delivery.staged('deck.pptx');
    await saving(delivery, () => writeZipFile(file, buildPptxEntries(deck)));
    if (job.signal.aborted) throw new JobFailed('aborted', 'The export was stopped.');
    const bytes = (await stat(file)).size;
    if (bytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');

    const notes: string[] = [PPTX_PICTURES_NOTE];
    if (slideSize(viewport.width, viewport.height).letterboxed) notes.push(`A slide can't be as long and thin as ${viewport.label}, so each picture has white bars beside it.`);
    const { unwritten, missingSize } = prep.response.skipped;
    if (unwritten.length > 0) notes.push(`Not written yet, so not in the deck: ${namedList(unwritten)}.`);
    if (missingSize.length > 0) notes.push(`Not made at ${viewport.label}, so not in the deck: ${namedList(prep.missingTitles)}.`);
    notes.push(...commonNotes(run, delivery, failed.length, 'slides'));
    const target = await delivery.place(file, exportFileName('pptx', { slug: src.record.slug }));
    return { path: target, bytes, failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- the handlers ----

type PictureBody = Extract<ExportJobBody, { kind: 'png' | 'pdf' }>;
type WallBody = Extract<ExportJobBody, { kind: 'wall' }>;
type PptxBody = Extract<ExportJobBody, { kind: 'pptx' }>;

const prepared = (title: string, total: number, label: string, run: (job: JobRun) => Promise<JobOutcome>): PreparedJob => ({ title, total, label, run });

/** The PNG, PDF, whole-wall and PPTX handlers for `createExportJobs`. */
export const createPictureKinds = (deps: PictureKindsDeps): { png: ExportKindHandler; pdf: ExportKindHandler; wall: ExportKindHandler; pptx: ExportKindHandler } => {
  const picture = (kind: 'png' | 'pdf'): ExportKindHandler => ({
    lane: 'export',
    plan: async (body) => (await preparePictures(deps, body as PictureBody)).plan.response,
    prepare: async (body) => {
      if (body.kind !== kind) throw new ApiError('bad-request', 'That is not this kind of export.');
      const prep = await preparePictures(deps, body);
      refuseIfRefused(prep.plan.response);
      const total = prep.plan.artboards.length;
      const noun = kind === 'pdf' ? 'pages' : 'pictures';
      return prepared(prep.src.design.title, total, `Waiting to export ${total} ${total === 1 ? noun.slice(0, -1) : noun}`, (job) => (kind === 'pdf' ? runPdf(deps, prep, job) : runPictures(deps, prep, job)));
    },
  });
  return {
    png: picture('png'),
    pdf: picture('pdf'),
    wall: {
      lane: 'export',
      plan: async (body) => (await prepareWall(deps, body as WallBody)).response,
      prepare: async (body) => {
        if (body.kind !== 'wall') throw new ApiError('bad-request', 'That is not this kind of export.');
        const prep = await prepareWall(deps, body);
        refuseIfRefused(prep.response);
        return prepared(prep.src.design.title, prep.response.artboards, 'Waiting to export the wall', (job) => runWall(deps, prep, job));
      },
    },
    pptx: {
      lane: 'export',
      plan: async (body) => (await preparePptx(deps, body as PptxBody)).response,
      prepare: async (body) => {
        if (body.kind !== 'pptx') throw new ApiError('bad-request', 'That is not this kind of export.');
        const prep = await preparePptx(deps, body);
        refuseIfRefused(prep.response);
        const total = prep.steps.length;
        return prepared(prep.src.design.title, total, `Waiting to export ${total} ${total === 1 ? 'slide' : 'slides'}`, (job) => runPptx(deps, prep, job));
      },
    },
  };
};
