// What a picture or PDF export renders, before anything renders (documentation/specs/phase-3-technical.md
// AD-1, AD-3, §10; requirement spec §14). Pure: the artboards in wall order, the counts and size
// estimate the sheet's summary line shows, the screens skipped (not written, or not made at a chosen
// size) and the refusal sentence when the export cannot run. The job uses the same plan, so the sheet
// and the file always agree.

import type { ExportLength, ExportPlanResponse, ExportWhat } from '../../shared/api.ts';
import { EXPORT_ARTBOARDS_MAX, EXPORT_FILE_BYTES_MAX, PDF_PAGES_MAX } from '../../shared/limits.ts';
import type { DesignJson, Screen, Viewport } from '../../shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans } from '../../shared/wall-rows.ts';
import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { resolveWalls, screensOfWall, wallMembers, type WallsResolution } from '../../shared/walls.ts';
import { pdfPictureSize, pictureSize, printExportPages } from './capture.ts';

/**
 * Bytes per output pixel at 1x (AD-3): an upper bound for screens, which are mostly flat colour.
 * Measured on real designs through the real encoder (RGB, Sub filter, deflate level 6): 0.10 to 0.19
 * bytes per pixel at 1x, 0.02 to 0.10 at 2x full length, up to 0.12 for 2x slides (visible area only,
 * denser). A 2x picture is the same detail spread over four times the pixels, so the rate per pixel
 * halves with each doubling of the scale (`pngBytesPerPixel`). Kept at or just over what was measured,
 * so the sheet reads 1 to 5 times the real file, never much under it; the hard 500 MB stop is on the
 * real bytes as the job writes them (`runners.ts`).
 */
export const PNG_BYTES_PER_PIXEL_1X = 0.2;
/** Fixed bytes per page or picture on top of its pixels. */
export const PAGE_OVERHEAD_BYTES = 4096;
/** A full-length artboard the last check did not measure is estimated at this many viewport heights. */
export const UNMEASURED_LENGTH_FACTOR = 3;

export const NO_BROWSER_SENTENCE = 'Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.';
export const TOO_LARGE_SENTENCE = 'This export would be over 500 MB. Export fewer screens or use 1x.';
/** A PDF whose print sizes run to more pages than one file holds (WP-C4): said by the plan, and by the job when it finds more. */
export const PDF_PAGES_SENTENCE = `This PDF would have more than ${PDF_PAGES_MAX.toLocaleString('en-US')} pages. Export fewer screens or one wall at a time.`;
export const TOO_MANY_SENTENCE = `This export would make more than ${EXPORT_ARTBOARDS_MAX} pictures. Export fewer screens or sizes.`;
export const NO_SCREENS_SENTENCE = 'This canvas has no screens yet.';
export const NOTHING_WRITTEN_SENTENCE = "None of these screens is written yet, so there's nothing to export.";
export const NO_PAGE_SENTENCE = "This page has no HTML yet, so there's nothing to export.";

/** One artboard the job renders: the file, the screen (null on a page), the size, and the names it carries. */
export type ExportArtboard = {
  file: string;
  screen: string | null;
  /** The screen's title (the design's title on a page). */
  title: string;
  viewport: Viewport;
  /** An unkept direction's letter ("B"), named in file names and bookmarks; null otherwise. */
  letter: string | null;
  /** For a direction, the screen whose direction it is (names use it with the letter: `payment-b-laptop`). */
  nameScreen: string | null;
  /** "Cart, Laptop" or "Payment B, Phone": the bookmark and the failed-list label. */
  label: string;
};

export type PlanInput = {
  design: DesignJson;
  /** Whether a design-relative file exists (in the current folder, or in the version being exported). */
  exists: (rel: string) => boolean;
  kind: 'png' | 'pdf';
  what: ExportWhat;
  viewports: readonly string[];
  length: ExportLength;
  /** 1 or 2 for pictures; ignored for PDF, whose images are 2x lowered to fit (AD-3). */
  scale: number;
  browser: 'ready' | 'missing';
  /** Measured document heights from the last check, by `<screen or ''>@<viewport>`; absent ones are estimated. */
  docHeights?: ReadonlyMap<string, number>;
  /** A canvas's walls with the user's arrangement (AD-C4); the agent's alone when not given. */
  walls?: WallsResolution;
};

export type ExportPlan = { response: ExportPlanResponse; artboards: ExportArtboard[] };

/**
 * The estimate's bytes per output pixel for a picture rendered at `scale` (at least 1x's bound, so a
 * picture drawn smaller than 1x, such as the whole wall, uses the 1x rate). A PDF page uses the
 * same rate: the PDF writer stores the PNG encoder's own compressed rows (`pdf-writer.ts`).
 */
export const pngBytesPerPixel = (scale: number): number => PNG_BYTES_PER_PIXEL_1X / Math.max(1, Number.isFinite(scale) ? scale : 1);

/** Estimated bytes of one picture or PDF page: its pixels at the scale's rate, plus the fixed overhead. */
export const pictureBytes = (size: { width: number; height: number; scale: number }): number =>
  Math.round(size.width * size.height * pngBytesPerPixel(size.scale)) + PAGE_OVERHEAD_BYTES;

export const docHeightKey = (screen: string | null, viewport: string): string => `${screen ?? ''}@${viewport}`;

/** Screens in wall order: rows top to bottom, a direction row's original then A, B, C, a flow's steps, a row group's members. */
export const wallOrder = (design: DesignJson): Screen[] => {
  const ordered: Screen[] = [];
  const seen = new Set<string>();
  const add = (screen: Screen): void => {
    if (seen.has(screen.id)) return;
    seen.add(screen.id);
    ordered.push(screen);
  };
  for (const row of wallRowPlans(design.screens, planWall(design.screens, design.viewports, NO_CHOICES))) {
    if (row.kind === 'screen') add(row.screen);
    else if (row.kind === 'directions') [row.row.root, ...row.row.members].forEach(add);
    else if (row.kind === 'flow') row.row.steps.forEach(add);
    else row.row.members.forEach(add);
  }
  // Defensive: a screen the row planner did not place still exports, after the rest.
  for (const screen of design.screens) add(screen);
  return ordered;
};

/**
 * The screens an export takes, in order (AD-C4): one wall's (the screens it shows), else every wall in
 * turn with every screen on it ("All walls"; nothing is left out), each wall in wall order.
 */
export const exportOrder = (design: DesignJson, what: ExportWhat, walls: WallsResolution): Screen[] => {
  if (what.scope === 'wall') return wallOrder({ ...design, screens: screensOfWall(design.screens, walls, what.wall) });
  if (walls.walls.length <= 1) return wallOrder(design);
  return walls.walls.flatMap((wall) => wallOrder({ ...design, screens: wallMembers(design.screens, walls, wall.id) }));
};

/** The sizes a screen is made at: its own list, or every viewport of the design. */
const shownAt = (screen: Screen, viewport: Viewport): boolean => screen.viewports === undefined || screen.viewports.includes(viewport.id);

const refusal = (reason: NonNullable<ExportPlanResponse['refusal']>['reason'], message: string): ExportPlanResponse['refusal'] => ({ reason, message });

/**
 * Plan a picture or PDF export. `viewports` and `what.screens` were validated against the design by
 * the route; unknown ones are ignored here. Refusals, first that applies: nothing to render
 * (`no-screens`), no browser, more than `EXPORT_ARTBOARDS_MAX` artboards, an estimate over
 * `EXPORT_FILE_BYTES_MAX`.
 */
export const planExport = (input: PlanInput): ExportPlan => {
  const { design } = input;
  const chosen = design.viewports.filter((viewport) => input.viewports.includes(viewport.id));
  const artboards: ExportArtboard[] = [];
  const unwritten: string[] = [];
  const missingSize: string[] = [];

  if (design.kind === 'page') {
    if (input.exists(ENTRY_FILE)) {
      for (const viewport of chosen) artboards.push({ file: ENTRY_FILE, screen: null, title: design.title, viewport, letter: null, nameScreen: null, label: viewport.label });
    } else {
      unwritten.push(design.title);
    }
  } else {
    // A wall scope (AD-C4) takes the screens that wall shows; the route checked the wall is there.
    const wanted = input.what.scope === 'screens' ? new Set(input.what.screens) : null;
    const byId = new Map(design.screens.map((screen) => [screen.id, screen] as const));
    for (const screen of exportOrder(design, input.what, input.walls ?? resolveWalls(design, null))) {
      if (wanted !== null && !wanted.has(screen.id)) continue;
      const file = screenFileOf(screen.id);
      if (!input.exists(file)) {
        unwritten.push(screen.title);
        continue;
      }
      const mark = screen.direction;
      const root = mark === undefined ? undefined : byId.get(mark.of);
      for (const viewport of chosen) {
        if (!shownAt(screen, viewport)) {
          missingSize.push(`${screen.title}, ${viewport.label}`);
          continue;
        }
        const named = mark === undefined ? screen.title : `${root?.title ?? screen.title} ${mark.letter}`;
        artboards.push({
          file,
          screen: screen.id,
          title: screen.title,
          viewport,
          letter: mark?.letter ?? null,
          nameScreen: mark === undefined ? screen.id : (root?.id ?? screen.id),
          label: `${named}, ${viewport.label}`,
        });
      }
    }
  }

  let estimate = 0;
  let pdfPages = 0;
  for (const artboard of artboards) {
    const measured = input.docHeights?.get(docHeightKey(artboard.screen, artboard.viewport.id));
    const docHeight = measured ?? artboard.viewport.height * UNMEASURED_LENGTH_FACTOR;
    if (input.kind === 'pdf' && artboard.viewport.kind === 'print') {
      // A print size (WP-C4) is one PDF page per printed page, each the paper size.
      const print = printExportPages({ viewport: artboard.viewport, length: input.length, docHeight });
      estimate += pictureBytes(print.size) * print.pages;
      pdfPages += print.pages;
      continue;
    }
    const size =
      input.kind === 'pdf'
        ? pdfPictureSize({ viewport: artboard.viewport, length: input.length, docHeight })
        : pictureSize({ viewport: artboard.viewport, length: input.length, docHeight, scale: input.scale });
    estimate += pictureBytes(size);
    pdfPages += 1;
  }

  const nothing = artboards.length === 0;
  const noScreensMessage = design.kind === 'page' ? NO_PAGE_SENTENCE : design.screens.length === 0 ? NO_SCREENS_SENTENCE : NOTHING_WRITTEN_SENTENCE;
  const refused = nothing
    ? refusal('no-screens', noScreensMessage)
    : input.browser === 'missing'
      ? refusal('no-browser', NO_BROWSER_SENTENCE)
      : artboards.length > EXPORT_ARTBOARDS_MAX
        ? refusal('too-many', TOO_MANY_SENTENCE)
        : input.kind === 'pdf' && pdfPages > PDF_PAGES_MAX
          ? refusal('too-many', PDF_PAGES_SENTENCE)
          : estimate > EXPORT_FILE_BYTES_MAX
          ? refusal('too-large', TOO_LARGE_SENTENCE)
          : null;

  return {
    artboards,
    response: {
      browser: input.browser,
      artboards: artboards.length,
      files: nothing ? 0 : 1,
      pages: input.kind === 'pdf' ? pdfPages : 0,
      estimateBytes: estimate,
      refusal: refused,
      skipped: { unwritten, missingSize },
    },
  };
};
