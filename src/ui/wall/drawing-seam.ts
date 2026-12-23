// What the canvas's row and its drawings tell the features mounted before them (the ask bar): which drawings are picked,
// and where the bar's own state goes. A file of its own so the two features do not import each other.

import type { AskState } from '../components/ask-bar.ts';
import type { WallHandle } from './wall.ts';

export type DrawingSeam = {
  /** Ids of the picked drawings, for the ask. */
  picked: () => readonly string[];
  /** Pick none. */
  clear: () => void;
  /** The ask bar opened, closed, or holds an unsent message. */
  askChanged: (state: AskState) => void;
  /** The row's Ask button: the bar grows from it. */
  askButton: () => HTMLElement | null;
  /** Px of the wall's bottom the row covers. */
  rowHeight: () => number;
};

/** What Find needs of the drawings (feature-find.ts). There on a phone too, where drawings show and nothing changes them. */
export type DrawingFind = {
  /** Save what is not saved yet, so the file Find reads holds it. False when it could not be saved, or not in time. A field being typed in stays open. */
  flush: () => Promise<boolean>;
  /**
   * Show a drawing: its wall, the drawing picked, the wall panned so it is clear of what floats over it.
   * `cover`: the card that floats over the wall, as the browser measures it once the drawing is picked.
   */
  show: (wall: string, item: string, cover: () => DOMRect | null) => void;
  /** Let go of the drawing `show` picked, if it is still the one picked. */
  hide: () => void;
  /** Called when the drawings change, and when a save that had failed went through. Returns the way to stop. */
  onChange: (listener: () => void) => () => void;
};

const finds = new WeakMap<WallHandle, DrawingFind>();
export const drawingFindFor = (wall: WallHandle): DrawingFind | undefined => finds.get(wall);
export const setDrawingFind = (wall: WallHandle, find: DrawingFind | null): void => void (find === null ? finds.delete(wall) : finds.set(wall, find));

const seams = new WeakMap<WallHandle, DrawingSeam>();
export const drawingSeamFor = (wall: WallHandle): DrawingSeam | undefined => seams.get(wall);
export const setDrawingSeam = (wall: WallHandle, seam: DrawingSeam | null): void => void (seam === null ? seams.delete(wall) : seams.set(wall, seam));
