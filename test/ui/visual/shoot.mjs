// Visual check of the built UI (not part of `npm test`): serves dist/panel behind a mock host
// page — with main.js swapped for a bundle of `fake-main.ts` (the real UI and guest core, the
// local service replaced by the in-memory fake backend) — drives headless Chrome over the DevTools protocol (no extra dependency — Node's global
// WebSocket), walks every screen at rail widths 320/480 and the 1400 px page in the dark and light
// OpenChamber themes, and saves PNGs.
//
//   npm run build && node test/ui/visual/shoot.mjs [filter] [--out documentation/pages/img]
//
// `filter` is a regex tested against "<kind>-<width>-<theme>" (e.g. `rail-320`, `page.*light`).
// Exit code 1 when a guest console error or an assertion fails.
//
// Frames: the host page (host.html) mounts `?surface=` panel, page, status (dist/status) or block
// (dist/blocks). The status and block frames run their real entry points (src/ui/status/main.ts,
// src/ui/blocks/main.ts) bundled with `fake-sdk.ts`, so the fake service sits behind them too.
// `?entry=probe` loads a tiny probe frame instead (probe-frame.ts), for checking the harness itself.
//
// Adding a scenario: drop `scenarios/<feature>.mjs` exporting `run(helpers)`; every file there runs
// (name = the file name, which `filter` matches). To show a state the fake backend has no sample for,
// give `openPage` `routes` (answers from the first request: `{ 'GET /status/designs': { status: 200,
// body: {...} } }`) or call `page.route(key, override)` later; neither touches fake-backend.ts. A block
// frame's call goes in `block`, or `page.setBlock(call)` later.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { guestFramePolicy } from '@openchamber/sdk';
import { build } from 'esbuild';

import { parseSystemQuestions } from '../../../src/shared/agent/system-questions.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outDir = path.resolve(root, outIndex >= 0 ? (args[outIndex + 1] ?? '') : 'documentation/pages/img');
const filter = new RegExp(args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--out') ?? '.');
mkdirSync(outDir, { recursive: true });

const chromePath = [
  process.env.DC_TEST_CHROME,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((candidate) => candidate && existsSync(candidate));
if (!chromePath) throw new Error('No Chrome or Edge found; set DC_TEST_CHROME.');

// ---------------------------------------------------------------- harness bundle (same bridge as scripts/build.mjs)

const browser = { bundle: true, format: 'iife', platform: 'browser', target: ['es2020'], write: false, logLevel: 'warning', legalComments: 'none' };
const bridge = (await build({ ...browser, entryPoints: [path.join(root, 'src', 'guest', 'bridge', 'bridge.ts')], minify: true })).outputFiles[0].text;
// The blocks bundle has the interview questions baked in, as the real build does (scripts/build.mjs 10c).
const systemQuestions = parseSystemQuestions(readFileSync(path.join(root, 'rules', 'SYSTEM-QUESTIONS.md'), 'utf8'));
// Per-run secret for the live proxy below: baked into the harness bundle (fake-host.ts sends it), so only code of the
// harness's own UI can use /live/*, not a script in a design frame or another tab that guesses the port.
const liveSecret = randomBytes(24).toString('hex');
// What scripts/build.mjs reads from the manifest (whether the panel opens on the phone), so the harness copy matches.
const panelMobile = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).openchamber?.contributes?.panel?.mobile === true;
const define = { __DC_BRIDGE__: JSON.stringify(bridge), __DC_SYSTEM_QUESTIONS__: JSON.stringify(systemQuestions), __DC_LIVE_SECRET__: JSON.stringify(liveSecret), __DC_PANEL_MOBILE__: JSON.stringify(panelMobile) };
const harnessJs = (await build({ ...browser, entryPoints: [path.join(here, 'fake-main.ts')], define })).outputFiles[0].text;

// A frame's real entry point, with `@openchamber/sdk` swapped for fake-sdk.ts (the real SDK with
// `connectHost` backed by the fake service). Only the exact package name is swapped, never `/ui`.
const fakeSdkPath = path.join(here, 'fake-sdk.ts');
const fakeSdk = {
  name: 'fake-connect-host',
  setup: (b) => b.onResolve({ filter: /^@openchamber\/sdk$/ }, (args) => (args.importer === fakeSdkPath ? undefined : { path: fakeSdkPath })),
};
const frameJs = async (entry) => (await build({ ...browser, entryPoints: [entry], define, plugins: [fakeSdk] })).outputFiles[0].text;
const frames = {
  '/status/main.js': await frameJs(path.join(root, 'src', 'ui', 'status', 'main.ts')),
  '/blocks/main.js': await frameJs(path.join(root, 'src', 'ui', 'blocks', 'main.ts')),
  '/attach/main.js': await frameJs(path.join(root, 'src', 'ui', 'attach', 'main.ts')),
  '/probe/main.js': await frameJs(path.join(here, 'probe-frame.ts')),
};

// ---------------------------------------------------------------- static server

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
// `?live=1` pages (README screenshots): /live/* goes to the real built service named by DC_LIVE_PORT and DC_LIVE_TOKEN,
// with the token added here so the page never holds it. Without those variables nothing is proxied. The service trusts
// the token alone, so a request is forwarded only with this run's secret in `x-dc-live` (compared in constant time):
// a cross-origin caller cannot send that header without a preflight, which is refused here, and cannot read it.
const liveAllowed = (request) => {
  const given = Buffer.from(String(request.headers['x-dc-live'] ?? ''));
  const want = Buffer.from(liveSecret);
  return given.length === want.length && timingSafeEqual(given, want);
};
const liveProxy = async (request, response, url) => {
  const port = process.env.DC_LIVE_PORT;
  const token = process.env.DC_LIVE_TOKEN;
  if (!port || !token) {
    response.writeHead(404).end();
    return;
  }
  if (!liveAllowed(request)) {
    response.writeHead(403).end();
    return;
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  try {
    const upstream = await fetch(`http://127.0.0.1:${port}/${url.pathname.slice('/live/'.length)}${url.search}`, {
      method: request.method,
      headers: { authorization: `Bearer ${token}`, ...(body.length ? { 'content-type': 'application/json' } : {}) },
      ...(body.length ? { body } : {}),
    });
    const type = upstream.headers.get('content-type') ?? 'application/json';
    let answer = Buffer.from(await upstream.arrayBuffer());
    // DC_LIVE_REWRITE: {"<scratch path>": "<what a screenshot shows instead>"}, so a README picture shows no machine paths.
    if (process.env.DC_LIVE_REWRITE && /json|text/.test(type)) {
      let text = answer.toString('utf8');
      for (const [from, to] of Object.entries(JSON.parse(process.env.DC_LIVE_REWRITE))) text = text.split(from).join(to);
      answer = Buffer.from(text, 'utf8');
    }
    response.writeHead(upstream.status, { 'content-type': type, 'cache-control': 'no-store' }).end(answer);
  } catch {
    response.writeHead(502).end();
  }
};
const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://x');
  if (url.pathname.startsWith('/live/')) {
    void liveProxy(request, response, url);
    return;
  }
  let file;
  const script = url.pathname === '/panel/main.js' ? harnessJs : frames[url.pathname];
  if (script !== undefined) {
    response.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' }).end(script);
    return;
  }
  if (url.pathname === '/host.html') file = path.join(here, 'host.html');
  else if (url.pathname === '/probe/index.html') file = path.join(here, 'probe.html');
  else if (/^\/(panel|status|blocks|attach)\//.test(url.pathname)) file = path.join(root, 'dist', url.pathname);
  else {
    response.writeHead(404).end();
    return;
  }
  // Read first: a missing file answers 404 instead of throwing after the 200 headers went out (which crashed the run).
  let body;
  try {
    body = readFileSync(file);
  } catch {
    response.writeHead(404).end();
    return;
  }
  // ?frames=no-blob: the frame's own page forbids `blob:` and `data:` child frames, as the Android app's WebView does in
  // effect (issue #54): such a frame fires `load` and never runs its script. A srcdoc frame is not a `frame-src` matter.
  const noBlob = url.pathname === '/panel/index.html' && url.searchParams.get('frames') === 'no-blob';
  // DC_GUEST_CSP=1: the panel's document gets the policy OpenChamber gives a guest frame, which every design frame inside inherits (plus the live proxy, which stands for the host bridge).
  const policy = process.env.DC_GUEST_CSP === '1' && url.pathname === '/panel/index.html' ? { 'content-security-policy': guestFramePolicy(`${base}/live/`) } : {};
  const csp = noBlob ? { 'content-security-policy': "frame-src 'self'" } : policy;
  response.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...csp }).end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- chrome + CDP

const profile = path.join(tmpdir(), `dc-visual-${process.pid}`);
// Port 0 lets Chrome pick a free port itself (two runs never drive each other's browser); it reports the port in
// `<profile>/DevToolsActivePort`, first line. A stale file from an earlier run that had this pid is removed first.
const portFile = path.join(profile, 'DevToolsActivePort');
rmSync(portFile, { force: true });
const chrome = spawn(chromePath, [`--remote-debugging-port=0`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
// However the run ends (a crash while Chrome starts, Ctrl+C, the normal path), the browser must not outlive it: a headless Chrome
// left running keeps this process's event loop alive (the child handle) and leaks a browser per run.
process.on('exit', () => chrome.kill('SIGKILL'));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (fn, what, timeout = 15000) => {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${what}`);
    await sleep(60);
  }
};

const debugPort = await until(() => {
  try {
    const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null; // Chrome has not written it yet
  }
}, 'Chrome to report its debugging port', 20000);
await until(async () => {
  try {
    return await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  } catch {
    return null;
  }
}, 'Chrome to start', 20000);

const problems = [];
// Pages still open: a scenario that throws never reaches its own close(), and a leaked tab keeps its timers and
// renderer running, which starves the pages of every later scenario (boards that never leave idle).
const openPages = new Set();

// `routes`: route answers in place from the first request (see the header). `storage`: values the
// host's storage starts with. `block`: the call a block frame draws. `entry: 'probe'`: the harness probe frame. `mount`: the selector that says the frame drew.
// `device`: `ready.device` as a phone or tablet host sends it (see PHONE); a coarse pointer also turns on touch.
const openPage = async ({ width, height, surface, theme, label, query = '', routes = null, block = null, entry = null, mount = null, storage = null, device = null }) => {
  const extra = `${device ? `&device=${encodeURIComponent(JSON.stringify(device))}` : ''}${storage ? `&storage=${encodeURIComponent(JSON.stringify(storage))}` : ''}${routes ? `&routes=${encodeURIComponent(JSON.stringify(routes))}` : ''}${block ? `&block=${encodeURIComponent(JSON.stringify(block))}` : ''}${entry ? `&entry=${entry}` : ''}`;
  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let seq = 0;
  const waiting = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message}`));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      problems.push(`[${label}] exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push(`[${label}] console.error: ${message.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400)}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      seq += 1;
      waiting.set(seq, { resolve, reject });
      socket.send(JSON.stringify({ id: seq, method, params }));
    });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.bringToFront');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (device?.pointer === 'coarse') await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url: `${base}/host.html?surface=${surface}&theme=${theme}${query}${extra}` });

  // Run `code` inside the guest document. `doc` and `win` are the guest's document and window.
  const guest = async (code) => {
    const result = await send('Runtime.evaluate', {
      expression: `(() => { const g = document.getElementById('g'); const win = g && g.contentWindow; const doc = win && win.document; if (!doc || !doc.body) return null; ${code} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(`guest eval failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}\n${code}`);
    return result.result.value;
  };
  const host = async (code) => (await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })).result.value;

  const rect = (selector, nth = 0, text = null) =>
    guest(`
      const nodes = [...doc.querySelectorAll(${JSON.stringify(selector)})].filter((n) => n.offsetParent !== null || n.getClientRects().length);
      const list = ${JSON.stringify(text)} === null ? nodes : nodes.filter((n) => (n.textContent || '').trim().includes(${JSON.stringify(text)}) || (n.getAttribute('aria-label') || '').includes(${JSON.stringify(text)}));
      const el = list[${nth}];
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };`);

  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const api = {
    send,
    guest,
    host,
    rect,
    async settle(ms = 350) {
      await sleep(ms);
    },
    async waitFor(code, what, timeout) {
      const value = await until(() => guest(code).catch(() => null), what ?? code, timeout);
      await api.landed();
      return value;
    },
    /**
     * Wait (a second at most) for the interface's opening and closing motion to end (components/motion.ts): what a
     * scenario measures or looks for next is then what is there to stay, without the inert copy of what just closed.
     */
    landed: () =>
      until(() => guest('return !doc.querySelector("[data-dc-ghost], [data-dc-motion]")').catch(() => null), 'the motion to end', 1000).catch(() => undefined),
    /**
     * Do `action`, then wait up to `wait` ms for `condition` (an async boolean) to hold; do it again, up to `attempts` times.
     * For synthesized input a loaded browser drops or lands on a node that was just replaced (headless Chrome loses a key or a
     * click about one run in three when two runs share the machine). Only for actions that are safe to repeat; true when it took.
     */
    async retry(action, condition, what, { attempts = 4, wait = 2000 } = {}) {
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        await action();
        if (await until(async () => (await condition().catch(() => false)) || null, what, wait).then(() => true, () => false)) return true;
      }
      return false;
    },
    async move(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    },
    /** Press at one point, move there in `steps`, let go: a drag the page sees as pointer events (a resize handle). */
    async drag(x0, y0, x1, y1, { steps = 6, shift = false } = {}) {
      const modifiers = shift ? 8 : 0;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1, modifiers });
      for (let step = 1; step <= steps; step += 1) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * step) / steps, y: y0 + ((y1 - y0) * step) / steps, button: 'left', buttons: 1, modifiers });
        await sleep(30);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1, modifiers });
      await sleep(120);
    },
    async clickAt(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await mouse('mousePressed', x, y);
      await mouse('mouseReleased', x, y);
    },
    /** A finger: a real touch start and end at one point (touch emulation is on for a coarse `device`), as a phone sends it. */
    async tap(x, y) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }] });
      await sleep(40);
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    async click(selector, opts = {}) {
      let r = await until(() => rect(selector, opts.nth ?? 0, opts.text ?? null), `element ${selector}${opts.text ? ` "${opts.text}"` : ''}`);
      // Click where the element has stopped: a list still filling in, a thumbnail changing a row's height or a sheet sliding in
      // moves it between measuring and pressing, and the press then lands on its neighbour (a loaded run opened the wrong design).
      for (let tries = 0; tries < 20; tries += 1) {
        await sleep(40);
        const again = await rect(selector, opts.nth ?? 0, opts.text ?? null);
        if (again === null) continue;
        const still = Math.abs(again.x - r.x) < 0.5 && Math.abs(again.y - r.y) < 0.5 && Math.abs(again.w - r.w) < 0.5 && Math.abs(again.h - r.h) < 0.5;
        r = again;
        if (still) break;
      }
      const x = r.x + (opts.dx ?? r.w / 2);
      const y = r.y + (opts.dy ?? r.h / 2);
      await api.dismissToastsAt(x, y);
      await api.clickAt(x, y);
      await sleep(opts.wait ?? 120);
      await api.landed();
    },
    /** The mock host's toasts sit over the frame's bottom right for 4 s; one left over from the last step must not swallow a click or sit in a picture. Harness only: the product keeps its toasts. */
    dismissToasts: () => host(`document.getElementById('toasts')?.replaceChildren()`),
    /** Drop only the toasts that cover this point (the frame's own coordinates are the page's). */
    dismissToastsAt: (x, y) =>
      host(`for (const n of [...document.querySelectorAll('#toasts .toast')]) { const b = n.getBoundingClientRect(); if (${x} >= b.left && ${x} <= b.right && ${y} >= b.top && ${y} <= b.bottom) n.remove(); }`),
    async hover(selector, opts = {}) {
      const r = await until(() => rect(selector, opts.nth ?? 0, opts.text ?? null), `element ${selector}`);
      await api.move(r.x + r.w / 2, r.y + r.h / 2);
      await sleep(120);
    },
    /** The ask box is shut until asked for: press this view's Ask button (the toolbar's, the header's or the small one), unless it is open already. */
    async openAsk() {
      if (await guest('return [...doc.querySelectorAll(".dc-ask:not([data-dc-ghost])")].some((n) => !n.hidden)')) return;
      const button = await until(() => guest('return [".dc-wb-ask", ".dc-syspg-askbtn", ".dc-ask-launch"].find((s) => [...doc.querySelectorAll(s)].some((n) => n.getClientRects().length > 0)) ?? null'), 'an Ask button');
      await api.click(button);
      await until(() => guest('return doc.activeElement?.classList.contains("dc-ask-input") || doc.querySelector(".dc-ask-input")?.disabled === true'), 'the ask box to open');
    },
    async type(selector, text) {
      await guest(`const el = doc.querySelector(${JSON.stringify(selector)}); el.focus(); if (el.select) el.select();`);
      await send('Input.insertText', { text });
      await sleep(80);
    },
    // Headless Chrome drops guest focus after a synthesized key, so a keyboard test names the element to refocus first.
    async key(key, { code = key, shift = false, ctrl = false, alt = false, focus = null } = {}) {
      if (focus) await guest(`doc.querySelector(${JSON.stringify(focus)}).focus()`);
      const modifiers = (shift ? 8 : 0) | (ctrl ? 2 : 0) | (alt ? 1 : 0);
      const text = key.length === 1 ? key : undefined;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, text, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Escape: 27, Enter: 13, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38, Tab: 9, PageUp: 33, PageDown: 34, End: 35, Home: 36 }[key] });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
      await sleep(80);
      await api.landed();
    },
    async wheel(x, y, deltaX, deltaY, { ctrl = false } = {}) {
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers: ctrl ? 2 : 0 });
      await sleep(120);
    },
    /** Answer a route yourself from now on (`override` per `RouteOverride` in fake-transport.ts); `null` goes back to the fake backend. */
    route: (key, override) => host(`window.frames[0].__dcFake.route(${JSON.stringify(key)}, ${JSON.stringify(override)})`),
    clearRoutes: () => host('window.frames[0].__dcFake.clearRoutes()'),
    /** How many requests a route has had since the page opened. */
    routeHits: (key) => host(`window.frames[0].__dcFake.routeHits(${JSON.stringify(key)})`),
    /** The parsed body of a route's latest request (or null). */
    routeLastBody: (key) => host(`window.frames[0].__dcFake.routeLastBody(${JSON.stringify(key)})`),
    /** A block frame's new call (or `null`), as the host sends it. */
    setBlock: (call) => host(`window.__host.setBlock(${JSON.stringify(call)})`),
    async shot(name) {
      await api.dismissToasts();
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(outDir, `${name}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      console.log(`  saved ${path.relative(root, file)}`);
    },
    async close() {
      openPages.delete(api);
      socket.close();
      await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`).catch(() => undefined);
    },
  };
  openPages.add(api);
  const mounted = mount ?? (surface === 'status' || surface === 'block' ? '#root' : '.dc-app');
  // A status or block frame's `#root` is in its HTML before its script has run: wait for the fake the script installs
  // too, or a scenario's first `host` call can fail without a word.
  const scripted = mount === null && (surface === 'status' || surface === 'block') ? '!!win.__dcFake && ' : '';
  await api.waitFor(`return ${scripted}!!doc.querySelector(${JSON.stringify(mounted)})`, 'the app to mount');
  return api;
};

// ---------------------------------------------------------------- scenarios

const check = (condition, message) => {
  if (!condition) {
    problems.push(`ASSERT: ${message}`);
    console.log(`  ✗ ${message}`);
  } else console.log(`  ✓ ${message}`);
};

// A check about a state the page is still reaching (a click just went in, a timer, a reload): it waits for the
// condition up to `timeout`, so a loaded machine only makes it slower, never red. A negative check ("it is gone")
// passes the moment the condition holds; a wrong state still fails once the time is up.
const checkSoon = async (fn, message, timeout = 8000) => {
  const held = await until(async () => (await fn().catch(() => false)) || null, message, timeout).then(() => true, () => false);
  check(held, message);
};

const listReady = (p) => p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 5', 'the list rows');
const thumbsReady = (p) => p.waitFor('const t = [...doc.querySelectorAll(".dc-thumb")]; return t.length > 0 && t.every((n) => n.dataset.state !== "loading")', 'thumbnails', 20000).catch(() => undefined);
const wallReady = (p, n = 1) =>
  p.waitFor(`return doc.querySelectorAll('.dc-board[data-state="ready"]').length >= ${n}`, 'artboards to render', 20000).catch(async (error) => {
    console.log('  state:', await p.guest('return JSON.stringify({ title: doc.querySelector(".dc-title-text, .dc-title-input")?.textContent || doc.querySelector(".dc-title-input")?.value, app: doc.querySelector(".dc-app")?.innerHTML.slice(0, 300), sheets: [...doc.querySelectorAll(".dc-sheet")].map((n) => n.dataset.variant + ":" + n.querySelector(".dc-sheet-title")?.textContent), active: doc.activeElement?.outerHTML.slice(0, 120), boards: [...doc.querySelectorAll(".dc-board")].map((b) => b.dataset.state) })'));
    throw error;
  });
// The UI writes curly apostrophes; a scenario compares against the straight ones it is easier to type.
const straight = (value) => (typeof value === 'string' ? value.replace(/[\u2018\u2019]/g, "'") : value);
const menuItem = (p, text) => p.click('.dc-popup [role="menuitem"]', { text });
const scaleLabel = (p) => p.guest('return doc.querySelector(".dc-zoom-label")?.textContent?.trim() ?? null');

const railScenario = async (width, theme) => {
  const tag = `rail-${width}-${theme}`;
  const p = await openPage({ width, height: 780, surface: 'panel', theme, label: tag });
  console.log(`${tag}`);
  await listReady(p);
  await thumbsReady(p);
  await p.settle(300);
  check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth'), `${tag}: no horizontal overflow in the list`);
  await p.shot(`${tag}-1-list`);

  // The Type select lives in Filters on the rail (Phase 4 V1).
  const selectedType = () => p.guest('return doc.querySelector(".dc-type-select button")?.getAttribute("aria-label") ?? null');
  const rowCount = () => p.guest('return doc.querySelectorAll(".dc-row[data-slug]").length');
  const pickType = async (text) => {
    await p.click('.dc-type-select button');
    await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
    await p.click('.oc-sdk-popup [role=option]', { text });
    await p.settle(250);
  };
  const allRows = await rowCount();
  await p.click('.dc-filters-btn');
  await p.waitFor('return doc.querySelector(".dc-rail-filter-area")?.hidden === false', 'the Filters area');
  await pickType('Canvases');
  await checkSoon(async () => (await selectedType()) === 'Type: Canvases', `${tag}: choosing Canvases selects it`);
  await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-row[data-slug]")].every((n) => n.querySelector(".dc-row-meta")?.textContent.startsWith("Canvas"))'), `${tag}: Canvases lists only canvases`);
  await pickType('All types');
  await checkSoon(async () => (await selectedType()) === 'Type: All types' && (await rowCount()) === allRows, `${tag}: All types goes back to all designs`);
  await p.click('.dc-filters-btn');
  await p.settle(200);

  await p.hover('.dc-row[data-slug="coffee-subscription"]');
  await p.click('.dc-row[data-slug="coffee-subscription"] .dc-iconbtn');
  await p.shot(`${tag}-2-row-menu`);
  await p.key('Escape');

  await p.click('.dc-rail-head .oc-sdk-btn', { text: 'New' });
  await menuItem(p, 'Canvas');
  await p.waitFor('return !!doc.querySelector(".dc-sheet[data-variant=dialog] textarea")', 'the New dialog');
  await p.type('.dc-sheet textarea', 'A pricing page for a coffee subscription, laptop and phone');
  await p.settle(300);
  await p.shot(`${tag}-3-new-dialog`);
  await p.key('Escape');

  await p.click('.dc-rail-head .dc-iconbtn[aria-label="Settings"]');
  await p.waitFor('return !!doc.querySelector(".dc-settings .dc-code")', 'settings');
  await p.settle(300);
  await p.shot(`${tag}-4-settings`);
  await p.guest('doc.querySelector(".dc-sheet-body").scrollTop = 9999');
  await p.shot(`${tag}-4b-settings-bottom`);
  await p.key('Escape');

  await p.click('.dc-row[data-slug="coffee-subscription"] .dc-row-main');
  await wallReady(p, 2);
  await p.settle(500);
  await p.shot(`${tag}-5-viewer-canvas`);

  await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="More actions"]');
  await p.shot(`${tag}-6-viewer-menu`);
  await p.key('Escape');
  await p.click('.dc-toolbar-compact .dc-comments-chip');
  await p.waitFor('return !!doc.querySelector(".dc-comment")', 'comments');
  await p.settle(200);
  await p.shot(`${tag}-7-comments`);
  await p.key('Escape');

  await p.click('.dc-toolbar-compact .dc-versions-btn');
  await p.waitFor('return !!doc.querySelector(".dc-version")', 'versions');
  await p.settle(200);
  await p.shot(`${tag}-8-versions`);
  await p.key('Escape');

  await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]');
  await p.click('.dc-row[data-slug="northwind-pricing"] .dc-row-main');
  await wallReady(p, 1);
  await p.settle(600);
  await p.shot(`${tag}-9-viewer-artifact`);

  // Remote-files banner: Hide puts it away, and reopening the design keeps it hidden.
  await p.waitFor('return !!doc.querySelector(".dc-remote")', 'remote banner');
  await p.click('.dc-remote .oc-sdk-btn', { text: 'Hide' });
  await p.waitFor('return !doc.querySelector(".dc-remote")', 'remote banner hidden');
  await p.settle(300);
  await p.shot(`${tag}-9b-viewer-remote-hidden`);
  await p.click('.dc-toolbar-compact .dc-iconbtn[aria-label="Back to designs"]');
  await p.click('.dc-row[data-slug="northwind-pricing"] .dc-row-main');
  await wallReady(p, 1);
  await p.settle(600);
  check(!(await p.guest('return !!doc.querySelector(".dc-remote")')), `${tag}: remote banner stays hidden after reopening the design`);
  await p.close();
};

const pageScenario = async (width, theme) => {
  const tag = `page-${width}-${theme}`;
  const p = await openPage({ width, height: 900, surface: 'page', theme, label: tag });
  console.log(`${tag}`);
  await listReady(p);
  await thumbsReady(p);
  await p.settle(400);
  await p.shot(`${tag}-1-library`);

  // canvas wall
  await p.click('.dc-card[data-slug="coffee-subscription"] .dc-card-main');
  await wallReady(p, 6);
  await p.settle(700);
  await p.shot(`${tag}-2-wall`);

  // zoom around the cursor: the world point under the cursor must not move.
  const before = await scaleLabel(p);
  await p.wheel(700, 450, 0, -300, { ctrl: true });
  const after = await scaleLabel(p);
  check(before !== after, `${tag}: ctrl+wheel zooms (${before} → ${after})`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.wheel(500, 400, 0, 200);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.key('1', { code: 'Digit1', shift: true });

  // edit: hover outline + composer
  await p.guest('doc.querySelector(".dc-wall").focus()');
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  const zoomTarget = await p.rect('.dc-board[data-board="home@laptop"]');
  // zoom in on the home laptop board (about 2×) to make hover targets comfortable.
  await p.wheel(zoomTarget.x + zoomTarget.w / 2, zoomTarget.y + zoomTarget.h / 2, 0, -130, { ctrl: true });
  await p.settle(500);
  const home = await p.rect('.dc-board[data-board="home@laptop"]');
  await p.move(home.x + home.w * 0.2, home.y + home.h * 0.22);
  await checkSoon(() => p.guest('const h = doc.querySelector(".dc-board[data-board=\\"home@laptop\\"] .dc-hover"); return !!h && !h.hidden'), `${tag}: Edit mode outlines the element under the cursor`);
  await p.shot(`${tag}-3-hover`);
  await p.clickAt(home.x + home.w * 0.2, home.y + home.h * 0.22);
  await p.waitFor('return !!doc.querySelector(".dc-composer")', 'the comment composer');
  await p.type('.dc-composer textarea', 'Make this headline shorter');
  await p.settle(200);
  await p.shot(`${tag}-4-composer`);
  await p.key('Enter', { ctrl: true });
  await p.waitFor('return !doc.querySelector(".dc-composer")', 'composer to close');
  await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-board[data-board=\\"home@laptop\\"] .dc-pin:not(.dc-temp-pin)").length')) >= 3, `${tag}: the new comment appears as a pin`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
  await p.settle(400);
  await p.shot(`${tag}-5-pins`);

  // zoomed far out, pins that would overlap fold into one count badge; a click zooms in on them.
  await p.guest('doc.querySelector(".dc-wall").focus()');
  for (let i = 0; i < 6; i += 1) await p.key('-', { focus: '.dc-wall' });
  await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-pin-cluster").length')) > 0, `${tag}: overlapping pins fold into a count when zoomed far out`);
  check(await p.guest('const pins = [...doc.querySelectorAll(".dc-board-overlay[data-pins=shown] .dc-pin")].filter((n) => !n.hidden).map((n) => n.getBoundingClientRect()); return pins.every((a, i) => pins.every((b, j) => i === j || Math.hypot(a.x - b.x, a.y - b.y) >= Math.min(a.width, b.width) - 1))'), `${tag}: no two visible pins overlap`);
  await p.shot(`${tag}-5b-pins-clustered`);
  const zoomedOut = await scaleLabel(p);
  await p.click('.dc-pin-cluster');
  await checkSoon(async () => (await scaleLabel(p)) !== zoomedOut, `${tag}: clicking a count zooms in (from ${zoomedOut})`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });

  // thread popover
  await p.click('.dc-board[data-board="home@laptop"] .dc-pin:not(.dc-temp-pin)');
  await p.waitFor('return !!doc.querySelector(".dc-thread")', 'the thread popover');
  await p.shot(`${tag}-6-thread`);
  await p.key('Escape');

  // comments drawer
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Comments' });
  await p.waitFor('return !!doc.querySelector(".dc-comment")', 'comments drawer');
  await p.settle(300);
  await p.shot(`${tag}-7-comments`);
  await p.click('.dc-comments-tabs [role=tab]', { text: 'Sent' });
  await p.settle(150);
  await p.shot(`${tag}-7b-comments-sent`);
  await p.click('.dc-comments-tabs [role=tab]', { text: 'Open' });

  // versions: view + compare
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Versions' });
  await p.waitFor('return !!doc.querySelector(".dc-version")', 'versions drawer');
  await p.settle(200);
  await p.click('.dc-version .oc-sdk-btn', { text: 'Compare', nth: 2 });
  await p.waitFor('return !!doc.querySelector(".dc-viewing")', 'the viewing banner');
  await wallReady(p, 6);
  await p.settle(900);
  await p.shot(`${tag}-8-versions-compare`);
  await p.click('.dc-viewing .oc-sdk-btn', { text: 'Back to current' });
  await p.settle(500);

  // play mode
  await p.click('.dc-toolbar [role=tab]', { text: 'Play' });
  await p.settle(500);
  await p.shot(`${tag}-9-play`);
  await p.click('.dc-toolbar [role=tab]', { text: 'Edit' });

  // library back, artifact viewer
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });
  await p.click('.dc-card[data-slug="northwind-pricing"] .dc-card-main');
  await wallReady(p, 1);
  await p.settle(700);
  await p.shot(`${tag}-10-artifact`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Export' });
  await p.shot(`${tag}-11-artifact-export-menu`);
  await menuItem(p, 'Export ZIP');
  await p.waitFor('return !!doc.querySelector(".dc-notices .oc-sdk-banner")', 'export notice');
  await checkSoon(async () => (await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('Saved to'), `${tag}: export toast with the saved path`);
  await p.shot(`${tag}-12-artifact-exported`);
  await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Library' });

  // settings sheet (the gear icon button, Phase 2.6 L1a)
  await p.click('.dc-library-bar .dc-iconbtn[aria-label="Settings"]');
  await p.waitFor('return !!doc.querySelector(".dc-settings .dc-code")', 'settings');
  await p.settle(300);
  await p.shot(`${tag}-13-settings`);
  await p.key('Escape');
  await p.close();
};

// Keyboard paths of the wall and live refresh while the agent writes files.
const keyboardAndLive = async () => {
  const tag = 'page-1400-dark-live';
  const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag });
  console.log(tag);
  await listReady(p);
  await thumbsReady(p);
  check(await p.guest('return !!doc.querySelector(".dc-card[data-slug=\\"onboarding-flow\\"] .dc-card-overlay")'), `${tag}: a pending design shows "Waiting for agent"`);
  await p.click('.dc-card[data-slug="onboarding-flow"] .dc-card-main');
  await p.waitFor('return doc.querySelectorAll(".dc-board[data-state=\\"missing\\"]").length >= 3', 'missing placeholders');
  await p.settle(300);
  await p.shot(`${tag}-1-not-written`);
  check(await p.guest('return !!doc.querySelector(".dc-placeholder-title")?.textContent.includes("isn’t written yet")'), `${tag}: an unwritten screen says so`);
  await p.host('window.frames[0].__dcFake.writePending()');
  await wallReady(p, 3);
  await p.settle(600);
  await p.shot(`${tag}-2-written`);

  // keyboard: focus the wall, zoom with +/-, pan with arrows, Shift+1 fits, H toggles the pan tool.
  await p.guest('doc.querySelector(".dc-wall").focus()');
  const label = () => scaleLabel(p);
  const first = await label();
  await p.key('+', { focus: '.dc-wall' });
  const zoomed = await label();
  check(first !== zoomed, `${tag}: "+" zooms in (${first} → ${zoomed})`);
  await p.key('-', { focus: '.dc-wall' });
  const transform = () => p.guest('return doc.querySelector(".dc-wall-world").style.transform');
  const before = await transform();
  await p.key('ArrowRight', { focus: '.dc-wall' });
  check(before !== (await transform()), `${tag}: arrow keys pan the wall`);
  await p.key('h', { focus: '.dc-wall' });
  check((await p.guest('return doc.querySelector(".dc-wall").dataset.tool')) === 'pan', `${tag}: H switches to the pan tool`);
  await p.key('h', { focus: '.dc-wall' });
  await p.key('1', { code: 'Digit1', shift: true, focus: '.dc-wall' });
  await p.key('0', { code: 'Digit0', shift: true, focus: '.dc-wall' });
  check((await label()) === '100%', `${tag}: Shift+0 resets to 100%`);

  // drag-free zoom controls and viewport chips stay reachable by keyboard: Tab from the title reaches the mode tabs.
  await p.guest('doc.querySelector(".dc-title-input").focus()');
  await p.key('Tab');
  check(await p.guest('return doc.activeElement.closest(".dc-toolbar") !== null'), `${tag}: Tab moves through the toolbar`);

  // a viewport chip hides one column and keeps one visible.
  await p.click('.dc-chips .oc-sdk-btn', { text: 'Phone' });
  await p.settle(300);
  check((await p.guest('return doc.querySelectorAll(".dc-board:not(.dc-ghost)").length')) === 3, `${tag}: hiding Phone leaves the Laptop column`);
  await p.click('.dc-chips .oc-sdk-btn', { text: 'Laptop' });
  await p.settle(300);
  check((await p.guest('return doc.querySelectorAll(".dc-board:not(.dc-ghost)").length')) === 3, `${tag}: the last visible size cannot be hidden`);
  await p.close();
};

const themeSwitch = async () => {
  const tag = 'rail-360-themeswitch';
  const p = await openPage({ width: 360, height: 700, surface: 'panel', theme: 'dark', label: tag });
  console.log(tag);
  await listReady(p);
  const dark = await p.guest('return getComputedStyle(doc.body).backgroundColor');
  await p.host('window.__host.setTheme("light")');
  await checkSoon(async () => (await p.guest('return getComputedStyle(doc.body).backgroundColor')) !== dark, `${tag}: a theme switch repaints live (from ${dark})`);
  await p.close();
};

const emptyAndErrors = async () => {
  const tag = 'rail-320-dark-empty';
  const p = await openPage({ width: 320, height: 700, surface: 'panel', theme: 'dark', label: tag });
  console.log(tag);
  await listReady(p);
  await p.click('.dc-rail-head .dc-iconbtn[aria-label="Settings"]');
  await p.waitFor('return !!doc.querySelector(".dc-settings input")', 'settings');
  // The settings answer repaints the field when it lands; typing before that loses the text to the repaint.
  await p.settle(400);
  await p.type('.dc-settings input', 'relative/folder');
  await p.click('.dc-settings .oc-sdk-btn', { text: 'Apply folder' });
  await checkSoon(() => p.guest('return !!doc.querySelector(".dc-settings .oc-sdk-field-note")?.textContent?.includes("full path")'), `${tag}: invalid folder says what to do`);
  await p.shot(`${tag}-1-folder-invalid`);
  await p.type('.dc-settings input', 'D:\\Elsewhere\\Designs');
  await p.click('.dc-settings .oc-sdk-btn', { text: 'Apply folder' });
  await p.settle(900);
  await p.shot(`${tag}-2-folder-changed`);
  await p.key('Escape');
  await p.waitFor('return !!doc.querySelector(".dc-list-message")', 'the empty state');
  await p.settle(300);
  await p.shot(`${tag}-3-empty`);
  await p.close();
};

// A 390 x 844 phone: `openPage({ ...PHONE, surface, theme, label })`.
const PHONE = { width: 390, height: 844, device: { formFactor: 'phone', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 34, left: 0 }, keyboard: 0 } };

// What the scenario modules (test/ui/visual/scenarios) use.
// `debugPort`: a scenario that must look inside a sandboxed frame (its own process) attaches to that frame's DevTools target.
const helpers = { PHONE, straight, openPage, check, checkSoon, listReady, thumbsReady, wallReady, menuItem, scaleLabel, sleep, outDir, root, debugPort };

const plan = [];
for (const theme of ['dark', 'light']) {
  for (const width of [320, 480]) plan.push([`rail-${width}-${theme}`, () => railScenario(width, theme)]);
  plan.push([`page-1400-${theme}`, () => pageScenario(1400, theme)]);
}
plan.push(['rail-360-themeswitch', themeSwitch]);
plan.push(['page-1400-dark-live', keyboardAndLive]);
plan.push(['rail-320-dark-empty', emptyAndErrors]);
// Every scenarios/*.mjs runs, so a feature branch adds a file and edits nothing here.
const scenarioDir = path.join(here, 'scenarios');
for (const file of readdirSync(scenarioDir).filter((name) => name.endsWith('.mjs')).sort()) {
  const scenario = await import(pathToFileURL(path.join(scenarioDir, file)).href);
  plan.push([path.basename(file, '.mjs'), () => scenario.run(helpers)]);
}

let failed = false;
try {
  for (const [name, run] of plan) {
    if (!filter.test(name)) continue;
    try {
      await run();
    } catch (error) {
      failed = true;
      console.log(`  ✗ ${name} crashed: ${error.message}`);
      problems.push(`${name}: ${error.message}`);
    } finally {
      for (const page of [...openPages]) await page.close().catch(() => undefined);
    }
  }
} finally {
  // Ask Chrome to quit, give it a moment, then kill it; do not wait on the event loop to drain (an open DevTools socket or a
  // kept-alive connection can hold it open, which is how a finished run once hung until a timeout killed it).
  const gone = new Promise((resolve) => chrome.once('exit', resolve));
  chrome.kill();
  server.close();
  server.closeAllConnections();
  await Promise.race([gone, sleep(3000)]);
  chrome.kill('SIGKILL');
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Chrome may still hold the profile for a moment; it is a temp directory.
  }
}
if (problems.length > 0) {
  console.log(`\n${problems.length} problem(s):`);
  for (const problem of [...new Set(problems)]) console.log(`  - ${problem}`);
  process.exit(1);
}
if (failed) process.exit(1);
console.log('\nall visual checks passed');
// Exit explicitly: a stray handle must not keep a finished run alive.
process.exit(0);
