// A Mermaid flowchart as shapes, sections and elbow links (documentation/specs/phase-4-whiteboard-technical.md AD-24,
// W9). Pure and deterministic.
//
// - Each shape is sized to hold its words with the board's own fonts, so nothing is cut.
// - Each subgraph is laid out on its own with `layoutLayered` and then stands as one box in the level above, so no two
//   boxes overlap and a section holds exactly its own shapes. A link between two levels counts at the level they share.
// - Forward links leave and arrive along the flow (a diamond sends a branch out of the side its target is on); links
//   that go back (a retry loop) run around one side.
// - Link labels are wrapped, then each is moved along its own route (the board's router) to a spot that covers no shape
//   and no other label. When a spot can't be found the gaps grow and it is laid out again.
// - A link the router would draw through a shape, or along a link it shares no end with, is given other sides, a lane
//   further out (route.ts `lane`) or another place along its sides. So is one whose label has no clear place.

import { BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX, BOARD_LANE_MAX } from '../../limits.ts';
import type { JsonObject } from '../../types.ts';
import { layoutText } from '../fonts/layout.ts';
import { layoutLayered } from '../layered.ts';
import { SECTION_PADDING, SECTION_TITLE_BAND } from '../placement.ts';
import { createRouter } from '../route.ts';
import { lightLook } from '../scene/look.ts';
import { pointAlong, type Box, type Point } from '../scene/shapes.ts';
import type { BoardItem, BoardOp, BoardPage } from '../schema.ts';
import { createGridIndex } from '../spatial.ts';
import type { FlowChart, FlowDirection, FlowEdge, FlowNode, FlowShape } from './mermaid.ts';

export type FlowPlace = { page: string; origin: Point; mint: (base: string) => string };
export type FlowOpsResult = { ok: true; ops: BoardOp[]; ids: string[] } | { ok: false; message: string };

const SHAPE_OF: Readonly<Record<FlowShape, string>> = Object.freeze({ rect: 'rect', rounded: 'rounded', pill: 'pill', cylinder: 'cylinder', circle: 'ellipse', diamond: 'diamond', chevron: 'chevron' });

const NODE_WRAP = 200;
const DIAMOND_WRAP = 150;
const SECTION_MIN_W = 240;
/** Characters on one line of a link label before it wraps. */
const LABEL_LINE = 22;
/** Above this many links none is re-routed and labels stay in the middle of their lines: the search would take too long. */
export const IMPORT_ROUTE_CHECK_MAX = 250;
/** Routes tried over one whole import, so a tangle that can't be cleared doesn't take seconds. 84 links need about 700. */
const REROUTES_MAX = 900;
/** Gap sizes tried in turn until every label has room. */
const SPREAD = [1, 1.5, 2.25];
/** Places along a link to try for its label, the middle first. */
const LABEL_SPOTS = [0.5, 0.6, 0.4, 0.7, 0.3, 0.8, 0.2, 0.55, 0.45, 0.65, 0.35, 0.75, 0.25, 0.85, 0.15, 0.9, 0.1, 0.95, 0.05];
/** For one of several branches out of a shape: nearer its own target first, past where the branches still run together. */
const BRANCH_SPOTS = [0.75, 0.7, 0.8, 0.65, 0.85, 0.6, 0.5, 0.9, 0.55, 0.4, 0.3, 0.45, 0.35, 0.2, 0.25, 0.15, 0.95, 0.1, 0.05];

const up4 = (n: number): number => Math.ceil(n / 4) * 4;

/** A shape big enough for its words: the inverse of each outline's text box (scene/shapes.ts `shapeTextBox`). */
const nodeSize = (node: FlowNode): { w: number; h: number } => {
  const style = { font: 'sans' as const, size: lightLook.textSize(undefined, 'shape'), align: 'center' as const };
  const text = layoutText(node.label, style, node.shape === 'diamond' ? DIAMOND_WRAP : NODE_WRAP);
  const pad = lightLook.padding.shape * 2 + 8;
  const tw = text.width + pad;
  const th = text.height + pad;
  let w: number;
  let h: number;
  switch (node.shape) {
    case 'diamond':
      w = Math.max(180, tw * 2);
      h = Math.max(110, th * 2);
      break;
    case 'circle':
      w = h = Math.max(120, Math.max(tw, th) * 1.42);
      break;
    case 'pill':
      h = Math.max(56, th / 0.9);
      w = Math.max(160, tw + h * 0.6);
      break;
    case 'cylinder':
      h = Math.max(88, th / 0.64);
      w = Math.max(160, tw);
      break;
    case 'chevron':
      w = Math.max(180, tw / 0.6);
      h = Math.max(64, th / 0.8);
      break;
    default:
      w = Math.max(160, tw);
      h = Math.max(64, th);
  }
  return { w: up4(w), h: up4(h) };
};

/** A link label on short lines, broken at spaces; its own line breaks are kept. */
export const wrapLinkLabel = (label: string, width = LABEL_LINE): string => {
  const lines: string[] = [];
  for (const own of label.split('\n')) {
    let line = '';
    for (const word of own.split(' ')) {
      if (line !== '' && line.length + 1 + word.length > width) {
        lines.push(line);
        line = word;
      } else line = line === '' ? word : `${line} ${word}`;
    }
    if (line !== '') lines.push(line);
  }
  return lines.join('\n');
};

/** The label's box around its middle point, as the scene draws it (scene/build.ts `buildConnector`). */
const labelExtent = (label: string): { w: number; h: number } => {
  const laid = layoutText(label, { font: 'sans', size: lightLook.textSize(undefined, 'connector'), align: 'center' }, null);
  const pad = lightLook.padding.label;
  return { w: laid.width + pad * 2, h: laid.height + pad };
};

const overlap = (a: Box, b: Box): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};

/** Whether the segment p-q passes through `box` (both ends of a box edge counted as outside). */
const crosses = (p: Point, q: Point, box: Box): boolean => {
  if (Math.max(p.x, q.x) <= box.x || Math.min(p.x, q.x) >= box.x + box.w) return false;
  return !(Math.max(p.y, q.y) <= box.y || Math.min(p.y, q.y) >= box.y + box.h);
};

type Unit = { key: string; seq: number; parent: string | null; node: FlowNode | null };
type Side = 'top' | 'right' | 'bottom' | 'left';
type Link = {
  edge: FlowEdge;
  id: string;
  label: string;
  extent: { w: number; h: number } | null;
  from: string;
  to: string;
  /** How many links before this one join the same two ends the same way. */
  twin: number;
  /** Its start has more than one link out. */
  branch: boolean;
};

type Laid = {
  /** Every node's and subgraph's box, in board units. */
  boxes: Map<string, Box>;
  /** The rank of each unit among its siblings. */
  ranks: Map<string, number>;
};

class Chart {
  readonly units = new Map<string, Unit>();
  private readonly children = new Map<string | null, Unit[]>();
  private readonly loops = new Map<string, { w: number; h: number }>();
  private readonly sizes = new Map<string, { w: number; h: number }>();
  private readonly chart: FlowChart;
  private readonly links: readonly Link[];

  constructor(chart: FlowChart, links: readonly Link[]) {
    this.chart = chart;
    this.links = links;
    for (const node of chart.nodes) this.add({ key: node.key, seq: node.seq, parent: node.group, node });
    for (const group of chart.groups) this.add({ key: group.key, seq: group.seq, parent: group.parent, node: null });
    for (const node of chart.nodes) this.sizes.set(node.key, nodeSize(node));
    // A link from a shape to itself loops out past the shape: the layout keeps that room free around it.
    for (const link of links) {
      if (link.from !== link.to || this.units.get(link.from)?.node === null) continue;
      const seen = this.loops.get(link.from);
      const extent = link.extent ?? { w: 0, h: 0 };
      this.loops.set(link.from, { w: Math.max(seen?.w ?? 0, extent.w), h: Math.max(seen?.h ?? 0, extent.h) });
    }
  }

  private add(unit: Unit): void {
    this.units.set(unit.key, unit);
    const list = this.children.get(unit.parent);
    if (list === undefined) this.children.set(unit.parent, [unit]);
    else list.push(unit);
  }

  /** The unit directly inside `container` that is `key` or holds it; null when `key` is elsewhere. */
  private childOf(container: string | null, key: string): string | null {
    for (let at: string | null = key; at !== null; at = this.units.get(at)?.parent ?? null) {
      if ((this.units.get(at)?.parent ?? null) === container) return at;
    }
    return null;
  }

  /** The two units, side by side at the first level that holds both ends; null when one end holds the other. */
  siblings(from: string, to: string): [string, string] | null {
    for (let at: string | null = this.units.get(from)?.parent ?? null; ; at = this.units.get(at)?.parent ?? null) {
      const a = this.childOf(at, from);
      const b = this.childOf(at, to);
      if (a !== null && b !== null) return a === b ? null : [a, b];
      if (at === null) return null;
    }
  }

  layout(direction: FlowDirection, origin: Point, gaps: { rank: number; node: number }): Laid {
    const axis = direction === 'TD' || direction === 'BT' ? 'down' : 'right';
    const offsets = new Map<string, Point>();
    const extents = new Map<string, { w: number; h: number }>();
    const ranks = new Map<string, number>();

    // Deepest subgraphs first, so each one's size is known when the level above places it.
    const depth = (key: string | null): number => (key === null ? 0 : 1 + depth(this.units.get(key)?.parent ?? null));
    const containers: (string | null)[] = [...this.chart.groups.map((group) => group.key).sort((a, b) => depth(b) - depth(a)), null];
    for (const container of containers) {
      const kids = this.children.get(container) ?? [];
      const edges = this.links.flatMap((link) => {
        const from = this.childOf(container, link.from);
        const to = this.childOf(container, link.to);
        return from !== null && to !== null && from !== to ? [{ from, to }] : [];
      });
      // Starts first, so a loop is broken at its way back and not at its way in.
      const entered = new Set(edges.map((edge) => edge.to));
      const order = [...kids].sort((a, b) => Number(entered.has(a.key)) - Number(entered.has(b.key)) || a.seq - b.seq);
      const boxes = order.map((unit) => {
        const size = extents.get(unit.key) ?? this.sizes.get(unit.key) ?? { w: SECTION_MIN_W, h: SECTION_TITLE_BAND + SECTION_PADDING * 2 };
        const loop = this.loops.get(unit.key);
        return { id: unit.key, w: size.w + (loop === undefined ? 0 : loop.w + 48), h: size.h + (loop === undefined ? 0 : (loop.h + 24) * 2) };
      });
      const laid = layoutLayered(boxes, edges, axis, gaps);
      for (const box of boxes) {
        const at = laid.positions.get(box.id) ?? { x: 0, y: 0 };
        const x = direction === 'RL' ? laid.width - at.x - box.w : at.x;
        const y = direction === 'BT' ? laid.height - at.y - box.h : at.y;
        const size = extents.get(box.id) ?? this.sizes.get(box.id);
        // A looping shape sits in the middle of the room kept for it.
        offsets.set(box.id, { x: x + (size === undefined ? 0 : (box.w - size.w) / 2), y: y + (size === undefined ? 0 : (box.h - size.h) / 2) });
        ranks.set(box.id, laid.ranks.get(box.id) ?? 0);
      }
      if (container === null) continue;
      const group = this.chart.groups.find((each) => each.key === container);
      const title = layoutText(group?.title ?? '', { font: 'sans', size: lightLook.textSize(undefined, 'section'), bold: true }, null).width;
      const w = up4(Math.max(SECTION_MIN_W, laid.width + SECTION_PADDING * 2, title + SECTION_PADDING * 2));
      const h = up4(SECTION_TITLE_BAND + Math.max(SECTION_PADDING, laid.height) + SECTION_PADDING);
      extents.set(container, { w, h });
      for (const unit of kids) {
        const at = offsets.get(unit.key) ?? { x: 0, y: 0 };
        offsets.set(unit.key, { x: at.x + (w - laid.width) / 2, y: at.y + SECTION_TITLE_BAND });
      }
    }

    // Down from the page: each unit's place is its level's place plus its own.
    const boxes = new Map<string, Box>();
    const walk: { container: string | null; x: number; y: number }[] = [{ container: null, x: origin.x, y: origin.y }];
    for (let head = 0; head < walk.length; head += 1) {
      const level = walk[head] as { container: string | null; x: number; y: number };
      for (const unit of this.children.get(level.container) ?? []) {
        const at = offsets.get(unit.key) ?? { x: 0, y: 0 };
        const size = extents.get(unit.key) ?? this.sizes.get(unit.key) ?? { w: SECTION_MIN_W, h: SECTION_TITLE_BAND + SECTION_PADDING * 2 };
        const box = { x: Math.round(level.x + at.x), y: Math.round(level.y + at.y), w: size.w, h: size.h };
        boxes.set(unit.key, box);
        if (unit.node === null) walk.push({ container: unit.key, x: box.x, y: box.y });
      }
    }
    return { boxes, ranks };
  }

  /** Which sides a link leaves and arrives by; undefined lets the router choose (a subgraph and something inside it). */
  sides(direction: FlowDirection, link: Link, laid: Laid): { from: Side; to: Side } | undefined {
    const down = direction === 'TD' || direction === 'BT';
    if (link.from === link.to) return down ? { from: 'right', to: 'top' } : { from: 'top', to: 'right' };
    // A second link between the same two shapes goes round a side, or the two would be drawn as one line.
    if (link.twin > 0) {
      const side: Side = down ? (link.twin % 2 === 1 ? 'left' : 'right') : link.twin % 2 === 1 ? 'top' : 'bottom';
      return { from: side, to: side };
    }
    const pair = this.siblings(link.from, link.to);
    const a = laid.boxes.get(link.from);
    const b = laid.boxes.get(link.to);
    if (pair === null || a === undefined || b === undefined) return undefined;
    const before = down ? b.x + b.w / 2 < a.x + a.w / 2 : b.y + b.h / 2 < a.y + a.h / 2;
    if ((laid.ranks.get(pair[0]) ?? 0) > (laid.ranks.get(pair[1]) ?? 0)) {
      const side: Side = down ? (before ? 'left' : 'right') : before ? 'top' : 'bottom';
      return { from: side, to: side };
    }
    const flow: Record<FlowDirection, { from: Side; to: Side }> = { TD: { from: 'bottom', to: 'top' }, BT: { from: 'top', to: 'bottom' }, LR: { from: 'right', to: 'left' }, RL: { from: 'left', to: 'right' } };
    const chosen = flow[direction];
    if (this.units.get(link.from)?.node?.shape !== 'diamond') return chosen;
    // A decision sends each branch out of the side its target is on.
    const centre = down ? b.x + b.w / 2 : b.y + b.h / 2;
    if (centre < (down ? a.x : a.y)) return { from: down ? 'left' : 'top', to: chosen.to };
    if (centre > (down ? a.x + a.w : a.y + a.h)) return { from: down ? 'right' : 'bottom', to: chosen.to };
    return chosen;
  }
}

/** The connector item of a link between two item ids. */
const connectorItem = (link: Link, ids: ReadonlyMap<string, string>, sides: Sides, labelAt: number | undefined): JsonObject => ({
  id: link.id,
  type: 'connector',
  from: { item: ids.get(link.from) ?? '', ...(sides === undefined ? {} : { side: sides.from, ...(sides.fromAt === undefined || sides.fromAt === 0.5 ? {} : { at: sides.fromAt }) }) },
  to: { item: ids.get(link.to) ?? '', ...(sides === undefined ? {} : { side: sides.to, ...(sides.toAt === undefined || sides.toAt === 0.5 ? {} : { at: sides.toAt }) }) },
  route: 'elbow',
  ...(sides?.lane === undefined ? {} : { lane: sides.lane }),
  ...(link.edge.arrow ? {} : { heads: { end: 'none' } }),
  ...(link.edge.style === 'dashed' ? { line: { style: 'dashed' } } : link.edge.style === 'thick' ? { line: { weight: 4 } } : {}),
  ...(link.label === '' ? {} : { label: link.label }),
  ...(labelAt === undefined || labelAt === 0.5 ? {} : { labelAt }),
});

/** The sides a link leaves and arrives by, how far along each (0.5, the middle, when it isn't said), and its lane. */
type Sides = { from: Side; to: Side; fromAt?: number; toAt?: number; lane?: number } | undefined;

/** Side pairs tried for a link that needs another way: round one side first, then corners, then the rest. */
const OTHER_SIDES: readonly Sides[] = [
  ...(['right', 'left', 'bottom', 'top'] as const).map((side) => ({ from: side, to: side })),
  undefined,
  ...(['right', 'left', 'bottom', 'top'] as const).flatMap((from) => (['top', 'left', 'bottom', 'right'] as const).filter((to) => to !== from).map((to) => ({ from, to }))),
];
/** Then, for the best side pairs, places off the middle of each side, which move the line into a lane of its own. */
const OTHER_PLACES: readonly (readonly [number, number])[] = [[0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.3], [0.7, 0.7], [0.3, 0.7], [0.7, 0.3]];
const PLACED_PAIRS = 6;

type Route = (sides: Sides, link: Link) => Point[];

/** Lines closer than this read as one line, and lines closer than `APART` are hard to tell apart from further out. */
const LANE = 8;
const APART = 20;
/** Two links that run together this far or less make a joint (counted once), not a shared line (counted by length). */
const SHARED_OK = 24;
const NEAR_OK = 100;
/** Rounds over the links: each is routed again against where the others ended up. The first only changes sides. */
const ROUNDS = 5;

/** What makes a route worse, by unit of length or by count. `unclear`: no place for its label, or a joint with a line it has nothing to do with. `askew`: it slides along the side it should meet. */
const costs = { through: 1e6, shared: 20, near: 10, unclear: 1_000, askew: 10_000, cross: 40, length: 0.2, bend: 20 };

/** How far two routes run along each other within a lane, and how often they cross. */
const meeting = (a: readonly Point[], b: readonly Point[]): { along: number; near: number; crossings: number } => {
  let along = 0;
  let near = 0;
  let crossings = 0;
  for (let n = 1; n < a.length; n += 1) {
    const p = a[n - 1] as Point;
    const q = a[n] as Point;
    const flat = Math.abs(p.y - q.y) < 0.5;
    for (let m = 1; m < b.length; m += 1) {
      const r = b[m - 1] as Point;
      const s = b[m] as Point;
      if (flat === Math.abs(r.y - s.y) < 0.5) {
        const [apart, from, to, from2, to2] = flat ? [p.y - r.y, p.x, q.x, r.x, s.x] : [p.x - r.x, p.y, q.y, r.y, s.y];
        if (Math.abs(apart) >= APART) continue;
        const run = Math.max(0, Math.min(Math.max(from, to), Math.max(from2, to2)) - Math.max(Math.min(from, to), Math.min(from2, to2)));
        if (Math.abs(apart) < LANE) along += run;
        else near += run;
      } else {
        const [h1, h2, v1, v2] = flat ? [p, q, r, s] : [r, s, p, q];
        if (Math.min(h1.x, h2.x) < v1.x && Math.max(h1.x, h2.x) > v1.x && Math.min(v1.y, v2.y) < h1.y && Math.max(v1.y, v2.y) > h1.y) crossings += 1;
      }
    }
  }
  return { along, near, crossings };
};

const boundsOf = (points: readonly Point[]): Box => {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
const overlapsNear = (a: Box, b: Box): boolean => a.x < b.x + b.w + APART && b.x < a.x + a.w + APART && a.y < b.y + b.h + APART && b.y < a.y + a.h + APART;

const samePlace = (a: Point | undefined, b: Point | undefined): boolean => a !== undefined && b !== undefined && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < LANE;
/** The box a label takes when its middle is `spot` of the way along a route. */
const labelBox = (points: readonly Point[], spot: number, extent: { w: number; h: number }): Box => {
  const { point } = pointAlong(points, spot);
  return { x: point.x - extent.w / 2, y: point.y - extent.h / 2, w: extent.w, h: extent.h };
};

/** Whether the step from `at` to `next` leaves by `side`. */
const leavesBy = (side: Side, at: Point, next: Point): boolean =>
  side === 'top' ? next.y < at.y && next.x === at.x : side === 'bottom' ? next.y > at.y && next.x === at.x : side === 'left' ? next.x < at.x && next.y === at.y : next.x > at.x && next.y === at.y;
/** The router's last resort can reach a side along its edge instead of head on. */
const isAskew = (sides: Sides, points: readonly Point[]): boolean => {
  const [start, second] = points;
  const [before, end] = points.slice(-2);
  if (sides === undefined || start === undefined || second === undefined || before === undefined || end === undefined) return false;
  return !leavesBy(sides.from, start, second) || !leavesBy(sides.to, end, before);
};

const lengthOf = (points: readonly Point[]): number => points.reduce((sum, p, n) => (n === 0 ? 0 : sum + Math.abs(p.x - (points[n - 1] as Point).x) + Math.abs(p.y - (points[n - 1] as Point).y)), 0);

/**
 * Each link's sides and route. A link that runs through a shape that isn't one of its ends, or along another link it
 * shares no end with, or that leaves its label no clear place, tries other sides, lanes and places along its sides; a
 * few rounds settle the links against each other.
 */
const clearLines = (route: Route, links: readonly Link[], first: readonly Sides[], shapes: ReadonlyMap<string, Box>, budget: { left: number }): { sides: Sides[]; routes: Map<string, Point[]>; unclear: number } => {
  const index = createGridIndex();
  for (const [key, box] of shapes) index.set(key, { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 });
  const through = (points: readonly Point[], link: Link): number => {
    const found = new Set<string>();
    for (let n = 1; n < points.length; n += 1) {
      const p = points[n - 1] as Point;
      const q = points[n] as Point;
      for (const key of index.query({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) })) {
        if (key !== link.from && key !== link.to && crosses(p, q, index.box(key) as Box)) found.add(key);
      }
    }
    return found.size;
  };
  type Way = { sides: Sides; points: Point[]; box: Box; through: number; askew: boolean; own: number };
  const wayOf = (sides: Sides, points: Point[], link: Link): Way => ({ sides, points, box: boundsOf(points), through: through(points, link), askew: isAskew(sides, points), own: lengthOf(points) * costs.length + points.length * costs.bend });
  const memo = new Map<string, Way>();
  const way = (n: number, sides: Sides): Way | null => {
    const key = `${n} ${sides === undefined ? '' : `${sides.from} ${sides.to} ${sides.fromAt ?? 0.5} ${sides.toAt ?? 0.5} ${sides.lane ?? 0}`}`;
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    if (budget.left <= 0) return null;
    budget.left -= 1;
    const link = links[n] as Link;
    const points = route(sides, link);
    const made = wayOf(sides, points, link);
    memo.set(key, made);
    return made;
  };
  const chosen: Way[] = links.map((link, n) => wayOf(first[n], route(first[n], link), link));
  budget.left -= links.length;
  /** Whether the link's label fits somewhere along it over no shape and no other line. */
  const hasLabelRoom = (one: Way, link: Link, beside: readonly Way[]): boolean =>
    (link.branch ? BRANCH_SPOTS : LABEL_SPOTS).some((spot) => {
      const box = labelBox(one.points, spot, link.extent ?? { w: 0, h: 0 });
      return index.query(box).length === 0 && !beside.some((other) => other.points.some((q, m) => m > 0 && crosses(other.points[m - 1] as Point, q, box)));
    });
  /** What a way costs beside the ones the other links have now; `bad` is what makes it a fault. */
  const judge = (n: number, one: Way): { bad: number; soft: number; unclear: boolean; cost: number } => {
    const link = links[n] as Link;
    const beside: Way[] = [];
    let unclear = 0;
    let shared = 0;
    let near = 0;
    let crossings = 0;
    chosen.forEach((other, m) => {
      if (m === n || !overlapsNear(one.box, other.box)) return;
      const rival = links[m] as Link;
      beside.push(other);
      // A line that leaves where another arrives reads as one line with an arrow head in its middle.
      if ((rival.to === link.from && samePlace(other.points[other.points.length - 1], one.points[0])) || (rival.from === link.to && samePlace(other.points[0], one.points[one.points.length - 1]))) unclear += 1;
      const met = meeting(one.points, other.points);
      crossings += met.crossings;
      if (rival.from === link.from || rival.to === link.to) return;
      if (met.along > SHARED_OK) shared += met.along;
      else if (met.along > 0) unclear += 1;
      if (met.near > NEAR_OK) near += met.near;
    });
    const bad = one.through * costs.through + shared * costs.shared;
    if (link.extent !== null && !hasLabelRoom(one, link, beside)) unclear += 1;
    const soft = near * costs.near + unclear * costs.unclear + (one.askew ? costs.askew : 0);
    return { bad, soft, unclear: bad > 0 || unclear > 0 || one.askew, cost: bad + soft + crossings * costs.cross + one.own };
  };
  for (let round = 0; round < ROUNDS; round += 1) {
    let changed = false;
    links.forEach((_, n) => {
      let best = chosen[n] as Way;
      let score = judge(n, best);
      if (score.bad === 0 && score.soft === 0) return;
      const start = best;
      const tried: { sides: Sides; cost: number }[] = [];
      const attempt = (sides: Sides): void => {
        const one = way(n, sides);
        if (one === null) return;
        const next = judge(n, one);
        tried.push({ sides, cost: next.cost });
        if (next.cost < score.cost) [best, score] = [one, next];
      };
      for (const sides of OTHER_SIDES) attempt(sides);
      const clear = (): boolean => score.bad === 0 && score.soft === 0;
      if (round > 0 && !clear()) {
        const pairs = tried.flatMap((one) => (one.sides === undefined ? [] : [{ sides: one.sides, cost: one.cost }])).sort((a, b) => a.cost - b.cost).slice(0, PLACED_PAIRS);
        for (const { sides } of pairs) for (let lane = 1; lane <= BOARD_LANE_MAX && !clear(); lane += 1) attempt({ ...sides, lane });
        for (const { sides } of pairs) for (const [fromAt, toAt] of OTHER_PLACES) if (!clear()) attempt({ ...sides, fromAt, toAt });
      }
      if (best !== start) {
        chosen[n] = best;
        changed = true;
      }
    });
    if (!changed && round > 0) break;
  }
  const routes = new Map(links.map((link, n) => [link.id, (chosen[n] as Way).points]));
  return { sides: chosen.map((one) => one.sides), routes, unclear: links.filter((_, n) => judge(n, chosen[n] as Way).unclear).length };
};

/** Where each label goes along its route, and how many labels still cover a shape or another label. */
const placeLabels = (routes: ReadonlyMap<string, Point[]>, links: readonly Link[], shapes: readonly Box[], titles: readonly Box[]): { at: Map<string, number>; covered: number } => {
  const solid = createGridIndex();
  shapes.forEach((box, n) => solid.set(`s${n}`, box));
  const soft = createGridIndex();
  titles.forEach((box, n) => soft.set(`t${n}`, box));
  const covering = (index: ReturnType<typeof createGridIndex>, box: Box): number => index.query(box).reduce((sum, id) => sum + overlap(box, index.box(id) ?? box), 0);

  const at = new Map<string, number>();
  let covered = 0;
  let labels = 0;
  for (const link of links) {
    const points = routes.get(link.id);
    if (link.extent === null || points === undefined) continue;
    const { w, h } = link.extent;
    let best: { spot: number; hard: number; soft: number; box: Box } | null = null;
    for (const spot of link.branch ? BRANCH_SPOTS : LABEL_SPOTS) {
      const box = labelBox(points, spot, link.extent);
      // A hair of air round it.
      const probe = { x: box.x - 2, y: box.y - 2, w: w + 4, h: h + 4 };
      const hard = covering(solid, probe);
      let other = covering(soft, probe);
      // Another link's line under a label makes it unclear whose label it is.
      for (const [id, line] of routes) {
        if (id === link.id) continue;
        for (let n = 1; n < line.length; n += 1) if (crosses(line[n - 1] as Point, line[n] as Point, box)) other += w;
      }
      if (best === null || hard < best.hard || (hard === best.hard && other < best.soft)) best = { spot, hard, soft: other, box };
      if (hard === 0 && other === 0) break;
    }
    if (best === null) continue;
    at.set(link.id, best.spot);
    if (best.hard > 0) covered += 1;
    solid.set(`l${(labels += 1)}`, best.box);
  }
  return { at, covered };
};

const fits = (box: Box): boolean =>
  box.w <= BOARD_ITEM_SIDE_MAX && box.h <= BOARD_ITEM_SIDE_MAX && Math.abs(box.x) <= BOARD_COORD_MAX && Math.abs(box.y) <= BOARD_COORD_MAX && Math.abs(box.x + box.w) <= BOARD_COORD_MAX && Math.abs(box.y + box.h) <= BOARD_COORD_MAX;

/** The `add` ops of a flowchart: subgraphs (outermost first), shapes, then links. */
export const flowOps = (chart: FlowChart, place: FlowPlace): FlowOpsResult => {
  const ids = new Map<string, string>();
  for (const group of chart.groups) ids.set(group.key, place.mint(group.key.replace(/[^A-Za-z0-9_-]/g, '') || 'section'));
  for (const node of chart.nodes) ids.set(node.key, place.mint(node.key.replace(/[^A-Za-z0-9_-]/g, '') || 'node'));
  const out = new Map<string, number>();
  for (const edge of chart.edges) out.set(edge.from, (out.get(edge.from) ?? 0) + 1);
  const twins = new Map<string, number>();
  const links: Link[] = chart.edges.map((edge, n) => {
    const label = wrapLinkLabel(edge.label);
    const pair = JSON.stringify([edge.from, edge.to]);
    const twin = twins.get(pair) ?? 0;
    twins.set(pair, twin + 1);
    return { edge, id: place.mint(`e${n + 1}`), label, extent: label === '' ? null : labelExtent(label), from: edge.from, to: edge.to, twin, branch: (out.get(edge.from) ?? 0) > 1 };
  });
  const model = new Chart(chart, links);

  const widest = links.reduce((max, link) => Math.max(max, link.extent?.w ?? 0), 0);
  const tallest = links.reduce((max, link) => Math.max(max, link.extent?.h ?? 0), 0);
  const down = chart.direction === 'TD' || chart.direction === 'BT';
  // Room between ranks for a label (its height going down, its width going across) and for two lines to pass.
  const base = down ? { rank: 96 + tallest, node: 72 } : { rank: Math.max(104, widest + 80), node: 56 + tallest };
  const check = links.length <= IMPORT_ROUTE_CHECK_MAX;
  const zero = { x: 0, y: 0 };

  let best: { items: JsonObject[]; faults: number } | null = null;
  const budget = { left: REROUTES_MAX };
  for (const spread of check ? SPREAD : [1]) {
    const laid = model.layout(chart.direction, place.origin, { rank: Math.round(base.rank * spread), node: Math.round(base.node * spread) });
    if (![...laid.boxes.values()].every(fits)) break;
    const sections: JsonObject[] = [];
    // Outermost first: a section is on the board before anything goes in it.
    const nesting = (key: string | null): number => (key === null ? 0 : 1 + nesting(model.units.get(key)?.parent ?? null));
    for (const group of [...chart.groups].sort((a, b) => nesting(a.key) - nesting(b.key))) {
      const box = laid.boxes.get(group.key) as Box;
      sections.push({ id: ids.get(group.key) as string, type: 'section', title: group.title, ...box, ...(group.parent === null ? {} : { in: ids.get(group.parent) as string }) });
    }
    const shapes: JsonObject[] = chart.nodes.map((node) => ({
      id: ids.get(node.key) as string,
      type: 'shape',
      shape: SHAPE_OF[node.shape],
      ...(laid.boxes.get(node.key) as Box),
      text: node.label,
      ...(node.group === null ? {} : { in: ids.get(node.group) as string }),
    }));
    let sides: Sides[] = links.map((link) => model.sides(chart.direction, link, laid));
    let labels = new Map<string, number>();
    let faults = 0;
    if (check) {
      const router = createRouter({ id: place.page, title: '', items: [...sections, ...shapes] as unknown as BoardItem[] });
      const route: Route = (pair, link) => router(connectorItem(link, ids, pair, undefined) as unknown as BoardItem, zero, zero).points;
      const boxes = new Map(chart.nodes.map((node) => [node.key, laid.boxes.get(node.key) as Box]));
      const cleared = clearLines(route, links, sides, boxes, budget);
      sides = cleared.sides;
      const titles = chart.groups.map((group) => ({ ...(laid.boxes.get(group.key) as Box), h: SECTION_TITLE_BAND }));
      const placed = placeLabels(cleared.routes, links, [...boxes.values()], titles);
      labels = placed.at;
      faults = cleared.unclear + placed.covered;
    }
    const connectors = links.map((link, n) => connectorItem(link, ids, sides[n], labels.get(link.id)));
    if (best === null || faults < best.faults) best = { items: [...sections, ...shapes, ...connectors], faults };
    if (faults === 0 || budget.left <= 0) break;
  }
  if (best === null) return { ok: false, message: "That diagram doesn't fit on this board page. Import onto a new page, or split it." };
  return { ok: true, ops: best.items.map((item) => ({ op: 'add', page: place.page, item })), ids: best.items.map((item) => item.id as string) };
};
