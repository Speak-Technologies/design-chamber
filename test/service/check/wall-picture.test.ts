// The wall picture (src/service/check/wall-picture.ts): the plan lays the page's rows out in bounded
// picture pixels, and the composition draws them in pure Node. These tests use a stub readPng; the
// engine's contained readPng (links, size cap) is exercised in engine.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { FlowMark, RowMark, Screen, Viewport } from '../../../src/shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans, type WallRowPlan } from '../../../src/shared/wall-rows.ts';
import { CAPTION_BAND, decodePng, encodePng, type DecodedPng } from '../../../src/service/check/png-stitch.ts';
import {
  captionText,
  composeWallPicture,
  drawsWhole,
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
  const head = heads[0];
  assert.ok(head !== undefined);
  assert.equal(captionText(head).toUpperCase(), 'CHECKOUT · 4 STEPS · LAPTOP');
  assert.deepEqual(labels.map((label) => captionText(label).toUpperCase()), ['1 · CART', '2 · SHIPPING', '3 · PAYMENT', '4 · DONE']);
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

const rowMark = (name: string, columns?: number): RowMark => ({ key: name.toLowerCase(), name, ...(columns === undefined ? {} : { columns }) });
const BAND = CAPTION_BAND;
const LINE_GAP = 16;
const ROW_GAP = 32;
const MARGIN = 24;

test('a row of 3 plans one header, three title-only labels, no chevron, boards on one line', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const titles = ['Home A · Bold', 'Home B · Editorial', 'Home C · Calm'];
  const members = ['home-a', 'home-b', 'home-c'].map((id, index) => screen(id, { title: titles[index], row: rowMark('Home') }));
  const plan = planWallPicture({ rows: rowsOf(members, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const heads = plan.items.filter((item) => item.kind === 'head');
  const labels = plan.items.filter((item) => item.kind === 'label');
  const boards = plan.items.filter((item) => item.kind === 'board');
  assert.equal(heads.length, 1);
  const head = heads[0];
  assert.ok(head !== undefined);
  assert.equal(captionText(head).toUpperCase(), 'HOME · 3 SCREENS · LAPTOP');
  // Title only: no number, no letter, no suffix.
  assert.deepEqual(labels.map((label) => captionText(label)), titles);
  assert.equal(plan.items.filter((item) => item.kind === 'chevron').length, 0);
  assert.equal(boards.length, 3);
  assert.equal(new Set(boards.map((board) => board.box.y)).size, 1, 'one line');
  boards.forEach((board, index) => {
    if (index > 0) assert.ok(board.box.x > (boards[index - 1]?.box.x ?? Infinity));
  });
  // Header, label band, board: height is margin + 2 bands + board + margin.
  const cellHeight = boards[0]?.box.height ?? 0;
  assert.equal(plan.height, MARGIN + 2 * BAND + cellHeight + MARGIN);
  // Each label sits over its board and the header spans the whole row.
  labels.forEach((label, index) => {
    const board = boards[index];
    assert.ok(board !== undefined);
    assert.equal(label.box.x, board.box.x);
    assert.equal(label.box.y + BAND, board.box.y);
  });
  assert.equal(head.box.width, plan.width - 2 * MARGIN);
});

test('rowColumns 2 with 3 members wraps to two lines, a full line then one cell', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const members = ['a', 'b', 'c'].map((id) => screen(id, { row: rowMark('Home', 2) }));
  const plan = planWallPicture({ rows: rowsOf(members, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const boards = plan.items.filter((item) => item.kind === 'board');
  const labels = plan.items.filter((item) => item.kind === 'label');
  assert.equal(boards.length, 3);
  const [first, second, third] = boards;
  assert.ok(first !== undefined && second !== undefined && third !== undefined);
  const cellWidth = first.box.width;
  const cellHeight = first.box.height;
  assert.equal(first.box.y, second.box.y);
  assert.equal(third.box.y, first.box.y + cellHeight + LINE_GAP + BAND, 'the next line sits one label band, board and line gap lower');
  assert.equal(third.box.x, first.box.x, 'the wrap starts at the left edge again');
  assert.equal(second.box.x, first.box.x + cellWidth + 16);
  // Every board still has its own title label right above it.
  labels.forEach((label, index) => {
    assert.equal(label.box.x, boards[index]?.box.x);
    assert.equal(label.box.y + BAND, boards[index]?.box.y);
  });
  // Content is two cells wide, not three; height = margin + header + 2 × (label + board) + line gap + margin.
  assert.equal(plan.width, 2 * cellWidth + 16 + 2 * MARGIN);
  assert.equal(plan.height, MARGIN + BAND + 2 * (BAND + cellHeight) + LINE_GAP + MARGIN);
});

test('a row advances the next wall row by its own height; columns larger than the count stay on one line', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const members = [screen('a', { row: rowMark('Home', 9) }), screen('b', { row: rowMark('Home', 9) })];
  const plain = screen('about');
  const plan = planWallPicture({ rows: rowsOf([...members, plain], viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const boards = plan.items.filter((item) => item.kind === 'board');
  assert.equal(boards.length, 3);
  const [a, b, about] = boards;
  assert.ok(a !== undefined && b !== undefined && about !== undefined);
  assert.equal(a.box.y, b.box.y, 'columns above the count is one line');
  // The plain screen starts after the row: header + label + board, then the row gap, then its own label band.
  assert.equal(about.box.y, a.box.y + a.box.height + ROW_GAP + BAND);
});

test('non-Latin names in a row fall back to ids; the header keeps its count (KI-44)', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const members = [screen('home-a', { title: '首页', row: rowMark('首页') }), screen('home-b', { title: 'Home B', row: rowMark('首页') })];
  const plan = planWallPicture({ rows: rowsOf(members, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const head = plan.items.find((item) => item.kind === 'head');
  assert.ok(head !== undefined);
  assert.equal(captionText(head).toUpperCase(), 'HOME-A · 2 SCREENS · LAPTOP');
  const labels = plan.items.filter((item) => item.kind === 'label');
  assert.deepEqual(labels.map((label) => captionText(label).toUpperCase()), ['HOME-A', 'HOME B']);
});

test('a 40-screen wall of rows of 12 at the largest viewports plans within both bounds or answers too-large', () => {
  const viewports = [vp('big', 3840, 4320, 'Big')];
  const screens: Screen[] = [];
  for (let group = 0; group < 3; group += 1) {
    for (let index = 0; index < 12; index += 1) screens.push(screen(`g${group}-${index}`, { row: rowMark(`Group ${group}`) }));
  }
  for (let index = 0; index < 4; index += 1) screens.push(screen(`p${index}`));
  const plan = planWallPicture({ rows: rowsOf(screens, viewports), viewports, sourceOf: notChecked });
  if ('error' in plan) {
    assert.equal(plan.error, 'too-large');
    return;
  }
  assert.ok(plan.width <= WALL_PICTURE_SIDE_MAX, `width ${plan.width}`);
  assert.ok(plan.height <= WALL_PICTURE_SIDE_MAX, `height ${plan.height}`);
  assert.ok(plan.width * plan.height <= WALL_PICTURE_PIXELS_MAX, `pixels ${plan.width * plan.height}`);
});

test('a row group composes to a PNG of the plan size', async () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const members = ['a', 'b', 'c'].map((id) => screen(id, { row: rowMark('Home', 2) }));
  const plan = planWallPicture({ rows: rowsOf(members, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const png = await composeWallPicture(plan, { readPng: async () => null, ...farDeadline });
  assert.ok(Buffer.isBuffer(png));
  assert.equal(decodePng(png).height, plan.height);
});

test('drawsWhole needs ink and no lost character; captionText picks the name or the id (KI-44)', () => {
  assert.equal(drawsWhole('Cart'), true);
  assert.equal(drawsWhole('All done'), true);
  assert.equal(drawsWhole('购物车'), false); // no glyph has ink
  assert.equal(drawsWhole('Оплата'), false);
  assert.equal(drawsWhole('Étape 0'), false); // the É would be lost, leaving "TAPE 0"
  assert.equal(drawsWhole('   '), false); // no ink
  assert.equal(drawsWhole(''), false);
  assert.equal(captionText({ prefix: '1 · ', name: 'Étape 0', suffix: '', fallback: 'etape-0' }), '1 · etape-0');
  assert.equal(captionText({ prefix: '1 · ', name: 'Cart', suffix: '', fallback: 'cart' }), '1 · Cart');
});

test('a non-Latin or partly accented step title falls back to the screen id; a Latin title is kept (KI-44)', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const steps = [
    screen('cart', { title: '购物车', flow: flowMark('Checkout') }),
    screen('pay', { title: 'Оплата', flow: flowMark('Checkout') }),
    screen('etape-0', { title: 'Étape 0', flow: flowMark('Checkout') }),
    screen('done', { title: 'All done', flow: flowMark('Checkout') }),
  ];
  const plan = planWallPicture({ rows: rowsOf(steps, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const labels = plan.items.filter((item) => item.kind === 'label');
  assert.deepEqual(labels.map((label) => captionText(label).toUpperCase()), ['1 · CART', '2 · PAY', '3 · ETAPE-0', '4 · ALL DONE']);
  // The flow name is Latin, so the header keeps it.
  const head = plan.items.find((item) => item.kind === 'head');
  assert.ok(head !== undefined);
  assert.equal(captionText(head).toUpperCase(), 'CHECKOUT · 4 STEPS · LAPTOP');
});

test('a non-Latin flow name falls back to the first step id in the header (KI-44)', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const steps = [
    screen('cart', { title: 'Cart', flow: flowMark('购物车') }),
    screen('pay', { title: 'Pay', flow: flowMark('购物车') }),
  ];
  const plan = planWallPicture({ rows: rowsOf(steps, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const head = plan.items.find((item) => item.kind === 'head');
  assert.ok(head !== undefined);
  assert.equal(captionText(head).toUpperCase(), 'CART · 2 STEPS · LAPTOP');
  const labels = plan.items.filter((item) => item.kind === 'label');
  assert.deepEqual(labels.map((label) => captionText(label).toUpperCase()), ['1 · CART', '2 · PAY']);
});

test('a non-Latin screen title falls back to the id; the viewport suffix stays (KI-44)', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const plan = planWallPicture({ rows: rowsOf([screen('home', { title: '首页' })], viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const label = plan.items.find((item) => item.kind === 'label');
  assert.ok(label !== undefined);
  assert.equal(captionText(label).toUpperCase(), 'HOME · LAPTOP');
});

test('direction headers and cells fall back to ids for non-Latin names (KI-44)', () => {
  const viewports = [vp('laptop', 1280, 800, 'Laptop')];
  const screens = [
    screen('cart', { title: '购物车' }),
    screen('cart-b', { title: 'Bold', direction: { of: 'cart', letter: 'B', name: 'Bold' } }),
    screen('cart-c', { title: 'Option C', direction: { of: 'cart', letter: 'C', name: '选项' } }),
  ];
  const plan = planWallPicture({ rows: rowsOf(screens, viewports), viewports, sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const head = plan.items.find((item) => item.kind === 'head');
  assert.ok(head !== undefined);
  assert.equal(captionText(head).toUpperCase(), 'CART · 2 DIRECTIONS · LAPTOP');
  const labels = plan.items.filter((item) => item.kind === 'label');
  assert.deepEqual(labels.map((label) => captionText(label).toUpperCase()), ['CURRENT', 'B · BOLD', 'C · CART-C']);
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