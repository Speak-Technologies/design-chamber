// Snapping a moved board (documentation/specs/phase-4-library-and-canvas.md "Snap and guides"): while
// the user drags, the moving boards' edges and centres snap to nearby boards' edges and centres, or
// failing that to an 8 px grid, and a guide line shows what they snapped to. Holding Ctrl or ⌘ drags
// without snapping. With Alt held and a board selected, `distanceLines` measures the gaps to the
// board under the pointer. Pure: world px in, world px out; the controller draws the lines.

/** A box in world px. */
export type SnapRect = { x: number; y: number; w: number; h: number };

/** World px of the grid a free move lands on. */
export const SNAP_GRID = 8;
/** Screen px within which an edge or a centre snaps (divided by the zoom to get world px). */
export const SNAP_SCREEN_PX = 6;

/** A guide line in world px: `x` set for a vertical line, `y` for a horizontal one, spanning `from` to `to` on the other axis. */
export type SnapGuide = { axis: 'x'; at: number; from: number; to: number } | { axis: 'y'; at: number; from: number; to: number };

export type SnapResult = { dx: number; dy: number; guides: SnapGuide[] };

const lines = (start: number, size: number): [number, number, number] => [start, start + size / 2, start + size];

type Hit = { shift: number; at: number; boxes: SnapRect[] };

/** The nearest line of `others` to one of `moving`'s three lines on one axis, within `threshold`. Ties keep every box on that line. */
const nearest = (moving: SnapRect, others: readonly SnapRect[], axis: 'x' | 'y', threshold: number): Hit | null => {
  const own = axis === 'x' ? lines(moving.x, moving.w) : lines(moving.y, moving.h);
  let best: Hit | null = null;
  for (const other of others) {
    const theirs = axis === 'x' ? lines(other.x, other.w) : lines(other.y, other.h);
    for (const line of theirs) {
      for (const mine of own) {
        const shift = line - mine;
        const distance = Math.abs(shift);
        if (distance > threshold) continue;
        if (best === null || distance < Math.abs(best.shift) - 1e-9) best = { shift, at: line, boxes: [other] };
        else if (Math.abs(distance - Math.abs(best.shift)) <= 1e-9 && best.at === line && !best.boxes.includes(other)) best.boxes.push(other);
      }
    }
  }
  return best;
};

const gridShift = (value: number, grid: number): number => Math.round(value / grid) * grid - value;

/**
 * Where a move of `moving` (its box after the raw pointer move) settles. `others` are the boards that
 * do not move. `threshold` is in world px (`SNAP_SCREEN_PX / scale`). `enabled` false (Ctrl or ⌘ held)
 * returns no shift and no guide. An axis that meets no board snaps its left (or top) edge to the grid.
 */
export const snapMove = (moving: SnapRect, others: readonly SnapRect[], threshold: number, enabled = true, grid = SNAP_GRID): SnapResult => {
  if (!enabled) return { dx: 0, dy: 0, guides: [] };
  const hitX = nearest(moving, others, 'x', threshold);
  const hitY = nearest(moving, others, 'y', threshold);
  const dx = hitX?.shift ?? gridShift(moving.x, grid);
  const dy = hitY?.shift ?? gridShift(moving.y, grid);
  const placed = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  const guides: SnapGuide[] = [];
  if (hitX !== null) {
    const span = [placed, ...hitX.boxes];
    guides.push({ axis: 'x', at: hitX.at, from: Math.min(...span.map((box) => box.y)), to: Math.max(...span.map((box) => box.y + box.h)) });
  }
  if (hitY !== null) {
    const span = [placed, ...hitY.boxes];
    guides.push({ axis: 'y', at: hitY.at, from: Math.min(...span.map((box) => box.x)), to: Math.max(...span.map((box) => box.x + box.w)) });
  }
  return { dx, dy, guides };
};

/** A measured gap between two boards, world px: a line from (x1, y1) to (x2, y2) and its length. */
export type DistanceLine = { x1: number; y1: number; x2: number; y2: number; value: number };

/**
 * The gaps between `from` (the selection) and `to` (the board under the pointer), Alt held: a
 * horizontal line when they sit side by side, a vertical one when one is above the other, both when
 * they are apart diagonally, none when they overlap. Lines run through the middle of the shared span
 * (or between the nearest corners when there is none).
 */
export const distanceLines = (from: SnapRect, to: SnapRect): DistanceLine[] => {
  const out: DistanceLine[] = [];
  const overlapY = Math.min(from.y + from.h, to.y + to.h) - Math.max(from.y, to.y);
  const overlapX = Math.min(from.x + from.w, to.x + to.w) - Math.max(from.x, to.x);
  const midY = overlapY > 0 ? Math.max(from.y, to.y) + overlapY / 2 : from.y + from.h / 2;
  const midX = overlapX > 0 ? Math.max(from.x, to.x) + overlapX / 2 : from.x + from.w / 2;
  if (to.x >= from.x + from.w) out.push({ x1: from.x + from.w, y1: midY, x2: to.x, y2: midY, value: to.x - (from.x + from.w) });
  else if (from.x >= to.x + to.w) out.push({ x1: to.x + to.w, y1: midY, x2: from.x, y2: midY, value: from.x - (to.x + to.w) });
  if (to.y >= from.y + from.h) out.push({ x1: midX, y1: from.y + from.h, x2: midX, y2: to.y, value: to.y - (from.y + from.h) });
  else if (from.y >= to.y + to.h) out.push({ x1: midX, y1: to.y + to.h, x2: midX, y2: from.y, value: from.y - (to.y + to.h) });
  return out.map((line) => ({ ...line, value: Math.round(line.value) }));
};
