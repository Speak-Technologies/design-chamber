// Present mode (documentation/specs/phase-3-technical.md AD-10, requirement spec §15, B15-1 to B15-5): one screen
// at a time, full size, over the viewer area of the surface that started it. It owns the stage (`present-stage.ts`,
// the wall's own machinery in its `present` presentation), the bar (`present-bar.ts`), the keys
// (`model/present-keys.ts`), the live announcement, real browser fullscreen when the host allows it, and following
// the agent while it rewrites, adds or removes screens. The sequence is the shared one (`present-sequence.ts`), so
// the stage and the PPTX deck always agree.
//
// The view that starts it keeps its wall as it was underneath (inert while Present is up), so Exit gives back the
// camera, the mode and the selection exactly. The page and the rail present independently.

import type { DesignDetailResponse } from '../../shared/api.ts';
import type { FrameToPageMessage } from '../../shared/bridge-protocol.ts';
import { PRESENT_BAR_IDLE_MS } from '../../shared/limits.ts';
import { presentIndexOfFile, presentStartIndex, type PresentChoice, type PresentSequence, type PresentSurface } from '../../shared/present-sequence.ts';
import type { BuildActivity } from '../../guest/build-activity.ts';
import { phaseOf } from '../../guest/build-activity.ts';
import { pillText } from '../model/build-strip-model.ts';
import { currentDevice } from '../components/device.ts';
import { h } from '../components/dom.ts';
import { openMenu } from '../components/kit.ts';
import { pinGlyph, pinNumbers } from '../model/comments-model.ts';
import { commitDigits, escapeAction, missedNumber, movedIndex, presentKeyAction, pushDigit, type DigitBuffer, type PresentKeyAction } from '../model/present-keys.ts';
import {
  barHides,
  counterText,
  foldsPins,
  fullscreenOffReason,
  missingSizeNote,
  moveAnnouncement,
  noScreenNotice,
  NOTHING_TO_PRESENT,
  otherSizeComments,
  paintKeepingKeys,
  pinsAnnouncement,
  pinsLabel,
  PRESENT_PRELOAD_MAX,
  RAIL_FULLSCREEN_OFF,
  presentMenuEntries,
  presentNeighbours,
  presentSequenceFor,
  type PresentWalls,
  reconcileIndex,
  removedNotice,
  shownStepIndex,
  shownTitle,
  stageComments,
} from '../model/present-model.ts';
import type { WallHandle, WallOptions } from '../wall/wall.ts';
import { createLaser } from './laser.ts';
import { createPresentBar } from './present-bar.ts';
import { createPresentStage } from './present-stage.ts';

export type PresentOptions = {
  slug: string;
  surface: PresentSurface;
  /** The rail's compact viewer (smaller gutters and pins). */
  compact: boolean;
  detail: () => DesignDetailResponse;
  onDetail: (listener: () => void) => () => void;
  /** The saved version on show when Present started (read only, no Comment), or null. */
  viewing: { id: string } | null;
  /** Walls: the open wall and Include other walls, read on every layout; null for a page and a canvas with one wall. */
  walls?: () => PresentWalls | null;
  /** The remembered choice (or the surface's default), already checked against the design's sizes. */
  choice: PresentChoice;
  /** The screen to start at (the wall's selected screen), or null for the first. */
  startScreen: string | null;
  comments: Pick<WallOptions, 'createComment' | 'updateComment' | 'deleteComment' | 'onSendComment' | 'onExternal' | 'onNotice' | 'onOpenPart'>;
  /** The design view's build watcher (B15-4), when it has one. */
  build: BuildActivity | undefined;
  /** Saved page data: route the stage frame's writes to the view's one controller. Returns the unsubscribe. */
  attachPageData: (wall: WallHandle) => () => void;
  onChoice: (choice: PresentChoice) => void;
  /** Said once, outside the bar (a toast): "Nothing to present yet.", design.json unreadable. */
  onMessage: (text: string) => void;
  /** Present ended; `screen` is the last one on stage. The view takes its wall back. */
  onExit: (screen: string | null) => void;
};

export type PresentHandle = {
  el: HTMLElement;
  /** The agent rewrote these sources: reload the stage when the one on show is among them. */
  reload: (sources: ReadonlySet<string | null>) => void;
  /** End Present (the same as Exit). */
  exit: () => void;
  /** Anchor state of the stage's pins, for "Send this" (the revision prompt says where each element is). */
  anchorStates: () => ReturnType<WallHandle['anchorStates']>;
  dispose: () => void;
};

/** Present fades in and out over this long (styles.css says the same), not at all under reduced motion. */
const PRESENT_FADE_MS = 120;
const prefersReducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How long "Payment was removed." stays on the bar. */
const REMOVED_NOTICE_MS = 6_000;
/** How long "There is no screen 9." stays on the bar: a reply to a key press, so shorter. */
const NO_SCREEN_NOTICE_MS = 3_500;
/** The page ignores `activity` faster than this (8 a second, §9): a design that floods it changes nothing. */
const ACTIVITY_MIN_GAP_MS = 125;

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);

export const mountPresent = (options: PresentOptions): PresentHandle | null => {
  const { slug, surface } = options;
  const phone = currentDevice().form === 'phone';
  /** The host's frame said no to full screen: the rail's entry is off from then on. */
  let fullscreenRefused = false;
  const canvas = options.detail().design.kind === 'canvas';
  const readOnly = options.viewing !== null;
  let choice: PresentChoice = { ...options.choice };

  const sequenceOf = (detail: DesignDetailResponse): PresentSequence => presentSequenceFor(detail, choice, options.walls?.() ?? null);

  let sequence = sequenceOf(options.detail());
  if (sequence.steps.length === 0 || sequence.viewport === null) {
    options.onMessage(NOTHING_TO_PRESENT);
    return null;
  }
  let index = presentStartIndex(sequence, options.detail().design.screens, options.startScreen);
  /** A screen a link opened that is not in the sequence: its title, until the stage moves. */
  let linked: string | null = null;
  let removed: string | null = null;
  let removedTimer: ReturnType<typeof setTimeout> | null = null;
  let armed = false;
  let digits: DigitBuffer = null;
  let disposed = false;

  const step = () => sequence.steps[index] ?? null;
  const viewportId = (): string => sequence.viewport?.id ?? choice.viewport;

  // ---------------------------------------------------------------- live region
  const live = h('p', { class: 'dc-sr-only', 'aria-live': 'polite', role: 'status' });
  const announce = (text: string): void => {
    // Emptied first, so the same words said twice are read twice.
    live.textContent = '';
    requestAnimationFrame(() => {
      if (!disposed) live.textContent = text;
    });
  };

  // ---------------------------------------------------------------- the stage
  const stage = createPresentStage({
    slug,
    compact: options.compact,
    detail: options.detail(),
    target: () => ({ screen: step()?.screen ?? null, viewport: viewportId() }),
    // The next and previous steps wait loaded, so a move swaps at once (the wall caps them by its live budget).
    neighbours: () => (canvas ? presentNeighbours(sequence.steps.map((entry) => entry.screen), index, PRESENT_PRELOAD_MAX) : []),
    keys: canvas ? 'sequence' : 'scroll',
    comments: options.comments,
    onMessage: (message) => onFrameMessage(message),
    onCluster: (ids, anchor) => openCluster(ids, anchor),
    onStatus: () => paint(),
    onSwipe: (direction) => {
      if (canvas) move(direction);
    },
    onMarginTap: () => {
      comment.disarm();
      stage.wall.closeCard();
      showBar();
    },
    onArmed: (next) => {
      armed = next;
      if (next) laser.off();
      paint();
    },
  });
  const { wall, comment } = stage;
  const laser = createLaser(stage.el, {
    onChange: (on) => {
      if (on) comment.disarm();
      paint();
    },
  });
  /** The frame L was pressed in: it gets the focus back when L comes up (the bridge has no key-up of its own). */
  let laserFrom: HTMLIFrameElement | null = null;
  const onLaserKeyUp = (event: KeyboardEvent): void => {
    if (laserFrom === null || (event.key !== 'l' && event.key !== 'L')) return;
    // Only while the keyboard is still where we parked it. A key-up the frame kept to itself leaves `laserFrom` behind,
    // and an L typed later in a comment must not send the keyboard back to the design.
    if (laserFrom.isConnected && document.activeElement === root) laserFrom.focus({ preventScroll: true });
    laserFrom = null;
  };
  window.addEventListener('keyup', onLaserKeyUp, true);
  if (options.viewing) wall.setVersion(options.viewing.id, false);
  wall.setShowPins(choice.pins);
  const stopPageData = options.attachPageData(wall);

  // ---------------------------------------------------------------- the bar
  const bar = createPresentBar({
    surface,
    onPrevious: () => move('previous'),
    onNext: () => move('next'),
    onPins: () => togglePins(),
    onComment: () => toggleComment(),
    onLaser: () => laser.toggle(),
    onSize: (id) => setViewport(id),
    onOtherSize: () => {
      const other = otherSizeNow();
      if (other) setViewport(other.viewport.id);
    },
    moreEntries: () => menuEntries(),
    onMore: (id) => onMenu(id),
    onExit: () => exit(),
  });

  const root = h(
    'section',
    { class: 'dc-present', 'data-surface': surface, 'data-bar': 'shown', 'data-hides': phone ? null : 'true', 'aria-label': `Present: ${options.detail().design.title}`, tabindex: '-1' },
    stage.el,
    bar.el,
    live,
  );

  // ---------------------------------------------------------------- painting
  // A screen a link opened shows no pins (the wall's rule), so it counts none.
  const commentsNow = () => (linked === null ? stageComments(options.detail().design.comments, step()?.screen ?? null, viewportId()) : []);
  const otherSizeNow = () => (linked === null && !readOnly ? otherSizeComments(options.detail().design.comments, step()?.screen ?? null, viewportId(), options.detail().design.viewports) : null);
  // The rail's width (the fold rule is about the rail, AD-10), not the stage's: the viewer sits a few pixels inside it.
  const width = (): number => document.documentElement.clientWidth;
  const fullscreenOffered = (): boolean => document.fullscreenEnabled === true && typeof root.requestFullscreen === 'function';

  const menuEntries = () =>
    presentMenuEntries({
      surface,
      viewports: options.detail().design.viewports,
      viewport: viewportId(),
      canvas,
      hasDirections: options.detail().design.screens.some((screen) => screen.direction !== undefined),
      includeDirections: choice.includeDirections,
      pinsFolded: foldsPins(surface, width()) && !readOnly,
      pinsShown: choice.pins,
      comment: !readOnly,
      fullscreen: fullscreenOffered(),
      fullscreenOff: fullscreenOffReason({ surface, phone, allowed: fullscreenOffered() && !fullscreenRefused }),
      inFullscreen: document.fullscreenElement === root,
    });

  const paint = (): void => {
    if (disposed) return;
    // The counter and the name follow the picture: a held key moves the target at once, the stage swaps when the new screen is ready.
    const shownAt = linked !== null ? index : shownStepIndex(sequence.steps.map((entry) => entry.screen), index, wall.presentShown());
    const current = sequence.steps[shownAt] ?? step();
    const total = sequence.steps.length;
    const viewport = sequence.viewport;
    const missing = viewport === null ? null : missingSizeNote(sequence.skipped.missingSize.length, viewport.label);
    const open = commentsNow().filter((entry) => entry.status === 'open').length;
    const versionNumber = options.viewing ? Number(options.viewing.id.slice(1)) : null;
    const pageSizes = surface === 'page' && options.detail().design.viewports.length > 1;
    paintKeepingKeys(bar.el, root, () =>
      bar.paint({
        counter: canvas ? counterText(shownAt, total) : null,
        canPrevious: canvas && index > 0,
        canNext: canvas && index < total - 1,
        title: shownTitle(current, linked),
        notes: [...(missing ? [missing] : []), ...(removed ? [removed] : [])],
        version: versionNumber !== null && Number.isFinite(versionNumber) ? `Version ${versionNumber}` : null,
        otherSize: otherSizeNow()?.text ?? null,
        live: liveLine(),
        pins: { label: pinsLabel(open), shown: choice.pins, folded: foldsPins(surface, width()), offered: !readOnly },
        comment: { inBar: surface === 'page', offered: !readOnly, armed },
        laser: laser.active(),
        sizes: pageSizes ? { value: viewportId(), options: options.detail().design.viewports.map((entry) => ({ id: entry.id, label: entry.label })) } : null,
        more: menuEntries().length > 0,
      }),
    );
    root.dataset.armed = armed ? 'true' : 'false';
    scheduleHide();
  };

  /** B15-4: "Writing pricing.html" while the linked agent writes the file on stage; null otherwise. */
  const liveLine = (): string | null => {
    const watcher = options.build;
    const current = step();
    if (!watcher || !current) return null;
    const track = watcher.get();
    const path = track.lastFile?.path ?? null;
    if (phaseOf(track, Date.now()) !== 'writing' || path === null) return null;
    const normalised = path.replaceAll('\\', '/');
    return normalised === current.file || normalised.endsWith(`/${current.file}`) ? pillText('writing', path) : null;
  };
  const stopBuild = options.build?.subscribe(() => paint()) ?? (() => undefined);

  const announceMove = (): void => {
    const current = step();
    announce(moveAnnouncement({ index, total: sequence.steps.length, title: shownTitle(current, linked), comments: commentsNow().length, page: !canvas }));
  };

  // ---------------------------------------------------------------- the page's bar hides when idle
  let idle = false;
  let hovered = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastActivity = 0;
  const setHidden = (): void => {
    const hidden = barHides({ phone, idle, focusInside: bar.el.contains(document.activeElement), menuOpen: bar.el.querySelector('[aria-expanded="true"]') !== null, cardOpen: wall.cardEl() !== null, armed, hovered });
    root.dataset.bar = hidden ? 'hidden' : 'shown';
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
  const onActivity = (): void => {
    const now = performance.now();
    if (now - lastActivity < ACTIVITY_MIN_GAP_MS) return;
    lastActivity = now;
    showBar();
  };
  root.addEventListener('pointermove', onActivity);
  root.addEventListener('pointerdown', showBar);
  root.addEventListener('focusin', showBar);
  bar.el.addEventListener('pointerenter', () => {
    hovered = true;
    setHidden();
  });
  bar.el.addEventListener('pointerleave', () => {
    hovered = false;
    setHidden();
  });

  // ---------------------------------------------------------------- moving
  const clearRemoved = (): void => {
    if (removedTimer !== null) clearTimeout(removedTimer);
    removedTimer = null;
    removed = null;
  };

  /** Put `next` on stage: the card closes (its words stay as a draft), Comment disarms, and the move is said. */
  const goTo = (next: number): void => {
    comment.disarm();
    wall.closeCard();
    const wasLinked = linked !== null;
    linked = null;
    if (next === index && !wasLinked) return;
    laser.clear();
    index = next;
    clearRemoved();
    wall.setPresentTarget();
    paint();
    announceMove();
  };

  const move = (action: 'next' | 'previous' | 'first' | 'last'): void => {
    const next = movedIndex(index, sequence.steps.length, action);
    // A link took the stage elsewhere: the same step brings it back, as the next arrow would.
    if (next === null) {
      if (linked !== null) goTo(index);
      return;
    }
    goTo(next);
  };

  /** A reply to a key on the bar's notes line for a moment, and read out. */
  const say = (text: string): void => {
    clearRemoved();
    removed = text;
    removedTimer = setTimeout(() => {
      removed = null;
      paint();
    }, NO_SCREEN_NOTICE_MS);
    paint();
    announce(text);
  };

  const remember = (): void => options.onChoice({ ...choice });

  const togglePins = (): void => {
    if (readOnly) return;
    choice = { ...choice, pins: !choice.pins };
    wall.setShowPins(choice.pins);
    remember();
    paint();
    announce(pinsAnnouncement(choice.pins));
  };

  const toggleComment = (): void => {
    if (readOnly) return;
    if (comment.armed()) comment.disarm();
    else {
      wall.closeCard();
      comment.arm();
    }
  };

  /** The sequence was asked again (another size, directions in or out): the same screen when it is still in, else where it would start. */
  const resequence = (): void => {
    const screen = step()?.screen ?? null;
    const next = sequenceOf(options.detail());
    if (next.steps.length === 0) {
      options.onMessage('Nothing to present at that size.');
      return;
    }
    sequence = next;
    linked = null;
    index = presentStartIndex(sequence, options.detail().design.screens, screen);
    clearRemoved();
    comment.disarm();
    wall.setPresentTarget();
    paint();
    announceMove();
  };

  const setViewport = (id: string): void => {
    if (id === viewportId()) return;
    const previous = choice;
    choice = { ...choice, viewport: id };
    const next = sequenceOf(options.detail());
    if (next.steps.length === 0) {
      choice = previous;
      options.onMessage('Nothing to present at that size.');
      paint();
      return;
    }
    remember();
    resequence();
  };

  const onMenu = (id: string): void => {
    if (id.startsWith('size:')) setViewport(id.slice('size:'.length));
    else if (id === 'directions') {
      choice = { ...choice, includeDirections: !choice.includeDirections };
      remember();
      resequence();
    } else if (id === 'pins') togglePins();
    else if (id === 'comment') toggleComment();
    else if (id === 'fullscreen') toggleFullscreen();
  };

  /** Folded pins: the stage cannot zoom, so their comments are listed and the pick opens its card. */
  const openCluster = (ids: readonly string[], anchor: HTMLElement): void => {
    const all = options.detail().design.comments;
    const numbers = pinNumbers(all);
    const entries = ids.flatMap((id) => {
      const found = all.find((entry) => entry.id === id);
      if (!found) return [];
      const text = found.body.length > 60 ? `${found.body.slice(0, 57)}…` : found.body;
      return [{ id, label: `${pinGlyph(found, numbers.get(id) ?? 0)}. ${text}` }];
    });
    openMenu(anchor, entries, (id) => wall.openPin(id));
  };

  // ---------------------------------------------------------------- fullscreen (only when the host allows it)
  const toggleFullscreen = (): void => {
    if (!fullscreenOffered()) return;
    const request = document.fullscreenElement === root ? document.exitFullscreen() : root.requestFullscreen();
    // A refusal (no user gesture, a policy) leaves Present as it is; the stage already fills the surface.
    void request.catch(() => {
      fullscreenRefused = true;
      paint();
      options.onMessage(fullscreenOffReason({ surface, phone, allowed: false }) === null ? 'Full screen isn’t available here. Present carries on in this view.' : RAIL_FULLSCREEN_OFF);
    });
  };
  const onFullscreen = (): void => paint();
  document.addEventListener('fullscreenchange', onFullscreen);

  // ---------------------------------------------------------------- keys
  const runKey = (action: PresentKeyAction): void => {
    showBar();
    switch (action.type) {
      case 'next':
      case 'previous':
      case 'first':
      case 'last':
        move(action.type);
        return;
      case 'pins':
        togglePins();
        return;
      case 'laser':
        laser.hold();
        return;
      case 'digit':
        digits = pushDigit(digits, action.digit, Date.now());
        return;
      case 'enter': {
        const total = sequence.steps.length;
        const target = commitDigits(digits, Date.now(), total);
        const missed = missedNumber(digits, Date.now(), total);
        digits = null;
        if (target !== null) goTo(target);
        else if (missed !== null) say(noScreenNotice(missed));
        return;
      }
      case 'escape': {
        const what = escapeAction({ laser: laser.active(), armed: comment.armed(), cardOpen: wall.cardEl() !== null });
        if (what === 'laser-off') laser.off();
        else if (what === 'disarm') comment.disarm();
        else if (what === 'close-card') {
          wall.closeCard();
          wall.focus();
        } else exit();
        return;
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // The comment card and every field keep their keys (the card's own Esc closes it and keeps the words).
    if (event.target instanceof Element && event.target.closest('.dc-pop, .dc-editor')) return;
    // So does the open size list: its arrows, Enter and Esc are its own.
    if (event.target instanceof Element && event.target.closest('[role="listbox"]')) return;
    // So do the ⋯ and Pins menus, which in full screen are mounted inside Present.
    if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
    if (event.isComposing || isEditable(event.target)) return;
    // A focused bar button takes Space and Enter as a press, like any button.
    if ((event.key === ' ' || event.key === 'Enter') && event.target instanceof Element && event.target.closest('button, [role="button"], [role="combobox"]')) return;
    const action = presentKeyAction({ key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, keys: canvas ? 'sequence' : 'scroll' });
    if (!action) {
      showBar();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    runKey(action);
  };
  root.addEventListener('keydown', onKeyDown, true);

  // ---------------------------------------------------------------- the frame's messages
  function onFrameMessage(message: FrameToPageMessage): boolean {
    switch (message.type) {
      case 'activity':
        onActivity();
        return true;
      case 'swipe':
        if (canvas) move(message.direction);
        return true;
      case 'key': {
        // The bridge only forwards keys from outside the design's fields; every one of them is Present's on the stage.
        const action = presentKeyAction({ key: message.key, shift: message.shift, ctrl: message.ctrl, meta: message.meta, alt: false, keys: canvas ? 'sequence' : 'scroll' });
        if (action?.type === 'laser' && document.activeElement instanceof HTMLIFrameElement) {
          // Focus comes to us, so we hear L come up.
          laserFrom = document.activeElement;
          root.focus({ preventScroll: true });
        }
        if (action) runKey(action);
        return true;
      }
      case 'navigate': {
        const at = presentIndexOfFile(sequence, message.href);
        if (at >= 0) {
          goTo(at);
          return true;
        }
        // Not in the sequence: the wall opens it in the frame (pins hide, as on the wall), and the bar says "(linked)".
        const target = options.detail().design.screens.find((screen) => screen.file === message.href);
        if (target) {
          comment.disarm();
          wall.closeCard();
          linked = target.title;
          paint();
          announceMove();
        }
        return false;
      }
      default:
        return false;
    }
  }

  // ---------------------------------------------------------------- following the agent
  const stopDetail = options.onDetail(() => {
    const detail = options.detail();
    if (detail.designJson === 'invalid') {
      options.onMessage('design.json can’t be read right now, so Present closed.');
      exit();
      return;
    }
    wall.setDetail(detail);
    const screen = step()?.screen ?? null;
    const title = step()?.title ?? '';
    const next = sequenceOf(detail);
    const place = reconcileIndex({ screen, index }, next);
    if (place.empty) {
      options.onMessage(NOTHING_TO_PRESENT);
      exit();
      return;
    }
    sequence = next;
    if (place.removed) {
      index = place.index;
      linked = null;
      clearRemoved();
      removed = removedNotice(title);
      removedTimer = setTimeout(() => {
        removed = null;
        paint();
      }, REMOVED_NOTICE_MS);
      wall.setPresentTarget();
      announce(`${removed} ${moveAnnouncement({ index, total: sequence.steps.length, title: shownTitle(step(), null), comments: commentsNow().length, page: !canvas })}`);
    } else index = place.index;
    paint();
  });

  // A resize (the rail dragged wider, fullscreen) refits the screen through the wall's own observer; the bar folds Pins under 320 px.
  const resized = new ResizeObserver(() => paint());
  resized.observe(root);

  // ---------------------------------------------------------------- exit
  let exited = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  const exit = (): void => {
    if (exited) return;
    exited = true;
    const screen = step()?.screen ?? null;
    if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => undefined);
    const finish = (): void => {
      closeTimer = null;
      if (disposed) return;
      dispose();
      options.onExit(screen);
    };
    // The stage fades out (styles.css) before the wall comes back; nothing on it takes a key or a press meanwhile.
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    root.dataset.closing = 'true';
    root.inert = true;
    closeTimer = setTimeout(finish, PRESENT_FADE_MS);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (closeTimer !== null) clearTimeout(closeTimer);
    if (idleTimer !== null) clearTimeout(idleTimer);
    clearRemoved();
    resized.disconnect();
    window.removeEventListener('keyup', onLaserKeyUp, true);
    laser.dispose();
    document.removeEventListener('fullscreenchange', onFullscreen);
    root.removeEventListener('keydown', onKeyDown, true);
    stopDetail();
    stopBuild();
    stopPageData();
    bar.dispose();
    stage.dispose();
    root.remove();
  };

  paint();
  queueMicrotask(() => {
    if (disposed) return;
    wall.focus();
    announceMove();
  });

  return {
    el: root,
    reload: (sources) => {
      if (disposed) return;
      wall.reload(sources);
    },
    exit,
    anchorStates: () => wall.anchorStates(),
    dispose,
  };
};
