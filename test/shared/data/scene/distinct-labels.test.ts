// Kept category labels can be told apart (PR 4 browser round 3, owner decision on the prefix problem). When cut
// labels would read the same ("Custom…" for every "Customer N"), those are cut from the middle instead, start and end
// kept with "…" between them ("Cus…r 12"), in the same room and keeping the same 6 characters (the ellipsis not
// counted). When middle cuts would still read the same, the end (the part that differs) is kept over the start. This
// holds for a combo's x labels, a horizontal bar chart's rows and upright bars cut to their slot; the full names stay
// in the marks. One pure helper (`fitDistinct`, text-width.ts) does it for the window and the check alike.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { CATEGORY_MIN_CHARS } from '../../../../src/shared/data/scene/charts.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { FONT } from '../../../../src/shared/data/scene/prims.ts';
import { ELLIPSIS, fitDistinct, fitText, fitTextMiddle, keptChars } from '../../../../src/shared/data/scene/text-width.ts';
import type { ChartInput, Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { flat, geometryProblems } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };
const SIZE = FONT.tick;
/** Characters a drawn label keeps, the ellipsis not counted (wherever it is). */
const kept = (text: string): number => Array.from(text.replace(ELLIPSIS, '')).length;
const customers = (n: number): string[] => Array.from({ length: n }, (_, i) => `Customer ${i + 1}`);

describe('fitTextMiddle', () => {
  test('keeps the start and the end with an ellipsis between, inside the room', () => {
    const room = fitText('Customer', 1000, SIZE).w; // about eight characters of room
    const cut = fitTextMiddle('Customer 12', room, SIZE, 3);
    assert.ok(cut.cut);
    assert.match(cut.text, /^Cus….*12$/u);
    assert.ok(cut.w <= room + 0.01, `${cut.w} over ${room}`);
    assert.equal(keptChars(cut), kept(cut.text));
  });
  test('keeping no start keeps the end; text that fits is whole', () => {
    const room = fitText('Customer', 1000, SIZE).w;
    assert.match(fitTextMiddle('Customer 100 Ltd', room, SIZE, 0).text, /^….*100 Ltd$/u);
    assert.deepEqual(fitTextMiddle('Cust 1', 500, SIZE, 3), fitText('Cust 1', 500, SIZE));
    assert.equal(fitTextMiddle('Customer 1', 2, SIZE, 3).text, '');
  });
});

describe('fitDistinct', () => {
  const roomFor = (chars: string): number => fitText(chars, 1000, SIZE).w;

  test('25 customers cut to about seven characters all read differently and keep six', () => {
    const room = roomFor('Custome…');
    const out = fitDistinct(customers(25).map((text) => ({ text, room })), SIZE, CATEGORY_MIN_CHARS);
    assert.equal(new Set(out.map((f) => f.text)).size, 25, out.map((f) => f.text).join(' | '));
    for (const f of out) {
      assert.ok(f.w <= room + 0.01);
      assert.ok(!f.cut || keptChars(f) >= CATEGORY_MIN_CHARS, `"${f.text}" keeps ${keptChars(f)}`);
      if (f.cut) assert.ok(f.text.startsWith(f.full.slice(0, 1)) && !f.text.endsWith(ELLIPSIS), `"${f.text}" is not cut from the middle`);
    }
  });

  test('a wider room that cuts one label at a shared start still moves it ("Custom…" could be any customer)', () => {
    const room = roomFor('Custome…');
    const out = fitDistinct(['Customer 3', 'Customer 9', 'Customer 15'].map((text, i) => ({ text, room: i === 0 ? room + 4 : room - 4 })), SIZE, CATEGORY_MIN_CHARS);
    assert.ok(!(out[0]?.text.endsWith(ELLIPSIS) ?? true), `"${out[0]?.text}"`);
    assert.ok(out[0]?.text.endsWith('3'));
  });

  test('labels that do not collide keep the usual cut at the end', () => {
    const room = roomFor('Custome…');
    const out = fitDistinct(['Northwind Traders', 'Contoso Limited', 'Customer 1', 'Customer 2'].map((text) => ({ text, room })), SIZE, CATEGORY_MIN_CHARS);
    assert.equal(out[0]?.text, fitText('Northwind Traders', room, SIZE).text);
    assert.equal(out[1]?.text, fitText('Contoso Limited', room, SIZE).text);
    assert.ok(!(out[2]?.text.endsWith(ELLIPSIS) ?? true) && out[2]?.text !== out[3]?.text);
  });

  test('when middle cuts still collide, the end is kept over the start', () => {
    const room = roomFor('Custome…');
    const names = Array.from({ length: 9 }, (_, i) => `Customer ${i + 1}00 Ltd`);
    const out = fitDistinct(names.map((text) => ({ text, room })), SIZE, CATEGORY_MIN_CHARS);
    assert.equal(new Set(out.map((f) => f.text)).size, 9, out.map((f) => f.text).join(' | '));
    for (const [i, f] of out.entries()) assert.ok(f.text.endsWith(`${i + 1}00 Ltd`), `"${f.text}" lost the part that differs`);
  });

  test('a middle cut keeping six characters is taken over one keeping fewer', () => {
    const names = Array.from({ length: 6 }, (_, i) => `Customer Store ${i + 1}`);
    const out = fitDistinct(names.map((text) => ({ text, room: 44 })), SIZE, CATEGORY_MIN_CHARS);
    assert.equal(new Set(out.map((f) => f.text)).size, 6);
    for (const f of out) assert.ok(keptChars(f) >= CATEGORY_MIN_CHARS, `"${f.text}" keeps ${keptChars(f)}`);
  });

  test('the same name twice (the data repeats it) is left alone', () => {
    const room = roomFor('Custome…');
    const out = fitDistinct(['Customer 1', 'Customer 1'].map((text) => ({ text, room })), SIZE, CATEGORY_MIN_CHARS);
    assert.deepEqual(out, ['Customer 1', 'Customer 1'].map((t) => fitText(t, room, SIZE)));
  });

  test('pure and bounded on hostile input', () => {
    assert.deepEqual(fitDistinct([], SIZE, 6), []);
    const many = Array.from({ length: 3000 }, (_, i) => ({ text: `Same prefix that is long ${i}`, room: 30 }));
    const out = fitDistinct(many, SIZE, 6);
    assert.equal(out.length, 3000);
    for (const room of [Number.NaN, -1, 0, Infinity]) assert.equal(fitDistinct([{ text: 'Customer 1', room }, { text: 'Customer 2', room }], SIZE, 6).length, 2);
  });
});

// ---- in the scene ----

const axisTexts = (scene: Scene, k: 'axis-x' | 'axis-y'): SceneText[] =>
  scene.items.flatMap((p) => (p.t === 'group' && p.k === k ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));
const categoryTexts = (scene: Scene, names: readonly string[]): SceneText[] => [...axisTexts(scene, 'axis-x'), ...axisTexts(scene, 'axis-y')].filter((t) => names.includes(t.full) && t.text !== '');

const assertDistinct = (scene: Scene, names: readonly string[], what: string, minChars: number): void => {
  assert.deepEqual(geometryProblems(scene), [], what);
  const drawn = categoryTexts(scene, names);
  assert.ok(drawn.length >= 2, `${what}: ${drawn.length} labels drawn`);
  const texts = drawn.map((t) => t.text);
  assert.equal(new Set(texts).size, texts.length, `${what}: ${texts.join(' | ')}`);
  // Told apart: a cut label could not stand for another drawn label's name ("Custom…" fits every "Customer N").
  for (const t of drawn.filter((d) => d.cut)) {
    const at = t.text.lastIndexOf(ELLIPSIS);
    const [head, tail] = [t.text.slice(0, at), t.text.slice(at + 1)];
    for (const other of drawn) if (other.full !== t.full) assert.ok(!(other.full.startsWith(head) && other.full.endsWith(tail)), `${what}: "${t.text}" could be "${other.full}" (${texts.join(' | ')})`);
  }
  for (const t of drawn) assert.ok(!t.cut || kept(t.text) >= minChars, `${what}: "${t.full}" cut to "${t.text}"`);
  for (const name of names) assert.ok(scene.marks.some((m) => m.label === name || m.label.startsWith(`${name},`)), `${what}: no mark names "${name}"`);
};

const combo = (names: readonly string[]): ChartInput => ({
  kind: 'chart',
  part: 'combo',
  title: 'Customers',
  chart: 'combo',
  x: { format: { type: 'text' }, values: [...names] },
  series: [
    { name: 'Amount', values: names.map((_, i) => 20000 + ((i * 7919) % 20000)), as: 'bar' },
    { name: 'Units', values: names.map((_, i) => 200 + ((i * 31) % 200)), as: 'line', axis: 'right' },
  ],
  y: { format: { type: 'money', currency: 'EUR' } },
  y2: { format: { type: 'number' } },
});
const bars = (names: readonly string[], over: Partial<ChartInput> = {}): ChartInput => ({
  kind: 'chart',
  part: 'cats',
  title: 'Customers',
  chart: 'bar',
  x: { format: { type: 'text' }, values: [...names] },
  series: [{ name: 'Amount', values: names.map((_, i) => 1000 + i * 37) }],
  y: { format: { type: 'number' } },
  ...over,
});

describe('a chart never draws two category labels that read the same', () => {
  for (const [surface, width, height] of [['rail 320', 272, 228], ['phone 390', 342, 228], ['rail 480', 432, 228], ['page 1400', 644, 268]] as const) {
    test(`a combo of 25 customers at ${surface}`, () => {
      assertDistinct(layoutPart(combo(customers(25)), { width, height, ...LOCALE }), customers(25), surface, CATEGORY_MIN_CHARS);
    });
    test(`horizontal bar rows of long branch names at ${surface}`, () => {
      const names = Array.from({ length: 20 }, (_, i) => `Northwind Traders branch ${i + 1}`);
      assertDistinct(layoutPart(bars(names, { horizontal: true }), { width, height: 20 * 18 + 60, ...LOCALE }), names, surface, CATEGORY_MIN_CHARS);
    });
  }

  test('upright bars cut to their slot', () => {
    const names = Array.from({ length: 5 }, (_, i) => `Customer account number ${i + 1}`);
    const scene = layoutPart(bars(names), { width: 640, height: 260, ...LOCALE });
    assertDistinct(scene, names, 'upright', CATEGORY_MIN_CHARS);
    assert.ok(categoryTexts(scene, names).every((t) => t.cut), 'the names are cut at this size');
  });

  test('the combo step is the one the end cut gives', () => {
    // A middle cut changes what is drawn, never which labels are kept: every 7th at this size, as before
    // (combo-labels.test.ts checks the step is the least the end cut allows on every surface).
    const scene = layoutPart({ ...combo(customers(25)), y: { label: 'Amount', format: { type: 'money', currency: 'EUR' } }, y2: { label: 'Units', format: { type: 'number' } } }, { width: 272, height: 208, ...LOCALE });
    assert.ok(axisTexts(scene, 'axis-x').some((t) => t.text === 'Every 7th label shown'));
    assert.equal(categoryTexts(scene, customers(25)).length, 3);
  });
});
