// Watch the agent build, on a canvas (documentation/specs/phase-5-watch.md, C2). Each save is played back a screen at a
// time: the player keeps the order and the time, the bar says what is happening, the pointer goes where the work is, and
// a screen not reached yet keeps its placeholder. While the agent writes a screen's file, the pointer waits by it.
//
// The canvas itself is always complete: the frame loads as ever, and export, search, versions and checks see every screen.
// Only showing and pressing wait, and anything the user reaches for is simply shown.
// feature-build-strip.ts mounts this in place of the strip on a canvas.

import { batchAgentFiles, inRestoreQuiet, type BuildActivity, type BuildTrack } from '../../guest/build-activity.ts';
import { createWatchPlayer, type WatchState } from '../../guest/watch/player.ts';
import type { DesignDetailResponse } from '../../shared/api.ts';
import { GUARD_QUIET_TURN_MS } from '../../shared/limits.ts';
import { boardKeyOf, unitKeyOf } from '../../shared/wall-place.ts';
import { canvasSteps } from '../../shared/watch/canvas-steps.ts';
import type { WatchStep } from '../../shared/watch/types.ts';
import { mountWatchBar, watchPrefs, type WatchBarHandle } from '../components/watch-bar.ts';
import { mountWatchPointer, type WatchBox } from '../components/watch-pointer.ts';
import { feed } from '../guest.ts';
import { toolDesignOf, toolPath } from '../model/tool-model.ts';
import { drawingSeamFor } from './drawing-seam.ts';
import type { ViewContext } from './view-context.ts';
import type { Board } from './wall-types.ts';

/** A save this long after the linked chat went idle is still its last one; a later one is somebody else's and just appears. */
const LAST_SAVE_MS = 5_000;
/** Back from another tab: what was saved meanwhile is there at once, not played from the start. */
const BACK_QUIET_MS = 1_500;
/** A screen's label sits this far above its frame (board-set.ts) and is about this tall. */
const LABEL_LIFT_PX = 26;
const LABEL_HEIGHT_PX = 20;
/** The pointer's target while a screen is being written: beside that screen's name, not on the screen. */
const BESIDE = 'beside:';

export type CanvasWatch = { bar: WatchBarHandle; dispose: () => void };

export const mountCanvasWatch = (ctx: ViewContext, watcher: BuildActivity, options: { compact: boolean; onOpenChat: () => void; onDismiss: () => void }): CanvasWatch => {
  const { wall, slug } = ctx;
  const doc = wall.el.ownerDocument;
  const root = wall.el.closest<HTMLElement>('.dc-design');
  const cleanups: (() => void)[] = [];
  let disposed = false;

  /** The open wall's screens only: what another wall gets is not played. */
  const shownDetail = (): DesignDetailResponse => ctx.walls.scoped(ctx.detail());
  let last = shownDetail();
  let lastWall = ctx.walls.open();
  /** Files the agent saved since the last detail, and every one it has saved this turn (a new screen may be listed later). */
  const saved = new Set<string>();
  const written = new Set<string>();
  /** The feed was reset or a version restored: the next answer is simply taken as it is. */
  let rebase = false;
  let hiddenUntil = 0;
  /** No screen was written when the turn began, and the user has not moved the camera since: each save fits the wall. */
  let follow = false;
  /** The user has moved the camera, or been at work, since the turn began. */
  let moved = false;
  let firstSave = true;
  /** The boards the user has reached for or changed this turn: Watch again leaves them on the wall. */
  const touched = new Set<string>();

  const playable = (): boolean => wall.el.dataset.mode !== 'play' && ctx.viewing() === null && root?.dataset.presenting !== 'true';

  // ---- what waits ----

  const boardsOf = (step: WatchStep): (Board | undefined)[] => step.hold.map((key) => wall.boardByKey(key));

  const player = createWatchPlayer({
    onChange: (state) => changed(state),
    onStep: (step, timing) => pointer.visit(step, timing),
    onRelease: (ids) => pointer.arrived(ids),
    // A frame still on its way is waited for; a paused, missing or failed one is shown as it is.
    ready: (step) => boardsOf(step).every((board) => board === undefined || !board.live || (board.main.state() !== 'loading' && board.main.state() !== 'idle')),
  });

  const changed = (state: WatchState): void => {
    if (disposed) return;
    wall.setHeld(state.held);
    if (state.phase === 'idle') pointer.clear();
    bar.playback(state);
  };

  const stop = (): void => {
    player.skip();
    wall.setHeld(new Set());
  };

  /** An error here must never leave a hole on the wall: everything is shown, and the console says why. */
  const safely = (run: () => void): void => {
    try {
      run();
    } catch (error) {
      console.error('Design Chamber: watching the agent build failed on this canvas, so everything is shown', error);
      try {
        stop();
      } catch {
        // The same broken part, most likely; it was reported above. The wall alone still lets everything go.
        wall.setHeld(new Set());
      }
    }
  };

  // ---- what is the user's ----

  /** The `a:` keys of the boards these layout keys name: a `r:` key is its whole row. */
  const boardsNamed = (keys: Iterable<string>): string[] => {
    const named = new Set(keys);
    const arrangement = wall.arrange?.arrangement() ?? null;
    if (arrangement === null) return [...named];
    const rows = arrangement.placement.boards.filter((board) => board.unit !== null && !arrangement.pulled.has(board.key) && named.has(unitKeyOf(board.unit)));
    return [...named, ...rows.map((board) => board.key)];
  };

  /** What the user has picked, or drawn their own arrow to or from. */
  const inHand = (): string[] => {
    const notes = ctx.detail().layout?.layout?.notes ?? [];
    return [...(wall.arrange?.selection() ?? []), ...notes.flatMap((note) => (note.kind === 'arrow' ? [note.from, note.to] : []))];
  };

  /** Everything here the user has worked on: what they moved, grouped, locked, put in a section, or commented on. */
  const worked = (): Set<string> => {
    const layout = ctx.detail().layout?.layout ?? null;
    const design = shownDetail().design;
    const kept = [
      ...inHand(),
      ...Object.keys(layout?.boards ?? {}),
      ...(layout?.locks?.boards ?? []),
      ...(layout?.groups ?? []).flatMap((group) => group.members),
      ...(layout?.notes ?? []).flatMap((note) => (note.kind === 'section' ? note.members : [])),
    ];
    const commented = design.comments.flatMap((comment) => (comment.screen === null ? [] : design.viewports.map((viewport) => boardKeyOf(comment.screen ?? '', viewport.id))));
    return new Set([...boardsNamed(kept), ...commented, ...touched]);
  };

  // ---- where things are ----

  /** The wall's corner from the bar's layer, and what covers its foot. Measured when the layout changes, not on every pan. */
  let origin = { x: 0, y: 0 };
  let covered = { top: 0, bottom: 0 };
  const measure = (): void => {
    const from = layer.getBoundingClientRect();
    const at = wall.el.getBoundingClientRect();
    origin = { x: at.left - from.left, y: at.top - from.top };
    covered = { top: 0, bottom: drawingSeamFor(wall)?.rowHeight() ?? 0 };
  };

  const boxOfOne = (id: string): WatchBox | null => {
    const beside = id.startsWith(BESIDE);
    const board = wall.boardByKey(beside ? id.slice(BESIDE.length) : id);
    if (board === undefined) return null;
    const { x, y, scale } = wall.getCamera();
    const { rect } = board.art;
    const left = origin.x + x + rect.x * scale;
    const top = origin.y + y + rect.y * scale;
    if (!beside) return { left, top, width: rect.w * scale, height: rect.h * scale };
    // Just after the name, on its line.
    const name = board.labelText.offsetWidth;
    return { left: left + Math.min(name, rect.w * scale) + 8, top: top - LABEL_LIFT_PX, width: 0, height: LABEL_HEIGHT_PX };
  };

  const boxOf = (ids: readonly string[]): WatchBox | null => {
    const boxes = ids.flatMap((id) => boxOfOne(id) ?? []);
    if (boxes.length === 0) return null;
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    return { left, top, width: Math.max(...boxes.map((box) => box.left + box.width)) - left, height: Math.max(...boxes.map((box) => box.top + box.height)) - top };
  };

  const goTo = (ids: readonly string[]): void => {
    const [first] = ids;
    const art = first === undefined ? undefined : wall.boardByKey(first.replace(BESIDE, ''))?.art;
    if (art?.screen) wall.focusScreen(art.screen.id, art.viewport.id);
  };

  /** While the agent writes a screen that is on this wall, the pointer waits by its name: the one live thing there is. */
  const writing = (): void => {
    const track = watcher.get();
    const design = shownDetail().design;
    const path = toolPath(track.writing?.target ?? null, toolDesignOf(slug, design));
    const screen = path === null ? undefined : design.screens.find((one) => one.file === path);
    const key = screen === undefined ? undefined : design.viewports.map((viewport) => boardKeyOf(screen.id, viewport.id)).find((one) => wall.boardByKey(one) !== undefined);
    pointer.hold(key === undefined || !watchPrefs().get().on || !playable() ? null : [`${BESIDE}${key}`]);
  };

  // ---- the turn ----

  let turn: 'none' | 'started' | 'ended' = 'none';
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const setTurn = (next: 'started' | 'ended'): void => {
    if (turn === next || (turn === 'none' && next === 'ended')) return;
    turn = next;
    if (next === 'started') {
      written.clear();
      for (const file of saved) written.add(file);
      touched.clear();
      firstSave = true;
      follow = false;
      moved = false;
    }
    player.turn(next);
  };

  const linked = (track: BuildTrack): boolean => track.activity !== 'none' && track.activity !== 'gone';
  let turnAt: number | null = null;
  const readTurn = (): void => {
    writing();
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
  /** A save that comes well after the chat went idle isn't the agent's work. */
  const late = (track: BuildTrack): boolean => linked(track) && track.activity === 'idle' && (track.idleAt === null || Date.now() - track.idleAt > LAST_SAVE_MS);
  const plays = (): boolean => {
    const track = watcher.get();
    if (!linked(track)) {
      // No chat to ask: the turn is its saves, and is over when none has come for a while.
      setTurn('started');
      clearTimeout(quiet);
      quiet = setTimeout(() => setTurn('ended'), GUARD_QUIET_TURN_MS);
    } else if (late(track)) return false;
    return watchPrefs().get().on && !doc.hidden && Date.now() >= hiddenUntil && playable() && !inRestoreQuiet(track, Date.now());
  };

  // ---- a save ----

  /** Only what the agent made waits: a screen the user duplicated or brought back is there at once. */
  const agentMade = (step: WatchStep, detail: DesignDetailResponse): boolean => {
    if (step.kind !== 'add') return true;
    const made = new Set<string>();
    for (const screen of detail.design.screens) {
      if (!written.has(screen.file) && !written.has('design.json')) continue;
      for (const viewport of detail.design.viewports) made.add(boardKeyOf(screen.id, viewport.id));
    }
    return step.hold.every((key) => made.has(key));
  };

  const take = (): void => {
    const after = shownDetail();
    const before = last;
    last = after;
    const open = ctx.walls.open();
    if (rebase || open !== lastWall) {
      lastWall = open;
      rebase = false;
      saved.clear();
      stop();
      writing();
      return;
    }
    const files = [...saved];
    saved.clear();
    // What the user has in hand is not taken from them: its step plays, and it stays on the wall.
    const mine = new Set(boardsNamed(inHand()));
    const steps = canvasSteps(before, after, files, (key) => wall.boardByKey(key) !== undefined)
      .filter((step) => agentMade(step, after))
      .map((step) => ({ ...step, hold: step.hold.filter((key) => !mine.has(key)) }));
    writing();
    if (steps.length === 0) return;
    if (!plays()) {
      // In Play or Present nothing is held or played, but what arrives is still part of the turn's total.
      if (!playable() && !late(watcher.get())) player.count(steps);
      return;
    }
    if (firstSave) follow = !moved && before.design.screens.every((screen) => before.files.screens[screen.id]?.exists !== true);
    firstSave = false;
    measure();
    if (follow) wall.fit();
    player.add(steps);
    bar.saved(steps);
  };

  cleanups.push(
    feed.subscribe((batch) => {
      const agent = batchAgentFiles(batch.events, slug);
      if (batch.reset || agent.restored) {
        saved.clear();
        written.clear();
        rebase = true;
        safely(stop);
        return;
      }
      for (const file of agent.files) {
        saved.add(file);
        written.add(file);
      }
      // The user's own change (this view's or another's): nothing of it waits.
      const own = new Set(batch.events.flatMap((event) => (event.slug === slug && event.origin === 'user' && event.kind === 'files' ? (event.files ?? []) : [])));
      if (own.size === 0) return;
      for (const file of own) {
        saved.delete(file);
        written.delete(file);
      }
      const theirs = shownDetail().design.screens.filter((screen) => own.has(screen.file)).flatMap((screen) => shownDetail().design.viewports.map((viewport) => boardKeyOf(screen.id, viewport.id)));
      for (const key of theirs) touched.add(key);
      safely(() => player.release(theirs));
    }),
  );

  // ---- the bar and the pointer ----

  const layer = ctx.slots.overlay;
  const focusView = (): void => wall.focus();
  const bar = mountWatchBar(layer, {
    slug,
    compact: options.compact,
    player: {
      pause: player.pause,
      play: player.play,
      speed: player.speed,
      skip: stop,
      replay: () => {
        if (!playable()) return false;
        measure();
        // What the user has worked on stays where it is, and so does what is gone from this wall.
        const kept = worked();
        return player.replay((key) => kept.has(key) || wall.boardByKey(key) === undefined);
      },
    },
    onOpenChat: options.onOpenChat,
    onDismiss: options.onDismiss,
    onOpenVersions: () => {
      if (ctx.drawers.active() !== 'versions') ctx.drawers.toggle('versions');
    },
    focusView,
  });
  const pointer = mountWatchPointer(layer, { boxOf, goTo, insets: () => covered, focusView });
  measure();
  bar.playback(player.state());

  cleanups.push(
    wall.onReach((keys) => {
      for (const key of keys) touched.add(key);
      safely(() => player.release(keys));
    }),
  );
  cleanups.push(wall.onCamera(() => pointer.frame()));
  if (wall.arrange !== null) cleanups.push(wall.arrange.onChange(() => pointer.frame()));
  // After the slot has read the message, so its state says ready.
  cleanups.push(wall.onFrameReady(() => queueMicrotask(() => safely(player.contentReady))));
  cleanups.push(ctx.onDetail(() => safely(take)));
  cleanups.push(watcher.subscribe(() => safely(readTurn)));
  cleanups.push(ctx.onViewing(() => (playable() ? writing() : safely(stop))));
  // Play, Present and compare hold nothing.
  const modes = new MutationObserver(() => safely(() => (playable() ? writing() : stop())));
  modes.observe(wall.el, { attributes: true, attributeFilter: ['data-mode'] });
  if (root !== null) modes.observe(root, { attributes: true, attributeFilter: ['data-presenting'] });
  cleanups.push(() => modes.disconnect());
  safely(readTurn);

  const sized = new ResizeObserver(() => {
    measure();
    pointer.frame();
  });
  sized.observe(wall.el);
  cleanups.push(() => sized.disconnect());

  const onVisibility = (): void => {
    if (doc.hidden) safely(stop);
    else hiddenUntil = Date.now() + BACK_QUIET_MS;
  };
  doc.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => doc.removeEventListener('visibilitychange', onVisibility));

  /**
   * The user took the camera, or is at work: it stays where they put it for the rest of the turn. Heard on the whole
   * design view (the toolbar's zoom and Fit and the minimap move the camera too), the watch bar apart.
   */
  const letGo = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest('.dc-watch') !== null) return;
    moved = true;
    follow = false;
  };
  const view = root ?? wall.el;
  for (const kind of ['pointerdown', 'wheel', 'keydown'] as const) {
    view.addEventListener(kind, letGo, { capture: true, passive: true });
    cleanups.push(() => view.removeEventListener(kind, letGo, { capture: true }));
  }

  return {
    bar,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(quiet);
      for (const cleanup of cleanups) cleanup();
      player.dispose();
      wall.setHeld(new Set());
      pointer.dispose();
    },
  };
};
