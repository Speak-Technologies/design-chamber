// The wall picture (src/service/check/wall-picture.ts): the plan lays the page's rows out in bounded
// picture pixels, and the composition draws them in pure Node. These tests use a stub readPng; the
// engine's contained readPng (links, size cap) is exercised in engine.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { FlowMark, Screen, Viewport } from '../../../src/shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans, type WallRowPlan } from '../../../src/shared/wall-rows.ts';
import { decodePng, encodePng, type DecodedPng } from '../../../src/service/check/png-stitch.ts';
import {
  composeWallPicture,
  planWallPicture,
  WALL_PICTURE_PIXELS_MAX,
  WALL_PICTURE_SCALE_MAX,
  WALL_PICTURE_SCALE_MIN,
  WALL_PICTURE_SIDE_MAX,
  type BoardSource,
} from '../../../src/service/check/wall-picture.ts';

const vp = (id: string, width: number, height: number, label = id): Viewport => ({ id, label, width, height });
const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id, file: `screens/${id}.html`, ...over });
const flowMark = (name: string): FlowMark => ({ key: name.toLowerCase(), name });
const rowsOf = (screens: Screen[], viewports: Viewport[]): WallRowPlan[] => wallRowPlans(screens, planWall(screens, viewports, NO_CHOICES));
const notChecked = (): BoardSource => ({ kind: 'not-checked' });
const farDeadline = { deadlineAt: Date.now() + 60_000, clock: Date.now };

test('the checkout example plans one header, four numbered labels and three chevrons, boards on one line', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const titles = ['Cart', 'Shipping', 'Payment', 'Done'];
  const steps = ['cart', 'shipping', 'payment', 'done'].map((id, index) => screen(id, { title: titles[index], flow: flowMark('Checkout') }));
  const plan = planWallPicture({ rows: rowsOf(steps, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const heads = plan.items.filter((item) => item.kind === 'head');
  const labels = plan.items.filter((item) => item.kind === 'label');
  const chevrons = plan.items.filter((item) => item.kind === 'chevron');
  const boards = plan.items.filter((item) => item.kind === 'board');
  assert.equal(heads.length, 1);
  assert.equal(heads[0]?.text.toUpperCase(), 'CHECKOUT · 4 STEPS · LAPTOP');
  assert.deepEqual(labels.map((label) => label.text.toUpperCase()), ['1 · CART', '2 · SHIPPING', '3 · PAYMENT', '4 · DONE']);
  assert.equal(chevrons.length, 3);
  assert.equal(boards.length, 4);
  // One line: every board shares a top, and left edges and chevrons run left to right.
  const tops = new Set(boards.map((board) => board.box.y));
  assert.equal(tops.size, 1);
  boards.forEach((board, index) => {
    if (index === 0) return;
    const prev = boards[index - 1];
    assert.ok(prev !== undefined);
    assert.ok(board.box.x > prev.box.x);
  });
  chevrons.forEach((chevron, index) => {
    const left = boards[index];
    const right = boards[index + 1];
    assert.ok(left !== undefined && right !== undefined);
    assert.ok(chevron.x > left.box.x + left.box.width);
    assert.ok(chevron.x < right.box.x);
  });
  // Chrome is drawn before boards.
  const firstBoard = plan.items.findIndex((item) => item.kind === 'board');
  const lastChrome = plan.items.reduce((last, item, index) => (item.kind === 'board' ? last : index), -1);
  assert.ok(lastChrome < firstBoard);
});

test('a 40-screen wall at 8 viewports of 3840x4320 plans within both bounds or answers too-large', () => {
  const viewports = Array.from({ length: 8 }, (_, index) => vp(`v${index}`, 3840, 4320, `V${index}`));
  const screens = Array.from({ length: 40 }, (_, index) => screen(`s${index}`));
  const plan = planWallPicture({ rows: rowsOf(screens, viewports), viewports, sourceOf: notChecked });
  if ('error' in plan) {
    assert.equal(plan.error, 'too-large');
    return;
  }
  assert.ok(plan.width <= WALL_PICTURE_SIDE_MAX, `width ${plan.width}`);
  assert.ok(plan.height <= WALL_PICTURE_SIDE_MAX, `height ${plan.height}`);
  assert.ok(plan.width * plan.height <= WALL_PICTURE_PIXELS_MAX, `pixels ${plan.width * plan.height}`);
  assert.ok(plan.scale >= WALL_PICTURE_SCALE_MIN && plan.scale <= WALL_PICTURE_SCALE_MAX);
  // At this scale every board is far narrower than the label minimum, so the text says labels are small.
  assert.equal(plan.small, true);
});

test('a wall too tall for even the smallest scale answers too-large', () => {
  const viewports = [vp('tall', 1280, 432_000, 'Tall')];
  const plan = planWallPicture({ rows: rowsOf([screen('s0')], viewports), viewports, sourceOf: notChecked });
  assert.deepEqual(plan, { error: 'too-large' });
});

test('a normal wall keeps the largest scale and is not small; an empty plan is just margins', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const plan = planWallPicture({ rows: rowsOf([screen('home')], viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  assert.equal(plan.scale, WALL_PICTURE_SCALE_MAX);
  assert.equal(plan.small, false);
  const empty = planWallPicture({ rows: [], viewports, sourceOf: notChecked });
  assert.ok(!('error' in empty));
  assert.deepEqual(empty.items, []);
  assert.ok(empty.width > 0 && empty.height > 0);
});

test('compose draws a valid PNG of the plan size; a rendered board keeps its pixels', async () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const rows = rowsOf([screen('home')], viewports);
  const placeholder = planWallPicture({ rows, viewports, sourceOf: notChecked });
  assert.ok(!('error' in placeholder));
  const blank = await composeWallPicture(placeholder, { readPng: async () => null, ...farDeadline });
  assert.ok(Buffer.isBuffer(blank));
  const decodedBlank = decodePng(blank);
  assert.equal(decodedBlank.width, placeholder.width);
  assert.equal(decodedBlank.height, placeholder.height);

  const red: DecodedPng = { width: 2, height: 2, channels: 3, rows: [Buffer.from([255, 0, 0, 255, 0, 0]), Buffer.from([255, 0, 0, 255, 0, 0])] };
  const withBoard = planWallPicture({ rows, viewports, sourceOf: () => ({ kind: 'png', rel: '.chamber/check/r-x/home@laptop.png' }) });
  assert.ok(!('error' in withBoard));
  const png = await composeWallPicture(withBoard, { readPng: async () => encodePng(red), ...farDeadline });
  assert.ok(Buffer.isBuffer(png));
  const decoded = decodePng(png);
  const board = withBoard.items.find((item) => item.kind === 'board');
  assert.ok(board !== undefined);
  const cx = board.box.x + Math.floor(board.box.width / 2);
  const cy = board.box.y + Math.floor(board.box.height / 2);
  const row = decoded.rows[cy];
  assert.ok(row !== undefined);
  assert.deepEqual([row[cx * 3], row[cx * 3 + 1], row[cx * 3 + 2]], [255, 0, 0]);
});

test('an unreadable or broken source draws a placeholder, never throws; not-written says so', async () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const rows = rowsOf([screen('home')], viewports);
  for (const source of [{ kind: 'png', rel: 'x.png' } as BoardSource, { kind: 'not-written' } as BoardSource]) {
    const plan = planWallPicture({ rows, viewports, sourceOf: () => source });
    assert.ok(!('error' in plan));
    const png = await composeWallPicture(plan, { readPng: async () => Buffer.from('not a png'), ...farDeadline });
    assert.ok(Buffer.isBuffer(png), source.kind);
    assert.equal(decodePng(png).width, plan.width);
  }
});

test('an expired budget or an aborted signal answers time before reading any board', async () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const plan = planWallPicture({ rows: rowsOf([screen('home')], viewports), viewports, sourceOf: () => ({ kind: 'png', rel: 'x.png' }) });
  assert.ok(!('error' in plan));
  let reads = 0;
  const readPng = async (): Promise<Buffer | null> => {
    reads += 1;
    return null;
  };
  assert.deepEqual(await composeWallPicture(plan, { readPng, deadlineAt: 1000, clock: () => 1001 }), { error: 'time' });
  assert.equal(reads, 0);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await composeWallPicture(plan, { readPng, deadlineAt: Date.now() + 60_000, clock: Date.now, signal: controller.signal }), { error: 'time' });
  assert.equal(reads, 0);
});