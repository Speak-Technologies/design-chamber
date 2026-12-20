// The first-run hint on a wall the user can arrange (documentation/features/free-canvas.md, "First-run hint"): one short line
// over the bottom of the wall, "Drag a board to move it. Tidy up puts them back." Shown once per user (`host.storage`
// `arrange-hint`, written when it first shows, like the minimap's `minimap:<surface>` key), on the full-screen page only,
// and only while nothing else is going on: no board selected or held, no comment or editor open, Edit mode on. It floats
// over the wall (no layout jump), the pill takes no presses, and its Dismiss button puts it away. It also goes by itself
// after a while, and the moment the user moves a board (they have the idea).

import { host } from '../guest.ts';
import { h } from '../components/dom.ts';
import { iconBtn } from '../components/kit.ts';
import { ARRANGE_HINT, ARRANGE_HINT_KEY, ARRANGE_HINT_SHOW_MS, ARRANGE_HINT_STAY_MS } from '../model/arrange-model.ts';
import type { ArrangeSeam } from './arrange-controller.ts';

export type ArrangeHint = { dispose: () => void };

/** What on the wall means the user is busy: a comment or an editor is open, a board is held. */
const BUSY = '.dc-pop, .dc-editor, .dc-note[data-editing="true"]';

export const mountArrangeHint = (hostEl: HTMLElement, arrange: ArrangeSeam, wall: HTMLElement): ArrangeHint => {
  const dismiss = iconBtn({ icon: 'close', label: 'Dismiss this tip', size: 'sm', onClick: () => finish() });
  const root = h('div', { class: 'dc-arrange-hint', role: 'status', 'data-shown': 'false' }, h('span', { class: 'dc-arrange-hint-text' }, ARRANGE_HINT), dismiss);
  hostEl.append(root);

  let disposed = false;
  /** The hint was seen before (storage), or has been shown or put away in this visit: it never comes back. */
  let done = true;
  let shown = false;
  let showTimer: ReturnType<typeof setTimeout> | null = null;
  let stayTimer: ReturnType<typeof setTimeout> | null = null;

  const calm = (): boolean => arrange.offReason({ type: 'select-all' }) === null && arrange.selection().length === 0 && wall.dataset.arranging !== 'true' && wall.querySelector(BUSY) === null;

  const clearTimers = (): void => {
    if (showTimer !== null) clearTimeout(showTimer);
    if (stayTimer !== null) clearTimeout(stayTimer);
    showTimer = null;
    stayTimer = null;
  };

  /** Put it away for good (this user has had it). */
  function finish(): void {
    clearTimers();
    done = true;
    shown = false;
    root.dataset.shown = 'false';
  }

  const show = (): void => {
    showTimer = null;
    if (disposed || done || !calm()) return;
    shown = true;
    root.dataset.shown = 'true';
    // Written when it first shows: seeing it once is the whole of it.
    void host.storage.set(ARRANGE_HINT_KEY, true);
    stayTimer = setTimeout(finish, ARRANGE_HINT_STAY_MS);
  };

  const evaluate = (): void => {
    if (disposed || done) return;
    const ok = calm();
    if (shown) {
      // The user got busy: they do not need it.
      if (!ok) finish();
      return;
    }
    if (ok && showTimer === null) showTimer = setTimeout(show, ARRANGE_HINT_SHOW_MS);
    else if (!ok && showTimer !== null) {
      clearTimeout(showTimer);
      showTimer = null;
    }
  };

  const offChange = arrange.onChange(evaluate);
  const offRequest = arrange.onRequest(finish);

  void host.storage.get(ARRANGE_HINT_KEY).then((value) => {
    if (disposed || value === true) return;
    done = false;
    evaluate();
  });

  return {
    dispose: () => {
      disposed = true;
      clearTimers();
      offChange();
      offRequest();
      root.remove();
    },
  };
};
