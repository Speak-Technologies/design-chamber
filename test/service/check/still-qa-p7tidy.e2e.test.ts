// QA of the still pictures (p7tidy), in a real browser. Ending a page's motion must not cost the picture:
// an endless CSS slideshow keeps a slide, a screen that moves on when its entrance ends is still pictured, and
// a thumbnail still shows what a short timer brings in, as all three did before `check/still.ts`. The hostile
// cases that hold today are pinned beside them.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

import { checkBrowserArgs, launchOpenOptions, openCdp } from '../../../src/service/check/cdp.ts';
import { renderArtboards } from '../../../src/service/check/render.ts';
import { drivenShot } from '../../../src/service/thumbnail-shot.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';

const VIEWPORT = { id: 'laptop', label: 'Laptop', width: 800, height: 600 };
const page = (css: string, body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Motion</title><style>body{margin:0;background:#fff}.box{position:fixed;inset:0;background:#000}@keyframes in{from{opacity:0}to{opacity:1}}${css}</style></head><body>${body}</body></html>`;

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

const scratch = async (t: TestContext): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-still-qa-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
};

/** The first check slice of `html`, or null when the screen could not be pictured. */
const slice = async (t: TestContext, chrome: string, html: string): Promise<Buffer | null> => {
  const workDir = await scratch(t);
  const shots: Buffer[] = [];
  const args = checkBrowserArgs({ workDir, platform: process.platform, isRoot: process.getuid?.() === 0, join: path.join });
  await renderArtboards({
    openBrowser: (launch) => openCdp(chrome, args, launchOpenOptions(launch, 20_000)),
    plan: [{ file: 'index.html', screen: null, viewport: VIEWPORT }],
    kind: 'page',
    loadDocument: async () => ({ ok: true, html }),
    probeSource: await probeSource(),
    knownExternal: new Set(),
    savePng: async (_artboard, _slice, _slices, bytes) => {
      shots.push(bytes);
      return 'slice.png';
    },
  });
  return shots[0] ?? null;
};

const thumbnail = async (t: TestContext, chrome: string, html: string): Promise<Buffer | null> => {
  const workDir = await scratch(t);
  const file = path.join(workDir, 'index.html');
  await writeFile(file, html);
  const shot = await drivenShot({ browserPath: chrome, workDir, url: pathToFileURL(file).href, viewport: VIEWPORT, scale: 0.4, platform: process.platform, isRoot: process.getuid?.() === 0, timeoutMs: 20_000, signal: new AbortController().signal });
  return shot.state === 'shot' ? shot.png : null;
};

const BLACK = [0, 0, 0];
const seen = (png: Buffer | null): number[] | string => (png === null ? 'no picture' : firstPixel(png));

const SLIDES = page(
  '.box{opacity:0;animation:slide 12s infinite}.two{background:#c00;animation-delay:4s}.three{background:#00c;animation-delay:8s}@keyframes slide{0%,30%{opacity:1}36%,94%{opacity:0}100%{opacity:1}}',
  '<div class="box"></div><div class="box two"></div><div class="box three"></div>',
);
const MOVES_ON = page('.box{animation:in 2s}', '<div class="box" id="splash"></div><script>document.getElementById("splash").addEventListener("animationend", () => { location.href = "home.html"; });</script>');

test('in Chrome: an endless CSS slideshow is pictured with a slide, not blank', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  assert.deepEqual(seen(await slice(t, chrome, SLIDES)), BLACK, 'check, look and export pictures');
  assert.deepEqual(seen(await thumbnail(t, chrome, SLIDES)), BLACK, 'thumbnail');
});

// Round 2: the loop carries the picture itself, and the element rests with none.
const picture = (fill: string): string => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='600'%3E%3Crect width='800' height='600' fill='${fill}'/%3E%3C/svg%3E")`;
const CARRIED: Record<string, string> = {
  'background-image': page(`.box{background:none;animation:k 60s infinite}@keyframes k{0%,45%{background-image:${picture('black')}}55%,100%{background-image:${picture('blue')}}}`, '<div class="box"></div>'),
  'background-color': page('.box{background:none;animation:k 60s steps(1) infinite}@keyframes k{0%{background-color:#000}50%,100%{background-color:#00f}}', '<div class="box"></div>'),
  content: page('.box{background:none}.box::before{content:"";position:absolute;left:0;top:0;font:900px/600px sans-serif;letter-spacing:-300px;color:#000;animation:k 60s infinite}@keyframes k{0%,45%{content:"██"}55%,100%{content:"█"}}', '<div class="box"></div>'),
};
for (const [name, html] of Object.entries(CARRIED)) {
  test(`in Chrome: an endless loop whose ${name} is the picture is not pictured blank`, { timeout: 90_000 }, async (t) => {
    const chrome = chromeOrSkip(t);
    if (chrome === null) return;
    assert.deepEqual(seen(await slice(t, chrome, html)), BLACK, 'check, look and export pictures');
    assert.deepEqual(seen(await thumbnail(t, chrome, html)), BLACK, 'thumbnail');
  });
}

test('in Chrome: a splash screen that moves on when its entrance ends is still pictured by a check', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  assert.deepEqual(seen(await slice(t, chrome, MOVES_ON)), BLACK);
});

test('in Chrome: a splash screen that moves on when its entrance ends still gets a thumbnail', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  assert.deepEqual(seen(await thumbnail(t, chrome, MOVES_ON)), BLACK);
});

test('in Chrome: a thumbnail shows what a one second timer brings in, as the one-shot command did', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const html = page('.box{display:none}', '<div class="box" id="late"></div><script>setTimeout(() => { document.getElementById("late").style.display = "block"; }, 1000);</script>');
  assert.deepEqual(seen(await thumbnail(t, chrome, html)), BLACK);
});

test('in Chrome: fill none, a negative rate, throwing redefinitions and thousands of animations end on the content', { timeout: 120_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const cases: Record<string, string> = {
    'fill none': page('.box{animation:in 5s}', '<div class="box"></div>'),
    'negative rate': page('', '<div class="box" id="b"></div><script>const a = document.getElementById("b").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 9000, fill: "both" }); a.playbackRate = -1; a.currentTime = 9000;</script>'),
    redefined: page('.box{animation:in 9s}', '<div class="box"></div><script>for (const k of ["finish", "cancel", "play"]) Animation.prototype[k] = () => { throw 1; }; Document.prototype.getAnimations = () => { throw 1; }; Array.prototype[Symbol.iterator] = () => { throw 1; };</script>'),
    thousands: page('.box{animation:in 5s forwards}i{animation:in 5s forwards}', '<div class="box"></div><script>document.body.insertAdjacentHTML("beforeend", "<i></i>".repeat(3000));</script>'),
  };
  for (const [name, html] of Object.entries(cases)) assert.deepEqual(seen(await slice(t, chrome, html)), BLACK, name);
});

test('in Chrome: what an ended animation starts cannot reach the network', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const hits: string[] = [];
  const server = http.createServer((request, response) => {
    hits.push(String(request.url));
    response.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const html = page('.box{animation:in 9s}', `<div class="box"></div><script>addEventListener("animationend", () => { fetch("${base}/fetch", { mode: "no-cors" }).catch(() => {}); new Image().src = "${base}/img"; navigator.sendBeacon("${base}/beacon", "x"); window.open("${base}/open"); location.href = "${base}/nav"; });</script>`);
  await slice(t, chrome, html);
  await thumbnail(t, chrome, html);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(hits, []);
});
