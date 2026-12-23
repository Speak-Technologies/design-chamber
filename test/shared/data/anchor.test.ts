// A data comment's anchor (documentation/specs/phase-4-data-technical.md AD-D17): a part, or one point of it, by data.
// The stored reader rebuilds known keys only and cleans every string; the request reader refuses instead of trimming.
//
// Mutations that must turn it red: skip the control-character clean; let parseDataAnchorInput accept an unknown key.
// (The 4 KiB cap is a backstop: the per-string caps keep an anchor near 2 KB at most, so no input reaches it.)

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dataAnchorWords, parseDataAnchor, parseDataAnchorInput } from '../../../src/shared/data/anchor.ts';
import type { DataCommentAnchor } from '../../../src/shared/data/types.ts';

test('data anchor: a stored anchor keeps its known keys, cleaned, and drops everything else', () => {
  assert.deepEqual(parseDataAnchor({ part: 'by-region', point: null, label: 'By region' }), { part: 'by-region', point: null, label: 'By region' });
  assert.deepEqual(parseDataAnchor({ part: 'by-region', label: 'x' }), { part: 'by-region', point: null, label: 'x' });
  assert.deepEqual(
    parseDataAnchor({ part: 'by-region', point: { series: 'EU‮', x: 3, row: null, extra: 1 }, label: 'March\n EU\u0000', html: '<b>' }),
    { part: 'by-region', point: { series: 'EU', x: 3, row: null }, label: 'March EU' },
  );
  const long = parseDataAnchor({ part: 'p', point: { series: 's'.repeat(500), x: null, row: null }, label: 'l'.repeat(500) }) as unknown as DataCommentAnchor;
  assert.equal(long.label.length, 120);
  assert.equal(long.point?.series?.length, 120);
  // Not an anchor: no part, a bad id, a point of the wrong shape, a number where a name goes, NaN.
  for (const bad of [
    null,
    [],
    'x',
    { label: 'x' },
    { part: '../x', label: 'x' },
    { part: '__proto__', point: null },
    { part: 'p', point: [], label: 'x' },
    { part: 'p', point: { series: 3, x: null, row: null }, label: 'x' },
    { part: 'p', point: { series: null, x: { a: 1 }, row: null }, label: 'x' },
    { part: 'p', point: { series: null, x: Number.NaN, row: null }, label: 'x' },
  ]) {
    assert.equal(parseDataAnchor(bad), null, JSON.stringify(bad));
  }
});

test('data anchor: a new comment\'s anchor is refused, not trimmed, when it has an unknown key or an over-long string', () => {
  assert.notEqual(parseDataAnchorInput({ part: 'p', point: { series: null, x: '2024-03', row: null }, label: 'March' }), null);
  for (const bad of [
    { part: 'p', point: null, label: 'x', extra: 1 },
    { part: 'p', point: { series: null, x: null, row: null, more: 1 }, label: 'x' },
    { part: 'p', point: { series: null, x: null }, label: 'x' },
    { part: 'p', point: null, label: 'l'.repeat(121) },
    { part: 'p', point: { series: 's'.repeat(121), x: null, row: null }, label: 'x' },
    { part: 'p', label: 'x' },
    JSON.parse('{"part":"p","point":null,"label":"x","__proto__":{"polluted":true}}') as unknown,
  ]) {
    assert.equal(parseDataAnchorInput(bad), null, JSON.stringify(bad));
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('data anchor: the point in plain words', () => {
  assert.equal(dataAnchorWords({ part: 'p', point: null, label: 'x' }), '');
  assert.equal(dataAnchorWords({ part: 'p', point: { series: 'EU', x: '2024-03', row: null }, label: 'x' }), '2024-03, EU');
  assert.equal(dataAnchorWords({ part: 'p', point: { series: null, x: 0, row: null }, label: 'x' }), '0');
  assert.equal(dataAnchorWords({ part: 'p', point: { series: null, x: null, row: 's_abcdefghij' }, label: 'x' }), 'row s_abcdefghij');
});
