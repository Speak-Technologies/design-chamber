// The query layer (documentation/specs/phase-4-data-technical.md AD-D3, AD-D7, AD-D12, AD-D14): each part's result
// under the caps, filters checked against their rules, calc datasets, part isolation, the read-aloud script, and
// tracing, whose rows must be exactly the rows behind the number.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../src/shared/api.ts';
import { DATA_CHART_POINTS_MAX, DATA_DONUT_SLICES_MAX, DATA_SERIES_MAX, DATA_SHOW_ROWS_MAX, DATA_TABLE_PAGE_ROWS } from '../../../src/shared/limits.ts';
import type { StoreValue } from '../../../src/shared/data/columns.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { NA_DIVIDE } from '../../../src/shared/data/formula/evaluate.ts';
import { Budget, BUDGET_SENTENCE, BudgetSpent } from '../../../src/shared/data/query/budget.ts';
import { checkFilterValue, FILTER_REFUSED } from '../../../src/shared/data/query/filters.ts';
import { bucketStart } from '../../../src/shared/data/query/group.ts';
import { NO_DATA, NO_ROWS, PageRun, partsToRun, TOO_MANY_POINTS, type LoadedDataset, type PageInput } from '../../../src/shared/data/query/page.ts';
import { parseInlineText } from '../../../src/shared/data/query/text.ts';
import type { DataTable } from '../../../src/shared/data/query/table.ts';
import { daysFromCivil, isoOfDay } from '../../../src/shared/data/read/values.ts';
import type { DonutResult, NumberResult, SeriesResult, TableResult, TextResult } from '../../../src/shared/data/result.ts';
import type { DataJson, Filter, FilterValue } from '../../../src/shared/data/types.ts';
import { makeTable } from './engine-helpers.ts';
import { seeded } from './read-helpers.ts';

const day = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return daysFromCivil(y as number, m as number, d as number);
};

const def = (json: Record<string, unknown>): DataJson => {
  const parsed = parseDataJson(JSON.stringify({ schema: 'design-chamber/data@1', ...json }));
  if (parsed.definition === null) assert.fail(`data.json was refused: ${parsed.warnings.map((w) => w.message).join(' ')}`);
  assert.deepEqual(parsed.warnings.map((w) => w.message), [], 'the test page is a clean data.json');
  return parsed.definition;
};

const ORDER_COLUMNS = [
  { name: 'date', type: 'date' },
  { name: 'region', type: 'text' },
  { name: 'plan', type: 'text' },
  { name: 'amount', type: 'money', currency: 'EUR' },
  { name: 'qty', type: 'number' },
  { name: 'paid', type: 'yesno' },
] as const;

type OrderRow = [number | null, string | null, string, number | null, number, boolean];

const orderRows = (n: number, seed = 1): OrderRow[] => {
  const rand = seeded(seed);
  return Array.from({ length: n }, (_, i): OrderRow => [
    i % 17 === 0 ? null : day('2026-01-05') + Math.floor(rand() * 90),
    i % 23 === 0 ? null : (['EU', 'US', 'APAC', 'LATAM'][Math.floor(rand() * 4)] as string),
    ['free', 'pro', 'team'][i % 3] as string,
    i % 19 === 0 ? null : Math.round(rand() * 10_000) / 100,
    Math.floor(rand() * 5),
    rand() < 0.7,
  ]);
};

const ordersTable = (rows: OrderRow[]): DataTable => makeTable('orders', ORDER_COLUMNS.map((c) => ({ ...c })), rows as StoreValue[][], { title: 'Orders', hash: `orders:${rows.length}` });

const ordersDataset = { id: 'orders', title: 'Orders', source: { kind: 'file', path: 'sources/orders.csv' }, columns: ORDER_COLUMNS };

const loaded = (table: DataTable): LoadedDataset => ({ ok: true, table, asOf: null, stale: false });

const runOf = (definition: DataJson, tables: Record<string, LoadedDataset>, more: Partial<PageInput> = {}, budget = new Budget({ budgetMs: 60_000 })): PageRun =>
  new PageRun({ definition, datasets: new Map(Object.entries(tables)), filters: {}, view: 'dashboard', timeZone: 'UTC', locale: 'en-US', ...more }, budget);

const runAll = async (run: PageRun): Promise<Map<string, PartResult>> => {
  const out = new Map<string, PartResult>();
  for (const part of run.input.definition.parts ?? []) {
    const { datasets: _d, ...result } = await run.runPart(part);
    out.set(part.id, result);
  }
  return out;
};

const ROWS = orderRows(1200);
const TABLE = ordersTable(ROWS);

const sumOf = (rows: OrderRow[], keep: (row: OrderRow) => boolean): number => rows.filter(keep).reduce((s, r) => s + (r[3] ?? 0), 0);

describe('parts', () => {
  const page = def({
    datasets: [ordersDataset],
    formulas: [
      { id: 'revenue', label: 'Revenue', explain: 'Every amount added up.', expr: 'sum(amount)', format: 'money' },
      { id: 'paid-share', label: 'Paid', explain: 'Share of orders paid.', expr: 'avg(paid)' },
      { id: 'last-month', label: 'Last month', explain: 'Revenue of the month before the last one.', expr: 'last(revenue, 1)' },
    ],
    parts: [
      { id: 'rev', kind: 'number', title: 'Revenue', value: { formula: 'revenue' }, compare: { value: { formula: 'last-month' }, label: 'vs last month', goodWhen: 'up' }, target: { expr: 'sum(amount) * 2' }, sparkline: { dataset: 'orders', x: { column: 'date', bucket: 'month' }, y: { formula: 'revenue' } }, summary: 'Paid {{paid-share:percent}}.' },
      { id: 'by-month', kind: 'bar', title: 'By month', dataset: 'orders', x: { column: 'date', bucket: 'month' }, y: [{ measure: { formula: 'revenue' } }], series: { column: 'region' }, summary: 'Revenue {{revenue}}.' },
      { id: 'plans', kind: 'donut', title: 'Plans', dataset: 'orders', slice: { column: 'plan' }, value: { expr: 'count(orders)' }, summary: 'Orders by plan.' },
      { id: 'top', kind: 'table', title: 'Top regions', dataset: 'orders', columns: [{ column: 'region' }, { measure: { formula: 'revenue' }, label: 'Revenue' }, { measure: { expr: 'share(revenue)' }, label: 'Share' }], sort: { by: 'Revenue', dir: 'desc' } },
      { id: 'raw', kind: 'table', title: 'All orders', dataset: 'orders', columns: [{ column: 'date' }, { column: 'amount' }], sort: { by: 'amount', dir: 'desc' } },
      { id: 'words', kind: 'text', text: '**Revenue** is {{revenue}}.\nSee [the docs](https://example.com).' },
      { id: 'broken', kind: 'number', title: 'Broken', value: { expr: 'sum(nope)' } },
      { id: 'divided', kind: 'number', title: 'Divided', value: { expr: 'sum(amount) / 0' } },
    ],
  });

  test('a number with compare, target, sparkline and a filled summary', async () => {
    const results = await runAll(runOf(page, { orders: loaded(TABLE) }));
    const rev = results.get('rev');
    assert.equal(rev?.state, 'ok');
    const data = rev?.data as NumberResult;
    const total = sumOf(ROWS, () => true);
    assert.ok(Math.abs((data.value ?? 0) - total) < 1e-6);
    assert.deepEqual(data.format, { type: 'money', currency: 'EUR', as: 'money' });
    assert.ok(Math.abs((data.target?.value ?? 0) - total * 2) < 1e-6);
    // Months Jan to Apr, plus the blank dates' group, last.
    const months = [1, 2, 3, 4].map((m) => sumOf(ROWS, (r) => r[0] !== null && isoOfDay(r[0]).startsWith(`2026-0${m}`)));
    const blank = sumOf(ROWS, (r) => r[0] === null);
    assert.deepEqual(data.sparkline?.values.map((v) => Math.round((v ?? 0) * 100)), [...months, blank].map((v) => Math.round(v * 100)));
    // last(revenue, 1) over the sparkline's groups is the group before the last one.
    assert.equal(Math.round((data.compare?.value ?? 0) * 100), Math.round((months[3] ?? 0) * 100));
    assert.match(data.summary ?? '', /^Paid \d+(\.\d+)?%\.$/);
  });

  test('a chart: x in order, one series per region, gaps null, no notes under the cap', async () => {
    const data = (await runAll(runOf(page, { orders: loaded(TABLE) }))).get('by-month')?.data as SeriesResult;
    assert.equal(data.kind, 'chart');
    assert.deepEqual(data.x.values, [day('2026-01-01'), day('2026-02-01'), day('2026-03-01'), day('2026-04-01'), null]);
    assert.deepEqual(data.series.map((s) => s.name), ['APAC', 'EU', 'LATAM', 'US', 'Blank']);
    const eu = data.series.find((s) => s.name === 'EU');
    assert.equal(Math.round((eu?.values[1] ?? 0) * 100), Math.round(sumOf(ROWS, (r) => r[1] === 'EU' && r[0] !== null && isoOfDay(r[0]).startsWith('2026-02')) * 100));
    assert.equal(data.notes, undefined);
    assert.match(data.summary ?? '', /^Revenue €[\d,]+\.\d\d\.$/);
  });

  test('a donut: biggest first', async () => {
    const data = (await runAll(runOf(page, { orders: loaded(TABLE) }))).get('plans')?.data as DonutResult;
    assert.deepEqual(data.slices, [{ label: 'free', value: 400 }, { label: 'pro', value: 400 }, { label: 'team', value: 400 }]);
    assert.equal(data.other, null);
  });

  test('tables: grouped with a measure and a share, sorted; raw rows one page, sorted, with ids', async () => {
    const results = await runAll(runOf(page, { orders: loaded(TABLE) }));
    const top = results.get('top')?.data as TableResult;
    assert.deepEqual(top.columns.map((c) => c.name), ['region', 'Revenue', 'Share']);
    const revenues = top.rows.map((row) => row.cells[1] as number);
    assert.deepEqual(revenues, [...revenues].sort((a, b) => b - a));
    assert.ok(Math.abs(top.rows.reduce((s, row) => s + (row.cells[2] as number), 0) - 1) < 1e-9, 'shares add up to 1');
    assert.equal(top.total, 5);
    assert.ok(top.rows.every((row) => /^g\d+$/.test(row.id)));
    const raw = results.get('raw')?.data as TableResult;
    assert.equal(raw.rows.length, DATA_TABLE_PAGE_ROWS);
    assert.equal(raw.total, ROWS.length);
    const amounts = raw.rows.map((row) => row.cells[1]);
    const expected = ROWS.map((r) => r[3]).filter((v): v is number => v !== null).sort((a, b) => b - a).slice(0, DATA_TABLE_PAGE_ROWS);
    assert.deepEqual(amounts, expected);
    for (const row of raw.rows) assert.equal(ROWS[Number(row.id.slice(1))]?.[3], row.cells[1], `${row.id} is the row it names`);
    assert.equal(raw.editable, false);
  });

  test('a text part: nodes, never markup, values with refs', async () => {
    const data = (await runAll(runOf(page, { orders: loaded(TABLE) }))).get('words')?.data as TextResult;
    assert.equal(data.nodes[0]?.t, 'text');
    assert.equal(data.nodes[0]?.t === 'text' && data.nodes[0].bold, true);
    const value = data.nodes.find((node) => node.t === 'value');
    assert.ok(value?.t === 'value' && Math.abs((value.value ?? 0) - sumOf(ROWS, () => true)) < 1e-6);
    assert.deepEqual(value?.t === 'value' ? value.ref : null, { part: 'words', slot: 'value', key: { column: 'revenue' } });
    assert.ok(data.nodes.some((node) => node.t === 'break'));
    assert.ok(data.nodes.some((node) => node.t === 'link' && node.href === 'https://example.com'));
    assert.deepEqual(parseInlineText('<b>x</b> [a](javascript:alert(1))').filter((node) => node.t === 'link'), [], 'only http, https and mailto links');
  });

  test('one part that fails never fails the page', async () => {
    const results = await runAll(runOf(page, { orders: loaded(TABLE) }));
    assert.deepEqual({ state: results.get('broken')?.state, message: results.get('broken')?.message }, { state: 'error', message: 'This number can\'t be worked out: there\'s no column called "nope" (character 5). A name with a space or a dash goes in backticks.' });
    const divided = results.get('divided');
    assert.equal(divided?.state, 'ok', 'n/a is a value, not a part error');
    assert.equal((divided?.data as NumberResult).value, null);
    assert.equal([...results.values()].filter((r) => r.state === 'ok').length, 7);
    const run = runOf(page, { orders: loaded(TABLE) });
    const formulas = await run.formulas();
    assert.deepEqual(formulas.map((f) => f.id), ['revenue', 'paid-share', 'last-month']);
    assert.equal(formulas[2]?.value, null, 'a window function needs groups');
  });

  test('a dataset that could not load: every part that reads it says why', async () => {
    const results = await runAll(runOf(page, { orders: { ok: false, message: "the file isn't there." } }));
    for (const id of ['rev', 'by-month', 'plans', 'top', 'raw']) {
      assert.deepEqual({ state: results.get(id)?.state, message: results.get(id)?.message }, { state: 'empty', message: "Couldn't load Orders: the file isn't there." }, id);
    }
    const empty = await runAll(runOf(page, { orders: loaded(ordersTable([])) }));
    assert.equal(empty.get('by-month')?.message, NO_DATA);
  });

  test('results are the same on every run', async () => {
    const a = await runAll(runOf(page, { orders: loaded(TABLE) }));
    const b = await runAll(runOf(page, { orders: loaded(ordersTable(orderRows(1200))) }));
    assert.deepEqual([...a.entries()], [...b.entries()]);
  });
});

describe('caps', () => {
  test('more than 12 series: the biggest 12 by total, in key order, and a note', async () => {
    const rows: StoreValue[][] = [];
    for (let s = 0; s < 20; s += 1) for (let x = 0; x < 3; x += 1) rows.push([`s${String(s).padStart(2, '0')}`, x, s + 1]);
    const table = makeTable('t', [{ name: 's', type: 'text' }, { name: 'x', type: 'number' }, { name: 'v', type: 'number' }], rows);
    const page = def({
      datasets: [{ id: 't', title: 'T', source: { kind: 'file', path: 'sources/t.csv' }, columns: [{ name: 's', type: 'text' }, { name: 'x', type: 'number' }, { name: 'v', type: 'number' }] }],
      parts: [{ id: 'c', kind: 'line', title: 'C', dataset: 't', x: { column: 'x' }, y: [{ measure: { expr: 'sum(v)' } }], series: { column: 's' }, summary: 'Lines.' }],
    });
    const data = (await runAll(runOf(page, { t: loaded(table) }))).get('c')?.data as SeriesResult;
    assert.equal(data.series.length, DATA_SERIES_MAX);
    assert.deepEqual(data.series.map((s) => s.name), Array.from({ length: 12 }, (_, i) => `s${String(i + 8).padStart(2, '0')}`));
    assert.deepEqual(data.notes, ['Showing 12 of 20 series. Ask the agent to group the rest.']);
  });

  test('more points than a chart may draw: the part says so and the page goes on', async () => {
    const rows: StoreValue[][] = Array.from({ length: DATA_CHART_POINTS_MAX + 1 }, (_, i) => [i, 1]);
    const table = makeTable('t', [{ name: 'x', type: 'number' }, { name: 'v', type: 'number' }], rows);
    const page = def({
      datasets: [{ id: 't', title: 'T', source: { kind: 'file', path: 'sources/t.csv' }, columns: [{ name: 'x', type: 'number' }, { name: 'v', type: 'number' }] }],
      parts: [
        { id: 'c', kind: 'line', title: 'C', dataset: 't', x: { column: 'x' }, y: [{ measure: { expr: 'sum(v)' } }], summary: 'Line.' },
        { id: 'n', kind: 'number', title: 'N', value: { expr: 'count(t)' } },
      ],
    });
    const results = await runAll(runOf(page, { t: loaded(table) }));
    assert.deepEqual({ state: results.get('c')?.state, message: results.get('c')?.message }, { state: 'too-many', message: TOO_MANY_POINTS });
    assert.equal((results.get('n')?.data as NumberResult).value, DATA_CHART_POINTS_MAX + 1);
  });

  test('more than 12 slices: 12 and Other', async () => {
    const rows: StoreValue[][] = Array.from({ length: 30 }, (_, i) => [`p${i}`, i + 1]);
    const table = makeTable('t', [{ name: 'p', type: 'text' }, { name: 'v', type: 'number' }], rows);
    const page = def({
      datasets: [{ id: 't', title: 'T', source: { kind: 'file', path: 'sources/t.csv' }, columns: [{ name: 'p', type: 'text' }, { name: 'v', type: 'number' }] }],
      parts: [{ id: 'd', kind: 'donut', title: 'D', dataset: 't', slice: { column: 'p' }, value: { expr: 'sum(v)' }, summary: 'Slices.' }],
    });
    const data = (await runAll(runOf(page, { t: loaded(table) }))).get('d')?.data as DonutResult;
    assert.equal(data.slices.length, DATA_DONUT_SLICES_MAX);
    assert.deepEqual(data.slices.map((s) => s.value), Array.from({ length: 12 }, (_, i) => 30 - i));
    assert.equal(data.other, (18 * 19) / 2);
  });

  test('the budget: a spent budget stops the run with BudgetSpent', async () => {
    // A clock that moves 5 ms each time it is read: the budget runs out part way through the rows.
    let now = 0;
    const budget = new Budget({ budgetMs: 20, now: () => (now += 5) });
    const page = def({ datasets: [ordersDataset], parts: [{ id: 'n', kind: 'number', title: 'N', value: { expr: 'sum(amount)' } }] });
    const big = ordersTable(orderRows(40_000));
    const run = runOf(page, { orders: loaded(big) }, {}, budget);
    await assert.rejects(run.runPart(page.parts?.[0] as NonNullable<DataJson['parts']>[number]), (error: unknown) => error instanceof BudgetSpent && error.message === BUDGET_SENTENCE);
  });
});

describe('filters', () => {
  const filters = [
    { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'EU' },
    { id: 'plans', label: 'Plans', kind: 'multi', target: [{ dataset: 'orders', column: 'plan' }], rule: { values: ['free', 'pro', 'team'] } },
    { id: 'when', label: 'Date', kind: 'date-range', target: [{ dataset: 'orders', column: 'date' }], rule: { from: '2026-01-01', to: '2026-12-31' } },
    { id: 'find', label: 'Find', kind: 'search', target: [{ dataset: 'orders', column: 'region' }], rule: { maxLength: 20 } },
  ];
  const page = def({
    datasets: [ordersDataset],
    filters,
    parts: [{ id: 'n', kind: 'number', title: 'Orders', value: { expr: 'count(orders)' } }, { id: 's', kind: 'number', title: 'Revenue', value: { expr: 'sum(amount)' } }],
    story: [{ id: 'step', title: 'US only', text: 'The US.', parts: ['n'], filters: { region: 'US' } }],
  });
  const count = async (given: Record<string, FilterValue>, more: Partial<PageInput> = {}): Promise<{ n: number | null; rejected: unknown[] }> => {
    const run = runOf(page, { orders: loaded(TABLE) }, { filters: given, ...more });
    const result = await run.runPart(page.parts?.[0] as NonNullable<DataJson['parts']>[number]);
    return { n: result.data?.kind === 'number' ? result.data.value : null, rejected: run.rejected };
  };
  const rowsWhere = (keep: (row: OrderRow) => boolean): number => ROWS.filter(keep).length;

  test('a default applies until the guest sends a value; an empty value clears it', async () => {
    assert.equal((await count({})).n, rowsWhere((r) => r[1] === 'EU'));
    assert.equal((await count({ region: 'US' })).n, rowsWhere((r) => r[1] === 'US'));
    assert.equal((await count({ region: '' })).n, ROWS.length);
  });

  test('a value the rule does not allow is refused, named, and the default is used', async () => {
    const got = await count({ region: 'Mars' });
    assert.equal(got.n, rowsWhere((r) => r[1] === 'EU'));
    assert.deepEqual(got.rejected, [{ filter: 'region', message: FILTER_REFUSED }]);
    const hostile = await count({ region: { $gt: '' } as unknown as FilterValue, plans: ['free', 'gold'], when: { from: '2026-13-01' }, find: '.*' });
    assert.deepEqual(hostile.rejected.map((r) => (r as { filter: string }).filter), ['region', 'plans', 'when', 'find']);
  });

  test('multi, date-range and search narrow the rows; filters combine', async () => {
    assert.equal((await count({ region: '', plans: ['free', 'team'] })).n, rowsWhere((r) => r[2] !== 'pro'));
    const from = day('2026-02-01');
    const to = day('2026-02-28');
    assert.equal((await count({ region: '', when: { from: '2026-02-01', to: '2026-02-28' } })).n, rowsWhere((r) => r[0] !== null && r[0] >= from && r[0] <= to));
    assert.equal((await count({ region: '', find: 'la' })).n, rowsWhere((r) => r[1] === 'LATAM'));
    assert.equal((await count({ region: 'US', plans: ['pro'] })).n, rowsWhere((r) => r[1] === 'US' && r[2] === 'pro'));
  });

  // Filters on a story step wait for Phase 5: a step draws what the dashboard draws, in the app, checks and exports.
  test('a story step\'s own filters are not used, and they stay on the definition', async () => {
    assert.equal((await count({}, { view: 'story', step: 'step' })).n, rowsWhere((r) => r[1] === 'EU'), 'the page\'s default, not the step\'s US');
    assert.equal((await count({ region: '' }, { view: 'story', step: 'step' })).n, ROWS.length);
    assert.deepEqual(page.story?.[0]?.filters, { region: 'US' });
  });

  test('a value only a story step names is never reported as refused', async () => {
    const bad = def({ ...page, story: [{ id: 'step', title: 'Mars', text: 'Mars.', parts: ['n'], filters: { region: 'Mars' } }] });
    const run = runOf(bad, { orders: loaded(TABLE) }, { view: 'story', step: 'step' });
    await run.runPart(bad.parts?.[0] as NonNullable<DataJson['parts']>[number]);
    assert.deepEqual(run.rejected, []);
  });

  test('a chart click narrows every part of that dataset', async () => {
    assert.equal((await count({ region: '' }, { clicks: [{ column: 'plan', value: 'pro' }] })).n, rowsWhere((r) => r[2] === 'pro'));
  });

  test('no rows after the filters is its own state', async () => {
    const run = runOf(page, { orders: loaded(TABLE) }, { filters: { region: 'EU', find: 'zzz' } });
    const result = await run.runPart(page.parts?.[1] as NonNullable<DataJson['parts']>[number]);
    assert.deepEqual({ state: result.state, message: result.message }, { state: 'no-rows', message: NO_ROWS });
  });

  test('filter options: the column\'s values in order, or the rule\'s list', async () => {
    const options = await runOf(page, { orders: loaded(TABLE) }).filterOptions();
    assert.deepEqual(options.region, { values: ['APAC', 'EU', 'LATAM', 'US'], more: 0 });
    assert.deepEqual(options.plans, { values: ['free', 'pro', 'team'], more: 0 });
  });

  test('checkFilterValue refuses anything outside the rule without building a pattern from it', () => {
    const search = filters[3] as unknown as Filter;
    for (const bad of ['(a+)+$', 'a'.repeat(21), '<script>', 'a\u0000b', '${x}', '\\d']) assert.deepEqual(checkFilterValue(search, bad), { ok: false, message: FILTER_REFUSED }, bad);
    assert.deepEqual(checkFilterValue(search, "o'brien & co."), { ok: true, value: "o'brien & co." });
    const range = filters[2] as unknown as Filter;
    assert.deepEqual(checkFilterValue(range, { from: '2026-03-01', to: '2026-02-01' }), { ok: false, message: FILTER_REFUSED });
    assert.deepEqual(checkFilterValue(range, { from: '2025-12-31' }), { ok: false, message: FILTER_REFUSED });
    assert.deepEqual(checkFilterValue(range, { from: '2026-02-01', extra: 1 }), { ok: false, message: FILTER_REFUSED });
  });
});

describe('calc datasets and buckets', () => {
  test('weeks start on Monday; months and quarters start on their first day', () => {
    assert.equal(isoOfDay(bucketStart(day('2026-01-04'), 'week')), '2025-12-29');
    assert.equal(isoOfDay(bucketStart(day('2026-01-05'), 'week')), '2026-01-05');
    assert.equal(isoOfDay(bucketStart(day('2026-01-11'), 'week')), '2026-01-05');
    assert.equal(isoOfDay(bucketStart(day('2026-05-17'), 'quarter')), '2026-04-01');
    assert.equal(isoOfDay(bucketStart(day('2026-05-17'), 'month')), '2026-05-01');
    assert.equal(isoOfDay(bucketStart(day('2026-05-17'), 'year')), '2026-01-01');
  });

  test('a calc dataset: where, group by with a bucket, measures, sort and top N', async () => {
    const page = def({
      datasets: [
        ordersDataset,
        { id: 'monthly', title: 'Monthly', source: { kind: 'calc', from: 'orders', where: 'paid = "yes"', groupBy: [{ column: 'date', bucket: 'month' }], measures: [{ name: 'revenue', expr: 'sum(amount)' }], sort: { by: 'revenue', dir: 'desc' }, limit: 2 }, columns: [{ name: 'date', type: 'date' }, { name: 'revenue', type: 'money' }] },
      ],
      parts: [{ id: 't', kind: 'table', title: 'Best months', dataset: 'monthly', columns: [{ column: 'date' }, { column: 'revenue' }] }],
    });
    const data = (await runAll(runOf(page, { orders: loaded(TABLE) }))).get('t')?.data as TableResult;
    const months = ['2026-01', '2026-02', '2026-03', '2026-04'].map((m) => ({ m, v: sumOf(ROWS, (r) => r[5] && r[0] !== null && isoOfDay(r[0]).startsWith(m)) })).sort((a, b) => b.v - a.v).slice(0, 2);
    assert.deepEqual(data.rows.map((row) => [isoOfDay(row.cells[0] as number).slice(0, 7), Math.round((row.cells[1] as number) * 100)]), months.map((one) => [one.m, Math.round(one.v * 100)]));
  });

  test('a calc dataset that reads itself names the loop', async () => {
    const page = def({
      datasets: [
        { id: 'a', title: 'A', source: { kind: 'calc', from: 'b', groupBy: [{ column: 'x' }], measures: [{ name: 'n', expr: 'count(b)' }] }, columns: [{ name: 'x', type: 'text' }] },
        { id: 'b', title: 'B', source: { kind: 'calc', from: 'a', groupBy: [{ column: 'x' }], measures: [{ name: 'n', expr: 'count(a)' }] }, columns: [{ name: 'x', type: 'text' }] },
      ],
      parts: [{ id: 'n', kind: 'number', title: 'N', value: { expr: 'count(a)' } }],
    });
    const result = (await runAll(runOf(page, {}))).get('n');
    assert.equal(result?.state, 'empty');
    assert.match(result?.message ?? '', /^Couldn't load A: /);
  });
});

describe('read aloud and the parts a query runs', () => {
  test('the script reads titles, numbers and summaries in page order, and states for the rest', async () => {
    const page = def({
      datasets: [ordersDataset],
      formulas: [{ id: 'orders-n', label: 'Orders', explain: 'How many orders.', expr: 'count(orders)' }],
      parts: [
        { id: 'n', kind: 'number', title: 'Orders', value: { formula: 'orders-n' } },
        { id: 'bad', kind: 'number', title: 'Bad', value: { expr: 'sum(region)' } },
        { id: 'c', kind: 'bar', title: 'By plan', dataset: 'orders', x: { column: 'plan' }, y: [{ measure: { formula: 'orders-n' } }], summary: '{{orders-n}} orders in all.' },
      ],
    });
    const run = runOf(page, { orders: loaded(TABLE) });
    const results = [...(await runAll(run)).values()];
    assert.deepEqual(run.readAloud(results, ['n', 'bad', 'c']), [
      { part: 'n', text: 'Orders: 1,200.' },
      { part: 'bad', text: 'This number can\'t be worked out: sum needs numbers, but "region" holds text (character 5).' },
      { part: 'c', text: 'By plan. 1,200 orders in all.' },
    ]);
  });

  test('asked parts, else the story step\'s, else all; a part that is gone is named', () => {
    const page = def({ datasets: [ordersDataset], parts: [{ id: 'a', kind: 'number', title: 'A', value: { expr: 'count(orders)' } }, { id: 'b', kind: 'number', title: 'B', value: { expr: 'count(orders)' } }], story: [{ id: 's', text: 'B.', parts: ['b'] }] });
    assert.deepEqual(partsToRun(page, undefined, 'dashboard', undefined).parts.map((p) => p.id), ['a', 'b']);
    assert.deepEqual(partsToRun(page, undefined, 'story', 's').parts.map((p) => p.id), ['b']);
    assert.deepEqual(partsToRun(page, ['b', 'zz', 'b'], 'dashboard', undefined), { parts: [page.parts?.[1]], gone: ['zz'] });
  });
});

describe('tracing: the rows behind a number are exactly the rows', () => {
  const page = def({
    datasets: [ordersDataset],
    filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' } }],
    formulas: [{ id: 'revenue', label: 'Revenue', explain: 'Every amount added up.', expr: 'sum(amount)' }],
    parts: [
      { id: 'n', kind: 'number', title: 'Paid revenue', value: { expr: 'sum(amount where paid = "yes")' }, compare: { value: { expr: 'count(orders where qty >= 3)' }, label: 'Big orders', goodWhen: 'up' } },
      { id: 'c', kind: 'bar', title: 'By month', dataset: 'orders', x: { column: 'date', bucket: 'month' }, y: [{ measure: { formula: 'revenue' } }, { measure: { expr: 'runningTotal(revenue)' }, label: 'So far' }], series: { column: 'plan' }, summary: 'Monthly.' },
      { id: 't', kind: 'table', title: 'Regions', dataset: 'orders', columns: [{ column: 'region' }, { measure: { formula: 'revenue' }, label: 'Revenue' }] },
      { id: 'r', kind: 'table', title: 'Rows', dataset: 'orders', columns: [{ column: 'region' }, { column: 'amount' }] },
      { id: 'w', kind: 'text', text: 'In all {{revenue}}.' },
    ],
  });
  const indexes = (keep: (row: OrderRow, i: number) => boolean): number[] => ROWS.flatMap((row, i) => (keep(row, i) ? [i] : []));

  test('a number: rows used, rows total, the rows, the filters, the formula', async () => {
    const run = runOf(page, { orders: loaded(TABLE) }, { filters: { region: 'EU' } });
    const trace = await run.trace({ part: 'n', slot: 'value', key: {} });
    const want = indexes((r) => r[1] === 'EU' && r[5]);
    assert.equal(trace?.rowsUsed, want.length);
    assert.equal(trace?.rowsTotal, ROWS.length);
    assert.deepEqual(trace?.rows, want.slice(0, DATA_SHOW_ROWS_MAX));
    assert.deepEqual(trace?.filters, ['Region is EU']);
    assert.deepEqual(trace?.columns, ['amount', 'paid']);
    assert.equal(trace?.formula?.text, 'sum(amount where paid = "yes")');
    assert.ok(Math.abs((trace?.raw as number) - sumOf(ROWS, (r) => r[1] === 'EU' && r[5])) < 1e-9);
    const compare = await run.trace({ part: 'n', slot: 'compare', key: {} });
    assert.equal(compare?.raw, compare?.rowsUsed, 'a count is the rows it used');
  });

  test('a chart point and a running total: the point\'s group, and every group before it', async () => {
    const run = runOf(page, { orders: loaded(TABLE) });
    const feb = day('2026-02-01');
    const inMonth = (r: OrderRow, m: string): boolean => r[0] !== null && isoOfDay(r[0]).startsWith(m);
    const point = await run.trace({ part: 'c', slot: 'point', key: { series: 'Value 1: pro', x: feb } });
    assert.equal(point, null, 'a series name that is not drawn is not traced');
    const chart = (await run.runPart(page.parts?.[1] as NonNullable<DataJson['parts']>[number])).data as SeriesResult;
    const name = chart.series.find((s) => s.name.endsWith(': pro') && !s.name.startsWith('So far'))?.name ?? '';
    const one = await run.trace({ part: 'c', slot: 'point', key: { series: name, x: feb } });
    assert.deepEqual(one?.rows, indexes((r) => r[2] === 'pro' && inMonth(r, '2026-02')));
    const so = await run.trace({ part: 'c', slot: 'point', key: { series: 'So far: pro', x: feb } });
    assert.deepEqual(so?.rows, indexes((r) => r[2] === 'pro' && (inMonth(r, '2026-01') || inMonth(r, '2026-02'))));
    assert.ok(Math.abs((so?.raw as number) - sumOf(ROWS, (r) => r[2] === 'pro' && (inMonth(r, '2026-01') || inMonth(r, '2026-02')))) < 1e-9);
  });

  test('table cells: a grouped measure, a group key, a raw cell', async () => {
    const run = runOf(page, { orders: loaded(TABLE) });
    const table = (await run.runPart(page.parts?.[2] as NonNullable<DataJson['parts']>[number])).data as TableResult;
    const us = table.rows.find((row) => row.cells[0] === 'US');
    const cell = await run.trace({ part: 't', slot: 'cell', key: { row: us?.id, column: 'Revenue' } });
    assert.deepEqual(cell?.rows, indexes((r) => r[1] === 'US'));
    const key = await run.trace({ part: 't', slot: 'cell', key: { row: us?.id, column: 'region' } });
    assert.equal(key?.rowsUsed, indexes((r) => r[1] === 'US').length);
    assert.equal(key?.raw, 'US');
    const raw = await run.trace({ part: 'r', slot: 'cell', key: { row: '#7', column: 'amount' } });
    assert.deepEqual({ rows: raw?.rows, raw: raw?.raw, used: raw?.rowsUsed }, { rows: [7], raw: ROWS[7]?.[3] ?? null, used: 1 });
    assert.equal(await run.trace({ part: 'r', slot: 'cell', key: { row: '#999999', column: 'amount' } }), null);
    assert.equal(await run.trace({ part: 'r', slot: 'cell', key: { row: '__proto__', column: 'amount' } }), null);
    assert.equal(await run.trace({ part: 'gone', slot: 'value', key: {} }), null);
  });

  test('a text value traces like its formula', async () => {
    const run = runOf(page, { orders: loaded(TABLE) }, { filters: { region: 'APAC' } });
    const value = await run.trace({ part: 'w', slot: 'value', key: { column: 'revenue' } });
    assert.deepEqual(value?.rows, indexes((r) => r[1] === 'APAC'));
    assert.equal(value?.formula?.explain, 'Every amount added up.');
  });

  test('seeded: for 300 random conditions and filters, the count is the rows used and the rows are the rows', async () => {
    const rand = seeded(42);
    const regions = ['EU', 'US', 'APAC', 'LATAM'];
    for (let n = 0; n < 300; n += 1) {
      const region = rand() < 0.3 ? '' : (regions[Math.floor(rand() * 4)] as string);
      const min = Math.floor(rand() * 5);
      const plan = ['free', 'pro', 'team'][Math.floor(rand() * 3)] as string;
      const expr = `count(orders where qty >= ${min} and (plan = "${plan}" or amount < ${Math.floor(rand() * 100)}))`;
      const limit = Number(/amount < (\d+)/.exec(expr)?.[1]);
      const local = def({ datasets: [ordersDataset], filters: page.filters, parts: [{ id: 'n', kind: 'number', title: 'N', value: { expr } }] });
      const run = runOf(local, { orders: loaded(TABLE) }, { filters: { region } });
      const trace = await run.trace({ part: 'n', slot: 'value', key: {} });
      const want = indexes((r) => (region === '' || r[1] === region) && r[4] >= min && (r[2] === plan || (r[3] !== null && r[3] < limit)));
      assert.equal(trace?.raw, want.length, expr);
      assert.equal(trace?.rowsUsed, want.length, expr);
      assert.deepEqual(trace?.rows, want.slice(0, DATA_SHOW_ROWS_MAX), expr);
    }
  });

  test('a number with n/a still traces, with its reason', async () => {
    const local = def({ datasets: [ordersDataset], parts: [{ id: 'n', kind: 'number', title: 'N', value: { expr: 'sum(amount) / 0' } }] });
    const trace = await runOf(local, { orders: loaded(TABLE) }).trace({ part: 'n', slot: 'value', key: {} });
    assert.deepEqual({ raw: trace?.raw, reason: trace?.reason }, { raw: null, reason: NA_DIVIDE });
  });
});

describe('instants in a zone with daylight saving (Europe/London, clocks forward 29 March 2026)', () => {
  const at = (iso: string): number => Date.parse(iso);
  const stamps: [string, number][] = [
    ['2026-03-22T23:59:00Z', 1], // Sunday 22 March, 23:59 GMT: the week of 16 March
    ['2026-03-29T00:30:00Z', 2], // Sunday 29 March, 00:30 GMT, before the change
    ['2026-03-29T22:30:00Z', 4], // Sunday 29 March, 23:30 BST: the same day, the week of 23 March
    ['2026-03-29T23:30:00Z', 8], // Monday 30 March, 00:30 BST: the next day and the next week
    ['2026-10-25T00:30:00Z', 16], // Sunday 25 October, 01:30 BST (the hour that comes twice)
    ['2026-10-25T23:30:00Z', 32], // Sunday 25 October, 23:30 GMT: one day, 25 hours long
  ];
  const table = makeTable('e', [{ name: 'at', type: 'datetime' }, { name: 'n', type: 'number' }], stamps.map(([iso, n]) => [at(iso), n]), { title: 'Events' });
  const page = (bucket: string): DataJson =>
    def({
      datasets: [{ id: 'e', title: 'Events', source: { kind: 'file', path: 'sources/e.csv' }, columns: [{ name: 'at', type: 'datetime' }, { name: 'n', type: 'number' }] }],
      filters: [{ id: 'when', label: 'When', kind: 'date-range', target: [{ dataset: 'e', column: 'at' }], rule: {} }],
      parts: [
        { id: 'c', kind: 'bar', title: 'C', dataset: 'e', x: { column: 'at', bucket }, y: [{ measure: { expr: 'sum(n)' } }], summary: 'S.' },
        { id: 'n', kind: 'number', title: 'N', value: { expr: 'sum(n)' } },
      ],
    });
  const chart = async (bucket: string, timeZone: string): Promise<[string, number | null][]> => {
    const data = (await runAll(runOf(page(bucket), { e: loaded(table) }, { timeZone }))).get('c')?.data as SeriesResult;
    return data.x.values.map((x, i) => [isoOfDay(x as number), data.series[0]?.values[i] ?? null]);
  };

  test('weeks start on Monday in the zone, and the day the clocks change is one bucket', async () => {
    assert.deepEqual(await chart('week', 'Europe/London'), [['2026-03-16', 1], ['2026-03-23', 6], ['2026-03-30', 8], ['2026-10-19', 48]]);
    assert.deepEqual(await chart('day', 'Europe/London'), [['2026-03-22', 1], ['2026-03-29', 6], ['2026-03-30', 8], ['2026-10-25', 48]]);
    // The same instants seen from UTC: 23:30Z on the 29th is still Sunday there.
    assert.deepEqual(await chart('week', 'UTC'), [['2026-03-16', 1], ['2026-03-23', 14], ['2026-10-19', 48]]);
  });

  test('a date range keeps the instants that fall on those days in the zone', async () => {
    const sum = async (timeZone: string): Promise<number | null> => {
      const run = runOf(page('day'), { e: loaded(table) }, { timeZone, filters: { when: { from: '2026-03-30', to: '2026-03-30' } } });
      const result = await run.runPart((run.input.definition.parts ?? [])[1] as NonNullable<DataJson['parts']>[number]);
      return result.data?.kind === 'number' ? result.data.value : null;
    };
    assert.equal(await sum('Europe/London'), 8);
    assert.equal(await sum('UTC'), null, 'no instant falls on 30 March in UTC');
  });

  test('a column of wall times ignores the zone: its days are the days it says', async () => {
    const wall: DataTable = { ...table, columns: [{ name: 'at', type: 'datetime', noTimeZone: true }, { name: 'n', type: 'number' }] };
    const data = (await runAll(runOf(page('week'), { e: loaded(wall) }, { timeZone: 'Pacific/Kiritimati' }))).get('c')?.data as SeriesResult;
    assert.deepEqual(data.x.values.map((x) => isoOfDay(x as number)), ['2026-03-16', '2026-03-23', '2026-10-19']);
  });
});

describe('series whose names read the same', () => {
  test('each gets its own name, and a point traces to its own rows', async () => {
    const table = makeTable('t', [{ name: 'a', type: 'number' }, { name: 's', type: 'text' }, { name: 'x', type: 'text' }], [[1, 'EU', 'q1'], [2, 'EU​', 'q1'], [10, 'EU\t', 'q1'], [100, 'EU\n', 'q1']], { title: 'T' });
    const page = def({
      datasets: [{ id: 't', title: 'T', source: { kind: 'file', path: 'sources/t.csv' }, columns: [{ name: 'a', type: 'number' }, { name: 's', type: 'text' }, { name: 'x', type: 'text' }] }],
      parts: [{ id: 'c', kind: 'bar', title: 'C', dataset: 't', x: { column: 'x' }, y: [{ measure: { expr: 'sum(a)' } }], series: { column: 's' }, summary: 'S.' }],
    });
    const run = runOf(page, { t: loaded(table) });
    const data = (await runAll(run)).get('c')?.data as SeriesResult;
    const names = data.series.map((one) => one.name);
    assert.equal(new Set(names).size, 4, JSON.stringify(names));
    assert.ok(names.every((name) => name.startsWith('EU')), JSON.stringify(names));
    for (const one of data.series) {
      const traced = await run.trace({ part: 'c', slot: 'point', key: { x: 'q1', series: one.name } });
      assert.equal(traced?.raw, one.values[0], one.name);
      assert.equal(traced?.rowsUsed, 1);
    }
  });
});
