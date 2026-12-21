// The rows sheet shows the columns a part reads first (browser pass polish 4): a "revenue" the bar sums never sits off
// the right edge behind six columns it doesn't use.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { columnOrder, usedColumnsOf } from '../../../src/ui/model/data-rows-model.ts';

const definition = {
  formulas: [{ id: 'revenue', expr: 'sum(revenue)' }, { id: 'aov', expr: 'sum(revenue) / count(order_id)' }],
  parts: [
    { id: 'by-region', kind: 'bar', dataset: 'sales', x: { column: 'region' }, y: [{ measure: { formula: 'revenue' } }] },
    { id: 'aov', kind: 'number', value: { formula: 'aov' } },
    { id: 'split', kind: 'donut', dataset: 'sales', slice: { column: 'product' }, value: { expr: 'sum(units)' } },
    { id: 'list', kind: 'table', dataset: 'sales', columns: [{ column: 'customer' }, { measure: { expr: 'sum(units)' } }] },
    { id: 'lines', kind: 'line', dataset: 'sales', x: { column: 'date' }, series: { column: 'region' }, y: [{ measure: { expr: 'avg("unit price")' } }] },
  ],
};
const COLUMNS = ['date', 'order_id', 'customer', 'region', 'product', 'units', 'unit price', 'revenue'];

test('a part’s axis, slice, series and table columns, then the columns its measures name', () => {
  assert.deepEqual(usedColumnsOf(definition, 'by-region', COLUMNS), ['region', 'revenue']);
  assert.deepEqual(usedColumnsOf(definition, 'aov', COLUMNS), ['revenue', 'order_id']);
  assert.deepEqual(usedColumnsOf(definition, 'split', COLUMNS), ['product', 'units']);
  assert.deepEqual(usedColumnsOf(definition, 'list', COLUMNS), ['customer', 'units']);
  assert.deepEqual(usedColumnsOf(definition, 'lines', COLUMNS), ['date', 'region', 'unit price']);
});

test('a traced cell’s own column comes first; unknown parts and junk use nothing', () => {
  assert.deepEqual(usedColumnsOf(definition, 'by-region', COLUMNS, 'units'), ['units', 'region', 'revenue']);
  assert.deepEqual(usedColumnsOf(definition, 'nope', COLUMNS), []);
  assert.deepEqual(usedColumnsOf(null, 'by-region', COLUMNS), []);
  assert.deepEqual(usedColumnsOf({ parts: 'x', formulas: 7 }, 'by-region', COLUMNS), []);
});

test('the order puts the used columns first and keeps the rest as they came', () => {
  assert.deepEqual(columnOrder(COLUMNS, ['region', 'revenue']), [3, 7, 0, 1, 2, 4, 5, 6]);
  assert.deepEqual(columnOrder(COLUMNS, []), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(columnOrder(['a', 'a', 'b'], ['b']), [2, 0, 1]);
});

test('the first rows show a number column the way the file wrote it: one count of decimals for the column, no grouping (round 2 P10)', async () => {
  const { columnDecimals, numberAsRead } = await import('../../../src/ui/model/data-rows-model.ts');
  assert.equal(columnDecimals([10, 47.5, 122.25, null, 'x']), 2);
  assert.equal(columnDecimals([1, 14, 27]), 0);
  assert.equal(columnDecimals([3777922.0100000035]), 2, 'float noise is not decimals');
  assert.equal(columnDecimals([0.1 + 0.2]), 1);
  assert.equal(columnDecimals([1e-9]), 6, 'capped');
  assert.equal(numberAsRead(10, 2, 'en-GB'), '10.00');
  assert.equal(numberAsRead(47.5, 2, 'en-GB'), '47.50');
  assert.equal(numberAsRead(1234.5, 2, 'en-GB'), '1234.50');
  assert.equal(numberAsRead(1234.5, 2, 'de-DE'), '1234,50');
  assert.equal(numberAsRead(14, 0, 'en-GB'), '14');
});

test('the first rows show the file’s own text when the service sends it, else the typed value as the file had it (round 3 P5)', async () => {
  const { fileTextOf, firstRowsCell } = await import('../../../src/ui/model/data-rows-model.ts');
  // The field present, as a grid beside the typed rows.
  const answer = { columns: [{ name: 'price', type: 'number' }, { name: 'day', type: 'date' }], rows: [[10, 1798070400000], [20, null]], text: [['10.00', '2026-12-20'], ['20.00', '']], total: 2 };
  assert.equal(fileTextOf(answer, 0, 0), '10.00');
  assert.equal(fileTextOf(answer, 0, 1), '2026-12-20');
  assert.equal(fileTextOf(answer, 1, 1), '', 'an empty cell is empty text');
  // Or on each cell.
  assert.equal(fileTextOf({ rows: [[{ value: 30, text: '30.00' }]] }, 0, 0), '30.00');
  // Absent, short or the wrong shape: null, never a throw.
  assert.equal(fileTextOf({ rows: [[10]] }, 0, 0), null);
  assert.equal(fileTextOf({ rows: [[10]], text: 'x' }, 0, 0), null);
  assert.equal(fileTextOf({ rows: [[10]], text: [[5]] }, 0, 0), null);
  assert.equal(fileTextOf(null, 0, 0), null);
  // A cell: the file's text wins (invisible and bidi marks dropped); else the column's decimals.
  const o = { decimals: 2, locale: 'en-GB', timeZone: 'UTC' };
  assert.equal(firstRowsCell('10.00', 10, 'number', o), '10.00');
  assert.equal(firstRowsCell('2026-12-20', 1798070400000, 'date', o), '2026-12-20');
  assert.equal(firstRowsCell('‮evil', 'evil', 'text', o), 'evil');
  assert.equal(firstRowsCell(null, 47.5, 'number', o), '47.50');
  assert.equal(firstRowsCell(null, null, 'number', o), '');
  assert.equal(firstRowsCell(null, 'Paid', 'text', o), 'Paid');
});
