// E2E: a design's videos can be played in Play and Present and are left as written in Edit (documentation/features/
// hand-styling.md, phase-4-library-and-canvas-technical.md AD-H6). The real bridge in a blob frame inside a CSP'd,
// sandboxed guest page and a real WebM; the clicks, keys and touches on the player are real input over the DevTools protocol. Skips (reported) when no browser is installed.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { build, type BuildOptions } from 'esbuild';

import { openCdp } from '../../src/service/check/cdp.ts';
import type { BridgeMode } from '../../src/shared/bridge-protocol.ts';
import { chromeOrSkip, testBrowserFlags } from '../helpers/chrome-or-skip.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** OpenChamber's guest frame policy (sdk/src/frame-policy.ts), as in bridge.test.ts. */
const GUEST_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' 'self' data: blob:",
  "style-src 'unsafe-inline' 'self' data: blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "frame-src 'self' data: blob:",
  "object-src 'none'",
  "form-action 'none'",
].join('; ');

const TOP = `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body style="margin:0">
<iframe sandbox="allow-scripts" src="/guest/guest.html" style="position:absolute;left:0;top:0;width:700px;height:460px;border:0"></iframe>
<script>
window.__log = [];
addEventListener('message', (e) => { if (e.data && 'log' in e.data) window.__log.push(e.data.log); });
</script></body></html>`;

type Video = { controls: string | null; paused: boolean; muted: boolean; at: number };
type Answer = { test: string; id: number; videos: Record<string, Video>; count: number; withControls: number; longest: number };
type Entry = { frame?: string; key?: string; design?: Answer | string };

const bundle = async (): Promise<string> => {
  const common: BuildOptions & { write: false } = { bundle: true, format: 'iife', platform: 'browser', target: ['es2020'], write: false, logLevel: 'silent', legalComments: 'none' };
  const bridge = await build({ ...common, entryPoints: [path.join(ROOT, 'src', 'guest', 'bridge', 'bridge.ts')], minify: true });
  const bridgeText = bridge.outputFiles?.[0]?.text ?? '';
  assert.ok(bridgeText.length > 0 && !/<\/script/i.test(bridgeText));
  const clip = await readFile(path.join(ROOT, 'test', 'fixtures', 'media', 'chrome-recording-vp8.webm'));
  const page = await build({
    ...common,
    entryPoints: [path.join(ROOT, 'test', 'e2e', 'video-controls-page.ts')],
    define: { __DC_BRIDGE__: JSON.stringify(bridgeText), __CLIP__: JSON.stringify(`data:video/webm;base64,${clip.toString('base64')}`) },
  });
  return (page.outputFiles?.[0]?.text ?? '').replace(/<\/script/gi, '<\\/script');
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Stage = {
  load: (design: 'plain' | 'hostile' | 'many', mode: BridgeMode) => Promise<void>;
  mode: (mode: BridgeMode) => Promise<void>;
  /** What the design says about its videos, after running `run` in it. */
  ask: (run?: string) => Promise<Answer>;
  /** Ask until `check` holds. */
  until: (what: string, check: (answer: Answer) => boolean, ms?: number) => Promise<Answer>;
  log: () => Promise<Entry[]>;
  send: (method: string, params?: object) => Promise<unknown>;
  click: (x: number, y: number) => Promise<void>;
  /** The opening tag the bridge gives a comment on the part at this point. */
  tagAt: (x: number, y: number) => Promise<string>;
};

const withStage = async (t: TestContext, run: (stage: Stage) => Promise<void>): Promise<void> => {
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
  const profile = await mkdtemp(path.join(os.tmpdir(), 'dc-e2e-video-controls-'));
  let close: (() => Promise<void>) | null = null;
  try {
    const session = await openCdp(
      browser,
      ['--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--window-size=800,600', ...testBrowserFlags(), `--user-data-dir=${profile}`, 'about:blank'],
      { timeoutMs: 20_000 },
    );
    close = () => session.close();
    const { targetInfos } = await session.send<{ targetInfos: Array<{ targetId: string; type: string }> }>('Target.getTargets');
    const page = targetInfos.find((info) => info.type === 'page');
    assert.ok(page, 'a page target');
    const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    const send = <T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> => session.send<T>(method, params, { sessionId });
    const evaluate = async <T>(expression: string): Promise<T> => (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const log = async (): Promise<Entry[]> => (await evaluate<Entry[] | null>('window.__log || []')) ?? [];
    const command = (body: object): Promise<unknown> => evaluate(`document.querySelector('iframe').contentWindow.postMessage(${JSON.stringify(body)}, '*'), true`);
    const waitFor = async <T>(what: string, find: (entries: Entry[]) => T | undefined, ms: number): Promise<T> => {
      const until = Date.now() + ms;
      for (;;) {
        const entries = await log();
        const found = find(entries);
        if (found !== undefined) return found;
        if (Date.now() > until) assert.fail(`${what}: not seen in ${ms} ms. Log: ${JSON.stringify(entries.slice(-5))}`);
        await sleep(40);
      }
    };
    let asked = 0;
    const ask: Stage['ask'] = async (code) => {
      asked += 1;
      const id = asked;
      await command({ cmd: 'ask', id, run: code });
      return waitFor(`answer ${id}`, (entries) => entries.map((entry) => entry.design).find((one): one is Answer => typeof one === 'object' && one.id === id), 15_000);
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/top.html` });
    await waitFor('the guest page', (entries) => entries.find((entry) => entry.frame === 'guest'), 20_000);
    await run({
      load: async (design, mode) => {
        const from = (await log()).length;
        await command({ cmd: 'load', design, mode });
        await waitFor(`${design} is ready`, (entries) => entries.slice(from).find((entry) => entry.frame === 'ready'), 20_000);
      },
      mode: async (mode) => {
        await command({ cmd: 'mode', mode });
      },
      ask,
      until: async (what, check, ms = 5_000) => {
        const until = Date.now() + ms;
        for (;;) {
          const answer = await ask();
          if (check(answer)) return answer;
          if (Date.now() > until) assert.fail(`${what}: not so in ${ms} ms. Last: ${JSON.stringify(answer)}`);
          await sleep(60);
        }
      },
      log,
      send,
      tagAt: async (x, y) => {
        const from = (await log()).length;
        await command({ cmd: 'hit', x, y });
        return waitFor(`a hit at ${x}, ${y}`, (entries) => entries.slice(from).find((entry) => entry.frame === 'hit')?.key, 5_000);
      },
      click: async (x, y) => {
        for (const type of ['mousePressed', 'mouseReleased'] as const) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
      },
    });
  } finally {
    await close?.();
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
};

/** Long enough for a change that must NOT come. */
const QUIET_MS = 400;

test('video e2e: controls come in Play and Present, play the video, and go in Edit; written ones and background videos are left alone', { timeout: 90_000 }, async (t) => {
  await withStage(t, async (stage) => {
    await stage.load('plain', 'edit');
    await sleep(QUIET_MS);
    const edit = await stage.ask();
    assert.equal(edit.videos.plain?.controls, null, 'Edit: none added');
    assert.equal(edit.videos.written?.controls, '', 'Edit: the written ones stay');

    await stage.mode('play');
    const play = await stage.until('Play gives the video controls', (answer) => answer.videos.plain?.controls === '');
    assert.equal(play.videos.hero?.controls, null, 'a muted autoplay video is a moving background: no bar over it');
    assert.equal(play.videos.loud?.controls, '', 'an autoplay video with sound is held back by the browser, so it gets controls');

    // A real click on the play button at the left end of the bar, then Edit: the video the user started stops, the hero plays on.
    await sleep(300);
    await stage.click(44, 180);
    await stage.until('the video plays', (answer) => answer.videos.plain?.paused === false && answer.videos.plain.at > 0);
    await stage.mode('edit');
    const back = await stage.until('Edit takes them away', (answer) => answer.videos.plain?.controls === null && answer.videos.loud?.controls === null);
    assert.equal(back.videos.written?.controls, '', 'the written ones are not ours to take');
    assert.equal(back.videos.plain?.paused, true, 'a video started with our controls stops, since nothing is left to stop it with');
    assert.equal(back.videos.hero?.paused, false, 'the background video plays on');

    // Present by message, and a second round.
    await stage.mode('present');
    await stage.until('Present gives them again', (answer) => answer.videos.plain?.controls === '');
    // Play straight after Present is the same set, not a second one.
    await stage.mode('play');
    await sleep(QUIET_MS);
    await stage.mode('edit');
    await stage.until('and Edit takes them again', (answer) => answer.videos.plain?.controls === null);
  });
});

test('video e2e: a frame that starts in Play or Present, and videos the page adds, moves or changes itself', { timeout: 90_000 }, async (t) => {
  await withStage(t, async (stage) => {
    for (const mode of ['play', 'present'] as const) {
      await stage.load('plain', mode);
      await stage.until(`a frame that starts in ${mode}`, (answer) => answer.videos.plain?.controls === '' && answer.videos.hero?.controls === null);
    }
    // Added after load, deep inside a new part; and one as a script writes a background video (properties, no attribute for muted).
    await stage.ask(`(function () {
      var box = document.createElement('section'); box.innerHTML = '<div><video id="late" muted></video></div>'; document.body.append(box);
      var bg = document.createElement('video'); bg.id = 'bg'; bg.autoplay = true; bg.muted = true; document.body.append(bg);
    })()`);
    await stage.until('a video added later', (answer) => answer.videos.late?.controls === '');
    assert.equal((await stage.ask()).videos.bg?.controls, null, 'muted as a property counts as muted');

    // The page takes ours off one, and writes its own on another: both are the page's from then on.
    await stage.ask(`document.getElementById('late').controls = false; document.getElementById('plain').controls = true; document.body.append(document.createElement('p'))`);
    await sleep(QUIET_MS);
    assert.equal((await stage.ask()).videos.late?.controls, null, 'never put back against the page');
    // A video taken out of the page does not keep ours.
    await stage.ask(`window.kept = document.getElementById('loud'); window.kept.remove()`);
    await stage.until('a removed video gives them back', (answer) => answer.videos.loud?.controls === null);
    await stage.ask(`document.body.append(window.kept); window.kept = null`);
    await stage.until('and gets them again when it returns', (answer) => answer.videos.loud?.controls === '');

    await stage.mode('edit');
    await stage.until('Edit', (answer) => answer.videos.loud?.controls === null);
    assert.equal((await stage.ask()).videos.plain?.controls, '', "the page's own controls stay");
    await stage.ask(`var v = document.createElement('video'); v.id = 'inedit'; document.body.append(v)`);
    await sleep(QUIET_MS);
    assert.equal((await stage.ask()).videos.inedit?.controls, null, 'a video added in Edit gets none');
  });
});

test('video e2e: a page that redefines what it can reach still gets and loses the controls, and 10,000 videos never hold it up', { timeout: 120_000 }, async (t) => {
  await withStage(t, async (stage) => {
    await stage.load('hostile', 'play');
    await stage.until('both videos', (answer) => answer.videos.first?.controls === '' && answer.videos.second?.controls === '');
    await stage.mode('edit');
    await stage.until('and back', (answer) => answer.videos.first?.controls === null && answer.videos.second?.controls === null);

    await stage.load('many', 'edit');
    await stage.ask('window.longest = 0');
    const started = Date.now();
    await stage.mode('play');
    const all = await stage.until('all 10,000', (answer) => answer.count === 10_000 && answer.withControls === 10_000, 60_000);
    const tookIn = Date.now() - started;
    // All at once held a page for seconds; a batch takes well under a tenth of one here. The bound leaves room for a slow machine.
    assert.ok(all.longest < 1_500, `the page was held up for ${Math.round(all.longest)} ms`);
    await stage.ask('window.longest = 0');
    const leaving = Date.now();
    await stage.mode('edit');
    const none = await stage.until('none left', (answer) => answer.withControls === 0, 30_000);
    t.diagnostic(`10,000 videos: in ${tookIn} ms (longest hold ${Math.round(all.longest)} ms), out ${Date.now() - leaving} ms (longest hold ${Math.round(none.longest)} ms)`);
  });
});

test('video e2e: in Present the stage keeps its keys and its page while the player is used', { timeout: 90_000 }, async (t) => {
  await withStage(t, async (stage) => {
    const stageHeard = async (from: number): Promise<string[]> => (await stage.log()).slice(from).flatMap((entry) => (entry.frame === 'key' || entry.frame === 'swipe' ? [`${entry.frame} ${entry.key ?? ''}`] : []));
    const press = async (key: string, code: number, text?: string): Promise<void> => {
      await stage.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
      await stage.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
      await sleep(150);
    };
    await stage.load('plain', 'present');
    await stage.until('controls', (answer) => answer.videos.plain?.controls === '');
    await sleep(300);

    // 1. After a mouse press on play and on pause, the arrows and Esc are the stage's again.
    const focusLeft = async (): Promise<boolean> => (await stage.ask(`window.longest = document.activeElement instanceof HTMLVideoElement ? 0 : 1`)).longest === 1;
    const waitForFocusLeft = async (): Promise<void> => {
      const deadline = Date.now() + 5_000;
      while (!(await focusLeft())) {
        if (Date.now() > deadline) assert.fail('the video kept the focus for 5 s');
        await sleep(40);
      }
    };
    for (const paused of [false, true]) {
      await stage.click(44, 180);
      await stage.until(paused ? 'it stops' : 'it plays', (answer) => answer.videos.plain?.paused === paused);
      await waitForFocusLeft();
      const from = (await stage.log()).length;
      await press('ArrowRight', 39);
      await press('Escape', 27);
      assert.deepEqual(await stageHeard(from), ['key ArrowRight', 'key Escape'], paused ? 'after pause' : 'after play');
    }

    // 2. From the keyboard: Tab to the player, Tab to its play button, Enter plays, Enter stops (the focus stayed).
    await stage.click(690, 455);
    await stage.ask(`document.getElementById('plain').focus()`);
    await press('Tab', 9);
    await press('Enter', 13, '\r');
    await stage.until('Enter plays it', (answer) => answer.videos.plain?.paused === false);
    await press('Enter', 13, '\r');
    await stage.until('Enter stops it', (answer) => answer.videos.plain?.paused === true);

    // 3. A finger: along the time bar it seeks, anywhere on the player it never swipes or navigates the page away, on the picture it swipes.
    await stage.click(690, 455);
    await stage.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const swipe = async (y: number): Promise<string[]> => {
      const from = (await stage.log()).length;
      await stage.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 60, y }] });
      for (let i = 1; i <= 8; i++) {
        await stage.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 60 + 25 * i, y }] });
        await sleep(10);
      }
      await stage.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(900);
      assert.ok((await stage.log().catch(() => [])).length > 0, `a drag at y ${y} left the page`);
      return stageHeard(from);
    };
    await stage.ask(`document.getElementById('plain').currentTime = 0`);
    assert.deepEqual(await swipe(204), [], "a drag along the time bar is the player's");
    assert.ok(((await stage.ask()).videos.plain?.at ?? 0) > 0.2, 'and it seeks');
    for (const y of [140, 180, 214]) assert.deepEqual(await swipe(y), [], `beside the time bar, y ${y}`);
    assert.deepEqual(await swipe(80), ['swipe previous'], 'a swipe on the picture still moves the stage');
  });
});

test("video e2e: a comment's tag has the controls the design wrote, never ours", { timeout: 90_000 }, async (t) => {
  await withStage(t, async (stage) => {
    for (const mode of ['present', 'play'] as const) {
      await stage.load('plain', mode);
      await stage.until('controls', (answer) => answer.videos.plain?.controls === '');
      // Without the clip's long address, so the tag is not cut before its last attribute (ours).
      await stage.ask(`document.getElementById('plain').removeAttribute('src')`);
      const ours = await stage.tagAt(180, 90);
      assert.match(ours, /^<video id="plain" muted playsinline loop /, `${mode}: the tag as the design wrote it`);
      assert.doesNotMatch(ours, / controls/, `${mode}: without ours`);
      assert.match(await stage.tagAt(520, 90), /^<video id="written" controls muted loop /, `${mode}: with the written ones`);
      // The page writes its own on the first video: they are the design's from then on.
      await stage.ask(`document.getElementById('plain').controls = true`);
      assert.match(await stage.tagAt(180, 90), / controls/, `${mode}: with the ones its script wrote`);
    }
  });
});

test('video e2e: a frame sent to Edit stops what the user started and whatever has sound, and leaves a muted background', { timeout: 90_000 }, async (t) => {
  await withStage(t, async (stage) => {
    await stage.load('plain', 'present');
    await stage.until('controls', (answer) => answer.videos.plain?.controls === '');
    // A second background, with written controls: still muted, so nothing is heard and it runs on.
    await stage.ask(`var bg = document.getElementById('hero').cloneNode(); bg.id = 'bg'; bg.controls = true; bg.muted = true; bg.style.top = '1000px'; document.body.append(bg); bg.play()`);
    await sleep(300);
    await stage.click(44, 180);
    await stage.click(384, 180);
    await stage.until('both play', (answer) => ['plain', 'written', 'hero', 'bg'].every((id) => answer.videos[id]?.paused === false));
    // Two the user never started with a player, each given its sound afterwards: one the design's script started, and a
    // background whose own "Sound on" button took the mute off. After the clicks, so the browser allows the sound.
    await stage.ask(`['scripted', 'sounded'].forEach(function (id) { var v = document.getElementById('hero').cloneNode(); v.id = id; if (id === 'scripted') v.removeAttribute('autoplay'); v.muted = true; v.style.top = '1400px'; document.body.append(v); v.play().then(function () { v.muted = false; }); })`);
    await sleep(QUIET_MS);
    await stage.until('both play with sound', (answer) => ['scripted', 'sounded'].every((id) => answer.videos[id]?.paused === false && answer.videos[id].muted === false));
    await stage.mode('edit');
    const away = await stage.until('ours are gone', (answer) => answer.videos.plain?.controls === null);
    assert.deepEqual(['plain', 'written', 'scripted', 'sounded', 'hero', 'bg'].map((id) => away.videos[id]?.paused), [true, true, true, true, false, false]);
    assert.equal(away.videos.written?.controls, '', 'the written ones stay');
    await stage.mode('present');
    await stage.until('back in Present', (answer) => answer.videos.plain?.controls === '');
  });
});

// ---- QA round, 2026-12-22 ----

test('video e2e QA: hostile and odd pages', { timeout: 120_000 }, async (t) => {
  await withStage(t, async (stage) => {
    await stage.load('plain', 'play');
    await stage.until('controls', (answer) => answer.videos.plain?.controls === '');
    // Shadow root, template, a child frame, no source, a broken source, controlslist, a poster; and an observer that takes every `controls` away.
    await stage.ask(`(function () {
      var room = document.createElement('div'); document.body.append(room);
      room.innerHTML = '<div id="host"></div><template id="tpl"><video id="intpl"></video></template><video id="nosrc"></video><video id="broken" src="nope.webm"></video><video id="listed" controlslist="nodownload" poster="data:," loop></video>';
      var shadow = document.getElementById('host').attachShadow({ mode: 'open' }); shadow.innerHTML = '<video></video>'; window.inShadow = shadow.firstChild;
    })()`);
    await stage.until('odd videos', (a) => a.videos.nosrc?.controls === '' && a.videos.broken?.controls === '' && a.videos.listed?.controls === '');
    await stage.ask(`window.kept = document.getElementById('tpl').content.firstChild`);
    assert.equal((await stage.ask()).videos.intpl?.controls, null, 'a template keeps its text');
    await stage.ask(`window.kept = window.inShadow; window.kept.id = 'shadow'`);
    assert.equal((await stage.ask()).videos.shadow?.controls, null, 'a shadow root is left alone (documented)');
    await stage.ask(`window.kept = null; window.fights = 0; new MutationObserver(function (list) { list.forEach(function (r) { if (r.target.hasAttribute('controls')) { window.fights += 1; r.target.removeAttribute('controls'); } }); }).observe(document, { attributes: true, subtree: true, attributeFilter: ['controls'] });
      for (var i = 0; i < 300; i++) { var v = document.createElement('video'); document.body.append(v); }
      var f = document.createElement('video'); f.id = 'fought'; document.body.append(f)`);
    await sleep(1500);
    const first = await stage.ask(`window.longest = window.fights`);
    await sleep(800);
    const second = await stage.ask(`window.longest = window.fights`);
    t.diagnostic(`fights ${first.longest} then ${second.longest}`);
    assert.equal(first.longest, second.longest, 'the two observers do not fight for ever');
    assert.equal(second.videos.fought?.controls, null);
    await stage.mode('edit');
    await sleep(300);
    // Redefined globals: the frame still answers and still takes its modes.
    await stage.load('plain', 'play');
    await stage.until('controls', (answer) => answer.videos.plain?.controls === '');
    await stage.ask(`window.HTMLVideoElement = undefined; document.querySelectorAll = document.querySelectorAll.bind(document); window.addEventListener = function () { throw new Error('x'); }; document.body.append(document.createElement('video'))`);
    await sleep(300);
    await stage.mode('edit');
    await stage.until('Edit after redefining', (answer) => answer.videos.plain?.controls === null);
    // Twenty switches in a row end as the last one says.
    for (const last of ['edit', 'play'] as const) {
      for (let i = 0; i < 20; i += 1) await stage.mode(i % 2 ? 'play' : 'edit');
      await stage.mode(last);
      await sleep(QUIET_MS);
      assert.equal((await stage.ask()).videos.plain?.controls, last === 'play' ? '' : null, `ends in ${last}`);
      if (last === 'edit') await stage.load('plain', 'edit');
    }
  });
});

test('video e2e QA: which presses on the player keep the keys from the stage', { timeout: 120_000 }, async (t) => {
  await withStage(t, async (stage) => {
    const press = async (key: string, code: number, text?: string): Promise<void> => {
      await stage.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
      await stage.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
      await sleep(150);
    };
    const keysHeard = async (): Promise<string> => {
      const from = (await stage.log()).length;
      await press('ArrowRight', 39);
      await press('Escape', 27);
      return (await stage.log()).slice(from).flatMap((e) => (e.frame === 'key' ? [e.key] : [])).join('+') || 'NOTHING';
    };
    const fresh = async (run?: string): Promise<void> => {
      await stage.load('plain', 'present');
      if (run) await stage.ask(run);
      await stage.until('controls', (answer) => answer.videos.plain?.controls === '');
      await sleep(400);
    };
    const said: Record<string, string> = {};
    await fresh(); await stage.click(180, 90); await sleep(300); said['press on the picture'] = await keysHeard();
    await fresh(); await stage.click(180, 204); await sleep(300); said['press on the time bar'] = await keysHeard();
    await fresh(); await stage.click(324, 180); await sleep(300); said['press on the menu button'] = await keysHeard(); said['  again'] = await keysHeard();
    await fresh(); await stage.click(264, 180); await sleep(300); said['press at the sound button'] = await keysHeard();
    await fresh(); await stage.click(294, 180); await sleep(300); said['press at full screen'] = await keysHeard();
    await fresh(`document.getElementById('plain').src = 'nope.webm'`); await stage.click(44, 180); await sleep(300); said['play on a broken source'] = await keysHeard();
    await fresh(`document.getElementById('plain').removeAttribute('src'); document.getElementById('plain').load()`); await stage.click(44, 180); await sleep(300); said['play on no source'] = await keysHeard();
    await fresh(); await stage.click(690, 455); await stage.ask(`document.getElementById('plain').focus()`); said['player focused itself'] = await keysHeard();
    await press('Tab', 9); await press('Enter', 13, '\r'); await stage.until('Enter plays', (a) => a.videos.plain?.paused === false); said['Tab to play, Enter'] = await keysHeard();
    for (let tabs = 1; tabs <= 8; tabs += 1) { await press('Tab', 9); said[`  then ${tabs} more Tab`] = await keysHeard(); }
    await fresh(); await stage.click(384, 180); await sleep(400); said['press play on a video with written controls (KI-260)'] = await keysHeard();
    for (const [what, heard] of Object.entries(said)) t.diagnostic(`${what}: ${heard}`);
    // The menu button, a press of Enter on the play button and written controls keep the keys: known, reported above, not asserted.
    for (const what of ['press on the picture', 'press on the time bar', 'play on a broken source', 'play on no source', 'player focused itself']) assert.equal(said[what], 'ArrowRight+Escape', what);

    // A video inside a link: the bar plays, or the link goes.
    await fresh(`(function () { var a = document.createElement('a'); a.href = 'two.html'; var v = document.getElementById('plain'); v.replaceWith(a); a.append(v); })()`);
    const from = (await stage.log()).length;
    await stage.click(44, 180); await sleep(400);
    assert.equal((await stage.ask()).videos.plain?.paused, false, 'the play button of a video in a link plays it');
    assert.deepEqual((await stage.log()).slice(from).filter((e) => e.frame === 'navigate'), [], 'and does not follow the link');
  });
});
