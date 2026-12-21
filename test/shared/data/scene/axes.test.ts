// Axis labels in the data scene (documentation/specs/phase-4-data-technical.md AD-D2): every bar of a category chart
// keeps a label at every card width (cut to its own slot, or the chart turns to horizontal bars when the slots are too
// thin to read); the end ticks of a value or date axis stay whole (moved inward, a middle tick dropped instead); a
// value axis picks its decimals so no two ticks read the same; huge numbers never use E notation.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { formatChange, formatValue, tickLabels } from '../../../../src/shared/data/scene/format.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import type { ChartInput, Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { barInput, lineInput } from './fixtures.ts';
import { geometryProblems } from './geometry.ts';

const at = (width: number, height: number) => ({ width, height, locale: 'en-US', timeZone: 'UTC' });
const groupTexts = (scene: Scene, k: string): SceneText[] =>
  scene.items.flatMap((p) => (p.t === 'group' && p.k === k ? p.children.filter((q): q is SceneText => q.t === 'text') : []));
/** Whether any two labels' boxes (width by the line's ascent and descent) overlap. */
const overlaps = (list: readonly SceneText[]): boolean => {
  const boxes = list.map((t) => {
    const l = t.anchor === 'middle' ? t.x - t.w / 2 : t.anchor === 'end' ? t.x - t.w : t.x;
    return { l, r: l + t.w, top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 };
  });
  return boxes.some((a, i) => boxes.some((b, j) => j > i && a.l < b.r - 0.01 && b.l < a.r - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01));
};

/** The kitchen sink's "Revenue by region": seven categories, long and mixed-script names. */
const REGIONS = ['An extremely long region name that goes on', 'Asia Pacific', 'Europe', 'Latin America 🌎', 'منطقة الشرق الأوسط', 'North America', '日本 (Japan) 東京都港区'];
const regionBars = (over: Partial<ChartInput> = {}): ChartInput =>
  barInput({ x: { format: { type: 'text' }, values: REGIONS }, series: [{ name: 'Revenue', values: [512000, 571000, 548000, 532000, 541000, 507000, 576000] }], ...over });

describe('category labels (every bar keeps one)', () => {
  // The page card at 1400 px, the phone card at 390 px and the rail card at 320 px.
  for (const [name, w, h] of [['page', 640, 260], ['phone', 340, 240], ['rail', 280, 240]] as const) {
    test(`seven regions on the ${name} card: every category has a label of at least 4 characters, none overlap`, () => {
      const scene = layoutPart(regionBars(), at(w, h));
      assert.deepEqual(geometryProblems(scene), []);
      assert.equal(scene.marks.length, 7);
      const labels = [...groupTexts(scene, 'axis-x'), ...groupTexts(scene, 'axis-y')];
      for (const region of REGIONS) {
        const label = labels.find((t) => t.full === region);
        assert.ok(label !== undefined && label.text !== '', `${name}: "${region}" has no label`);
        const kept = Array.from(label.text.replace(/…$/, '')).length;
        assert.ok(!label.cut || kept >= 4, `${name}: "${region}" is cut to "${label.text}"`);
      }
      const categories = labels.filter((t) => REGIONS.includes(t.full));
      assert.ok(!overlaps(categories), `${name}: two category labels overlap`);
      assert.equal(scene.measures.axisUnreadable, false);
    });
  }

  test('wide enough: the bars stay vertical and each label is cut to its own slot', () => {
    const scene = layoutPart(regionBars(), at(640, 260));
    const xs = groupTexts(scene, 'axis-x').filter((t) => REGIONS.includes(t.full));
    assert.equal(xs.length, 7);
    assert.ok(xs.find((t) => t.full === REGIONS[0])?.cut);
  });

  test('too thin for readable slots: the bars turn horizontal, one label per bar on the left', () => {
    const scene = layoutPart(regionBars(), at(280, 240));
    const bars = scene.items.flatMap((p) => (p.t === 'group' && p.k === 'plot' ? p.children : [])).filter((p) => p.t === 'rect');
    assert.equal(bars.length, 7);
    for (const b of bars) assert.ok(b.t === 'rect' && b.w > b.h, 'a bar is still vertical');
    assert.equal(groupTexts(scene, 'axis-y').filter((t) => REGIONS.includes(t.full)).length, 7);
  });

  test('horizontal bars, asked for or turned, keep the value axis title', () => {
    for (const input of [regionBars(), regionBars({ horizontal: true })]) {
      const scene = layoutPart(input, at(280, 240));
      const bars = scene.items.flatMap((p) => (p.t === 'group' && p.k === 'plot' ? p.children : [])).filter((p) => p.t === 'rect');
      assert.ok(bars.every((b) => b.t === 'rect' && b.w > b.h));
      assert.ok(groupTexts(scene, 'axis-y').some((t) => t.text === 'Revenue'));
    }
  });

  test('a combo chart never turns horizontal, and a line keeps thinning its dates', () => {
    const combo = layoutPart(regionBars({ chart: 'combo' }), at(280, 240));
    const rects = combo.items.flatMap((p) => (p.t === 'group' && p.k === 'plot' ? p.children : [])).filter((p) => p.t === 'rect');
    assert.ok(rects.every((b) => b.t === 'rect' && b.h >= b.w || b.t !== 'rect'));
    const line = layoutPart(lineInput(), at(320, 200));
    assert.ok(groupTexts(line, 'axis-x').length < 60);
  });
});

describe('end ticks stay whole', () => {
  test('horizontal bars: the largest value tick is not cut', () => {
    for (const w of [280, 340, 640]) {
      const scene = layoutPart(barInput({ horizontal: true, x: { format: { type: 'text' }, values: ['Desk lamp', 'Linen throw', 'Mug set'] }, series: [{ name: 'Units', values: [10900, 10400, 11800] }], y: { format: { type: 'number' } } }), at(w, 240));
      const ticks = groupTexts(scene, 'axis-x');
      assert.ok(ticks.length >= 2, `${w}: too few ticks`);
      for (const t of ticks) assert.equal(t.cut, false, `${w}: tick "${t.full}" drawn as "${t.text}"`);
      // The end of the value axis (12K at 640 px, 15K or 20K when fewer ticks fit) is drawn whole.
      const end = [...ticks].sort((a, b) => b.x - a.x)[0];
      assert.match(end?.text ?? '', /^(12|15|20)K$/, `${w}: the axis ends at "${end?.text}"`);
      assert.ok(!overlaps(ticks));
      assert.deepEqual(geometryProblems(scene), []);
    }
  });

  test('scatter: the last x tick is not cut', () => {
    for (const w of [280, 340, 640]) {
      const x = Array.from({ length: 40 }, (_, i) => i * 250);
      const scene = layoutPart(lineInput({ chart: 'scatter', x: { format: { type: 'number' }, values: x }, series: [{ name: 'S', values: x.map((v) => v % 7) }] }), at(w, 240));
      const ticks = groupTexts(scene, 'axis-x');
      for (const t of ticks) assert.equal(t.cut, false, `${w}: tick "${t.full}" drawn as "${t.text}"`);
      assert.ok(ticks.some((t) => t.text === '10K'), `${w}: the 10K tick is missing`);
      assert.ok(!overlaps(ticks));
      assert.deepEqual(geometryProblems(scene), []);
    }
  });

  test('dates: no tick is cut, the last month included', () => {
    for (const w of [280, 340, 640]) {
      // 2026-07-01 (day 20635) to 2026-12-31.
      const days = Array.from({ length: 184 }, (_, i) => 20635 + i);
      const scene = layoutPart(lineInput({ chart: 'scatter', x: { format: { type: 'date' }, values: days }, series: [{ name: 'S', values: days.map((d) => d % 13) }] }), at(w, 240));
      const ticks = groupTexts(scene, 'axis-x');
      assert.ok(ticks.length >= 2);
      for (const t of ticks) assert.equal(t.cut, false, `${w}: tick "${t.full}" drawn as "${t.text}"`);
      assert.ok(!overlaps(ticks));
      assert.deepEqual(geometryProblems(scene), []);
    }
  });
});

describe('value axis decimals', () => {
  test('ticks one step apart in the thousands read differently', () => {
    const labels = tickLabels([940, 960, 980, 1000, 1020, 1040], { type: 'number' }, { locale: 'en-US' });
    assert.equal(new Set(labels).size, 6, labels.join(' '));
    assert.deepEqual(tickLabels([0, 2000, 4000], { type: 'number' }, { locale: 'en-US' }), ['0', '2K', '4K']);
    const money = tickLabels([1_000_000, 1_010_000, 1_020_000], { type: 'money', currency: 'EUR' }, { locale: 'en-US' });
    assert.equal(new Set(money).size, 3, money.join(' '));
    const percent = tickLabels([0.001, 0.0015, 0.002], { type: 'percent' }, { locale: 'en-US' });
    assert.equal(new Set(percent).size, 3, percent.join(' '));
  });

  test("a combo chart's right axis never repeats a label", () => {
    const scene = layoutPart(
      barInput({
        chart: 'combo',
        series: [
          { name: 'Revenue', values: [650000, 630000, 640000, 635000, 615000, 612000], as: 'bar' },
          { name: 'Orders', values: [1010, 1010, 975, 1012, 978, 945], as: 'line', axis: 'right' },
        ],
        y2: { label: 'Orders', format: { type: 'number' } },
      }),
      at(640, 260),
    );
    const right = groupTexts(scene, 'axis-y').filter((t) => t.anchor === 'start' && t.text !== 'Orders' && t.text !== 'Revenue');
    assert.ok(right.length >= 3);
    assert.equal(new Set(right.map((t) => t.text)).size, right.length, right.map((t) => t.text).join(' '));
  });
});

describe('huge and tiny numbers', () => {
  const o = { locale: 'en-US' };
  test('written as times ten to a power, never with E', () => {
    assert.equal(formatValue(5.98e18, { type: 'number' }, o), '5.98×10¹⁸');
    assert.equal(formatValue(5.98e18, { type: 'number', as: 'compact' }, o), '5.98×10¹⁸');
    assert.equal(formatValue(5.98e18, { type: 'number' }, { ...o, compact: true }), '5.98×10¹⁸');
    assert.equal(formatValue(-1e300, { type: 'number' }, o), '-1×10³⁰⁰');
    assert.equal(formatValue(1.234e-9, { type: 'number' }, o), '1.23×10⁻⁹');
    assert.equal(formatValue(5.98e18, { type: 'money', currency: 'USD' }, o), '$5.98×10¹⁸');
    assert.equal(formatValue(5.98e16, { type: 'percent' }, o), '5.98×10¹⁸%');
    assert.equal(formatValue(5.98e18, { type: 'number' }, { locale: 'de-DE' }), '5,98×10¹⁸');
    assert.equal(formatChange(1e17, 1, 'en-US')?.text, '+1×10¹⁹%');
    for (const n of [1e15, 7.5e21, -3e200, 2e-7]) {
      for (const f of [{ type: 'number' as const }, { type: 'money' as const, currency: 'EUR' }, { type: 'percent' as const }]) {
        for (const compact of [true, false]) assert.doesNotMatch(formatValue(n, f, { ...o, compact }), /E/, `${n} ${f.type} ${compact}`);
      }
    }
  });

  test('an axis of huge values reads differently tick to tick', () => {
    const labels = tickLabels([5.9e18, 5.95e18, 6e18, 6.05e18], { type: 'number' }, o);
    assert.equal(new Set(labels).size, 4, labels.join(' '));
    for (const l of labels) assert.doesNotMatch(l, /E/);
  });
});
