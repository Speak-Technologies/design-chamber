// Which pictures a board check makes (documentation/specs/phase-4-whiteboard-technical.md AD-26 "Which pictures the
// check makes"). Pure: the caller hands in each board page already placed and laid out (its content box, its
// sections and the items in no section), and gets back the regions to draw, their scales and file names, and what
// the caps left out. Every number is in limits.ts.
//
// - One overview per board page, at `min(1, 4096 / longest side, sqrt(16e6 / area))`.
// - A **large** page (overview scale under the readable floor, or more than `BOARD_CHECK_DETAIL_ITEMS` items) adds
//   section pictures (top-level sections in reading order, then the nested sections of a parent that needed tiles)
//   and loose areas (items in no section, clustered on a `LOOK_SIDE_MAX`-unit grid, biggest first).
// - A detail region drawn below the readable floor is cut into at most `BOARD_CHECK_TILES_MAX` tiles of at most
//   `LOOK_SIDE_MAX` px at scale 0.5 or more; past that, that many tiles at the scale that fits (said in the output).
// - Caps: `BOARD_CHECK_PAGES_MAX` pages, `BOARD_CHECK_SECTION_PICTURES_MAX` detail pictures per page,
//   `BOARD_CHECK_PNGS_MAX` pictures and `BOARD_CHECK_RUN_PIXELS_MAX` pixels a run. Overviews are admitted first, then
//   each page's details in page order; whatever is left out is counted and named per page.
//
// File names are built from ids that already passed `BOARD_ID_PATTERN` (filename-safe), cut so a name stays short;
// case-only clashes are made unique by the check's writer (`pngNames`).

import {
  BOARD_CHECK_AREAS_PER_PAGE,
  BOARD_CHECK_DETAIL_ITEMS,
  BOARD_CHECK_PAGES_MAX,
  BOARD_CHECK_PICTURE_PIXELS_MAX,
  BOARD_CHECK_PICTURE_SIDE_MAX,
  BOARD_CHECK_PNGS_MAX,
  BOARD_CHECK_RUN_PIXELS_MAX,
  BOARD_CHECK_SECTION_PICTURES_MAX,
  BOARD_CHECK_TILES_MAX,
  BOARD_ID_PATTERN,
  LOOK_SCALE_MIN,
  LOOK_SIDE_MAX,
} from '../limits.ts';
import type { Rect } from '../types.ts';

/** Board units around a page's content in its overview, and around a section or area in its detail picture. */
export const PAGE_MARGIN = 80;
export const DETAIL_MARGIN = 40;
/** Space kept around a selection in an export (the export sheet shows the size with it). */
export const SELECTION_MARGIN = 40;
/** The region of a page with nothing on it. */
export const EMPTY_PAGE_REGION: Readonly<Rect> = Object.freeze({ x: -PAGE_MARGIN, y: -PAGE_MARGIN, w: 800, h: 600 });
/** How much of an id goes into a file name, so the longest name stays well inside the report's name pattern. */
const NAME_ID_MAX = 40;

export type PlanSection = {
  id: string;
  /** The section's drawn box. */
  box: Rect;
  /** The section that holds it, or null for a top-level section. */
  parent: string | null;
};

export type PlanLooseItem = { id: string; box: Rect };

export type PlanPage = {
  id: string;
  /** Every drawn item's bounds together, or null for an empty page. */
  content: Rect | null;
  /** Items on the page (all types), for the large-page rule. */
  itemCount: number;
  /** Sections in file order. */
  sections: readonly PlanSection[];
  /** Items in no section (sections and connectors left out), for the loose areas. */
  loose: readonly PlanLooseItem[];
};

export type BoardPictureKind = 'page' | 'section' | 'area';

export type PlannedBoardPicture = {
  kind: BoardPictureKind;
  /** File name without `.png`. */
  name: string;
  page: string;
  /** The section pictured; null for a page overview or a loose area. */
  section: string | null;
  /** 1-based area number on the page (`area` only). */
  area: number | null;
  /** Board units. */
  region: Rect;
  scale: number;
  width: number;
  height: number;
  readable: boolean;
  /** 1 to `BOARD_CHECK_TILES_MAX` when the region was tiled, else null. */
  tile: number | null;
  /** Tiles the region needed at the readable floor, when that was more than the cap (the rest is for `dc look`). */
  cut: number | null;
};

/** What a cap left out on one page: the pictures, and the sections and areas that got none. */
export type BoardPictureGap = { page: string; pictures: number; sections: string[]; areas: number; overview: boolean };

export type BoardPicturePlan = { pictures: PlannedBoardPicture[]; skipped: number; gaps: BoardPictureGap[] };

// ---- geometry ----

const finite = (n: number): boolean => Number.isFinite(n);
const isRect = (r: Rect): boolean => finite(r.x) && finite(r.y) && finite(r.w) && finite(r.h) && r.w >= 0 && r.h >= 0;
const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });
const union = (a: Rect | null, b: Rect): Rect => {
  if (a === null) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
/** Never a zero side: a picture is at least one unit each way. */
const atLeastOne = (r: Rect): Rect => ({ x: r.x, y: r.y, w: Math.max(1, r.w), h: Math.max(1, r.h) });
const px = (units: number, scale: number): number => Math.max(1, Math.round(units * scale));

/** The overview scale: 1, or what keeps the longest side at 4,096 px and the picture at 16 MP. */
export const overviewScale = (region: Rect): number => {
  const longest = Math.max(region.w, region.h, 1);
  return Math.min(1, BOARD_CHECK_PICTURE_SIDE_MAX / longest, Math.sqrt(BOARD_CHECK_PICTURE_PIXELS_MAX / Math.max(1, region.w * region.h)));
};

/** A detail picture's scale before tiling: 1, or what fits the longest side in one `LOOK_SIDE_MAX` picture. */
export const detailScale = (region: Rect): number => Math.min(1, LOOK_SIDE_MAX / Math.max(region.w, region.h, 1));

/** Rounded down to four places, so a scale never draws a side past its cap. */
const floorScale = (scale: number): number => Math.floor(scale * 10_000) / 10_000;

type Tiling = { scale: number; cols: number; rows: number; needed: number };

/**
 * How a detail region is drawn: one picture when it fits at the readable floor or better; else tiles at the floor;
 * past the tile cap, the grid of at most that many tiles with the largest scale that fits `LOOK_SIDE_MAX` a side.
 */
export const tilingOf = (region: Rect): Tiling => {
  const single = detailScale(region);
  if (single >= LOOK_SCALE_MIN) return { scale: floorScale(single), cols: 1, rows: 1, needed: 1 };
  const side = LOOK_SIDE_MAX / LOOK_SCALE_MIN;
  const cols = Math.ceil(region.w / side);
  const rows = Math.ceil(region.h / side);
  const needed = cols * rows;
  if (needed <= BOARD_CHECK_TILES_MAX) return { scale: LOOK_SCALE_MIN, cols, rows, needed };
  let best: Tiling = { scale: 0, cols: 1, rows: 1, needed };
  for (let c = 1; c <= BOARD_CHECK_TILES_MAX; c += 1) {
    for (let r = 1; c * r <= BOARD_CHECK_TILES_MAX; r += 1) {
      const scale = Math.min(1, LOOK_SIDE_MAX / Math.max(1, region.w / c), LOOK_SIDE_MAX / Math.max(1, region.h / r));
      if (scale > best.scale + 1e-12) best = { scale: floorScale(scale), cols: c, rows: r, needed };
    }
  }
  return best;
};

/** Reading order: rows from the top (a box joins a row when its top is above the row's first box's middle), left to right in a row. */
export const readingOrder = <T extends { box: Rect }>(entries: readonly T[]): T[] => {
  const byTop = entries.map((entry, index) => ({ entry, index })).sort((a, b) => a.entry.box.y - b.entry.box.y || a.entry.box.x - b.entry.box.x || a.index - b.index);
  const rows: { limit: number; members: { entry: T; index: number }[] }[] = [];
  for (const one of byTop) {
    const row = rows[rows.length - 1];
    if (row !== undefined && one.entry.box.y < row.limit) row.members.push(one);
    else rows.push({ limit: one.entry.box.y + one.entry.box.h / 2, members: [one] });
  }
  return rows.flatMap((row) => row.members.sort((a, b) => a.entry.box.x - b.entry.box.x || a.index - b.index).map((one) => one.entry));
};

/** Loose items clustered on a `LOOK_SIDE_MAX`-unit grid by their centres, adjacent cells (diagonals too) joined; biggest first. */
export const looseAreas = (items: readonly PlanLooseItem[]): { box: Rect; count: number }[] => {
  const cell = LOOK_SIDE_MAX;
  const cells = new Map<string, { cx: number; cy: number; items: PlanLooseItem[] }>();
  for (const item of items) {
    if (!isRect(item.box)) continue;
    const cx = Math.floor((item.box.x + item.box.w / 2) / cell);
    const cy = Math.floor((item.box.y + item.box.h / 2) / cell);
    const key = `${cx},${cy}`;
    const found = cells.get(key);
    if (found === undefined) cells.set(key, { cx, cy, items: [item] });
    else found.items.push(item);
  }
  const seen = new Set<string>();
  const clusters: { box: Rect; count: number; first: number }[] = [];
  let order = 0;
  for (const [key, start] of cells) {
    if (seen.has(key)) continue;
    seen.add(key);
    const stack = [start];
    let box: Rect | null = null;
    let count = 0;
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined) break;
      for (const item of current.items) box = union(box, item.box);
      count += current.items.length;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const next = `${current.cx + dx},${current.cy + dy}`;
          const neighbour = cells.get(next);
          if (neighbour !== undefined && !seen.has(next)) {
            seen.add(next);
            stack.push(neighbour);
          }
        }
      }
    }
    if (box !== null) clusters.push({ box, count, first: order });
    order += 1;
  }
  return clusters.sort((a, b) => b.count - a.count || a.first - b.first).map(({ box, count }) => ({ box, count }));
};

const idPart = (id: string): string => (BOARD_ID_PATTERN.test(id) ? id.slice(0, NAME_ID_MAX) : 'x');

/** The pictures of one detail region: one, or its tiles in reading order. */
const detailPictures = (base: Omit<PlannedBoardPicture, 'region' | 'scale' | 'width' | 'height' | 'readable' | 'tile' | 'cut' | 'name'>, name: string, box: Rect): PlannedBoardPicture[] => {
  const region = atLeastOne(grow(box, DETAIL_MARGIN));
  const tiling = tilingOf(region);
  const readable = tiling.scale >= LOOK_SCALE_MIN;
  const cut = tiling.needed > BOARD_CHECK_TILES_MAX ? tiling.needed : null;
  if (tiling.cols * tiling.rows === 1) {
    return [{ ...base, name, region, scale: tiling.scale, width: px(region.w, tiling.scale), height: px(region.h, tiling.scale), readable, tile: null, cut }];
  }
  const out: PlannedBoardPicture[] = [];
  // At the floor a tile is the floor's full side (the last in a row or column is what is left); past the tile cap
  // the region is split evenly.
  const atFloor = cut === null;
  const sideW = atFloor ? LOOK_SIDE_MAX / LOOK_SCALE_MIN : region.w / tiling.cols;
  const sideH = atFloor ? LOOK_SIDE_MAX / LOOK_SCALE_MIN : region.h / tiling.rows;
  for (let r = 0; r < tiling.rows; r += 1) {
    for (let c = 0; c < tiling.cols; c += 1) {
      const tileRegion = atLeastOne({ x: region.x + c * sideW, y: region.y + r * sideH, w: Math.min(sideW, region.w - c * sideW), h: Math.min(sideH, region.h - r * sideH) });
      const tile = out.length + 1;
      out.push({ ...base, name: `${name}-t${tile}`, region: tileRegion, scale: tiling.scale, width: px(tileRegion.w, tiling.scale), height: px(tileRegion.h, tiling.scale), readable, tile, cut });
    }
  }
  return out;
};

type Candidate = { picture: PlannedBoardPicture; pageIndex: number; order: number; section: string | null; area: number | null };

/** One page's detail pictures, in the order they are admitted. */
const pageDetails = (page: PlanPage): PlannedBoardPicture[] => {
  const pageName = idPart(page.id);
  const out: PlannedBoardPicture[] = [];
  const sections = page.sections.filter((section) => isRect(section.box) && BOARD_ID_PATTERN.test(section.id));
  const known = new Set(sections.map((section) => section.id));
  const childrenOf = new Map<string | null, PlanSection[]>();
  for (const section of sections) {
    // A parent that is not a section on this page makes it top level.
    const parent = section.parent !== null && known.has(section.parent) ? section.parent : null;
    const list = childrenOf.get(parent);
    if (list === undefined) childrenOf.set(parent, [section]);
    else list.push(section);
  }
  // Top-level sections in reading order, then the children of each that needed tiles (breadth first, bounded by the
  // section count: every section is visited once).
  const queue: PlanSection[] = readingOrder(childrenOf.get(null) ?? []);
  const visited = new Set<string>();
  for (let n = 0; n < queue.length; n += 1) {
    const section = queue[n];
    if (section === undefined || visited.has(section.id)) continue;
    visited.add(section.id);
    const pictures = detailPictures({ kind: 'section', page: page.id, section: section.id, area: null }, `section-${pageName}-${idPart(section.id)}`, section.box);
    out.push(...pictures);
    if ((pictures[0]?.scale ?? 1) < LOOK_SCALE_MIN || pictures.length > 1) queue.push(...readingOrder(childrenOf.get(section.id) ?? []));
  }
  const areas = looseAreas(page.loose).slice(0, BOARD_CHECK_AREAS_PER_PAGE);
  areas.forEach((area, index) => {
    out.push(...detailPictures({ kind: 'area', page: page.id, section: null, area: index + 1 }, `area-${pageName}-${index + 1}`, area.box));
  });
  return out;
};

/** The overview of one page. */
const overviewOf = (page: PlanPage): PlannedBoardPicture => {
  const region = page.content !== null && isRect(page.content) ? atLeastOne(grow(page.content, PAGE_MARGIN)) : { ...EMPTY_PAGE_REGION };
  const scale = floorScale(overviewScale(region));
  return {
    kind: 'page',
    name: `page-${idPart(page.id)}`,
    page: page.id,
    section: null,
    area: null,
    region,
    scale,
    width: Math.min(BOARD_CHECK_PICTURE_SIDE_MAX, px(region.w, scale)),
    height: Math.min(BOARD_CHECK_PICTURE_SIDE_MAX, px(region.h, scale)),
    readable: scale >= LOOK_SCALE_MIN,
    tile: null,
    cut: null,
  };
};

/** A page needs detail pictures: its overview is too small to read, or it has many items. */
export const isLargePage = (page: PlanPage, overview: PlannedBoardPicture): boolean => overview.scale < LOOK_SCALE_MIN || page.itemCount > BOARD_CHECK_DETAIL_ITEMS;

/** AD-26: every board page's overview, and the section and area pictures of large pages, within the caps. */
export const planBoardPictures = (pages: readonly PlanPage[]): BoardPicturePlan => {
  const overviews: Candidate[] = [];
  const details: Candidate[][] = [];
  pages.forEach((page, pageIndex) => {
    const overview = overviewOf(page);
    overviews.push({ picture: overview, pageIndex, order: 0, section: null, area: null });
    const list = isLargePage(page, overview) ? pageDetails(page) : [];
    details.push(list.map((picture, index) => ({ picture, pageIndex, order: index + 1, section: picture.section, area: picture.area })));
  });

  const admitted: Candidate[] = [];
  const left: Candidate[] = [];
  let pixels = 0;
  const fits = (candidate: Candidate): boolean => {
    const cost = candidate.picture.width * candidate.picture.height;
    if (admitted.length >= BOARD_CHECK_PNGS_MAX || pixels + cost > BOARD_CHECK_RUN_PIXELS_MAX) return false;
    admitted.push(candidate);
    pixels += cost;
    return true;
  };
  for (const candidate of overviews) {
    if (candidate.pageIndex >= BOARD_CHECK_PAGES_MAX || !fits(candidate)) left.push(candidate);
  }
  details.forEach((list, pageIndex) => {
    let taken = 0;
    for (const candidate of list) {
      if (pageIndex >= BOARD_CHECK_PAGES_MAX || taken >= BOARD_CHECK_SECTION_PICTURES_MAX || !fits(candidate)) left.push(candidate);
      else taken += 1;
    }
  });

  admitted.sort((a, b) => a.pageIndex - b.pageIndex || a.order - b.order);
  // A gap per page, naming the sections and areas that got no picture at all (a tile left out of a pictured one is counted, not named).
  const gaps: BoardPictureGap[] = [];
  const pictured = new Set(admitted.map((candidate) => `${candidate.pageIndex}|${candidate.section ?? ''}|${candidate.area ?? ''}`));
  const byPage = new Map<number, BoardPictureGap>();
  for (const candidate of left) {
    const page = pages[candidate.pageIndex];
    if (page === undefined) continue;
    let gap = byPage.get(candidate.pageIndex);
    if (gap === undefined) {
      gap = { page: page.id, pictures: 0, sections: [], areas: 0, overview: false };
      byPage.set(candidate.pageIndex, gap);
    }
    gap.pictures += 1;
    if (candidate.picture.kind === 'page') gap.overview = true;
    const key = `${candidate.pageIndex}|${candidate.section ?? ''}|${candidate.area ?? ''}`;
    if (pictured.has(key)) continue;
    pictured.add(key);
    if (candidate.section !== null) gap.sections.push(candidate.section);
    else if (candidate.area !== null) gap.areas += 1;
  }
  for (const index of [...byPage.keys()].sort((a, b) => a - b)) {
    const gap = byPage.get(index);
    if (gap !== undefined) gaps.push(gap);
  }
  return { pictures: admitted.map((candidate) => candidate.picture), skipped: left.length, gaps };
};
