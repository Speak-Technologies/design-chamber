// Arrow keys move the selection by 1 board unit, 10 with Shift (requirement spec "Moving, arranging, editing"): the
// same commit a drag makes, so it saves and undoes the same way. Pure.

import type { Frame } from './geometry.ts';
import { moveFrame } from './transform.ts';
import type { SelectCommit } from './select-tool.ts';
import type { ItemTable } from './view-items.ts';

export const commitFromNudge = (table: ItemTable, ids: Iterable<string>, dx: number, dy: number): SelectCommit => {
  const starts = new Map<string, Frame>();
  const frames = new Map<string, Frame>();
  for (const id of ids) {
    const item = table.byId.get(id);
    if (!item) continue;
    starts.set(id, { ...item.frame });
    frames.set(id, moveFrame(item.frame, dx, dy));
  }
  return { kind: 'move', frames, starts, delta: { dx, dy } };
};
