// Watch the agent build, on a data page (documentation/specs/phase-5-watch.md, C3). The agent saves data.json whole; what
// is new in a save is shown part by part, each in the box the plan already gave it: a dashed box until its turn, then
// the card. The player keeps the time, the bar says what is happening and the pointer goes where the work is.
//
// The page itself is always complete. Only drawing and pressing wait: a part not shown yet is inert and out of sight,
// so nothing can press it, comment on it or filter by it, while export, Present, read aloud and the Story view use the
// whole page. A part already on screen, one the user is in, or one holding the user's own change is never held.
// The page is never scrolled for the user: only "Agent is over here", which they press, goes anywhere.

import { batchAgentFiles, watchBuildActivity, type BuildSource, type BuildTrack } from '../../guest/build-activity.ts';
import { createWatchPlayer, type WatchState } from '../../guest/watch/player.ts';
import { TABLE } from '../../shared/data/scene/table.ts';
import { GUARD_QUIET_TURN_MS } from '../../shared/limits.ts';
import { dataSteps } from '../../shared/watch/data-steps.ts';
import type { WatchStep } from '../../shared/watch/types.ts';
import { driveBuildStrip } from '../components/build-strip.ts';
import { h } from '../components/dom.ts';
import { mountWatchBar, watchPrefs, type WatchBarHandle } from '../components/watch-bar.ts';
import { mountWatchPointer, type WatchPointerHandle } from '../components/watch-pointer.ts';
import { feed, guestHost, host as hostCalls } from '../guest.ts';

/** A save this long after the linked chat went idle is still its last one; a later one is somebody else's and just appears. */
const LAST_SAVE_MS = 5_000;
/** Back from another tab: what was saved meanwhile is there at once, not played from the start. */
const BACK_QUIET_MS = 1_500;
/** Room kept above what "Agent is over here" scrolls to. */
const GO_PADDING_PX = 16;
const FADE_MS = 220;
const WIPE_MS = 480;
const ROW_MS = 60;
/** More rows than this appear together after the first ones have followed one another. */
const ROWS_SHOWN = 10;

export type DataWatchDeps = {
  slug: string;
  /** The box of the scroll area (and of the Story view in its place): the bar and the pointer are laid over it. */
  area: HTMLElement;
  scroll: HTMLElement;
  grid: HTMLElement;
  /** The rail or a phone. */
  compact: boolean;
  /** The card of a part now on the dashboard. */
  partEl: (id: string) => HTMLElement | null;
  /** Draws a part that was waiting for the view to come near it. */
  drawPart: (id: string) => void;
  /** The part's numbers are in (an error is an answer too). */
  loaded: (id: string) => boolean;
  /** Parts the user is in or has something on: the keyboard, an open working, a comment. */
  inUse: () => ReadonlySet<string>;
  /** The linked chat, from the library's summary. */
  source: () => BuildSource | null;
  onSource: (listener: () => void) => () => void;
  /** Present or the Story view is on show: nothing is held. */
  away: () => boolean;
  showDashboard: () => void;
  openChat: () => void;
  /** Things moved that keep their own places (the comment pins). */
  onMoved: () => void;
};

export type DataWatch = {
  /** A new reading of the page, before it is drawn: what the agent added is held. */
  save: (before: unknown, after: unknown) => void;
  /** The user's own change: what it touched is left on screen from now on. */
  own: (before: unknown, after: unknown) => void;
  /** After every draw: cards that wait are covered. */
  paint: () => void;
  /** The user reached for these: shown at once. */
  reach: (ids: readonly string[]) => void;
  /** The user did something with this part. */
  touch: (id: string) => void;
  /** Numbers arrived: a step that waits for them can go. */
  contentReady: () => void;
  /** Show everything now. */
  stop: () => void;
  dispose: () => void;
};

export const mountDataWatch = (deps: DataWatchDeps): DataWatch => {
  const { area, scroll, grid } = deps;
  const doc = area.ownerDocument;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cleanups: (() => void)[] = [];
  let bar: WatchBarHandle | null = null;
  let pointer: WatchPointerHandle | null = null;
  let disposed = false;

  /** A save by the agent has been reported, and the page has not been read since. */
  let agentSave = false;
  /** Held for a save the player gets in a moment (`save`). */
  let incoming: ReadonlySet<string> = new Set();
  const touched = new Set<string>();
  let hiddenUntil = 0;
  /** The cards covered now, by part. */
  const covered = new Map<string, { el: HTMLElement; box: HTMLElement }>();

  // ---- what waits ----

  const player = createWatchPlayer({
    onChange: (state) => changed(state),
    onStep: (step, timing) => pointer?.visit(step, timing),
    ready: (step) => step.hold.every((id) => deps.loaded(id)),
    onRelease: (ids) => {
      paint();
      // Skip and Stop show everything at once; only a step's own arrival is played.
      if (player.state().phase !== 'idle') for (const id of ids) appear(id);
      pointer?.arrived(ids);
    },
  });

  const uncover = (id: string): void => {
    const one = covered.get(id);
    if (one === undefined) return;
    one.box.remove();
    delete one.el.dataset.watch;
    one.el.inert = false;
    covered.delete(id);
    deps.drawPart(id);
  };

  const cover = (id: string): void => {
    const el = deps.partEl(id);
    let one = covered.get(id);
    if (el === null || (one !== undefined && one.el !== el)) uncover(id);
    if (el === null) return;
    one = covered.get(id);
    if (one === undefined) {
      one = { el, box: h('div', { class: 'dc-data-watch-box', 'aria-hidden': 'true', 'data-watch-part': id }) };
      el.dataset.watch = 'held';
      el.inert = true;
      covered.set(id, one);
      el.before(one.box);
    }
    const { left, top, width, height } = el.style;
    Object.assign(one.box.style, { left, top, width, height });
  };

  const paint = (): void => {
    const held = new Set([...incoming, ...player.state().held]);
    for (const id of [...covered.keys()]) if (!held.has(id)) uncover(id);
    for (const id of held) cover(id);
    pointer?.frame();
  };

  /** Numbers fade in, charts wipe in, table rows follow one another. */
  const appear = (id: string): void => {
    const el = deps.partEl(id);
    if (el === null || calm.matches) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
    const kind = el.dataset.kind;
    if (kind === 'number' || kind === 'text') return;
    // The editable table draws its own rows.
    const rows = [...el.querySelectorAll('tbody tr')];
    if (el.classList.contains('dc-saved-part')) {
      rows.slice(0, ROWS_SHOWN).forEach((row, n) => row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, delay: n * ROW_MS, easing: 'ease-out', fill: 'backwards' }));
      return;
    }
    const body = el.querySelector<HTMLElement>('.dc-data-part-body');
    if (body === null) return;
    if (kind !== 'table') {
      body.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: WIPE_MS, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' });
      return;
    }
    const tall = body.querySelector('svg')?.height.baseVal.value ?? 0;
    const count = Math.min(ROWS_SHOWN, Math.floor((tall - TABLE.headerH) / TABLE.rowH));
    if (count < 1) return;
    const down = (px: number): string => `inset(0 0 calc(100% - ${px}px) 0)`;
    body.animate([{ clipPath: down(TABLE.headerH) }, { clipPath: down(TABLE.headerH + count * TABLE.rowH) }], { duration: count * ROW_MS, easing: `steps(${count}, end)` });
  };

  const changed = (state: WatchState): void => {
    if (disposed) return;
    paint();
    if (state.phase === 'idle') pointer?.clear();
    bar?.playback(state);
  };

  const stop = (): void => {
    incoming = new Set();
    player.skip();
    paint();
  };

  /** An error here must never leave a hole in the page: everything is shown, and the console says why. */
  const safely = (run: () => void): void => {
    try {
      run();
    } catch (error) {
      console.error('Design Chamber: watching the agent build failed on this data page, so everything is shown', error);
      try {
        stop();
      } catch {
        // The same broken part, most likely; it was reported above. The cards still come back.
        incoming = new Set();
        for (const id of [...covered.keys()]) uncover(id);
      }
    }
  };

  // ---- the turn ----

  let turn: 'none' | 'started' | 'ended' = 'none';
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const setTurn = (next: 'started' | 'ended'): void => {
    if (turn === next || (turn === 'none' && next === 'ended')) return;
    turn = next;
    if (next === 'started') touched.clear();
    player.turn(next);
  };

  const linked = (track: BuildTrack): boolean => track.activity !== 'none' && track.activity !== 'gone';
  const watcher = watchBuildActivity({ host: guestHost, feed, slug: deps.slug, detail: deps.source, onDetail: deps.onSource });
  let turnAt: number | null = null;
  const readTurn = (): void => {
    const track = watcher.get();
    if (!linked(track)) return;
    clearTimeout(quiet);
    if (track.activity === 'idle') setTurn('ended');
    else if (track.turnStartedAt !== turnAt || turn !== 'started') {
      // A turn that follows another without an idle between them is still a new one.
      if (turnAt !== null) setTurn('ended');
      turnAt = track.turnStartedAt;
      setTurn('started');
    }
  };

  /** Whether a save made now is the agent at work, and may be played. */
  const plays = (): boolean => {
    const track = watcher.get();
    if (!linked(track)) {
      // No chat to ask: the turn is its saves, and is over when none has come for a while.
      setTurn('started');
      clearTimeout(quiet);
      quiet = setTimeout(() => setTurn('ended'), GUARD_QUIET_TURN_MS);
    } else if (track.activity === 'idle' && (track.idleAt === null || Date.now() - track.idleAt > LAST_SAVE_MS)) return false;
    return watchPrefs().get().on && !doc.hidden && Date.now() >= hiddenUntil && !deps.away();
  };

  const playSave = (steps: readonly WatchStep[]): void => {
    if (disposed) return;
    incoming = new Set();
    player.add(steps);
    bar?.saved(steps);
  };

  const save = (before: unknown, after: unknown): void => {
    const agent = agentSave;
    agentSave = false;
    if (!agent || !plays()) return;
    // Never what is on screen already, what the user is in, or what holds their own change.
    const kept = new Set([...touched, ...deps.inUse()]);
    const free = (id: string): boolean => !kept.has(id) && (covered.has(id) || deps.partEl(id) === null);
    const steps = dataSteps(before, after).map((step) => ({ ...step, hold: step.hold.filter(free) }));
    if (steps.length === 0) return;
    // Held before the page is drawn with them, so nothing flashes. The player hears of it once the cards are there.
    incoming = new Set([...incoming, ...steps.flatMap((step) => step.hold)]);
    queueMicrotask(() => safely(() => playSave(steps)));
  };

  // ---- the bar and the pointer ----

  // Before the scroll area in the DOM, so Tab comes to the bar first; it is placed on its own.
  const layer = h('div', { class: 'dc-stage-overlay' });
  area.prepend(layer);
  scroll.tabIndex = -1;
  const focusView = (): void => scroll.focus({ preventScroll: true });

  const replay = (): void => {
    deps.showDashboard();
    const kept = new Set([...touched, ...deps.inUse()]);
    player.replay((id) => kept.has(id) || deps.partEl(id) === null);
  };

  bar = mountWatchBar(layer, {
    slug: deps.slug,
    compact: deps.compact,
    player: { pause: player.pause, play: player.play, speed: player.speed, skip: stop, replay },
    onOpenChat: deps.openChat,
    onDismiss: () => {
      watcher.dismiss();
      focusView();
    },
    focusView,
  });
  pointer = mountWatchPointer(layer, {
    boxOf: (ids) => {
      const base = layer.getBoundingClientRect();
      const boxes = ids.flatMap((id) => {
        const el = deps.partEl(id);
        return el === null ? [] : [el.getBoundingClientRect()];
      });
      if (boxes.length === 0) return null;
      const left = Math.min(...boxes.map((box) => box.left));
      const top = Math.min(...boxes.map((box) => box.top));
      return { left: left - base.left, top: top - base.top, width: Math.max(...boxes.map((box) => box.right)) - left, height: Math.max(...boxes.map((box) => box.bottom)) - top };
    },
    goTo: (ids) => {
      const el = ids.map(deps.partEl).find((one) => one !== null);
      if (el === undefined) return;
      const top = scroll.scrollTop + el.getBoundingClientRect().top - scroll.getBoundingClientRect().top - room - GO_PADDING_PX;
      scroll.scrollTo({ top, behavior: calm.matches ? 'auto' : 'smooth' });
    },
    insets: () => ({ right: scroll.offsetWidth - scroll.clientWidth }),
    focusView,
  });
  bar.playback(player.state());

  // ---- room under the bar ----

  // The bar would lie over the first numbers, which are the first thing a save brings: the page makes room for it.
  let room = 0;
  const makeRoom = (): void => {
    const pill = layer.querySelector<HTMLElement>('.dc-build');
    const holder = layer.querySelector<HTMLElement>('.dc-watch');
    const next = pill === null || holder === null || pill.dataset.phase === 'hidden' ? 0 : pill.offsetHeight + 2 * holder.offsetTop;
    if (next === room) return;
    // Never away from under the pointer or the keyboard: it goes when they have left the page's parts.
    if (next < room && next === 0 && (grid.matches(':hover') || grid.contains(doc.activeElement))) return;
    const delta = next - room;
    room = next;
    const down = scroll.scrollTop > 0;
    // Off while the room changes, so the browser's own anchoring does not move the page a second time.
    scroll.style.overflowAnchor = 'none';
    area.style.setProperty('--dc-data-watch-room', `${next}px`);
    area.dataset.watchRoom = String(next > 0);
    // Scrolled down, what is on screen stays exactly where it is; at the top it slides.
    if (down) scroll.scrollTop += delta;
    void scroll.scrollTop;
    scroll.style.overflowAnchor = '';
    if (!down && !calm.matches) grid.animate([{ transform: `translateY(${-delta}px)` }, { transform: 'none' }], { duration: FADE_MS, easing: 'ease-out' });
    deps.onMoved();
  };
  const seen = new MutationObserver(makeRoom);
  seen.observe(layer, { subtree: true, attributeFilter: ['data-phase', 'data-compact'] });
  cleanups.push(() => seen.disconnect());
  const later = (): void => queueMicrotask(makeRoom);
  grid.addEventListener('pointerleave', later);
  grid.addEventListener('focusout', later);
  cleanups.push(() => {
    grid.removeEventListener('pointerleave', later);
    grid.removeEventListener('focusout', later);
  });

  let framed = 0;
  const follow = (): void => {
    if (framed !== 0) return;
    framed = requestAnimationFrame(() => {
      framed = 0;
      pointer?.frame();
    });
  };
  scroll.addEventListener('scroll', follow, { passive: true });
  cleanups.push(() => {
    scroll.removeEventListener('scroll', follow);
    cancelAnimationFrame(framed);
  });

  cleanups.push(driveBuildStrip(bar, watcher, { design: () => null, locale: () => hostCalls.snapshot()?.locale ?? 'en' }));
  cleanups.push(watcher.subscribe(readTurn));
  readTurn();

  // Only the agent's writes of the page's files count: a refresh, the user's own change and a restore just appear.
  cleanups.push(
    feed.subscribe((batch) => {
      const { files, created, restored } = batchAgentFiles(batch.events, deps.slug);
      if (batch.reset || restored) {
        agentSave = false;
        safely(stop);
      } else if (files.length > 0 || created) agentSave = true;
    }),
  );

  const onVisibility = (): void => {
    if (doc.hidden) stop();
    else hiddenUntil = Date.now() + BACK_QUIET_MS;
  };
  doc.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => doc.removeEventListener('visibilitychange', onVisibility));

  return {
    save: (before, after) => safely(() => save(before, after)),
    own: (before, after) => safely(() => {
      for (const step of dataSteps(before, after)) for (const id of step.at) touched.add(id);
    }),
    paint: () => safely(paint),
    reach: (ids) => safely(() => {
      incoming = new Set([...incoming].filter((id) => !ids.includes(id)));
      for (const id of ids) touched.add(id);
      player.release(ids);
      paint();
    }),
    touch: (id) => void touched.add(id),
    contentReady: () => player.contentReady(),
    stop: () => safely(stop),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(quiet);
      for (const cleanup of cleanups) cleanup();
      player.dispose();
      watcher.dispose();
      pointer?.dispose();
      bar?.dispose();
      layer.remove();
    },
  };
};
