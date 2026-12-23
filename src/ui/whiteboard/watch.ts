// Watch the agent build, on a whiteboard (documentation/specs/phase-5-watch.md, C1). The agent saves a board whole; this
// plays each save back step by step: the player keeps the time, the bar says what is happening, the pointer goes where
// the work is, and the board view leaves out what has not been reached yet.
//
// The board itself is always complete. Only drawing and pressing wait, so export, search, layers, comments and the save
// loop need to know nothing about this, and anything the user reaches for is simply shown.

import type { BoardDocForeign } from '../../guest/whiteboard/doc.ts';
import { watchBuildActivity, type BuildSource, type BuildTrack } from '../../guest/build-activity.ts';
import { createWatchPlayer, type WatchState } from '../../guest/watch/player.ts';
import { itemKey, opEntities, topicKey } from '../../shared/board/ops.ts';
import type { BoardItem, BoardOp } from '../../shared/board/schema.ts';
import { GUARD_QUIET_TURN_MS } from '../../shared/limits.ts';
import { boardSteps } from '../../shared/watch/board-steps.ts';
import type { WatchStep } from '../../shared/watch/types.ts';
import { driveBuildStrip } from '../components/build-strip.ts';
import { h } from '../components/dom.ts';
import { mountWatchBar, watchPrefs, type WatchBarHandle } from '../components/watch-bar.ts';
import { mountWatchPointer, type WatchPointerHandle } from '../components/watch-pointer.ts';
import { feed, guestHost, host as hostCalls } from '../guest.ts';
import { frameAabb, unionBox, type Box } from '../model/board/geometry.ts';
import { mapGeometry } from '../model/board/mindmap/geometry.ts';
import type { BoardView } from './render/board-view-types.ts';

/** A save this long after the linked chat went idle is still its last one; a later one is somebody else's and just appears. */
const LAST_SAVE_MS = 5_000;
/** Back from another tab: what was saved meanwhile is there at once, not played from the start. */
const BACK_QUIET_MS = 1_500;
/** The bar and the gaps round it, which a page fitted to the view stays clear of. */
const BAR_ROOM_PX = 56;
/** Room kept round what "Agent is over here" goes to. */
const GO_PADDING_PX = 48;

export type BoardWatchDeps = {
  slug: string;
  stage: HTMLElement;
  view: BoardView;
  /** The rail or a phone. */
  compact: boolean;
  pageId: () => string | null;
  selectPage: (id: string) => void;
  /** The newest step Undo would take back: how a change of the user's own is told from the agent's. */
  lastOps: () => readonly BoardOp[] | null;
  /** The item open in the text editor. */
  editing: () => string | null;
  /** The linked chat, from the library's summary. */
  source: () => BuildSource | null;
  onSource: (listener: () => void) => () => void;
  /** Px the editor's own bars cover at the bottom of the board. */
  coveredBelow: () => number;
  presenting: () => boolean;
  openChat: () => void;
  openVersions: () => void;
  /** Something began to wait, or nothing does any more: the notices that wait for it are painted again. */
  onBusy: () => void;
  /** Other things are held back than before: what draws items outside the board view follows. */
  onHeld: () => void;
};

export type BoardWatch = {
  /** The doc's `onForeign`: before the board is drawn with the change in it. */
  foreign: (change: BoardDocForeign) => void;
  /** The doc's `keepMine`: a turn is running. */
  inTurn: () => boolean;
  /** The view's `onReach`. */
  reach: (ids: readonly string[]) => void;
  /** After the editor has taken the doc's state in. */
  synced: () => void;
  /** Show everything now (Present, another page). */
  stop: () => void;
  /** Something is still to be shown. */
  busy: () => boolean;
  dispose: () => void;
};

export const mountBoardWatch = (deps: BoardWatchDeps): BoardWatch => {
  const { stage, view } = deps;
  const doc = stage.ownerDocument;
  const cleanups: (() => void)[] = [];
  let bar: WatchBarHandle | null = null;
  let pointer: WatchPointerHandle | null = null;
  let disposed = false;

  let page = deps.pageId();
  /** Held for a save the player gets in a moment (`foreign`). */
  let incoming: ReadonlySet<string> = new Set();
  let lastOps = deps.lastOps();
  /** What the user has changed this turn: Watch again leaves it on the board. */
  const touched = new Set<string>();
  /** The page the last playback was on, for Watch again. */
  let playedOn: string | null = null;
  let hiddenUntil = 0;
  let wasBusy = false;
  /** The page was empty when the turn began, and the user has not moved the camera since: it shows the whole page as it grows. */
  let follow = false;
  /** The user has moved the camera, or been at work, since the turn began. */
  let moved = false;
  let firstSave = true;

  // ---- what waits ----

  const player = createWatchPlayer({
    onChange: (state) => changed(state),
    onStep: (step, timing) => {
      pointer?.visit(step, timing);
    },
    onRelease: (ids) => pointer?.arrived(ids),
  });

  const hold = (): void => {
    const { held } = player.state();
    const before = view.held?.();
    view.setHeld?.(incoming.size === 0 ? held : new Set([...held, ...incoming]));
    if (view.held?.() !== before) deps.onHeld();
  };
  const busy = (): boolean => incoming.size > 0 || player.state().held.size > 0;

  const changed = (state: WatchState): void => {
    if (disposed) return;
    hold();
    if (state.phase === 'idle') pointer?.clear();
    bar?.playback(state);
    const now = busy();
    if (now === wasBusy) return;
    wasBusy = now;
    deps.onBusy();
  };

  const stop = (): void => {
    incoming = new Set();
    player.skip();
    hold();
  };

  /** An error here must never leave a hole in the board: everything is shown, and the console says why. */
  const safely = (run: () => void): void => {
    try {
      run();
    } catch (error) {
      console.error('Design Chamber: watching the agent build failed on this board, so everything is shown', error);
      try {
        stop();
      } catch {
        // The same broken part, most likely; it was reported above. The view alone still lets everything go.
        view.setHeld?.(new Set());
      }
    }
  };

  // ---- where things are ----

  const mapsOf = (): readonly BoardItem[] => view.page()?.items.filter((item) => item.type === 'mindmap') ?? [];

  const worldBox = (ids: readonly string[]): Box | null => {
    const boxes: Box[] = [];
    let maps: readonly BoardItem[] | null = null;
    for (const id of ids) {
      const frame = view.itemFrame(id);
      if (frame !== undefined) {
        boxes.push(frameAabb(frame));
        continue;
      }
      maps ??= mapsOf();
      for (const map of maps) {
        const topic = mapGeometry(map).byId.get(id);
        if (topic === undefined) continue;
        boxes.push(topic.box);
        break;
      }
    }
    return unionBox(boxes);
  };

  /** Measured when a save begins to play and when the layout changes, not on every frame of a pan. */
  let covered = { top: 0, bottom: 0 };
  const measure = (): void => {
    // Under the top row (pages, undo) and nowhere else: a notice goes below the bar (watch.css), so the bar never jumps.
    const row = stage.querySelector('.dc-wb-top');
    const under = row === null ? 0 : row.getBoundingClientRect().bottom - stage.getBoundingClientRect().top;
    covered = { top: Math.max(0, Math.round(under)), bottom: deps.coveredBelow() };
    layer.style.setProperty('--dc-watch-top', `calc(${covered.top}px + var(--dc-s2))`);
  };

  const goTo = (ids: readonly string[]): void => {
    const box = worldBox(ids);
    if (box === null) return;
    const room = { w: stage.clientWidth - 2 * GO_PADDING_PX, h: Math.max(80, stage.clientHeight - covered.top - covered.bottom - 2 * GO_PADDING_PX) };
    // The zoom the user chose, unless the thing does not fit at it.
    const scale = Math.min(view.camera().scale, room.w / Math.max(1, box.w), room.h / Math.max(1, box.h));
    const x = stage.clientWidth / 2 - (box.x + box.w / 2) * scale;
    const y = (stage.clientHeight + covered.top - covered.bottom) / 2 - (box.y + box.h / 2) * scale;
    view.setCamera({ scale, x, y }, { animate: true });
  };

  // ---- the turn ----

  let turn: 'none' | 'started' | 'ended' = 'none';
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const setTurn = (next: 'started' | 'ended'): void => {
    if (turn === next || (turn === 'none' && next === 'ended')) return;
    turn = next;
    if (next === 'started') {
      touched.clear();
      firstSave = true;
      follow = false;
      moved = false;
    }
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
    return watchPrefs().get().on && !doc.hidden && Date.now() >= hiddenUntil && !deps.presenting();
  };

  // ---- a save ----

  const playSave = (steps: readonly WatchStep[], on: string): void => {
    if (disposed) return;
    incoming = new Set();
    // The save took the page on show away: the view is on another one by now.
    if (deps.pageId() !== on) return hold();
    playedOn = on;
    measure();
    if (follow) view.fit('page', { top: covered.top + BAR_ROOM_PX, bottom: covered.bottom });
    player.add(steps);
    bar?.saved(steps);
  };

  const takeSave = ({ before, after, diff }: BoardDocForeign): void => {
    const on = deps.pageId();
    if (!plays() || on === null) return;
    const steps = boardSteps(before, after, diff, on);
    if (steps.length === 0) return;
    if (firstSave) follow = !moved && (before.pages.find((one) => one.id === on)?.items.length ?? 0) === 0;
    firstSave = false;
    // Held before the board is drawn with them, so nothing flashes. The player hears of it once the board has them and
    // their places are known: the doc tells its listeners in this same turn of the loop, so nothing is drawn between.
    incoming = new Set([...incoming, ...steps.flatMap((step) => step.hold)]);
    hold();
    queueMicrotask(() => safely(() => playSave(steps, on)));
  };

  // ---- the user reaches for something ----

  const reach = (ids: readonly string[]): void => {
    if (incoming.size > 0) {
      incoming = new Set([...incoming].filter((id) => !ids.includes(id)));
      hold();
    }
    player.release(ids);
  };

  /** An edit of the user's shows what it touches, and what is in it. */
  const edited = (ops: readonly BoardOp[]): void => {
    const keys = new Set<string>(ops.flatMap(opEntities));
    const items = view.page()?.items ?? [];
    for (const key of keys) touched.add(key.slice(key.lastIndexOf(key.startsWith('topic:') ? '/' : ':') + 1));
    const { held } = player.state();
    if (held.size === 0) return;
    const byId = new Map(items.map((item) => [item.id, item]));
    const show: string[] = [];
    for (const id of held) {
      if (touched.has(id)) {
        show.push(id);
        continue;
      }
      const seen = new Set<string>();
      for (let at = byId.get(id)?.in; typeof at === 'string' && !seen.has(at); at = byId.get(at)?.in) {
        seen.add(at);
        if (!keys.has(itemKey(at))) continue;
        show.push(id);
        break;
      }
    }
    for (const map of mapsOf()) {
      if (!keys.has(itemKey(map.id)) && ![...keys].some((key) => key.startsWith(topicKey(map.id, '')))) continue;
      for (const topic of mapGeometry(map).topics) if (held.has(topic.id)) show.push(topic.id);
    }
    if (show.length > 0) player.release(show);
  };

  const synced = (): void => {
    if (deps.pageId() !== page) {
      page = deps.pageId();
      follow = false;
      stop();
    }
    const ops = deps.lastOps();
    if (ops === lastOps) return;
    // Undo and Redo change which step is the newest too, and what they put back is the step before or after.
    edited([...(lastOps ?? []), ...(ops ?? [])]);
    lastOps = ops;
  };

  const replay = (): void => {
    if (playedOn !== null && playedOn !== deps.pageId()) deps.selectPage(playedOn);
    measure();
    // What the user has changed, picked or is typing in stays where it is, and so does what is gone from this page.
    const kept = new Set([...touched, ...view.selection(), deps.editing()]);
    player.replay((id) => kept.has(id) || worldBox([id]) === null);
  };

  // ---- the bar and the pointer ----

  // Before the board in the DOM, so Tab comes to the bar first; it is placed on its own, so nothing moves on screen.
  const layer = h('div', { class: 'dc-stage-overlay' });
  stage.prepend(layer);
  const focusView = (): void => view.element.focus({ preventScroll: true });

  bar = mountWatchBar(layer, {
    slug: deps.slug,
    compact: deps.compact,
    player: { pause: player.pause, play: player.play, speed: player.speed, skip: stop, replay },
    onOpenChat: deps.openChat,
    onDismiss: () => {
      watcher.dismiss();
      focusView();
    },
    onOpenVersions: deps.openVersions,
    focusView,
  });
  pointer = mountWatchPointer(layer, {
    boxOf: (ids) => {
      const box = worldBox(ids);
      if (box === null) return null;
      const from = view.toScreen({ x: box.x, y: box.y });
      const { scale } = view.camera();
      return { left: from.x, top: from.y, width: box.w * scale, height: box.h * scale };
    },
    goTo,
    insets: () => covered,
    focusView,
  });
  measure();
  bar.playback(player.state());

  // On the page the bar and the notices share a place: a notice goes below the bar (watch.css), and stays there once the bar has
  // gone, so its buttons never move away under the pointer.
  const notices = stage.querySelector('.dc-wb-notices');
  const makeRoom = (): void => {
    const shown = layer.querySelector<HTMLElement>('.dc-build')?.dataset.phase !== 'hidden';
    stage.dataset.watchRoom = String(shown || (stage.dataset.watchRoom === 'true' && (notices?.childElementCount ?? 0) > 0));
  };
  const seen = new MutationObserver(makeRoom);
  seen.observe(layer, { subtree: true, attributeFilter: ['data-phase'] });
  if (notices !== null) seen.observe(notices, { childList: true });
  makeRoom();
  cleanups.push(() => seen.disconnect());

  cleanups.push(view.onFrame(() => pointer?.frame()));
  cleanups.push(driveBuildStrip(bar, watcher, { design: () => null, locale: () => hostCalls.snapshot()?.locale ?? 'en' }));
  cleanups.push(watcher.subscribe(readTurn));
  readTurn();

  const sized = new ResizeObserver(measure);
  sized.observe(stage);
  cleanups.push(() => sized.disconnect());

  const onVisibility = (): void => {
    if (doc.hidden) stop();
    else hiddenUntil = Date.now() + BACK_QUIET_MS;
  };
  doc.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => doc.removeEventListener('visibilitychange', onVisibility));

  /** The user took the camera, or is at work: it stays where they put it. */
  const letGo = (event: Event): void => {
    if (event.target instanceof Node && layer.contains(event.target)) return;
    moved = true;
    follow = false;
  };
  for (const kind of ['pointerdown', 'wheel', 'keydown'] as const) {
    stage.addEventListener(kind, letGo, { capture: true, passive: true });
    cleanups.push(() => stage.removeEventListener(kind, letGo, { capture: true }));
  }

  return {
    foreign: (change) => safely(() => takeSave(change)),
    inTurn: () => turn === 'started',
    reach,
    synced,
    stop,
    busy,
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
