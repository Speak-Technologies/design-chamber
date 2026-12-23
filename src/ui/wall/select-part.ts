// Find a part of a board by its path and select it, the way a press on the board would (the Layers panel's rows, and the check
// markers). Read only: it asks the frame where the element is, scrolls it into view and clicks a point that really hits it.

import { probePoints, sameBox } from '../model/layers-model.ts';
import { hitAt, rectOf, scrolled } from './frame-probe.ts';
import type { WallHandle, WallPick } from './wall.ts';
import type { Board } from './wall-types.ts';

/** `missing`: it is not there (or the frame did not answer). `covered`: something else is on top of every point of it. `null`: the press led to no pick. */
export type PartSelection = WallPick | 'missing' | 'covered' | null;

/** How long the press has to become a pick. */
const PICK_WAIT_MS = 2500;

export const selectPart = async (wall: Pick<WallHandle, 'onPick' | 'clickAt'>, board: Board, part: { selector: string; tag: string }): Promise<PartSelection> => {
  let rect = await rectOf(board, part.selector, part.tag);
  if (rect === null) return 'missing';
  // A page, and a screen taller than its artboard, scroll in their frame: bring the part into view before pointing at it.
  if (rect.y < board.scroll.y || rect.y + Math.min(rect.h, 40) > board.scroll.y + board.art.rect.h) {
    board.main.post({ type: 'scroll-to', x: 0, y: Math.max(0, rect.y - 80) });
    await scrolled(board);
    rect = (await rectOf(board, part.selector, part.tag)) ?? rect;
  }
  for (const point of probePoints(rect)) {
    const frame = { x: point.x - board.scroll.x, y: point.y - board.scroll.y };
    if (frame.x < 0 || frame.y < 0 || frame.x > board.art.rect.w || frame.y > board.art.rect.h) continue;
    const hit = await hitAt(board, frame);
    if (hit === null || !sameBox(hit.rect, rect)) continue;
    return await new Promise<WallPick | null>((resolve) => {
      const offPick = wall.onPick((pick) => {
        window.clearTimeout(timer);
        offPick();
        resolve(pick);
      });
      const timer = window.setTimeout(() => {
        offPick();
        resolve(null);
      }, PICK_WAIT_MS);
      wall.clickAt(board, frame);
    });
  }
  return 'covered';
};
