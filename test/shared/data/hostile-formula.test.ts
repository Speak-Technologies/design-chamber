// Hostile formulas (documentation/specs/phase-4-data-technical.md AD-D6 "no eval, no Function"): agent-written text
// is parsed into a tree and walked, never turned into code. Every input below gets a plain sentence with its
// position, never a value read from a global, an object's prototype or a property named by the text; names that
// look like JavaScript (constructor, __proto__) are only ever column, dataset or formula names. And the engine's
// code, as written and as built, holds no eval, no Function and no regular expression made from text.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { bindMeasure } from '../../../src/shared/data/formula/bind.ts';
import { evaluate } from '../../../src/shared/data/formula/evaluate.ts';
import { tryParseFormula } from '../../../src/shared/data/formula/parse.ts';
import { Budget } from '../../../src/shared/data/query/budget.ts';
import { PageRun } from '../../../src/shared/data/query/page.ts';
import { allRows } from '../../../src/shared/data/query/table.ts';
import type { DataJson } from '../../../src/shared/data/types.ts';
import { makeTable, one, scopeFor } from './engine-helpers.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const orders = makeTable('orders', [
  { name: 'region', type: 'text' },
  { name: 'amount', type: 'number' },
], [['EU', 1], ['US', 2]], { title: 'Orders' });
const scope = scopeFor([orders], { formulas: { revenue: 'sum(amount)' } });

const HOSTILE: readonly string[] = [
  'constructor',
  'constructor.constructor',
  'constructor.constructor("return process")()',
  '__proto__',
  '__proto__.polluted',
  'sum(__proto__)',
  'sum(constructor)',
  'sum(prototype)',
  'process',
  'process.env',
  'process.mainModule',
  'globalThis',
  'globalThis.process',
  'this',
  'this.constructor',
  'window',
  'self',
  'require("fs")',
  'import("fs")',
  'eval("1")',
  'Function("return 1")()',
  'new Function("return 1")',
  'setTimeout(1)',
  'toString(amount)',
  'valueOf()',
  'hasOwnProperty("x")',
  'sum(amount).constructor',
  'sum(amount)[0]',
  'sum(amount)["constructor"]',
  'orders.constructor',
  'orders.__proto__',
  'orders.prototype',
  '__proto__.amount',
  'constructor.amount',
  '`constructor`.`prototype`',
  'sum(`__proto__`)',
  'sum(orders.`constructor`)',
  '`${process}`',
  '`${7*7}`',
  '"\\x41"',
  "'\\u0061'",
  '\\u0063onstructor',
  'cons\\u0074ructor',
  'sum(amount) ; process.exit()',
  '1;2',
  'a => a',
  '() => 1',
  'function(){}',
  'new Date()',
  'x = 1',
  '[1,2]',
  '{a:1}',
  'a ? b : c',
  'a || b',
  'a && b',
  '!a',
  'a ** 2',
  'a % 2',
  'a | 1',
  '"a" + "b"',
  'sum(amount) // comment',
  '/* x */ 1',
  '<script>alert(1)</script>',
  "'; DROP TABLE orders; --",
  'Object.keys(this)',
  'Reflect.ownKeys(globalThis)',
  'Symbol.iterator',
  'sum(amount) + Infinity',
  'NaN',
  '1e999',
  '0x10',
  'sum(amount where region = constructor)',
  'sum(amount where region in (constructor))',
  'sum(amount where process)',
  'sum(amount where region = "EU" or globalThis)',
  'round(sum(amount), 1000000)',
  'last(sum(amount), 99999999)',
  'sum(amount, amount, amount, amount, amount)',
  '"a".repeat(1e9)',
  'sum(amount where amount > 1 where amount > 2)',
  'sum\u200b(amount)',
  '\u0455um(amount)',
  'sum(amount)\u2028+1',
  'sum(\u0000amount)',
  '\ud800',
  `sum(${'a'.repeat(121)})`,
  '('.repeat(100),
  '1'.padEnd(501, ' '),
  'revenue.constructor',
  'revenue(1)',
];

/** A plain sentence (or two), with nothing of JavaScript's in it. */
const assertPlain = (input: string, message: string): void => {
  assert.ok(message.length > 0 && message.length <= 400, `${JSON.stringify(input)}: ${message}`);
  assert.match(message, /^[A-Za-z"`].*\.$/su, `${JSON.stringify(input)} answered: ${message}`);
  assert.doesNotMatch(message, /TypeError|ReferenceError|SyntaxError|undefined|\[object|=>|native code|at Object\.|\bnull\b/, `${JSON.stringify(input)} answered: ${message}`);
  // Nothing invisible or out of plain text is echoed back.
  assert.doesNotMatch(message, /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\ud800-\udfff]/u, `${JSON.stringify(input)} echoed a control character`);
};

describe('hostile formulas', () => {
  test(`at least 60 hostile inputs, each a plain error, none reaching a global`, async () => {
    assert.ok(HOSTILE.length >= 60, `${HOSTILE.length} inputs`);
    const protoBefore = Object.getOwnPropertyNames(Object.prototype).join(',');
    const globalsBefore = Object.getOwnPropertyNames(globalThis).length;
    for (const input of HOSTILE) {
      const parsed = tryParseFormula(input);
      const bound = bindMeasure(input, scope);
      assert.equal(bound.ok, false, `${JSON.stringify(input)} bound to a value`);
      if (!bound.ok) {
        assertPlain(input, bound.error.message);
        if (!parsed.ok) assert.equal(bound.error.message, parsed.error.message, 'a text that does not parse says the parser\'s sentence');
        if (bound.error.at > 0) assert.match(bound.error.message, new RegExp(`\\(character ${bound.error.at}\\)\\.`));
      }
    }
    assert.equal(Object.getOwnPropertyNames(Object.prototype).join(','), protoBefore, 'Object.prototype is untouched');
    assert.equal(Object.getOwnPropertyNames(globalThis).length, globalsBefore, 'no global was added');
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  test('each hostile input as a part measure gives the part an error state, and the page goes on', async () => {
    const definition = {
      schema: 'design-chamber/data@1',
      datasets: [{ id: 'orders', title: 'Orders', source: { kind: 'file', path: 'sources/orders.csv' }, columns: [{ name: 'region', type: 'text' }, { name: 'amount', type: 'number' }] }],
      formulas: [{ id: 'revenue', label: 'Revenue', explain: 'All amounts added up.', expr: 'sum(amount)' }],
      parts: [
        ...HOSTILE.map((expr, n) => ({ id: `h${n}`, kind: 'number', title: 'Hostile', value: { expr } })),
        { id: 'fine', kind: 'number', title: 'Fine', value: { formula: 'revenue' } },
      ],
    } as unknown as DataJson;
    const run = new PageRun({ definition, datasets: new Map([['orders', { ok: true, table: orders, asOf: null, stale: false }]]), filters: {}, view: 'dashboard', timeZone: 'UTC', locale: 'en-US' }, new Budget({ budgetMs: 60_000 }));
    for (const part of definition.parts ?? []) {
      const result = await run.runPart(part);
      if (part.id === 'fine') {
        assert.equal(result.state, 'ok');
        assert.equal(result.data?.kind === 'number' ? result.data.value : null, 3);
        continue;
      }
      assert.equal(result.state, 'error', `${part.id} was worked out`);
      assert.match(result.message ?? '', /^This number can't be worked out: /);
      assertPlain(part.id, result.message ?? '');
    }
  });

  test('names that look like JavaScript are only ever names', async () => {
    const odd = makeTable('__proto__', [
      { name: 'constructor', type: 'number' },
      { name: '__proto__', type: 'number' },
      { name: 'toString', type: 'text' },
      { name: 'hasOwnProperty', type: 'number' },
    ], [[1, 10, 'a', 100], [2, 20, 'b', 200]], { title: 'Odd' });
    // A computed key: a plain `__proto__:` in an object literal would set the prototype, not a key.
    const formulas = { constructor: 'sum(constructor)', ['__proto__']: 'sum(`__proto__`) + 1', valueOf: 'constructor * 2' };
    assert.deepEqual(await one('sum(constructor)', [odd], { formulas }), { value: 3, reason: null });
    assert.deepEqual(await one('sum(`__proto__`.`__proto__`)', [odd], { formulas }), { value: 30, reason: null });
    assert.deepEqual(await one('count(toString where toString = "a")', [odd], { formulas }), { value: 1, reason: null });
    assert.deepEqual(await one('sum(hasOwnProperty)', [odd], { formulas }), { value: 300, reason: null });
    assert.deepEqual(await one('__proto__', [odd], { formulas }), { value: 31, reason: null });
    assert.deepEqual(await one('valueOf', [odd], { formulas }), { value: 6, reason: null });
    assert.deepEqual(await one('count(`__proto__`)', [odd], { formulas }), { value: 2, reason: null }, 'count of a column called like the dataset counts that column');
    // A name in the formulas list that is not there is not found on a prototype either.
    const bound = bindMeasure('toString', scopeFor([odd], { formulas }));
    assert.equal(bound.ok, false);
  });

  test('a hostile input never throws out of the evaluator', async () => {
    const frames = new Map([['orders', { table: orders, sel: allRows(orders), gid: new Int32Array(2), groups: 1, partition: null }]]);
    for (const input of HOSTILE) {
      const bound = bindMeasure(input, scope);
      if (bound.ok) await evaluate(bound.bound.e, { frames, grouped: null, budget: new Budget() });
    }
  });
});

describe('no code from text', () => {
  const sources = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) out.push(...sources(full));
      else if (name.endsWith('.ts')) out.push(full);
    }
    return out;
  };
  const files = [...sources(path.join(ROOT, 'src/shared/data/formula')), ...sources(path.join(ROOT, 'src/shared/data/query')), ...sources(path.join(ROOT, 'src/service/data'))];
  /** What would turn text into code, or into a pattern. */
  const BANNED = /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|\bnew\s+RegExp\b|\bRegExp\s*\(|\bimport\s*\(|\bsetTimeout\s*\(\s*['"`]|\bwith\s*\(|\bvm\b\.|\brequire\s*\(/;

  test('the engine source holds no eval, no Function and no RegExp made at run time', () => {
    assert.ok(files.length >= 12, `${files.length} files`);
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      const found = BANNED.exec(code);
      assert.equal(found, null, `${path.relative(ROOT, file)} holds ${found?.[0] ?? ''}`);
    }
  });

  test('the engine as built holds no eval and no Function', async () => {
    const built = await build({
      entryPoints: [path.join(ROOT, 'src/service/data/engine.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      write: false,
      minify: false,
      logLevel: 'silent',
    });
    const code = built.outputFiles[0]?.text ?? '';
    assert.ok(code.length > 50_000, 'the bundle holds the engine');
    assert.doesNotMatch(code, /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/);
    // The only patterns made at run time are display-text's, from its own constant sources at load.
    const made = [...code.matchAll(/^.*\bRegExp\s*\(.*$/gm)].map((match) => match[0].trim());
    for (const line of made) assert.match(line, /^var INVISIBLE(_PATTERN)? = new RegExp\(`?\$?\{?INVISIBLE_SOURCE/, line);
  });

  test('the scan fails on a file that holds eval (the scan can fail)', () => {
    assert.match('const x = eval("1");', BANNED);
    assert.match('new Function("a", "return a")', BANNED);
    assert.match('const r = new RegExp(text);', BANNED);
  });
});
