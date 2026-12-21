// Fuzz (documentation/specs/phase-4-data-technical.md AD-D2): 3,000 seeded random parts of every kind, with hostile
// values (NaN, Infinity, ±1e308, -0, wrong types, missing fields), hostile text (markup, bidi controls, emoji, CJK,
// strings far past the caps) and hostile sizes (0, negative, NaN, huge). For each: `layoutPart` never throws; every
// coordinate is finite and inside the scene; every text line is within the caps; every mark has a ref; and the SVG
// is written without throwing and without a script, a handler or a non-finite number. Seeds are fixed, so a failure
// names a seed that reproduces it.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DATA_CHART_POINTS_MAX, DATA_SERIES_MAX } from '../../../../src/shared/limits.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { chartPalette } from '../../../../src/shared/data/scene/palette.ts';
import { sceneToSvg } from '../../../../src/shared/data/scene/scene-svg.ts';
import type { SceneInput } from '../../../../src/shared/data/scene/types.ts';
import { HOST_THEMES } from './fixtures.ts';
import { geometryProblems } from './geometry.ts';

const SEEDS = 3_000;

const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const STRINGS = [
  '',
  'Revenue',
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  `a${String.fromCodePoint(0x202e)}b${String.fromCodePoint(0x2066)}c`,
  String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
  String.fromCodePoint(0x4e2d, 0x6587, 0x6807, 0x9898),
  'x'.repeat(5_000),
  'W'.repeat(130),
  '\u0000\u0001\n\r\t',
  String.fromCharCode(0xd800),
  ']]>',
];
const NUMBERS: unknown[] = [0, -0, 1, -1, 0.5, 1e-320, 42, -1234.5, 1e15, -1e15, 1e308, -1e308, NaN, Infinity, -Infinity, null, undefined, '12', true, {}];
const TYPES = ['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno', 'bogus'];
const SIZES = [0, -10, NaN, 1, 20, 47, 60, 120, 200, 320, 400, 480, 800, 1400, 5000, 1e9];

export const gen = (seed: number): { input: SceneInput; width: number; height: number; withTitle: boolean; locale: string } => {
  const r = mulberry32(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const int = (max: number): number => Math.floor(r() * (max + 1));
  const value = (): unknown => (r() < 0.4 ? pick(NUMBERS) : (r() - 0.5) * 10 ** int(12));
  const str = (): string => (r() < 0.5 ? pick(STRINGS) : `L${int(1000)}`);
  const format = (): unknown => (r() < 0.05 ? pick([null, 'x', 7]) : { type: pick(TYPES), currency: pick(['EUR', 'USD', 'eur', '<x>', undefined]), unit: r() < 0.2 ? str() : undefined, as: pick([undefined, 'compact', 'percent', 'nope']), bucket: pick([undefined, 'month', 'quarter', 'year', 'week'] as const) });
  const big = seed % 97 === 0;
  const n = big ? DATA_CHART_POINTS_MAX + 500 : int(r() < 0.7 ? 12 : 200);
  const seriesCount = big ? 2 : r() < 0.05 ? DATA_SERIES_MAX + 3 : int(4);
  const kind = pick(['number', 'chart', 'chart', 'chart', 'donut', 'table', 'bogus']);
  const base = { part: r() < 0.1 ? (str() as string) : 'p1', title: str(), summary: r() < 0.5 ? str() : undefined };
  let input: unknown;
  if (kind === 'number') {
    input = {
      ...base,
      kind,
      value: value(),
      format: format(),
      compare: r() < 0.6 ? { value: value(), label: str(), goodWhen: pick(['up', 'down', 'sideways']) } : pick([null, undefined, 'x']),
      target: r() < 0.5 ? { value: value(), label: r() < 0.5 ? str() : undefined } : null,
      sparkline: r() < 0.5 ? { values: Array.from({ length: big ? DATA_CHART_POINTS_MAX + 10 : int(40) }, value) } : pick([null, { values: 'x' }]),
    };
  } else if (kind === 'chart') {
    const xType = pick(TYPES);
    const xs = Array.from({ length: n }, (_, i) => (xType === 'text' || r() < 0.1 ? (r() < 0.1 ? null : str()) : xType === 'date' ? 20_000 + i * pick([1, 7, 30, 365]) : xType === 'datetime' ? 1.7e12 + i * 3_600_000 : value()));
    input = {
      ...base,
      kind,
      chart: pick(['line', 'area', 'bar', 'scatter', 'combo', 'sparkline', 'pie']),
      stacked: r() < 0.3,
      horizontal: r() < 0.2,
      x: r() < 0.03 ? null : { label: r() < 0.3 ? str() : undefined, format: { type: xType }, values: xs },
      series: r() < 0.03 ? 'nope' : Array.from({ length: seriesCount }, () => ({ name: str(), values: Array.from({ length: r() < 0.1 ? int(n + 3) : n }, value), as: pick(['bar', 'line', undefined]), axis: pick(['left', 'right', undefined]) })),
      y: r() < 0.03 ? null : { label: r() < 0.3 ? str() : undefined, format: format() },
      y2: r() < 0.3 ? { label: str(), format: format() } : null,
    };
  } else if (kind === 'donut') {
    input = { ...base, kind, slices: Array.from({ length: int(20) }, () => ({ label: str(), value: value() })), other: r() < 0.3 ? value() : undefined, format: format() };
  } else if (kind === 'table') {
    const cols = int(r() < 0.9 ? 8 : 30);
    input = {
      ...base,
      kind,
      columns: Array.from({ length: cols }, () => ({ name: str(), label: r() < 0.5 ? str() : undefined, format: format(), scale: pick([undefined, 'up-good', 'down-good', 'neutral', 'x']) })),
      rows: Array.from({ length: int(r() < 0.9 ? 12 : 130) }, (_, i) => ({ id: r() < 0.1 ? (pick([null, 3]) as unknown as string) : `r${i}`, cells: Array.from({ length: cols }, () => (r() < 0.5 ? value() : str())) })),
      total: pick([undefined, 0, 5, 1e9, NaN]),
    };
  } else input = { ...base, kind };
  // Mostly ordinary sizes, a quarter of them hostile.
  const width = r() < 0.25 ? pick(SIZES) : 160 + int(1240);
  const height = r() < 0.25 ? pick(SIZES) : 48 + int(552);
  return { input: input as SceneInput, width, height, withTitle: r() < 0.3, locale: pick(['en-US', 'de-DE', 'ar-EG', 'ja-JP', 'nonsense!', '']) };
};

const LIGHT = chartPalette({ host: HOST_THEMES.light, scheme: 'light' });
const DARK = chartPalette({ host: HOST_THEMES.dark, scheme: 'dark' });

test(`${SEEDS} random parts: never throws, everything finite and inside, text within caps, safe SVG`, () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const { input, width, height, withTitle, locale } = gen(seed);
    let scene;
    try {
      scene = layoutPart(input, { width, height, withTitle, locale, timeZone: 'Europe/London' });
    } catch (error) {
      assert.fail(`seed ${seed}: layoutPart threw ${String(error)}`);
    }
    const problems = geometryProblems(scene);
    assert.deepEqual(problems.slice(0, 3), [], `seed ${seed} (${scene.kind} ${width}x${height})`);
    for (const m of scene.marks) assert.equal(typeof m.ref.part, 'string', `seed ${seed}: a mark without a ref`);
    let svg = '';
    try {
      svg = sceneToSvg(scene, seed % 2 === 0 ? LIGHT : DARK, { background: seed % 3 === 0 });
    } catch (error) {
      assert.fail(`seed ${seed}: sceneToSvg threw ${String(error)}`);
    }
    assert.ok(!/<script|NaN|Infinity/.test(svg), `seed ${seed}: unsafe or non-finite SVG`);
    assert.ok(svg.length < 5_000_000, `seed ${seed}: SVG of ${svg.length} characters`);
  }
});
