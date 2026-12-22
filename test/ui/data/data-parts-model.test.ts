import assert from 'node:assert/strict';
import { test } from 'node:test';

import { anchorOf, canMove, hiddenPartsOf, markIsPoint, pointOfRef, pointWords, showAsChoices } from '../../../src/ui/model/data-parts-model.ts';

const measure = { expr: 'sum(amount)' };
const definition = {
  schema: 'design-chamber/data@1',
  datasets: [],
  parts: [
    { id: 'sales', kind: 'bar', title: 'Sales', dataset: 'orders', x: { column: 'region' }, y: [{ measure }] },
    { id: 'split', kind: 'bar', title: 'Split', dataset: 'orders', x: { column: 'region' }, y: [{ measure }], series: { column: 'channel' } },
    { id: 'secret', kind: 'text', text: 'Note to self\nsecond line', hidden: true },
    { id: 'total', kind: 'number', title: 'Total', value: measure },
  ],
};
const chart = (values: unknown[], type = 'text', numbers: number[] = [1, 2]) => ({ kind: 'chart', x: { format: { type }, values }, series: [{ name: 'a', values: numbers }] });

test('show as offers only kinds that fit the data', () => {
  assert.deepEqual(showAsChoices(definition, 'sales', chart(['EU', 'UK'])), ['line', 'area', 'donut']);
  // A series can't be a donut; dates along the bottom allow a scatter; nothing below zero goes in a donut.
  assert.deepEqual(showAsChoices(definition, 'split', chart(['EU'])), ['line', 'area']);
  assert.deepEqual(showAsChoices(definition, 'sales', chart(['2026-01-01'], 'date')), ['line', 'area', 'scatter', 'donut']);
  assert.deepEqual(showAsChoices(definition, 'sales', chart(['EU', 'UK'], 'text', [5, -1])), ['line', 'area']);
  assert.deepEqual(showAsChoices(definition, 'total', null), []);
  assert.deepEqual(showAsChoices(definition, 'missing', null), []);
});

test('move is offered only where it would do something', () => {
  assert.equal(canMove(definition, 'sales', 'up'), false);
  assert.equal(canMove(definition, 'sales', 'down'), true);
  assert.equal(canMove(definition, 'total', 'down'), false);
});

test('hidden parts are named for the page menu', () => {
  assert.deepEqual(hiddenPartsOf(definition), [{ id: 'secret', name: 'Note to self' }]);
});

test('a pin keeps its point by data, whatever draws it', () => {
  const bar = { part: 'sales', slot: 'point' as const, key: { x: 'March', series: 'EU' } };
  const anchor = anchorOf('sales', bar, 'March, EU');
  assert.deepEqual(anchor.point, { series: 'EU', x: 'March', row: null });
  assert.ok(anchor.point !== null && markIsPoint({ ...bar }, anchor.point));
  assert.ok(anchor.point !== null && !markIsPoint({ ...bar, key: { x: 'April', series: 'EU' } }, anchor.point));
  assert.ok(anchor.point !== null && !markIsPoint({ part: 'sales', slot: 'value', key: {} }, anchor.point));
  assert.equal(pointWords(anchor.point), 'March, EU');
  assert.equal(pointOfRef({ part: 'total', slot: 'value', key: {} }), null);
  assert.deepEqual(pointOfRef({ part: 't', slot: 'cell', key: { row: 'o3', column: 'amount' } }), { series: 'amount', x: null, row: 'o3' });
});
