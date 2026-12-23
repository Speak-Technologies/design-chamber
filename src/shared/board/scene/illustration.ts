// An illustration as scene primitives (WP-W7): the agent's vector drawing stretched into the item's box. What comes
// out is path commands, a fill and a stroke, nothing else, so the canvas, thumbnails, exports and check pictures draw
// the same thing and no markup, reference or script from the file can reach any of them.

import { isObject, own } from '../parse.ts';
import { illustrationArt, VECTOR_WIDTH_MAX } from '../vector.ts';
import type { BoardColor, BoardItem } from '../schema.ts';
import type { Paint, SceneLook, ScenePrim } from './build.ts';
import { BLOCK_COLOURS } from './look.ts';
import type { Box, PathCommand } from './shapes.ts';

/** `overhang`: how far a line reaches past the item's box, for the bounds that are redrawn. */
export type IllustrationPrims = { prims: ScenePrim[]; overhang: number } | { message: string };

/** Shown instead of a drawing with a path that can't be read or one over a limit. */
export const ILLUSTRATION_BROKEN = 'This drawing is broken or too detailed to show.';
export const ILLUSTRATION_EMPTY = 'This drawing has nothing to show.';
export const ILLUSTRATION_HIDDEN = 'Every layer of this drawing is hidden.';

/** A fill takes the block colour of its name (the softer one); everything else, and every line, takes the ink. */
const fillPaint = (look: SceneLook, color: BoardColor): Paint => look.paint(color, (BLOCK_COLOURS as readonly string[]).includes(color) ? 'shape' : 'text');

const allHidden = (item: BoardItem): boolean => {
  const layers = own(item, 'layers');
  return Array.isArray(layers) && layers.length > 0 && layers.every((layer) => isObject(layer) && own(layer, 'visible') === false);
};

export const illustrationPrims = (item: BoardItem, frame: Box, look: SceneLook): IllustrationPrims => {
  const art = illustrationArt(item);
  if (art.problems.length > 0) return { message: ILLUSTRATION_BROKEN };
  const from = art.box;
  if (from === null) return { message: allHidden(item) ? ILLUSTRATION_HIDDEN : ILLUSTRATION_EMPTY };
  const sx = frame.w / from.w;
  const sy = frame.h / from.h;
  const line = Math.sqrt(sx * sy);
  const prims = art.shapes.map((shape): ScenePrim => {
    const commands = shape.commands.map((command): PathCommand => {
      const moved: (string | number)[] = [command[0]];
      for (let n = 1; n < command.length; n += 2) moved.push(frame.x + ((command[n] as number) - from.x) * sx, frame.y + ((command[n + 1] as number) - from.y) * sy);
      return moved as unknown as PathCommand;
    });
    return {
      kind: 'path',
      commands,
      ...(shape.fill === undefined ? {} : { fill: fillPaint(look, shape.fill) }),
      ...(shape.stroke === undefined ? {} : { stroke: { paint: look.paint(shape.stroke, 'line'), width: Math.min(VECTOR_WIDTH_MAX, shape.width * line) } }),
    };
  });
  return { prims, overhang: Math.min(VECTOR_WIDTH_MAX, art.overhang * 2 * line) / 2 };
};
