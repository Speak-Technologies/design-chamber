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

const seams = new WeakMap<WallHandle, DrawingSeam>();
export const drawingSeamFor = (wall: WallHandle): DrawingSeam | undefined => seams.get(wall);
export const setDrawingSeam = (wall: WallHandle, seam: DrawingSeam | null): void => void (seam === null ? seams.delete(wall) : seams.set(wall, seam));
