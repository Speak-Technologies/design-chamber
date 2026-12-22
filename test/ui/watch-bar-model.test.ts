// What the watch bar says in every state (phase-5-watch.md part 2), what it reads out, where focus goes, the saved
// choice, and where the agent's pointer stands. Pure.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initialTrack, type BuildTrack } from '../../src/guest/build-activity.ts';
import type { WatchStep, WatchWord } from '../../src/shared/watch/types.ts';
import { buildView } from '../../src/ui/model/build-strip-model.ts';
import {
  WATCH_CONTROLS,
  createWatchPrefs,
  focusAfter,
  justFinished,
  saveSentence,
  stepText,
  watchBarView,
  type WatchBarInput,
  type WatchPlayback,
} from '../../src/ui/model/watch-bar-model.ts';
import { placeWatchPointer } from '../../src/ui/model/watch-pointer-model.ts';

const T0 = 1_700_000_000_000;
const build = (over: Partial<BuildTrack> = {}) => buildView({ ...initialTrack(T0), ...over }, T0);
const WORKING = build({ activity: 'running', turnSeen: true, turnStartedAt: T0 });
const step = (key: WatchWord, name: string | null = null, count = 1, kind: WatchStep['kind'] = 'add'): WatchStep => ({ id: 's1-1', kind, hold: ['a'], at: ['a'], words: { key, name, count } });
const playing: WatchPlayback = { phase: 'playing', step: step('note'), at: 5, of: 10, waiting: 6, pass: 2, added: 24, speed: 1, turn: 'started', canReplay: false };
const view = (over: Partial<WatchBarInput> = {}) => watchBarView({ build: WORKING, play: playing, on: true, note: null, compact: false, ...over });

test('playing: pass, words, count and every control; the short bar has Pause and a menu', () => {
  const full = view();
  assert.equal(full.text, 'Pass 2: Adding a note');
  assert.equal(full.count, '5 of 10');
  assert.equal(full.progress, 0.5);
  assert.deepEqual(full.controls, ['pause', 'speed', 'skip', 'stop']);
  assert.equal(full.say, null, 'a step is never read out');
  const short = view({ compact: true });
  assert.equal(short.text, 'Adding a note');
  assert.deepEqual([short.controls, short.menu], [['pause', 'more'], ['speed', 'skip', 'stop']]);
  assert.equal(view({ play: { ...playing, pass: 1 } }).text, 'Adding a note', 'a turn with one save names no pass');
});

test('paused, and paused when the turn is over', () => {
  const paused: WatchPlayback = { ...playing, phase: 'paused', waiting: 12 };
  assert.equal(view({ play: paused }).text, 'Paused. 12 changes waiting');
  assert.equal(view({ play: { ...paused, waiting: 1 } }).text, 'Paused. 1 change waiting');
  assert.equal(view({ play: { ...paused, turn: 'ended' } }).text, 'Paused. The agent has finished. 12 changes waiting');
  assert.equal(view({ play: paused, compact: true }).text, 'Paused. 12 waiting');
  assert.deepEqual(view({ play: paused }).controls, ['play', 'speed', 'skip', 'stop']);
});

test('a question, an OK, a failure and offline win over the playback, and over the two notes', () => {
  const wins: [Partial<BuildTrack>, string, readonly string[]][] = [
    [{ activity: 'waiting-question' }, 'The agent is asking you something in the chat', ['open-chat']],
    [{ activity: 'waiting-permission' }, 'The agent needs your OK in the chat', ['open-chat']],
    [{ activity: 'idle', turnSeen: true, outcome: 'failed' }, 'The agent stopped with an error', ['open-chat', 'dismiss']],
    [{ feedDownSince: T0 - 60_000, visible: true }, 'Reconnecting to the local service', []],
  ];
  for (const [track, words, controls] of wins) {
    for (const note of [null, 'finished', 'off'] as const) {
      const shown = view({ build: build(track), note, on: note !== 'off' });
      assert.equal(shown.text, words);
      assert.deepEqual(shown.controls, controls);
      assert.equal(shown.say, words, 'and it is read out');
    }
  }
});

test('nothing to play: the strip, with Stop watching in the menu; off: the strip with Watch', () => {
  const idle = { ...playing, phase: 'idle', step: null } as const;
  assert.deepEqual([view({ play: idle }).text, view({ play: idle }).controls, view({ play: idle }).menu], ['The agent is working', ['more'], ['stop']]);
  assert.deepEqual([view({ on: false }).text, view({ on: false }).controls], ['The agent is working', ['watch']]);
  assert.equal(view({ build: build(), play: idle }).mode, 'hidden');
  const off = view({ on: false, note: 'off' });
  assert.deepEqual([off.text, off.controls], ['Watching is off. New work just appears.', ['turn-on']]);
});

test('finished: what was added, and Watch again when there is something to play', () => {
  const idle: WatchPlayback = { ...playing, phase: 'idle', step: null, turn: 'ended', canReplay: true };
  const done = view({ build: build(), play: idle, note: 'finished' });
  assert.deepEqual([done.text, done.controls, done.say], ['Finished. 24 items added', ['again'], 'The agent has finished. 24 items added.']);
  assert.equal(view({ play: { ...idle, added: 1 }, note: 'finished' }).text, 'Finished. 1 item added');
  assert.equal(view({ play: { ...idle, added: 0, canReplay: false }, note: 'finished' }).text, 'Finished');
  assert.equal(justFinished(playing, idle), true, 'the last step');
  assert.equal(justFinished({ ...idle, turn: 'started' }, idle), true, 'the turn ends after the last step');
  assert.equal(justFinished(idle, idle), false);
  assert.equal(justFinished(playing, { ...idle, turn: 'started' }), false, 'the agent still works');
  assert.equal(justFinished({ ...idle, turn: 'started', pass: 0 }, { ...idle, pass: 0 }), false, 'nothing was played');
});

test('with watching on, the files the agent writes are not read out one by one', () => {
  const writing = build({ activity: 'running', lastFile: { path: 'screens/checkout.html', at: T0 } });
  const idle = { ...playing, phase: 'idle', step: null } as const;
  assert.equal(view({ build: writing, play: idle }).say, 'The agent is working');
  assert.equal(view({ build: writing, on: false }).say, 'Writing screens/checkout.html');
});

test('a step in words', () => {
  const said: [WatchStep, string][] = [
    [step('section'), 'Adding a section'],
    [step('arrow'), 'Adding an arrow'],
    [step('mind-map'), 'Adding a mind map'],
    [step('note', null, 3), 'Adding 3 notes'],
    [step('screen', 'Checkout'), 'Adding the Checkout screen'],
    [step('screen-size', 'Checkout, Phone'), 'Adding Checkout, Phone'],
    [step('drawings', null, 1, 'note'), 'Adding notes to the canvas'],
    [step('number', 'Revenue'), 'Adding the Revenue number'],
    [step('chart', 'Revenue by region'), 'Drawing Revenue by region'],
    [step('table'), 'Adding a table'],
    [step('item', null, 3, 'remove'), 'Removed 3 items'],
    [step('screen', 'Home', 1, 'change'), 'Updating the Home screen'],
    [step('page', null, 1, 'note'), 'Redrew the page'],
  ];
  for (const [one, words] of said) assert.equal(stepText(one), words);
  assert.equal(stepText(step('screen', 'Sign\u202E\nup')), 'Adding the Sign up screen', 'one line, no display controls');
  assert.equal(stepText(step('screen', 'x'.repeat(90)), 40), `Adding the ${'x'.repeat(39)}… screen`);
  assert.equal(stepText(step('chart', '👩‍🚀'.repeat(1) + '😀'.repeat(90)), 5).includes('\uFFFD'), false);
});

test('one sentence for a save', () => {
  assert.equal(saveSentence([step('section', null, 2), step('note', null, 7), step('note')]), 'The agent added 2 sections and 8 notes.');
  assert.equal(saveSentence([step('section'), step('note'), step('arrow'), step('picture')]), 'The agent added 4 items.');
  assert.equal(saveSentence([step('note'), step('item', null, 3, 'change'), step('item', null, 2, 'remove')]), 'The agent added 1 note, changed 3 items, and removed 2 items.');
  assert.equal(saveSentence([step('page', null, 1, 'note')]), 'The agent redrew the page.');
  assert.equal(saveSentence([]), '');
});

test('focus goes to the next control, else the last one before, else the view', () => {
  assert.equal(focusAfter('pause', ['play', 'speed', 'skip', 'stop']), 'play');
  assert.equal(focusAfter('play', ['pause', 'speed', 'more']), 'pause', 'Play turns into Pause');
  assert.equal(focusAfter('skip', ['more']), 'more');
  assert.equal(focusAfter('more', ['again']), 'again');
  assert.equal(focusAfter('again', []), null);
  assert.equal(new Set(WATCH_CONTROLS).size, WATCH_CONTROLS.length);
});

test('the choice: saved, read back, and one made while reading stands', async () => {
  const saved = new Map<string, unknown>();
  const storage = { get: async (key: string) => saved.get(key), set: async (key: string, value: unknown) => void saved.set(key, value) };
  const one = createWatchPrefs(storage);
  const seen: boolean[] = [];
  one.subscribe((prefs) => seen.push(prefs.on));
  assert.deepEqual(one.get(), { on: true, speed: 1 });
  one.set({ on: false });
  one.set({ on: false });
  one.set({ speed: 2 });
  assert.deepEqual(seen, [false, false], 'told only of a change');
  const other = createWatchPrefs(storage);
  await other.load();
  assert.deepEqual(other.get(), { on: false, speed: 2 });
  const third = createWatchPrefs(storage);
  const reading = third.load();
  third.set({ speed: 1 });
  await reading;
  assert.equal(third.get().on, true, 'the answer came after a choice, so it is dropped');
});

test('the pointer stands on what is on screen, and at the edge for what is not', () => {
  const layer = { width: 1000, height: 600 };
  const insets = { top: 48, right: 8, bottom: 8, left: 8 };
  assert.deepEqual(placeWatchPointer({ left: 100, top: 100, width: 200, height: 80 }, layer, insets), { kind: 'on', x: 200, y: 140 });
  assert.deepEqual(placeWatchPointer({ left: 100, top: 100, width: 200, height: 400 }, layer, insets), { kind: 'on', x: 200, y: 128 }, 'by the heading of something tall');
  const cut = placeWatchPointer({ left: 900, top: 500, width: 400, height: 400 }, layer, insets);
  assert.deepEqual(cut, { kind: 'on', x: 928, y: 528 }, 'partly on screen: on the part that shows');
  assert.deepEqual(placeWatchPointer({ left: 1200, top: 200, width: 100, height: 100 }, layer, insets), { kind: 'edge', side: 'right', x: 992, y: 250 });
  const above = placeWatchPointer({ left: -40, top: -900, width: 30, height: 100 }, layer, insets);
  assert.equal(above.kind === 'edge' && above.side, 'top', 'the side it is furthest beyond');
});
