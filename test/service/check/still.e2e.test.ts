// A still picture must not catch an entrance half way (check/still.ts), in a real browser: a headline that
// fades in over 3 s is pictured faded in, and a page that redefines the animation API or keeps starting
// animations neither changes that nor holds the capture.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

import { checkBrowserArgs, launchOpenOptions, openCdp } from '../../../src/service/check/cdp.ts';
import { renderArtboards, type RenderDeps } from '../../../src/service/check/render.ts';
import { drivenShot } from '../../../src/service/thumbnail-shot.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';

const VIEWPORT = { id: 'laptop', label: 'Laptop', width: 800, height: 600 };

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Motion</title><style>
body{margin:0;background:#fff;color:#111;font:16px sans-serif}
@keyframes in{from{opacity:0}to{opacity:1}}
@keyframes pulse{from{opacity:.2}to{opacity:.4}}
@keyframes grow{from{width:0}to{width:200px}}
#css{opacity:0;animation:in 3s forwards}
#delayed{opacity:0;animation:in 1s 20s forwards}
#trans{opacity:0;transition:opacity 3s}
#waapi{opacity:0}
#loop{opacity:.8;animation:pulse 1s infinite}
#held{height:8px;background:#000;animation:grow 1s linear -.6s paused forwards}
#late{opacity:0;transition:opacity 3s;margin-top:1400px;height:100px}
</style></head><body>
<img name="getAnimations" alt=""><img name="querySelectorAll" alt=""><h1 id="css">Headline</h1><p id="delayed">Delayed</p><p id="trans">Transition</p><p id="waapi">Web animation</p><p id="loop">Loop</p><div id="held"></div><div id="shadow"></div><div id="late">Below the fold</div>
<script>
requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById('trans').style.opacity = '1'; }));
document.getElementById('waapi').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 3000, fill: 'forwards' });
const inside = document.createElement('p');
inside.textContent = 'In a shadow root';
inside.style.opacity = '0';
document.getElementById('shadow').attachShadow({ mode: 'open' }).append(inside);
inside.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 3000, fill: 'forwards' });
new IntersectionObserver((entries) => { for (const entry of entries) if (entry.isIntersecting) entry.target.style.opacity = '1'; }).observe(document.getElementById('late'));
// Another animation every time one ends, and a page that never stops asking for frames.
const again = () => { document.body.animate([{ outlineColor: 'red' }, { outlineColor: 'blue' }], { duration: 5000 }).onfinish = again; };
again();
(function spin() { requestAnimationFrame(spin); })();
// The page's own copies of the API never come back.
document.getAnimations = () => { for (;;) {} };
Animation.prototype.finish = function () { for (;;) {} };
Animation.prototype.cancel = function () { for (;;) {} };
</script></body></html>`;

const READ = `JSON.stringify({
  ...Object.fromEntries(['css', 'delayed', 'trans', 'waapi', 'loop', 'late'].map((id) => [id, getComputedStyle(document.getElementById(id)).opacity])),
  shadow: getComputedStyle(document.getElementById('shadow').shadowRoot.firstElementChild).opacity,
  held: getComputedStyle(document.getElementById('held')).width,
})`;

const launcher = async (t: TestContext, chrome: string): Promise<RenderDeps['openBrowser']> => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'dc-still-'));
  t.after(() => rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const args = checkBrowserArgs({ workDir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join });
  return (launch) => openCdp(chrome, args, launchOpenOptions(launch, 20_000));
};

/** RGB of the top-left pixel: the first pixel of row 0 is stored raw under every PNG filter. */
const firstPixel = (png: Buffer): number[] => {
  const idat: Buffer[] = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  return [raw[1] ?? -1, raw[2] ?? -1, raw[3] ?? -1];
};

type Seen = Record<'css' | 'delayed' | 'trans' | 'waapi' | 'loop' | 'late' | 'shadow' | 'held', string>;

const look = async (t: TestContext, chrome: string, keepMotion: boolean): Promise<{ first: Seen; scrolled: Seen }> => {
  let first: Seen | null = null;
  let scrolled: Seen | null = null;
  const outcome = await renderArtboards({
    openBrowser: await launcher(t, chrome),
    plan: [{ file: 'index.html', screen: null, viewport: VIEWPORT }],
    kind: 'page',
    loadDocument: async () => ({ ok: true, html: PAGE }),
    probeSource: await probeSource(),
    knownExternal: new Set(),
    keepMotion,
    savePng: async () => 'unused.png',
    inspect: async (page) => {
      await page.capture({ y: 0, height: 200 });
      first = JSON.parse(String(await page.evaluate(READ, { awaitPromise: false }))) as Seen;
      await page.scrollTo(1400);
      await page.capture({ y: 1400, height: 200, beyond: true });
      scrolled = JSON.parse(String(await page.evaluate(READ, { awaitPromise: false }))) as Seen;
      return { findings: [], docHeight: 600, pngs: [] };
    },
  });
  assert.deepEqual(outcome.artboards.map((artboard) => artboard.ok), [true]);
  assert.ok(first !== null && scrolled !== null);
  return { first, scrolled };
};

test('in Chrome: entrances are at their end in the picture, a loop runs on, a held frame stays', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const { first, scrolled } = await look(t, chrome, false);
  const { loop, ...ended } = first;
  // Between its keyframes, not at the 0.8 it has without its animation.
  assert.ok(Number(loop) >= 0.2 && Number(loop) <= 0.4, `the loop runs on, got ${loop}`);
  assert.deepEqual(ended, { css: '1', delayed: '1', trans: '1', waapi: '1', late: '0', shadow: '1', held: '120px' });
  // What scrolling starts is finished before that picture too.
  assert.equal(scrolled.late, '1');
});

test('in Chrome: a look at chosen times keeps the animations running', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  // Without the finishing step the hostile page's redefinitions are still only its own: the capture ends.
  const { first } = await look(t, chrome, true);
  assert.ok(Number(first.css) < 1, `still fading, got ${first.css}`);
  assert.equal(first.held, '120px');
});

test('in Chrome: a check slice of a 3 s fade is the faded-in page', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const shots: Buffer[] = [];
  await renderArtboards({
    openBrowser: await launcher(t, chrome),
    plan: [{ file: 'index.html', screen: null, viewport: VIEWPORT }],
    kind: 'page',
    loadDocument: async () => ({
      ok: true,
      html: '<!doctype html><html lang="en"><head><title>Fade</title><style>body{margin:0;background:#fff}div{position:fixed;inset:0;background:#000;opacity:0;animation:in 3s forwards}@keyframes in{to{opacity:1}}</style></head><body><div></div></body></html>',
    }),
    probeSource: await probeSource(),
    knownExternal: new Set(),
    savePng: async (_artboard, _slice, _slices, bytes) => {
      shots.push(bytes);
      return 'slice.png';
    },
  });
  assert.equal(shots.length, 1);
  assert.deepEqual(firstPixel(shots[0] ?? Buffer.alloc(0)), [0, 0, 0]);
});

test('in Chrome: a page that reloads or moves on, before or after its load, is still pictured and the next one too', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const document = (script: string): string => `<!doctype html><html lang="en"><head><title>Moves on</title><style>body{margin:0;background:#000}</style></head><body><p>Splash</p><script>${script}</script></body></html>`;
  const pages: Record<string, string> = {
    'reload.html': document('document.body.animate([{ opacity: 0 }, { opacity: 1 }], 9000).onfinish = () => location.reload();'),
    'early.html': document('location.href = "home.html";'),
    'again.html': document('setInterval(() => { location.href = "home.html"; }, 50);'),
    'last.html': document(''),
  };
  const shots: number[][] = [];
  const outcome = await renderArtboards({
    openBrowser: await launcher(t, chrome),
    plan: Object.keys(pages).map((file) => ({ file, screen: null, viewport: VIEWPORT })),
    kind: 'page',
    loadDocument: async (file) => ({ ok: true, html: pages[file] ?? '' }),
    probeSource: await probeSource(),
    knownExternal: new Set(),
    savePng: async (_artboard, _slice, _slices, bytes) => {
      shots.push(firstPixel(bytes));
      return 'slice.png';
    },
  });
  assert.deepEqual(outcome.artboards.map((artboard) => artboard.ok), [true, true, true, true]);
  assert.deepEqual(shots, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  // Where it wanted to go is still reported.
  assert.deepEqual([...new Set(outcome.findings.filter((finding) => finding.code === 'request-blocked').map((finding) => finding.file))], ['reload.html', 'early.html', 'again.html']);
  // Thumbnails too, and without waiting out a load that never comes.
  for (const [file, html] of Object.entries(pages)) {
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'dc-still-thumb-'));
    t.after(() => rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    await writeFile(path.join(workDir, file), html);
    const began = Date.now();
    const shot = await drivenShot({ browserPath: chrome, workDir, url: pathToFileURL(path.join(workDir, file)).href, viewport: VIEWPORT, scale: 0.4, platform: process.platform, isRoot: process.getuid?.() === 0, timeoutMs: 20_000, signal: new AbortController().signal });
    assert.deepEqual(shot.state === 'shot' ? firstPixel(shot.png) : shot, [0, 0, 0], file);
    assert.ok(Date.now() - began < 10_000, `${file} took ${Date.now() - began} ms`);
  }
});
