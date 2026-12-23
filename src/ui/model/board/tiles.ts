// Tile math for the board's static layer (WB AD-13): the board is drawn into square tiles of `TILE_PX` device px
// at one zoom (the "level"), so panning only moves finished pictures and text is rasterised once per level, never
// re-drawn at a slightly different place each frame (no shimmer). A pan or zoom gesture shows the current level's
// tiles moved and scaled; 120 ms after it rests the level becomes the camera's zoom and tiles redraw sharp. Pure.

import type { Camera } from './camera.ts';
import type { Box } from './geometry.ts';

export const TILE_PX = 256;
/** During a gesture the level is kept while the zoom stays within this factor of it (tiles copied at most about two
 * screens of pixels a frame); past that it moves to the nearest ladder level. */
export const LEVEL_KEEP_FACTOR = Math.SQRT2;
/** Tiles kept in memory (each is TILE_PX² × 4 bytes, 256 KB): 80 MB at most. */
export const TILE_CACHE_MAX = 320;
/** Ring of tiles around the view drawn ahead while idle, so a pan finds them ready. */
export const TILE_PREFETCH_RING = 1;

export type TileCoord = { tx: number; ty: number };

/** Board units one tile covers at `level` (zoom) and `dpr`. */
export const tileWorldSize = (level: number, dpr: number): number => TILE_PX / (level * dpr);

export const tileKey = (level: number, tx: number, ty: number): string => `${level.toFixed(5)}:${tx}:${ty}`;

/** The board box a tile covers. */
export const tileBox = (level: number, dpr: number, t: TileCoord): Box => {
  const s = tileWorldSize(level, dpr);
  return { x: t.tx * s, y: t.ty * s, w: s, h: s };
};

/** Tiles at `level` that cover the board box `world`, grown by `ring` tiles; centre first unless `sorted` is false. */
export const tilesFor = (world: Box, level: number, dpr: number, ring = 0, sorted = true): TileCoord[] => {
  const s = tileWorldSize(level, dpr);
  const x0 = Math.floor(world.x / s) - ring;
  const y0 = Math.floor(world.y / s) - ring;
  const x1 = Math.floor((world.x + world.w) / s) + ring;
  const y1 = Math.floor((world.y + world.h) / s) + ring;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const out: TileCoord[] = [];
  // A degenerate camera must not ask for millions of tiles.
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return out;
  for (let ty = y0; ty <= y1; ty += 1) for (let tx = x0; tx <= x1; tx += 1) out.push({ tx, ty });
  return sorted ? out.sort((a, b) => Math.hypot(a.tx - cx, a.ty - cy) - Math.hypot(b.tx - cx, b.ty - cy)) : out;
};

/**
 * Where a tile of `level` lands on the device canvas under `camera`: whole device px, computed from the tile's two
 * edges so neighbours meet exactly (no seams when scaled). At the level's own zoom it is an unscaled copy.
 */
export const tileDeviceRect = (camera: Camera, level: number, dpr: number, t: TileCoord): { x: number; y: number; w: number; h: number } => {
  const k = camera.scale / level;
  const ox = Math.round(camera.x * dpr);
  const oy = Math.round(camera.y * dpr);
  const x0 = Math.round(t.tx * TILE_PX * k) + ox;
  const y0 = Math.round(t.ty * TILE_PX * k) + oy;
  const x1 = Math.round((t.tx + 1) * TILE_PX * k) + ox;
  const y1 = Math.round((t.ty + 1) * TILE_PX * k) + oy;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/** Gesture levels sit on this ladder (powers of √2), so zooming back and forth finds tiles it already drew. */
export const LEVEL_STEP = Math.SQRT2;

/** The ladder level nearest `scale`: tiles drawn at it are scaled by 0.84 to 1.19 on screen. */
export const ladderLevel = (scale: number): number => LEVEL_STEP ** Math.round(Math.log(scale) / Math.log(LEVEL_STEP));

/**
 * The level to draw at: at rest the camera's zoom (sharp); during a gesture the current level while the zoom stays
 * within LEVEL_KEEP_FACTOR of it (no redraw), else the nearest ladder level. A gesture never draws tiles scaled
 * below 1/LEVEL_KEEP_FACTOR, so a frame copies at most about two screens of pixels.
 */
export const nextLevel = (level: number | null, scale: number, gesturing: boolean): number => {
  if (level === null || !gesturing) return scale;
  const ratio = scale / level;
  return ratio > LEVEL_KEEP_FACTOR || ratio < 1 / LEVEL_KEEP_FACTOR ? ladderLevel(scale) : level;
};

/**
 * The static layer's canvas (AD-13) is larger than the view by this factor each way, composed from tiles at the level
 * 1:1 (a copy, no resampling) and placed by a CSS transform the compositor applies. While the view stays inside it,
 * a pan or zoom only changes the transform; zoomed out by LEVEL_KEEP_FACTOR it still covers the view.
 */
export const BASE_ROOM = 1.6;

/** The static canvas's device size for a view. */
export const baseCanvasSize = (view: { width: number; height: number }, dpr: number): { width: number; height: number } => ({
  width: Math.ceil(view.width * dpr * BASE_ROOM),
  height: Math.ceil(view.height * dpr * BASE_ROOM),
});

/** What the static canvas holds: drawn through `camera` (scale = the level), it shows the board box `world`. */
export type BaseComposition = { camera: Camera; world: Box };

/** The composition at `level` centred on the view of `camera`, filling a canvas of `room` device px. */
export const baseComposition = (camera: Camera, view: { width: number; height: number }, level: number, dpr: number, room: { width: number; height: number }): BaseComposition => {
  const cx = (view.width / 2 - camera.x) / camera.scale;
  const cy = (view.height / 2 - camera.y) / camera.scale;
  const w = room.width / (level * dpr);
  const h = room.height / (level * dpr);
  // Whole device px, so tiles copy onto it without resampling.
  const at: Camera = { x: Math.round((w / 2 - cx) * level * dpr) / dpr, y: Math.round((h / 2 - cy) * level * dpr) / dpr, scale: level };
  return { camera: at, world: { x: -at.x / level, y: -at.y / level, w, h } };
};

/**
 * The CSS transform (origin 0 0) that shows a canvas composed through `composed` as the view through `camera`. At the
 * same zoom it moves by whole device px only, so the picture stays sharp.
 */
export const baseTransform = (composed: Camera, camera: Camera, dpr: number): { x: number; y: number; k: number } => {
  const k = camera.scale / composed.scale;
  const x = camera.x - composed.x * k;
  const y = camera.y - composed.y * k;
  if (Math.abs(k - 1) < 1e-9) return { x: Math.round(x * dpr) / dpr, y: Math.round(y * dpr) / dpr, k: 1 };
  return { x, y, k };
};

/** The device pixel ratio the board draws at: the screen's, at most 2 (AD-13). */
export const boardDpr = (devicePixelRatio: number): number => (Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? Math.min(2, Math.max(1, devicePixelRatio)) : 1);

/**
 * Whether items changed places in the stack between two versions of a page (a z operation), so everything redraws.
 * `before` and `after` are the page's ids bottom first, `was` and `now` what each version draws.
 */
export const restacked = (before: readonly string[], after: readonly string[], was: ReadonlyMap<string, unknown>, now: ReadonlyMap<string, unknown>): boolean => {
  // Only what both versions draw can have changed places: a hidden item has no drawing in either.
  const stays = new Set(after);
  const drawn = (id: string): boolean => was.has(id) && now.has(id);
  const old = before.filter((id) => stays.has(id) && drawn(id));
  const next = after.filter(drawn);
  return old.length !== next.length || old.some((id, i) => id !== next[i]);
};
