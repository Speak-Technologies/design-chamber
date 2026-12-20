// The board's grid (requirement spec: "Grid off, dots, or lines per board"; it fades as you zoom out): drawn under
// the tiles on every static-layer frame. Dots come from a small pattern tile, so a full screen of them is one fill.
// The step grows by 5 when it would sit closer than 12 px on screen. Colour: the host's `--oc-border`.

import type { Camera } from '../../model/board/camera.ts';
import type { BoardGrid } from '../../../shared/board/schema.ts';

/** Board units between grid points (also the snap step). */
export const GRID_STEP = 24;
const MIN_SCREEN_STEP = 12;

/** The step on screen (px) and its fade (0..1): a step that just reached the minimum is faint, then strengthens. */
export const gridStep = (scale: number): { step: number; alpha: number } => {
  let step = GRID_STEP;
  while (step * scale < MIN_SCREEN_STEP && step < 1e7) step *= 5;
  const px = step * scale;
  const alpha = Math.max(0.25, Math.min(1, (px - MIN_SCREEN_STEP) / (MIN_SCREEN_STEP * 2) + 0.25));
  return { step: px, alpha };
};

type DotPattern = { key: string; pattern: CanvasPattern; cell: number };
let dots: DotPattern | null = null;

const dotPattern = (ctx: CanvasRenderingContext2D, color: string, dpr: number, stepDevice: number): DotPattern | null => {
  const cell = Math.max(4, Math.round(stepDevice));
  const key = `${color}|${dpr}|${cell}`;
  if (dots?.key === key) return dots;
  const tile = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(cell, cell) : Object.assign(document.createElement('canvas'), { width: cell, height: cell });
  const c = tile.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!c) return null;
  const r = Math.max(1, dpr);
  c.fillStyle = color;
  c.beginPath();
  c.arc(r, r, r * 0.75, 0, Math.PI * 2);
  c.fill();
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return null;
  dots = { key, pattern, cell };
  return dots;
};

/** Paint the grid over `rect` (device px) of a surface that shows the board through `camera`. */
export const drawGrid = (ctx: CanvasRenderingContext2D, camera: Camera, dpr: number, rect: { x: number; y: number; w: number; h: number }, kind: BoardGrid, color: string): void => {
  if (kind === 'none') return;
  const { step, alpha } = gridStep(camera.scale);
  const stepDevice = step * dpr;
  // Grid origin on the surface: board point 0,0.
  const ox = camera.x * dpr;
  const oy = camera.y * dpr;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (kind === 'dots') {
    const p = dotPattern(ctx, color, dpr, stepDevice);
    if (p) {
      const k = stepDevice / p.cell;
      const r = Math.max(1, dpr);
      p.pattern.setTransform(new DOMMatrix([k, 0, 0, k, (ox % stepDevice) - r * k, (oy % stepDevice) - r * k]));
      ctx.fillStyle = p.pattern;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
  } else {
    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const firstX = rect.x + ((((ox - rect.x) % stepDevice) + stepDevice) % stepDevice);
    const firstY = rect.y + ((((oy - rect.y) % stepDevice) + stepDevice) % stepDevice);
    for (let x = firstX; x <= rect.x + rect.w; x += stepDevice) {
      const at = Math.round(x) + 0.5;
      ctx.moveTo(at, rect.y);
      ctx.lineTo(at, rect.y + rect.h);
    }
    for (let y = firstY; y <= rect.y + rect.h; y += stepDevice) {
      const at = Math.round(y) + 0.5;
      ctx.moveTo(rect.x, at);
      ctx.lineTo(rect.x + rect.w, at);
    }
    ctx.stroke();
  }
  ctx.restore();
};
