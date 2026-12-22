// The wall's camera: the current pan/zoom, whether the user has moved it, the surface size (a
// ResizeObserver keeps it current), the fit rules and the page layout. It writes the transform
// and the zoom CSS variables, and tells the rest of the wall (through `hooks`) when the view
// changed. Page presentation has a fixed camera computed from the stage size instead.

import { DEFAULT_CAMERA, fitArea, fitBox, focusArtboard, zoomAt, type Camera } from '../../guest/camera.ts';
import { debounce } from '../components/dom.ts';
import { PRESENT_GUTTER, PRESENT_GUTTER_COMPACT, presentCamera } from '../model/present-model.ts';
import { currentDevice } from '../components/device.ts';
import { cameraAfterResize, floorHintFor, LABEL_TOUCH_REACH, surfaceChange, PAGE_GUTTER, PAGE_GUTTER_COMPACT, pageCamera, type SurfaceBox } from '../model/wall-model.ts';
import type { Late, WallContext } from './wall-context.ts';
import type { Board, Rect } from './wall-types.ts';

/** What the camera asks of the controllers built after it. */
export type CameraHooks = {
  /** The user moved the view: a card or hover outline anchored to the old one goes. */
  closePopover: () => void;
  clearHover: () => void;
  /** The bounds of everything on the wall, world px. */
  bounds: () => Rect;
  /** Page presentation: size the one frame for the new stage. */
  rebuildLayout: () => void;
  placeLabels: () => void;
  /** Fit or a zoom out stopped at the lowest zoom (`floorHintFor`): the hint says so. */
  atFloor: () => void;
  /** Which pins fold into a count depends on the zoom. */
  scaleChanged: (scale: number) => void;
  queueSync: () => void;
  /** A board is in the hand: a fit the resize asks for waits for `released`. */
  boardHeld: () => boolean;
};

/** Screen px of the wall that something covers: a drawer on the right, the rail's Tweaks sheet below. */
export type CoveredInsets = { right: number; bottom: number };

export type CameraController = {
  get: () => Camera;
  /** Replace the camera and apply it; `user` marks it as moved by the user (closes cards, stops auto-fit). */
  set: (next: Camera, user: boolean) => void;
  /** Write the current camera to the DOM and tell the host. */
  apply: () => void;
  /** The camera that fits everything (the fixed camera on a page). */
  fitView: () => Camera;
  /** Fit again unless the user moved the camera; says whether it did. Does not apply. */
  quietFit: () => boolean;
  /** Fit everything and forget that the user moved the camera. */
  fit: () => void;
  /** The held board was let go: does the fit a new width asked for meanwhile. */
  released: () => void;
  /** Page presentation: size the frame and place it for the current stage and view. */
  layoutPage: () => void;
  zoomAtCentre: (factor: number) => void;
  zoomReset: () => void;
  /** Centre an artboard in the wall. */
  focusBoard: (board: Board) => void;
  coveredInsets: () => CoveredInsets;
  /**
   * Catch the camera up with where the wall's top edge is right now, before a pointer or wheel point is read off the
   * surface. While the edge eases (a notice above the wall), the browser can measure it a little further on than the frame
   * the camera last followed; without this a zoom would turn about a point a few px off the pointer.
   */
  followSurface: () => void;
  /**
   * How far down, in px and in total, the camera has followed the wall's top edge. A point remembered in the surface's own
   * coordinates (where a drag was last) is that much lower on the surface's scale once the edge has moved under it.
   */
  followedY: () => number;
  /** Page presentation: the frame box and camera for the stage size, minus what covers it. */
  pageGeometry: () => ReturnType<typeof pageCamera>;
  dispose: () => void;
};

/** Screen px over the first row's frame that its label needs (22 px tall, 4 px above the frame). */
const TOP_LABEL_ROOM = 28;
const SETTLE_MS = 400;
const PAGE_RELAYOUT_MS = 100;

export const createCameraController = (ctx: WallContext, hooks: Late<CameraHooks>): CameraController => {
  const { options, pageMode } = ctx;
  let camera: Camera = options.initialCamera ?? { ...DEFAULT_CAMERA };
  let userMoved = options.initialCamera !== null;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const pageGutter = options.compact ? PAGE_GUTTER_COMPACT : PAGE_GUTTER;

  const coveredInsets = (): CoveredInsets => ({ right: options.coveredRight?.() ?? 0, bottom: options.coveredBottom?.() ?? 0 });

  const pageGeometry = (): ReturnType<typeof pageCamera> => {
    const insets = coveredInsets();
    // The stage fits the whole screen both ways (AD-10); a viewport the design lost keeps the last layout's room until Present moves on.
    const shown = ctx.present ? ctx.pageViewport() : null;
    if (shown) return presentCamera({ stageW: ctx.surfaceSize.w - insets.right, stageH: ctx.surfaceSize.h - insets.bottom, viewport: shown, gutter: options.compact ? PRESENT_GUTTER_COMPACT : PRESENT_GUTTER });
    return pageCamera({ stageW: ctx.surfaceSize.w - insets.right, stageH: ctx.surfaceSize.h - insets.bottom, frameW: ctx.pageViewport()?.width ?? null, gutter: pageGutter });
  };

  const apply = (): void => {
    const { surface } = ctx;
    ctx.world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    if (ctx.pinWorld) ctx.pinWorld.style.transform = ctx.world.style.transform;
    surface.style.setProperty('--dc-inv', String(1 / camera.scale));
    surface.style.setProperty('--dc-scale', String(camera.scale));
    surface.style.setProperty('--dc-grid', `${Math.max(8, 24 * camera.scale)}px`);
    surface.style.setProperty('--dc-grid-x', `${camera.x}px`);
    surface.style.setProperty('--dc-grid-y', `${camera.y}px`);
    surface.dataset.dense = camera.scale < 0.3 ? 'true' : 'false';
    hooks().placeLabels();
    hooks().scaleChanged(camera.scale);
    options.onScale(camera.scale);
    clearTimeout(settleTimer);
    // A page's camera follows the stage size, so there is nothing to remember.
    if (!pageMode) settleTimer = setTimeout(() => options.onCameraSettled(camera), SETTLE_MS);
    hooks().queueSync();
  };

  const set = (next: Camera, user: boolean): void => {
    const from = camera.scale;
    camera = next;
    if (user && !pageMode && floorHintFor({ kind: 'move', from, to: next.scale })) hooks().atFloor();
    if (user) {
      userMoved = true;
      hooks().closePopover();
      hooks().clearHover();
    }
    apply();
  };

  /** Fit everything on the wall; a page takes its fixed camera from the stage size. */
  const fitView = (): Camera => {
    if (pageMode) return pageGeometry().camera;
    const bounds = hooks().bounds();
    const insets = coveredInsets();
    const area = fitArea({ width: ctx.surfaceSize.w, height: ctx.surfaceSize.h - insets.bottom }, insets.right);
    const padding = options.compact ? 16 : area.padding;
    if (!(bounds.w > 0 && bounds.h > 0)) return { ...DEFAULT_CAMERA };
    // The first row's label is 22 px tall and sits above its frame at any zoom, so it needs about 26 px over the frame; the
    // rail's 16 px padding would clip the screen's ⋯ button. Make room at the top only (the width is what the rail is short of).
    // Under a finger the label's controls reach 22 px higher (a 44 px target), and that reach stays on the stage too.
    const labelRoom = Math.max(0, TOP_LABEL_ROOM + (currentDevice().coarse ? LABEL_TOUCH_REACH : 0) - padding);
    const fitted = fitBox({ x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h }, { width: area.width, height: area.height - labelRoom }, { padding });
    return labelRoom === 0 ? fitted : { ...fitted, y: fitted.y + labelRoom };
  };

  const layoutPage = (): void => {
    hooks().rebuildLayout();
    camera = fitView();
    apply();
  };

  const centre = (): { x: number; y: number } => ({ x: ctx.surfaceSize.w / 2, y: ctx.surfaceSize.h / 2 });

  // A page lays out at once on its first real size, then follows resizes after they settle.
  let pageSized = false;
  const layoutPageSoon = debounce(() => {
    if (!ctx.disposed) layoutPage();
  }, PAGE_RELAYOUT_MS);
  /** The last real size the wall had (and where its top was), for telling a height-only change from a new width. */
  let lastBox: SurfaceBox | null = null;
  /** The exact bottom edge with `lastBox`: an edge easing above the wall moves the top only. */
  let lastBottom = 0;
  let followedY = 0;
  /** A new width arrived while a board was in the hand: its fit is still to do. */
  let fitWaits = false;
  const follow = (): void => {
    const rect = ctx.surfaceRect();
    ctx.surfaceSize = { w: Math.round(rect.width), h: Math.round(rect.height) };
    if (ctx.surfaceSize.w === 0 || ctx.surfaceSize.h === 0) return;
    if (pageMode) {
      if (pageSized) layoutPageSoon();
      else {
        pageSized = true;
        layoutPage();
      }
      return;
    }
    // The exact top, not rounded: an eased edge moves by fractions of a pixel each frame and the view follows it to the fraction.
    const box: SurfaceBox = { w: ctx.surfaceSize.w, h: ctx.surfaceSize.h, top: rect.top };
    if (surfaceChange(lastBox, box) === 'height') followedY += box.top - (lastBox?.top ?? box.top);
    const held = hooks().boardHeld();
    if (held && lastBox !== null && surfaceChange(lastBox, box) === 'size') fitWaits = true;
    camera = { ...camera, ...cameraAfterResize({ camera, userMoved, held, before: lastBox, after: box, fit: fitView }) };
    lastBox = box;
    lastBottom = rect.bottom;
    apply();
  };
  const observer = new ResizeObserver(follow);
  observer.observe(ctx.surface);
  ctx.scope.add(() => observer.disconnect());

  const quietFit = (): boolean => {
    if (userMoved) return false;
    // The callers fit in the same task that docks, resizes or closes a drawer: the resize observer has not run yet.
    const rect = ctx.surfaceRect();
    if (rect.width > 0 && rect.height > 0) ctx.surfaceSize = { w: Math.round(rect.width), h: Math.round(rect.height) };
    camera = fitView();
    return true;
  };

  return {
    get: () => camera,
    set,
    apply,
    fitView,
    quietFit,
    released: () => {
      if (!fitWaits) return;
      fitWaits = false;
      if (quietFit()) apply();
    },
    fit: () => {
      userMoved = false;
      hooks().closePopover();
      const from = camera.scale;
      camera = fitView();
      apply();
      // Only on a stage that has its size: before that every fit lands on the floor and means nothing.
      const sized = ctx.surfaceSize.w > 0 && ctx.surfaceSize.h > 0;
      if (!pageMode && sized && floorHintFor({ kind: 'fit', from, to: camera.scale })) hooks().atFloor();
    },
    layoutPage,
    zoomAtCentre: (factor) => set(zoomAt(camera, camera.scale * factor, centre()), true),
    zoomReset: () => set(zoomAt(camera, 1, centre()), true),
    focusBoard: (board) => set(focusArtboard(board.art.cell, ctx.size(), { padding: options.compact ? 12 : 64 }), true),
    coveredInsets,
    followSurface: () => {
      if (pageMode || lastBox === null) return;
      const rect = ctx.surfaceRect();
      // Only the top edge moving with the bottom where it was (the edge easing); anything else waits for the resize observer.
      if (rect.top !== lastBox.top && Math.abs(rect.bottom - lastBottom) < 0.5 && Math.round(rect.width) === lastBox.w) follow();
    },
    followedY: () => followedY,
    pageGeometry,
    dispose: () => clearTimeout(settleTimer),
  };
};
