// The view's one undo slot (Phase 2 technical design §2.7), shared by every hand-edit feature of one open
// design: Edit text and the screen actions each report their edit here, and Ctrl/⌘+Z undoes only the last
// one of either kind. Two slots would let one key press undo two edits (the last text edit and the last
// reorder), which is exactly what the single slot exists to prevent. The reducer is `nextUndoSlot`.

import { STEPS_LOST_TEXT, undoTarget } from '../model/canvas-tools-model.ts';
import { nextUndoSlot } from '../model/wall-input.ts';
import type { WallHandle } from './wall.ts';

/** The canvas's drawings, which keep a stack of steps of their own (feature-draw.ts). */
export type DrawnSteps = {
  /** The number of the newest step Undo would take back; null when there is none. Numbers only grow. */
  last: () => number | null;
  /** The newest number a step has had, and whether steps were dropped because something else changed their drawing. */
  steps: () => { made: number; lost: boolean };
  undo: () => void;
};

export type UndoSlot = {
  /** Ctrl/⌘+Z covers the drawings too: whichever came last goes first. Returns the way to stop. */
  drawings: (steps: DrawnSteps) => () => void;
  /**
   * A hand edit made by this view went through; it replaces whatever the slot held. `taken`: Ctrl/⌘+Z took this edit back, so a
   * notice that still offers its Undo can go (the key answers in a notice of its own).
   */
  edited: (id: string, taken?: () => void) => void;
  /** Undo was pressed on that edit's own notice: the slot empties when it held it. */
  noticeUndo: (id: string) => void;
  /**
   * Ctrl/⌘+Z: the edit to undo (or null when there is none), and the slot is empty afterwards whatever the answer.
   * While an old version is on show (`viewing`, E12) nothing is undone and the slot is kept; `refusal` says why. It also says why
   * nothing is left when drawing steps were dropped.
   */
  key: (viewing: boolean) => { undo: string | null; refusal: string | null };
};

const slots = new WeakMap<WallHandle, UndoSlot>();

export const undoSlotFor = (wall: WallHandle): UndoSlot => {
  const found = slots.get(wall);
  if (found) return found;
  let slot: string | null = null;
  let onTaken: (() => void) | undefined;
  let drawn: DrawnSteps | null = null;
  /** The newest number a drawing step had when the slot's edit was made. */
  let after = 0;
  const created: UndoSlot = {
    drawings: (steps) => {
      drawn = steps;
      after = 0;
      return () => {
        if (drawn === steps) drawn = null;
      };
    },
    edited: (id, taken) => {
      onTaken = taken;
      after = drawn?.steps().made ?? 0;
      slot = nextUndoSlot(slot, { type: 'edited', id }).slot;
    },
    noticeUndo: (id) => {
      slot = nextUndoSlot(slot, { type: 'notice-undo', id }).slot;
    },
    key: (viewing) => {
      if (!viewing && drawn !== null) {
        const target = undoTarget(slot === null ? null : { id: slot, after }, drawn.last());
        if (target === 'draw') drawn.undo();
        if (target !== 'edit') return { undo: null, refusal: target === 'none' && drawn.steps().lost ? STEPS_LOST_TEXT : null };
      }
      const next = nextUndoSlot(slot, { type: 'undo-key' }, viewing);
      slot = next.slot;
      if (next.undo !== null) onTaken?.();
      return { undo: next.undo, refusal: next.refusal };
    },
  };
  slots.set(wall, created);
  return created;
};
