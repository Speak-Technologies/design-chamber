// The board's input controller (WB AD-18, the W1 subset): Pointer Events on the board surface with
// `touch-action: none`, unified for mouse, pen and touch. It decides the gesture (gesture.ts) and hands the board
// high-level calls: pan, pinch, wheel, a tool gesture with pointer capture, hover, double-click, long press and the
// context menu. Two touches pinch and pan; while a pen is down or was seen in the last 500 ms a touch only pans
// (palm rejection). Every listener and timer it adds is removed by `dispose`.
//
// As a layer over a surface with input of its own (`SharedBoardInput`) it takes only the presses the owner wants. It
// decides at the document, before any listener of the surface whatever the order they were added in, and marks what it
// takes (`defaultPrevented`): the surface's capture listeners still hear it (they count fingers for a pinch) and leave a
// marked press alone, its other listeners never do. Everything else goes on to the surface untouched.

import type { Point } from '../../model/board/geometry.ts';
import { downRoute, LONG_PRESS_MS, LONG_PRESS_SLOP_PX, PEN_PALM_MS, pointerKindOf, wheelPixels, wheelZooms, type PointerKind } from '../../model/board/gesture.ts';
import type { TouchPair } from '../../model/wall-input.ts';
import type { SharedBoardInput } from '../render/board-view-types.ts';

export type InputPointer = {
  id: number;
  kind: PointerKind;
  button: number;
  buttons: number;
  /** Surface px (relative to the board's top left). */
  screen: Point;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  pressure: number;
  time: number;
  /** Positions since the last event, oldest first, surface px (pen and touch send several per frame). */
  coalesced: Point[];
  /** The pressure of each of `coalesced` (same length). */
  pressures?: number[];
};

/** What the board does with input. The controller owns no board state. */
export type InputSink = {
  /** Whether the Hand tool is active (one pointer pans). */
  handTool: () => boolean;
  panBy: (dx: number, dy: number) => void;
  wheelZoom: (deltaY: number, at: Point) => void;
  wheelPan: (dx: number, dy: number, shift: boolean) => void;
  pinch: (prev: TouchPair, next: TouchPair) => void;
  /** A pan or pinch started or ended (the view holds sharp redraws until it rests). */
  gesture: (active: boolean) => void;
  toolDown: (p: InputPointer) => void;
  toolMove: (p: InputPointer) => void;
  toolUp: (p: InputPointer) => void;
  toolCancel: () => void;
  hover: (p: InputPointer | null) => void;
  doubleClick: (p: InputPointer) => void;
  contextMenu: (p: InputPointer) => void;
  /** Space pans with any tool: the cursor shows it. */
  spaceChanged: (held: boolean) => void;
};

type Active = { id: number; kind: PointerKind; route: 'pan' | 'pinch' | 'tool'; last: Point; start: Point };

const isTyping = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  const el = target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]');
  return el !== null;
};

/**
 * Whether an event happened on the board surface itself. A key, press, double click or context menu on something
 * inside it (a comment pin, a mind map button, the text field, its formatting bar, the link field) is that control's
 * own: Enter and Space on a pin press the pin, a press in the field places the caret, a double click selects a word.
 * The canvases take no pointer events, so a press on the board itself always has the surface as its target.
 */
const onBoard = (e: Event, element: HTMLElement): boolean => e.target === element;

/**
 * What a control in the board's DOM layer does with this wheel (a long field, the link field), from the event's target
 * up to the surface: `scrolls` when an element that scrolls on that axis can still go that way; `end` when it scrolls
 * on that axis but is at that end already (the wheel stops there and never carries on into a board pan); null when
 * nothing there scrolls that way.
 */
const wheelInside = (target: EventTarget | null, element: HTMLElement, dx: number, dy: number): 'scrolls' | 'end' | null => {
  const win = element.ownerDocument.defaultView;
  let end = false;
  for (let at = target instanceof Element ? target : null; at !== null && at !== element; at = at.parentElement) {
    if (win === null || !(at instanceof win.HTMLElement)) continue;
    const style = win.getComputedStyle(at);
    const can = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll';
    if (dy !== 0 && can(style.overflowY) && at.scrollHeight > at.clientHeight) {
      if (dy < 0 ? at.scrollTop > 0 : at.scrollTop + at.clientHeight < at.scrollHeight - 1) return 'scrolls';
      end = true;
    }
    if (dx !== 0 && can(style.overflowX) && at.scrollWidth > at.clientWidth) {
      if (dx < 0 ? at.scrollLeft > 0 : at.scrollLeft + at.clientWidth < at.scrollWidth - 1) return 'scrolls';
      end = true;
    }
  }
  return end ? 'end' : null;
};

export type BoardInput = {
  /** Whether Space is held (pans with any tool). */
  spaceHeld: () => boolean;
  /** Drop every gesture in progress (a page switch, Escape from outside). */
  cancelAll: () => void;
  dispose: () => void;
};

export const createBoardInput = (element: HTMLElement, sink: InputSink, shared?: SharedBoardInput): BoardInput => {
  const win = element.ownerDocument.defaultView ?? window;
  /** Where presses are heard and captured: the board itself, or the surface it is a layer of (before that surface acts). */
  const source = shared?.target ?? element;
  const first: AddEventListenerOptions | undefined = shared === undefined ? undefined : { capture: true };
  /** Where a press is decided (see the top of the file). */
  const decides = shared === undefined ? element : element.ownerDocument;
  /** Every finger down on a shared surface, taken or not: a second one is always the surface's pinch. */
  const fingers = new Set<number>();
  const active = new Map<number, Active>();
  let space = false;
  let penDown = false;
  let lastPen = -Infinity;
  let longPress: ReturnType<typeof setTimeout> | null = null;
  let gesturing = false;
  const disposers: Array<() => void> = [];

  const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Document | Window, type: K, fn: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void => {
    // Safe: the event map key picks the matching event type; addEventListener's overloads cannot say that for a union target.
    const listener = fn as EventListener;
    target.addEventListener(type, listener, options);
    disposers.push(() => target.removeEventListener(type, listener, options));
  };

  const local = (clientX: number, clientY: number): Point => {
    const r = element.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

  const toPointer = (e: PointerEvent | MouseEvent, kind: PointerKind, id: number): InputPointer => {
    const coalesced: Point[] = [];
    const pressures: number[] = [];
    if ('getCoalescedEvents' in e && typeof e.getCoalescedEvents === 'function') {
      for (const c of e.getCoalescedEvents()) {
        coalesced.push(local(c.clientX, c.clientY));
        pressures.push(typeof c.pressure === 'number' ? c.pressure : 0.5);
      }
    }
    return {
      id,
      kind,
      button: e.button,
      buttons: e.buttons,
      screen: local(e.clientX, e.clientY),
      shift: e.shiftKey,
      alt: e.altKey,
      ctrl: e.ctrlKey,
      meta: e.metaKey,
      pressure: 'pressure' in e && typeof e.pressure === 'number' ? e.pressure : 0.5,
      time: e.timeStamp,
      coalesced,
      pressures,
    };
  };

  const clearLongPress = (): void => {
    if (longPress !== null) clearTimeout(longPress);
    longPress = null;
  };

  const setGesture = (on: boolean): void => {
    if (gesturing === on) return;
    gesturing = on;
    sink.gesture(on);
  };

  const touchPair = (): TouchPair | null => {
    const touches = [...active.values()].filter((a) => a.route === 'pinch');
    const a = touches[0];
    const b = touches[1];
    return a && b ? [a.last, b.last] : null;
  };

  /** Whether an event is the board's to act on: on the board itself, or wanted by a layer that shares its surface. */
  const mine = (e: PointerEvent | MouseEvent): boolean => {
    if (shared === undefined) return onBoard(e, element);
    return e.target instanceof Node && shared.target.contains(e.target) && !element.contains(e.target) && shared.wants(local(e.clientX, e.clientY), e);
  };
  /** The press just taken from a shared surface: stopped once its capture listeners had it. */
  let taken: Event | null = null;
  const take = (e: Event): void => {
    e.preventDefault();
    if (shared === undefined) return;
    if (e.type === 'pointerdown') taken = e;
    else e.stopPropagation();
  };

  const release = (id: number): void => {
    active.delete(id);
    try {
      if (source.hasPointerCapture(id)) source.releasePointerCapture(id);
    } catch {
      // The pointer is already gone.
    }
  };

  /** A second finger on a shared surface: what the first was doing here ends, and both are the surface's (still captured). */
  const secondFinger = (e: PointerEvent): boolean => {
    if (shared === undefined || pointerKindOf(e.pointerType) !== 'touch' || !(e.target instanceof Node && shared.target.contains(e.target))) return false;
    if (e.isPrimary) fingers.clear();
    fingers.add(e.pointerId);
    if (fingers.size < 2) return false;
    clearLongPress();
    for (const a of [...active.values()]) {
      if (a.kind !== 'touch') continue;
      active.delete(a.id);
      sink.toolCancel();
    }
    return true;
  };

  /** Whether the press under way was taken from a shared surface: its click is not the surface's either. */
  let tookPress = false;

  listen(decides, 'pointerdown', (e) => {
    tookPress = false;
    if (secondFinger(e)) return;
    // A press on a control in the DOM layer is the control's: no capture, no preventDefault, no tool press under it.
    if (!mine(e)) return;
    const kind = pointerKindOf(e.pointerType);
    if (kind === 'pen') {
      penDown = true;
      lastPen = e.timeStamp;
    }
    const touches = [...active.values()].filter((a) => a.kind === 'touch').length;
    const route = downRoute({ kind, button: e.button, space, hand: sink.handTool(), touches, penRecent: penDown || e.timeStamp - lastPen < PEN_PALM_MS });
    if (route === 'ignore' || (shared !== undefined && route !== 'tool')) return;
    if (element.ownerDocument.activeElement !== element && !element.contains(element.ownerDocument.activeElement)) element.focus({ preventScroll: true });
    take(e);
    tookPress = true;
    const at = local(e.clientX, e.clientY);
    try {
      source.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic or already ended pointer cannot be captured; the gesture still works while it stays over the board.
    }
    if (route === 'pinch') {
      // The first finger's tool gesture becomes a pinch.
      clearLongPress();
      for (const a of active.values()) {
        if (a.kind !== 'touch') continue;
        if (a.route === 'tool') sink.toolCancel();
        a.route = 'pinch';
      }
      active.set(e.pointerId, { id: e.pointerId, kind, route: 'pinch', last: at, start: at });
      setGesture(true);
      return;
    }
    active.set(e.pointerId, { id: e.pointerId, kind, route, last: at, start: at });
    if (route === 'pan') {
      setGesture(true);
      return;
    }
    const p = toPointer(e, kind, e.pointerId);
    sink.toolDown(p);
    if (kind === 'touch') {
      clearLongPress();
      longPress = setTimeout(() => {
        longPress = null;
        const a = active.get(e.pointerId);
        if (!a || a.route !== 'tool') return;
        if (Math.hypot(a.last.x - a.start.x, a.last.y - a.start.y) > LONG_PRESS_SLOP_PX) return;
        sink.toolCancel();
        active.delete(e.pointerId);
        sink.contextMenu({ ...p, screen: a.last });
      }, LONG_PRESS_MS);
    }
  }, first);

  if (shared !== undefined) {
    listen(source, 'pointerdown', (e) => {
      if (e === taken) e.stopPropagation();
      taken = null;
    }, first);
  }

  /** On a shared surface the board is told once that the pointer left what it wants, not on every move over the rest. */
  let hovering: boolean | null = null;
  const hover = (p: InputPointer | null): void => {
    if (shared !== undefined && p === null && hovering === false) return;
    hovering = p !== null;
    sink.hover(p);
  };

  listen(source, 'pointermove', (e) => {
    const kind = pointerKindOf(e.pointerType);
    if (kind === 'pen') lastPen = e.timeStamp;
    const a = active.get(e.pointerId);
    const at = local(e.clientX, e.clientY);
    if (!a) {
      // Over a control the board shows no hover for the item under it.
      if (kind !== 'touch' && e.buttons === 0) hover(mine(e) ? toPointer(e, kind, e.pointerId) : null);
      return;
    }
    const prev = a.last;
    if (a.route === 'pinch') {
      const before = touchPair();
      a.last = at;
      const after = touchPair();
      if (before && after) sink.pinch(before, after);
      else sink.panBy(at.x - prev.x, at.y - prev.y);
      return;
    }
    a.last = at;
    if (a.route === 'pan') {
      sink.panBy(at.x - prev.x, at.y - prev.y);
      return;
    }
    if (longPress !== null && Math.hypot(at.x - a.start.x, at.y - a.start.y) > LONG_PRESS_SLOP_PX) clearLongPress();
    sink.toolMove(toPointer(e, kind, e.pointerId));
  }, first);

  const end = (e: PointerEvent, cancelled: boolean): void => {
    const kind = pointerKindOf(e.pointerType);
    if (kind === 'pen') {
      penDown = false;
      lastPen = e.timeStamp;
    }
    fingers.delete(e.pointerId);
    const a = active.get(e.pointerId);
    if (!a) return;
    clearLongPress();
    release(e.pointerId);
    if (a.route === 'tool') {
      if (cancelled) sink.toolCancel();
      else sink.toolUp(toPointer(e, kind, e.pointerId));
    }
    if (![...active.values()].some((x) => x.route !== 'tool')) setGesture(false);
  };
  listen(source, 'pointerup', (e) => end(e, false), first);
  listen(source, 'pointercancel', (e) => end(e, true), first);
  listen(source, 'lostpointercapture', (e) => {
    if (active.has(e.pointerId)) end(e, true);
  }, first);
  // Never in the capture phase: that would hear the pointer leave every part inside a shared surface.
  listen(source, 'pointerleave', (e) => {
    if (!active.has(e.pointerId) && pointerKindOf(e.pointerType) !== 'touch') hover(null);
  });

  // A shared surface keeps the wheel: only a control of the board that scrolls (a long text field) holds on to it.
  const sharedWheel = (e: WheelEvent): void => {
    const zooms = wheelZooms({ ctrl: e.ctrlKey, meta: e.metaKey, deltaMode: e.deltaMode });
    const inside = zooms ? null : wheelInside(e.target, element, e.deltaX, e.deltaY);
    if (inside === null) return;
    if (inside === 'end') e.preventDefault();
    e.stopPropagation();
  };
  listen(
    element,
    'wheel',
    shared !== undefined ? sharedWheel : (e) => {
      const zooms = wheelZooms({ ctrl: e.ctrlKey, meta: e.metaKey, deltaMode: e.deltaMode });
      // A field that scrolls this way keeps the wheel (a long text, the link field): it scrolls, and at its end the
      // wheel stops there, so the board never pans under the words. Ctrl+wheel and a trackpad pinch zoom the board
      // wherever they start, never the page; over a control that can't scroll (a pin, the formatting bar) the wheel
      // pans the board as it would next to it.
      const inside = zooms || onBoard(e, element) ? null : wheelInside(e.target, element, e.deltaX, e.deltaY);
      if (inside === 'scrolls') return;
      e.preventDefault();
      if (inside === 'end') return;
      const at = local(e.clientX, e.clientY);
      const dx = wheelPixels(e.deltaX, e.deltaMode, element.clientWidth);
      const dy = wheelPixels(e.deltaY, e.deltaMode, element.clientHeight);
      if (zooms) sink.wheelZoom(dy, at);
      else sink.wheelPan(dx, dy, e.shiftKey);
    },
    { passive: false },
  );

  // A finger's click is aimed when it lifts, so a toolbar that this same tap brought up under it would be pressed too
  // (Colour, Delete, a timer's Reset). A click that began on the board itself and lands on something else is dropped.
  let tapOnBoard = false;
  listen(element.ownerDocument, 'pointerdown', (e) => void (tapOnBoard = e.target === element && e.pointerType !== 'mouse'), { capture: true });
  listen(element.ownerDocument, 'click', (e) => {
    // `detail` is 0 for a click made by the keyboard or by code: never a tap's.
    if (!(shared === undefined ? tapOnBoard : tookPress) || e.detail === 0 || e.target === element) return;
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true });

  listen(decides, 'dblclick', (e) => {
    // A double click in the field selects a word; on a pin or a button it is that control's.
    if (e.button !== 0 || !mine(e)) return;
    if (shared !== undefined) take(e);
    sink.doubleClick(toPointer(e, 'mouse', 1));
  }, first);

  listen(decides, 'contextmenu', (e) => {
    if (!mine(e)) {
      // In a field the browser's own menu opens (spelling, paste); on another control neither menu does.
      if (!isTyping(e.target) && (shared === undefined || active.size > 0)) take(e);
      return;
    }
    take(e);
    // A touch long press already opened it.
    if (active.size > 0) return;
    sink.contextMenu(toPointer(e, 'mouse', 1));
  }, first);

  // What the board's own controls get stays theirs on a shared surface: a press in the text field pans nothing.
  if (shared !== undefined) {
    listen(element, 'pointerdown', (e) => e.stopPropagation());
    listen(element, 'dblclick', (e) => e.stopPropagation());
    listen(element, 'contextmenu', (e) => {
      if (!isTyping(e.target)) e.preventDefault();
      e.stopPropagation();
    });
  }

  // Space pans with any tool; a shared surface has that key itself.
  listen(element, 'keydown', (e) => {
    if (shared !== undefined || e.key !== ' ' || e.repeat || !onBoard(e, element) || e.isComposing) return;
    e.preventDefault();
    if (!space) {
      space = true;
      sink.spaceChanged(true);
    }
  });
  const spaceUp = (): void => {
    if (!space) return;
    space = false;
    sink.spaceChanged(false);
  };
  listen(element, 'keyup', (e) => {
    if (e.key === ' ') spaceUp();
  });
  listen(element, 'blur', spaceUp);
  listen(win, 'blur', () => {
    spaceUp();
    cancelAll();
  });

  const cancelAll = (): void => {
    clearLongPress();
    for (const a of [...active.values()]) {
      if (a.route === 'tool') sink.toolCancel();
      release(a.id);
    }
    active.clear();
    setGesture(false);
  };

  return {
    spaceHeld: () => space,
    cancelAll,
    dispose: () => {
      cancelAll();
      for (const d of disposers.splice(0)) d();
    },
  };
};

export { isTyping, onBoard };
