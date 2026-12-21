// The data scene (documentation/specs/phase-4-data-technical.md AD-D2, AD-D14, §17 scene row): every chart kind lays
// out finite coordinates inside its box; long labels are cut with an ellipsis and keep their full text; every drawn
// number has a trace ref and a mark; the caps (12 series, 5,000 points, 12 slices) cut before drawing and say so;
// nice ticks; tick thinning; number, money, percent and date formatting; empty, one row, negative, huge and missing
// values; the same input always gives the same scene.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DATA_CHART_POINTS_MAX, DATA_SERIES_MAX } from '../../../../src/shared/limits.ts';
import { formatChange, formatValue, writeDay } from '../../../../src/shared/data/scene/format.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { calendarTicks, niceNumber, niceTicks } from '../../../../src/shared/data/scene/ticks.ts';
import type { ChartInput, Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { barInput, donutInput, lineInput, LONG, numberInput, tableInput } from './fixtures.ts';
import { flat, geometryProblems, texts } from './geometry.ts';

const EN = { locale: 'en-US' };
const at = (width: number, height: number) => ({ width, height, ...EN });

const refsOn = (scene: Scene) => flat(scene.items).filter((p) => 'ref' in p && p.ref !== undefined);
const axisTexts = (scene: Scene, k: string): SceneText[] =>
  scene.items.flatMap((p) => (p.t === 'group' && p.k === k ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));

describe('every kind lays out inside its box', () => {
  const kinds: [string, () => Scene][] = [
    ['bar', () => layoutPart(barInput(), at(480, 260))],
    ['bar stacked', () => layoutPart(barInput({ stacked: true, series: [{ name: 'A', values: [1, 2, -3, 4, 5, 6] }, { name: 'B', values: [3, -2, 1, null, 2, 1] }] }), at(480, 260))],
    ['bar grouped', () => layoutPart(barInput({ series: [{ name: 'A', values: [1, 2, 3, 4, 5, 6] }, { name: 'B', values: [3, 2, 1, 0, 2, 1] }] }), at(480, 260))],
    ['bar horizontal', () => layoutPart(barInput({ horizontal: true }), at(400, 300))],
    ['line on dates', () => layoutPart(lineInput(), at(640, 280))],
    ['area stacked', () => layoutPart(lineInput({ chart: 'area', stacked: true }), at(640, 280))],
    ['scatter', () => layoutPart(lineInput({ chart: 'scatter', x: { format: { type: 'number' }, values: [1, 5, 2, 8, 3] }, series: [{ name: 'S', values: [3, 1, 4, 1, 5] }] }), at(320, 240))],
    ['combo with a right axis', () => layoutPart(barInput({ chart: 'combo', series: [{ name: 'Revenue', values: [1, 2, 3, 4, 5, 6], as: 'bar' }, { name: 'Margin', values: [0.1, 0.2, 0.15, 0.3, 0.25, 0.2], as: 'line', axis: 'right' }], y2: { label: 'Margin', format: { type: 'percent' } } }), at(560, 280))],
    ['sparkline', () => layoutPart(lineInput({ chart: 'sparkline' }), at(200, 48))],
    ['number', () => layoutPart(numberInput(), at(300, 180))],
    ['donut', () => layoutPart(donutInput(), at(480, 240))],
    ['table', () => layoutPart(tableInput(), at(400, 200))],
  ];
  for (const [name, make] of kinds) {
    test(name, () => {
      const scene = make();
      assert.deepEqual(geometryProblems(scene), []);
      assert.equal(scene.state, 'ok');
      assert.ok(scene.items.length > 0);
      assert.ok(scene.a11y.description.length > 0);
    });
  }
});

describe('trace refs (AD-D14)', () => {
  test('every bar has a ref and a mark, one per value that is not missing', () => {
    const scene = layoutPart(barInput(), at(480, 260));
    const bars = flat(scene.items).filter((p) => p.t === 'rect' && p.ref !== undefined);
    assert.equal(bars.length, 5);
    assert.equal(scene.marks.length, 5);
    for (const m of scene.marks) assert.equal(m.ref.part, 'revenue');
    assert.deepEqual(scene.marks[0]?.ref, { part: 'revenue', slot: 'point', key: { x: 'Jan' } });
    assert.match(scene.marks[0]?.value ?? '', /€120/);
  });

  test('a chart with several series names the series in each ref', () => {
    const scene = layoutPart(lineInput(), at(640, 280));
    assert.equal(scene.marks.length, 119);
    assert.ok(scene.marks.every((m) => m.ref.key.series === 'EU' || m.ref.key.series === 'US'));
  });

  test('every table cell carries a cell ref with its row and column', () => {
    const scene = layoutPart(tableInput(), at(400, 200));
    const cells = scene.items.flatMap((p) => (p.t === 'group' && p.k === 'cell' ? p.children : [])).filter((p) => p.t === 'text');
    assert.ok(cells.length >= 9);
    for (const c of cells) {
      assert.ok(c.t === 'text' && c.ref !== undefined, 'a drawn cell without a ref');
      assert.equal(c.ref?.slot, 'cell');
    }
    assert.equal(scene.marks.length, 12);
    assert.deepEqual(scene.marks[1]?.ref, { part: 'customers', slot: 'cell', key: { row: 'r1', column: 'revenue' } });
  });

  test('the headline number has value, compare and target refs', () => {
    const scene = layoutPart(numberInput(), at(300, 180));
    const drawn = new Set(refsOn(scene).map((p) => ('ref' in p ? p.ref?.slot : undefined)));
    assert.ok(drawn.has('value') && drawn.has('compare') && drawn.has('target'));
    // Sparkline points are marks (focus, tooltip, pin), one per value that is not missing.
    assert.equal(scene.marks.filter((m) => m.ref.slot === 'point').length, 6);
  });

  test('donut slices are traced by their label, and the total by value', () => {
    const scene = layoutPart(donutInput(), at(480, 240));
    assert.deepEqual(
      scene.marks.map((m) => m.ref.key.x ?? m.ref.slot),
      ['Team', 'Pro', 'Business', 'value'],
    );
  });
});

describe('caps before drawing', () => {
  test(`more than ${DATA_SERIES_MAX} series: the first ${DATA_SERIES_MAX} drawn, said in a sentence`, () => {
    const series = Array.from({ length: 15 }, (_, i) => ({ name: `S${i}`, values: [i, i + 1, i + 2] }));
    const scene = layoutPart(barInput({ x: { format: { type: 'text' }, values: ['a', 'b', 'c'] }, series }), at(800, 300));
    assert.equal(scene.measures.series, DATA_SERIES_MAX);
    assert.ok(scene.notes.includes('Showing 12 of 15 series. Ask the agent to group the rest.'));
    assert.equal(scene.marks.length, DATA_SERIES_MAX * 3);
  });

  test(`more than ${DATA_CHART_POINTS_MAX} points: cut to the cap, said in a sentence`, () => {
    const n = 6_000;
    const scene = layoutPart(lineInput({ x: { format: { type: 'number' }, values: Array.from({ length: n }, (_, i) => i) }, series: [{ name: 'A', values: Array.from({ length: n }, (_, i) => i % 7) }] }), at(800, 300));
    assert.equal(scene.marks.length, DATA_CHART_POINTS_MAX);
    assert.ok(scene.notes.some((s) => s.startsWith('Showing the first 5,000 of 6,000 points.')));
    assert.deepEqual(geometryProblems(scene), []);
  });

  test('donut: missing and negative slices are not drawn and are counted', () => {
    const scene = layoutPart(donutInput(), at(480, 240));
    assert.ok(scene.notes.includes("2 slices have no value above zero and aren't drawn."));
  });

  test('donut: past 8 slices the smallest go to Other, so eight are drawn in all', () => {
    const slices = Array.from({ length: 15 }, (_, i) => ({ label: `P${i}`, value: i + 1 }));
    const scene = layoutPart(donutInput({ slices }), at(600, 300));
    const labels = scene.marks.map((m) => m.label);
    assert.equal(labels.length, 9, 'eight slices and the total');
    assert.match(labels[7] ?? '', /^Other \(8 groups\)/);
    assert.ok(scene.notes.some((s) => s.startsWith('Showing the 7 largest slices')));
  });
});

describe('labels', () => {
  test('a long category label is cut with an ellipsis and keeps its full text', () => {
    const scene = layoutPart(barInput({ x: { format: { type: 'text' }, values: [LONG, 'b', 'c'] }, series: [{ name: 'A', values: [1, 2, 3] }] }), at(320, 220));
    const first = axisTexts(scene, 'axis-x').find((t) => t.full === LONG);
    assert.ok(first !== undefined);
    assert.ok(first.cut);
    assert.ok(first.text.endsWith('…'));
    assert.ok(first.text.length < LONG.length);
  });

  test('80 bars in a box too short for their rows: horizontal, every Nth label kept and said, none overlapping', () => {
    const scene = layoutPart(barInput({ x: { format: { type: 'text' }, values: Array.from({ length: 80 }, (_, i) => `Category ${i}`) }, series: [{ name: 'A', values: Array.from({ length: 80 }, (_, i) => i) }] }), at(400, 260));
    const rows = axisTexts(scene, 'axis-y').filter((t) => t.full.startsWith('Category '));
    assert.ok(rows.length > 1 && rows.length < 80);
    const sorted = rows.map((t) => ({ top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 })).sort((a, b) => a.top - b.top);
    for (let i = 1; i < sorted.length; i += 1) assert.ok((sorted[i]?.top ?? 0) >= (sorted[i - 1]?.bottom ?? 0), 'two category labels overlap');
    assert.ok(axisTexts(scene, 'axis-y').some((t) => /^Every \d+(st|nd|rd|th) label shown$/.test(t.text)));
  });

  test('labels cut under 4 characters mark the axis unreadable', () => {
    // At 80 px the y labels (€0.5) are cut to one character.
    const scene = layoutPart(barInput({ x: { format: { type: 'text' }, values: ['Abcdefghijkl', 'Mnopqrstuvwx'] }, series: [{ name: 'A', values: [1, 2] }] }), at(80, 200));
    assert.equal(scene.measures.axisUnreadable, true);
    assert.ok(axisTexts(scene, 'axis-y').some((t) => t.cut));
    const roomy = layoutPart(barInput(), at(640, 260));
    assert.equal(roomy.measures.axisUnreadable, false);
  });

  test('a title too long for the width is reported cut, and drawn cut with its full text', () => {
    const scene = layoutPart(barInput({ title: LONG }), { ...at(240, 200), withTitle: true });
    assert.equal(scene.measures.titleCut, true);
    const title = axisTexts(scene, 'title')[0];
    assert.equal(title?.full, LONG);
    assert.ok(title?.text.endsWith('…'));
  });

  test('the legend says how many lines it wanted, drawing at most four', () => {
    const series = Array.from({ length: 12 }, (_, i) => ({ name: `Region number ${i}`, values: [1, 2] }));
    const scene = layoutPart(barInput({ x: { format: { type: 'text' }, values: ['a', 'b'] }, series }), at(320, 400));
    assert.ok(scene.measures.legendLines > 4);
    assert.ok(axisTexts(scene, 'legend').some((t) => /^\+\d+ more$/.test(t.text)));
  });
});

describe('values', () => {
  test('empty: no series, no points or every value missing draws one message', () => {
    for (const input of [barInput({ series: [] }), barInput({ x: { format: { type: 'text' }, values: [] }, series: [{ name: 'A', values: [] }] }), barInput({ series: [{ name: 'A', values: [null, null, NaN as unknown as null] }] })]) {
      const scene = layoutPart(input, at(320, 200));
      assert.equal(scene.state, 'empty');
      assert.deepEqual(texts(scene).map((t) => t.text), ['No values to draw.']);
      assert.deepEqual(geometryProblems(scene), []);
    }
  });

  test('one row draws one bar, one dot on a line', () => {
    const bar = layoutPart(barInput({ x: { format: { type: 'text' }, values: ['Only'] }, series: [{ name: 'A', values: [5] }] }), at(320, 200));
    assert.equal(bar.marks.length, 1);
    const line = layoutPart(lineInput({ x: { format: { type: 'date' }, values: [20454] }, series: [{ name: 'A', values: [5] }] }), at(320, 200));
    assert.equal(flat(line.items).filter((p) => p.t === 'circle').length, 1);
    assert.deepEqual(geometryProblems(line), []);
  });

  test('negative values: the axis covers them and bars grow down from zero', () => {
    const scene = layoutPart(barInput({ series: [{ name: 'A', values: [-10, -20, 5, -1, 0, -3] }] }), at(400, 240));
    const zero = flat(scene.items).find((p) => p.t === 'line' && p.stroke.slot === 'axis');
    const bar = flat(scene.items).find((p) => p.t === 'rect' && p.ref?.key.x === 'Feb');
    assert.ok(zero?.t === 'line' && bar?.t === 'rect');
    assert.ok(Math.abs(bar.y - zero.y1) < 0.01, 'a negative bar starts at zero');
  });

  test('huge, tiny and missing values never throw and stay finite', () => {
    const scene = layoutPart(barInput({ series: [{ name: 'A', values: [1e308, -1e308, 5e-324, Infinity as unknown as number, NaN as unknown as number, 0] }] }), at(400, 240));
    assert.deepEqual(geometryProblems(scene), []);
    assert.equal(scene.marks.length, 4);
  });

  test('the y axis has nice ticks starting at zero for bars', () => {
    const scene = layoutPart(barInput({ series: [{ name: 'A', values: [3, 47, 12, 33, 21, 9] }] }), at(400, 300));
    const ticks = axisTexts(scene, 'axis-y').filter((t) => t.anchor === 'end').map((t) => t.text);
    assert.equal(ticks[0], '€0');
    assert.ok(ticks.includes('€50'));
  });

  test('headline number: up is good shows the good colour, a rise that is bad shows the bad colour', () => {
    const compareSlot = (goodWhen: 'up' | 'down') =>
      texts(layoutPart(numberInput({ compare: { value: 100, label: 'last week', goodWhen } , value: 112 }), at(300, 180))).find((t) => t.ref?.slot === 'compare');
    assert.equal(compareSlot('up')?.fill.slot, 'up');
    assert.equal(compareSlot('up')?.text, '▲ +12% vs last week');
    assert.equal(compareSlot('down')?.fill.slot, 'down');
  });

  test('headline number: a missing value writes n/a, never 0', () => {
    const scene = layoutPart(numberInput({ value: null, compare: null, target: null, sparkline: null }), at(300, 120));
    assert.equal(texts(scene)[0]?.text, 'n/a');
  });

  test('headline number: a value wider than its card is written compact, and only one that fits at no size is cut and reported', () => {
    const wide = layoutPart(numberInput({ value: 123456789012345, format: { type: 'number' }, compare: null, target: null, sparkline: null }), at(120, 80));
    assert.equal(wide.measures.valueClipped, false);
    assert.equal(texts(wide)[0]?.text, '123.5T');
    const never = layoutPart(numberInput({ value: 123456789012345, format: { type: 'number', unit: 'kilowatt hours' }, compare: null, target: null, sparkline: null }), at(60, 80));
    assert.equal(never.measures.valueClipped, true);
    const fits = layoutPart(numberInput(), at(400, 180));
    assert.equal(fits.measures.valueClipped, false);
  });

  test('table: columns that fit the asked width are counted, and the table keeps its own width', () => {
    const scene = layoutPart(tableInput(), at(200, 160));
    assert.equal(scene.measures.columns?.total, 4);
    assert.ok((scene.measures.columns?.shown ?? 9) < 4);
    assert.ok(scene.width > 200);
    assert.ok(texts(scene).some((t) => t.text === '3 of 1,204 rows'));
  });
});

describe('formatting', () => {
  const o = { locale: 'en-US' };
  test('numbers, money, percent, compact, units and missing', () => {
    assert.equal(formatValue(1234.567, { type: 'number' }, o), '1,234.57');
    assert.equal(formatValue(1234.5, { type: 'money', currency: 'EUR' }, o), '€1,234.50');
    assert.equal(formatValue(1234.5, { type: 'money', currency: 'not' }, o), '1,234.5');
    assert.equal(formatValue(0.125, { type: 'percent' }, o), '12.5%');
    assert.equal(formatValue(1_250_000, { type: 'number', as: 'compact' }, o), '1.3M');
    assert.equal(formatValue(12, { type: 'number', unit: 'kg' }, o), '12 kg');
    assert.equal(formatValue(null, { type: 'number' }, o), 'n/a');
    assert.equal(formatValue(NaN, { type: 'money', currency: 'EUR' }, o), 'n/a');
    assert.equal(formatValue(1e300, { type: 'number' }, o), '1×10³⁰⁰');
    assert.equal(formatValue(1234.5, { type: 'money', currency: 'EUR' }, { locale: 'de-DE' }), `1.234,50${String.fromCharCode(0xa0)}€`);
  });

  test('a locale Intl refuses writes as en-US', () => {
    assert.equal(formatValue(1234.5, { type: 'number' }, { locale: '<script>' }), '1,234.5');
    const scene = layoutPart(barInput(), { width: 400, height: 240, locale: 'zz-<b>' });
    assert.deepEqual(geometryProblems(scene), []);
  });

  test('dates never shift, whatever the time zone', () => {
    // Day 20454 is 2026-01-01.
    assert.equal(writeDay(20454, { locale: 'en-US', timeZone: 'Pacific/Kiritimati' }), 'Jan 1, 2026');
    assert.equal(writeDay(20454, { locale: 'en-US', timeZone: 'Pacific/Pago_Pago' }), 'Jan 1, 2026');
    assert.equal(writeDay(20454, o, 'quarter'), 'Q1 2026');
    assert.equal(writeDay(20454, o, 'month'), 'Jan 2026');
    assert.equal(writeDay(20454, o, 'year'), '2026');
    assert.equal(writeDay(1e12, o), 'n/a');
  });

  test('yes/no and text', () => {
    assert.equal(formatValue(true, { type: 'yesno' }, o), 'Yes');
    assert.equal(formatValue(0, { type: 'yesno' }, o), 'No');
    assert.equal(formatValue('a\u0000b', { type: 'text' }, o), 'ab');
  });

  test('change as a signed percent', () => {
    assert.deepEqual(formatChange(112, 100, 'en-US'), { text: '+12%', sign: 1 });
    assert.deepEqual(formatChange(90, 100, 'en-US'), { text: '-10%', sign: -1 });
    assert.equal(formatChange(5, 0, 'en-US'), null);
    assert.equal(formatChange(null, 3, 'en-US'), null);
  });
});

describe('ticks', () => {
  test('nice numbers', () => {
    assert.equal(niceNumber(0.8, true), 1);
    assert.equal(niceNumber(23, true), 20);
    assert.equal(niceNumber(23, false), 50);
    assert.equal(niceNumber(NaN, true), 1);
  });

  test('nice ticks cover the range with round steps and no float dust', () => {
    assert.deepEqual(niceTicks(0, 47, 5).ticks, [0, 10, 20, 30, 40, 50]);
    assert.deepEqual(niceTicks(0.1, 0.3, 3).ticks, [0.1, 0.2, 0.3]);
    assert.deepEqual(niceTicks(5, 5, 5).ticks.length > 1, true);
    for (const [a, b] of [[NaN, 1], [-1e308, 1e308], [1e300, -1e300], [0, 0], [Infinity, -Infinity]] as const) {
      const t = niceTicks(a, b, 6);
      assert.ok(t.ticks.length >= 2 && t.ticks.length <= 12);
      assert.ok(t.ticks.every(Number.isFinite));
    }
  });

  test('calendar ticks land on Mondays, month starts and new years', () => {
    const weeks = calendarTicks(20454, 20454 + 60, 6);
    assert.equal(weeks.unit, 'week');
    for (const t of weeks.ticks) assert.equal(new Date(t * 86_400_000).getUTCDay(), 1);
    const months = calendarTicks(20454, 20454 + 365, 6);
    for (const t of months.ticks) assert.equal(new Date(t * 86_400_000).getUTCDate(), 1);
    const years = calendarTicks(0, 20454, 6);
    assert.equal(years.unit, 'year');
    for (const t of years.ticks) assert.equal(new Date(t * 86_400_000).getUTCMonth(), 0);
  });
});

describe('determinism', () => {
  test('the same input gives the same scene, twice', () => {
    const inputs: ChartInput[] = [barInput(), lineInput(), lineInput({ chart: 'area', stacked: true })];
    for (const input of inputs) assert.deepEqual(layoutPart(input, at(500, 260)), layoutPart(structuredClone(input), at(500, 260)));
    assert.deepEqual(layoutPart(tableInput(), at(400, 200)), layoutPart(tableInput(), at(400, 200)));
    assert.deepEqual(layoutPart(donutInput(), at(400, 200)), layoutPart(donutInput(), at(400, 200)));
  });

  test('the scene holds slot names, never a colour', () => {
    const json = JSON.stringify([layoutPart(barInput(), at(400, 240)), layoutPart(tableInput(), at(400, 240)), layoutPart(numberInput(), at(300, 180))]);
    assert.doesNotMatch(json, /#[0-9a-f]{3,8}\b|rgb\(|var\(/i);
  });
});

describe('purity', () => {
  test('the scene modules import no Node module, touch no DOM and run no code from strings', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = new URL('../../../../src/shared/data/scene/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 10);
    for (const file of files) {
      const code = readFileSync(new URL(file, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(code, /from ['"]node:|require\(/, `${file} imports Node`);
      assert.doesNotMatch(code, /\b(document|window|globalThis|navigator)\b|innerHTML|outerHTML/, `${file} touches the DOM`);
      assert.doesNotMatch(code, /\beval\(|new Function|Math\.random|Date\.now|new Date\(\)/, `${file} is not deterministic or runs code from a string`);
    }
  });
});

describe('small numbers', () => {
  const o = { locale: 'en-US', timeZone: 'UTC' };
  test('a value under 0.01 keeps its digits instead of writing 0', () => {
    assert.equal(formatValue(0.004, { type: 'number' }, o), '0.004');
    assert.equal(formatValue(0.0042, { type: 'money', currency: 'USD' }, o), '$0.0042');
    assert.equal(formatValue(0.000123456, { type: 'number' }, o), '0.00012');
    assert.equal(formatValue(0.00004, { type: 'percent' }, o), '0.004%');
    assert.equal(formatValue(0.004, { type: 'number', unit: 'kg' }, o), '0.004 kg');
    assert.equal(formatValue(1.234e-9, { type: 'number' }, o), '1.23×10⁻⁹');
    assert.equal(formatValue(5e-324, { type: 'money', currency: 'USD' }, o).length < 16, true);
  });
  test('zero never carries a minus sign, and a small negative keeps its sign and digits', () => {
    assert.equal(formatValue(-0, { type: 'number' }, o), '0');
    assert.equal(formatValue(-0.004, { type: 'number' }, o), '-0.004');
    assert.equal(formatValue(-0, { type: 'money', currency: 'USD' }, o), '$0.00');
    assert.equal(formatValue(-0, { type: 'percent' }, o), '0%');
    assert.equal(formatValue(-12.5, { type: 'number' }, o), '-12.5');
  });
  test('values from 0.01 up are written as before', () => {
    assert.equal(formatValue(0.01, { type: 'number' }, o), '0.01');
    assert.equal(formatValue(0.019, { type: 'number' }, o), '0.02');
    assert.equal(formatValue(0.019, { type: 'money', currency: 'USD' }, o), '$0.02');
    assert.equal(formatValue(0.0004, { type: 'percent' }, o), '0%');
  });
});
