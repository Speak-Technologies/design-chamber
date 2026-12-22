// The undo and redo stack of one open board (whiteboard technical AD-10). Pure: it holds transactions and decides
// which survive someone else's change; applying them is the doc's job (`doc.ts`), through the same save and merge
// path as any edit.
//
// An entry is one user action: the ops that did it, the ops that take it back, and the entities it touched. When a
// change that is not the user's lands, `prune` drops every entry that touched a changed entity and every older entry
// that shares an entity with a dropped one, so undoing an old step never jumps over a dropped one on the same item
// and never takes back the agent's work.

import { opEntities } from '../../shared/board/ops.ts';
import type { BoardOp, EntityKey } from '../../shared/board/schema.ts';
import { BOARD_UNDO_KEEP, BOARD_UNDO_STEPS } from '../../shared/limits.ts';

export type UndoEntry = { label: string; forward: BoardOp[]; inverse: BoardOp[]; touched: Set<EntityKey> };

export type UndoStack = {
  /** A new user action: it goes on top and the redo list is emptied. */
  push(entry: UndoEntry): void;
  /** More of the newest step: one Undo takes both back. */
  join(entry: UndoEntry): void;
  /** The newest step to undo, taken off the stack, or null. */
  takeUndo(): UndoEntry | null;
  /** The newest step to undo, left where it is, or null. */
  peekUndo(): UndoEntry | null;
  /** The next step to redo, left where it is, or null. */
  peekRedo(): UndoEntry | null;
  /** The next step to redo, taken off the list, or null. */
  takeRedo(): UndoEntry | null;
  /** After an undo ran: the step that redoes it. */
  pushRedo(entry: UndoEntry): void;
  /** After a redo ran: the step that undoes it again (the redo list is kept). */
  pushUndone(entry: UndoEntry): void;
  /** Drops what someone else's change made unsafe to undo or redo; true when anything was dropped. */
  prune(changed: ReadonlySet<EntityKey>): boolean;
  /** Rewrites every entry's ops (an id of the user's was given a new name by the merge). */
  rewrite(map: (op: BoardOp) => BoardOp): void;
  clear(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  sizes(): { undo: number; redo: number };
};

/** The entities a list of ops touches. */
export const touchedBy = (...lists: readonly (readonly BoardOp[])[]): Set<EntityKey> => {
  const out = new Set<EntityKey>();
  for (const ops of lists) for (const op of ops) for (const entity of opEntities(op)) out.add(entity);
  return out;
};

const meets = (touched: ReadonlySet<EntityKey>, dead: ReadonlySet<EntityKey>): boolean => {
  for (const entity of touched) if (dead.has(entity)) return true;
  return false;
};

/** Walks `entries` from the one that would run first; keeps those that share nothing with the changed set or a dropped entry. */
const keepSafe = (entries: readonly UndoEntry[], changed: ReadonlySet<EntityKey>): UndoEntry[] => {
  const dead = new Set<EntityKey>(changed);
  const kept: UndoEntry[] = [];
  for (const entry of entries) {
    if (meets(entry.touched, dead)) for (const entity of entry.touched) dead.add(entity);
    else kept.push(entry);
  }
  return kept;
};

export const createUndoStack = (): UndoStack => {
  /** Oldest first. */
  let undo: UndoEntry[] = [];
  /** The next to redo is last. */
  let redo: UndoEntry[] = [];

  const trim = (): void => {
    if (undo.length > BOARD_UNDO_KEEP) undo = undo.slice(undo.length - BOARD_UNDO_STEPS);
  };

  return {
    push: (entry) => {
      undo.push(entry);
      redo = [];
      trim();
    },
    join: (entry) => {
      const top = undo.pop();
      undo.push(
        top === undefined
          ? entry
          : { label: top.label, forward: [...top.forward, ...entry.forward], inverse: [...entry.inverse, ...top.inverse], touched: new Set([...top.touched, ...entry.touched]) },
      );
      redo = [];
      trim();
    },
    takeUndo: () => undo.pop() ?? null,
    peekUndo: () => undo[undo.length - 1] ?? null,
    peekRedo: () => redo[redo.length - 1] ?? null,
    takeRedo: () => redo.pop() ?? null,
    pushRedo: (entry) => {
      redo.push(entry);
    },
    pushUndone: (entry) => {
      undo.push(entry);
      trim();
    },
    prune: (changed) => {
      if (changed.size === 0) return false;
      const before = undo.length + redo.length;
      // Undo runs newest first, redo runs from the end of its list: each is walked in the order it would run.
      undo = keepSafe([...undo].reverse(), changed).reverse();
      redo = keepSafe([...redo].reverse(), changed).reverse();
      return undo.length + redo.length < before;
    },
    rewrite: (map) => {
      const apply = (entry: UndoEntry): UndoEntry => {
        const forward = entry.forward.map(map);
        const inverse = entry.inverse.map(map);
        return { label: entry.label, forward, inverse, touched: touchedBy(forward, inverse) };
      };
      undo = undo.map(apply);
      redo = redo.map(apply);
    },
    clear: () => {
      undo = [];
      redo = [];
    },
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
    sizes: () => ({ undo: undo.length, redo: redo.length }),
  };
};
