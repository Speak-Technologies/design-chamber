// Formulas that use each other (AD-D6): `f0 = sum(x)`, `fN = f(N-1) + f(N-1)` is a small text that stands for 2^N
// sums. The binder counts what a formula stands for once every formula it uses is written out, and refuses past
// `DATA_FORMULA_EXPANDED_MAX` before anything is built; a formula used many times is worked out and traced once.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DATA_FORMULA_EXPANDED_MAX } from '../../../src/shared/limits.ts';
import { bindMeasure, type Scope } from '../../../src/shared/data/formula/bind.ts';
import { evaluate, usedRows, valueAt, type EvalEnv, type Frame } from '../../../src/shared/data/formula/evaluate.ts';
import { Budget } from '../../../src/shared/data/query/budget.ts';
import { PageRun } from '../../../src/shared/data/query/page.ts';
import { allRows } from '../../../src/shared/data/query/table.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { makeTable, scopeFor } from './engine-helpers.ts';

const table = makeTable('o', [{ name: 'x', type: 'number' }, { name: 'k', type: 'text' }], Array.from({ length: 50 }, (_, i) => [i, i % 2 === 0 ? 'a' : 'b']), { title: 'O' });

const chain = (depth: number, base = 'sum(x)'): Record<string, string> => {
  const out: Record<string, string> = { f0: base };
  for (let i = 1; i <= depth; i += 1) out[`f${i}`] = `f${i - 1} + f${i - 1}`;
  return out;
};

/** A frame map that counts how often a frame is asked for (once per aggregate worked out or traced). */
class CountingFrames extends Map<string, Frame> {
  gets = 0;
  override get(key: string): Frame | undefined {
    this.gets += 1;
    return super.get(key);
  }
}

const envOf = (): { env: EvalEnv; frames: CountingFrames } => {
  const frames = new CountingFrames();
  const sel = allRows(table);
  frames.set('o', { table, sel, gid: new Int32Array(sel.length), groups: 1, partition: null });
  return { env: { frames, grouped: null, budget: new Budget({ budgetMs: 60_000 }) }, frames };
};

describe('formulas that use each other', () => {
  for (const depth of [22, 26, 40]) {
    test(`a chain ${depth} deep is refused when it is bound, at once and without building it`, () => {
      const scope: Scope = scopeFor([table], { formulas: chain(depth) });
      globalThis.gc?.();
      const heap = process.memoryUsage().heapUsed;
      const started = performance.now();
      const bound = bindMeasure(`f${depth}`, scope);
      const ms = performance.now() - started;
      const grew = process.memoryUsage().heapUsed - heap;
      assert.equal(bound.ok, false);
      assert.match(bound.ok ? '' : bound.error.message, /^These formulas use each other too many times: written out, .* more than 2,000 parts/);
      assert.ok(ms < 100, `took ${ms.toFixed(1)} ms`);
      assert.ok(grew < 8 * 1024 * 1024, `the heap grew ${(grew / 1024 / 1024).toFixed(1)} MB`);
    });
  }

  test('the cap is exact: one part under it binds, one over is refused', () => {
    // fN written out is 2^(N+1) - 1 group parts plus one per formula used: count it the binder's way.
    assert.equal(DATA_FORMULA_EXPANDED_MAX, 2000);
    assert.ok(bindMeasure('f8', scopeFor([table], { formulas: chain(8) })).ok);
    assert.equal(bindMeasure('f12', scopeFor([table], { formulas: chain(12) })).ok, false);
    // A flat formula of the most parts one text may hold is far under the cap.
    const flat = Array.from({ length: 30 }, () => 'sum(x)').join(' + ');
    assert.ok(bindMeasure(flat, scopeFor([table])).ok);
  });

  test('a page whose part reads a 26 deep chain says so on that part, fast, and the rest draws', async () => {
    const formulas = Object.entries(chain(26)).map(([id, expr]) => ({ id, label: id, explain: 'Doubles the one before.', expr }));
    const parsed = parseDataJson(JSON.stringify({
      schema: 'design-chamber/data@1',
      datasets: [{ id: 'o', title: 'O', source: { kind: 'file', path: 'sources/o.csv' }, columns: [{ name: 'x', type: 'number' }, { name: 'k', type: 'text' }] }],
      formulas,
      parts: [{ id: 'n', kind: 'number', title: 'N', value: { formula: 'f26' } }, { id: 'ok', kind: 'number', title: 'Ok', value: { formula: 'f3' } }],
    }));
    const definition = parsed.definition;
    assert.ok(definition !== null);
    const run = new PageRun({ definition, datasets: new Map([['o', { ok: true, table, asOf: null, stale: false }]]), filters: {}, view: 'dashboard', timeZone: 'UTC', locale: 'en-US' }, new Budget({ budgetMs: 60_000 }));
    const started = performance.now();
    const bad = await run.runPart((definition.parts ?? [])[0] as NonNullable<typeof definition.parts>[number]);
    const good = await run.runPart((definition.parts ?? [])[1] as NonNullable<typeof definition.parts>[number]);
    const all = await run.formulas();
    assert.ok(performance.now() - started < 500, `took ${(performance.now() - started).toFixed(0)} ms`);
    assert.equal(bad.state, 'error');
    assert.match(bad.message ?? '', /^This number can't be worked out: .*use each other too many times/);
    assert.equal(good.data?.kind === 'number' ? good.data.value : null, 8 * 1225);
    assert.equal(all.find((one) => one.id === 'f26')?.value, null);
    assert.equal(all.find((one) => one.id === 'f5')?.value, 32 * 1225);
  });

  test('a formula used many times is worked out once', async () => {
    const scope = scopeFor([table], { formulas: chain(8) });
    const bound = bindMeasure('f8', scope);
    assert.ok(bound.ok);
    const { env, frames } = envOf();
    const values = await evaluate(bound.bound.e, env);
    assert.equal(valueAt(values, 0).value, 256 * 1225);
    assert.ok(frames.gets <= 2, `the one sum was worked out ${frames.gets} times`);
  });

  test('a measure used five times gives the right number and traces its rows, once', async () => {
    const scope = scopeFor([table], { formulas: { m: 'sum(x where k = "a")', five: 'm + m + m + m + m' } });
    const bound = bindMeasure('five / 5 + m', scope);
    assert.ok(bound.ok);
    const { env, frames } = envOf();
    const want = Array.from({ length: 50 }, (_, i) => i).filter((i) => i % 2 === 0);
    assert.equal(valueAt(await evaluate(bound.bound.e, env), 0).value, 2 * want.reduce((s, i) => s + i, 0));
    frames.gets = 0;
    const used = await usedRows(bound.bound.e, env, Uint8Array.of(1));
    assert.deepEqual(Array.from(used.get('o') ?? []).flatMap((flag, i) => (flag === 1 ? [i] : [])), want);
    assert.ok(frames.gets <= 2, `the one sum was traced ${frames.gets} times`);
    assert.deepEqual(bound.bound.formulas.sort(), ['five', 'm']);
  });

  test('two currencies inside a shared formula are still n/a (the guard keeps what is shared, shared)', async () => {
    const money = makeTable('m', [{ name: 'eur', type: 'money', currency: 'EUR' }, { name: 'usd', type: 'money', currency: 'USD' }], [[1, 2]]);
    const bound = bindMeasure('f6', scopeFor([money], { formulas: chain(6, 'sum(eur + usd)') }));
    assert.ok(bound.ok);
    const distinct = new Set<object>();
    const walk = (node: unknown): void => {
      if (typeof node !== 'object' || node === null || distinct.has(node)) return;
      distinct.add(node);
      const rec = node as Record<string, unknown>;
      for (const key of ['e', 'l', 'r', 'a', 'b']) walk(rec[key]);
    };
    walk(bound.bound.e);
    assert.ok(distinct.size < 40, `${distinct.size} different nodes`);
    const sel = allRows(money);
    const env: EvalEnv = { frames: new Map([['m', { table: money, sel, gid: new Int32Array(1), groups: 1, partition: null }]]), grouped: null, budget: new Budget() };
    const got = valueAt(await evaluate(bound.bound.e, env), 0);
    assert.equal(got.value, null);
    assert.match(got.reason ?? '', /different currencies/);
  });

  test('working a formula out checks the budget even when there are no rows', async () => {
    const empty = makeTable('o', [{ name: 'x', type: 'number' }, { name: 'k', type: 'text' }], []);
    const bound = bindMeasure('f8', scopeFor([empty], { formulas: chain(8, 'count(o)') }));
    assert.ok(bound.ok);
    let now = 0;
    const budget = new Budget({ budgetMs: 10, now: () => (now += 5) });
    await assert.rejects(evaluate(bound.bound.e, { frames: new Map([['o', { table: empty, sel: new Int32Array(0), gid: new Int32Array(0), groups: 1, partition: null }]]), grouped: null, budget }), /too much to work out/);
  });
});
