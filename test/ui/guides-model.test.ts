// Layout guides (Phase 4 WP-C6 UI): defaults by width, typed numbers (NaN, negative, huge, decimal, empty) clamped or refused with a
// sentence, whether columns fit, the bands the overlay draws, the layout patch, and the board menu's entries.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { GUIDE_COLUMNS_MAX, GUIDE_SPACING_MAX } from '../../src/shared/layout-json.ts';
import {
  bandsOf,
  columnWidth,
  defaultGuide,
  fits,
  guideEntries,
  guideKey,
  guidePatch,
  guideRequest,
  GUIDES_COPY,
  GUIDES_ENTRY,
  guidesOff,
  readField,
  readGuide,
  sameGuide,
  stepField,
  typedOf,
} from '../../src/ui/model/guides-model.ts';

describe('defaults', () => {
  test('four columns on a phone, eight on a tablet, twelve on a laptop, and each default fits its own width', () => {
    assert.equal(defaultGuide(390).columns, 4);
    assert.equal(defaultGuide(768).columns, 8);
    assert.equal(defaultGuide(1280).columns, 12);
    for (const width of [320, 390, 768, 1280, 1920]) assert.ok(fits(width, defaultGuide(width)), `fits at ${width}`);
  });
  test('the key is the artboard id', () => {
    assert.equal(guideKey('home', 'laptop'), 'home@laptop');
  });
});

describe('typed numbers', () => {
  test('a whole number in range is taken as it is', () => {
    assert.deepEqual(readField('columns', ' 12 '), { ok: true, value: 12, note: null });
  });
  test('NaN, letters and empty are refused and say what to type', () => {
    for (const typed of ['', '   ', 'abc', 'NaN', 'Infinity', '1,5', '--3', '0x10']) {
      const result = readField('columns', typed);
      assert.equal(result.ok, false, typed);
      assert.match(result.note, /Columns go from 1 to 24\. Type a number\./);
    }
  });
  test('a number too large to hold is refused, never clamped (1e999 is infinity)', () => {
    for (const typed of ['1e999', '-1e999', '9e9999']) {
      const result = readField('gutter', typed);
      assert.equal(result.ok, false, typed);
      assert.match(result.note, /Gutter goes from 0 to 1,000\. Type a number\./);
    }
  });
  test('negative and huge numbers are clamped, with a sentence', () => {
    const low = readField('gutter', '-5');
    assert.deepEqual(low, { ok: true, value: 0, note: 'Gutter goes from 0 to 1,000. Using 0.' });
    const high = readField('margin', '99999999');
    assert.deepEqual(high, { ok: true, value: GUIDE_SPACING_MAX, note: 'Margin goes from 0 to 1,000. Using 1,000.' });
    assert.equal((readField('columns', '0') as { value: number }).value, 1);
    assert.equal((readField('columns', '1e9') as { value: number }).value, GUIDE_COLUMNS_MAX);
  });
  test('a decimal is rounded', () => {
    assert.equal((readField('gutter', '16.6') as { value: number }).value, 17);
    assert.equal((readField('gutter', '.4') as { value: number }).value, 0);
  });
  test('steppers stay in range and recover from nonsense', () => {
    assert.equal(stepField('columns', '24', 1), '24');
    assert.equal(stepField('columns', '1', -1), '1');
    assert.equal(stepField('gutter', '16', 1), '17');
    assert.equal(stepField('gutter', 'x', 1), '1');
  });
});

describe('the whole guide', () => {
  test('three good fields make a guide; clamp notes ride along', () => {
    const result = readGuide({ columns: '12', gutter: '24', margin: '5000' }, 5000);
    assert.ok(result.ok);
    if (result.ok) {
      assert.deepEqual(result.guide, { columns: 12, gutter: 24, margin: 1000 });
      assert.ok(result.notes.margin);
    }
  });
  test('one refused field refuses the guide and names the field', () => {
    const result = readGuide({ columns: 'x', gutter: '24', margin: '32' }, 1280);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.field, 'columns');
  });
  test('columns that cannot be drawn are refused with the width in the sentence', () => {
    const result = readGuide({ columns: '24', gutter: '100', margin: '100' }, 390);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.field, null);
      assert.match(result.sentence, /don’t fit in 390 px/);
    }
  });
  test('the column width is what the margins and gutters leave', () => {
    assert.equal(columnWidth(1000, { columns: 4, gutter: 20, margin: 50 }), (1000 - 100 - 60) / 4);
  });
});

describe('the bands', () => {
  test('a margin each side and the columns between, in the board\'s px', () => {
    const bands = bandsOf(1000, { columns: 4, gutter: 20, margin: 50 });
    assert.deepEqual(bands.margins, [{ x: 0, w: 50 }, { x: 950, w: 50 }]);
    assert.equal(bands.columns.length, 4);
    assert.deepEqual(bands.columns[0], { x: 50, w: 210 });
    assert.equal((bands.columns[3]?.x ?? 0) + (bands.columns[3]?.w ?? 0), 950);
  });
  test('no margin draws no margin bands; a guide that does not fit draws nothing', () => {
    assert.deepEqual(bandsOf(1000, { columns: 2, gutter: 0, margin: 0 }).margins, []);
    assert.deepEqual(bandsOf(100, { columns: 24, gutter: 1000, margin: 1000 }), { margins: [], columns: [] });
  });
});

describe('the patch and the menu', () => {
  test('set writes the three numbers under the board key; null removes the key; the reason is guides', () => {
    assert.deepEqual(guidePatch('home@laptop', { columns: 12, gutter: 24, margin: 32 }), [{ set: ['guides', 'home@laptop'], value: { columns: 12, gutter: 24, margin: 32 } }]);
    assert.deepEqual(guidePatch('home@laptop', null), [{ remove: ['guides', 'home@laptop'] }]);
    assert.deepEqual(guideRequest('sha', 'home@laptop', null), { op: 'layout', base: 'sha', patch: [{ remove: ['guides', 'home@laptop'] }], reason: 'guides' });
    assert.equal(guideRequest(null, 'a@b', null).base, null);
  });
  test('turning guides on is one menu entry; once on there are settings and hide', () => {
    const off = guideEntries(null, null).filter((e) => 'id' in e);
    assert.deepEqual(off.map((e) => 'id' in e && e.id), [GUIDES_ENTRY.show]);
    const on = guideEntries({ columns: 12, gutter: 24, margin: 32 }, null).filter((e) => 'id' in e);
    assert.deepEqual(on.map((e) => 'id' in e && e.id), [GUIDES_ENTRY.settings, GUIDES_ENTRY.hide]);
  });
  test('an off menu keeps its entries, disabled, with the reason', () => {
    const entries = guideEntries(null, GUIDES_COPY.viewing).filter((e): e is Extract<typeof e, { id: string }> => 'id' in e);
    assert.equal(entries[0]?.disabled, true);
    assert.equal(entries[0]?.reason, GUIDES_COPY.viewing);
  });
  test('why the controls are off, in order: old version, unreadable layout, rail, phone', () => {
    assert.equal(guidesOff({ viewing: true, editable: false, phone: true, unreadable: true }), GUIDES_COPY.viewing);
    assert.equal(guidesOff({ viewing: false, editable: true, phone: false, unreadable: true }), GUIDES_COPY.unreadable);
    assert.equal(guidesOff({ viewing: false, editable: false, phone: false, unreadable: false }), GUIDES_COPY.rail);
    assert.equal(guidesOff({ viewing: false, editable: false, phone: true, unreadable: false }), GUIDES_COPY.phone);
    assert.equal(guidesOff({ viewing: false, editable: true, phone: false, unreadable: false }), null);
  });
  test('same guide', () => {
    assert.equal(sameGuide(null, undefined), true);
    assert.equal(sameGuide({ columns: 1, gutter: 2, margin: 3 }, { columns: 1, gutter: 2, margin: 3 }), true);
    assert.equal(sameGuide({ columns: 1, gutter: 2, margin: 3 }, null), false);
    assert.equal(sameGuide({ columns: 1, gutter: 2, margin: 3 }, { columns: 1, gutter: 2, margin: 4 }), false);
  });
  test('typed values round trip', () => {
    assert.deepEqual(typedOf({ columns: 12, gutter: 24, margin: 32 }), { columns: '12', gutter: '24', margin: '32' });
  });
});
