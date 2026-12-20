// Comment on the Present stage (Phase 3 B15-2, AD-10): one armed click. Arming lays a transparent layer of our
// own over the stage with a crosshair and the hint "Click what the comment is about. Esc cancels." (on a touch
// screen "Tap what the comment is about. Tap outside the screen to cancel."); the next
// click becomes the wall's `hit-test` at that point and opens the same composer the wall's Comment mode opens.
// The design never receives that click. A click off the screen, Esc, or a move to another screen disarms; one
// click only, then the layer goes. The view never offers it while a saved version is on show.

import { currentDevice } from '../components/device.ts';
import { h } from '../components/dom.ts';
import { commentArmedHint } from '../model/present-model.ts';

export type PresentComment = {
  /** The layer and its hint, laid over the stage (hidden until armed). */
  el: HTMLElement;
  armed: () => boolean;
  arm: () => void;
  disarm: () => void;
  dispose: () => void;
};

export type PresentCommentOptions = {
  /** The armed click, in client coordinates: true when it landed on the screen (the composer opens). */
  onPick: (client: { clientX: number; clientY: number }) => boolean;
  /** Armed or not, for the bar's pressed state and the page bar's hiding. */
  onChange: (armed: boolean) => void;
};

export const createPresentComment = (options: PresentCommentOptions): PresentComment => {
  const hint = h('p', { class: 'dc-present-hint', role: 'status' });
  const el = h('div', { class: 'dc-present-capture', hidden: true }, hint);
  let armed = false;

  const set = (next: boolean): void => {
    if (next === armed) return;
    armed = next;
    el.hidden = !next;
    // Written when shown, so a screen reader hears it as the layer appears.
    // A touch screen has no Esc: it is told to tap off the screen instead.
    hint.textContent = next ? commentArmedHint(currentDevice().coarse) : '';
    options.onChange(next);
  };

  // The press is ours from the first moment: nothing reaches the frame or the wall under the layer.
  const swallow = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  el.addEventListener('pointerdown', swallow);
  el.addEventListener('pointerup', swallow);
  el.addEventListener('click', (event) => {
    swallow(event);
    if (!armed) return;
    // One click: off the screen it only disarms; on it the composer opens.
    set(false);
    options.onPick(event);
  });

  return {
    el,
    armed: () => armed,
    arm: () => set(true),
    disarm: () => set(false),
    dispose: () => {
      set(false);
      el.remove();
    },
  };
};
