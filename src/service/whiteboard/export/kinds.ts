// A whiteboard's ways out on Phase 3's export job engine (documentation/specs/phase-4-whiteboard-technical.md AD-22):
// `board-png`, `board-pdf`, `board-svg` and `board-zip`. Each is a registered `ExportKindHandler`, so the engine's
// rules hold unchanged: one export per board at a time, the queue cap, cancel and the job budget, a removed board stops
// its job, and every file is written in a staging folder inside the export folder and moved into place under a name that
// never replaces a file (`deliver.ts`). A cancelled or failed job leaves nothing behind.
//
// - PNG and PDF: the board's scene as an SVG in a page Design Chamber wrote, drawn by the offline browser exactly as
//   Phase 3's pictures are (`renderItems`, `TRUSTED_DOCUMENT_CSP`: no script, no network). The board's pictures are
//   served to it from memory. Chrome missing refuses them with Phase 3's sentence.
// - SVG: the same writer straight to a file: pictures and fonts inside it, no script, no link out. A browser is only
//   needed for a board with SVG pictures, which go in as drawn PNGs (`svg-pictures.ts`).
// - ZIP: `board-zip.ts`.
//
// Every document is checked by `assertTrustedBoardDocument` before it is drawn or saved. Titles are agent text: they are
// cleaned for a file name (`cleanFileStem`) and for a notice (`cleanLine`), and never reach a path in any other way. The
// only thing written in the board's folder is the browser's throwaway profile under `.chamber/` on Linux, as every
// picture export does.

import { open, readFile, rm, stat } from 'node:fs/promises';

import type { BoardExportKind, BoardExportOptions, BoardExportWhat, ExportJobBody } from '../../../shared/api.ts';
import type { TypedComment } from '../../../shared/artifact-types.ts';
import { parseBoard } from '../../../shared/board/parse.ts';
import { darkLook, lightLook } from '../../../shared/board/scene/look.ts';
import { sceneToSvg } from '../../../shared/board/scene/svg-backend.ts';
import { BOARD_PARTS_DRAWN_MAX, partAskOf } from '../../../shared/board/data-part.ts';
import type { Scene, SceneLook } from '../../../shared/board/scene/build.ts';
import type { BoardFile, BoardItem } from '../../../shared/board/schema.ts';
import { hiddenIds, visibleItems } from '../../../shared/board/visible.ts';
import { cleanFileStem } from '../../../shared/export-names.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX, BOARD_MEDIA_BYTES_MAX, EXPORT_FILE_BYTES_MAX, EXPORT_JOB_BUDGET_MS, EXPORT_PICTURE_PIXELS_MAX, EXPORT_PICTURE_SIDE_MAX, PDF_PAGE_CSS_PX_MAX } from '../../../shared/limits.ts';
import { ensureArtifactStore, readArtifactState, typedCommentsOf } from '../../artifacts/store.ts';
import { createLiveFileSource } from '../../bundle.ts';
import type { ServiceContext } from '../../context.ts';
import { cleanLine, COMMENTS_PAGE_HEIGHT, COMMENTS_PAGE_WIDTH, commentsPageHtml } from '../../export/comments-page.ts';
import type { Delivery } from '../../export/deliver.ts';
import { JobFailed, NOTHING_RENDERED_SENTENCE, type ExportKindHandler, type JobFailure, type JobOutcome, type JobRun, type PreparedJob } from '../../export/jobs.ts';
import { createPdfWriter } from '../../export/pdf-writer.ts';
import { NO_BROWSER_SENTENCE } from '../../export/plan.ts';
import { PictureTooLarge, readEncodedRows } from '../../export/png-stream.ts';
import { asSaveFailure, renderItems, type ItemDone, type PictureKindsDeps, type RenderItem, type RenderRun } from '../../export/runners.ts';
import { ApiError } from '../../http.ts';
import { assertWhiteboard } from '../../routes/whiteboards.ts';
import { ensureArtifactVersions } from '../../versions.ts';
import { writeZipFile, ZipError, type ZipSource } from '../../zip.ts';
import { loadFonts, pictureDocument } from '../check.ts';
import { drawBoardParts, withBoardParts, type BoardParts } from '../parts.ts';
import { assertTrustedBoardDocument } from '../render.ts';
import { boardZipSources, BOARD_FILE_LINK } from './board-zip.ts';
import { commentsOnSheets, markersOf, type SheetComments } from './comments.ts';
import { liveBoardFiles, versionBoardFiles, type BoardFiles } from './files.ts';
import { leftOutNotes, loadPictures, misnamedCount, picturesOf, type DrawSvgPictures, type LoadedPictures } from './pictures.ts';
import { svgPictureDrawer } from './svg-pictures.ts';
import { fitScale, sheetCount, sheetsOf, snapshotsOf, withSnapshots, type Sheet } from './sheets.ts';

/** The kinds built here; `board-import` stays refused. */
export type BoardWayOut = Exclude<BoardExportKind, 'board-import'>;

export type BoardExportKindsDeps = PictureKindsDeps & {
  ctx: ServiceContext;
  /** Where the bundled fonts are (tests run from source). */
  fontsDir?: string;
};

// ---- sentences ----

export const STOPPED_SENTENCE = 'The export was stopped.';
export const BOARD_UNREADABLE_SENTENCE = "This board's file can't be read, so it can't be exported. Run Check to see why.";
export const BOARD_NOT_WRITTEN_SENTENCE = 'This board has nothing on it to export yet.';
export const BOARD_ALL_HIDDEN_SENTENCE = 'Everything here is hidden, so there is nothing to export. Show an item first.';
export const BOARD_FONTS_SENTENCE = "Some of the board's fonts are missing, so its text may look different. Install Design Chamber again to fix it.";

/** PNG scale when none is asked for. */
const PNG_SCALE = 2;
/** The board's own pictures inside one SVG file: base64 makes them a third larger. */
export const SVG_PICTURES_BYTES_MAX = 64 * 1024 * 1024;
/** A title's part of a file name, in UTF-8 bytes: names on disk are capped in bytes, and a title may be any script. */
const NAME_TITLE_BYTES = 80;
const TITLE_SHOWN_MAX = 80;
const WHITE = '#ffffff';

// ---- shared ----

const prepared = (title: string, total: number, label: string, run: (job: JobRun) => Promise<JobOutcome>): PreparedJob => ({ title, total, label, run });

const stopIfAborted = (job: JobRun): void => {
  if (job.signal.aborted) throw new JobFailed('aborted', STOPPED_SENTENCE);
};

/** Run a write into the staging folder; a filesystem failure becomes "Couldn't save to <folder>". */
const saving = async <T>(delivery: Pick<Delivery, 'dir'>, write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    throw asSaveFailure(error, delivery);
  }
};

type LoadedBoard = {
  slug: string;
  dir: string;
  title: string;
  board: BoardFile;
  /** board.json as it is on disk (the ZIP keeps it byte for byte). */
  bytes: Buffer;
  files: BoardFiles;
  /** `-v12` for a saved version, else empty. */
  versionPart: string;
  comments: TypedComment[];
};

/** The board, read under the whiteboard guard: 404 for no item, 409 for another type; a saved version from its objects. */
const loadBoard = async (ctx: ServiceContext, slug: string, version: string | undefined): Promise<LoadedBoard> => {
  const item = await assertWhiteboard(ctx, slug);
  let files = liveBoardFiles(item.dir);
  let versionPart = '';
  if (version !== undefined) {
    const { entry, source } = await ensureArtifactVersions(ctx).readTree(item.slug, version);
    files = versionBoardFiles(item.dir, source, entry.files);
    versionPart = `-v${entry.n}`;
  }
  const read = await files.read(BOARD_FILE, BOARD_FILE_BYTES_MAX);
  if (read.kind === 'absent') throw new ApiError('invalid', BOARD_NOT_WRITTEN_SENTENCE);
  if (read.kind === 'link') throw new ApiError('invalid', BOARD_FILE_LINK);
  const parsed = read.kind === 'ok' ? parseBoard(read.bytes.toString('utf8')) : null;
  if (read.kind !== 'ok' || parsed === null || !parsed.ok) throw new ApiError('invalid', BOARD_UNREADABLE_SENTENCE);
  const { title } = await ensureArtifactStore(ctx).summary(item.slug);
  const state = await readArtifactState(item.dir);
  return { slug: item.slug, dir: item.dir, title: title ?? item.slug, board: parsed.board, bytes: read.bytes, files, versionPart, comments: typedCommentsOf(item.adapter, state?.comments ?? []) };
};

/** A new board is one page with nothing on it: refused, never a blank picture called done. Some empty pages among others are fine. */
const requireItems = (board: BoardFile, what: BoardExportWhat): void => {
  const pages = what.scope === 'pages' ? board.pages : board.pages.filter((page) => page.id === what.page);
  if (!pages.some((page) => page.items.length > 0)) throw new ApiError('invalid', BOARD_NOT_WRITTEN_SENTENCE);
  if (!pages.some((page) => visibleItems(page).length > 0)) throw new ApiError('invalid', BOARD_ALL_HIDDEN_SENTENCE);
};

const NONE_HIDDEN: ReadonlySet<string> = new Set();
const hiddenOn = (board: BoardFile, id: string): ReadonlySet<string> => {
  const page = board.pages.find((one) => one.id === id);
  return page === undefined ? NONE_HIDDEN : hiddenIds(page);
};

const shown = (sheet: Sheet, index: number): string => {
  if (sheet.kind === 'selection') return 'The selection';
  return cleanLine(sheet.title, TITLE_SHOWN_MAX) || (sheet.kind === 'section' ? 'A section without a name' : `Board page ${index + 1}`);
};

/** A title as part of a file name: whole characters, at most `NAME_TITLE_BYTES` bytes, no spaces. */
const titleStem = (title: string): string => {
  let out = '';
  let bytes = 0;
  for (const char of title.normalize('NFC').replace(/\s+/g, '-')) {
    bytes += Buffer.byteLength(char, 'utf8');
    if (bytes > NAME_TITLE_BYTES) break;
    out += char;
  }
  return out;
};

const sheetStem = (sheet: Sheet): string => (sheet.kind === 'selection' ? 'selection' : titleStem(sheet.title));

/** The name of a file of one sheet: `<slug>`, and what it shows unless it is the board's only page. */
const oneFileStem = (loaded: LoadedBoard, sheet: Sheet | undefined): string => {
  const head = `${loaded.slug}${loaded.versionPart}`;
  if (sheet === undefined || (sheet.kind === 'page' && loaded.board.pages.length === 1)) return cleanFileStem(head);
  const part = sheetStem(sheet);
  return cleanFileStem(part === '' ? head : `${head}-${part}`);
};

/** Names inside a ZIP: each page's title, a second one of the same name (letter case aside) numbered. */
const entryNames = (sheets: readonly Sheet[], suffix: string): string[] => {
  const taken = new Set<string>();
  return sheets.map((sheet, index) => {
    const stem = cleanFileStem(sheetStem(sheet) || `page-${index + 1}`);
    let name = `${stem}${suffix}`;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${stem}-${n}${suffix}`;
    taken.add(name.toLowerCase());
    return name;
  });
};

/** The sheets with every data part drawn as it is now, a saved version's too: a board keeps the link, never the numbers. */
const withParts = async (loaded: LoadedBoard, sheets: readonly Sheet[], look: SceneLook, job: JobRun): Promise<{ sheets: Sheet[]; parts: BoardParts | null }> => {
  const items = new Map(loaded.board.pages.map((page) => [page.id, new Map<string, BoardItem>(page.items.map((item) => [item.id, item]))]));
  const itemOf = (scene: Scene, id: string): BoardItem | undefined => items.get(scene.page)?.get(id);
  const parts = await drawBoardParts(loaded.dir, sheets.map((sheet) => sheet.scene), itemOf, look.theme, { stop: () => stopIfAborted(job) });
  return { sheets: sheets.map((sheet) => ({ ...sheet, scene: withBoardParts(sheet.scene, itemOf, look, parts) })), parts };
};

type Drawing = { loaded: LoadedBoard; sheets: Sheet[]; pictures: LoadedPictures; fonts: Map<string, string>; notes: string[]; background: string | null };

/** The board read again now (it may have changed while the job waited), its sheets built and their pictures loaded. */
const draw = async (deps: BoardExportKindsDeps, slug: string, version: string | undefined, options: BoardExportOptions, job: JobRun, how: { bySection: boolean; as: 'served' } | { bySection: boolean; as: 'inline'; drawSvg: (dir: string) => DrawSvgPictures }): Promise<Drawing> => {
  const loaded = await loadBoard(deps.ctx, slug, version);
  stopIfAborted(job);
  const look = options.theme === 'dark' ? darkLook : lightLook;
  const laidOut = sheetsOf(loaded.board, options.what, look, { bySection: how.bySection });
  requireItems(loaded.board, options.what);
  const { sheets: built, parts } = await withParts(loaded, laidOut, look, job);
  const snapshots = snapshotsOf(loaded.board);
  const wanted = picturesOf(built.map((sheet) => sheet.scene), snapshots);
  const pictures = await loadPictures(loaded.files, wanted, { as: how.as, bytesMax: how.as === 'served' ? BOARD_MEDIA_BYTES_MAX : SVG_PICTURES_BYTES_MAX, stop: () => stopIfAborted(job), ...(parts === null ? {} : { parts: parts.svgs }), ...(how.as === 'inline' ? { drawSvg: how.drawSvg(loaded.dir) } : {}) });
  pictures.leftOut.missing += misnamedCount(loaded.board, built);
  const { fonts, missing } = await loadFonts(deps.fontsDir);
  const background = options.background === 'none' ? null : options.background === 'white' ? WHITE : look.background;
  return { loaded, sheets: built.map((sheet) => withSnapshots(sheet, snapshots, pictures.assets)), pictures, fonts, notes: [...(missing.length > 0 ? [BOARD_FONTS_SENTENCE] : []), ...leftOutNotes(pictures.leftOut)], background };
};

/** One sheet as our own page around its SVG, at `scale` px per board unit; checked before it is drawn. */
const sheetDocument = (drawing: Drawing, sheet: Sheet, scale: number): string => {
  const { pictures, fonts, background } = drawing;
  const served = new Set(pictures.resources.keys());
  const html = pictureDocument(sceneToSvg(sheet.scene, pictures.assets, fonts, { region: sheet.region, scale, background, served }), background);
  assertTrustedBoardDocument(html, served);
  return html;
};

const requireBrowser = (deps: PictureKindsDeps): string => {
  const browserPath = deps.browserPath();
  if (browserPath === null) throw new JobFailed('no-browser', NO_BROWSER_SENTENCE);
  return browserPath;
};

const render = (deps: BoardExportKindsDeps, drawing: Drawing, items: readonly RenderItem[], job: JobRun, delivery: Delivery, noun: string, bytesMax?: number): Promise<RenderRun> =>
  renderItems(deps, {
    // Only documents Design Chamber wrote are rendered: the folder is named for the browser profile, never read.
    src: { record: { path: drawing.loaded.dir }, design: { kind: 'page' }, source: createLiveFileSource(drawing.loaded.dir), live: false },
    items,
    job,
    delivery,
    browserPath: requireBrowser(deps),
    resources: drawing.pictures.resources,
    counted: items.length,
    ...(bytesMax !== undefined ? { bytesMax } : {}),
    progressLabel: (done, total) => `Exporting ${Math.min(done + 1, total)} of ${total} ${total === 1 ? noun : `${noun}s`}`,
  });

const endNotes = (run: RenderRun | null, delivery: Pick<Delivery, 'note'>, notMade: number, noun: string): string[] => [
  ...(run?.stoppedByBudget === true && notMade > 0 ? [`Stopped at ${EXPORT_JOB_BUDGET_MS / 60_000} minutes. ${notMade} ${noun}${notMade === 1 ? " wasn't" : "s weren't"} made.`] : []),
  ...(delivery.note !== null ? [delivery.note] : []),
];

const themeLabel = (options: BoardExportOptions): string => (options.theme === 'dark' ? 'Dark' : 'Light');

/** Several staged files in one ZIP, moved into place by the caller. */
const zipOf = async (delivery: Delivery, files: readonly { name: string; staged: string }[], job: JobRun): Promise<string> => {
  let total = 0;
  for (const file of files) total += (await stat(file.staged)).size;
  if (total > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
  const staged = await delivery.staged('board.zip');
  const sources: ZipSource[] = files.map((file) => ({
    name: file.name,
    read: () => {
      stopIfAborted(job);
      return readFile(file.staged);
    },
  }));
  const { bytes } = await saving(delivery, () => writeZipFile(staged, sources));
  if (bytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
  return staged;
};

const place = async (delivery: Delivery, staged: string, name: string, job: JobRun): Promise<{ path: string; bytes: number }> => {
  stopIfAborted(job);
  const bytes = (await stat(staged)).size;
  return { path: await delivery.place(staged, name), bytes };
};

// ---- PNG ----

const runPng = async (deps: BoardExportKindsDeps, slug: string, version: string | undefined, options: BoardExportOptions, job: JobRun): Promise<JobOutcome> => {
  requireBrowser(deps);
  const drawing = await draw(deps, slug, version, options, job, { bySection: false, as: 'served' });
  const { loaded, sheets, notes } = drawing;
  const wanted = options.scale ?? PNG_SCALE;
  const clear = drawing.background === null;
  const delivery = await deps.openDelivery();
  try {
    const sizes = sheets.map((sheet) => fitScale(sheet.region, wanted, { side: EXPORT_PICTURE_SIDE_MAX, pixels: EXPORT_PICTURE_PIXELS_MAX }));
    const items = sheets.map((sheet, index): RenderItem => {
      const { scale, width, height } = sizes[index] ?? { scale: 1, width: 1, height: 1 };
      // The page is as many CSS px as the picture has pixels, so any scale (4x, 0.3x) is one plain capture.
      const viewport = { id: `s${index}`, label: themeLabel(options), width, height };
      return {
        art: { file: `.dc/board-${index}.html`, screen: null, viewport, scale: 1, scheme: options.theme, ...(clear ? { transparent: true } : {}) },
        html: () => sheetDocument(drawing, sheet, scale),
        trusted: true,
        output: { kind: 'file', stagedName: `a${index}.png`, spec: { viewport, length: 'visible', deviceScale: 1, mode: 'picture', probe: null, ...(clear ? { alpha: true } : {}) } },
      };
    });
    const run = await render(deps, drawing, items, job, delivery, 'picture', EXPORT_FILE_BYTES_MAX);
    stopIfAborted(job);
    const made: { sheet: Sheet; index: number; staged: string }[] = [];
    const failed: JobFailure[] = [];
    sheets.forEach((sheet, index) => {
      const staged = (run.done.get(index) as ItemDone | undefined)?.staged ?? null;
      if (staged === null) failed.push({ screen: shown(sheet, index), viewport: themeLabel(options), reason: run.reasons.get(index) ?? "It couldn't be rendered." });
      else made.push({ sheet, index, staged });
    });
    const first = made[0];
    if (first === undefined) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
    for (const { sheet, index } of made) {
      const scale = sizes[index]?.scale ?? wanted;
      if (scale < wanted) notes.push(`${shown(sheet, index)} is too large for a picture at ${wanted}x, so it was made at ${scaleWords(scale)}.`);
    }
    notes.push(...endNotes(run, delivery, failed.length, 'picture'));
    if (sheets.length === 1) return { ...(await place(delivery, first.staged, `${oneFileStem(loaded, first.sheet)}.png`, job)), failed, notes };
    const names = entryNames(made.map((one) => one.sheet), '.png');
    const staged = await zipOf(delivery, made.map((one, at) => ({ name: names[at] ?? `picture-${at + 1}.png`, staged: one.staged })), job);
    return { ...(await place(delivery, staged, `${cleanFileStem(`${loaded.slug}${loaded.versionPart}-pictures`)}.zip`, job)), failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

/** "0.35x": two decimals, never rounded up to the size it is not. */
const scaleWords = (scale: number): string => `${Math.max(0.01, Math.floor(scale * 100) / 100)}x`;

// ---- PDF ----

/** Items of the pages in a whole-page PDF that no section's page shows: named in the notice, never dropped in silence. */
const looseItems = (sheets: readonly Sheet[], board: BoardFile): number => {
  let loose = 0;
  for (const page of board.pages) {
    const own = sheets.filter((sheet) => sheet.page === page.id);
    const boxes = own[0]?.boxes;
    if (boxes === undefined) continue;
    const drawn = new Set(own.flatMap((sheet) => sheet.scene.items.map((node) => node.id)));
    loose += page.items.filter((item) => boxes.has(item.id) && !drawn.has(item.id)).length;
  }
  return loose;
};

type PdfPage = { kind: 'board'; sheet: number; item: number } | { kind: 'comments'; sheet: number; item: number };

const runPdf = async (deps: BoardExportKindsDeps, slug: string, version: string | undefined, options: BoardExportOptions, job: JobRun): Promise<JobOutcome> => {
  requireBrowser(deps);
  // A PDF page has no transparency: no background prints on white.
  const drawing = await draw(deps, slug, version, options.background === 'none' ? { ...options, background: 'white' } : options, job, { bySection: true, as: 'served' });
  const { loaded, sheets, notes } = drawing;
  const { bySheet, outside } = options.includeComments === true ? commentsOnSheets(loaded.comments, sheets, (page) => hiddenOn(loaded.board, page)) : { bySheet: [] as SheetComments[], outside: 0 };
  const sizes = sheets.map((sheet) => fitScale(sheet.region, 1, { side: PDF_PAGE_CSS_PX_MAX, pixels: Number.POSITIVE_INFINITY }));
  const delivery = await deps.openDelivery();
  try {
    const items: RenderItem[] = [];
    const pages: PdfPage[] = [];
    sheets.forEach((sheet, index) => {
      const { scale, width, height } = sizes[index] ?? { scale: 1, width: 1, height: 1 };
      const viewport = { id: `s${index}`, label: themeLabel(options), width, height };
      pages.push({ kind: 'board', sheet: index, item: items.length });
      items.push({
        art: { file: `.dc/board-${index}.html`, screen: null, viewport, scale: 1, scheme: options.theme },
        html: () => sheetDocument(drawing, sheet, scale),
        trusted: true,
        output: { kind: 'file', stagedName: `p${items.length}.png`, spec: { viewport, length: 'visible', deviceScale: 1, mode: 'pdf', probe: null } },
      });
      const listed = bySheet[index]?.items ?? [];
      commentsPageHtml({ screenTitle: shown(sheet, index), viewportLabel: '', items: listed, place: 'page' }, COMMENTS_PAGE_WIDTH).forEach((html, part) => {
        const list = { id: `c${index}-${part}`, label: 'Comments', width: COMMENTS_PAGE_WIDTH, height: COMMENTS_PAGE_HEIGHT };
        pages.push({ kind: 'comments', sheet: index, item: items.length });
        items.push({
          art: { file: `.dc/comments-${index}-${part}.html`, screen: null, viewport: list, scale: 1 },
          html: () => html,
          output: { kind: 'file', stagedName: `p${items.length}.png`, spec: { viewport: list, length: 'full', deviceScale: 1, mode: 'pdf', probe: null } },
        });
      });
    });
    const run = await render(deps, drawing, items, job, delivery, 'page');
    stopIfAborted(job);
    if (!pages.some((page) => page.kind === 'board' && run.done.get(page.item)?.staged != null)) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
    const failed: JobFailure[] = [];
    const file = await delivery.staged('export.pdf');
    const handle = await saving(delivery, () => open(file, 'wx'));
    try {
      const writer = createPdfWriter(handle);
      for (const page of pages) {
        stopIfAborted(job);
        const sheet = sheets[page.sheet];
        const size = sizes[page.sheet];
        if (sheet === undefined || size === undefined) continue;
        const name = shown(sheet, page.sheet);
        const done = run.done.get(page.item);
        if (done?.staged == null || done.size === null) {
          if (page.kind === 'board') {
            failed.push({ screen: name, viewport: themeLabel(options), reason: run.reasons.get(page.item) ?? "It couldn't be rendered." });
            await writer.addPlaceholderPage({ cssWidth: size.width, cssHeight: size.height, bookmark: name, links: [], markers: [] }, `Couldn't draw ${name}`);
          } else await writer.addPlaceholderPage({ cssWidth: COMMENTS_PAGE_WIDTH, cssHeight: COMMENTS_PAGE_HEIGHT, bookmark: null, links: [], markers: [] }, `Couldn't list the comments on ${name}`);
          continue;
        }
        const comments = page.kind === 'board' ? bySheet[page.sheet] : undefined;
        await writer.addImagePage(
          { cssWidth: done.size.cssWidth, cssHeight: done.size.cssHeight, bookmark: page.kind === 'board' ? name : null, links: [], markers: comments === undefined ? [] : markersOf(comments, sheet.region, size.scale) },
          await readEncodedRows(done.staged),
        );
        await rm(done.staged, { force: true });
        if (writer.bytes() > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      }
      const { bytes } = await writer.finish(cleanLine(loaded.title, 200));
      if (bytes > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
    } catch (error) {
      throw asSaveFailure(error, delivery);
    } finally {
      await handle.close();
    }
    const loose = options.what.scope === 'page' || options.what.scope === 'pages' ? looseItems(sheets, loaded.board) : 0;
    if (loose > 0) notes.push(`${loose} ${loose === 1 ? "item isn't" : "items aren't"} in the PDF, because ${loose === 1 ? 'it is' : 'they are'} outside every section. Export a PNG to see the whole board page.`);
    if (outside > 0) notes.push(`${outside} ${outside === 1 ? "comment isn't" : "comments aren't"} in the PDF, because ${outside === 1 ? 'it is' : 'they are'} on a part of the board that isn't on any page.`);
    notes.push(...endNotes(run, delivery, failed.length, 'page'));
    const only = options.what.scope === 'section' || options.what.scope === 'selection' ? sheets[0] : options.what.scope === 'page' ? pageOf(loaded, options.what.page) : undefined;
    return { ...(await place(delivery, file, `${oneFileStem(loaded, only)}.pdf`, job)), failed, notes };
  } finally {
    await delivery.cleanup();
  }
};

/** A page's name for the file, when a PDF of one page has a sheet per section. */
const pageOf = (loaded: LoadedBoard, id: string): Sheet | undefined => {
  const page = loaded.board.pages.find((one) => one.id === id);
  return page === undefined ? undefined : { kind: 'page', page: id, title: page.title, region: { x: 0, y: 0, w: 1, h: 1 }, scene: { page: id, items: [], bounds: null, faces: [], unplaced: [] }, boxes: new Map() };
};

// ---- SVG ----

/** The SVG file around the writer's SVG; one that holds anything the writer never makes is refused, not saved. */
export const svgFileBytes = (svg: string): Buffer => {
  assertTrustedBoardDocument(svg);
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`, 'utf8');
};

const runSvg = async (deps: BoardExportKindsDeps, slug: string, version: string | undefined, options: BoardExportOptions, job: JobRun): Promise<JobOutcome> => {
  const delivery = await deps.openDelivery();
  try {
    const svgNotes: string[] = [];
    // The pictures of every sheet together stay within one file's cap, so a ZIP of pages is bounded too.
    const drawing = await draw(deps, slug, version, options, job, { bySection: false, as: 'inline', drawSvg: (dir) => svgPictureDrawer({ deps, job, delivery, dir, options, notes: svgNotes }) });
    const { loaded, sheets, pictures, fonts, notes, background } = drawing;
    notes.push(...svgNotes);
    const files: string[] = [];
    let total = 0;
    for (const [index, sheet] of sheets.entries()) {
      stopIfAborted(job);
      job.progress(index, sheets.length, `Exporting ${index + 1} of ${sheets.length} ${sheets.length === 1 ? 'file' : 'files'}`);
      const svg = sceneToSvg(sheet.scene, pictures.assets, fonts, { region: sheet.region, scale: options.scale ?? 1, background });
      const bytes = svgFileBytes(svg);
      total += bytes.length;
      if (total > EXPORT_FILE_BYTES_MAX) throw new PictureTooLarge('bytes');
      const file = await delivery.staged(`s${index}.svg`);
      await saving(delivery, async () => {
        const handle = await open(file, 'wx');
        try {
          await handle.writeFile(bytes);
        } finally {
          await handle.close();
        }
      });
      files.push(file);
    }
    notes.push(...endNotes(null, delivery, 0, 'file'));
    const [first] = files;
    if (first === undefined) throw new JobFailed('nothing-rendered', NOTHING_RENDERED_SENTENCE);
    if (files.length === 1) return { ...(await place(delivery, first, `${oneFileStem(loaded, sheets[0])}.svg`, job)), failed: [], notes };
    const names = entryNames(sheets, '.svg');
    const staged = await zipOf(delivery, files.map((file, at) => ({ name: names[at] ?? `page-${at + 1}.svg`, staged: file })), job);
    return { ...(await place(delivery, staged, `${cleanFileStem(`${loaded.slug}${loaded.versionPart}-svg`)}.zip`, job)), failed: [], notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- Board ZIP ----

const runZip = async (deps: BoardExportKindsDeps, slug: string, job: JobRun): Promise<JobOutcome> => {
  const loaded = await loadBoard(deps.ctx, slug, undefined);
  const { files, board, bytes, dir } = loaded;
  // board.json holds only the link, so whoever opens the ZIP elsewhere gets a still of each data part beside it.
  const stills = new Map<string, Buffer>();
  const refs = new Set(board.pages.flatMap((page) => visibleItems(page).flatMap((item) => (item.type === 'data-part' ? [String(item.ref)] : []))));
  if (refs.size > 0) {
    const { parts } = await withParts(loaded, sheetsOf(board, { scope: 'pages' }, lightLook, { bySection: false }), lightLook, job);
    for (const [name, svg] of parts?.svgs ?? []) {
      const ask = partAskOf(name);
      const rel = ask === null ? null : `parts/${ask.slug}/${ask.part}.svg`;
      if (rel !== null && !stills.has(rel)) stills.set(rel, Buffer.from(svg, 'utf8'));
    }
  }
  const delivery = await deps.openDelivery();
  try {
    const { sources, missing } = await boardZipSources({
      slug,
      dir,
      files,
      board,
      boardBytes: bytes,
      stills,
      onRead: (done, total) => {
        stopIfAborted(job);
        job.progress(done, total, `Adding ${done + 1} of ${total} ${total === 1 ? 'file' : 'files'}`);
      },
    });
    const staged = await delivery.staged('board.zip');
    try {
      await saving(delivery, () => writeZipFile(staged, sources));
    } catch (error) {
      throw error instanceof ZipError ? new ApiError('too-large', error.message) : error;
    }
    const left = missing();
    const notes = left > 0 ? [`${left} ${left === 1 ? "file the board uses isn't" : "files the board uses aren't"} in the ZIP: missing, or a link to somewhere else. Run Check to see which.`] : [];
    const undrawn = refs.size - stills.size;
    if (undrawn > 0) notes.push(`${undrawn} ${undrawn === 1 ? "data part isn't" : "data parts aren't"} in the ZIP as a picture: not found, too big or slow to draw, or past the first ${BOARD_PARTS_DRAWN_MAX}.`);
    notes.push(...endNotes(null, delivery, 0, 'file'));
    return { ...(await place(delivery, staged, `${cleanFileStem(slug)}.zip`, job)), failed: [], notes };
  } finally {
    await delivery.cleanup();
  }
};

// ---- the handlers ----

const WRONG_KIND = 'That is not this kind of export.';

type PictureBody = Extract<ExportJobBody, { kind: 'board-png' | 'board-pdf' | 'board-svg' }>;
type Runner = (deps: BoardExportKindsDeps, slug: string, version: string | undefined, options: BoardExportOptions, job: JobRun) => Promise<JobOutcome>;

/** Checks the board, the version and what is asked for before the job is queued; nothing is written. */
const pictureKind = (deps: BoardExportKindsDeps, kind: PictureBody['kind'], how: { browser: boolean; bySection: boolean; noun: string }, run: Runner): ExportKindHandler => ({
  lane: 'export',
  prepare: async (body) => {
    if (body.kind !== kind) throw new ApiError('bad-request', WRONG_KIND);
    // Safe: the check above, which TypeScript can't follow through a variable kind.
    const { version, options } = body as PictureBody;
    const { slug, title, board } = await loadBoard(deps.ctx, body.slug, version);
    const total = sheetCount(board, options.what, { bySection: how.bySection });
    requireItems(board, options.what);
    if (how.browser && deps.browserPath() === null) throw new ApiError('invalid', NO_BROWSER_SENTENCE);
    return prepared(title, total, `Waiting to export ${total} ${total === 1 ? how.noun : `${how.noun}s`}`, (job) => run(deps, slug, version, options, job));
  },
});

/** `board-png`, `board-pdf`, `board-svg` and `board-zip` for `createExportJobs` (over their "Not built yet." entries). */
export const createBoardExportKinds = (deps: BoardExportKindsDeps): Record<BoardWayOut, ExportKindHandler> => ({
  'board-png': pictureKind(deps, 'board-png', { browser: true, bySection: false, noun: 'picture' }, runPng),
  'board-pdf': pictureKind(deps, 'board-pdf', { browser: true, bySection: true, noun: 'page' }, runPdf),
  'board-svg': pictureKind(deps, 'board-svg', { browser: false, bySection: false, noun: 'file' }, runSvg),
  'board-zip': {
    lane: 'export',
    prepare: async (body) => {
      if (body.kind !== 'board-zip') throw new ApiError('bad-request', WRONG_KIND);
      const { slug, title } = await loadBoard(deps.ctx, body.slug, undefined);
      return prepared(title, 1, 'Waiting to make the Board ZIP', (job) => runZip(deps, slug, job));
    },
  },
});
