// The playback itself (documentation/specs/phase-5-watch.md, part 3 "The player"): a clock the test moves by hand, and
// one rule above the others: whatever happens, it ends with nothing held.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DEFAULT_WATCH_PREFS, WATCH_PREFS_KEY, readWatchPrefs, saveWatchPrefs } from '../../../src/guest/watch/prefs.ts';
import { WATCH_HISTORY_MAX, createWatchPlayer, type WatchPlayer, type WatchPlayerOptions, type WatchState } from '../../../src/guest/watch/player.ts';
import { BEHIND_MS_MAX, PAUSED_STEPS_MAX, READY_WAIT_MS, SAVE_MS_MAX, SAVE_STEPS_MAX, STEP_MS, TURN_TAIL_MS_MAX, type WatchStep } from '../../../src/shared/watch/types.ts';
import { int, pick, rng } from '../../shared/board/helpers.ts';

const createClock = () => {
  let now = 1_000;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    set: (run: () => void, ms: number): unknown => {
      timers.set((next += 1), { at: now + Math.max(0, ms), run });
      return next;
    },
    clear: (handle: unknown): void => void timers.delete(handle as number),
    pending: () => timers.size,
    advance: (ms: number): void => {
      const until = now + ms;
      for (;;) {
        let first: [number, { at: number; run: () => void }] | null = null;
        for (const entry of timers) if (entry[1].at <= until && (first === null || entry[1].at < first[1].at)) first = entry;
        if (first === null) break;
        timers.delete(first[0]);
        now = Math.max(now, first[1].at);
        first[1].run();
      }
      now = until;
    },
  };
};

let made = 0;
const step = (over: Partial<WatchStep> = {}): WatchStep => {
  const id = `i${(made += 1)}`;
  return { id: 's1-1', kind: 'add', hold: [id], at: [id], words: { key: 'note', name: null, count: 1 }, ...over };
};
const save = (count: number): WatchStep[] => Array.from({ length: count }, () => step());
const idsOf = (list: readonly WatchStep[]): string[] => list.flatMap((one) => one.hold);

const rig = (options: Partial<WatchPlayerOptions> = {}) => {
  const clock = createClock();
  const released: { at: number; ids: string[] }[] = [];
  const shown: WatchStep[] = [];
  const states: WatchState[] = [];
  const player: WatchPlayer = createWatchPlayer({
    timers: clock,
    onChange: (state) => states.push(state),
    onStep: (one) => shown.push(one),
    onRelease: (ids) => released.push({ at: clock.now(), ids: [...ids] }),
    ...options,
  });
  return { clock, player, released, shown, states, held: () => [...player.state().held], out: () => released.flatMap((one) => one.ids) };
};

describe('playing a save', () => {
  test('a save that is not played, as in Play mode, is still in the turn’s total and holds nothing', () => {
    const r = rig();
    r.player.turn('started');
    // Nothing of this turn has been watched: there is no bar to keep a total for.
    r.player.count(save(2));
    assert.equal(r.player.state().added, 0);
    r.player.add(save(1));
    r.player.skip();
    r.player.count(save(2));
    assert.deepEqual([r.player.state().added, r.held(), r.player.state().phase], [3, [], 'idle']);
  });

  test('everything is held at once, then each step shows after the pointer has travelled, in order, and nothing is left', () => {
    const r = rig();
    const steps = save(3);
    r.player.add(steps);
    assert.deepEqual(r.states[0]?.held, new Set(idsOf(steps)), 'held in the first word to the view, so nothing flashes');
    assert.equal(r.player.state().phase, 'playing');
    assert.deepEqual(r.shown.map((one) => one.hold), [steps[0]?.hold]);
    r.clock.advance(STEP_MS * 0.45 - 1);
    assert.deepEqual(r.out(), []);
    r.clock.advance(1);
    assert.deepEqual(r.out(), steps[0]?.hold);
    assert.deepEqual([r.player.state().at, r.player.state().of, r.player.state().waiting], [1, 3, 2]);
    r.clock.advance(STEP_MS * 3);
    assert.deepEqual(r.out(), idsOf(steps));
    const end = r.player.state();
    assert.deepEqual([end.phase, end.held.size, end.waiting, end.step, end.added], ['idle', 0, 0, null, 3]);
    assert.equal(r.clock.pending(), 0, 'no timer runs when nothing plays');
  });

  test('the view is told how long the pointer has, and 2x halves it', () => {
    const times: { travelMs: number; arriveMs: number }[] = [];
    const r = rig({ onStep: (_, time) => times.push(time) });
    r.player.speed(2);
    r.player.add(save(2));
    assert.deepEqual(times[0], { travelMs: 270, arriveMs: 150 });
    r.clock.advance(STEP_MS);
    assert.equal(r.player.state().phase, 'idle');
  });

  test('a speed changed in the middle of a step keeps what was played of it', () => {
    const r = rig();
    r.player.add(save(1));
    r.clock.advance(270);
    r.player.speed(2);
    r.clock.advance(134);
    assert.deepEqual(r.out(), []);
    r.clock.advance(1);
    assert.equal(r.out().length, 1);
  });

  test('a save with more steps than one may have is shared out, and nothing at all is not a pass', () => {
    const r = rig();
    r.player.turn('started');
    r.player.add([]);
    assert.deepEqual([r.player.state().pass, r.states.length > 0 && r.states.some((state) => state.held.size > 0)], [0, false]);
    r.player.add(save(500));
    r.clock.advance(SAVE_MS_MAX);
    assert.equal(r.player.state().held.size, 0);
    assert.ok(r.shown.length <= SAVE_STEPS_MAX);
    r.player.add(save(1));
    assert.equal(r.player.state().pass, 2);
    const ids = r.shown.map((one) => one.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.at(-1)?.startsWith('s2-'));
  });
});

describe('waiting for content', () => {
  test('a step waits until its content is there, at most 3 s at any speed, then shows whatever is there', () => {
    let ready = false;
    const r = rig({ ready: () => ready });
    r.player.speed(2);
    r.player.add(save(2));
    r.clock.advance(270 + READY_WAIT_MS - 1);
    assert.deepEqual(r.out(), []);
    r.clock.advance(1);
    assert.equal(r.out().length, 1);
    r.clock.advance(330 + 270 + 500);
    assert.equal(r.out().length, 1, 'the second waits');
    ready = true;
    r.player.contentReady();
    assert.equal(r.out().length, 2, 'shown the moment it is there');
  });

  test('a step with nothing held waits for nothing', () => {
    const r = rig({ ready: () => false });
    r.player.add([step({ kind: 'change', hold: [] })]);
    r.clock.advance(STEP_MS);
    assert.equal(r.player.state().phase, 'idle');
  });

  test('content that never comes does not add up: the rest catches up inside the limit', () => {
    const r = rig({ ready: () => false });
    r.player.add(save(48));
    r.clock.advance(BEHIND_MS_MAX + READY_WAIT_MS + STEP_MS);
    // Mutation: do not take the wait off what is left: 48 waits of 3 s.
    assert.equal(r.player.state().held.size, 0);
  });
});

describe('falling behind', () => {
  test('over 20 s the queue plays in bigger steps; nothing is dropped and nothing is early', () => {
    const r = rig();
    const saves = [save(10), save(48), save(48)];
    for (const one of saves) r.player.add(one);
    r.clock.advance(BEHIND_MS_MAX - 1_000);
    assert.ok(r.player.state().held.size > 0, 'not all at once');
    r.clock.advance(1_000);
    assert.equal(r.player.state().held.size, 0);
    assert.deepEqual(r.out(), saves.flatMap(idsOf));
  });

  test('when the turn ends at most 8 s are left to play, also for a save that lands after', () => {
    const r = rig();
    r.player.turn('started');
    r.player.add(save(10));
    r.player.turn('ended');
    r.clock.advance(TURN_TAIL_MS_MAX);
    assert.equal(r.player.state().held.size, 0);
    r.player.add(save(48));
    r.clock.advance(TURN_TAIL_MS_MAX);
    assert.deepEqual([r.player.state().held.size, r.player.state().turn, r.player.state().added], [0, 'ended', 58]);
  });
});

describe('pause, skip and reaching for an item', () => {
  test('paused, nothing shows, saves wait in at most 96 steps, and playing again starts where it was', () => {
    const r = rig();
    r.player.add(save(2));
    r.clock.advance(500);
    r.player.pause();
    r.clock.advance(60_000);
    assert.deepEqual(r.out(), []);
    const more = Array.from({ length: 5 }, () => save(48));
    for (const one of more) r.player.add(one);
    const paused = r.player.state();
    assert.deepEqual([paused.phase, paused.waiting, paused.held.size, r.clock.pending()], ['paused', 242, 242, 0]);
    assert.ok(paused.queued <= PAUSED_STEPS_MAX);
    r.player.play();
    r.clock.advance(40);
    assert.equal(r.out().length > 0, true, 'the 40 ms that were left of the way');
    r.clock.advance(BEHIND_MS_MAX);
    assert.equal(r.player.state().held.size, 0);
  });

  test('a turn that ends while paused stays paused, and then plays its 8 s', () => {
    const r = rig();
    r.player.turn('started');
    r.player.add(save(48));
    r.player.pause();
    r.player.turn('ended');
    assert.deepEqual([r.player.state().phase, r.player.state().turn, r.player.state().waiting], ['paused', 'ended', 48]);
    r.player.play();
    r.clock.advance(TURN_TAIL_MS_MAX);
    assert.equal(r.player.state().held.size, 0);
  });

  test('skip shows everything at once, also when paused, and a later save plays again', () => {
    const r = rig();
    const first = save(5);
    r.player.add(first);
    r.player.pause();
    r.player.skip();
    assert.deepEqual([r.out(), r.player.state().phase, r.clock.pending()], [idsOf(first), 'idle', 0]);
    r.player.add(save(1));
    assert.equal(r.player.state().phase, 'playing');
  });

  test('an item reached for shows at once and its step is not played; the rest is', () => {
    const r = rig();
    const steps = save(3);
    r.player.add(steps);
    r.player.release([...(steps[1]?.hold ?? []), 'not-held']);
    assert.deepEqual(r.out(), steps[1]?.hold);
    r.clock.advance(STEP_MS * 2);
    assert.deepEqual([r.held(), r.shown.length], [[], 2]);
    assert.deepEqual(r.out().length, 3);
    const before = r.states.length;
    r.player.release(['not-held']);
    assert.equal(r.states.length, before, 'nothing changed: nobody is told');
  });
});

describe('watch again', () => {
  test('plays this turn’s additions once more from memory, and not those of the turn before', () => {
    const r = rig();
    r.player.turn('started');
    r.player.add(save(2));
    r.player.skip();
    r.player.turn('started');
    const mine = save(2);
    r.player.add([...mine, step({ kind: 'change', hold: [] })]);
    r.player.turn('ended');
    assert.equal(r.player.replay(), false, 'not while something plays');
    r.player.skip();
    assert.equal(r.player.state().canReplay, true);
    const from = r.released.length;
    assert.equal(r.player.replay(), true);
    assert.deepEqual([r.held().sort(), r.player.state().added], [idsOf(mine).sort(), 2]);
    r.clock.advance(BEHIND_MS_MAX);
    assert.deepEqual(r.released.slice(from).flatMap((one) => one.ids), idsOf(mine));
    assert.equal(r.player.replay(), true, 'and again');
  });

  test('never holds what it is told to keep, not even at first', () => {
    const r = rig();
    const [one, two, both] = [step({ hold: ['one'], at: ['one'] }), step({ hold: ['two'], at: ['two'] }), step({ hold: ['three', 'four'], at: ['three', 'four'], words: { key: 'note', name: null, count: 2 } })];
    r.player.add([one, two, both]);
    r.player.skip();
    const from = r.released.length;
    assert.equal(r.player.replay((id) => id === 'one' || id === 'four'), true);
    assert.deepEqual([r.held().sort(), r.player.state().of], [['three', 'two'], 2]);
    r.clock.advance(BEHIND_MS_MAX);
    assert.deepEqual(r.released.slice(from).flatMap((each) => each.ids), ['two', 'three']);
    assert.equal(r.player.replay(() => true), false, 'nothing left to play');
  });

  test('keeps at most 400 steps, the oldest save going first', () => {
    const r = rig();
    const saves = Array.from({ length: 10 }, () => save(48));
    for (const one of saves) {
      r.player.add(one);
      r.player.skip();
    }
    r.player.replay();
    assert.ok(r.player.state().held.size <= WATCH_HISTORY_MAX);
    assert.deepEqual(r.held().sort(), saves.slice(2).flatMap(idsOf).sort());
  });
});

describe('whatever happens', () => {
  for (const which of ['onChange', 'onStep', 'onRelease', 'ready'] as const) {
    test(`${which} that throws releases everything`, (t) => {
      const error = t.mock.method(console, 'error', () => undefined);
      let last: WatchState | null = null;
      let calls = 0;
      const r = rig({
        ...(which === 'onChange' ? {} : { onChange: (state: WatchState) => void (last = state) }),
        [which]: () => {
          calls += 1;
          throw new Error('broken view');
        },
      });
      r.player.add(save(4));
      r.clock.advance(STEP_MS);
      assert.ok(calls > 0);
      // Mutation: let the error out and leave the set as it was: four items stay hidden for good.
      assert.deepEqual([r.player.state().held.size, r.player.state().phase, r.clock.pending()], [0, 'idle', 0]);
      if (which !== 'onChange') assert.equal((last as WatchState | null)?.held.size, 0, 'and the view was told');
      assert.ok(error.mock.callCount() >= 1);
    });
  }

  test('a listener that skips from inside its own call leaves nothing playing', () => {
    const r = rig({ onStep: () => r.player.skip() });
    r.player.add(save(3));
    assert.deepEqual([r.player.state().phase, r.player.state().held.size, r.clock.pending()], ['idle', 0, 0]);
  });

  test('disposed: everything is released, no timer is left and nothing more is played', () => {
    const r = rig();
    r.player.add(save(3));
    r.player.dispose();
    assert.equal(r.out().length, 3);
    r.player.add(save(1));
    assert.deepEqual([r.player.state().held.size, r.clock.pending()], [0, 0]);
  });

  test('any mix of saves, pauses, speeds and waits ends with nothing held, inside the limits, each item shown once and in order', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = rng(seed);
      const slow = seed % 3 === 0;
      const r = rig(slow ? { ready: () => random() < 0.8 } : {});
      const all: string[] = [];
      let reached = false;
      for (let n = 0; n < 40; n += 1) {
        const roll = random();
        if (roll < 0.4) {
          const steps = save(int(random, 1, pick(random, [3, 20, 120])));
          all.push(...idsOf(steps));
          r.player.add(steps);
        } else if (roll < 0.5) r.player.pause();
        else if (roll < 0.65) r.player.play();
        else if (roll < 0.75) r.player.speed(pick(random, [1, 2] as const));
        else if (roll < 0.8) r.player.turn(pick(random, ['started', 'ended'] as const));
        else if (roll < 0.83) r.player.skip();
        else if (roll < 0.86 && r.held().length > 0) {
          reached = true;
          r.player.release([pick(random, r.held())]);
        }
        const queued = r.player.state().queued;
        assert.ok(queued <= PAUSED_STEPS_MAX, `seed ${seed}: ${queued} steps wait`);
        r.clock.advance(int(random, 0, 4_000));
      }
      r.player.play();
      r.clock.advance(BEHIND_MS_MAX + (slow ? READY_WAIT_MS + STEP_MS : 0));
      const end = r.player.state();
      assert.deepEqual([end.phase, end.held.size, end.waiting, r.clock.pending()], ['idle', 0, 0, 0], `seed ${seed}`);
      if (reached) assert.deepEqual([...r.out()].sort(), [...all].sort(), `seed ${seed}`);
      else assert.deepEqual(r.out(), all, `seed ${seed}`);
    }
  });

  test('at normal speed no item is ever shown later than 20 s after its save', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const random = rng(seed);
      const r = rig();
      const landed = new Map<string, number>();
      for (let n = 0; n < 15; n += 1) {
        const steps = save(int(random, 1, 60));
        for (const id of idsOf(steps)) landed.set(id, r.clock.now());
        r.player.add(steps);
        r.clock.advance(int(random, 0, 9_000));
      }
      r.clock.advance(BEHIND_MS_MAX);
      for (const { at, ids } of r.released) for (const id of ids) assert.ok(at - (landed.get(id) ?? 0) <= BEHIND_MS_MAX, `seed ${seed}: ${id} ${at - (landed.get(id) ?? 0)}`);
    }
  });
});

describe('the choice', () => {
  const store = (value?: unknown) => {
    const values = new Map<string, unknown>(value === undefined ? [] : [[WATCH_PREFS_KEY, value]]);
    return { values, get: async (key: string) => values.get(key), set: async (key: string, next: unknown) => void values.set(key, next) };
  };

  test('on and 1x until something is saved, one key for every item, and read back as saved', async () => {
    assert.deepEqual(DEFAULT_WATCH_PREFS, { on: true, speed: 1 });
    const kept = store();
    assert.deepEqual(await readWatchPrefs(kept), DEFAULT_WATCH_PREFS);
    await saveWatchPrefs(kept, { on: false, speed: 2 });
    assert.deepEqual([[...kept.values.keys()], await readWatchPrefs(kept)], [[WATCH_PREFS_KEY], { on: false, speed: 2 }]);
  });

  test('a value that is not one reads as the default, key by key, and storage that fails never throws', async () => {
    assert.deepEqual(await readWatchPrefs(store('nonsense')), DEFAULT_WATCH_PREFS);
    assert.deepEqual(await readWatchPrefs(store({ on: false, speed: 9 })), { on: false, speed: 1 });
    const broken = { get: () => Promise.reject(new Error('no')), set: () => Promise.reject(new Error('no')) };
    assert.deepEqual(await readWatchPrefs(broken), DEFAULT_WATCH_PREFS);
    await saveWatchPrefs(broken, DEFAULT_WATCH_PREFS);
  });
});
