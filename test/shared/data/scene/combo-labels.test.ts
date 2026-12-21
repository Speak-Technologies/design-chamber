// A bar and line chart keeps upright bars (its line reads left to right), so when its category names don't fit under
// every bar it keeps every Nth (PR 4 browser round 3, P1). N is worked out from the real slot width and the labels as
// they would be cut, the way plain bars cut theirs: each kept label is cut to N slots less the gap and keeps at least
// `CATEGORY_MIN_CHARS`. N is the smallest step that does that (one long name no longer sets it for all), the kept labels
// sit inside their own N-slot span, none overlap, and the line under the chart says the true step ("Every 3rd label
// shown"), with no line at all when every label is shown. The plan makes room for that line (`chartShape`).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../../src/shared/api.ts';
import { CATEGORY_MIN_CHARS, chartShape, LABEL_GAP } from '../../../../src/shared/data/scene/charts.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { FONT } from '../../../../src/shared/data/scene/prims.ts';
import { fitLabelSet, fitText, keptChars } from '../../../../src/shared/data/scene/text-width.ts';
import type { ChartInput, Scene, SceneRect, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { DATA_VIEW_METRICS, planDataView, type PlannedPart } from '../../../../src/shared/data/view-plan.ts';
import { flat, geometryProblems } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };

const customers = (n: number): string[] => Array.from({ length: n }, (_, i) => `Customer ${i + 1}`);
const comboData = (names: readonly string[]): ChartInput => ({
  kind: 'chart',
  part: 'combo',
  title: 'Customers',
  chart: 'combo',
  x: { format: { type: 'text' }, values: [...names] },
  series: [
    { name: 'Amount', values: names.map((_, i) => 20000 + ((i * 7919) % 20000)), as: 'bar' },
    { name: 'Units', values: names.map((_, i) => 200 + ((i * 31) % 200)), as: 'line', axis: 'right' },
  ],
  y: { label: 'Amount', format: { type: 'money', currency: 'EUR' } },
  y2: { label: 'Units', format: { type: 'number' } },
});

const DEFINITION = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'sales', title: 'Sales', columns: [], source: { kind: 'file', path: 'sources/sales.csv' } }],
  parts: [{ id: 'combo', kind: 'combo', title: 'Customers', dataset: 'sales', x: { column: 'name' }, y: [{ measure: { expr: 'sum(amount)' }, as: 'bar' }, { measure: { expr: 'sum(units)' }, as: 'line', axis: 'right' }] }],
  layout: { rows: [{ parts: [{ part: 'combo', span: 2 }] }] },
};

const result = (data: PartResult['data']): PartResult => ({ part: 'combo', state: 'ok', message: null, asOf: null, stale: false, data });

/** The rail at 320 and 480, the phone at 390, the page at 1400 (four columns, the card spans two). */
const WIDTHS: readonly [string, number][] = [
  ['rail 320', 320],
  ['rail 480', 480],
  ['phone 390', 390],
  ['page 1400', 1400],
];

const planned = (width: number, data: ChartInput): PlannedPart => {
  const plan = planDataView({ slug: 'sales', title: 'Sales', definition: DEFINITION, results: [result(data)], width, ...LOCALE });
  const part = plan.parts.find((p) => p.id === 'combo');
  assert.ok(part !== undefined);
  return part;
};

const groupTexts = (scene: Scene, k: string): SceneText[] =>
  scene.items.flatMap((p) => (p.t === 'group' && p.k === k ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));
const axisTexts = (scene: Scene): SceneText[] => [...groupTexts(scene, 'axis-x'), ...groupTexts(scene, 'axis-y')];
const bars = (scene: Scene): SceneRect[] => scene.items.flatMap((p) => (p.t === 'group' && p.k === 'plot' ? p.children.filter((q): q is SceneRect => q.t === 'rect') : []));

type Box = { l: number; r: number; top: number; bottom: number };
const boxOf = (t: SceneText): Box => {
  const l = t.anchor === 'middle' ? t.x - t.w / 2 : t.anchor === 'end' ? t.x - t.w : t.x;
  return { l, r: l + t.w, top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 };
};
const overlapping = (list: readonly SceneText[]): string[] => {
  const boxes = list.map(boxOf);
  const out: string[] = [];
  boxes.forEach((a, i) =>
    boxes.forEach((b, j) => {
      if (j > i && a.l < b.r - 0.01 && b.l < a.r - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01) out.push(`"${list[i]?.text}" and "${list[j]?.text}"`);
    }),
  );
  return out;
};

const NOTE = /^Every (\d+)(st|nd|rd|th) label shown$/;
const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;

/** Whether a label cut to `room` keeps `CATEGORY_MIN_CHARS` (or is whole). */
const readable = (label: string, room: number): boolean => {
  const fitted = fitText(label, room, FONT.tick);
  return !fitted.cut || keptChars(fitted) >= CATEGORY_MIN_CHARS;
};

/**
 * Whether every Nth label (starting at `offset`) can be shown: each cut to N slots less the gap, the first never
 * left of the plot and the last never right of it (a label at an end has the plot's edge as its span's end), keeps
 * `CATEGORY_MIN_CHARS` cut at the end, and the kept labels cut as one set (`fitLabelSet`, as drawn) all read apart
 * and each keeps `CATEGORY_MIN_CHARS` too.
 */
const stepWorks = (names: readonly string[], n: number, offset: number, x0: number, step: number, right: number): boolean => {
  const kept: number[] = [];
  for (let i = offset; i < names.length; i += n) kept.push(i);
  const rooms = kept.map((i, k) => {
    const c = x0 + (i + 0.5) * step;
    const lo = k === 0 ? x0 : c - (n * step) / 2 + LABEL_GAP / 2;
    const hi = k === kept.length - 1 ? right : c + (n * step) / 2 - LABEL_GAP / 2;
    return Math.min(n * step - LABEL_GAP, hi - lo);
  });
  if (!kept.every((i, k) => readable(names[i] ?? '', rooms[k] ?? 0))) return false;
  const set = fitLabelSet(kept.map((i, k) => ({ text: names[i] ?? '', room: rooms[k] ?? 0 })), FONT.tick, CATEGORY_MIN_CHARS);
  return set.distinct && set.fitted.every((f) => f.text !== '' && (!f.cut || keptChars(f) >= CATEGORY_MIN_CHARS));
};

/** Every rule of P1 on one card; returns the step drawn. */
const checkCombo = (surface: string, width: number, names: readonly string[]): number => {
  const data = comboData(names);
  const part = planned(width, data);
  const scene = layoutPart(data, { width: part.scene.width, height: part.scene.height, ...LOCALE });
  assert.deepEqual(geometryProblems(scene), [], surface);

  // The plan makes room for the line under the chart: the card is as tall as chartShape says.
  const shape = chartShape(data, part.scene.width, LOCALE);
  const { card, chart } = DATA_VIEW_METRICS;
  assert.equal(part.box.height, Math.max(width >= 700 ? chart.wide : chart.narrow, card.padding * 2 + card.title + shape.minHeight));
  assert.ok(!shape.horizontal, 'a combo keeps upright bars');

  const rects = bars(scene);
  assert.equal(rects.length, names.length);
  for (const r of rects) assert.ok(r.h >= r.w || r.h < 1, 'a combo bar turned');
  const centres = rects.map((r) => r.x + r.w / 2);
  const step = ((centres[centres.length - 1] ?? 0) - (centres[0] ?? 0)) / Math.max(1, names.length - 1);
  const x0 = (centres[0] ?? 0) - step / 2;
  // With a right axis the labels never end right of the plot.
  const right = x0 + names.length * step;

  const labels = axisTexts(scene).filter((t) => names.includes(t.full) && t.text !== '');
  const kept = labels.map((t) => names.indexOf(t.full)).sort((a, b) => a - b);
  const notes = axisTexts(scene).filter((t) => NOTE.test(t.text));
  assert.ok(notes.length <= 1);
  const note = notes[0];
  const every = note === undefined ? 1 : Number(NOTE.exec(note.text)?.[1]);

  if (every === 1) {
    assert.deepEqual(kept, names.map((_, i) => i), `${surface}: every label is shown when there is no sentence`);
  } else {
    assert.equal(note?.text, `Every ${ordinal(every)} label shown`);
    // The labels shown are exactly every Nth from the first shown, none dropped at the ends.
    const offset = kept[0] ?? 0;
    assert.ok(offset < every, `${surface}: the first label shown is the ${offset + 1}th`);
    const expected: number[] = [];
    for (let i = offset; i < names.length; i += every) expected.push(i);
    assert.deepEqual(kept, expected, `${surface}: every ${every} from ${offset}`);
    // N is the smallest: one fewer lets no start keep every label readable.
    for (let o = 0; o < every - 1; o += 1) assert.ok(!stepWorks(names, every - 1, o, x0, step, right), `${surface}: every ${every - 1}th from ${o} would do`);
    assert.ok(stepWorks(names, every, offset, x0, step, right));
  }

  for (const t of labels) {
    const i = names.indexOf(t.full);
    const c = centres[i] ?? 0;
    const b = boxOf(t);
    // Cut to its room, it keeps CATEGORY_MIN_CHARS, and it sits inside its N-slot span, inside the plot.
    assert.ok(!t.cut || keptChars(t) >= CATEGORY_MIN_CHARS, `${surface}: "${t.full}" cut to "${t.text}"`);
    assert.ok(labels.every((o) => o === t || o.full === t.full || o.text !== t.text), `${surface}: "${t.text}" twice`);
    assert.ok(b.l >= Math.max(x0, c - (every * step) / 2) - 0.01 && b.r <= Math.min(right, c + (every * step) / 2) + 0.01, `${surface}: "${t.text}" ${b.l.toFixed(1)}..${b.r.toFixed(1)} outside its span around ${c.toFixed(1)}`);
  }
  assert.deepEqual(overlapping(axisTexts(scene)), [], surface);
  for (const name of names) assert.ok(scene.marks.some((m) => m.label.startsWith(name)), `no mark names "${name}"`);
  return every;
};

describe('a combo thins its labels by the room a cut label needs', () => {
  const steps = new Map<string, number>();
  for (const [surface, width] of WIDTHS) {
    test(`25 customers at ${surface}`, () => {
      steps.set(surface, checkCombo(surface, width, customers(25)));
      assert.ok((steps.get(surface) ?? 0) >= 2, 'the names do not fit under every bar');
    });
    test(`7 weeks at ${surface}: every name, no sentence`, () => {
      assert.equal(checkCombo(surface, width, ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7']), 1);
    });
    test(`7 customers at ${surface}: every name where the slots hold six characters, else the true step`, () => {
      const every = checkCombo(surface, width, customers(7));
      if (width >= 1400) assert.equal(every, 1, 'on the page every customer is named');
    });
  }

  test('one long name is cut like the rest and does not set the step for all', () => {
    const names = customers(25).map((n, i) => (i === 2 ? 'Customer 3 with a longer name that goes on' : n));
    for (const [surface, width] of WIDTHS) {
      const plain = checkCombo(surface, width, customers(25));
      const long = checkCombo(surface, width, names);
      assert.ok(long <= plain + 1, `${surface}: every ${long} with one long name, every ${plain} without`);
    }
  });

  test('a wider card shows labels at least as often', () => {
    const at = (w: number): number => checkCombo(`at ${w}`, w, customers(25));
    assert.ok(at(480) <= at(320));
    assert.ok(at(1400) <= at(480));
  });
});
