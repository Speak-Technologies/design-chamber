// How a look cuts what it draws into pictures a model can read (documentation/specs/phase-4-agent-playbook.md
// C.3): every picture at most `LOOK_SIDE_MAX` on a side, never drawn below `LOOK_SCALE_MIN`, at most
// `LOOK_TILES_MAX` per target, and `LOOK_PICTURES_MAX` across a call. Pure: numbers in, numbers out, so
// every cap is tested without a browser.

import { LOOK_PICTURES_MAX, LOOK_SCALE_MIN, LOOK_SIDE_MAX, LOOK_TILES_MAX } from '../../shared/limits.ts';

/** One picture of a region, in document CSS px, drawn at `scale` device px per CSS px. */
export type Tile = { x: number; y: number; width: number; height: number };

export type TilePlan = {
  /** Device px per CSS px for every tile of the plan. */
  scale: number;
  /** The tiles shown, top to bottom, at most `tilesMax`. */
  tiles: Tile[];
  /** Every tile the region needs from where it starts (so the text can say "6 of 9"). */
  total: number;
  /** Where the first tile not shown starts (document y), or null when every tile is shown. */
  next: number | null;
};

export type TileInput = {
  /** The region, document CSS px. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Start the tiles here (document y); below `top` reads as `top`. */
  from?: number;
  /** 2 draws a small region at twice size when it stays within the side cap (an element up close). */
  prefer?: 1 | 2;
  /** A tile is at most this tall in CSS px before scaling (a system board band is 900). */
  tileHeight?: number;
  sideMax?: number;
  scaleMin?: number;
  tilesMax?: number;
};

/**
 * Tiles for a region: the largest scale up to 1 (2 for a small region with `prefer: 2`) whose width fits the
 * side cap, never below `scaleMin` (a wider region is cut to the width that fits at `scaleMin`), then tiles
 * top to bottom, each at most `sideMax / scale` CSS px tall, at most `tilesMax` of them. `next` names where
 * the rest would start, for "run again with --from".
 */
export const planTiles = (input: TileInput): TilePlan => {
  const sideMax = input.sideMax ?? LOOK_SIDE_MAX;
  const scaleMin = input.scaleMin ?? LOOK_SCALE_MIN;
  const tilesMax = input.tilesMax ?? LOOK_TILES_MAX;
  const left = Math.max(0, Math.floor(input.left));
  const top = Math.max(0, Math.floor(input.top));
  const regionWidth = Math.max(1, Math.ceil(input.width));
  const regionHeight = Math.max(1, Math.ceil(input.height));
  const bottom = top + regionHeight;

  let scale: number;
  if (input.prefer === 2 && regionWidth * 2 <= sideMax && regionHeight * 2 <= sideMax) scale = 2;
  else scale = Math.max(scaleMin, Math.min(1, sideMax / regionWidth));
  // At scaleMin a region still too wide is cut to what fits: the picture keeps its left edge.
  const width = Math.min(regionWidth, Math.floor(sideMax / scale));
  const step = Math.max(1, Math.min(Math.floor(sideMax / scale), Math.floor(input.tileHeight ?? Number.POSITIVE_INFINITY)));

  const start = Math.min(Math.max(top, Math.floor(input.from ?? top)), bottom - 1);
  const total = Math.max(1, Math.ceil((bottom - start) / step));
  const tiles: Tile[] = [];
  for (let index = 0; index < Math.min(total, tilesMax); index += 1) {
    const y = start + index * step;
    tiles.push({ x: left, y, width, height: Math.min(step, bottom - y) });
  }
  const next = total > tiles.length ? start + tiles.length * step : null;
  return { scale, tiles, total, next };
};

/** Room around an element or a board entry in its close-up, CSS px. */
export const LOOK_ELEMENT_MARGIN = 24;

/** An element's box plus the margin, clipped to the document (never a negative or empty clip). */
export const elementRegion = (box: { x: number; y: number; width: number; height: number }, doc: { width: number; height: number }, margin: number = LOOK_ELEMENT_MARGIN): Tile => {
  const x = Math.max(0, Math.floor(box.x - margin));
  const y = Math.max(0, Math.floor(box.y - margin));
  const right = Math.max(x + 1, Math.min(Math.max(1, Math.ceil(doc.width)), Math.ceil(box.x + box.width + margin)));
  const bottomEdge = Math.max(y + 1, Math.min(Math.max(1, Math.ceil(doc.height)), Math.ceil(box.y + box.height + margin)));
  return { x, y, width: right - x, height: bottomEdge - y };
};

// ---- a row or a flow, as on the wall ----

/** The caption band above each board and the gap between boards: the stitcher's own. */
export const ROW_PICTURE_GAP = 16;
export const ROW_PICTURE_BAND = 22;

/** One picture of a row: boards `start` to `end - 1`, drawn at `scale`, each cut to `cropWidth` by `cropHeight` CSS px. */
export type RowPicture = { start: number; end: number; scale: number; cropWidth: number; cropHeight: number };

export type RowPlan = { pictures: RowPicture[]; total: number };

/**
 * A row of `count` boards of one viewport, side by side as on the wall: one picture at the largest scale up
 * to 1 that fits the side cap, or, when that scale would fall below `scaleMin`, several pictures of
 * consecutive boards (as many per picture as fit at `scaleMin` or above, spread evenly). A board too tall
 * for the cap at the scale its width allows is cut at the bottom (the wall shows a board's first screen
 * height only, so this is rare). At most `tilesMax` pictures are shown; `total` says how many there are.
 */
export const planRowPictures = (input: {
  count: number;
  cellWidth: number;
  cellHeight: number;
  gap?: number;
  band?: number;
  sideMax?: number;
  scaleMin?: number;
  tilesMax?: number;
}): RowPlan => {
  const count = Math.max(0, Math.floor(input.count));
  if (count === 0) return { pictures: [], total: 0 };
  const gap = input.gap ?? ROW_PICTURE_GAP;
  const band = input.band ?? ROW_PICTURE_BAND;
  const sideMax = input.sideMax ?? LOOK_SIDE_MAX;
  const scaleMin = input.scaleMin ?? LOOK_SCALE_MIN;
  const tilesMax = input.tilesMax ?? LOOK_TILES_MAX;
  const cellWidth = Math.max(1, input.cellWidth);
  const cellHeight = Math.max(1, input.cellHeight);
  // One device px of slack per board: Chrome rounds each capture up, and the sum must stay within the cap.
  const widthScale = (k: number): number => Math.min(1, (sideMax - (k - 1) * gap - k) / (k * cellWidth));
  let perPicture = 1;
  while (perPicture < count && widthScale(perPicture + 1) >= scaleMin) perPicture += 1;
  const groups = Math.ceil(count / perPicture);
  const base = Math.floor(count / groups);
  const extra = count % groups;
  const pictures: RowPicture[] = [];
  let start = 0;
  const heightScale = (sideMax - band - 1) / cellHeight;
  for (let group = 0; group < groups; group += 1) {
    const size = base + (group < extra ? 1 : 0);
    // The largest scale both sides allow, never below scaleMin: a board still too tall (or, alone, too wide)
    // at scaleMin is cut instead. With two or more boards the width already fits at scaleMin or above.
    const scale = Math.max(scaleMin, Math.min(widthScale(size), heightScale));
    const cropHeight = Math.max(1, Math.min(cellHeight, Math.floor((sideMax - band - 1) / scale)));
    const cropWidth = Math.max(1, Math.min(cellWidth, Math.floor((sideMax - 1) / scale)));
    pictures.push({ start, end: start + size, scale, cropWidth, cropHeight });
    start += size;
  }
  return { pictures: pictures.slice(0, tilesMax), total: pictures.length };
};

// ---- the wall overview ----

/** The size an overview is drawn down to: its longest side at most `sideMax`, never enlarged. */
export const overviewSize = (width: number, height: number, sideMax: number = LOOK_SIDE_MAX): { width: number; height: number; factor: number } => {
  const factor = Math.min(1, sideMax / Math.max(1, width, height));
  return { width: Math.max(1, Math.floor(width * factor)), height: Math.max(1, Math.floor(height * factor)), factor };
};

// ---- pictures across a call ----

/** The call's picture allowance: `take` answers false once `max` pictures were granted, and remembers that it did. */
export type PictureBudget = { take: () => boolean; readonly used: number; readonly refused: boolean };

export const createPictureBudget = (max: number = LOOK_PICTURES_MAX): PictureBudget => {
  let used = 0;
  let refused = false;
  return {
    take: () => {
      if (used >= max) {
        refused = true;
        return false;
      }
      used += 1;
      return true;
    },
    get used() {
      return used;
    },
    get refused() {
      return refused;
    },
  };
};
