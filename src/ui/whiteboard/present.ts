// Present on a whiteboard (WP-W6, WB AD-22 "Present"): the board page's sections one at a time, in present order, on
// the board view that is already there. The camera moves from section to section and everything outside the section is
// covered, so what is on screen is what the PDF page holds. It is Phase 3's Present shell: the same bar, the same keys
// (`model/present-keys.ts`) and, on the full-screen page, a bar that hides when idle. Swipe on touch; Esc puts the
// camera and the selection back. The sequence is the shared one (`shared/board/present.ts`). Nothing here writes.

import { boardPresentSequence, type BoardPresentStep } from '../../shared/board/present.ts';
import { PAGE_MARGIN, EMPTY_PAGE_REGION } from '../../shared/board/picture-plan.ts';
import { rotatedBounds } from '../../shared/board/scene/build.ts';
import { lightLook } from '../../shared/board/scene/look.ts';
import { WIDGET_ROW } from '../../shared/board/widgets.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { BOARD_CAMERA_SCALE_MAX, PRESENT_BAR_IDLE_MS } from '../../shared/limits.ts';
import type { Rect } from '../../shared/types.ts';
import { h } from '../components/dom.ts';
import { fitBoardBox } from '../model/board/camera.ts';
import { commitDigits, missedNumber, movedIndex, presentKeyAction, pushDigit, type DigitBuffer, type PresentKeyAction } from '../model/present-keys.ts';
import { barHides, counterText, fullscreenOffReason, paintKeepingKeys, pinsAnnouncement, RAIL_FULLSCREEN_OFF, swipeOf } from '../model/present-model.ts';
import { currentDevice } from '../components/device.ts';
import { createLaser } from '../present/laser.ts';
import { createPresentBar } from '../present/present-bar.ts';
import type { BoardPointer, BoardTool, BoardView } from './render/board-view-types.ts';

/** How long "There is no section 9." and "That section was removed." stay on the bar. */
const NOTICE_MS = 3_500;
/** A press that moved less than this is a tap. */
const TAP_SLOP_PX = 8;
/** Space around a section on the stage, px. */
const PADDING_PAGE_PX = 24;
const PADDING_COMPACT_PX = 8;
/** The least a finger can hit, px (`--dc-touch`). */
const TOUCH_PX = 44;

/** What Present lends to what stays usable on a presented section (the widgets): it keeps its keys and its swipes. */
export type PresentPorts = {
  /** Where the keyboard's buttons go: over the board, before the bar in the Tab order. */
  layer: HTMLElement;
  /** Under the slide, above the bar: where full-size controls go for a finger. */
  dock: HTMLElement;
  /** Where the focus goes when a button under it goes away. */
  home: HTMLElement;
  /** A sentence shown on the bar (the editor's notices are away), and said. */
  say: (text: string) => void;
  /** Said to screen readers only. */
  announce: (text: string) => void;
};

export type PresentControls = {
  /** The section on show (null: the whole board page), or the camera or the board moved. */
  place: (box: Rect | null) => void;
  /** Whether the section's controls also go in the dock (`wanted`: the drawn ones are too small for a finger). */
  dock: (box: Rect | null, wanted: boolean) => void;
  dispose: () => void;
};

export type BoardPresentOptions = {
  surface: 'page' | 'rail';
  /** A finger is the pointer. */
  coarse: boolean;
  /** The editor's own box: it is marked as presenting, and the bar goes into it. */
  frame: HTMLElement;
  /** What holds the board view: the cover around the section goes into it. */
  stage: HTMLElement;
  view: BoardView;
  board: () => BoardFile | null;
  /** The board page to present. */
  pageId: string;
  /** Open comments, so the Pins button is offered only when there is something to pin. */
  openComments: () => number;
  title: () => string;
  /** The section to start at (the selected one), or null for the first. */
  startAt: string | null;
  /** Present has ended; the editor puts its tool, selection and camera back. */
  onExit: () => void;
  onMessage: (text: string) => void;
  /** Controls that keep working while presenting (checklist rows, timer buttons). */
  controls?: (ports: PresentPorts) => PresentControls;
};

export type BoardPresent = {
  /** The board changed (the agent wrote, a section moved or went). */
  update: () => void;
  exit: () => void;
  /** Take it all down without the exit hand-back (the editor is going). */
  dispose: () => void;
};

const nameOf = (step: BoardPresentStep): string => stripDisplayControls(step.title).trim() || (step.section === null ? 'Board page' : 'Untitled section');

export const mountBoardPresent = (options: BoardPresentOptions): BoardPresent | null => {
  const { frame, stage, view } = options;
  const win = frame.ownerDocument.defaultView ?? window;
  const board = options.board();
  let steps = board === null ? [] : boardPresentSequence(board, options.pageId);
  if (steps.length === 0) {
    options.onMessage('There is nothing to present on this board page yet.');
    return null;
  }
  let index = Math.max(0, steps.findIndex((step) => step.section !== null && step.section === options.startAt));
  let notice: string | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let digits: DigitBuffer = null;
  let pins = true;
  let disposed = false;
  /** The box the camera was last moved to, so a board change that leaves it alone does not undo the user's pinch. */
  let shownBox = '';

  // ---------------------------------------------------------------- what is drawn over the board
  const cover = h('div', { class: 'dc-wb-present-cover', 'data-present-keep': 'true', 'aria-hidden': 'true', hidden: true });
  const live = h('p', { class: 'dc-sr-only', 'aria-live': 'polite', role: 'status' });
  const announce = (text: string): void => {
    live.textContent = '';
    win.requestAnimationFrame(() => {
      if (!disposed) live.textContent = text;
    });
  };

  const phone = currentDevice().form === 'phone';
  /** The host's frame said no to full screen: the rail's entry is off from then on. */
  let fullscreenRefused = false;
  const bar = createPresentBar({
    surface: options.surface,
    words: { group: 'Sections', previous: 'Previous section', next: 'Next section' },
    onPrevious: () => move('previous'),
    onNext: () => move('next'),
    onPins: () => togglePins(),
    onComment: () => undefined,
    onLaser: () => laser.toggle(),
    onSize: () => undefined,
    onOtherSize: () => undefined,
    moreEntries: () => {
      const off = fullscreenOffReason({ surface: options.surface, phone, allowed: fullscreenOffered() && !fullscreenRefused });
      return [off === null ? { id: 'fullscreen', label: frame.ownerDocument.fullscreenElement === frame ? 'Leave full screen' : 'Full screen' } : { id: 'fullscreen', label: 'Full screen', disabled: true, reason: off }];
    },
    onMore: (id) => {
      if (id === 'fullscreen') toggleFullscreen();
    },
    onExit: () => exit(),
  });
  const layer = h('div', { class: 'dc-wb-present-controls' });
  const dock = h('div', { class: 'dc-wb-present-dock', role: 'group', 'aria-label': 'Controls on this section', hidden: true });
  /** The room the dock takes under the slide, px, as it was when the camera was last moved. */
  let docked = 0;
  const root = h('section', { class: 'dc-present dc-wb-present', 'data-surface': options.surface, 'data-bar': 'shown', 'data-hides': phone ? null : 'true', 'aria-label': `Present: ${options.title()}`, tabindex: '-1' }, layer, dock, bar.el, live);
  let controls: PresentControls | null = null;
  // Over the whole of Present: the slide and the controls on it (the bar stays above).
  const laser = createLaser(root, { onChange: () => paint() });
  const fullscreenOffered = (): boolean => frame.ownerDocument.fullscreenEnabled === true && typeof frame.requestFullscreen === 'function';

  const step = (): BoardPresentStep | undefined => steps[index];

  const paint = (): void => {
    if (disposed) return;
    const current = step();
    paintKeepingKeys(bar.el, root, () =>
      bar.paint({
        counter: counterText(index, steps.length),
        canPrevious: index > 0,
        canNext: index < steps.length - 1,
        title: current === undefined ? '' : nameOf(current),
        notes: notice === null ? [] : [notice],
        version: null,
        otherSize: null,
        live: null,
        pins: { label: 'Pins', shown: pins, folded: frame.clientWidth < 320, offered: options.openComments() > 0 },
        comment: { inBar: false, offered: false, armed: false },
        laser: laser.active(),
        sizes: null,
        more: fullscreenOffered() || fullscreenOffReason({ surface: options.surface, phone, allowed: false }) !== null,
      }),
    );
    scheduleHide();
  };

  const say = (text: string): void => {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    notice = text;
    noticeTimer = setTimeout(() => {
      notice = null;
      paint();
    }, NOTICE_MS);
    paint();
    announce(text);
  };

  // ---------------------------------------------------------------- the camera and the cover
  /** The whole board page: everything on it, with a margin. */
  const pageBox = (): Rect => {
    const boxes = (view.page()?.items ?? []).flatMap((item) => {
      const at = view.itemFrame(item.id);
      return at === undefined ? [] : [rotatedBounds(at, at.rotation)];
    });
    if (boxes.length === 0) return { ...EMPTY_PAGE_REGION };
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const right = Math.max(...boxes.map((b) => b.x + b.w));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    return { x: left - PAGE_MARGIN, y: top - PAGE_MARGIN, w: right - left + PAGE_MARGIN * 2, h: bottom - top + PAGE_MARGIN * 2 };
  };

  const placeCover = (): void => {
    const box = step()?.box ?? null;
    controls?.place(box);
    cover.hidden = box === null;
    if (box === null) return;
    const from = view.toScreen({ x: box.x, y: box.y });
    const to = view.toScreen({ x: box.x + box.w, y: box.y + box.h });
    cover.style.left = `${from.x}px`;
    cover.style.top = `${from.y}px`;
    cover.style.width = `${Math.max(0, to.x - from.x)}px`;
    cover.style.height = `${Math.max(0, to.y - from.y)}px`;
    cover.style.borderRadius = box.w > 0 ? `${(lightLook.radius.section * Math.max(0, to.x - from.x)) / box.w}px` : '0';
  };

  /** Move to the step on show. `animate` glides there (a cut under reduced motion, the view's own rule). */
  const frameStep = (animate: boolean): void => {
    const current = step();
    if (current === undefined) return;
    const box = current.box ?? pageBox();
    shownBox = JSON.stringify([current.section, box]);
    const width = stage.clientWidth;
    // The bar floats over the foot of the stage on the page and takes the foot on the rail and phone: keep clear of it.
    const foot = bar.el.offsetHeight + (options.surface === 'page' ? 2 * 16 : 0);
    const height = Math.max(80, stage.clientHeight - foot);
    // The page's bar floats, so it takes no room of its own: the dock stands clear of it.
    if (options.surface === 'page') dock.style.marginBottom = `${foot}px`;
    if (width <= 0) return;
    const padding = options.surface === 'page' ? PADDING_PAGE_PX : PADDING_COMPACT_PX;
    const fit = (room: number): ReturnType<typeof fitBoardBox> => fitBoardBox(box, { width, height: room }, { padding, maxScale: BOARD_CAMERA_SCALE_MAX });
    let camera = fit(height);
    // On an upright touch screen there is room under the slide: controls drawn too small for a finger go there too.
    controls?.dock(current.box, options.coarse && stage.clientHeight > width && WIDGET_ROW * camera.scale < TOUCH_PX);
    docked = dock.offsetHeight;
    if (docked > 0) camera = fit(Math.max(80, height - docked));
    view.setCamera(camera, { animate });
    placeCover();
  };

  // ---------------------------------------------------------------- moving
  const goTo = (next: number): void => {
    if (next === index) return;
    laser.clear();
    index = next;
    notice = null;
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    paint();
    frameStep(true);
    const current = step();
    announce(`Section ${index + 1} of ${steps.length}${current === undefined ? '.' : `: ${nameOf(current)}.`}`);
  };
  const move = (action: 'next' | 'previous' | 'first' | 'last'): void => {
    const next = movedIndex(index, steps.length, action);
    if (next !== null) goTo(next);
  };

  const togglePins = (): void => {
    if (options.openComments() === 0) return;
    pins = !pins;
    frame.dataset.pins = pins ? 'on' : 'off';
    paint();
    announce(pinsAnnouncement(pins));
  };

  const toggleFullscreen = (): void => {
    if (!fullscreenOffered()) return;
    const request = frame.ownerDocument.fullscreenElement === frame ? frame.ownerDocument.exitFullscreen() : frame.requestFullscreen();
    void request.catch(() => {
      fullscreenRefused = true;
      say(fullscreenOffReason({ surface: options.surface, phone, allowed: false }) === null ? 'Full screen isn’t available here.' : RAIL_FULLSCREEN_OFF);
    });
  };

  // ---------------------------------------------------------------- the page's bar hides when idle
  let idle = false;
  let hovered = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const setHidden = (): void => {
    root.dataset.bar = barHides({ phone, idle, focusInside: bar.el.contains(frame.ownerDocument.activeElement), menuOpen: bar.el.querySelector('[aria-expanded="true"]') !== null, cardOpen: false, armed: false, hovered }) ? 'hidden' : 'shown';
    frame.dataset.bar = root.dataset.bar;
  };
  const scheduleHide = (): void => {
    if (phone) return;
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idle = true;
      setHidden();
    }, PRESENT_BAR_IDLE_MS);
    setHidden();
  };
  const showBar = (): void => {
    idle = false;
    scheduleHide();
  };
  const onPointerMove = (): void => showBar();
  const onBarEnter = (): void => {
    hovered = true;
    setHidden();
  };
  const onBarLeave = (): void => {
    hovered = false;
    setHidden();
  };

  // ---------------------------------------------------------------- swipe: the view hands one finger (or the mouse) to this tool
  let press: { x: number; y: number; time: number } | null = null;
  const tool: BoardTool = {
    id: 'present',
    cursor: 'default',
    down: (p: BoardPointer) => {
      press = { x: p.screen.x, y: p.screen.y, time: p.time };
      showBar();
      return true;
    },
    up: (p: BoardPointer) => {
      const from = press;
      press = null;
      if (from === null) return;
      const dx = p.screen.x - from.x;
      const dy = p.screen.y - from.y;
      if (Math.hypot(dx, dy) < TAP_SLOP_PX) return;
      const direction = swipeOf(dx, dy, p.time - from.time);
      if (direction !== null) move(direction);
    },
    cancel: () => void (press = null),
  };

  // ---------------------------------------------------------------- keys (before anything the board would do with them)
  const runKey = (action: PresentKeyAction): void => {
    showBar();
    switch (action.type) {
      case 'next':
      case 'previous':
      case 'first':
      case 'last':
        move(action.type);
        return;
      case 'digit':
        digits = pushDigit(digits, action.digit, Date.now());
        return;
      case 'enter': {
        const target = commitDigits(digits, Date.now(), steps.length);
        const missed = missedNumber(digits, Date.now(), steps.length);
        digits = null;
        if (target !== null) goTo(target);
        else if (missed !== null) say(`There is no section ${missed}.`);
        return;
      }
      case 'escape':
        if (laser.active()) laser.off();
        else exit();
        return;
      case 'laser':
        laser.hold();
        return;
      case 'pins':
        togglePins();
        return;
    }
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    // The ⋯ menu and a focused button keep their keys.
    if (target?.closest('[role="menu"]')) return;
    if ((event.key === ' ' || event.key === 'Enter') && target?.closest('button, [role="button"]')) return;
    if (event.key === 'Tab') {
      // The board would walk its items with Tab: from the board the key goes on to the bar instead.
      if (target !== null && view.element.contains(target)) event.stopPropagation();
      return;
    }
    const action = presentKeyAction({ key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, keys: 'sequence' });
    // Nothing else reaches the board while presenting (its tool and editing keys would change it).
    event.stopPropagation();
    if (action === null) {
      showBar();
      return;
    }
    event.preventDefault();
    runKey(action);
  };
  const swallow = (event: Event): void => {
    // A long list of controls still scrolls with a wheel, and so does a menu (in full screen it is inside the board's frame).
    if (event.type === 'wheel' && event.target instanceof Element && (dock.contains(event.target) || event.target.closest('[role="menu"]'))) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // Nothing is put on the board while presenting: not from the clipboard and not from a dropped file.
  const KEPT_OUT = ['paste', 'cut', 'dragenter', 'dragover', 'drop'] as const;

  // ---------------------------------------------------------------- following the board
  const update = (): void => {
    if (disposed) return;
    const next = options.board();
    const fresh = next === null ? [] : boardPresentSequence(next, options.pageId);
    if (fresh.length === 0) {
      options.onMessage('This board page is gone, so Present closed.');
      exit();
      return;
    }
    const was = step();
    const at = was?.section == null ? -1 : fresh.findIndex((one) => one.section === was.section);
    const removed = was?.section != null && at === -1;
    steps = fresh;
    index = at === -1 ? Math.min(index, steps.length - 1) : at;
    const current = step();
    paint();
    if (current !== undefined && shownBox !== JSON.stringify([current.section, current.box ?? pageBox()])) frameStep(false);
    else {
      placeCover();
      // A task came or went: the slide moves to leave the dock its new room.
      if (dock.offsetHeight !== docked) frameStep(false);
    }
    if (removed) say('That section was removed.');
  };

  const resized = new ResizeObserver(() => {
    frameStep(false);
    paint();
  });
  const stopFrames = view.onFrame(() => placeCover());

  // ---------------------------------------------------------------- start and end
  stage.append(cover);
  frame.dataset.presenting = 'true';
  frame.dataset.pins = 'on';
  frame.append(root);
  view.setTool(tool);
  frame.addEventListener('keydown', onKeyDown, true);
  frame.addEventListener('wheel', swallow, { capture: true, passive: false });
  frame.addEventListener('contextmenu', swallow, true);
  for (const type of KEPT_OUT) frame.addEventListener(type, swallow, true);
  frame.addEventListener('pointermove', onPointerMove);
  bar.el.addEventListener('pointerenter', onBarEnter);
  bar.el.addEventListener('pointerleave', onBarLeave);
  const onFullscreen = (): void => paint();
  frame.ownerDocument.addEventListener('fullscreenchange', onFullscreen);
  // Comment pins are for reading while presenting: nothing on them takes a press or the keyboard.
  const pinLayers = [...stage.querySelectorAll<HTMLElement>('.dc-wb-pins')];
  for (const layer of pinLayers) layer.inert = true;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    controls?.dispose();
    laser.dispose();
    if (idleTimer !== null) clearTimeout(idleTimer);
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    resized.disconnect();
    stopFrames();
    frame.removeEventListener('keydown', onKeyDown, true);
    frame.removeEventListener('wheel', swallow, true);
    frame.removeEventListener('contextmenu', swallow, true);
    for (const type of KEPT_OUT) frame.removeEventListener(type, swallow, true);
    frame.removeEventListener('pointermove', onPointerMove);
    frame.ownerDocument.removeEventListener('fullscreenchange', onFullscreen);
    for (const layer of pinLayers) layer.inert = false;
    if (frame.ownerDocument.fullscreenElement === frame) void frame.ownerDocument.exitFullscreen().catch(() => undefined);
    cover.remove();
    bar.dispose();
    root.remove();
    delete frame.dataset.presenting;
    delete frame.dataset.pins;
    delete frame.dataset.bar;
  };

  const exit = (): void => {
    if (disposed) return;
    dispose();
    options.onExit();
  };

  paint();
  // A widget's notice (time's up, a locked widget) brings a hidden bar back, or it would be said where nobody sees it.
  const sayShown = (text: string): void => {
    idle = false;
    say(text);
  };
  controls = options.controls?.({ layer, dock, home: root, say: sayShown, announce }) ?? null;
  frameStep(false);
  resized.observe(stage);
  queueMicrotask(() => {
    if (disposed) return;
    root.focus({ preventScroll: true });
    const current = step();
    if (current !== undefined) announce(`Presenting. Section ${index + 1} of ${steps.length}: ${nameOf(current)}.`);
  });

  return { update, exit, dispose };
};
