import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PRINT_WALL_PAGES_MAX, RESPONSIVE_WIDTH_MAX, RESPONSIVE_WIDTH_MIN, VIEWPORT_LABEL_MAX, VIEWPORTS_MAX } from '../../src/shared/limits.ts';
import {
  NO_RESPONSIVE_MESSAGE,
  PAPER_MESSAGE,
  RESPONSIVE_BOUNDS_MESSAGE,
  SIZE_ALREADY_MESSAGE,
  SIZE_BOUNDS_MESSAGE,
  SIZE_LABEL_MESSAGE,
  SIZE_LAST_MESSAGE,
  SIZE_NAME_SAME_MESSAGE,
  SIZE_NAME_TAKEN_MESSAGE,
  SIZE_SAME_MESSAGE,
  SIZES_CAP_MESSAGE,
} from '../../src/shared/sizes.ts';
import type { Viewport } from '../../src/shared/types.ts';
import { artboardLabel } from '../../src/ui/model/format.ts';
import {
  CHANGE_FAMILY_MESSAGE,
  changeChoices,
  customChange,
  customViewport,
  heightPatch,
  KEY_STEP_PX,
  KEY_STEP_SHIFT_PX,
  morePagesLine,
  pageStrip,
  parseWholeNumber,
  presetGroups,
  printBoxHeight,
  removeNoticeText,
  removeOffReason,
  resizePatch,
  responsiveKey,
  saveWidthOffReason,
  saveWidthProblem,
  sizeMenuEntries,
  sizeNameProblem,
  sizeRequest,
  sizesOffReason,
  thumbnailPatch,
  widthFromDrag,
  widthReadout,
  widthValueText,
} from '../../src/ui/model/size-presets.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const WIDE: Viewport = { id: 'responsive', label: 'Responsive', width: 1280, height: 800, kind: 'responsive' };
const LETTER: Viewport = { id: 'letter', label: 'Letter', width: 816, height: 1056, kind: 'print', paper: 'letter', orientation: 'portrait' };
const FLYER: Viewport = { id: 'flyer', label: 'Flyer', width: 600, height: 900, kind: 'print' };

const choice = (viewports: readonly Viewport[], id: string, orientation: 'portrait' | 'landscape' = 'portrait') => {
  for (const group of presetGroups({ shown: viewports, orientation, capped: false })) {
    const found = group.choices.find((one) => one.id === id);
    if (found !== undefined) return found;
  }
  throw new Error(`no preset ${id}`);
};

// ---- the picker's groups ----

test('the picker groups the presets: screens, other, print, responsive', () => {
  const groups = presetGroups({ shown: [], orientation: 'portrait', capped: false });
  assert.deepEqual(groups.map((group) => group.id), ['screens', 'other', 'print', 'responsive']);
  assert.deepEqual(groups[0]?.choices.map((one) => one.label), ['Phone', 'Tablet', 'Laptop', 'Desktop']);
  assert.deepEqual(groups[1]?.choices.map((one) => one.label), ['Social post', 'Story', 'Poster A3', 'Slide']);
  assert.deepEqual(groups[2]?.choices.map((one) => one.label), ['Letter', 'A4']);
  assert.deepEqual(groups[3]?.choices.map((one) => one.label), ['Responsive']);
});

test('every preset says its size in words and none is off on a fresh screen', () => {
  for (const group of presetGroups({ shown: [], orientation: 'portrait', capped: false })) {
    assert.ok(group.title.length > 0);
    for (const one of group.choices) {
      assert.equal(one.off, null, one.id);
      assert.match(one.detail, /\d/);
      assert.ok(!one.detail.includes('—'), 'no em dash');
    }
  }
  assert.equal(choice([], 'laptop').detail, '1280 × 800');
  assert.equal(choice([], 'responsive').detail, '320 to 1,920 wide');
  assert.equal(choice([], 'letter').detail, '816 × 1056, portrait');
});

test('a size the screen already shows is off with the service sentence', () => {
  assert.equal(choice([LAPTOP], 'laptop').off, SIZE_ALREADY_MESSAGE);
  assert.equal(choice([LAPTOP], 'phone').off, null);
  assert.equal(choice([LETTER], 'letter').off, SIZE_ALREADY_MESSAGE);
  // The same paper turned is a different size.
  assert.equal(choice([LETTER], 'letter', 'landscape').off, null);
});

test('print presets follow the orientation: the box turns and the name says so', () => {
  const portrait = choice([], 'a4', 'portrait');
  const landscape = choice([], 'a4', 'landscape');
  assert.deepEqual([portrait.width, portrait.height, portrait.label], [794, 1123, 'A4']);
  assert.deepEqual([landscape.width, landscape.height, landscape.label], [1123, 794, 'A4 landscape']);
  assert.equal(landscape.orientation, 'landscape');
  assert.equal(landscape.paper, 'a4');
});

test('a full design (8 sizes) turns off every preset the design does not already have', () => {
  const groups = presetGroups({ shown: [], orientation: 'portrait', capped: true, designSizes: [LAPTOP] });
  const laptop = groups[0]?.choices.find((one) => one.id === 'laptop');
  const tablet = groups[0]?.choices.find((one) => one.id === 'tablet');
  assert.equal(laptop?.off, null);
  assert.equal(tablet?.off, SIZES_CAP_MESSAGE);
  assert.equal(SIZES_CAP_MESSAGE.includes(String(VIEWPORTS_MAX)), true);
});

// ---- custom sizes ----

test('a custom size is checked field by field with the service sentences', () => {
  const ok = customViewport({ label: ' Wide  slide ', width: '1600', height: '900', kind: 'fixed' });
  assert.deepEqual(ok, { ok: true, viewport: { label: 'Wide slide', width: 1600, height: 900 } });
  assert.deepEqual(customViewport({ label: '', width: '1600', height: '900', kind: 'fixed' }), { ok: false, field: 'label', problem: SIZE_LABEL_MESSAGE });
  assert.deepEqual(customViewport({ label: 'x'.repeat(VIEWPORT_LABEL_MAX + 1), width: '1600', height: '900', kind: 'fixed' }), { ok: false, field: 'label', problem: SIZE_LABEL_MESSAGE });
  assert.deepEqual(customViewport({ label: 'A', width: '199', height: '900', kind: 'fixed' }), { ok: false, field: 'width', problem: SIZE_BOUNDS_MESSAGE });
  assert.deepEqual(customViewport({ label: 'A', width: '3841', height: '900', kind: 'fixed' }), { ok: false, field: 'width', problem: SIZE_BOUNDS_MESSAGE });
  assert.deepEqual(customViewport({ label: 'A', width: '1600', height: '4321', kind: 'fixed' }), { ok: false, field: 'height', problem: SIZE_BOUNDS_MESSAGE });
  assert.deepEqual(customViewport({ label: 'A', width: '', height: '900', kind: 'fixed' }), { ok: false, field: 'width', problem: SIZE_BOUNDS_MESSAGE });
  assert.deepEqual(customViewport({ label: 'A', width: '1600', height: '1e3', kind: 'fixed' }), { ok: false, field: 'height', problem: SIZE_BOUNDS_MESSAGE });
});

test('a custom responsive size keeps its width between 320 and 1,920', () => {
  assert.deepEqual(customViewport({ label: 'Fluid', width: '1921', height: '900', kind: 'responsive' }), { ok: false, field: 'width', problem: RESPONSIVE_BOUNDS_MESSAGE });
  assert.deepEqual(customViewport({ label: 'Fluid', width: '319', height: '900', kind: 'responsive' }), { ok: false, field: 'width', problem: RESPONSIVE_BOUNDS_MESSAGE });
  assert.deepEqual(customViewport({ label: 'Fluid', width: '1920', height: '900', kind: 'responsive' }), { ok: true, viewport: { label: 'Fluid', width: 1920, height: 900, kind: 'responsive' } });
  assert.deepEqual(customViewport({ label: 'Fluid', width: '320', height: '900', kind: 'responsive' }), { ok: true, viewport: { label: 'Fluid', width: 320, height: 900, kind: 'responsive' } });
});

test('a custom print size is a print size with no paper', () => {
  assert.deepEqual(customViewport({ label: 'Flyer', width: '600', height: '900', kind: 'print' }), { ok: true, viewport: { label: 'Flyer', width: 600, height: 900, kind: 'print' } });
});

test('change size to a typed width and height keeps the size family', () => {
  assert.deepEqual(customChange(LAPTOP, '1500', '900'), { ok: true, width: 1500, height: 900 });
  assert.deepEqual(customChange(LAPTOP, '100', '900'), { ok: false, field: 'width', problem: SIZE_BOUNDS_MESSAGE });
  assert.deepEqual(customChange(WIDE, '2000', '900'), { ok: false, field: 'width', problem: RESPONSIVE_BOUNDS_MESSAGE });
  assert.deepEqual(customChange(LETTER, '800', '900'), { ok: false, field: 'width', problem: PAPER_MESSAGE });
  assert.deepEqual(customChange(LETTER, '1123', '794'), { ok: true, width: 1123, height: 794 });
  assert.deepEqual(customChange(FLYER, '700', '900'), { ok: true, width: 700, height: 900 });
});

test('typed numbers: whole digits only, nothing the browser would stretch', () => {
  assert.equal(parseWholeNumber('1280'), 1280);
  assert.equal(parseWholeNumber(' 1280 '), 1280);
  for (const bad of ['', ' ', '12.5', '1e3', '-5', '+5', '0x10', '１２３', '12 34', 'NaN', 'Infinity', '٣٤٥', '1,280', '123456', '1'.repeat(400)]) assert.equal(parseWholeNumber(bad), null, JSON.stringify(bad));
});

test('hostile names are refused: controls, invisible marks, direction overrides, a long line', () => {
  const hostile = ['a\nb', 'a\tb', 'a\u0000b', 'a‮b', 'a​b', 'a b', 'a﻿b', '\u{e0041}tag', '     ', '', 'x'.repeat(VIEWPORT_LABEL_MAX + 1)];
  for (const name of hostile) {
    assert.equal(sizeNameProblem(name, [LAPTOP], null), SIZE_LABEL_MESSAGE, JSON.stringify(name));
    assert.deepEqual(customViewport({ label: name, width: '800', height: '800', kind: 'fixed' }), { ok: false, field: 'label', problem: SIZE_LABEL_MESSAGE }, JSON.stringify(name));
  }
  // A name made of markup is only text; it is sent as it is and shown as text.
  assert.equal(sizeNameProblem('<img src=x onerror=alert(1)>', [LAPTOP], null), null);
});

// ---- rename ----

test('rename: a name that differs only in Unicode form is the same name (NFC), like the service', () => {
  const cafe = { ...PHONE, label: 'Caf\u00e9' };
  assert.equal(sizeNameProblem('Cafe\u0301', [LAPTOP, cafe], 'laptop'), SIZE_NAME_TAKEN_MESSAGE, 'e + combining acute equals the single letter');
  assert.equal(sizeNameProblem('CAFE\u0301', [LAPTOP, cafe], 'laptop'), SIZE_NAME_TAKEN_MESSAGE);
  assert.equal(sizeNameProblem('Cafe\u0301', [cafe], cafe.id), SIZE_NAME_SAME_MESSAGE, 'its own name in the other form says nothing changed');
});

test('rename: a taken name in any case is refused, its own name says nothing changed', () => {
  assert.equal(sizeNameProblem('phone', [LAPTOP, PHONE], 'laptop'), SIZE_NAME_TAKEN_MESSAGE);
  assert.equal(sizeNameProblem('PHONE', [LAPTOP, PHONE], 'laptop'), SIZE_NAME_TAKEN_MESSAGE);
  assert.equal(sizeNameProblem('Laptop', [LAPTOP, PHONE], 'laptop'), SIZE_NAME_SAME_MESSAGE);
  assert.equal(sizeNameProblem('Laptop large', [LAPTOP, PHONE], 'laptop'), null);
  assert.equal(sizeNameProblem('  Laptop large  ', [LAPTOP, PHONE], 'laptop'), null);
});

// ---- requests ----

const detail = { screensStamp: 'a'.repeat(64) };

test('requests carry the screen-list stamp, the screen and one action', () => {
  const add = sizeRequest(detail, 'home', { kind: 'add', viewport: { label: 'Phone', width: 390, height: 844 } });
  assert.deepEqual(add, { op: 'size', screens: 'a'.repeat(64), screen: 'home', action: { kind: 'add', viewport: { label: 'Phone', width: 390, height: 844 } } });
  assert.equal(sizeRequest({ screensStamp: null }, 'home', { kind: 'remove', viewport: 'laptop' }), null);
});

test('a preset becomes the exact viewport the service wants', () => {
  assert.deepEqual(choice([], 'phone').viewport, { label: 'Phone', width: 390, height: 844 });
  assert.deepEqual(choice([], 'letter').viewport, { label: 'Letter', width: 816, height: 1056, kind: 'print', paper: 'letter', orientation: 'portrait' });
  assert.deepEqual(choice([], 'a4', 'landscape').viewport, { label: 'A4 landscape', width: 1123, height: 794, kind: 'print', paper: 'a4', orientation: 'landscape' });
  assert.deepEqual(choice([], 'responsive').viewport, { label: 'Responsive', width: 1280, height: 800, kind: 'responsive' });
});

test('change size: a screen can only move to a size of its own family', () => {
  const flat = (current: Viewport) => changeChoices(current, { orientation: 'portrait' }).flatMap((group) => group.choices);
  const fixed = flat(LAPTOP);
  assert.equal(fixed.find((one) => one.id === 'tablet')?.off, null);
  assert.equal(fixed.find((one) => one.id === 'laptop')?.off, SIZE_SAME_MESSAGE);
  assert.equal(fixed.find((one) => one.id === 'letter')?.off, CHANGE_FAMILY_MESSAGE);
  assert.equal(fixed.find((one) => one.id === 'responsive')?.off, CHANGE_FAMILY_MESSAGE);
  const print = flat(LETTER);
  assert.equal(print.find((one) => one.id === 'a4')?.off, null);
  assert.equal(print.find((one) => one.id === 'letter')?.off, SIZE_SAME_MESSAGE);
  assert.equal(print.find((one) => one.id === 'tablet')?.off, CHANGE_FAMILY_MESSAGE);
  const fluid = flat(WIDE);
  assert.equal(fluid.find((one) => one.id === 'story')?.off, null, '1080 wide is inside 320 to 1,920');
  assert.equal(fluid.find((one) => one.id === 'slide')?.off, null, '1920 wide is the edge');
  assert.equal(fluid.find((one) => one.id === 'laptop')?.off, SIZE_SAME_MESSAGE);
  assert.equal(CHANGE_FAMILY_MESSAGE.includes('—'), false);
});

// ---- the width of a responsive board ----

test('dragging clamps to 320 and 1,920, rounds to whole pixels and never goes NaN', () => {
  assert.equal(widthFromDrag(1000, -5000, 1, []).width, RESPONSIVE_WIDTH_MIN);
  assert.equal(widthFromDrag(1000, 5000, 1, []).width, RESPONSIVE_WIDTH_MAX);
  assert.equal(widthFromDrag(1000, 100.4, 1, []).width, 1100);
  assert.equal(widthFromDrag(1000, 100, 0.5, []).width, 1200, 'zoomed out: 100 screen px is 200 board px');
  assert.equal(widthFromDrag(1000, Number.NaN, 1, []).width, 1000);
  assert.equal(widthFromDrag(1000, 10, 0, []).width, 1000, 'a zero scale moves nothing');
  assert.equal(widthFromDrag(Number.NaN, 0, 1, []).width, RESPONSIVE_WIDTH_MIN);
  assert.equal(widthFromDrag(1000, Infinity, 1, []).width, 1000);
  assert.equal(widthFromDrag(1900, 100, 1, []).width, RESPONSIVE_WIDTH_MAX, 'the edge holds');
  assert.equal(widthFromDrag(340, -100, 1, []).width, RESPONSIVE_WIDTH_MIN, 'and so does the other');
});

test('dragging snaps to a design width within 12 px and only then', () => {
  const widths = [390, 1280];
  assert.deepEqual(widthFromDrag(1200, 80, 1, widths), { width: 1280, snapped: 1280 });
  assert.deepEqual(widthFromDrag(1200, 68, 1, widths), { width: 1280, snapped: 1280 }, '12 px away still snaps');
  assert.deepEqual(widthFromDrag(1200, 67, 1, widths), { width: 1267, snapped: null }, '13 px away does not');
  assert.deepEqual(widthFromDrag(500, -100, 1, widths), { width: 390, snapped: 390 }, '10 px from 390');
  assert.deepEqual(widthFromDrag(500, -122, 1, widths), { width: 390, snapped: 390 }, '12 px below 390');
  assert.deepEqual(widthFromDrag(500, -123, 1, widths), { width: 377, snapped: null }, '13 px below it does not');
  // A width outside the responsive range is never a snap target.
  assert.deepEqual(widthFromDrag(500, -300, 1, [200, 3000]), { width: 320, snapped: null });
});

test('the keyboard moves 12 px, or 120 with Shift, clamped, with no snap (so it never sticks)', () => {
  assert.equal(KEY_STEP_PX, 12);
  assert.equal(KEY_STEP_SHIFT_PX, 120);
  assert.equal(responsiveKey(1000, 'ArrowRight', false), 1012);
  assert.equal(responsiveKey(1000, 'ArrowLeft', false), 988);
  assert.equal(responsiveKey(1000, 'ArrowUp', false), 1012);
  assert.equal(responsiveKey(1000, 'ArrowDown', false), 988);
  assert.equal(responsiveKey(1000, 'ArrowRight', true), 1120);
  assert.equal(responsiveKey(1000, 'ArrowLeft', true), 880);
  assert.equal(responsiveKey(1900, 'ArrowRight', true), RESPONSIVE_WIDTH_MAX);
  assert.equal(responsiveKey(330, 'ArrowLeft', true), RESPONSIVE_WIDTH_MIN);
  assert.equal(responsiveKey(1000, 'Home', false), RESPONSIVE_WIDTH_MIN);
  assert.equal(responsiveKey(1000, 'End', false), RESPONSIVE_WIDTH_MAX);
  // 12 px from a width a snap would catch: the key still goes there.
  assert.equal(responsiveKey(1268, 'ArrowRight', false), 1280);
  assert.equal(responsiveKey(1280, 'ArrowLeft', false), 1268);
  assert.equal(responsiveKey(1000, 'a', false), null);
  assert.equal(responsiveKey(1000, 'Enter', false), null);
});

test('the live readout says the width, and what it matches', () => {
  assert.equal(widthReadout(1104, null), '1,104 wide');
  assert.equal(widthReadout(1280, 'Laptop'), '1,280 wide, same as Laptop');
  assert.equal(widthValueText(1104), '1,104 px wide');
});

// ---- Save as a size ----

test('Save as a size needs a responsive board dragged off its own width', () => {
  assert.equal(saveWidthOffReason({ responsive: false, arranged: null, own: 1280 }), NO_RESPONSIVE_MESSAGE);
  assert.equal(saveWidthOffReason({ responsive: true, arranged: null, own: 1280 }), 'Drag this board to a new width first.');
  assert.equal(saveWidthOffReason({ responsive: true, arranged: 1280, own: 1280 }), 'Drag this board to a new width first.');
  assert.equal(saveWidthOffReason({ responsive: true, arranged: 1104, own: 1280 }), null);
  assert.equal(saveWidthProblem('', [LAPTOP]), SIZE_LABEL_MESSAGE);
  assert.equal(saveWidthProblem('Wide', [LAPTOP]), null);
});

// ---- Remove ----

test('the last size cannot be removed, and the control says why', () => {
  assert.equal(removeOffReason(1), SIZE_LAST_MESSAGE);
  assert.equal(removeOffReason(0), SIZE_LAST_MESSAGE);
  assert.equal(removeOffReason(2), null);
});

test('the remove notice keeps the service label and adds which screens fell back', () => {
  assert.equal(removeNoticeText({ label: 'Removed the size "Phone"', detail: 'Home now shows Laptop.' }), 'Removed the size "Phone". Home now shows Laptop.');
  assert.equal(removeNoticeText({ label: 'Removed the size "Phone"' }), 'Removed the size "Phone"');
  assert.equal(removeNoticeText({ label: 'Removed the size "Phone"', detail: '' }), 'Removed the size "Phone"');
});

// ---- the menu ----

const menuInput = (over: Partial<Parameters<typeof sizeMenuEntries>[0]> = {}): Parameters<typeof sizeMenuEntries>[0] => ({
  off: null,
  viewport: LAPTOP,
  sizes: 2,
  arranged: null,
  thumbnail: false,
  layoutOff: null,
  ...over,
});
const byId = (entries: ReturnType<typeof sizeMenuEntries>, id: string) => entries.find((entry): entry is Extract<(typeof entries)[number], { id: string }> => 'id' in entry && entry.id === id);
const idsOf = (entries: ReturnType<typeof sizeMenuEntries>): string[] => entries.flatMap((entry) => ('id' in entry ? [entry.id] : []));

test('the sizes menu: add and change always, save only on a responsive board, remove with its reason', () => {
  assert.deepEqual(idsOf(sizeMenuEntries(menuInput())), ['size-add', 'size-change', 'size-rename', 'size-remove', 'size-thumbnail']);
  const fluid = sizeMenuEntries(menuInput({ viewport: WIDE, arranged: 1104 }));
  assert.deepEqual(idsOf(fluid), ['size-add', 'size-change', 'size-save', 'size-rename', 'size-remove', 'size-thumbnail']);
  assert.equal(byId(fluid, 'size-save')?.disabled, undefined);
  const flat = sizeMenuEntries(menuInput({ viewport: WIDE, arranged: null }));
  assert.equal(byId(flat, 'size-save')?.disabled, true);
  assert.equal(byId(flat, 'size-save')?.reason, 'Drag this board to a new width first.');
  const only = sizeMenuEntries(menuInput({ sizes: 1 }));
  assert.equal(byId(only, 'size-remove')?.disabled, true);
  assert.equal(byId(only, 'size-remove')?.reason, SIZE_LAST_MESSAGE);
  assert.equal(byId(only, 'size-remove')?.destructive, true);
});

test('an old version on show turns every change off with one reason', () => {
  const off = sizesOffReason({ viewing: true, detail: { designJson: 'ok', screensStamp: 'x' } });
  assert.equal(off, 'Back to the current design to change sizes.');
  const entries = sizeMenuEntries(menuInput({ off, viewport: WIDE, arranged: 1104 }));
  for (const id of ['size-add', 'size-change', 'size-save', 'size-rename', 'size-remove', 'size-thumbnail']) {
    assert.equal(byId(entries, id)?.disabled, true, id);
    assert.equal(byId(entries, id)?.reason, off, id);
  }
  assert.equal(sizesOffReason({ viewing: false, detail: { designJson: 'ok', screensStamp: 'x' } }), null);
  assert.match(sizesOffReason({ viewing: false, detail: { designJson: 'missing', screensStamp: null } }) ?? '', /no design\.json/);
});

test('set as thumbnail reads Use the default when this board is the thumbnail', () => {
  assert.equal(byId(sizeMenuEntries(menuInput({ thumbnail: false })), 'size-thumbnail')?.label, 'Set as thumbnail');
  assert.equal(byId(sizeMenuEntries(menuInput({ thumbnail: true })), 'size-thumbnail')?.label, 'Use the default thumbnail');
  const blocked = sizeMenuEntries(menuInput({ layoutOff: 'Your arrangement couldn’t be read, so the thumbnail can’t be set. Start a new arrangement first.' }));
  assert.equal(byId(blocked, 'size-thumbnail')?.disabled, true);
  assert.equal(byId(blocked, 'size-add')?.disabled, undefined, 'only the thumbnail is blocked by the layout');
});

test('the thumbnail patch sets one board key, or removes the choice', () => {
  assert.deepEqual(thumbnailPatch('home@laptop'), [{ set: ['thumbnail'], value: 'home@laptop' }]);
  assert.deepEqual(thumbnailPatch(null), [{ remove: ['thumbnail'] }]);
});

// ---- the layout patch for a dragged width ----

test('a dragged width keeps the board where it is and keeps any height the user gave it', () => {
  assert.deepEqual(resizePatch({ key: 'a:home@responsive', wall: 'main', box: { x: 10.4, y: 20.6, w: 1280, h: 828 }, stored: undefined, width: 1104 }), [
    { set: ['boards', 'a:home@responsive'], value: { wall: 'main', x: 10, y: 21, w: 1104 } },
  ]);
  assert.deepEqual(resizePatch({ key: 'a:home@responsive', wall: 'main', box: { x: 0, y: 0, w: 1280, h: 828 }, stored: { wall: 'side', x: 5, y: 6, w: 900, h: 700 }, width: 1000 }), [
    { set: ['boards', 'a:home@responsive'], value: { wall: 'side', x: 5, y: 6, w: 1000, h: 700 } },
  ]);
  // Nothing changed: nothing to send.
  assert.deepEqual(resizePatch({ key: 'a:home@responsive', wall: 'main', box: { x: 0, y: 0, w: 1104, h: 828 }, stored: { wall: 'main', x: 0, y: 0, w: 1104 }, width: 1104 }), []);
});

// ---- print pages ----

test('the page strip shows at most 20 pages, then says how many more', () => {
  assert.equal(PRINT_WALL_PAGES_MAX, 20);
  assert.deepEqual(pageStrip(1056, 1056), { total: 1, shown: 1, more: 0, summary: '1 page', moreLine: '' });
  assert.deepEqual(pageStrip(3000, 1056), { total: 3, shown: 3, more: 0, summary: '3 pages', moreLine: '' });
  const twenty = pageStrip(20 * 1056, 1056);
  assert.deepEqual([twenty.total, twenty.shown, twenty.more, twenty.moreLine], [20, 20, 0, '']);
  const over = pageStrip(21 * 1056, 1056);
  assert.deepEqual([over.total, over.shown, over.more, over.moreLine], [21, 20, 1, 'and 1 more page']);
  const many = pageStrip(60 * 1056, 1056);
  assert.deepEqual([many.shown, many.more, many.moreLine, many.summary], [20, 40, 'and 40 more pages', '60 pages']);
  assert.equal(morePagesLine(0), '');
  assert.equal(morePagesLine(1), 'and 1 more page');
  assert.equal(morePagesLine(1000), 'and 1,000 more pages');
});

test('the page strip is safe with nonsense heights', () => {
  assert.equal(pageStrip(Number.NaN, 1056).total, 1);
  assert.equal(pageStrip(-5, 1056).total, 1);
  assert.equal(pageStrip(5000, 0).total, 1);
  assert.equal(pageStrip(Infinity, 1056).total, 1);
});

test('a board that shows all its pages is tall enough for them, label strip included', () => {
  assert.equal(printBoxHeight(3, 1123), 28 + 3 * 1123);
  assert.equal(printBoxHeight(0, 1123), 28 + 1123);
  assert.equal(printBoxHeight(2.9, 1123.4), 28 + 2 * 1123);
});

test('the height patch keeps the board where it is and the width it was given, and does nothing when nothing changes', () => {
  const box = { x: 40.4, y: 80.6 };
  assert.deepEqual(heightPatch({ key: 'a:home@a4', wall: 'main', box, stored: undefined, height: 3400 }), [{ set: ['boards', 'a:home@a4'], value: { wall: 'main', x: 40, y: 81, h: 3400 } }]);
  assert.deepEqual(heightPatch({ key: 'a:home@a4', wall: 'main', box, stored: { wall: 'side', x: 5, y: 6, w: 700, h: 3400 }, height: null }), [{ set: ['boards', 'a:home@a4'], value: { wall: 'side', x: 5, y: 6, w: 700 } }]);
  assert.deepEqual(heightPatch({ key: 'a:home@a4', wall: 'main', box, stored: { wall: 'main', x: 5, y: 6, h: 3400 }, height: 3400 }), []);
  assert.deepEqual(heightPatch({ key: 'a:home@a4', wall: 'main', box, stored: undefined, height: null }), []);
});

test('a responsive board says the width it is drawn at, a print board says it is print, a fixed board is unchanged', () => {
  const responsive = { id: 'responsive', label: 'Responsive', width: 1280, height: 800, kind: 'responsive' } as const;
  const print = { id: 'a4', label: 'A4', width: 794, height: 1123, kind: 'print' } as const;
  const phone = { id: 'phone', label: 'Phone', width: 390, height: 844 };
  assert.equal(artboardLabel('Home', responsive, 1104).detail, 'Responsive · 1,104 wide');
  assert.equal(artboardLabel('Home', responsive).detail, 'Responsive · 1,280 wide');
  assert.equal(artboardLabel('Home', print).detail, 'A4 · 794×1123, print');
  assert.equal(artboardLabel('Home', phone, 390).detail, 'Phone · 390×844');
});
