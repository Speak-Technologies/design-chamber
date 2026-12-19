// Browser-side scenario for test/e2e/present-enter.test.ts: the guest page. Bundled with esbuild (IIFE,
// with the real bridge as `__DC_BRIDGE__`) and served under OpenChamber's guest CSP and sandbox. It
// loads a small prototype through the real frame-doc + frame-channel in present mode, passes the
// test's commands down to the design, and passes every frame message and design report up to the
// top page, where the test reads them. The keys themselves are real (CDP `Input.dispatchKeyEvent`),
// so the browser's own default actions run: Enter on a focused link clicks it.

import { createFrameChannel } from '../../src/guest/frame-channel.ts';
import { ARTBOARD_SANDBOX, createFrameDocument } from '../../src/guest/frame-doc.ts';

const DESIGN = `<!doctype html>
<html><body style="margin:0;font:16px/1.2 sans-serif">
<a id="next" href="next.html" style="position:absolute;left:20px;top:20px">Next</a>
<button id="go" data-dc-goto="pricing" style="position:absolute;left:120px;top:20px">Pricing</button>
<div id="blank" style="position:absolute;left:0;top:200px;width:800px;height:300px"></div>
<script>
  addEventListener('keydown', function (event) {
    parent.postMessage({ test: 'keydown', key: event.key, prevented: event.defaultPrevented, active: document.activeElement ? document.activeElement.id : null }, '*');
  });
  addEventListener('message', function (event) {
    if (event.source !== parent || !event.data || event.data.test !== 'focus') return;
    document.getElementById(event.data.id).focus();
    parent.postMessage({ test: 'focused', active: document.activeElement ? document.activeElement.id : null }, '*');
  });
</script>
</body></html>`;

const up = (entry: unknown): void => parent.postMessage({ log: entry }, '*');

const iframe = document.createElement('iframe');
iframe.setAttribute('sandbox', ARTBOARD_SANDBOX);
iframe.style.cssText = 'position:absolute;left:0;top:0;width:800px;height:600px;border:0';
const frameDoc = createFrameDocument(DESIGN, { artboardId: 'home@laptop', file: 'screens/home.html', mode: 'present', keys: 'sequence' });
const channel = createFrameChannel({ artboardId: 'home@laptop', nonce: frameDoc.init.nonce, frame: iframe });
channel.subscribe((message) => {
  if (message.type === 'activity' || message.type === 'scroll') return;
  up({
    frame: message.type,
    ...(message.type === 'key' ? { key: message.key } : {}),
    ...(message.type === 'navigate' ? { href: message.href } : {}),
    // The laid-out width tells the test the nested frames have their size, so a click can land in the design.
    ...(message.type === 'size' || message.type === 'ready' ? { docWidth: message.docWidth } : {}),
  });
});
addEventListener('message', (event) => {
  if (event.source === iframe.contentWindow && event.data && typeof event.data.test === 'string') up({ design: event.data });
  if (event.source === parent && event.data && event.data.cmd === 'focus') iframe.contentWindow?.postMessage({ test: 'focus', id: event.data.id }, '*');
});
iframe.src = frameDoc.url;
document.body.style.margin = '0';
document.body.append(iframe);
