// `fitLabelSet`, the one cut every category and legend label goes through (PR 4 browser rounds 3 and 4): labels that
// fit are whole; a label that must be cut drops what the whole set shares first (the words they all start and end
// with, "…" in their place) and only then is cut at the end; no two drawn labels read the same unless their names are
// the same; clusters are never split; a value after a name (a donut's share) is always whole. The scene-wide rules
// (every layout, every width) are in label-sets.test.ts.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../../src/shared/api.ts';
import { clustersOf } from '../../../../src/shared/board/fonts/layout.ts';
import { CATEGORY_MIN_CHARS } from '../../../../src/shared/data/scene/charts.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { FONT } from '../../../../src/shared/data/scene/prims.ts';
import { ELLIPSIS, FIT_SLACK, fitLabelSet, fitText, keptChars, type FittedText } from '../../../../src/shared/data/scene/text-width.ts';
import type { DonutInput, Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { planDataView } from '../../../../src/shared/data/view-plan.ts';
import { flat, geometryProblems } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };
const SIZE = FONT.tick;
/** The room `text` just fits in, given the share a set keeps free. */
const roomOf = (text: string): number => fitText(text, 10_000, SIZE).w / (1 - FIT_SLACK);
const cut = (names: readonly string[], room: number, value?: string): FittedText[] => fitLabelSet(names.map((text) => ({ text, room, value })), SIZE, CATEGORY_MIN_CHARS).fitted;
const texts = (out: readonly FittedText[]): string => out.map((f) => f.text).join(' | ');
const longer = (from: number, n: number): string[] => Array.from({ length: n }, (_, i) => `Customer ${from + i} with a longer name`);

/** No two of `out` read the same unless their names are the same. */
const apart = (out: readonly FittedText[]): boolean => out.every((a, i) => out.every((b, j) => j <= i || a.text === '' || a.text !== b.text || a.full === b.full));

describe('fitLabelSet drops what the set shares first', () => {
  test("'Customer N with a longer name' keeps the start of the name and its number: 'Cust… 3…'", () => {
    const room = roomOf(`Custome${ELLIPSIS}`);
    const out = cut(longer(3, 6), room);
    assert.equal(texts(out), 'Cust… 3… | Cust… 4… | Cust… 5… | Cust… 6… | Cust… 7… | Cust… 8…');
    for (const f of out) assert.ok(f.w <= room + 0.01 && keptChars(f) >= CATEGORY_MIN_CHARS, `"${f.text}"`);
  });

  test('the shared end is dropped whole while the rest fits', () => {
    const out = cut(longer(3, 4), roomOf('Customer 3 with…'));
    assert.equal(texts(out), 'Customer 3… | Customer 4… | Customer 5… | Customer 6…');
  });

  test('a shared start is cut down to make room for the part that differs', () => {
    const out = cut(['Customer 8', 'Customer 9', 'Customer 10', 'Customer 11'], roomOf(`Custome${ELLIPSIS}`));
    assert.equal(texts(out), 'Custo… 8 | Custo… 9 | Custo… 10 | Custo… 11');
  });

  test("no shared word and the same first six characters: still told apart ('Northw…' would fit all)", () => {
    const out = cut(['Northwind1', 'Northwind2', 'Northwest3', 'Northwind4'], roomOf(`Northw${ELLIPSIS}`));
    assert.ok(apart(out), texts(out));
    assert.ok(out.every((f) => f.text !== ''));
  });

  test('labels that fit stay whole, beside ones that are cut', () => {
    const out = cut(['Customer 1', 'Customer 2', 'Customer 10 with a longer name'], roomOf('Customer 10'));
    assert.deepEqual(
      out.slice(0, 2).map((f) => [f.text, f.cut]),
      [
        ['Customer 1', false],
        ['Customer 2', false],
      ],
    );
    assert.ok(out[2]?.cut === true && out[2].text.includes('10'), out[2]?.text);
  });

  test('the same name twice (the data repeats it) may read the same; other names never do', () => {
    const out = cut(['Customer 1', 'Customer 1', 'Customer 2', 'Customer 12'], roomOf(`Cust${ELLIPSIS}`));
    assert.equal(out[0]?.text, out[1]?.text);
    assert.ok(apart(out), texts(out));
  });

  test('an emoji sequence or a flag is never split', () => {
    const names = ['👩‍💻 Devs 1', '👩‍💻 Devs 2', '👨‍👩‍👧‍👦 Family 3', '🇫🇷 France 4', '🇫🇷 France 5'];
    for (const room of [20, 30, 40, 55, 70]) {
      const out = cut(names, room);
      assert.ok(apart(out), texts(out));
      for (const f of out) {
        const whole = new Set(clustersOf(f.full));
        for (const c of clustersOf(f.text)) assert.ok(c === ELLIPSIS || whole.has(c), `"${f.text}" splits a cluster at ${room}`);
      }
    }
  });

  test("when no way reads apart, the label is left out ('') and the set says so", () => {
    const fit = fitLabelSet(Array.from({ length: 30 }, (_, i) => ({ text: `AB${i}`, room: roomOf(`A${ELLIPSIS}`) })), SIZE, CATEGORY_MIN_CHARS);
    assert.equal(fit.distinct, false);
    assert.ok(apart(fit.fitted));
    assert.ok(fit.fitted.some((f) => f.text === ''));
  });

  test('pure and bounded on hostile input', () => {
    assert.deepEqual(fitLabelSet([], SIZE, 6), { fitted: [], distinct: true });
    const many = Array.from({ length: 3000 }, (_, i) => ({ text: `Same prefix that is long ${i} and the same end`, room: 40 }));
    const fit = fitLabelSet(many, SIZE, 6);
    assert.equal(fit.fitted.length, 3000);
    assert.ok(apart(fit.fitted));
    for (const room of [Number.NaN, -1, 0, Infinity]) {
      const out = cut(['Customer 1', 'Customer 2'], room);
      assert.equal(out.length, 2);
      assert.ok(out.every((f) => Number.isFinite(f.w)));
    }
  });
});

describe('a value after a name is drawn whole; only the name is cut', () => {
  test('a long name is cut and its share stays whole', () => {
    const out = cut(['Channel 3 with a longer name', 'Channel 4 with a longer name'], 130, '12.5%');
    for (const f of out) {
      assert.ok(f.text.endsWith(' 12.5%'), `"${f.text}"`);
      assert.ok(f.w <= 130.01);
    }
    assert.ok(apart(out), texts(out));
  });
  test("entries at equal room are cut alike: one whose share is short drops the shared end too ('Channel 4… 13%')", () => {
    // Room for 'Channel 4 with a longer name 13%' whole, not for the others with their longer shares.
    const room = roomOf('Channel 4 with a longer name 13%');
    const shares = ['15.8%', '14.2%', '13.5%', '13%', '12.2%'];
    const out = fitLabelSet(shares.map((value, i) => ({ text: `Channel ${i + 1} with a longer name`, room, value })), SIZE, CATEGORY_MIN_CHARS).fitted;
    assert.equal(texts(out), 'Channel 1… 15.8% | Channel 2… 14.2% | Channel 3… 13.5% | Channel 4… 13% | Channel 5… 12.2%');
  });
  test('too little room for a name: the share alone; for the share too: nothing', () => {
    assert.equal(cut(['Channel 3 with a longer name'], roomOf('12.5%') + 2, '12.5%')[0]?.text, '12.5%');
    assert.equal(cut(['Channel 3 with a longer name'], roomOf('12.5') - 1, '12.5%')[0]?.text, '');
  });

  const definition = {
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'sales', title: 'Sales', columns: [], source: { kind: 'file', path: 'sources/sales.csv' } }],
    parts: [{ id: 'mix', kind: 'donut', title: 'Channels', dataset: 'sales', slice: { column: 'channel' }, value: { expr: 'sum(amount)' } }],
    layout: { rows: [{ parts: [{ part: 'mix', span: 2 }] }] },
  };
  const donut: DonutInput = {
    kind: 'donut',
    part: 'mix',
    title: 'Channels',
    slices: Array.from({ length: 6 }, (_, i) => ({ label: `Channel ${i + 1} with a longer name`, value: 1200 - i * 90 })),
    format: { type: 'money', currency: 'EUR' },
  };
  const legendTexts = (scene: Scene): SceneText[] => scene.items.flatMap((p) => (p.t === 'group' && p.k === 'legend' ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));

  for (const [surface, width] of [['rail 320', 320], ['phone 390', 390], ['rail 480', 480], ['page 1400', 1400]] as const) {
    test(`a donut's legend at ${surface}: every share whole, every name told apart`, () => {
      const result: PartResult = { part: 'mix', state: 'ok', message: null, asOf: null, stale: false, data: donut };
      const part = planDataView({ slug: 'sales', title: 'Sales', definition, results: [result], width, ...LOCALE }).parts.find((p) => p.id === 'mix');
      assert.ok(part !== undefined);
      for (const height of [part.scene.height, 120, 90]) {
        const scene = layoutPart(donut, { width: part.scene.width, height, ...LOCALE });
        assert.deepEqual(geometryProblems(scene), []);
        const entries = legendTexts(scene).filter((t) => !/^\+\d+ more$/.test(t.text) && t.text !== '');
        assert.ok(entries.length > 0, `${surface} at ${height}: no legend`);
        for (const t of entries) {
          const share = / (\S+%)$/u.exec(t.full)?.[1] ?? '?';
          assert.ok(t.text === share || t.text.endsWith(` ${share}`), `${surface} at ${height}: "${t.text}" cuts the share of "${t.full}"`);
        }
        const names = entries.map((t) => t.text.replace(/ \S+%$/u, ''));
        assert.equal(new Set(names).size, names.length, `${surface} at ${height}: ${names.join(' | ')}`);
      }
    });
  }
});
