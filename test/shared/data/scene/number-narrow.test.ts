// The headline number in a narrow card (a phone's two-column grid is about 170 px): the compare line takes a second
// line instead of being cut, nothing overlaps the value, and a missing compare says why in words under it.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import type { Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { numberInput } from './fixtures.ts';
import { geometryProblems, texts } from './geometry.ts';

const at = (width: number, height: number) => ({ width, height, locale: 'en-US' });
const LABEL = 'the 90 days before';

const box = (t: SceneText) => {
  const left = t.anchor === 'start' ? t.x : t.anchor === 'middle' ? t.x - t.w / 2 : t.x - t.w;
  return { left, right: left + t.w, top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 };
};
/** Pairs of text boxes that share area. */
const overlaps = (scene: Scene): string[] => {
  const list = texts(scene);
  const out: string[] = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = box(list[i] as SceneText);
      const b = box(list[j] as SceneText);
      if (a.left < b.right - 0.01 && b.left < a.right - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01) out.push(`"${list[i]?.text}" over "${list[j]?.text}"`);
    }
  }
  return out;
};
const slotTexts = (scene: Scene, slot: string): SceneText[] => texts(scene).filter((t) => t.ref?.slot === slot);

const plain = { target: null, sparkline: null } as const;

describe('compare line in a narrow card', () => {
  for (const [w, h] of [[170, 110], [170, 140], [160, 180], [175, 120]] as const) {
    test(`${w} x ${h}: a long compare takes two lines, whole, clear of the value`, () => {
      const scene = layoutPart(numberInput({ value: 112, compare: { value: 100, label: LABEL, goodWhen: 'up' }, ...plain }), at(w, h));
      const lines = slotTexts(scene, 'compare');
      assert.equal(lines.length, 2, 'the change and the label are two lines');
      assert.deepEqual(lines.map((l) => l.cut), [false, false], 'neither line is cut');
      assert.equal(lines[0]?.text, '▲ +12%');
      assert.equal(lines[1]?.text, `vs ${LABEL}`);
      assert.deepEqual(overlaps(scene), []);
      assert.deepEqual(geometryProblems(scene), []);
    });
  }

  test('a compare that fits stays one line', () => {
    const scene = layoutPart(numberInput({ value: 112, compare: { value: 100, label: 'last week', goodWhen: 'up' }, ...plain }), at(300, 140));
    assert.deepEqual(slotTexts(scene, 'compare').map((t) => t.text), ['▲ +12% vs last week']);
  });

  test('in a short card the compare is one cut line, or two whole ones once the value can step down; it never touches the value', () => {
    for (const h of [60, 64, 70, 76]) {
      const scene = layoutPart(numberInput({ value: 112, compare: { value: 100, label: LABEL, goodWhen: 'up' }, ...plain }), at(170, h));
      const lines = slotTexts(scene, 'compare');
      assert.ok(lines.length <= 2, `height ${h}`);
      if (lines.length === 2) for (const line of lines) assert.doesNotMatch(line.text, /…/, `height ${h}`);
      assert.deepEqual(overlaps(scene), [], `height ${h}`);
    }
  });

  test('the compare mark covers every line it draws', () => {
    const scene = layoutPart(numberInput({ value: 112, compare: { value: 100, label: LABEL, goodWhen: 'up' }, ...plain }), at(170, 140));
    const mark = scene.marks.find((m) => m.ref.slot === 'compare');
    const lines = slotTexts(scene, 'compare');
    assert.ok(mark !== undefined && lines.length === 2);
    const lastBottom = Math.max(...lines.map((l) => box(l).bottom));
    assert.ok((mark?.y ?? 0) + (mark?.h ?? 0) >= lastBottom - 0.01);
  });

  test('a swept range of widths and heights never overlaps or leaves the scene', () => {
    for (let w = 120; w <= 340; w += 10) {
      for (let h = 40; h <= 220; h += 8) {
        const scene = layoutPart(numberInput({ value: 1234567.891, compare: { value: null, label: LABEL, goodWhen: 'up', reason: 'There are no orders in the 90 days before.' } }), at(w, h));
        assert.deepEqual(overlaps(scene), [], `${w}x${h}`);
        assert.deepEqual(geometryProblems(scene), [], `${w}x${h}`);
      }
    }
  });
});

describe('a missing compare says why', () => {
  const missing = (reason: string | null | undefined) => numberInput({ value: 112, compare: { value: null, label: 'prior week', goodWhen: 'up', ...(reason === undefined ? {} : { reason }) }, ...plain });

  test('the reason is drawn in words under the n/a line, small and muted', () => {
    const scene = layoutPart(missing('There were no orders in that week.'), at(300, 160));
    const lines = slotTexts(scene, 'compare');
    assert.equal(lines[0]?.text, 'n/a vs prior week');
    const reason = lines[lines.length - 1];
    assert.equal(reason?.text, 'There were no orders in that week.');
    assert.equal(reason?.fill.slot, 'muted');
    assert.ok((reason?.size ?? 99) <= 11 && (reason?.size ?? 0) >= 10);
    assert.ok((reason?.y ?? 0) > (lines[0]?.y ?? 0));
    assert.deepEqual(overlaps(scene), []);
  });

  test('a reason too long for the card is cut to fit and keeps its full text', () => {
    const long = 'There were no orders in that week because the shop was shut for a stocktake and a refit.';
    const scene = layoutPart(missing(long), at(170, 180));
    const reason = slotTexts(scene, 'compare').find((t) => t.full === long);
    assert.ok(reason !== undefined && reason.cut);
    assert.ok(box(reason).right <= 170.5);
    assert.deepEqual(geometryProblems(scene), []);
  });

  test('no reason in the input draws no extra line, and a compare that worked never shows one', () => {
    assert.deepEqual(slotTexts(layoutPart(missing(undefined), at(300, 160)), 'compare').map((t) => t.text), ['n/a vs prior week']);
    assert.deepEqual(slotTexts(layoutPart(missing(null), at(300, 160)), 'compare').map((t) => t.text), ['n/a vs prior week']);
    assert.deepEqual(slotTexts(layoutPart(missing(''), at(300, 160)), 'compare').map((t) => t.text), ['n/a vs prior week']);
    const worked = numberInput({ value: 112, compare: { value: 100, label: 'prior week', goodWhen: 'up', reason: 'stale words' }, ...plain });
    assert.ok(!texts(layoutPart(worked, at(300, 160))).some((t) => t.full.includes('stale words')));
  });

  test('a card with no room for the reason keeps the n/a line and drops the reason', () => {
    const scene = layoutPart(missing('There were no orders in that week.'), at(300, 62));
    assert.ok(!texts(scene).some((t) => t.full.includes('no orders')));
    assert.deepEqual(overlaps(scene), []);
  });
});

describe('a short narrow card (a phone row of two numbers, no sparkline: about 146 x 68 inside)', () => {
  for (const [w, h] of [[146, 68], [150, 68], [146, 72]] as const) {
    test(`${w} x ${h}: the value steps down so the compare takes two whole lines, never "…"`, () => {
      const scene = layoutPart(numberInput({ value: 25.69, compare: { value: 24.7, label: LABEL, goodWhen: 'up' }, ...plain }), at(w, h));
      const lines = slotTexts(scene, 'compare');
      assert.equal(lines.length, 2, lines.map((t) => t.text).join(' | '));
      for (const line of lines) assert.doesNotMatch(line.text, /…/, line.text);
      assert.deepEqual(overlaps(scene), []);
      const value = texts(scene).find((t) => t.ref?.slot === 'value');
      assert.ok(value !== undefined && value.size >= 24, `the value stays at least 24 px (${value?.size})`);
      for (const t of texts(scene)) assert.ok(t.y + t.size * 0.22 <= h + 0.5, `"${t.text}" ends inside the box`);
    });
  }
});
