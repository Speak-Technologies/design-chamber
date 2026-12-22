// A still picture (export, check, look, thumbnail, web capture) must not catch a page half way through an
// entrance: before the shot every animation and transition is taken to where it ends.
//
// - Finite ones (CSS animations, transitions, Web Animations) are finished.
// - Endless ones are cancelled, so the element shows its own resting style: a spinner unturned, a marquee at
//   its start. A frame picked from the loop could be its invisible one.
// - Paused ones are left as they are: holding one frame (a gauge drawn with a negative delay) is on purpose.
// - Ones that follow the scroll are left as they are: where the page is scrolled is their state.
//
// Run it in an isolated world (`Page.createIsolatedWorld`): the page shares the DOM with it and none of its
// script, so a page that redefines `getAnimations` or `finish` changes nothing. The DOM's methods are taken
// from the prototypes, because an element named `getAnimations` would otherwise stand in for one. A page can
// still start new animations when one ends, so this makes a few passes and then stops. It waits on frames
// with a timer beside them, and the constant takes nothing from the page.

/** Passes over the page: the first ends what is running, the next ones what that started. */
const STILL_PASSES = 3;
/** Animations touched in one pass, so a page with a flood of them cannot hold the capture. */
const STILL_ANIMATIONS_MAX = 5000;

export const STILL_EXPRESSION = `(async () => {
  const frames = () => new Promise((resolve) => {
    setTimeout(resolve, 200);
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
  const shadowOf = Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot').get;
  // The document's animations, then those inside each open shadow root, which the document's list leaves out.
  const running = () => {
    const found = [...Document.prototype.getAnimations.call(document)];
    const lists = [Document.prototype.querySelectorAll.call(document, '*')];
    for (let at = 0; at < lists.length; at += 1) {
      for (const element of lists[at]) {
        const root = shadowOf.call(element);
        if (root === null) continue;
        for (const animation of ShadowRoot.prototype.getAnimations.call(root)) found.push(animation);
        lists.push(DocumentFragment.prototype.querySelectorAll.call(root, '*'));
      }
    }
    return found;
  };
  for (let pass = 0; pass < ${STILL_PASSES}; pass += 1) {
    await frames();
    const all = running();
    let changed = 0;
    for (let index = 0; index < all.length && index < ${STILL_ANIMATIONS_MAX}; index += 1) {
      const animation = all[index];
      try {
        if (animation.playState === 'paused' || animation.playState === 'finished') continue;
        if (!(animation.timeline instanceof DocumentTimeline)) continue;
        const end = animation.effect.getComputedTiming().endTime;
        if (Number.isFinite(end) && animation.playbackRate !== 0) animation.finish();
        else animation.cancel();
        changed += 1;
      } catch (error) {}
    }
    if (changed === 0) break;
  }
  await frames();
  return true;
})()`;
