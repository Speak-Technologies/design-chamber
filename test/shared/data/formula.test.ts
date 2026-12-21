// The formula language (documentation/specs/phase-4-data-technical.md AD-D6): the tokenizer, the parser and its caps,
// the binder's rules and the evaluator's numbers, n/a reasons and determinism.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DATA_FORMULA_DEPTH_MAX, DATA_FORMULA_MAX, DATA_FORMULA_NODES_MAX } from '../../../src/shared/limits.ts';
import { bindCondition, bindMeasure } from '../../../src/shared/data/formula/bind.ts';
import { CHUNK, NA_CHANGE, NA_DIVIDE, NA_EMPTY, NA_FAR_BACK, NA_HUGE, NA_TOTAL_ZERO, NA_WINDOW, naRowDivide } from '../../../src/shared/data/formula/evaluate.ts';
import { FormulaError, tokenize } from '../../../src/shared/data/formula/lex.ts';
import { FUNCTIONS, parseFormula, tryParseFormula, type Ast } from '../../../src/shared/data/formula/parse.ts';
import { dayOfInstant, zoneOffsetMs } from '../../../src/shared/data/formula/zone.ts';
import { daysFromCivil } from '../../../src/shared/data/read/values.ts';
import { grouped, makeTable, one, scopeFor } from './engine-helpers.ts';

const parseError = (text: string): FormulaError => {
  const result = tryParseFormula(text);
  if (result.ok) assert.fail(`"${text.slice(0, 60)}" parsed, but it should not`);
  return result.error;
};

const bindError = (expr: string, scope: Parameters<typeof bindMeasure>[1]): string => {
  const result = bindMeasure(expr, scope);
  if (result.ok) assert.fail(`"${expr}" bound, but it should not`);
  return result.error.message;
};

/** A compact text form of a tree, to check precedence. */
const show = (ast: Ast): string => {
  switch (ast.t) {
    case 'num':
      return ast.text;
    case 'str':
      return JSON.stringify(ast.v);
    case 'ref':
      return ast.qual === null ? ast.name : `${ast.qual}.${ast.name}`;
    case 'neg':
      return `(-${show(ast.e)})`;
    case 'not':
      return `(not ${show(ast.e)})`;
    case 'bin':
      return `(${show(ast.l)} ${ast.op} ${show(ast.r)})`;
    case 'cmp':
      return `(${show(ast.l)} ${ast.op} ${show(ast.r)})`;
    case 'and':
    case 'or':
      return `(${show(ast.l)} ${ast.t} ${show(ast.r)})`;
    case 'in':
      return `(${show(ast.e)} in [${ast.list.map(show).join(',')}])`;
    case 'blank':
      return `(${show(ast.e)} is${ast.not ? ' not' : ''} blank)`;
    case 'call':
      return `${ast.fn}(${ast.args.map((arg) => (arg.where === null ? show(arg.e) : `${show(arg.e)} where ${show(arg.where)}`)).join(', ')})`;
    default:
      return '?';
  }
};

const day = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return daysFromCivil(y as number, m as number, d as number);
};

const orders = makeTable(
  'orders',
  [
    { name: 'region', type: 'text' },
    { name: 'amount', type: 'money', currency: 'EUR' },
    { name: 'qty', type: 'number' },
    { name: 'paid', type: 'yesno' },
    { name: 'date', type: 'date' },
    { name: 'Order total', type: 'number' },
  ],
  [
    ['EU', 10, 1, true, day('2026-01-05'), 1],
    ['EU', 20, 2, false, day('2026-01-06'), 2],
    ['US', 5, 0, true, day('2026-01-12'), 3],
    ['US', null, 4, null, day('2026-01-13'), 4],
    ['APAC', 7, null, true, null, 5],
    [null, 3, 1, false, day('2026-02-01'), 6],
  ],
  { title: 'Orders' },
);

describe('tokenizer and parser', () => {
  test('precedence: or, and, not, compare, add, multiply, unary', () => {
    assert.equal(show(parseFormula('1 + 2 * 3 - -4 / 5')), '((1 + (2 * 3)) - ((-4) / 5))');
    assert.equal(show(parseFormula('a = 1 or b = 2 and not c = 3')), '((a = 1) or ((b = 2) and (not (c = 3))))');
    assert.equal(show(parseFormula('sum(amount where (region = "EU" or region = "US") and qty > 1)')), 'sum(amount where (((region = "EU") or (region = "US")) and (qty > 1)))');
    assert.equal(show(parseFormula('x in (1, -2, "a")')), '(x in [1,-2,"a"])');
    assert.equal(show(parseFormula('x is not blank')), '(x is not blank)');
    assert.equal(show(parseFormula('orders.amount + `Order total`')), '(orders.amount + Order total)');
    assert.equal(show(parseFormula('SUM(qty)')), 'sum(qty)');
  });

  test('numbers are read as written; a number running into a name is refused', () => {
    const ast = parseFormula('12.50');
    assert.equal(ast.t === 'num' ? ast.text : '', '12.50');
    assert.match(parseError('12abc').message, /A number runs into a name.*\(character 1\)\./);
    assert.match(parseError('1' + '0'.repeat(30)).message, /too long to read/);
  });

  test('every error is one plain sentence with the character it points at', () => {
    assert.equal(parseError('sum(amount').message, 'Expected a comma or a closing bracket after the values of sum but found the end of the formula (character 11).');
    assert.equal(parseError('1 + )').message, 'This closing bracket has no opening one (character 5).');
    assert.equal(parseError('a # b').message, 'Design Chamber can\'t read "#" in a formula (character 3).');
    assert.equal(parseError('"open').message, "A text in quotes isn't closed (character 1).");
    assert.equal(parseError('`open').message, "A name in backticks isn't closed (character 1).");
    assert.equal(parseError('').message, 'This formula is empty.');
    assert.equal(parseError('a < b < c').message, 'Compare two values at a time; join tests with "and" (character 7).');
    assert.equal(parseError('nope(1)').message, 'Design Chamber doesn\'t know a function called "nope" (character 1).');
    assert.equal(parseError('where').message, '"where" can\'t start a value; a column called where goes in backticks (character 1).');
  });

  test('a character outside printable ASCII is named by its code point, never echoed', () => {
    assert.equal(parseError('a \u202e b').message, "Design Chamber can't read U+202E in a formula (character 3).");
    assert.equal(parseError('\u0000').message, "Design Chamber can't read U+0000 in a formula (character 1).");
  });

  test('the text cap is checked before anything is read', () => {
    assert.ok(tokenize('1'.padEnd(DATA_FORMULA_MAX, ' ')).length > 0);
    const huge = 'a'.repeat(5_000_000);
    const started = performance.now();
    const error = parseError(huge);
    assert.ok(performance.now() - started < 20, 'a long text is refused at once, without scanning it');
    assert.equal(error.message, `This formula is longer than ${DATA_FORMULA_MAX} characters.`);
    assert.equal(parseError('1'.padEnd(DATA_FORMULA_MAX + 1, ' ')).at, 0);
  });

  test('the node cap stops the parser at the node past it', () => {
    // n numbers joined by "+" are 2n - 1 nodes, in a chain no deeper than n.
    const ok = Array.from({ length: 16 }, () => '1').join('+');
    assert.ok(tryParseFormula(ok).ok);
    // An "in" list is shallow: one node per value, so the node cap is what stops it.
    const terms = `x in(${Array.from({ length: 240 }, () => '1').join(',')})`;
    assert.ok(terms.length <= DATA_FORMULA_MAX);
    const error = parseError(terms);
    assert.match(error.message, new RegExp(`at most ${DATA_FORMULA_NODES_MAX} parts`));
    // It stopped at the node that crossed the cap, not at the end of the text.
    assert.ok(error.at > 0 && error.at < terms.length - 20, `stopped at ${error.at} of ${terms.length}`);
  });

  test('the depth cap is checked before the parser goes a level deeper', () => {
    const deep = (n: number): string => `${'('.repeat(n)}1${')'.repeat(n)}`;
    assert.ok(tryParseFormula(deep(DATA_FORMULA_DEPTH_MAX)).ok);
    const error = parseError(deep(DATA_FORMULA_DEPTH_MAX + 1));
    assert.match(error.message, new RegExp(`nested too deeply: at most ${DATA_FORMULA_DEPTH_MAX} levels \\(character ${DATA_FORMULA_DEPTH_MAX + 1}\\)`));
    // Unclosed brackets fail on depth, at the bracket past the cap, before reading the rest.
    assert.equal(parseError('('.repeat(200)).at, DATA_FORMULA_DEPTH_MAX + 1);
    assert.equal(parseError('-'.repeat(200) + '1').at, DATA_FORMULA_DEPTH_MAX + 1);
    assert.equal(parseError('not '.repeat(100) + 'a = 1').at, DATA_FORMULA_DEPTH_MAX * 4 + 1);
    assert.equal(parseError('abs('.repeat(60) + '1' + ')'.repeat(60)).at, DATA_FORMULA_DEPTH_MAX * 4 + 1);
    // Nesting still counts inside a chain: a bracket past the cap is refused wherever it sits.
    assert.match(parseError(`1 + ${deep(DATA_FORMULA_DEPTH_MAX + 1)}`).message, /nested too deeply/);
  });

  test('a flat chain of one level is not deep: the node cap is its only limit', async () => {
    const sum = (n: number, op = '+'): string => Array.from({ length: n }, () => '1').join(op);
    // 100 terms are 199 nodes, the longest chain under the node cap; it parses and evaluates.
    const longest = Math.floor((DATA_FORMULA_NODES_MAX + 1) / 2);
    assert.ok(tryParseFormula(sum(longest)).ok);
    assert.ok(tryParseFormula(sum(longest, '*')).ok);
    assert.ok(tryParseFormula(sum(longest / 2, ' or ').replace(/1/g, 'a = 1')).ok);
    assert.ok(tryParseFormula(`${sum(40, '+')} - 1 - 1`).ok);
    const rows = await one('count()', [orders]);
    assert.equal(typeof rows.value, 'number');
    assert.deepEqual(await one(Array.from({ length: 60 }, () => 'count()').join('+'), [orders]), { value: 60 * (rows.value as number), reason: null });
    // One more term crosses the node cap, not the depth cap.
    assert.match(parseError(sum(longest + 1)).message, new RegExp(`at most ${DATA_FORMULA_NODES_MAX} parts`));
    // A deep term in the middle of a chain still counts once the chain goes on: the minus signs nest 31 levels, the
    // chain makes 32 and the minus sign around it 33.
    assert.match(parseError(`-(1 + ${'-'.repeat(DATA_FORMULA_DEPTH_MAX - 2)}1 + 1 + 1)`).message, /nested too deeply/);
    assert.ok(tryParseFormula(`-(1 + ${'-'.repeat(DATA_FORMULA_DEPTH_MAX - 3)}1 + 1 + 1)`).ok);
    // A chain of brackets, each a level, is still deep.
    assert.match(parseError(`${'(1+'.repeat(DATA_FORMULA_DEPTH_MAX + 1)}1${')'.repeat(DATA_FORMULA_DEPTH_MAX + 1)}`).message, /nested too deeply/);
  });

  test('functions come from a fixed list held in a Map', () => {
    assert.ok(FUNCTIONS instanceof Map);
    assert.deepEqual([...FUNCTIONS.values()].sort(), ['abs', 'avg', 'count', 'countDistinct', 'first', 'last', 'max', 'median', 'min', 'pctChange', 'rank', 'ratio', 'round', 'runningTotal', 'share', 'sum']);
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf', 'eval', 'Function']) {
      assert.match(parseError(`${name}(1)`).message, /doesn't know a function called/);
    }
    // A name in backticks is never a function.
    assert.match(parseError('`sum`(1)').message, /doesn't know a function called "sum"/);
  });
});

describe('binder', () => {
  const scope = scopeFor([orders], { formulas: { revenue: 'sum(amount)', a: 'b + 1', b: 'c * 2', c: 'a', self: 'self' } });

  test('a bare column at group level says to wrap it', () => {
    assert.equal(bindError('amount', scope), 'Wrap "amount" in sum, avg, min, max or another function that adds rows up (character 1).');
    assert.match(bindError('amount + 1', scope), /Wrap "amount"/);
  });

  test('an unknown column names it and says how to write a name with a space', () => {
    assert.equal(bindError('sum(amt)', scope), 'There\'s no column called "amt" (character 5). A name with a space or a dash goes in backticks.');
    assert.ok(bindMeasure('sum(`Order total`)', scope).ok);
    assert.ok(bindMeasure('sum(orders.`order total`)', scope).ok, 'a column matches ignoring case when only one does');
  });

  test('formula references form a DAG; a cycle is named', () => {
    assert.match(bindError('a', scope), /This formula depends on itself: a → b → c → a/);
    assert.match(bindError('self', scope), /This formula depends on itself: self → self/);
    const ok = bindMeasure('revenue / 2', scope);
    assert.ok(ok.ok && ok.bound.formulas.includes('revenue'));
  });

  test('count(dataset) counts rows; one aggregate reads one dataset', () => {
    const other = makeTable('people', [{ name: 'age', type: 'number' }], [[1]]);
    const two = scopeFor([orders, other]);
    assert.ok(bindMeasure('count(orders)', two).ok);
    assert.match(bindError('sum(orders.amount where people.age > 1)', two), /reads one dataset at a time, but this one names "orders" and "people"/);
    assert.match(bindError('orders', two), /"orders" is a dataset; count its rows with count\(orders\)/);
  });

  test('types: text needs quotes, dates compare with dates, sum of a date is refused', () => {
    assert.match(bindError('sum(amount where region = 1)', scope), /"region" holds text, so put the value in quotes/);
    assert.match(bindError('sum(amount where date > 3)', scope), /Compare a date with a date in quotes/);
    assert.match(bindError('sum(amount where date > "Jan 5")', scope), /Write a date as "2026-12-07"/);
    assert.match(bindError('sum(date)', scope), /sum needs numbers, but this column holds dates/);
    assert.match(bindError('sum(region)', scope), /sum needs numbers, but "region" holds text/);
    assert.match(bindError('sum(amount where paid = "maybe")', scope), /Compare a yes\/no column with "yes" or "no"/);
    assert.match(bindError('"text"', scope), /Text in quotes can only be compared after "where"/);
    assert.match(bindError('sum(amount) > 1', scope), /A yes\/no test can only be used after "where"/);
  });

  test('units: money keeps its currency, avg of yes/no is a percent, share is a percent', () => {
    const unit = (expr: string): unknown => {
      const bound = bindMeasure(expr, scope);
      return bound.ok ? bound.bound.unit : bound.error.message;
    };
    assert.deepEqual(unit('sum(amount)'), { kind: 'money', currency: 'EUR' });
    assert.deepEqual(unit('sum(amount) / 2'), { kind: 'money', currency: 'EUR' });
    assert.deepEqual(unit('sum(amount) / sum(amount)'), { kind: 'number' });
    assert.deepEqual(unit('avg(paid)'), { kind: 'percent' });
    assert.deepEqual(unit('share(amount)'), { kind: 'percent' });
    assert.deepEqual(unit('count(region)'), { kind: 'number' });
    assert.deepEqual(unit('max(date)'), { kind: 'date' });
  });

  test('two currencies meeting give n/a with the reason, never a sum', async () => {
    const mixed = makeTable('m', [{ name: 'eur', type: 'money', currency: 'EUR' }, { name: 'usd', type: 'money', currency: 'USD' }], [[1, 2]]);
    const got = await one('sum(eur) + sum(usd)', [mixed]);
    assert.equal(got.value, null);
    assert.match(got.reason ?? '', /different currencies \(EUR and USD\)/);
    const rowLevel = await one('sum(eur + usd)', [mixed]);
    assert.equal(rowLevel.value, null);
    assert.match(rowLevel.reason ?? '', /different currencies/);
  });

  test('a date in quotes against a date and time column is that day in the zone', () => {
    const times = makeTable('t', [{ name: 'at', type: 'datetime' }], [[0]]);
    const bound = bindCondition('at >= "2026-03-29"', scopeFor([times], { timeZone: 'Europe/London' }));
    assert.ok(bound.ok);
    const c = bound.cond;
    assert.ok(c.t === 'ncmp' && c.r.t === 'k');
    // Midnight in London on 29 March 2026 is still UTC+0 (the clocks change at 01:00 UTC).
    assert.equal(c.t === 'ncmp' && c.r.t === 'k' ? c.r.v : null, Date.UTC(2026, 2, 29));
    const summer = bindCondition('at >= "2026-07-01"', scopeFor([times], { timeZone: 'Europe/London' }));
    assert.ok(summer.ok && summer.cond.t === 'ncmp' && summer.cond.r.t === 'k');
    assert.equal(summer.ok && summer.cond.t === 'ncmp' && summer.cond.r.t === 'k' ? summer.cond.r.v : null, Date.UTC(2026, 6, 1) - 3_600_000);
  });

  test('zones: offsets and civil days follow the zone', () => {
    assert.equal(zoneOffsetMs(Date.UTC(2026, 6, 1, 12), 'Europe/London'), 3_600_000);
    assert.equal(zoneOffsetMs(Date.UTC(2026, 0, 1, 12), 'America/New_York'), -5 * 3_600_000);
    assert.equal(dayOfInstant(Date.UTC(2026, 6, 1, 23, 30), 'Europe/London'), day('2026-07-02'));
    assert.equal(dayOfInstant(Date.UTC(2026, 6, 1, 23, 30), 'UTC'), day('2026-07-01'));
  });
});

describe('evaluator', () => {
  test('aggregates skip missing values', async () => {
    assert.deepEqual(await one('sum(amount)', [orders]), { value: 45, reason: null });
    assert.deepEqual(await one('count(amount)', [orders]), { value: 5, reason: null });
    assert.deepEqual(await one('count(orders)', [orders]), { value: 6, reason: null });
    assert.deepEqual(await one('count()', [orders]), { value: 6, reason: null });
    assert.deepEqual(await one('avg(qty)', [orders]), { value: 8 / 5, reason: null });
    assert.deepEqual(await one('median(amount)', [orders]), { value: 7, reason: null });
    assert.deepEqual(await one('median(qty)', [orders]), { value: 1, reason: null });
    assert.deepEqual(await one('min(amount)', [orders]), { value: 3, reason: null });
    assert.deepEqual(await one('max(date)', [orders]), { value: day('2026-02-01'), reason: null });
    assert.deepEqual(await one('countDistinct(region)', [orders]), { value: 3, reason: null });
    assert.deepEqual(await one('count(region)', [orders]), { value: 5, reason: null });
    assert.deepEqual(await one('avg(paid)', [orders]), { value: 3 / 5, reason: null });
  });

  test('where: text, numbers, in, blank, not, or, dates', async () => {
    assert.equal((await one('sum(amount where region = "EU")', [orders])).value, 30);
    assert.equal((await one('sum(amount where region != "EU")', [orders])).value, 12, 'a blank region fails every comparison, != too');
    assert.equal((await one('sum(amount where region in ("US", "APAC"))', [orders])).value, 12);
    assert.equal((await one('count(orders where region is blank)', [orders])).value, 1);
    assert.equal((await one('count(orders where amount is not blank)', [orders])).value, 5);
    assert.equal((await one('sum(amount where not region = "EU")', [orders])).value, 15, '"not" turns a failed test round, so a blank region counts');
    assert.equal((await one('sum(amount where qty >= 2 or paid = "no")', [orders])).value, 23);
    assert.equal((await one('sum(amount where date >= "2026-01-12" and date < "2026-02-01")', [orders])).value, 5);
    assert.equal((await one('sum(amount where qty in (0, 1))', [orders])).value, 18);
    assert.equal((await one('sum(amount where region = "nowhere")', [orders])).reason, NA_EMPTY);
    assert.equal((await one('count(orders where region = "nowhere")', [orders])).value, 0);
  });

  test('division by zero is n/a with a reason, never 0 and never a throw', async () => {
    assert.deepEqual(await one('sum(amount) / 0', [orders]), { value: null, reason: NA_DIVIDE });
    assert.deepEqual(await one('ratio(sum(amount), sum(qty where qty = 0))', [orders]), { value: null, reason: NA_DIVIDE });
    assert.deepEqual(await one('sum(amount / qty)', [orders]), { value: null, reason: naRowDivide(1) });
    assert.deepEqual(await one('sum(amount / qty where qty > 0)', [orders]), { value: 10 + 10 + 3, reason: null });
    assert.deepEqual(await one('pctChange(sum(amount), count(orders where qty > 100))', [orders]), { value: null, reason: NA_CHANGE });
    assert.deepEqual(await one('pctChange(sum(amount), 30)', [orders]), { value: 0.5, reason: null });
  });

  test('missing values: an empty sum is n/a, and n/a passes through arithmetic', async () => {
    const empty = makeTable('e', [{ name: 'x', type: 'number' }], [[null], [null]]);
    assert.deepEqual(await one('sum(x)', [empty]), { value: null, reason: NA_EMPTY });
    assert.deepEqual(await one('sum(x) + 1', [empty]), { value: null, reason: NA_EMPTY });
    assert.deepEqual(await one('count(x)', [empty]), { value: 0, reason: null });
    assert.deepEqual(await one('avg(x)', [empty]), { value: null, reason: NA_EMPTY });
    assert.deepEqual(await one('median(x)', [empty]), { value: null, reason: NA_EMPTY });
    assert.deepEqual(await one('max(x)', [empty]), { value: null, reason: NA_EMPTY });
    const none = makeTable('none', [{ name: 'x', type: 'number' }], []);
    assert.deepEqual(await one('sum(x)', [none]), { value: null, reason: NA_EMPTY });
    assert.deepEqual(await one('count(none)', [none]), { value: 0, reason: null });
  });

  test('a number too large to show is n/a', async () => {
    const big = makeTable('b', [{ name: 'x', type: 'number' }], [[1e308], [1e308]]);
    assert.deepEqual(await one('sum(x) * 10', [big]), { value: null, reason: NA_HUGE });
    assert.deepEqual(await one('sum(x)', [big]), { value: null, reason: NA_HUGE });
  });

  test('round and abs', async () => {
    assert.equal((await one('round(sum(amount) / 7, 2)', [orders])).value, 6.43);
    assert.equal((await one('round(-2.5)', [orders])).value, -3, 'half away from zero');
    assert.equal((await one('abs(0 - sum(amount))', [orders])).value, 45);
    assert.equal((await one('sum(round(amount / 4))', [orders])).value, 3 + 5 + 1 + 2 + 1);
  });

  test('window functions run over ordered groups', async () => {
    const byRegion = await grouped('sum(amount)', orders, 'region');
    assert.deepEqual(byRegion.keys, ['APAC', 'EU', 'US', null]);
    assert.deepEqual(byRegion.values.map((v) => v.value), [7, 30, 5, 3]);
    assert.deepEqual((await grouped('share(amount)', orders, 'region')).values.map((v) => v.value), [7 / 45, 30 / 45, 5 / 45, 3 / 45]);
    assert.deepEqual((await grouped('runningTotal(amount)', orders, 'region')).values.map((v) => v.value), [7, 37, 42, 45]);
    assert.deepEqual((await grouped('rank(count(orders))', orders, 'region')).values.map((v) => v.value), [3, 1, 1, 3]);
    assert.deepEqual((await grouped('last(amount)', orders, 'region')).values.map((v) => v.value), [3, 3, 3, 3]);
    assert.deepEqual((await grouped('last(amount, 1)', orders, 'region')).values.map((v) => v.value), [5, 5, 5, 5]);
    assert.deepEqual((await grouped('first(amount, 1)', orders, 'region')).values.map((v) => v.value), [30, 30, 30, 30]);
    assert.deepEqual((await grouped('last(amount, 9)', orders, 'region')).values.map((v) => v.reason), [NA_FAR_BACK, NA_FAR_BACK, NA_FAR_BACK, NA_FAR_BACK]);
    assert.deepEqual((await grouped('share(sum(amount where qty > 99))', orders, 'region')).values.map((v) => v.value), [null, null, null, null]);
    const zero = makeTable('z', [{ name: 'k', type: 'text' }, { name: 'x', type: 'number' }], [['a', 1], ['b', -1]]);
    assert.deepEqual((await grouped('share(x)', zero, 'k')).values.map((v) => v.reason), [NA_TOTAL_ZERO, NA_TOTAL_ZERO]);
    // Without groups there is nothing to run over.
    assert.deepEqual(await one('runningTotal(amount)', [orders]), { value: null, reason: NA_WINDOW });
  });

  test('results do not depend on how rows fall into chunks, and are the same every time', async () => {
    const rows: [string, number | null][] = [];
    for (let i = 0; i < CHUNK * 3 + 17; i += 1) rows.push([`k${i % 7}`, i % 11 === 0 ? null : (i * 37) % 101]);
    const table = makeTable('big', [{ name: 'k', type: 'text' }, { name: 'x', type: 'number' }], rows);
    let expected = 0;
    let n = 0;
    for (const [, x] of rows) if (x !== null) {
      expected += x;
      n += 1;
    }
    assert.equal((await one('sum(x)', [table])).value, expected);
    assert.equal((await one('count(x)', [table])).value, n);
    const first = await grouped('round(avg(x), 6) + share(x) + rank(sum(x)) + median(x)', table, 'k');
    const second = await grouped('round(avg(x), 6) + share(x) + rank(sum(x)) + median(x)', table, 'k');
    assert.deepEqual(first.values, second.values);
    assert.deepEqual(first.keys, ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6']);
  });
});
