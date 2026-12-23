// The board canvas (WB AD-1, AD-2, AD-13, AD-14): one board page drawn with Canvas 2D on two layers. The static
// layer is composed from cached tiles (tile-layer.ts) over the grid; the active layer draws what is moving, the
// selection, handles, guides, the marquee and a tool's overlay. Drawing happens only on an animation frame when
// something is dirty. Agent data reaches the screen only as canvas drawing: no string from the board becomes DOM.
//
// `createBoardView` returns the `BoardView` port (board-view-types.ts). It writes nothing: a finished gesture leaves
// as operations through `onOps`, and the doc's next page comes back through `setPage`.

import { clampCamera } from '../../../guest/camera.ts';
import { lookFor, overScreens } from '../../../shared/board/scene/look.ts';
import { widgetKind } from '../../../shared/board/widgets.ts';
import type { FaceId } from '../../../shared/board/fonts/faces.ts';
import type { BoardConnectorEnd, BoardGrid, BoardItem, BoardPage } from '../../../shared/board/schema.ts';
import { ROUTE_OBSTACLE_GROWTH, ROUTE_STUB } from '../../../shared/board/route.ts';
import { createGridIndex } from '../../../shared/board/spatial.ts';
import {
  BOARD_DEFAULT_CAMERA,
  BOARD_ZOOM_STEP,
  boardPanBy,
  boardPinch,
  boardWheelPan,
  boardWheelZoom,
  boardZoomAt,
  boardZoomBy,
  clampBoardCamera,
  fitBoardBox,
  CAMERA_ANIMATION_MS,
  lerpCamera,
  sameCamera,
  toScreen,
  toWorld,
  viewCenter,
  visibleWorld,
  type Camera,
} from '../../model/board/camera.ts';
import { commitFromNudge } from '../../model/board/nudge.ts';
import { freeEndProps, opsForCommit } from '../../model/board/commit-ops.ts';
import { changePoint } from '../../model/board/transform.ts';
import { frameOffset, mapGeometry } from '../../model/board/mindmap/geometry.ts';
import { boxContains, boxesTouch, frameAabb, growBox, unionBox, type Box, type Frame, type Point } from '../../model/board/geometry.ts';
import { GESTURE_SETTLE_MS, pointerKindOf } from '../../model/board/gesture.ts';
import type { SpatialIndex } from '../../model/board/grid-index.ts';
import { boxSelect, hitTest as hitAt } from '../../model/board/hit.ts';
import type { BoardKeyAction } from '../../model/board/keys.ts';
import type { HandleId } from '../../model/board/transform.ts';
import { createSelectTool, IDLE_PREVIEW, type SelectEffect, type SelectPreview, type ToolPointer } from '../../model/board/select-tool.ts';
import { EMPTY_SELECTION, enterGroup, escapeSelection, movableIds, normalizeIds, reconcileSelection, sameIds, selectAll, type Selection } from '../../model/board/select.ts';
import { baseCanvasSize, baseComposition, baseTransform, boardDpr, nextLevel, TILE_PREFETCH_RING, type BaseComposition, restacked } from '../../model/board/tiles.ts';
import { buildItemTable, isFramed, withDescendants, type ItemTable, type ViewItem } from '../../model/board/view-items.ts';
import { createBoardKeys } from '../input/key-input.ts';
import { createBoardInput, type InputPointer } from '../input/pointer-input.ts';
import { mapDraw } from '../mindmap/map-scene.ts';
import type { BoardPointer, BoardGrab, BoardTool, BoardView, BoardViewOptions, BoardViewStats } from './board-view-types.ts';
import { createBoardScene, groupScene } from './board-scene.ts';
import { ensureFaces } from './board-fonts.ts';
import { drawItem } from './canvas-backend.ts';
import { hiddenIds } from '../../../shared/board/visible.ts';
import { hiddenChangeOps, hiddenMoveOps } from '../../model/board/layers.ts';
import { readChromeTheme, sameTheme, type ChromeTheme } from './chrome-theme.ts';
import { forcedLook, systemColours } from './forced-look.ts';
import { drawGrid, GRID_STEP } from './grid.ts';
import { drawOverlay } from './overlay.ts';
import type { ItemScene, SceneContext, SceneLook } from './scene-port.ts';
import { createTileLayer } from './tile-layer.ts';

/** Time a frame may spend drawing tiles: less while a gesture runs, so the gesture stays smooth. */
const TILE_BUDGET_GESTURE_MS = 4;
/** The thinnest line of a clear layer on screen, px: it lies over a wall that is mostly seen far out. */
const MIN_LINE_PX = 1.5;
const TILE_BUDGET_IDLE_MS = 10;
const PREFETCH_BUDGET_MS = 4;
/** Camera moves from keys, Fit and the zoom menu ease over this long (cut under reduced motion). */
/** How long after a page opens a change of size still fits it again. */
const OPEN_FIT_MS = 1500;
/** Ctrl/Cmd+D puts the copy this far down and right. */
const DUPLICATE_OFFSET = 24;
const STATS_KEEP = 600;
/** Board units added around an item's box when finding what a tile draws (shadows reach past the box). */
const DRAW_MARGIN = 16;
/**
 * An elbow connector is routed again when an item that changed (where it was or where it is now) lies this close to
 * its line: an item the route went around is the one that left a detour, and one that lands on it is the one that
 * blocks it. The router keeps items this far clear of a line (route.ts `ROUTE_OBSTACLE_GROWTH`, `ROUTE_STUB`).
 */
const ROUTE_NEAR = ROUTE_OBSTACLE_GROWTH + ROUTE_STUB;
/** Time one page rebuild may spend finding elbow routes; the rest are drawn as simple elbows and routed right after (AD-17). */
const ROUTE_BUDGET_MS = 8;
/** A change to more items than this (a big drag landing) routes none of its elbows in the rebuild: the frame that shows the move comes first. */
const ROUTE_BULK = 100;
/** Time one slice of that later routing may take, so the frames in between stay on time. */
const ROUTE_SLICE_MS = 4;
/** The wait before the first slice, so the frame that shows a change, and what the user does next, come first. */
const ROUTE_DELAY_MS = 250;
/** An item no longer held back fades in over this long. */
const ARRIVE_MS = 220;
/** More items than this at once are simply there: a big step costs one redraw of its tiles, not a fade as well. */
const ARRIVE_MAX = 24;
/** A dirty box that means "redraw every tile". */
const EVERYWHERE: Box = Object.freeze({ x: -Infinity, y: -Infinity, w: Infinity, h: Infinity });

const easeOut = (t: number): number => 1 - (1 - t) ** 3;

export const createBoardView = (host: HTMLElement, options: BoardViewOptions = {}): BoardView => {
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;
  const scene = options.scene ?? createBoardScene();
  /** A clear layer over other content paints no background and no grid. */
  const clear = options.transparent === true;
  /** Set when another surface owns the wheel, the pan and the camera (`SharedBoardInput`). */
  const shared = options.input;
  /** The board keeps its own limits; on a shared surface the camera is the surface's, at every zoom it has (its Fit goes under 5%). */
  const clampHere = shared === undefined ? clampBoardCamera : clampCamera;

  // ---- DOM ----
  const element = doc.createElement('div');
  element.className = 'dc-wb-surface';
  // A layer is not a stop of its own: it takes the keyboard with the first press it takes.
  element.tabIndex = shared === undefined ? 0 : -1;
  if (clear) element.dataset.clear = '';
  if (shared !== undefined) element.dataset.shared = '';
  const base = doc.createElement('canvas');
  base.className = 'dc-wb-canvas dc-wb-canvas-base';
  base.setAttribute('aria-hidden', 'true');
  const active = doc.createElement('canvas');
  active.className = 'dc-wb-canvas';
  active.setAttribute('aria-hidden', 'true');
  const domLayer = doc.createElement('div');
  domLayer.className = 'dc-wb-dom-layer';
  element.append(base, active, domLayer);
  host.append(element);
  const baseCtx = base.getContext('2d', { alpha: clear });
  const activeCtx = active.getContext('2d');

  // ---- state ----
  let page: BoardPage | null = null;
  let grid: BoardGrid = 'dots';
  let readOnly = false;
  let raw = new Map<string, BoardItem>();
  let scenes = new Map<string, ItemScene>();
  let sourceOf = new Map<string, BoardItem>();
  let placedOf = new Map<string, Box>();
  let table: ItemTable = buildItemTable([]);
  const index: SpatialIndex = createGridIndex();
  let selection: Selection = EMPTY_SELECTION;
  let camera: Camera = { ...BOARD_DEFAULT_CAMERA };
  const cameras = new Map<string, Camera>();
  let size = { width: 0, height: 0 };
  // A fit asked for before the view had a size (a hidden tab, a panel not laid out yet): done at the first real size.
  let fitWaiting: 'page' | 'all' | 'selection' | null = null;
  // What opens with a board (the ask bar) takes room just after the first fit: until then, and while the camera hasn't
  // moved, a change of size fits the page again. 0: no longer.
  let openFitUntil = 0;
  let dpr = boardDpr(win.devicePixelRatio);
  let level: number | null = null;
  let gesturing = false;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let anim: { from: Camera; to: Camera; start: number } | null = null;
  let theme: ChromeTheme = readChromeTheme(doc.documentElement, win);
  /** The content's look: the theme's palette, or the system's colours under forced colours (high contrast). */
  const lookOf = (next: ChromeTheme): SceneLook => {
    const own = next.forced ? forcedLook(lookFor(next.mode), systemColours(doc)) : lookFor(next.mode);
    return clear ? overScreens(own) : own;
  };
  let look: SceneLook = lookOf(theme);
  let editing: string | null = null;
  let tool: BoardTool | 'select' | 'hand' = 'select';
  let hoverId: string | null = null;
  let hoverHandle: HandleId | null = null;
  /** Elbow connectors drawn as a simple elbow for now: their full route is found in the slices after a rebuild. */
  const unrouted = new Set<string>();
  let routeTimer: ReturnType<typeof setTimeout> | null = null;
  let toolPointer: number | null = null;
  let toolOwner: 'select' | 'hook' | null = null;
  let coarse = typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches && !win.matchMedia('(any-pointer: fine)').matches;
  /** Items drawn on the active layer (being dragged) instead of the tiles. */
  let hidden = new Set<string>();
  /** Items and topics the agent has added and the playback has not reached: never drawn, never hit. */
  let heldBack: ReadonlySet<string> = new Set();
  /** Items just let go: drawn on the active layer while they fade in and until the tiles have them (`landed`). */
  const arriving = new Map<string, { since: number; landed: boolean }>();
  let previewScenes = new Map<string, ItemScene>();
  let previewOffset: { dx: number; dy: number } | null = null;
  /** The select tool's preview being shown (kept after a release until the doc answers). */
  let shown: SelectPreview = IDLE_PREVIEW;
  /** A committed gesture is shown until the doc's next page arrives (or a short time passes). */
  let holdPreview: ReturnType<typeof setTimeout> | null = null;
  let raf = 0;
  /** The static layer's content changed (items, theme, grid, size): compose it again. */
  let baseDirty = true;
  /** The static canvas's device size (larger than the view, `BASE_ROOM`). */
  let room = { width: 1, height: 1 };
  let overlayDirty = true;
  let tilesPending = false;
  let prefetchPending = false;
  let lastFrameAt = 0;
  let disposed = false;
  const frameTimes: number[] = [];
  let frameTotal = 0;
  const intervals: number[] = [];
  const reducedMotion = (): boolean => typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const now = (): number => win.performance.now();

  // ---- scene ----
  const sceneCtx = (frameOverride?: ReadonlyMap<string, Frame>, resized = false): SceneContext => ({
    look,
    frameOf: (id) => frameOverride?.get(id) ?? scenes.get(id)?.frame,
    has: (id) => raw.has(id),
    // A preview (an item being dragged) draws its connectors the cheap way.
    ...(frameOverride !== undefined ? { live: true, drag: { resized } } : {}),
  });
  /** On a clear layer an outline with nothing in it is hit by its line: a press inside is for the screen under it, until it is picked. */
  const edgeOnly = clear
    ? (id: string): boolean => {
        const item = raw.get(id);
        return item?.type === 'shape' && item.fill === 'hollow' && (typeof item.text !== 'string' || item.text.trim() === '') && !selection.ids.includes(id);
      }
    : undefined;
  const drawOptions = (scale: number, shadows: boolean, skipText: boolean) => ({ scale, shadows, skipText, ...(clear ? { minLine: MIN_LINE_PX * dpr } : {}), picture: look.placeholder, ...(options.media !== undefined ? { media: options.media } : {}) });

  const viewItemOf = (s: ItemScene, z: number, type: string): ViewItem => ({ ...(type === 'section' && raw.get(s.id)?.hidden === true ? { collapsed: true } : {}), id: s.id, type, frame: s.frame, aabb: s.aabb, z, locked: s.locked, parent: s.parent, hit: s.hit, ends: s.ends, ...(s.labelBox !== undefined ? { labelBox: s.labelBox } : {}) });

  const tiles = createTileLayer({
    backdrop: (ctx, rect, cam, ratio) => {
      if (clear) {
        ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
        return;
      }
      ctx.fillStyle = theme.background;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      drawGrid(ctx, cam, ratio, rect, grid, theme.grid);
    },
    draw: (ctx, box, scale) => {
      const ids = index.query(growBox(box, DRAW_MARGIN));
      const list: Array<{ z: number; s: ItemScene }> = [];
      for (const id of ids) {
        if (hidden.has(id) || heldBack.has(id) || arriving.get(id)?.landed === false) continue;
        const s = scenes.get(id);
        const item = table.byId.get(id);
        if (s && item) list.push({ z: item.z, s });
      }
      list.sort((a, b) => a.z - b.z);
      const shadows = scale >= 0.3 * dpr;
      for (const { s } of list) drawItem(ctx, s, { ...drawOptions(scale, shadows, s.id === editing), area: box });
    },
  }, clear);

  /** The index as the pointer, the marquee and snapping see it: without what is held back. */
  const reach: SpatialIndex = { ...index, query: (box) => (heldBack.size === 0 ? index.query(box) : index.query(box).filter((id) => !heldBack.has(id))) };

  const reindex = (): void => {
    const items: ViewItem[] = [];
    page?.items.forEach((item, z) => {
      const s = scenes.get(item.id);
      if (s) items.push(viewItemOf(s, z, item.type));
    });
    table = buildItemTable(items);
  };

  /** Build scenes for a page, reusing every item that did not change. Returns the boxes that need redrawing. */
  const rebuild = (next: BoardPage, all: boolean): Box[] => {
    const dirty: Box[] = [];
    const placed = scene.place(next);
    const nextRaw = new Map<string, BoardItem>();
    for (const item of next.items) if (!nextRaw.has(item.id)) nextRaw.set(item.id, item);
    raw = nextRaw;
    // Hidden items get no scene: they are not drawn, hit, selected or routed around (visible.ts).
    const off = hiddenIds(next);
    const changed = new Set<string>();
    /** Where items that changed were and are: an elbow connector near one is routed again (it goes around items). */
    const moved: Box[] = [];
    const faces = new Set<FaceId>();
    let routeSpent = 0;
    const nextScenes = new Map<string, ItemScene>();
    const nextSource = new Map<string, BoardItem>();
    // One context for the whole rebuild (a connector looks its ends up in the scenes built so far).
    const full: SceneContext = { ...sceneCtx(), frameOf: (id) => nextScenes.get(id)?.frame };
    const cheap: SceneContext = { ...full, live: true };
    // Everything but connectors first, so connectors find their ends' new frames.
    const build = (item: BoardItem): void => {
      const before = scenes.get(item.id);
      const box = placed.get(item.id);
      const prevBox = placedOf.get(item.id);
      const sameBox = box === prevBox || (box !== undefined && prevBox !== undefined && box.x === prevBox.x && box.y === prevBox.y && box.w === prevBox.w && box.h === prevBox.h);
      const connector = item.type === 'connector';
      // A connector redraws when an end item changed, appeared or went away, or an item moved near an elbow's way.
      const endsChanged = connector && endIds(item).some((end) => changed.has(end) || scenes.has(end) !== nextScenes.has(end));
      const near = connector && before !== undefined && moved.length > 0 && (item as BoardItem & { route?: unknown }).route === 'elbow' ? growBox(before.aabb, ROUTE_NEAR) : null;
      const crowded = near !== null && moved.some((b) => boxesTouch(near, b));
      // A counter widget and a section that says how many items it hides count others, so they are built every page.
      const counting = widgetKind(item) === 'counter' || (item.type === 'section' && item.hidden === true);
      if (!all && before && sourceOf.get(item.id) === item && sameBox && !endsChanged && !crowded && !counting && !unrouted.has(item.id)) {
        nextScenes.set(item.id, before);
      } else {
        // Finding an elbow's way is the one costly part of a scene: past the budget the rest wait (AD-17).
        const elbow = connector && (item as BoardItem & { route?: unknown }).route === 'elbow';
        const late = elbow && (routeSpent > ROUTE_BUDGET_MS || (before !== undefined && changed.size > ROUTE_BULK));
        const began = elbow && !late ? now() : 0;
        const s = scene.build(item, box, late ? cheap : full);
        if (elbow && !late) routeSpent += now() - began;
        if (late) unrouted.add(item.id);
        else unrouted.delete(item.id);
        if (s) {
          nextScenes.set(item.id, s);
          for (const face of s.faces) faces.add(face);
        }
        changed.add(item.id);
        if (before) dirty.push(before.aabb);
        // What is new and held back is not drawn, so no tile is out of date for it.
        if (s && (before || !heldBack.has(item.id))) dirty.push(s.aabb);
        if (!connector) {
          if (before) moved.push(before.aabb);
          if (s) moved.push(s.aabb);
        }
      }
      nextSource.set(item.id, item);
    };
    for (const item of nextRaw.values()) if (item.type !== 'connector' && item.type !== 'group' && !off.has(item.id)) build(item);
    for (const item of nextRaw.values()) if (item.type === 'connector' && !off.has(item.id)) build(item);
    // A group draws nothing: its frame is the box around its members, so it follows them on every page.
    const groups = [...nextRaw.values()].filter((item) => item.type === 'group');
    if (groups.length > 0) {
      const kids = new Map<string, BoardItem[]>();
      for (const item of nextRaw.values()) {
        if (typeof item.in !== 'string') continue;
        const list = kids.get(item.in);
        if (list) list.push(item);
        else kids.set(item.in, [item]);
      }
      const seen = new Set<string>();
      const groupOf = (group: BoardItem): ItemScene | null => {
        if (seen.has(group.id)) return nextScenes.get(group.id) ?? null;
        // Marked first, so a loop of groups ends.
        seen.add(group.id);
        const members: ItemScene[] = [];
        for (const kid of kids.get(group.id) ?? []) {
          const s = kid.type === 'group' ? groupOf(kid) : nextScenes.get(kid.id);
          if (s) members.push(s);
        }
        const s = groupScene(group, members);
        if (s) nextScenes.set(group.id, s);
        return s;
      };
      for (const group of groups) groupOf(group);
    }
    for (const [id, s] of scenes) {
      if (nextScenes.has(id)) continue;
      if (s.type !== 'group') dirty.push(s.aabb);
      index.remove(id);
    }
    // Order: if the relative order of items that stayed changed (a z operation), everything redraws.
    const reordered = restacked(page?.items.map((i) => i.id) ?? [], next.items.map((i) => i.id), scenes, nextScenes);
    scenes = nextScenes;
    sourceOf = nextSource;
    placedOf = new Map(placed);
    page = next;
    for (const id of changed) {
      const s = scenes.get(id);
      if (s) index.set(id, s.aabb);
    }
    for (const group of groups) {
      const s = scenes.get(group.id);
      if (s) index.set(group.id, s.aabb);
    }
    ensureFaces(doc, faces);
    reindex();
    if (reordered) dirty.push(EVERYWHERE);
    for (const id of unrouted) if (!nextRaw.has(id)) unrouted.delete(id);
    if (unrouted.size > 0) routeSoon(ROUTE_DELAY_MS);
    return dirty;
  };

  /** Route the elbows a rebuild left simple, a few at a time, redrawing only the tiles under each. */
  const routeSoon = (delay = 0): void => {
    if (routeTimer !== null || disposed) return;
    routeTimer = setTimeout(() => {
      routeTimer = null;
      if (disposed || page === null) return;
      const began = now();
      const boxes: Box[] = [];
      for (const id of [...unrouted]) {
        if (now() - began > ROUTE_SLICE_MS) break;
        unrouted.delete(id);
        const item = raw.get(id);
        const before = scenes.get(id);
        if (!item || !before) continue;
        const s = scene.build(item, placedOf.get(id), { ...sceneCtx(), frameOf: (end) => scenes.get(end)?.frame });
        if (!s) continue;
        scenes.set(id, s);
        index.set(id, s.aabb);
        boxes.push(before.aabb, s.aabb);
      }
      if (boxes.length > 0) {
        reindex();
        invalidate(boxes);
      }
      if (unrouted.size > 0) routeSoon();
    }, delay);
  };

  const endIds = (item: BoardItem): string[] => {
    const out: string[] = [];
    const conn = item as BoardItem & { from?: BoardConnectorEnd; to?: BoardConnectorEnd };
    for (const end of [conn.from, conn.to]) if (end && typeof end === 'object' && 'item' in end && typeof end.item === 'string') out.push(end.item);
    return out;
  };

  // ---- drawing ----
  const schedule = (): void => {
    if (raf !== 0 || disposed) return;
    raf = win.requestAnimationFrame(frame);
  };
  const markBase = (): void => {
    baseDirty = true;
    schedule();
  };
  const markOverlay = (): void => {
    overlayDirty = true;
    schedule();
  };

  const invalidate = (boxes: readonly Box[]): void => {
    for (const b of boxes) {
      if (b === EVERYWHERE || !Number.isFinite(b.w)) tiles.invalidateAll();
      else tiles.invalidate(growBox(b, DRAW_MARGIN));
    }
    if (boxes.length > 0) markBase();
  };

  /**
   * `exact`: the end of an eased move lands on its target to the last digit. The step before it can be within
   * `sameCamera`'s tolerance already (49.99998% for 50%), and the camera would rest there.
   */
  const setCameraNow = (next: Camera, fromGesture: boolean, exact = false): void => {
    const clamped = clampHere(next);
    if (exact ? clamped.x === camera.x && clamped.y === camera.y && clamped.scale === camera.scale : sameCamera(clamped, camera)) return;
    camera = clamped;
    fitWaiting = null;
    openFitUntil = 0;
    if (page) cameras.set(page.id, camera);
    if (fromGesture) {
      gesturing = true;
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        gesturing = false;
        // At rest the level becomes the zoom: its sharp tiles are drawn behind the picture on screen.
        schedule();
      }, GESTURE_SETTLE_MS);
    }
    overlayDirty = true;
    schedule();
    options.onCameraChange?.(camera);
  };

  const animateTo = (to: Camera): void => {
    const target = clampHere(to);
    if (shared !== undefined) {
      shared.moveCamera?.(target);
      return;
    }
    if (reducedMotion()) {
      anim = null;
      setCameraNow(target, false);
      return;
    }
    anim = { from: camera, to: target, start: now() };
    schedule();
  };

  const selectedItems = (): ViewItem[] => {
    const out: ViewItem[] = [];
    const preview = shown;
    for (const id of selection.ids) {
      const item = table.byId.get(id);
      if (!item) continue;
      const ps = previewScenes.get(id);
      if (ps) out.push(viewItemOf(ps, item.z, item.type));
      else {
        const f = preview.frames.get(id);
        out.push(f && !preview.duplicate ? { ...item, frame: f, aabb: frameAabb(f) } : item);
      }
    }
    return out;
  };

  const overlayFrame = (preview: SelectPreview): Frame | null => {
    const items = selectedItems();
    if (items.length === 0) return null;
    if (items.length === 1) {
      const only = items[0];
      return only && isFramed(only) ? only.frame : null;
    }
    const box = unionBox(items.map((i) => i.aabb));
    if (!box) return null;
    // A multi-item turn shows the frame turned with it.
    if (preview.activeHandle === 'rotate' && rotateStart !== null) return { ...rotateStart.box, rotation: rotateStart.angle(preview) };
    return { ...box, rotation: 0 };
  };
  let rotateStart: { box: Box; angle: (p: SelectPreview) => number } | null = null;

  /** Show the static canvas as the view through `camera` (a transform only; the compositor scales it). */
  const placeBase = (through: Camera | null): void => {
    const t = through ? baseTransform(through, camera, dpr) : { x: 0, y: 0, k: 1 };
    const css = t.k === 1 && t.x === 0 && t.y === 0 ? '' : `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
    if (css !== placedTransform) {
      placedTransform = css;
      base.style.transform = css;
    }
    placedCamera = camera;
  };

  /**
   * The static layer (AD-13). While the view is inside what the canvas holds, at the same level, with nothing changed,
   * a pan or zoom only moves the canvas. A new level draws its tiles for the view in the background and the old
   * picture stays until they are ready, then the canvas is composed again from tiles copied 1:1.
   */
  const drawBase = (budget: number, moving: boolean): void => {
    if (!baseCtx) return;
    baseCtx.setTransform(1, 0, 0, 1, 0, 0);
    if (level === null || page === null) {
      if (clear) baseCtx.clearRect(0, 0, base.width, base.height);
      else {
        baseCtx.fillStyle = theme.background;
        baseCtx.fillRect(0, 0, base.width, base.height);
        drawGrid(baseCtx, camera, dpr, { x: 0, y: 0, w: base.width, h: base.height }, grid, theme.grid);
      }
      composed = null;
      placeBase(null);
      tilesPending = false;
      return;
    }
    const view = visibleWorld(camera, size);
    const holds = composed !== null && !baseDirty && boxContains(composed.world, view);
    if (holds && composed !== null && composed.camera.scale === level) {
      // Tiles the canvas lacks are drawn and copied into it as they finish.
      if (tilesPending && baseCtx) tilesPending = tiles.fillHoles(baseCtx, composed.camera, view, { ms: budget, gesture: moving }, now);
      placeBase(composed.camera);
      return;
    }
    if (holds && composed !== null && composed.camera.scale !== level && tiles.prefetch(view, level, dpr, 0, budget, now)) {
      placeBase(composed.camera);
      tilesPending = true;
      return;
    }
    composeBase(view, budget, moving);
  };
  const composeBase = (view: Box, budget: number, moving: boolean): void => {
    if (!baseCtx || level === null) return;
    const next = baseComposition(camera, size, level, dpr, room);
    tilesPending = tiles.compose(baseCtx, next.camera, next.world, level, dpr, { ms: budget, gesture: moving }, now, view);
    composed = next;
    baseDirty = false;
    placeBase(next.camera);
  };
  let placedTransform = '';
  let placedCamera: Camera | null = null;
  let composed: BaseComposition | null = null;

  // ---- items held back, and their arrival ----
  /** Whether an item can fade in on the layer above: it is in view, and nothing drawn lies over it. */
  const canFade = (id: string, view: Box): boolean => {
    const s = scenes.get(id);
    const mine = table.byId.get(id);
    // A highlighter mixes with what is under it, which the layer above can't do.
    if (!s || !mine || s.type === 'group' || s.type === 'stroke' || !boxesTouch(s.aabb, view)) return false;
    return index.query(s.aabb).every((other) => {
      const over = table.byId.get(other);
      return over === undefined || over.z <= mine.z || over.type === 'group' || heldBack.has(other) || arriving.has(other);
    });
  };

  const setHeld = (next: ReadonlySet<string>): void => {
    const before = heldBack;
    if (before === next || (before.size === 0 && next.size === 0)) return;
    heldBack = next;
    mapDraw.setHeld(next);
    const boxes: Box[] = [];
    const topics = new Set<string>();
    const come: string[] = [];
    for (const id of before) {
      if (next.has(id)) continue;
      if (scenes.has(id)) come.push(id);
      else topics.add(id);
    }
    for (const id of next) {
      if (before.has(id)) continue;
      arriving.delete(id);
      if (scenes.has(id)) pushBox(boxes, id);
      else topics.add(id);
    }
    const view = visibleWorld(camera, size);
    const fade = come.length <= ARRIVE_MAX && !reducedMotion();
    for (const id of come) {
      if (fade && canFade(id, view)) arriving.set(id, { since: now(), landed: false });
      else pushBox(boxes, id);
    }
    if (hoverId !== null && next.has(hoverId)) hoverId = null;
    invalidate(boxes);
    if (topics.size > 0 && page !== null) {
      const maps = page.items.filter((item) => item.type === 'mindmap' && scenes.has(item.id) && mapGeometry(item).topics.some((topic) => topics.has(topic.id)));
      if (maps.length > 0) refresh(maps.map((item) => item.id));
    }
    markOverlay();
  };

  /** Before the tiles are drawn: what has faded in goes to them. */
  const landArrivals = (): void => {
    const boxes: Box[] = [];
    for (const [id, one] of arriving) {
      if (one.landed || now() - one.since < ARRIVE_MS) continue;
      one.landed = true;
      pushBox(boxes, id);
    }
    invalidate(boxes);
  };

  const drawArrivals = (ctx: CanvasRenderingContext2D): void => {
    const k = camera.scale * dpr;
    ctx.save();
    ctx.setTransform(k, 0, 0, k, camera.x * dpr, camera.y * dpr);
    const ordered = [...arriving].map(([id, one]) => ({ id, one, z: table.byId.get(id)?.z ?? 0 })).sort((a, b) => a.z - b.z);
    for (const { id, one } of ordered) {
      const s = scenes.get(id);
      if (!s || hidden.has(id)) continue;
      ctx.globalAlpha = one.landed ? 1 : Math.min(1, easeOut((now() - one.since) / ARRIVE_MS));
      drawItem(ctx, s, drawOptions(k, k >= 0.3 * dpr, id === editing));
    }
    ctx.restore();
  };

  const drawActive = (): void => {
    if (!activeCtx) return;
    activeCtx.setTransform(1, 0, 0, 1, 0, 0);
    activeCtx.clearRect(0, 0, active.width, active.height);
    if (arriving.size > 0) drawArrivals(activeCtx);
    const preview = shown;
    // Items being dragged, drawn live in board units.
    if (hidden.size > 0 || (preview.duplicate && previewOffset)) {
      const k = camera.scale * dpr;
      activeCtx.setTransform(k, 0, 0, k, camera.x * dpr, camera.y * dpr);
      const view = growBox(visibleWorld(camera, size), DRAW_MARGIN);
      const ids = preview.duplicate ? [...preview.frames.keys()] : [...hidden];
      const ordered = ids.map((id) => ({ id, z: table.byId.get(id)?.z ?? 0 })).sort((a, b) => a.z - b.z);
      for (const { id } of ordered) {
        const ps = previewScenes.get(id);
        const s = ps ?? scenes.get(id);
        if (!s || heldBack.has(id)) continue;
        const offset = ps ? null : previewOffset;
        const box = offset ? { ...s.aabb, x: s.aabb.x + offset.dx, y: s.aabb.y + offset.dy } : s.aabb;
        if (box.x > view.x + view.w || box.y > view.y + view.h || box.x + box.w < view.x || box.y + box.h < view.y) continue;
        if (offset) {
          activeCtx.save();
          activeCtx.translate(offset.dx, offset.dy);
          if (preview.duplicate) activeCtx.globalAlpha = 0.85;
        }
        drawItem(activeCtx, s, drawOptions(k, false, id === editing));
        if (offset) activeCtx.restore();
      }
    }
    activeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // A mind map with one of its branch topics picked shows that topic's ring, not a box round the whole map.
    const picked = selectedItems();
    const branchMap = picked.length === 1 && element.dataset.mapBranch === picked[0]?.id;
    const selected = branchMap ? [] : picked;
    const hover = hoverId !== null && !selectTool.busy() && !(branchMap && hoverId === element.dataset.mapBranch) ? (table.byId.get(hoverId) ?? null) : null;
    drawOverlay(
      activeCtx,
      camera,
      {
        hover,
        selected,
        frame: branchMap ? null : overlayFrame(preview),
        boxLines: clear,
        showHandles: !readOnly && preview.handles && tool === 'select' && !selected.some((i) => i.locked || i.collapsed === true),
        hoverHandle,
        activeHandle: preview.activeHandle,
        coarse,
        marquee: preview.marquee,
        guides: preview.guides,
      },
      theme,
    );
    if (tool === 'select' && grabbed === null && !selectTool.busy() && !held) {
      for (const grab of grabs) {
        activeCtx.save();
        grab.draw(activeCtx, view);
        activeCtx.restore();
      }
    }
    const drawing = hooked();
    if (drawing?.drawOverlay) {
      activeCtx.save();
      drawing.drawOverlay(activeCtx, view);
      activeCtx.restore();
    }
    for (const draw of overlays) {
      activeCtx.save();
      draw(activeCtx);
      activeCtx.restore();
    }
  };
  const overlays = new Set<(ctx: CanvasRenderingContext2D) => void>();
  const frameWatchers = new Set<() => void>();

  const frame = (at: number): void => {
    raf = 0;
    if (disposed) return;
    if (lastFrameAt > 0) {
      intervals.push(at - lastFrameAt);
      if (intervals.length > STATS_KEEP) intervals.shift();
    }
    lastFrameAt = at;
    const started = now();
    if (anim) {
      const t = Math.min(1, (now() - anim.start) / CAMERA_ANIMATION_MS);
      const next = lerpCamera(anim.from, anim.to, easeOut(t), size);
      if (t >= 1) {
        const to = anim.to;
        anim = null;
        setCameraNow(to, true, true);
      } else setCameraNow(next, true);
    }
    const moving = gesturing || anim !== null;
    level = nextLevel(level, camera.scale, moving);
    if (arriving.size > 0) landArrivals();
    const levelMoved = composed !== null && composed.camera.scale !== level;
    if (baseDirty || tilesPending || levelMoved || placedCamera !== camera) drawBase(moving ? TILE_BUDGET_GESTURE_MS : TILE_BUDGET_IDLE_MS, moving);
    if (arriving.size > 0) {
      // Drawn once more after the last one is on the tiles, to take it off this layer.
      overlayDirty = true;
      if (!tilesPending && !baseDirty) for (const [id, one] of arriving) if (one.landed) arriving.delete(id);
    }
    if (overlayDirty) {
      overlayDirty = false;
      drawActive();
    }
    if (!tilesPending && !moving && level !== null) {
      prefetchPending = tiles.prefetch(visibleWorld(camera, size), level, dpr, TILE_PREFETCH_RING, PREFETCH_BUDGET_MS, now);
    } else prefetchPending = false;
    frameTimes.push(now() - started);
    frameTotal += 1;
    if (frameTimes.length > STATS_KEEP) frameTimes.shift();
    if (tilesPending || anim !== null || prefetchPending || arriving.size > 0) schedule();
    else lastFrameAt = 0;
    for (const watch of [...frameWatchers]) watch();
  };

  /** True when the canvases were sized again, which also wipes them. */
  const resize = (): boolean => {
    const r = element.getBoundingClientRect();
    const nextDpr = boardDpr(win.devicePixelRatio);
    const width = Math.max(1, Math.round(r.width));
    const height = Math.max(1, Math.round(r.height));
    if (width === size.width && height === size.height && nextDpr === dpr) return false;
    if (nextDpr !== dpr) tiles.clear();
    dpr = nextDpr;
    size = { width, height };
    active.width = Math.round(width * dpr);
    active.height = Math.round(height * dpr);
    active.style.width = `${width}px`;
    active.style.height = `${height}px`;
    // The static canvas is bigger than the view, so a zoom out shows it scaled down without empty edges.
    room = baseCanvasSize(size, dpr);
    composed = null;
    base.width = room.width;
    base.height = room.height;
    base.style.width = `${room.width / dpr}px`;
    base.style.height = `${room.height / dpr}px`;
    baseDirty = true;
    overlayDirty = true;
    schedule();
    if (fitWaiting !== null && sized()) {
      const waiting = fitWaiting;
      fitWaiting = null;
      const box = fitBox(waiting);
      if (box) {
        setCameraNow(fitClear(waiting, box), false);
        if (waiting === 'page') openFitUntil = now() + OPEN_FIT_MS;
      }
    } else if (now() < openFitUntil) refitOpen();
    return true;
  };

  /** A view that is not laid out measures 1 x 1: a fit against that lands on the smallest zoom. */
  const sized = (): boolean => size.width > 1 && size.height > 1;
  const fitBox = (what: 'page' | 'all' | 'selection'): Box | null => unionBox((what === 'selection' ? selectedItems() : [...table.byId.values()]).map((i) => i.aabb));
  const fitFor = (what: 'page' | 'all' | 'selection', box: Box, area = size): Camera => fitBoardBox(box, area, { maxScale: what === 'selection' ? 2 : 1 });
  /** The fit in the room between the floating bars: what Fit gives, and what a page opens at. */
  const fitClear = (what: 'page' | 'all' | 'selection', box: Box, clear = options.clearance?.() ?? { top: 0, bottom: 0 }): Camera => {
    const fitted = fitFor(what, box, { width: size.width, height: Math.max(1, size.height - clear.top - clear.bottom) });
    return { ...fitted, y: fitted.y + clear.top };
  };
  /** A page that has only just opened, and hasn't been moved, is fitted again. */
  const refitOpen = (): void => {
    if (now() >= openFitUntil) return;
    const until = openFitUntil;
    const box = fitBox('page');
    if (box) setCameraNow(fitClear('page', box), false);
    openFitUntil = until;
  };

  // ---- preview while dragging ----
  const applyPreview = (): void => {
    const preview = selectTool.preview();
    shown = preview;
    const nextHidden = new Set<string>();
    const nextScenes = new Map<string, ItemScene>();
    let offset: { dx: number; dy: number } | null = null;
    if (preview !== IDLE_PREVIEW && preview.frames.size > 0) {
      const pureMove = preview.delta !== null;
      if (pureMove) offset = preview.delta;
      const ctx = sceneCtx(preview.frames, preview.activeHandle !== null && preview.activeHandle !== 'rotate');
      for (const [id, f] of preview.frames) {
        if (preview.duplicate) continue;
        nextHidden.add(id);
        const item = raw.get(id);
        if (!item) continue;
        if (item.type === 'connector') {
          // A connector moves by its free ends.
          const change = preview.change;
          const moved = offset ? shiftConnector(item, offset.dx, offset.dy) : change !== undefined ? ({ ...item, ...freeEndProps(item, (p) => changePoint(change, p)) } as BoardItem) : item;
          const built = scene.build(moved, placedOf.get(id), ctx);
          if (built) nextScenes.set(id, built);
        } else if (!pureMove) {
          // A mind map's `x`, `y` is its central topic's corner, not its frame's.
          const map = item.type === 'mindmap' ? frameOffset(item) : null;
          const copy = { ...item, x: f.x - (map?.x ?? 0), y: f.y - (map?.y ?? 0), w: f.w, h: f.h, rotation: f.rotation };
          const built = scene.build(copy, undefined, ctx);
          if (built) nextScenes.set(id, built);
        }
      }
      // Connectors attached to anything moving follow it live.
      if (!preview.duplicate) {
        for (const id of preview.frames.keys()) {
          for (const c of table.attached.get(id) ?? []) {
            if (preview.frames.has(c) || nextScenes.has(c)) continue;
            const item = raw.get(c);
            if (!item) continue;
            nextHidden.add(c);
            const built = scene.build(item, placedOf.get(c), ctx);
            if (built) nextScenes.set(c, built);
          }
        }
      }
    }
    // Tiles under items that start or stop being dragged redraw.
    const changedBoxes: Box[] = [];
    for (const id of nextHidden) if (!hidden.has(id)) pushBox(changedBoxes, id);
    for (const id of hidden) if (!nextHidden.has(id)) pushBox(changedBoxes, id);
    hidden = nextHidden;
    previewScenes = nextScenes;
    previewOffset = offset ?? (preview.duplicate ? preview.delta : null);
    if (changedBoxes.length > 0) invalidate(changedBoxes);
    markOverlay();
  };
  const pushBox = (out: Box[], id: string): void => {
    const s = scenes.get(id);
    if (s) out.push(s.aabb);
  };
  const shiftConnector = (item: BoardItem, dx: number, dy: number): BoardItem => {
    return { ...item, ...freeEndProps(item, (p) => ({ x: p.x + dx, y: p.y + dy })) } as BoardItem;
  };

  const clearPreviewSoon = (): void => {
    if (holdPreview !== null) clearTimeout(holdPreview);
    holdPreview = setTimeout(() => {
      holdPreview = null;
      dropHeldPreview();
    }, 1500);
  };
  let held = false;
  const dropHeldPreview = (): void => {
    if (holdPreview !== null) clearTimeout(holdPreview);
    holdPreview = null;
    if (!held) return;
    held = false;
    const boxes: Box[] = [];
    for (const id of hidden) pushBox(boxes, id);
    hidden = new Set();
    previewScenes = new Map();
    previewOffset = null;
    shown = IDLE_PREVIEW;
    invalidate(boxes);
    markOverlay();
  };
  /** Keep the shown preview after a release, until the doc's next page (or a short time). */
  const holdShown = (): void => {
    held = true;
    clearPreviewSoon();
    markOverlay();
  };

  // ---- selection ----
  const setSel = (next: Selection): void => {
    if (heldBack.size > 0 && next.ids.some((id) => heldBack.has(id))) options.onReach?.(next.ids);
    const normalized = reconcileSelection(table, next);
    const changed = !sameIds(normalized.ids, selection.ids) || normalized.scope !== selection.scope;
    selection = normalized;
    markOverlay();
    if (changed) options.onSelectionChange?.(selection.ids);
  };

  const commitOps = (effect: Extract<SelectEffect, { type: 'commit' }>): void => {
    const ops = opsForCommit({ commit: effect.commit, table, raw, undrawn: heldBack });
    const { kind, change, starts } = effect.commit;
    if (page !== null && kind === 'move') ops.push(...hiddenMoveOps(page, ops));
    else if (page !== null && change !== undefined) ops.push(...hiddenChangeOps(page, change, starts.keys()));
    if (ops.length === 0) {
      applyPreview();
      return;
    }
    // Keep showing the result until the doc answers with the changed page.
    holdShown();
    options.onOps?.(ops, effect.commit.kind);
  };

  const run = (effects: readonly SelectEffect[]): void => {
    for (const effect of effects) {
      switch (effect.type) {
        case 'select':
          setSel(effect.selection);
          break;
        case 'commit':
          commitOps(effect);
          break;
        case 'duplicate':
          holdShown();
          options.onDuplicate?.(effect.ids, { dx: effect.dx, dy: effect.dy });
          break;
        case 'activate': {
          const item = table.byId.get(effect.id);
          const grouped = item?.parent !== null && item?.parent !== undefined && table.byId.get(item.parent)?.type === 'group';
          if (grouped) setSel(enterGroup(table, selection, effect.id));
          else options.onActivate?.(effect.id, effect.world);
          break;
        }
      }
    }
  };

  const selectTool = createSelectTool({
    table: () => table,
    index: () => reach,
    edgeOnly,
    selection: () => selection,
    scale: () => camera.scale,
    readOnly: () => readOnly,
    grid: () => (grid === 'none' ? null : GRID_STEP),
    candidates: (exclude) => {
      const out: Box[] = [];
      for (const id of reach.query(visibleWorld(camera, size))) {
        if (exclude.has(id)) continue;
        const item = table.byId.get(id);
        if (item && item.hit.kind !== 'line') out.push(item.aabb);
      }
      return out;
    },
  });

  // ---- input ----
  const modOf = (p: { ctrl: boolean; meta: boolean }): boolean => (keys.isMac ? p.meta : p.ctrl);
  const grabs = new Set<BoardGrab>();
  /** The handle gesture in progress (it owns the pointer as a tool's hook does). */
  let grabbed: BoardTool | null = null;
  const hooked = (): BoardTool | null => grabbed ?? (typeof tool === 'object' ? tool : null);
  const toolPointerOf = (p: InputPointer): ToolPointer => ({ world: toWorld(camera, p.screen), screen: p.screen, kind: p.kind, shift: p.shift, alt: p.alt, mod: modOf(p) });
  const boardPointerOf = (p: InputPointer): BoardPointer => ({
    id: p.id,
    kind: p.kind,
    button: p.button,
    buttons: p.buttons,
    screen: p.screen,
    world: toWorld(camera, p.screen),
    shift: p.shift,
    alt: p.alt,
    mod: modOf(p),
    pressure: p.pressure,
    time: p.time,
    coalesced: p.coalesced.map((c) => toWorld(camera, c)),
    ...(p.pressures !== undefined ? { pressures: p.pressures } : {}),
  });

  const setCursor = (cursor: string): void => {
    if (cursorHost.style.cursor !== cursor) cursorHost.style.cursor = cursor;
  };
  const cursorHost = shared?.target ?? element;
  /** The cursor where the board has nothing: a shared surface shows its own. */
  const restCursor = shared === undefined ? 'default' : '';
  const idleCursor = (): string => {
    if (shared !== undefined && typeof tool !== 'object') return restCursor;
    if (input.spaceHeld() || tool === 'hand') return 'grab';
    if (typeof tool === 'object') return tool.cursor ?? 'crosshair';
    return restCursor;
  };

  const input = createBoardInput(element, {
    handTool: () => tool === 'hand',
    panBy: (dx, dy) => {
      anim = null;
      setCameraNow(boardPanBy(camera, dx, dy), true);
      setCursor('grabbing');
    },
    wheelZoom: (deltaY, at) => {
      anim = null;
      setCameraNow(boardWheelZoom(camera, deltaY, at), true);
    },
    wheelPan: (dx, dy, shift) => {
      anim = null;
      setCameraNow(boardWheelPan(camera, dx, dy, shift), true);
    },
    pinch: (prev, next) => {
      anim = null;
      setCameraNow(boardPinch(camera, prev, next), true);
    },
    gesture: (on) => {
      if (!on) setCursor(idleCursor());
    },
    toolDown: (p) => {
      coarse = p.kind === 'touch';
      dropHeldPreview();
      toolPointer = p.id;
      if (typeof tool === 'object') {
        toolOwner = tool.down(boardPointerOf(p), view) ? 'hook' : null;
        if (toolOwner === null) toolPointer = null;
        return;
      }
      if (tool === 'select') {
        for (const grab of grabs) {
          const taker = grab.take(boardPointerOf(p), view);
          if (taker === null || !taker.down(boardPointerOf(p), view)) continue;
          grabbed = taker;
          toolOwner = 'hook';
          markOverlay();
          return;
        }
      }
      toolOwner = 'select';
      run(selectTool.down(toolPointerOf(p)));
      const preview = selectTool.preview();
      if (preview.activeHandle === 'rotate') startRotateFrame();
      markOverlay();
    },
    toolMove: (p) => {
      if (p.id !== toolPointer) return;
      if (toolOwner === 'hook') {
        hooked()?.move?.(boardPointerOf(p), view);
        return;
      }
      if (toolOwner !== 'select') return;
      run(selectTool.move(toolPointerOf(p)));
      applyPreview();
      setCursor(selectTool.cursor() ?? idleCursor());
    },
    toolUp: (p) => {
      if (p.id !== toolPointer) return;
      toolPointer = null;
      const owner = toolOwner;
      toolOwner = null;
      if (owner === 'hook') {
        const taker = hooked();
        grabbed = null;
        taker?.up?.(boardPointerOf(p), view);
        markOverlay();
        return;
      }
      if (owner !== 'select') return;
      const effects = selectTool.up(toolPointerOf(p));
      rotateStart = null;
      const committed = effects.some((e) => e.type === 'commit' || e.type === 'duplicate');
      if (!committed) applyPreview();
      run(effects);
      hoverAt(p);
    },
    toolCancel: () => {
      const owner = toolOwner;
      toolOwner = null;
      toolPointer = null;
      if (owner === 'hook') {
        const taker = hooked();
        grabbed = null;
        taker?.cancel?.(view);
        markOverlay();
        return;
      }
      if (owner !== 'select') return;
      run(selectTool.cancel());
      rotateStart = null;
      applyPreview();
      setCursor(idleCursor());
    },
    hover: (p) => {
      if (p) coarse = p.kind === 'touch';
      if (typeof tool === 'object') {
        tool.hover?.(p ? boardPointerOf(p) : null, view);
        setCursor(p === null && shared !== undefined ? restCursor : idleCursor());
        return;
      }
      hoverAt(p);
    },
    doubleClick: (p) => {
      if (tool !== 'select') return;
      run(selectTool.doubleClick(toolPointerOf(p)));
    },
    contextMenu: (p) => {
      const world = toWorld(camera, p.screen);
      const hit = hitAt(table, reach, world, { scale: camera.scale, edgeOnly });
      const id = hit && hit.part !== 'interior' ? hit.id : null;
      if (id !== null && !selection.ids.includes(id)) setSel({ ids: [id], scope: selection.scope });
      options.onContextMenu?.({ screen: p.screen, world, id });
    },
    spaceChanged: () => setCursor(idleCursor()),
  }, shared);

  const hoverAt = (p: InputPointer | null): void => {
    if (tool !== 'select' || input.spaceHeld()) {
      setCursor(idleCursor());
      return;
    }
    for (const grab of grabs) {
      const cursor = grab.hover(p ? boardPointerOf(p) : null, view);
      if (cursor !== null) {
        setCursor(cursor);
        return;
      }
    }
    const h = p ? selectTool.hover(toolPointerOf(p)) : { id: null, handle: null, cursor: restCursor };
    if (h.id !== hoverId || h.handle !== hoverHandle) {
      hoverId = h.id;
      hoverHandle = h.handle;
      markOverlay();
    }
    setCursor(h.cursor);
  };

  const startRotateFrame = (): void => {
    const items = selectedItems();
    if (items.length < 2) return;
    const box = unionBox(items.map((i) => i.aabb));
    if (!box) return;
    rotateStart = {
      box,
      angle: (preview) => {
        // The turn shown is the first selected item's change in rotation.
        const first = selection.ids[0];
        const start = first !== undefined ? table.byId.get(first)?.frame.rotation : undefined;
        const now = first !== undefined ? preview.frames.get(first)?.rotation : undefined;
        return start !== undefined && now !== undefined ? now - start : 0;
      },
    };
  };

  // ---- keys ----
  const doFit = (what: 'page' | 'all' | 'selection', clear = options.clearance?.() ?? { top: 0, bottom: 0 }): void => {
    if (!sized()) {
      fitWaiting = what;
      return;
    }
    const box = fitBox(what);
    if (!box) {
      if (what !== 'selection' && shared === undefined) animateTo({ ...BOARD_DEFAULT_CAMERA, x: size.width / 2, y: size.height / 2 });
      return;
    }
    animateTo(fitClear(what, box, clear));
  };

  const onAction = (action: BoardKeyAction): boolean => {
    // A shared surface zooms and fits with its own keys, and gets the keys that have nothing to act on here.
    if (shared !== undefined) {
      if (action.type === 'zoom' || action.type === 'zoom-to' || action.type === 'fit') return false;
      if (action.type === 'duplicate' && selection.ids.length === 0) return false;
      if (action.type === 'select-all' && table.byId.size === 0) return false;
    }
    switch (action.type) {
      case 'nudge': {
        if (readOnly || tool !== 'select' || selectTool.busy()) return selection.ids.length > 0;
        const roots = movableIds(table, selection.ids);
        if (roots.length === 0) return selection.ids.length > 0;
        const commit = commitFromNudge(table, withDescendants(table, roots), action.dx, action.dy);
        const ops = opsForCommit({ commit, table, raw, undrawn: heldBack });
        if (page !== null) ops.push(...hiddenMoveOps(page, ops));
        if (ops.length > 0) options.onOps?.(ops, 'nudge');
        return true;
      }
      case 'escape': {
        if (toolOwner !== null) {
          input.cancelAll();
          return true;
        }
        const next = escapeSelection(table, selection);
        if (next === null) return false;
        setSel(next);
        return true;
      }
      case 'delete': {
        if (readOnly) return false;
        const ids = selection.ids.filter((id) => table.byId.get(id)?.locked === false);
        if (ids.length === 0) return false;
        options.onDelete?.(ids);
        return true;
      }
      case 'select-all': {
        const all = selectAll(table, selection);
        // Not a reach for what is held back: it is not among what the user sees.
        setSel(heldBack.size === 0 ? all : { ...all, ids: all.ids.filter((id) => !heldBack.has(id)) });
        return true;
      }
      case 'duplicate': {
        if (readOnly) return false;
        const ids = selection.ids.filter((id) => table.byId.get(id)?.locked === false);
        if (ids.length === 0) return true;
        options.onDuplicate?.(ids, { dx: DUPLICATE_OFFSET, dy: DUPLICATE_OFFSET });
        return true;
      }
      case 'zoom':
        animateTo(boardZoomBy(anim?.to ?? camera, action.factor, viewCenter(size)));
        return true;
      case 'zoom-to':
        animateTo(boardZoomAt(camera, action.scale, viewCenter(size)));
        return true;
      case 'fit':
        doFit(action.what);
        return true;
    }
  };

  const keys = createBoardKeys(element, {
    toolKey: (e) => (typeof tool === 'object' && tool.key ? tool.key(e, view) : false),
    action: (action) => onAction(action),
  }, shared !== undefined);

  // ---- theme, size, fonts ----
  const onTheme = (): void => {
    const next = readChromeTheme(doc.documentElement, win);
    if (sameTheme(next, theme)) return;
    const modeChanged = next.mode !== theme.mode || next.forced !== theme.forced;
    theme = next;
    if (modeChanged) {
      look = lookOf(theme);
      if (page) rebuild(page, true);
      options.onSchemeChange?.(theme.mode);
    }
    // Tiles hold the background and grid colours too.
    tiles.invalidateAll();
    markBase();
    markOverlay();
  };
  const themeObserver = new MutationObserver(onTheme);
  themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
  const media = typeof win.matchMedia === 'function' ? [win.matchMedia('(forced-colors: active)'), win.matchMedia('(prefers-color-scheme: dark)')] : [];
  for (const m of media) m.addEventListener('change', onTheme);
  // Told of a new size just before the frame is painted, so it draws there and then: waiting for the next frame would
  // show the wiped canvas (black) for one.
  const resizeObserver = new ResizeObserver(() => {
    if (!resize()) return;
    if (raf !== 0) win.cancelAnimationFrame(raf);
    frame(now());
  });
  resizeObserver.observe(element);
  const fonts = doc.fonts;
  // A face arrived: the layout was measured from the font tables, so only the pixels change.
  const onFonts = (): void => {
    tiles.invalidateAll();
    markBase();
    markOverlay();
  };
  fonts?.addEventListener('loadingdone', onFonts);

  resize();

  /** Build these items again although they did not change. */
  const refresh = (ids: readonly string[]): void => {
    if (page === null) return;
    const boxes: Box[] = [];
    for (const id of ids) {
      const item = raw.get(id);
      const before = scenes.get(id);
      if (!item || !before || item.type === 'group') continue;
      const s = scene.build(item, placedOf.get(id), sceneCtx());
      if (!s) continue;
      scenes.set(id, s);
      index.set(id, s.aabb);
      boxes.push(before.aabb, s.aabb);
    }
    if (boxes.length === 0) return;
    reindex();
    invalidate(boxes);
    markOverlay();
  };

  // ---- the port ----
  const view: BoardView = {
    element,
    domLayer,
    setPage: (next, opts = {}) => {
      if (opts.grid !== undefined && opts.grid !== grid) {
        grid = opts.grid;
        tiles.invalidateAll();
        markBase();
      }
      if (opts.readOnly !== undefined) readOnly = opts.readOnly;
      const switched = page === null || page.id !== next.id;
      dropHeldPreview();
      if (switched) {
        input.cancelAll();
        selectTool.cancel();
        tiles.clear();
        index.clear();
        scenes = new Map();
        sourceOf = new Map();
        placedOf = new Map();
        unrouted.clear();
        arriving.clear();
        page = null;
        hoverId = null;
        selection = EMPTY_SELECTION;
      }
      const dirty = rebuild(next, false);
      if (switched) {
        level = null;
        const remembered = cameras.get(next.id);
        fitWaiting = null;
        openFitUntil = 0;
        // On a shared surface the camera is the surface's: a page never brings its own.
        if (shared !== undefined) camera = { ...camera };
        else if (remembered) camera = remembered;
        else {
          const box = fitBox('page');
          if (!sized()) fitWaiting = 'page';
          camera = box && sized() ? fitClear('page', box) : { x: size.width / 2, y: size.height / 2, scale: 1 };
          if (box !== null && sized()) openFitUntil = now() + OPEN_FIT_MS;
        }
        options.onSelectionChange?.(selection.ids);
        options.onCameraChange?.(camera);
        markBase();
      } else invalidate(dirty);
      setSel(selection);
      markOverlay();
    },
    page: () => page,
    camera: () => ({ ...camera }),
    size: () => ({ width: size.width, height: size.height }),
    setCamera: (next, opts = {}) => {
      if (opts.animate) animateTo(next);
      else {
        anim = null;
        // A shared surface sends every step of its own pans and zooms here, so each counts as part of a gesture.
        setCameraNow(next, shared !== undefined, shared !== undefined);
      }
      if (opts.now === true && raf !== 0) {
        win.cancelAnimationFrame(raf);
        frame(now());
      }
    },
    zoomBy: (factor, at) => animateTo(boardZoomBy(anim?.to ?? camera, factor, at ?? viewCenter(size))),
    fit: (what, clear) => doFit(what, clear),
    refitOpen,
    selection: () => selection.ids,
    setSelection: (ids) => setSel({ ids: normalizeIds(table, ids), scope: selection.scope }),
    setTool: (next) => {
      if (toolOwner !== null) input.cancelAll();
      tool = next;
      hoverId = null;
      hoverHandle = null;
      setCursor(idleCursor());
      markOverlay();
    },
    tool: () => (typeof tool === 'object' ? tool.id : tool),
    setEditing: (id) => {
      if (id === editing) return;
      if (id !== null && heldBack.has(id)) options.onReach?.([id]);
      const boxes: Box[] = [];
      if (editing !== null) pushBox(boxes, editing);
      if (id !== null) pushBox(boxes, id);
      editing = id;
      invalidate(boxes);
      markOverlay();
    },
    setReadOnly: (on) => {
      readOnly = on;
      if (on && toolOwner !== null) input.cancelAll();
      markOverlay();
    },
    setHeld,
    isHeld: (id) => heldBack.has(id),
    held: () => heldBack,
    reach: (ids) => {
      if (ids.some((id) => heldBack.has(id))) options.onReach?.(ids);
    },
    scheme: () => theme.mode,
    item: (id) => raw.get(id),
    itemFrame: (id) => scenes.get(id)?.frame,
    moving: (id) => !shown.duplicate && shown.frames.has(id),
    lineEnds: (id) => (previewScenes.get(id) ?? scenes.get(id))?.tips,
    labelBox: (id) => scenes.get(id)?.labelBox,
    linePath: (id) => {
      const hit = scenes.get(id)?.hit;
      return hit?.kind === 'line' ? hit.points : undefined;
    },
    inBox: (box) => boxSelect(table, reach, box, 'inside').filter((id) => raw.get(id)?.hidden !== true),
    hitTest: (screen) => hitAt(table, reach, toWorld(camera, screen), { scale: camera.scale, edgeOnly }),
    catches: (screen, event) => {
      if (tool === 'hand') return false;
      if (typeof tool === 'object' || toolOwner !== null) return true;
      const world = toWorld(camera, screen);
      const hit = hitAt(table, reach, world, { scale: camera.scale, edgeOnly });
      if (hit !== null && hit.part !== 'interior') return true;
      const kind = event !== undefined && 'pointerType' in event ? pointerKindOf(event.pointerType) : 'mouse';
      const at: BoardPointer = { id: 0, kind, button: 0, buttons: 1, screen, world, shift: false, alt: false, mod: false, pressure: 0.5, time: 0, coalesced: [] };
      if (selectTool.hover({ world, screen, kind, shift: false, alt: false, mod: false }).handle !== null) return true;
      for (const grab of grabs) if (grab.take(at, view) !== null) return true;
      return false;
    },
    toWorld: (screen) => toWorld(camera, screen),
    toScreen: (world) => toScreen(camera, world),
    requestOverlay: markOverlay,
    addGrab: (grab) => {
      grabs.add(grab);
      markOverlay();
      return () => {
        if (grabs.delete(grab)) markOverlay();
      };
    },
    previewItem: (item, keep = false) => {
      if (keep) {
        holdShown();
        return;
      }
      const boxes: Box[] = [];
      for (const id of hidden) pushBox(boxes, id);
      // Anything held from before is let go: its timer must not clear what is shown now.
      if (holdPreview !== null) clearTimeout(holdPreview);
      holdPreview = null;
      held = false;
      const built = item === null ? null : scene.build(item, placedOf.get(item.id), sceneCtx());
      hidden = new Set(built === null || item === null ? [] : [item.id]);
      previewScenes = new Map(built === null || item === null ? [] : [[item.id, built]]);
      previewOffset = null;
      shown = IDLE_PREVIEW;
      for (const id of hidden) pushBox(boxes, id);
      invalidate(boxes);
      markOverlay();
    },
    addOverlay: (draw) => {
      overlays.add(draw);
      markOverlay();
      return () => {
        if (overlays.delete(draw)) markOverlay();
      };
    },
    onFrame: (fn) => {
      frameWatchers.add(fn);
      return () => void frameWatchers.delete(fn);
    },
    refresh,
    mediaChanged: (rels) => {
      if (page === null || rels.length === 0) return;
      const wanted = new Set(rels);
      const boxes: Box[] = [];
      for (const item of raw.values()) {
        if ((item.type !== 'image' && item.type !== 'video') || !wanted.has(String((item as BoardItem & { src?: unknown }).src))) continue;
        pushBox(boxes, item.id);
      }
      invalidate(boxes);
      if (boxes.length > 0) markOverlay();
    },
    redraw: () => {
      if (page) rebuild(page, true);
      tiles.invalidateAll();
      markBase();
      markOverlay();
    },
    stats: (): BoardViewStats => ({
      frames: [...frameTimes],
      frameTotal,
      intervals: [...intervals],
      tiles: tiles.stats(),
      items: scenes.size,
      visible: index.query(visibleWorld(camera, size)).length,
      level: level ?? camera.scale,
      dpr,
    }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (raf !== 0) win.cancelAnimationFrame(raf);
      raf = 0;
      if (settleTimer !== null) clearTimeout(settleTimer);
      if (holdPreview !== null) clearTimeout(holdPreview);
      if (routeTimer !== null) clearTimeout(routeTimer);
      routeTimer = null;
      unrouted.clear();
      settleTimer = null;
      holdPreview = null;
      input.dispose();
      keys.dispose();
      themeObserver.disconnect();
      resizeObserver.disconnect();
      for (const m of media) m.removeEventListener('change', onTheme);
      fonts?.removeEventListener('loadingdone', onFonts);
      mapDraw.setHeld(new Set());
      tiles.clear();
      index.clear();
      scenes.clear();
      overlays.clear();
      frameWatchers.clear();
      if (shared !== undefined) setCursor(restCursor);
      element.remove();
    },
  };
  setCursor(idleCursor());
  return view;
};
