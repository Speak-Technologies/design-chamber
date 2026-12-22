// A look against a real browser (documentation/specs/phase-4-agent-playbook.md C.3, C.4): the selector is a call
// argument, so a selector written as script never runs; tiles and close-ups come out at most 1,600 px a side; a
// flow and the wall are drawn as the wall shows them. Skipped with a reason when no Chrome, Edge or Chromium is found.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { decodePng } from '../../../src/service/check/png-stitch.ts';
import { runDesignLook } from '../../../src/service/look/run.ts';
import { LOOK_INVALID_SELECTOR, NO_LOOK_OPTIONS, parseDesignWhat, type DesignWhat, type LookOptions } from '../../../src/service/look/targets.ts';
import { LOOK_SIDE_MAX } from '../../../src/shared/limits.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const pngSize = async (file: string): Promise<{ width: number; height: number }> => {
  const bytes = await readFile(file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};

const run = async (t: TestContext, browserPath: string, slug: string, files: Record<string, string | object>, what: string[], options: Partial<LookOptions> = {}) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign(slug, files);
  return runDesignLook({
    dir,
    slug,
    targets: what.map((text): DesignWhat => {
      const parsed = parseDesignWhat(text);
      if ('error' in parsed) throw new Error(parsed.error);
      return parsed;
    }),
    options: { ...NO_LOOK_OPTIONS, ...options },
    open: null,
    browserPath,
    probeSource: await probeSource(),
    platform: process.platform,
    isRoot: process.getuid?.() === 0,
    now: () => new Date(),
  });
};

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE = { id: 'phone', label: 'Phone', width: 390, height: 844 };

test('a selector written as script is only text: nothing runs, the browser refuses it, no picture', { timeout: 120_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const result = await run(t, browser, 'shop', { 'design.json': { kind: 'page', viewports: [LAPTOP] }, 'index.html': '<!doctype html><button class="pay">Pay</button>' }, [], { element: "'); alert(1); ('" });
  assert.deepEqual(result.pictures, []);
  assert.ok(result.notes.includes(LOOK_INVALID_SELECTOR), result.notes.join('\n'));
  // Spliced into the look's function, `alert(1)` would run and the render loop would report the dialog.
  assert.ok(!result.seen.some((line) => line.includes('dialog')), result.seen.join('\n'));
  assert.equal(result.runDir, null);
});

test('a long page is six tiles within 1,600 px; an element close up is twice size', { timeout: 120_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const page = '<!doctype html><body style="margin:0"><div style="height:9000px;background:linear-gradient(#fee,#eef)"><button class="pay" style="margin:300px 0 0 100px;width:120px;height:40px">Pay</button></div></body>';
  const tiles = await run(t, browser, 'doc', { 'design.json': { kind: 'page', viewports: [LAPTOP] }, 'index.html': page }, []);
  assert.equal(tiles.pictures.length, 6);
  for (const picture of tiles.pictures) {
    const size = await pngSize(picture.path);
    assert.ok(size.width <= LOOK_SIDE_MAX && size.height <= LOOK_SIDE_MAX, `${picture.path} is ${size.width}×${size.height}`);
  }
  assert.deepEqual(await pngSize(tiles.pictures[0]?.path ?? ''), { width: 1280, height: 1600 });

  const close = await run(t, browser, 'doc', { 'design.json': { kind: 'page', viewports: [LAPTOP] }, 'index.html': page }, [], { element: '.pay' });
  assert.equal(close.pictures.length, 1);
  // The button's box plus 24 px on each side, at 2 device px per CSS px.
  assert.deepEqual(await pngSize(close.pictures[0]?.path ?? ''), { width: (120 + 48) * 2, height: (40 + 48) * 2 });
});

test('a flow is its boards side by side; the wall is one overview and the flows to look at next', { timeout: 120_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const screen = (name: string): string => `<!doctype html><body style="margin:0;font:20px sans-serif"><h1>${name}</h1></body>`;
  const files = {
    'design.json': {
      kind: 'canvas',
      viewports: [LAPTOP, PHONE],
      screens: ['cart', 'pay', 'done'].map((id) => ({ id, title: id, file: `screens/${id}.html`, flow: 'Checkout', viewports: ['phone'] })),
    },
    'screens/cart.html': screen('Cart'),
    'screens/pay.html': screen('Pay'),
    'screens/done.html': screen('Done'),
  };
  const result = await run(t, browser, 'shop', files, ['flow:Checkout', 'wall']);
  assert.deepEqual(result.pictures.map((picture) => [path.basename(picture.path), picture.target]), [['flow-checkout-phone.png', 'flow:Checkout'], ['wall.png', 'wall']]);
  const flow = await pngSize(result.pictures[0]?.path ?? '');
  assert.ok(flow.width > 3 * 390 && flow.width <= LOOK_SIDE_MAX, `flow ${flow.width}×${flow.height}`);
  assert.ok(result.next.some((line) => line.startsWith('"flow:Checkout"')), result.next.join('\n'));
});

test('a look and its frames keep the motion as designed: reduced-motion styles are for exports and thumbnails', { timeout: 120_000 }, async (t) => {
  const browser = chromeOrSkip(t);
  if (browser === null) return;
  const page = '<!doctype html><style>body{margin:0;background:#fff}div{position:fixed;inset:0;background:#000;animation:in 30s linear}@keyframes in{from{opacity:0}}@media (prefers-reduced-motion: reduce){div{animation:none}}</style><div></div>';
  const files = { 'design.json': { kind: 'page', viewports: [PHONE] }, 'index.html': page };
  const shades = async (options: Partial<LookOptions>): Promise<number[]> => {
    const result = await run(t, browser, 'fade', files, [], options);
    return Promise.all(result.pictures.map(async (picture) => decodePng(await readFile(picture.path)).rows[0]?.[0] ?? -1));
  };
  const [start, late] = await shades({ frames: [0, 9000] });
  assert.equal(start, 255);
  assert.ok(late !== undefined && Math.abs(late - 255 * 0.7) < 3, `30% in, got ${late}`);
  const [still] = await shades({});
  assert.ok(still !== undefined && still > 100, `still fading in, got ${still}`);
});
