// Gaps inside a screen while Alt is held (documentation/specs/borrowed-features.md, item 4). Pure: boxes in, lines out, in
// whatever units the boxes are in (the wall passes a screen's document px, so the numbers are that screen's CSS px).
// Apart: the same gaps as between boards (snap-model.ts). One inside the other: the inset on each side, the rule in
// OpenPencil's computeMeasurementSegments (packages/core/src/canvas/overlays/measurement.ts; MIT, THIRD-PARTY.md).

import type { Rect } from '../../shared/types.ts';
import { distanceLines, type DistanceLine } from './snap-model.ts';

/** Layout rounding can put a child a fraction of a pixel outside its parent; that still counts as inside. */
const SLACK = 0.5;

const holds = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x - SLACK && inner.y >= outer.y - SLACK && inner.x + inner.w <= outer.x + outer.w + SLACK && inner.y + inner.h <= outer.y + outer.h + SLACK;

/** Left, right, top, bottom, from the outer edge to the inner one, each through the middle of the inner box. */
const insets = (inner: Rect, outer: Rect): DistanceLine[] => {
  const midX = inner.x + inner.w / 2;
  const midY = inner.y + inner.h / 2;
  const right = inner.x + inner.w;
  const bottom = inner.y + inner.h;
  return [
    { x1: outer.x, y1: midY, x2: inner.x, y2: midY, value: inner.x - outer.x },
    { x1: right, y1: midY, x2: outer.x + outer.w, y2: midY, value: outer.x + outer.w - right },
    { x1: midX, y1: outer.y, x2: midX, y2: inner.y, value: inner.y - outer.y },
    { x1: midX, y1: bottom, x2: midX, y2: outer.y + outer.h, value: outer.y + outer.h - bottom },
  ];
};

/** The lines between two elements: gaps when apart, insets when one holds the other, none when they only overlap. No zero lines. */
export const measure = (from: Rect, to: Rect): DistanceLine[] => {
  const lines = holds(to, from) ? insets(from, to) : holds(from, to) ? insets(to, from) : distanceLines(from, to);
  return lines.map((line) => ({ ...line, value: Math.round(line.value) })).filter((line) => line.value > 0);
};

/** A straight (horizontal or vertical) line cut to `area`, keeping its number; null when none of it is inside. */
export const clipLine = (line: DistanceLine, area: Rect): DistanceLine | null => {
  const clampX = (x: number): number => Math.min(area.x + area.w, Math.max(area.x, x));
  const clampY = (y: number): number => Math.min(area.y + area.h, Math.max(area.y, y));
  const out = { x1: clampX(line.x1), y1: clampY(line.y1), x2: clampX(line.x2), y2: clampY(line.y2), value: line.value };
  // The fixed coordinate of the line must itself be inside, and something of its length must be left.
  const inside = line.y1 === line.y2 ? out.y1 === line.y1 && out.x1 !== out.x2 : out.x1 === line.x1 && out.y1 !== out.y2;
  return inside ? out : null;
};
