// The watch bar and pointer on an open design, for scenarios/watch-bar.mjs and kept.mjs, in place of the view's own.
// The components are the real ones; the player is a stand-in that only answers the bar's buttons, so a scenario sets
// each state itself. `window.__dcWatch` in the frame. Harness only.

import { initialTrack, type BuildTrack } from '../../../src/guest/build-activity.ts';
import type { WatchStep } from '../../../src/shared/watch/types.ts';
import { mountWatchBar } from '../../../src/ui/components/watch-bar.ts';
import { mountWatchPointer } from '../../../src/ui/components/watch-pointer.ts';
import { buildView } from '../../../src/ui/model/build-strip-model.ts';
import type { WatchPlayback } from '../../../src/ui/model/watch-bar-model.ts';

const IDLE: WatchPlayback = { phase: 'idle', step: null, at: 0, of: 0, waiting: 0, pass: 0, added: 0, speed: 1, turn: 'started', canReplay: false };

const mount = (compact: boolean) => {
  const layer = document.querySelector<HTMLElement>('.dc-stage-overlay');
  const wall = document.querySelector<HTMLElement>('.dc-wall');
  if (layer === null || wall === null) throw new Error('open a design first');
  // The open design mounts its own bar and pointer; the bench's take their place, so a scenario reads only these.
  for (const own of layer.querySelectorAll(':scope > .dc-watch, :scope > .dc-agent-layer')) own.remove();
  const calls: string[] = [];
  const went: string[][] = [];
  let play = IDLE;
  const set = (next: Partial<WatchPlayback>): void => {
    play = { ...play, ...next };
    bar.playback(play);
    if (play.phase === 'idle') pointer.clear();
  };
  const bar = mountWatchBar(layer, {
    slug: 'coffee-subscription',
    compact,
    player: {
      pause: () => (calls.push('pause'), set({ phase: 'paused' })),
      play: () => (calls.push('play'), set({ phase: 'playing' })),
      speed: (speed) => (calls.push(`speed ${speed}`), (play = { ...play, speed })),
      skip: () => {
        calls.push('skip');
        if (play.phase !== 'idle') set({ phase: 'idle', step: null, waiting: 0, canReplay: true });
      },
      replay: () => calls.push('replay'),
    },
    onOpenChat: () => calls.push('open-chat'),
    onDismiss: () => calls.push('dismiss'),
    onOpenVersions: () => calls.push('open-versions'),
    focusView: () => {
      calls.push('focus-view');
      wall.focus();
    },
  });
  const pointer = mountWatchPointer(layer, {
    boxOf: (ids) => {
      const from = layer.getBoundingClientRect();
      const boxes = ids.flatMap((id) => [...document.querySelectorAll(`.dc-board[data-board="${CSS.escape(id)}"]`)].map((el) => el.getBoundingClientRect()));
      if (boxes.length === 0) return null;
      const left = Math.min(...boxes.map((box) => box.left));
      const top = Math.min(...boxes.map((box) => box.top));
      return { left: left - from.left, top: top - from.top, width: Math.max(...boxes.map((box) => box.right)) - left, height: Math.max(...boxes.map((box) => box.bottom)) - top };
    },
    goTo: (ids) => went.push([...ids]),
    focusView: () => wall.focus(),
  });
  return {
    bar,
    pointer,
    calls,
    went,
    set,
    /** The agent's phase, as the strip's watcher would report it. */
    agent: (over: Partial<BuildTrack>) => bar.update(buildView({ ...initialTrack(Date.now()), ...over }, Date.now())),
    working: () => bar.update(buildView({ ...initialTrack(Date.now()), activity: 'running', turnSeen: true, turnStartedAt: Date.now() - 42_000 }, Date.now())),
    step: (step: WatchStep, travelMs = 540) => pointer.visit(step, { travelMs }),
  };
};

export const installWatchBench = (): void => {
  (window as Window & { __dcWatch?: { mount: typeof mount } }).__dcWatch = { mount };
};
