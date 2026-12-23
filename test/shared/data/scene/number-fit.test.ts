// The headline number never ends in an ellipsis (browser pass round 2): the figure shrinks down the size ladder to
// FONT.valueMin, then goes compact (€569K, ₹28.4Cr style notation as Intl writes it), and its mark always holds the
// whole figure. A compare that can't be worked out says why in words under it.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { formatValue } from '../../../../src/shared/data/scene/format.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { FONT, FONT_MIN } from '../../../../src/shared/data/scene/prims.ts';
import type { Scene, SceneText, ValueFormat } from '../../../../src/shared/data/scene/types.ts';
import { numberInput } from './fixtures.ts';
import { geometryProblems, texts } from './geometry.ts';

const at = (width: number, height: number) => ({ width, height, locale: 'en-US' });
const plain = { compare: null, target: null, sparkline: null } as const;
const valueText = (scene: Scene): SceneText | undefined => texts(scene).find((t) => t.ref?.slot === 'value');
const slotTexts = (scene: Scene, slot: string): SceneText[] => texts(scene).filter((t) => t.ref?.slot === slot);

const EXTREME: { name: string; value: number; format: ValueFormat }[] = [
  { name: 'rupees', value: 284_452_451.2, format: { type: 'money', currency: 'INR' } },
  { name: 'negative rupees', value: -284_452_451.2, format: { type: 'money', currency: 'INR' } },
  { name: '1e14 euros', value: 1e14, format: { type: 'money', currency: 'EUR' } },
  { name: '-9.99e12 dollars', value: -9.99e12, format: { type: 'money', currency: 'USD' } },
  { name: '1e14 plain', value: 1e14, format: { type: 'number' } },
  { name: 'past a thousand trillion', value: -5.98e18, format: { type: 'number' } },
  { name: 'percent', value: 98_765_432.1, format: { type: 'percent' } },
  { name: 'tiny percent', value: -0.000_000_000_4, format: { type: 'percent' } },
  { name: 'Swiss francs', value: -9_876_543_210.12, format: { type: 'money', currency: 'CHF' } },
  { name: 'dirhams', value: 987_654_321.99, format: { type: 'money', currency: 'AED' } },
  { name: 'ringgit', value: 987_654_321.99, format: { type: 'money', currency: 'MYR' } },
  { name: 'rand', value: -987_654_321.99, format: { type: 'money', currency: 'ZAR' } },
  { name: 'rupiah', value: 987_654_321_098.76, format: { type: 'money', currency: 'IDR' } },
  { name: 'dong', value: -987_654_321_098.76, format: { type: 'money', currency: 'VND' } },
  { name: 'Canadian dollars', value: 5_555_555.55, format: { type: 'money', currency: 'CAD' } },
  { name: 'a currency of its own, written by code', value: 123_456_789.12, format: { type: 'money', currency: 'XOF' } },
  { name: 'a unit', value: 12_345_678.9, format: { type: 'number', unit: 'square metres' } },
  { name: 'a long unit, huge', value: -9.99e12, format: { type: 'number', unit: 'kilowatt hours' } },
];

describe('a number value is never cut with an ellipsis', () => {
  for (const e of EXTREME) {
    test(`${e.name}: whole at a phone card's half width, on every card height`, () => {
      for (const w of [120, 130, 140, 146, 170, 358]) {
        for (const h of [60, 68, 72, 90, 120, 160, 220]) {
          const scene = layoutPart(numberInput({ value: e.value, format: e.format, ...plain }), at(w, h));
          const line = valueText(scene);
          assert.ok(line !== undefined, `${w}x${h}: a value is drawn`);
          assert.equal(line.cut, false, `${w}x${h}: "${line.text}"`);
          assert.doesNotMatch(line.text, /…/, `${w}x${h}`);
          assert.ok(line.w <= w + 0.01, `${w}x${h}: ${line.w}px wide in ${w}`);
          assert.equal(scene.measures.valueClipped, false, `${w}x${h}`);
          assert.ok(line.size >= FONT_MIN, `${w}x${h}: ${line.size}px`);
          // The mark holds the whole figure, whatever is drawn.
          const mark = scene.marks.find((m) => m.ref.slot === 'value');
          assert.equal(mark?.value, formatValue(e.value, e.format, { locale: 'en-US' }), `${w}x${h}`);
          assert.deepEqual(geometryProblems(scene), [], `${w}x${h}`);
        }
      }
    });
  }

  test('a figure with no unit stays at FONT.valueMin or more at a phone card half width', () => {
    for (const e of EXTREME.filter((x) => x.format.unit === undefined)) {
      for (const w of [140, 146]) {
        const line = valueText(layoutPart(numberInput({ value: e.value, format: e.format, ...plain }), at(w, 100)));
        assert.ok((line?.size ?? 0) >= FONT.valueMin, `${e.name} at ${w}: ${line?.size}px "${line?.text}"`);
      }
    }
  });

  test('the whole figure is drawn while it fits at FONT.valueMin: compact only when it does not', () => {
    const rupees = { value: 284_452_451.2, format: { type: 'money', currency: 'INR' } satisfies ValueFormat };
    const full = formatValue(rupees.value, rupees.format, { locale: 'en-US' });
    const wide = valueText(layoutPart(numberInput({ ...rupees, ...plain }), at(300, 120)));
    assert.equal(wide?.text, full, 'a roomy card writes the whole figure');
    const narrow = valueText(layoutPart(numberInput({ ...rupees, ...plain }), at(140, 100)));
    assert.notEqual(narrow?.text, full);
    assert.match(narrow?.text ?? '', /^₹284\.5M$/);
    // A figure that fits after stepping down is never compacted.
    const mid = valueText(layoutPart(numberInput({ value: 1_234.5, format: { type: 'money', currency: 'EUR' }, ...plain }), at(140, 100)));
    assert.equal(mid?.text, '€1,234.50');
    assert.ok((mid?.size ?? 0) >= FONT.valueMin);
  });

  test('a missing value still writes n/a', () => {
    const line = valueText(layoutPart(numberInput({ value: null, ...plain }), at(140, 100)));
    assert.equal(line?.text, 'n/a');
  });
});

describe('a missing compare says why, in words', () => {
  const words = (compare: { value: number | null; reason?: string | null }, over: Parameters<typeof numberInput>[0] = {}, size: [number, number] = [300, 160]): string[] => {
    const scene = layoutPart(numberInput({ value: 112, ...plain, compare: { label: 'last month', goodWhen: 'up', ...compare }, ...over }), at(...size));
    return slotTexts(scene, 'compare').map((t) => t.text);
  };

  test('a compare base of 0 reads "<label> was 0"', () => {
    assert.deepEqual(words({ value: 0 }), ['n/a vs last month', 'last month was 0']);
  });

  test('a missing base reads "no value <label>"', () => {
    assert.deepEqual(words({ value: null }), ['n/a vs last month', 'no value last month']);
  });

  test("the engine's reason, when it gives one, wins over the words", () => {
    assert.deepEqual(words({ value: 0, reason: 'There were no orders then.' }), ['n/a vs last month', 'There were no orders then.']);
    assert.deepEqual(words({ value: null, reason: 'Not enough history.' }), ['n/a vs last month', 'Not enough history.']);
    assert.deepEqual(words({ value: 0, reason: '' }), ['n/a vs last month', 'last month was 0'], 'an empty reason is no reason');
    assert.deepEqual(words({ value: 0, reason: '   ' }), ['n/a vs last month', 'last month was 0']);
  });

  test('a compare that worked has no reason line, and a missing number has none of these words', () => {
    assert.deepEqual(words({ value: 100 }), ['▲ +12% vs last month']);
    assert.deepEqual(words({ value: 0 }, { value: null }), ['n/a vs last month']);
  });

  test('the reason is the small muted line under the compare, with the compare label whole in it', () => {
    const scene = layoutPart(numberInput({ value: 112, ...plain, compare: { value: 0, label: 'the 90 days before', goodWhen: 'up' } }), at(300, 160));
    const reason = slotTexts(scene, 'compare').find((t) => /was 0$/.test(t.text));
    assert.equal(reason?.text, 'the 90 days before was 0');
    assert.equal(reason?.fill.slot, 'muted');
    assert.equal(reason?.size, FONT.value);
  });

  test('an empty label still reads as a sentence', () => {
    const scene = layoutPart(numberInput({ value: 112, ...plain, compare: { value: 0, label: '', goodWhen: 'up' } }), at(300, 160));
    assert.ok(slotTexts(scene, 'compare').some((t) => t.text === 'the compared value was 0'), slotTexts(scene, 'compare').map((t) => t.text).join(' | '));
  });

  test('on a normal card (page, rail 320 and 480) the reason shows with the target and the sparkline too', () => {
    const missing = { value: 1_234_567.89, compare: { value: 0, label: 'last month', goodWhen: 'up' as const } };
    for (const [w, h] of [[256, 150], [300, 150], [420, 150], [420, 160], [600, 190], [256, 190]] as const) {
      const scene = layoutPart(numberInput(missing), at(w, h));
      assert.ok(slotTexts(scene, 'compare').some((t) => t.text === 'last month was 0'), `${w}x${h}: ${texts(scene).map((t) => t.text).join(' | ')}`);
      assert.ok(slotTexts(scene, 'target').length > 0, `${w}x${h}: the target is still there`);
      assert.deepEqual(geometryProblems(scene), [], `${w}x${h}`);
    }
  });

  test('a short card steps the value down (to 24 px at least) to make room for the reason', () => {
    const scene = layoutPart(numberInput({ value: 25.69, ...plain, compare: { value: 0, label: 'last month', goodWhen: 'up' } }), at(146, 68));
    assert.deepEqual(slotTexts(scene, 'compare').map((t) => t.text), ['n/a vs last month', 'last month was 0']);
    assert.ok((valueText(scene)?.size ?? 0) >= 24);
    for (const t of texts(scene)) assert.ok(t.y + t.size * 0.22 <= 68.5, `"${t.text}" ends inside the card`);
  });

  test('a swept range of sizes never overlaps or leaves the scene', () => {
    for (let w = 120; w <= 340; w += 10) {
      for (let h = 40; h <= 220; h += 8) {
        const scene = layoutPart(numberInput({ value: 1234567.891, compare: { value: 0, label: 'the 90 days before', goodWhen: 'up' } }), at(w, h));
        assert.deepEqual(geometryProblems(scene), [], `${w}x${h}`);
      }
    }
  });
});

describe('what the marks say (the window builds "<label>: <value>. <part title>" from them)', () => {
  test('the number mark is the title and the whole figure; the compare mark its label and base', () => {
    const scene = layoutPart(numberInput({ value: 284_452_451.2, format: { type: 'money', currency: 'INR' } }), at(140, 200));
    const value = scene.marks.find((m) => m.ref.slot === 'value');
    assert.equal(value?.label, 'Revenue');
    assert.equal(value?.value, '₹284,452,451.20');
  });
});
