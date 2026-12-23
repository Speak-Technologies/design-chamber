// The whiteboard's entry in the type registry (`src/ui/types/registry.ts`): how a new one is started and how one opens.
// The registry hides this entry while the type's `shipped` flag is false (`typeViewOf`), so nothing here is reachable
// from a build that has not shipped whiteboards.
//
// Starting one: the New dialog set to Whiteboard (the service makes the board, then the chat gets the `/board`
// text with the user's brief). Opening one: this shell asks the editor (the board view with
// its tools, the doc and its sync, and this chrome) to start inside it. Until an editor is registered the shell says so
// and offers the way back, instead of showing a blank board that cannot be saved.

import { h } from '../components/dom.ts';
import { openNewDialog } from '../components/new-dialog.ts';
import { btn } from '../components/kit.ts';
import type { ItemContext, ItemView, TypeView } from '../types/registry.ts';
import { startBoardEditor } from './editor/board-editor.ts';

/** Starts the board editor in `host` for the item; null when it can't start (the shell then shows why). */
export type BoardEditorStart = (ctx: ItemContext, host: HTMLElement) => { dispose: () => void; beforeLeave?: () => Promise<boolean>; startPresent?: () => void } | null;

/** The board editor built into this panel (editor/board-editor.ts); a test may swap it with `registerBoardEditor`. */
let startEditor: BoardEditorStart | null = startBoardEditor;

/** The editor registers itself here when it is built into the panel. */
export const registerBoardEditor = (start: BoardEditorStart | null): void => {
  startEditor = start;
};

export const EDITOR_MISSING = 'This version of Design Chamber can’t open whiteboards yet.';

const mountWhiteboard = (ctx: ItemContext): ItemView => {
  const el = h('div', { class: 'dc-wb-view', 'data-slug': ctx.slug, 'data-mode': ctx.mode });
  const editor = startEditor?.(ctx, el) ?? null;
  if (editor === null) {
    el.append(
      h(
        'div',
        { class: 'dc-wb-unavailable', role: 'status' },
        h('p', { class: 'dc-wb-unavailable-text' }, EDITOR_MISSING),
        btn({ label: 'Back to the list', icon: 'back', variant: 'outline', size: 'sm', onClick: () => ctx.onBack() }).el,
      ),
    );
  }
  return {
    el,
    beforeLeave: () => editor?.beforeLeave?.() ?? Promise.resolve(true),
    startPresent: () => editor?.startPresent?.(),
    dispose: () => {
      editor?.dispose();
      el.remove();
    },
  };
};

export const whiteboardTypeView: TypeView = {
  id: 'whiteboard',
  newFlow: (ctx) => openNewDialog(ctx.host, { kind: 'whiteboard', onCreated: ctx.onCreated, onSystems: ctx.onSystems }),
  mount: mountWhiteboard,
};
