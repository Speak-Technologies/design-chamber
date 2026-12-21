// Saved rows (documentation/specs/phase-4-data-technical.md AD-D13), the pure half shared by the service and the
// guest fake: the body's ops read strictly, then applied all or nothing to the file's own rows list, every value
// checked against its column's type and `allowed` list, the caps held, the rows the reader left out kept in place.
//
// Mutations that must turn this red (each run): drop the type check in `checkSavedValue`; drop the `allowed` check;
// count rows the reader kept instead of the file's list for the cap; let `delete` find a row the reader left out.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applySavedOps, checkSavedValue, parseSavedOps, savedFileText, savedMisfits, SAVED_SENTENCES } from '../../../src/shared/data/saved-ops.ts';
import { parseSaved } from '../../../src/shared/data/rows.ts';
import type { Dataset, RowValue } from '../../../src/shared/data/types.ts';
import { DATA_SAVED_BYTES_MAX, DATA_SAVED_OPS_MAX, DATA_SAVED_ROWS_MAX } from '../../../src/shared/limits.ts';

const DATASET: Dataset = {
  id: 'targets',
  title: 'Targets',
  columns: [
    { name: 'region', type: 'text', allowed: ['EU', 'US'] },
    { name: 'goal', type: 'number' },
    { name: 'due', type: 'date' },
    { name: 'done', type: 'yesno' },
    { name: '__proto__', type: 'text' },
  ],
  source: { kind: 'saved' },
};
const NOW = '2026-12-21T10:00:00.000Z';
const ids = (): (() => string) => {
  let n = 0;
  return () => `s_${String((n += 1)).padStart(10, '0')}`;
};
const row = (id: string, values: Record<string, unknown>) => ({ id, values, updated: '2026-12-01T00:00:00.000Z' });

test('saved ops: the body is read strictly, with plain sentences', () => {
  assert.deepEqual(parseSavedOps([]), { ok: true, ops: [] });
  const bad = (value: unknown): string => {
    const parsed = parseSavedOps(value);
    assert.equal(parsed.ok, false);
    return parsed.ok ? '' : parsed.refusal.message;
  };
  assert.match(bad('nope'), /list of changes/);
  assert.match(bad(Array.from({ length: DATA_SAVED_OPS_MAX + 1 }, () => ({ op: 'delete', row: 's_0000000001' }))), /at most 50 changes/);
  assert.match(bad([{ op: 'drop', row: 's_0000000001' }]), /isn't one Design Chamber knows/);
  assert.match(bad([{ op: 'delete', row: '../x' }]), /isn't a saved row/);
  assert.match(bad([{ op: 'set', row: 's_0000000001', column: 'goal', value: { $gt: 1 } }]), /characters\), a number, yes or no, or empty/);
  assert.match(bad([{ op: 'set', row: 's_0000000001', column: 'goal', value: 1, extra: true }]), /has no "extra"/);
  assert.match(bad([{ op: 'add', values: { goal: 'x'.repeat(10_001) } }]), /characters\), a number, yes or no, or empty/);
  assert.match(bad([{ op: 'add', values: [] }]), /values are an object/);
  // A column named __proto__ is just a key on a record with no prototype.
  const parsed = parseSavedOps(JSON.parse('[{"op":"add","values":{"__proto__":"x","goal":1}}]'));
  assert.equal(parsed.ok, true);
  if (parsed.ok && parsed.ops[0]?.op === 'add') {
    assert.equal(Object.getPrototypeOf(parsed.ops[0].values), null);
    assert.equal(parsed.ops[0].values.__proto__, 'x');
  }
});

test('saved ops: a value must fit its column type and allowed list', () => {
  const column = (name: string) => DATASET.columns.find((one) => one.name === name) ?? assert.fail(name);
  assert.deepEqual(checkSavedValue(column('goal'), 12), { ok: true, value: 12 });
  assert.deepEqual(checkSavedValue(column('goal'), ' 12 '), { ok: true, value: '12' });
  assert.equal(checkSavedValue(column('goal'), 'twelve').ok, false);
  assert.equal(checkSavedValue(column('due'), '2026-02-30').ok, false);
  assert.deepEqual(checkSavedValue(column('due'), '2026-02-03'), { ok: true, value: '2026-02-03' });
  assert.equal(checkSavedValue(column('done'), 7).ok, false);
  assert.deepEqual(checkSavedValue(column('done'), true), { ok: true, value: true });
  assert.deepEqual(checkSavedValue(column('region'), 'EU'), { ok: true, value: 'EU' });
  const notAllowed = checkSavedValue(column('region'), 'Mars');
  assert.equal(notAllowed.ok, false);
  if (!notAllowed.ok) assert.equal(notAllowed.message, '"Mars" isn\'t one of the values the column "region" allows. Nothing was saved.');
  const notNumber = checkSavedValue(column('goal'), 'twelve');
  if (!notNumber.ok) assert.equal(notNumber.message, '"twelve" doesn\'t fit the column "goal", which holds numbers. Nothing was saved.');
  // Blank is always allowed and stored as null.
  assert.deepEqual(checkSavedValue(column('region'), '  '), { ok: true, value: null });
  // Text is stored cleaned: no invisible characters.
  assert.deepEqual(checkSavedValue(column('__proto__'), 'a​b'), { ok: true, value: 'ab' });
});

test('saved ops: add, set and delete apply in order, all or nothing, keeping rows the reader left out', () => {
  const raw = [row('s_aaaaaaaaaa', { region: 'EU', goal: 5 }), { broken: true }, row('s_bbbbbbbbbb', { region: 'US', goal: 7 })];
  const ops = parseSavedOps([
    { op: 'add', values: { region: 'US', goal: 3 } },
    { op: 'set', row: 's_aaaaaaaaaa', column: 'goal', value: 6 },
    { op: 'delete', row: 's_bbbbbbbbbb' },
  ]);
  assert.ok(ops.ok);
  const applied = applySavedOps({ dataset: DATASET, rows: raw, live: ['s_aaaaaaaaaa', null, 's_bbbbbbbbbb'], ops: ops.ops, now: NOW, newId: ids() });
  assert.ok(applied.ok);
  assert.deepEqual(applied.counts, { added: 1, changed: 1, deleted: 1 });
  assert.deepEqual(applied.rows[1], { broken: true }, 'the row the reader left out stays where it was');
  assert.equal(applied.rows.length, 3);
  assert.deepEqual(applied.rows[0], { id: 's_aaaaaaaaaa', values: { region: 'EU', goal: 6 }, updated: NOW });
  assert.deepEqual(applied.rows[2], { id: 's_0000000001', values: { region: 'US', goal: 3 }, updated: NOW });
  assert.deepEqual(applied.removed, [{ index: 2, row: raw[2] }]);
  assert.deepEqual(raw[0], row('s_aaaaaaaaaa', { region: 'EU', goal: 5 }), 'the input is not changed');

  // One bad op refuses the whole body.
  const mixed = parseSavedOps([{ op: 'add', values: { goal: 1 } }, { op: 'set', row: 's_aaaaaaaaaa', column: 'goal', value: 'lots' }]);
  assert.ok(mixed.ok);
  const refused = applySavedOps({ dataset: DATASET, rows: raw, live: ['s_aaaaaaaaaa', null, 's_bbbbbbbbbb'], ops: mixed.ops, now: NOW, newId: ids() });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.refusal.code, 'invalid');
});

test('saved ops: a row the reader left out, or one gone, is not found; unknown columns are refused', () => {
  // The reader leaves this row out (its time isn't a date), so the user's ops can't reach it.
  const raw = [{ id: 's_aaaaaaaaaa', values: { goal: 1 }, updated: 'not a date' }];
  const del = parseSavedOps([{ op: 'delete', row: 's_aaaaaaaaaa' }]);
  assert.ok(del.ok);
  const gone = applySavedOps({ dataset: DATASET, rows: raw, live: [null], ops: del.ops, now: NOW, newId: ids() });
  assert.deepEqual(gone, { ok: false, refusal: { code: 'not-found', message: SAVED_SENTENCES.rowGone } });
  const unknown = parseSavedOps([{ op: 'add', values: { colour: 'red' } }]);
  assert.ok(unknown.ok);
  const refused = applySavedOps({ dataset: DATASET, rows: [], live: [], ops: unknown.ops, now: NOW, newId: ids() });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.refusal.message, 'This table has no column "colour". Nothing was saved.');
  // A row added then deleted in the same body counts as nothing.
  const both = parseSavedOps([{ op: 'add', values: { goal: 1 } }, { op: 'delete', row: 's_0000000001' }]);
  assert.ok(both.ok);
  const none = applySavedOps({ dataset: DATASET, rows: [], live: [], ops: both.ops, now: NOW, newId: ids() });
  assert.ok(none.ok);
  assert.deepEqual(none.counts, { added: 0, changed: 0, deleted: 0 });
  assert.deepEqual(none.removed, []);
});

test('saved ops: the row cap counts the file list, and a new id never repeats one in the file', () => {
  const full = Array.from({ length: DATA_SAVED_ROWS_MAX }, (_, n) => (n === 0 ? row('s_0000000001', {}) : { junk: n }));
  const add = parseSavedOps([{ op: 'add', values: {} }]);
  assert.ok(add.ok);
  const refused = applySavedOps({ dataset: DATASET, rows: full, live: full.map((_, n) => (n === 0 ? 's_0000000001' : null)), ops: add.ops, now: NOW, newId: ids() });
  assert.deepEqual(refused, { ok: false, refusal: { code: 'invalid', message: 'This table is full: 5,000 rows is the limit.' } });
  const taken = applySavedOps({ dataset: DATASET, rows: [row('s_0000000001', {})], live: ['s_0000000001'], ops: add.ops, now: NOW, newId: ids() });
  assert.ok(taken.ok);
  assert.equal((taken.rows[1] as { id: string }).id, 's_0000000002');
});

test('saved ops: the file text keeps unknown keys, and parses back to the same rows', () => {
  const text = savedFileText({ schema: 'design-chamber/saved@1', dataset: 'targets', agentNote: 'keep', rows: [] }, [row('s_aaaaaaaaaa', { goal: 1 })]);
  const parsed = parseSaved(text);
  assert.ok(parsed.ok);
  assert.equal(parsed.file.rows[0]?.values.goal, 1);
  assert.match(text, /"agentNote": "keep"/);
  assert.ok(Buffer.byteLength(text) < DATA_SAVED_BYTES_MAX);
});

test('saved misfits: values that no longer fit their column after data.json changed are counted, by column', () => {
  const dataset = { id: 'targets', title: 'Targets', columns: [{ name: 'region', type: 'text', allowed: ['EU', 'US'] }, { name: 'goal', type: 'number' }, { name: 'due', type: 'date' }], source: { kind: 'saved' } } as unknown as Dataset;
  const row = (id: string, values: Record<string, RowValue>) => ({ id, values, updated: '2026-12-01T00:00:00.000Z' });
  const file = {
    schema: 'design-chamber/saved@1' as const,
    dataset: 'targets',
    rows: [row('s_aaaaaaaaaa', { region: 'EU', goal: 10, due: '2026-12-31' }), row('s_bbbbbbbbbb', { region: 'Mars', goal: 'lots', due: null }), row('s_cccccccccc', { goal: 'many', gone: 'x' })],
  };
  assert.deepEqual(savedMisfits(dataset, file), { count: 3, columns: ['region', 'goal'] });
  assert.deepEqual(savedMisfits(dataset, { ...file, rows: [file.rows[0] as (typeof file.rows)[number]] }), { count: 0, columns: [] });
});
