// The board's own keys (WB AD-18, requirement spec "Keyboard shortcuts"), the part the render and input layer owns:
// arrows nudge the selection (1 board unit, 10 with Shift), Escape, Delete and Backspace, Ctrl/Cmd+A and D, and the
// zoom keys. Tool letters belong to the tools (WP-W1-E2). Pure: a key in, an action out, nothing while typing or
// composing text.

export type BoardKeyAction =
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'escape' }
  | { type: 'delete' }
  | { type: 'select-all' }
  | { type: 'duplicate' }
  | { type: 'zoom'; factor: number }
  | { type: 'zoom-to'; scale: number }
  | { type: 'fit'; what: 'page' | 'all' | 'selection' };

export type BoardKeyInput = {
  key: string;
  code: string;
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  /** Focus is in a text field or the text editor. */
  typing: boolean;
  /** An IME composition is open (`event.isComposing` or between composition events). */
  composing: boolean;
  /** macOS: the command key is Cmd, elsewhere Ctrl. */
  mac: boolean;
};

export const NUDGE = 1;
export const NUDGE_SHIFT = 10;

export const boardKeyAction = (input: BoardKeyInput): BoardKeyAction | null => {
  if (input.composing || input.typing) return null;
  const command = input.mac ? input.meta : input.ctrl;
  // The other platform's modifier alone is never a shortcut (Ctrl+A on a Mac moves the caret elsewhere).
  const other = input.mac ? input.ctrl : input.meta;
  if (other) return null;
  const letter = /^[a-z]$/i.test(input.key) ? input.key.toLowerCase() : /^Key[A-Z]$/.test(input.code) ? input.code.slice(3).toLowerCase() : '';
  if (command && !input.alt) {
    if (letter === 'a' && !input.shift) return { type: 'select-all' };
    if (letter === 'd' && !input.shift) return { type: 'duplicate' };
    if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') return { type: 'zoom', factor: 1.25 };
    if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') return { type: 'zoom', factor: 0.8 };
    if (input.key === '0' || input.code === 'Digit0' || input.code === 'Numpad0') return { type: 'fit', what: 'page' };
    if (input.key === '1' || input.code === 'Digit1' || input.code === 'Numpad1') return { type: 'zoom-to', scale: 1 };
    return null;
  }
  if (command || input.alt) return null;
  // Shift+1 and Shift+2 by code, since Shift changes the key ("!", "@" or "\"" by layout).
  if (input.shift && input.code === 'Digit1') return { type: 'fit', what: 'all' };
  if (input.shift && input.code === 'Digit2') return { type: 'fit', what: 'selection' };
  const step = input.shift ? NUDGE_SHIFT : NUDGE;
  switch (input.key) {
    case 'ArrowLeft':
      return { type: 'nudge', dx: -step, dy: 0 };
    case 'ArrowRight':
      return { type: 'nudge', dx: step, dy: 0 };
    case 'ArrowUp':
      return { type: 'nudge', dx: 0, dy: -step };
    case 'ArrowDown':
      return { type: 'nudge', dx: 0, dy: step };
    case 'Escape':
      return { type: 'escape' };
    case 'Delete':
    case 'Backspace':
      return input.shift ? null : { type: 'delete' };
    default:
      return null;
  }
};

/** Whether this platform uses Cmd for shortcuts. */
export const isMacPlatform = (platform: string, userAgent: string): boolean => /Mac|iPhone|iPad|iPod/i.test(platform) || /Mac OS X|iPhone|iPad/i.test(userAgent);
