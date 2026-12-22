// The DataCard's arguments (documentation/specs/phase-4-data.md BD-4): a model writes them, and text from a page or a
// ticket the agent read can steer that model, so both must be names the data routes accept (a page folder name and a
// part id) before anything is drawn or asked of the service.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DATA_ID_PATTERN, SLUG_PATTERN } from '../../src/shared/limits.ts';
import { parseBlockArgs } from '../../src/ui/model/block-args.ts';

const card = (slug: unknown, part: unknown) => parseBlockArgs('DataCard', { slug, part });

test('DataCard: a page folder name and a part id are read', () => {
  assert.deepEqual(card('store-performance', 'revenue'), { ok: true, block: { name: 'DataCard', slug: 'store-performance', part: 'revenue' } });
  assert.deepEqual(card(' sales ', ' orders-by-day '), { ok: true, block: { name: 'DataCard', slug: 'sales', part: 'orders-by-day' } }, 'spaces around a value are harmless');
  assert.equal(card('a', 'b').ok, true, 'one letter each');
});

test('DataCard: empty and missing values are refused', () => {
  for (const value of ['', '   ', undefined, null]) {
    assert.deepEqual(card(value, 'revenue'), { ok: false, reason: 'bad-data-card' }, `slug ${String(value)}`);
    assert.deepEqual(card('sales', value), { ok: false, reason: 'bad-data-card' }, `part ${String(value)}`);
  }
  assert.deepEqual(parseBlockArgs('DataCard', {}), { ok: false, reason: 'bad-data-card' });
  assert.deepEqual(parseBlockArgs('DataCard', { slug: 'sales' }), { ok: false, reason: 'bad-data-card' }, 'no part');
  assert.deepEqual(parseBlockArgs('DataCard', { part: 'revenue' }), { ok: false, reason: 'bad-data-card' }, 'no slug');
});

test('DataCard: hostile slugs and part ids are refused', () => {
  const bad = ['..', '../sales', 'sales/revenue', 'sales#revenue', '%2e%2e', 'Sales', 'a b', 'a\nb', 'sales\u0000', 'ａ', '\\\\server\\share', '/abs', 'c:\\x', '<img src=x onerror=alert(1)>', '"><b>x</b>', 'sales​'];
  for (const value of bad) {
    assert.equal(card(value, 'revenue').ok, false, `slug ${JSON.stringify(value)}`);
    assert.equal(card('sales', value).ok, false, `part ${JSON.stringify(value)}`);
  }
  // A part id starts with a letter (the data routes' own rule); a folder name may start with a digit.
  assert.equal(card('sales', '1st').ok, false);
  assert.equal(card('2026-sales', 'revenue').ok, true);
});

test('DataCard: over-long values are refused at the pattern limits', () => {
  assert.equal(card('a'.repeat(63), 'revenue').ok, true);
  assert.equal(card('a'.repeat(64), 'revenue').ok, false);
  assert.equal(card('sales', 'a'.repeat(48)).ok, true);
  assert.equal(card('sales', 'a'.repeat(49)).ok, false);
  assert.equal(card('a'.repeat(100_000), 'revenue').ok, false);
  assert.ok(SLUG_PATTERN.test('a'.repeat(63)) && DATA_ID_PATTERN.test('a'.repeat(48)), 'the limits above are the routes\' own');
});

test('DataCard: odd shapes never throw and never pass', () => {
  const weird: unknown[] = [0, true, [], {}, ['sales'], { toString: () => 'sales' }, Symbol('x'), 10n];
  for (const value of weird) {
    assert.doesNotThrow(() => card(value, 'revenue'));
    assert.equal(card(value, 'revenue').ok, false);
    assert.equal(card('sales', value).ok, false);
  }
  assert.equal(parseBlockArgs('DataCard', Object.create(null) as Record<string, unknown>).ok, false);
  // Extra arguments are not read.
  assert.deepEqual(parseBlockArgs('DataCard', { slug: 'sales', part: 'revenue', open: '../x' }), { ok: true, block: { name: 'DataCard', slug: 'sales', part: 'revenue' } });
});

test('the other blocks are unchanged by the fourth', () => {
  assert.equal(parseBlockArgs('DesignCard', { slug: 'sales' }).ok, true);
  assert.deepEqual(parseBlockArgs('NoSuchBlock', {}), { ok: false, reason: 'unknown-block' });
});
