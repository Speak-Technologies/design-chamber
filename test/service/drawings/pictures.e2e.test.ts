// The drawings in pictures made by a real browser (documentation/specs/rail-parity-and-canvas-tools.md, Part T):
// wall.png and `dc look` get them from a see-through shot laid over the wall, the thumbnail shows the ones over its
// screen, and a damaged file leaves the pictures as they were.
// Mutations that must turn it red: give the drawings' browser pass less time than one shot needs; take the shot with
// a white background; lay the thumbnail's drawings without the crop to its screen.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';

import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { BOARD_SCHEMA } from '../../../src/shared/limits.ts';
import type { DesignJson, Viewport } from '../../../src/shared/types.ts';
import { runCheck } from '../../../src/service/check/engine.ts';
import { decodePng, encodePng, overlayPng } from '../../../src/service/check/png-stitch.ts';
import { thumbDrawingsOf } from '../../../src/service/drawings/thumbnail.ts';
import { createRenderService } from '../../../src/service/render-cache.ts';
import { createThumbnailService } from '../../../src/service/thumbnails.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const DESIGN = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-12-01T00:00:00.000Z',
  updated: '2026-12-01T00:00:00.000Z',
  screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }],
  viewports: [LAPTOP],
  tweaks: [],
  comments: [],
} as unknown as DesignJson;
const BLACK_SCREEN = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title><style>html,body{margin:0;background:#000;height:100%}</style></head><body></body></html>';
// Two shapes with a gap between them: the gap is inside the drawings' box, so an opaque shot would paint over it.
const box = (id: string, x: number, y: number): BoardItem => ({ id, type: 'shape', shape: 'rect', x, y, w: 200, h: 150, color: 'green' }) as unknown as BoardItem;
const drawings: BoardFile = { schema: BOARD_SCHEMA, pages: [{ id: 'main', title: 'Main', items: [box('a', 320, 200), box('b', 760, 450)] }] };

const pixel = (png: Buffer, fx: number, fy: number): number[] => {
  const image = decodePng(png);
  const x = Math.floor(image.width * fx);
  return [...(image.rows[Math.floor(image.height * fy)]?.subarray(x * image.channels, x * image.channels + 3) ?? [])];
};
const greenish = ([r = 0, g = 0, b = 0]: number[]): boolean => g > 150 && g > r + 20 && g > b + 20;

test('wall.png shows the drawing where it was drawn, and the screen around it', async (t) => {
  const browserPath = chromeOrSkip(t);
  if (browserPath === null) return;
  const tmp = await useTmpRoot(t, 'dc-drawe2e-');
  const dir = await tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), 'screens/home.html': BLACK_SCREEN, 'drawings.json': serializeBoard(drawings) });
  const result = await runCheck({ designDir: dir, slug: 'shop', tool: 'cli', browserPath, probeSource: await probeSource(), platform: process.platform, isRoot: process.getuid?.() === 0, now: () => new Date() });
  assert.ok(!result.report.render?.findings.some((finding) => finding.code === 'drawings-not-drawn'));
  assert.ok(result.wall !== null);
  const png = await readFile(result.wall.path);
  assert.ok(greenish(pixel(png, 0.34, 0.37)), `the first shape: ${pixel(png, 0.34, 0.37).join()}`);
  assert.ok(greenish(pixel(png, 0.66, 0.65)), `the second shape: ${pixel(png, 0.66, 0.65).join()}`);
  assert.deepEqual(pixel(png, 0.5, 0.52), [0, 0, 0], 'the screen shows through between them');
});

test('a thumbnail takes the drawings over its own screen, and none otherwise', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-drawthumb-');
  const dir = await tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), 'screens/home.html': BLACK_SCREEN });
  assert.equal(await thumbDrawingsOf(dir, DESIGN, 'home', LAPTOP), null, 'no file');
  await writeFile(`${dir}/drawings.json`, serializeBoard(drawings));
  const over = await thumbDrawingsOf(dir, DESIGN, 'home', LAPTOP);
  assert.ok(over !== null);
  assert.deepEqual([over.region.width, over.region.height], [1280, 800]);
  const far = serializeBoard({ ...drawings, pages: [{ id: 'main', title: 'Main', items: [box('a', 9000, 200)] }] });
  await writeFile(`${dir}/drawings.json`, far);
  assert.equal(await thumbDrawingsOf(dir, DESIGN, 'home', LAPTOP), null, 'drawn elsewhere on the wall');
  await writeFile(`${dir}/drawings.json`, '{');
  assert.equal(await thumbDrawingsOf(dir, DESIGN, 'home', LAPTOP), null, 'damaged');
});

test('the thumbnail service lays the drawings over the screen it shoots', { timeout: 90_000 }, async (t) => {
  const chrome = chromeOrSkip(t);
  if (chrome === null) return;
  const tmp = await useTmpRoot(t, 'dc-drawsvc-');
  await tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), 'screens/home.html': BLACK_SCREEN, 'drawings.json': serializeBoard(drawings) });
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 30 });
  const renders = createRenderService({ store: ctx.store, hub: ctx.hub, onDispose: ctx.onDispose, versions });
  const thumbs = createThumbnailService({ store: ctx.store, settings: ctx.settings, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, renders, resolveBrowser: () => ({ path: chrome, source: 'detected' }) });
  let state = await thumbs.get('shop');
  for (let i = 0; i < 300 && state.state === 'pending'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    state = await thumbs.get('shop');
  }
  assert.equal(state.state, 'ready');
  const png = Buffer.from(state.png ?? '', 'base64');
  assert.ok(greenish(pixel(png, 0.33, 0.31)), `the first shape: ${pixel(png, 0.33, 0.31).join()}`);
  assert.ok(greenish(pixel(png, 0.67, 0.62)), `the second shape: ${pixel(png, 0.67, 0.62).join()}`);
  assert.deepEqual(pixel(png, 0.5, 0.47), [0, 0, 0], 'the screen shows through between them');
});

test('a see-through picture over another leaves what it does not cover', () => {
  const base = encodePng({ width: 2, height: 1, channels: 3, rows: [Buffer.from([10, 20, 30, 10, 20, 30])] });
  const top = encodePng({ width: 2, height: 1, channels: 4, rows: [Buffer.from([200, 0, 0, 255, 0, 0, 0, 0])] });
  assert.deepEqual([...(decodePng(overlayPng(base, top)).rows[0] ?? [])], [200, 0, 0, 10, 20, 30]);
});
