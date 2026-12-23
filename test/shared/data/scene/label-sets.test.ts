// Kept labels can always be told apart (PR 4 browser round 4): seeded random label sets (shared starts, shared ends,
// both, numbers, the same first six characters, accents, CJK, emoji, right-to-left scripts, one-character names, very
// long names, names the data repeats) through the real layouts (a combo's x labels, upright bars, horizontal bar rows,
// a chart's legend, a donut's legend) at widths from 120 to 1400 and on the plan's own cards. For every chart:
// - no two drawn labels read the same unless their full names are the same;
// - each drawn label is its full name or an abbreviation of it: its own characters in order, whole clusters (never half
//   a surrogate pair or an emoji sequence), with "…" where some were left out;
// - no two labels overlap and the scene's geometry is sound;
// - the line under the chart says the true step, and with no line every category is named;
// - a donut legend's share is always whole;
// - (round 5) every kept label stands for exactly one name of its chart: read the way a reader (and the visual check)
//   reads "…", no kept label could also be the abbreviation of another name, drawn or not ("Cust… 2…" in a set with
//   Customer 20 is not);
// - (round 5) every legend entry, name and share, ends inside the scene with room for the drawn font measuring up to
//   `DRAWN_WIDER` wider than the widths the layout goes by.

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
const NESTED = ['A', 'AB', 'AB C', 'AB CD', 'AB CDE', 'AB CDE F', 'AB CDE FG', 'AB CDE FGH'];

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
    case 'digits':
      // '1' beside '10' to '19'.
      return nums.map((i) => String(i));
    case 'customer-2':
      // 'Customer 2' beside 'Customer 20' to 'Customer 25', then the rest; half the time with a shared end.
      return [2, 20, 21, 22, 23, 24, 25, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 26, 27]
        .slice(0, Math.max(7, n))
        .map((i) => `Customer ${i}${r() < 0.5 ? ' with a longer name' : ''}`);
    case 'nested':
      // Each name the start of the next: 'A', 'AB', 'AB C', ...
      return nums.map((i) => `${NESTED[(i - 1) % NESTED.length] ?? ''}${i > NESTED.length ? ` ${Math.ceil(i / NESTED.length)}` : ''}`);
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
const KINDS = ['prefix', 'suffix', 'both', 'numbers', 'first-six', 'accents', 'cjk', 'emoji', 'rtl', 'one-char', 'long', 'duplicates', 'mix', 'mix', 'mix', 'digits', 'customer-2', 'nested'];

/** Two seeds of every kind: 36 sets of 4 to 27 names. */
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

/**
 * Whether a drawn `label` could stand for `name`, as a reader (and the visual check) reads it: `label` is `name`, or
 * split at "…" its pieces appear in `name` in order, the first at the name's start unless the label starts with "…",
 * the last at its end unless the label ends with "…", and the label is shorter than the name. Plain string matching,
 * written apart from the layout's own.
 */
export const standsFor = (label: string, name: string): boolean => {
  if (label === name) return true;
  if (label.length >= name.length) return false;
  const pieces = label.split(ELLIPSIS);
  let at = 0;
  for (const [k, piece] of pieces.entries()) {
    const first = k === 0;
    const last = k === pieces.length - 1;
    if (piece === '') continue;
    let found: number;
    if (first) found = name.startsWith(piece) ? 0 : -1;
    else if (last) found = name.endsWith(piece) && name.length - piece.length >= at ? name.length - piece.length : -1;
    else found = name.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
    if (first && last && at !== name.length) return false;
  }
  return true;
};

/**
 * The drawn font against the widths the layout goes by: Chrome's system sans measured up to 3% wider on names, shares
 * and numbers (a probe of 39 strings at 11 to 13 px).
 */
const DRAWN_WIDER = 0.03;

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
  // Each kept label stands for exactly one name of the chart (its own), drawn or not.
  const everyName = [...new Set([...names, ...drawn.map((d) => d.full)])];
  for (const d of drawn) {
    const could = everyName.filter((n) => standsFor(d.name, n));
    assert.ok(could.length === 1 && could[0] === d.full, `${what}: "${d.name}" (for "${d.full}") could stand for ${could.map((n) => `"${n}"`).join(', ')}`);
  }
  // A legend ends inside the scene, with room for the drawn font's own widths.
  if (isLegend) {
    for (const t of all) {
      if (t.text === '') continue;
      const box = boxOf(t);
      const grown = MORE.test(t.text) ? box.r : box.l + t.w * (1 + DRAWN_WIDER);
      assert.ok(box.l >= -0.01 && grown <= scene.width + 0.01, `${what}: legend "${t.text}" runs from ${box.l.toFixed(1)} to ${grown.toFixed(1)} of ${scene.width}`);
    }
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
    // The narrowest columns hold no label at all (and say nothing about a step); then the twelve keep every 2nd.
    for (let width = 50; width <= 90; width += 2) {
      const input = inputOf('rows', names);
      const scene = layoutPart(input, { width, height: heightFor(input, width), ...LOCALE });
      const rowTexts = groupTexts(scene, 'axis-y');
      if (!rowTexts.some((t) => names.includes(t.full) && t.text !== '')) {
        assert.ok(!rowTexts.some((t) => NOTE.test(t.text)), `AB rows at ${width}: a step is claimed but no label is drawn`);
        continue;
      }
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

describe('a donut legend cuts its entries alike', () => {
  test("eight 'Channel N with a longer name' slices: every entry, name and share, inside the card, and cut the same way", () => {
    const names = Array.from({ length: 8 }, (_, i) => `Channel ${i + 1} with a longer name`);
    const input: DonutInput = { kind: 'donut', part: 'p', title: 'Set', slices: names.map((label, i) => ({ label, value: [61000, 55000, 52000, 50000, 47000, 41000, 43000, 37000][i] ?? 1 })), format: { type: 'money', currency: 'EUR' } };
    for (const { name, width, span } of [...SURFACES, { name: 'rail 480 span 1', width: 480, span: 1 }]) {
      const scene = layoutPart(input, { ...planned('donut', input, width, span), ...LOCALE });
      checkScene('donut', names, scene, name);
      const entries = groupTexts(scene, 'legend').filter((t) => !MORE.test(t.text) && t.text !== '');
      const whole = entries.filter((t) => t.text === t.full).length;
      assert.ok(whole === 0 || whole === entries.length, `${name}: ${whole} of ${entries.length} whole: ${entries.map((t) => t.text).join(' | ')}`);
    }
  });
});

describe('the one-name check itself', () => {
  test("'Customer 2' against 'Customer 20' to '25', '1' against '10' to '19', 'A' against 'AB'", () => {
    const customers = ['Customer 2', ...[20, 21, 22, 23, 24, 25].map((i) => `Customer ${i}`)];
    assert.deepEqual(customers.filter((n) => standsFor('Cust… 2…', n)), customers, "'Cust… 2…' stands for all seven");
    assert.deepEqual(customers.filter((n) => standsFor('Customer 2', n)), ['Customer 2']);
    assert.deepEqual(customers.filter((n) => standsFor('…r 2', n)), ['Customer 2']);
    const longer = customers.map((n) => `${n} with a longer name`);
    assert.deepEqual(longer.filter((n) => standsFor('Customer 2 w…', n)), ['Customer 2 with a longer name']);
    assert.deepEqual(longer.filter((n) => standsFor('…r 2 w…', n)), ['Customer 2 with a longer name']);
    assert.equal(longer.filter((n) => standsFor('…5 with…', n)).length, 1);
    assert.equal([5, 15, 25].map((i) => `Customer ${i} with a longer name`).filter((n) => standsFor('…5 with…', n)).length, 3);
    const digits = Array.from({ length: 19 }, (_, i) => String(i + 1));
    assert.deepEqual(digits.filter((n) => standsFor('1', n)), ['1']);
    assert.deepEqual(digits.filter((n) => standsFor('1…', n)), [], "'1…' is no shorter than '10'");
    assert.deepEqual(['1', '10', '100', '119', '21'].filter((n) => standsFor('1…', n)), ['100', '119']);
    assert.deepEqual(['A', 'AB', 'ABC'].filter((n) => standsFor('A…', n)), ['ABC'], 'a cut label is shorter than its name');
    assert.deepEqual(['A', 'AB'].filter((n) => standsFor('A', n)), ['A']);
    assert.ok(!standsFor('ABA'.slice(0, 1), 'ABA'), 'a label without "…" is a whole name');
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
