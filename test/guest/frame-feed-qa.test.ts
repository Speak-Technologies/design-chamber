// QA regression tests for the frame feed (issue #54): the order of events on a healthy device, no leak over many
// fallbacks, a feed stopped in the middle of one, the waits, the nonce and where the base lands.

import assert from 'node:assert/strict';
import { beforeEach, test, type TestContext } from 'node:test';

import { SRCDOC_BASE, createFrameDocument, newNonce } from '../../src/guest/frame-doc.ts';
import { FEED_AFTER_LOAD_MS, FEED_NO_LOAD_MS, preferredFeed, resetFeedMemory, startFrameFeed, type FeedAttempt } from '../../src/guest/frame-feed.ts';
import { injectBridgePlaceholder } from '../../src/service/bundle.ts';
import { BRIDGE_PROTOCOL_VERSION } from '../../src/shared/bridge-protocol.ts';

const BRIDGE = '/*bridge*/';
const HTML = '<!doctype html><html><head><title>t</title></head><body><p>x</p></body></html>';
const INIT = { artboardId: 'home@phone', file: 'screens/home.html', mode: 'edit', scroll: { x: 3, y: 40 } } as const;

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
  const attrs = new Map<string, string>();
  const contentWindow = { postMessage: (message: unknown) => void posted.push(message as Record<string, unknown>) };
  const frame = {
    contentWindow,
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
  let readies = 0;
  const attempts: FeedAttempt[] = [];
  const start = () =>
    startFrameFeed({ frame, html: HTML, init: () => INIT, bridge: BRIDGE, window: win, onMessage: (message) => void (readies += message.type === 'ready' ? 1 : 0), onAttempt: (attempt) => void attempts.push(attempt) });
  const ready = (nonce: string) => {
    const data = { dc: BRIDGE_PROTOCOL_VERSION, type: 'ready', artboardId: INIT.artboardId, nonce, docWidth: 390, docHeight: 844, title: 't' };
    for (const listener of [...listeners]) listener({ data, source: contentWindow } as unknown as MessageEvent);
  };
  return { created, revoked, listeners, posted, attrs, frame, attempts, start, ready, readies: () => readies, tick: (ms: number) => t.mock.timers.tick(ms) };
};

beforeEach(() => resetFeedMemory());

test('a healthy device: ready comes first, then load; the blob document is never replaced', (t) => {
  const w = world(t);
  const feed = w.start();
  w.ready(feed.identity.nonce); // the bridge answers at DOMContentLoaded
  feed.loaded(); // the frame's load event comes after it
  feed.loaded(); // and again (a late image, a blocked navigation's error page)
  w.tick(FEED_NO_LOAD_MS * 3);
  assert.deepEqual(w.attempts, [{ feed: 'blob', fallback: false }], 'no srcdoc document after an answer');
  assert.equal(w.attrs.has('srcdoc'), false);
  assert.equal(w.frame.src, w.created[0]);
  assert.deepEqual(w.revoked, [], 'the running document keeps its URL');
  assert.equal(preferredFeed(), 'blob');
  assert.equal(w.readies(), 1);
  feed.stop();
});

test('200 frames that each fall back: every object URL revoked exactly once, no listener and no timer left', (t) => {
  const w = world(t);
  for (let n = 0; n < 200; n += 1) {
    const feed = w.start();
    assert.equal(feed.attempt().feed, 'blob', 'srcdoc never answered, so nothing is remembered');
    if (n % 2 === 0) feed.loaded();
    w.tick(n % 2 === 0 ? FEED_AFTER_LOAD_MS : FEED_NO_LOAD_MS);
    assert.deepEqual(feed.attempt(), { feed: 'srcdoc', fallback: true });
    // Closed in the middle: some right after the swap, some a little later.
    if (n % 3 === 0) w.tick(50);
    feed.stop();
    feed.stop();
  }
  assert.equal(w.created.length, 200);
  assert.equal(w.revoked.length, 200, 'never a second revoke');
  assert.equal(new Set(w.revoked).size, 200);
  assert.equal(new Set(w.created).size, 200);
  assert.ok(w.created.every((url) => w.revoked.includes(url)));
  assert.equal(w.listeners.size, 0);
  const made = w.attempts.length;
  w.tick(3_600_000);
  assert.equal(w.attempts.length, made, 'no wait outlives its feed');
});

test('stopped between the fallback and its answer: the late srcdoc answer reaches nothing and nothing is remembered', (t) => {
  const w = world(t);
  const feed = w.start();
  feed.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  const nonce = feed.identity.nonce;
  feed.stop();
  w.ready(nonce);
  assert.equal(w.readies(), 0);
  assert.equal(w.posted.length, 0);
  assert.equal(preferredFeed(), 'blob');
});

test('an answer on the last millisecond keeps the blob document; the same answer one tick late is not taken', (t) => {
  const w = world(t);
  const kept = w.start();
  kept.loaded();
  w.tick(FEED_AFTER_LOAD_MS - 1);
  w.ready(kept.identity.nonce);
  w.tick(1);
  assert.equal(kept.attempt().feed, 'blob');
  kept.stop();

  const late = w.start();
  const blobNonce = late.identity.nonce;
  late.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  w.ready(blobNonce);
  assert.equal(w.readies(), 1, 'only the first frame’s answer counted');
  assert.equal(preferredFeed(), 'blob', 'a late blob answer does not make the page remember srcdoc');
  late.stop();
});

test('the waits: 0.6 s after load, 6 s without one, both well inside the 12 s stall', () => {
  assert.equal(FEED_AFTER_LOAD_MS, 600);
  assert.equal(FEED_NO_LOAD_MS, 6_000);
});

test('the second document is the same design with a new nonce; nonces are 96 random bits and never repeat', (t) => {
  const w = world(t);
  const feed = w.start();
  const first = feed.identity.nonce;
  feed.loaded();
  w.tick(FEED_AFTER_LOAD_MS);
  const srcdoc = w.frame.srcdoc;
  assert.ok(srcdoc.includes('"artboardId":"home@phone"') && srcdoc.includes('"file":"screens/home.html"') && srcdoc.includes('"scroll":{"x":3,"y":40}'));
  assert.ok(!srcdoc.includes(first));
  feed.stop();
  const seen = new Set<string>();
  for (let n = 0; n < 2000; n += 1) seen.add(newNonce());
  assert.equal(seen.size, 2000);
  for (const nonce of seen) assert.match(nonce, /^[0-9a-f]{24}$/);
});

test('the base sits right before the bridge, ahead of every design script, on documents as the service sends them', () => {
  const designs = [
    HTML,
    '<!DOCTYPE HTML><HTML><HEAD><SCRIPT>first()</SCRIPT></HEAD><BODY></BODY></HTML>',
    '<html><body><script>first()</script></body></html>',
    '<script>first()</script><p>loose</p>',
    '<!doctype html><html><head><base href="https://example.invalid/"><script src="a.js"></script></head></html>',
  ];
  for (const design of designs) {
    const doc = createFrameDocument(injectBridgePlaceholder(design), INIT, BRIDGE, 'srcdoc');
    const at = doc.html.indexOf(SRCDOC_BASE);
    assert.ok(at !== -1, design);
    assert.ok(doc.html.startsWith(`${SRCDOC_BASE}<script data-dc-bridge>`, at), design);
    assert.equal(doc.html.indexOf(SRCDOC_BASE, at + 1), -1, 'one base of ours');
    const firstDesignScript = doc.html.search(/<script(?! data-dc-bridge)/i);
    assert.ok(firstDesignScript === -1 || firstDesignScript > at, design);
    const designBase = doc.html.indexOf('<base href="https://');
    assert.ok(designBase === -1 || designBase > at, 'a base inside the design’s head comes after ours');
    assert.ok(!doc.html.includes('<!--dc-bridge-->'));
  }
});

test('a wall opened first: frames fed together, one answers as a blob, the others are slow designs and are left alone at 6 s', (t) => {
  const w = world(t);
  const first = w.start();
  const second = w.start();
  const third = w.start();
  w.tick(1_000);
  w.ready(first.identity.nonce); // blob works on this page
  first.loaded();
  w.tick(FEED_NO_LOAD_MS * 2); // the other two are still queued behind it: no load yet, no answer yet
  assert.deepEqual(second.attempt(), { feed: 'blob', fallback: false }, 'not restarted as srcdoc once a blob frame has answered');
  assert.deepEqual(third.attempt(), { feed: 'blob', fallback: false });
  assert.equal(w.attrs.has('srcdoc'), false);
  w.ready(second.identity.nonce);
  w.ready(third.identity.nonce);
  assert.equal(w.readies(), 3);
  assert.equal(preferredFeed(), 'blob');
  first.stop();
  second.stop();
  third.stop();
  assert.deepEqual([...w.revoked].sort(), [...w.created].sort());
});
