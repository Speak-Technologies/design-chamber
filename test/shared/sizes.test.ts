// The pure size rules (library and canvas AD-C7, WP-C4): responsive widths clamp 320 to 1,920 and snap
// at 12 px to the design's widths; a print board shows at most 20 pages with "and N more pages"; paper
// boxes, labels, new ids, equality, the arranged width the check pictures, and the page-break test.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatViewport, VIEWPORT_TABLET } from '../../src/shared/agent/context.ts';
import { VIEWPORT_LAPTOP, VIEWPORT_PHONE } from '../../src/shared/design-json.ts';
import { PRINT_WALL_PAGES_MAX, RESPONSIVE_SNAP_PX, RESPONSIVE_WIDTH_MAX, RESPONSIVE_WIDTH_MIN, VIEWPORT_ID_PATTERN } from '../../src/shared/limits.ts';
import {
  arrangedWidthOf,
  clampResponsiveWidth,
  crossesPageBreak,
  morePagesText,
  newViewportId,
  paperBox,
  paperOf,
  parseSizeLabel,
  printPageCount,
  printPagesShown,
  sameSize,
  SIZE_PRESETS,
  snapResponsiveWidth,
  viewportJson,
} from '../../src/shared/sizes.ts';
import { isViewportHeight, isViewportWidth } from '../../src/shared/sizes.ts';

test('responsive widths clamp to 320..1,920 in whole px; anything not a number is the minimum', () => {
  const rows: [number, number][] = [
    [100, RESPONSIVE_WIDTH_MIN],
    [319.4, RESPONSIVE_WIDTH_MIN],
    [320, 320],
    [1104.4, 1104],
    [1104.6, 1105],
    [1920, 1920],
    [1921, RESPONSIVE_WIDTH_MAX],
    [1e9, RESPONSIVE_WIDTH_MAX],
    [-5, RESPONSIVE_WIDTH_MIN],
    [Number.NaN, RESPONSIVE_WIDTH_MIN],
    [Number.POSITIVE_INFINITY, RESPONSIVE_WIDTH_MIN],
  ];
  for (const [input, expected] of rows) assert.equal(clampResponsiveWidth(input), expected, String(input));
});

test(`a dragged width snaps to a design width within ${RESPONSIVE_SNAP_PX} px, the nearest one, never outside the range`, () => {
  const widths = [390, 1280, 1290, 2400];
  assert.deepEqual(snapResponsiveWidth(1268, widths), { width: 1280, snapped: 1280 }, 'exactly 12 px away snaps');
  assert.deepEqual(snapResponsiveWidth(1267, widths), { width: 1267, snapped: null }, '13 px away does not');
  assert.deepEqual(snapResponsiveWidth(1286, widths), { width: 1290, snapped: 1290 }, 'the nearer of two');
  assert.deepEqual(snapResponsiveWidth(1285, widths), { width: 1280, snapped: 1280 }, 'a tie goes to the first');
  assert.deepEqual(snapResponsiveWidth(5000, widths), { width: 1920, snapped: null }, 'a width outside the range never snaps to it');
  assert.deepEqual(snapResponsiveWidth(300, widths), { width: 320, snapped: null });
  assert.deepEqual(snapResponsiveWidth(395, [390.5, Number.NaN]), { width: 395, snapped: null }, 'only whole widths snap');
});

test('the arranged width of a responsive board: from layout.json, clamped; none for a fixed size or its own width', () => {
  const web = { id: 'web', width: 1104, kind: 'responsive' as const };
  const layout = { boards: { 'a:home@web': { wall: 'main', x: 0, y: 0, w: 5000 }, 'a:about@web': { wall: 'main', x: 0, y: 0, w: 1104 }, 'a:home@laptop': { wall: 'main', x: 0, y: 0, w: 900 } } };
  assert.equal(arrangedWidthOf(layout, 'home', web), RESPONSIVE_WIDTH_MAX);
  assert.equal(arrangedWidthOf(layout, 'about', web), null, 'its own width: nothing extra');
  assert.equal(arrangedWidthOf(layout, 'home', { id: 'laptop', width: 1280 }), null, 'a fixed size has no arranged width');
  assert.equal(arrangedWidthOf(null, 'home', web), null);
  assert.equal(arrangedWidthOf({}, 'home', web), null);
});

test(`a print board shows at most ${PRINT_WALL_PAGES_MAX} pages and says how many more`, () => {
  assert.equal(printPageCount(3 * 1056, 1056), 3);
  assert.equal(printPageCount(3 * 1056 + 0.4, 1056), 3, 'a sub-pixel overrun is rounding');
  assert.equal(printPageCount(3 * 1056 + 1, 1056), 4);
  assert.equal(printPageCount(10, 1056), 1);
  assert.equal(printPageCount(0, 1056), 1);
  assert.equal(printPageCount(Number.NaN, 1056), 1);
  assert.equal(printPageCount(5000, 0), 1);
  assert.deepEqual(printPagesShown(3), { shown: 3, more: 0 });
  assert.deepEqual(printPagesShown(20), { shown: 20, more: 0 });
  assert.deepEqual(printPagesShown(21), { shown: 20, more: 1 });
  assert.deepEqual(printPagesShown(250), { shown: 20, more: 230 });
  assert.deepEqual(printPagesShown(Number.NaN), { shown: 1, more: 0 });
  assert.equal(morePagesText(0), '');
  assert.equal(morePagesText(1), 'and 1 more page');
  assert.equal(morePagesText(1230), 'and 1,230 more pages');
});

test('a text box is cut by a page break only when a break runs through it, not when it touches one', () => {
  const page = 1000;
  assert.equal(crossesPageBreak({ y: 980, h: 40 }, page, 2), true);
  assert.equal(crossesPageBreak({ y: 960, h: 40 }, page, 2), false, 'ends at the break');
  assert.equal(crossesPageBreak({ y: 1000, h: 40 }, page, 2), false, 'starts at the break');
  assert.equal(crossesPageBreak({ y: 1980, h: 40 }, page, 2), false, 'the last page has no break below it');
  assert.equal(crossesPageBreak({ y: 1980, h: 40 }, page, 3), true);
  assert.equal(crossesPageBreak({ y: 100, h: 2500 }, page, 3), true, 'a box taller than a page');
  assert.equal(crossesPageBreak({ y: 999.5, h: 1 }, page, 2), false, 'a hairline');
  assert.equal(crossesPageBreak({ y: Number.NaN, h: 40 }, page, 2), false);
});

test('paper boxes at 96 dpi, turned for landscape, and back from a width and height', () => {
  assert.deepEqual(paperBox('letter'), { width: 816, height: 1056 });
  assert.deepEqual(paperBox('a4', 'landscape'), { width: 1123, height: 794 });
  assert.deepEqual(paperOf(1056, 816), { paper: 'letter', orientation: 'landscape' });
  assert.deepEqual(paperOf(794, 1123), { paper: 'a4', orientation: 'portrait' });
  assert.equal(paperOf(800, 1000), null);
});

test('the Tablet preset and the agent viewport agree on one size: 834×1194', () => {
  const tablet = SIZE_PRESETS.find((preset) => preset.id === 'tablet');
  assert.ok(tablet, 'the Tablet preset exists');
  assert.deepEqual([tablet.width, tablet.height], [VIEWPORT_TABLET.width, VIEWPORT_TABLET.height]);
  assert.equal(formatViewport(VIEWPORT_TABLET), 'Tablet 834×1194');
});

test('the presets: Laptop and Phone are the defaults, every one is inside the viewport bounds, ids are usable', () => {
  const byId = new Map(SIZE_PRESETS.map((preset) => [preset.id, preset]));
  assert.deepEqual([byId.get('laptop')?.width, byId.get('laptop')?.height], [VIEWPORT_LAPTOP.width, VIEWPORT_LAPTOP.height]);
  assert.deepEqual([byId.get('phone')?.width, byId.get('phone')?.height], [VIEWPORT_PHONE.width, VIEWPORT_PHONE.height]);
  for (const preset of SIZE_PRESETS) {
    assert.ok(isViewportWidth(preset.width) && isViewportHeight(preset.height), preset.id);
    assert.match(preset.id, VIEWPORT_ID_PATTERN);
    assert.equal(parseSizeLabel(preset.label), preset.label);
    if (preset.kind === 'print') assert.deepEqual(paperOf(preset.width, preset.height), { paper: preset.paper, orientation: preset.orientation });
  }
  assert.equal(new Set(SIZE_PRESETS.map((preset) => preset.id)).size, SIZE_PRESETS.length);
});

test('labels: one line, 1 to 40 characters, no control or invisible character', () => {
  assert.equal(parseSizeLabel('  Small   laptop '), 'Small laptop');
  for (const bad of ['', '   ', 'x'.repeat(41), 'a\nb', 'a‮b', 'a​b', 'a\u0000b', 7, null, undefined, ['Phone']]) assert.equal(parseSizeLabel(bad), null, JSON.stringify(bad));
});

test('a new id from a label: ASCII, never one taken (ignoring case), a stem for a label with no letters', () => {
  assert.equal(newViewportId('Social post', new Set()), 'social-post');
  assert.equal(newViewportId('Tablet', new Set(['TABLET'])), 'tablet-2');
  assert.equal(newViewportId('Tablet', new Set(['tablet', 'tablet-2'])), 'tablet-3');
  assert.equal(newViewportId('日本', new Set()), 'size');
  assert.equal(newViewportId('Écran', new Set()), 'ecran');
  assert.equal(newViewportId('Straße groß', new Set()), 'strasse-gross');
  const long = newViewportId('x'.repeat(40), new Set());
  assert.ok(long !== null && VIEWPORT_ID_PATTERN.test(long) && VIEWPORT_ID_PATTERN.test(`${long}-999`));
  assert.equal(newViewportId('a', new Set(['a', ...Array.from({ length: 998 }, (_, index) => `a-${index + 2}`)])), null);
});

test('two sizes are the same size by width, height, kind (absent is fixed) and, for print, paper and orientation', () => {
  assert.equal(sameSize({ width: 800, height: 600 }, { width: 800, height: 600, kind: 'fixed' }), true);
  assert.equal(sameSize({ width: 800, height: 600 }, { width: 800, height: 600, kind: 'responsive' }), false);
  assert.equal(sameSize({ width: 816, height: 1056, kind: 'print', paper: 'letter' }, { width: 816, height: 1056, kind: 'print' }), false);
  assert.deepEqual(viewportJson({ id: 'a', label: 'A', width: 800, height: 600, kind: 'fixed' }), { id: 'a', label: 'A', width: 800, height: 600 });
  assert.deepEqual(viewportJson({ id: 'p', label: 'P', width: 816, height: 1056, kind: 'print', paper: 'letter', orientation: 'portrait' }), {
    id: 'p',
    label: 'P',
    width: 816,
    height: 1056,
    kind: 'print',
    paper: 'letter',
    orientation: 'portrait',
  });
});
