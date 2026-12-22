// Browser-side scenario for test/e2e/bridge.test.ts. Bundled with esbuild (IIFE, with the real
// bridge as `__DC_BRIDGE__`) and run as the guest page inside a sandboxed, CSP'd frame — the
// same setup OpenChamber gives our panel. It loads a design through the real frame-doc +
// frame-channel + anchoring code, drives it, and posts every observation to `parent`.

import { trackPins } from '../../src/guest/anchoring.ts';
import { createFrameChannel } from '../../src/guest/frame-channel.ts';
import { ARTBOARD_SANDBOX, createFrameDocument } from '../../src/guest/frame-doc.ts';
import type { FrameToPageMessage, StorageInit } from '../../src/shared/bridge-protocol.ts';
import { PAGE_STATE_MAX_CHARS } from '../../src/shared/limits.ts';
import type { Comment } from '../../src/shared/types.ts';

// The design: no <head> (the bridge must create one), fixed geometry, links of every kind, and
// a test hook (the design's own script) that performs clicks/keys/wheel on request. Phase 2: a
// first script that reads storage and the preview while the page is still parsing, :root
// tokens the preview must beat, same-text list items and an rtl paragraph for the edit probe.
const DESIGN = `<!doctype html>
<html><body style="margin:0;font:16px/1.2 sans-serif">
<script>
  window.__early = (function () {
    var r = {};
    try {
      r.seed = localStorage.getItem('theme');
      r.same = localStorage === window.localStorage && self.localStorage === globalThis.localStorage;
      r.inWindow = 'localStorage' in window;
      var d = Object.getOwnPropertyDescriptor(window, 'localStorage');
      r.desc = d ? [d.configurable, d.enumerable, d.writable, typeof d.get] : null;
    } catch (e) { r.error = e.name; }
    r.accent = document.documentElement.style.getPropertyValue('--accent');
    return r;
  })();
</script>
<style>:root { --accent: rgb(0, 0, 0); } h1 { color: var(--accent); }</style>
<ul style="position:absolute;left:700px;top:100px;width:200px;margin:0;padding:0;list-style:none">
  <li style="height:20px">Same words</li><li style="height:20px">Other words</li><li style="height:20px">Same   words</li>
</ul>
<p id="ar" dir="rtl" style="position:absolute;left:700px;top:200px;width:200px;height:20px;margin:0">مرحبا بكم</p>
<h1 class="hero-title is-active" style="position:absolute;left:50px;top:100px;width:400px;height:60px;margin:0">Fresh roasts, every other Monday</h1>
<main style="position:absolute;left:0;top:300px;width:600px">
  <section><p class="lead">This paragraph text moved somewhere else entirely</p></section>
  <a id="to-pricing" href="pricing.html#plans">Pricing</a>
  <a id="to-web" href="https://example.com/about?x=1">About</a>
  <a id="to-js" href="javascript:void(0)">JS</a>
  <a id="to-bottom" href="#bottom">Bottom</a>
  <button id="goto" data-dc-goto="checkout">Checkout</button>
  <form id="form" action="https://example.com/post"><input id="field" name="q"><button>Send</button></form>
  <div id="editable" contenteditable="true">Notes</div>
  <div id="carousel" style="overflow-x:auto;width:200px"><div style="width:800px;height:20px"></div></div>
  <div id="shadow-host"></div>
</main>
<script>document.getElementById('shadow-host').attachShadow({ mode: 'open' }).innerHTML = '<button id="inner">Inside</button>';</script>
<div id="bottom" style="position:absolute;top:2400px;height:10px;width:10px"></div>
<script>
  addEventListener('message', function (event) {
    if (event.source !== parent || !event.data || event.data.test !== 'do') return;
    var d = event.data, report = function (r) { parent.postMessage({ test: 'report', step: d.step, r: r }, '*'); };
    if (d.action === 'click') { document.querySelector(d.selector).click(); report(location.protocol); }
    if (d.action === 'submit') { document.getElementById('form').requestSubmit(); report(location.protocol); }
    if (d.action === 'key') {
      var target = d.inInput ? document.getElementById('field') : d.inShadow ? document.getElementById('shadow-host').shadowRoot.getElementById('inner') : d.on ? document.querySelector(d.on) : document.body;
      if (d.focus) target.focus();
      var kept = target.dispatchEvent(new KeyboardEvent('keydown', { key: d.key, bubbles: true, cancelable: true, composed: true, ctrlKey: !!d.ctrl, shiftKey: !!d.shift }));
      report({ prevented: !kept, active: document.activeElement ? document.activeElement.id : null });
    }
    if (d.action === 'pointer-flood') {
      for (var p = 0; p < d.n; p++) window.dispatchEvent(new PointerEvent('pointermove', { clientX: p, clientY: 5, bubbles: true }));
      report(true);
    }
    if (d.action === 'swipe') {
      try {
        var on = document.querySelector(d.on);
        var t0 = new Touch({ identifier: 1, target: on, clientX: d.x0, clientY: d.y0 });
        var t1 = new Touch({ identifier: 1, target: on, clientX: d.x1, clientY: d.y1 });
        on.dispatchEvent(new TouchEvent('touchstart', { touches: [t0], targetTouches: [t0], changedTouches: [t0], bubbles: true, cancelable: true }));
        on.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [t1], bubbles: true, cancelable: true }));
        report(true);
      } catch (e) { report('no touch: ' + e.name); }
    }
    if (d.action === 'drag') {
      var dt = new DataTransfer();
      if (d.files) dt.items.add(new File(['secret body'], 'secret-name.txt', { type: 'text/plain' }));
      else dt.setData('text/plain', 'words');
      document.querySelector('h1').dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
      report(true);
    }
    if (d.action === 'wheel') {
      document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: d.deltaY, deltaMode: d.deltaMode || 0, ctrlKey: !!d.ctrl, clientX: 10, clientY: 20, bubbles: true, cancelable: true }));
      report(true);
    }
    if (d.action === 'grow') { var b = document.createElement('div'); b.style.cssText = 'position:absolute;top:4000px;height:20px;width:20px'; document.body.appendChild(b); report(true); }
    if (d.action === 'self-post') { window.postMessage(d.message, '*'); setTimeout(function () { report(scrollY); }, 150); }
    if (d.action === 'forge') { parent.postMessage(d.message, '*'); report(true); }
    if (d.action === 'overlay') { var o = document.querySelector('[data-dc-overlay]'); report(o ? o.getAttribute('style') : null); }
    if (d.action === 'escape-top') { var res; try { res = Boolean(parent.parent.document); } catch (e) { res = 'denied'; } report(res); }
    if (d.action === 'state') { report({ scrollY: scrollY, title: document.title, head: document.head.firstElementChild && document.head.firstElementChild.hasAttribute('data-dc-bridge'), dc: typeof window.__DC }); }
    if (d.action === 'early') report(window.__early);
    if (d.action === 'tokens') {
      var html = document.documentElement.style;
      report({ accent: html.getPropertyValue('--accent'), gap: html.getPropertyValue('--gap'), h1: getComputedStyle(document.querySelector('h1')).color });
    }
    if (d.action === 'storage-api') {
      var s = localStorage, out = {};
      s.setItem('a', 1); out.a = s.getItem('a');
      s.b = 'named'; out.b = s.getItem('b'); out.named = s.theme;
      out.keys = Object.keys(s).join(','); out.length = s.length; out.key0 = s.key(0); out.key9 = s.key(9);
      s.removeItem('a'); delete s.b; out.afterRemove = s.length;
      s.setItem('getItem', 'x'); out.getItemFn = typeof s.getItem; out.getItemValue = s.getItem('getItem'); s.removeItem('getItem');
      try { s.setItem('q', new Array(d.cap + 2).join('x')); out.quota = 'no throw'; } catch (e) { out.quota = [e.name, e instanceof DOMException, s.getItem('q'), s.length]; }
      sessionStorage.setItem('s', 'v'); out.session = sessionStorage.getItem('s');
      try { indexedDB.open('x'); out.idb = 'opened'; } catch (e) { out.idb = e.name; }
      out.instance = s instanceof Storage;
      report(out);
    }
    if (d.action === 'storage-burst') { for (var i = 0; i < 20000; i++) localStorage.setItem('tick', String(i)); report(localStorage.getItem('tick')); }
    if (d.action === 'storage-loop') { localStorage.clear(); for (var j = 0; j < 20000; j++) localStorage.setItem('k' + j, '1'); report(localStorage.length); }
    if (d.action === 'storage-prep') { localStorage.clear(); localStorage.setItem('k1', 'x'); report(localStorage.length); }
    if (d.action === 'storage-split') { localStorage.removeItem('k1'); localStorage.setItem('k2', new Array(d.cap - 1).join('x')); report(localStorage.length); }
    if (d.action === 'storage-read') { report({ synced: localStorage.getItem('synced'), k2: localStorage.getItem('k2'), length: localStorage.length }); }
  });
</script>
</body></html>`;

const results: Record<string, unknown> = { started: true };
const finish = (): void => parent.postMessage({ e2e: true, results }, '*');

const run = async (): Promise<void> => {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', ARTBOARD_SANDBOX);
  iframe.style.cssText = 'width:1280px;height:800px;border:0';
  const frameDoc = createFrameDocument(DESIGN, {
    artboardId: 'home@laptop',
    file: 'screens/home.html',
    mode: 'edit',
    tokens: [
      { name: '--accent', value: 'rgb(10, 20, 30)' },
      { name: '--gap', value: '8px' },
    ],
    storage: { persist: true, items: [['theme', 'dark'], ['count', '3']] },
  });
  const nonce = frameDoc.init.nonce;
  const channel = createFrameChannel({ artboardId: 'home@laptop', nonce, frame: iframe });
  // Created before the frame loads, as the wall does, so it sees `ready`.
  const tracker = trackPins(channel, []);
  const inbox: FrameToPageMessage[] = [];
  const waiters: { test: (m: FrameToPageMessage) => boolean; resolve: (m: FrameToPageMessage | null) => void }[] = [];
  channel.subscribe((message) => {
    inbox.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.test(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  });
  const next = <T extends FrameToPageMessage['type']>(type: T, test: (m: Extract<FrameToPageMessage, { type: T }>) => boolean = () => true, ms = 2000) =>
    new Promise<Extract<FrameToPageMessage, { type: T }> | null>((resolve) => {
      // Safe: the predicate only receives messages whose `type` matched.
      const waiter = { test: (m: FrameToPageMessage) => m.type === type && test(m as Extract<FrameToPageMessage, { type: T }>), resolve: resolve as (m: FrameToPageMessage | null) => void };
      waiters.push(waiter);
      setTimeout(() => {
        const at = waiters.indexOf(waiter);
        if (at >= 0) {
          waiters.splice(at, 1);
          resolve(null);
        }
      }, ms);
    });

  const reports = new Map<string, (value: unknown) => void>();
  addEventListener('message', (event) => {
    if (event.source !== iframe.contentWindow || !event.data || event.data.test !== 'report') return;
    reports.get(event.data.step)?.(event.data.r);
  });
  let stepNo = 0;
  const act = (action: Record<string, unknown>): Promise<unknown> => {
    stepNo += 1;
    const step = `s${stepNo}`;
    return new Promise((resolve) => {
      reports.set(step, resolve);
      iframe.contentWindow?.postMessage({ test: 'do', step, ...action }, '*');
      setTimeout(() => resolve('timeout'), 2000);
    });
  };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const readyPromise = next('ready');
  iframe.src = frameDoc.url;
  document.body.append(iframe);
  const ready = await readyPromise;
  results.ready = ready && { docWidth: ready.docWidth, docHeight: ready.docHeight, title: ready.title };
  // A sandboxed (out-of-process) frame can reach DOM-ready before its viewport size arrives, so
  // `ready` may carry the content width alone; the bridge's ResizeObserver then sends `size`,
  // and the page keeps the latest. Record the settled size the way the page would see it.
  if (ready && ready.docWidth < 1200) {
    const settled = (m: FrameToPageMessage): boolean => m.type === 'size' && m.docWidth >= 1200;
    const size = inbox.find(settled) ?? (await next('size', settled));
    if (size && size.type === 'size') results.ready = { docWidth: size.docWidth, docHeight: size.docHeight, title: ready.title };
  }
  results.state = await act({ action: 'state' });

  // Edit mode: hit-test.
  channel.send({ type: 'hit-test', x: 250, y: 130 });
  const hit = await next('hit');
  results.hit = hit?.element ?? 'none';
  channel.send({ type: 'hit-test', x: 900, y: 50 });
  results.hitEmpty = (await next('hit', (m) => m.x === 900))?.element ?? null;
  // Gaps while Alt is held: a nested part also reports its parent's box; a part that sits in <body> reports none.
  channel.send({ type: 'hit-test', x: 20, y: 322 });
  results.hitNested = (await next('hit', (m) => m.x === 20))?.element ?? 'none';

  // Edit probe: counts, id, direction, document rect; nothing under the point → null.
  const probeAt = async (x: number, y: number): Promise<unknown> => {
    channel.send({ type: 'edit-probe', x, y });
    const answer = await next('edit-probe-result', (m) => m.x === x && m.y === y);
    return answer ? answer.probe : 'none';
  };
  results.probeTitle = await probeAt(250, 130);
  results.probeTwin = await probeAt(750, 150);
  results.probeRtl = await probeAt(750, 210);
  results.probeEmpty = await probeAt(900, 50);

  // Anchors: exact, moved (text), detached; via the real page-side tracker.
  const selector = hit?.element?.selector ?? '';
  const comment = (id: string, anchor: Partial<Comment['anchor']>): Comment => ({
    id,
    screen: 'home',
    viewport: 'laptop',
    anchor: { selector: '', text: '', html: '<p>', rect: { x: 1, y: 2, w: 3, h: 4 }, point: { x: 0.5, y: 0.5 }, ...anchor },
    body: 'x',
    status: 'open',
    created: '2026-10-26T18:00:00.000Z',
    sentAt: null,
    sentVersion: null,
  });
  const pinsDone = new Promise<unknown>((resolve) =>
    tracker.subscribe((pins) => {
      if (pins.length === 3 && pins.every((pin) => pin.state !== 'pending')) resolve(pins);
    }),
  );
  tracker.setComments([
    comment('c_exact', { selector, text: hit?.element?.text ?? '', html: hit?.element?.html ?? '<h1>' }),
    comment('c_moved', { selector: 'main > div.gone > p', text: 'This paragraph text moved', html: '<p class="old">' }),
    comment('c_gone', { selector: '#nope', text: 'tiny', html: '<p>' }),
  ]);
  await act({ action: 'grow' });
  results.size = (await next('size', (m) => m.docHeight >= 4000)) ?? 'none';
  results.pins = await Promise.race([pinsDone, sleep(2000).then(() => 'timeout')]);

  // Scroll sync.
  channel.send({ type: 'scroll-to', x: 0, y: 500 });
  results.scrollTo = (await next('scroll', (m) => m.y === 500)) ?? 'none';
  channel.send({ type: 'scroll-by', dx: 0, dy: 100 });
  results.scrollBy = (await next('scroll', (m) => m.y === 600)) ?? 'none';
  channel.send({ type: 'resolve-anchors', anchors: [{ id: 'c_exact', selector, text: '', html: '<h1>' }] });
  results.anchorAfterScroll = (await next('anchors'))?.results[0]?.rect ?? 'none';

  // Highlight overlay.
  channel.send({ type: 'highlight', selector });
  await sleep(100);
  results.overlay = await act({ action: 'overlay' });
  channel.send({ type: 'highlight', selector: null });
  await sleep(100);
  results.overlayCleared = await act({ action: 'overlay' });

  // Wheel and keys.
  const wheel = next('wheel');
  await act({ action: 'wheel', deltaY: 3, deltaMode: 1, ctrl: true });
  results.wheel = (await wheel) ?? 'none';
  const keyEsc = next('key');
  await act({ action: 'key', key: 'Escape' });
  results.key = (await keyEsc) ?? 'none';
  const keyInput = next('key', () => true, 400);
  await act({ action: 'key', key: '+', inInput: true });
  results.keyInInput = (await keyInput) ?? 'none';

  // Play mode: links.
  channel.send({ type: 'set-mode', mode: 'play' });
  await sleep(50);
  const plainWheel = next('wheel', () => true, 400);
  await act({ action: 'wheel', deltaY: 50, ctrl: false });
  results.playPlainWheel = (await plainWheel) ?? 'none';

  const nav = next('navigate');
  results.clickPricing = await act({ action: 'click', selector: '#to-pricing' });
  results.navigate = (await nav) ?? 'none';
  const ext = next('open-external');
  await act({ action: 'click', selector: '#to-web' });
  results.external = (await ext) ?? 'none';
  const goto = next('navigate', (m) => m.href.includes('checkout'));
  await act({ action: 'click', selector: '#goto' });
  results.goto = (await goto) ?? 'none';
  const jsNav = next('navigate', () => true, 400);
  const jsExt = next('open-external', () => true, 400);
  await act({ action: 'click', selector: '#to-js' });
  results.jsLink = [(await jsNav) ?? 'none', (await jsExt) ?? 'none'];
  const fragment = next('scroll', (m) => m.y > 1000);
  await act({ action: 'click', selector: '#to-bottom' });
  results.fragment = (await fragment) ?? 'none';
  results.submit = await act({ action: 'submit' });

  // Present mode (Phase 3 §9, AD-10): Play plus the present keys, activity and swipe.
  const pressKey = async (key: string, extra: Record<string, unknown> = {}): Promise<{ forwarded: unknown; shift?: unknown; prevented: unknown; active: unknown }> => {
    const forwarded = next('key', (m) => m.key === key, 500);
    const report = (await act({ action: 'key', key, ...extra })) as { prevented: unknown; active: unknown };
    const message = await forwarded;
    return { forwarded: message?.key ?? 'none', ...(message ? { shift: message.shift } : {}), prevented: report.prevented, active: report.active };
  };
  results.playArrow = await pressKey('ArrowRight');
  channel.send({ type: 'set-mode', mode: 'present', keys: 'sequence' });
  await sleep(50);
  const presentKeys: Record<string, unknown> = {};
  for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'Home', 'End', ' ', 'Enter', '5', 'h', 'Escape', 'p']) presentKeys[key] = await pressKey(key);
  results.presentKeys = presentKeys;
  // Enter on a link or button of the design keeps its default (still forwarded); with a number being typed it is the stage's.
  await pressKey('Enter'); // closes the number window the '5' above opened
  results.presentEnterOnLink = await pressKey('Enter', { on: '#to-pricing' });
  results.presentEnterOnButton = await pressKey('Enter', { on: '#goto' });
  results.presentEnterInShadow = await pressKey('Enter', { inShadow: true });
  results.presentSpaceOnButton = await pressKey(' ', { on: '#goto' });
  await pressKey('2');
  results.presentNumberEnterOnLink = await pressKey('Enter', { on: '#to-pricing' });
  results.presentShiftSpace = await pressKey(' ', { shift: true });
  results.presentCtrlArrow = await pressKey('ArrowRight', { ctrl: true });
  results.presentNotABridgeKey = await pressKey('a');
  results.presentInField = await pressKey('ArrowRight', { inInput: true });
  results.presentInEditable = await pressKey(' ', { on: '#editable' });
  results.presentFieldControl = await pressKey('a', { on: '#field', focus: true });
  results.presentEscInField = await pressKey('Escape', { on: '#field', focus: true });

  const activityFrom = inbox.length;
  await act({ action: 'pointer-flood', n: 40 });
  await sleep(100);
  results.presentActivity = inbox.slice(activityFrom).filter((m) => m.type === 'activity').length;

  const swipeLeft = next('swipe', () => true, 500);
  results.swipeSupported = await act({ action: 'swipe', on: 'h1', x0: 300, y0: 120, x1: 150, y1: 130 });
  results.swipeLeft = (await swipeLeft) ?? 'none';
  const swipeRight = next('swipe', () => true, 500);
  await act({ action: 'swipe', on: 'h1', x0: 150, y0: 120, x1: 300, y1: 120 });
  results.swipeRight = (await swipeRight) ?? 'none';
  const swipeCarousel = next('swipe', () => true, 400);
  await act({ action: 'swipe', on: '#carousel', x0: 300, y0: 120, x1: 150, y1: 120 });
  results.swipeCarousel = (await swipeCarousel) ?? 'none';
  const swipeVertical = next('swipe', () => true, 400);
  await act({ action: 'swipe', on: 'h1', x0: 300, y0: 120, x1: 200, y1: 300 });
  results.swipeVertical = (await swipeVertical) ?? 'none';

  // A page design (keys: 'scroll'): Space and Page Down stay the frame's, Esc and H leave.
  channel.send({ type: 'set-mode', mode: 'present', keys: 'scroll' });
  await sleep(50);
  results.scrollKeys = { space: await pressKey(' '), pageDown: await pressKey('PageDown'), escape: await pressKey('Escape'), h: await pressKey('h') };
  const scrollSwipe = next('swipe', () => true, 400);
  await act({ action: 'swipe', on: 'h1', x0: 300, y0: 120, x1: 150, y1: 120 });
  results.scrollSwipe = (await scrollSwipe) ?? 'none';

  // Back in Play: no present keys, no activity, no swipe; a drag with files raises the drop layer only.
  channel.send({ type: 'set-mode', mode: 'play' });
  await sleep(300);
  results.playAgainArrow = await pressKey('ArrowRight');
  const playActivityFrom = inbox.length;
  await act({ action: 'pointer-flood', n: 5 });
  const playSwipe = next('swipe', () => true, 400);
  await act({ action: 'swipe', on: 'h1', x0: 300, y0: 120, x1: 150, y1: 120 });
  results.playSwipe = (await playSwipe) ?? 'none';
  results.playActivity = inbox.slice(playActivityFrom).filter((m) => m.type === 'activity').length;
  const dragFiles = next('drag-files', () => true, 500);
  await act({ action: 'drag', files: true });
  const dragMessage = await dragFiles;
  results.dragFiles = dragMessage ? Object.keys(dragMessage).sort() : 'none';
  await sleep(300);
  const dragText = next('drag-files', () => true, 400);
  await act({ action: 'drag', files: false });
  results.dragText = (await dragText) ?? 'none';

  // Forged and foreign messages.
  const forgedNav = next('navigate', (m) => m.href === 'forged.html', 500);
  await act({ action: 'forge', message: { dc: 1, type: 'navigate', artboardId: 'home@laptop', nonce: 'not-the-nonce', href: 'forged.html', hash: '' } });
  results.forgedNonce = (await forgedNav) ?? 'none';

  const intruder = document.createElement('iframe');
  intruder.setAttribute('sandbox', 'allow-scripts');
  const intruderHtml = `<script>parent.postMessage(${JSON.stringify({ dc: 1, type: 'navigate', artboardId: 'home@laptop', nonce, href: 'intruder.html', hash: '' })}, '*');</script>`;
  intruder.src = URL.createObjectURL(new Blob([intruderHtml], { type: 'text/html' }));
  // Positive control: the intruder's message does reach this page; only the channel drops it.
  addEventListener('message', (event) => {
    if (event.source === intruder.contentWindow && event.data?.href === 'intruder.html') results.intruderPosted = true;
  });
  const intruderNav = next('navigate', (m) => m.href === 'intruder.html', 800);
  document.body.append(intruder);
  results.foreignSource = (await intruderNav) ?? 'none';

  // The bridge only obeys its parent: a scroll-to the design posts to itself is ignored.
  results.selfPost = await act({ action: 'self-post', message: { dc: 1, type: 'scroll-to', artboardId: 'home@laptop', nonce, x: 0, y: 7 } });
  results.escapeTop = await act({ action: 'escape-top' });

  // Tweak preview: in place before the design's first script; set, replaced and cleared live.
  results.early = await act({ action: 'early' });
  results.tokensInit = await act({ action: 'tokens' });
  channel.send({ type: 'set-tokens', vars: [{ name: '--accent', value: 'rgb(200, 100, 50)' }] });
  await sleep(100);
  results.tokensSet = await act({ action: 'tokens' });
  channel.send({ type: 'set-tokens', vars: [] });
  await sleep(100);
  results.tokensCleared = await act({ action: 'tokens' });

  // Storage stand-in: the Storage surface, quota, batches per task, splitting, sync.
  type Batch = { clear: boolean; n: number; chars: number; changes?: [string, string | null][] };
  const withBatches = async (action: Record<string, unknown>): Promise<{ result: unknown; batches: Batch[] }> => {
    const from = inbox.length;
    const result = await act(action);
    await sleep(300);
    const batches = inbox.slice(from).flatMap((m): Batch[] => {
      if (m.type !== 'storage-batch') return [];
      const chars = m.changes.reduce((sum, [key, value]) => sum + key.length + (value?.length ?? 0), 0);
      const small = m.changes.length <= 5 && chars <= 200;
      return [{ clear: m.clear, n: m.changes.length, chars, ...(small ? { changes: m.changes } : {}) }];
    });
    return { result, batches };
  };
  results.storageApi = await withBatches({ action: 'storage-api', cap: PAGE_STATE_MAX_CHARS });
  results.storageBurst = await withBatches({ action: 'storage-burst' });
  results.storageLoop = await withBatches({ action: 'storage-loop' });
  results.storagePrep = await withBatches({ action: 'storage-prep' });
  results.storageSplit = await withBatches({ action: 'storage-split', cap: PAGE_STATE_MAX_CHARS });
  const syncFrom = inbox.length;
  channel.send({ type: 'storage-sync', clear: false, changes: [['synced', 'yes'], ['k2', null]] });
  await sleep(100);
  results.storageSynced = await act({ action: 'storage-read' });
  await sleep(200);
  results.storageSyncPostedBack = inbox.slice(syncFrom).some((m) => m.type === 'storage-batch');

  // A malformed storage seed: the design runs with empty, unsaved storage (and no throws).
  const mini = document.createElement('iframe');
  mini.setAttribute('sandbox', ARTBOARD_SANDBOX);
  const miniHtml = `<script>var r = {}; try { r.k = localStorage.getItem('k'); localStorage.setItem('n', '1'); r.n = localStorage.getItem('n'); } catch (e) { r.error = e.name; } parent.postMessage({ test: 'mini', r: r }, '*');</script>`;
  // Safe: deliberately the wrong shape (a number value), to prove the bridge rejects it.
  const badStorage = { persist: true, items: [['k', 1]] } as unknown as StorageInit;
  const miniDoc = createFrameDocument(miniHtml, { artboardId: 'mini@laptop', file: 'screens/mini.html', mode: 'play', storage: badStorage });
  const miniChannel = createFrameChannel({ artboardId: 'mini@laptop', nonce: miniDoc.init.nonce, frame: mini });
  let miniBatches = 0;
  miniChannel.subscribe((m) => {
    if (m.type === 'storage-batch') miniBatches += 1;
  });
  const miniReport = new Promise<unknown>((resolve) => {
    addEventListener('message', (event) => {
      if (event.source === mini.contentWindow && event.data?.test === 'mini') resolve(event.data.r);
    });
    setTimeout(() => resolve('timeout'), 2000);
  });
  mini.src = miniDoc.url;
  document.body.append(mini);
  results.miniStorage = await miniReport;
  await sleep(300);
  results.miniBatches = miniBatches;
  miniChannel.dispose();
  miniDoc.revoke();
  results.finalState = await act({ action: 'state' });
  results.inboxTypes = [...new Set(inbox.map((m) => m.type))].sort();
  frameDoc.revoke();
};

run().then(finish, (error: unknown) => {
  results.error = String(error instanceof Error ? error.stack : error);
  finish();
});
