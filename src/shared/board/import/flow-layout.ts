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
// - A link the router would draw through a shape (a long one, past the router's search limit) is given other sides.

import { BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX } from '../../limits.ts';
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
/** Routes tried with other sides over one whole import, so a tangle that can't be cleared doesn't take seconds. */
const REROUTES_MAX = 600;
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
  from: { item: ids.get(link.from) ?? '', ...(sides === undefined ? {} : { side: sides.from }) },
  to: { item: ids.get(link.to) ?? '', ...(sides === undefined ? {} : { side: sides.to }) },
  route: 'elbow',
  ...(link.edge.arrow ? {} : { heads: { end: 'none' } }),
  ...(link.edge.style === 'dashed' ? { line: { style: 'dashed' } } : link.edge.style === 'thick' ? { line: { weight: 4 } } : {}),
  ...(link.label === '' ? {} : { label: link.label }),
  ...(labelAt === undefined || labelAt === 0.5 ? {} : { labelAt }),
});

type Sides = { from: Side; to: Side } | undefined;

/** Side pairs tried for a link that runs through a shape: round one side first, then corners, then the rest. */
const OTHER_SIDES: readonly Sides[] = [
  ...(['right', 'left', 'bottom', 'top'] as const).map((side) => ({ from: side, to: side })),
  undefined,
  ...(['right', 'left', 'bottom', 'top'] as const).flatMap((from) => (['top', 'left', 'bottom', 'right'] as const).filter((to) => to !== from).map((to) => ({ from, to }))),
];

type Route = (sides: Sides, link: Link) => Point[];

/** Each link's sides and route, with other sides for any link that runs through a shape that isn't one of its ends. */
const clearLines = (route: Route, links: readonly Link[], first: readonly Sides[], shapes: ReadonlyMap<string, Box>, budget: { left: number }): { sides: Sides[]; routes: Map<string, Point[]>; crossing: number } => {
  const index = createGridIndex();
  for (const [key, box] of shapes) index.set(key, { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 });
  const hits = (points: readonly Point[], link: Link): number => {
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
  const sides: Sides[] = [];
  const routes = new Map<string, Point[]>();
  let crossing = 0;
  links.forEach((link, n) => {
    let chosen = first[n];
    let points = route(chosen, link);
    let worst = hits(points, link);
    if (worst > 0) {
      for (const other of OTHER_SIDES) {
        if (budget.left <= 0) break;
        budget.left -= 1;
        const tried = route(other, link);
        const count = hits(tried, link);
        if (count < worst) [chosen, points, worst] = [other, tried, count];
        if (worst === 0) break;
      }
    }
    if (worst > 0) crossing += 1;
    sides.push(chosen);
    routes.set(link.id, points);
  });
  return { sides, routes, crossing };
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
      const { point } = pointAlong(points, spot);
      const box = { x: point.x - w / 2, y: point.y - h / 2, w, h };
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
      faults = cleared.crossing + placed.covered;
    }
    const connectors = links.map((link, n) => connectorItem(link, ids, sides[n], labels.get(link.id)));
    if (best === null || faults < best.faults) best = { items: [...sections, ...shapes, ...connectors], faults };
    if (faults === 0) break;
  }
  if (best === null) return { ok: false, message: "That diagram doesn't fit on this board page. Import onto a new page, or split it." };
  return { ok: true, ops: best.items.map((item) => ({ op: 'add', page: place.page, item })), ids: best.items.map((item) => item.id as string) };
};
