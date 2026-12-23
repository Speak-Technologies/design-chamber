// The shape menu (requirement spec "Shape menu"): a popover of every shape in the shared menu, in four groups, each tile
// drawn from the same outline the board draws (`shapeGeometry`), so what you pick is what you get. It serves two jobs:
// the Shapes tool on the toolbar (pick, then click or drag on the board) and swapping the selected shape's kind
// (`swapOps`, which keeps its text, colours and connectors). Keyboard: Tab into the tiles, arrow keys move between them
// (tile-picker.ts), Enter or Space picks, Escape closes and gives focus back to the button that opened it.

import { SHAPE_MENU } from '../../../shared/board/scene/shapes.ts';
import { pathData } from '../../../shared/board/scene/svg-backend.ts';
import { choiceOf, entryOf, groupedTiles, tilePath, TILE_KEYS, type MenuShape } from '../../model/board/shapes-menu-model.ts';
import type { PopoverHandle } from '../../components/kit.ts';
import { openTilePicker, svgPath, type PickerGroup } from './tile-picker.ts';

export type ShapesMenuOptions = {
  host: HTMLElement;
  anchor: HTMLElement;
  /** The shape in use (the tool's last pick, or the selected shape's kind): its tile is pressed. */
  current: MenuShape | null;
  coarse?: boolean;
  /** The letters named on the tiles (default: the whiteboard's). */
  keys?: Readonly<Record<string, string>>;
  onPick: (choice: MenuShape) => void;
  onClose?: () => void;
};

/** The groups with their tiles drawn. Exported so a test can check every tile has a name, a picture and a pick. */
export const shapeGroups = (current: MenuShape | null, keys: Readonly<Record<string, string>> = TILE_KEYS): PickerGroup[] => {
  const now = current === null ? null : entryOf(current).id;
  return groupedTiles().map((group) => ({
    id: group.id,
    label: group.label,
    tiles: group.tiles.map((entry) => ({
      id: entry.id,
      label: entry.label,
      ...(keys[entry.id] !== undefined ? { hint: keys[entry.id] as string } : {}),
      pressed: entry.id === now,
      draw: (svg, side) => svg.append(svgPath(pathData(tilePath(entry, side)), { fill: 'currentColor', 'fill-opacity': '0.14', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linejoin': 'round' })),
    })),
  }));
};

export const openShapesMenu = (options: ShapesMenuOptions): PopoverHandle =>
  openTilePicker({
    host: options.host,
    anchor: options.anchor,
    title: 'Shapes',
    groups: shapeGroups(options.current, options.keys),
    ...(options.coarse === true ? { coarse: true } : {}),
    onPick: (id) => {
      const entry = SHAPE_MENU.find((candidate) => candidate.id === id);
      if (entry !== undefined) options.onPick(choiceOf(entry));
    },
    ...(options.onClose ? { onClose: options.onClose } : {}),
  });
