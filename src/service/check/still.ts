// A still picture (export, check, look, thumbnail, web capture) must not catch a page half way through an
// entrance: before the shot every animation and transition is taken to where it ends.
//
// - Finite ones (CSS animations, transitions, Web Animations) are finished.
// - Endless ones are cancelled, so the element shows its own resting style: a spinner unturned, a marquee at
//   its start. A frame picked from the loop could be its invisible one. When the resting style is the invisible
//   one (a CSS slideshow whose slides rest at opacity 0, scaled to nothing or moved off their box), an element
//   that showed is held at the frame it was on instead.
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
  const parentOf = Object.getOwnPropertyDescriptor(Node.prototype, 'parentNode').get;
  const rectOf = (element) => Element.prototype.getBoundingClientRect.call(element);
  const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  // Inside every box that clips it, and on the page: beside it, above it or (fixed) below the window is off it.
  const inBox = (element, rect) => {
    let node = element;
    let fixed = false;
    while (node instanceof Element) {
      const style = getComputedStyle(node);
      const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
      // The overflow of html and body is the window's own.
      if (node !== element && !fixed && clips && !(node instanceof HTMLBodyElement || node instanceof HTMLHtmlElement) && !overlaps(rect, rectOf(node))) return false;
      fixed = fixed || style.position === 'fixed';
      const parent = parentOf.call(node);
      node = parent instanceof ShadowRoot ? parent.host : parent;
    }
    return overlaps(rect, { left: 0, right: innerWidth, top: fixed ? 0 : -scrollY, bottom: fixed ? innerHeight : Infinity });
  };
  // The ways the target can show, each on its own, so what an ancestor or another style hides doesn't mask a change.
  // A pseudo-element has no box to ask for: its transform says whether it is flat, and where it is isn't known.
  const showing = (animation) => {
    try {
      const { target, pseudoElement } = animation.effect;
      if (target === null) return [];
      const style = getComputedStyle(target, pseudoElement);
      const seen = [Number(style.opacity) > 0, style.visibility === 'visible', !/^(circle|ellipse)[(]0(px|%)?[ )]|^inset[(]([^)]* )?100%/.test(style.clipPath)];
      if (pseudoElement !== null) {
        const matrix = new DOMMatrixReadOnly(style.transform);
        return [...seen, matrix.a * matrix.d !== matrix.b * matrix.c, !style.scale.split(' ').includes('0')];
      }
      const rect = rectOf(target);
      return [...seen, rect.width * rect.height >= 1, inBox(target, rect)];
    } catch (error) {
      return [];
    }
  };
  let changed = 0;
  // Finishes the finite ones that run, and answers the endless ones.
  const finish = () => {
    const endless = [];
    for (const animation of running().slice(0, ${STILL_ANIMATIONS_MAX})) {
      try {
        if (animation.playState === 'paused' || animation.playState === 'finished') continue;
        if (!(animation.timeline instanceof DocumentTimeline)) continue;
        const end = animation.effect.getComputedTiming().endTime;
        if (!Number.isFinite(end) || animation.playbackRate === 0) {
          endless.push(animation);
          continue;
        }
        animation.finish();
        changed += 1;
      } catch (error) {}
    }
    return endless;
  };
  for (let pass = 0; pass < ${STILL_PASSES}; pass += 1) {
    await frames();
    changed = 0;
    // All are read, then all cancelled, then all read again: the page is laid out twice, not once for each.
    const loops = finish().map((animation) => ({ animation, at: animation.currentTime, before: showing(animation) }));
    for (const { animation } of loops) {
      animation.cancel();
      changed += 1;
    }
    if (loops.length > 0) {
      // Cancelling can start a transition to the resting style, which would still look like the loop's frame.
      finish();
      const hidden = loops.filter(({ animation, before }) => {
        const after = showing(animation);
        return before.some((shown, way) => shown && after[way] === false);
      });
      for (const { animation, at } of hidden) {
        try {
          // The time first: a cancelled animation given one is held there, also one that runs backwards, which play() refuses.
          animation.currentTime = at;
          animation.pause();
        } catch (error) {}
      }
    }
    if (changed === 0) break;
  }
  await frames();
  return true;
})()`;
