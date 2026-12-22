// Present on a data page as pure decisions (WP-D6, AD-D15): the slides are the story's steps, or with no story the layout's
// rows; a row is cut down to its own parts with the span the agent gave them; the start and the way back stay inside the
// sequence; and a page with nothing on it says why Present is off.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { presentReason, presentSlidesOf, reconcileSlide, rowDefinition, startSlide, PRESENT_WORDS } from '../../../src/ui/model/data-present-model.ts';

const parts = [
  { id: 'revenue', kind: 'number', title: 'Revenue', value: { expr: 'count(orders)' } },
  { id: 'orders', kind: 'number', title: 'Orders', value: { expr: 'count(orders)' } },
  { id: 'trend', kind: 'line', title: 'Trend', dataset: 'orders', x: { column: 'day' }, y: [{ measure: { expr: 'count()' } }] },
];
const base = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: [{ name: 'day', type: 'date' }], source: { kind: 'file', path: 'sources/orders.csv' } }],
  parts,
  layout: { rows: [{ parts: [{ part: 'revenue', span: 1 }, { part: 'orders', span: 1 }] }, { parts: [{ part: 'trend', span: 4 }] }] },
};

describe('the slides', () => {
  test('a story is its steps, named by their titles, else "Step 2"', () => {
    const slides = presentSlidesOf({ ...base, story: [{ id: 'one', title: 'Where we are', text: 'Revenue grew.', parts: ['revenue'] }, { id: 'two', text: 'It was {{revenue}} in all.', parts: ['trend'] }] });
    assert.deepEqual(slides, [
      { kind: 'step', step: 1, id: 'one', hasValues: false, name: 'Where we are' },
      { kind: 'step', step: 2, id: 'two', hasValues: true, name: 'Step 2' },
    ]);
  });

  test('a page with no story is its layout rows, each named by its first titled part', () => {
    const slides = presentSlidesOf(base);
    assert.equal(slides.length, 2);
    assert.deepEqual(slides.map((slide) => (slide.kind === 'row' ? slide.parts : null)), [['revenue', 'orders'], ['trend']]);
    assert.deepEqual(slides.map((slide) => slide.name), ['Revenue', 'Trend']);
  });

  test('a page with nothing to lay out, or anything that is not a page, has no slides', () => {
    for (const bad of [null, undefined, 3, 'x', [], {}, { ...base, parts: [] }]) assert.deepEqual(presentSlidesOf(bad), []);
  });
});

describe('a row as a slide of its own', () => {
  test('keeps its parts and the spans the agent gave, and nothing else', () => {
    const rows = presentSlidesOf(base);
    const first = rows[0];
    assert.ok(first && first.kind === 'row');
    const cut = rowDefinition(base, first) as { parts: { id: string }[]; layout: { rows: { parts: { part: string; span?: number }[] }[] } };
    assert.deepEqual(cut.parts.map((part) => part.id), ['revenue', 'orders']);
    assert.deepEqual(cut.layout.rows, [{ parts: [{ part: 'revenue', span: 1 }, { part: 'orders', span: 1 }] }]);
  });

  test('a definition that is not an object is an empty page, never a throw', () => {
    const row: Parameters<typeof rowDefinition>[1] = { kind: 'row', parts: ['a'], spans: {}, name: 'Row 1' };
    for (const bad of [null, undefined, 4, 'x', []]) assert.deepEqual((rowDefinition(bad, row) as { parts: unknown[] }).parts, []);
  });
});

describe('where Present starts and returns to', () => {
  test('the start is held inside the sequence, the first when there is none', () => {
    assert.equal(startSlide(4, null), 0);
    assert.equal(startSlide(4, 2), 2);
    assert.equal(startSlide(4, 9), 3);
    assert.equal(startSlide(4, -3), 0);
    assert.equal(startSlide(4, Number.NaN), 0);
    assert.equal(startSlide(0, 2), 0);
  });

  test('a page read again mid-Present keeps the place when it is still there, else the last, and ends when nothing is left', () => {
    assert.equal(reconcileSlide(1, 4), 1);
    assert.equal(reconcileSlide(5, 3), 2);
    assert.equal(reconcileSlide(0, 0), null);
  });

  test('says why it is off: loading first, then nothing to show', () => {
    assert.equal(presentReason(3, false), null);
    assert.equal(presentReason(0, false), PRESENT_WORDS.nothing);
    assert.match(presentReason(3, true) ?? '', /numbers have loaded/);
  });
});
