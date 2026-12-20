// The view's spatial index (WB AD-13): which items lie in a box, at a cost that follows what is asked for, not the
// board's size. A uniform grid hash, cell 512 units; an item is filed in every cell its box touches, and one that
// would touch more than 64 cells (a huge section) sits in an "oversize" list every query scans. Pure.
//
// `SpatialIndex` is the port the hit test, the marquee and the renderer use, so the shared index
// (`src/shared/board/spatial.ts`, WP-W1-A1) can stand behind it without changing them.

import { boxesTouch, type Box } from './geometry.ts';

export type SpatialIndex = {
  /** File (or re-file) `id` at `box`. A box with a non-finite side is not filed. */
  set: (id: string, box: Box) => void;
  remove: (id: string) => void;
  /** Ids whose box touches `box`, in no particular order. */
  query: (box: Box) => string[];
  box: (id: string) => Box | undefined;
  clear: () => void;
  size: () => number;
};

export const GRID_CELL = 512;
export const GRID_OVERSIZE_CELLS = 64;

const finiteBox = (b: Box): boolean => Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.w) && Number.isFinite(b.h) && b.w >= 0 && b.h >= 0;

export const createLocalGridIndex = (cell: number = GRID_CELL): SpatialIndex => {
  const cells = new Map<string, Set<string>>();
  const boxes = new Map<string, Box>();
  const keysOf = new Map<string, string[]>();
  const oversize = new Set<string>();

  const range = (b: Box): [number, number, number, number] => [Math.floor(b.x / cell), Math.floor(b.y / cell), Math.floor((b.x + b.w) / cell), Math.floor((b.y + b.h) / cell)];

  const remove = (id: string): void => {
    boxes.delete(id);
    oversize.delete(id);
    const keys = keysOf.get(id);
    if (!keys) return;
    for (const key of keys) {
      const bucket = cells.get(key);
      if (!bucket) continue;
      bucket.delete(id);
      if (bucket.size === 0) cells.delete(key);
    }
    keysOf.delete(id);
  };

  return {
    set: (id, box) => {
      remove(id);
      if (!finiteBox(box)) return;
      boxes.set(id, { x: box.x, y: box.y, w: box.w, h: box.h });
      const [x0, y0, x1, y1] = range(box);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > GRID_OVERSIZE_CELLS) {
        oversize.add(id);
        return;
      }
      const keys: string[] = [];
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          const key = `${cx},${cy}`;
          let bucket = cells.get(key);
          if (!bucket) {
            bucket = new Set();
            cells.set(key, bucket);
          }
          bucket.add(id);
          keys.push(key);
        }
      }
      keysOf.set(id, keys);
    },
    remove,
    query: (box) => {
      if (!finiteBox(box)) return [];
      const found = new Set<string>();
      const [x0, y0, x1, y1] = range(box);
      // A query box wider than the filed world walks the filed items instead of empty cells.
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > cells.size) {
        for (const [id, b] of boxes) if (boxesTouch(b, box)) found.add(id);
        return [...found];
      }
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          const bucket = cells.get(`${cx},${cy}`);
          if (!bucket) continue;
          for (const id of bucket) {
            if (found.has(id)) continue;
            const b = boxes.get(id);
            if (b && boxesTouch(b, box)) found.add(id);
          }
        }
      }
      for (const id of oversize) {
        const b = boxes.get(id);
        if (b && boxesTouch(b, box)) found.add(id);
      }
      return [...found];
    },
    box: (id) => boxes.get(id),
    clear: () => {
      cells.clear();
      boxes.clear();
      keysOf.clear();
      oversize.clear();
    },
    size: () => boxes.size,
  };
};
