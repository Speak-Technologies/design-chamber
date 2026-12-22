// Browser-side scenario for test/e2e/video-controls.test.ts: the guest page. Bundled with esbuild (IIFE, with the real
// bridge as `__DC_BRIDGE__` and a real WebM as `__CLIP__`) and served under OpenChamber's guest CSP and sandbox. It loads
// one design at a time through the real frame-doc + frame-channel, in the mode the test names, passes `set-mode` down and
// passes what the design says about its own videos up to the top page, where the test reads it.

import { createFrameChannel, type FrameChannel } from '../../src/guest/frame-channel.ts';
import { ARTBOARD_SANDBOX, createFrameDocument } from '../../src/guest/frame-doc.ts';
import type { BridgeMode } from '../../src/shared/bridge-protocol.ts';

declare const __CLIP__: string;

/** The design's own reporter: every video by id, its `controls` attribute as it is (null: none), and whether it plays. */
const REPORT = `
  var nativeControls = Element.prototype.getAttribute;
  var nativeMuted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted').get;
  function say(id) {
    var out = {};
    var all = [].slice.call(document.querySelectorAll('video[id]'));
    if (window.kept) all.push(window.kept);
    all.forEach(function (v) { out[v.id] = { controls: nativeControls.call(v, 'controls'), paused: v.__lookupGetter__ && window.realPaused ? window.realPaused.call(v) : v.paused, muted: nativeMuted.call(v), at: v.currentTime }; });
    parent.postMessage({ test: 'videos', id: id, videos: out, count: document.querySelectorAll('video').length, withControls: document.querySelectorAll('video[controls]').length, y: scrollY, longest: window.longest || 0 }, '*');
  }
  addEventListener('message', function (event) {
    if (event.source !== parent || !event.data || !event.data.test) return;
    if (event.data.run) (0, eval)(event.data.run);
    say(event.data.id);
  });`;

const V = 'width="320" height="200" style="position:absolute;';
const PLAIN = `<!doctype html><html><body style="margin:0">
<video id="plain" muted playsinline loop src="${__CLIP__}" ${V}left:20px;top:20px"></video>
<video id="written" controls muted loop src="${__CLIP__}" ${V}left:360px;top:20px"></video>
<video id="hero" autoplay muted loop playsinline src="${__CLIP__}" ${V}left:20px;top:240px"></video>
<video id="loud" autoplay loop src="${__CLIP__}" ${V}left:360px;top:240px"></video>
<script>${REPORT}</script></body></html>`;

/** A page that redefines what it can reach, on the prototypes and on one video, and names a form field after a document method. */
const HOSTILE = `<!doctype html><html><body style="margin:0">
<video id="first" muted src="${__CLIP__}" ${V}left:20px;top:20px"></video>
<video id="second" muted src="${__CLIP__}" ${V}left:360px;top:20px"></video>
<img name="getElementsByTagName"><img name="querySelectorAll2">
<script>${REPORT}
  var boom = function () { throw new Error('boom'); };
  var first = document.getElementById('first');
  ['hasAttribute', 'setAttribute', 'removeAttribute', 'pause', 'matches', 'closest'].forEach(function (name) { first[name] = boom; });
  ['paused', 'muted', 'autoplay', 'controls', 'isConnected'].forEach(function (name) { Object.defineProperty(first, name, { get: boom, set: boom }); });
  window.realPaused = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'paused').get;
  ['hasAttribute', 'setAttribute', 'removeAttribute'].forEach(function (name) { Element.prototype[name] = boom; });
  HTMLMediaElement.prototype.pause = boom;
  window.MutationObserver = boom;
</script></body></html>`;

/** 10,000 videos, and the longest the design's own 10 ms timer was kept waiting. */
const MANY = `<!doctype html><html><body style="margin:0"><div id="room"></div><script>
  document.getElementById('room').innerHTML = new Array(10001).join('<video muted width="20" height="20"></video>');
</script><script>${REPORT}
  var last = performance.now();
  window.longest = 0;
  setInterval(function () { var now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; }, 10);
</script></body></html>`;

const DESIGNS: Record<string, string> = { plain: PLAIN, hostile: HOSTILE, many: MANY };

const up = (entry: unknown): void => parent.postMessage({ log: entry }, '*');

let iframe: HTMLIFrameElement | null = null;
let channel: FrameChannel | null = null;

const load = (design: string, mode: BridgeMode): void => {
  iframe?.remove();
  channel?.dispose();
  const next = document.createElement('iframe');
  next.setAttribute('sandbox', ARTBOARD_SANDBOX);
  next.style.cssText = 'position:absolute;left:0;top:0;width:700px;height:460px;border:0';
  const doc = createFrameDocument(DESIGNS[design] ?? '', { artboardId: 'home@laptop', file: 'screens/home.html', mode, ...(mode === 'present' ? { keys: 'sequence' as const } : {}) });
  channel = createFrameChannel({ artboardId: 'home@laptop', nonce: doc.init.nonce, frame: next });
  channel.subscribe((message) => {
    if (message.type === 'hit') up({ frame: 'hit', key: message.element?.html ?? '' });
    if (message.type === 'navigate') up({ frame: 'navigate', key: message.href });
    if (message.type === 'ready') up({ frame: 'ready', design });
    if (message.type === 'swipe' || message.type === 'key') up({ frame: message.type, key: message.type === 'key' ? message.key : message.direction });
  });
  iframe = next;
  next.src = doc.url;
  document.body.append(next);
};

addEventListener('message', (event) => {
  if (iframe && event.source === iframe.contentWindow && event.data && typeof event.data.test === 'string') up({ design: event.data });
  if (event.source !== parent || !event.data) return;
  const { cmd } = event.data as { cmd?: string };
  if (cmd === 'load') load(event.data.design, event.data.mode);
  if (cmd === 'mode') channel?.send(event.data.mode === 'present' ? { type: 'set-mode', mode: 'present', keys: 'sequence' } : { type: 'set-mode', mode: event.data.mode });
  if (cmd === 'hit') channel?.send({ type: 'hit-test', x: event.data.x, y: event.data.y });
  if (cmd === 'ask') iframe?.contentWindow?.postMessage({ test: 'ask', id: event.data.id, run: event.data.run }, '*');
});
document.body.style.margin = '0';
up({ frame: 'guest' });
