// The frame feed (issue #54): a blob document first; one that does not start is fed again as srcdoc, with a new nonce and
// channel, the blob URL revoked on every path, and the page remembers it. Run with a fake frame and a fake window.

import assert from 'node:assert/strict';
import { beforeEach, test, type TestContext } from 'node:test';

import { ARTBOARD_SANDBOX, SRCDOC_BASE, applyFrameDocument, createFrameDocument } from '../../src/guest/frame-doc.ts';
import { FEED_AFTER_LOAD_MS, FEED_NO_LOAD_MS, STALE_LOAD_MS, createLoadFilter, preferredFeed, resetFeedMemory, startFrameFeed, type FeedAttempt } from '../../src/guest/frame-feed.ts';
import { createFrameTracer, feedLine, frameReportText } from '../../src/guest/frame-trace.ts';
import { BRIDGE_PROTOCOL_VERSION, type FrameToPageMessage } from '../../src/shared/bridge-protocol.ts';

const BRIDGE = '/*bridge*/';
const HTML = '<!doctype html><html><head><title>t</title></head><body><a href="#x">x</a><img src="rel.png"></body></html>';
const INIT = { artboardId: 'home@phone', file: 'screens/home.html', mode: 'edit' } as const;

type Listener = (event: MessageEvent) => void;

const world = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const created: string[] = [];
  const revoked: string[] = [];
  const realCreate = URL.createObjectURL.bind(URL);
  const realRevoke = URL.revokeObjectURL.bind(URL);
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    const url = realCreate(blob);
    created.push(url);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', (url: string) => {
    revoked.push(url);
    realRevoke(url);
  });
  const listeners = new Set<Listener>();
  const win = {
    addEventListener: (_type: 'message', listener: Listener) => void listeners.add(listener),
    removeEventListener: (_type: 'message', listener: Listener) => void listeners.delete(listener),
  };
  const posted: Record<string, unknown>[] = [];
  const touched: string[] = [];
  const attrs = new Map<string, string>();
  const contentWindow = { postMessage: (message: unknown) => void posted.push(message as Record<string, unknown>) };
  const frame = {
    contentWindow,
    get src() {
      return attrs.get('src') ?? '';
    },
    set src(value: string) {
      touched.push('src');
      attrs.set('src', value);
    },
    get srcdoc() {
      return attrs.get('srcdoc') ?? '';
    },
    set srcdoc(value: string) {
      touched.push('srcdoc');
      attrs.set('srcdoc', value);
    },
    removeAttribute: (name: string) => {
      touched.push(`-${name}`);
      attrs.delete(name);
    },
  };
  const messages: FrameToPageMessage[] = [];
  const attempts: FeedAttempt[] = [];
  const start = () =>
    startFrameFeed({ frame, html: HTML, init: () => INIT, bridge: BRIDGE, window: win, onMessage: (message) => void messages.push(message), onAttempt: (attempt) => void attempts.push(attempt) });
  /** The bridge of the document with `nonce` says `ready` from `source` (the frame's own window unless told otherwise). */
  const ready = (nonce: string, source: unknown = contentWindow, artboardId: string = INIT.artboardId) => {
    const data = { dc: BRIDGE_PROTOCOL_VERSION, type: 'ready', artboardId, nonce, docWidth: 390, docHeight: 844, title: 't' };
    for (const listener of [...listeners]) listener({ data, source } as unknown as MessageEvent);
  };
  return { created, revoked, listeners, posted, touched, attrs, frame, messages, attempts, start, ready, tick: (ms: number) => t.mock.timers.tick(ms) };
};

beforeEach(() => resetFeedMemory());

test('a blob document that answers stays: no srcdoc, nothing remembered, its URL revoked once at stop', (t) => {
  const w = world(t);
  const feed = w.start();
  assert.deepEqual(w.attempts, [{ feed: 'blob', fallback: false }]);
  assert.equal(w.created.length, 1);
  assert.equal(w.frame.src, w.created[0]);
  assert.equal(w.attrs.has('srcdoc'), false);
  feed.loaded();
  w.tick(FEED_AFTER_LOAD_MS - 1);
  w.ready(feed.identity.nonce);
  w.tick(FEED_NO_LOAD_MS * 2);
  assert.equal(w.attempts.length, 1, 'an answer in time ends both waits');
  assert.equal(w.messages.filter((m) => m.type === 'ready').length, 1);
  assert.equal(w.posted.filter((m) => m.type === 'init-ack').length, 1, 'the bridge got its init-ack');
  assert.equal(preferredFeed(), 'blob');
  assert.deepEqual(w.revoked, [], 'the document in the frame keeps its URL');
  feed.stop();
  feed.stop();
  assert.deepEqual(w.revoked, w.created);
  assert.equal(w.listeners.size, 0);
});

test('a blob document that loads and never answers is fed again as srcdoc, and the design starts', (t) => {
  const w = world(t);
  const feed = w.start();
  const blobNonce = feed.identity.nonce;
  feed.loaded();
  feed.loaded(); // a second load event does not start a second wait
  w.tick(FEED_AFTER_LOAD_MS - 1);
  assert.equal(w.attempts.length, 1, 'not before the wait is over');
  w.tick(1);
  assert.deepEqual(w.attempts, [
    { feed: 'blob', fallback: false },
    { feed: 'srcdoc', fallback: true },
  ]);
  assert.deepEqual(feed.attempt(), { feed: 'srcdoc', fallback: true });
  assert.deepEqual(w.revoked, w.created, 'the blob URL is revoked at the fallback');
  assert.equal(w.attrs.has('src'), false, 'src is gone, so nothing points at the revoked URL');
  const srcdoc = w.frame.srcdoc;
  assert.ok(srcdoc.includes(`<head>${SRCDOC_BASE}<script data-dc-bridge>`), 'the base is the first thing in head, before the bridge');
  const srcdocNonce = feed.identity.nonce;
  assert.notEqual(srcdocNonce, blobNonce, 'a new document, a new nonce');
  assert.ok(srcdoc.includes(`"nonce":"${srcdocNonce}"`) && !srcdoc.includes(blobNonce));
  assert.equal(w.listeners.size, 1, 'the blob document’s channel is gone');
  assert.equal(preferredFeed(), 'blob', 'nothing is remembered until srcdoc has answered');

  // The blob document answers late (or a design replays its nonce): not taken for the new document's.
  w.ready(blobNonce);
  assert.equal(w.messages.length, 0);
  assert.equal(w.posted.length, 0, 'and it gets no init-ack');
  // Another window with the right nonce, and the right window with another artboard: both ignored.
  w.ready(srcdocNonce, {});
  w.ready(srcdocNonce, undefined, 'other@phone');
  assert.equal(w.messages.length, 0);

  w.ready(srcdocNonce);
  assert.equal(w.messages.filter((m) => m.type === 'ready').length, 1, 'the design starts');
  assert.equal(w.posted.filter((m) => m.type === 'init-ack' && m.nonce === srcdocNonce).length, 1);
  assert.equal(preferredFeed(), 'srcdoc', 'the page remembers');
  feed.loaded();
  w.tick(FEED_NO_LOAD_MS * 2);
  assert.equal(w.attempts.length, 2, 'no third document');
  feed.stop();
  assert.deepEqual(w.revoked, w.created, 'one URL made, one revoked, no second revoke');
  assert.equal(w.listeners.size, 0);
});

test('Try again after a fallback starts as srcdoc at once: no blob URL, no wait', (t) => {
  const w = world(t);
  const first = w.start();
  first.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  w.ready(first.identity.nonce);
  first.stop();
  const made = w.created.length;

  const again = w.start();
  assert.deepEqual(again.attempt(), { feed: 'srcdoc', fallback: false });
  assert.equal(w.created.length, made, 'no object URL for a srcdoc document');
  assert.ok(w.frame.srcdoc.includes(SRCDOC_BASE));
  assert.equal(w.attrs.has('src'), false);
  again.loaded();
  w.tick(FEED_NO_LOAD_MS * 2);
  assert.deepEqual(again.attempt(), { feed: 'srcdoc', fallback: false }, 'a srcdoc document is never fed again');
  w.ready(again.identity.nonce);
  assert.equal(w.messages.filter((m) => m.type === 'ready').length, 2, 'one ready per document');
  again.stop();
  assert.deepEqual(w.revoked, w.created);
});

test('a blob document that never even loads is fed again after the long wait', (t) => {
  const w = world(t);
  const feed = w.start();
  w.tick(FEED_NO_LOAD_MS - 1);
  assert.equal(w.attempts.length, 1);
  w.tick(1);
  assert.deepEqual(feed.attempt(), { feed: 'srcdoc', fallback: true });
  assert.deepEqual(w.revoked, w.created);
  feed.stop();
});

test('when srcdoc does not answer either, nothing is remembered and the next load tries blob again', (t) => {
  const w = world(t);
  const feed = w.start();
  feed.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  feed.loaded();
  w.tick(FEED_NO_LOAD_MS * 3);
  assert.equal(w.attempts.length, 2, 'one fallback, never a loop');
  feed.stop();
  assert.equal(preferredFeed(), 'blob');
  assert.equal(w.listeners.size, 0);
  const next = w.start();
  assert.deepEqual(next.attempt(), { feed: 'blob', fallback: false });
  next.stop();
  assert.deepEqual(w.revoked, w.created, 'every URL made is revoked');
});

test('a feed stopped while it waits never falls back, and a late answer reaches nothing', (t) => {
  const w = world(t);
  const feed = w.start();
  const nonce = feed.identity.nonce;
  feed.loaded();
  feed.stop();
  w.tick(FEED_NO_LOAD_MS * 2);
  feed.loaded();
  w.tick(FEED_NO_LOAD_MS * 2);
  assert.equal(w.attempts.length, 1);
  assert.equal(w.attrs.has('srcdoc'), false);
  assert.deepEqual(w.revoked, w.created);
  w.ready(nonce);
  assert.equal(w.messages.length, 0);
  feed.send({ type: 'init-ack' });
  assert.equal(w.posted.length, 0, 'nothing is posted after stop');
});

test('the feed never touches the sandbox: the frame stays allow-scripts only', (t) => {
  const w = world(t);
  const feed = w.start();
  feed.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  w.ready(feed.identity.nonce);
  feed.stop();
  assert.equal(ARTBOARD_SANDBOX, 'allow-scripts');
  assert.deepEqual(w.touched, ['-srcdoc', 'src', '-src', 'srcdoc'], 'only src and srcdoc are ever set or removed');
  assert.ok(!w.frame.srcdoc.includes('allow-same-origin'));
});

test('a srcdoc document: the base before the bridge and before any design URL, revoke does nothing, and it is applied without src', (t) => {
  const w = world(t);
  for (const source of [HTML, '<html><body><img src="a.png"></body></html>', '<p>loose <a href="#x">x</a></p>', '<!doctype html>\n<base href="https://example.invalid/"><p>x</p>']) {
    const doc = createFrameDocument(source, INIT, BRIDGE, 'srcdoc');
    assert.equal(doc.feed, 'srcdoc');
    if (doc.feed !== 'srcdoc') return;
    const at = doc.html.indexOf(SRCDOC_BASE);
    assert.ok(at !== -1 && doc.html.indexOf('<base') === at, 'no base ahead of ours in these documents');
    assert.ok(doc.html.startsWith(`${SRCDOC_BASE}<script data-dc-bridge>`, at));
    for (const url of ['src="', 'href="#']) assert.ok(doc.html.indexOf(url) === -1 || doc.html.indexOf(url) > at, 'no design URL before the base');
    doc.revoke();
    w.frame.src = 'blob:old';
    applyFrameDocument(w.frame, doc);
    assert.equal(w.attrs.has('src'), false);
    assert.equal(w.frame.srcdoc, doc.html);
  }
  assert.equal(w.created.length, 0);
  assert.equal(w.revoked.length, 0);
  const blob = createFrameDocument(HTML, INIT, BRIDGE);
  assert.equal(blob.feed, 'blob');
  w.frame.srcdoc = 'old';
  applyFrameDocument(w.frame, blob);
  assert.equal(w.attrs.has('srcdoc'), false, 'a leftover srcdoc would win over src');
  blob.revoke();
});

test('the report says how the frame was fed', () => {
  let now = 0;
  const tracer = createFrameTracer(() => now);
  assert.equal(feedLine(tracer.get().feed), 'Feed: none yet');
  tracer.feed('blob', false);
  assert.equal(feedLine(tracer.get().feed), 'Feed: blob');
  now = 760;
  tracer.feed('srcdoc', true);
  assert.equal(feedLine(tracer.get().feed), 'Feed: srcdoc (fallback at 760 ms, the blob frame did not answer)');
  const text = frameReportText({
    trace: tracer.get(),
    waitedMs: 12000,
    environment: { extensionVersion: '0.10.1', surface: 'page', formFactor: 'phone', userAgent: 'UA', secureContext: true, panelDocument: 'srcdoc' },
    probe: null,
  });
  assert.ok(text.split('\n').includes('Feed: srcdoc (fallback at 760 ms, the blob frame did not answer)'));
  const later = createFrameTracer(() => now);
  later.feed('srcdoc', false);
  assert.equal(feedLine(later.get().feed), 'Feed: srcdoc (a blob frame did not answer earlier)');
});

test('once blob has answered on this page, a frame that has not loaded after the long wait is a slow design and is left alone', (t) => {
  const w = world(t);
  const first = w.start();
  w.ready(first.identity.nonce);
  first.stop();

  const slow = w.start();
  const nonce = slow.identity.nonce;
  w.tick(FEED_NO_LOAD_MS * 3);
  assert.deepEqual(slow.attempt(), { feed: 'blob', fallback: false }, 'no fallback without a load');
  assert.equal(w.attrs.has('srcdoc'), false);
  w.ready(nonce);
  assert.equal(w.messages.filter((m) => m.type === 'ready').length, 2, 'the slow design starts in its blob document');
  assert.equal(preferredFeed(), 'blob');
  slow.stop();

  // A frame that loads and does not answer is still fed again: that wait does not depend on what answered before.
  const silent = w.start();
  silent.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  assert.deepEqual(silent.attempt(), { feed: 'srcdoc', fallback: true });
  silent.stop();
  assert.deepEqual(w.revoked, w.created);
});

test('the second document is built from what the page holds then: init is read again at the fallback', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const attrs = new Map<string, string>();
  const frame = {
    contentWindow: { postMessage: () => undefined },
    get src() {
      return attrs.get('src') ?? '';
    },
    set src(value: string) {
      attrs.set('src', value);
    },
    get srcdoc() {
      return attrs.get('srcdoc') ?? '';
    },
    set srcdoc(value: string) {
      attrs.set('srcdoc', value);
    },
    removeAttribute: (name: string) => void attrs.delete(name),
  };
  const win = { addEventListener: () => undefined, removeEventListener: () => undefined };
  let note = 'before';
  let reads = 0;
  const feed = startFrameFeed({
    frame,
    html: HTML,
    bridge: BRIDGE,
    window: win,
    onMessage: () => undefined,
    init: () => {
      reads += 1;
      return { ...INIT, storage: { persist: true, items: [['note', note]] }, tokens: [{ name: '--accent-h', value: note === 'before' ? '10' : '200' }] };
    },
  });
  assert.equal(reads, 1);
  note = 'after';
  feed.loaded();
  t.mock.timers.tick(FEED_AFTER_LOAD_MS);
  assert.equal(reads, 2, 'read again for the srcdoc document');
  assert.ok(frame.srcdoc.includes('["note","after"]') && frame.srcdoc.includes('"value":"200"'), 'the page data and preview of now');
  assert.ok(!frame.srcdoc.includes('["note","before"]'));
  feed.stop();
});

test('the load of an emptied frame is dropped, the fed document’s counts', () => {
  let now = 1000;
  const filter = createLoadFilter(() => now);
  assert.equal(filter.counts(true), true, 'a first document’s load counts');
  assert.equal(filter.counts(false), false, 'a load of a frame with no document never counts');

  // Emptied and fed again in the same task: the blank page's load comes a few ms later, when the frame has a document again.
  filter.emptied();
  now += 4;
  assert.equal(filter.counts(true), false, 'the stale load');
  now += 30;
  assert.equal(filter.counts(true), true, 'only one is dropped: the next is the document’s');

  // Emptied, the blank page's load comes while it is empty, then a document is fed at once and loads fast.
  filter.emptied();
  now += 4;
  assert.equal(filter.counts(false), false);
  now += 10;
  assert.equal(filter.counts(true), true, 'the emptying was already paid for');

  // Emptied long ago, no blank load seen: a later document's load is its own.
  filter.emptied();
  now += STALE_LOAD_MS;
  assert.equal(filter.counts(true), true);
  assert.ok(STALE_LOAD_MS < FEED_AFTER_LOAD_MS);
});
