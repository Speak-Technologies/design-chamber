// "Exactly" beside a traced number is a clean decimal (browser pass of PR 4: "Exactly 3777922.0100000035"): `sum` and
// `avg` add with a compensated sum, and the traced value is printed with at most 15 significant digits. Checked
// against an independent sum in whole cents over 100,000 money values with 2 decimals.
//
// Mutations that must turn it red: drop the compensation in `aggregate`; drop the 15-digit rounding of a traced value.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exactNumber } from '../../../src/shared/data/query/page.ts';
import { definitionWith, serveData, SLUG } from './data-fixtures.ts';

/** The page with revenue as money in euros, 2 decimals. */
const moneyDefinition = () => {
  const definition = definitionWith();
  const dataset = definition.datasets[0] as (typeof definition.datasets)[number] & { columns: { name: string; type: string; currency?: string }[] };
  definition.datasets[0] = { ...dataset, columns: dataset.columns.map((column) => (column.name === 'revenue' ? { name: 'revenue', type: 'money', currency: 'EUR' } : column)) } as (typeof definition.datasets)[number];
  return definition;
};

/** 100,000 rows of money with 2 decimals, from a fixed seed; and their sum in whole cents, added as integers. */
const moneyRows = (seed: number): { csv: string; cents: number; eu: number } => {
  let s = seed;
  const next = (): number => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const lines = ['region,month,revenue'];
  let cents = 0;
  let eu = 0;
  for (let i = 0; i < 100_000; i += 1) {
    const value = Math.floor(next() * 9_999_99) + 1;
    const region = i % 3 === 0 ? 'EU' : 'US';
    cents += value;
    if (region === 'EU') eu += value;
    lines.push(`${region},2024-01-01,${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`);
  }
  return { csv: `${lines.join('\n')}\n`, cents, eu };
};

const decimalsOf = (value: unknown): number => {
  const text = String(value);
  return text.includes('.') ? (text.split('.')[1] ?? '').length : 0;
};

test('exact sum: a traced sum of 100,000 money values equals the sum in whole cents, with 2 decimals at most', async (t) => {
  for (const seed of [7, 2024]) {
    const { csv, cents, eu } = moneyRows(seed);
    assert.ok(Number.isSafeInteger(cents));
    const rig = await serveData(t, { definition: moneyDefinition(), files: { 'sources/sales.csv': csv } });
    const total = await rig.call('POST', `/data/${SLUG}/trace`, { ref: { part: 'revenue', slot: 'value', key: {} }, filters: {} });
    assert.equal(total.status, 200, total.text);
    const raw = (total.json as { raw: unknown }).raw;
    assert.equal(raw, cents / 100, `seed ${seed}: ${String(raw)} against ${cents / 100}`);
    assert.ok(decimalsOf(raw) <= 2, String(raw));

    // A bar point: one region's share of the rows, the same check.
    const query = (await rig.call('POST', `/data/${SLUG}/query`, { filters: {}, view: 'dashboard' })).json as { results: { part: string; data: { series: { name: string }[] } }[] };
    const series = query.results.find((one) => one.part === 'by-region')?.data.series[0]?.name ?? '';
    const point = await rig.call('POST', `/data/${SLUG}/trace`, { ref: { part: 'by-region', slot: 'point', key: { series, x: 'EU' } }, filters: {} });
    assert.equal(point.status, 200, point.text);
    assert.equal((point.json as { raw: unknown }).raw, eu / 100);
  }
});

test('exact sum: a traced value never has more than 15 significant digits', () => {
  assert.equal(exactNumber(3777922.0100000035), 3777922.01);
  assert.equal(exactNumber(546266.2799999999), 546266.28);
  assert.equal(exactNumber(0.1 + 0.2), 0.3);
  assert.equal(exactNumber(-1234.560000000001), -1234.56);
  assert.equal(exactNumber(42), 42);
  // A whole number Number holds exactly is shown as it is, even past 15 digits (QA WP-D1g round 2).
  assert.equal(exactNumber(1234567890123456), 1234567890123456);
  assert.equal(exactNumber(Number.MAX_SAFE_INTEGER), 9007199254740991);
  assert.equal(exactNumber(-1234567890123456), -1234567890123456);
  assert.equal(exactNumber(1 / 3), 0.333333333333333);
  assert.equal(exactNumber(Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  for (const value of [3777922.0100000035, 1 / 7, 123456789.123456789, 9.87654321e-7]) {
    const digits = String(exactNumber(value)).replace(/^-?0?\.?0*/, '').replace(/e.*$/, '').replace('.', '');
    assert.ok(digits.length <= 15, `${value}: ${digits}`);
  }
});

test('exact sum: a traced 0.1 + 0.2 reads 0.3 (the 15-digit rounding is on the trace, not only the engine)', async (t) => {
  const rig = await serveData(t, { definition: moneyDefinition(), files: { 'sources/sales.csv': 'region,month,revenue\nEU,2024-01-01,0.1\nEU,2024-02-01,0.2\n' } });
  const total = await rig.call('POST', `/data/${SLUG}/trace`, { ref: { part: 'revenue', slot: 'value', key: {} }, filters: {} });
  assert.equal(total.status, 200, total.text);
  assert.equal((total.json as { raw: unknown }).raw, 0.3);
});
