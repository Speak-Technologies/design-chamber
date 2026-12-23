// The board camera (WB AD-13, requirement spec "Zoom, fit, minimap"): the wall's camera math from
// src/guest/camera.ts (`screen = world × scale + (x, y)`), clamped to the board's own limits, 5% to 800% and a pan
// range wide enough for the whole coordinate space. Pure; the view keeps one per board page.

import { screenToWorld, worldToScreen, type Camera } from '../../../guest/camera.ts';
import { pinchStep, type TouchPair } from '../wall-input.ts';
import { BOARD_CAMERA_PAN_MAX, BOARD_CAMERA_SCALE_MAX, BOARD_CAMERA_SCALE_MIN, WHEEL_ZOOM_RATE } from '../../../shared/limits.ts';
import type { Box, Point } from './geometry.ts';

export type { Camera };
export type ViewSize = { width: number; height: number };

export const BOARD_DEFAULT_CAMERA: Readonly<Camera> = Object.freeze({ x: 0, y: 0, scale: 1 });
/** Ctrl/Cmd+Plus and Minus, and the zoom menu's steps. */
export const BOARD_ZOOM_STEP = 1.25;
/** Screen px kept around a fit. */
export const BOARD_FIT_PADDING = 48;
/** The zoom menu's preset stops (requirement spec: 50, 100, 200%). */
export const BOARD_ZOOM_PRESETS: readonly number[] = Object.freeze([0.5, 1, 2]);

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export const clampBoardScale = (scale: number): number => (Number.isFinite(scale) && scale > 0 ? clamp(scale, BOARD_CAMERA_SCALE_MIN, BOARD_CAMERA_SCALE_MAX) : 1);

export const clampBoardCamera = (camera: Camera): Camera => ({
  x: Number.isFinite(camera.x) ? clamp(camera.x, -BOARD_CAMERA_PAN_MAX, BOARD_CAMERA_PAN_MAX) : 0,
  y: Number.isFinite(camera.y) ? clamp(camera.y, -BOARD_CAMERA_PAN_MAX, BOARD_CAMERA_PAN_MAX) : 0,
  scale: clampBoardScale(camera.scale),
});

export const toScreen = (camera: Camera, p: Point): Point => worldToScreen(camera, p);
export const toWorld = (camera: Camera, p: Point): Point => screenToWorld(camera, p);

/** A world box on screen, screen px. */
export const boxToScreen = (camera: Camera, box: Box): Box => ({ x: box.x * camera.scale + camera.x, y: box.y * camera.scale + camera.y, w: box.w * camera.scale, h: box.h * camera.scale });

/** The part of the board the view shows, board units. */
export const visibleWorld = (camera: Camera, view: ViewSize): Box => ({ x: -camera.x / camera.scale, y: -camera.y / camera.scale, w: view.width / camera.scale, h: view.height / camera.scale });

/** Zoom to `scale` keeping the board point under the screen point `at` still. */
export const boardZoomAt = (camera: Camera, scale: number, at: Point): Camera => {
  const next = clampBoardScale(scale);
  const world = screenToWorld(camera, at);
  return clampBoardCamera({ x: at.x - world.x * next, y: at.y - world.y * next, scale: next });
};

export const boardZoomBy = (camera: Camera, factor: number, at: Point): Camera => (Number.isFinite(factor) && factor > 0 ? boardZoomAt(camera, camera.scale * factor, at) : camera);

/** The most one wheel event changes the zoom: a mouse notch (100 or more px) is 1.2x. */
export const BOARD_WHEEL_STEP_MAX = 1.2;
const WHEEL_DELTA_MAX = Math.log(BOARD_WHEEL_STEP_MAX) / WHEEL_ZOOM_RATE;

/**
 * Ctrl/Cmd + wheel and the trackpad pinch (which Chrome sends as a Ctrl + wheel): zoom around the cursor. A pinch comes
 * as many small deltas and follows the fingers; a wheel notch is one big delta, held to `BOARD_WHEEL_STEP_MAX`.
 */
export const boardWheelZoom = (camera: Camera, deltaY: number, at: Point): Camera =>
  Number.isFinite(deltaY) ? boardZoomAt(camera, camera.scale * Math.exp(-clamp(deltaY, -WHEEL_DELTA_MAX, WHEEL_DELTA_MAX) * WHEEL_ZOOM_RATE), at) : camera;

/** Move by screen px. */
export const boardPanBy = (camera: Camera, dx: number, dy: number): Camera =>
  Number.isFinite(dx) && Number.isFinite(dy) ? clampBoardCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }) : camera;

/** A plain wheel pans; Shift turns a vertical wheel sideways (mice without a horizontal wheel). */
export const boardWheelPan = (camera: Camera, deltaX: number, deltaY: number, shift: boolean): Camera =>
  shift && deltaX === 0 ? boardPanBy(camera, -deltaY, 0) : boardPanBy(camera, -deltaX, -deltaY);

/** One move of a two-finger gesture: what was under the fingers stays under them. */
export const boardPinch = (camera: Camera, prev: TouchPair, next: TouchPair): Camera => {
  const step = pinchStep(prev, next);
  return boardZoomBy(boardPanBy(camera, step.dx, step.dy), step.factor, step.at);
};

/** A camera that shows `box` whole and centred, never above `maxScale`. An empty box keeps the camera centred on it at `maxScale`. */
export const fitBoardBox = (box: Box, view: ViewSize, options: { padding?: number; maxScale?: number } = {}): Camera => {
  const padding = Math.max(0, Math.min(options.padding ?? BOARD_FIT_PADDING, view.width / 4, view.height / 4));
  const maxScale = options.maxScale ?? 1;
  const availW = Math.max(1, view.width - padding * 2);
  const availH = Math.max(1, view.height - padding * 2);
  const fit = Math.min(availW / Math.max(1, box.w), availH / Math.max(1, box.h));
  const scale = clampBoardScale(Math.min(maxScale, fit));
  return clampBoardCamera({ x: view.width / 2 - (box.x + box.w / 2) * scale, y: view.height / 2 - (box.y + box.h / 2) * scale, scale });
};

/** The view's centre, the point keys and the zoom menu zoom around. */
export const viewCenter = (view: ViewSize): Point => ({ x: view.width / 2, y: view.height / 2 });

/** Whether two cameras draw the same picture (to skip a redraw). */
export const sameCamera = (a: Camera, b: Camera): boolean => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.scale - b.scale) < 1e-6;

/** How long the camera eases to where it was sent. */
export const CAMERA_ANIMATION_MS = 180;

/**
 * The camera part way from `from` to `to` at `t` (0..1), zooming in log space so the speed feels even, and keeping
 * the board point at the view's centre on the straight line between the two centres.
 */
export const lerpCamera = (from: Camera, to: Camera, t: number, view: ViewSize): Camera => {
  const k = clamp(t, 0, 1);
  if (k >= 1) return { ...to };
  const c = viewCenter(view);
  const a = screenToWorld(from, c);
  const b = screenToWorld(to, c);
  const scale = Math.exp(Math.log(from.scale) + (Math.log(to.scale) - Math.log(from.scale)) * k);
  const world = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  return { x: c.x - world.x * scale, y: c.y - world.y * scale, scale };
};

/** The zoom label, "100%". */
export const zoomLabel = (scale: number): string => `${Math.round(clampBoardScale(scale) * 100)}%`;
