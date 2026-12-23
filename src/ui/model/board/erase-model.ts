// The Eraser's rules (requirement spec "Draw": erases whole strokes it touches, and with Alt part of one, never
// anything but drawn strokes). A session follows one drag: it collects the strokes the eraser's path touched (so the
// tool can mark them while the pointer is down) and at the end hands back ONE batch of operations, so one Undo brings
// back everything the drag erased. The hit tests, the cut and the ops are the shared ink code; this file decides what
// to ask of it. Pure.

import { splitStroke, eraseTargets, eraserRadius } from '../../../shared/board/ink/erase.ts';
import { eraseStrokeOps, strokeItem } from '../../../shared/board/ink/ops.ts';
import type { InkPoint, Pt } from '../../../shared/board/ink/points.ts';
import { readStroke } from '../../../shared/board/ink/stroke.ts';
import { freeId } from '../../../shared/board/ops.ts';
import { isBoardColor } from '../../../shared/board/parse.ts';
import type { BoardId, BoardItem, BoardOp } from '../../../shared/board/schema.ts';

export { eraserRadius };

/** The strokes under the eraser at one point (the hover mark, before anything is pressed). */
export const strokesAt = (items: readonly BoardItem[], at: Pt, radius: number): string[] => eraseTargets(items, [at], radius);

export type EraseSession = {
  /** The eraser moved (or pressed) at `at`; `part` is Alt held: cut strokes instead of taking them whole. */
  move: (at: Pt, radius: number, part: boolean) => void;
  /** The strokes taken whole so far, in the order they were touched. */
  marked: () => readonly string[];
  /** The strokes cut so far (part erase), and the pieces each now has. */
  cut: () => ReadonlyMap<string, readonly (readonly InkPoint[])[]>;
  /** Nothing was touched. */
  empty: () => boolean;
  /** One transaction: the removes, and for cut strokes the pieces that are left. Empty when nothing was touched. */
  ops: (page: BoardId, taken: (id: string) => boolean) => BoardOp[];
  /** What the drag did, in words for the undo step and the screen reader: "Erase drawing", "Erase 3 drawings". */
  label: () => string;
};

export const createEraseSession = (items: readonly BoardItem[]): EraseSession => {
  const marked: string[] = [];
  const markedSet = new Set<string>();
  const pieces = new Map<string, InkPoint[][]>();
  const byId = new Map<string, BoardItem>();
  for (const item of items) if (item.type === 'stroke') byId.set(item.id, item);
  let last: Pt | null = null;

  const markWhole = (ids: readonly string[]): void => {
    for (const id of ids) {
      if (markedSet.has(id)) continue;
      markedSet.add(id);
      marked.push(id);
      // A stroke taken whole is no longer a stroke to cut.
      pieces.delete(id);
    }
  };

  const cutAt = (at: Pt, radius: number): void => {
    for (const id of eraseTargets(items, [at], radius)) {
      if (markedSet.has(id)) continue;
      const item = byId.get(id);
      const g = item === undefined ? null : readStroke(item);
      if (g === null) continue;
      const now = pieces.get(id) ?? [g.points];
      const next = now.flatMap((piece) => splitStroke(piece, at, radius));
      pieces.set(id, next);
    }
  };

  return {
    move: (at, radius, part) => {
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
      // The path since the last move, so a quick drag that jumps over a thin line still touches it.
      const path = last === null ? [at] : [last, at];
      last = at;
      if (part) {
        // Cut at the end of the step and along it, so a fast stroke leaves no uncut gap.
        const steps = Math.max(1, Math.ceil(path.length > 1 ? Math.hypot(at.x - (path[0] as Pt).x, at.y - (path[0] as Pt).y) / Math.max(1, radius * 0.75) : 1));
        const from = path[0] as Pt;
        for (let i = 1; i <= steps; i += 1) cutAt({ x: from.x + ((at.x - from.x) * i) / steps, y: from.y + ((at.y - from.y) * i) / steps }, radius);
        return;
      }
      markWhole(eraseTargets(items, path, radius));
    },
    marked: () => marked,
    cut: () => pieces,
    empty: () => marked.length === 0 && pieces.size === 0,
    ops: (page, taken) => {
      const ops: BoardOp[] = eraseStrokeOps(marked);
      const used = new Set<string>();
      const free = (id: string): boolean => taken(id) || used.has(id);
      for (const [id, parts] of pieces) {
        const original = byId.get(id);
        if (original === undefined) continue;
        const g = readStroke(original);
        if (g === null) continue;
        // A stroke the cut did not change (the disc only grazed a gap) is left as it is.
        if (parts.length === 1 && parts[0]?.length === g.points.length && parts[0]?.every((p, i) => p.x === (g.points[i] as InkPoint).x && p.y === (g.points[i] as InkPoint).y)) continue;
        ops.push(...eraseStrokeOps([id]));
        const style = { brush: g.brush.id, ...(typeof g.color === 'string' && isBoardColor(g.color) ? { color: g.color } : {}), width: g.width };
        const section = typeof original.in === 'string' ? original.in : undefined;
        for (const part of parts) {
          const newId = freeId('st', free);
          used.add(newId);
          const item = strokeItem(newId, part, style, section);
          if (item !== null) ops.push({ op: 'add', page, item });
        }
      }
      return ops;
    },
    label: () => {
      const count = marked.length + pieces.size;
      return count <= 1 ? 'Erase drawing' : `Erase ${count} drawings`;
    },
  };
};
