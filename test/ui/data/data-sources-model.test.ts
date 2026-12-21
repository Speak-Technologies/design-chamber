// The pure rules of the Sources panel (WP-D1e E2): the order, each source's words and chip, the actions it offers on
// this device, the head line, ages and sizes, and the Undo notice's sentence.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DatasetView } from '../../../src/shared/api.ts';
import { addedLine, ageText, orderSources, removedLine, shapeText, sizeText, sourceRow, sourcesHeadLine, SOURCES_READ_ONLY, STATUS_CHIP } from '../../../src/ui/model/data-sources-model.ts';

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();

const dataset = (over: Partial<DatasetView> = {}): DatasetView => ({
  id: 'orders',
  title: 'Orders',
  kind: 'file',
  rows: 50_000,
  columns: 6,
  bytes: 4_200_000,
  status: 'fresh',
  reason: null,
  acceptedAt: ago(12 * 60_000),
  by: null,
  source: { summary: 'sources/orders.csv', full: null, tool: null, link: null, file: { name: 'orders.csv', encoding: 'UTF-8', delimiter: ',', sheet: null } },
  approval: 'none',
  certifiedIn: null,
  verified: null,
  badValues: 0,
  usedBy: [],
  ...over,
});

test('failed and held back first, then stale and changed, then the rest, each by name', () => {
  const list = [
    dataset({ id: 'z', title: 'Zebra' }),
    dataset({ id: 's', title: 'Signups', status: 'stale' }),
    dataset({ id: 'a', title: 'accounts' }),
    dataset({ id: 'r', title: 'Returns', status: 'unreadable' }),
    dataset({ id: 'h', title: 'Held', status: 'held' }),
  ];
  assert.deepEqual(orderSources(list).map((d) => d.id), ['h', 'r', 's', 'a', 'z']);
  // The input is not changed.
  assert.equal(list[0]?.id, 'z');
});

test('a file source: kind, file name, rows × columns, size and age; no chip while fresh; Replace, Show in folder and Remove', () => {
  const row = sourceRow(dataset(), { nowMs: NOW, phone: false });
  assert.equal(row.kind, 'File');
  assert.equal(row.detail, 'orders.csv');
  assert.equal(row.meta, '50,000 rows × 6 columns · 4.2 MB · Read 12 min ago');
  assert.equal(row.chip, null);
  assert.deepEqual(row.actions.map((a) => a.id), ['replace', 'reveal', 'remove']);
  assert.equal(row.actions.find((a) => a.id === 'remove')?.destructive, true);
});

test('on a phone Show in folder is left out: it acts on the computer', () => {
  assert.deepEqual(sourceRow(dataset(), { nowMs: NOW, phone: true }).actions.map((a) => a.id), ['replace', 'remove']);
});

test('a source that is not a file can be removed but not replaced', () => {
  const row = sourceRow(dataset({ kind: 'calc', source: { summary: 'Revenue by month', full: null, tool: null, link: null, file: null } }), { nowMs: NOW, phone: false });
  assert.equal(row.kind, 'Calculated');
  assert.equal(row.detail, 'Revenue by month');
  assert.deepEqual(row.actions.map((a) => a.id), ['remove']);
});

test('a problem says its reason and its chip in words; bad values and the parts that use it are counted', () => {
  const row = sourceRow(dataset({ status: 'unreadable', reason: "An unclosed quote starts on line 4. The file isn't usable.", badValues: 312, usedBy: ['a', 'b', 'c'], rows: null }), { nowMs: NOW, phone: false });
  assert.deepEqual(row.chip, { label: 'Couldn’t read', tone: 'error' });
  assert.equal(row.problem, 'An unclosed quote starts on line 4. The file isn’t usable.');
  assert.equal(row.badValues, '312 values couldn’t be read and show as blank.');
  assert.equal(row.usedBy, 'Used by 3 parts');
  assert.equal(row.meta, '6 columns · 4.2 MB · Read 12 min ago');
});

test('every status has a chip with words', () => {
  for (const [status, chip] of Object.entries(STATUS_CHIP)) {
    assert.ok(chip.label.length > 0, status);
    assert.doesNotMatch(chip.label, /'/, status);
  }
});

test('the head line counts sources and the ones that need a look', () => {
  assert.equal(sourcesHeadLine([]), '');
  assert.equal(sourcesHeadLine([dataset()]), '1 source');
  assert.equal(sourcesHeadLine([dataset(), dataset({ status: 'failed' }), dataset({ status: 'stale' })]), '3 sources · 1 needs a look · 1 stale');
});

test('ages and sizes read the same on every computer', () => {
  assert.equal(ageText(null, NOW), '');
  assert.equal(ageText('garbage', NOW), '');
  assert.equal(ageText(ago(10_000), NOW), 'just now');
  assert.equal(ageText(ago(3 * 3_600_000), NOW), '3 h ago');
  assert.equal(ageText(ago(26 * 3_600_000), NOW), 'yesterday');
  assert.equal(ageText(ago(5 * 86_400_000), NOW), '5 days ago');
  assert.equal(ageText(new Date(NOW + 60_000).toISOString(), NOW), 'just now');
  assert.equal(sizeText(null), null);
  assert.equal(sizeText(820), '820 B');
  assert.equal(sizeText(14_200), '14 KB');
  assert.equal(sizeText(48_000_000), '48 MB');
  assert.equal(shapeText(1, 1), '1 row × 1 column');
});

test('the Undo notice says what went and what it leaves behind; the added line offers the agent', () => {
  assert.equal(removedLine({ id: 'orders', title: 'Orders', kind: 'file', usedBy: [] }), 'Removed Orders. Its file went to the trash.');
  assert.equal(removedLine({ id: 'orders', title: 'Orders', kind: 'file', usedBy: ['a', 'b'] }), 'Removed Orders. Its file went to the trash. 2 parts used it and now say its data is gone.');
  assert.equal(removedLine({ id: 'orders', title: 'Totals', kind: 'calc', usedBy: ['a'] }), 'Removed Totals. 1 part used it and now says its data is gone.');
  assert.equal(addedLine('sales.csv'), 'Added sales.csv. Ask the agent to use it.');
});

test('a calculated source never says 0 columns: its rows when known, else that it is worked out (browser pass item 12)', () => {
  const calc = (rows: number | null, columns: number): string => sourceRow(dataset({ kind: 'calc', rows, columns, bytes: null, source: { summary: 'From orders', full: null, tool: null, link: null, file: null } }), { nowMs: NOW, phone: false }).meta;
  assert.doesNotMatch(calc(null, 0), /0 columns/);
  assert.match(calc(null, 0), /^Worked out from another source/);
  assert.match(calc(12, 0), /^12 rows/);
  assert.doesNotMatch(calc(12, 0), /columns/);
  assert.match(calc(12, 3), /^12 rows × 3 columns/);
});

test('a page a newer Design Chamber wrote is read only here: no Replace, no Remove, Show in folder stays (round 2 item 4)', () => {
  const row = sourceRow(dataset(), { nowMs: NOW, phone: false, readOnly: true });
  assert.deepEqual(row.actions.map((a) => a.id), ['reveal']);
  assert.deepEqual(sourceRow(dataset(), { nowMs: NOW, phone: true, readOnly: true }).actions, []);
  assert.match(SOURCES_READ_ONLY, /newer Design Chamber/);
});

test('a locked page says why its sources can’t be changed: a newer build wrote it, or data.json can’t be read (round 3 P4)', async () => {
  const { sourcesLockLine } = await import('../../../src/ui/model/data-sources-model.ts');
  assert.equal(sourcesLockLine('newer'), SOURCES_READ_ONLY);
  assert.match(sourcesLockLine('broken'), /data\.json can’t be read right now/);
  assert.match(sourcesLockLine('broken'), /chat/);
  assert.notEqual(sourcesLockLine('broken'), sourcesLockLine('newer'));
});
