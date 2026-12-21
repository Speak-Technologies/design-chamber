// Kept labels can always be told apart (PR 4 browser round 4): seeded random label sets (shared starts, shared ends,
// both, numbers, the same first six characters, accents, CJK, emoji, right-to-left scripts, one-character names, very
// long names, names the data repeats) through the real layouts (a combo's x labels, upright bars, horizontal bar rows,
// a chart's legend, a donut's legend) at widths from 120 to 1400 and on the plan's own cards. For every chart:
// - no two drawn labels read the same unless their full names are the same;
// - each drawn label is its full name or an abbreviation of it: its own characters in order, whole clusters (never half
//   a surrogate pair or an emoji sequence), with "…" where some were left out;
// - no two labels overlap and the scene's geometry is sound;
// - the line under the chart says the true step, and with no line every category is named;
// - a donut legend's share is always whole.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../../src/shared/api.ts';
import { clustersOf } from '../../../../src/shared/board/fonts/layout.ts';
import { BAR_ROW_MIN, chartShape } from '../../../../src/shared/data/scene/charts.ts';
import { donutShape } from '../../../../src/shared/data/scene/donut.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { ELLIPSIS } from '../../../../src/shared/data/scene/text-width.ts';
import type { ChartInput, DonutInput, Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { planDataView } from '../../../../src/shared/data/view-plan.ts';
import { flat, geometryProblems } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };

// ---- seeded label sets ----

/** mulberry32: a small seeded generator, so a failure names the seed that made it. */
const rng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const WORDS = ['North', 'South', 'Store', 'Team', 'Account', 'Region', 'Big', 'Re', 'Alpha', 'Delta', 'Ltd', 'Group', 'Sales', 'West'];
const ACCENTS = ['Café', 'Société', 'Zürich', 'Ærø', 'São Paulo', 'Café Noir', 'Łódź', 'Ñandú'];
const CJK = ['東京支店', '大阪支店', '名古屋営業所', '北京分公司', '上海分公司', '서울 지점', '부산 지점'];
const EMOJI = ['👩‍💻 Devs', '👨‍👩‍👧‍👦 Family', '🇫🇷 France', '🇩🇪 Germany', '👍🏽 Likes', '🏳️‍🌈 Pride', '❤️ Love', '🧑🏾‍🚀 Crew'];
const RTL = ['شركة المبيعات', 'شركة التسويق', 'فرع الرياض', 'חברת המכירות', 'סניף תל אביב', 'סניף חיפה'];

type LabelSet = { kind: string; names: string[] };

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
const word = (r: () => number): string => pick(r, WORDS);

/** One label set of a kind, `n` names. */
const makeSet = (kind: string, n: number, r: () => number): string[] => {
  const nums = Array.from({ length: n }, (_, i) => i + 1);
  switch (kind) {
    case 'prefix':
      return nums.map((i) => `Customer ${i}`);
    case 'suffix':
      return nums.map((i) => `${word(r)}${i} Inc.`);
    case 'both':
      return nums.map((i) => `Customer ${i} with a longer name`);
    case 'numbers':
      return nums.map((i) => String(4_200_000 + i * 7));
    case 'first-six':
      return nums.map((i) => `Northw${String.fromCharCode(97 + (i % 26))}${i}`);
    case 'accents':
      return nums.map((i) => `${pick(r, ACCENTS)} ${i}`);
    case 'cjk':
      return nums.map((i) => `${pick(r, CJK)}${i}`);
    case 'emoji':
      return nums.map((i) => `${pick(r, EMOJI)} ${i}`);
    case 'rtl':
      return nums.map((i) => `${pick(r, RTL)} ${i}`);
    case 'one-char':
      return nums.map((i) => String.fromCharCode(65 + ((i - 1) % 26)));
    case 'long':
      return nums.map((i) => `${'International holdings and subsidiaries of the northern trading company'.slice(0, 40 + Math.floor(r() * 30)).trimEnd()} ${i} ${word(r)}`);
    case 'duplicates':
      return nums.map((i) => `Customer ${Math.ceil(i / 2)}`);
    default: {
      // A mix: random words, a shared start some of the time, now and then one of the hard scripts.
      const lead = r() < 0.5 ? `${word(r)} ` : '';
      return nums.map((i) => {
        const roll = r();
        const body = roll < 0.1 ? pick(r, CJK) : roll < 0.2 ? pick(r, EMOJI) : roll < 0.3 ? pick(r, RTL) : `${word(r)} ${word(r)}`;
        return `${lead}${body} ${i}`;
      });
    }
  }
};
const KINDS = ['prefix', 'suffix', 'both', 'numbers', 'first-six', 'accents', 'cjk', 'emoji', 'rtl', 'one-char', 'long', 'duplicates', 'mix', 'mix', 'mix'];

/** Two seeds of every kind: 30 sets of 4 to 27 names. */
const SETS: readonly LabelSet[] = [0, 1].flatMap((round) =>
  KINDS.map((kind, k) => {
    const r = rng(1000 + round * 100 + k);
    return { kind, names: makeSet(kind, 4 + Math.floor(r() * 24), r) };
  }),
);

// ---- the layouts ----

type Layout = 'combo' | 'bars' | 'rows' | 'legend' | 'donut';
const LAYOUTS: readonly Layout[] = ['combo', 'bars', 'rows', 'legend', 'donut'];

const inputOf = (layout: Layout, names: readonly string[]): ChartInput | DonutInput => {
  const values = (k: number): number[] => names.map((_, i) => 1000 + ((i * 7919 + k * 31) % 5000));
  switch (layout) {
    case 'combo':
      return {
        kind: 'chart',
        part: 'p',
        title: 'Set',
        chart: 'combo',
        x: { format: { type: 'text' }, values: [...names] },
        series: [
          { name: 'Amount', values: values(0), as: 'bar' },
          { name: 'Units', values: values(1), as: 'line', axis: 'right' },
        ],
        y: { label: 'Amount', format: { type: 'money', currency: 'EUR' } },
        y2: { label: 'Units', format: { type: 'number' } },
      };
    case 'bars':
    case 'rows':
      return { kind: 'chart', part: 'p', title: 'Set', chart: 'bar', horizontal: layout === 'rows', x: { format: { type: 'text' }, values: [...names] }, series: [{ name: 'Amount', values: values(0) }], y: { format: { type: 'number' } } };
    case 'legend':
      // One series per name (up to the cap), over a few weeks.
      return {
        kind: 'chart',
        part: 'p',
        title: 'Set',
        chart: 'line',
        x: { format: { type: 'text' }, values: ['W1', 'W2', 'W3', 'W4'] },
        series: names.slice(0, 12).map((name, k) => ({ name, values: [1, 2, 3, 4].map((w) => 100 + ((w * 37 + k * 53) % 90)) })),
        y: { format: { type: 'number' } },
      };
    case 'donut':
      return { kind: 'donut', part: 'p', title: 'Set', slices: names.map((label, i) => ({ label, value: 500 + ((i * 131) % 400) })), format: { type: 'money', currency: 'EUR' } };
  }
};

/** The least height the plan gives this input at `width` (charts and donuts ask the shared shape functions). */
const heightFor = (input: ChartInput | DonutInput, width: number): number =>
  Math.max(200, Math.ceil(input.kind === 'donut' ? donutShape(input, width, LOCALE).minHeight : chartShape(input as ChartInput, width, LOCALE).minHeight));

// ---- the checks ----

/** The line under a thinned chart, in its long or short form (a narrow chart). */
const NOTE = /^Every (\d+)(st|nd|rd|th)( label shown| shown)?$/;
const MORE = /^\+\d+ more$/;

const groupTexts = (scene: Scene, ...kinds: string[]): SceneText[] =>
  scene.items.flatMap((p) => (p.t === 'group' && kinds.includes(p.k) ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));

type Box = { l: number; r: number; top: number; bottom: number };
const boxOf = (t: SceneText): Box => {
  const l = t.anchor === 'middle' ? t.x - t.w / 2 : t.anchor === 'end' ? t.x - t.w : t.x;
  return { l, r: l + t.w, top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 };
};
const overlaps = (list: readonly SceneText[]): string[] => {
  const boxes = list.map(boxOf);
  const out: string[] = [];
  boxes.forEach((a, i) =>
    boxes.forEach((b, j) => {
      if (j > i && a.l < b.r - 0.01 && b.l < a.r - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01) out.push(`"${list[i]?.text}" and "${list[j]?.text}"`);
    }),
  );
  return out;
};

/**
 * Whether `text` is `full` or an abbreviation of it: split at "…", each piece is a run of whole clusters of `full`, in
 * order; a text that doesn't start (end) with "…" starts (ends) where `full` does.
 */
export const abbreviates = (text: string, full: string): boolean => {
  if (text === full) return true;
  const fullC = clustersOf(full);
  const pieces = text.split(ELLIPSIS);
  let at = 0;
  const matches = (pc: readonly string[], s: number): boolean => pc.every((c, j) => fullC[s + j] === c);
  for (const [k, piece] of pieces.entries()) {
    if (piece === '') continue;
    const pc = clustersOf(piece);
    // The last piece of a text that doesn't end with "…" is the end of the name; the others, the first place from here.
    let found = -1;
    if (k === pieces.length - 1 && k > 0) found = fullC.length - pc.length >= at && matches(pc, fullC.length - pc.length) ? fullC.length - pc.length : -1;
    else for (let s = at; s + pc.length <= fullC.length && found < 0; s += 1) if (matches(pc, s)) found = s;
    if (found < 0) return false;
    if (k === 0 && found !== 0) return false;
    at = found + pc.length;
  }
  return pieces.length > 1;
};

/** Every rule on one scene; `what` names it in a failure. */
const checkScene = (layout: Layout, names: readonly string[], scene: Scene, what: string): void => {
  assert.deepEqual(geometryProblems(scene), [], what);
  if (scene.state !== 'ok') return;
  const nameSet = new Set(names);
  const isLegend = layout === 'legend' || layout === 'donut';
  const all = isLegend ? groupTexts(scene, 'legend') : groupTexts(scene, 'axis-x', 'axis-y');
  assert.deepEqual(overlaps(all), [], `${what}: overlapping labels`);
  // The drawn labels and the name part of each (a donut's entry ends with its share, always whole).
  const drawn: { t: SceneText; name: string; full: string }[] = [];
  for (const t of all) {
    if (t.text === '' || NOTE.test(t.text) || MORE.test(t.text)) continue;
    if (layout === 'donut') {
      const share = / (\S+%)$/u.exec(t.full)?.[1];
      assert.ok(share !== undefined, `${what}: "${t.full}" has no share`);
      assert.ok(t.text === share || t.text.endsWith(` ${share}`), `${what}: the share of "${t.full}" is cut in "${t.text}"`);
      const full = t.full.slice(0, -share.length - 1);
      const name = t.text === share ? '' : t.text.slice(0, -share.length - 1);
      if (name !== '') drawn.push({ t, name, full });
      continue;
    }
    if (!nameSet.has(t.full)) continue;
    drawn.push({ t, name: t.text, full: t.full });
  }
  for (const d of drawn) {
    assert.ok(abbreviates(d.name, d.full), `${what}: "${d.name}" is not an abbreviation of "${d.full}"`);
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u.test(d.name), `${what}: "${d.name}" splits a surrogate pair`);
  }
  // Told apart: no two drawn labels of different names read the same.
  const byText = new Map<string, string>();
  for (const d of drawn) {
    const other = byText.get(d.name);
    assert.ok(other === undefined || other === d.full, `${what}: "${d.name}" stands for "${other}" and "${d.full}"`);
    byText.set(d.name, d.full);
  }
  if (isLegend) return;
  // The step: with a line under the chart, the labels kept are every Nth (from the first kept); without, every one.
  const notes = all.filter((t) => NOTE.test(t.text));
  assert.ok(notes.length <= 1, what);
  const every = notes[0] === undefined ? 1 : Number(NOTE.exec(notes[0].text)?.[1]);
  const rows = groupTexts(scene, 'axis-y').some((t) => nameSet.has(t.full));
  const ordered = [...drawn].sort((a, b) => (rows ? a.t.y - b.t.y : a.t.x - b.t.x)).map((d) => d.full);
  const fits = (offset: number): boolean => {
    const expected: string[] = [];
    for (let i = offset; i < names.length; i += every) expected.push(names[i] ?? '');
    return expected.length === ordered.length && expected.every((n, k) => n === ordered[k]);
  };
  const offsets = rows ? [0] : Array.from({ length: every }, (_, k) => k);
  assert.ok(offsets.some(fits), `${what}: "Every ${every}" but drew ${ordered.length} of ${names.length}: ${ordered.join(' | ')}`);
};

// ---- the runs ----

const WIDTHS = Array.from({ length: 17 }, (_, k) => 120 + k * 80);

describe('kept labels can be told apart, on random label sets', () => {
  for (const layout of LAYOUTS) {
    test(`${layout}: every set at widths 120 to 1400`, () => {
      for (const [k, set] of SETS.entries()) {
        const names = layout === 'legend' ? set.names.slice(0, 12) : set.names;
        const input = inputOf(layout, names);
        for (const width of WIDTHS) {
          const scene = layoutPart(input, { width, height: heightFor(input, width), ...LOCALE });
          checkScene(layout, names, scene, `${layout} set ${k} (${set.kind}, ${names.length}) at ${width}`);
        }
      }
    });
  }
});

// The plan's own cards: the rail at 320 and 480, the phone at 390, the page at 1400 with the card on one track and two.
const SURFACES: readonly { name: string; width: number; span: number }[] = [
  { name: 'rail 320', width: 320, span: 2 },
  { name: 'rail 480', width: 480, span: 2 },
  { name: 'phone 390', width: 390, span: 2 },
  { name: 'page 1400 span 1', width: 1400, span: 1 },
  { name: 'page 1400 span 2', width: 1400, span: 2 },
];
const PART_KIND: Record<Layout, string> = { combo: 'combo', bars: 'bar', rows: 'bar', legend: 'line', donut: 'donut' };
const planned = (layout: Layout, input: ChartInput | DonutInput, width: number, span: number): { width: number; height: number } => {
  const kind = PART_KIND[layout];
  const part = kind === 'donut' ? { id: 'p', kind, title: 'Set', dataset: 'sales', slice: { column: 'name' }, value: { expr: 'sum(amount)' } } : { id: 'p', kind, title: 'Set', dataset: 'sales', x: { column: 'name' }, y: [{ measure: { expr: 'sum(amount)' } }] };
  const definition = {
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'sales', title: 'Sales', columns: [], source: { kind: 'file', path: 'sources/sales.csv' } }],
    parts: [part],
    layout: { rows: [{ parts: [{ part: 'p', span }] }] },
  };
  const result: PartResult = { part: 'p', state: 'ok', message: null, asOf: null, stale: false, data: input as PartResult['data'] };
  const plan = planDataView({ slug: 'sales', title: 'Sales', definition, results: [result], width, ...LOCALE });
  const p = plan.parts.find((q) => q.id === 'p');
  assert.ok(p !== undefined);
  return p.scene;
};

describe("kept labels can be told apart on the plan's cards", () => {
  for (const { name, width, span } of SURFACES) {
    test(`${name}: every layout, every set`, () => {
      for (const layout of LAYOUTS) {
        for (const [k, set] of SETS.entries()) {
          const names = layout === 'legend' ? set.names.slice(0, 12) : set.names;
          const input = inputOf(layout, names);
          const size = planned(layout, input, width, span);
          checkScene(layout, names, layoutPart(input, { ...size, ...LOCALE }), `${layout} set ${k} (${set.kind}) on ${name}`);
        }
      }
    });
  }

  test("'Customer N with a longer name' at the phone keeps labels that read differently", () => {
    const names = Array.from({ length: 25 }, (_, i) => `Customer ${i + 1} with a longer name`);
    for (const [surface, width] of [['rail 320', 320], ['phone 390', 390]] as const) {
      const input = inputOf('combo', names);
      const scene = layoutPart(input, { ...planned('combo', input, width, 2), ...LOCALE });
      checkScene('combo', names, scene, surface);
      const drawn = groupTexts(scene, 'axis-x').filter((t) => names.includes(t.full));
      assert.ok(drawn.length >= 2, `${surface}: ${drawn.length} labels`);
      for (const t of drawn) assert.ok(!t.text.endsWith('er name'), `${surface}: "${t.text}" keeps the shared end`);
    }
  });
});

describe('rows whose label column is too narrow to tell their names apart', () => {
  test('keep every Nth, say so, and the plan keeps room for the line so every row stays BAR_ROW_MIN tall', () => {
    const names = Array.from({ length: 12 }, (_, i) => `AB${i + 1}`);
    let thinned = 0;
    // Under 58 px the label column holds no label at all (as before); from 58 to 62 the twelve keep every 2nd.
    for (let width = 58; width <= 90; width += 2) {
      const input = inputOf('rows', names);
      const scene = layoutPart(input, { width, height: heightFor(input, width), ...LOCALE });
      checkScene('rows', names, scene, `AB rows at ${width}`);
      if (!groupTexts(scene, 'axis-y').some((t) => NOTE.test(t.text))) continue;
      thinned += 1;
      const rects = scene.items.flatMap((p) => (p.t === 'group' && p.k === 'plot' ? p.children.filter((q) => q.t === 'rect') : []));
      const ys = rects.map((r) => (r.t === 'rect' ? r.y : 0));
      assert.ok((Math.max(...ys) - Math.min(...ys)) / (names.length - 1) >= BAR_ROW_MIN - 1e-6, `rows squeezed at ${width}`);
    }
    assert.ok(thinned > 0, 'no width made the rows thin');
  });
});

describe('the abbreviation check itself', () => {
  test('takes whole clusters in order and rejects anything else', () => {
    assert.ok(abbreviates('Cust… 3…', 'Customer 3 with a longer name'));
    assert.ok(abbreviates('…3 with…', 'Customer 3 with a longer name'));
    assert.ok(abbreviates('Customer 3', 'Customer 3'));
    assert.ok(abbreviates('…2', '4200042'), 'the last piece is the end of the name');
    assert.ok(abbreviates('42…2', '4200042'));
    assert.ok(!abbreviates('…4', '4200042'));
    assert.ok(!abbreviates('…er name', 'Customer 3 with a longer namex'));
    assert.ok(!abbreviates('Cust… 4…', 'Customer 3 with a longer name'));
    assert.ok(!abbreviates('Customer', 'Customer 3'), 'a text without a marker is the whole name');
    assert.ok(!abbreviates('👩…', '👩‍💻 Devs'), 'half an emoji sequence');
  });
});
