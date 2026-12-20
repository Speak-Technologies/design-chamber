// The colour picker's swatches (requirement spec "Colour palette"): exactly the guide's colours, in the guide's order,
// each in the rendering the board shows now. They are read from the look (`shared/board/scene/look.ts`), the one
// place the palette lives, so the picker, the canvas, the check and the exports never disagree. A board colour is
// content, not chrome (W-D5): the swatch shows the colour the item will be drawn with, whatever the host theme.

import { BOARD_COLOURS, BOARD_PALETTES, type BoardScheme } from '../../../shared/board/scene/look.ts';
import type { Palettes, Swatch } from './port.ts';

/** The words for a colour name: the name with a capital ("Terracotta"). */
export const colourLabel = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/** The block palette (stickies, shapes, sections) and the ink palette (text, lines) as the swatches of one scheme. */
export const palettesFor = (scheme: BoardScheme): Palettes => {
  const look = BOARD_PALETTES[scheme];
  const block = BOARD_COLOURS.block.map((name): Swatch => ({ name, label: colourLabel(name), css: look.block[name].fill }));
  const ink = BOARD_COLOURS.ink.map((name): Swatch => ({ name, label: colourLabel(name), css: look.ink[name] }));
  return { block, ink };
};
