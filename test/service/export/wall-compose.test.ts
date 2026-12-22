// The whole-wall picture's plan and document (src/service/export/wall-compose.ts, phase-3-technical.md
// AD-4, §17): rows in the page's order with their headers, labels, numbers, letters and chevrons; the
// largest scale ≤ 1 that fits the caps; agent-written names escaped; board pictures only from the
// in-memory host.
//
// Mutations proved red while writing (each changed, the named test failed, changed back):
// - captionHtml without escapeHtml on the name → "agent-written names cannot become markup"
// - no WALL_PICTURE_SRC check → "a board picture only comes from the in-memory host"
// - fits() without the `width * height` term → "a wide wall is held by the pixel cap"
// - binary search stopped after 3 steps → "a large wall is scaled to the largest size"
// - row group wrap ignoring `columns` → "rows, headers, labels"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { WallBoardFill, WallExportPlan, WallLayoutInput } from '../../../src/service/export/contracts.ts';
import { composeWallHtml, planWallExport, WALL_EXPORT_SCALE_MIN, wallPictureSrc, wallScaleNote, wallText, WallComposeError } from '../../../src/service/export/wall-compose.ts';
import { WALL_EXPORT_PIXELS_MAX, WALL_EXPORT_SIDE_MAX } from '../../../src/shared/limits.ts';
import type { Screen, Viewport } from '../../../src/shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans } from '../../../src/shared/wall-rows.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };

const screen = (id: string, title: string, extra: Partial<Screen> = {}): Screen => ({ id, title, file: `screens/${id}.html`, ...extra });

const sampleScreens = (): Screen[] => [
  screen('home', 'Home'),
  screen('pricing', 'Pricing'),
  screen('pricing-a', 'Pricing A', { direction: { of: 'pricing', letter: 'A', name: 'Bold' } }),
  screen('pricing-b', 'Pricing B', { direction: { of: 'pricing', letter: 'B', name: 'Calm' } }),
  screen('cart', 'Cart', { flow: { key: 'checkout', name: 'Checkout' } }),
  screen('ship', 'Shipping', { flow: { key: 'checkout', name: 'Checkout' } }),
  screen('pay', 'Payment', { flow: { key: 'checkout', name: 'Checkout' } }),
  screen('opt1', 'Option 1', { row: { key: 'options', name: 'Options', columns: 2 } }),
  screen('opt2', 'Option 2', { row: { key: 'options', name: 'Options', columns: 2 } }),
  screen('opt3', 'Option 3', { row: { key: 'options', name: 'Options', columns: 2 } }),
  screen('mobile', 'Mobile only', { viewports: ['phone'] }),
];

const inputOf = (screens: Screen[], viewports: Viewport[] = [LAPTOP, PHONE], title = 'Shop'): WallLayoutInput => ({
  title,
  rows: wallRowPlans(screens, planWall(screens, viewports, NO_CHOICES)),
  viewports,
});

const planOf = (input: WallLayoutInput): WallExportPlan => {
  const plan = planWallExport(input);
  assert.ok(!('error' in plan), 'the wall fits');
  return plan;
};

const pictures = { fill: (_board: unknown, index: number): WallBoardFill => ({ kind: 'picture', src: wallPictureSrc(index) }) };

test('rows, headers, labels, step numbers, direction letters and chevrons follow the page wall', () => {
  const plan = planOf(inputOf(sampleScreens(), [PHONE]));
  assert.equal(plan.scale, 1, 'a small wall is saved at full size');
  assert.deepEqual(
    plan.boards.map((board) => board.screen),
    ['home', 'pricing', 'pricing-a', 'pricing-b', 'cart', 'ship', 'pay', 'opt1', 'opt2', 'opt3', 'mobile'],
    'wall order: plain row, direction row with Current first, flow in step order, row group, plain row',
  );
  for (const board of plan.boards) {
    assert.equal(board.box.width, board.viewport.width);
    assert.equal(board.box.height, board.viewport.height);
  }
  const at = (id: string) => plan.boards.find((board) => board.screen === id)?.box ?? assert.fail(id);
  // A direction row and a flow sit on one line, left to right; rows go top to bottom.
  assert.ok(at('pricing').y === at('pricing-a').y && at('pricing-a').x > at('pricing').x && at('pricing-b').x > at('pricing-a').x);
  assert.ok(at('cart').y > at('pricing').y && at('ship').y === at('cart').y && at('pay').x > at('ship').x);
  // The row group wraps at its columns (2): the third member starts a second line under the first.
  assert.equal(at('opt2').y, at('opt1').y);
  assert.equal(at('opt3').x, at('opt1').x);
  assert.ok(at('opt3').y > at('opt1').y + PHONE.height);
  assert.ok(at('mobile').y > at('opt3').y);
  // Nothing overlaps and everything is inside the picture.
  for (const [index, a] of plan.boards.entries()) {
    assert.ok(a.box.x >= 0 && a.box.y >= 0 && a.box.x + a.box.width <= plan.width && a.box.y + a.box.height <= plan.height);
    for (const b of plan.boards.slice(index + 1)) {
      const apart = a.box.x + a.box.width <= b.box.x || b.box.x + b.box.width <= a.box.x || a.box.y + a.box.height <= b.box.y || b.box.y + b.box.height <= a.box.y;
      assert.ok(apart, `${a.screen} and ${b.screen} do not overlap`);
    }
  }

  const html = composeWallHtml(plan, pictures);
  for (const head of ['<b>Pricing · 2 directions</b><span>Phone 390×844</span>', '<b>Checkout · 3 steps</b>', '<b>Options · 3 screens</b>']) assert.ok(html.includes(head), head);
  for (const label of ['<b>Current</b><span>Phone 390×844</span>', '<b>A</b><span>Bold</span>', '<b>B</b><span>Calm</span>', '<b>1</b><span>Cart</span>', '<b>3</b><span>Payment</span>', '<b>Option 3</b></div>', '<b>Home</b><span>Phone 390×844</span>']) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /\.l span,\.h span\{[^}]*flex:0 1000 auto/, 'the size is cut long before the screen name');
  assert.equal((html.match(/<svg class="c"/g) ?? []).length, 2, 'one chevron between each pair of steps');
  assert.equal((html.match(/<img class="b"/g) ?? []).length, 11);
  assert.ok(html.includes(`<h1>Shop</h1>`));
});

test('screen rows put each viewport in its own column; a screen with a size subset leaves the other cell empty', () => {
  const plan = planOf(inputOf([screen('home', 'Home'), screen('mobile', 'Mobile', { viewports: ['phone'] })]));
  const home = plan.boards.filter((board) => board.screen === 'home');
  const mobile = plan.boards.filter((board) => board.screen === 'mobile');
  assert.deepEqual(home.map((board) => board.viewport.id), ['laptop', 'phone']);
  assert.deepEqual(mobile.map((board) => board.viewport.id), ['phone']);
  assert.equal(mobile[0]?.box.x, home[1]?.box.x, 'the phone column lines up');
});

test('a large wall is scaled to the largest size that fits the caps, and the notice says so', () => {
  const big: Viewport = { id: 'desk', label: 'Desktop', width: 1920, height: 1080 };
  const screens = Array.from({ length: 40 }, (_, index) => screen(`s${index}`, `Screen ${index}`));
  const input = inputOf(screens, [big, LAPTOP, PHONE]);
  const plan = planOf(input);
  assert.ok(plan.scale < 1 && plan.scale >= WALL_EXPORT_SCALE_MIN);
  assert.ok(plan.width <= WALL_EXPORT_SIDE_MAX && plan.height <= WALL_EXPORT_SIDE_MAX);
  assert.ok(plan.width * plan.height <= WALL_EXPORT_PIXELS_MAX);
  // Tight: the binding side is within 1% of the cap (the search found the largest scale, not just some scale).
  assert.ok(plan.height > WALL_EXPORT_SIDE_MAX * 0.99, `height ${plan.height}`);
  assert.equal(plan.boards.length, 120);
  assert.equal(wallScaleNote(plan.scale), `Saved at ${Math.round(plan.scale * 100)}% so the whole wall fits.`);
  assert.equal(wallScaleNote(1), null);
  assert.equal(wallScaleNote(0.001), 'Saved at 1% so the whole wall fits.');
});

test('a wide wall is held by the pixel cap as well as the side cap', () => {
  // Wide and tall enough that both sides fit 16 384 at some scale while width × height would pass 64 MP.
  const square: Viewport = { id: 'sq', label: 'Square', width: 3000, height: 3000 };
  const screens = Array.from({ length: 6 }, (_, index) => screen(`s${index}`, `S${index}`));
  const plan = planOf(inputOf(screens, [square, { ...square, id: 'sq2' }, { ...square, id: 'sq3' }, { ...square, id: 'sq4' }]));
  assert.ok(plan.width < WALL_EXPORT_SIDE_MAX && plan.height < WALL_EXPORT_SIDE_MAX, 'neither side is what holds it');
  assert.ok(plan.width * plan.height <= WALL_EXPORT_PIXELS_MAX, `${plan.width} × ${plan.height}`);
  assert.ok(plan.width * plan.height > WALL_EXPORT_PIXELS_MAX * 0.99, 'the pixel cap is what holds it');
});

test('a wall too big even at the smallest scale is refused', () => {
  const screens = Array.from({ length: 400 }, (_, index) => screen(`s${index}`, `S${index}`));
  assert.deepEqual(planWallExport(inputOf(screens, [PHONE])), { error: 'too-large' });
});

test('agent-written names cannot become markup, and bidi controls are removed', () => {
  const screens = [
    screen('home', '<img src=x onerror=alert(1)>'),
    screen('cart', 'Cart', { flow: { key: 'k', name: '</style><script>alert(1)</script>' } }),
    screen('pay', 'Pay "now" & ‮gnp.exe', { flow: { key: 'k', name: '</style><script>alert(1)</script>' } }),
  ];
  const plan = planOf(inputOf(screens, [PHONE], 'Shop <b>bold</b>'));
  const html = composeWallHtml(plan, {
    fill: (board, index) => (board.screen === 'pay' ? { kind: 'placeholder', text: `Couldn't render <script>x</script> at Phone` } : { kind: 'picture', src: wallPictureSrc(index) }),
  });
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>bold<\/b>/);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&lt;/style&gt;&lt;script&gt;alert(1)&lt;/script&gt; · 2 steps'));
  assert.ok(html.includes('Pay &quot;now&quot; &amp; gnp.exe'));
  assert.ok(html.includes(`Couldn&#39;t render &lt;script&gt;x&lt;/script&gt; at Phone`));
  assert.ok(!html.includes('‮'));
  // The document itself: no script, a CSP that allows only our images and inline style.
  assert.ok(html.includes(`content="default-src 'none'; img-src https://design.invalid; style-src 'unsafe-inline'"`));
  assert.equal(wallText(`a\nb\t${'x'.repeat(400)}`).length, 200);
});

test('a board picture only comes from the in-memory host', () => {
  const plan = planOf(inputOf([screen('home', 'Home')], [PHONE]));
  for (const src of ['https://example.com/a.png', 'javascript:alert(1)', 'https://design.invalid/wall/1.png" onerror="x', 'file:///etc/passwd', 'https://design.invalid/other/1.png']) {
    assert.throws(() => composeWallHtml(plan, { fill: () => ({ kind: 'picture', src }) }), WallComposeError, src);
  }
  assert.match(composeWallHtml(plan, pictures), /src="https:\/\/design\.invalid\/wall\/0\.png"/);
});

test('a plan that does not match its input is refused', () => {
  const plan = planOf(inputOf([screen('home', 'Home')], [PHONE]));
  assert.throws(() => composeWallHtml({ ...plan, boards: [] }, pictures), WallComposeError);
  assert.throws(() => composeWallHtml({ ...plan, width: plan.width + 1 }, pictures), WallComposeError);
});
