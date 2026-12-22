// WP-A2a: export planning (src/service/export/plan.ts) and picture sizing (capture.ts), pure.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeDesign } from '../../../src/shared/design-json.ts';
import { EXPORT_ARTBOARDS_MAX, EXPORT_FILE_BYTES_MAX, EXPORT_PICTURE_PIXELS_MAX, EXPORT_PICTURE_SIDE_MAX, PDF_PAGE_CSS_PX_MAX } from '../../../src/shared/limits.ts';
import type { DesignJson } from '../../../src/shared/types.ts';
import { pdfPictureSize, pictureSize, stripPlan, stripRows } from '../../../src/service/export/capture.ts';
import { NO_BROWSER_SENTENCE, NOTHING_WRITTEN_SENTENCE, PAGE_OVERHEAD_BYTES, pictureBytes, planExport, PNG_BYTES_PER_PIXEL_1X, pngBytesPerPixel, TOO_LARGE_SENTENCE, TOO_MANY_SENTENCE, wallOrder, type PlanInput } from '../../../src/service/export/plan.ts';
import { LAYOUT_SCHEMA } from '../../../src/shared/layout-json.ts';
import { resolveWalls } from '../../../src/shared/walls.ts';

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const OPTS = { fallbackTitle: 'Shop', fallbackTime: '2026-01-01T00:00:00.000Z' };

const canvas = (screens: unknown[], viewports = [LAPTOP, PHONE]): DesignJson => normalizeDesign({ kind: 'canvas', title: 'Shop', viewports, screens }, OPTS).design;

const base = (design: DesignJson, over: Partial<PlanInput> = {}): PlanInput => ({
  design,
  exists: () => true,
  kind: 'png',
  what: { scope: 'all' },
  viewports: design.viewports.map((viewport) => viewport.id),
  length: 'visible',
  scale: 2,
  browser: 'ready',
  ...over,
});

test('artboards follow wall order: a direction row lists the original then its letters', () => {
  const design = canvas([
    { id: 'cart', title: 'Cart' },
    { id: 'pay-b', title: 'Payment, bold', direction: { of: 'pay', letter: 'B', name: 'Bold' } },
    { id: 'pay', title: 'Payment' },
  ]);
  assert.deepEqual(wallOrder(design).map((screen) => screen.id), ['cart', 'pay', 'pay-b']);
  const plan = planExport(base(design, { viewports: ['laptop'] }));
  assert.deepEqual(plan.artboards.map((artboard) => artboard.label), ['Cart, Laptop', 'Payment, Laptop', 'Payment B, Laptop']);
  const direction = plan.artboards[2];
  assert.equal(direction?.letter, 'B');
  assert.equal(direction?.nameScreen, 'pay');
  assert.equal(plan.response.artboards, 3);
  assert.equal(plan.response.files, 1);
  assert.equal(plan.response.refusal, null);
});

test('unwritten screens and sizes a screen is not made at are skipped and named', () => {
  const design = canvas([
    { id: 'cart', title: 'Cart' },
    { id: 'pay', title: 'Payment', viewports: ['phone'] },
    { id: 'done', title: 'Done' },
  ]);
  const plan = planExport(base(design, { exists: (rel) => rel !== 'screens/done.html' }));
  assert.deepEqual(plan.response.skipped, { unwritten: ['Done'], missingSize: ['Payment, Laptop'] });
  assert.equal(plan.response.artboards, 3);
});

test('a chosen subset of screens is all that is planned', () => {
  const design = canvas([{ id: 'cart', title: 'Cart' }, { id: 'pay', title: 'Payment' }]);
  const plan = planExport(base(design, { what: { scope: 'screens', screens: ['pay'] }, viewports: ['phone'] }));
  assert.deepEqual(plan.artboards.map((artboard) => artboard.screen), ['pay']);
});

test('walls (AD-C4): the open wall exports the screens it shows; All walls goes wall by wall, every screen kept', () => {
  const design = { ...canvas([
    { id: 'home', title: 'Home', wall: 'site' },
    { id: 'users', title: 'Users', wall: 'admin' },
    { id: 'signup', title: 'Sign up', flow: 'Signup', wall: 'admin' },
    { id: 'verify', title: 'Verify', flow: 'Signup' },
    { id: 'about', title: 'About', wall: 'site' },
  ]), walls: [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }] } as DesignJson;
  const walls = resolveWalls(design, { schema: LAYOUT_SCHEMA, screenWall: { about: 'admin' } });
  const ids = (input: Partial<PlanInput>): (string | null)[] => planExport(base(design, { viewports: ['laptop'], walls, ...input })).artboards.map((artboard) => artboard.screen);
  assert.deepEqual(ids({ what: { scope: 'wall', wall: 'admin' } }), ['users', 'signup', 'verify', 'about'], "the flow's unmarked step follows its lead; the user's move wins");
  assert.deepEqual(ids({ what: { scope: 'wall', wall: 'site' } }), ['home']);
  assert.deepEqual(ids({ what: { scope: 'all' } }), ['home', 'users', 'signup', 'verify', 'about'], 'All walls: Site first, then Admin');
  assert.deepEqual(ids({ what: { scope: 'all' }, walls: resolveWalls(design, { schema: LAYOUT_SCHEMA, walls: { order: ['admin', 'site'] } }) }), ['users', 'signup', 'verify', 'home', 'about'], 'in the order the user set');
  assert.equal(planExport(base(design, { what: { scope: 'wall', wall: 'gone' }, walls })).response.refusal?.reason, 'no-screens', 'a wall with no screens plans nothing');
});

test('refusals, first that applies: nothing written, no browser, too many, too large', () => {
  const design = canvas([{ id: 'cart', title: 'Cart' }]);
  assert.equal(planExport(base(design, { exists: () => false })).response.refusal?.message, NOTHING_WRITTEN_SENTENCE);
  assert.equal(planExport(base(design, { exists: () => false, browser: 'missing' })).response.refusal?.reason, 'no-screens');
  assert.equal(planExport(base(design, { browser: 'missing' })).response.refusal?.message, NO_BROWSER_SENTENCE);

  // 40 screens × 8 sizes is exactly the cap. A canvas can hold 120 screens now, so a wall of more than 40
  // is refused with the sentence (the wall scope of Phase 4 PR 5 keeps a job inside one wall); the
  // planner refuses one past it (41 screens).
  const sizes = Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, label: `V${i}`, width: 320, height: 200 }));
  const capped = canvas(Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })), sizes);
  assert.equal(planExport(base(capped)).response.refusal, null);
  const many: DesignJson = { ...capped, screens: [...capped.screens, { id: 's40', title: 'S40', file: 'screens/s40.html' }] };
  assert.ok(41 * 8 > EXPORT_ARTBOARDS_MAX);
  assert.equal(planExport(base(many)).response.refusal?.message, TOO_MANY_SENTENCE);

  // 40 screens at 8 sizes (the most a design can have), full length 5 000 CSS px: at 2x each picture is
  // 2560 × 10 000 × 0.1 bytes, about 820 MB in all, over 500 MB.
  const tall = canvas(Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })), sizes.map((size) => ({ ...size, width: 1280, height: 800 })));
  const heights = new Map(tall.screens.flatMap((screen) => sizes.map((size) => [`${screen.id}@${size.id}`, 5000] as const)));
  const big = planExport(base(tall, { length: 'full', docHeights: heights }));
  assert.equal(big.response.refusal?.message, TOO_LARGE_SENTENCE);
  // The same at 1x fits: 1280 × 5 000 × 0.2 bytes each, about 410 MB.
  assert.equal(planExport(base(tall, { length: 'full', docHeights: heights, scale: 1 })).response.refusal, null);
});

test('an estimate of exactly 500 MiB is allowed; one CSS row more is refused', () => {
  // 40 screens at 8 sizes 3 840 px wide, at 1x, full length 2 128 CSS px: each 3840 × 2128 × 0.2 + 4096 =
  // 1 638 400 bytes, 320 of them exactly EXPORT_FILE_BYTES_MAX (500 × 1024 × 1024).
  const sizes = Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, label: `V${i}`, width: 3840, height: 800 }));
  const wide = canvas(Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })), sizes);
  const heights = new Map(wide.screens.flatMap((screen) => sizes.map((size) => [`${screen.id}@${size.id}`, 2128] as const)));
  const exact = planExport(base(wide, { length: 'full', scale: 1, docHeights: heights }));
  assert.equal(exact.response.artboards, EXPORT_ARTBOARDS_MAX);
  assert.equal(exact.response.estimateBytes, EXPORT_FILE_BYTES_MAX);
  assert.equal(exact.response.refusal, null);
  const over = planExport(base(wide, { length: 'full', scale: 1, docHeights: new Map([...heights, ['s0@v0', 2129]]) }));
  assert.ok(over.response.estimateBytes > EXPORT_FILE_BYTES_MAX);
  assert.equal(over.response.refusal?.message, TOO_LARGE_SENTENCE);
});

test('the rate: 0.2 bytes a pixel at 1x, halving with each doubling of the scale, never above 1x\'s', () => {
  assert.equal(PNG_BYTES_PER_PIXEL_1X, 0.2);
  assert.equal(pngBytesPerPixel(1), 0.2);
  assert.equal(pngBytesPerPixel(2), 0.1);
  assert.equal(pngBytesPerPixel(0.32), 0.2, 'the whole wall, drawn smaller than 1x');
  assert.equal(pngBytesPerPixel(Number.NaN), 0.2);
  assert.equal(pictureBytes({ width: 2560, height: 1600, scale: 2 }), 409_600 + PAGE_OVERHEAD_BYTES);
});

test('the estimate stays near the real file for flat screens (measured), and a PDF costs what its pictures cost', () => {
  // A 2x laptop picture of one viewport measured 0.05 to 0.10 bytes a pixel through the real encoder;
  // a 1x one 0.10 to 0.19. The estimate is within about 1 to 4 times of those, never under them.
  const design = canvas([{ id: 'cart', title: 'Cart' }], [LAPTOP]);
  const two = planExport(base(design, { scale: 2 })).response.estimateBytes;
  const pixels = 2560 * 1600;
  assert.ok(two >= pixels * 0.0965 && two <= pixels * 0.05 * 4 + PAGE_OVERHEAD_BYTES, `${two}`);
  const one = planExport(base(design, { scale: 1 })).response.estimateBytes;
  assert.ok(one >= 1280 * 800 * 0.186 && one <= 1280 * 800 * 0.1 * 4, `${one}`);
  // The PDF stores the same compressed rows at 2x.
  assert.equal(planExport(base(design, { kind: 'pdf' })).response.estimateBytes, two);
});

test('the estimate grows with scale and length; a PDF counts pages', () => {
  const design = canvas([{ id: 'cart', title: 'Cart' }], [LAPTOP]);
  const one = planExport(base(design, { scale: 1 })).response.estimateBytes;
  const two = planExport(base(design, { scale: 2 })).response.estimateBytes;
  const full = planExport(base(design, { scale: 2, length: 'full' })).response.estimateBytes;
  assert.ok(two > one * 1.5 && full > two * 2, `${one} ${two} ${full}`);
  const pdf = planExport(base(design, { kind: 'pdf' })).response;
  assert.equal(pdf.pages, 1);
});

test('a page plans one artboard per chosen size, and refuses without its HTML', () => {
  const page = normalizeDesign({ kind: 'page', title: 'Landing', viewports: [LAPTOP, PHONE] }, OPTS).design;
  const plan = planExport(base(page, { viewports: ['phone'] }));
  assert.deepEqual(plan.artboards.map((artboard) => [artboard.file, artboard.screen, artboard.viewport.id]), [['index.html', null, 'phone']]);
  assert.equal(planExport(base(page, { exists: () => false })).response.refusal?.reason, 'no-screens');
});

test('pictureSize: visible area, full length, and the 2x cut at 8 192 CSS px', () => {
  assert.deepEqual(pictureSize({ viewport: LAPTOP, length: 'visible', docHeight: 5000, scale: 2 }), { cssWidth: 1280, cssHeight: 800, width: 2560, height: 1600, scale: 2, cut: false });
  const full = pictureSize({ viewport: PHONE, length: 'full', docHeight: 3000.4, scale: 1 });
  assert.equal(full.cssHeight, 3001);
  assert.equal(full.cut, false);
  const tall = pictureSize({ viewport: PHONE, length: 'full', docHeight: 20_000, scale: 2 });
  assert.equal(tall.cssHeight, EXPORT_PICTURE_SIDE_MAX / 2);
  assert.equal(tall.height, EXPORT_PICTURE_SIDE_MAX);
  assert.equal(tall.cut, true);
  // A wide picture is held by the pixel cap before the side cap.
  const wide = pictureSize({ viewport: { id: 'w', label: 'W', width: 7000, height: 800 }, length: 'full', docHeight: 16_000, scale: 2 });
  assert.ok(wide.width * wide.height <= EXPORT_PICTURE_PIXELS_MAX);
  assert.equal(wide.cut, true);
});

test('pdfPictureSize: the page stops at the PDF cap and the scale is lowered, not cut more', () => {
  const size = pdfPictureSize({ viewport: LAPTOP, length: 'full', docHeight: 50_000 });
  assert.equal(size.cssHeight, PDF_PAGE_CSS_PX_MAX);
  assert.equal(size.cut, true);
  assert.ok(size.scale < 2 && size.height <= EXPORT_PICTURE_SIDE_MAX && size.width * size.height <= EXPORT_PICTURE_PIXELS_MAX);
  const small = pdfPictureSize({ viewport: PHONE, length: 'visible', docHeight: null });
  assert.equal(small.scale, 2);
  assert.equal(small.width, 780);
});

test('strips cover the picture exactly, each at most the strip height', () => {
  for (const [cssHeight, scale] of [[3001, 2], [800, 1], [8192, 2], [17, 1.37]] as const) {
    const strips = stripPlan(cssHeight, scale, 1000);
    assert.equal(strips.reduce((sum, strip) => sum + strip.height, 0), cssHeight);
    assert.equal(strips.reduce((sum, strip) => sum + stripRows(strip, scale), 0), Math.round(cssHeight * scale));
    for (const strip of strips) assert.ok(strip.height * scale <= 1000 + 1);
  }
});
