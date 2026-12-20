// The spatial index (documentation/specs/phase-4-whiteboard-technical.md AD-13): a uniform grid hash, cell 512 board
// units by default. An item is registered in every cell its bounds touch; an item that would touch more than 64 cells
// (a huge section) goes to an `oversize` list scanned on every query, so a hostile box never allocates millions of
// cells. Query cost is proportional to the area asked about. Pure, no DOM; deterministic answers (insertion order).

export type SpatialBox = { x: number; y: number; w: number; h: number };

export const SPATIAL_CELL = 512;
/** An item touching more cells than this is kept in the oversize list instead. */
export const SPATIAL_OVERSIZE_CELLS = 64;

export type GridIndex = {
  /** Adds or moves an item. A box with a non-finite or negative side is refused (answers false) and the id removed. */
  set: (id: string, box: SpatialBox) => boolean;
  remove: (id: string) => void;
  /** The ids whose boxes overlap `box` (touching edges count), in the order they were first added. */
  query: (box: SpatialBox) => string[];
  box: (id: string) => SpatialBox | undefined;
  has: (id: string) => boolean;
  size: () => number;
  clear: () => void;
};

const validBox = (box: SpatialBox): boolean => [box.x, box.y, box.w, box.h].every((n) => Number.isFinite(n)) && box.w >= 0 && box.h >= 0;

const overlaps = (a: SpatialBox, b: SpatialBox): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

export const createGridIndex = (cell: number = SPATIAL_CELL): GridIndex => {
  const side = Number.isFinite(cell) && cell > 0 ? cell : SPATIAL_CELL;
  const cells = new Map<string, Set<string>>();
  const boxes = new Map<string, { box: SpatialBox; order: number; keys: string[] | null }>();
  const oversize = new Set<string>();
  let order = 0;

  const span = (box: SpatialBox): { x0: number; x1: number; y0: number; y1: number; count: number } => {
    const x0 = Math.floor(box.x / side);
    const x1 = Math.floor((box.x + box.w) / side);
    const y0 = Math.floor(box.y / side);
    const y1 = Math.floor((box.y + box.h) / side);
    // Counted before any cell is touched, so a vast box costs nothing.
    return { x0, x1, y0, y1, count: (x1 - x0 + 1) * (y1 - y0 + 1) };
  };

  const remove = (id: string): void => {
    const entry = boxes.get(id);
    if (entry === undefined) return;
    if (entry.keys === null) oversize.delete(id);
    else {
      for (const key of entry.keys) {
        const bucket = cells.get(key);
        bucket?.delete(id);
        if (bucket !== undefined && bucket.size === 0) cells.delete(key);
      }
    }
    boxes.delete(id);
  };

  const set = (id: string, box: SpatialBox): boolean => {
    const known = boxes.get(id);
    remove(id);
    if (!validBox(box)) return false;
    const copy = { x: box.x, y: box.y, w: box.w, h: box.h };
    const at = known?.order ?? (order += 1);
    const range = span(copy);
    if (!Number.isFinite(range.count) || range.count > SPATIAL_OVERSIZE_CELLS) {
      oversize.add(id);
      boxes.set(id, { box: copy, order: at, keys: null });
      return true;
    }
    const keys: string[] = [];
    for (let cx = range.x0; cx <= range.x1; cx += 1) {
      for (let cy = range.y0; cy <= range.y1; cy += 1) {
        const key = `${cx},${cy}`;
        keys.push(key);
        const bucket = cells.get(key);
        if (bucket === undefined) cells.set(key, new Set([id]));
        else bucket.add(id);
      }
    }
    boxes.set(id, { box: copy, order: at, keys });
    return true;
  };

  const query = (box: SpatialBox): string[] => {
    if (!validBox(box)) return [];
    const found = new Set<string>();
    const range = span(box);
    if (range.count <= cells.size * 4 || range.count <= SPATIAL_OVERSIZE_CELLS * 16) {
      for (let cx = range.x0; cx <= range.x1; cx += 1) {
        for (let cy = range.y0; cy <= range.y1; cy += 1) {
          const bucket = cells.get(`${cx},${cy}`);
          if (bucket !== undefined) for (const id of bucket) found.add(id);
        }
      }
    } else {
      // A query far larger than what is stored: walk the stored items instead of the empty cells.
      for (const [id, entry] of boxes) if (entry.keys !== null) found.add(id);
    }
    for (const id of oversize) found.add(id);
    const hits: { id: string; order: number }[] = [];
    for (const id of found) {
      const entry = boxes.get(id);
      if (entry !== undefined && overlaps(entry.box, box)) hits.push({ id, order: entry.order });
    }
    return hits.sort((a, b) => a.order - b.order).map((hit) => hit.id);
  };

  return {
    set,
    remove,
    query,
    box: (id) => {
      const entry = boxes.get(id);
      return entry === undefined ? undefined : { ...entry.box };
    },
    has: (id) => boxes.has(id),
    size: () => boxes.size,
    clear: () => {
      cells.clear();
      boxes.clear();
      oversize.clear();
    },
  };
};
