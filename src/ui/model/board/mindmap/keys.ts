// A mind map's keys (requirement spec "Mind maps", WB AD-16 "Keys", AD-18). Two moments:
// - A topic is selected and nothing is typed: Tab adds a child, Shift+Tab moves the topic out a level, Enter adds a
//   sibling below (a child on the central topic), Shift+Enter a sibling above, F2 or Space edits, a printable character
//   starts editing with that character, Delete or Backspace removes the branch, the arrows move along the tree,
//   Alt+Up and Alt+Down move the topic among its siblings, Ctrl/Cmd+. collapses or expands, Escape leaves the map.
// - A topic's text is being typed: Enter finishes and adds a sibling, Tab finishes and adds a child, Escape finishes
//   (keeping what was typed); Shift+Enter is a line break, which the editor does itself.
// No key acts while an IME composes (its own Enter and Escape choose and cancel candidates), and held keys repeat only
// the arrows. Pure.

export type MapDirection = 'left' | 'right' | 'up' | 'down';

export type MapKeyAction =
  | { kind: 'add-child' }
  | { kind: 'add-sibling'; where: 'after' | 'before' }
  | { kind: 'outdent' }
  | { kind: 'edit'; caret: 'end' | 'all' }
  | { kind: 'delete' }
  | { kind: 'go'; direction: MapDirection }
  | { kind: 'reorder'; to: 'up' | 'down' }
  | { kind: 'toggle' }
  | { kind: 'leave' };

export type TypingKeyAction = { kind: 'finish-and-add'; add: 'sibling' | 'child' } | { kind: 'finish' };

export type MapKeyInput = {
  key: string;
  code: string;
  shift: boolean;
  alt: boolean;
  /** Ctrl on Windows and Linux, Cmd on macOS. */
  mod: boolean;
  /** The other platform's modifier (Ctrl on a Mac, Cmd elsewhere). */
  other: boolean;
  composing: boolean;
  repeat: boolean;
};

const ARROWS: Readonly<Record<string, MapDirection>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** A single character a user types (not a named key like "Enter"); Space is the edit key, not a character to type. */
const printable = (key: string): boolean => [...key].length === 1 && key !== ' ';

/** The key's action while a topic is selected and nothing is typed, or null when the board's own keys should have it. */
export const mapKeyAction = (input: MapKeyInput): MapKeyAction | null => {
  if (input.composing || input.key === 'Process' || input.key === 'Dead') return null;
  if (input.other) return null;
  const arrow = Object.hasOwn(ARROWS, input.key) ? ARROWS[input.key] : undefined;
  if (input.repeat && arrow === undefined) return null;
  if (input.mod) {
    // Ctrl/Cmd+. (the key or its place, so a layout where "." needs Shift still works).
    if (!input.alt && (input.key === '.' || input.code === 'Period')) return { kind: 'toggle' };
    return null;
  }
  if (input.alt) {
    if (input.shift) return null;
    if (input.key === 'ArrowUp') return { kind: 'reorder', to: 'up' };
    if (input.key === 'ArrowDown') return { kind: 'reorder', to: 'down' };
    return null;
  }
  if (arrow !== undefined) return input.shift ? null : { kind: 'go', direction: arrow };
  switch (input.key) {
    case 'Tab':
      return input.shift ? { kind: 'outdent' } : { kind: 'add-child' };
    case 'Enter':
      return { kind: 'add-sibling', where: input.shift ? 'before' : 'after' };
    case 'F2':
      return input.shift ? null : { kind: 'edit', caret: 'end' };
    case ' ':
      return input.shift ? null : { kind: 'edit', caret: 'end' };
    case 'Delete':
    case 'Backspace':
      return input.shift ? null : { kind: 'delete' };
    case 'Escape':
      return { kind: 'leave' };
    default:
      return printable(input.key) ? { kind: 'edit', caret: 'all' } : null;
  }
};

/** The key's action while a topic's text is typed, or null for the editor to handle (Shift+Enter, letters, ...). */
export const typingKeyAction = (input: MapKeyInput): TypingKeyAction | null => {
  if (input.composing || input.key === 'Process') return null;
  if (input.mod || input.other || input.alt) return null;
  if (input.key === 'Enter' && !input.shift) return { kind: 'finish-and-add', add: 'sibling' };
  if (input.key === 'Tab' && !input.shift) return { kind: 'finish-and-add', add: 'child' };
  if (input.key === 'Escape') return { kind: 'finish' };
  return null;
};

/** What a key event says, for the two functions above. */
export const keyInputOf = (e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'repeat' | 'keyCode'>, mac: boolean): MapKeyInput => ({
  key: e.key,
  code: e.code,
  shift: e.shiftKey,
  alt: e.altKey,
  mod: mac ? e.metaKey : e.ctrlKey,
  other: mac ? e.ctrlKey : e.metaKey,
  // keyCode 229: some browsers report a key the IME took without `isComposing`.
  composing: e.isComposing || e.keyCode === 229,
  repeat: e.repeat,
});
