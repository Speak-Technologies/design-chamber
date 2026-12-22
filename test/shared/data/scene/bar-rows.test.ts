// Bar charts keep every category's name (owner ruling, PR 4 browser round 2: "thinned labels are not acceptable, a
// bar you can't name can't be told apart"). When the labels don't fit side by side the chart turns to horizontal bars,
// one row of at least `BAR_ROW_MIN` px per category, and the card grows to fit up to `BAR_ROWS_MAX` rows. Past that,
// every Nth label is kept and the chart says so in a line under it. The plan and the scene ask the same function
// (`chartShape`), so the card is exactly as tall as the drawing needs.
//
// Also here: each kept label sits in its own bar's slot; no two axis labels overlap (the corner of a line or scatter
// chart included); a 7-series legend names every series at the rail; overlapping areas stay light; a table card is
// as tall as its rows; and an axis with powers of ten keeps its exponents clear of the grid.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../../src/shared/api.ts';
import { BAR_ROW_MIN, BAR_ROWS_MAX, CATEGORY_MIN_CHARS, chartShape } from '../../../../src/shared/data/scene/charts.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { TABLE } from '../../../../src/shared/data/scene/table.ts';
import { keptChars } from '../../../../src/shared/data/scene/text-width.ts';
import type { ChartInput, Scene, SceneRect, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { DATA_VIEW_METRICS, planDataView, type PlannedPart } from '../../../../src/shared/data/view-plan.ts';
import { lineInput } from './fixtures.ts';
import { flat, geometryProblems } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };

const names = (n: number): string[] => Array.from({ length: n }, (_, i) => (i === 2 ? 'Customer 3 with a longer name' : `Customer ${i + 1}`));
const barData = (n: number, over: Partial<ChartInput> = {}): ChartInput => ({
  kind: 'chart',
  part: 'cats',
  title: 'Customers',
  chart: 'bar',
  x: { format: { type: 'text' }, values: names(n) },
  series: [{ name: 'Amount', values: names(n).map((_, i) => 10000 + ((i * 7919) % 20000)) }],
  y: { label: 'Amount', format: { type: 'money', currency: 'EUR' } },
  ...over,
});

const DEFINITION = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: [], source: { kind: 'file', path: 'sources/orders.csv' } }],
  parts: [
    { id: 'cats', kind: 'bar', title: 'Customers', dataset: 'orders', x: { column: 'c' }, y: [{ measure: { formula: 'r' } }] },
    { id: 'top', kind: 'table', title: 'Top', dataset: 'orders', columns: [{ column: 'name' }] },
  ],
  layout: { rows: [{ parts: [{ part: 'cats', span: 2 }] }, { parts: [{ part: 'top', span: 2 }] }] },
};

const result = (part: string, data: PartResult['data']): PartResult => ({ part, state: 'ok', message: null, asOf: null, stale: false, data });

/** The surfaces: the page at 1400 (four columns, the card spans two), the rail at 320 and 480, the phone at 390. */
const WIDTHS: readonly [string, number][] = [
  ['page 1400', 1400],
  ['rail 320', 320],
  ['rail 480', 480],
  ['phone 390', 390],
];

const plannedBar = (width: number, data: ChartInput | null): PlannedPart => {
  const plan = planDataView({ slug: 'cats', title: 'Cats', definition: DEFINITION, results: data === null ? null : [result('cats', data)], width, ...LOCALE });
  const part = plan.parts.find((p) => p.id === 'cats');
  assert.ok(part !== undefined);
  return part;
};

const sceneOf = (part: PlannedPart, data: ChartInput): Scene => layoutPart(data, { width: part.scene.width, height: part.scene.height, ...LOCALE });

const groups = (scene: Scene, k: string): SceneText[] =>
  scene.items.flatMap((p) => (p.t === 'group' && p.k === k ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));
const axisTexts = (scene: Scene): SceneText[] => [...groups(scene, 'axis-x'), ...groups(scene, 'axis-y')];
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

describe('bar charts keep every category name', () => {
  for (const [surface, width] of WIDTHS) {
    for (const n of [7, 12, 25, 40, 41, 60]) {
      test(`${n} categories at ${surface}`, () => {
        const data = barData(n);
        const part = plannedBar(width, data);
        const scene = sceneOf(part, data);
        assert.deepEqual(geometryProblems(scene), []);
        const shape = chartShape(data, part.scene.width, LOCALE);

        // The plan's box is the height the scene needs (never less), and a grown card is exactly that.
        const { card, chart } = DATA_VIEW_METRICS;
        const base = width >= 700 ? chart.wide : chart.narrow;
        assert.ok(part.scene.height >= shape.minHeight, `scene ${part.scene.height} under the ${shape.minHeight} it needs`);
        assert.equal(part.box.height, Math.max(base, card.padding * 2 + card.title + shape.minHeight));

        const names_ = names(n);
        const labels = axisTexts(scene).filter((t) => names_.includes(t.full) && t.text !== '');
        const note = axisTexts(scene).find((t) => NOTE.test(t.text));
        const rects = bars(scene);
        assert.equal(rects.length, n);
        if (shape.horizontal) {
          for (const r of rects) assert.ok(r.w >= r.h || r.w === 0, 'a horizontal bar is taller than wide');
          const step = (rects[rects.length - 1]?.y ?? 0) - (rects[0]?.y ?? 0);
          const row = step / Math.max(1, n - 1);
          if (n <= BAR_ROWS_MAX) assert.ok(row >= BAR_ROW_MIN - 1e-6, `rows ${row.toFixed(2)} px high`);
        }

        if (n <= BAR_ROWS_MAX) {
          assert.equal(note, undefined, 'no sentence when every label is shown');
          for (const name of names_) assert.ok(labels.some((t) => t.full === name), `"${name}" has no label`);
        } else {
          assert.ok(shape.horizontal);
          assert.ok(note !== undefined, 'past 40 categories the chart says which labels it shows');
          const every = Number(NOTE.exec(note.text)?.[1]);
          assert.ok(every >= 2);
          for (let i = 0; i < n; i += 1) assert.equal(labels.some((t) => t.full === names_[i]), i % every === 0, `label ${i + 1}`);
        }

        // Each kept label sits in its own bar's slot (along the category axis).
        for (const t of labels) {
          const i = names_.indexOf(t.full);
          const bar = rects[i];
          assert.ok(bar !== undefined);
          const b = boxOf(t);
          if (shape.horizontal) {
            const step = rects.length > 1 ? Math.abs((rects[1]?.y ?? 0) - (rects[0]?.y ?? 0)) : bar.h;
            const mid = bar.y + bar.h / 2;
            // Its middle (a capital's middle) on its own row; on rows of BAR_ROW_MIN or more, all of it.
            const centre = t.y - t.size * 0.35;
            assert.ok(Math.abs(centre - mid) <= step / 2, `"${t.text}" centred at ${centre}, its row ${mid - step / 2}..${mid + step / 2}`);
            if (step >= BAR_ROW_MIN) assert.ok(b.top >= mid - step / 2 - 0.01 && b.bottom <= mid + step / 2 + 0.01, `"${t.text}" ${b.top}..${b.bottom} outside its row ${mid - step / 2}..${mid + step / 2}`);
            assert.ok(b.r <= bar.x + 0.01, `"${t.text}" runs into the bars`);
          } else {
            // Upright bars only when every name keeps CATEGORY_MIN_CHARS in its slot (or is whole).
            assert.ok(!t.cut || keptChars(t) >= CATEGORY_MIN_CHARS, `"${t.full}" cut to "${t.text}" on upright bars`);
            const step = rects.length > 1 ? (rects[1]?.x ?? 0) - (rects[0]?.x ?? 0) : bar.w;
            const mid = bar.x + bar.w / 2;
            assert.ok(b.l >= mid - step / 2 - 0.01 && b.r <= mid + step / 2 + 0.01, `"${t.text}" ${b.l}..${b.r} outside its slot ${mid - step / 2}..${mid + step / 2}`);
          }
        }
        assert.deepEqual(overlapping(axisTexts(scene)), []);
        // The full name is the mark's label (tooltip, focus text, screen reader).
        for (const name of names_) assert.ok(scene.marks.some((m) => m.label === name), `no mark names "${name}"`);
      });
    }

    test(`the card stops growing at ${BAR_ROWS_MAX} rows at ${surface}`, () => {
      const at40 = plannedBar(width, barData(40)).box.height;
      assert.equal(plannedBar(width, barData(41)).box.height, at40);
      assert.equal(plannedBar(width, barData(200)).box.height, at40);
      assert.ok(plannedBar(width, barData(25)).box.height <= at40);
    });
  }

  test('the direction depends on the width alone: at any height the drawing turns as chartShape says, upright names keeping 6 characters', () => {
    for (let width = 160; width <= 900; width += 7) {
      for (const n of [5, 7, 9]) {
        const data = barData(n, { series: [{ name: 'Amount', values: names(n).map((_, i) => 123456 + i * 98765) }] });
        const shape = chartShape(data, width, LOCALE);
        for (const height of [180, 260, 520]) {
          const scene = layoutPart(data, { width, height, ...LOCALE });
          const rects = bars(scene);
          if (rects.length === 0) continue;
          const turned = groups(scene, 'axis-y').some((t) => names(n).includes(t.full));
          assert.equal(turned, shape.horizontal, `${n} at ${width}x${height}`);
          if (!turned) {
            for (const t of groups(scene, 'axis-x').filter((q) => names(n).includes(q.full))) {
              assert.ok(!t.cut || keptChars(t) >= CATEGORY_MIN_CHARS, `${n} at ${width}x${height}: "${t.full}" cut to "${t.text}"`);
            }
          }
        }
      }
    }
  });

  test('a horizontal chart asked for follows the same row rule', () => {
    const data = barData(30, { horizontal: true });
    const part = plannedBar(320, data);
    const scene = sceneOf(part, data);
    const rects = bars(scene);
    assert.ok(((rects[29]?.y ?? 0) - (rects[0]?.y ?? 0)) / 29 >= BAR_ROW_MIN - 1e-6);
    for (const name of names(30)) assert.ok(axisTexts(scene).some((t) => t.full === name && t.text !== ''));
  });

  test('loading keeps the default card; the plan grows only once the result is known', () => {
    const { card, chart } = DATA_VIEW_METRICS;
    assert.equal(plannedBar(320, null).box.height, chart.narrow);
    assert.ok(plannedBar(320, barData(30)).box.height > card.padding * 2 + card.title + 30 * BAR_ROW_MIN);
  });

  test('a picture at a fixed size too short for the rows keeps every Nth label and says so', () => {
    const scene = layoutPart(barData(30), { width: 300, height: 260, ...LOCALE });
    assert.deepEqual(geometryProblems(scene), []);
    const note = axisTexts(scene).find((t) => NOTE.test(t.text));
    assert.ok(note !== undefined);
    assert.deepEqual(overlapping(axisTexts(scene)), []);
  });

  test('a bar and line chart keeps its band axis; labels that do not fit are thinned and the chart says so', () => {
    const data = barData(25, {
      chart: 'combo',
      series: [
        { name: 'Amount', values: names(25).map((_, i) => 100 + i), as: 'bar' },
        { name: 'Share', values: names(25).map((_, i) => i / 25), as: 'line', axis: 'right' },
      ],
      y2: { label: 'Share', format: { type: 'percent' } },
    });
    const part = plannedBar(320, data);
    const scene = sceneOf(part, data);
    assert.deepEqual(geometryProblems(scene), []);
    for (const r of bars(scene)) assert.ok(r.h >= r.w || r.h < 1, 'a combo bar turned horizontal');
    assert.ok(axisTexts(scene).some((t) => NOTE.test(t.text)));
    assert.ok(part.scene.height >= chartShape(data, part.scene.width, LOCALE).minHeight);
    assert.deepEqual(overlapping(axisTexts(scene)), []);
  });
});

describe('axis corners', () => {
  for (const width of [280, 340, 480, 640]) {
    test(`line, area and scatter at ${width}: no two axis labels overlap`, () => {
      const months = Array.from({ length: 6 }, (_, i) => 20635 + i * 31);
      for (const input of [
        lineInput({ y: { label: 'Revenue', format: { type: 'money', currency: 'EUR' } }, series: [{ name: 'EU', values: Array.from({ length: 60 }, (_, i) => 60000 + i * 200) }] }),
        lineInput({ chart: 'area' }),
        lineInput({ chart: 'scatter', x: { format: { type: 'date', bucket: 'month' }, values: months }, series: [{ name: 'S', values: months.map((_, i) => 10000 + i * 500) }], y: { format: { type: 'money', currency: 'EUR' } } }),
      ]) {
        const scene = layoutPart(input, { width, height: 220, ...LOCALE });
        assert.deepEqual(geometryProblems(scene), []);
        assert.deepEqual(overlapping(axisTexts(scene)), [], `${input.chart}`);
      }
    });
  }

  test('the first x label starts right of the y labels', () => {
    const scene = layoutPart(lineInput(), { width: 320, height: 220, ...LOCALE });
    const ys = groups(scene, 'axis-y');
    const right = Math.max(...ys.map((t) => boxOf(t).r));
    const xs = groups(scene, 'axis-x');
    assert.ok(xs.length > 1);
    for (const t of xs) assert.ok(boxOf(t).l >= right, `"${t.text}" starts at ${boxOf(t).l}, the y labels end at ${right}`);
  });

  test('labels with a power of ten stand further from the grid than plain ones', () => {
    const plain = layoutPart(barData(4, { series: [{ name: 'A', values: [100, 120, 110, 130] }], y: { format: { type: 'number' } } }), { width: 640, height: 280, ...LOCALE });
    const huge = layoutPart(barData(4, { series: [{ name: 'A', values: [1.1e20, 1.2e20, 1.15e20, 1.3e20] }], y: { format: { type: 'number' } } }), { width: 640, height: 280, ...LOCALE });
    const gap = (scene: Scene): number => {
      const grid = scene.items.flatMap((p) => (p.t === 'group' && p.k === 'tick' ? p.children : [])).find((p) => p.t === 'line');
      const tick = groups(scene, 'axis-y').find((t) => t.anchor === 'end');
      assert.ok(grid !== undefined && grid.t === 'line' && tick !== undefined);
      return Math.min(grid.x1, grid.x2) - tick.x;
    };
    assert.ok(groups(huge, 'axis-y').some((t) => /[⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(t.text)));
    assert.ok(gap(huge) >= gap(plain) + 3, `exponent gap ${gap(huge)}, plain gap ${gap(plain)}`);
  });
});

describe('legends name every series up to four lines', () => {
  const series7 = ['An extremely long region name that goes on', 'Asia Pacific', 'Europe', 'Latin America', 'منطقة الشرق الأوسط', 'North America', '日本 (Japan) 東京都港区'];
  for (const [surface, width] of WIDTHS) {
    test(`seven series on a line chart at ${surface}`, () => {
      const data = lineInput({ series: series7.map((name, k) => ({ name, values: Array.from({ length: 60 }, (_, i) => 100 + k * 10 + i) })) });
      const part = plannedBar(width, data);
      const scene = sceneOf(part, data);
      assert.deepEqual(geometryProblems(scene), []);
      const legend = groups(scene, 'legend');
      assert.ok(!legend.some((t) => /more$/.test(t.text)), `"+N more" at ${surface}`);
      for (const name of series7) assert.ok(legend.some((t) => t.full === name && t.text !== ''), `${name} has no legend entry`);
      assert.ok(part.scene.height >= chartShape(data, part.scene.width, LOCALE).minHeight);
    });
  }

  test('past four lines the legend ends with "+N more"', () => {
    const series = Array.from({ length: 12 }, (_, i) => ({ name: `Region number ${i}`, values: [1, 2] }));
    const scene = layoutPart(lineInput({ x: { format: { type: 'text' }, values: ['a', 'b'] }, series }), { width: 200, height: 400, ...LOCALE });
    assert.ok(groups(scene, 'legend').some((t) => /^\+\d+ more$/.test(t.text)));
    assert.ok(scene.measures.legendLines > 4);
  });
});

describe('areas', () => {
  const fills = (scene: Scene): number[] => flat(scene.items).flatMap((p) => (p.t === 'path' && p.fill !== undefined ? [p.fill.opacity ?? 1] : []));
  test('overlapping areas are light, each with its top edge drawn over every fill', () => {
    const scene = layoutPart(lineInput({ chart: 'area' }), { width: 480, height: 240, ...LOCALE });
    const all = fills(scene);
    assert.ok(all.length >= 2);
    for (const a of all) assert.ok(a <= 0.12, `fill opacity ${a}`);
    const plot = scene.items.find((p) => p.t === 'group' && p.k === 'plot');
    assert.ok(plot !== undefined && plot.t === 'group');
    const lastFill = plot.children.reduce((last, p, i) => (p.t === 'path' && p.fill !== undefined ? i : last), -1);
    const edges = plot.children.map((p, i) => ({ p, i })).filter(({ p }) => p.t === 'path' && p.stroke !== undefined && p.fill === undefined);
    assert.equal(new Set(edges.map(({ p }) => (p.t === 'path' ? p.stroke?.slot : ''))).size, 2, 'an edge per series');
    for (const { i } of edges) assert.ok(i > lastFill, 'an edge is drawn under another fill');
  });
  test('stacked areas, which never overlap, stay readable', () => {
    const all = fills(layoutPart(lineInput({ chart: 'area', stacked: true }), { width: 480, height: 240, ...LOCALE }));
    for (const a of all) assert.ok(a >= 0.25 && a <= 0.5, `stacked fill opacity ${a}`);
  });
});

describe('table cards fit their rows', () => {
  const tableData = (count: number): PartResult['data'] => ({
    kind: 'table',
    part: 'top',
    title: 'Top',
    dataset: 'orders',
    editable: false,
    columns: [{ name: 'x', format: { type: 'text' } }],
    rows: Array.from({ length: count }, (_, n) => ({ id: `#${n}`, cells: ['x'] })),
  });
  const tableAt = (width: number, data: PartResult['data'] | null): PlannedPart => {
    const plan = planDataView({ slug: 'cats', title: 'Cats', definition: DEFINITION, results: data === null ? null : [result('top', data)], width, ...LOCALE });
    const part = plan.parts.find((p) => p.id === 'top');
    assert.ok(part !== undefined);
    return part;
  };
  const { card, table } = DATA_VIEW_METRICS;
  for (const [surface, width] of WIDTHS) {
    test(`head plus its rows up to ${table.rows}, never under ${table.minRows}, at ${surface}`, () => {
      const height = (rows: number): number => card.padding * 2 + card.title + TABLE.headerH + rows * TABLE.rowH;
      assert.equal(tableAt(width, tableData(4)).box.height, height(4));
      assert.equal(tableAt(width, tableData(1)).box.height, height(table.minRows));
      assert.equal(tableAt(width, tableData(0)).box.height, height(table.minRows));
      assert.equal(tableAt(width, tableData(40)).box.height, height(table.rows));
      assert.equal(tableAt(width, tableData(12)).box.height, height(12));
      // The scene drawn in that box needs no more height than it has.
      const four = tableAt(width, tableData(4));
      const data = tableData(4);
      assert.ok(data !== null && data.kind === 'table');
      const scene = layoutPart(data, { width: four.scene.width, height: four.scene.height, ...LOCALE });
      assert.equal(scene.height, four.scene.height);
    });
  }
});

describe('weekly bars keep whole date labels', () => {
  // Mondays from 2026-09-28 (day 20724).
  const weeks = (n: number, from = 20724): ChartInput => ({
    kind: 'chart',
    part: 'by-week',
    title: 'Revenue by week',
    chart: 'bar',
    x: { format: { type: 'date', bucket: 'week' }, values: Array.from({ length: n }, (_, i) => from + 7 * i) },
    series: [{ name: 'Revenue', values: Array.from({ length: n }, (_, i) => 1000 + i * 37) }],
    y: { label: 'Revenue', format: { type: 'money', currency: 'USD' } },
  });
  const drawn = (data: ChartInput, width: number): string[] => {
    const shape = chartShape(data, width, LOCALE);
    const scene = layoutPart(data, { width, height: Math.max(260, shape.minHeight), ...LOCALE });
    // The category axis is the y axis of horizontal bars and the x axis of upright ones.
    return groups(scene, shape.horizontal ? 'axis-y' : 'axis-x').map((t) => t.text).filter((t) => /^[A-Z][a-z]{2} \d/.test(t));
  };

  for (const width of [240, 330, 360, 456, 700, 1330]) {
    test(`at ${width} px no date is cut, for 12 weeks and for two years of them`, () => {
      for (const data of [weeks(12), weeks(30), weeks(104)]) {
        const labels = drawn(data, width);
        assert.ok(labels.length > 0, `labels at ${width}`);
        for (const label of labels) assert.ok(!label.includes('…'), `"${label}" at ${width}`);
      }
    });
  }

  test('dates of one year are written without it only where the full ones do not fit under the bars', () => {
    assert.deepEqual(drawn(weeks(12), 1330).slice(0, 2), ['Sep 28, 2026', 'Oct 5, 2026']);
    assert.deepEqual(drawn(weeks(12), 360).slice(0, 2), ['Sep 28', 'Oct 5']);
    // Weeks of two years keep the year, so no two read the same.
    assert.match(drawn(weeks(30), 360).at(-1) ?? '', /, 2027$/);
  });
});
