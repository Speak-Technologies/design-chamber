// The board's keys (WB AD-18): keydown on the board surface, read through `boardKeyAction` (pure). A tool sees each
// key first (tool letters are the tools' own). Nothing acts while text is typed or an IME composition is open.

import { boardKeyAction, isMacPlatform, type BoardKeyAction } from '../../model/board/keys.ts';
import { isTyping, onBoard } from './pointer-input.ts';

export type KeySink = {
  /** A tool's own keys, before the board's. True when it used the key. */
  toolKey: (event: KeyboardEvent) => boolean;
  /** The board's action. True when it did something (the key's default is then prevented). */
  action: (action: BoardKeyAction, event: KeyboardEvent) => boolean;
};

export type BoardKeys = { isMac: boolean; dispose: () => void };

/** `shared`: the board is a layer inside a surface with keys of its own, so a key used here must not reach it too. */
export const createBoardKeys = (element: HTMLElement, sink: KeySink, shared = false): BoardKeys => {
  const nav = element.ownerDocument.defaultView?.navigator;
  const isMac = isMacPlatform(nav?.platform ?? '', nav?.userAgent ?? '');
  let composing = false;
  const onStart = (): void => {
    composing = true;
  };
  const onEnd = (): void => {
    composing = false;
  };
  const act = (e: KeyboardEvent): void => {
    if (e.defaultPrevented) return;
    // A key an input method is taking (Japanese, Chinese, Korean; its first key comes as "Process" or key code 229
    // before composition starts) is never a board shortcut.
    if (e.key === 'Process' || e.keyCode === 229) return;
    const typing = isTyping(e.target);
    // A key on a control inside the board (a comment pin) is the control's own: its Enter and Space press it.
    if (!typing && !onBoard(e, element)) return;
    if (!typing && !composing && !e.isComposing && sink.toolKey(e)) {
      e.preventDefault();
      return;
    }
    const action = boardKeyAction({ key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, typing, composing: composing || e.isComposing, mac: isMac });
    if (action && sink.action(action, e)) e.preventDefault();
  };
  const onKey = (e: KeyboardEvent): void => {
    act(e);
    // Whoever used it (the board, a tool, a table's cells, the text field), it is not the surface's key as well.
    if (shared && (e.defaultPrevented || isTyping(e.target))) e.stopPropagation();
  };
  element.addEventListener('compositionstart', onStart);
  element.addEventListener('compositionend', onEnd);
  element.addEventListener('keydown', onKey);
  return {
    isMac,
    dispose: () => {
      element.removeEventListener('compositionstart', onStart);
      element.removeEventListener('compositionend', onEnd);
      element.removeEventListener('keydown', onKey);
    },
  };
};
