// Phase 4 sizes (documentation/specs/phase-4-library-and-canvas-technical.md AD-C7, C-4): the pure rules
// the size op, the check, the export and the UI share. Fixed, responsive and print sizes are viewports in
// design.json (`kind`, `paper`, `orientation`); a responsive board's dragged width is layout.json
// `boards['a:<screen>@<viewport>'].w`, never a viewport. Nothing here reads a file.

import { RESPONSIVE_SNAP_PX, RESPONSIVE_WIDTH_MAX, RESPONSIVE_WIDTH_MIN, PRINT_WALL_PAGES_MAX, VIEWPORT_HEIGHT_MAX, VIEWPORT_HEIGHT_MIN, VIEWPORT_ID_PATTERN, VIEWPORT_LABEL_MAX, VIEWPORT_WIDTH_MAX, VIEWPORT_WIDTH_MIN, VIEWPORTS_MAX } from './limits.ts';
import { VIEWPORT_TABLET } from './agent/context.ts';
import { FLOW_NAME_FORBIDDEN, VIEWPORT_LAPTOP, VIEWPORT_PHONE } from './design-json.ts';
import type { LayoutJson } from './layout-json.ts';
import type { PaperOrientation, PaperSize, Viewport, ViewportKind } from './types.ts';
import { boardKeyOf } from './wall-place.ts';

/** A paper's portrait box in CSS px at 96 dpi (AD-C7): Letter 8.5 × 11 in, A4 210 × 297 mm. */
export const PAPER_PX: Readonly<Record<PaperSize, { width: number; height: number }>> = Object.freeze({
  letter: Object.freeze({ width: 816, height: 1056 }),
  a4: Object.freeze({ width: 794, height: 1123 }),
});

/** The paper names a person reads ("Letter", "A4"). */
export const PAPER_LABELS: Readonly<Record<PaperSize, string>> = Object.freeze({ letter: 'Letter', a4: 'A4' });

/** A paper's box in CSS px, turned for landscape. */
export const paperBox = (paper: PaperSize, orientation: PaperOrientation = 'portrait'): { width: number; height: number } => {
  const box = PAPER_PX[paper];
  return orientation === 'landscape' ? { width: box.height, height: box.width } : { width: box.width, height: box.height };
};

/** The paper and orientation whose box is exactly width × height, or null (a custom print size). */
export const paperOf = (width: number, height: number): { paper: PaperSize; orientation: PaperOrientation } | null => {
  for (const paper of Object.keys(PAPER_PX) as PaperSize[]) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const box = paperBox(paper, orientation);
      if (box.width === width && box.height === height) return { paper, orientation };
    }
  }
  return null;
};

/** A size the Add size list offers (requirement spec, Artboard sizes). Labels are what the user reads. */
export type SizePreset = { id: string; label: string; width: number; height: number; kind: ViewportKind; paper?: PaperSize; orientation?: PaperOrientation };

/**
 * The preset list, in the order the Add size menu shows it. Every one is inside today's viewport bounds.
 * Laptop 1280 × 800 and Phone 390 × 844 are the design defaults (`defaultViewports`). A3 is 297 × 420 mm.
 */
export const SIZE_PRESETS: readonly SizePreset[] = Object.freeze([
  { id: 'phone', label: 'Phone', width: VIEWPORT_PHONE.width, height: VIEWPORT_PHONE.height, kind: 'fixed' },
  { id: 'tablet', label: 'Tablet', width: VIEWPORT_TABLET.width, height: VIEWPORT_TABLET.height, kind: 'fixed' },
  { id: 'laptop', label: 'Laptop', width: VIEWPORT_LAPTOP.width, height: VIEWPORT_LAPTOP.height, kind: 'fixed' },
  { id: 'desktop', label: 'Desktop', width: 1440, height: 900, kind: 'fixed' },
  { id: 'social-post', label: 'Social post', width: 1080, height: 1080, kind: 'fixed' },
  { id: 'story', label: 'Story', width: 1080, height: 1920, kind: 'fixed' },
  { id: 'poster-a3', label: 'Poster A3', width: 1123, height: 1587, kind: 'fixed' },
  { id: 'slide', label: 'Slide', width: 1920, height: 1080, kind: 'fixed' },
  { id: 'letter', label: 'Letter', ...PAPER_PX.letter, kind: 'print', paper: 'letter', orientation: 'portrait' },
  { id: 'a4', label: 'A4', ...PAPER_PX.a4, kind: 'print', paper: 'a4', orientation: 'portrait' },
] satisfies SizePreset[]);

// ---- responsive widths ----

/** A responsive board's width: whole px within `RESPONSIVE_WIDTH_MIN..MAX`; anything not a number reads as the minimum. */
export const clampResponsiveWidth = (width: number): number => {
  if (!Number.isFinite(width)) return RESPONSIVE_WIDTH_MIN;
  return Math.min(RESPONSIVE_WIDTH_MAX, Math.max(RESPONSIVE_WIDTH_MIN, Math.round(width)));
};

/**
 * A dragged width, clamped, then pulled onto the nearest of the design's viewport widths that is within
 * `RESPONSIVE_SNAP_PX` (the guide the user sees). A width outside the responsive range never snaps.
 * `snapped` is the width it snapped to, or null.
 */
export const snapResponsiveWidth = (width: number, designWidths: readonly number[]): { width: number; snapped: number | null } => {
  const clamped = clampResponsiveWidth(width);
  let best: number | null = null;
  for (const candidate of designWidths) {
    if (!Number.isInteger(candidate) || candidate < RESPONSIVE_WIDTH_MIN || candidate > RESPONSIVE_WIDTH_MAX) continue;
    const distance = Math.abs(candidate - clamped);
    if (distance > RESPONSIVE_SNAP_PX) continue;
    if (best === null || distance < Math.abs(best - clamped)) best = candidate;
  }
  return best === null ? { width: clamped, snapped: null } : { width: best, snapped: best };
};

/**
 * The width a responsive artboard is arranged at (layout.json `boards['a:<screen>@<viewport>'].w`),
 * clamped; null when the viewport is not responsive, the board has no stored width, or the width is
 * the viewport's own (nothing extra to picture).
 */
export const arrangedWidthOf = (layout: Pick<LayoutJson, 'boards'> | null, screen: string, viewport: Pick<Viewport, 'id' | 'width' | 'kind'>): number | null => {
  if (viewport.kind !== 'responsive' || layout === null) return null;
  const stored = layout.boards?.[boardKeyOf(screen, viewport.id)]?.w;
  if (stored === undefined) return null;
  const width = clampResponsiveWidth(stored);
  return width === viewport.width ? null : width;
};

// ---- print pages ----

/** How many print pages a document of `docHeight` px fills at `pageHeight` px a page (at least one). */
export const printPageCount = (docHeight: number, pageHeight: number): number => {
  if (!Number.isFinite(docHeight) || !Number.isFinite(pageHeight) || pageHeight < 1) return 1;
  // A sub-pixel overrun is rounding, not another page.
  return Math.max(1, Math.ceil((Math.max(0, docHeight) - 0.5) / pageHeight));
};

/** The pages a board shows (the first `PRINT_WALL_PAGES_MAX`) and how many more there are. */
export const printPagesShown = (total: number): { shown: number; more: number } => {
  const pages = Number.isFinite(total) ? Math.max(1, Math.floor(total)) : 1;
  const shown = Math.min(pages, PRINT_WALL_PAGES_MAX);
  return { shown, more: pages - shown };
};

/** "and 1 more page", "and 12 more pages"; empty when there are none. */
export const morePagesText = (more: number): string => (more <= 0 ? '' : more === 1 ? 'and 1 more page' : `and ${more.toLocaleString('en-US')} more pages`);

/**
 * Whether a box (document px) is cut by a page break: some edge `k × pageHeight` for k in 1..pages-1 lies
 * inside it by more than 1 px on both sides. Text that only touches a break is not cut.
 */
export const crossesPageBreak = (box: { y: number; h: number }, pageHeight: number, pages: number): boolean => {
  if (!Number.isFinite(box.y) || !Number.isFinite(box.h) || box.h <= 2 || pageHeight < 1) return false;
  const top = box.y;
  const bottom = box.y + box.h;
  // The first break strictly more than 1 px below the top.
  const first = Math.max(1, Math.floor((top + 1) / pageHeight) + 1);
  return first <= pages - 1 && first * pageHeight < bottom - 1;
};

// ---- labels, ids and equality ----

/** A size name as names are compared: one Unicode form (NFC), lower case, so "Café" typed two ways is one name. */
export const sizeNameKey = (label: string): string => label.normalize('NFC').toLowerCase();

/** A size label: one line, 1..`VIEWPORT_LABEL_MAX` characters, no control or invisible characters. Null when unusable. */
export const parseSizeLabel = (value: unknown): string | null => {
  if (typeof value !== 'string' || FLOW_NAME_FORBIDDEN.test(value)) return null;
  const label = value.trim().replace(/\s+/g, ' ');
  return label.length >= 1 && label.length <= VIEWPORT_LABEL_MAX ? label : null;
};

/** The longest viewport id `VIEWPORT_ID_PATTERN` allows. */
const VIEWPORT_ID_MAX = 41;

/**
 * A new viewport id from its label: lower-case ASCII letters, digits and `-`, never one in `taken`
 * (compared lower-case: a case-insensitive disk and the PNG names must not merge two). `size` when the
 * label has no ASCII letter or digit; `-2`, `-3`… when taken. Null only when 999 are taken.
 */
export const newViewportId = (label: string, taken: ReadonlySet<string>): string | null => {
  const stem =
    label
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, VIEWPORT_ID_MAX - 4)
      .replace(/-+$/, '') || 'size';
  const lower = new Set([...taken].map((id) => id.toLowerCase()));
  for (let n = 1; n < 1000; n += 1) {
    const id = n === 1 ? stem : `${stem}-${n}`;
    if (VIEWPORT_ID_PATTERN.test(id) && !lower.has(id)) return id;
  }
  return null;
};

/** What makes two sizes the same size: width, height, kind (absent is fixed), and for print the paper and orientation. */
export type SizeShape = Pick<Viewport, 'width' | 'height' | 'kind' | 'paper' | 'orientation'>;

export const sameSize = (a: SizeShape, b: SizeShape): boolean =>
  a.width === b.width &&
  a.height === b.height &&
  (a.kind ?? 'fixed') === (b.kind ?? 'fixed') &&
  ((a.kind ?? 'fixed') !== 'print' || ((a.paper ?? null) === (b.paper ?? null) && (a.orientation ?? null) === (b.orientation ?? null)));

/** A whole number within the viewport bounds. */
export const isViewportWidth = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= VIEWPORT_WIDTH_MIN && (value as number) <= VIEWPORT_WIDTH_MAX;
export const isViewportHeight = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= VIEWPORT_HEIGHT_MIN && (value as number) <= VIEWPORT_HEIGHT_MAX;

/** A responsive width a request may carry: whole px within `RESPONSIVE_WIDTH_MIN..MAX`. */
export const isResponsiveWidth = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= RESPONSIVE_WIDTH_MIN && (value as number) <= RESPONSIVE_WIDTH_MAX;

/** A viewport as design.json stores it: only the keys that say something (absent kind is fixed). */
export const viewportJson = (viewport: Viewport): { id: string; label: string; width: number; height: number; kind?: ViewportKind; paper?: PaperSize; orientation?: PaperOrientation } => ({
  id: viewport.id,
  label: viewport.label,
  width: viewport.width,
  height: viewport.height,
  ...(viewport.kind !== undefined && viewport.kind !== 'fixed' ? { kind: viewport.kind } : {}),
  ...(viewport.kind === 'print' && viewport.paper !== undefined ? { paper: viewport.paper } : {}),
  ...(viewport.kind === 'print' && viewport.orientation !== undefined ? { orientation: viewport.orientation } : {}),
});

// ---- the sentences of op `size` (src/service/edits/ops-sizes.ts), shared with the harness fake ----

/** The pipeline's `STALE_MESSAGES.size`. */
export const SIZE_STALE_MESSAGE = "The design's sizes changed while you were working. Nothing was changed.";
export const BAD_SIZE_REQUEST_MESSAGE = "Design Chamber couldn't read that change to the sizes. Nothing was saved.";
export const SIZE_LABEL_MESSAGE = `A size name is 1 to ${VIEWPORT_LABEL_MAX} characters on one line.`;
export const SIZE_BOUNDS_MESSAGE = `A size is ${VIEWPORT_WIDTH_MIN} to ${VIEWPORT_WIDTH_MAX.toLocaleString('en-US')} px wide and ${VIEWPORT_HEIGHT_MIN} to ${VIEWPORT_HEIGHT_MAX.toLocaleString('en-US')} px tall, in whole pixels.`;
export const RESPONSIVE_BOUNDS_MESSAGE = 'A responsive width is 320 to 1,920 px, in whole pixels.';
export const PAPER_MESSAGE = 'A print size is Letter or A4, portrait or landscape, at its own width and height.';
export const SIZES_CAP_MESSAGE = `A design holds up to ${VIEWPORTS_MAX} sizes, so no more can be added.`;
export const SIZES_UNREADABLE_MESSAGE = "The design's list of sizes can't be read, so sizes can't be changed here. Ask the agent to fix design.json.";
export const SIZE_ALREADY_MESSAGE = 'This screen already has that size.';
export const SIZE_SAME_MESSAGE = 'The screen is already that size, so nothing was changed.';
export const NO_RESPONSIVE_MESSAGE = 'Only a responsive board can save its width as a size.';
export const NO_SIZE_ID_MESSAGE = "There's no free name for another size. Ask the agent to tidy the sizes in design.json.";
export const SIZES_NOT_CANVAS_MESSAGE = 'Only a canvas has sizes to change here.';
export const SIZE_NAME_TAKEN_MESSAGE = 'Another size already has that name. Choose another name.';
export const SIZE_NAME_SAME_MESSAGE = 'The size already has that name, so nothing was changed.';
export const SIZE_LAST_MESSAGE = "A design keeps at least one size, so this one can't be removed.";
