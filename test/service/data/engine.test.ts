// The service's data engine and dataset store (documentation/specs/phase-4-data-technical.md AD-D6, AD-D7): a page
// of 1,000,000 rows never holds the event loop for 50 ms locally or 150 ms on CI, a page with too much to work out says so within twice the
// budget, results are memoised by everything they depend on, parts are isolated, the answer is held under its byte
// cap, and nothing throws.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { DataResultsResponse, PartResult } from '../../../src/shared/api.ts';
import { DATA_COMPUTE_BUDGET_MS, DATA_ROWS_MAX } from '../../../src/shared/limits.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { BUDGET_SENTENCE } from '../../../src/shared/data/query/budget.ts';
import { PART_FAILED } from '../../../src/shared/data/query/page.ts';
import type { DataJson, Dataset } from '../../../src/shared/data/types.ts';
import { capBytes, createDataEngine, RESULT_TOO_BIG, TRACE_GONE, type EngineDataset, type EngineQuery } from '../../../src/service/data/engine.ts';
import { createDataStore, STORE_CHUNK_BYTES, type DatasetSource } from '../../../src/service/data/store.ts';

const def = (json: Record<string, unknown>): DataJson => {
  const parsed = parseDataJson(JSON.stringify({ schema: 'design-chamber/data@1', ...json }));
  if (parsed.definition === null) assert.fail(parsed.warnings.map((w) => w.message).join(' '));
  return parsed.definition;
};

const COLUMNS = [
  { name: 'date', type: 'date' },
  { name: 'region', type: 'text' },
  { name: 'amount', type: 'number' },
  { name: 'id', type: 'number' },
] as const;

const datasetOf = (id: string): Dataset => ({ id, title: id.toUpperCase(), source: { kind: 'file', path: `sources/${id}.csv` }, columns: COLUMNS.map((c) => ({ ...c })) }) as Dataset;

const encoder = new TextEncoder();

/**
 * A synthetic CSV of `rows` rows, made a block at a time as the reader pulls it (so the test itself makes little
 * garbage), with `edit` changing one row's amount when given.
 */
const syntheticCsv = (rows: number, edit?: { row: number; amount: number }): { bytes: () => AsyncIterable<Uint8Array>; size: number } => {
  const line = (i: number): string => `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')},R${i % 7},${edit !== undefined && edit.row === i ? edit.amount : (i * 7) % 113},${i}\n`;
  let size = encoder.encode('date,region,amount,id\n').length;
  for (let i = 0; i < rows; i += 1) size += line(i).length;
  return {
    size,
    bytes: () => ({
      async *[Symbol.asyncIterator]() {
        yield encoder.encode('date,region,amount,id\n');
        const BLOCK = 2_000;
        for (let start = 0; start < rows; start += BLOCK) {
          let text = '';
          for (let i = start; i < Math.min(rows, start + BLOCK); i += 1) text += line(i);
          yield encoder.encode(text);
        }
      },
    }),
  };
};

const fileSource = (id: string, rows: number, key: string, edit?: { row: number; amount: number }): EngineDataset => {
  const csv = syntheticCsv(rows, edit);
  return { id, asOf: null, stale: false, source: { kind: 'file', key, dataset: datasetOf(id), name: `${id}.csv`, size: csv.size, open: csv.bytes } };
};

const valueOf = (result: PartResult | undefined): number | null => (result?.data?.kind === 'number' ? result.data.value : null);

/** The longest gap between two turns of the event loop while `work` runs. */
const longestStretch = async <T>(work: () => Promise<T>): Promise<{ result: T; longest: number; ms: number }> => {
  let longest = 0;
  let last = performance.now();
  let running = true;
  const ping = (): void => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (running) setImmediate(ping);
  };
  const started = performance.now();
  setImmediate(ping);
  const result = await work();
  const ms = performance.now() - started;
  // One more turn, so the ping waiting behind the last stretch measures it too.
  await new Promise<void>((resolve) => setImmediate(resolve));
  running = false;
  return { result, longest, ms };
};

describe('a million rows', () => {
  const stretchLimitMs = process.env.CI ? 150 : 50;
  test(`reading and working out 1,000,000 rows never holds the event loop for ${stretchLimitMs} ms`, { timeout: 120_000 }, async (t) => {
    assert.equal(DATA_ROWS_MAX, 500_000, 'two datasets of the most rows one may hold');
    const page = def({
      datasets: [datasetOf('a'), datasetOf('b')],
      formulas: [{ id: 'total', label: 'Total', explain: 'Both datasets added up.', expr: 'sum(a.amount) + sum(b.amount where region = "R3")' }],
      filters: [{ id: 'region', label: 'Region', kind: 'multi', target: [{ dataset: 'a', column: 'region' }], rule: { values: 'column' } }],
      parts: [
        { id: 'n', kind: 'number', title: 'Total', value: { formula: 'total' } },
        { id: 'c', kind: 'line', title: 'Weekly', dataset: 'a', x: { column: 'date', bucket: 'week' }, y: [{ measure: { expr: 'avg(amount)' } }, { measure: { expr: 'median(amount)' } }], summary: 'Weekly amounts.' },
        { id: 't', kind: 'table', title: 'Regions', dataset: 'b', columns: [{ column: 'region' }, { measure: { expr: 'countDistinct(id)' } }, { measure: { expr: 'rank(sum(amount))' } }] },
        { id: 'r', kind: 'table', title: 'Rows', dataset: 'b', columns: [{ column: 'id' }, { column: 'amount' }], sort: { by: 'amount', dir: 'desc' } },
      ],
    });
    const engine = createDataEngine({ timeZone: 'UTC', budgetMs: 60_000 });
    const query: EngineQuery = { definition: page, datasets: [fileSource('a', 500_000, 'a1'), fileSource('b', 500_000, 'b1')], body: { filters: { region: ['R1', 'R2', 'R3', 'R4', 'R5'] }, view: 'dashboard' } };
    const { result, longest, ms } = await longestStretch(() => engine.query(query));
    assert.deepEqual(result.results.map((r) => [r.part, r.state]), [['n', 'ok'], ['c', 'ok'], ['t', 'ok'], ['r', 'ok']]);
    let expectA = 0;
    let expectB = 0;
    for (let i = 0; i < 500_000; i += 1) {
      const region = i % 7;
      if (region >= 1 && region <= 5) expectA += (i * 7) % 113;
      if (region === 3) expectB += (i * 7) % 113;
    }
    assert.equal(valueOf(result.results[0]), expectA + expectB);
    t.diagnostic(`longest stretch ${longest.toFixed(1)} ms, query ${ms.toFixed(0)} ms`);
    assert.ok(longest < stretchLimitMs, `the longest stretch was ${longest.toFixed(1)} ms, over the ${stretchLimitMs} ms limit (the whole query took ${ms.toFixed(0)} ms)`);
  });
});

describe('the budget', () => {
  test('a page with too much to work out says so within twice the budget, and the parts before it keep their numbers', { timeout: 60_000 }, async (t) => {
    // Every part groups 300,000 rows by an id that is different on every row, and ranks the groups.
    const heavy = Array.from({ length: 40 }, (_, n) => ({ id: `t${n}`, kind: 'table', title: `T${n}`, dataset: 'a', columns: [{ column: 'id' }, { measure: { expr: `median(amount where amount > ${n})` } }, { measure: { expr: `rank(sum(amount where amount > ${n}))` } }], sort: { by: 'Value 3', dir: 'asc' } }));
    const page = def({ datasets: [datasetOf('a')], parts: [{ id: 'first', kind: 'number', title: 'Rows', value: { expr: 'count(a)' } }, ...heavy] });
    const engine = createDataEngine({ timeZone: 'UTC' });
    const query: EngineQuery = { definition: page, datasets: [fileSource('a', 300_000, 'a')], body: { view: 'dashboard', parts: ['first'] } };
    // Read once, so the measured query is compute only (the budget starts after the datasets are loaded).
    await engine.query(query);
    const started = performance.now();
    const answer = await engine.query({ ...query, body: { view: 'dashboard' } });
    const ms = performance.now() - started;
    t.diagnostic(`answered in ${ms.toFixed(0)} ms with a budget of ${DATA_COMPUTE_BUDGET_MS} ms`);
    assert.ok(ms < DATA_COMPUTE_BUDGET_MS * 2, `took ${ms.toFixed(0)} ms`);
    assert.equal(valueOf(answer.results[0]), 300_000);
    const spent = answer.results.filter((r) => r.message === BUDGET_SENTENCE);
    assert.ok(spent.length > 0 && spent.length < 40, `${spent.length} parts ran out of budget`);
    for (const r of spent) assert.deepEqual({ state: r.state, data: r.data }, { state: 'too-many', data: null });
    const last = answer.results[answer.results.length - 1];
    assert.equal(last?.message, BUDGET_SENTENCE, 'every part after the budget ran out says so');
  });

  test('with an injected clock: a part that runs past the budget answers the sentence, never throws', async () => {
    let now = 0;
    const engine = createDataEngine({ timeZone: 'UTC', budgetMs: 50, now: () => (now += 10), yieldNow: async () => {} });
    const page = def({ datasets: [datasetOf('a')], formulas: [{ id: 'x', label: 'X', explain: 'Amounts.', expr: 'sum(amount)' }], parts: [{ id: 'n', kind: 'number', title: 'N', value: { formula: 'x' } }] });
    const answer = await engine.query({ definition: page, datasets: [fileSource('a', 100_000, 'a')], body: { view: 'dashboard' } });
    assert.deepEqual(answer.results.map((r) => [r.state, r.message]), [['too-many', BUDGET_SENTENCE]]);
    assert.deepEqual(answer.formulas, [{ id: 'x', value: null, reason: BUDGET_SENTENCE }]);
    const trace = await engine.trace({ definition: page, datasets: [fileSource('a', 100_000, 'a')], body: { view: 'dashboard' } }, { part: 'n', slot: 'value', key: {} });
    assert.deepEqual(trace, { ok: false, message: BUDGET_SENTENCE });
  });
});

describe('the memo', () => {
  const page = (expr = 'sum(amount)'): DataJson =>
    def({
      datasets: [datasetOf('a')],
      filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'a', column: 'region' }], rule: { values: 'column' } }],
      formulas: [{ id: 'x', label: 'X', explain: 'Amounts.', expr }],
      parts: [{ id: 'n', kind: 'number', title: 'N', value: { formula: 'x' } }],
    });
  const total = (rows: number, keep: (i: number) => boolean = () => true, edit?: { row: number; amount: number }): number => {
    let sum = 0;
    for (let i = 0; i < rows; i += 1) if (keep(i)) sum += edit !== undefined && edit.row === i ? edit.amount : (i * 7) % 113;
    return sum;
  };

  test('a second query of the same page is answered from the memo, with the same numbers', async () => {
    const engine = createDataEngine({ timeZone: 'UTC' });
    const q: EngineQuery = { definition: page(), datasets: [fileSource('a', 1000, 'k1')], body: { view: 'dashboard' } };
    const first = await engine.query(q);
    const second = await engine.query(q);
    assert.deepEqual(second, first);
    assert.deepEqual(engine.stats(), { memo: 1, hits: 1, misses: 1 });
  });

  test('the memo key holds the rows\' content, the formulas, the filters and the part', async () => {
    const engine = createDataEngine({ timeZone: 'UTC' });
    const base: EngineQuery = { definition: page(), datasets: [fileSource('a', 1000, 'k1')], body: { view: 'dashboard' } };
    assert.equal(valueOf((await engine.query(base)).results[0]), total(1000));
    // The file changed (a new key, new bytes).
    const edit = { row: 5, amount: 1_000_000 };
    assert.equal(valueOf((await engine.query({ ...base, datasets: [fileSource('a', 1000, 'k2', edit)] })).results[0]), total(1000, () => true, edit));
    // The same bytes under a new key (the file was touched): read again, hashed the same, answered from the memo.
    const before = engine.stats().hits;
    assert.equal(valueOf((await engine.query({ ...base, datasets: [fileSource('a', 1000, 'k3')] })).results[0]), total(1000));
    assert.equal(engine.stats().hits, before + 1);
    // A filter.
    assert.equal(valueOf((await engine.query({ ...base, body: { view: 'dashboard', filters: { region: 'R2' } } })).results[0]), total(1000, (i) => i % 7 === 2));
    // A formula the part reads.
    assert.equal(valueOf((await engine.query({ ...base, definition: page('sum(amount) * 2') })).results[0]), total(1000) * 2);
    // A different time zone is a different engine; a story step is a different view.
    assert.equal(engine.stats().misses, 4);
  });

  test('the memo is bounded', async () => {
    const engine = createDataEngine({ timeZone: 'UTC', memoEntries: 3 });
    for (let n = 0; n < 10; n += 1) await engine.query({ definition: page(`sum(amount) + ${n}`), datasets: [fileSource('a', 100, 'k')], body: { view: 'dashboard' } });
    assert.equal(engine.stats().memo, 3);
    engine.clear();
    assert.equal(engine.stats().memo, 0);
  });
});

describe('isolation and the answer', () => {
  test('a part that breaks in a way nobody planned fails alone', async () => {
    const page = def({
      datasets: [datasetOf('a')],
      parts: [
        { id: 'ok', kind: 'number', title: 'Rows', value: { expr: 'count(a)' } },
        { id: 'odd', kind: 'line', title: 'Odd', dataset: 'a', x: { column: 'date' }, y: [{ measure: { expr: 'sum(amount)' } }], summary: 'S.' },
        { id: 'also', kind: 'number', title: 'Sum', value: { expr: 'sum(amount)' } },
      ],
    });
    // A shape the parser would never let through, as if a bug let it in.
    const odd = page.parts?.[1] as unknown as { x: unknown };
    odd.x = null;
    const engine = createDataEngine({ timeZone: 'UTC' });
    const answer = await engine.query({ definition: page, datasets: [fileSource('a', 100, 'a')], body: { view: 'dashboard' } });
    assert.deepEqual(answer.results.map((r) => [r.part, r.state, r.message]), [['ok', 'ok', null], ['odd', 'error', PART_FAILED], ['also', 'ok', null]]);
  });

  test('nothing throws: an empty definition, a missing dataset, a source that fails, parts that are gone', async () => {
    const engine = createDataEngine({ timeZone: 'UTC' });
    assert.deepEqual((await engine.query({ definition: {} as DataJson, datasets: [], body: { view: 'dashboard' } })).results, []);
    const page = def({ datasets: [datasetOf('a'), datasetOf('b')], parts: [{ id: 'n', kind: 'number', title: 'N', value: { expr: 'count(a)' } }, { id: 'm', kind: 'number', title: 'M', value: { expr: 'count(b)' } }] });
    const failing: EngineDataset = { id: 'b', asOf: null, stale: false, source: { kind: 'file', key: 'b', dataset: datasetOf('b'), name: 'b.csv', size: 10, open: () => ({ [Symbol.asyncIterator]: () => ({ next: async () => { throw new Error('disk gone'); } }) }) } };
    const answer = await engine.query({ definition: page, datasets: [{ id: 'a', asOf: null, stale: false, source: null, failed: 'it was never refreshed.' }, failing], body: { view: 'dashboard', parts: ['n', 'm', 'zz'] } });
    assert.deepEqual(answer.results.map((r) => [r.part, r.state, r.message]), [
      ['n', 'empty', "Couldn't load A: it was never refreshed."],
      ['m', 'empty', "Couldn't load B: the file couldn't be read."],
      ['zz', 'gone', "This part isn't on the page any more."],
    ]);
  });

  test('trace and Show rows through the engine', async () => {
    const page = def({ datasets: [datasetOf('a')], parts: [{ id: 'n', kind: 'number', title: 'N', value: { expr: 'sum(amount where region = "R1")' } }] });
    const engine = createDataEngine({ timeZone: 'UTC', locale: 'en-US' });
    const q: EngineQuery = { definition: page, datasets: [fileSource('a', 2000, 'a')], body: { view: 'dashboard' } };
    const trace = await engine.trace(q, { part: 'n', slot: 'value', key: {} });
    assert.ok(trace.ok);
    const ids = Array.from({ length: 2000 }, (_, i) => i).filter((i) => i % 7 === 1);
    assert.equal(trace.ok && trace.trace.rowsUsed, ids.length);
    assert.equal(trace.ok && trace.trace.shown, ids.reduce((s, i) => s + ((i * 7) % 113), 0).toLocaleString('en-US'));
    const rows = await engine.rows(q, { ref: { part: 'n', slot: 'value', key: {} }, offset: 100, limit: 3 });
    assert.ok(rows.ok);
    assert.deepEqual(rows.ok && rows.rows.map((row) => row[3]), ids.slice(100, 103));
    assert.equal(rows.ok && rows.total, ids.length);
    const capped = await engine.rows(q, { dataset: 'a', offset: 0, limit: 10_000 });
    assert.equal(capped.ok && capped.rows.length, 100);
    assert.deepEqual(await engine.trace(q, { part: 'zz', slot: 'value', key: {} }), { ok: false, message: TRACE_GONE });
  });

  test('the answer is held under its byte cap: the biggest parts say so first', () => {
    const part = (id: string, size: number): PartResult => ({ part: id, state: 'ok', message: null, asOf: null, stale: false, data: { kind: 'text', part: id, title: '', style: 'body', nodes: [{ t: 'text', text: 'x'.repeat(size), bold: false, italic: false }] } });
    const answer: DataResultsResponse = { results: [part('a', 100), part('b', 5000), part('c', 3000)], formulas: [], filterOptions: {}, readAloud: [], rejected: [] };
    const capped = capBytes(answer, 4000);
    assert.deepEqual(capped.results.map((r) => [r.part, r.state, r.message]), [['a', 'ok', null], ['b', 'too-many', RESULT_TOO_BIG], ['c', 'ok', null]]);
    assert.ok(JSON.stringify(capped).length <= 4000);
    assert.equal(capBytes(answer, 1_000_000), answer);
  });
});

describe('the dataset store', () => {
  const tableSource = (key: string, calls: { n: number }): DatasetSource => ({
    kind: 'file',
    key,
    dataset: datasetOf('a'),
    name: 'a.csv',
    size: 0,
    open: () => {
      calls.n += 1;
      return syntheticCsv(50).bytes();
    },
  });

  test('two loads of one key at once share one read; a kept table is not read again', async () => {
    const store = createDataStore();
    const calls = { n: 0 };
    const [a, b] = await Promise.all([store.load(tableSource('k', calls)), store.load(tableSource('k', calls))]);
    assert.ok(a.ok && b.ok);
    assert.equal(calls.n, 1);
    await store.load(tableSource('k', calls));
    assert.equal(calls.n, 1);
    assert.equal(a.ok && a.table.hash.startsWith('sha256:'), true);
    store.drop('k');
    await store.load(tableSource('k', calls));
    assert.equal(calls.n, 2);
  });

  test('the same bytes hash the same under any key; the store is bounded by bytes', async () => {
    const store = createDataStore({ maxBytes: 20_000 });
    const calls = { n: 0 };
    const one = await store.load(tableSource('k1', calls));
    const two = await store.load(tableSource('k2', calls));
    assert.ok(one.ok && two.ok && one.table.hash === two.table.hash);
    for (let n = 0; n < 20; n += 1) await store.load(tableSource(`k${n + 3}`, calls));
    assert.ok(store.stats().bytes <= 20_000, `${store.stats().bytes} bytes kept`);
    assert.ok(store.stats().entries < 22);
  });

  test('a big chunk is fed to the reader in small pieces', async () => {
    const big = encoder.encode(`date,region,amount,id\n${'2026-01-01,R1,1,1\n'.repeat(60_000)}`);
    assert.ok(big.length > STORE_CHUNK_BYTES * 10);
    let yields = 0;
    const store = createDataStore({ yieldNow: async () => {
      yields += 1;
    } });
    const loaded = await store.load({ kind: 'file', key: 'big', dataset: datasetOf('a'), name: 'a.csv', size: big.length, open: () => [big] });
    assert.ok(loaded.ok && loaded.table.store.rowCount === 60_000);
    assert.ok(yields >= Math.floor(big.length / STORE_CHUNK_BYTES) - 1, `${yields} yields`);
  });

  test('the first 256 KiB (the part read to choose the delimiter) is worked through in slices too', async () => {
    const head = encoder.encode(`date,region,amount,id\n${'2026-01-01,R1,1,1\n'.repeat(14_000)}`);
    assert.ok(head.length < 256 * 1024 && head.length > 240 * 1024);
    let yields = 0;
    const store = createDataStore({ yieldNow: async () => {
      yields += 1;
    } });
    const loaded = await store.load({ kind: 'file', key: 'head', dataset: datasetOf('a'), name: 'a.csv', size: head.length, open: () => [head] });
    assert.ok(loaded.ok && loaded.table.store.rowCount === 14_000);
    // Four 64 KiB pieces make three yields; slicing the text for the tokenizer makes a dozen more.
    assert.ok(yields >= 12, `${yields} yields`);
  });

  test('a refused file answers its sentence', async () => {
    const store = createDataStore();
    const loaded = await store.load({ kind: 'file', key: 'x', dataset: datasetOf('a'), name: 'a.csv', size: 10, open: () => [encoder.encode('a,"b\n1,2\n')] });
    assert.equal(loaded.ok, false);
    assert.match(loaded.ok ? '' : loaded.message, /\.$/);
  });
});

describe('the store keeps a table by how it was read too', () => {
  const bytes = new TextEncoder().encode('a;b\n1,5;x\n2,5;y\n');
  const dataset = (columns: Dataset['columns'] = []): Dataset => ({ id: 'a', title: 'A', source: { kind: 'file', path: 'sources/a.csv' }, columns });
  const source = (more: Partial<DatasetSource & { kind: 'file' }> = {}): DatasetSource => ({ kind: 'file', key: 'pages/p/sources/a.csv\u000017\u00001000', dataset: dataset(), name: 'a.csv', size: bytes.length, open: () => [bytes], ...more });
  const first = async (store: ReturnType<typeof createDataStore>, one: DatasetSource): Promise<{ value: unknown; hash: string }> => {
    const got = await store.load(one);
    assert.ok(got.ok);
    return { value: got.table.store.row(0)[0], hash: got.table.hash };
  };

  test('one file and key read with another decimal mark, date order or column type is another table', async () => {
    const store = createDataStore();
    const point = await first(store, source({ read: { decimal: '.' } }));
    const comma = await first(store, source({ read: { decimal: ',' } }));
    assert.equal(comma.value, 1.5);
    assert.notEqual(point.value, 1.5);
    assert.notEqual(point.hash, comma.hash, 'what was worked out from one must not answer for the other');
    const asText = await first(store, source({ read: { decimal: ',' }, dataset: dataset([{ name: 'a', type: 'text' }]) }));
    assert.equal(asText.value, '1,5');
    assert.notEqual(asText.hash, comma.hash);
    assert.equal(store.stats().entries, 3);
    const again = await first(store, source({ read: { decimal: ',' } }));
    assert.deepEqual(again, comma);
    assert.equal(store.stats().entries, 3);
    store.drop('pages/p/');
    assert.equal(store.stats().entries, 0);
  });

  test('the date order of the computer is part of it', async () => {
    const dates = new TextEncoder().encode('d\n01/02/2026\n03/04/2026\n');
    const store = createDataStore();
    const of = (localeDateOrder: 'dmy' | 'mdy'): DatasetSource => ({ kind: 'file', key: 'k', dataset: dataset(), name: 'd.csv', size: dates.length, open: () => [dates], localeDateOrder });
    const dmy = await first(store, of('dmy'));
    const mdy = await first(store, of('mdy'));
    assert.notEqual(dmy.value, mdy.value);
  });
});
