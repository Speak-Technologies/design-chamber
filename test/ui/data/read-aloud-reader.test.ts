// The reader behind Read aloud (WP-D6, AD-D15) with a voice the test drives: nothing speaks until Start, one piece at a
// time in order, the part being said is reported, a story carries on to its next step, Pause and Resume hold the place,
// Stop always works (and a late answer after it is ignored), and a failing voice or fetch says so.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createReader, type Reading, type SpeechEnv, type UtteranceLike } from '../../../src/ui/model/read-aloud-reader.ts';
import { READ_ALOUD_EMPTY, READ_ALOUD_FAILED, READ_ALOUD_VOICE_FAILED, type ReaderState, type ScriptItem } from '../../../src/ui/model/read-aloud-model.ts';

type FakeUtterance = UtteranceLike & { text: string };

/** A voice: it records what it was asked to say, and says nothing until the test ends an utterance. */
const voice = () => {
  const spoken: FakeUtterance[] = [];
  const calls: string[] = [];
  let throwOnSpeak = false;
  const env: SpeechEnv = {
    synth: {
      speak: (u) => {
        if (throwOnSpeak) throw new Error('no voice');
        spoken.push(u as FakeUtterance);
        calls.push('speak');
      },
      cancel: () => void calls.push('cancel'),
      pause: () => void calls.push('pause'),
      resume: () => void calls.push('resume'),
    },
    utterance: (text) => ({ text, onend: null, onerror: null }),
  };
  return {
    env,
    spoken,
    calls,
    failSpeak: () => {
      throwOnSpeak = true;
    },
    /** The utterance on now ends by itself. */
    end: () => spoken.at(-1)?.onend?.(),
    error: (error: string) => spoken.at(-1)?.onerror?.({ error }),
  };
};

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const harness = (script: ScriptItem[] | (() => Promise<ScriptItem[]>), next?: () => Promise<ScriptItem[] | null>) => {
  const v = voice();
  const states: ReaderState[] = [];
  const readings: (Reading | null)[] = [];
  const reader = createReader({
    env: v.env,
    load: typeof script === 'function' ? script : () => Promise.resolve(script),
    ...(next ? { next } : {}),
    onState: (s) => states.push(s),
    onReading: (r) => readings.push(r),
  });
  return { v, reader, states, readings };
};

const PAGE: ScriptItem[] = [
  { part: null, text: 'A short story.' },
  { part: 'revenue', text: 'Revenue: 1,284,312.' },
  { part: 'orders', text: 'Orders: 50,000.' },
];

describe('Start', () => {
  test('nothing speaks until Start is pressed, and loading the script says nothing either', async () => {
    const { v, reader } = harness(PAGE);
    await tick();
    assert.equal(v.spoken.length, 0);
    assert.equal(reader.state().kind, 'idle');
    reader.start();
    assert.equal(reader.state().kind, 'loading');
    assert.equal(v.spoken.length, 0, 'still nothing said while the script loads');
    await tick();
    assert.equal(reader.state().kind, 'speaking');
    assert.equal(v.spoken.length, 1);
  });

  test('says the script in order, one piece at a time, and reports the part being said', async () => {
    const { v, reader, readings } = harness(PAGE);
    reader.start();
    await tick();
    assert.equal(v.spoken[0]?.text, 'A short story.');
    v.end();
    assert.equal(v.spoken[1]?.text, 'Revenue: 1,284,312.');
    v.end();
    assert.equal(v.spoken[2]?.text, 'Orders: 50,000.');
    assert.deepEqual(readings.filter((r) => r !== null).map((r) => r?.part), [null, 'revenue', 'orders']);
    v.end();
    assert.equal(reader.state().kind, 'idle', 'the last piece ends the reading');
    assert.equal(readings.at(-1), null, 'nothing is lit when it ends');
  });

  test('a second Start while reading starts nothing (one voice at a time)', async () => {
    const { v, reader } = harness(PAGE);
    reader.start();
    await tick();
    reader.start();
    reader.start();
    await tick();
    assert.equal(v.spoken.length, 1);
  });
});

describe('Pause, Resume and Stop', () => {
  test('Pause holds the place and Resume carries on', async () => {
    const { v, reader } = harness(PAGE);
    reader.start();
    await tick();
    reader.pause();
    assert.equal(reader.state().kind, 'paused');
    assert.ok(v.calls.includes('pause'));
    reader.resume();
    assert.equal(reader.state().kind, 'speaking');
    assert.ok(v.calls.includes('resume'));
    v.end();
    assert.equal(v.spoken[1]?.text, 'Revenue: 1,284,312.');
  });

  test('Pause with nothing speaking, and Resume with nothing paused, do nothing', async () => {
    const { v, reader } = harness(PAGE);
    reader.pause();
    reader.resume();
    assert.deepEqual(v.calls, []);
    assert.equal(reader.state().kind, 'idle');
  });

  test('Stop works from every state: it cancels the voice, lights nothing, and ends idle', async () => {
    const { v, reader, readings } = harness(PAGE);
    reader.stop();
    assert.equal(reader.state().kind, 'idle');
    reader.start();
    reader.stop();
    assert.equal(reader.state().kind, 'idle', 'while loading');
    await tick();
    assert.equal(v.spoken.length, 0, 'the script that arrives after Stop is not said');
    reader.start();
    await tick();
    reader.stop();
    assert.equal(reader.state().kind, 'idle', 'while speaking');
    assert.ok(v.calls.includes('cancel'));
    assert.equal(readings.at(-1), null);
    reader.start();
    await tick();
    reader.pause();
    reader.stop();
    assert.equal(reader.state().kind, 'idle', 'while paused');
  });

  test('a piece that ends after Stop does not carry on to the next', async () => {
    const { v, reader } = harness(PAGE);
    reader.start();
    await tick();
    const first = v.spoken[0];
    reader.stop();
    first?.onend?.();
    assert.equal(v.spoken.length, 1);
    assert.equal(reader.state().kind, 'idle');
  });

  test('Start, Stop, Start: the first script arriving late says nothing', async () => {
    const release: ((script: ScriptItem[]) => void)[] = [];
    const { v, reader } = harness(() => new Promise((resolve) => release.push(resolve)));
    reader.start();
    reader.stop();
    reader.start();
    release[0]?.([{ part: null, text: 'Old words.' }]);
    await tick();
    assert.equal(v.spoken.length, 0);
    assert.equal(reader.state().kind, 'loading');
    release[1]?.([{ part: null, text: 'New words.' }]);
    await tick();
    assert.deepEqual(v.spoken.map((u) => u.text), ['New words.']);
  });

  test('a reading started after a Stop is a new one: the old one’s late end is ignored', async () => {
    const { v, reader } = harness(PAGE);
    reader.start();
    await tick();
    const old = v.spoken[0];
    reader.stop();
    reader.start();
    await tick();
    assert.equal(v.spoken.length, 2);
    old?.onend?.();
    assert.equal(v.spoken.length, 2, 'the old end moved nothing');
  });
});

describe('a story', () => {
  test('carries on to the next step’s script and ends when there is none', async () => {
    const steps: (ScriptItem[] | null)[] = [[{ part: null, text: 'Step two.' }, { part: 'chart', text: 'The chart.' }], null];
    let n = 0;
    const { v, reader, states } = harness([{ part: null, text: 'Step one.' }], () => Promise.resolve(steps[n++] ?? null));
    reader.start();
    await tick();
    v.end();
    await tick();
    assert.equal(v.spoken[1]?.text, 'Step two.');
    assert.deepEqual(reader.state(), { kind: 'speaking', at: 0, total: 2 });
    v.end();
    assert.equal(v.spoken[2]?.text, 'The chart.');
    v.end();
    await tick();
    assert.equal(reader.state().kind, 'idle');
    assert.equal(n, 2);
    assert.ok(states.length > 3);
  });

  test('a step with nothing to say is passed over', async () => {
    const steps: (ScriptItem[] | null)[] = [[{ part: null, text: '   ' }], [{ part: null, text: 'Step three.' }], null];
    let n = 0;
    const { v, reader } = harness([{ part: null, text: 'Step one.' }], () => Promise.resolve(steps[n++] ?? null));
    reader.start();
    await tick();
    v.end();
    await tick();
    await tick();
    assert.equal(v.spoken[1]?.text, 'Step three.');
  });

  test('Stop while the next step is being fetched ends the reading and the fetched step is not said', async () => {
    let release: (value: ScriptItem[] | null) => void = () => undefined;
    const { v, reader } = harness([{ part: null, text: 'Step one.' }], () => new Promise((resolve) => (release = resolve)));
    reader.start();
    await tick();
    v.end();
    reader.stop();
    release([{ part: null, text: 'Step two.' }]);
    await tick();
    assert.equal(v.spoken.length, 1);
    assert.equal(reader.state().kind, 'idle');
  });

  test('Pause while the next step is fetched keeps it paused when it arrives', async () => {
    let release: (value: ScriptItem[] | null) => void = () => undefined;
    const { v, reader } = harness([{ part: null, text: 'Step one.' }], () => new Promise((resolve) => (release = resolve)));
    reader.start();
    await tick();
    v.end();
    reader.pause();
    release([{ part: null, text: 'Step two.' }]);
    await tick();
    assert.equal(reader.state().kind, 'paused');
    assert.equal(v.calls.at(-1), 'pause', 'the new piece waits, as the page asked');
  });

  test('a failed fetch of the next step says so and stops', async () => {
    const { v, reader } = harness([{ part: null, text: 'Step one.' }], () => Promise.reject(new Error('down')));
    reader.start();
    await tick();
    v.end();
    await tick();
    assert.deepEqual(reader.state(), { kind: 'failed', message: READ_ALOUD_FAILED });
  });
});

describe('when it goes wrong', () => {
  test('a script that holds nothing fails with its sentence, and nothing is said', async () => {
    const { v, reader } = harness([{ part: null, text: '  ' }]);
    reader.start();
    await tick();
    assert.deepEqual(reader.state(), { kind: 'failed', message: READ_ALOUD_EMPTY });
    assert.equal(v.spoken.length, 0);
  });

  test('a script that can’t be fetched fails with its sentence and can be started again', async () => {
    let fail = true;
    const { v, reader } = harness(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve(PAGE)));
    reader.start();
    await tick();
    assert.deepEqual(reader.state(), { kind: 'failed', message: READ_ALOUD_FAILED });
    fail = false;
    reader.start();
    await tick();
    assert.equal(reader.state().kind, 'speaking');
    assert.equal(v.spoken.length, 1);
  });

  test('a voice that errors stops the reading and says so; a cancel or an interruption is not an error', async () => {
    const { v, reader } = harness(PAGE);
    reader.start();
    await tick();
    v.error('interrupted');
    v.error('canceled');
    assert.equal(reader.state().kind, 'speaking');
    v.error('synthesis-failed');
    assert.deepEqual(reader.state(), { kind: 'failed', message: READ_ALOUD_VOICE_FAILED });
    v.end();
    assert.equal(v.spoken.length, 1, 'nothing carries on after the failure');
  });

  test('a voice that throws when asked to speak stops the reading and says so', async () => {
    const { v, reader } = harness(PAGE);
    v.failSpeak();
    reader.start();
    await tick();
    assert.deepEqual(reader.state(), { kind: 'failed', message: READ_ALOUD_VOICE_FAILED });
  });

  test('dispose stops a reading like Stop does', async () => {
    const { v, reader } = harness(PAGE);
    reader.start();
    await tick();
    reader.dispose();
    assert.equal(reader.state().kind, 'idle');
    assert.ok(v.calls.includes('cancel'));
  });
});
