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
};
window.scrollTo(0, 120);
const out = {};
for (const id of ['text', 'deep', 'turned', 'grad', 'pic', 'overopaque', 'blend', 'clip']) {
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
<div id="turned" style="position:absolute;left:100px;top:600px;width:100px;height:100px;transform:rotate(45deg);background:rgb(0, 128, 0)">x</div>
<script>${script}</script></body></html>`;

type Out = Record<'text' | 'deep' | 'turned' | 'grad' | 'pic' | 'overopaque' | 'blend' | 'clip', InspectReport | null> & { scrollY: number };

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
  assert.ok(Math.abs(out.turned.rect.x - (150 - side / 2)) < 0.5 && Math.abs(out.turned.rect.y - (650 - side / 2)) < 0.5, JSON.stringify(out.turned.rect));
  assert.deepEqual(out.turned.backdrop, ['rgb(0, 128, 0)']);

  // A picture or gradient behind the text, a blend mode or text clipped to a fill: the colours alone can't say.
  assert.equal(out.text.backdropImage, false, 'plain colours only');
  assert.equal(out.grad?.backdropImage, true, 'a gradient on the parent');
  assert.equal(out.pic?.backdropImage, true, 'a url() picture on the grandparent');
  assert.equal(out.overopaque?.backdropImage, false, 'an opaque part over a parent with a picture');
  assert.equal(out.blend?.backdropImage, true, 'mix-blend-mode');
  assert.equal(out.clip?.backdropImage, true, 'background-clip: text on the parent');
});
