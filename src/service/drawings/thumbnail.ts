// The drawings that lie over a canvas's thumbnail: the thumbnail is one screen, so only what the user drew over that
// screen's board on the wall shows (documentation/specs/rail-parity-and-canvas-tools.md, Part T, "Pictures").

import { createHash } from 'node:crypto';

import { ARTBOARD_LABEL_HEIGHT } from '../../shared/limits.ts';
import type { DesignJson, Viewport } from '../../shared/types.ts';
import { NO_CHOICES } from '../../shared/wall-rows.ts';
import { resolveWalls } from '../../shared/walls.ts';
import { readLayoutFile } from '../layout-file.ts';
import { placeWall } from '../wall-geometry.ts';
import { drawingsSvg, type WallDrawings } from './picture.ts';
import { readDrawingsFile } from './read.ts';

export type ThumbDrawings = {
  drawings: WallDrawings;
  /** The pictured screen on its wall, wall px. */
  region: WallDrawings['bounds'];
  /** Changes whenever what shows over the screen does, so the thumbnail is drawn again. */
  key: string;
};

/** Null when nothing is drawn over `screen` at `viewport` (or the drawings can't be read: the screen alone then). */
export const thumbDrawingsOf = async (dir: string, design: DesignJson, screen: string, viewport: Viewport): Promise<ThumbDrawings | null> => {
  if (design.kind !== 'canvas') return null;
  const read = await readDrawingsFile(dir);
  if (read.state !== 'ok') return null;
  const file = await readLayoutFile(dir).catch(() => null);
  const layout = file?.kind === 'read' && file.parsed.state === 'ok' ? file.parsed.layout : null;
  const placed = placeWall(design, layout, resolveWalls(design, layout).wallOf.get(screen), NO_CHOICES, read.file);
  const board = placed.placement.boards.find((one) => one.screen === screen && one.viewport === viewport.id);
  const drawn = placed.drawings;
  if (board === undefined || drawn === null) return null;
  const region = { x: board.box.x, y: board.box.y + ARTBOARD_LABEL_HEIGHT, width: viewport.width, height: viewport.height };
  const { bounds } = drawn;
  if (bounds.x >= region.x + region.width || bounds.x + bounds.width <= region.x || bounds.y >= region.y + region.height || bounds.y + bounds.height <= region.y) return null;
  return { drawings: drawn, region, key: createHash('sha256').update(drawingsSvg(drawn, new Map(), { scale: 1, region })).digest('hex') };
};
