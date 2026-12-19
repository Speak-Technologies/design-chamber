// E2E: Enter on a design's own link or button in Present (phase-3-technical.md AD-10, §9 `key` row).
// The real bridge in a blob frame inside a CSP'd, sandboxed guest page, driven with real input over
// the DevTools protocol (a pipe, `src/service/check/cdp.ts`), because only a trusted key press has
// the browser's default action: Enter on a focused link clicks it, which the bridge turns into a
// `navigate`. Synthetic keys (test/e2e/bridge.test.ts) can show `preventDefault` but never a click.
// Skips (reported) when no browser is installed.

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

const TOP = `<!doctype html><html><body style="margin:0">
<iframe sandbox="allow-scripts" src="/guest/guest.html" style="position:absolute;left:0;top:0;width:900px;height:700px;border:0"></iframe>
<script>
window.__log = [];
addEventListener('message', (e) => { if (e.data && 'log' in e.data) window.__log.push(e.data.log); });
</script></body></html>`;

type Entry = { frame?: string; key?: string; href?: string; docWidth?: number; design?: { test: string; key?: string; prevented?: boolean; active?: string | null } };

const bundle = async (): Promise<string> => {
  const common: BuildOptions & { write: false } = { bundle: true, format: 'iife', platform: 'browser', target: ['es2020'], write: false, logLevel: 'silent', legalComments: 'none' };
  const bridge = await build({ ...common, entryPoints: [path.join(ROOT, 'src', 'guest', 'bridge', 'bridge.ts')], minify: true });
  const bridgeText = bridge.outputFiles?.[0]?.text ?? '';
  assert.ok(bridgeText.length > 0 && !/<\/script/i.test(bridgeText));
  const page = await build({ ...common, entryPoints: [path.join(ROOT, 'test', 'e2e', 'present-enter-page.ts')], define: { __DC_BRIDGE__: JSON.stringify(bridgeText) } });
  return (page.outputFiles?.[0]?.text ?? '').replace(/<\/script/gi, '<\\/script');
};

/** How long the click and focus request are repeated before the test gives up on focus. */
const FOCUS_WAIT_MS = 5_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const KEY_CODES: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  '2': { code: 'Digit2', vk: 50, text: '2' },
};

test('present e2e: Enter on a focused link or button follows it; a number then Enter stays the stage\'s', { timeout: 90_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (!browser) return;
  const guestScript = await bundle();
  const server: Server = createServer((req, res) => {
    if (req.url === '/top.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(TOP);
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
  const profile = await mkdtemp(path.join(os.tmpdir(), 'dc-e2e-present-enter-'));
  let cdp: CdpSession | null = null;
  try {
    cdp = await openCdp(
      browser,
      ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--window-size=1000,800', ...testBrowserFlags(), `--user-data-dir=${profile}`, 'about:blank'],
      { timeoutMs: 20_000 },
    );
    const session = cdp;
    const { targetInfos } = await session.send<{ targetInfos: Array<{ targetId: string; type: string }> }>('Target.getTargets');
    const page = targetInfos.find((info) => info.type === 'page');
    assert.ok(page, 'a page target');
    const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    const send = <T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> => session.send<T>(method, params, { sessionId });
    const evaluate = async <T>(expression: string): Promise<T> => (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const log = (): Promise<Entry[]> => evaluate<Entry[]>('window.__log || []');
    const waitFor = async (what: string, test: (entries: Entry[]) => boolean, ms = 5_000): Promise<Entry[]> => {
      const until = Date.now() + ms;
      for (;;) {
        const entries = await log();
        if (test(entries)) return entries;
        if (Date.now() > until) assert.fail(`${what}: not seen in ${ms} ms. Log: ${JSON.stringify(entries)}`);
        await sleep(50);
      }
    };
    const press = async (key: string): Promise<void> => {
      const spec = KEY_CODES[key];
      assert.ok(spec, key);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: spec.code, windowsVirtualKeyCode: spec.vk, ...(spec.text ? { text: spec.text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: spec.code, windowsVirtualKeyCode: spec.vk });
    };
    /** A real click on empty design space: the user gesture the frame needs before script focus counts. */
    const clickDesign = async (): Promise<void> => {
      for (const type of ['mousePressed', 'mouseReleased'] as const) await send('Input.dispatchMouseEvent', { type, x: 400, y: 350, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    };
    /** Ask the design to focus `#id` once; answers what it reports as focused. */
    const focusOnce = async (id: string): Promise<string | null | undefined> => {
      const from = (await log()).length;
      await evaluate(`document.querySelector('iframe').contentWindow.postMessage({ cmd: 'focus', id: ${JSON.stringify(id)} }, '*'), true`);
      const entries = await waitFor(`focus ${id}`, (all) => all.slice(from).some((entry) => entry.design?.test === 'focused'));
      return entries.slice(from).find((entry) => entry.design?.test === 'focused')?.design?.active;
    };
    /**
     * Focus `#id` in the design. Chrome refuses script focus in a cross-origin frame until a click has
     * landed in it, and a click sent while the nested frames are still being laid out lands nowhere,
     * so the click and the request are repeated until the design reports the focus (bounded).
     */
    const focus = async (id: string, ms = FOCUS_WAIT_MS): Promise<boolean> => {
      const until = Date.now() + ms;
      for (;;) {
        if ((await focusOnce(id)) === id) return true;
        if (Date.now() > until) return false;
        await clickDesign();
        await sleep(100);
      }
    };
    /** Everything logged after `from`, once `quietMs` has passed. */
    const after = async (from: number, quietMs = 600): Promise<Entry[]> => {
      await sleep(quietMs);
      return (await log()).slice(from);
    };
    const navigations = (entries: Entry[]): string[] => entries.flatMap((entry) => (entry.frame === 'navigate' && entry.href ? [entry.href] : []));
    const designEnter = (entries: Entry[]): Entry['design'] => entries.find((entry) => entry.design?.test === 'keydown' && entry.design.key === 'Enter')?.design;

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/top.html` });
    await waitFor('the frame is ready', (entries) => entries.some((entry) => entry.frame === 'ready'), 20_000);
    // A sandboxed frame can report `ready` before its viewport size arrives; wait until the design is laid out at its width.
    // Not a requirement of its own: the repeated click in `focus` is what decides, so a size that never comes only costs the wait.
    await waitFor('the design is laid out', (entries) => entries.some((entry) => (entry.frame === 'ready' || entry.frame === 'size') && (entry.docWidth ?? 0) >= 700), 5_000).catch(() => undefined);

    // 1. Enter on a focused link follows it, and Enter still reaches the stage.
    if (!(await focus('next'))) {
      // As in bridge.test.ts: without focus in the frame there is nothing to press Enter on.
      t.skip('script focus refused in the frame after repeated clicks; the Enter rule is covered by test/guest/bridge-present.test.ts and test/e2e/bridge.test.ts');
      return;
    }
    let from = (await log()).length;
    await press('Enter');
    let seen = await after(from);
    assert.deepEqual(navigations(seen), ['screens/next.html'], `Enter on the link followed it: ${JSON.stringify(seen)}`);
    assert.ok(seen.some((entry) => entry.frame === 'key' && entry.key === 'Enter'), 'Enter is still forwarded to the stage');
    assert.equal(designEnter(seen)?.prevented, false, 'the design saw Enter with its default kept');

    // 2. The same for a button (data-dc-goto).
    assert.equal(await focus('go'), true, '#go took focus in the design');
    from = (await log()).length;
    await press('Enter');
    seen = await after(from);
    assert.deepEqual(navigations(seen), ['screens/pricing.html'], `Enter on the button pressed it: ${JSON.stringify(seen)}`);

    // 3. A number then Enter, with the link focused: the stage's jump, and the link is not followed.
    assert.equal(await focus('next'), true, '#next took focus in the design');
    from = (await log()).length;
    await press('2');
    await press('Enter');
    seen = await after(from);
    assert.deepEqual(
      seen.flatMap((entry) => (entry.frame === 'key' && entry.key ? [entry.key] : [])),
      ['2', 'Enter'],
      'both keys reached the stage',
    );
    assert.deepEqual(navigations(seen), [], `a number then Enter is the stage's: ${JSON.stringify(seen)}`);
    assert.equal(designEnter(seen)?.prevented, true, 'the frame took Enter for the jump');
  } finally {
    await cdp?.close();
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
});
