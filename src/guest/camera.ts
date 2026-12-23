// Pure wall math (docs/SPEC.md §8.2): camera transforms, zoom around a point, fit, and the
// auto-grid layout (rows = screens or direction groups, columns = viewports). Ported in spirit from
// design-canvas `viewer-client/src/canvas-controller.js` (zoomTo / wheel zoom / pan), rewritten
// as plain functions over an explicit camera so the page and tests share one implementation.
//
// Coordinates: "world" = wall px (artboards are laid out in it); "screen" = px inside the wall
// element. screen = world × scale + (x, y).

import {
  CAMERA_PAN_MAX,
  CAMERA_SCALE_MAX,
  CAMERA_SCALE_MIN,
  WHEEL_ZOOM_RATE,
} from '../shared/limits.ts';
import { artboardBox, unionBoxes, type Box, type WallArtboard } from '../shared/wall-spacing.ts';

// The wall geometry types, `unionBoxes` and `artboardBox` live in `src/shared/wall-spacing.ts` (the service lays a wall out
// the same way); these names stay here so every importer keeps working.
export {
  artboardBox,
  unionBoxes,
  type Box,
  type WallArtboard,
  type WallDirectionRow,
  type WallFlowRow,
  type WallGhost,
  type WallLayout,
  type WallRow,
  type WallRowGroupRow,
  type WallScreen,
} from '../shared/wall-spacing.ts';

export type Camera = { x: number; y: number; scale: number };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export const DEFAULT_CAMERA: Readonly<Camera> = Object.freeze({ x: 0, y: 0, scale: 1 });
/** Step for the `+` / `−` buttons and keys. */
export const ZOOM_STEP = 1.25;
/** Screen px kept around content by `fitAll` / `focusArtboard`. */
export const FIT_PADDING = 48;
/** Narrowest uncovered wall a fit aims at; below it, fit uses the whole wall (KI-4). */
export const FIT_MIN_WIDTH = 240;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Fit may go below the zoom floor (`CAMERA_SCALE_MIN`), so a tall canvas in a narrow rail is still shown whole. */
export const CAMERA_FIT_SCALE_MIN = 0.01;

export const clampScale = (scale: number): number =>
  Number.isFinite(scale) ? clamp(scale, CAMERA_FIT_SCALE_MIN, CAMERA_SCALE_MAX) : DEFAULT_CAMERA.scale;

export const clampCamera = (camera: Camera): Camera => ({
  x: Number.isFinite(camera.x) ? clamp(camera.x, -CAMERA_PAN_MAX, CAMERA_PAN_MAX) : 0,
  y: Number.isFinite(camera.y) ? clamp(camera.y, -CAMERA_PAN_MAX, CAMERA_PAN_MAX) : 0,
  scale: clampScale(camera.scale),
});

export const worldToScreen = (camera: Camera, point: Point): Point => ({
  x: point.x * camera.scale + camera.x,
  y: point.y * camera.scale + camera.y,
});

export const screenToWorld = (camera: Camera, point: Point): Point => ({
  x: (point.x - camera.x) / camera.scale,
  y: (point.y - camera.y) / camera.scale,
});

/** Zoom to `scale` (clamped) keeping the world point under the screen `point` fixed. Zooming stops at the floor, or where a Fit below it left the wall. */
export const zoomAt = (camera: Camera, scale: number, point: Point): Camera => {
  const next = Math.max(Math.min(CAMERA_SCALE_MIN, camera.scale), clampScale(scale));
  const world = screenToWorld(camera, point);
  return clampCamera({ x: point.x - world.x * next, y: point.y - world.y * next, scale: next });
};

/** Multiply the scale by `factor` around `point` (`ZOOM_STEP` / `1 / ZOOM_STEP` for the buttons). */
export const zoomBy = (camera: Camera, factor: number, point: Point): Camera => zoomAt(camera, camera.scale * factor, point);

/** Ctrl/⌘ + wheel or pinch: `scale *= exp(-deltaY × WHEEL_ZOOM_RATE)` around the cursor. */
export const wheelZoom = (camera: Camera, deltaY: number, point: Point): Camera =>
  Number.isFinite(deltaY) ? zoomAt(camera, camera.scale * Math.exp(-deltaY * WHEEL_ZOOM_RATE), point) : camera;

/** Move the wall by screen px (drag deltas; wheel pans pass `-deltaX, -deltaY`). */
export const panBy = (camera: Camera, dx: number, dy: number): Camera =>
  Number.isFinite(dx) && Number.isFinite(dy) ? clampCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }) : camera;

export type FitOptions = { padding?: number; maxScale?: number };

/** Camera that shows `box` whole and centred in `viewport`, never above `maxScale` (default 100 %). */
export const fitBox = (box: Box, viewport: Size, options: FitOptions = {}): Camera => {
  const padding = options.padding ?? FIT_PADDING;
  const maxScale = options.maxScale ?? 1;
  const availableWidth = Math.max(1, viewport.width - padding * 2);
  const availableHeight = Math.max(1, viewport.height - padding * 2);
  const fit = Math.min(availableWidth / Math.max(1, box.width), availableHeight / Math.max(1, box.height));
  const scale = clampScale(Math.min(maxScale, fit));
  return clampCamera({
    x: viewport.width / 2 - (box.x + box.width / 2) * scale,
    y: viewport.height / 2 - (box.y + box.height / 2) * scale,
    scale,
  });
};

/**
 * The part of the wall a fit should fill: the wall minus what a drawer laid over its right edge
 * covers, unless that leaves less than `minWidth` — then the whole wall (a near-zero zoom into a
 * sliver helps nobody). Padding shrinks with a narrow area so the content keeps the room.
 */
export const fitArea = (wall: Size, coveredRight: number, minWidth: number = FIT_MIN_WIDTH): Size & { padding: number } => {
  const visible = wall.width - Math.max(0, coveredRight);
  const width = visible >= minWidth ? visible : wall.width;
  return { width, height: wall.height, padding: width < 480 ? 24 : 56 };
};

/** Fit every box (artboards with their labels). No boxes → the default camera. */
export const fitAll = (boxes: readonly Box[], viewport: Size, options?: FitOptions): Camera => {
  const bounds = unionBoxes(boxes);
  return bounds ? fitBox(bounds, viewport, options) : { ...DEFAULT_CAMERA };
};

/** Double-click a label: fit that artboard (label included), up to 100 %. */
export const focusArtboard = (artboard: WallArtboard, viewport: Size, options?: FitOptions): Camera =>
  fitBox(artboardBox(artboard), viewport, options);

// ---- Auto-grid layout ----

// `LayoutOptions` and `layoutWall` live in `src/shared/wall-spacing.ts` with the rest of the wall geometry (the service lays
// a wall out the same way); re-exported so every importer keeps working.
export { layoutWall, type LayoutOptions } from '../shared/wall-spacing.ts';

/** Whether a world box is on screen, with `margin` × the viewport size around it (frame budget, §8.4). */
export const isBoxVisible = (camera: Camera, box: Box, viewport: Size, margin = 0): boolean => {
  const topLeft = worldToScreen(camera, { x: box.x, y: box.y });
  const width = box.width * camera.scale;
  const height = box.height * camera.scale;
  const mx = viewport.width * margin;
  const my = viewport.height * margin;
  return topLeft.x + width >= -mx && topLeft.x <= viewport.width + mx && topLeft.y + height >= -my && topLeft.y <= viewport.height + my;
};
