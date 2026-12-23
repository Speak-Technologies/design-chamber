// One design check, end to end (documentation/specs/agent-render-and-check.md §4): static
// checks, then (when a browser exists and the caller wants it) rendering, then the report and its
// PNGs on disk. The CLI and the service's "Check rendering" job both call `runCheck`.

import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ARTIFACT_JSON_MAX_BYTES, CHECK_ARTBOARDS_MAX, CHECK_STATIC_BUDGET_MS, DRAWINGS_FILE, VIEWPORT_ID_PATTERN } from '../../shared/limits.ts';
import type { ArtboardCheck, CheckBrowser, CheckFindingData, CheckReport, CheckReportKind, DesignJson, RenderCheckState, Viewport } from '../../shared/types.ts';
import { ARTIFACT_JSON_FILE, type ArtifactTypeId, type LookPart } from '../../shared/artifact-types.ts';
import { readPlainBounded } from '../root.ts';
import type { ArtifactAdapter, CheckAdapter } from '../artifacts/registry.ts';
import { NO_CHOICES, planWall, wallRowPlans } from '../../shared/wall-rows.ts';
import { BundleMissingEntry, BundleTooLarge, bundleDocument, createLiveFileSource } from '../bundle.ts';
import { resolvePlainTarget } from '../paths.ts';
import { removeStaleWorkDirs, thumbWorkParent } from '../thumbnails.ts';
import { checkBrowserArgs, launchOpenOptions, openCdp, type OpenBrowserOptions } from './cdp.ts';
import {
  cleanupRuns,
  createRunDir,
  ensureChamberDir,
  newRunId,
  pngNames,
  pngRelOf,
  pngStem,
  removeRunDir,
  removeRunFile,
  reportPathOf,
  writeCheckReport,
  writePng,
  type CheckOwner,
} from './output.ts';
import { CHECK_RUN_DEADLINE_MS, renderArtboards, type LoadedDocument, type PlannedArtboard } from './render.ts';
import { entryKeyOf, runStaticChecks, type StaticRun } from './static.ts';
import { composeWallPicture, planArrangedWallPicture, planWallPicture, WALL_PICTURE_BUDGET_MS, WALL_PICTURE_FILE, WALL_PICTURE_SOURCE_BYTES_MAX, wallPictureFileOf, type BoardSource } from './wall-picture.ts';
import { resolveWalls, screensOfWall, type ResolvedWall } from '../../shared/walls.ts';
import type { LayoutJson } from '../../shared/layout-json.ts';
import { arrangedWidthOf } from '../../shared/sizes.ts';
import { placeWall } from '../wall-geometry.ts';
import { drawingsSvg } from '../drawings/picture.ts';
import { drawingFonts, rasterDrawings } from '../drawings/raster.ts';
import { normalizeExternalUrl } from '../../shared/checks.ts';

const WORK_PREFIX = 'dc-check-';
const BROWSER_START_MS = 20_000;

/** The caller asked for something this design cannot do (an unknown screen). Exit 2 in the CLI. */
export class CheckUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckUsageError';
  }
}

/** The run was stopped (Ctrl-C, shutdown) before it finished: no report is written, so nothing half-done reads as a result. */
export class CheckInterrupted extends Error {
  constructor() {
    super('The check was interrupted, so no report was saved.');
    this.name = 'CheckInterrupted';
  }
}

/** Basename class of a browser path: never the path itself (it can hold a user name). */
export const browserClassOf = (browserPath: string): CheckBrowser => {
  const name = browserPath.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (name.includes('msedge') || name.includes('edge')) return 'msedge';
  if (name.includes('brave')) return 'brave';
  if (name.includes('chromium')) return 'chromium';
  if (name.includes('chrome')) return 'chrome';
  return 'other';
};

/**
 * Artboards in wall order: a canvas lists each screen that has a file, at the viewports it
 * shows; a page lists `index.html` at every viewport. `only` keeps the named screens.
 * Phase 4 sizes (WP-C4, playbook C.2): a print size renders with print styles (one picture per
 * page), and a responsive board the user dragged to another width (`layout`) is pictured again at
 * that width, right after its own artboard, inside the same artboard limit.
 */
export const planArtboards = (input: { design: DesignJson; entries: StaticRun['entries']; only?: readonly string[]; layout?: LayoutJson | null }): PlannedArtboard[] => {
  const { design, entries } = input;
  const at = (file: string, screen: string | null, viewport: Viewport): PlannedArtboard => ({ file, screen, viewport, ...(viewport.kind === 'print' ? { media: 'print' as const } : {}) });
  if (design.kind === 'page') {
    const entry = entries[0];
    return entry === undefined ? [] : design.viewports.map((viewport) => at(entry.rel, null, viewport));
  }
  const plan: PlannedArtboard[] = [];
  for (const screen of design.screens) {
    if (input.only !== undefined && !input.only.includes(screen.id)) continue;
    if (!entries.some((entry) => entry.rel === screen.file)) continue;
    const shown: Viewport[] = screen.viewports === undefined ? design.viewports : design.viewports.filter((viewport) => screen.viewports?.includes(viewport.id));
    for (const viewport of shown) {
      plan.push(at(screen.file, screen.id, viewport));
      const arranged = arrangedWidthOf(input.layout ?? null, screen.id, viewport);
      if (arranged !== null) plan.push({ file: screen.file, screen: screen.id, viewport: { ...viewport, width: arranged }, arranged });
    }
  }
  return plan;
};

/**
 * One run's artboards: the first `CHECK_ARTBOARDS_MAX` in wall order, or with `fromScreen` the next
 * `CHECK_ARTBOARDS_MAX` from that screen's first artboard (empty when the screen has none to draw).
 */
export const batchOf = (planned: readonly PlannedArtboard[], fromScreen: string | null): PlannedArtboard[] => {
  const start = fromScreen === null ? 0 : planned.findIndex((artboard) => artboard.screen === fromScreen);
  return start < 0 ? [] : planned.slice(start, start + CHECK_ARTBOARDS_MAX);
};

/**
 * The render-run plumbing a design check and a system check share (§B.3): the contained `.chamber/`
 * folders, the throwaway browser profile, the run id and folder, PNG writing with unique names, the
 * interrupt refusal, orphan and old-run cleanup. Everything written lands inside `dir/.chamber/`,
 * only through output.ts. The caller writes its own report last and calls `finish` with the relative
 * paths the report names; `close` removes the profile even when the run threw.
 */
export type CheckRunSpace = {
  runId: string;
  workDir: string;
  savePng: (art: PlannedArtboard, slice: number, slices: number, bytes: Buffer, label?: string) => Promise<string>;
  /** Save a named picture (the wall) into the run folder, recorded like `savePng` so `finish` keeps or drops it. */
  savePicture: (name: string, bytes: Buffer) => Promise<string>;
  /** When the run was stopped: remove its folder and throw `CheckInterrupted` (the previous report stays). */
  checkAborted: (aborted: boolean) => Promise<void>;
  /** Keep only the PNGs the report names: drop orphans, remove an empty run folder, clean old runs. */
  finish: (keptRels: readonly string[], nowMs: number) => Promise<void>;
  close: () => Promise<void>;
};

export const openCheckRun = async (
  dir: string,
  input: { now: () => Date; platform: NodeJS.Platform; tmpdir?: string; withRunDir: boolean; owner?: CheckOwner },
): Promise<CheckRunSpace> => {
  await ensureChamberDir(dir, input.owner);
  const parent = thumbWorkParent(input.platform, dir, input.tmpdir ?? os.tmpdir());
  if (parent !== (input.tmpdir ?? os.tmpdir())) await removeStaleWorkDirs(parent, WORK_PREFIX);
  const workDir = await mkdtemp(path.join(parent, WORK_PREFIX));
  const runId = newRunId(input.now());
  const stems: string[] = [];
  /** Every file written, including slices of an artboard that failed afterwards. */
  const written: string[] = [];
  try {
    if (input.withRunDir) await createRunDir(dir, runId, input.owner);
  } catch (error) {
    await rm(workDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
  return {
    runId,
    workDir,
    savePng: async (art, slice, slices, bytes, label) => {
      // An arranged responsive width is its own picture: `home@web-1104.png` beside `home@web.png`.
      const viewport = art.arranged === undefined ? art.viewport.id : `${art.viewport.id}-${art.arranged}`;
      stems.push(pngStem({ screen: art.screen, viewport, slice, slices, ...(label !== undefined ? { label } : {}) }));
      const name = pngNames(stems).at(-1) ?? 'artboard.png';
      written.push(await writePng(dir, runId, name, bytes));
      return pngRelOf(runId, name);
    },
    savePicture: async (name, bytes) => {
      const file = await writePng(dir, runId, name, bytes);
      written.push(file);
      return file;
    },
    // Removals go through output.ts, which follows no link: the agent may swap `.chamber` for one while the run is going.
    checkAborted: async (aborted) => {
      if (!aborted) return;
      await removeRunDir(dir, runId);
      throw new CheckInterrupted();
    },
    finish: async (keptRels, nowMs) => {
      const pngs = keptRels.map((rel) => path.join(dir, ...rel.split('/')));
      // Every file written sits directly in the run folder, so its name is all the removal needs.
      for (const orphan of written.filter((file) => !pngs.includes(file))) await removeRunFile(dir, runId, path.basename(orphan));
      if (pngs.length === 0) await removeRunDir(dir, runId);
      await cleanupRuns(dir, pngs.length > 0 ? new Set([runId]) : new Set(), nowMs);
    },
    close: () => rm(workDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined),
  };
};

export type RunCheckInput = {
  /** An existing, contained design folder. */
  designDir: string;
  slug: string;
  /** Canvas only: check just these screens. */
  screens?: string[];
  /** Canvas only: the next batch, from this screen's first artboard in wall order (playbook C.3). */
  fromScreen?: string;
  /**
   * Canvas only (AD-C4): check just the screens this wall shows (an id, else a name ignoring case) and
   * save its picture as `wall-<id>.png`. Without it every screen is checked and `wall.png` is the first wall.
   */
  wall?: string;
  /** Files only: no browser, nothing written. */
  staticOnly?: boolean;
  tool: 'cli' | 'service';
  /** `null` = no browser found. */
  browserPath: string | null;
  probeSource: string;
  platform: NodeJS.Platform;
  isRoot: boolean;
  now: () => Date;
  signal?: AbortSignal;
  /** Where throwaway profiles go on Windows and macOS. */
  tmpdir?: string;
  /** Time limits; the defaults are `CHECK_ARTBOARD_TIMEOUT_MS` and `CHECK_RUN_BUDGET_MS`. Tests shorten them. */
  budgets?: { artboardMs?: number; runMs?: number };
  /** Test seam: replaces the render loop (so a test can see what the engine hands it). */
  render?: typeof renderArtboards;
  /** Test seam: replaces the wall-picture plan (a legal design never overflows the bounds, so this forces `too-large`). */
  picturePlan?: typeof planWallPicture;
};

export type RunCheckResult = {
  report: CheckReport;
  /** Absolute `check.json`, or `null` when nothing was written (`staticOnly`). */
  reportPath: string | null;
  /** Absolute PNG paths of this run, in artboard order (the wall picture is separate, below). */
  pngs: string[];
  /**
   * The wall picture's absolute path and whether its labels are small, or null when none was made. On a canvas
   * with several walls: the pictured wall's name and the other walls' ids (AD-C4).
   */
  wall: { path: string; small: boolean; name?: string; others?: string[] } | null;
  design: DesignJson;
  entryCount: number;
  /** When artboards were left for another run: how many this run drew of how many, the screen to start the next batch from, and the wall checked. */
  batch: { drawn: number; total: number; next: string; wall?: string } | null;
};

const unavailableRender = (keys: StaticRun['keys'], planned: number): NonNullable<CheckReport['render']> => ({
  state: 'unavailable',
  browser: null,
  keys,
  artboards: [],
  skipped: planned,
  findings: [{ code: 'browser-missing', file: null, screen: null, viewport: null }],
});

export const runCheck = async (input: RunCheckInput): Promise<RunCheckResult> => {
  // The whole check (static pass, launches, artboards, restart) must end before the tool's kill; the clock starts here.
  const deadlineAt = Date.now() + CHECK_RUN_DEADLINE_MS;
  const { designDir } = input;
  const staticRun = await runStaticChecks(designDir, CHECK_STATIC_BUDGET_MS);
  const { design, kind } = staticRun;
  const base = { version: 1 as const, slug: input.slug, kind, createdAt: input.now().toISOString(), tool: input.tool, static: { findings: staticRun.findings } };
  let batch: RunCheckResult['batch'] = null;
  const done = (report: CheckReport, reportPath: string | null, pngs: string[], wall: RunCheckResult['wall']): RunCheckResult => ({ report, reportPath, pngs, wall, design, entryCount: staticRun.entries.length, batch });

  const picked = [...(input.screens ?? []), ...(input.fromScreen !== undefined ? [input.fromScreen] : [])];
  if (input.screens !== undefined || input.fromScreen !== undefined) {
    if (kind === 'page') throw new CheckUsageError('This design is a page, so it has no screens to pick.');
    for (const id of picked) {
      if (!design.screens.some((screen) => screen.id === id)) throw new CheckUsageError(`There is no screen "${id}" in this design.`);
    }
  }
  // AD-C4: the wall the run is about (the asked one, else the first), and the screens it shows.
  const walls = resolveWalls(design, staticRun.layout);
  let asked: ResolvedWall | null = null;
  if (input.wall !== undefined) {
    if (kind === 'page') throw new CheckUsageError('This design is a page, so it has no walls to pick.');
    const wanted = input.wall.toLowerCase();
    asked = walls.walls.find((wall) => wall.id === input.wall) ?? walls.walls.find((wall) => wall.name.toLowerCase() === wanted) ?? null;
    if (asked === null) throw new CheckUsageError(`There is no wall "${input.wall}" in this design.`);
    const onWall = new Set(screensOfWall(design.screens, walls, asked.id).map((screen) => screen.id));
    for (const id of picked) {
      if (!onWall.has(id)) throw new CheckUsageError(`The screen "${id}" isn't on the wall "${asked.name}".`);
    }
  }
  const pictureWall = asked ?? walls.walls[0] ?? null;
  const wallScreens = pictureWall === null ? design.screens : screensOfWall(design.screens, walls, pictureWall.id);
  if (input.staticOnly === true) return done({ ...base, render: null }, null, [], null);

  const only = asked === null ? input.screens : (input.screens ?? wallScreens.map((screen) => screen.id));
  const planned = planArtboards({ design, entries: staticRun.entries, layout: staticRun.layout, ...(only ? { only } : {}) });
  const plan = batchOf(planned, input.fromScreen ?? null);
  if (input.fromScreen !== undefined && plan.length === 0) throw new CheckUsageError(`The screen "${input.fromScreen}" has no file to draw yet, so there is nothing to check from there.`);
  const start = plan[0] === undefined ? 0 : planned.indexOf(plan[0]);
  const overLimit = planned.length - start - plan.length;
  const nextScreen = planned[start + plan.length]?.screen ?? null;
  if (nextScreen !== null) batch = { drawn: plan.length, total: planned.length, next: nextScreen, ...(asked !== null ? { wall: asked.id } : {}) };

  if (input.browserPath === null) {
    const render = unavailableRender(staticRun.keys, planned.length);
    return done({ ...base, render }, await writeCheckReport(designDir, { ...base, render }), [], null);
  }

  // The wall picture is a canvas-only bonus (§6.4). When it can be made, the render gives up its
  // budget share up front so a full run still leaves the picture its 10 s under the tool's kill.
  const pictureEligible = kind === 'canvas' && plan.length > 0;

  // Everything the run writes is inside the design's `.chamber/`, and lands there only through output.ts.
  const space = await openCheckRun(designDir, { now: input.now, platform: input.platform, ...(input.tmpdir !== undefined ? { tmpdir: input.tmpdir } : {}), withRunDir: plan.length > 0 });
  const renderKeys: Record<string, string> = {};
  const source = createLiveFileSource(designDir);
  let cached: { file: string; html: string } | null = null;
  const browserPath = input.browserPath;
  const openBrowser = (launch?: OpenBrowserOptions) =>
    openCdp(browserPath, checkBrowserArgs({ workDir: space.workDir, platform: input.platform, isRoot: input.isRoot, join: path.join }), launchOpenOptions(launch, BROWSER_START_MS));

  const loadDocument = async (file: string): Promise<LoadedDocument> => {
    if (cached?.file === file) return { ok: true, html: cached.html };
    try {
      const bundle = await bundleDocument(source, file, { mode: 'export' });
      renderKeys[file] = entryKeyOf(file, bundle.inputs);
      cached = { file, html: bundle.html };
      return { ok: true, html: bundle.html };
    } catch (error) {
      if (error instanceof BundleTooLarge) return { ok: false, reason: 'too-large' };
      if (error instanceof BundleMissingEntry) return { ok: false, reason: 'missing' };
      throw error;
    }
  };

  const knownExternal = new Set(
    staticRun.findings.filter((finding) => finding.code === 'remote-ref' && finding.detail !== undefined).map((finding) => normalizeExternalUrl(finding.detail ?? '') ?? finding.detail ?? ''),
  );

  try {
    const outcome = await (input.render ?? renderArtboards)({
      openBrowser,
      deadlineAt: pictureEligible ? deadlineAt - WALL_PICTURE_BUDGET_MS : deadlineAt,
      plan,
      kind,
      loadDocument,
      probeSource: input.probeSource,
      knownExternal,
      savePng: space.savePng,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.budgets?.artboardMs !== undefined ? { artboardTimeoutMs: input.budgets.artboardMs } : {}),
      ...(input.budgets?.runMs !== undefined ? { runBudgetMs: input.budgets.runMs } : {}),
    });

    await space.checkAborted(input.signal?.aborted === true || outcome.stoppedBy === 'aborted');
    const findings: CheckFindingData[] = [...outcome.findings];
    if (outcome.unavailable) {
      findings.push({ code: 'render-failed', file: null, screen: null, viewport: null, detail: "This browser build can't be driven. Set another browser in Settings." });
    }
    const skipped = overLimit + outcome.notRendered;
    if (!outcome.unavailable) {
      // One note per reason, each saying its own: the artboard limit, the time budget, or a browser that kept failing.
      if (overLimit > 0) findings.push({ code: 'render-skipped', file: null, screen: null, viewport: null, params: { count: overLimit, max: CHECK_ARTBOARDS_MAX, reason: 'limit' } });
      if (outcome.notRendered > 0 && (outcome.stoppedBy === 'budget' || outcome.stoppedBy === 'failures')) {
        findings.push({ code: 'render-skipped', file: null, screen: null, viewport: null, params: { count: outcome.notRendered, max: CHECK_ARTBOARDS_MAX, reason: outcome.stoppedBy } });
      }
    }

    // The wall picture (§6.4): one overview of the whole canvas, composed from the artboards this run
    // rendered. It never fails the run: too-large, an expired budget or a write error is one note.
    let wall: RunCheckResult['wall'] = null;
    let wallRel: string | undefined;
    if (pictureEligible && !outcome.unavailable) {
      const note = (reason: 'too-large' | 'time' | 'write'): void => {
        findings.push({ code: 'wall-picture-failed', file: null, screen: null, viewport: null, params: { wall: reason } });
      };
      // Sources come only from this run's own artboards and the static entry list, never from the agent.
      const sourceOf = (screen: string, viewport: string): BoardSource => {
        const artboard = outcome.artboards.find((candidate) => candidate.screen === screen && candidate.viewport === viewport);
        const first = artboard?.pngs[0];
        if (artboard?.ok === true && first !== undefined) return { kind: 'png', rel: first };
        if (!staticRun.entries.some((entry) => entry.screen === screen)) return { kind: 'not-written' };
        return { kind: 'not-checked' };
      };
      // Contained read: refuses any link (even inside the design), caps the size before reading.
      const readPng = async (rel: string): Promise<Buffer | null> => {
        try {
          const target = await resolvePlainTarget(designDir, rel.split('/'));
          const info = await lstat(target);
          if (info.size > WALL_PICTURE_SOURCE_BYTES_MAX) return null;
          return await readFile(target);
        } catch {
          return null;
        }
      };
      // Phase 4 AD-C2: a wall the user arranged (or with notes) is pictured as placed; otherwise today's rows.
      // One wall per picture (AD-C4): the asked wall, else the first; a group never spans two walls.
      const placed =
        staticRun.layout === null && (design.notes ?? []).length === 0 && staticRun.drawings === null
          ? null
          : placeWall(design, staticRun.layout, pictureWall?.id ?? null, NO_CHOICES, staticRun.drawings);
      const rows = wallRowPlans(wallScreens, planWall(wallScreens, design.viewports, NO_CHOICES));
      const picture =
        placed !== null && placed.arranged && input.picturePlan === undefined
          ? planArrangedWallPicture({ placed, viewports: design.viewports, sourceOf })
          : (input.picturePlan ?? planWallPicture)({ rows, viewports: design.viewports, sourceOf });
      if ('error' in picture) {
        note('too-large');
      } else {
        try {
          // Node can't paint SVG, so the drawings are pictured by a browser of their own and laid over.
          let drawings: Buffer | null = null;
          const drawnBox = picture.items.find((item) => item.kind === 'drawings')?.box;
          if (drawnBox !== undefined && placed !== null && placed.drawings !== null) {
            drawings = await rasterDrawings({
              svg: drawingsSvg(placed.drawings, await drawingFonts(), { scale: picture.scale }),
              width: drawnBox.width,
              height: drawnBox.height,
              openBrowser,
              probeSource: input.probeSource,
              deadlineAt,
              ...(input.signal ? { signal: input.signal } : {}),
              ...(input.render !== undefined ? { render: input.render } : {}),
            });
            if (drawings === null) findings.push({ code: 'drawings-not-drawn', file: DRAWINGS_FILE, screen: null, viewport: null });
          }
          const composed = await composeWallPicture(picture, { readPng, drawings, deadlineAt, clock: Date.now, ...(input.signal ? { signal: input.signal } : {}) });
          if ('error' in composed) note('time');
          else {
            const name = asked === null ? WALL_PICTURE_FILE : wallPictureFileOf(asked.id);
            const file = await space.savePicture(name, composed);
            wallRel = pngRelOf(space.runId, name);
            const others = walls.walls.filter((one) => one.id !== pictureWall?.id).map((one) => one.id);
            wall = { path: file, small: picture.small, ...(pictureWall !== null && others.length > 0 ? { name: pictureWall.name, others } : {}) };
          }
        } catch {
          note('write');
        }
      }
    }
    await space.checkAborted(input.signal?.aborted === true);

    const okCount = outcome.artboards.filter((artboard: ArtboardCheck) => artboard.ok).length;
    const state: RenderCheckState = outcome.unavailable ? 'failed' : planned.length === 0 ? 'done' : okCount === 0 ? 'failed' : okCount < planned.length ? 'partial' : 'done';
    const render: NonNullable<CheckReport['render']> = {
      state,
      browser: browserClassOf(browserPath),
      keys: { design: staticRun.keys.design, entries: { ...staticRun.keys.entries, ...renderKeys } },
      artboards: outcome.artboards,
      skipped,
      findings,
      ...(wallRel !== undefined ? { wall: wallRel } : {}),
    };
    const report: CheckReport = { ...base, render };
    const reportPath = await writeCheckReport(designDir, report);
    // The run's pictures are the ones the report names, in artboard order: the text report pairs them with artboards by position,
    // so a slice saved by an artboard that then timed out must not be in the list (and is removed). The wall is kept too,
    // or `finish` would drop it as an orphan; it stays out of `pngs` (the text pairs those with artboards).
    const pngRels = outcome.artboards.flatMap((artboard) => artboard.pngs);
    await space.finish(wallRel !== undefined ? [...pngRels, wallRel] : pngRels, input.now().getTime());
    return done(report, reportPath, pngRels.map((rel) => path.join(designDir, ...rel.split('/'))), wall);
  } finally {
    await space.close();
  }
};

// ---- a new type's check (Phase 4, library and canvas §A.4 Routes, A.8, A.10) ----

/** What a type's check needs from its adapter: the check itself and the trusted render of a part. */
export type TypeCheckParts = { check: CheckAdapter; renderTrusted?: ArtifactAdapter['renderTrusted'] };

export type RunTypeCheckInput = Omit<RunCheckInput, 'designDir' | 'screens' | 'render' | 'picturePlan'> & {
  /** An existing, contained item folder whose class is this type. */
  dir: string;
  /** The type the report names (`CheckReport.kind`). */
  type: Extract<CheckReportKind, ArtifactTypeId>;
  adapter: TypeCheckParts;
  /** `dc check --screen` names (null = every part); the type's plan says whether it knows them. */
  only: readonly string[] | null;
  /** Test seam: replaces the render loop. */
  render?: typeof renderArtboards;
};

export type RunTypeCheckResult = { report: CheckReport; reportPath: string | null; pngs: string[] };

/** A part's file key and screen id in the render loop and the report: its place, never a name from the agent. */
const partFile = (index: number): string => `part-${index + 1}`;

/**
 * The generic engine shell for a type with `checks: 'type'`: its static findings (no browser), its plan of
 * parts (or its refusal, exit 2), each part drawn from the adapter's trusted HTML as a trusted document under
 * `TRUSTED_DOCUMENT_CSP` unchanged, the optional measure step per part (else one capture at the part's size),
 * then `check.json` with `kind` set to the type. Everything is written inside `<dir>/.chamber/`, through output.ts.
 */
export const runTypeCheck = async (input: RunTypeCheckInput): Promise<RunTypeCheckResult> => {
  const deadlineAt = Date.now() + CHECK_RUN_DEADLINE_MS;
  const { dir, adapter } = input;
  const signal = input.signal ?? new AbortController().signal;
  const staticRun = await adapter.check.static(dir, AbortSignal.any([signal, AbortSignal.timeout(CHECK_STATIC_BUDGET_MS)]));
  const base = { version: 1 as const, slug: input.slug, kind: input.type, createdAt: input.now().toISOString(), tool: input.tool, static: { findings: staticRun.findings } };
  // The item's artifact.json, so a report names what it was made from (the parser wants a key).
  const contract = await readPlainBounded(dir, [ARTIFACT_JSON_FILE], ARTIFACT_JSON_MAX_BYTES);
  const keys = { design: createHash('sha256').update(contract.kind === 'ok' ? contract.text : '').digest('hex'), entries: {} };

  // A part name the type doesn't know is refused before anything is drawn, also on a files-only check.
  if (input.staticOnly === true && input.only === null) return { report: { ...base, render: null }, reportPath: null, pngs: [] };
  const planned = await adapter.check.plan(dir, signal, input.only);
  if ('refused' in planned) throw new CheckUsageError(planned.refused);
  if (input.staticOnly === true) return { report: { ...base, render: null }, reportPath: null, pngs: [] };

  const partsMax = adapter.check.partsMax ?? CHECK_ARTBOARDS_MAX;
  const parts = planned.parts.slice(0, partsMax);
  const overLimit = planned.parts.length - parts.length;
  const renderTrusted = adapter.renderTrusted;
  if (input.browserPath === null || renderTrusted === undefined) {
    const render: NonNullable<CheckReport['render']> = {
      state: 'unavailable',
      browser: null,
      keys,
      artboards: [],
      skipped: planned.parts.length + planned.skipped,
      findings: [
        ...planned.notes,
        input.browserPath === null
          ? { code: 'browser-missing', file: null, screen: null, viewport: null }
          : { code: 'render-failed', file: null, screen: null, viewport: null, detail: "Design Chamber can't picture this type yet." },
      ],
    };
    const report: CheckReport = { ...base, render };
    return { report, reportPath: await writeCheckReport(dir, report), pngs: [] };
  }

  // Each part's trusted HTML first: its size is the artboard's. A part that can't be drawn is a finding, not a crash.
  const documents = new Map<string, string>();
  const plan: PlannedArtboard[] = [];
  const findings: CheckFindingData[] = [...planned.notes];
  const partOf = new Map<string, LookPart>();
  for (const [index, part] of parts.entries()) {
    try {
      const drawn = await renderTrusted(dir, signal, part);
      const width = Math.max(1, Math.min(Math.round(drawn.width), 4096));
      const height = Math.max(1, Math.min(Math.round(drawn.height), 16_384));
      const file = partFile(index);
      documents.set(file, drawn.html);
      partOf.set(file, part);
      // A part may name its viewport (a data view's `full` or `beside-chat`); the PNG names carry it. Else `part`.
      const viewportId = typeof part.viewport === 'string' && VIEWPORT_ID_PATTERN.test(part.viewport) ? part.viewport : 'part';
      plan.push({
        file,
        screen: file,
        viewport: { id: viewportId, label: part.label, width, height },
        ...(drawn.scale === 2 ? { scale: 2 } : {}),
        ...(drawn.scheme === 'dark' ? { scheme: 'dark' as const } : {}),
      });
    } catch (error) {
      if (signal.aborted) throw new CheckInterrupted();
      findings.push({ code: 'render-failed', file: null, screen: partFile(index), viewport: null, detail: error instanceof Error ? error.message.slice(0, 200) : 'The part could not be drawn.' });
    }
  }

  const space = await openCheckRun(dir, { now: input.now, platform: input.platform, ...(input.tmpdir !== undefined ? { tmpdir: input.tmpdir } : {}), withRunDir: plan.length > 0 });
  const browserPath = input.browserPath;
  try {
    const outcome = await (input.render ?? renderArtboards)({
      openBrowser: (launch) =>
        openCdp(browserPath, checkBrowserArgs({ workDir: space.workDir, platform: input.platform, isRoot: input.isRoot, join: path.join }), launchOpenOptions(launch, BROWSER_START_MS)),
      deadlineAt,
      plan,
      kind: 'page',
      // Design Chamber's own markup, never the agent's: served as a trusted document.
      loadDocument: async (file) => {
        const html = documents.get(file);
        return html === undefined ? { ok: false, reason: 'missing' } : { ok: true, html, trusted: true };
      },
      probeSource: input.probeSource,
      knownExternal: new Set(),
      savePng: space.savePng,
      inspect: async (page, artboard) => {
        const part = partOf.get(artboard.file);
        if (part === undefined) return null;
        if (adapter.check.inspect !== undefined) return adapter.check.inspect(part, page, signal);
        // No measure step: one capture of the part at its size.
        const bytes = await page.capture({ y: 0, height: artboard.viewport.height });
        return { findings: [], docHeight: artboard.viewport.height, pngs: [await page.save(part.label, 1, 1, bytes)] };
      },
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.budgets?.artboardMs !== undefined ? { artboardTimeoutMs: input.budgets.artboardMs } : {}),
      ...(input.budgets?.runMs !== undefined ? { runBudgetMs: input.budgets.runMs } : {}),
    });
    await space.checkAborted(signal.aborted || outcome.stoppedBy === 'aborted');
    findings.push(...outcome.findings);
    if (outcome.unavailable) findings.push({ code: 'render-failed', file: null, screen: null, viewport: null, detail: "This browser build can't be driven. Set another browser in Settings." });
    const skipped = overLimit + planned.skipped + outcome.notRendered;
    if (!outcome.unavailable && overLimit > 0) findings.push({ code: 'render-skipped', file: null, screen: null, viewport: null, params: { count: overLimit, max: partsMax, reason: 'limit' } });
    if (!outcome.unavailable && outcome.notRendered > 0 && (outcome.stoppedBy === 'budget' || outcome.stoppedBy === 'failures')) {
      findings.push({ code: 'render-skipped', file: null, screen: null, viewport: null, params: { count: outcome.notRendered, max: partsMax, reason: outcome.stoppedBy } });
    }
    const okCount = outcome.artboards.filter((artboard) => artboard.ok).length;
    const state: RenderCheckState = outcome.unavailable ? 'failed' : parts.length === 0 ? 'done' : okCount === 0 ? 'failed' : okCount < parts.length ? 'partial' : 'done';
    // A type that records its parts its own way (a whiteboard's pictures) gets each drawn artboard with its part.
    const drawn = outcome.artboards.flatMap((artboard) => {
      const part = artboard.screen === null ? undefined : partOf.get(artboard.screen);
      return part === undefined ? [] : [{ part, artboard }];
    });
    const recorded = adapter.check.record === undefined ? { artboards: outcome.artboards } : adapter.check.record(drawn);
    // A type that measures what its static pass estimated settles the two lists once the parts are drawn.
    const settled = adapter.check.reconcile !== undefined && !outcome.unavailable ? adapter.check.reconcile({ static: base.static.findings, render: findings, drawn }) : { static: base.static.findings, render: findings };
    const render: NonNullable<CheckReport['render']> = { state, browser: browserClassOf(browserPath), keys, skipped, findings: settled.render, ...recorded };
    const report: CheckReport = { ...base, static: { findings: settled.static }, render };
    const reportPath = await writeCheckReport(dir, report);
    const pngRels = outcome.artboards.flatMap((artboard) => artboard.pngs);
    await space.finish(pngRels, input.now().getTime());
    return { report, reportPath, pngs: pngRels.map((rel) => path.join(dir, ...rel.split('/'))) };
  } finally {
    await space.close();
  }
};

export { reportPathOf };
