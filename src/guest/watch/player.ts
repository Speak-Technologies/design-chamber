// The playback of the agent's saves (documentation/specs/phase-5-watch.md, part 3 "The player"). It owns a queue of
// steps, one timer and the set of ids the view does not draw yet, and nothing else.
//
// The rule every path keeps: the data is always complete, only the drawing waits. So whatever goes wrong here, a
// callback that throws included, ends in everything released, never in something missing from the screen.
//
// Times are kept as at 1x and divided by the speed when the timer is set. The queue is always short enough to be played
// inside its limit (`BEHIND_MS_MAX`, `TURN_TAIL_MS_MAX`): when it is not, neighbours share a step (`fit`).

import { evenly, mergeSteps, numberSteps, shareSteps, stepMs } from '../../shared/watch/pace.ts';
import { BEHIND_MS_MAX, PAUSED_STEPS_MAX, READY_WAIT_MS, SAVE_STEPS_MAX, STEP_MIN_MS, STEP_MS, TURN_TAIL_MS_MAX, type WatchStep } from '../../shared/watch/types.ts';
import type { DocTimers } from '../whiteboard/doc.ts';

/** Steps kept for Watch again; past it the oldest save goes. */
export const WATCH_HISTORY_MAX = 400;
/** The parts of a step: the pointer travels, the item arrives, then it is still. */
const TRAVEL = 0.45;
const ARRIVE = 0.25;
/** A queue made shorter aims this much under its limit: an item that joins a bigger step shows a little later in it. */
const SLACK_MS = 2 * STEP_MIN_MS;

export type WatchState = {
  phase: 'idle' | 'playing' | 'paused';
  /** What the view must not draw yet. A new set after every change. */
  held: ReadonlySet<string>;
  /** The step being played, for the bar's words; null when none is. */
  step: WatchStep | null;
  /** "3 of 8": the change being played, of all those in its save. 0 and 0 when idle. */
  at: number;
  of: number;
  /** Changes not shown yet, over every save ("12 changes waiting"). */
  waiting: number;
  /** Steps not started yet. */
  queued: number;
  /** How many saves of this turn had something to play ("Pass 2"); 0 before the first. */
  pass: number;
  /** Things added this turn ("Finished. 24 items added"). */
  added: number;
  speed: 1 | 2;
  turn: 'none' | 'started' | 'ended';
  /** Watch again has something to play and nothing is playing. */
  canReplay: boolean;
};

/** How long the pointer has for this step, at the speed set. */
export type WatchStepTiming = { travelMs: number; arriveMs: number };

export type WatchPlayerOptions = {
  timers?: DocTimers;
  /** After every change, the first time with the new steps held: call the view's `setHeld` here. */
  onChange: (state: WatchState) => void;
  /** A step begins: the pointer sets off. */
  onStep?: (step: WatchStep, timing: WatchStepTiming) => void;
  /** These ids are shown from now on. */
  onRelease?: (ids: readonly string[]) => void;
  /** Whether a step's content is there to be shown (a frame, a part's numbers). Asked when it is due, and on `contentReady`. */
  ready?: (step: WatchStep) => boolean;
};

export type WatchPlayer = {
  /** One save's steps, from a builder. An empty list is not a pass. */
  add(steps: readonly WatchStep[]): void;
  /** A save that isn't played (the view is in Play or Present): what it adds is still in this turn's total. */
  count(steps: readonly WatchStep[]): void;
  pause(): void;
  play(): void;
  speed(speed: 1 | 2): void;
  /** Shows everything saved so far; a later save plays again. */
  skip(): void;
  /** The user reached for these: shown at once, their steps not played. Ids that are not held are ignored. */
  release(ids: Iterable<string>): void;
  /** Content a step may be waiting for has loaded. */
  contentReady(): void;
  /** Plays this turn's additions once more, all but what `keep` names; false when there is nothing to play or something still plays. */
  replay(keep?: (id: string) => boolean): boolean;
  /** Once per turn each: `started` counts passes and additions from zero, `ended` lets what is left play out. */
  turn(change: 'started' | 'ended'): void;
  state(): WatchState;
  /** Releases everything and stops. */
  dispose(): void;
};

/** A step in the queue: its time at 1x, and how many changes of which save it shows. */
type Entry = { step: WatchStep; ms: number; parts: { save: number; count: number }[] };
/** `left`: of this part of the step, at 1x; of the wait it is real time. */
type Current = { entry: Entry; part: 'travel' | 'wait' | 'rest'; left: number };

const defaultTimers: DocTimers = { now: () => Date.now(), set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

const changesIn = (entries: readonly Entry[], save?: number): number =>
  entries.reduce((sum, entry) => sum + entry.parts.reduce((all, part) => all + (save === undefined || part.save === save ? part.count : 0), 0), 0);

const timeOf = (entries: readonly Entry[]): number => entries.reduce((sum, entry) => sum + entry.ms, 0);

const joined = ([first, ...rest]: readonly [Entry, ...Entry[]], ms: number): Entry => ({
  step: mergeSteps([first.step, ...rest.map((entry) => entry.step)]),
  ms,
  parts: [first, ...rest].flatMap((entry) => entry.parts),
});

/** The queue played in `budget`: every step shorter by the same share, and neighbours sharing one that would be too short. */
const fit = (queue: Entry[], budget: number): Entry[] => {
  const total = timeOf(queue);
  if (total <= budget) return queue;
  const share = Math.max(budget - SLACK_MS, 0) / total;
  const out: { entries: [Entry, ...Entry[]]; ms: number }[] = [];
  for (const entry of queue) {
    const last = out.at(-1);
    if (last !== undefined && last.ms < STEP_MIN_MS) {
      last.entries.push(entry);
      last.ms += entry.ms * share;
    } else out.push({ entries: [entry], ms: entry.ms * share });
  }
  const tail = out.at(-1);
  const before = out.at(-2);
  if (tail !== undefined && before !== undefined && tail.ms < STEP_MIN_MS) {
    out.pop();
    before.entries.push(...tail.entries);
    before.ms += tail.ms;
  }
  return out.map((one) => joined(one.entries, Math.max(STEP_MIN_MS, one.ms)));
};

/** The step without what `keep` names; none when nothing is left of it. */
const without = (step: WatchStep, keep: (id: string) => boolean): WatchStep[] => {
  const hold = step.hold.filter((id) => !keep(id));
  if (hold.length === step.hold.length) return [step];
  if (hold.length === 0) return [];
  return [{ ...step, hold, at: step.at.filter((id) => !keep(id)), words: { ...step.words, count: Math.max(1, step.words.count - (step.hold.length - hold.length)) } }];
};

export const createWatchPlayer = (options: WatchPlayerOptions): WatchPlayer => {
  const timers = options.timers ?? defaultTimers;
  let disposed = false;
  let queue: Entry[] = [];
  let current: Current | null = null;
  let held: ReadonlySet<string> = new Set();
  let paused = false;
  let speed: 1 | 2 = 1;
  let turn: WatchState['turn'] = 'none';
  let replaying = false;
  let pass = 0;
  let added = 0;
  /** Saves are numbered over the player's life, so no two saves of a turn share a step id. */
  let saves = 0;
  /** Changes per save still in the queue. */
  const totals = new Map<number, number>();
  let history: WatchStep[][] = [];
  let timer: unknown = null;
  /** When the timer was set. */
  let since = 0;
  /** Time played (waits included, pauses not) since the last save landed or the turn ended, at 1x. */
  let used = 0;

  // ---- telling the view ----

  const state = (): WatchState => {
    const save = current?.entry.parts.at(-1)?.save;
    const of = save === undefined ? 0 : (totals.get(save) ?? 0);
    const idle = current === null && queue.length === 0;
    return {
      phase: idle ? 'idle' : paused ? 'paused' : 'playing',
      held,
      step: current?.entry.step ?? null,
      at: of - changesIn(queue, save ?? -1),
      of,
      waiting: changesIn(queue) + (current !== null && current.part !== 'rest' ? changesIn([current.entry]) : 0),
      queued: queue.length,
      pass,
      added,
      speed,
      turn,
      canReplay: idle && history.length > 0,
    };
  };

  const changed = (): void => options.onChange(state());

  const show = (ids: readonly string[]): void => {
    if (ids.length === 0) return;
    const less = new Set(held);
    for (const id of ids) less.delete(id);
    held = less;
    options.onRelease?.(ids);
  };

  const stopTimer = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  /** Forgets everything still to play; answers what was held. */
  const clear = (): string[] => {
    stopTimer();
    const ids = [...held];
    held = new Set();
    queue = [];
    current = null;
    paused = false;
    replaying = false;
    used = 0;
    totals.clear();
    return ids;
  };

  /** Every way in goes through here: an error, ours or the view's, releases everything instead of leaving a hole. */
  const guarded = <T>(run: () => T, otherwise: T): T => {
    if (disposed) return otherwise;
    try {
      return run();
    } catch (error) {
      console.error("Design Chamber: playing back the agent's changes failed, so everything is shown", error);
      const ids = clear();
      for (const tell of [() => options.onRelease?.(ids), changed]) {
        try {
          tell();
        } catch {
          // The same broken callback, most likely; it was reported above.
        }
      }
      return otherwise;
    }
  };

  // ---- time ----

  /** Content loads at its own pace, whatever the speed. */
  const rate = (): number => (current?.part === 'wait' ? 1 : speed);

  const played = (real: number): void => {
    used += real * speed;
    if (current !== null) current.left = Math.max(0, current.left - real * rate());
  };

  /** Stops the clock, and takes what was played off the part being played. */
  const halt = (): void => {
    if (timer === null) return;
    stopTimer();
    played(timers.now() - since);
  };

  const run = (): void => {
    stopTimer();
    if (current === null || paused) return;
    since = timers.now();
    timer = timers.set(() => {
      timer = null;
      guarded(() => {
        played(timers.now() - since);
        next();
      }, undefined);
    }, current.left / rate());
  };

  /** What is left of the step being played, at 1x. */
  const rest = (): number => {
    if (current === null) return 0;
    const still = current.entry.ms * (1 - TRAVEL);
    return current.part === 'rest' ? current.left : current.part === 'wait' ? still : current.left + still;
  };

  /** Shortens what is left when it would put the picture further behind than it may be. */
  const refit = (): void => {
    if (paused) {
      if (queue.length > PAUSED_STEPS_MAX) queue = evenly(queue, PAUSED_STEPS_MAX).map((entries) => joined(entries, Math.min(STEP_MS, timeOf(entries))));
      return;
    }
    queue = fit(queue, (turn === 'ended' && !replaying ? TURN_TAIL_MS_MAX : BEHIND_MS_MAX) - used - rest());
  };

  // ---- playing ----

  const begin = (): void => {
    const entry = queue.shift();
    if (entry === undefined) {
      // Nothing is held by now; `clear` also forgets the numbers of what was played.
      show(clear());
      changed();
      return;
    }
    const mine: Current = { entry, part: 'travel', left: entry.ms * TRAVEL };
    current = mine;
    run();
    changed();
    // The view may have skipped from inside that call.
    if (current === mine) options.onStep?.(entry.step, { travelMs: (entry.ms * TRAVEL) / speed, arriveMs: (entry.ms * ARRIVE) / speed });
  };

  const arrive = (now: Current): void => {
    now.part = 'rest';
    now.left = now.entry.ms * (1 - TRAVEL);
    run();
    show(now.entry.step.hold.filter((id) => held.has(id)));
    changed();
  };

  const isReady = (step: WatchStep): boolean => options.ready === undefined || !step.hold.some((id) => held.has(id)) || options.ready(step);

  /** The part being played is over. */
  const next = (): void => {
    if (current === null) return;
    if (current.part === 'rest') begin();
    else if (current.part === 'travel' && !isReady(current.entry.step)) {
      current.part = 'wait';
      current.left = READY_WAIT_MS;
      run();
    } else {
      if (current.part === 'wait') refit();
      arrive(current);
    }
  };

  const push = (steps: readonly WatchStep[]): void => {
    saves += 1;
    const save = saves;
    const ms = stepMs(steps.length);
    totals.set(save, steps.reduce((sum, step) => sum + step.words.count, 0));
    queue.push(...numberSteps(steps, save).map((step) => ({ step, ms, parts: [{ save, count: step.words.count }] })));
    held = new Set([...held, ...steps.flatMap((step) => step.hold)]);
  };

  const additionsIn = (all: readonly WatchStep[]): number => all.reduce((sum, step) => sum + (step.kind === 'add' ? step.words.count : 0), 0);

  return {
    count: (all) =>
      guarded(() => {
        const more = pass === 0 ? 0 : additionsIn(all);
        if (more === 0) return;
        added += more;
        changed();
      }, undefined),
    add: (all) =>
      guarded(() => {
        if (all.length === 0) return;
        const steps = shareSteps(all, SAVE_STEPS_MAX, [(step) => step.kind]);
        pass += 1;
        added += additionsIn(all);
        const additions = steps.filter((step) => step.kind === 'add' && step.hold.length > 0);
        if (additions.length > 0) history.push(additions);
        while (history.reduce((sum, one) => sum + one.length, 0) > WATCH_HISTORY_MAX) history.shift();
        halt();
        used = 0;
        push(steps);
        refit();
        if (current === null) begin();
        else {
          run();
          changed();
        }
      }, undefined),
    pause: () =>
      guarded(() => {
        if (paused || current === null) return;
        halt();
        paused = true;
        changed();
      }, undefined),
    play: () =>
      guarded(() => {
        if (!paused) return;
        paused = false;
        refit();
        run();
        changed();
      }, undefined),
    speed: (to) =>
      guarded(() => {
        if (to === speed) return;
        halt();
        speed = to;
        run();
        changed();
      }, undefined),
    skip: () =>
      guarded(() => {
        if (current === null) return;
        const ids = clear();
        if (ids.length > 0) options.onRelease?.(ids);
        changed();
      }, undefined),
    release: (wanted) =>
      guarded(() => {
        const ids = [...new Set(wanted)].filter((id) => held.has(id));
        if (ids.length === 0) return;
        const reached = new Set(ids);
        queue = queue.filter((entry) => entry.step.hold.length === 0 || entry.step.hold.some((id) => held.has(id) && !reached.has(id)));
        show(ids);
        changed();
      }, undefined),
    contentReady: () =>
      guarded(() => {
        if (current?.part !== 'wait' || paused || !isReady(current.entry.step)) return;
        halt();
        refit();
        arrive(current);
      }, undefined),
    replay: (keep) =>
      guarded(() => {
        if (current !== null) return false;
        const saves = keep === undefined ? history : history.map((steps) => steps.flatMap((step) => without(step, keep))).filter((steps) => steps.length > 0);
        if (saves.length === 0) return false;
        replaying = true;
        for (const steps of saves) push(steps);
        refit();
        begin();
        return true;
      }, false),
    turn: (change) =>
      guarded(() => {
        if (change === 'ended' && turn === change) return;
        turn = change;
        if (change === 'started') {
          pass = 0;
          added = 0;
          history = [];
        } else {
          halt();
          used = 0;
          refit();
          run();
        }
        changed();
      }, undefined),
    state,
    dispose: () => {
      guarded(() => {
        const ids = clear();
        if (ids.length > 0) options.onRelease?.(ids);
      }, undefined);
      disposed = true;
    },
  };
};
