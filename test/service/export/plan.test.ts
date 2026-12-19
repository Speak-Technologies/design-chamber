// WP-A2a: export planning (src/service/export/plan.ts) and picture sizing (capture.ts), pure.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeDesign } from '../../../src/shared/design-json.ts';
import { EXPORT_ARTBOARDS_MAX, EXPORT_FILE_BYTES_MAX, EXPORT_PICTURE_PIXELS_MAX, EXPORT_PICTURE_SIDE_MAX, PDF_PAGE_CSS_PX_MAX } from '../../../src/shared/limits.ts';
import type { DesignJson } from '../../../src/shared/types.ts';
import { pdfPictureSize, pictureSize, stripPlan, stripRows } from '../../../src/service/export/capture.ts';
import { NO_BROWSER_SENTENCE, NOTHING_WRITTEN_SENTENCE, planExport, TOO_LARGE_SENTENCE, TOO_MANY_SENTENCE, wallOrder, type PlanInput } from '../../../src/service/export/plan.ts';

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

test('refusals, first that applies: nothing written, no browser, too many, too large', () => {
  const design = canvas([{ id: 'cart', title: 'Cart' }]);
  assert.equal(planExport(base(design, { exists: () => false })).response.refusal?.message, NOTHING_WRITTEN_SENTENCE);
  assert.equal(planExport(base(design, { exists: () => false, browser: 'missing' })).response.refusal?.reason, 'no-screens');
  assert.equal(planExport(base(design, { browser: 'missing' })).response.refusal?.message, NO_BROWSER_SENTENCE);

  // 40 screens × 8 sizes is exactly the cap, so a design.json the parser accepts never passes it; the
  // planner still refuses one built past it (41 screens, bypassing the parser).
  const sizes = Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, label: `V${i}`, width: 320, height: 200 }));
  const capped = canvas(Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })), sizes);
  assert.equal(planExport(base(capped)).response.refusal, null);
  const many: DesignJson = { ...capped, screens: [...capped.screens, { id: 's40', title: 'S40', file: 'screens/s40.html' }] };
  assert.ok(41 * 8 > EXPORT_ARTBOARDS_MAX);
  assert.equal(planExport(base(many)).response.refusal?.message, TOO_MANY_SENTENCE);

  // 40 full-length 2x laptop screens of 8 000 px: about 40 × 2560 × 16000 × 0.35 bytes, over 500 MB.
  const tall = canvas(Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })), [LAPTOP]);
  const heights = new Map(tall.screens.map((screen) => [`${screen.id}@laptop`, 8000] as const));
  const big = planExport(base(tall, { length: 'full', docHeights: heights }));
  assert.equal(big.response.refusal?.message, TOO_LARGE_SENTENCE);
  // The same at 1x fits.
  assert.equal(planExport(base(tall, { length: 'full', docHeights: heights, scale: 1 })).response.refusal, null);
});

test('an estimate of exactly 500 MiB is allowed; one byte-row more is refused', () => {
  // 40 laptop screens at 2x, full length 7 312 CSS px: each 2560 × 14 624 × 0.35 + 4096 = 13 107 200 bytes,
  // 40 of them exactly EXPORT_FILE_BYTES_MAX (500 × 1024 × 1024).
  const tall = canvas(Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `S${i}` })), [LAPTOP]);
  const heights = new Map(tall.screens.map((screen) => [`${screen.id}@laptop`, 7312] as const));
  const exact = planExport(base(tall, { length: 'full', docHeights: heights }));
  assert.equal(exact.response.estimateBytes, EXPORT_FILE_BYTES_MAX);
  assert.equal(exact.response.refusal, null);
  const over = planExport(base(tall, { length: 'full', docHeights: new Map([...heights, ['s0@laptop', 7313]]) }));
  assert.ok(over.response.estimateBytes > EXPORT_FILE_BYTES_MAX);
  assert.equal(over.response.refusal?.message, TOO_LARGE_SENTENCE);
});

test('the estimate grows with scale and length; a PDF counts pages', () => {
  const design = canvas([{ id: 'cart', title: 'Cart' }], [LAPTOP]);
  const one = planExport(base(design, { scale: 1 })).response.estimateBytes;
  const two = planExport(base(design, { scale: 2 })).response.estimateBytes;
  const full = planExport(base(design, { scale: 2, length: 'full' })).response.estimateBytes;
  assert.ok(two > one * 3 && full > two * 2, `${one} ${two} ${full}`);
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
