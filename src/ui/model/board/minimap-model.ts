// The minimap (requirement spec "Zoom, fit, minimap": the whole board page small, with a frame for the visible area;
// click or drag to move there; on by default, as a button on a rail under 400 px). Pure: where boxes land on the
// map and where a click on the map sends the camera. The drawing is `whiteboard/minimap.ts`.

import { clampBoardCamera, type Camera, type ViewSize } from './camera.ts';
import { unionBox, type Box, type Point } from './geometry.ts';

/** The share of the map kept empty around what is shown, so a box at the edge is not cut by the border. */
export const MAP_PAD = 0.06;

export type MapSize = { w: number; h: number };

/** How board units become map pixels: `screen = world × scale + (ox, oy)`. */
export type MapPlan = { scale: number; ox: number; oy: number; size: MapSize };

/**
 * A plan that shows the content and the view together (the frame is never off the map, even panned far from the
 * items), centred, with the board's proportions. No content: the view alone.
 */
export const planMinimap = (content: Box | null, visible: Box, size: MapSize): MapPlan => {
  const w = Math.max(1, size.w);
  const h = Math.max(1, size.h);
  const all = content === null ? visible : (unionBox([content, visible]) ?? visible);
  const padX = Math.max(1, all.w) * MAP_PAD;
  const padY = Math.max(1, all.h) * MAP_PAD;
  const worldW = Math.max(1, all.w) + padX * 2;
  const worldH = Math.max(1, all.h) + padY * 2;
  const scale = Math.min(w / worldW, h / worldH);
  return { scale, ox: (w - worldW * scale) / 2 - (all.x - padX) * scale, oy: (h - worldH * scale) / 2 - (all.y - padY) * scale, size: { w, h } };
};

export const boxToMap = (plan: MapPlan, box: Box): Box => ({ x: box.x * plan.scale + plan.ox, y: box.y * plan.scale + plan.oy, w: box.w * plan.scale, h: box.h * plan.scale });

/** The board point under a point of the map. */
export const mapToWorld = (plan: MapPlan, p: Point): Point => ({ x: (p.x - plan.ox) / plan.scale, y: (p.y - plan.oy) / plan.scale });

/** The camera that puts a board point in the middle of the view, at the zoom it has. */
export const cameraCenteredOn = (camera: Camera, view: ViewSize, world: Point): Camera => clampBoardCamera({ x: view.width / 2 - world.x * camera.scale, y: view.height / 2 - world.y * camera.scale, scale: camera.scale });

/** The smallest a box is drawn, so a tiny item on a big board still shows as a mark. */
export const MARK_MIN_PX = 2;

/** An item's box on the map, never smaller than a mark. */
export const markOf = (plan: MapPlan, box: Box): Box => {
  const b = boxToMap(plan, box);
  return { x: b.x, y: b.y, w: Math.max(MARK_MIN_PX, b.w), h: Math.max(MARK_MIN_PX, b.h) };
};

export type MapKeyAction = { kind: 'pan'; dx: number; dy: number } | { kind: 'zoom'; factor: number } | { kind: 'fit' };

/**
 * What a key does while the map has focus: the arrows pan the view by a fifth of it (Shift: half), plus and minus
 * zoom, Home fits the page. `dx` and `dy` are screen pixels the camera moves by (the board moves the other way).
 */
export const mapKey = (key: string, shift: boolean, view: ViewSize): MapKeyAction | null => {
  const step = shift ? 0.5 : 0.2;
  switch (key) {
    case 'ArrowLeft':
      return { kind: 'pan', dx: view.width * step, dy: 0 };
    case 'ArrowRight':
      return { kind: 'pan', dx: -view.width * step, dy: 0 };
    case 'ArrowUp':
      return { kind: 'pan', dx: 0, dy: view.height * step };
    case 'ArrowDown':
      return { kind: 'pan', dx: 0, dy: -view.height * step };
    case '+':
    case '=':
      return { kind: 'zoom', factor: 1.25 };
    case '-':
    case '_':
      return { kind: 'zoom', factor: 0.8 };
    case 'Home':
      return { kind: 'fit' };
    default:
      return null;
  }
};

export type MapDefaults = { /** There is a minimap on this layout at all. */ available: boolean; /** It starts open. */ on: boolean };

/** The page and the rail of a computer or tablet open with it on (a narrow rail as a button), the phone has none. */
export const mapDefaults = (layout: 'page' | 'rail' | 'phone'): MapDefaults => (layout === 'page' ? { available: true, on: true } : layout === 'rail' ? { available: true, on: true } : { available: false, on: false });

/**
 * Whether the map is open. `visit` is what was pressed since the board opened; before that a narrow rail shows only the
 * button, and a wider one does what was kept (`wanted`).
 */
export const mapShown = (input: { startsClosed: boolean; wanted: boolean; visit: boolean | null }): boolean => input.visit ?? (input.startsClosed ? false : input.wanted);

export const MAP_NAME = 'Minimap';
export const mapToggleLabel = (on: boolean): string => (on ? 'Hide minimap' : 'Show minimap');
export const MAP_HELP = 'Minimap. Click or drag to move the view. Arrow keys move it, plus and minus zoom, Home fits the page.';
/** The shortcut as a tooltip and `aria-keyshortcuts` say it. */
export const MAP_SHORTCUT = { tooltip: 'Ctrl+Shift+M', aria: 'Control+Shift+M' } as const;

/** What a screen reader hears when the map opens or closes. */
export const mapAnnounce = (on: boolean): string => (on ? 'Minimap shown.' : 'Minimap hidden.');

/** The storage key that remembers whether the minimap is on, per layout (the rail and the page differ). */
export const mapStorageKey = (layout: 'page' | 'rail' | 'phone'): string => `board-minimap:${layout}`;
