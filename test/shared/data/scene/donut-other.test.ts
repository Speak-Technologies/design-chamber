// The donut's slices and centre (browser pass round 2): at most eight slices in all, the smallest grouped as one
// "Other (N groups)" in a muted slot so no colour repeats, its members spoken by its mark; and the total in the
// middle never ends in an ellipsis (it shrinks, then goes compact, and the mark always holds the whole figure).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { formatValue } from '../../../../src/shared/data/scene/format.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { SERIES_SLOTS, type DonutInput, type Scene, type SceneGroup, type ScenePath, type SceneText } from '../../../../src/shared/data/scene/types.ts';
import { donutInput } from './fixtures.ts';
import { flat, geometryProblems, texts } from './geometry.ts';

const at = (width: number, height: number) => ({ width, height, locale: 'en-US' });
const twelve = (extra: Partial<DonutInput> = {}) =>
  donutInput({ slices: Array.from({ length: 12 }, (_, i) => ({ label: `Plan ${i + 1}`, value: 120 - i * 10 })), format: { type: 'money', currency: 'USD' }, ...extra });

const plotPaths = (scene: Scene): ScenePath[] => {
  const group = scene.items.find((p): p is SceneGroup => p.t === 'group' && p.k === 'plot');
  return (group === undefined ? [] : flat(group.children)).filter((p): p is ScenePath => p.t === 'path');
};
const sliceMarks = (scene: Scene) => scene.marks.filter((m) => m.ref.slot === 'point');
const legend = (scene: Scene): SceneText[] => {
  const group = scene.items.find((p): p is SceneGroup => p.t === 'group' && p.k === 'legend');
  return (group === undefined ? [] : flat(group.children)).filter((p): p is SceneText => p.t === 'text');
};

describe('a donut has at most eight slices, the smallest grouped as Other', () => {
  test('twelve slices draw seven and Other, and the legend says how many groups are in it', () => {
    const scene = layoutPart(twelve(), at(480, 260));
    assert.equal(sliceMarks(scene).length, 8);
    assert.equal(plotPaths(scene).length, 8);
    assert.equal(scene.measures.series, 8);
    const names = sliceMarks(scene).map((m) => m.label);
    assert.deepEqual(names.slice(0, 7), ['Plan 1', 'Plan 2', 'Plan 3', 'Plan 4', 'Plan 5', 'Plan 6', 'Plan 7']);
    assert.match(names[7] ?? '', /^Other \(5 groups\)/);
    assert.ok(legend(scene).some((t) => t.full.startsWith('Other (5 groups) ')), legend(scene).map((t) => t.full).join(' | '));
  });

  test('no colour repeats in one chart, and Other is the muted slot', () => {
    for (const count of [3, 7, 8, 9, 12, 30]) {
      const slices = Array.from({ length: count }, (_, i) => ({ label: `P${i + 1}`, value: 200 - i }));
      const scene = layoutPart(donutInput({ slices }), at(520, 280));
      const fills = plotPaths(scene).map((p) => p.fill?.slot);
      assert.equal(new Set(fills).size, fills.length, `${count} slices: ${fills.join(',')}`);
      assert.ok(fills.length <= SERIES_SLOTS.length, `${count} slices`);
      if (count > 8) assert.equal(fills[fills.length - 1], 'muted', `${count} slices: Other is muted`);
      else assert.ok(!fills.includes('muted'), `${count} slices: no Other`);
    }
  });

  test('exactly eight slices are all drawn, with no Other', () => {
    const slices = Array.from({ length: 8 }, (_, i) => ({ label: `P${i + 1}`, value: 80 - i }));
    const scene = layoutPart(donutInput({ slices }), at(520, 280));
    assert.deepEqual(sliceMarks(scene).map((m) => m.label), slices.map((s) => s.label));
    assert.equal(scene.notes.filter((n) => /Other/.test(n)).length, 0);
  });

  test('the smallest go to Other, whatever order they came in; the rest keep their order', () => {
    const values = [5, 90, 3, 80, 70, 1, 60, 50, 40, 30];
    const slices = values.map((value) => ({ label: `V${value}`, value }));
    const scene = layoutPart(donutInput({ slices }), at(520, 280));
    const marks = sliceMarks(scene);
    assert.deepEqual(marks.slice(0, 7).map((m) => m.label), ['V90', 'V80', 'V70', 'V60', 'V50', 'V40', 'V30']);
    const other = marks[7];
    assert.match(other?.label ?? '', /^Other \(3 groups\)/);
    for (const v of ['V5', 'V3', 'V1']) assert.ok(other?.label.includes(v), `${v} is named`);
    assert.match(other?.value ?? '', /^9 /, 'the value is the sum of its members');
  });

  test("Other's mark lists its members with their values, cut to a sensible length with a count of the rest", () => {
    const scene = layoutPart(twelve(), at(480, 260));
    const other = sliceMarks(scene)[7];
    assert.ok(other !== undefined);
    // Plan 8 to Plan 12 are 50, 40, 30, 20, 10.
    assert.match(other.label, /Plan 8 \$50/);
    assert.match(other.label, /Plan 9 \$40/);
    assert.match(other.label, /Plan 10 \$30, Plan 11 \$20 and 1 more$/);
    assert.ok(other.label.length <= 200, `${other.label.length} characters`);
    assert.equal(other.ref.key.x, 'Other');
    assert.match(other.value, /^\$150\.00 /);

    const four = layoutPart(donutInput({ slices: Array.from({ length: 11 }, (_, i) => ({ label: `P${i + 1}`, value: 100 - i })) }), at(480, 260));
    const small = sliceMarks(four)[7];
    assert.match(small?.label ?? '', /^Other \(4 groups\): P8 \d+, P9 \d+, P10 \d+ and P11 \d+$/);
  });

  test('a long member name is cut in the list, never the whole label unbounded', () => {
    const slices = [...Array.from({ length: 7 }, (_, i) => ({ label: `Big ${i}`, value: 1000 - i })), ...Array.from({ length: 4 }, (_, i) => ({ label: `${'Very long member name '.repeat(8)}${i}`, value: 5 + i }))];
    const other = sliceMarks(layoutPart(donutInput({ slices }), at(480, 260)))[7];
    assert.ok(other !== undefined && other.label.length <= 200, `${other?.label.length}`);
    assert.doesNotMatch(other?.label ?? '', /\s{2}/);
  });

  test("the engine's own Other merges with the grouped ones: one Other, one sum, one count", () => {
    const scene = layoutPart(twelve({ other: 400, otherCount: 6 }), at(480, 260));
    const marks = sliceMarks(scene);
    assert.equal(marks.length, 8);
    assert.match(marks[7]?.label ?? '', /^Other \(11 groups\)/);
    assert.match(marks[7]?.value ?? '', /^\$550\.00 /, '150 grouped here + 400 from the engine');
    assert.ok(legend(scene).some((t) => t.full.startsWith('Other (11 groups) ')));
  });

  test("the engine's Other with no count reads as at least the groups seen here", () => {
    const scene = layoutPart(twelve({ other: 400 }), at(480, 260));
    assert.match(sliceMarks(scene)[7]?.label ?? '', /^Other \(6\+ groups\)/);
    const alone = layoutPart(donutInput({ slices: [{ label: 'A', value: 5 }, { label: 'B', value: 3 }], other: 2 }), at(480, 260));
    assert.equal(sliceMarks(alone).length, 3);
    assert.match(sliceMarks(alone)[2]?.label ?? '', /^Other\b/);
  });

  test('the note says the smallest were grouped, not that twelve are shown', () => {
    const scene = layoutPart(twelve(), at(480, 260));
    assert.ok(scene.notes.some((n) => n === 'Showing the 7 largest slices; the other 5 are grouped as Other.'), scene.notes.join(' | '));
  });

  test('a sweep of sizes never overlaps or leaves the scene with thirty slices', () => {
    const slices = Array.from({ length: 30 }, (_, i) => ({ label: `Product number ${i + 1}`, value: 300 - i }));
    for (let w = 150; w <= 900; w += 50) {
      for (let h = 100; h <= 400; h += 30) {
        const scene = layoutPart(donutInput({ slices }), at(w, h));
        assert.deepEqual(geometryProblems(scene), [], `${w}x${h}`);
        assert.ok(sliceMarks(scene).length <= 8, `${w}x${h}`);
      }
    }
  });
});

const TOTALS: { name: string; slices: number[]; format: DonutInput['format'] }[] = [
  { name: 'euros', slices: [300_000, 269_565.67], format: { type: 'money', currency: 'EUR' } },
  { name: 'rupees', slices: [150_000_000, 134_452_451.2], format: { type: 'money', currency: 'INR' } },
  { name: 'trillions', slices: [5e13, 4.9e13], format: { type: 'money', currency: 'USD' } },
  { name: 'huge', slices: [5e18, 4.9e18], format: { type: 'number' } },
  { name: 'with a unit', slices: [123_456_789, 98_765_432], format: { type: 'number', unit: 'tonnes' } },
  { name: 'small', slices: [0.000_000_4, 0.000_000_3], format: { type: 'number' } },
];

describe('the total in the middle never ends in an ellipsis', () => {
  const centre = (scene: Scene): SceneText | undefined => texts(scene).find((t) => t.ref?.slot === 'value');

  test('a sweep of card sizes and totals: whole, uncut, inside the hole, with the full figure on its mark', () => {
    for (const t of TOTALS) {
      const input = donutInput({ slices: t.slices.map((value, i) => ({ label: `S${i}`, value })), format: t.format });
      const full = formatValue(t.slices.reduce((a, b) => a + b, 0), t.format ?? { type: 'number' }, { locale: 'en-US' });
      for (let w = 120; w <= 1400; w += w < 500 ? 8 : 100) {
        for (let h = 90; h <= 420; h += 10) {
          const scene = layoutPart(input, at(w, h));
          const text = centre(scene);
          const mark = scene.marks.find((m) => m.ref.slot === 'value');
          if (text !== undefined) {
            assert.equal(text.cut, false, `${t.name} ${w}x${h}`);
            assert.doesNotMatch(text.text, /…/, `${t.name} ${w}x${h}: "${text.text}"`);
            assert.ok(text.size >= 11, `${t.name} ${w}x${h}: ${text.size}px`);
          }
          if (mark !== undefined) {
            assert.equal(mark.value, full, `${t.name} ${w}x${h}`);
            assert.equal(mark.label, 'Total');
          }
          assert.deepEqual(geometryProblems(scene), [], `${t.name} ${w}x${h}`);
        }
      }
    }
  });

  test('the named card sizes (rail 320, phone, page) all show the total', () => {
    for (const t of TOTALS.slice(0, 5)) {
      const input = donutInput({ slices: t.slices.map((value, i) => ({ label: `S${i}`, value })), format: t.format });
      for (const [w, h] of [[256, 280], [288, 240], [358, 240], [358, 300], [480, 260], [1400, 280]] as const) {
        const text = centre(layoutPart(input, at(w, h)));
        assert.ok(text !== undefined && !/…/.test(text.text), `${t.name} ${w}x${h}: ${text?.text}`);
      }
    }
  });

  test('a hole that is too narrow for the figure at 11 px goes compact before it gives up, and a roomy one keeps its larger size', () => {
    const roomy = centre(layoutPart(donutInput({ slices: [{ label: 'A', value: 300_000 }, { label: 'B', value: 269_565.67 }], format: { type: 'money', currency: 'EUR' } }), at(480, 240)));
    assert.equal(roomy?.text, '€569.6K');
    assert.equal(roomy?.size, 20);
    const tight = centre(layoutPart(donutInput({ slices: [{ label: 'A', value: 300_000_000_000 }, { label: 'B', value: 269_565_670_000 }], format: { type: 'money', currency: 'EUR' } }), at(200, 200)));
    if (tight !== undefined) assert.doesNotMatch(tight.text, /…/);
  });

  test('a small donut shrinks the figure, then drops its decimals (€570K), and the mark keeps the whole figure', () => {
    const input = donutInput({ slices: [{ label: 'A', value: 300_000 }, { label: 'B', value: 269_565.67 }], format: { type: 'money', currency: 'EUR' } });
    const small = layoutPart(input, at(100, 120));
    assert.equal(centre(small)?.text, '€570K');
    assert.equal(small.marks.find((m) => m.ref.slot === 'value')?.value, '€569,565.67');
    const mid = layoutPart(input, at(124, 168));
    assert.equal(centre(mid)?.text, '€569.6K');
    assert.ok((centre(mid)?.size ?? 99) < 20, 'shrunk before it was dropped');
  });

  test("the centre mark covers the text it draws", () => {
    const input = donutInput({ slices: [{ label: 'A', value: 300_000 }, { label: 'B', value: 269_565.67 }], format: { type: 'money', currency: 'EUR' } });
    for (const [w, h] of [[256, 280], [288, 240], [358, 240]] as const) {
      const scene = layoutPart(input, at(w, h));
      const text = centre(scene);
      const group = plotPaths(scene);
      assert.ok(text !== undefined && group.length > 0);
      const mark = scene.marks.find((m) => m.ref.slot === 'value');
      assert.ok(mark !== undefined && mark.w >= text.w - 0.01);
    }
  });
});
