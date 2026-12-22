// The static layer's tile cache (WB AD-13): the board (background, grid and items) is rasterised into opaque
// TILE_PX device-px tiles at one zoom level, within a time budget per frame, and the screen is composed from
// finished tiles. A tile that is out of date (an item changed, the theme changed) keeps showing until its
// replacement is drawn; a tile not drawn yet shows the previous level's tiles scaled, and only where neither exists
// is the bare backdrop painted, so nothing flashes empty. Least recently used tiles go first past the cap.
//
// A clear layer (`clear`, a board view laid over other content) has see-through tiles: each place is wiped before its
// tile is copied there, or the stand-in and the old picture under it would show through.

import type { Camera } from '../../model/board/camera.ts';
import { boxesTouch, type Box } from '../../model/board/geometry.ts';
import { TILE_CACHE_MAX, TILE_PX, tileBox, tileDeviceRect, tileKey, tilesFor, type TileCoord } from '../../model/board/tiles.ts';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * A finished tile's picture. Where OffscreenCanvas exists, tiles are drawn on one scratch canvas and taken off it as an
 * ImageBitmap: that makes the browser rasterise the tile then, inside the frame budget that paid for it, not later in
 * one burst when many new tiles are first copied to the screen. Elsewhere each tile keeps a canvas of its own.
 */
type TileImage = ImageBitmap | HTMLCanvasElement;

type Tile = { key: string; level: number; dpr: number; coord: TileCoord; box: Box; image: TileImage; stale: boolean; used: number };

export type DeviceRect = { x: number; y: number; w: number; h: number };

export type ComposeBudget = { ms: number; gesture: boolean };

export type TileSource = {
  /** Paint the background and grid over `rect` (device px) of a surface showing the board through `camera`. */
  backdrop: (ctx: CanvasRenderingContext2D, rect: DeviceRect, camera: Camera, dpr: number) => void;
  /** Draw every item touching `box` (board units); `ctx` is already transformed to board units at `scale` device px per unit. */
  draw: (ctx: CanvasRenderingContext2D, box: Box, scale: number) => void;
};

const makeCanvas = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_PX;
  canvas.height = TILE_PX;
  return canvas;
};

const canTransfer = typeof OffscreenCanvas === 'function' && typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function';

/** Boxes that share area (touching edges do not count). */
const boxesOverlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const ctxOf = (surface: HTMLCanvasElement | OffscreenCanvas, alpha: boolean): Ctx2D | null => surface.getContext('2d', { alpha }) as Ctx2D | null;

export type TileLayer = {
  /**
   * Draw the view at `camera` from tiles of `level`, drawing missing or stale tiles while their expected cost fits the
   * budget, so the frame rate holds. At rest at least one tile is drawn per frame; during a gesture none may be, and
   * missing tiles in `visible` (default `world`) show the previous level's; missing ones outside it only the backdrop
   * (cheap; they are drawn later). Every device pixel of `world` is painted. Returns true when tiles wait.
   */
  compose: (ctx: CanvasRenderingContext2D, camera: Camera, world: Box, level: number, dpr: number, budget: ComposeBudget, now: () => number, visible?: Box) => boolean;
  /**
   * Draw the tiles the last `compose` could not show fresh (missing or out of date), those over `visible` first, while
   * the budget allows (at least one at rest), each copied straight into its place on `ctx` (composed through
   * `camera`, as the last compose was). Returns true when some remain.
   */
  fillHoles: (ctx: CanvasRenderingContext2D, camera: Camera, visible: Box, budget: ComposeBudget, now: () => number) => boolean;
  /** Draw tiles around the view ahead of a pan, within the budget. Returns true when some remain. */
  prefetch: (world: Box, level: number, dpr: number, ring: number, budgetMs: number, now: () => number) => boolean;
  /** Mark tiles touching `box` out of date. */
  invalidate: (box: Box) => void;
  /** Mark every tile out of date (theme, fonts, the grid). */
  invalidateAll: () => void;
  /** Forget everything (a new page, a new pixel ratio, dispose). */
  clear: () => void;
  stats: () => { tiles: number; drawn: number; lastTileMs: number; maxTileMs: number };
};

export const createTileLayer = (source: TileSource, clear = false): TileLayer => {
  /** Copy a tile into its place (an opaque one simply covers what was there). */
  const put = (ctx: CanvasRenderingContext2D, image: TileImage, rect: DeviceRect): void => {
    if (clear) ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h);
  };
  const tiles = new Map<string, Tile>();
  /** Canvases of evicted tiles, for reuse (the no-OffscreenCanvas path). */
  const pool: HTMLCanvasElement[] = [];
  let scratch: OffscreenCanvas | null = null;
  const release = (image: TileImage): void => {
    if (image instanceof HTMLCanvasElement) pool.push(image);
    else image.close();
  };
  let tick = 0;
  let drawn = 0;
  let lastTileMs = 0;
  let maxTileMs = 0;
  /** A running estimate of what one tile costs, so a gesture frame does not start one it cannot finish. */
  let tileEstimate = 4;
  /** Tiles the last compose drew stale or not at all, at `holeLevel`. */
  let holes: TileCoord[] = [];
  let holeLevel = 1;
  let holeDpr = 1;
  /** The level composed before the current one: its tiles stand in while the current level's are drawn. */
  let lastLevel: number | null = null;
  let prevLevel: number | null = null;

  const evict = (): void => {
    if (tiles.size <= TILE_CACHE_MAX) return;
    const order = [...tiles.values()].sort((a, b) => a.used - b.used);
    for (const t of order) {
      if (tiles.size <= TILE_CACHE_MAX) break;
      tiles.delete(t.key);
      release(t.image);
    }
  };

  const render = (level: number, dpr: number, coord: TileCoord, now: () => number): Tile | null => {
    const key = tileKey(level, coord.tx, coord.ty);
    let tile = tiles.get(key);
    let surface: HTMLCanvasElement | OffscreenCanvas;
    if (canTransfer) surface = scratch ??= new OffscreenCanvas(TILE_PX, TILE_PX);
    else surface = tile && tile.image instanceof HTMLCanvasElement ? tile.image : (pool.pop() ?? makeCanvas());
    const ctx = ctxOf(surface, clear);
    if (!ctx) return null;
    const started = now();
    const scale = level * dpr;
    // Safe: an OffscreenCanvas 2D context takes the same calls; the source uses only the shared subset.
    const c = ctx as CanvasRenderingContext2D;
    c.setTransform(1, 0, 0, 1, 0, 0);
    source.backdrop(c, { x: 0, y: 0, w: TILE_PX, h: TILE_PX }, { x: (-coord.tx * TILE_PX) / dpr, y: (-coord.ty * TILE_PX) / dpr, scale: level }, dpr);
    c.setTransform(scale, 0, 0, scale, -coord.tx * TILE_PX, -coord.ty * TILE_PX);
    const box = tileBox(level, dpr, coord);
    source.draw(c, box, scale);
    const image: TileImage = surface instanceof HTMLCanvasElement ? surface : surface.transferToImageBitmap();
    const spent = now() - started;
    lastTileMs = spent;
    maxTileMs = Math.max(maxTileMs, spent);
    tileEstimate = tileEstimate * 0.7 + spent * 0.3;
    drawn += 1;
    tick += 1;
    if (tile) {
      if (tile.image !== image) release(tile.image);
      tile.image = image;
      tile.stale = false;
      tile.used = tick;
    } else {
      tile = { key, level, dpr, coord, box, image, stale: false, used: tick };
      tiles.set(key, tile);
      evict();
    }
    return tile;
  };

  /**
   * Under a frame where the current level misses tiles: the previous level's cached tiles, drawn once each (the current
   * level's tiles go on top), over the backdrop where the previous level has gaps too.
   */
  const standIn = (ctx: CanvasRenderingContext2D, camera: Camera, dpr: number, world: Box, width: number, height: number): void => {
    const covers: Tile[] = [];
    let wanted = 0;
    if (prevLevel !== null) {
      for (const coord of tilesFor(world, prevLevel, dpr, 0, false)) {
        wanted += 1;
        const t = tiles.get(tileKey(prevLevel, coord.tx, coord.ty));
        if (t) covers.push(t);
      }
    }
    if (covers.length === 0 || covers.length < wanted) source.backdrop(ctx, { x: 0, y: 0, w: width, h: height }, camera, dpr);
    for (const t of covers) {
      const r = tileDeviceRect(camera, t.level, dpr, t.coord);
      ctx.drawImage(t.image, r.x, r.y, r.w, r.h);
    }
  };

  return {
    compose: (ctx, camera, world, level, dpr, budget, now, visible = world) => {
      if (level !== lastLevel) {
        prevLevel = lastLevel;
        lastLevel = level;
      }
      const started = now();
      const want = tilesFor(world, level, dpr);
      let waiting = false;
      let renderedOne = false;
      const ready: Array<{ tile: Tile; coord: TileCoord }> = [];
      const blank: TileCoord[] = [];
      let missing = false;
      holes = [];
      holeLevel = level;
      holeDpr = dpr;
      for (const coord of want) {
        const key = tileKey(level, coord.tx, coord.ty);
        let tile = tiles.get(key);
        if (!tile || tile.stale) {
          const spent = now() - started;
          // A tile is started only when its expected cost fits; at rest the first one always is, so drawing progresses.
          const fits = spent + tileEstimate <= budget.ms || (!budget.gesture && !renderedOne);
          if (fits) {
            tile = render(level, dpr, coord, now) ?? tile;
            renderedOne = true;
          } else {
            waiting = true;
            holes.push(coord);
          }
        }
        if (tile) {
          // Mark it used before the next tile renders: a full cache could otherwise evict and close one already
          // queued for this frame's draw, and drawing a closed bitmap throws.
          tick += 1;
          tile.used = tick;
          ready.push({ tile, coord });
        } else if (boxesOverlap(tileBox(level, dpr, coord), visible)) missing = true;
        else blank.push(coord);
      }
      // Scaled tiles are smoothed at rest; during a gesture the cheaper nearest copy holds the frame rate.
      ctx.imageSmoothingEnabled = !budget.gesture && Math.abs(camera.scale - level) > 1e-6;
      if (clear) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      if (missing) standIn(ctx, camera, dpr, visible, ctx.canvas.width, ctx.canvas.height);
      else for (const coord of blank) source.backdrop(ctx, tileDeviceRect(camera, level, dpr, coord), camera, dpr);
      for (const { tile, coord } of ready) {
        tick += 1;
        tile.used = tick;
        put(ctx, tile.image, tileDeviceRect(camera, level, dpr, coord));
      }
      return waiting;
    },
    fillHoles: (ctx, camera, visible, budget, now) => {
      const started = now();
      let one = false;
      const near = (c: TileCoord): boolean => boxesOverlap(tileBox(holeLevel, holeDpr, c), visible);
      const order = [...holes.filter(near), ...holes.filter((c) => !near(c))];
      const left: TileCoord[] = [];
      for (const coord of order) {
        const tile = tiles.get(tileKey(holeLevel, coord.tx, coord.ty));
        let fresh = tile !== undefined && !tile.stale;
        let drawn = fresh ? tile : undefined;
        if (!fresh) {
          const fits = now() - started + tileEstimate <= budget.ms || (!budget.gesture && !one);
          if (fits) {
            drawn = render(holeLevel, holeDpr, coord, now) ?? undefined;
            fresh = drawn !== undefined;
            one = true;
          }
        }
        if (drawn && fresh) {
          // It covers the stand-in or the out of date picture under it.
          put(ctx, drawn.image, tileDeviceRect(camera, holeLevel, holeDpr, coord));
        } else left.push(coord);
      }
      holes = left;
      return left.length > 0;
    },
    prefetch: (world, level, dpr, ring, budgetMs, now) => {
      const started = now();
      let one = false;
      for (const coord of tilesFor(world, level, dpr, ring)) {
        const tile = tiles.get(tileKey(level, coord.tx, coord.ty));
        if (tile && !tile.stale) continue;
        // At least one a frame, so a tile dearer than the budget still gets drawn.
        if (one && now() - started + tileEstimate > budgetMs) return true;
        render(level, dpr, coord, now);
        one = true;
      }
      return false;
    },
    invalidate: (box) => {
      for (const t of tiles.values()) if (boxesTouch(t.box, box)) t.stale = true;
    },
    invalidateAll: () => {
      for (const t of tiles.values()) t.stale = true;
    },
    clear: () => {
      for (const t of tiles.values()) release(t.image);
      tiles.clear();
      lastLevel = null;
      prevLevel = null;
    },
    stats: () => ({ tiles: tiles.size, drawn, lastTileMs, maxTileMs }),
  };
};
