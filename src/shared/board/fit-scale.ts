// The size a board export makes a picture at, pure and shared: the export service draws with it and the export sheet
// shows the same numbers before the export starts.

import type { Rect } from '../types.ts';

/**
 * The scale a region is drawn at: `wanted`, lowered until the picture is within the side and pixel caps. The size is
 * rounded as the SVG writer rounds it.
 */
export const fitScale = (region: Pick<Rect, 'w' | 'h'>, wanted: number, caps: { side: number; pixels: number }): { scale: number; width: number; height: number } => {
  let scale = Math.min(wanted, caps.side / region.w, caps.side / region.h, Math.sqrt(caps.pixels / (region.w * region.h)));
  const at = (s: number): { width: number; height: number } => ({ width: Math.max(1, Math.round(region.w * s)), height: Math.max(1, Math.round(region.h * s)) });
  let size = at(scale);
  // A strip thinner than a pixel is still one pixel wide: the loop is bounded, and the caps hold at any size it ends on.
  for (let steps = 0; steps < 200 && (size.width > caps.side || size.height > caps.side || size.width * size.height > caps.pixels); steps += 1) {
    scale *= 0.995;
    size = at(scale);
  }
  return { scale, ...size };
};
