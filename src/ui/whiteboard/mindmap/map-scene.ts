// A mind map item as the board view draws it (WB AD-16): its geometry (model/board/mindmap/geometry.ts) and primitives
// (model/board/mindmap/scene.ts) turned into the view's `ItemScene`, in parts so a tile draws only the topics on it.
// The frame is the box around every topic; a click on the map lands on that box, and the mind map controller sorts out
// which topic it was.
//
// What the scene draws also depends on the editor around it, kept here per map id (`mapDraw`): the topic whose text
// field is open (its words are left out, the field shows them) and the slide of a tidy-up. When a map's layout changes
// (topics moved relative to the central topic, not the whole map moved) and something can animate it, the change
// starts a slide: the tiles leave the map out while the controller draws it sliding on the active layer, then asks the
// view to build it again. One board view per document, so the state is kept per map id in this module.

import type { FaceId } from '../../../shared/board/fonts/faces.ts';
import type { BoardItem } from '../../../shared/board/schema.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import { mapGeometry, type MapGeometry } from '../../model/board/mindmap/geometry.ts';
import { mapScene } from '../../model/board/mindmap/scene.ts';
import { anyMoves, TIDY_MS, TWEEN_TOPICS_MAX, tweenStarts } from '../../model/board/mindmap/tween.ts';
import type { ItemScene, SceneContext, ScenePrim } from '../render/scene-port.ts';

export type MapSlide = { starts: Map<string, Point>; began: number; geo: MapGeometry };

type MapState = {
  editing: string | null;
  /** Topic corners from the central topic's corner, as last built (a slide starts from them). */
  corners: Map<string, Point> | null;
  slide: MapSlide | null;
};

type Animator = {
  /** Whether a change may slide now (reduced motion and a view that can draw it say no). */
  canSlide: () => boolean;
  now: () => number;
  /** A slide began on this map: draw it until it ends, then build the map again. */
  started: (id: string) => void;
};

const states = new Map<string, MapState>();
/** Topics not drawn yet (watch the agent build): their place is kept, in the map and in a slide. */
let heldTopics: ReadonlySet<string> = new Set();
let animator: Animator | null = null;

const stateOf = (id: string): MapState => {
  let state = states.get(id);
  if (state === undefined) {
    state = { editing: null, corners: null, slide: null };
    states.set(id, state);
  }
  return state;
};

export const mapDraw = {
  /** The topic whose words the map leaves out (its text field is open), or null. */
  setEditing: (map: string, topic: string | null): void => {
    stateOf(map).editing = topic;
  },
  editing: (map: string): string | null => states.get(map)?.editing ?? null,
  /** The slide running on a map, while it runs. */
  slide: (map: string): MapSlide | null => {
    const slide = states.get(map)?.slide ?? null;
    if (slide === null || animator === null) return null;
    return animator.now() - slide.began < TIDY_MS ? slide : null;
  },
  endSlide: (map: string): void => {
    const state = states.get(map);
    if (state) state.slide = null;
  },
  /** The controller that draws slides; null to stop sliding (a change then cuts). */
  setAnimator: (next: Animator | null): void => {
    animator = next;
    if (next === null) for (const state of states.values()) state.slide = null;
  },
  /** The ids held back now (topics among them); the maps they are in are built again by whoever says so. */
  setHeld: (ids: ReadonlySet<string>): void => {
    heldTopics = ids;
  },
  /** Forget every map (the controller went away). */
  clear: (): void => {
    states.clear();
  },
};

const relative = (geo: MapGeometry): Map<string, Point> => new Map(geo.topics.map((topic) => [topic.id, { x: topic.box.x - geo.origin.x, y: topic.box.y - geo.origin.y }]));

/** Starts a slide when the layout changed under the central topic, and remembers this layout for the next change. */
const noteLayout = (id: string, geo: MapGeometry): MapSlide | null => {
  const state = stateOf(id);
  const before = state.corners;
  state.corners = relative(geo);
  if (before === null || animator === null || geo.topics.length > TWEEN_TOPICS_MAX || !animator.canSlide()) {
    state.slide = null;
    return null;
  }
  const world = new Map<string, Point>();
  for (const [topic, at] of before) world.set(topic, { x: at.x + geo.origin.x, y: at.y + geo.origin.y });
  const starts = tweenStarts(world, geo);
  const added = geo.topics.some((topic) => !before.has(topic.id));
  if (!added && !anyMoves(starts, geo)) {
    // Same layout (a theme switch, a text edit that kept every size): a slide still running carries on.
    return mapDraw.slide(id);
  }
  const slide: MapSlide = { starts, began: animator.now(), geo };
  state.slide = slide;
  animator.started(id);
  return slide;
};

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });

/** The view's scene of a map at `geo`, with the parts the look gives (an empty scene while it slides). */
export const sceneOfMap = (item: BoardItem, geo: MapGeometry, ctx: Pick<SceneContext, 'look' | 'has'>, options: { hidden?: boolean; editing?: string | null } = {}): ItemScene => {
  const built = options.hidden === true ? { parts: [], faces: [] as FaceId[] } : mapScene(geo, ctx.look, { editing: options.editing ?? null });
  // One part per topic, in the geometry's order.
  const parts = heldTopics.size === 0 ? built.parts : built.parts.filter((_, n) => !heldTopics.has(geo.topics[n]?.id ?? ''));
  const prims: ScenePrim[] = [];
  for (const part of parts) for (const prim of part.prims) prims.push(prim);
  // A badge and a line's curve reach a little past the topics.
  const aabb = grow(geo.bounds, 6);
  return {
    id: item.id,
    type: 'mindmap',
    frame: { ...geo.bounds, rotation: 0 },
    aabb,
    hit: { kind: 'box' },
    ends: [],
    locked: item.lock === true,
    parent: typeof item.in === 'string' && ctx.has(item.in) ? item.in : null,
    prims,
    parts,
    faces: built.faces,
  };
};

/** The board scene's build for a `mindmap` item (placement already applied). */
export const buildMapItem = (item: BoardItem, ctx: SceneContext): ItemScene => {
  const geo = mapGeometry(item);
  // A drag preview (`live`) is the same map moved: it neither slides nor changes what is remembered.
  const slide = ctx.live === true ? null : noteLayout(item.id, geo);
  return sceneOfMap(item, geo, ctx, { hidden: slide !== null, editing: mapDraw.editing(item.id) });
};
