// "Use this token" from the wall (documentation/specs/borrowed-features.md, item 5b): the button and the dark mode line,
// the same on a marker's card and on a note in the Checks list, so both make one edit with one Undo notice. The write
// starts only from the person's own press on our button: nothing in it comes from a design frame.

import type { CheckFinding } from '../../shared/types.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { errorText, h } from '../components/dom.ts';
import { btn } from '../components/kit.ts';
import { store } from '../guest.ts';
import { undoSlotFor } from './feature-undo.ts';
import type { ViewContext } from './view-context.ts';

const TITLE = 'Couldn’t use the token';

export type TokenFixes = {
  /**
   * The button and, when the token has another value in dark mode, its line; nothing where there is no token to offer.
   * `saved` runs after the edit while the button is still on show. `failed` says why it did not happen where the notices
   * can't be seen.
   */
  controls: (finding: CheckFinding, saved: (button: HTMLElement) => void, failed?: (title: string, message: string) => void) => HTMLElement[];
  dispose: () => void;
};

export const createTokenFixes = (ctx: ViewContext): TokenFixes => {
  const { wall, slug } = ctx;
  let disposed = false;
  const undoSlot = undoSlotFor(wall);
  const notice = createEditNotice({
    notices: ctx.notices,
    undo: async (editId) => {
      await store.undoEdit(slug, editId);
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });

  return {
    controls: (finding, saved, failed = notice.failed) => {
      const colour = finding.params?.colour;
      const token = finding.params?.fix;
      // Hand edits are off on a phone, and an old version is read only.
      if (colour === undefined || token === undefined || currentDevice().form === 'phone' || ctx.viewing() !== null) return [];
      const apply = async (): Promise<void> => {
        button.set({ loading: true });
        try {
          const source = await store.loadSource(slug, finding.screen);
          const answer = await store.applyEdit(slug, { op: 'use-token', screen: finding.screen, base: source.sha256, colour, token });
          if (disposed) return;
          if (answer.edit.undoable) undoSlot.edited(answer.edit.id);
          notice.saved(answer.edit);
          if (button.el.isConnected) saved(button.el);
        } catch (error) {
          if (disposed) return;
          button.set({ loading: false });
          failed(TITLE, errorText(error));
        }
      };
      const button = btn({ label: `Use ${token}`, variant: 'outline', size: 'xs', title: `Replace ${colour} with var(${token}) in this screen`, onClick: () => void apply() });
      // The design's own words (a colour or a formula): shown as text, never used as CSS.
      const inDark = finding.params?.fixDark;
      return inDark === undefined ? [button.el] : [button.el, h('p', { class: 'dc-checkcard-dark', title: inDark }, `Dark mode value: ${inDark}`)];
    },
    dispose: () => {
      disposed = true;
      notice.dispose();
    },
  };
};
