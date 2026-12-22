// Cropping a picture (pure). A picture item's `crop` ({x, y, w, h} from 0 to 1) is the window on the whole picture
// that shows, and the item's box is that window on the board: so the whole picture's place follows from both, and
// changing the window keeps the picture's scale (the edges that do not move stay where they are).

import type { BoardItem, BoardOp } from '../../../../shared/board/schema.ts';
import type { Box } from '../geometry.ts';

/** The least width or height of the window, in board units. */
export const CROP_MIN = 16;
/** Board units an arrow key moves the window (Shift: ten times). */
const NUDGE = 4;

export type CropHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw' | 'move';

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The window as stored, whole when absent or out of range. */
const windowOf = (item: BoardItem): { x: number; y: number; w: number; h: number } => {
  const crop = typeof item.crop === 'object' && item.crop !== null ? (item.crop as Record<string, unknown>) : {};
  const w = num(crop.w, 1);
  const h = num(crop.h, 1);
  return w > 0 && h > 0 && w <= 1 && h <= 1 ? { x: num(crop.x, 0), y: num(crop.y, 0), w, h } : { x: 0, y: 0, w: 1, h: 1 };
};

/** Where the whole picture lies on the board. */
export const pictureExtent = (item: BoardItem): Box => {
  const c = windowOf(item);
  const box = { x: num(item.x, 0), y: num(item.y, 0), w: num(item.w, 0), h: num(item.h, 0) };
  const w = box.w / c.w;
  const h = box.h / c.h;
  return { x: box.x - c.x * w, y: box.y - c.y * h, w, h };
};

const round = (n: number): number => Math.round(n * 100) / 100;
const unit = (n: number): number => Math.round(n * 1e6) / 1e6;

/** The set that crops `item` to `window` (board units, inside `extent`); none when it is already that. */
export const cropOps = (item: BoardItem, extent: Box, window: Box): BoardOp[] => {
  if (extent.w <= 0 || extent.h <= 0) return [];
  const crop = { x: unit((window.x - extent.x) / extent.w), y: unit((window.y - extent.y) / extent.h), w: unit(window.w / extent.w), h: unit(window.h / extent.h) };
  const whole = crop.x <= 1e-6 && crop.y <= 1e-6 && crop.w >= 1 - 1e-6 && crop.h >= 1 - 1e-6;
  const box = { x: round(window.x), y: round(window.y), w: round(window.w), h: round(window.h) };
  const now = windowOf(item);
  const same = box.x === round(num(item.x, 0)) && box.y === round(num(item.y, 0)) && box.w === round(num(item.w, 0)) && box.h === round(num(item.h, 0)) && (whole ? item.crop === undefined || item.crop === null : unit(now.x) === crop.x && unit(now.y) === crop.y && unit(now.w) === crop.w && unit(now.h) === crop.h);
  if (same) return [];
  return [{ op: 'set', id: item.id, props: { ...box, crop: whole ? null : crop } }];
};

const clampBox = (box: Box, extent: Box): Box => {
  const w = Math.min(Math.max(CROP_MIN, box.w), extent.w);
  const h = Math.min(Math.max(CROP_MIN, box.h), extent.h);
  return { x: Math.min(Math.max(box.x, extent.x), extent.x + extent.w - w), y: Math.min(Math.max(box.y, extent.y), extent.y + extent.h - h), w, h };
};

/** The window after a drag of `handle` by (dx, dy) board units from `start`; `keep`: a corner keeps its shape. */
export const dragCrop = (start: Box, extent: Box, handle: CropHandle, dx: number, dy: number, keep: boolean): Box => {
  if (handle === 'move') return clampBox({ ...start, x: start.x + dx, y: start.y + dy }, extent);
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  const minX = extent.x;
  const minY = extent.y;
  const maxX = extent.x + extent.w;
  const maxY = extent.y + extent.h;
  if (handle.includes('w')) left = Math.min(Math.max(minX, start.x + dx), right - CROP_MIN);
  if (handle.includes('e')) right = Math.max(Math.min(maxX, right + dx), left + CROP_MIN);
  if (handle.includes('n')) top = Math.min(Math.max(minY, start.y + dy), bottom - CROP_MIN);
  if (handle.includes('s')) bottom = Math.max(Math.min(maxY, bottom + dy), top + CROP_MIN);
  if (keep && handle.length === 2 && start.h > 0) {
    // The shape of the window as it was: the side that moved less follows the other.
    const ratio = start.w / start.h;
    const w = right - left;
    const h = bottom - top;
    if (w / h > ratio) {
      const next = h * ratio;
      if (handle.includes('w')) left = right - next;
      else right = left + next;
    } else {
      const next = w / ratio;
      if (handle.includes('n')) top = bottom - next;
      else bottom = top + next;
    }
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
};

/** The window after an arrow key: moved (Shift: further), or with Alt its right or bottom edge moved. Null: not an arrow. */
export const nudgeCrop = (window: Box, extent: Box, key: string, shift: boolean, alt: boolean): Box | null => {
  const step = shift ? NUDGE * 10 : NUDGE;
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
  const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
  if (dx === 0 && dy === 0) return null;
  if (alt) return dragCrop(window, extent, dx !== 0 ? 'e' : 's', dx, dy, false);
  return dragCrop(window, extent, 'move', dx, dy, false);
};
