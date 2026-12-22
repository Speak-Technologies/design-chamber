// The keyboard route into a selected item's toolbar (the format row, and a table's Cell colour and Table options).
// Tab on the board steps the selection from item to item, so the toolbar has keys of its own, the ones people know from
// editors with a floating toolbar: F6 or Alt+F10 moves focus into it; Shift+F10 or the Menu key opens a table's own
// menu and, for anything else (no item has a menu of its own), its toolbar; F2 is a picture's or video's Alt text;
// Enter on a picture is Crop (Enter on a video plays it, on a text or table goes in). In the toolbar the arrows, Home
// and End move along it, Tab and Shift+Tab too; past either end, or on Escape, focus goes back to the board with the
// item still selected, so a keyboard user is never trapped. Pure: a key in, an action out.

import { typeName } from '../../whiteboard/chrome/format-model.ts';

export type ItemKeyInput = {
  key: string;
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  /** Focus is in a text field or the text editor. */
  typing: boolean;
  /** An IME composition is open. */
  composing: boolean;
};

export type ItemKeyAction = { type: 'controls' } | { type: 'menu' } | { type: 'alt' } | { type: 'crop' };

/** The part of an item these keys read. */
export type ItemKind = { type: string; lock?: unknown };

/** The board's `aria-keyshortcuts` for these keys. */
export const ITEM_KEYS = 'F6 Alt+F10 Shift+F10 F2';

const unlocked = (item: ItemKind | undefined): item is ItemKind => item !== undefined && item.lock !== true;

export const itemKeyAction = (input: ItemKeyInput, selected: readonly ItemKind[]): ItemKeyAction | null => {
  if (input.typing || input.composing || selected.length === 0 || input.ctrl || input.meta) return null;
  const one = selected.length === 1 ? selected[0] : undefined;
  if (input.key === 'F10' && input.alt && !input.shift) return { type: 'controls' };
  if (input.alt) return null;
  if (input.key === 'F6' && !input.shift) return { type: 'controls' };
  if ((input.key === 'F10' && input.shift) || (input.key === 'ContextMenu' && !input.shift)) return one?.type === 'table' ? { type: 'menu' } : { type: 'controls' };
  if (input.shift) return null;
  if (input.key === 'F2' && unlocked(one) && (one.type === 'image' || one.type === 'video')) return { type: 'alt' };
  if (input.key === 'Enter' && unlocked(one) && one.type === 'image') return { type: 'crop' };
  return null;
};

/**
 * A key on the `at`th of `count` controls: the index to move to, 'board' to give focus back to the board, or null when
 * the key is not the toolbar's.
 */
export const stepControl = (count: number, at: number, input: Pick<ItemKeyInput, 'key' | 'shift' | 'ctrl' | 'meta' | 'alt'>): number | 'board' | null => {
  if (count <= 0 || input.ctrl || input.meta || input.alt) return null;
  switch (input.key) {
    case 'Escape':
      return 'board';
    case 'Tab': {
      const next = at + (input.shift ? -1 : 1);
      return next < 0 || next >= count ? 'board' : next;
    }
    case 'ArrowRight':
      return input.shift ? null : (at + 1) % count;
    case 'ArrowLeft':
      return input.shift ? null : (at - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
};

/** Said on the way in: "Picture toolbar, 3 buttons. Escape goes back to the board." */
export const controlsSentence = (selected: readonly ItemKind[], count: number): string => {
  const one = selected.length === 1 ? selected[0] : undefined;
  if (count === 0) return one === undefined ? 'Nothing to change on these items here.' : `Nothing to change on this ${typeName(one.type).toLowerCase()} here.`;
  const what = one === undefined ? `Toolbar for ${selected.length} items` : `${typeName(one.type)} toolbar`;
  return `${what}, ${count} ${count === 1 ? 'button' : 'buttons'}. Escape goes back to the board.`;
};
