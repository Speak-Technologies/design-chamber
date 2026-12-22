// Read aloud as pure decisions (WP-D6, documentation/specs/phase-4-data-technical.md AD-D15): the device has a voice or it
// does not, the script is cut into pieces, and the reader's states follow one rule book (Stop always works).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  detectSpeech,
  escStops,
  focusAfter,
  hasSpeechFeature,
  IDLE,
  isReading,
  READ_ALOUD_EMPTY,
  READ_ALOUD_OFF,
  readerReduce,
  readerStatus,
  speechChunksOf,
  SPEECH_CHUNK_MAX,
  SPEECH_CHUNKS_MAX,
  VOICES_WAIT_MS,
  type ReaderEvent,
  type ReaderState,
  type Timers,
  type VoiceSource,
} from '../../../src/ui/model/read-aloud-model.ts';

/** A clock the test drives, so "within 1 s" is a number and not a wait. */
const clock = (): Timers & { fire: () => void; pending: () => number } => {
  const timers = new Map<number, () => void>();
  let next = 1;
  return {
    set: (run) => {
      timers.set(next, run);
      return next++;
    },
    clear: (handle) => void timers.delete(handle as number),
    fire: () => {
      const [first] = [...timers.entries()];
      if (first !== undefined) {
        timers.delete(first[0]);
        first[1]();
      }
    },
    pending: () => timers.size,
  };
};

const synthWith = (voices: unknown[]): VoiceSource & { voices: unknown[]; listeners: Set<() => void>; announce: () => void } => {
  const listeners = new Set<() => void>();
  const self = {
    voices,
    listeners,
    getVoices: () => self.voices,
    addEventListener: (_type: 'voiceschanged', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: 'voiceschanged', fn: () => void) => void listeners.delete(fn),
    announce: () => [...listeners].forEach((fn) => fn()),
  };
  return self;
};

describe('does the device speak?', () => {
  test('the window needs both names a browser with speech defines (an Android WebView has neither)', () => {
    assert.equal(hasSpeechFeature({ speechSynthesis: {}, SpeechSynthesisUtterance: function () {} }), true);
    assert.equal(hasSpeechFeature({ speechSynthesis: {} }), false);
    assert.equal(hasSpeechFeature({ SpeechSynthesisUtterance: function () {} }), false);
    assert.equal(hasSpeechFeature({}), false);
  });

  test('no speech feature at all is no voice, at once, with no wait', async () => {
    const t = clock();
    assert.equal(await detectSpeech(null, t), false);
    assert.equal(t.pending(), 0);
  });

  test('voices already there are a voice, at once', async () => {
    const t = clock();
    const synth = synthWith([{ name: 'A' }]);
    assert.equal(await detectSpeech(synth, t), true);
    assert.equal(t.pending(), 0);
    assert.equal(synth.listeners.size, 0, 'nothing is left listening');
  });

  test('voices that arrive on voiceschanged inside the wait are a voice, and the timer is cleared', async () => {
    const t = clock();
    const synth = synthWith([]);
    const answer = detectSpeech(synth, t);
    synth.voices = [{ name: 'A' }];
    synth.announce();
    assert.equal(await answer, true);
    assert.equal(t.pending(), 0);
    assert.equal(synth.listeners.size, 0);
  });

  test('a voiceschanged that still lists none waits on; none by the end of the wait is off', async () => {
    const t = clock();
    const synth = synthWith([]);
    const answer = detectSpeech(synth, t);
    synth.announce();
    assert.equal(t.pending(), 1, 'still waiting');
    t.fire();
    assert.equal(await answer, false);
    assert.equal(synth.listeners.size, 0);
  });

  test('the wait is one second', () => {
    assert.equal(VOICES_WAIT_MS, 1_000);
  });

  test('a speech feature that throws is no voice, never an error', async () => {
    const t = clock();
    const broken: VoiceSource = {
      getVoices: () => {
        throw new Error('no');
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const answer = detectSpeech(broken, t);
    t.fire();
    assert.equal(await answer, false);
    const noListen: VoiceSource = {
      getVoices: () => [],
      addEventListener: () => {
        throw new Error('no');
      },
      removeEventListener: () => undefined,
    };
    assert.equal(await detectSpeech(noListen, clock()), false);
  });

  test('the sentence for a device with no voice is plain', () => {
    assert.equal(READ_ALOUD_OFF, 'Read aloud isn’t available on this device.');
    assert.ok(!READ_ALOUD_OFF.includes('—'));
  });
});

describe('the script as pieces', () => {
  test('sentences stay together up to the limit and keep their part and line', () => {
    const chunks = speechChunksOf([
      { part: null, text: 'Where it grew. Revenue reached one million.' },
      { part: 'revenue', text: 'Revenue: 1,284,312. The 90 days before: 1,141,870.' },
    ]);
    assert.deepEqual(chunks, [
      { part: null, text: 'Where it grew. Revenue reached one million.', line: 0 },
      { part: 'revenue', text: 'Revenue: 1,284,312. The 90 days before: 1,141,870.', line: 1 },
    ]);
  });

  test('a long part is said in pieces no longer than the limit, in order, losing no word', () => {
    const sentence = (n: number): string => `Sentence number ${n} has some words in it to fill the space.`;
    const text = Array.from({ length: 12 }, (_, i) => sentence(i)).join(' ');
    const chunks = speechChunksOf([{ part: 'chart', text }]);
    assert.ok(chunks.length > 1);
    for (const c of chunks) assert.ok(c.text.length <= SPEECH_CHUNK_MAX, `${c.text.length}`);
    assert.equal(chunks.map((c) => c.text).join(' '), text);
    assert.ok(chunks.every((c) => c.part === 'chart' && c.line === 0));
  });

  test('one sentence longer than the limit is cut at a space, not mid-word where a space was near', () => {
    const long = `${'word '.repeat(80)}end.`;
    const chunks = speechChunksOf([{ part: null, text: long }]);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.text.length <= SPEECH_CHUNK_MAX);
      assert.ok(!c.text.startsWith('ord'), 'no word is split');
    }
    assert.equal(chunks.map((c) => c.text).join(' '), long.trim());
  });

  test('an unbroken run with no space is cut hard at the limit', () => {
    const chunks = speechChunksOf([{ part: null, text: 'x'.repeat(450) }]);
    assert.deepEqual(chunks.map((c) => c.text.length), [200, 200, 50]);
  });

  test('empty, blank and wrong lines are dropped, and the lines keep their own numbers', () => {
    const chunks = speechChunksOf([{ part: 'a', text: '   ' }, { part: 'b', text: 'Hello.' }, { part: 'c', text: '' }, { part: 'd', text: 'There.' }, null as never, { part: 'e', text: 7 as never }]);
    assert.deepEqual(chunks, [
      { part: 'b', text: 'Hello.', line: 1 },
      { part: 'd', text: 'There.', line: 3 },
    ]);
  });

  test('a script is read to the cap and no further', () => {
    const many = Array.from({ length: SPEECH_CHUNKS_MAX + 50 }, (_, i) => ({ part: `p${i}`, text: `Line ${i}.` }));
    assert.equal(speechChunksOf(many).length, SPEECH_CHUNKS_MAX);
  });
});

const run = (events: ReaderEvent[], from: ReaderState = IDLE): ReaderState => events.reduce(readerReduce, from);

describe('the reader’s states', () => {
  test('nothing speaks until Start: idle ignores everything but Start', () => {
    for (const type of ['loaded', 'advance', 'pause', 'resume', 'load-failed', 'voice-failed'] as const) {
      const event = type === 'loaded' ? { type, total: 3 } : type === 'load-failed' || type === 'voice-failed' ? { type, message: 'x' } : { type };
      assert.deepEqual(run([event as ReaderEvent]), IDLE, type);
    }
  });

  test('start, loaded, advance to the last piece, then it finishes', () => {
    let s = run([{ type: 'start' }]);
    assert.deepEqual(s, { kind: 'loading' });
    s = run([{ type: 'loaded', total: 3 }], s);
    assert.deepEqual(s, { kind: 'speaking', at: 0, total: 3 });
    s = run([{ type: 'advance' }, { type: 'advance' }], s);
    assert.deepEqual(s, { kind: 'speaking', at: 2, total: 3 });
    s = run([{ type: 'advance' }], s);
    assert.deepEqual(s, { kind: 'speaking', at: 2, total: 3 }, 'the last piece does not run on; the controller finishes it');
    assert.deepEqual(run([{ type: 'finished' }], s), IDLE);
  });

  test('a script with nothing in it fails with its sentence', () => {
    assert.deepEqual(run([{ type: 'start' }, { type: 'loaded', total: 0 }]), { kind: 'failed', message: READ_ALOUD_EMPTY });
  });

  test('Pause works only while speaking and Resume only while paused', () => {
    const speaking: ReaderState = { kind: 'speaking', at: 1, total: 4 };
    const paused = run([{ type: 'pause' }], speaking);
    assert.deepEqual(paused, { kind: 'paused', at: 1, total: 4 });
    assert.deepEqual(run([{ type: 'pause' }], paused), paused);
    assert.deepEqual(run([{ type: 'resume' }], paused), speaking);
    assert.deepEqual(run([{ type: 'resume' }], speaking), speaking);
    assert.deepEqual(run([{ type: 'pause' }], IDLE), IDLE);
    assert.deepEqual(run([{ type: 'pause' }], { kind: 'loading' }), { kind: 'loading' });
  });

  test('Stop ends every state in idle', () => {
    const states: ReaderState[] = [IDLE, { kind: 'loading' }, { kind: 'speaking', at: 0, total: 2 }, { kind: 'paused', at: 1, total: 2 }, { kind: 'failed', message: 'x' }];
    for (const state of states) assert.deepEqual(run([{ type: 'stop' }], state), IDLE, state.kind);
  });

  test('Start while a reading is under way changes nothing (no second voice on top of the first)', () => {
    for (const state of [{ kind: 'loading' }, { kind: 'speaking', at: 0, total: 2 }, { kind: 'paused', at: 1, total: 2 }] as ReaderState[]) assert.deepEqual(run([{ type: 'start' }], state), state);
  });

  test('a failure can be started again', () => {
    const failed: ReaderState = { kind: 'failed', message: 'x' };
    assert.deepEqual(run([{ type: 'start' }], failed), { kind: 'loading' });
  });

  test('a failed fetch and a voice that stops say so, and only while reading', () => {
    assert.deepEqual(run([{ type: 'start' }, { type: 'load-failed', message: 'no' }]), { kind: 'failed', message: 'no' });
    assert.deepEqual(run([{ type: 'voice-failed', message: 'no' }], { kind: 'speaking', at: 0, total: 2 }), { kind: 'failed', message: 'no' });
    assert.deepEqual(run([{ type: 'voice-failed', message: 'no' }], IDLE), IDLE);
    assert.deepEqual(run([{ type: 'load-failed', message: 'no' }], { kind: 'speaking', at: 0, total: 2 }), { kind: 'speaking', at: 0, total: 2 });
  });

  test('Esc stops a reading and nothing else', () => {
    assert.equal(escStops({ kind: 'speaking', at: 0, total: 2 }, 'Escape'), true);
    assert.equal(escStops({ kind: 'paused', at: 0, total: 2 }, 'Escape'), true);
    assert.equal(escStops({ kind: 'loading' }, 'Escape'), true);
    assert.equal(escStops(IDLE, 'Escape'), false);
    assert.equal(escStops({ kind: 'failed', message: 'x' }, 'Escape'), false);
    assert.equal(escStops({ kind: 'speaking', at: 0, total: 2 }, 'Enter'), false);
    assert.equal(isReading(IDLE), false);
  });

  test('the status line names what is read and says paused in words', () => {
    assert.equal(readerStatus(IDLE, null), '');
    assert.equal(readerStatus({ kind: 'loading' }, null), 'Getting the page ready…');
    assert.equal(readerStatus({ kind: 'speaking', at: 0, total: 2 }, 'Revenue'), 'Reading: Revenue');
    assert.equal(readerStatus({ kind: 'speaking', at: 0, total: 2 }, null), 'Reading aloud');
    assert.equal(readerStatus({ kind: 'paused', at: 0, total: 2 }, 'Revenue'), 'Paused: Revenue');
    assert.equal(readerStatus({ kind: 'paused', at: 0, total: 2 }, ''), 'Paused');
    assert.equal(readerStatus({ kind: 'failed', message: 'Oops.' }, null), 'Oops.');
  });
});

describe('a story carries on to its next step', () => {
  test('`script` starts the pieces again at the first, keeping a pause, and only while a reading is under way', () => {
    assert.deepEqual(readerReduce({ kind: 'speaking', at: 2, total: 3 }, { type: 'script', total: 4 }), { kind: 'speaking', at: 0, total: 4 });
    assert.deepEqual(readerReduce({ kind: 'paused', at: 2, total: 3 }, { type: 'script', total: 2 }), { kind: 'paused', at: 0, total: 2 });
    for (const state of [{ kind: 'idle' }, { kind: 'loading' }, { kind: 'failed', message: 'x' }] as const) assert.deepEqual(readerReduce(state, { type: 'script', total: 3 }), state);
    // A step with nothing to read changes nothing.
    assert.deepEqual(readerReduce({ kind: 'speaking', at: 1, total: 3 }, { type: 'script', total: 0 }), { kind: 'speaking', at: 1, total: 3 });
  });
});

describe('keyboard focus follows the reader bar', () => {
  test('Pause and Resume trade places under the focus; Stop and the keys not under the bar stay put', () => {
    assert.equal(focusAfter({ kind: 'paused', at: 0, total: 2 }, 'pause'), 'resume');
    assert.equal(focusAfter({ kind: 'speaking', at: 0, total: 2 }, 'resume'), 'pause');
    assert.equal(focusAfter({ kind: 'speaking', at: 0, total: 2 }, 'pause'), null);
    assert.equal(focusAfter({ kind: 'paused', at: 0, total: 2 }, 'stop'), null);
    assert.equal(focusAfter({ kind: 'speaking', at: 0, total: 2 }, null), null);
  });

  test('a reading that ends takes focus back to the button that started it, but only from inside the bar', () => {
    for (const control of ['pause', 'resume', 'stop'] as const) assert.equal(focusAfter({ kind: 'idle' }, control), 'start');
    assert.equal(focusAfter({ kind: 'idle' }, null), null);
  });

  test('loading and failed show one button, so focus lands on it', () => {
    assert.equal(focusAfter({ kind: 'loading' }, 'pause'), 'stop');
    assert.equal(focusAfter({ kind: 'failed', message: 'x' }, 'resume'), 'stop');
    assert.equal(focusAfter({ kind: 'failed', message: 'x' }, 'stop'), null);
  });
});
