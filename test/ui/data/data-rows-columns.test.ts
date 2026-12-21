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
