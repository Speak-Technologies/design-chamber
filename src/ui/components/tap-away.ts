// A press that closes a menu, a popover or a dropdown must not also act on what is under it. A mouse press does both,
// as on any desktop, and is left alone. A finger's or a pen's press is taken whole: nothing under it hears it, no focus
// moves, and the click that follows the lift goes nowhere.
// The dimmed area behind a sheet needs none of this: it stays where it is and closes on its own click (kit.ts).

/** A tap's click follows the lift at once; after this long none is coming (a long press). */
const CLICK_WAIT_MS = 400;

let release: (() => void) | null = null;

/** Call from the `pointerdown` that closes: it takes the rest of that press. */
export const takeTap = (event: PointerEvent): void => {
  if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
  event.preventDefault(); // no mouse events and no focus change underneath
  event.stopPropagation();
  release?.();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onClick = (click: Event): void => {
    click.preventDefault();
    click.stopImmediatePropagation();
    done();
  };
  const onUp = (up: PointerEvent): void => {
    if (up.pointerId !== event.pointerId) return;
    up.stopPropagation();
    timer = setTimeout(done, CLICK_WAIT_MS);
  };
  // A scroll or a pinch took the press over: no click is coming.
  const onCancel = (cancel: PointerEvent): void => {
    if (cancel.pointerId === event.pointerId) done();
  };
  // A new press is a new gesture, and its click is its own.
  const onDown = (down: PointerEvent): void => {
    if (down.isPrimary) done();
  };
  const done = (): void => {
    clearTimeout(timer);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('pointerdown', onDown, true);
    release = null;
  };
  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('pointerdown', onDown, true);
  release = done;
};

/**
 * Once per page, before any dropdown opens (so this hears the press first). The kit closes its own dropdowns on a press
 * outside the control that owns them and offers no hook.
 */
export const installTapAway = (doc: Document): void => {
  doc.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const dropdowns = [...doc.querySelectorAll('.oc-sdk-popup:not(.dc-popup, [data-dc-ghost])')];
      if (dropdowns.some((popup) => popup.parentElement?.contains(target) === false)) takeTap(event);
    },
    true,
  );
};
