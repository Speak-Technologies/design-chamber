// The evaluator against a naive reference (documentation/specs/phase-4-data-technical.md AD-D6): thousands of seeded
// random tables and formulas, worked out by the columnar engine (chunks, dictionary codes, typed arrays) and by a
// plain loop over row objects written from the rules alone. Every number and every n/a must agree, over the whole
// table and per group.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { StoreValue } from '../../../src/shared/data/columns.ts';
import { CHUNK } from '../../../src/shared/data/formula/evaluate.ts';
import { tryParseFormula } from '../../../src/shared/data/formula/parse.ts';
import type { Got } from './engine-helpers.ts';
import { grouped, makeTable, one } from './engine-helpers.ts';
import { seeded } from './read-helpers.ts';

type Row = { k: string | null; x: number | null; y: number | null; f: boolean | null };

// ---- the reference: rows as objects, rules as written ----

type RNum = { t: 'col'; c: 'x' | 'y' | 'f' } | { t: 'k'; v: number; text: string } | { t: 'bin'; op: '+' | '-' | '*' | '/'; l: RNum; r: RNum } | { t: 'neg'; e: RNum } | { t: 'abs'; e: RNum } | { t: 'round'; e: RNum; d: number };
type RCond = { t: 'ncmp'; op: string; l: RNum; r: RNum } | { t: 'tcmp'; op: string; v: string } | { t: 'tin'; set: string[] } | { t: 'blank'; c: 'x' | 'k'; not: boolean } | { t: 'not'; e: RCond } | { t: 'and' | 'or'; l: RCond; r: RCond } | { t: 'yes'; v: boolean };
/**
 * The correctly rounded sum of doubles (Shewchuk's msum, as Python's math.fsum): partial sums that never lose a bit,
 * added at the end. Independent of the engine's compensated sum.
 */
const exactSum = (values: readonly number[]): number => {
  const partials: number[] = [];
  for (let x of values) {
    if (!Number.isFinite(x)) return values.reduce((s, v) => s + v, 0);
    let i = 0;
    for (let y of partials) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const hi = x + y;
      const lo = y - (hi - x);
      if (lo !== 0) partials[i++] = lo;
      x = hi;
    }
    partials.length = i;
    partials.push(x);
  }
  let total = 0;
  for (const part of partials) total += part;
  if (!Number.isFinite(total)) return values.reduce((s, v) => s + v, 0);
  return total;
};

type RAgg = { fn: 'sum' | 'avg' | 'median' | 'min' | 'max' | 'count' | 'countDistinct'; arg: RNum | 'k' | 'rows'; where: RCond | null };
type G = { t: 'agg'; a: RAgg } | { t: 'k'; v: number; text: string } | { t: 'bin'; op: '+' | '-' | '*' | '/'; l: G; r: G } | { t: 'neg' | 'abs'; e: G } | { t: 'round'; e: G; d: number } | { t: 'ratio' | 'pct'; a: G; b: G } | { t: 'win'; fn: 'share' | 'runningTotal' | 'rank'; e: G };

const roundTo = (x: number, digits: number): number => {
  const p = 10 ** digits;
  const r = (Math.sign(x) * Math.round(Math.abs(x) * p)) / p;
  return Object.is(r, -0) ? 0 : r;
};

const rowNum = (e: RNum, row: Row, div0: { hit: boolean }): number => {
  switch (e.t) {
    case 'col': {
      const v = row[e.c];
      return v === null ? Number.NaN : typeof v === 'boolean' ? (v ? 1 : 0) : v;
    }
    case 'k':
      return e.v;
    case 'neg':
      return -rowNum(e.e, row, div0);
    case 'abs':
      return Math.abs(rowNum(e.e, row, div0));
    case 'round': {
      const v = rowNum(e.e, row, div0);
      return Number.isFinite(v) ? roundTo(v, e.d) : v;
    }
    default: {
      const a = rowNum(e.l, row, div0);
      const b = rowNum(e.r, row, div0);
      if (e.op === '+') return a + b;
      if (e.op === '-') return a - b;
      if (e.op === '*') return a * b;
      if (b === 0) {
        if (!Number.isNaN(a)) div0.hit = true;
        return Number.NaN;
      }
      return a / b;
    }
  }
};

const cmp = (op: string, a: number | string, b: number | string): boolean => (op === '=' ? a === b : op === '!=' ? a !== b : op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b);

const holds = (c: RCond, row: Row): boolean => {
  switch (c.t) {
    case 'ncmp': {
      const sink = { hit: false };
      const a = rowNum(c.l, row, sink);
      const b = rowNum(c.r, row, sink);
      return !Number.isNaN(a) && !Number.isNaN(b) && cmp(c.op, a, b);
    }
    case 'tcmp':
      return row.k !== null && cmp(c.op, row.k, c.v);
    case 'tin':
      return row.k !== null && c.set.includes(row.k);
    case 'blank':
      return (c.c === 'k' ? row.k === null : row.x === null) !== c.not;
    case 'yes':
      return row.f !== null && row.f === c.v;
    case 'not':
      return !holds(c.e, row);
    case 'and':
      return holds(c.l, row) && holds(c.r, row);
    default:
      return holds(c.l, row) || holds(c.r, row);
  }
};

const NA = null;
type V = number | null;

const agg = (a: RAgg, rows: readonly Row[]): V => {
  const values: number[] = [];
  const distinct = new Set<number | string>();
  let div0 = false;
  for (const row of rows) {
    if (a.where !== null && !holds(a.where, row)) continue;
    if (a.arg === 'rows') {
      values.push(0);
      continue;
    }
    if (a.arg === 'k') {
      if (row.k === null) continue;
      values.push(0);
      distinct.add(row.k);
      continue;
    }
    const flag = { hit: false };
    const v = rowNum(a.arg, row, flag);
    if (flag.hit) {
      div0 = true;
      continue;
    }
    if (Number.isNaN(v)) continue;
    values.push(v);
    distinct.add(v);
  }
  if (div0) return NA;
  if (a.fn === 'count') return values.length;
  if (a.fn === 'countDistinct') return distinct.size;
  if (values.length === 0) return NA;
  // The engine adds with a compensated sum (the nearest double to the true sum); the reference adds exactly.
  if (a.fn === 'sum') return exactSum(values);
  if (a.fn === 'avg') return exactSum(values) / values.length;
  if (a.fn === 'min') return values.reduce((m, v) => (v < m ? v : m), Infinity);
  if (a.fn === 'max') return values.reduce((m, v) => (v > m ? v : m), -Infinity);
  const sorted = [...values].sort((p, q) => p - q);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

const finite = (v: number): V => (Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : NA);

/** Values per group; `groups` is null for one value over every row. */
const refEval = (e: G, groups: readonly (readonly Row[])[]): V[] => {
  switch (e.t) {
    case 'k':
      return groups.map(() => e.v);
    case 'agg':
      return groups.map((rows) => {
        const v = agg(e.a, rows);
        return v === null ? NA : finite(v);
      });
    case 'neg':
      return refEval(e.e, groups).map((v) => (v === null ? NA : finite(-v)));
    case 'abs':
      return refEval(e.e, groups).map((v) => (v === null ? NA : finite(Math.abs(v))));
    case 'round':
      return refEval(e.e, groups).map((v) => (v === null ? NA : finite(roundTo(v, e.d))));
    case 'bin':
    case 'ratio':
    case 'pct': {
      const l = refEval(e.t === 'bin' ? e.l : e.a, groups);
      const r = refEval(e.t === 'bin' ? e.r : e.b, groups);
      return l.map((a, g) => {
        const b = r[g] ?? null;
        if (a === null || b === null) return NA;
        if (e.t === 'pct') return b === 0 ? NA : finite((a - b) / b);
        const op = e.t === 'bin' ? e.op : '/';
        if (op === '/') return b === 0 ? NA : finite(a / b);
        return finite(op === '+' ? a + b : op === '-' ? a - b : a * b);
      });
    }
    default: {
      const inner = refEval(e.e, groups);
      if (e.fn === 'share') {
        if (inner.some((v) => v === null)) return inner.map(() => NA);
        const total = (inner as number[]).reduce((s, v) => s + v, 0);
        return inner.map((v) => (total === 0 ? NA : finite((v as number) / total)));
      }
      if (e.fn === 'runningTotal') {
        let sum = 0;
        let stopped = false;
        return inner.map((v) => {
          if (stopped || v === null) {
            stopped = true;
            return NA;
          }
          sum += v;
          return finite(sum);
        });
      }
      // rank: 1 for the largest, ties share the rank, the next one skips.
      return inner.map((v) => (v === null ? NA : 1 + inner.filter((w) => w !== null && w > v).length));
    }
  }
};

// ---- random tables and formulas ----

const pick = <T>(rand: () => number, list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;

const genNum = (rand: () => number): { v: number; text: string } => {
  if (rand() < 0.3) {
    const v = Math.floor(rand() * 100) / 10;
    return { v, text: v.toFixed(1) };
  }
  const v = Math.floor(rand() * 10);
  return { v, text: String(v) };
};

const genRow = (rand: () => number, depth: number): RNum => {
  const r = rand();
  if (depth <= 0 || r < 0.45) return { t: 'col', c: pick(rand, ['x', 'x', 'y', 'f'] as const) };
  if (r < 0.55) return { t: 'k', ...genNum(rand) };
  if (r < 0.85) return { t: 'bin', op: pick(rand, ['+', '-', '*', '/'] as const), l: genRow(rand, depth - 1), r: genRow(rand, depth - 1) };
  if (r < 0.9) return { t: 'neg', e: genRow(rand, depth - 1) };
  if (r < 0.95) return { t: 'abs', e: genRow(rand, depth - 1) };
  return { t: 'round', e: genRow(rand, depth - 1), d: Math.floor(rand() * 3) };
};

const genCond = (rand: () => number, depth: number): RCond => {
  const r = rand();
  if (depth <= 0 || r < 0.5) {
    const leaf = rand();
    if (leaf < 0.35) return { t: 'ncmp', op: pick(rand, ['=', '!=', '<', '<=', '>', '>=']), l: genRow(rand, 1), r: rand() < 0.7 ? { t: 'k', ...genNum(rand) } : genRow(rand, 1) };
    if (leaf < 0.6) return { t: 'tcmp', op: pick(rand, ['=', '!=', '<', '>=']), v: pick(rand, ['a', 'b', 'c', 'zz']) };
    if (leaf < 0.75) return { t: 'tin', set: ['a', 'c', 'd'].filter(() => rand() < 0.6).concat('e') };
    if (leaf < 0.9) return { t: 'blank', c: pick(rand, ['x', 'k'] as const), not: rand() < 0.5 };
    return { t: 'yes', v: rand() < 0.5 };
  }
  if (r < 0.65) return { t: 'not', e: genCond(rand, depth - 1) };
  return { t: rand() < 0.5 ? 'and' : 'or', l: genCond(rand, depth - 1), r: genCond(rand, depth - 1) };
};

const genAgg = (rand: () => number): RAgg => {
  const fn = pick(rand, ['sum', 'sum', 'avg', 'median', 'min', 'max', 'count', 'countDistinct'] as const);
  const r = rand();
  const arg: RAgg['arg'] = fn === 'count' && r < 0.3 ? 'rows' : (fn === 'count' || fn === 'countDistinct') && r < 0.6 ? 'k' : genRow(rand, 2);
  return { fn, arg, where: rand() < 0.5 ? genCond(rand, 2) : null };
};

const genGroup = (rand: () => number, depth: number, windows: boolean): G => {
  const r = rand();
  if (depth <= 0 || r < 0.4) return { t: 'agg', a: genAgg(rand) };
  if (r < 0.45) return { t: 'k', ...genNum(rand) };
  if (r < 0.65) return { t: 'bin', op: pick(rand, ['+', '-', '*', '/'] as const), l: genGroup(rand, depth - 1, windows), r: genGroup(rand, depth - 1, windows) };
  if (r < 0.75) return { t: rand() < 0.5 ? 'ratio' : 'pct', a: genGroup(rand, depth - 1, windows), b: genGroup(rand, depth - 1, windows) };
  if (r < 0.8) return { t: rand() < 0.5 ? 'neg' : 'abs', e: genGroup(rand, depth - 1, windows) };
  if (r < 0.85) return { t: 'round', e: genGroup(rand, depth - 1, windows), d: Math.floor(rand() * 4) };
  if (windows) return { t: 'win', fn: pick(rand, ['share', 'runningTotal', 'rank'] as const), e: genGroup(rand, depth - 1, false) };
  return { t: 'agg', a: genAgg(rand) };
};

// ---- the formula text ----

const textRow = (e: RNum): string => {
  switch (e.t) {
    case 'col':
      return e.c;
    case 'k':
      return e.text;
    case 'neg':
      return `-(${textRow(e.e)})`;
    case 'abs':
      return `abs(${textRow(e.e)})`;
    case 'round':
      return `round(${textRow(e.e)}, ${e.d})`;
    default:
      return `(${textRow(e.l)} ${e.op} ${textRow(e.r)})`;
  }
};

const textCond = (c: RCond): string => {
  switch (c.t) {
    case 'ncmp':
      return `${textRow(c.l)} ${c.op} ${textRow(c.r)}`;
    case 'tcmp':
      return `k ${c.op} "${c.v}"`;
    case 'tin':
      return `k in (${c.set.map((v) => `"${v}"`).join(', ')})`;
    case 'blank':
      return `${c.c} is ${c.not ? 'not ' : ''}blank`;
    case 'yes':
      return `f = "${c.v ? 'yes' : 'no'}"`;
    case 'not':
      return `not (${textCond(c.e)})`;
    default:
      return `(${textCond(c.l)}) ${c.t} (${textCond(c.r)})`;
  }
};

const textAgg = (a: RAgg): string => {
  const arg = a.arg === 'rows' ? 't' : a.arg === 'k' ? 'k' : textRow(a.arg);
  return `${a.fn}(${arg}${a.where === null ? '' : ` where ${textCond(a.where)}`})`;
};

const textGroup = (e: G): string => {
  switch (e.t) {
    case 'agg':
      return textAgg(e.a);
    case 'k':
      return e.text;
    case 'bin':
      return `(${textGroup(e.l)} ${e.op} ${textGroup(e.r)})`;
    case 'neg':
      return `-(${textGroup(e.e)})`;
    case 'abs':
      return `abs(${textGroup(e.e)})`;
    case 'round':
      return `round(${textGroup(e.e)}, ${e.d})`;
    case 'ratio':
      return `ratio(${textGroup(e.a)}, ${textGroup(e.b)})`;
    case 'pct':
      return `pctChange(${textGroup(e.a)}, ${textGroup(e.b)})`;
    default:
      return `${e.fn}(${textGroup(e.e)})`;
  }
};

const genRows = (rand: () => number, n: number): Row[] =>
  Array.from({ length: n }, () => ({
    k: rand() < 0.1 ? null : pick(rand, ['a', 'b', 'c', 'd', 'B']),
    x: rand() < 0.15 ? null : rand() < 0.2 ? Math.round(rand() * 1000) / 100 : Math.floor(rand() * 21) - 5,
    y: rand() < 0.1 ? null : Math.floor(rand() * 4) - 1,
    f: rand() < 0.1 ? null : rand() < 0.5,
  }));

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' });
const groupsOf = (rows: readonly Row[]): { keys: (string | null)[]; groups: Row[][] } => {
  const byKey = new Map<string | null, Row[]>();
  for (const row of rows) {
    const list = byKey.get(row.k) ?? [];
    list.push(row);
    byKey.set(row.k, list);
  }
  const keys = [...byKey.keys()].sort((a, b) => (a === null ? 1 : b === null ? -1 : collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)));
  return { keys, groups: keys.map((key) => byKey.get(key) ?? []) };
};

const close = (a: V, b: V): boolean => {
  if (a === null || b === null) return a === b;
  if (a === b) return true;
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
};

const SEEDS = 3000;

/** A random formula that fits the caps (a long one is drawn again; the caps have their own tests). */
const fitting = (rand: () => number, windows: boolean, skipped: { n: number }): { tree: G; text: string } => {
  for (;;) {
    const tree = genGroup(rand, 3, windows);
    const text = textGroup(tree);
    if (tryParseFormula(text).ok) return { tree, text };
    skipped.n += 1;
  }
};

test(`the engine agrees with a naive reference on ${SEEDS} seeded tables and formulas`, async () => {
  let compared = 0;
  let nas = 0;
  const skipped = { n: 0 };
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const rand = seeded(seed * 7919);
    // Most tables are small; some cross a chunk, so the chunked loops are compared too.
    const n = seed % 250 === 0 ? CHUNK + 1 + Math.floor(rand() * 300) : Math.floor(rand() * 40);
    const rows = genRows(rand, n);
    const table = makeTable('t', [
      { name: 'k', type: 'text' },
      { name: 'x', type: 'number' },
      { name: 'y', type: 'number' },
      { name: 'f', type: 'yesno' },
    ], rows.map((row): StoreValue[] => [row.k, row.x, row.y, row.f]));
    const { tree: whole, text } = fitting(rand, false, skipped);
    const got: Got = await one(text, [table]);
    const want = refEval(whole, [rows])[0] ?? null;
    assert.ok(close(got.value, want), `seed ${seed}: ${text}\n  engine ${got.value} (${got.reason ?? ''}), reference ${want}`);
    if (got.value === null) {
      nas += 1;
      assert.ok(got.reason !== null && got.reason.length > 0, `seed ${seed}: n/a without a reason`);
    }
    compared += 1;

    const { tree: per, text: perText } = fitting(rand, true, skipped);
    const engine = await grouped(perText, table, 'k');
    const reference = groupsOf(rows);
    assert.deepEqual(engine.keys, reference.keys, `seed ${seed}: group order`);
    const expected = refEval(per, reference.groups);
    engine.values.forEach((value, g) => {
      assert.ok(close(value.value, expected[g] ?? null), `seed ${seed} group ${String(reference.keys[g])}: ${perText}\n  engine ${value.value} (${value.reason ?? ''}), reference ${expected[g]}`);
      if (value.value === null) assert.ok(value.reason !== null, `seed ${seed}: n/a without a reason`);
    });
    compared += engine.values.length;
  }
  assert.ok(skipped.n < SEEDS / 5, `${skipped.n} formulas were over the caps`);
  assert.ok(compared > SEEDS * 2, `${compared} values compared`);
  assert.ok(nas > 10 && nas < SEEDS * 0.8, `${nas} whole-table values were n/a: the formulas reach both numbers and n/a`);
});
