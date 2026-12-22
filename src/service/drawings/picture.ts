// A wall's drawings as a picture (documentation/specs/rail-parity-and-canvas-tools.md, Part T, "Pictures"): the
// whiteboard's scene and SVG writer, in the light look (the pictures' wall is light). The writer is closed: text is
// escaped, there is no script or link, and no picture is loaded (an image item in the file draws as a plain box). Pure;
// the browser and font side is raster.ts.

import { boardModel } from '../../shared/board/check-rules.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import type { Scene } from '../../shared/board/scene/build.ts';
import { lightLook, overScreens } from '../../shared/board/scene/look.ts';
import { sceneToSvg } from '../../shared/board/scene/svg-backend.ts';
import { drawingsForWall } from '../../shared/drawings.ts';
import { BOARD_SCHEMA, WORLD_HALF } from '../../shared/limits.ts';

/** What is drawn on one wall: its scene and, in wall px, the box it fills. */
export type WallDrawings = { scene: Scene; bounds: { x: number; y: number; width: number; height: number } };

/**
 * The drawings of one wall, or null when there are none. The box is cut to the canvas's world, so one item the agent
 * put far away doesn't shrink every picture of the wall to a dot.
 */
export const wallDrawingsOf = (file: BoardFile | null, wall: string): WallDrawings | null => {
  const page = file === null ? null : drawingsForWall(file, wall);
  if (page === null || page.items.length === 0) return null;
  const scene = boardModel({ schema: BOARD_SCHEMA, pages: [page] }, overScreens(lightLook)).pages[0]?.scene;
  const bounds = scene?.bounds ?? null;
  if (scene === undefined || bounds === null) return null;
  const clamp = (value: number): number => Math.min(WORLD_HALF, Math.max(-WORLD_HALF, value));
  const x = clamp(bounds.x);
  const y = clamp(bounds.y);
  const width = clamp(bounds.x + bounds.w) - x;
  const height = clamp(bounds.y + bounds.h) - y;
  return width > 0 && height > 0 ? { scene, bounds: { x, y, width, height } } : null;
};

/** The part `region` (wall px) of the drawings, `scale` picture px per wall px. */
export const drawingsSvg = (drawings: WallDrawings, fonts: ReadonlyMap<string, string>, options: { scale: number; region?: WallDrawings['bounds'] }): string => {
  const region = options.region ?? drawings.bounds;
  return sceneToSvg(drawings.scene, new Map(), fonts, { region: { x: region.x, y: region.y, w: region.width, h: region.height }, scale: options.scale });
};
