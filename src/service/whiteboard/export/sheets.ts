// What a board export draws (documentation/specs/phase-4-whiteboard-technical.md AD-22): the board's pages built as the
// editor draws them, cut into sheets (one picture, one PDF page or one SVG file each). Pure: no disk, no browser.
//
// - The scene is the editor's own code: placement for items without a place, the real connector routes, and mind maps
//   from the editor's layout (`mapGeometry`, `mapScene`) in place of the shared builder's stand-in box, with the
//   connectors that end on a map drawn to its real frame.
// - A page is its content with a margin (what the check pictures too); a section is its box, with everything that
//   meets it, cut at its edge; a selection is the chosen items, what they hold, and the lines between two of them.
// - Everything named here (titles, ids) is agent text: the callers clean it where it is shown or put in a file name.

import type { BoardExportWhat } from '../../../shared/api.ts';
import type { Rect } from '../../../shared/types.ts';
import { isBoardMediaRel } from '../../../shared/board/media-rel.ts';
import { EMPTY_PAGE_REGION, PAGE_MARGIN } from '../../../shared/board/picture-plan.ts';
import { placedPage, presentStepsOf } from '../../../shared/board/present.ts';
import { createRouter } from '../../../shared/board/route.ts';
import { boxesMeet, buildItem, buildScene, type Scene, type SceneItem, type SceneLook } from '../../../shared/board/scene/build.ts';
import type { BoardFile, BoardId, BoardItem, BoardPage } from '../../../shared/board/schema.ts';
import type { TextLayout } from '../../../shared/board/fonts/layout.ts';
import { ApiError } from '../../http.ts';
import { mapGeometry } from '../../../ui/model/board/mindmap/geometry.ts';
import { mapScene } from '../../../ui/model/board/mindmap/scene.ts';

export type DrawnPage = {
  page: BoardPage;
  scene: Scene;
  /** Where each item, and each mind map topic, is drawn (a comment's pin follows these). */
  boxes: ReadonlyMap<string, Rect>;
};

export type SheetKind = 'page' | 'section' | 'selection';

/** One picture, PDF page or SVG file. */
export type Sheet = {
  kind: SheetKind;
  page: BoardId;
  /** The page's or section's own title (agent text). */
  title: string;
  /** The part of the board shown, in board units. */
  region: Rect;
  scene: Scene;
  boxes: ReadonlyMap<string, Rect>;
};

export const GONE = {
  page: "That board page isn't on this board any more.",
  section: "That section isn't on this board any more.",
  selection: "Those items aren't on this board any more.",
} as const;

/** Space kept around a selection. */
export const SELECTION_MARGIN = 40;
/** A badge and a line's curve reach a little past a map's topics (the editor's own allowance). */
const MAP_REACH = 6;
/** Holders walked up from an item: a loop of `in` ends here. */
const HOLDERS_MAX = 64;

const grow = (b: Rect, by: number): Rect => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });

const around = (boxes: readonly Rect[]): Rect | null => {
  if (boxes.length === 0) return null;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
};

const facesOf = (items: readonly SceneItem[]): Scene['faces'] => [...new Set(items.flatMap((node) => [...node.faces]))].sort();

/** A board page as the editor draws it, mind maps included. */
export const drawPage = (page: BoardPage, look: SceneLook, textCache: Map<string, TextLayout> = new Map()): DrawnPage => {
  const placed = placedPage(page);
  // A map's stored place is its central topic; lines go to, and around, the box it is drawn in.
  const route = createRouter({ ...placed, items: placed.items.map((item) => (item.type === 'mindmap' ? { ...item, ...mapGeometry(item).bounds } : item)) });
  const byId = new Map<string, BoardItem>(placed.items.map((item) => [item.id, item]));
  const scene = buildScene({ schema: 'design-chamber/board@1', pages: [placed] }, placed.id, null, look, { route, textCache });
  const boxes = new Map<string, Rect>(scene.items.map((node) => [node.id, { ...node.box }]));
  const maps = new Map<string, SceneItem>();
  for (const node of scene.items) {
    const item = byId.get(node.id);
    if (item === undefined || item.type !== 'mindmap') continue;
    const geo = mapGeometry(item);
    const drawn = mapScene(geo, look);
    maps.set(node.id, { ...node, box: { ...geo.bounds }, bounds: grow(geo.bounds, MAP_REACH), rotation: 0, prims: drawn.parts.flatMap((part) => part.prims), faces: drawn.faces, textOverflow: false });
    boxes.set(node.id, { ...geo.bounds });
    for (const topic of geo.topics) if (!byId.has(topic.id)) boxes.set(topic.id, { ...topic.box });
  }
  if (maps.size === 0) return { page: placed, scene, boxes };
  const items = scene.items.map((node) => {
    const map = maps.get(node.id);
    if (map !== undefined) return map;
    const item = byId.get(node.id);
    if (item === undefined || item.type !== 'connector' || !node.ends.some((end) => maps.has(end))) return node;
    // The shared builder drew this line to the stand-in box: again, to where the map is.
    return buildItem(item, { look, route, textCache, frameOf: (id) => boxes.get(id) }) ?? node;
  });
  return { page: placed, scene: { ...scene, items, bounds: around(items.map((node) => node.bounds)), faces: facesOf(items) }, boxes };
};

const withItems = (scene: Scene, items: readonly SceneItem[]): Scene => ({ ...scene, items, faces: facesOf(items) });

const pageSheet = (drawn: DrawnPage): Sheet => ({
  kind: 'page',
  page: drawn.page.id,
  title: drawn.page.title,
  region: drawn.scene.bounds === null ? { ...EMPTY_PAGE_REGION } : grow(drawn.scene.bounds, PAGE_MARGIN),
  scene: drawn.scene,
  boxes: drawn.boxes,
});

const sectionSheet = (drawn: DrawnPage, id: string): Sheet | null => {
  const node = drawn.scene.items.find((one) => one.id === id && one.type === 'section');
  if (node === undefined) return null;
  const item = drawn.page.items.find((one) => one.id === id);
  const region = { ...node.bounds };
  return { kind: 'section', page: drawn.page.id, title: typeof item?.title === 'string' ? item.title : '', region, scene: withItems(drawn.scene, drawn.scene.items.filter((one) => boxesMeet(one.bounds, region))), boxes: drawn.boxes };
};

const selectionSheet = (drawn: DrawnPage, ids: readonly string[]): Sheet | null => {
  const chosen = new Set(ids);
  const byId = new Map(drawn.page.items.map((item) => [item.id, item]));
  const isIn = (id: string): boolean => {
    let at: string | undefined = id;
    for (let steps = 0; at !== undefined && steps <= HOLDERS_MAX; steps += 1) {
      if (chosen.has(at)) return true;
      at = byId.get(at)?.in;
    }
    return false;
  };
  const drawnIds = new Set(drawn.scene.items.filter((node) => isIn(node.id)).map((node) => node.id));
  const items = drawn.scene.items.filter((node) => drawnIds.has(node.id) || (node.type === 'connector' && node.ends.length === 2 && node.ends.every((end) => drawnIds.has(end))));
  const box = around(items.map((node) => node.bounds));
  return box === null ? null : { kind: 'selection', page: drawn.page.id, title: '', region: grow(box, SELECTION_MARGIN), scene: withItems(drawn.scene, items), boxes: drawn.boxes };
};

/**
 * The sheets of an export, in order. `bySection` (the PDF) splits a page into its Present steps, so the PDF and the
 * Present view always agree. Throws `not-found` when what was asked for is not on the
 * board (any more): the route's answer, and the job's sentence when it goes while the job waits.
 */
export const sheetsOf = (board: BoardFile, what: BoardExportWhat, look: SceneLook, options: { bySection: boolean }): Sheet[] => {
  const textCache = new Map<string, TextLayout>();
  const whole = (page: BoardPage): Sheet[] => {
    const drawn = drawPage(page, look, textCache);
    if (!options.bySection) return [pageSheet(drawn)];
    return presentStepsOf(drawn.page).map((step) => (step.section === null ? null : sectionSheet(drawn, step.section)) ?? pageSheet(drawn));
  };
  if (what.scope === 'pages') return board.pages.flatMap(whole);
  const page = board.pages.find((one) => one.id === what.page);
  if (page === undefined) throw new ApiError('not-found', GONE.page);
  if (what.scope === 'page') return whole(page);
  const drawn = drawPage(page, look, textCache);
  const sheet = what.scope === 'section' ? sectionSheet(drawn, what.section) : selectionSheet(drawn, what.ids);
  if (sheet === null) throw new ApiError('not-found', what.scope === 'section' ? GONE.section : GONE.selection);
  return [sheet];
};

/** How many sheets `sheetsOf` gives, without building a scene (the job's first progress line). */
export const sheetCount = (board: BoardFile, what: BoardExportWhat, options: { bySection: boolean }): number => {
  const count = (page: BoardPage): number => (options.bySection ? presentStepsOf(placedPage(page)).length : 1);
  if (what.scope === 'pages') return board.pages.reduce((sum, page) => sum + count(page), 0);
  const page = board.pages.find((one) => one.id === what.page);
  if (page === undefined) throw new ApiError('not-found', GONE.page);
  if (what.scope === 'page') return count(page);
  if (what.scope === 'section') {
    if (!page.items.some((item) => item.id === what.section && item.type === 'section')) throw new ApiError('not-found', GONE.section);
    return 1;
  }
  const ids = new Set(what.ids);
  if (!page.items.some((item) => ids.has(item.id))) throw new ApiError('not-found', GONE.selection);
  return 1;
};

/** The snapshot picture of each embed on a sheet, by item id (the names a media route would take). */
export const snapshotsOf = (board: BoardFile): Map<string, string> => {
  const out = new Map<string, string>();
  for (const page of board.pages) for (const item of page.items) if (item.type === 'embed' && isBoardMediaRel(item.snapshot, { allowEmbeds: true })) out.set(item.id, item.snapshot);
  return out;
};

/** The sheet with each embed whose snapshot was loaded drawn as that picture; the others keep their labelled box. */
export const withSnapshots = (sheet: Sheet, snapshots: ReadonlyMap<string, string>, loaded: ReadonlyMap<string, string>): Sheet => {
  if (snapshots.size === 0) return sheet;
  const items = sheet.scene.items.map((node): SceneItem => {
    const rel = node.type === 'embed' ? snapshots.get(node.id) : undefined;
    if (rel === undefined || !loaded.has(rel)) return node;
    return { ...node, prims: [{ kind: 'image', ...node.box, rel, alt: '', crop: null, radius: 0, flipX: false, flipY: false }] };
  });
  return { ...sheet, scene: { ...sheet.scene, items } };
};

/**
 * The scale a region is drawn at: `wanted`, lowered until the picture is within the side and pixel caps. The size is
 * rounded as the SVG writer rounds it.
 */
export const fitScale = (region: Pick<Rect, 'w' | 'h'>, wanted: number, caps: { side: number; pixels: number }): { scale: number; width: number; height: number } => {
  let scale = Math.min(wanted, caps.side / region.w, caps.side / region.h, Math.sqrt(caps.pixels / (region.w * region.h)));
  const at = (s: number): { width: number; height: number } => ({ width: Math.max(1, Math.round(region.w * s)), height: Math.max(1, Math.round(region.h * s)) });
  let size = at(scale);
  // A strip thinner than a pixel is still one pixel wide: the loop is bounded, and the caps hold at any size it ends on.
  for (let steps = 0; steps < 200 && (size.width > caps.side || size.height > caps.side || size.width * size.height > caps.pixels); steps += 1) {
    scale *= 0.995;
    size = at(scale);
  }
  return { scale, ...size };
};
