// A donut's legend names every entry (PR 4 browser round 3, P2): up to `DONUT_LEGEND_MAX` (eight and Other) are all
// drawn, cut with an ellipsis when they must be but never left out, and Other is always the last. The card grows for
// them (or the legend takes columns where the card is wide), and the ring never goes under `DONUT_RING_MIN` to make
// room. The plan and the scene ask the same function (`donutShape`), so the card is exactly as tall as the drawing
// needs, in the window and in the check.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../../src/shared/api.ts';
import { DONUT_RING_MIN, donutShape } from '../../../../src/shared/data/scene/donut.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import type { DonutInput, PathCommand, Scene, SceneGroup, ScenePrim, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { DATA_VIEW_METRICS, planDataView, type PlannedPart } from '../../../../src/shared/data/view-plan.ts';
import { flat, geometryProblems } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };

const REGIONS = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East and Africa', 'Nordics', 'Benelux', 'Iberia', 'Central Europe', 'Oceania', 'Caribbean', 'Baltics'];
/** `n` slices of close sizes, so a twelve-slice donut's Other holds well over a third. */
const donut = (n: number): DonutInput => ({
  kind: 'donut',
  part: 'mix',
  title: 'Revenue by region',
  slices: REGIONS.slice(0, n).map((label, i) => ({ label, value: 1000 - i * 40 })),
  format: { type: 'money', currency: 'EUR' },
});

const definition = (span: number) => ({
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'sales', title: 'Sales', columns: [], source: { kind: 'file', path: 'sources/sales.csv' } }],
  parts: [{ id: 'mix', kind: 'donut', title: 'Revenue by region', dataset: 'sales', slice: { column: 'region' }, value: { expr: 'sum(amount)' } }],
  layout: { rows: [{ parts: [{ part: 'mix', span }] }] },
});

const result = (data: PartResult['data']): PartResult => ({ part: 'mix', state: 'ok', message: null, asOf: null, stale: false, data });

/** The rail at 320 and 480, the phone at 390, the page at 1400 with the card on one track and on two. */
const SURFACES: readonly { name: string; width: number; span: number }[] = [
  { name: 'rail 320', width: 320, span: 2 },
  { name: 'rail 480', width: 480, span: 2 },
  { name: 'phone 390', width: 390, span: 2 },
  { name: 'page 1400 span 1', width: 1400, span: 1 },
  { name: 'page 1400 span 2', width: 1400, span: 2 },
];

const planned = (width: number, span: number, data: DonutInput | null): PlannedPart => {
  const plan = planDataView({ slug: 'sales', title: 'Sales', definition: definition(span), results: data === null ? null : [result(data)], width, ...LOCALE });
  const part = plan.parts.find((p) => p.id === 'mix');
  assert.ok(part !== undefined);
  return part;
};

const legend = (scene: Scene): ScenePrim[] => scene.items.filter((p): p is SceneGroup => p.t === 'group' && p.k === 'legend').flatMap((g) => flat(g.children));
const legendTexts = (scene: Scene): SceneText[] => legend(scene).filter((p): p is SceneText => p.t === 'text');

type Box = { l: number; r: number; top: number; bottom: number };
const textBox = (t: SceneText): Box => {
  const l = t.anchor === 'start' ? t.x : t.anchor === 'middle' ? t.x - t.w / 2 : t.x - t.w;
  return { l, r: l + t.w, top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 };
};
const primBox = (p: ScenePrim): Box | null => {
  if (p.t === 'text') return textBox(p);
  if (p.t === 'rect') return { l: p.x, r: p.x + p.w, top: p.y, bottom: p.y + p.h };
  if (p.t === 'line') return { l: Math.min(p.x1, p.x2), r: Math.max(p.x1, p.x2), top: Math.min(p.y1, p.y2), bottom: Math.max(p.y1, p.y2) };
  return null;
};

/** The ring's centre and outer radius, from its first slice (which starts at the top). */
const ringOf = (scene: Scene): { cx: number; cy: number; r: number } => {
  const plot = scene.items.find((p): p is SceneGroup => p.t === 'group' && p.k === 'plot');
  const path = plot?.children.find((p) => p.t === 'path');
  assert.ok(path !== undefined && path.t === 'path');
  const move = path.d[0] as PathCommand;
  const arc = path.d.find((c) => c[0] === 'A');
  assert.ok(move[0] === 'M' && arc !== undefined && arc[0] === 'A');
  return { cx: move[1], cy: move[2] + arc[1], r: arc[1] };
};

/** The legend's entries in reading order (top to bottom, then left to right), "+N more" left out. */
const entriesInOrder = (scene: Scene): SceneText[] =>
  legendTexts(scene)
    .filter((t) => !/^\+\d+ more$/.test(t.text))
    .sort((a, b) => a.y - b.y || a.x - b.x);

/** The names the legend must show: every slice drawn (eight at most: seven and Other). */
const expectedNames = (n: number): string[] => (n <= 8 ? REGIONS.slice(0, n) : [...REGIONS.slice(0, 7), 'Other']);

/** Every rule of P2 on one scene. */
const problems = (scene: Scene, n: number): string[] => {
  const out: string[] = [];
  const entries = entriesInOrder(scene);
  const names = expectedNames(n);
  if (legendTexts(scene).some((t) => /more$/.test(t.text))) out.push('"+N more" with no more than nine entries');
  for (const name of names) if (!entries.some((t) => t.full.startsWith(`${name} `) && t.text !== '')) out.push(`"${name}" has no legend entry`);
  if (entries.length !== names.length) out.push(`${entries.length} entries for ${names.length} slices`);
  if (n > 8 && !(entries[entries.length - 1]?.full.startsWith('Other') ?? false)) out.push(`Other is not last: "${entries[entries.length - 1]?.full}"`);
  const ring = ringOf(scene);
  if (ring.r * 2 < DONUT_RING_MIN - 0.01) out.push(`the ring is ${(ring.r * 2).toFixed(1)} px across`);
  const boxes = legend(scene).map(primBox).filter((b): b is Box => b !== null);
  for (const b of boxes) {
    // The nearest point of the box to the ring's centre is outside the ring.
    const dx = Math.max(b.l - ring.cx, 0, ring.cx - b.r);
    const dy = Math.max(b.top - ring.cy, 0, ring.cy - b.bottom);
    if (Math.hypot(dx, dy) < ring.r - 0.01) out.push(`a legend item at ${b.l.toFixed(1)},${b.top.toFixed(1)} is on the ring`);
    if (b.l < -0.01 || b.r > scene.width + 0.01 || b.top < -0.01 || b.bottom > scene.height + 0.51) out.push(`a legend item at ${b.l.toFixed(1)}..${b.r.toFixed(1)}, ${b.top.toFixed(1)}..${b.bottom.toFixed(1)} leaves the ${scene.width}x${scene.height} card`);
  }
  const texts = legendTexts(scene).map(textBox);
  texts.forEach((a, i) =>
    texts.forEach((b, j) => {
      if (j > i && a.l < b.r - 0.01 && b.l < a.r - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01) out.push(`legend texts ${i} and ${j} overlap`);
    }),
  );
  out.push(...geometryProblems(scene));
  return out;
};

describe('a donut legend names every entry', () => {
  for (const s of SURFACES) {
    for (const n of [3, 8, 9, 12]) {
      test(`${n} slices at ${s.name}`, () => {
        const data = donut(n);
        const part = planned(s.width, s.span, data);
        const scene = layoutPart(data, { width: part.scene.width, height: part.scene.height, ...LOCALE });
        assert.equal(scene.state, 'ok');
        assert.deepEqual(problems(scene, n), [], `${n} at ${s.name}`);

        // The plan's card is the height the scene needs, never under its usual height.
        const { card, donut: base } = DATA_VIEW_METRICS;
        const need = donutShape(data, part.scene.width, LOCALE).minHeight;
        assert.equal(part.box.height, Math.max(s.width >= 700 ? base.wide : base.narrow, card.padding * 2 + card.title + need));
        // And that need is the least: a pixel less hides an entry or shrinks the ring under its minimum.
        const tight = layoutPart(data, { width: part.scene.width, height: need - 1, ...LOCALE });
        assert.ok(tight.state === 'empty' || problems(tight, n).length > 0, `${n} at ${s.name}: ${need - 1} px would do`);
      });
    }
  }

  test("twelve slices: Other (38% or so) is named, last, not hidden in '+N more'", () => {
    for (const s of SURFACES) {
      const data = donut(12);
      const part = planned(s.width, s.span, data);
      const scene = layoutPart(data, { width: part.scene.width, height: part.scene.height, ...LOCALE });
      const last = entriesInOrder(scene).at(-1);
      assert.ok(last !== undefined && /^Other \(5 groups\) [\d.]+%$/.test(last.full), `${s.name}: last entry "${last?.full}"`);
      assert.ok(Number(/([\d.]+)%$/.exec(last.full)?.[1]) >= 30, `${s.name}: Other holds a third`);
    }
  });

  test('a fixed-size picture too short for every entry still keeps Other, last, after "+N more" is counted', () => {
    const scene = layoutPart(donut(12), { width: 300, height: 140, ...LOCALE });
    const texts = legendTexts(scene);
    const more = texts.find((t) => /^\+\d+ more$/.test(t.text));
    assert.ok(more !== undefined, 'something is left out at this size');
    const entries = entriesInOrder(scene);
    assert.ok(entries.some((t) => t.full.startsWith('Other')), 'Other is shown');
    assert.equal(more.text, `+${8 - entries.length} more`);
  });

  test('loading keeps the usual card; a three-slice donut keeps it once the result is known', () => {
    const { donut: base } = DATA_VIEW_METRICS;
    assert.equal(planned(320, 2, null).box.height, base.narrow);
    assert.equal(planned(320, 2, donut(3)).box.height, base.narrow);
    assert.equal(planned(1400, 1, donut(3)).box.height, base.wide);
  });

  test('donutShape is pure and never throws on hostile input', () => {
    for (const bad of [null, undefined, {}, { slices: 'x' }, { slices: [null, { value: Infinity }] }, donut(0)] as unknown[]) {
      const shape = donutShape(bad as DonutInput, 300, LOCALE);
      assert.ok(Number.isFinite(shape.minHeight) && shape.minHeight >= 0);
    }
    for (const w of [Number.NaN, -5, 0, 1e9]) assert.ok(Number.isFinite(donutShape(donut(8), w, LOCALE).minHeight));
    assert.deepEqual(donutShape(donut(8), 272, LOCALE), donutShape(donut(8), 272, LOCALE));
  });
});
