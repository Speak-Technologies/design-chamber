// The cost of cutting category labels on charts of thousands (PR 4 code review): a chart's labels are cut as a set
// (`fitLabelSet`) and an axis that thins asks again at each step, so a chart of 2,000 near-alike names once took a
// tenth of a second, and the window lays a part out again on every resize. Each layout here, the plan's shape and the
// drawing with the whole thinning loop, stays under BUDGET_MS (the best of three, so a busy machine's hiccup is not a
// failure). Past `THIN_SEARCH_MAX` categories the band axis thins by width alone: every kept label is whole, so the
// kept names still read apart and the line under the chart still says the true step.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { chartShape, LABEL_GAP, THIN_SEARCH_MAX } from '../../../../src/shared/data/scene/charts.ts';
import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { FONT } from '../../../../src/shared/data/scene/prims.ts';
import { FIT_SLACK, textWidth } from '../../../../src/shared/data/scene/text-width.ts';
import type { ChartInput, Scene, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { flat } from './geometry.ts';

const LOCALE = { locale: 'en-US', timeZone: 'UTC' };
const BUDGET_MS = 50;
// A CI runner is a shared machine about twice as slow as a desktop (worst layout measured: 33 ms on a desktop, 67.5 ms
// on the Windows runner), so there a layout may take up to twice the budget. That still fails the cut this test guards
// against, which took about 100 ms at 2,000 labels on a desktop and grows with the square of the count. Every layout
// over the budget itself is still named in the test's diagnostics.
const LIMIT_MS = process.env.CI === undefined || process.env.CI === '' ? BUDGET_MS : BUDGET_MS * 2;

const rng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
};
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456789';
const SETS: Record<string, (n: number) => string[]> = {
  'near-alike': (n) => Array.from({ length: n }, (_, i) => `Customer ${i + 1} with a longer name`),
  'same start': (n) => Array.from({ length: n }, (_, i) => `Northwind Trading ${String(i).padStart(5, '0')}`),
  random: (n) => {
    const r = rng(n);
    const word = (): string => Array.from({ length: 2 + Math.floor(r() * 8) }, () => LETTERS[Math.floor(r() * LETTERS.length)]).join('');
    return Array.from({ length: n }, () => Array.from({ length: 1 + Math.floor(r() * 3) }, word).join(' '));
  },
};
type Kind = 'combo' | 'bar' | 'rows' | 'line' | 'area';
const KINDS: readonly Kind[] = ['combo', 'bar', 'rows', 'line', 'area'];

const inputOf = (kind: Kind, names: readonly string[]): ChartInput => {
  const values = (k: number): number[] => names.map((_, i) => 100 + ((i * 37 + k) % 90));
  const x = { format: { type: 'text' as const }, values: [...names] };
  if (kind === 'combo') {
    return { kind: 'chart', part: 'p', title: 'T', chart: 'combo', x, series: [{ name: 'A', values: values(0), as: 'bar' }, { name: 'B', values: values(1), as: 'line', axis: 'right' }], y: { format: { type: 'number' } } };
  }
  return { kind: 'chart', part: 'p', title: 'T', chart: kind === 'rows' ? 'bar' : kind, horizontal: kind === 'rows', x, series: [{ name: 'A', values: values(0) }], y: { format: { type: 'number' } } };
};

/** One layout as the window makes it: the plan's shape, then the drawing at the height it asks for. */
const layOut = (kind: Kind, names: readonly string[], width: number): Scene => {
  // A new array each time, as a new layout gets: nothing is kept from the run before.
  const input = inputOf(kind, names);
  const shape = chartShape(input, width, LOCALE);
  return layoutPart(input, { width, height: Math.max(300, Math.min(4000, Math.ceil(shape.minHeight))), ...LOCALE });
};

const axisTexts = (scene: Scene): SceneText[] => scene.items.flatMap((p) => (p.t === 'group' && p.k === 'axis-x' ? flat(p.children).filter((q): q is SceneText => q.t === 'text') : []));

describe(`a layout of thousands of labels stays under ${BUDGET_MS} ms, the thinning loop included`, () => {
  for (const n of [2_000, 10_000]) {
    for (const [name, make] of Object.entries(SETS)) {
      test(`${n} ${name} labels: combo, upright bars, rows, line and area at 320, 480 and 1400`, (t) => {
        const names = make(n);
        const slow: string[] = [];
        const over: string[] = [];
        for (const kind of KINDS) {
          for (const width of [320, 480, 1400]) {
            let best = Infinity;
            for (let run = 0; run < 3 && best >= BUDGET_MS; run += 1) {
              const t0 = performance.now();
              layOut(kind, names, width);
              best = Math.min(best, performance.now() - t0);
            }
            if (best >= BUDGET_MS) over.push(`${kind} at ${width}: ${best.toFixed(1)} ms`);
            if (best >= LIMIT_MS) slow.push(`${kind} at ${width}: ${best.toFixed(1)} ms`);
          }
        }
        if (over.length > 0) t.diagnostic(`over the ${BUDGET_MS} ms budget: ${over.join(', ')}`);
        assert.deepEqual(slow, []);
      });
    }
  }
});

describe(`past ${THIN_SEARCH_MAX} categories a bar and line chart thins by width`, () => {
  test('every kept label is whole, no two kept read the same, the line says the true step, and no more are dropped than must be', () => {
    let judged = 0;
    for (const make of Object.values(SETS)) {
      for (const n of [THIN_SEARCH_MAX + 1, 2_000]) {
        const names = make(n);
        for (const width of [320, 480, 1400]) {
          const scene = layOut('combo', names, width);
          const texts = axisTexts(scene);
          const note = texts.find((t) => /^Every \d+/.test(t.text));
          const drawn = texts.filter((t) => t !== note && t.text !== '');
          assert.ok(drawn.length >= 1, `${n} at ${width}: no label`);
          for (const t of drawn) assert.equal(t.text, t.full, `${n} at ${width}: "${t.text}" is cut`);
          assert.equal(new Set(drawn.map((t) => t.text)).size, new Set(drawn.map((t) => t.full)).size);
          const every = Number(/^Every (\d+)/.exec(note?.text ?? '')?.[1] ?? 1);
          const at = drawn.map((t) => names.indexOf(t.full)).sort((a, b) => a - b);
          for (let k = 1; k < at.length; k += 1) assert.equal((at[k] ?? 0) - (at[k - 1] ?? 0), every, `${n} at ${width}: kept ${at.join(', ')} for "Every ${every}"`);
          // Not thinned more than it must be: a step of N slots gives a label N slots less the gap, so the widest
          // name's need sets a step that fits them all (the end labels and the set's own room allow a little more).
          if (drawn.length >= 4) {
            const xs = drawn.map((t) => t.x).sort((a, b) => a - b);
            const slot = ((xs[2] ?? 0) - (xs[1] ?? 0)) / every;
            const widest = Math.max(...names.map((name) => textWidth(name, FONT.tick) / (1 - FIT_SLACK) + 0.01));
            const enough = Math.ceil((widest + LABEL_GAP) / slot);
            assert.ok(every <= Math.ceil(enough * 1.05) + 2, `${n} at ${width}: "Every ${every}" where ${enough} slots hold the widest name`);
            judged += 1;
          }
        }
      }
    }
    assert.ok(judged >= 6, `only ${judged} layouts kept four labels or more`);
  });
});
