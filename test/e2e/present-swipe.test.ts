// E2E: a one-finger sideways swipe in Present on a phone (phase-3-technical.md AD-10). The real
// bridge in a blob frame inside a CSP'd, sandboxed guest page, driven with real touches over the
// DevTools protocol under touch emulation, because only a trusted touch has the browser's default
// action: a sideways overscroll that reaches the top page navigates its history (back on a swipe to
// the right), which took the user out of Present. The swipe must move the stage and leave the
// history alone, and the design's own sideways scroller must still scroll. Skips (reported) when no
// browser is installed.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { build, type BuildOptions } from 'esbuild';

import { openCdp, type CdpSession } from '../../src/service/check/cdp.ts';
import { chromeOrSkip, testBrowserFlags } from '../helpers/chrome-or-skip.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** OpenChamber's guest frame policy (sdk/src/frame-policy.ts), as in bridge.test.ts. */
const GUEST_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' 'self' data: blob:",
  "style-src 'unsafe-inline' 'self' data: blob:",
  "img-src 'self' data: blob:",
  "frame-src 'self' data: blob:",
  "object-src 'none'",
  "form-action 'none'",
].join('; ');

/** The page before the host page in the history: a swipe that navigates back lands here. */
const FIRST = '<!doctype html><html><body>first</body></html>';

const TOP = `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body style="margin:0">
<iframe sandbox="allow-scripts" src="/guest/guest.html" style="position:absolute;left:0;top:0;width:390px;height:700px;border:0"></iframe>
<script>
window.__log = [];
addEventListener('message', (e) => { if (e.data && 'log' in e.data) window.__log.push(e.data.log); });
</script></body></html>`;

type Entry = { frame?: string; direction?: string; design?: { test: string; left?: number; type?: string; at?: number } };

const bundle = async (): Promise<string> => {
  const common: BuildOptions & { write: false } = { bundle: true, format: 'iife', platform: 'browser', target: ['es2020'], write: false, logLevel: 'silent', legalComments: 'none' };
  const bridge = await build({ ...common, entryPoints: [path.join(ROOT, 'src', 'guest', 'bridge', 'bridge.ts')], minify: true });
  const bridgeText = bridge.outputFiles?.[0]?.text ?? '';
  assert.ok(bridgeText.length > 0 && !/<\/script/i.test(bridgeText));
  const page = await build({ ...common, entryPoints: [path.join(ROOT, 'test', 'e2e', 'present-swipe-page.ts')], define: { __DC_BRIDGE__: JSON.stringify(bridgeText) } });
  return (page.outputFiles?.[0]?.text ?? '').replace(/<\/script/gi, '<\\/script');
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('present e2e: a touch swipe moves the stage and never navigates the page history', { timeout: 90_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (!browser) return;
  const guestScript = await bundle();
  const server: Server = createServer((req, res) => {
    if (req.url === '/first.html' || req.url === '/top.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/top.html' ? TOP : FIRST);
    } else if (req.url === '/guest/guest.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `${GUEST_POLICY}; sandbox allow-scripts` });
      res.end(`<!doctype html><html><head><meta charset="utf-8"></head><body><script>${guestScript}</script></body></html>`);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const profile = await mkdtemp(path.join(os.tmpdir(), 'dc-e2e-present-swipe-'));
  let cdp: CdpSession | null = null;
  try {
    cdp = await openCdp(
      browser,
      ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--window-size=390,800', ...testBrowserFlags(), `--user-data-dir=${profile}`, 'about:blank'],
      { timeoutMs: 20_000 },
    );
    const session = cdp;
    const { targetInfos } = await session.send<{ targetInfos: Array<{ targetId: string; type: string }> }>('Target.getTargets');
    const page = targetInfos.find((info) => info.type === 'page');
    assert.ok(page, 'a page target');
    const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    const send = <T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> => session.send<T>(method, params, { sessionId });
    const evaluate = async <T>(expression: string): Promise<T> => (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const log = (): Promise<Entry[]> => evaluate<Entry[]>('window.__log || []').then((entries) => entries ?? []);
    const waitFor = async (what: string, check: (entries: Entry[]) => boolean, ms = 5_000): Promise<Entry[]> => {
      const until = Date.now() + ms;
      for (;;) {
        const entries = await log().catch(() => []);
        if (check(entries)) return entries;
        if (Date.now() > until) assert.fail(`${what}: not seen in ${ms} ms. Log: ${JSON.stringify(entries)}`);
        await sleep(50);
      }
    };
    /**
     * A real one-finger swipe: start, eight moves, end. Each touch carries the time the finger made it, 15 ms apart
     * (135 ms in all, well inside PRESENT_SWIPE_MAX_MS): every send waits for the page's answer, so on a slow machine
     * the time between the answers would otherwise pass for a slow finger.
     */
    const swipe = async (x0: number, y0: number, x1: number, y1: number): Promise<void> => {
      const began = Date.now() / 1000;
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }], timestamp: began });
      for (let i = 1; i <= 8; i++) {
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8 }], timestamp: began + i * 0.015 });
        await sleep(10);
      }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: began + 0.135 });
      await sleep(900);
    };
    const swipes = (entries: Entry[]): string[] => entries.flatMap((entry) => (entry.frame === 'swipe' && entry.direction ? [entry.direction] : []));

    await send('Page.enable');
    await send('Runtime.enable');
    // Scale 1: with a device scale of 2 in this 390 px headless window, touches far right land outside the frames.
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/first.html` });
    const until = Date.now() + 10_000;
    while ((await evaluate<string>('document.body ? document.body.textContent : ""').catch(() => '')) !== 'first') {
      if (Date.now() > until) assert.fail('the first page did not load');
      await sleep(50);
    }
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/top.html` });
    await waitFor('the frame is ready', (entries) => entries.some((entry) => entry.frame === 'ready'), 20_000);
    await sleep(500);
    const historyBefore = await evaluate<number>('history.length');
    const top = `http://127.0.0.1:${port}/top.html`;

    // 1. A swipe to the right (previous screen) and one to the left (next) on the screen itself.
    await swipe(60, 200, 340, 200);
    assert.equal(await evaluate<string>('location.href').catch(() => 'navigated away'), top, 'a swipe to the right left the page where it was');
    await swipe(300, 200, 20, 200);
    assert.equal(await evaluate<string>('location.href').catch(() => 'navigated away'), top, 'a swipe to the left left the page where it was');
    const entries = await log();
    assert.deepEqual(swipes(entries), ['previous', 'next'], `both swipes reached the stage: ${JSON.stringify(entries)}`);
    assert.equal(await evaluate<number>('history.length'), historyBefore, 'the history is unchanged');

    // 2. The design's own carousel still scrolls under a sideways swipe, and that swipe is not the stage's.
    const from = entries.length;
    await swipe(300, 470, 20, 470);
    const after = (await log()).slice(from);
    assert.deepEqual(swipes(after), [], `a swipe on the carousel is the design's: ${JSON.stringify(after)}`);
    assert.ok(after.some((entry) => entry.design?.test === 'carousel' && (entry.design.left ?? 0) > 0), `the carousel scrolled: ${JSON.stringify(after)}`);
    assert.equal(await evaluate<string>('location.href'), top);
    assert.equal(await evaluate<number>('history.length'), historyBefore, 'the history is unchanged');
  } finally {
    await cdp?.close();
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
});
