// Shape outlines as path commands (documentation/specs/phase-4-whiteboard-technical.md AD-2, AD-17, §8.1): the
// shape menu (W1 rect, rounded, ellipse, diamond; W3 the rest), the box text sits in inside each shape, connector
// heads, and the checklist tick. Pure numbers in, numbers out: the Canvas backend turns the commands into a
// `Path2D`, the SVG backend into a `d` attribute. Nothing here reads agent text.

import type { BoardConnectorHead } from '../schema.ts';

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

/** Absolute path commands (the same tuples the canvas backend reads). */
export type PathCommand =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Z'];

/** Every shape this build draws. Any other `shape` value draws as `rect` (an unknown value is kept in the file). */
export const SHAPE_KINDS = Object.freeze([
  'rect',
  'rounded',
  'ellipse',
  'diamond',
  'triangle',
  'triangle-down',
  'parallelogram',
  'trapezoid',
  'pentagon',
  'hexagon',
  'octagon',
  'star',
  'cross',
  'arrow-right',
  'arrow-left',
  'arrow-up',
  'arrow-down',
  'arrow-both',
  'chevron',
  'speech',
  'cylinder',
  // W3 (the rest of the menu)
  'pill',
  'cloud',
  'document',
  'multi-document',
  'queue',
  'manual-input',
  'delay',
  'off-page',
  'callout',
  'person',
  'book',
] as const);
export type ShapeKind = (typeof SHAPE_KINDS)[number];

const KNOWN: ReadonlySet<string> = new Set(SHAPE_KINDS);
export const isShapeKind = (value: unknown): value is ShapeKind => typeof value === 'string' && KNOWN.has(value);

/** Bezier constant for a quarter ellipse. */
const KAPPA = 0.5522847498;

/** The default corner radius of `rounded`, as a share of the shorter side (capped by `ROUNDED_RADIUS_MAX`). */
export const ROUNDED_RADIUS_SHARE = 0.15;
export const ROUNDED_RADIUS_MAX = 24;

const polygon = (points: readonly Point[]): PathCommand[] => {
  const out: PathCommand[] = [];
  points.forEach((p, i) => out.push(i === 0 ? ['M', p.x, p.y] : ['L', p.x, p.y]));
  out.push(['Z']);
  return out;
};

/** A rounded rectangle (radius clamped to half the shorter side; 0 is a plain rectangle). */
export const roundedRectPath = (b: Box, radius: number): PathCommand[] => {
  const r = Math.max(0, Math.min(Number.isFinite(radius) ? radius : 0, b.w / 2, b.h / 2));
  if (r === 0) return polygon([{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }]);
  const k = r * (1 - KAPPA);
  const right = b.x + b.w;
  const bottom = b.y + b.h;
  return [
    ['M', b.x + r, b.y],
    ['L', right - r, b.y],
    ['C', right - k, b.y, right, b.y + k, right, b.y + r],
    ['L', right, bottom - r],
    ['C', right, bottom - k, right - k, bottom, right - r, bottom],
    ['L', b.x + r, bottom],
    ['C', b.x + k, bottom, b.x, bottom - k, b.x, bottom - r],
    ['L', b.x, b.y + r],
    ['C', b.x, b.y + k, b.x + k, b.y, b.x + r, b.y],
    ['Z'],
  ];
};

export const ellipsePath = (b: Box): PathCommand[] => {
  const rx = b.w / 2;
  const ry = b.h / 2;
  const cx = b.x + rx;
  const cy = b.y + ry;
  const ox = rx * KAPPA;
  const oy = ry * KAPPA;
  return [
    ['M', cx, b.y],
    ['C', cx + ox, b.y, cx + rx, cy - oy, cx + rx, cy],
    ['C', cx + rx, cy + oy, cx + ox, cy + ry, cx, cy + ry],
    ['C', cx - ox, cy + ry, cx - rx, cy + oy, cx - rx, cy],
    ['C', cx - rx, cy - oy, cx - ox, b.y, cx, b.y],
    ['Z'],
  ];
};

/** A regular polygon with `n` corners fitted to the box, first corner at the top. */
const regular = (b: Box, n: number, rotate = 0): Point[] => {
  const points: Point[] = [];
  for (let i = 0; i < n; i += 1) {
    const angle = -Math.PI / 2 + rotate + (i * 2 * Math.PI) / n;
    points.push({ x: Math.cos(angle), y: Math.sin(angle) });
  }
  const minX = Math.min(...points.map((p) => p.x));
  const maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const maxY = Math.max(...points.map((p) => p.y));
  return points.map((p) => ({ x: b.x + ((p.x - minX) / (maxX - minX)) * b.w, y: b.y + ((p.y - minY) / (maxY - minY)) * b.h }));
};

const arrowRight = (b: Box): Point[] => {
  const head = Math.min(b.w * 0.45, b.h);
  const shaftTop = b.y + b.h * 0.25;
  const shaftBottom = b.y + b.h * 0.75;
  const neck = b.x + b.w - head;
  return [
    { x: b.x, y: shaftTop },
    { x: neck, y: shaftTop },
    { x: neck, y: b.y },
    { x: b.x + b.w, y: b.y + b.h / 2 },
    { x: neck, y: b.y + b.h },
    { x: neck, y: shaftBottom },
    { x: b.x, y: shaftBottom },
  ];
};

/** Mirror or turn points made for a box of swapped sides (arrows pointing other ways). */
const mapPoints = (points: readonly Point[], f: (p: Point) => Point): Point[] => points.map(f);

const CONVEX: ReadonlySet<string> = new Set(['ellipse', 'diamond', 'triangle', 'triangle-down', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon']);
/** The shapes whose text goes where the outline is wide enough (`shapeTextSpan`); the rest use `shapeTextBox`. */
export const isConvexShape = (kind: string): boolean => CONVEX.has(kind);

/** The corners of the convex polygon shapes, clockwise from the top; null for every other kind. */
const convexCorners = (kind: string, b: Box): Point[] | null => {
  const { x, y, w, h } = b;
  switch (kind) {
    case 'diamond':
      return [{ x: x + w / 2, y }, { x: x + w, y: y + h / 2 }, { x: x + w / 2, y: y + h }, { x, y: y + h / 2 }];
    case 'triangle':
      return [{ x: x + w / 2, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    case 'triangle-down':
      return [{ x, y }, { x: x + w, y }, { x: x + w / 2, y: y + h }];
    case 'parallelogram': {
      const s = Math.min(w * 0.25, h);
      return [{ x: x + s, y }, { x: x + w, y }, { x: x + w - s, y: y + h }, { x, y: y + h }];
    }
    case 'trapezoid': {
      const s = Math.min(w * 0.2, h);
      return [{ x: x + s, y }, { x: x + w - s, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    }
    case 'pentagon':
      return regular(b, 5);
    case 'hexagon':
      return regular(b, 6, Math.PI / 6);
    case 'octagon':
      return regular(b, 8, Math.PI / 8);
    default:
      return null;
  }
};

/** Where a convex polygon is at height `at`: its left and right edges, or null above or below it. */
const polygonRow = (corners: readonly Point[], at: number): { left: number; right: number } | null => {
  let left = Infinity;
  let right = -Infinity;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length] ?? a;
    const low = Math.min(a.y, b.y);
    const high = Math.max(a.y, b.y);
    if (at < low - 1e-9 || at > high + 1e-9) return;
    const xs = high - low < 1e-9 ? [a.x, b.x] : [a.x + ((at - a.y) / (b.y - a.y)) * (b.x - a.x)];
    for (const each of xs) {
      left = Math.min(left, each);
      right = Math.max(right, each);
    }
  });
  return Number.isFinite(left) ? { left, right } : null;
};

/**
 * For text that needs the band from `top` to `bottom`: the widest stretch across a convex shape (ellipse, diamond,
 * triangles, parallelogram, trapezoid, pentagon, hexagon, octagon) that stays inside its outline over the whole band.
 * A convex outline is narrowest at one end of a band, so that is the stretch both ends share. Null for any other kind
 * (their text box is `shapeTextBox`) and for a band that leaves the shape.
 */
export function shapeTextSpan(kind: string, b: Box, top: number, bottom: number): { x: number; w: number } | null {
  const edges = bandEdges(kind, b, top, bottom);
  return edges !== null && edges.right > edges.left ? { x: edges.left, w: edges.right - edges.left } : null;
}

/** The stretch both ends of a band share; right is left of left when the band does not fit. Null outside the box. */
const bandEdges = (kind: string, b: Box, top: number, bottom: number): { left: number; right: number } | null => {
  if (!(top <= bottom) || top < b.y - 1e-9 || bottom > b.y + b.h + 1e-9) return null;
  if (kind === 'ellipse') {
    const rx = b.w / 2;
    const ry = b.h / 2;
    const cy = b.y + ry;
    const far = Math.max(Math.abs(top - cy), Math.abs(bottom - cy)) / ry;
    if (far > 1) return null;
    const half = rx * Math.sqrt(1 - far * far);
    return { left: b.x + rx - half, right: b.x + rx + half };
  }
  const corners = convexCorners(kind, b);
  if (corners === null) return null;
  const upper = polygonRow(corners, top);
  const lower = polygonRow(corners, bottom);
  if (upper === null || lower === null) return null;
  return { left: Math.max(upper.left, lower.left), right: Math.min(upper.right, lower.right) };
};

/**
 * `shapeTextSpan`'s width as a number that keeps falling when the band does not fit (below zero), so a search for
 * the widest band always knows which way to go: for a convex shape it rises to one peak and falls, with no flat
 * stretch but the peak. Minus infinity for a band outside the box or a kind that is not convex.
 */
export function shapeTextRoom(kind: string, b: Box, top: number, bottom: number): number {
  const edges = bandEdges(kind, b, top, bottom);
  return edges === null ? -Infinity : edges.right - edges.left;
}

/** The outline of a shape in its box. An unknown kind is a rectangle. */
export function shapePath(kind: string, b: Box, radius?: number): PathCommand[] {
  const x = b.x;
  const y = b.y;
  const w = b.w;
  const h = b.h;
  switch (isShapeKind(kind) ? kind : 'rect') {
    case 'rect':
      return roundedRectPath(b, 0);
    case 'rounded':
      return roundedRectPath(b, radius ?? Math.min(ROUNDED_RADIUS_MAX, Math.min(w, h) * ROUNDED_RADIUS_SHARE));
    case 'ellipse':
      return ellipsePath(b);
    case 'diamond':
    case 'triangle':
    case 'triangle-down':
    case 'parallelogram':
    case 'trapezoid':
    case 'pentagon':
    case 'hexagon':
    case 'octagon':
      return polygon(convexCorners(kind, b) ?? []);
    case 'star': {
      const outer = regular({ x: 0, y: 0, w: 1, h: 1 }, 5);
      const points: Point[] = [];
      const cx = 0.5;
      const cy = 0.5;
      for (let i = 0; i < 5; i += 1) {
        const a = outer[i] ?? { x: 0, y: 0 };
        const angle = -Math.PI / 2 + Math.PI / 5 + (i * 2 * Math.PI) / 5;
        points.push(a, { x: cx + Math.cos(angle) * 0.2, y: cy + Math.sin(angle) * 0.22 });
      }
      return polygon(points.map((p) => ({ x: x + p.x * w, y: y + p.y * h })));
    }
    case 'cross': {
      const t = 0.3;
      const a = (u: number, v: number): Point => ({ x: x + u * w, y: y + v * h });
      return polygon([a(t, 0), a(1 - t, 0), a(1 - t, t), a(1, t), a(1, 1 - t), a(1 - t, 1 - t), a(1 - t, 1), a(t, 1), a(t, 1 - t), a(0, 1 - t), a(0, t), a(t, t)]);
    }
    case 'arrow-right':
      return polygon(arrowRight(b));
    case 'arrow-left':
      return polygon(mapPoints(arrowRight(b), (p) => ({ x: x + w - (p.x - x), y: p.y })));
    case 'arrow-down':
      return polygon(mapPoints(arrowRight({ x: 0, y: 0, w: h, h: w }), (p) => ({ x: x + p.y, y: y + p.x })));
    case 'arrow-up':
      return polygon(mapPoints(arrowRight({ x: 0, y: 0, w: h, h: w }), (p) => ({ x: x + p.y, y: y + h - p.x })));
    case 'arrow-both': {
      const head = Math.min(w * 0.3, h);
      const top = y + h * 0.25;
      const bottom = y + h * 0.75;
      return polygon([
        { x, y: y + h / 2 },
        { x: x + head, y },
        { x: x + head, y: top },
        { x: x + w - head, y: top },
        { x: x + w - head, y },
        { x: x + w, y: y + h / 2 },
        { x: x + w - head, y: y + h },
        { x: x + w - head, y: bottom },
        { x: x + head, y: bottom },
        { x: x + head, y: y + h },
      ]);
    }
    case 'chevron': {
      const s = Math.min(w * 0.3, h / 2);
      return polygon([{ x, y }, { x: x + w - s, y }, { x: x + w, y: y + h / 2 }, { x: x + w - s, y: y + h }, { x, y: y + h }, { x: x + s, y: y + h / 2 }]);
    }
    case 'speech': {
      // A rounded box over the top 80% with a tail from its bottom edge down to the box's bottom.
      const bottom = y + h * 0.8;
      const r = Math.min(ROUNDED_RADIUS_MAX, Math.min(w, h * 0.8) * ROUNDED_RADIUS_SHARE);
      const k = r * (1 - KAPPA);
      const tailLeft = x + w * 0.2;
      const tailRight = x + w * 0.35;
      return [
        ['M', x + r, y],
        ['L', x + w - r, y],
        ['C', x + w - k, y, x + w, y + k, x + w, y + r],
        ['L', x + w, bottom - r],
        ['C', x + w, bottom - k, x + w - k, bottom, x + w - r, bottom],
        ['L', tailRight, bottom],
        ['L', tailLeft, y + h],
        ['L', tailLeft, bottom],
        ['L', x + r, bottom],
        ['C', x + k, bottom, x, bottom - k, x, bottom - r],
        ['L', x, y + r],
        ['C', x, y + k, x + k, y, x + r, y],
        ['Z'],
      ];
    }
    case 'cylinder':
      return cylinderPath(b);
    case 'pill':
      return roundedRectPath(b, Math.min(w, h) / 2);
    case 'cloud':
      return cloudPath(b);
    case 'document':
      return documentPath(b);
    case 'multi-document': {
      const front = documentPath({ x, y: y + h * 0.12, w: w * 0.88, h: h * 0.88 });
      const back = polygon([
        { x: x + w * 0.12, y: y + h * 0.12 },
        { x: x + w * 0.12, y },
        { x: x + w, y },
        { x: x + w, y: y + h * 0.78 },
        { x: x + w * 0.88, y: y + h * 0.78 },
        { x: x + w * 0.88, y: y + h * 0.12 },
      ]);
      return [...front, ...back];
    }
    case 'queue':
      return transposeCommands(cylinderPath({ x: 0, y: 0, w: h, h: w }), x, y);
    case 'manual-input':
      return polygon([{ x, y: y + h * 0.2 }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
    case 'delay': {
      const r = Math.min(h / 2, w / 2);
      const k = r * KAPPA;
      const neck = x + w - r;
      return [
        ['M', x, y],
        ['L', neck, y],
        ['C', neck + k, y, x + w, y + r - k, x + w, y + r],
        ['C', x + w, y + r + k, neck + k, y + h, neck, y + h],
        ['L', x, y + h],
        ['Z'],
      ];
    }
    case 'off-page':
      return polygon([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h * 0.65 }, { x: x + w / 2, y: y + h }, { x, y: y + h * 0.65 }]);
    case 'callout':
      return polygon([
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h * 0.75 },
        { x: x + w * 0.4, y: y + h * 0.75 },
        { x: x + w * 0.15, y: y + h },
        { x: x + w * 0.2, y: y + h * 0.75 },
        { x, y: y + h * 0.75 },
      ]);
    case 'person': {
      const body: PathCommand[] = [
        ['M', x + w * 0.05, y + h],
        ['L', x + w * 0.05, y + h * 0.78],
        ['C', x + w * 0.05, y + h * 0.58, x + w * 0.3, y + h * 0.5, x + w * 0.5, y + h * 0.5],
        ['C', x + w * 0.7, y + h * 0.5, x + w * 0.95, y + h * 0.58, x + w * 0.95, y + h * 0.78],
        ['L', x + w * 0.95, y + h],
        ['Z'],
      ];
      return [...body, ...ellipsePath({ x: x + w * 0.32, y, w: w * 0.36, h: h * 0.42 })];
    }
    case 'book': {
      // A rounded spine on the left and one line down it; the right side is square.
      const r = Math.min(w / 4, h / 4, ROUNDED_RADIUS_MAX);
      const k = r * (1 - KAPPA);
      const spine = x + Math.min(w * 0.14, 28);
      return [
        ['M', x + r, y],
        ['L', x + w, y],
        ['L', x + w, y + h],
        ['L', x + r, y + h],
        ['C', x + k, y + h, x, y + h - k, x, y + h - r],
        ['L', x, y + r],
        ['C', x, y + k, x + k, y, x + r, y],
        ['Z'],
        ['M', spine, y],
        ['L', spine, y + h],
      ];
    }
  }
}

/** A can: the outline, then the front edge of the lid as a second open stroke. */
function cylinderPath(b: Box): PathCommand[] {
  const { x, y, w, h } = b;
  const ry = Math.min(h * 0.12, w / 4);
  const rx = w / 2;
  const cx = x + rx;
  const ox = rx * KAPPA;
  const oy = ry * KAPPA;
  const top = y + ry;
  const bottom = y + h - ry;
  return [
    ['M', x, top],
    ['C', x, top - oy, cx - ox, y, cx, y],
    ['C', cx + ox, y, x + w, top - oy, x + w, top],
    ['L', x + w, bottom],
    ['C', x + w, bottom + oy, cx + ox, y + h, cx, y + h],
    ['C', cx - ox, y + h, x, bottom + oy, x, bottom],
    ['Z'],
    ['M', x, top],
    ['C', x, top + oy, cx - ox, top + ry, cx, top + ry],
    ['C', cx + ox, top + ry, x + w, top + oy, x + w, top],
  ];
}

/** A sheet with a wavy bottom edge. */
function documentPath(b: Box): PathCommand[] {
  const { x, y, w, h } = b;
  const base = y + h * 0.85;
  return [
    ['M', x, y],
    ['L', x + w, y],
    ['L', x + w, base],
    ['C', x + w * 0.8, y + h, x + w * 0.62, y + h, x + w * 0.5, base],
    ['C', x + w * 0.38, y + h * 0.7, x + w * 0.2, y + h * 0.7, x, base],
    ['Z'],
  ];
}

/** A cloud: a scalloped ring, eight bumps, kept inside its box (control points included). */
function cloudPath(b: Box): PathCommand[] {
  const bumps = 8;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const rx = b.w * 0.4;
  const ry = b.h * 0.38;
  const bulgeX = b.w * 0.1;
  const bulgeY = b.h * 0.12;
  const rim = (i: number): Point => ({ x: cx + Math.cos(-Math.PI / 2 + (i * 2 * Math.PI) / bumps) * rx, y: cy + Math.sin(-Math.PI / 2 + (i * 2 * Math.PI) / bumps) * ry });
  const out: PathCommand[] = [];
  for (let i = 0; i < bumps; i += 1) {
    const a = rim(i);
    const c = rim(i + 1);
    const mid = -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / bumps;
    // Two controls pushed outward from the middle of the arc between a and c: a bump.
    const bx = Math.cos(mid);
    const by = Math.sin(mid);
    const c1 = { x: a.x + (c.x - a.x) * 0.1 + bx * bulgeX, y: a.y + (c.y - a.y) * 0.1 + by * bulgeY };
    const c2 = { x: a.x + (c.x - a.x) * 0.9 + bx * bulgeX, y: a.y + (c.y - a.y) * 0.9 + by * bulgeY };
    if (i === 0) out.push(['M', a.x, a.y]);
    out.push(['C', c1.x, c1.y, c2.x, c2.y, c.x, c.y]);
  }
  out.push(['Z']);
  return out;
}

/** Swaps the axes of every point (x to y) and moves the result by (`dx`, `dy`): a vertical shape made horizontal. */
function transposeCommands(commands: readonly PathCommand[], dx: number, dy: number): PathCommand[] {
  return commands.map((c): PathCommand => {
    if (c[0] === 'Z') return c;
    const out: (string | number)[] = [c[0]];
    for (let i = 1; i + 1 < c.length; i += 2) out.push(dx + (c[i + 1] as number), dy + (c[i] as number));
    return out as unknown as PathCommand;
  });
}

/** The box text sits in inside a shape (before padding): smaller for shapes whose corners are cut away. */
export function shapeTextBox(kind: string, b: Box): Box {
  const inset = (fx: number, fyTop: number, fyBottom = fyTop): Box => ({ x: b.x + b.w * fx, y: b.y + b.h * fyTop, w: b.w * (1 - 2 * fx), h: b.h * (1 - fyTop - fyBottom) });
  switch (isShapeKind(kind) ? kind : 'rect') {
    case 'ellipse':
      return inset(0.146, 0.146); // the largest rectangle inside an ellipse: 1/√2 of each side
    case 'diamond':
      return inset(0.25, 0.25);
    case 'triangle':
      return inset(0.25, 0.45, 0.05);
    case 'triangle-down':
      return inset(0.25, 0.05, 0.45);
    case 'parallelogram':
    case 'trapezoid':
      return inset(0.2, 0.05);
    case 'pentagon':
    case 'hexagon':
    case 'octagon':
      return inset(0.18, 0.15);
    case 'star':
      return inset(0.3, 0.35, 0.25);
    case 'cross':
      return inset(0.3, 0.3);
    case 'arrow-right':
    case 'arrow-left':
    case 'arrow-both':
      return inset(0.15, 0.25);
    case 'arrow-up':
    case 'arrow-down':
      return inset(0.25, 0.15);
    case 'chevron':
      return inset(0.2, 0.1);
    case 'speech':
      return inset(0.05, 0.05, 0.25);
    case 'cylinder': {
      const ry = Math.min(b.h * 0.12, b.w / 4);
      return { x: b.x, y: b.y + ry * 2, w: b.w, h: Math.max(0, b.h - ry * 3) };
    }
    case 'pill':
      return inset(b.w > 0 ? Math.min(0.3, ((Math.min(b.w, b.h) / 2) / b.w) * 0.6) : 0, 0.05);
    case 'cloud':
      return inset(0.18, 0.22);
    case 'document':
      return inset(0.05, 0.05, 0.2);
    case 'multi-document':
      return { x: b.x + b.w * 0.05, y: b.y + b.h * 0.17, w: b.w * 0.78, h: b.h * 0.65 };
    case 'queue': {
      const rx = Math.min(b.w * 0.12, b.h / 4);
      return { x: b.x + rx * 2, y: b.y, w: Math.max(0, b.w - rx * 3), h: b.h };
    }
    case 'manual-input':
      return inset(0.05, 0.25, 0.05);
    case 'delay':
      return { x: b.x + b.w * 0.05, y: b.y + b.h * 0.1, w: b.w * 0.75, h: b.h * 0.8 };
    case 'off-page':
      return inset(0.05, 0.05, 0.3);
    case 'callout':
      return inset(0.05, 0.05, 0.3);
    case 'person':
      return { x: b.x + b.w * 0.12, y: b.y + b.h * 0.55, w: b.w * 0.76, h: b.h * 0.4 };
    case 'book':
      return { x: b.x + Math.min(b.w * 0.14, 28) + b.w * 0.04, y: b.y + b.h * 0.06, w: Math.max(0, b.w - Math.min(b.w * 0.14, 28) - b.w * 0.08), h: b.h * 0.88 };
    default:
      return { ...b };
  }
}

// ---- connectors (AD-17) ----

/** How far short of an item an arrow tip stops, for a line of `lineWidth` (the idea is Excalidraw's binding gap). */
export const arrowGap = (lineWidth: number): number => 4 + lineWidth / 2;

/**
 * Pulls the start and end flagged in `gapped` back along their last stretch by `gap`. A stretch too short to spare it
 * is left alone. Changes `points`.
 */
export const gapTips = (points: Point[], gapped: readonly [boolean, boolean], gap: number): void => {
  [0, points.length - 1].forEach((i, end) => {
    const tip = points[i];
    const next = points[end === 0 ? 1 : points.length - 2];
    if (!gapped[end] || tip === undefined || next === undefined) return;
    const length = Math.hypot(next.x - tip.x, next.y - tip.y);
    if (length <= gap * 3) return;
    points[i] = { x: tip.x + ((next.x - tip.x) / length) * gap, y: tip.y + ((next.y - tip.y) / length) * gap };
  });
};

/** A connector head's size in board units for a line of `lineWidth`. */
export const headSize = (lineWidth: number): number => 8 + 3 * Math.max(0, Number.isFinite(lineWidth) ? lineWidth : 0);

export type HeadShape = { commands: PathCommand[]; filled: boolean };

/**
 * A head at `tip`, pointing away from `from` (the path's previous point). `arrow` is two open strokes, `filled` a
 * solid triangle, `circle` and `diamond` solid, `bar` a stroke across the line. `none`, or a tip equal to `from`: null.
 */
export function headPath(kind: BoardConnectorHead | string | undefined, tip: Point, from: Point, size: number): HeadShape | null {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const length = Math.hypot(dx, dy);
  if (kind === undefined || kind === 'none' || length === 0 || !Number.isFinite(length)) return null;
  const ux = dx / length;
  const uy = dy / length;
  // Back along the line and across it.
  const at = (back: number, across: number): Point => ({ x: tip.x - ux * back - uy * across, y: tip.y - uy * back + ux * across });
  const p = (q: Point): readonly [number, number] => [q.x, q.y];
  switch (kind) {
    case 'arrow': {
      const a = at(size, size * 0.5);
      const b = at(size, -size * 0.5);
      return { commands: [['M', ...p(a)], ['L', tip.x, tip.y], ['L', ...p(b)]], filled: false };
    }
    case 'filled': {
      const a = at(size, size * 0.5);
      const b = at(size, -size * 0.5);
      return { commands: [['M', tip.x, tip.y], ['L', ...p(a)], ['L', ...p(b)], ['Z']], filled: true };
    }
    case 'circle': {
      const r = size * 0.4;
      const c = at(r, 0);
      return { commands: ellipsePath({ x: c.x - r, y: c.y - r, w: r * 2, h: r * 2 }), filled: true };
    }
    case 'diamond': {
      const half = size * 0.4;
      return { commands: [['M', tip.x, tip.y], ['L', ...p(at(half, half))], ['L', ...p(at(half * 2, 0))], ['L', ...p(at(half, -half))], ['Z']], filled: true };
    }
    case 'bar': {
      const a = at(0, size * 0.5);
      const b = at(0, -size * 0.5);
      return { commands: [['M', ...p(a)], ['L', ...p(b)]], filled: false };
    }
    default:
      return null;
  }
}

/** How far back from the tip the line stops so it does not poke through a head (0 for open heads). */
export const headInset = (kind: BoardConnectorHead | string | undefined, size: number): number =>
  kind === 'filled' ? size * 0.9 : kind === 'circle' || kind === 'diamond' ? size * 0.8 : 0;

/** A polyline through `points`, or one cubic when `curved` and there are exactly four (start, two controls, end). */
export function connectorPath(points: readonly Point[], curved: boolean): PathCommand[] {
  const first = points[0];
  if (first === undefined) return [];
  const out: PathCommand[] = [['M', first.x, first.y]];
  if (curved && points.length === 4) {
    const [, c1, c2, end] = points as readonly [Point, Point, Point, Point];
    out.push(['C', c1.x, c1.y, c2.x, c2.y, end.x, end.y]);
    return out;
  }
  for (let i = 1; i < points.length; i += 1) {
    const q = points[i];
    if (q !== undefined) out.push(['L', q.x, q.y]);
  }
  return out;
}

/** A point `t` (0..1) of the way along a polyline, by length; and the direction there. */
export function pointAlong(points: readonly Point[], t: number): { point: Point; angle: number } {
  const first = points[0] ?? { x: 0, y: 0 };
  if (points.length < 2) return { point: first, angle: 0 };
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += Math.hypot((points[i]?.x ?? 0) - (points[i - 1]?.x ?? 0), (points[i]?.y ?? 0) - (points[i - 1]?.y ?? 0));
  let left = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0.5)) * total;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1] ?? first;
    const b = points[i] ?? first;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= seg || i === points.length - 1) {
      const f = seg === 0 ? 0 : Math.min(1, left / seg);
      return { point: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    left -= seg;
  }
  return { point: first, angle: 0 };
}

/** Points along a cubic, for a label on a curved connector and for its bounds. */
export function sampleCubic(p0: Point, c1: Point, c2: Point, p3: Point, steps = 16): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
    });
  }
  return out;
}

/** The tick inside a checked checklist box. */
export const checkMarkPath = (b: Box): PathCommand[] => [
  ['M', b.x + b.w * 0.22, b.y + b.h * 0.52],
  ['L', b.x + b.w * 0.42, b.y + b.h * 0.72],
  ['L', b.x + b.w * 0.78, b.y + b.h * 0.3],
];

/** The play mark on a video poster, centred in the box. */
export const playMarkPath = (b: Box): PathCommand[] => {
  const s = Math.max(8, Math.min(b.w, b.h) * 0.18);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return [['M', cx - s * 0.4, cy - s * 0.5], ['L', cx + s * 0.6, cy], ['L', cx - s * 0.4, cy + s * 0.5], ['Z']];
};

/** The axis-aligned bounds of path commands (control points included: a safe outer box). */
export function commandsBounds(commands: readonly PathCommand[]): Box | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of commands) {
    for (let i = 1; i + 1 < c.length; i += 2) {
      const px = c[i] as number;
      const py = c[i + 1] as number;
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
}

// ---- the shape menu (spec "Shape menu") ----

export type ShapeMenuGroup = 'basic' | 'flowchart' | 'ideas' | 'more';
/** One tile of the shape menu. `square` tiles draw with their sides equal (a circle is an ellipse made square). */
export type ShapeMenuEntry = { id: string; kind: ShapeKind; label: string; group: ShapeMenuGroup; square?: true };

export const SHAPE_MENU: readonly ShapeMenuEntry[] = Object.freeze([
  { id: 'rectangle', kind: 'rect', label: 'Rectangle', group: 'basic' },
  { id: 'rounded', kind: 'rounded', label: 'Rounded rectangle', group: 'basic' },
  { id: 'circle', kind: 'ellipse', label: 'Circle', group: 'basic', square: true },
  { id: 'ellipse', kind: 'ellipse', label: 'Ellipse', group: 'basic' },
  { id: 'pill', kind: 'pill', label: 'Pill', group: 'basic' },
  { id: 'diamond', kind: 'diamond', label: 'Diamond', group: 'basic' },
  { id: 'triangle', kind: 'triangle', label: 'Triangle', group: 'basic' },
  { id: 'hexagon', kind: 'hexagon', label: 'Hexagon', group: 'basic' },
  { id: 'parallelogram', kind: 'parallelogram', label: 'Parallelogram', group: 'basic' },
  { id: 'star', kind: 'star', label: 'Star', group: 'basic' },
  { id: 'terminator', kind: 'pill', label: 'Terminator', group: 'flowchart' },
  { id: 'process', kind: 'rect', label: 'Process', group: 'flowchart' },
  { id: 'decision', kind: 'diamond', label: 'Decision', group: 'flowchart' },
  { id: 'data', kind: 'parallelogram', label: 'Data', group: 'flowchart' },
  { id: 'document', kind: 'document', label: 'Document', group: 'flowchart' },
  { id: 'multi-document', kind: 'multi-document', label: 'Multiple documents', group: 'flowchart' },
  { id: 'database', kind: 'cylinder', label: 'Database', group: 'flowchart' },
  { id: 'queue', kind: 'queue', label: 'Queue', group: 'flowchart' },
  { id: 'manual-input', kind: 'manual-input', label: 'Manual input', group: 'flowchart' },
  { id: 'delay', kind: 'delay', label: 'Delay', group: 'flowchart' },
  { id: 'off-page', kind: 'off-page', label: 'Off-page link', group: 'flowchart' },
  { id: 'cloud', kind: 'cloud', label: 'Cloud', group: 'ideas' },
  { id: 'speech', kind: 'speech', label: 'Speech bubble', group: 'ideas' },
  { id: 'callout', kind: 'callout', label: 'Callout', group: 'ideas' },
  { id: 'arrow-right', kind: 'arrow-right', label: 'Arrow right', group: 'ideas' },
  { id: 'arrow-left', kind: 'arrow-left', label: 'Arrow left', group: 'ideas' },
  { id: 'arrow-both', kind: 'arrow-both', label: 'Double arrow', group: 'ideas' },
  { id: 'person', kind: 'person', label: 'Person', group: 'ideas' },
  { id: 'book', kind: 'book', label: 'Book', group: 'ideas' },
  { id: 'pentagon', kind: 'pentagon', label: 'Pentagon', group: 'more' },
  { id: 'octagon', kind: 'octagon', label: 'Octagon', group: 'more' },
  { id: 'trapezoid', kind: 'trapezoid', label: 'Trapezoid', group: 'more' },
  { id: 'triangle-down', kind: 'triangle-down', label: 'Triangle pointing down', group: 'more' },
  { id: 'cross', kind: 'cross', label: 'Cross', group: 'more' },
  { id: 'chevron', kind: 'chevron', label: 'Chevron', group: 'more' },
  { id: 'arrow-up', kind: 'arrow-up', label: 'Arrow up', group: 'more' },
  { id: 'arrow-down', kind: 'arrow-down', label: 'Arrow down', group: 'more' },
] as const);

// ---- geometry the editor and the connectors need ----

export type ShapeSide = 'top' | 'right' | 'bottom' | 'left';
export type ShapeGeometry = {
  kind: ShapeKind;
  /** The outline (and any inner lines), in board coordinates. */
  path: PathCommand[];
  /** The box text sits in, before padding. */
  textBox: Box;
  /** Where a connector meets each side: the point of the outline the side's middle line meets. */
  connections: Readonly<Record<ShapeSide, Point>>;
};

/** A path as polylines, one per subpath, curves cut into `steps` pieces. Used for hit tests and connection points. */
export function flattenCommands(commands: readonly PathCommand[], steps = 12): Point[][] {
  const out: Point[][] = [];
  let current: Point[] = [];
  let at: Point = { x: 0, y: 0 };
  const n = Math.min(64, Math.max(1, Math.floor(steps)));
  for (const c of commands) {
    switch (c[0]) {
      case 'M':
        if (current.length > 0) out.push(current);
        at = { x: c[1], y: c[2] };
        current = [at];
        break;
      case 'L':
        at = { x: c[1], y: c[2] };
        current.push(at);
        break;
      case 'Q': {
        const from = at;
        for (let i = 1; i <= n; i += 1) {
          const t = i / n;
          const u = 1 - t;
          current.push({ x: u * u * from.x + 2 * u * t * c[1] + t * t * c[3], y: u * u * from.y + 2 * u * t * c[2] + t * t * c[4] });
        }
        at = { x: c[3], y: c[4] };
        break;
      }
      case 'C': {
        const from = at;
        for (let i = 1; i <= n; i += 1) {
          const t = i / n;
          const u = 1 - t;
          current.push({
            x: u * u * u * from.x + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5],
            y: u * u * u * from.y + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6],
          });
        }
        at = { x: c[5], y: c[6] };
        break;
      }
      case 'Z': {
        const first = current[0];
        if (first !== undefined) {
          current.push(first);
          at = first;
        }
        break;
      }
    }
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** Where a ray from `from` towards `toward` last leaves the polylines (the outer edge), or null when it never meets them. */
const rayHit = (rings: readonly (readonly Point[])[], from: Point, toward: Point): Point | null => {
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  let best = -Infinity;
  for (const ring of rings) for (let i = 1; i < ring.length; i += 1) {
    const a = ring[i - 1] as Point;
    const b = ring[i] as Point;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / den;
    const u = ((a.x - from.x) * dy - (a.y - from.y) * dx) / den;
    if (t >= 0 && u >= -1e-9 && u <= 1 + 1e-9 && t > best) best = t;
  }
  return best > -Infinity ? { x: from.x + dx * best, y: from.y + dy * best } : null;
};

/** The outline of a kind at a size, as polylines with the box at the origin; remembered (a board has few distinct sizes). */
const RING_CACHE = new Map<string, Point[][]>();
const RING_CACHE_MAX = 256;
const localRings = (kind: ShapeKind, w: number, h: number): Point[][] => {
  const key = `${kind}:${w}:${h}`;
  const known = RING_CACHE.get(key);
  if (known !== undefined) return known;
  const rings = flattenCommands(shapePath(kind, { x: 0, y: 0, w, h }));
  if (RING_CACHE.size >= RING_CACHE_MAX) RING_CACHE.clear();
  RING_CACHE.set(key, rings);
  return rings;
};

/** The kinds whose outline is the box, an ellipse, a diamond or a rounded rectangle: route.ts has exact formulas for those. */
const SIMPLE_OUTLINES: ReadonlySet<string> = new Set(['rect', 'rounded', 'ellipse', 'diamond']);
/** True for a shape kind this build draws with an outline other than the four simple ones (anything else draws as a rectangle). */
export const hasCustomOutline = (kind: unknown): kind is ShapeKind => typeof kind === 'string' && isShapeKind(kind) && !SIMPLE_OUTLINES.has(kind);

const finiteBox = (b: Box): boolean => [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.w >= 0 && b.h >= 0;

/**
 * Where a connector meets a shape's side: the point at `at` (0..1) along the side's box edge, moved along the side's
 * normal to the outermost crossing of the shape's outline (so it sits on the outline, not the box). Null when the
 * kind or box gives nothing to meet (the caller uses the box point).
 */
export function shapeSidePoint(kind: string, box: Box, side: ShapeSide, at: number): Point | null {
  if (!isShapeKind(kind) || !finiteBox(box) || box.w === 0 || box.h === 0) return null;
  const t = Math.min(1, Math.max(0, Number.isFinite(at) ? at : 0.5));
  const rings = localRings(kind, box.w, box.h);
  const vertical = side === 'top' || side === 'bottom';
  // A side's point beyond what the outline spans (the far end of a cloud's top) is moved in to where it starts.
  let low = Infinity;
  let high = -Infinity;
  for (const ring of rings) for (const q of ring) {
    const across = vertical ? q.x : q.y;
    if (across < low) low = across;
    if (across > high) high = across;
  }
  if (!(low <= high)) return null;
  const line = Math.min(high, Math.max(low, (vertical ? box.w : box.h) * t));
  let best: number | null = null;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i += 1) {
      const a = ring[i - 1] as Point;
      const b = ring[i] as Point;
      const a0 = vertical ? a.x : a.y;
      const b0 = vertical ? b.x : b.y;
      if ((a0 - line) * (b0 - line) > 0 || a0 === b0) continue;
      const f = (line - a0) / (b0 - a0);
      const along = vertical ? a.y + (b.y - a.y) * f : a.x + (b.x - a.x) * f;
      if (best === null || ((side === 'top' || side === 'left') ? along < best : along > best)) best = along;
    }
  }
  if (best === null) return null;
  return vertical ? { x: box.x + line, y: box.y + best } : { x: box.x + best, y: box.y + line };
}

/** Where a ray from the shape's centre towards `toward` leaves its outline; null when there is nothing to meet. */
export function shapeOutlineExit(kind: string, box: Box, toward: Point): Point | null {
  if (!isShapeKind(kind) || !finiteBox(box) || box.w === 0 || box.h === 0 || !Number.isFinite(toward.x) || !Number.isFinite(toward.y)) return null;
  const centre = { x: box.w / 2, y: box.h / 2 };
  const hit = rayHit(localRings(kind, box.w, box.h), centre, { x: toward.x - box.x, y: toward.y - box.y });
  return hit === null ? null : { x: hit.x + box.x, y: hit.y + box.y };
}


/**
 * Everything the editor and the connectors need to know about a shape in its box: the outline, the text box, and
 * where a connector meets the middle of each side. Total: an unknown kind is a rectangle, a box with NaN or a
 * negative size is an empty one at the origin, never an error.
 */
export function shapeGeometry(kind: string, box: Box): ShapeGeometry {
  const b = finiteBox(box) ? box : { x: 0, y: 0, w: 0, h: 0 };
  const k: ShapeKind = isShapeKind(kind) ? kind : 'rect';
  const path = shapePath(k, b);
  const centre = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  // The outer edge along each side's middle line: the farthest crossing of any subpath (a can's lid curve and a
  // person's head are inside or beyond the body, and only the outermost crossing is where a line should meet).
  const at = (side: ShapeSide, fallback: Point): Point => shapeSidePoint(k, b, side, 0.5) ?? fallback;
  return {
    kind: k,
    path,
    textBox: shapeTextBox(k, b),
    connections: { top: at('top', { x: centre.x, y: b.y }), right: at('right', { x: b.x + b.w, y: centre.y }), bottom: at('bottom', { x: centre.x, y: b.y + b.h }), left: at('left', { x: b.x, y: centre.y }) },
  };
}
