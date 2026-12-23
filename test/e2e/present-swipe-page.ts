// Browser-side scenario for test/e2e/present-swipe.test.ts: the guest page. Bundled with esbuild (IIFE,
// with the real bridge as `__DC_BRIDGE__`) and served under OpenChamber's guest CSP and sandbox. It
// loads a small screen through the real frame-doc + frame-channel in present mode (sequence keys)
// and passes every `swipe` the bridge posts, and the design's own carousel position, up to the top
// page, where the test reads them. The touches themselves are real (CDP `Input.dispatchTouchEvent`),
// so the browser's own default actions run: a sideways overscroll can navigate the history.

import { createFrameChannel } from '../../src/guest/frame-channel.ts';
import { ARTBOARD_SANDBOX, createFrameDocument } from '../../src/guest/frame-doc.ts';

/** A plain screen, plus a sideways carousel at the bottom (`#carousel`, 300 px tall from y 400). */
const DESIGN = `<!doctype html>
<html><body style="margin:0;font:16px/1.2 sans-serif">
<h1 style="margin:20px">Home</h1>
<div id="carousel" style="position:absolute;left:0;top:400px;width:390px;height:150px;overflow-x:auto;white-space:nowrap">
  <div style="display:inline-block;width:390px;height:140px;background:#ddd"></div><div style="display:inline-block;width:390px;height:140px;background:#bbb"></div><div style="display:inline-block;width:390px;height:140px;background:#999"></div>
</div>
<script>
  var carousel = document.getElementById('carousel');
  carousel.addEventListener('scroll', function () { parent.postMessage({ test: 'carousel', left: carousel.scrollLeft }, '*'); }, { passive: true });
  // What the design saw of each touch, and when: a swipe that never reached the stage is explained by the log.
  ['touchstart', 'touchend', 'touchcancel'].forEach(function (type) {
    addEventListener(type, function (event) { parent.postMessage({ test: 'touch', type: type, at: Math.round(event.timeStamp) }, '*'); }, { passive: true });
  });
</script>
</body></html>`;

const up = (entry: unknown): void => parent.postMessage({ log: entry }, '*');

const iframe = document.createElement('iframe');
iframe.setAttribute('sandbox', ARTBOARD_SANDBOX);
iframe.style.cssText = 'position:absolute;left:0;top:0;width:390px;height:700px;border:0';
const frameDoc = createFrameDocument(DESIGN, { artboardId: 'home@phone', file: 'screens/home.html', mode: 'present', keys: 'sequence' });
const channel = createFrameChannel({ artboardId: 'home@phone', nonce: frameDoc.init.nonce, frame: iframe });
channel.subscribe((message) => {
  if (message.type === 'ready') up({ frame: 'ready' });
  if (message.type === 'swipe') up({ frame: 'swipe', direction: message.direction });
});
addEventListener('message', (event) => {
  if (event.source === iframe.contentWindow && event.data && typeof event.data.test === 'string') up({ design: event.data });
});
iframe.src = frameDoc.url;
document.body.style.margin = '0';
document.body.append(iframe);
