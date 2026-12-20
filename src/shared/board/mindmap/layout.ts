// The mind-map tidy layout (documentation/specs/phase-4-whiteboard-technical.md AD-16). Pure, deterministic and free of
// the DOM: the same tree, options and measure always give the same boxes, so the editor, the thumbnails, `dc look`
// pictures and the exports draw one map.
//
// How it works (a tidy tree in the family of Reingold-Tilford and Walker, for boxes of any size):
// - Each topic's size comes from the text layout (`fonts/layout.ts`, so it is the same on every surface) plus padding by
//   shape. Along the depth axis a child starts `H_GAP` (56) after its parent's edge. Across it, the subtrees of siblings
//   are packed from the first down: each later subtree moves just far enough that none of its boxes comes within
//   `V_GAP` (12; `SUBTREE_GAP` 24 when either side has children) of a box of an earlier sibling's subtree that it
//   overlaps along the depth axis. That is the contour merge, done on real boxes (not levels), so wide topics at
//   one depth never hide a clash with a deeper one. A parent is centred on its first and last child.
// - Collapsed topics hide their branch and keep room for a `+N` badge. `right` lays everything to the right of the
//   central topic; `both` deals the central topic's children to two sides, each to the lighter side so far (by the extent
//   its subtree needs), in order, and mirrors the left side; `down` swaps the axes, an org chart.
// - Free mode keeps the positions a topic stores (`x`, `y`, from the central topic's top left corner); a topic with no
//   position follows its nearest positioned ancestor by the auto layout's offset from it.
//
// Coordinates: board units from the central topic's top left corner, which is (0, 0); `both` puts the left side at
// negative x. The caller adds the map item's own `x`, `y`.
//
// Cost: each subtree is built once from its children's; the pack compares a new subtree's boxes with the boxes already
// placed under the same parent, so a 500-topic map takes a few milliseconds.

import { BOARD_MAP_TOPICS_MAX } from '../../limits.ts';
import type { Rect } from '../../types.ts';
import { layoutText } from '../fonts/layout.ts';
import type { BoardMapLayout, Topic } from '../schema.ts';
import { flattenTopics, visibleTopics, type FlatTopic, type TreeProblem } from './tree.ts';

/** The gap along the depth axis from a topic's edge to its children. */
export const H_GAP = 56;
/** The gap across the depth axis between two sibling leaves. */
export const V_GAP = 12;
/** The gap across the depth axis between two sibling subtrees, when either has children. */
export const SUBTREE_GAP = 24;
/** The `+N` badge of a collapsed topic. */
export const BADGE_W = 32;
export const BADGE_H = 20;
export const BADGE_GAP = 4;

/** Text wraps at this width inside a topic. */
export const TOPIC_TEXT_W = 240;
export const TOPIC_MIN_W = 48;
export const TOPIC_MIN_H = 28;
/** A topic is never taller than this; longer text is clipped by the renderer. */
export const TOPIC_MAX_H = 320;

export type TopicSize = { w: number; h: number };

/** How big a topic is. The default asks the text layout; a test or a caller can supply its own. */
export type MeasureTopic = (topic: Topic, depth: number, shape: string) => TopicSize;

export type MapLayoutOptions = {
  layout?: BoardMapLayout;
  /** Keep stored positions (free mode). */
  free?: boolean;
  /** The map's `topicShape`; a topic's own `shape` wins. */
  topicShape?: string;
  measure?: MeasureTopic;
};

export type TopicBox = {
  id: string;
  parent: string | null;
  /** The root is 1. */
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Which side of the central topic: always `center` for the root, `right` in a `right` or `down` layout. */
  side: 'center' | 'left' | 'right';
  /** The index of the first-level branch this topic is under (-1 for the root): the palette colour to use. */
  branch: number;
  /** The topic's own colour, or the nearest ancestor's; undefined means the branch's palette colour. */
  color: string | undefined;
  collapsed: boolean;
  /** Topics hidden under it (0 unless collapsed). */
  hidden: number;
  /** Where the `+N` badge goes, null when nothing is hidden. */
  badge: Rect | null;
};

export type BranchLine = {
  from: string;
  to: string;
  /** The point on the parent's edge and the point on the child's edge. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  branch: number;
  /** `h` when the line leaves the parent sideways, `v` when it leaves up or down. */
  axis: 'h' | 'v';
};

export type MapLayout = {
  layout: BoardMapLayout;
  /** In preorder, visible topics only. */
  boxes: TopicBox[];
  edges: BranchLine[];
  /** Every box and badge. */
  bounds: Rect;
  /** Topics hidden by a collapsed topic. */
  hidden: number;
  /** Anything the tree walk left out (a duplicate id, a cap). */
  problems: TreeProblem[];
};

// ---- measuring ----

const PADDING: Readonly<Record<string, { x: number; y: number }>> = Object.freeze({
  none: { x: 6, y: 4 },
  underline: { x: 6, y: 6 },
  rounded: { x: 12, y: 8 },
  pill: { x: 16, y: 8 },
});

export const TOPIC_SHAPES = Object.freeze(['none', 'rounded', 'pill', 'underline'] as const);

const textSizeFor = (depth: number): number => (depth <= 1 ? 20 : depth === 2 ? 16 : 14);

/** The topic's box from its text (wrapped at `TOPIC_TEXT_W`) and padding by shape. */
export const measureTopic: MeasureTopic = (topic, depth, shape) => {
  const pad = (Object.hasOwn(PADDING, shape) ? PADDING[shape] : undefined) ?? PADDING.rounded ?? { x: 12, y: 8 };
  const laid = layoutText(topic.text, { font: 'sans', size: textSizeFor(depth), bold: depth <= 1 }, TOPIC_TEXT_W);
  const w = Math.min(TOPIC_TEXT_W, Math.max(0, laid.width)) + pad.x * 2;
  const h = laid.height + pad.y * 2;
  return { w: Math.max(TOPIC_MIN_W, Math.ceil(w)), h: Math.min(TOPIC_MAX_H, Math.max(TOPIC_MIN_H, Math.ceil(h))) };
};

const finite = (value: number, fallback: number): number => (Number.isFinite(value) && value > 0 ? value : fallback);

// ---- packing ----

/** A box in a subtree's own space: `a` along the depth axis from the subtree root's edge, `c` across, from its centre line. */
type LBox = { id: string; a: number; c: number; sa: number; sc: number; /** length along `a` incl. a badge */ fa: number };
type Sub = { id: string; boxes: LBox[]; minC: number; maxC: number; leaf: boolean };

const shift = (box: LBox, a: number, c: number): LBox => ({ id: box.id, a: box.a + a, c: box.c + c, sa: box.sa, sc: box.sc, fa: box.fa });

/**
 * Places sibling subtrees one after another across the depth axis and answers each one's centre line and the middle of
 * the first and last (where the parent goes).
 */
const pack = (subs: readonly Sub[]): { offsets: number[]; mid: number } => {
  const offsets: number[] = [];
  const placed: LBox[] = [];
  let allLeaves = true;
  subs.forEach((sub, k) => {
    let at = 0;
    if (k > 0) {
      const gap = allLeaves && sub.leaf ? V_GAP : SUBTREE_GAP;
      at = Number.NEGATIVE_INFINITY;
      for (const box of sub.boxes) {
        for (const other of placed) {
          if (other.a - gap >= box.a + box.fa || box.a - gap >= other.a + other.fa) continue;
          const need = other.c + other.sc + gap - box.c;
          if (need > at) at = need;
        }
      }
      if (!Number.isFinite(at)) at = (offsets[k - 1] ?? 0) + 1;
    }
    offsets.push(at);
    for (const box of sub.boxes) placed.push(shift(box, 0, at));
    allLeaves = allLeaves && sub.leaf;
  });
  const first = offsets[0] ?? 0;
  const last = offsets[offsets.length - 1] ?? 0;
  return { offsets, mid: (first + last) / 2 };
};

const round = (n: number): number => Math.round(n * 100) / 100;

// ---- the layout ----

type Placed = { flat: FlatTopic; hidden: number; w: number; h: number; x: number; y: number; side: 'center' | 'left' | 'right'; branch: number };

/** Lays out one map. Never throws; a tree the walk had to clean (duplicate ids, caps) lists what it left out in `problems`. */
export const layoutMap = (root: unknown, options: MapLayoutOptions = {}): MapLayout => {
  const kind: BoardMapLayout = options.layout ?? 'right';
  const down = kind === 'down';
  const measure = options.measure ?? measureTopic;
  const mapShape = options.topicShape ?? 'rounded';
  const tree = flattenTopics(root, { maxTopics: BOARD_MAP_TOPICS_MAX });
  const empty: MapLayout = { layout: kind, boxes: [], edges: [], bounds: { x: 0, y: 0, w: 0, h: 0 }, hidden: 0, problems: tree.problems };
  const shown = visibleTopics(tree);
  const top = shown[0];
  if (top === undefined) return empty;

  // Sizes along (a) and across (c) the depth axis.
  const size = new Map<string, TopicSize>();
  for (const { flat } of shown) {
    const shapeValue = flat.topic.shape;
    const measured = measure(flat.topic, flat.depth, typeof shapeValue === 'string' ? shapeValue : mapShape);
    size.set(flat.id, { w: finite(measured.w, TOPIC_MIN_W), h: finite(measured.h, TOPIC_MIN_H) });
  }
  const hiddenOf = new Map(shown.map((entry) => [entry.flat.id, entry.hidden]));
  const sa = (id: string): number => (down ? (size.get(id)?.h ?? TOPIC_MIN_H) : (size.get(id)?.w ?? TOPIC_MIN_W));
  const sc = (id: string): number => (down ? (size.get(id)?.w ?? TOPIC_MIN_W) : (size.get(id)?.h ?? TOPIC_MIN_H));
  const badgeA = down ? BADGE_H : BADGE_W;
  const footprint = (id: string): number => sa(id) + ((hiddenOf.get(id) ?? 0) > 0 ? BADGE_GAP + badgeA : 0);

  // Subtrees, children before parents (the reverse of preorder).
  const subs = new Map<string, Sub>();
  const visibleKids = (flat: FlatTopic): FlatTopic[] =>
    (hiddenOf.get(flat.id) ?? 0) > 0 ? [] : flat.childIds.map((id) => tree.byId.get(id)).filter((kid): kid is FlatTopic => kid !== undefined);
  const headBox = (id: string): LBox => ({ id, a: 0, c: -sc(id) / 2, sa: sa(id), sc: sc(id), fa: footprint(id) });
  for (let n = shown.length - 1; n >= 1; n -= 1) {
    const flat = (shown[n] as { flat: FlatTopic }).flat;
    const kids = visibleKids(flat).map((kid) => subs.get(kid.id) as Sub);
    const head = headBox(flat.id);
    if (kids.length === 0) {
      subs.set(flat.id, { id: flat.id, boxes: [head], minC: head.c, maxC: head.c + head.sc, leaf: true });
      continue;
    }
    const { offsets, mid } = pack(kids);
    const a0 = head.sa + H_GAP;
    const boxes: LBox[] = [head];
    kids.forEach((kid, k) => {
      for (const box of kid.boxes) boxes.push(shift(box, a0, (offsets[k] ?? 0) - mid));
      subs.set(kid.id, { ...kid, boxes: [] });
    });
    let minC = head.c;
    let maxC = head.c + head.sc;
    for (const box of boxes) {
      minC = Math.min(minC, box.c);
      maxC = Math.max(maxC, box.c + box.sc);
    }
    subs.set(flat.id, { id: flat.id, boxes, minC, maxC, leaf: false });
  }

  // The central topic: its children go to one side or two.
  const rootFlat = top.flat;
  const rootKids = visibleKids(rootFlat);
  const rootBox = headBox(rootFlat.id);
  const a0 = rootBox.sa + H_GAP;
  const sides: { kids: FlatTopic[]; side: 'left' | 'right' }[] = [];
  if (kind === 'both') {
    const right: FlatTopic[] = [];
    const left: FlatTopic[] = [];
    let rightSum = 0;
    let leftSum = 0;
    for (const kid of rootKids) {
      const sub = subs.get(kid.id) as Sub;
      const extent = sub.maxC - sub.minC + SUBTREE_GAP;
      if (rightSum <= leftSum) {
        right.push(kid);
        rightSum += extent;
      } else {
        left.push(kid);
        leftSum += extent;
      }
    }
    sides.push({ kids: right, side: 'right' }, { kids: left, side: 'left' });
  } else sides.push({ kids: rootKids, side: 'right' });

  // Coordinates in (a, c) per topic, c measured from the central topic's centre line; then to (x, y).
  const placed = new Map<string, Placed>();
  const branchOf = new Map<string, number>();
  rootKids.forEach((kid, n) => branchOf.set(kid.id, n));
  const addPlaced = (flat: FlatTopic, a: number, c: number, side: 'center' | 'left' | 'right'): void => {
    const dims = size.get(flat.id) ?? { w: TOPIC_MIN_W, h: TOPIC_MIN_H };
    // a is the box's start along the depth axis, c its start across; mirrored (left) boxes grow towards negative x.
    const along = down ? dims.h : dims.w;
    const x = down ? c : side === 'left' ? -(a - rootBox.sa) - along : a;
    const y = down ? a : c;
    placed.set(flat.id, { flat, hidden: hiddenOf.get(flat.id) ?? 0, w: dims.w, h: dims.h, x, y, side, branch: -1 });
  };
  addPlaced(rootFlat, 0, rootBox.c, 'center');
  for (const { kids, side } of sides) {
    if (kids.length === 0) continue;
    const group = kids.map((kid) => subs.get(kid.id) as Sub);
    const { offsets, mid } = pack(group);
    kids.forEach((kid, k) => {
      const branch = rootKids.indexOf(kid);
      for (const box of group[k]?.boxes ?? []) {
        const flat = tree.byId.get(box.id);
        if (flat === undefined) continue;
        addPlaced(flat, box.a + a0, box.c + (offsets[k] ?? 0) - mid, side);
        const entry = placed.get(box.id);
        if (entry !== undefined) entry.branch = branch;
      }
    });
  }

  // Free mode: stored positions win; a topic without one keeps its offset from the nearest positioned ancestor.
  if (options.free === true) {
    const auto = new Map(shown.map((entry) => [entry.flat.id, placed.get(entry.flat.id)] as const));
    const pos = new Map<string, { x: number; y: number }>();
    const rootAuto = auto.get(rootFlat.id);
    pos.set(rootFlat.id, { x: rootAuto?.x ?? 0, y: rootAuto?.y ?? 0 });
    for (const { flat } of shown.slice(1)) {
      const mine = auto.get(flat.id);
      const parent = flat.parent === null ? undefined : pos.get(flat.parent);
      const parentAuto = flat.parent === null ? undefined : auto.get(flat.parent);
      if (mine === undefined || parent === undefined || parentAuto === undefined) continue;
      const sx = flat.topic.x;
      const sy = flat.topic.y;
      const stored = typeof sx === 'number' && typeof sy === 'number' && Number.isFinite(sx) && Number.isFinite(sy);
      // A stored position is from the central topic's corner, which sits at the auto layout's root corner.
      pos.set(flat.id, stored ? { x: (rootAuto?.x ?? 0) + sx, y: (rootAuto?.y ?? 0) + sy } : { x: parent.x + (mine.x - parentAuto.x), y: parent.y + (mine.y - parentAuto.y) });
    }
    for (const [id, at] of pos) {
      const entry = placed.get(id);
      if (entry !== undefined) {
        entry.x = at.x;
        entry.y = at.y;
      }
    }
  }

  // Translate so the central topic's top left corner is (0, 0).
  const origin = placed.get(rootFlat.id) as Placed;
  const dx = -origin.x;
  const dy = -origin.y;
  const colorOf = new Map<string, string | undefined>();
  const boxes: TopicBox[] = [];
  for (const { flat } of shown) {
    const entry = placed.get(flat.id);
    if (entry === undefined) continue;
    const own = flat.topic.color;
    const parentColor = flat.parent === null ? undefined : colorOf.get(flat.parent);
    const color = typeof own === 'string' && own !== '' ? own : parentColor;
    colorOf.set(flat.id, color);
    const x = round(entry.x + dx);
    const y = round(entry.y + dy);
    const hidden = entry.hidden;
    const badge: Rect | null =
      hidden === 0
        ? null
        : down
          ? { x: round(x + entry.w / 2 - BADGE_W / 2), y: round(y + entry.h + BADGE_GAP), w: BADGE_W, h: BADGE_H }
          : entry.side === 'left'
            ? { x: round(x - BADGE_GAP - BADGE_W), y: round(y + entry.h / 2 - BADGE_H / 2), w: BADGE_W, h: BADGE_H }
            : { x: round(x + entry.w + BADGE_GAP), y: round(y + entry.h / 2 - BADGE_H / 2), w: BADGE_W, h: BADGE_H };
    boxes.push({
      id: flat.id,
      parent: flat.parent,
      depth: flat.depth,
      x,
      y,
      w: entry.w,
      h: entry.h,
      side: entry.side,
      branch: entry.branch,
      color,
      collapsed: flat.topic.collapsed === true && flat.childIds.length > 0,
      hidden,
      badge,
    });
  }

  const byId = new Map(boxes.map((box) => [box.id, box]));
  const edges: BranchLine[] = [];
  for (const box of boxes) {
    const parent = box.parent === null ? undefined : byId.get(box.parent);
    if (parent === undefined) continue;
    if (down) {
      const below = box.y + box.h / 2 >= parent.y + parent.h / 2;
      edges.push({ from: parent.id, to: box.id, ax: round(parent.x + parent.w / 2), ay: round(below ? parent.y + parent.h : parent.y), bx: round(box.x + box.w / 2), by: round(below ? box.y : box.y + box.h), branch: box.branch, axis: 'v' });
    } else {
      const toRight = box.x + box.w / 2 >= parent.x + parent.w / 2;
      edges.push({ from: parent.id, to: box.id, ax: round(toRight ? parent.x + parent.w : parent.x), ay: round(parent.y + parent.h / 2), bx: round(toRight ? box.x : box.x + box.w), by: round(box.y + box.h / 2), branch: box.branch, axis: 'h' });
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let hiddenTotal = 0;
  for (const box of boxes) {
    hiddenTotal += box.hidden;
    for (const r of box.badge === null ? [box] : [box, box.badge]) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w);
      maxY = Math.max(maxY, r.y + r.h);
    }
  }
  return { layout: kind, boxes, edges, bounds: { x: minX, y: minY, w: round(maxX - minX), h: round(maxY - minY) }, hidden: hiddenTotal, problems: tree.problems };
};
