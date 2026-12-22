// Motion for the interface's own floating things: menus, popovers, comment cards, sheets and drawers grow from the
// control that opened them and shrink back into it (styles/motion.css has the keyframes, durations and easing).
//
// Closing never waits. The real element is removed at once, exactly as it was before there was any motion, so focus,
// keys, outside presses and every "is it still open" check behave the same. What plays the exit is a copy of it (the
// "ghost"): inert, never clickable, without ids or roles, and gone when its animation ends. Reduced motion, or a page
// without the stylesheet, leaves no ghost at all.

import { originAt, swipeCloses, type MotionBox } from '../model/motion-model.ts';

/** Which family a thing is: a new one removes the ghosts its family left behind. */
export type MotionKind = 'menu' | 'pop' | 'card' | 'sheet' | 'kit';

/** Above this many elements a ghost costs more than it is worth: the thing just closes. */
const GHOST_LIMIT = 1500;
/** A ghost goes after this long even if its animation never reports an end. */
const GHOST_TIMEOUT_MS = 600;
/** Taken off the copy so that nothing finds it by name or role, and no radio group or label is shared with it. */
const IDENTITY = ['id', 'role', 'name', 'for', 'autofocus', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-live', 'aria-modal', 'aria-activedescendant'];

const ghosts = new Map<MotionKind, Set<HTMLElement>>();

const reducedMotion = (el: HTMLElement): boolean => el.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Remove every ghost of this family now (something of the same kind is opening). */
export const settleMotion = (kind: MotionKind): void => {
  for (const ghost of ghosts.get(kind) ?? []) ghost.remove();
  ghosts.delete(kind);
};

/** The box of an element that is on screen, or null (detached, hidden). */
export const boxOf = (el: Element | null | undefined): MotionBox | null => {
  if (!el || !el.isConnected) return null;
  const { left, top, width, height } = el.getBoundingClientRect();
  return width > 0 || height > 0 ? { left, top, width, height } : null;
};

const running = (el: HTMLElement): Animation[] => el.getAnimations?.({ subtree: true }) ?? [];

/** Runs `done` once the element's animations have ended (at once when it has none). */
const whenStill = (el: HTMLElement, done: () => void): void => {
  const animations = running(el);
  if (animations.length === 0) return done();
  const timer = setTimeout(done, GHOST_TIMEOUT_MS);
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
    clearTimeout(timer);
    done();
  });
};

/**
 * Play the entry of `el`, growing `target` (the element itself, or the panel inside a sheet) from `trigger`. Call it
 * once the element is in place: it is measured before the animation starts.
 */
export const enterMotion = (el: HTMLElement, kind: MotionKind, trigger: MotionBox | null, target: HTMLElement = el): void => {
  settleMotion(kind);
  if (reducedMotion(el)) return;
  const box = boxOf(target);
  if (box) target.style.transformOrigin = originAt(box, trigger);
  el.setAttribute('data-dc-motion', kind);
  // Off again when it has landed, so showing the element a second time does not replay it.
  whenStill(el, () => el.removeAttribute('data-dc-motion'));
};

export type LeaveOptions = {
  /** The part that shrinks, when it is not the element itself (a sheet's panel). */
  target?: HTMLElement;
  /** Where the trigger is now; without one the thing shrinks back to where it grew from. */
  trigger?: MotionBox | null;
  /** The element's place in the layout is going away too (the dock): the ghost stays where it was, over the page. */
  lift?: boolean;
  /** The sheet was swiped down: it carries on downwards. */
  swiped?: boolean;
  /** How to take the element itself away, when its own `remove` is the thing being wrapped. */
  remove?: () => void;
};

/** A still copy of `el`: same look, same typed text, nothing to find it by. */
const copyOf = (el: HTMLElement, nodes: readonly HTMLElement[]): { ghost: HTMLElement; copies: HTMLElement[] } => {
  const ghost = el.cloneNode(true) as HTMLElement; // a clone of an HTMLElement is one
  const copies = [ghost, ...ghost.querySelectorAll<HTMLElement>('*')];
  nodes.forEach((node, at) => {
    const copy = copies[at];
    if (!copy) return;
    for (const name of IDENTITY) copy.removeAttribute(name);
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      const from = node as HTMLInputElement; // the three share `value`
      const to = copy as HTMLInputElement;
      if (from.type !== 'file') to.value = from.value;
      to.checked = from.checked;
    } else if (tag === 'CANVAS') (copy as HTMLCanvasElement).getContext('2d')?.drawImage(node as HTMLCanvasElement, 0, 0);
    else if (tag === 'IFRAME') {
      // A copied frame would load its document again: an empty box of the same look stands in for it.
      const blank = el.ownerDocument.createElement('div');
      blank.className = copy.className;
      copy.replaceWith(blank);
      copies[at] = blank;
    }
  });
  ghost.setAttribute('data-dc-ghost', '');
  ghost.setAttribute('inert', '');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('data-dc-motion');
  return { ghost, copies };
};

/** Take `el` away, leaving a ghost behind that shrinks into the trigger. */
export const leaveMotion = (el: HTMLElement, kind: MotionKind, options: LeaveOptions = {}): void => {
  const remove = options.remove ?? ((): void => el.remove());
  if (!el.isConnected || reducedMotion(el)) return remove();
  const nodes = [el, ...el.querySelectorAll<HTMLElement>('*')];
  if (nodes.length > GHOST_LIMIT) return remove();

  const target = options.target ?? el;
  const targetAt = nodes.indexOf(target);
  // Closed half way through opening: the exit starts from what is on screen, not from the finished box.
  const style = el.ownerDocument.defaultView?.getComputedStyle(target);
  const from = style ? { opacity: style.opacity, transform: style.transform } : null;
  const origin = options.trigger ? boxOf(target) : null;
  const scrolled = nodes.map((node) => ({ top: node.scrollTop, left: node.scrollLeft }));
  const rect = options.lift ? boxOf(el) : null;
  const { ghost, copies } = copyOf(el, nodes);
  const shrinking = copies[targetAt] ?? ghost;
  if (from) {
    shrinking.style.setProperty('--dc-from-opacity', from.opacity);
    shrinking.style.setProperty('--dc-from-transform', from.transform);
    shrinking.style.transform = '';
  }
  if (origin) shrinking.style.transformOrigin = originAt(origin, options.trigger ?? null);
  if (options.swiped) ghost.setAttribute('data-dc-swiped', '');

  if (rect) {
    Object.assign(ghost.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, right: 'auto', bottom: 'auto', width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', display: 'flex' });
    (el.closest('.dc-app') ?? el.ownerDocument.body).append(ghost);
  } else el.before(ghost);
  remove();

  copies.forEach((copy, at) => {
    const place = scrolled[at];
    if (place && (place.top !== 0 || place.left !== 0)) {
      copy.scrollTop = place.top;
      copy.scrollLeft = place.left;
    }
  });
  let family = ghosts.get(kind);
  if (!family) ghosts.set(kind, (family = new Set()));
  family.add(ghost);
  whenStill(ghost, () => {
    ghost.remove();
    ghosts.get(kind)?.delete(ghost);
  });
};

/** Say that `el` is moving by a transition of its own, until it has stopped (anything waiting for the interface to be still looks for this). */
export const markMoving = (el: HTMLElement): void => {
  el.setAttribute('data-dc-motion', 'slide');
  whenStill(el, () => el.removeAttribute('data-dc-motion'));
};

// ---------------------------------------------------------------- opening and closing by height

/** The times and curves of styles/motion.css, for the animations started from here. */
const FOLD_IN = { duration: 170, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' };
const FOLD_OUT = { duration: 130, easing: 'cubic-bezier(0.4, 0, 1, 1)' };

const folding = new WeakMap<HTMLElement, Animation>();

/** The size of a block as it is now (part way through, if it is moving). */
const sizeOf = (el: HTMLElement): Record<string, string> => {
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  if (!style) return {};
  const { height, paddingTop, paddingBottom, borderTopWidth, borderBottomWidth, marginTop, marginBottom, opacity } = style;
  // The computed height keeps its fraction and ignores any scale the element is under; `auto` only for an inline box.
  return { height: height.endsWith('px') ? height : `${el.offsetHeight}px`, minHeight: '0px', paddingTop, paddingBottom, borderTopWidth, borderBottomWidth, marginTop, marginBottom, opacity };
};

/** The gap a flex or grid column still keeps for a block that has folded to nothing. */
const gapBeside = (el: HTMLElement): number => {
  const parent = el.parentElement;
  const view = el.ownerDocument.defaultView;
  if (!parent || !view) return 0;
  const style = view.getComputedStyle(parent);
  const column = (style.display.includes('flex') && style.flexDirection.startsWith('column')) || style.display.includes('grid');
  const gap = column ? parseFloat(style.rowGap) || 0 : 0;
  const shares = [...parent.children].some((child) => child !== el && view.getComputedStyle(child).display !== 'none' && view.getComputedStyle(child).position !== 'absolute');
  return shares ? gap : 0;
};

/** Open `el` from nothing, or close it to nothing, then `done`. At once with reduced motion or off the page. */
const fold = (el: HTMLElement, opening: boolean, done: () => void, from?: Record<string, string>): void => {
  const running = folding.get(el);
  const now = from ?? (running ? sizeOf(el) : null);
  running?.cancel();
  folding.delete(el);
  const rest = (): void => {
    el.style.overflow = '';
    el.style.boxSizing = '';
    el.removeAttribute('data-dc-motion');
  };
  if (reducedMotion(el) || !el.isConnected || typeof el.animate !== 'function') {
    rest();
    return done();
  }
  el.style.boxSizing = 'border-box';
  const whole = sizeOf(el);
  const folded = { height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', marginTop: `${-gapBeside(el)}px`, marginBottom: '0px', opacity: '0' };
  el.style.overflow = 'clip';
  el.setAttribute('data-dc-motion', 'fold');
  const animation = el.animate([now ?? (opening ? folded : whole), opening ? whole : folded], { ...(opening ? FOLD_IN : FOLD_OUT), id: 'dc-collapse', fill: 'forwards' });
  folding.set(el, animation);
  const end = (): void => {
    if (folding.get(el) !== animation) return;
    clearTimeout(timer);
    folding.delete(el);
    rest();
    done();
    animation.cancel();
  };
  const timer = setTimeout(end, GHOST_TIMEOUT_MS);
  void animation.finished.then(end, () => undefined);
};

/** Out of reach while it is closing: not clicked, not focused, not read. */
const reach = (el: HTMLElement, on: boolean): void => {
  el.inert = !on;
  if (on) el.removeAttribute('aria-hidden');
  else el.setAttribute('aria-hidden', 'true');
};

/** Show or hide a block (its `hidden` flag) by its height. */
export const foldBlock = (el: HTMLElement, open: boolean): void => {
  if (open) el.hidden = false;
  reach(el, open);
  fold(el, open, () => {
    el.hidden = !open;
    reach(el, true);
  });
};

/** A `<details>` whose content opens and closes by its height. It stays `open` until the content has closed. */
export const foldDetails = (details: HTMLDetailsElement, content: HTMLElement): void => {
  details.querySelector(':scope > summary')?.addEventListener('click', (event) => {
    if (event.defaultPrevented || reducedMotion(details)) return;
    event.preventDefault();
    const open = !details.open || details.hasAttribute('data-dc-closing');
    details.toggleAttribute('data-dc-closing', !open);
    if (open) details.open = true;
    reach(content, open);
    fold(content, open, () => {
      reach(content, true);
      if (open) return;
      details.open = false;
      details.removeAttribute('data-dc-closing');
    });
  });
};

/** A notice that has just been put in place opens where it sits. */
export const foldIn = (el: HTMLElement): void => fold(el, true, () => undefined);

/** A notice repainted while it was still opening: the new one carries on from where the old one had got to. */
export const foldSwap = (old: HTMLElement, next: HTMLElement): void => {
  const running = folding.get(old);
  const from = running ? sizeOf(old) : null;
  running?.cancel();
  folding.delete(old);
  old.replaceWith(next);
  if (from) fold(next, true, () => undefined, from);
};

/** A notice leaving: a copy with no names, out of reach, closes where it was. */
export const foldOut = (el: HTMLElement): void => {
  if (!el.isConnected || reducedMotion(el) || typeof el.animate !== 'function') return el.remove();
  const { ghost } = copyOf(el, [el, ...el.querySelectorAll<HTMLElement>('*')]);
  el.replaceWith(ghost);
  fold(ghost, false, () => ghost.remove());
};

// ---------------------------------------------------------------- swipe a bottom sheet away

/** How far a finger moves before a press on the sheet's heading counts as a drag. */
const DRAG_SLOP_PX = 6;

/**
 * Drag a sheet down by its heading to close it, under a finger or a pen (the close button stays the way to do it
 * without dragging). The panel follows the finger; a short drag springs back.
 */
export const swipeToClose = (handle: HTMLElement, panel: HTMLElement, options: { enabled: () => boolean; close: () => void }): void => {
  let start: { id: number; y: number; at: number } | null = null;
  let dy = 0;
  let dragging = false;

  const settle = (): void => {
    start = null;
    if (!dragging) return;
    dragging = false;
    // Spring back (styles/motion.css: the transition on a panel that was let go).
    panel.removeAttribute('data-dc-dragging');
    panel.setAttribute('data-dc-settling', '');
    panel.style.transform = '';
    whenStill(panel, () => panel.removeAttribute('data-dc-settling'));
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' || !event.isPrimary || !options.enabled()) return;
    if (event.target instanceof Element && event.target.closest('button, a, input, select, textarea')) return;
    start = { id: event.pointerId, y: event.clientY, at: event.timeStamp };
    dy = 0;
  });
  handle.addEventListener('pointermove', (event) => {
    if (!start || event.pointerId !== start.id) return;
    dy = Math.max(0, event.clientY - start.y);
    if (!dragging) {
      if (dy < DRAG_SLOP_PX) return;
      dragging = true;
      handle.setPointerCapture?.(start.id);
      panel.setAttribute('data-dc-dragging', '');
    }
    panel.style.transform = `translateY(${Math.round(dy)}px)`;
  });
  handle.addEventListener('pointerup', (event) => {
    if (!start || event.pointerId !== start.id) return;
    const closes = dragging && swipeCloses(dy, event.timeStamp - start.at);
    if (!closes) return settle();
    start = null;
    dragging = false;
    options.close();
  });
  handle.addEventListener('pointercancel', settle);
};

// ---------------------------------------------------------------- the SDK kit's own dropdowns, and where a press was

/** A press this recent still says where a sheet came from (a browser that does not focus a pressed button). */
const PRESS_FRESH_MS = 800;
let press: { box: MotionBox; at: number } | null = null;

/** The control something is opening from: the focused one, else the one just pressed. */
export const openingFrom = (doc: Document): { element: HTMLElement | null; box: MotionBox | null } => {
  const active = doc.activeElement;
  const element = active instanceof HTMLElement && active !== doc.body ? active : null;
  const box = boxOf(element) ?? (press && Date.now() - press.at < PRESS_FRESH_MS ? press.box : null);
  return { element, box };
};

/**
 * Once per page. The kit draws its select and menu dropdowns itself and offers no hook, so their motion is picked up
 * from the entry animation (styles/motion.css) and from the `remove` it closes them with.
 */
export const installMotion = (doc: Document): void => {
  doc.addEventListener(
    'pointerdown',
    (event) => {
      const control = event.target instanceof Element ? event.target.closest('button, [role="button"], [role="menuitem"], a') : null;
      const box = boxOf(control);
      press = box ? { box, at: Date.now() } : null;
    },
    true,
  );
  const wrapped = new WeakSet<HTMLElement>();
  doc.addEventListener(
    'animationstart',
    (event) => {
      const popup = event.target;
      if (event.animationName !== 'dc-grow-kit' || !(popup instanceof HTMLElement)) return;
      const trigger = popup.parentElement?.querySelector(':scope > button');
      // The kit places it with inline left and top; its measured box is already scaled by the animation.
      popup.style.transformOrigin = originAt({ left: parseFloat(popup.style.left) || 0, top: parseFloat(popup.style.top) || 0, width: popup.offsetWidth, height: popup.offsetHeight }, boxOf(trigger));
      settleMotion('kit');
      if (wrapped.has(popup)) return;
      wrapped.add(popup);
      popup.remove = (): void => {
        leaveMotion(popup, 'kit', { remove: () => Element.prototype.remove.call(popup) });
      };
    },
    true,
  );
};
