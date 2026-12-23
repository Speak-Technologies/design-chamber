// In Chrome: the bridge's highlight box follows the element it marks when the frame narrows. It is placed in pixels, so a
// stale box would stick out past a narrower frame and make the page scroll sideways (a design system's board on the rail).
// The real bridge is bundled and injected into a sandboxed frame; the parent reads the width the bridge reports. Driven
// over the DevTools pipe in real time: --dump-dom's virtual clock draws no frames, so nothing would resize.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { build } from 'esbuild';

import { createFrameDocument } from '../../src/guest/frame-doc.ts';
import { type CdpSession, checkBrowserArgs, openCdp } from '../../src/service/check/cdp.ts';
import { chromeOrSkip } from '../helpers/chrome-or-skip.ts';

const SRC = path.resolve(import.meta.dirname, '..', '..', 'src');
const NONCE = '0123456789abcdef0123456789abcdef';
const ARTBOARD = 'home@laptop';

const bridge = async (): Promise<string> => {
  const result = await build({ entryPoints: [path.join(SRC, 'guest', 'bridge', 'bridge.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['es2020'], logLevel: 'warning', write: false });
  const file = result.outputFiles[0];
  if (!file) throw new Error('The bridge bundle produced no output.');
  return file.text;
};

const FRAME = '<!doctype html><html><head><style>html,body{margin:0}body{padding:20px}#card{height:60px;background:#ddd}</style></head><body><div id="card">Card</div></body></html>';

// Highlight the card at 480 px, narrow the frame to 300 px, and keep every document width the bridge reports.
const PAGE = (srcdoc: string): string => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">
<iframe id="f" sandbox="allow-scripts" style="width:480px;height:300px;border:0"></iframe><pre id="out"></pre>
<script>
const frame = document.getElementById('f');
const widths = [];
let started = false;
addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow) return;
  if (event.data.type === 'size') widths.push(event.data.docWidth);
  if (event.data.type !== 'ready' || started) return;
  started = true;
  setTimeout(() => {
    frame.contentWindow.postMessage({ dc: 1, artboardId: '${ARTBOARD}', nonce: '${NONCE}', type: 'highlight', selector: '#card' }, '*');
    setTimeout(() => {
      const before = widths.length;
      frame.style.width = '300px';
      setTimeout(() => (document.getElementById('out').textContent = JSON.stringify({ before: widths.slice(0, before), after: widths.slice(before) })), 1500);
    }, 800);
  }, 300);
});
frame.srcdoc = ${JSON.stringify(srcdoc).replace(/</g, '\\u003c')};
</script></body></html>`;

test('in Chrome: a highlighted element narrowed with its frame leaves nothing to scroll sideways to', { timeout: 120_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-highlight-'));
  let session: CdpSession | null = null;
  // One hook, in this order: Chrome holds its profile inside the folder until it has gone (Windows refuses the delete).
  t.after(async () => {
    await session?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const doc = createFrameDocument(FRAME, { artboardId: ARTBOARD, file: 'index.html', mode: 'edit', nonce: NONCE }, await bridge(), 'srcdoc');
  const page = path.join(dir, 'highlight.html');
  await writeFile(page, PAGE(doc.html));
  const cdp = await openCdp(chrome, checkBrowserArgs({ workDir: dir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join }), { timeoutMs: 20_000 });
  session = cdp;
  // Open blank and navigate once attached: a target created with the page's address can be asked while about:blank is
  // still there, and the page replacing it takes the question's context with it.
  const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, { sessionId });
  const loaded = new Promise<void>((resolve) => cdp.on('Page.loadEventFired', () => resolve()));
  await cdp.send('Page.navigate', { url: pathToFileURL(page).href }, { sessionId });
  await loaded;
  const expression = "new Promise((done) => { const wait = setInterval(() => { const text = document.getElementById('out')?.textContent; if (text) { clearInterval(wait); done(text); } }, 50); })";
  const answer = await cdp.send<{ result: { value?: string } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, { sessionId, timeoutMs: 30_000 });
  assert.ok(answer.result.value, 'the page reported');
  const out = JSON.parse(answer.result.value) as { before: number[]; after: number[] };
  assert.equal(out.before.at(-1), 480, `the frame started 480 wide (${answer.result.value})`);
  assert.ok((out.after.at(-1) ?? Number.POSITIVE_INFINITY) <= 300, `the document is no wider than the narrowed frame (${answer.result.value})`);
});
