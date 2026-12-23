// The check's wall picture (documentation/specs/flow-rows-technical.md §6): one PNG of the whole
// canvas as the full-screen page lays it out, composed in pure Node from the artboards the run
// already rendered. The plan is pure and bounded (it proves the picture fits before any canvas is
// allocated); the composition reads each source through the engine's contained `readPng`, yields
// between boards and compresses asynchronously, so a service-run check keeps answering. Agent text
// (titles, flow names) is drawn as 5×7 glyphs, never into HTML; a name the font cannot draw whole
// (no ink, or a character it would lose) falls back to the screen id (KI-44). The picture failing
// never fails the run: the engine adds one note.

import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

import { ARTBOARD_LABEL_HEIGHT } from '../../shared/limits.ts';
import type { Viewport } from '../../shared/types.ts';
import type { WallRowPlan } from '../../shared/wall-rows.ts';
import type { PlacedWall } from '../wall-geometry.ts';
import {
  CAPTION_BAND,
  createCanvas,
  decodePng,
  drawChevron,
  drawOver,
  drawScaled,
  drawText,
  encodeCanvasAsync,
  fillBox,
  hasInk,
  PngStitchError,
  strokeBox,
  WALL_PICTURE_PIXELS_MAX,
  WALL_PICTURE_SIDE_MAX,
  type Box,
  type DecodedPng,
} from './png-stitch.ts';

// The allocation bounds live beside the canvas (png-stitch.ts) so createCanvas can enforce them
// without a circular import; they are the wall picture's surface, so re-exported here.
export { WALL_PICTURE_PIXELS_MAX, WALL_PICTURE_SIDE_MAX };
export type { Box };

/** The picture's file name in the run folder. It cannot collide with an artboard stem (those carry `@`). */
export const WALL_PICTURE_FILE = 'wall.png';
/** One wall's picture when the check was asked for that wall (`dc check --wall <id>`, AD-C4). The id is a wall id (SCREEN_ID_PATTERN). */
export const wallPictureFileOf = (wallId: string): string => `wall-${wallId}.png`;
/** A 1280px laptop is 384px wide at most; the picture never draws a board larger than this fraction. */
export const WALL_PICTURE_SCALE_MAX = 0.3;
export const WALL_PICTURE_SCALE_MIN = 0.01;
/** The picture's own share of the run deadline (§6.4): the render gives it up front. */
export const WALL_PICTURE_BUDGET_MS = 10_000;
/** A source PNG larger than this is not read (it is drawn "NOT CHECKED" instead). */
export const WALL_PICTURE_SOURCE_BYTES_MAX = 64 * 1024 * 1024;
/** A board narrower than this makes the "labels are small" line in the text output. */
export const WALL_PICTURE_LABEL_MIN = 64;

// Fixed picture pixels (§6.2). The label and header bands are the caption band the stitcher already uses.
const MARGIN = 24;
const ROW_GAP = 32;
const COL_GAP = 16;
const FLOW_GAP = 28; // room for the chevron between steps
const LINE_GAP = 16; // between the lines of a row group that wraps (rowColumns)
const BAND = CAPTION_BAND;
const CHEVRON_SIZE = 12;
const GROUND = 0xf0;
const PLACEHOLDER_FILL = 0xe4;
const BOARD_STROKE = 0xc8;
const NOTE_FILL = 0xfa;

/** Where a board's pixels come from: a rendered artboard's first PNG, or a labelled placeholder. */
export type BoardSource = { kind: 'png'; rel: string } | { kind: 'not-checked' } | { kind: 'not-written' };

/** The fixed chrome around an agent-written name, and the id drawn when the font can't draw the name whole. */
export type PictureCaption = { prefix: string; name: string; suffix: string; fallback: string };

export type PictureItem =
  | ({ kind: 'head'; box: Box } & PictureCaption)
  | ({ kind: 'label'; box: Box } & PictureCaption)
  | { kind: 'board'; box: Box; source: BoardSource }
  | { kind: 'chevron'; x: number; y: number }
  /** The user's drawings on the wall, last: a see-through picture the caller draws (`composeWallPicture` `drawings`). */
  | { kind: 'drawings'; box: Box }
  /** A note, sticky or section of an arranged wall (Phase 4 AD-C2): a light box with its first line as glyph text. */
  | ({ kind: 'note'; box: Box } & PictureCaption);

export type WallPicturePlan = { width: number; height: number; scale: number; small: boolean; items: PictureItem[] };

/**
 * Whether the glyph font draws `text` whole: at least one glyph has ink and no character is lost
 * (every upper-cased code point is a space or a glyph the font knows, exactly as `drawText` maps it).
 * A name that fails this is drawn as its fallback id instead, so a non-Latin or accented title never
 * becomes a misleading partial word (KI-44).
 */
export const drawsWhole = (text: string): boolean =>
  hasInk(text) && [...text.toUpperCase()].every((char) => char === ' ' || hasInk(char));

/** The text a head or label draws: the agent-written name when the font draws it whole, else the fallback id, between the fixed prefix and suffix. */
export const captionText = (caption: PictureCaption): string =>
  caption.prefix + (drawsWhole(caption.name) ? caption.name : caption.fallback) + caption.suffix;

const boardWidth = (viewport: Viewport, scale: number): number => Math.max(1, Math.round(viewport.width * scale));
const boardHeight = (viewport: Viewport, scale: number): number => Math.max(1, Math.round(viewport.height * scale));

/**
 * Lay the rows out at `scale` in picture pixels: screen rows share one column per design viewport,
 * direction and flow rows sit on one line at their own viewport with a header band above, and a
 * row group does too unless its `columns` wraps it into several lines. Chrome
 * (heads, labels, chevrons) is returned before boards so the composition draws boards last.
 */
const computeRows = (
  scale: number,
  rows: readonly WallRowPlan[],
  viewports: readonly Viewport[],
  sourceOf: (screen: string, viewport: string) => BoardSource,
): { width: number; height: number; items: PictureItem[] } => {
  const colWidths = viewports.map((viewport) => boardWidth(viewport, scale));
  const colX: number[] = [];
  let cursor = MARGIN;
  for (const width of colWidths) {
    colX.push(cursor);
    cursor += width + COL_GAP;
  }
  const screenSpan = viewports.length === 0 ? 0 : cursor - COL_GAP - MARGIN;
  const chrome: PictureItem[] = [];
  const boards: PictureItem[] = [];
  let y = MARGIN;
  let maxContent = 0;

  for (const row of rows) {
    if (row.kind === 'screen') {
      const screen = row.screen;
      let rowBoardHeight = 0;
      viewports.forEach((viewport, index) => {
        if (screen.viewports !== undefined && !screen.viewports.includes(viewport.id)) return;
        const width = colWidths[index] ?? 1;
        const height = boardHeight(viewport, scale);
        const x = colX[index] ?? MARGIN;
        rowBoardHeight = Math.max(rowBoardHeight, height);
        chrome.push({ kind: 'label', box: { x, y, width, height: BAND }, prefix: '', name: screen.title, suffix: ` · ${viewport.label}`, fallback: screen.id });
        boards.push({ kind: 'board', box: { x, y: y + BAND, width, height }, source: sourceOf(screen.id, viewport.id) });
      });
      maxContent = Math.max(maxContent, screenSpan);
      y += BAND + rowBoardHeight + ROW_GAP;
    } else if (row.kind === 'directions') {
      const plan = row.row;
      const cellWidth = boardWidth(plan.viewport, scale);
      const cellHeight = boardHeight(plan.viewport, scale);
      const cells = [plan.root, ...plan.members];
      const content = cells.length * cellWidth + (cells.length - 1) * COL_GAP;
      chrome.push({ kind: 'head', box: { x: MARGIN, y, width: content, height: BAND }, prefix: '', name: plan.root.title, suffix: ` · ${plan.members.length} DIRECTIONS · ${plan.viewport.label}`, fallback: plan.root.id });
      cells.forEach((screen, index) => {
        const x = MARGIN + index * (cellWidth + COL_GAP);
        const mark = screen.direction;
        const caption: PictureCaption = index === 0
          ? { prefix: '', name: 'CURRENT', suffix: '', fallback: screen.id }
          : { prefix: `${mark?.letter ?? ''} · `, name: mark?.name ?? screen.title, suffix: '', fallback: screen.id };
        chrome.push({ kind: 'label', box: { x, y: y + BAND, width: cellWidth, height: BAND }, ...caption });
        boards.push({ kind: 'board', box: { x, y: y + 2 * BAND, width: cellWidth, height: cellHeight }, source: sourceOf(screen.id, plan.viewport.id) });
      });
      maxContent = Math.max(maxContent, content);
      y += 2 * BAND + cellHeight + ROW_GAP;
    } else if (row.kind === 'row') {
      // A row group (row-marks-technical §7): options side by side at one size, wrapped like the
      // page does with `rowColumns`. Title-only labels: no number, no letter, no chevron.
      const plan = row.row;
      const cellWidth = boardWidth(plan.viewport, scale);
      const cellHeight = boardHeight(plan.viewport, scale);
      const count = plan.members.length;
      const perLine = Math.max(1, Math.min(plan.columns ?? count, count));
      const lines = Math.ceil(count / perLine);
      const content = perLine * cellWidth + (perLine - 1) * COL_GAP;
      chrome.push({ kind: 'head', box: { x: MARGIN, y, width: content, height: BAND }, prefix: '', name: plan.name, suffix: ` · ${count} SCREENS · ${plan.viewport.label}`, fallback: plan.members[0]?.id ?? plan.key });
      plan.members.forEach((member, index) => {
        const x = MARGIN + (index % perLine) * (cellWidth + COL_GAP);
        const lineTop = y + BAND + Math.floor(index / perLine) * (BAND + cellHeight + LINE_GAP);
        chrome.push({ kind: 'label', box: { x, y: lineTop, width: cellWidth, height: BAND }, prefix: '', name: member.title, suffix: '', fallback: member.id });
        boards.push({ kind: 'board', box: { x, y: lineTop + BAND, width: cellWidth, height: cellHeight }, source: sourceOf(member.id, plan.viewport.id) });
      });
      maxContent = Math.max(maxContent, content);
      y += BAND + lines * (BAND + cellHeight) + (lines - 1) * LINE_GAP + ROW_GAP;
    } else {
      const plan = row.row;
      const cellWidth = boardWidth(plan.viewport, scale);
      const cellHeight = boardHeight(plan.viewport, scale);
      const count = plan.steps.length;
      const content = count * cellWidth + (count - 1) * FLOW_GAP;
      chrome.push({ kind: 'head', box: { x: MARGIN, y, width: content, height: BAND }, prefix: '', name: plan.name, suffix: ` · ${count} STEPS · ${plan.viewport.label}`, fallback: plan.steps[0]?.id ?? plan.key });
      plan.steps.forEach((step, index) => {
        const x = MARGIN + index * (cellWidth + FLOW_GAP);
        chrome.push({ kind: 'label', box: { x, y: y + BAND, width: cellWidth, height: BAND }, prefix: `${index + 1} · `, name: step.title, suffix: '', fallback: step.id });
        boards.push({ kind: 'board', box: { x, y: y + 2 * BAND, width: cellWidth, height: cellHeight }, source: sourceOf(step.id, plan.viewport.id) });
        if (index < count - 1) {
          chrome.push({ kind: 'chevron', x: MARGIN + (index + 1) * cellWidth + index * FLOW_GAP + FLOW_GAP / 2, y: y + 2 * BAND + cellHeight / 2 });
        }
      });
      maxContent = Math.max(maxContent, content);
      y += 2 * BAND + cellHeight + ROW_GAP;
    }
  }

  const width = rows.length === 0 ? 2 * MARGIN : maxContent + 2 * MARGIN;
  const height = rows.length === 0 ? 2 * MARGIN : y - ROW_GAP + MARGIN;
  return { width, height, items: [...chrome, ...boards] };
};

/**
 * Plan the wall picture: the largest scale in [`SCALE_MIN`, `SCALE_MAX`] whose width and height fit
 * both bounds (binary search, 30 steps; width and height grow with scale). Not even `SCALE_MIN` fits
 * → `{ error: 'too-large' }`. `small` is true when any board is narrower than `WALL_PICTURE_LABEL_MIN`.
 */
export const planWallPicture = (input: {
  rows: readonly WallRowPlan[];
  viewports: readonly Viewport[];
  sourceOf: (screen: string, viewport: string) => BoardSource;
}): WallPicturePlan | { error: 'too-large' } => {
  const { rows, viewports, sourceOf } = input;
  return fitPicture((scale) => computeRows(scale, rows, viewports, sourceOf));
};

/** One line of a note for the glyph font: the first line, collapsed (the KI-44 fallback still applies when drawn). */
const firstLine = (text: string): string => (text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * The arranged wall (Phase 4 AD-C2): every board, header and note at its placed box, the whole wall
 * scaled as one (so the picture is what the user arranged), within the same caps and scale range as
 * `planWallPicture`. Each board's frame sits below its label strip; the label band is drawn at fixed
 * picture px above the frame, over the boards, so it reads at any scale. A link card is a box naming its
 * target. Arrows are not drawn.
 */
export const planArrangedWallPicture = (input: {
  placed: PlacedWall;
  viewports: readonly Viewport[];
  sourceOf: (screen: string, viewport: string) => BoardSource;
}): WallPicturePlan | { error: 'too-large' } => {
  const { placed, viewports, sourceOf } = input;
  const bounds = placed.placement.bounds;
  const titles = new Map(placed.screens.map((screen) => [screen.id, screen.title]));
  const at = (scale: number): { width: number; height: number; items: PictureItem[] } => {
    if (bounds === null) return { width: 2 * MARGIN, height: 2 * MARGIN, items: [] };
    const to = (box: Box): Box => ({
      x: MARGIN + Math.round((box.x - bounds.x) * scale),
      y: MARGIN + BAND + Math.round((box.y - bounds.y) * scale),
      width: Math.max(1, Math.round(box.width * scale)),
      height: Math.max(1, Math.round(box.height * scale)),
    });
    const underlay: PictureItem[] = [];
    const boards: PictureItem[] = [];
    const cards: PictureItem[] = [];
    const overlay: PictureItem[] = [];
    for (const note of placed.placement.notes) {
      // Sections lie under the boards, everything else over them, as on the wall; the check reads no other design, so it names the target.
      if (note.kind === 'link') {
        cards.push({ kind: 'note', box: to(note.box), prefix: 'LINK · ', name: note.target, suffix: '', fallback: 'CARD' });
        continue;
      }
      (note.kind === 'section' ? underlay : cards).push({ kind: 'note', box: to(note.box), prefix: '', name: firstLine(note.text), suffix: '', fallback: note.kind.toUpperCase() });
    }
    for (const head of placed.heads) overlay.push({ kind: 'head', box: { ...to(head.box), height: BAND }, prefix: '', name: head.name, suffix: ` · ${head.detail.toUpperCase()}`, fallback: head.rowId });
    for (const board of placed.placement.boards) {
      const frame = to({ x: board.box.x, y: board.box.y + ARTBOARD_LABEL_HEIGHT, width: board.box.width, height: Math.max(1, board.box.height - ARTBOARD_LABEL_HEIGHT) });
      const label = viewports.find((viewport) => viewport.id === board.viewport)?.label ?? board.viewport;
      boards.push({ kind: 'board', box: frame, source: sourceOf(board.screen, board.viewport) });
      overlay.push({ kind: 'label', box: { x: frame.x, y: frame.y - BAND, width: frame.width, height: BAND }, prefix: '', name: titles.get(board.screen) ?? board.screen, suffix: ` · ${label}`, fallback: board.screen });
    }
    return {
      width: 2 * MARGIN + Math.max(1, Math.round(bounds.width * scale)),
      height: 2 * MARGIN + BAND + Math.max(1, Math.round(bounds.height * scale)),
      items: [...underlay, ...boards, ...cards, ...overlay, ...(placed.drawings === null ? [] : [{ kind: 'drawings' as const, box: to(placed.drawings.bounds) }])],
    };
  };
  return fitPicture(at);
};

/** The largest scale in [`SCALE_MIN`, `SCALE_MAX`] whose picture fits both bounds, and the plan at it. */
const fitPicture = (at: (scale: number) => { width: number; height: number; items: PictureItem[] }): WallPicturePlan | { error: 'too-large' } => {
  const fits = (metrics: { width: number; height: number }): boolean =>
    metrics.width <= WALL_PICTURE_SIDE_MAX && metrics.height <= WALL_PICTURE_SIDE_MAX && metrics.width * metrics.height <= WALL_PICTURE_PIXELS_MAX;
  if (!fits(at(WALL_PICTURE_SCALE_MIN))) return { error: 'too-large' };
  // The largest scale that fits: the maximum itself when it fits, else a binary search down to it.
  let scale = WALL_PICTURE_SCALE_MAX;
  if (!fits(at(scale))) {
    let lo = WALL_PICTURE_SCALE_MIN;
    let hi = WALL_PICTURE_SCALE_MAX;
    for (let step = 0; step < 30; step += 1) {
      const mid = (lo + hi) / 2;
      if (fits(at(mid))) lo = mid;
      else hi = mid;
    }
    scale = lo;
  }
  const { width, height, items } = at(scale);
  const small = items.some((item) => item.kind === 'board' && item.box.width < WALL_PICTURE_LABEL_MIN);
  return { width, height, scale, small, items };
};

/** Centre a placeholder caption in its box, then draw it (cut to the box when it is too small). */
const drawPlaceholder = (canvas: ReturnType<typeof createCanvas>, box: Box, text: string): void => {
  const scale: 1 | 2 = text.length * 12 <= box.width ? 2 : 1;
  const textWidth = text.length * 6 * scale;
  const x = box.x + Math.max(0, Math.floor((box.width - textWidth) / 2));
  const bandTop = box.y + Math.max(0, Math.floor((box.height - BAND) / 2));
  drawText(canvas, x, bandTop, box.width - (x - box.x), text, scale);
};

/**
 * Draw the plan into one PNG. Each board is read through `readPng` (null when unreadable), decoded
 * (a `PngStitchError` draws "NOT CHECKED"), scaled and bordered; a board with no pixels is a labelled
 * placeholder. The clock and signal are checked before every board, and the loop yields between
 * boards, so the service keeps answering. Over the deadline or aborted → `{ error: 'time' }`.
 */
export const composeWallPicture = async (
  plan: WallPicturePlan,
  deps: { readPng: (rel: string) => Promise<Buffer | null>; drawings?: Buffer | null; deadlineAt: number; clock: () => number; signal?: AbortSignal },
): Promise<Buffer | { error: 'time' }> => {
  const { readPng, deadlineAt, clock, signal } = deps;
  const canvas = createCanvas(plan.width, plan.height, GROUND);
  for (const item of plan.items) {
    if (item.kind === 'head' || item.kind === 'label') {
      drawText(canvas, item.box.x, item.box.y, item.box.width, captionText(item), 2);
    } else if (item.kind === 'note') {
      fillBox(canvas, item.box, NOTE_FILL);
      strokeBox(canvas, item.box, BOARD_STROKE);
      drawText(canvas, item.box.x + 4, item.box.y + 4, Math.max(1, item.box.width - 8), captionText(item), item.box.height >= 2 * BAND ? 2 : 1);
    } else if (item.kind === 'chevron') {
      drawChevron(canvas, item.x, item.y, CHEVRON_SIZE);
    } else if (item.kind === 'drawings') {
      // A picture that isn't there or can't be read is left out; the caller has said so.
      if (deps.drawings === undefined || deps.drawings === null) continue;
      try {
        drawOver(canvas, decodePng(deps.drawings), item.box);
      } catch (error) {
        if (!(error instanceof PngStitchError)) throw error;
      }
    } else {
      if (clock() > deadlineAt || signal?.aborted === true) return { error: 'time' };
      const box = item.box;
      let decoded: DecodedPng | null = null;
      if (item.source.kind === 'png') {
        const bytes = await readPng(item.source.rel);
        if (bytes !== null) {
          try {
            decoded = decodePng(bytes);
          } catch (error) {
            if (!(error instanceof PngStitchError)) throw error;
          }
        }
      }
      if (decoded !== null) {
        drawScaled(canvas, decoded, box);
        strokeBox(canvas, box, BOARD_STROKE);
      } else {
        fillBox(canvas, box, PLACEHOLDER_FILL);
        strokeBox(canvas, box, BOARD_STROKE);
        drawPlaceholder(canvas, box, item.source.kind === 'not-written' ? 'NOT WRITTEN YET' : 'NOT CHECKED');
      }
      await yieldToEventLoop();
    }
  }
  return encodeCanvasAsync(canvas);
};