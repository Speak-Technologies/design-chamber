// The scene behind the board canvas (WB AD-2, AD-6, AD-13, AD-17): the shared builder (`shared/board/scene/build.ts`)
// with placement, connector routing and a text layout cache wired in, and its nodes turned into what the view needs
// (the frame it moves by, the box it files in the spatial index, the shape a click is tested against).
//
// Placement runs once per page (`place`), and the page it answers for is kept so the connector router (route.ts) sees
// every item at its placed box. The router is made on the first connector that needs it, so a page without
// connectors, or a rebuild that touches none, never pays for it. Text layouts are cached by what they depend on
// (text, style, width), so moving an item, or a theme switch, lays out nothing again.

import { LINE_HEIGHT, type TextLayout } from '../../../shared/board/fonts/layout.ts';
import { createRouter, routeConnector, routeItems } from '../../../shared/board/route.ts';
import { buildItem, type ItemContext, type SceneItem, type ScenePrim } from '../../../shared/board/scene/build.ts';
import { sampleCubic } from '../../../shared/board/scene/shapes.ts';
import { placeMissing } from '../../../shared/board/placement.ts';
import type { BoardItem, BoardPage } from '../../../shared/board/schema.ts';
import { unionBox, type Box, type Point } from '../../model/board/geometry.ts';
import { mapGeometry } from '../../model/board/mindmap/geometry.ts';
import type { HitShape } from '../../model/board/view-items.ts';
import { buildMapItem } from '../mindmap/map-scene.ts';
import type { ItemScene, SceneContext, ScenePort } from './scene-port.ts';

/** Layouts kept; past this the cache starts over at the next page (a board edited for hours would otherwise grow it). */
const TEXT_CACHE_MAX = 6_000;

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

const hasPosition = (item: BoardItem): boolean => num(item.x) !== undefined && num(item.y) !== undefined;
const positive = (value: unknown): boolean => {
  const n = num(value);
  return n !== undefined && n > 0;
};

/** Placement's box applied to an item: the position it had none of, and the sizes it left out (as `placementOps` writes them). */
export const placedItem = (item: BoardItem, box: Box | undefined): BoardItem => {
  if (box === undefined) return item;
  const next: BoardItem = { ...item };
  if (!hasPosition(item)) {
    next.x = box.x;
    next.y = box.y;
  }
  if (!positive(item.w)) next.w = box.w;
  if (!positive(item.h)) next.h = box.h;
  return next;
};

/** Whether placement has anything to do on the page: an item without a position, or a section that grows to its items. */
const needsPlacement = (page: BoardPage): boolean => {
  for (const item of page.items) {
    if (item.type === 'connector' || item.type === 'group') continue;
    if (!hasPosition(item)) return true;
    if (item.type === 'section' && (!positive(item.w) || !positive(item.h))) return true;
  }
  return false;
};

/** The points of a path's first move and its lines and curves, for hit tests and the selection outline. */
const polylineOf = (prim: ScenePrim | undefined): Point[] => {
  if (prim === undefined || prim.kind !== 'path') return [];
  const out: Point[] = [];
  let at: Point | null = null;
  for (const c of prim.commands) {
    if (c[0] === 'M' || c[0] === 'L') {
      at = { x: c[1], y: c[2] };
      out.push(at);
    } else if (c[0] === 'C' && at !== null) {
      const end = { x: c[5], y: c[6] };
      // The first sample is the start already listed.
      out.push(...sampleCubic(at, { x: c[1], y: c[2] }, { x: c[3], y: c[4] }, end).slice(1));
      at = end;
    } else if (c[0] === 'Q' && at !== null) {
      const end = { x: c[3], y: c[4] };
      out.push({ x: c[1], y: c[2] }, end);
      at = end;
    }
  }
  return out;
};

const firstPath = (node: SceneItem): Extract<ScenePrim, { kind: 'path' }> | undefined => node.prims.find((prim): prim is Extract<ScenePrim, { kind: 'path' }> => prim.kind === 'path');

const hitOf = (item: BoardItem, node: SceneItem, ctx: SceneContext): HitShape => {
  switch (node.type) {
    case 'connector':
    case 'stroke': {
      const path = firstPath(node);
      const points = polylineOf(path);
      if (points.length === 0) return { kind: 'box' };
      return { kind: 'line', points, width: path?.stroke?.width ?? 2 };
    }
    case 'section': {
      // The title strip: the section's padding above and below its one line of title.
      const pad = ctx.look.padding.section;
      const strip = pad * 2 + ctx.look.textSize(undefined, 'section') * LINE_HEIGHT;
      return { kind: 'section', title: { x: node.box.x, y: node.box.y, w: node.box.w, h: Math.min(node.box.h, strip) } };
    }
    case 'shape':
      return item.shape === 'ellipse' ? { kind: 'ellipse' } : item.shape === 'diamond' ? { kind: 'diamond' } : { kind: 'box' };
    case 'dot':
      return { kind: 'ellipse' };
    default:
      return { kind: 'box' };
  }
};

const toItemScene = (item: BoardItem, node: SceneItem, ctx: SceneContext): ItemScene => ({
  id: node.id,
  type: node.type,
  frame: { ...node.box, rotation: node.rotation },
  aabb: node.bounds,
  hit: hitOf(item, node, ctx),
  ends: node.ends,
  ...(node.tips !== undefined ? { tips: node.tips } : {}),
  ...(node.labelBox !== undefined ? { labelBox: node.labelBox } : {}),
  locked: node.locked,
  parent: node.parent !== null && ctx.has(node.parent) ? node.parent : null,
  prims: node.prims,
  faces: node.faces,
});

/**
 * A group draws nothing and has no box of its own: it stands for its members, so its frame is the box around them.
 * Null while it has none on the page.
 */
export const groupScene = (item: BoardItem, members: readonly ItemScene[], locked = item.lock === true): ItemScene | null => {
  const box = unionBox(members.map((member) => member.aabb));
  if (box === null) return null;
  return {
    id: item.id,
    type: 'group',
    frame: { ...box, rotation: 0 },
    aabb: box,
    hit: { kind: 'none' },
    ends: [],
    locked,
    parent: typeof item.in === 'string' ? item.in : null,
    prims: [],
    faces: [],
  };
};

export type BoardScene = ScenePort & {
  /** Layouts held now (tests and the stats line). */
  cacheSize: () => number;
};

export type BoardSceneOptions = {
  /** A timer widget's countdown on this computer (view state, never the file). */
  timer?: ItemContext['timer'];
  /** What a data part shows now (view state, never the file). */
  part?: ItemContext['part'];
};

export const createBoardScene = (options: BoardSceneOptions = {}): BoardScene => {
  const textCache = new Map<string, TextLayout>();
  /** The page `place` last answered for, with placement applied, and the router made for it. */
  let placed: BoardPage | null = null;
  let router: ReturnType<typeof createRouter> | null = null;
  let byId: Map<string, BoardItem> | null = null;
  let placedFor: { items: BoardPage['items']; placement: ReadonlyMap<string, Box> } | null = null;

  const route = (): ItemContext['route'] => {
    if (placed === null) return undefined;
    // A map's stored place is its central topic; lines go to, and around, the box it is drawn in (as the exports draw it).
    router ??= createRouter({ ...placed, items: placed.items.map((item) => (item.type === 'mindmap' ? { ...item, ...mapGeometry(item).bounds } : item)) });
    return router;
  };

  /** A drag's route (`SceneContext.drag`): only the line's own two items, where they are shown now. */
  const dragRoute =
    (ctx: SceneContext, resized: boolean): ItemContext['route'] =>
    (connector, from, to) => {
      if (placed === null) return null;
      byId ??= new Map(placed.items.map((item) => [item.id, item]));
      const ends: BoardItem[] = [];
      for (const end of [connector.from, connector.to]) {
        const id = typeof end === 'object' && end !== null && 'item' in end && typeof end.item === 'string' ? end.item : null;
        const item = id === null ? undefined : byId.get(id);
        const frame = item === undefined ? undefined : ctx.frameOf(item.id);
        if (item === undefined || frame === undefined) continue;
        // A map's box is the one drawn, never its stored size.
        const stored = !resized && item.type !== 'mindmap' && positive(item.w) && positive(item.h);
        ends.push({ ...item, ...frame, ...(stored ? { w: item.w, h: item.h } : {}) });
      }
      return routeConnector(connector, routeItems({ ...placed, items: ends }), [], { from, to });
    };

  return {
    place: (page) => {
      if (textCache.size > TEXT_CACHE_MAX) textCache.clear();
      // The same items again (a theme switch, fonts arriving): the same answer.
      if (placedFor !== null && placedFor.items === page.items) return placedFor.placement;
      const placement: ReadonlyMap<string, Box> = needsPlacement(page) ? placeMissing(page) : new Map();
      placed = placement.size === 0 ? page : { ...page, items: page.items.map((item) => placedItem(item, placement.get(item.id))) };
      router = null;
      byId = null;
      placedFor = { items: page.items, placement };
      return placement;
    },
    build: (item, box, ctx) => {
      if (item.type === 'group') return null;
      const withBox = placedItem(item, box);
      // A mind map lays out its own topics (WB AD-16).
      if (item.type === 'mindmap') return buildMapItem(withBox, ctx);
      const itemCtx: ItemContext = {
        look: ctx.look,
        frameOf: (id) => ctx.frameOf(id),
        textCache,
        items: () => placed?.items ?? [],
        ...(options.timer !== undefined ? { timer: options.timer } : {}),
        ...(options.part !== undefined ? { part: options.part } : {}),
        // A drag draws connectors the cheap way; the route is found again when the item lands.
        ...(ctx.drag !== undefined ? { route: dragRoute(ctx, ctx.drag.resized) } : ctx.live === true ? {} : { route: route() }),
      };
      const node = buildItem(withBox, itemCtx);
      return node === null ? null : toItemScene(withBox, node, ctx);
    },
    cacheSize: () => textCache.size,
  };
};
