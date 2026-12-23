// One `dc look` run (documentation/specs/phase-4-agent-playbook.md C.3, C.4, C.5): read what to draw once,
// draw it offline with the check's renderer (every request but the document blocked, the check's CSP, the
// same probe and timeouts), and save pictures a model can read under `<dir>/.chamber/look/<runId>/`. It
// never writes check.json and never lists findings: at most five "seen while drawing" lines and notes.
//
// Agent text reaches the page only as call arguments (`InspectPage.callFunction`): the selector, the frame
// times. Every function declaration below is a constant. File names come from `createNamer` (targets.ts),
// every write from output.ts (`resolveInside`, temp then rename, `.chamber/look` refused when a link).

import path from 'node:path';

import { AREA_LABELS, cleanDetail } from '../../shared/checks.ts';
import {
  CHECK_ARTBOARDS_MAX,
  CHECK_ARTBOARD_TIMEOUT_MS,
  CHECK_DETAIL_MAX,
  CHECK_RUN_KEEP_MS,
  LOOK_RUN_BUDGET_MS,
  LOOK_RUNS_KEPT,
  LOOK_TARGETS_MAX,
  SYSTEM_CHECK_BOARD_TIMEOUT_MS,
  SYSTEM_CHECK_BOARD_WIDTHS,
} from '../../shared/limits.ts';
import { parseEntryKey } from '../../shared/system-board.ts';
import { buildSystemDetail } from '../../shared/system-json.ts';
import type { CheckFindingData, DesignJson, SystemArea, SystemDetail, Viewport } from '../../shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans, type WallRowPlan } from '../../shared/wall-rows.ts';
import { resolveWalls, screensOfWall, type WallsResolution } from '../../shared/walls.ts';
import { readLayoutFile } from '../layout-file.ts';
import { readDesignAt } from '../agent-read.ts';
import { BundleMissingEntry, BundleTooLarge, bundleDocument, createLiveFileSource, type FileSource } from '../bundle.ts';
import { assembleBoardHtml, bundleBoard, overlaySource, readProposalBoardSource } from '../systems/board-assemble.ts';
import { BOARD_ENTRY_FILE } from '../systems/board-html.ts';
import type { SystemStore } from '../systems/store.ts';
import { sanitizeBoardProbe } from '../check/board-analyze.ts';
import { checkBrowserArgs, launchOpenOptions, openCdp } from '../check/cdp.ts';
import { newRunId, cleanupLookRuns, createLookRunDir, ensureLookDir, removeLookRunDir, writeLookPng, type CheckOwner } from '../check/output.ts';
import { createCanvas, decodePng, drawScaled, encodeCanvasAsync, encodePng, PngStitchError, stitchSideBySide } from '../check/png-stitch.ts';
import { renderArtboards, type InspectPage, type InspectResult, type LoadedDocument, type PlannedArtboard, type RenderOutcome } from '../check/render.ts';
import { openCheckRun } from '../check/engine.ts';
import { loadSystemScreen } from '../check/system-run.ts';
import { planScreenArtboards } from '../check/system-screens.ts';
import { composeWallPicture, drawsWhole, planArrangedWallPicture, planWallPicture, WALL_PICTURE_BUDGET_MS, type BoardSource } from '../check/wall-picture.ts';
import { drawingsSvg } from '../drawings/picture.ts';
import type { LayoutJson } from '../../shared/layout-json.ts';
import { drawingFonts, drawingsDocument } from '../drawings/raster.ts';
import { readDrawingsFile } from '../drawings/read.ts';
import { placeWall, type PlacedWall } from '../wall-geometry.ts';
import {
  createNamer,
  LOOK_INVALID_SELECTOR,
  LOOK_MID_WRITE,
  LOOK_SCRIPT_MOTION,
  LOOK_SYSTEM_NEEDS_TARGET,
  LOOK_TOO_MANY_PICTURES,
  LOOK_TOO_MANY_TARGETS,
  lookBudgetSentence,
  lookNoBrowserSentence,
  lookNoMatchSentence,
  lookRowCutSentence,
  lookTilesSentence,
  NO_LOOK_OPTIONS,
  planDesignLook,
  type BoardWidth,
  type DesignWhat,
  type LookOptions,
  type LookScheme,
  type OpenHint,
  type RowJob,
  type WallJob,
  type SystemWhat,
} from './targets.ts';
import { createPictureBudget, elementRegion, overviewSize, planRowPictures, planTiles, ROW_PICTURE_GAP, type PictureBudget, type RowPicture, type TilePlan } from './tile-plan.ts';

// ---- what the run answers ----

/** The look can't run as asked (exit 2): the sentence says why and what to do. */
export class LookRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LookRefused';
  }
}

/** Ctrl-C or a shutdown: the run folder is removed, nothing half-done is kept. */
export class LookInterrupted extends Error {
  constructor() {
    super('The look was stopped before it finished, so no pictures were kept.');
    this.name = 'LookInterrupted';
  }
}

export type LookPicture = {
  path: string;
  /** The target as asked (`home`, `row:Plans`, `wall`, `components/button`, `screen:home`). */
  target: string;
  viewport: string | null;
  /** Document y of the picture's top and bottom (CSS px), or null for a row or the wall. */
  from: number | null;
  to: number | null;
  /** The animation time pictured, ms, or null. */
  frame: number | null;
  /** What it shows, in words: "home at Phone 390×844, 1 of 3, y 0 to 1,600". */
  shows: string;
};

export type LookResult = {
  title: string;
  what: 'page' | 'canvas' | 'system' | 'whiteboard' | 'data';
  pictures: LookPicture[];
  /** Script errors, blocked requests and dialogs seen while drawing: at most five. */
  seen: string[];
  /** Caps reached, targets that drew nothing, and what to do next. */
  notes: string[];
  /** After a wall overview: the rows, flows and screens to look at next, as targets. */
  next: string[];
  /** The run folder, or null when nothing was saved (it is then removed). */
  runDir: string | null;
};

export type LookCommon = {
  /** null = no browser found. */
  browserPath: string | null;
  probeSource: string;
  platform: NodeJS.Platform;
  isRoot: boolean;
  now: () => Date;
  signal?: AbortSignal;
  tmpdir?: string;
  /** Time limits; the defaults are the check's per-artboard timeout and `LOOK_RUN_BUDGET_MS`. Tests shorten them. */
  budgets?: { artboardMs?: number; runMs?: number };
  /** Test seam: replaces the render loop. */
  render?: typeof renderArtboards;
};

const SEEN_MAX = 5;
const NEXT_MAX = 20;
const BROWSER_START_MS = 20_000;

// ---- the functions the page runs: constants, given their values as arguments ----

/** The document's size, CSS px. */
export const DOC_SIZE_FUNCTION = `function () {
  var d = document.documentElement, b = document.body;
  return { width: Math.max(d.scrollWidth, b ? b.scrollWidth : 0), height: Math.max(d.scrollHeight, b ? b.scrollHeight : 0) };
}`;

/** The first element `selector` matches, its box in document px; `invalid` when the browser rejects the selector. */
export const ELEMENT_BOX_FUNCTION = `function (selector) {
  var found;
  try { found = document.querySelector(String(selector)); } catch (error) { return { state: 'invalid' }; }
  if (found === null) return { state: 'none' };
  var rect = found.getBoundingClientRect();
  return { state: 'ok', x: rect.left + window.scrollX, y: rect.top + window.scrollY, width: rect.width, height: rect.height };
}`;

/** Pause every CSS and Web Animation at `ms` and wait two frames; answers how many there were. */
export const SEEK_FUNCTION = `function (ms) {
  var all = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
  var at = Number(ms);
  for (var i = 0; i < all.length; i += 1) { try { all[i].pause(); all[i].currentTime = at; } catch (error) {} }
  return new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(function () { resolve(all.length); }); }); });
}`;

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** The page's answer to `DOC_SIZE_FUNCTION`, checked: page data, never trusted. */
export const docSizeOf = (value: unknown): { width: number; height: number } | null => {
  const rec = record(value);
  const width = finite(rec?.width);
  const height = finite(rec?.height);
  return width === null || height === null || width < 0 || height < 0 ? null : { width: Math.min(width, 100_000), height: Math.min(height, 1_000_000) };
};

/** The page's answer to `ELEMENT_BOX_FUNCTION`, checked. */
export const elementBoxOf = (value: unknown): { state: 'ok'; x: number; y: number; width: number; height: number } | { state: 'invalid' } | { state: 'none' } => {
  const rec = record(value);
  if (rec?.state === 'invalid') return { state: 'invalid' };
  if (rec?.state !== 'ok') return { state: 'none' };
  const x = finite(rec.x);
  const y = finite(rec.y);
  const width = finite(rec.width);
  const height = finite(rec.height);
  if (x === null || y === null || width === null || height === null) return { state: 'none' };
  return { state: 'ok', x, y, width: Math.max(0, width), height: Math.max(0, height) };
};

const px = (value: number): string => Math.round(value).toLocaleString('en-US');
const viewportText = (viewport: Viewport): string => `${viewport.label} ${viewport.width}×${viewport.height}`;

// ---- the run's space: its folder, its names, its pictures ----

export type Space = {
  /** The item folder the run belongs to. */
  dir: string;
  runId: string;
  runDir: string;
  pictures: LookPicture[];
  budget: PictureBudget;
  name: (parts: readonly string[]) => string;
  save: (name: string, bytes: Buffer, about: Omit<LookPicture, 'path'>) => Promise<void>;
};

export const openSpace = async (dir: string, now: Date, owner: CheckOwner): Promise<Space> => {
  const runId = newRunId(now);
  const runDir = await createLookRunDir(dir, runId, owner);
  const pictures: LookPicture[] = [];
  return {
    dir,
    runId,
    runDir,
    pictures,
    budget: createPictureBudget(),
    name: createNamer(),
    save: async (name, bytes, about) => {
      pictures.push({ path: await writeLookPng(dir, runId, name, bytes), ...about });
    },
  };
};

// ---- one view: tiles, an element close up, or frames ----

export type ViewContext = {
  /** What the text calls the view: "home at Phone 390×844". */
  label: string;
  target: string;
  /** Name parts before the tile or frame part. */
  stem: readonly string[];
  viewport: Viewport;
  options: LookOptions;
  space: Pick<Space, 'budget' | 'name' | 'save'>;
  notes: Set<string>;
};

const capture = async (page: InspectPage, plan: TilePlan, index: number): Promise<{ bytes: Buffer; y: number; height: number } | null> => {
  const tile = plan.tiles[index];
  if (tile === undefined) return null;
  await page.scrollTo(tile.y);
  const bytes = await page.capture({ x: tile.x, y: tile.y, width: tile.width, height: tile.height, scale: plan.scale, beyond: true });
  return { bytes, y: tile.y, height: tile.height };
};

/**
 * Picture one view on a settled page: the whole document (or the element `--element` names, close up) in
 * tiles from `--from`, or with `--frames` the first tile once per time with every animation paused there.
 */
export const lookAtView = async (page: InspectPage, ctx: ViewContext): Promise<void> => {
  const call = page.callFunction;
  if (call === undefined) throw new Error('This page cannot be asked for its size.');
  const { options, viewport, space } = ctx;
  const doc = docSizeOf(await call(DOC_SIZE_FUNCTION, [], { awaitPromise: false })) ?? { width: viewport.width, height: viewport.height };
  let region = { left: 0, top: 0, width: viewport.width, height: Math.max(1, doc.height) };
  let prefer: 1 | 2 = 1;
  let what = ctx.label;
  // With frames, everything is paused at the first time before the element is measured, so a moving box is measured still.
  if (options.frames !== null && options.frames[0] !== undefined) await call(SEEK_FUNCTION, [options.frames[0]], { awaitPromise: true });
  if (options.element !== null) {
    // The selector is an argument value: whatever it holds, it is never script.
    const found = elementBoxOf(await call(ELEMENT_BOX_FUNCTION, [options.element], { awaitPromise: false }));
    if (found.state === 'invalid') {
      ctx.notes.add(LOOK_INVALID_SELECTOR);
      return;
    }
    if (found.state === 'none') {
      ctx.notes.add(lookNoMatchSentence(ctx.target, options.element));
      return;
    }
    const box = elementRegion(found, { width: Math.max(doc.width, viewport.width), height: doc.height });
    region = { left: box.x, top: box.y, width: box.width, height: box.height };
    prefer = 2;
    what = `${ctx.label}, ${options.element} close up`;
  }
  const bottom = region.top + region.height;
  if (options.from !== null && options.from >= bottom) {
    ctx.notes.add(`${what} ends at y ${px(bottom)}, so --from ${options.from} shows nothing.`);
    return;
  }
  const plan = planTiles({ ...region, ...(options.from !== null ? { from: options.from } : {}), prefer });

  if (options.frames !== null) {
    let moving = false;
    for (const ms of options.frames) {
      if (!space.budget.take()) return;
      const count = finite(await call(SEEK_FUNCTION, [ms], { awaitPromise: true })) ?? 0;
      if (count > 0) moving = true;
      const shot = await capture(page, plan, 0);
      if (shot === null) return;
      await space.save(space.name([...ctx.stem, `f${ms}`]), shot.bytes, {
        target: ctx.target,
        viewport: viewport.id,
        from: shot.y,
        to: shot.y + shot.height,
        frame: ms,
        shows: `${what} at ${px(ms)} ms, y ${px(shot.y)} to ${px(shot.y + shot.height)}`,
      });
    }
    ctx.notes.add(LOOK_SCRIPT_MOTION);
    if (!moving) ctx.notes.add(`Nothing on ${ctx.target} was moving with CSS or Web Animations, so every frame looks the same.`);
    return;
  }
  for (let index = 0; index < plan.tiles.length; index += 1) {
    if (!space.budget.take()) return;
    const shot = await capture(page, plan, index);
    if (shot === null) return;
    await space.save(space.name(plan.total > 1 ? [...ctx.stem, `t${index + 1}`] : ctx.stem), shot.bytes, {
      target: ctx.target,
      viewport: viewport.id,
      from: shot.y,
      to: shot.y + shot.height,
      frame: null,
      shows: `${what}, ${index + 1} of ${plan.total}, y ${px(shot.y)} to ${px(shot.y + shot.height)}`,
    });
  }
  if (plan.next !== null) ctx.notes.add(lookTilesSentence(plan.tiles.length, plan.total, what, plan.next));
};

// ---- the render loop, shared by designs and systems ----

export type Step = {
  label: string;
  inspect: (page: InspectPage) => Promise<void>;
  /** Pictures this step would have made, for the "Stopped after 60 s" count. */
  planned: number;
};

/** Seen-while-drawing lines from the render's findings, in words, at most five. */
export const seenLines = (findings: readonly CheckFindingData[], labelOf: (key: string | null) => string): { seen: string[]; notes: string[] } => {
  const seen: string[] = [];
  const notes: string[] = [];
  for (const finding of findings) {
    const where = labelOf(finding.screen);
    const detail = finding.detail === undefined ? '' : ` "${cleanDetail(finding.detail, CHECK_DETAIL_MAX).replace(/"/g, "'")}"`;
    if (finding.code === 'console-error') seen.push(`Script error on ${where}:${detail}`);
    else if (finding.code === 'request-blocked') seen.push(`Blocked a request on ${where}:${detail}`);
    else if (finding.code === 'dialog-opened') seen.push(`${where} tried to open a dialog.`);
    else if (finding.code === 'render-timeout') notes.push(`${where} took too long to draw.`);
    else if (finding.code === 'render-failed') notes.push(`${where} couldn't be drawn${finding.detail === undefined ? '.' : `:${detail}`}`);
  }
  return { seen: [...new Set(seen)].slice(0, SEEN_MAX), notes };
};

export type LoopInput = LookCommon & {
  dir: string;
  workDir: string;
  steps: { art: PlannedArtboard; step: Step }[];
  loadDocument: (file: string) => Promise<LoadedDocument>;
  artboardMs: number;
  /** Time kept back after the loop (the wall's composition). */
  reserveMs: number;
};

export const runLoop = async (input: LoopInput, started: number): Promise<{ outcome: RenderOutcome; labelOf: (key: string | null) => string; planned: number }> => {
  const byArt = new Map(input.steps.map(({ art, step }) => [art, step] as const));
  const labels = new Map(input.steps.map(({ art, step }) => [art.screen ?? '', step.label] as const));
  const runMs = input.budgets?.runMs ?? LOOK_RUN_BUDGET_MS;
  const browserPath = input.browserPath ?? '';
  const outcome = await (input.render ?? renderArtboards)({
    openBrowser: (launch) =>
      openCdp(browserPath, checkBrowserArgs({ workDir: input.workDir, platform: input.platform, isRoot: input.isRoot, join: path.join }), launchOpenOptions(launch, BROWSER_START_MS)),
    deadlineAt: started + runMs - input.reserveMs,
    runBudgetMs: runMs - input.reserveMs,
    plan: input.steps.map(({ art }) => art),
    kind: 'page',
    loadDocument: input.loadDocument,
    probeSource: input.probeSource,
    knownExternal: new Set(),
    // Pictures are saved by each step itself (look names); the render loop's own slices are never asked for.
    savePng: async () => {
      throw new Error('A look saves its own pictures.');
    },
    inspect: async (page, art): Promise<InspectResult | null> => {
      const step = byArt.get(art);
      if (step === undefined) return null;
      await step.inspect(page);
      return { findings: [], docHeight: art.viewport.height, pngs: [] };
    },
    artboardTimeoutMs: input.artboardMs,
    ...(input.signal ? { signal: input.signal } : {}),
  });
  const notDrawn = outcome.notRendered > 0 ? input.steps.slice(input.steps.length - outcome.notRendered) : [];
  return { outcome, labelOf: (key) => labels.get(key ?? '') ?? 'the design', planned: notDrawn.reduce((sum, { step }) => sum + step.planned, 0) };
};

/** The end of every run: stop notes, the run folder kept or removed, old runs pruned. */
export const finishRun = async (input: { dir: string; owner: CheckOwner; space: Space; outcome: RenderOutcome; notPictured: number; runMs: number; signal?: AbortSignal; nowMs: number }): Promise<string[]> => {
  const { space, outcome } = input;
  const notes: string[] = [];
  if (input.signal?.aborted === true || outcome.stoppedBy === 'aborted') {
    await removeRun(space);
    throw new LookInterrupted();
  }
  if (outcome.unavailable) notes.push("This browser build can't be driven. Set another browser in Settings.");
  if (outcome.stoppedBy === 'budget') notes.push(lookBudgetSentence(Math.round(input.runMs / 1000), space.pictures.length, space.pictures.length + Math.max(1, input.notPictured)));
  else if (outcome.stoppedBy === 'failures') notes.push('The browser kept failing, so the look stopped early.');
  if (space.budget.refused) notes.push(LOOK_TOO_MANY_PICTURES);
  if (space.pictures.length === 0) await removeRun(space);
  await cleanupLookRuns(input.dir, space.pictures.length > 0 ? new Set([space.runId]) : new Set(), input.nowMs, LOOK_RUNS_KEPT, CHECK_RUN_KEEP_MS, input.owner);
  return notes;
};

/** Through real folders only: the agent may have swapped `.chamber` for a link while the run was going. */
const removeRun = (space: Space): Promise<void> => removeLookRunDir(space.dir, space.runId);

// ---- a design: page or canvas ----

export type DesignLookInput = LookCommon & {
  /** An existing, contained design folder (`resolveTarget`). */
  dir: string;
  slug: string;
  targets: readonly DesignWhat[];
  options: LookOptions;
  open: OpenHint | null;
};

/** One wall picture: its job, the rows and boards it draws, the boards drawn so far, its place in the call's pictures. */
type WallCapture = {
  job: WallJob;
  rows: WallRowPlan[];
  boards: { screen: string; viewport: Viewport; file: string }[];
  skipped: number;
  drawn: Map<string, Buffer>;
  granted: boolean | null;
  /** The wall as placed, when the user drew on it: the picture is then the wall as arranged, drawings on top. */
  placed: PlacedWall | null;
  drawings: Buffer | null;
};

/** The look's key and target text of a wall job: `wall` for the first wall, `wall:<id>` for one asked by id. */
const wallTargetOf = (job: WallJob): string => (job.id === undefined ? 'wall' : `wall:${job.id}`);

/** The user's arrangement; null when layout.json is absent, a link or unreadable. */
const layoutOf = async (dir: string): Promise<LayoutJson | null> => {
  const file = await readLayoutFile(dir).catch(() => null);
  return file?.kind === 'read' && file.parsed.state === 'ok' ? file.parsed.layout : null;
};

/** Each member's picture of a row, by index; a member that didn't draw stays absent. */
type RowCapture = { job: RowJob; picture: RowPicture; index: number; total: number; granted: boolean | null; boards: (Buffer | undefined)[] };

export const runDesignLook = async (input: DesignLookInput): Promise<LookResult> => {
  const started = Date.now();
  const { dir, slug } = input;
  // design.json is read once, at the start: a file the agent is writing right now is "try again".
  const read = await readDesignAt({ slug, dir, shown: dir }).catch(() => null);
  if (read === null || !read.readable) throw new LookRefused(LOOK_MID_WRITE);
  const design = read.design;
  const layout = design.kind === 'canvas' ? await layoutOf(dir) : null;
  const walls = resolveWalls(design, layout);
  const drawnFile = design.kind === 'canvas' ? await readDrawingsFile(dir) : null;
  const planned = planDesignLook({ slug, design, targets: input.targets, options: input.options, open: input.open, walls });
  if (!planned.ok) throw new LookRefused(planned.message);
  if (input.browserPath === null) throw new LookRefused(lookNoBrowserSentence(`dc check ${slug}`));

  const owner: CheckOwner = "This design's";
  const notes = new Set<string>(planned.notes);
  const next: string[] = [];
  // The look's own folders first, so a linked `.chamber` or `.chamber/look` is refused in the look's words.
  await ensureLookDir(dir, owner);
  const work = await openCheckRun(dir, { now: input.now, platform: input.platform, ...(input.tmpdir !== undefined ? { tmpdir: input.tmpdir } : {}), withRunDir: false, owner });
  const space = await openSpace(dir, input.now(), owner).catch(async (error: unknown) => {
    await work.close();
    throw error;
  });
  try {
    const steps: { art: PlannedArtboard; step: Step }[] = [];
    let counter = 0;
    const addStep = (file: string, viewport: Viewport, step: Step, scale?: number, transparent?: boolean): void => {
      counter += 1;
      steps.push({ art: { file, screen: `look-${counter}`, viewport, ...(input.options.scheme === 'dark' ? { scheme: 'dark' as const } : {}), ...(scale !== undefined ? { scale } : {}), ...(transparent === true ? { transparent } : {}) }, step });
    };
    /** Pages Design Chamber writes itself (a wall's drawings), by the name the step loads. */
    const own = new Map<string, string>();
    const rows: RowCapture[] = [];
    const wallCaptures: WallCapture[] = [];

    for (const job of planned.jobs) {
      if (job.kind === 'view') {
        const label = `${job.target} at ${viewportText(job.viewport)}`;
        addStep(job.file, job.viewport, {
          label,
          planned: input.options.frames?.length ?? 1,
          inspect: (page) => lookAtView(page, { label, target: job.target, stem: [job.target, job.viewport.id], viewport: job.viewport, options: input.options, space, notes }),
        });
      } else if (job.kind === 'row') {
        const rowPlan = planRowPictures({ count: job.members.length, cellWidth: job.viewport.width, cellHeight: job.viewport.height });
        if (rowPlan.total > rowPlan.pictures.length) {
          const firstHidden = job.members[rowPlan.pictures.at(-1)?.end ?? 0]?.id ?? '';
          notes.add(lookRowCutSentence(rowPlan.pictures.length, rowPlan.total, `${job.mark} "${job.name}"`, firstHidden));
        }
        for (const [pictureIndex, picture] of rowPlan.pictures.entries()) {
          const capture: RowCapture = { job, picture, index: pictureIndex, total: rowPlan.total, granted: null, boards: [] };
          rows.push(capture);
          for (let member = picture.start; member < picture.end; member += 1) {
            const one = job.members[member];
            if (one === undefined) continue;
            addStep(one.file, job.viewport, {
              label: `${one.id} in ${job.mark} "${job.name}" at ${viewportText(job.viewport)}`,
              planned: member === picture.start ? 1 : 0,
              inspect: async (page) => {
                // The picture's place in the call's twelve is taken when the first of its boards is drawn.
                capture.granted ??= space.budget.take();
                if (!capture.granted) return;
                await page.scrollTo(0);
                capture.boards[member - picture.start] = await page.capture({ x: 0, y: 0, width: picture.cropWidth, height: picture.cropHeight, beyond: true });
              },
            }, picture.scale);
          }
        }
      } else {
        // AD-C4: one wall's screens (the first wall for `wall`); a group never spans two walls.
        const wallId = job.id ?? walls.walls[0]?.id;
        const onWall = wallId === undefined ? design.screens : screensOfWall(design.screens, walls, wallId);
        const rowsOfWall = wallRowPlans(onWall, planWall(onWall, design.viewports, NO_CHOICES));
        // The boards the wall shows, in order: the plan asks for each one's source. A wall the user drew on is
        // placed as they arranged it, or the drawings would land on the wrong screens.
        const drawn = drawnFile?.state === 'ok' && wallId !== undefined ? placeWall(design, layout, wallId, NO_CHOICES, drawnFile.file) : null;
        const placed = drawn?.drawings != null ? drawn : null;
        const wanted: { screen: string; viewport: string }[] = [];
        const want = { viewports: design.viewports, sourceOf: (screen: string, viewport: string): BoardSource => (wanted.push({ screen, viewport }), { kind: 'not-checked' }) };
        const planOf = placed === null ? planWallPicture({ rows: rowsOfWall, ...want }) : planArrangedWallPicture({ placed, ...want });
        const boards: { screen: string; viewport: Viewport; file: string }[] = [];
        for (const want of wanted) {
          const screen = design.screens.find((candidate) => candidate.id === want.screen);
          const viewport = design.viewports.find((candidate) => candidate.id === want.viewport);
          if (screen === undefined || viewport === undefined || boards.some((board) => board.screen === want.screen && board.viewport.id === want.viewport)) continue;
          boards.push({ screen: screen.id, viewport, file: screen.file });
        }
        const capture: WallCapture = { job, rows: rowsOfWall, boards: boards.slice(0, CHECK_ARTBOARDS_MAX), skipped: Math.max(0, boards.length - CHECK_ARTBOARDS_MAX), drawn: new Map(), granted: null, placed, drawings: null };
        wallCaptures.push(capture);
        const drawnBox = 'error' in planOf ? undefined : planOf.items.find((item) => item.kind === 'drawings')?.box;
        if (!('error' in planOf) && drawnBox !== undefined && placed?.drawings != null) {
          const name = `.dc/drawings-${wallCaptures.length}.html`;
          own.set(name, drawingsDocument(drawingsSvg(placed.drawings, await drawingFonts(), { scale: planOf.scale })));
          // First of the wall's steps, so a short time budget never leaves the drawings out.
          addStep(name, { id: 'drawings', label: 'Drawings', width: drawnBox.width, height: drawnBox.height }, {
            label: 'the drawings on the wall',
            planned: 0,
            inspect: async (page) => {
              await page.evaluate('document.fonts.ready.then(() => true)', { awaitPromise: true });
              capture.drawings = await page.capture({ x: 0, y: 0, width: drawnBox.width, height: drawnBox.height });
            },
          }, undefined, true);
        }
        for (const [index, board] of capture.boards.entries()) {
          addStep(board.file, board.viewport, {
            label: `${board.screen} at ${viewportText(board.viewport)} on the wall`,
            planned: index === 0 ? 1 : 0,
            inspect: async (page) => {
              capture.granted ??= space.budget.take();
              if (!capture.granted) return;
              await page.scrollTo(0);
              capture.drawn.set(`${board.screen}|${board.viewport.id}`, await page.capture({ y: 0, height: board.viewport.height }));
            },
          });
        }
        if (capture.boards.length === 0) capture.granted ??= space.budget.take();
      }
    }

    // Documents bundled once each, as the check bundles them (export mode, the check's CSP when served).
    const source = createLiveFileSource(dir);
    const documents = new Map<string, Promise<LoadedDocument>>();
    const missing = new Set<string>();
    const loadDocument = (file: string): Promise<LoadedDocument> => {
      const ours = own.get(file);
      if (ours !== undefined) return Promise.resolve({ ok: true, html: ours, trusted: true });
      const known = documents.get(file);
      if (known !== undefined) return known;
      const loading = bundleDocument(source, file, { mode: 'export' }).then(
        (bundle): LoadedDocument => ({ ok: true, html: bundle.html }),
        (error: unknown): LoadedDocument => {
          if (error instanceof BundleTooLarge) return { ok: false, reason: 'too-large' };
          if (error instanceof BundleMissingEntry) {
            missing.add(file);
            return { ok: false, reason: 'missing' };
          }
          throw error;
        },
      );
      documents.set(file, loading);
      return loading;
    };

    const loop = await runLoop({ ...input, dir, workDir: work.workDir, steps, loadDocument, artboardMs: input.budgets?.artboardMs ?? CHECK_ARTBOARD_TIMEOUT_MS, reserveMs: WALL_PICTURE_BUDGET_MS * wallCaptures.length }, started);
    if (input.signal?.aborted !== true && loop.outcome.stoppedBy !== 'aborted') {
      // Rows: each granted picture stitched from its boards, a board that didn't draw shown as a blank.
      for (const row of rows) {
        if (row.granted !== true) continue;
        const { job, picture } = row;
        const cellWidth = Math.max(1, Math.ceil(picture.cropWidth * picture.scale));
        const cellHeight = Math.max(1, Math.ceil(picture.cropHeight * picture.scale));
        const boards: Buffer[] = [];
        const captions: string[] = [];
        for (let member = picture.start; member < picture.end; member += 1) {
          const one = job.members[member];
          if (one === undefined) continue;
          const title = drawsWhole(one.title) ? one.title : one.id;
          const drawn = row.boards[member - picture.start];
          boards.push(drawn ?? blankPng(cellWidth, cellHeight));
          captions.push(`${job.mark === 'flow' ? `${member + 1} · ` : ''}${title}${drawn === undefined ? ' (not drawn)' : ''}`);
        }
        try {
          const bytes = stitchSideBySide(boards, { gap: ROW_PICTURE_GAP, captions });
          const total = row.total;
          await space.save(space.name([job.mark, job.name, job.viewport.id, ...(row.total > 1 ? [`t${row.index + 1}`] : [])]), bytes, {
            target: `${job.mark}:${job.name}`,
            viewport: job.viewport.id,
            from: null,
            to: null,
            frame: null,
            shows: `${job.mark} "${job.name}" at ${viewportText(job.viewport)}, ${picture.end - picture.start === 1 ? `screen ${picture.start + 1}` : `screens ${picture.start + 1} to ${picture.end}`} of ${job.members.length}${total > 1 ? `, picture ${row.index + 1} of ${total}` : ''}, at ${Math.round(picture.scale * 100)}%`,
          });
        } catch (error) {
          if (!(error instanceof PngStitchError)) throw error;
          notes.add(`${job.mark} "${job.name}" couldn't be put together into one picture.`);
        }
      }
      // Each wall: the check's own picture of it, drawn down to the look's side cap, then what to look at next.
      for (const capture of wallCaptures) {
        if (capture.granted === true) await saveWallOverview(design, capture, space, notes, missing);
        if (capture.skipped > 0) notes.add(`The overview draws the first ${CHECK_ARTBOARDS_MAX} boards; ${capture.skipped} more show as not checked. Look at them by screen id, row or flow.`);
        next.push(...nextTargets(capture.rows));
      }
      // The other walls of the canvas, so the agent can see each one (AD-C4).
      if (wallCaptures.length > 0 && walls.walls.length > 1) {
        const shown = new Set(wallCaptures.map((capture) => capture.job.id ?? walls.walls[0]?.id));
        next.push(...walls.walls.filter((wall) => !shown.has(wall.id)).map((wall) => `wall:${wall.id} (${screensOfWall(design.screens, walls, wall.id).length} screens)`));
      }
    }
    // Pictures in the order the targets were asked for (rows are put together after the drawing).
    const order = new Map<string, number>();
    for (const [index, job] of planned.jobs.entries()) {
      const key = job.kind === 'view' ? job.target : job.kind === 'row' ? `${job.mark}:${job.name}` : wallTargetOf(job);
      if (!order.has(key)) order.set(key, index);
    }
    space.pictures.sort((a, b) => (order.get(a.target) ?? 0) - (order.get(b.target) ?? 0));
    const { seen, notes: drawNotes } = seenLines(loop.outcome.findings, loop.labelOf);
    for (const file of missing) notes.add(`${file} isn't written yet, so it wasn't drawn.`);
    for (const note of drawNotes) if (!/couldn't be drawn\.$/.test(note) || missing.size === 0) notes.add(note);
    const endNotes = await finishRun({ dir, owner, space, outcome: loop.outcome, notPictured: loop.planned, runMs: input.budgets?.runMs ?? LOOK_RUN_BUDGET_MS, ...(input.signal ? { signal: input.signal } : {}), nowMs: input.now().getTime() });
    return {
      title: design.title,
      what: design.kind,
      pictures: space.pictures,
      seen,
      notes: [...notes, ...endNotes],
      next: next.slice(0, NEXT_MAX),
      runDir: space.pictures.length > 0 ? space.runDir : null,
    };
  } catch (error) {
    if (!(error instanceof LookInterrupted)) await removeRunIfEmpty(space);
    throw error;
  } finally {
    await work.close();
  }
};

const removeRunIfEmpty = async (space: Space): Promise<void> => {
  if (space.pictures.length === 0) await removeRun(space);
};

/** A plain light grey picture for a board that didn't draw. */
const blankPng = (width: number, height: number): Buffer =>
  encodePng({ width, height, channels: 3, rows: Array.from({ length: height }, () => Buffer.alloc(width * 3, 0xe4)) });

/** The rows, flows and screens of the wall as look targets, in wall order. */
export const nextTargets = (rows: readonly WallRowPlan[]): string[] =>
  rows.map((row) => {
    switch (row.kind) {
      case 'flow':
        return `"flow:${row.row.name}" (${row.row.steps.length} steps at ${row.row.viewport.label})`;
      case 'row':
        return `"row:${row.row.name}" (${row.row.members.length} screens at ${row.row.viewport.label})`;
      case 'directions':
        return `${row.row.root.id} (with ${row.row.members.length} directions at ${row.row.viewport.label})`;
      default:
        return row.screen.id;
    }
  });

const saveWallOverview = async (
  design: DesignJson,
  capture: WallCapture,
  space: Space,
  notes: Set<string>,
  missing: ReadonlySet<string>,
): Promise<void> => {
  const boards = capture.drawn;
  const plan = capture;
  const sourceOf = (screen: string, viewport: string): BoardSource => {
    const key = `${screen}|${viewport}`;
    if (boards.has(key)) return { kind: 'png', rel: key };
    const file = design.screens.find((candidate) => candidate.id === screen)?.file;
    return file !== undefined && missing.has(file) ? { kind: 'not-written' } : { kind: 'not-checked' };
  };
  const picture = plan.placed === null ? planWallPicture({ rows: plan.rows, viewports: design.viewports, sourceOf }) : planArrangedWallPicture({ placed: plan.placed, viewports: design.viewports, sourceOf });
  if ('error' in picture) {
    notes.add('The wall is too large for one picture. Look at its rows, flows and screens instead.');
    return;
  }
  if (picture.items.some((item) => item.kind === 'drawings') && capture.drawings === null) notes.add("The drawings on the wall couldn't be drawn into the picture.");
  const composed = await composeWallPicture(picture, { readPng: async (rel) => boards.get(rel) ?? null, drawings: capture.drawings, deadlineAt: Date.now() + WALL_PICTURE_BUDGET_MS, clock: Date.now });
  if ('error' in composed) {
    notes.add('The wall overview ran out of time. Look at its rows, flows and screens instead.');
    return;
  }
  let bytes: Buffer = composed;
  const size = overviewSize(picture.width, picture.height);
  if (size.factor < 1) {
    const canvas = createCanvas(size.width, size.height, 0xf0);
    drawScaled(canvas, decodePng(composed), { x: 0, y: 0, width: size.width, height: size.height });
    bytes = await encodeCanvasAsync(canvas);
  }
  const target = wallTargetOf(capture.job);
  await space.save(capture.job.id === undefined ? 'wall.png' : space.name(['wall', capture.job.id]), bytes, {
    target,
    viewport: null,
    from: null,
    to: null,
    frame: null,
    shows: `${capture.job.id === undefined ? 'the whole wall' : `the wall ${capture.job.id}`} as the user sees it, boards at ${Math.max(1, Math.round(picture.scale * size.factor * 100))}%: for the layout, not the words`,
  });
};

// ---- a design system ----

export type SystemLookInput = LookCommon & {
  store: Pick<SystemStore, 'get' | 'dir' | 'filesDir' | 'readState'>;
  id: string;
  targets: readonly SystemWhat[];
  width: BoardWidth | null;
  scheme: LookScheme | null;
};

const targetText = (what: SystemWhat): string => (what.kind === 'area' ? what.area : what.kind === 'entry' ? `${what.area}/${what.id}` : `screen:${what.id}`);

/** The entries of one area on the drawn board: items whose middle sits inside the area's band. */
const entriesIn = (probe: NonNullable<ReturnType<typeof sanitizeBoardProbe>>, area: SystemArea): { id: string; box: { x: number; y: number; width: number; height: number } }[] => {
  const band = probe.areas.find((candidate) => candidate.area === area);
  if (band === undefined) return [];
  const out: { id: string; box: { x: number; y: number; width: number; height: number } }[] = [];
  for (const item of probe.items) {
    const key = parseEntryKey(item.entry);
    const middle = item.box.y + item.box.h / 2;
    if (key === null || key.key === '' || middle < band.top || middle >= band.top + band.height) continue;
    out.push({ id: key.key.replace(/^--/, ''), box: { x: item.box.x, y: item.box.y, width: item.box.w, height: item.box.h } });
  }
  return out;
};

export const runSystemLook = async (input: SystemLookInput): Promise<LookResult> => {
  const started = Date.now();
  if (input.targets.length === 0) throw new LookRefused(LOOK_SYSTEM_NEEDS_TARGET);
  if (input.targets.length > LOOK_TARGETS_MAX) throw new LookRefused(LOOK_TOO_MANY_TARGETS);
  const source = await input.store.get(input.id);
  const detail = buildSystemDetail(source);
  // As the check: a repo-backed system with a waiting proposal is drawn from the proposal.
  const proposal = detail.home.kind === 'repo' ? await readProposalBoardSource(input.store, input.id) : null;
  const drawDetail: SystemDetail = proposal === null ? detail : proposal.detail;
  const drawSource: FileSource = proposal === null ? createLiveFileSource(await input.store.filesDir(input.id)) : proposal.source;
  const scheme: LookScheme = input.scheme ?? 'light';
  const pass = SYSTEM_CHECK_BOARD_WIDTHS.find((width) => width.id === (input.width ?? 'wide')) ?? SYSTEM_CHECK_BOARD_WIDTHS[0];
  const targets = [...new Map(input.targets.map((what) => [targetText(what), what] as const)).values()];

  // System screens are known from system.json: an unknown one refuses the call before anything is drawn.
  const screenIds = drawDetail.screens.map((screen) => screen.id);
  for (const what of targets) {
    if (what.kind !== 'screen') continue;
    const problem = drawDetail.screens.find((screen) => screen.id === what.id)?.problem ?? null;
    if (problem !== null) throw new LookRefused(`The screen "${what.id}" can't be drawn: ${cleanDetail(problem, CHECK_DETAIL_MAX)}`);
    if (!screenIds.includes(what.id)) {
      throw new LookRefused(screenIds.length === 0 ? `No screen "${what.id}". This design system has no screens.` : `No screen "${what.id}". Screens: ${screenIds.slice(0, 20).join(', ')}${screenIds.length > 20 ? ` and ${screenIds.length - 20} more` : ''}.`);
    }
  }
  if (input.browserPath === null) throw new LookRefused(lookNoBrowserSentence(`dc check --system ${input.id}`));

  const systemDir = await input.store.dir(input.id);
  const owner: CheckOwner = "This design system's";
  const notes = new Set<string>();
  await ensureLookDir(systemDir, owner);
  const work = await openCheckRun(systemDir, { now: input.now, platform: input.platform, ...(input.tmpdir !== undefined ? { tmpdir: input.tmpdir } : {}), withRunDir: false, owner });
  const space = await openSpace(systemDir, input.now(), owner).catch(async (error: unknown) => {
    await work.close();
    throw error;
  });
  try {
    const steps: { art: PlannedArtboard; step: Step }[] = [];
    const boardTargets = targets.filter((what): what is Exclude<SystemWhat, { kind: 'screen' }> => what.kind !== 'screen');
    const passLabel = `${pass.id} board${scheme === 'dark' ? ', dark' : ''}`;
    const documents = new Map<string, Promise<LoadedDocument>>();
    if (boardTargets.length > 0) {
      const viewport: Viewport = { id: pass.id, label: pass.label, width: pass.width, height: pass.height };
      documents.set(
        BOARD_ENTRY_FILE,
        assembleBoardHtml(drawDetail, drawSource, scheme, { eager: true })
          .then(async (assembled) => ({ ok: true as const, html: (await bundleBoard(drawDetail, drawSource, scheme, assembled, { eager: true, mode: 'export' })).result.html }))
          .catch((error: unknown): LoadedDocument => {
            if (error instanceof BundleTooLarge) return { ok: false, reason: 'too-large' };
            throw error;
          }),
      );
      steps.push({
        art: { file: BOARD_ENTRY_FILE, screen: 'look-board', viewport, ...(scheme === 'dark' ? { scheme: 'dark' as const } : {}) },
        step: {
          label: `the ${passLabel}`,
          planned: boardTargets.length,
          inspect: async (page) => {
            const probe = sanitizeBoardProbe(await page.evaluate(`${input.probeSource};__dcProbe.collectBoard()`, { awaitPromise: false }));
            if (probe === null) {
              notes.add('The board could not be measured, so nothing on it was pictured.');
              return;
            }
            for (const what of boardTargets) {
              const label = AREA_LABELS[what.area];
              const band = probe.areas.find((candidate) => candidate.area === what.area);
              if (band === undefined) {
                notes.add(`The ${passLabel} has no ${label} area.`);
                continue;
              }
              let plan: TilePlan;
              let shows: string;
              let stem: string[];
              if (what.kind === 'area') {
                plan = planTiles({ left: 0, top: band.top, width: pass.width, height: Math.max(1, band.height), tileHeight: pass.height });
                shows = `${label} on the ${passLabel}`;
                stem = [what.area, pass.id, ...(scheme === 'dark' ? ['dark'] : [])];
              } else {
                const entries = entriesIn(probe, what.area);
                const entry = entries.find((candidate) => candidate.id === what.id);
                if (entry === undefined) {
                  const ids = [...new Set(entries.map((candidate) => candidate.id))];
                  notes.add(ids.length === 0 ? `No entry "${what.id}" in ${label}.` : `No entry "${what.id}" in ${label}. Entries: ${ids.slice(0, 20).join(', ')}${ids.length > 20 ? ` and ${ids.length - 20} more` : ''}.`);
                  continue;
                }
                const region = elementRegion(entry.box, { width: pass.width, height: probe.scrollHeight });
                plan = planTiles({ left: region.x, top: region.y, width: region.width, height: region.height, tileHeight: pass.height });
                shows = `${label} entry ${what.id} on the ${passLabel}`;
                stem = [what.area, what.id, pass.id, ...(scheme === 'dark' ? ['dark'] : [])];
              }
              for (let index = 0; index < plan.tiles.length; index += 1) {
                if (!space.budget.take()) return;
                const shot = await capture(page, plan, index);
                if (shot === null) break;
                await space.save(space.name(plan.total > 1 ? [...stem, `t${index + 1}`] : stem), shot.bytes, {
                  target: targetText(what),
                  viewport: pass.id,
                  from: shot.y,
                  to: shot.y + shot.height,
                  frame: null,
                  shows: `${shows}, ${index + 1} of ${plan.total}, y ${px(shot.y)} to ${px(shot.y + shot.height)}`,
                });
              }
              if (plan.next !== null) notes.add(`Showing ${plan.tiles.length} of ${plan.total} pictures of ${label}; look at one entry with ${what.area}/<entry id>.`);
            }
          },
        },
      });
    }
    // System screens: the check's own plan and loader, then the same tiles as a design screen.
    const screenTargets = targets.filter((what): what is Extract<SystemWhat, { kind: 'screen' }> => what.kind === 'screen');
    const screenPlan = planScreenArtboards(drawDetail, { only: screenTargets.map((what) => what.id), schemes: [scheme] });
    for (const art of screenPlan.plan) {
      const id = art.screen ?? 'screen';
      const label = `screen ${id} at ${viewportText(art.viewport)}`;
      const key = `look-${steps.length + 1}`;
      steps.push({
        art: { ...art, screen: key },
        step: { label, planned: 1, inspect: (page) => lookAtView(page, { label, target: `screen:${id}`, stem: ['screen', id, art.viewport.id], viewport: art.viewport, options: NO_LOOK_OPTIONS, space, notes }) },
      });
    }
    if (screenPlan.overLimit.length > 0) notes.add(`${screenPlan.overLimit.length} more sizes of these screens weren't drawn. Look at fewer screens at a time.`);
    const loadDocument = (file: string): Promise<LoadedDocument> => {
      const known = documents.get(file);
      if (known !== undefined) return known;
      const loading = loadSystemScreen(drawSource, file);
      documents.set(file, loading);
      return loading;
    };
    const hasBoard = boardTargets.length > 0;
    const loop = await runLoop({ ...input, dir: systemDir, workDir: work.workDir, steps, loadDocument, artboardMs: input.budgets?.artboardMs ?? (hasBoard ? SYSTEM_CHECK_BOARD_TIMEOUT_MS : CHECK_ARTBOARD_TIMEOUT_MS), reserveMs: 0 }, started);
    const order = new Map(targets.map((what, index) => [targetText(what), index] as const));
    space.pictures.sort((a, b) => (order.get(a.target) ?? 0) - (order.get(b.target) ?? 0));
    const { seen, notes: drawNotes } = seenLines(loop.outcome.findings, loop.labelOf);
    for (const note of drawNotes) notes.add(note);
    const endNotes = await finishRun({ dir: systemDir, owner, space, outcome: loop.outcome, notPictured: loop.planned, runMs: input.budgets?.runMs ?? LOOK_RUN_BUDGET_MS, ...(input.signal ? { signal: input.signal } : {}), nowMs: input.now().getTime() });
    return { title: detail.name, what: 'system', pictures: space.pictures, seen, notes: [...notes, ...endNotes], next: [], runDir: space.pictures.length > 0 ? space.runDir : null };
  } catch (error) {
    if (!(error instanceof LookInterrupted)) await removeRunIfEmpty(space);
    throw error;
  } finally {
    await work.close();
  }
};
