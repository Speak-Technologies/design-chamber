// In Chrome (Phase 4 WP-C5a): the inspect report's backdrop and box as a real browser computes them.
// The real `inspectReportOf`, `parseFrameMessage` and `cleanInspectReport` are bundled and run on a real
// page; the env is the bridge's own one-liners (`getComputedStyle`, `parentElement`, the document box).
// The page writes what the page side would keep into the DOM, which `--dump-dom` hands back.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { build } from 'esbuild';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import { chromeOrSkip, testBrowserFlags } from '../helpers/chrome-or-skip.ts';

const SRC = path.resolve(import.meta.dirname, '..', '..', 'src');

const ENTRY = `
import { inspectReportOf } from './guest/bridge/inspect.ts';
import { paintEnvOf } from './guest/bridge/inspect-dom.ts';
import { parseFrameMessage } from './shared/bridge-protocol.ts';
import { cleanInspectReport } from './shared/style-edit.ts';
const env = {
  computed: (element, prop) => getComputedStyle(element).getPropertyValue(prop),
  parentDisplay: (element) => (element.parentElement ? getComputedStyle(element.parentElement).display : ''),
  rules: () => [],
  matches: () => false,
  count: () => 0,
  media: () => null,
  parent: (element) => element.parentElement,
  rect: (element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left + window.scrollX, y: box.top + window.scrollY, w: Math.max(0, box.width), h: Math.max(0, box.height) };
  },
  ...paintEnvOf(document),
};
const out = {};
// Every part but the first is looked at in the middle of the screen, as a part the user just clicked is.
const ids = [...document.querySelectorAll('[id]')].map((one) => one.id).filter((id) => id !== 'out' && id !== 'text' && !id.startsWith('x-'));
for (const id of [...ids, 'text']) {
  if (id === 'text') window.scrollTo(0, 120);
  else document.getElementById(id).scrollIntoView({ block: 'center' });
  const report = inspectReportOf(document.getElementById(id), env, '');
  const parsed = parseFrameMessage({ dc: 1, artboardId: 'home@laptop', nonce: 'n0nce', type: 'inspect-result', x: 1, y: 1, report });
  out[id] = parsed && parsed.type === 'inspect-result' && parsed.report ? cleanInspectReport(parsed.report) : null;
}
out.scrollY = window.scrollY;
const pre = document.createElement('pre');
pre.id = 'out';
pre.textContent = JSON.stringify(out);
document.body.append(pre);
`;

const bundle = async (): Promise<string> => {
  const result = await build({
    stdin: { contents: ENTRY, resolveDir: SRC, loader: 'ts', sourcefile: 'inspect-e2e-entry.ts' },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    logLevel: 'warning',
    write: false,
  });
  const file = result.outputFiles[0];
  if (!file) throw new Error('The inspect bundle produced no output.');
  return file.text.replace(/<\/script/gi, '<\\/script');
};

const PAGE = (script: string): string => `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0}body{height:3000px;background:rgb(250,250,250)}p{margin:0}</style></head><body>
<section style="background:rgb(200, 30, 30);padding:10px;margin-top:200px"><div><div style="background:rgba(0, 0, 255, 0.5)"><div><p id="text" style="width:300px">Text on a nested transparent div</p></div></div></div></section>
<div style="background:oklch(0.6 0.2 30 / 0.5)"><div><span id="deep">Over a see-through layer</span></div></div>
<section style="background:linear-gradient(#111, #000)"><p id="grad" style="color:#fff">White on a dark gradient</p></section>
<div style="background-image:url(&quot;missing.png&quot;)"><div><span id="pic">Over a picture two levels up</span></div></div>
<div style="background-image:linear-gradient(red, blue)"><p id="overopaque" style="background:#fff">On its own white</p></div>
<p id="blend" style="mix-blend-mode:difference">Blended</p>
<div style="background-color:rgb(200, 0, 0);background-clip:text;-webkit-background-clip:text;color:transparent"><span id="clip">Clipped to the fill</span></div>
<style>
.case{position:relative;margin:0 0 40px;width:500px}
.under{position:absolute;left:0;top:0;width:300px;height:60px}
.hero{position:relative;height:120px;background:#fff}
.hero::before{content:'';position:absolute;inset:0;background:rgba(0,0,0,.6)}
.hero p{position:relative;color:#fff}
.empty::before{content:'';position:absolute;inset:0}
.underline::after{content:'';display:block;height:2px;background:red}
.picture::before{content:url("missing.png")}
.firstline::first-line{background:rgb(0,0,200)}
.nocontent::before{background:#000;position:absolute;inset:0}
.sizes p, .sizes div{box-sizing:content-box}
</style>
<div class="case hero"><p id="a-overlay">White on a hero with a dark ::before</p></div>
<div class="case empty"><p id="a-empty">A ::before with content '' and no fill</p></div>
<div class="case"><p id="a-underline" class="underline">A 2 px ::after underline</p></div>
<div class="case"><p id="a-picture" class="picture">A picture as ::before content</p></div>
<div class="case"><p id="a-firstline" class="firstline">A first line with its own fill</p></div>
<div class="case nocontent"><p id="a-nocontent">A ::before fill with no content: no pseudo</p></div>
<div class="case"><div class="under" style="background:#000"></div><p id="b-block" style="position:relative;color:#fff">White over a dark block placed behind it</p></div>
<div class="case"><div class="under" style="background:#000;pointer-events:none"></div><p id="b-ghost" style="position:relative;color:#fff">Over a block that takes no clicks</p></div>
<div class="case"><div class="under"></div><p id="b-clear" style="position:relative">Over a see-through block</p></div>
<div class="case"><img class="under" alt="" src="missing.png"><p id="b-img" style="position:relative">Over an img</p></div>
<div class="case"><p id="b-child">Its own picture <img alt="" src="missing.png" style="width:20px;height:20px"> inside</p></div>
<div class="case"><canvas class="under"></canvas><p id="b-canvas" style="position:relative">Over a canvas</p></div>
<div class="case"><svg class="under" viewBox="0 0 10 10"><rect width="10" height="10"/></svg><p id="b-svg" style="position:relative">Over an svg</p></div>
<div class="case"><div class="under" style="background:#000"></div><div style="position:relative;background:#fff"><p id="b-hidden">On its own white, a block hidden under it</p></div></div>
<div class="case"><p id="b-tint">Under a tint</p><div class="under" style="background:rgba(255,0,0,.3)"></div></div>
<div class="case" style="opacity:.5"><p id="c-opacity">Half see-through around it</p></div>
<div class="case" style="opacity:1"><p id="c-opacity1">Opacity 1 around it</p></div>
<div class="case" style="filter:invert(1)"><p id="c-filter">A filter around it</p></div>
<div class="case" style="backdrop-filter:blur(2px)"><p id="c-backdrop">A backdrop filter around it</p></div>
<div class="case" style="mask-image:linear-gradient(#000, transparent)"><p id="c-mask">A mask around it</p></div>
<div class="case"><p id="c-shadow" style="text-shadow:0 1px 2px #000">A text shadow</p></div>
<div class="case"><p id="c-stroke" style="-webkit-text-stroke:1px #000">A text stroke</p></div>
<div class="case"><p id="c-fill" style="-webkit-text-fill-color:red">Drawn in another colour</p></div>
<div class="case"><p id="c-transparent" style="color:transparent">Transparent text</p></div>
<div class="case" style="box-shadow:inset 0 0 0 1000px rgba(0,0,0,.5)"><p id="c-inset">Under an inset shadow</p></div>
<div class="case" style="border:4px solid;border-image:linear-gradient(red, blue) 1 fill"><p id="c-borderimage">In a filled border image</p></div>
<div class="case" style="box-shadow:0 4px 12px rgba(0,0,0,.2);background:#fff"><p id="c-outer">An outer shadow around it</p></div>
<div style="position:fixed;right:0;bottom:0;width:120px;height:30px;background:#fff"><span id="d-fixed">In a fixed box</span></div>
<div class="case" style="height:300px"><div style="position:sticky;top:0;background:#fff"><p id="d-sticky">In a sticky box</p></div></div>
<div class="case" style="overflow:hidden;height:20px;background:#fff"><p id="d-clipped">In a box that clips it</p></div>
<div class="case" style="background:Canvas;color:CanvasText"><p id="f-system">System colours</p></div>
<div class="case" style="color-scheme:dark;background:light-dark(#fff, #111);color:light-dark(#111, #eee)"><p id="f-lightdark">light-dark() in a dark scheme</p></div>
<div class="case sizes">
<p id="s-left" style="width:100px;border-left:4px solid #000">left border only</p>
<p id="s-bottom" style="width:100px;border-bottom:6px solid #000;padding:3px 7px">bottom border and padding</p>
<div id="s-rotate90" style="width:100px;height:50px;rotate:90deg;margin:40px 0">x</div>
<div id="s-scale" style="width:100px;height:50px;scale:1.5;margin:20px 0">x</div>
<div id="s-flip" style="width:100px;height:50px;scale:-1 1">x</div>
<div id="s-rotate180" style="width:100px;height:50px;rotate:180deg">x</div>
<div id="s-translate" style="width:100px;height:50px;transform:translate(20px, 4px)">x</div>
<div style="rotate:180deg"><div id="s-inturned" style="width:100px;height:50px">x</div></div>
</div>
<div id="turned" style="position:absolute;left:600px;top:600px;width:100px;height:100px;transform:rotate(45deg);background:rgb(0, 128, 0)">x</div>
<script>${script}</script></body></html>`;

type Out = Record<string, InspectReport | null> & { scrollY: number };

test('in Chrome: the backdrop runs from the text out to the first opaque colour, and the box is the document box', async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-inspect-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const page = path.join(dir, 'inspect.html');
  await writeFile(page, PAGE(await bundle()));
  const args = [...testBrowserFlags(), '--headless=new', '--disable-gpu', `--user-data-dir=${path.join(dir, 'profile')}`, '--window-size=800,600', '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(page).href];
  const dom = await new Promise<string>((resolve, reject) => {
    execFile(chrome, args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  const match = /<pre id="out">([\s\S]*?)<\/pre>/.exec(dom);
  assert.ok(match?.[1], 'the page reported');
  const out = JSON.parse(match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Out;
  assert.equal(out.scrollY, 120, 'the page was scrolled, so the box must add it back');

  // The text's own transparent colour, the half blue layer (the plain divs skipped), then the opaque red section.
  assert.ok(out.text);
  assert.deepEqual(out.text.backdrop, ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 255, 0.5)', 'rgb(200, 30, 30)']);
  const box = out.text.rect;
  assert.ok(box);
  assert.equal(box.x, 10);
  assert.equal(box.y, 210, 'document px: 200 margin + 10 padding, not the scrolled viewport position');
  assert.equal(box.w, 300);
  assert.ok(box.h > 0);

  // A colour Chrome keeps in its own space is kept as written, and the chain goes on to the body.
  assert.ok(out.deep);
  assert.equal(out.deep.backdrop?.length, 3);
  assert.equal(out.deep.backdrop?.[0], 'rgba(0, 0, 0, 0)');
  assert.match(out.deep.backdrop?.[1] ?? '', /^oklch\(0\.6 0\.2 30 \/ 0\.5\)$/);
  assert.equal(out.deep.backdrop?.[2], 'rgb(250, 250, 250)');

  // A rotated square: the box is the axis-aligned box around it.
  assert.ok(out.turned?.rect);
  const side = 100 * Math.SQRT2;
  assert.ok(Math.abs(out.turned.rect.w - side) < 0.5 && Math.abs(out.turned.rect.h - side) < 0.5, JSON.stringify(out.turned.rect));
  // Right of the 500 px cases (x 579 to 721), so no font's line height can bring it over one of them.
  assert.ok(Math.abs(out.turned.rect.x - (650 - side / 2)) < 0.5 && Math.abs(out.turned.rect.y - (650 - side / 2)) < 0.5, JSON.stringify(out.turned.rect));
  assert.deepEqual(out.turned.backdrop, ['rgb(0, 128, 0)']);

  // A picture or gradient behind the text, a blend mode or text clipped to a fill: the colours alone can't say.
  assert.equal(out.text.backdropImage, false, 'plain colours only');
  assert.equal(out.grad?.backdropImage, true, 'a gradient on the parent');
  assert.equal(out.pic?.backdropImage, true, 'a url() picture on the grandparent');
  assert.equal(out.overopaque?.backdropImage, false, 'an opaque part over a parent with a picture');
  assert.equal(out.blend?.backdropImage, true, 'mix-blend-mode');
  assert.equal(out.clip?.backdropImage, true, 'background-clip: text on the parent');

  // The audit (inspect.ts, "what the colours alone can't say"): every class with the flag, and the look-alikes without.
  const expected: Record<string, boolean> = {
    'a-overlay': true,
    'a-empty': false,
    'a-underline': false,
    'a-picture': true,
    'a-firstline': true,
    'a-nocontent': false,
    'b-block': true,
    'b-ghost': true,
    'b-clear': false,
    'b-img': true,
    'b-child': false,
    'b-canvas': true,
    'b-svg': true,
    'b-hidden': false,
    'b-tint': true,
    'c-opacity': true,
    'c-opacity1': false,
    'c-filter': true,
    'c-backdrop': true,
    'c-mask': true,
    'c-shadow': true,
    'c-stroke': true,
    'c-fill': true,
    'c-transparent': true,
    'c-inset': true,
    'c-borderimage': true,
    'c-outer': false,
    'd-fixed': false,
    'd-sticky': false,
    'd-clipped': false,
    'f-system': false,
    'f-lightdark': false,
  };
  const wrong = Object.entries(expected).filter(([id, flag]) => out[id]?.backdropImage !== flag).map(([id, flag]) => `${id}: expected ${flag}, got ${String(out[id]?.backdropImage)}`);
  assert.deepEqual(wrong, [], 'every case of the audit');
  // System colours and light-dark() reach the page as the colour in use, so they are measured.
  assert.match(out['f-lightdark']?.backdrop?.at(-1) ?? '', /^rgb\(17, 17, 17\)$/, JSON.stringify(out['f-lightdark']?.backdrop));
  assert.match(out['f-system']?.backdrop?.at(-1) ?? '', /^rgb\(/, JSON.stringify(out['f-system']?.backdrop));

  // Item 4: the size before any transform, held against the box; turned, scaled or flipped here or around it.
  const size = (id: string) => out[id]?.layoutSize;
  assert.deepEqual(size('s-left'), { w: 104, h: out['s-left']?.rect?.h }, 'a left border only: the box is the size');
  assert.equal(Math.round(out['s-left']?.rect?.w ?? 0), 104);
  assert.equal(size('s-bottom')?.w, 114);
  assert.equal(Math.round(out['s-bottom']?.rect?.h ?? 0), size('s-bottom')?.h, 'a bottom border and padding: the box is the size');
  assert.deepEqual(size('s-rotate90'), { w: 100, h: 50 });
  assert.equal(Math.round(out['s-rotate90']?.rect?.w ?? 0), 50, 'turned a quarter: the box is the other way round');
  const turned: Record<string, boolean> = { 's-left': false, 's-bottom': false, 's-rotate90': true, 's-scale': true, 's-flip': true, 's-rotate180': true, 's-translate': false, 's-inturned': true, turned: true, text: false };
  const wrongTurn = Object.entries(turned).filter(([id, flag]) => out[id]?.transformed !== flag).map(([id, flag]) => `${id}: expected ${flag}, got ${String(out[id]?.transformed)}`);
  assert.deepEqual(wrongTurn, [], 'transformed');
});
