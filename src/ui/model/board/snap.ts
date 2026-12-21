// Snapping (WB AD-14, requirement spec "Snapping"): while moving or resizing, the box lines up with other items'
// edges and centres within about 6 screen px, with equal gaps between neighbours, and with the grid when it is on.
// The caller skips snapping while Ctrl/Cmd is held. Pure; the guides it returns are what the overlay draws.

import type { Box } from './geometry.ts';

/** Screen px within which a box snaps (requirement spec: "about 6 screen pixels"). */
export const SNAP_PX = 6;
/** At most this many candidates are compared (the nearest ones), so a crowded view stays fast. */
export const SNAP_CANDIDATES_MAX = 300;

export type Axis = 'x' | 'y';
/** A line drawn where the box lines up: `axis: 'x'` is a vertical line at x = `at`, from `from` to `to` along y. */
export type AlignGuide = { kind: 'align'; axis: Axis; at: number; from: number; to: number };
/** Equal spacing: the gaps (each a run along `axis` at cross position `cross`) that now match. */
export type GapGuide = { kind: 'gap'; axis: Axis; gaps: Array<{ from: number; to: number; cross: number }> };
export type SnapGuide = AlignGuide | GapGuide;

export type SnapResult = { dx: number; dy: number; guides: SnapGuide[] };

export type SnapOptions = {
  /** Board units within which a line snaps: `SNAP_PX / scale`. */
  threshold: number;
  /** The grid's step in board units when the grid is on, else null. */
  grid: number | null;
};

const lines = (b: Box, axis: Axis): [number, number, number] => (axis === 'x' ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h]);
const span = (b: Box, axis: Axis): [number, number] => (axis === 'x' ? [b.y, b.y + b.h] : [b.x, b.x + b.w]);
const start = (b: Box, axis: Axis): number => (axis === 'x' ? b.x : b.y);
const size = (b: Box, axis: Axis): number => (axis === 'x' ? b.w : b.h);
const overlapsAcross = (a: Box, b: Box, axis: Axis): boolean => {
  const [a0, a1] = span(a, axis);
  const [b0, b1] = span(b, axis);
  return a0 < b1 && b0 < a1;
};

type Pick = { delta: number; kind: 'align' | 'gap' | 'grid'; dist: number };

/** The best edge or centre match along one axis. Only the lines in `which` move (all three for a move, one edge for a resize). */
const alignPick = (moving: Box, candidates: readonly Box[], axis: Axis, threshold: number, which: readonly number[]): Pick | null => {
  const mine = lines(moving, axis);
  let best: Pick | null = null;
  for (const c of candidates) {
    for (const target of lines(c, axis)) {
      for (const i of which) {
        const m = mine[i];
        if (m === undefined) continue;
        const d = target - m;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < best.dist)) best = { delta: d, kind: 'align', dist: Math.abs(d) };
      }
    }
  }
  return best;
};

/**
 * Equal gaps along one axis: the box centred between its nearest neighbours on either side, or set at the same gap
 * from its nearest neighbour as that neighbour keeps from the next one.
 */
const gapPick = (moving: Box, candidates: readonly Box[], axis: Axis, threshold: number): Pick | null => {
  const across = candidates.filter((c) => overlapsAcross(c, moving, axis));
  const s = start(moving, axis);
  const e = s + size(moving, axis);
  let before: Box | null = null;
  let after: Box | null = null;
  for (const c of across) {
    const cs = start(c, axis);
    const ce = cs + size(c, axis);
    if (ce <= s + threshold && (before === null || ce > start(before, axis) + size(before, axis))) before = c;
    if (cs >= e - threshold && (after === null || cs < start(after, axis))) after = c;
  }
  let best: Pick | null = null;
  const consider = (delta: number): void => {
    if (Math.abs(delta) <= threshold && (best === null || Math.abs(delta) < best.dist)) best = { delta, kind: 'gap', dist: Math.abs(delta) };
  };
  if (before && after) {
    const room = start(after, axis) - (start(before, axis) + size(before, axis));
    const want = start(before, axis) + size(before, axis) + (room - size(moving, axis)) / 2;
    if (room > size(moving, axis)) consider(want - s);
  }
  // Continue a gap: neighbour and the neighbour's own neighbour on the same side.
  const repeat = (near: Box | null, side: -1 | 1): void => {
    if (!near) return;
    const ns = start(near, axis);
    const ne = ns + size(near, axis);
    let far: Box | null = null;
    for (const c of across) {
      if (c === near) continue;
      const cs = start(c, axis);
      const ce = cs + size(c, axis);
      if (side === -1 && ce <= ns && (far === null || ce > start(far, axis) + size(far, axis))) far = c;
      if (side === 1 && cs >= ne && (far === null || cs < start(far, axis))) far = c;
    }
    if (!far) return;
    const gap = side === -1 ? ns - (start(far, axis) + size(far, axis)) : start(far, axis) - ne;
    if (gap <= 0) return;
    consider(side === -1 ? ne + gap - s : ns - gap - e);
  };
  repeat(before, -1);
  repeat(after, 1);
  return best;
};

const gridPick = (moving: Box, axis: Axis, grid: number, threshold: number, which: readonly number[]): Pick | null => {
  const mine = lines(moving, axis);
  let best: Pick | null = null;
  for (const i of which) {
    if (i === 1) continue;
    const m = mine[i];
    if (m === undefined) continue;
    const d = Math.round(m / grid) * grid - m;
    if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < best.dist)) best = { delta: d, kind: 'grid', dist: Math.abs(d) };
  }
  return best;
};

/** Guides for a box already snapped: every candidate line it now sits on, and the matched gaps. */
export const guidesFor = (moving: Box, candidates: readonly Box[], kinds: { x: Pick['kind'] | null; y: Pick['kind'] | null }): SnapGuide[] => {
  const guides: SnapGuide[] = [];
  const eps = 0.5;
  for (const axis of ['x', 'y'] as const) {
    const kind = kinds[axis];
    if (kind === 'align') {
      const mine = lines(moving, axis);
      for (const m of mine) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const c of candidates) {
          if (!lines(c, axis).some((t) => Math.abs(t - m) <= eps)) continue;
          const [c0, c1] = span(c, axis);
          lo = Math.min(lo, c0);
          hi = Math.max(hi, c1);
        }
        if (lo === Infinity) continue;
        const [m0, m1] = span(moving, axis);
        guides.push({ kind: 'align', axis, at: m, from: Math.min(lo, m0), to: Math.max(hi, m1) });
      }
    } else if (kind === 'gap') {
      const across = candidates.filter((c) => overlapsAcross(c, moving, axis));
      const all = [...across, moving].sort((a, b) => start(a, axis) - start(b, axis));
      const gaps: Array<{ from: number; to: number; cross: number }> = [];
      for (let i = 1; i < all.length; i += 1) {
        const a = all[i - 1];
        const b = all[i];
        if (!a || !b) continue;
        const from = start(a, axis) + size(a, axis);
        const to = start(b, axis);
        if (to > from) {
          const [s0, s1] = span(moving, axis);
          gaps.push({ from, to, cross: (s0 + s1) / 2 });
        }
      }
      // Keep only the gaps that equal the one next to the moving box.
      const mineIndex = all.indexOf(moving);
      const ref = gaps[Math.max(0, mineIndex - 1)];
      if (ref) {
        const width = ref.to - ref.from;
        const same = gaps.filter((g) => Math.abs(g.to - g.from - width) <= eps);
        if (same.length >= 2) guides.push({ kind: 'gap', axis, gaps: same });
      }
    }
  }
  return guides;
};

/** Snap a moving box. Every line of the box (edges and centre) may snap. */
export const snapMove = (moving: Box, candidates: readonly Box[], options: SnapOptions): SnapResult => {
  const all = [0, 1, 2];
  const pick = (axis: Axis): Pick | null => {
    const picks = [alignPick(moving, candidates, axis, options.threshold, all), gapPick(moving, candidates, axis, options.threshold)];
    if (options.grid !== null && options.grid > 0) picks.push(gridPick(moving, axis, options.grid, options.threshold, all));
    let best: Pick | null = null;
    for (const p of picks) if (p && (best === null || p.dist < best.dist - 1e-9)) best = p;
    return best;
  };
  const px = pick('x');
  const py = pick('y');
  const dx = px?.delta ?? 0;
  const dy = py?.delta ?? 0;
  const snapped = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  return { dx, dy, guides: guidesFor(snapped, candidates, { x: px?.kind ?? null, y: py?.kind ?? null }) };
};

/**
 * Snap the dragged edges of a box being resized: `edges.x` is 0 (left), 2 (right) or null when that axis does not
 * move; the same for `y`. Returns how far each dragged edge moves.
 */
export const snapResize = (box: Box, edges: { x: 0 | 2 | null; y: 0 | 2 | null }, candidates: readonly Box[], options: SnapOptions): SnapResult => {
  const pick = (axis: Axis, edge: 0 | 2 | null): Pick | null => {
    if (edge === null) return null;
    const a = alignPick(box, candidates, axis, options.threshold, [edge]);
    const g = options.grid !== null && options.grid > 0 ? gridPick(box, axis, options.grid, options.threshold, [edge]) : null;
    if (a && g) return a.dist <= g.dist ? a : g;
    return a ?? g;
  };
  const px = pick('x', edges.x);
  const py = pick('y', edges.y);
  const dx = px?.delta ?? 0;
  const dy = py?.delta ?? 0;
  const snapped = {
    x: edges.x === 0 ? box.x + dx : box.x,
    y: edges.y === 0 ? box.y + dy : box.y,
    w: edges.x === 0 ? box.w - dx : edges.x === 2 ? box.w + dx : box.w,
    h: edges.y === 0 ? box.h - dy : edges.y === 2 ? box.h + dy : box.h,
  };
  return { dx, dy, guides: guidesFor(snapped, candidates, { x: px?.kind === 'align' ? 'align' : null, y: py?.kind === 'align' ? 'align' : null }) };
};

/** The nearest candidates to `moving` (by centre distance), at most `SNAP_CANDIDATES_MAX`. */
export const nearestCandidates = (moving: Box, boxes: readonly Box[], max: number = SNAP_CANDIDATES_MAX): Box[] => {
  if (boxes.length <= max) return [...boxes];
  const cx = moving.x + moving.w / 2;
  const cy = moving.y + moving.h / 2;
  return boxes
    .map((b) => ({ b, d: Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((entry) => entry.b);
};
