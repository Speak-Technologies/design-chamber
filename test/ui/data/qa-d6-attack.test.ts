// QA attacks on WP-D6 (Story, Present, Read aloud, palette): hostile story shapes and sizes, hostile read-aloud text,
// voices that misbehave, and system token text the agent wrote. Each test names the rule it pins.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DATA_STORY_STEPS_MAX } from '../../../src/shared/limits.ts';
import { chartPalette, systemTokensOfCss } from '../../../src/shared/data/scene/palette.ts';
import { contrastRatio, parseCssColor } from '../../../src/shared/color.ts';
import { presentSlidesOf, startSlide, reconcileSlide } from '../../../src/ui/model/data-present-model.ts';
import { clampStep, stepAfter, stepCounter, stepWithoutValues, storyStepsOf } from '../../../src/ui/model/data-story-model.ts';
import { detectSpeech, speechChunksOf, SPEECH_CHUNK_MAX, SPEECH_CHUNKS_MAX, type VoiceSource } from '../../../src/ui/model/read-aloud-model.ts';
import { createReader, type SpeechEnv, type UtteranceLike } from '../../../src/ui/model/read-aloud-reader.ts';
import { HOST_THEMES } from '../../shared/data/scene/fixtures.ts';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('QA: story shapes', () => {
  test('0, 1 and 200 steps: the story holds 0, 1 and the cap', () => {
    const step = (i: number) => ({ id: `s${i}`, title: `Step ${i}`, text: 'x', parts: [] });
    assert.equal(storyStepsOf({ story: [] }).length, 0);
    assert.equal(storyStepsOf({ story: [step(1)] }).length, 1);
    assert.equal(storyStepsOf({ story: Array.from({ length: 200 }, (_, i) => step(i)) }).length, DATA_STORY_STEPS_MAX);
    assert.equal(presentSlidesOf({ story: Array.from({ length: 200 }, (_, i) => step(i)), parts: [], layout: { rows: [] } }).length, DATA_STORY_STEPS_MAX);
  });

  test('a story of junk shapes never throws and counts only objects', () => {
    for (const story of [null, 'story', 42, {}, [null, 1, 'a', [], { id: 'ok' }]]) {
      assert.doesNotThrow(() => storyStepsOf({ story }));
    }
    assert.equal(storyStepsOf({ story: [null, 1, 'a', [], { id: 'ok' }] }).length, 1);
    assert.equal(storyStepsOf(null).length, 0);
  });

  test('a hostile id is not sent to the service (null), and its {{value}} text reads as failed', () => {
    const [ref] = storyStepsOf({ story: [{ id: '../../x', text: '{{a}}' }] });
    assert.equal(ref?.id, null);
    assert.equal(ref?.hasValues, true);
    assert.equal(stepWithoutValues('Reached {{revenue:money}} on {{</script><b>}} days'), 'Reached n/a on n/a days');
  });

  test('step bounds hold at the ends and with junk numbers', () => {
    assert.equal(clampStep(Number.NaN, 4), 0);
    assert.equal(clampStep(Number.POSITIVE_INFINITY, 4), 0);
    assert.equal(clampStep(-3, 4), 0);
    assert.equal(clampStep(9, 4), 3);
    assert.equal(clampStep(2, 0), 0);
    assert.equal(stepAfter(3, 4, 'next'), 3);
    assert.equal(stepAfter(0, 4, 'previous'), 0);
    assert.equal(stepCounter(7, 4), '4 of 4');
    assert.equal(startSlide(4, 99), 3);
    assert.equal(reconcileSlide(5, 0), null);
  });
});

describe('QA: read-aloud text', () => {
  test('whitespace only gives nothing to say', () => {
    assert.deepEqual(speechChunksOf([{ part: null, text: '   \n\t  ' }, { part: 'a', text: '' }]), []);
  });

  test('100,000 characters with no space: bounded pieces, the cap holds, and it is quick', () => {
    const started = performance.now();
    const chunks = speechChunksOf([{ part: null, text: 'a'.repeat(100_000) }]);
    const took = performance.now() - started;
    assert.ok(chunks.length <= SPEECH_CHUNKS_MAX);
    assert.ok(chunks.every((c) => c.text.length <= SPEECH_CHUNK_MAX));
    assert.ok(took < 500, `took ${took} ms`);
  });

  test('bidi controls, markup and emoji are carried as text, never dropped or altered beyond whitespace', () => {
    const text = '‮gnp.exe <img src=x onerror=alert(1)></script> 📈 \u0000 done.';
    const chunks = speechChunksOf([{ part: 'p', text }]);
    assert.equal(chunks.map((c) => c.text).join(' '), text.replace(/\s+/gu, ' ').trim());
  });
});

describe('QA: voices that misbehave', () => {
  const timers = () => {
    let run: (() => void) | null = null;
    return { timers: { set: (fn: () => void) => ((run = fn), 1), clear: () => (run = null) }, fire: () => run?.() };
  };

  test('voices that arrive only after the wait: off (the spec’s 1 s)', async () => {
    let voices: unknown[] = [];
    let listener: (() => void) | null = null;
    const synth: VoiceSource = { getVoices: () => voices, addEventListener: (_t, l) => (listener = l), removeEventListener: () => (listener = null) };
    const t = timers();
    const found = detectSpeech(synth, t.timers);
    t.fire();
    voices = [{}];
    (listener as (() => void) | null)?.();
    assert.equal(await found, false);
  });

  test('a voice that never ends a piece: Stop still ends the reading, and a later end is ignored', async () => {
    const spoken: (UtteranceLike & { text: string })[] = [];
    const calls: string[] = [];
    const env: SpeechEnv = {
      synth: { speak: (u) => void spoken.push(u as UtteranceLike & { text: string }), cancel: () => void calls.push('cancel'), pause: () => undefined, resume: () => undefined },
      utterance: (text) => ({ text, onend: null, onerror: null }),
    };
    const reader = createReader({ env, load: () => Promise.resolve([{ part: null, text: 'One.' }, { part: 'a', text: 'Two.' }]), onState: () => undefined, onReading: () => undefined });
    reader.start();
    await tick();
    assert.equal(spoken.length, 1);
    reader.stop();
    assert.equal(reader.state().kind, 'idle');
    spoken[0]?.onend?.();
    await tick();
    assert.equal(spoken.length, 1, 'nothing more is said after Stop');
  });

  test('cancel that throws on Start still starts, and a synthesis error fails the reading', async () => {
    const spoken: UtteranceLike[] = [];
    const env: SpeechEnv = {
      synth: { speak: (u) => void spoken.push(u), cancel: () => { throw new Error('x'); }, pause: () => undefined, resume: () => undefined },
      utterance: () => ({ onend: null, onerror: null }),
    };
    const reader = createReader({ env, load: () => Promise.resolve([{ part: null, text: 'One.' }]), onState: () => undefined, onReading: () => undefined });
    reader.start();
    await tick();
    assert.equal(reader.state().kind, 'speaking');
    spoken[0]?.onerror?.({ error: 'synthesis-failed' });
    assert.equal(reader.state().kind, 'failed');
  });
});

describe('QA: system tokens the agent wrote', () => {
  const ratio = (a: string, b: string): number => {
    const fg = parseCssColor(a);
    const bg = parseCssColor(b);
    assert.ok(fg !== null && bg !== null);
    return contrastRatio(fg, [bg]);
  };

  test('each naming the spec lists is read, with 3, 4, 6 and 8 digit hex and rgb()', () => {
    for (const name of ['--chart', '--series', '--data', '--color-chart']) {
      const css = `:root { ${name}-1: #a33; ${name}-2: #3a3f; ${name}-3: #3366aa; ${name}-4: #aa3366ff; ${name}-5: rgb(10 120 90); }`;
      const p = chartPalette({ system: systemTokensOfCss(css), host: HOST_THEMES.light, scheme: 'light' });
      assert.equal(p.source, 'system', name);
    }
  });

  test('var(), color-mix(), oklch() and junk values never throw and fall through to the host', () => {
    const css = ':root { --chart-1: var(--brand); --chart-2: color-mix(in srgb, red, blue); --chart-3: oklch(0.6 0.2 40); --chart-4: }}}; --chart-5: #zzz; }';
    for (const scheme of ['light', 'dark'] as const) {
      const p = chartPalette({ system: systemTokensOfCss(css), host: HOST_THEMES[scheme], scheme });
      assert.notEqual(p.source, 'system');
      for (const c of p.series) assert.ok(ratio(c, p.surface) >= 3, `${scheme} ${c}`);
    }
  });

  test('a 512 KiB file of 20,000 tokens is bounded work', () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => `--chart-${(i % 12) + 1}: #${(i * 2654435761 % 0xffffff).toString(16).padStart(6, '0')};`).join(' ');
    const css = `:root { ${lines} }`.repeat(2);
    const started = performance.now();
    const tokens = systemTokensOfCss(css);
    const p = chartPalette({ system: tokens, host: HOST_THEMES.dark, scheme: 'dark' });
    const took = performance.now() - started;
    assert.equal(p.series.length, 8);
    assert.ok(took < 1_000, `took ${took} ms`);
  });

  test('the host palette in both schemes: 8 series at 3:1 on both grounds, up and down at 4.5:1', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const host = HOST_THEMES[scheme];
      const p = chartPalette({ system: null, host, scheme });
      assert.equal(p.series.length, 8);
      for (const ground of [host.background, p.surface]) {
        for (const c of p.series) assert.ok(ratio(c, ground) >= 3, `${scheme} ${c} on ${ground}`);
        for (const c of [p.up, p.down]) assert.ok(ratio(c, ground) >= 4.5, `${scheme} ${c} on ${ground}`);
      }
    }
  });
});
