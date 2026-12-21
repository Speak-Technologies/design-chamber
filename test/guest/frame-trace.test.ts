// Issue #54: a design frame that never starts on a phone says the step it stopped at, and "Copy details" gives a report
// that names the step, the device and the self-test, and nothing private.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createFrameTracer,
  frameReportText,
  lastStep,
  panelDocumentOf,
  probeAnswerOf,
  probeDocument,
  stalledStep,
  stallSentence,
  versionWithin,
  type FrameReport,
  type FrameTrace,
} from '../../src/guest/frame-trace.ts';

const clock = (...times: number[]) => {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)] ?? 0;
};

test('a tracer marks each step once, in ms after the request, and counts every load event', () => {
  const tracer = createFrameTracer(clock(1000, 1140, 1150, 1420, 1500, 1600));
  tracer.mark('read');
  tracer.mark('created');
  tracer.load();
  tracer.load();
  tracer.mark('read');
  const trace = tracer.get();
  assert.deepEqual(trace.at, { asked: 0, read: 140, created: 150, loaded: 420 });
  assert.equal(trace.loads, 2);
});

test('a load event before the frame got its document (the previous page finishing) is not counted', () => {
  const tracer = createFrameTracer(clock(0, 140, 150, 300));
  tracer.load();
  tracer.mark('read');
  tracer.mark('created');
  tracer.load();
  assert.deepEqual(tracer.get(), { at: { asked: 0, read: 140, created: 150, loaded: 300 }, loads: 1 });
});

test('the last step counts only the steps in order: a later one without the one before it does not count', () => {
  assert.equal(lastStep({ at: { asked: 0 }, loads: 0 }), 'asked');
  assert.equal(lastStep({ at: { asked: 0, read: 5, created: 6, loaded: 9 }, loads: 1 }), 'loaded');
  assert.equal(lastStep({ at: { asked: 0, read: 5, loaded: 9 }, loads: 1 }), 'read', 'an early load (the old page) without created');
  assert.equal(stalledStep({ at: { asked: 0, read: 5, created: 6, loaded: 9 }, loads: 1 }), 'answered');
  assert.equal(stalledStep({ at: { asked: 0, read: 1, created: 2, loaded: 3, answered: 4, sized: 5 }, loads: 1 }), null);
});

test('the stall sentence names the step a screen stopped at, each one different, in plain words', () => {
  const traces: FrameTrace[] = [
    { at: { asked: 0 }, loads: 0 },
    { at: { asked: 0, read: 1 }, loads: 0 },
    { at: { asked: 0, read: 1, created: 2 }, loads: 0 },
    { at: { asked: 0, read: 1, created: 2, loaded: 3 }, loads: 1 },
  ];
  const sentences = traces.map(stallSentence);
  assert.equal(new Set(sentences).size, sentences.length);
  assert.match(sentences[0] ?? '', /has not come back from the service/);
  assert.match(sentences[2] ?? '', /created but has not loaded/);
  assert.match(sentences[3] ?? '', /loaded but has not answered/);
  for (const sentence of sentences) assert.ok(!sentence.includes('—'), 'no em dash');
});

test('the panel document is told by its scheme only: the served URL carries a grant and never leaves', () => {
  assert.equal(panelDocumentOf('about:srcdoc'), 'srcdoc');
  assert.equal(panelDocumentOf('https://host.example/api/guest-files/SECRET-GRANT/panel/index.html'), 'served');
  assert.equal(panelDocumentOf('blob:null/1234'), 'other');
});

test('the report names the stopped step, the device and the self-test, and holds no URL', () => {
  const report: FrameReport = {
    trace: { at: { asked: 0, read: 140, created: 150, loaded: 420 }, loads: 1 },
    waitedMs: 12000,
    environment: { extensionVersion: '0.10.2', surface: 'panel', formFactor: 'phone', userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile', secureContext: true, panelDocument: 'srcdoc' },
    probe: { blob: null, srcdoc: 31, data: 40 },
  };
  const text = frameReportText(report);
  assert.match(text, /Stopped at: before frame answered ready/);
  assert.match(text, /frame loaded: 420 ms/);
  assert.match(text, /frame answered ready: never/);
  assert.match(text, /Self-test \(tiny frames made the same way\): blob never, srcdoc 31 ms, data 40 ms/);
  assert.match(text, /Panel document: srcdoc/);
  assert.match(text, /Extension: 0\.10\.2/);
  assert.ok(!/https?:\/\//.test(text), 'no address');
  assert.ok(!text.includes('—'), 'no em dash');
  assert.match(frameReportText({ ...report, probe: null }), /Self-test: not run/);
});

test('a probe answer is taken only with its own nonce and a known kind', () => {
  assert.equal(probeAnswerOf({ dcFrameProbe: 'abc', kind: 'blob' }, 'abc'), 'blob');
  assert.equal(probeAnswerOf({ dcFrameProbe: 'abc', kind: 'blob' }, 'xyz'), null);
  assert.equal(probeAnswerOf({ dcFrameProbe: 'abc', kind: 'script' }, 'abc'), null);
  assert.equal(probeAnswerOf('abc', 'abc'), null);
  assert.equal(probeAnswerOf(null, 'abc'), null);
});

test('the probe document is ours: one script that answers with the kind and the nonce', () => {
  const html = probeDocument('srcdoc', 'n0nce');
  assert.match(html, /parent\.postMessage\(\{dcFrameProbe:"n0nce",kind:"srcdoc"\},"\*"\)/);
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
});

test('the service version comes back within the wait, or is null when the service fails or never answers', async () => {
  assert.equal(await versionWithin(() => Promise.resolve({ version: '0.10.2' }), 50), '0.10.2');
  assert.equal(await versionWithin(() => Promise.reject(new Error('down')), 50), null);
  const started = Date.now();
  assert.equal(await versionWithin(() => new Promise(() => undefined), 40), null, 'a host that holds the request');
  assert.ok(Date.now() - started < 1000, 'it did not wait for the host');
});
