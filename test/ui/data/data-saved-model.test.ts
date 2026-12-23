// The saved-rows table's pure half (phase-5-data-plan.md T11; AD-D13): the controls and values of each column type,
// the grid's keyboard model, and the compare-and-swap queue (one request at a time, 409 keeps the user's value and
// reads the file again, a service that is down keeps the typed value and sends it when it returns).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SavedRowsBody, SavedRowsResponse } from '../../../src/shared/api.ts';
import type { PartResult } from '../../../src/shared/api.ts';
import { parseDateTime } from '../../../src/shared/data/read/values.ts';
import {
  SAVED_FULL_SENTENCE,
  SAVED_OFFLINE_SENTENCE,
  badInputSentence,
  createSavedRowsController,
  datetimeFromEdit,
  displayCell,
  displayFromRaw,
  editInitial,
  editableTableOf,
  emptyEditableTableOf,
  gridNext,
  inputFor,
  pageLine,
  rowLabelOf,
  sameSavedValue,
  savedColumnsOf,
  savedTableFull,
  toggleYesNo,
  undoTitleFor,
  validateSavedCell,
  valueFromEdit,
  zonedValues,
  type SavedColumn,
  type SavedLeft,
} from '../../../src/ui/model/data-saved-model.ts';

const opts = { locale: 'en-US', timeZone: 'UTC' };
const columns: SavedColumn[] = [
  { name: 'region', label: 'Region', type: 'text' },
  { name: 'target', label: 'Target', type: 'money', currency: 'EUR' },
  { name: 'share', label: 'Share', type: 'percent' },
  { name: 'owner', label: 'Owner', type: 'text' },
  { name: 'status', label: 'Status', type: 'text', allowed: ['On track', 'At risk', 'Behind'] },
  { name: 'done', label: 'Done', type: 'yesno' },
  { name: 'review', label: 'Review', type: 'date' },
  { name: 'updated', label: 'Updated', type: 'datetime' },
];

test('savedColumnsOf reads the part order, names and allowed lists from data.json, with safe defaults', () => {
  const out = savedColumnsOf({
    definition: {
      datasets: [{ id: 'targets', columns: [{ name: 'region', type: 'text' }, { name: 'target', type: 'money', currency: 'EUR' }, { name: 'status', type: 'text', allowed: ['On track', 'At risk'] }, { name: 'done', type: 'yesno' }] }],
      parts: [{ id: 'table', kind: 'table', columns: [{ column: 'region' }, { column: 'target' }, { column: 'status' }, { column: 'done' }] }],
    },
    partId: 'table',
    datasetId: 'targets',
    columns: [
      { name: 'region', label: 'Region', format: { type: 'text' } },
      { name: 'target', label: 'Target', format: { type: 'money', currency: 'EUR' } },
      { name: 'status', label: 'Status', format: { type: 'text' } },
      { name: 'done', label: 'Done', format: { type: 'yesno' } },
    ],
  });
  assert.deepEqual(out.map((c) => [c.name, c.label, c.type]), [
    ['region', 'Region', 'text'],
    ['target', 'Target', 'money'],
    ['status', 'Status', 'text'],
    ['done', 'Done', 'yesno'],
  ]);
  assert.equal(out[1]?.currency, 'EUR');
  assert.deepEqual(out[2]?.allowed, ['On track', 'At risk']);
});

test('savedColumnsOf falls back to the result columns when the definition is unreadable', () => {
  const out = savedColumnsOf({
    definition: { datasets: [{ id: 'targets', columns: 'no' }], parts: [] },
    partId: 'table',
    datasetId: 'targets',
    columns: [{ name: 'Target', label: 'Target', format: { type: 'money', currency: 'USD' } }, { name: 'x', format: { type: 'date' } }],
  });
  assert.equal(out.length, 2);
  assert.equal(out[0]?.name, 'Target');
  assert.equal(out[0]?.type, 'money');
  assert.equal(out[0]?.currency, 'USD');
  assert.equal(out[1]?.type, 'date');
});

test('editableTableOf returns only an ok, editable table result', () => {
  const table = { kind: 'table' as const, part: 't', title: 'T', columns: [], rows: [], total: 0, dataset: 'targets', editable: true };
  assert.equal(editableTableOf({ part: 't', state: 'ok', message: null, asOf: null, stale: false, data: table })?.editable, true);
  assert.equal(editableTableOf({ part: 't', state: 'ok', message: null, asOf: null, stale: false, data: { ...table, editable: false } }), null);
  assert.equal(editableTableOf({ part: 't', state: 'error', message: 'x', asOf: null, stale: false, data: table }), null);
  assert.equal(editableTableOf(null), null);
});

test('each column type gets its own control', () => {
  assert.equal(inputFor({ type: 'text' }).kind, 'text');
  assert.equal(inputFor({ type: 'number' }).kind, 'number');
  assert.equal(inputFor({ type: 'money' }).kind, 'number');
  assert.equal(inputFor({ type: 'percent' }).kind, 'number');
  assert.equal(inputFor({ type: 'date' }).kind, 'date');
  assert.equal(inputFor({ type: 'datetime' }).kind, 'datetime');
  assert.equal(inputFor({ type: 'yesno' }).kind, 'checkbox');
  const select = inputFor({ type: 'text', allowed: ['On track', 'At risk'] });
  assert.equal(select.kind, 'select');
  assert.deepEqual(select.options, ['On track', 'At risk']);
  // An allowed list wins over the type's own control.
  assert.equal(inputFor({ type: 'yesno', allowed: ['yes', 'no'] }).kind, 'select');
});

test('cells read and edit by their type, and blank is empty', () => {
  const [region, target, share, , status, done, review, updated] = columns;
  assert.equal(displayCell(null, region!, opts), '');
  assert.equal(displayCell('EU', region!, opts), 'EU');
  assert.equal(displayCell(450000, target!, opts), '€450,000.00');
  assert.equal(displayFromRaw('450000', target!, opts), '€450,000.00');
  assert.equal(displayFromRaw('lots', target!, opts), 'lots');
  assert.equal(displayCell(0.125, share!, opts), '12.5%');
  assert.equal(displayCell(true, done!, opts), 'Yes');
  assert.equal(displayCell(19723, review!, { locale: 'en-US', timeZone: 'UTC' }), 'Jan 1, 2024');
  assert.equal(displayCell(Date.UTC(2026, 0, 2, 9, 30), updated!, { locale: 'en-US', timeZone: 'UTC' }), 'Jan 2, 2026, 09:30 AM');

  assert.equal(editInitial(450000, target!, opts), '450000');
  assert.equal(editInitial('450000', target!, opts), '450000');
  assert.equal(editInitial(0.125, share!, opts), '12.5');
  assert.equal(editInitial('12.5%', share!, opts), '12.5');
  assert.equal(editInitial(19723, review!, opts), '2024-01-01');
  assert.equal(editInitial(Date.UTC(2026, 0, 2, 9, 30), updated!, { locale: 'en-US', timeZone: 'UTC' }), '2026-01-02T09:30');
  assert.equal(editInitial('On track', status!, opts), 'On track');
  assert.equal(editInitial(true, done!, opts), 'true');
  assert.equal(editInitial(null, region!, opts), '');

  assert.equal(valueFromEdit('  EU  ', region!), 'EU');
  assert.equal(valueFromEdit('   ', region!), null);
  assert.equal(valueFromEdit('450000', target!), '450000');
  assert.equal(valueFromEdit('12.5', share!), '12.5%');
  assert.equal(valueFromEdit('12.5%', share!), '12.5%');
  assert.equal(valueFromEdit('2024-01-01', review!), '2024-01-01');
  assert.equal(valueFromEdit('On track', status!), 'On track');
});

test('validateSavedCell refuses a value its column cannot hold, in the service words', () => {
  const [, target, , , status] = columns;
  assert.deepEqual(validateSavedCell(target!, null), { ok: true, value: null });
  assert.deepEqual(validateSavedCell(target!, '450000'), { ok: true, value: '450000' });
  const bad = validateSavedCell(target!, 'lots');
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.message, /doesn't fit the column "target", which holds amounts of money/);
  const notAllowed = validateSavedCell(status!, 'Done');
  assert.equal(notAllowed.ok, false);
  if (!notAllowed.ok) assert.match(notAllowed.message, /isn't one of the values the column "status" allows/);
  const long = validateSavedCell({ name: 'notes', type: 'text' }, 'x'.repeat(10_001));
  assert.equal(long.ok, false);
  if (!long.ok) assert.match(long.message, /at most 10,000 characters/);
  assert.equal(toggleYesNo(null), true);
  assert.equal(toggleYesNo(true), false);
  assert.equal(toggleYesNo(false), true);
  assert.equal(sameSavedValue(' a ', 'a'), true);
  assert.equal(sameSavedValue(null, ''), true);
  assert.equal(sameSavedValue(450000, '450000'), false);
});

test('the grid moves with arrows, Home, End and Tab, and the last column is Delete', () => {
  assert.deepEqual(gridNext({ row: 1, col: 1 }, 'ArrowDown', 3, 4), { row: 2, col: 1 });
  assert.deepEqual(gridNext({ row: 1, col: 1 }, 'ArrowUp', 3, 4), { row: 0, col: 1 });
  assert.deepEqual(gridNext({ row: 1, col: 1 }, 'ArrowLeft', 3, 4), { row: 1, col: 0 });
  assert.deepEqual(gridNext({ row: 1, col: 2 }, 'ArrowRight', 3, 4), { row: 1, col: 3 });
  assert.deepEqual(gridNext({ row: 1, col: 1 }, 'Home', 3, 4), { row: 1, col: 0 });
  assert.deepEqual(gridNext({ row: 1, col: 1 }, 'End', 3, 4), { row: 1, col: 3 });
  assert.deepEqual(gridNext({ row: 0, col: 3 }, 'Tab', 3, 4), { row: 1, col: 0 });
  assert.deepEqual(gridNext({ row: 1, col: 0 }, 'Tab', 3, 4, true), { row: 0, col: 3 });
  assert.equal(gridNext({ row: 2, col: 3 }, 'Tab', 3, 4), null);
  assert.equal(gridNext({ row: 0, col: 0 }, 'Tab', 3, 4, true), null);
  assert.equal(gridNext({ row: 0, col: 0 }, 'x', 3, 4), null);
});

test('undo names the removed row and the table is full at 5,000 rows', () => {
  assert.equal(undoTitleFor('LATAM'), 'Row removed: LATAM');
  assert.equal(undoTitleFor('  '), 'Row removed');
  assert.equal(rowLabelOf(['EU', 450000], columns, opts), 'EU');
  assert.equal(rowLabelOf([null, 450000], columns, opts), '€450,000.00');
  assert.equal(savedTableFull(4_999), false);
  assert.equal(savedTableFull(5_000), true);
  assert.equal(SAVED_FULL_SENTENCE, 'This table is full: 5,000 rows is the limit.');
  assert.match(SAVED_OFFLINE_SENTENCE, /kept here and sent when it comes back/);
});

// ---------------------------------------------------------------- the controller

type Call = { body: SavedRowsBody; fail: (error: unknown) => void; ok: (answer: SavedRowsResponse) => void };

const answerOf = (sha: string, rows: SavedRowsResponse['rows'] = [], undoId: string | null = null): SavedRowsResponse => ({ sha, rows, undoId });
const errorOf = (code: string, message = 'refused') => Object.assign(new Error(message), { code });

const makeController = () => {
  const calls: { patch: Call[]; undo: { undoId: string; fail: (error: unknown) => void; ok: (answer: SavedRowsResponse) => void }[] } = { patch: [], undo: [] };
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const controller = createSavedRowsController({
    transport: {
      patch: (body) => new Promise((resolve, reject) => void calls.patch.push({ body, ok: resolve, fail: reject })),
      undo: (undoId) => new Promise((resolve, reject) => void calls.undo.push({ undoId, ok: resolve, fail: reject })),
    },
    schedule: (fn, ms) => {
      const timer = { fn, ms, cancelled: false };
      timers.push(timer);
      return () => void (timer.cancelled = true);
    },
  });
  const runNextTimer = () => {
    const timer = timers.find((one) => !one.cancelled);
    assert.ok(timer, 'a retry timer is waiting');
    timer.cancelled = true;
    timer.fn();
  };
  return { controller, calls, timers, runNextTimer };
};

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve));
};

test('the controller loads the sha, sends one request at a time and uses the new sha after each answer', async () => {
  const { controller, calls } = makeController();
  controller.start();
  assert.equal(calls.patch.length, 1);
  assert.deepEqual(calls.patch[0]?.body, { baseSha: '', ops: [] });
  assert.equal(controller.state().loading, true);
  calls.patch[0]?.ok(answerOf('sha-1', [{ id: 's_aaaaaaaaaa', values: { region: 'EU' } }]));
  await tick();
  assert.equal(controller.state().loaded, true);
  assert.equal(controller.state().sha, 'sha-1');
  assert.equal(controller.state().total, 1);

  const first = controller.apply([{ op: 'set', row: 's_aaaaaaaaaa', column: 'region', value: 'UK' }]);
  const second = controller.apply([{ op: 'set', row: 's_aaaaaaaaaa', column: 'region', value: 'US' }]);
  assert.equal(calls.patch.length, 2);
  assert.equal(calls.patch[1]?.body.baseSha, 'sha-1');
  assert.equal(first.request.status, 'sending');
  assert.equal(second.request.status, 'queued');
  calls.patch[1]?.ok(answerOf('sha-2', [{ id: 's_aaaaaaaaaa', values: { region: 'UK' } }]));
  const one = await first.result;
  assert.equal(one.ok, true);
  assert.equal(calls.patch.length, 3);
  assert.equal(calls.patch[2]?.body.baseSha, 'sha-2');
  assert.deepEqual(calls.patch[2]?.body.ops, [{ op: 'set', row: 's_aaaaaaaaaa', column: 'region', value: 'US' }]);
  calls.patch[2]?.ok(answerOf('sha-3', []));
  const two = await second.result;
  assert.equal(two.ok, true);
  assert.equal(controller.state().sha, 'sha-3');
  assert.equal(controller.state().total, 0);
  controller.dispose();
});

test('a 409 reads the file again, keeps the request as a conflict with the fresh rows and does not send it again on its own', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1'));
  await tick();
  const applied = controller.apply([{ op: 'set', row: 's_aaaaaaaaaa', column: 'target', value: '500000' }]);
  calls.patch[1]?.fail(errorOf('stale', "The agent changed these rows while you were editing. Your change wasn't saved; try again."));
  await tick();
  // The conflict read asks for the file as it is; another edit waits behind it.
  assert.deepEqual(calls.patch[2]?.body, { baseSha: '', ops: [] });
  const other = controller.apply([{ op: 'set', row: 's_bbbbbbbbbb', column: 'owner', value: 'Sam' }]);
  assert.equal(calls.patch.length, 3);
  const freshRows = [{ id: 's_aaaaaaaaaa', values: { target: '450000' } }];
  calls.patch[2]?.ok(answerOf('sha-fresh', freshRows));
  const outcome = await applied.result;
  assert.equal(outcome.ok, false);
  if (!outcome.ok && outcome.kind === 'conflict') {
    assert.equal(outcome.sha, 'sha-fresh');
    assert.deepEqual(outcome.freshRows, freshRows);
    assert.match(outcome.message, /agent changed these rows/);
  } else {
    assert.fail('expected a conflict');
  }
  assert.equal(controller.state().sha, 'sha-fresh');
  assert.equal(applied.request.status, 'conflict');
  assert.deepEqual(applied.request.freshRows, freshRows);
  assert.equal(calls.patch.length, 4);
  assert.equal(calls.patch[3]?.body.baseSha, 'sha-fresh');
  assert.deepEqual(calls.patch[3]?.body.ops, [{ op: 'set', row: 's_bbbbbbbbbb', column: 'owner', value: 'Sam' }]);
  calls.patch[3]?.ok(answerOf('sha-4'));
  await other.result;
  controller.dispose();
});

test('a service that is down keeps the typed value, waits, and sends it when the service is back', async () => {
  const { controller, calls, runNextTimer } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1'));
  await tick();
  const applied = controller.apply([{ op: 'set', row: 's_aaaaaaaaaa', column: 'owner', value: 'Priya' }]);
  calls.patch[1]?.fail(errorOf('REQUEST_FAILED', 'The Design Chamber service did not answer.'));
  await tick();
  assert.equal(controller.state().offline, true);
  assert.equal(applied.request.status, 'offline');
  let settled = false;
  void applied.result.then(() => void (settled = true));
  await tick();
  assert.equal(settled, false);
  assert.equal(calls.patch.length, 2);
  runNextTimer();
  assert.equal(calls.patch.length, 3);
  assert.equal(calls.patch[2]?.body.baseSha, 'sha-1');
  calls.patch[2]?.ok(answerOf('sha-2'));
  const outcome = await applied.result;
  assert.equal(outcome.ok, true);
  assert.equal(controller.state().offline, false);
  controller.dispose();
});

test('an edit made before the first load while the service is down goes out once it loads', async () => {
  const { controller, calls, runNextTimer } = makeController();
  controller.start();
  calls.patch[0]?.fail(errorOf('NO_SERVICE'));
  await tick();
  assert.equal(controller.state().offline, true);
  assert.equal(controller.state().loaded, false);
  const applied = controller.apply([{ op: 'add', values: {} }]);
  // The edit asks the service again at once; it is still down, so the waiting timer retries the load.
  assert.equal(calls.patch.length, 2);
  calls.patch[1]?.fail(errorOf('NO_SERVICE'));
  await tick();
  assert.equal(calls.patch.length, 2);
  runNextTimer();
  assert.equal(calls.patch.length, 3);
  assert.deepEqual(calls.patch[2]?.body, { baseSha: '', ops: [] });
  calls.patch[2]?.ok(answerOf('sha-1'));
  await tick();
  assert.equal(calls.patch.length, 4);
  assert.equal(calls.patch[3]?.body.baseSha, 'sha-1');
  assert.deepEqual(calls.patch[3]?.body.ops, [{ op: 'add', values: {} }]);
  calls.patch[3]?.ok(answerOf('sha-2', [{ id: 's_cccccccccc', values: {} }]));
  const outcome = await applied.result;
  assert.equal(outcome.ok, true);
  if (outcome.ok) assert.equal(outcome.response.sha, 'sha-2');
  controller.dispose();
});

test('a refused value settles as an error, not as a conflict or an offline retry', async () => {
  const { controller, calls, timers } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1'));
  await tick();
  const applied = controller.apply([{ op: 'set', row: 's_aaaaaaaaaa', column: 'target', value: 'lots' }]);
  calls.patch[1]?.fail(errorOf('invalid', '"lots" doesn\'t fit the column "target". Nothing was saved.'));
  const outcome = await applied.result;
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.equal(outcome.kind, 'error');
  assert.equal(applied.request.status, 'error');
  assert.equal(controller.state().offline, false);
  assert.equal(controller.state().sha, 'sha-1');
  assert.equal(timers.filter((one) => !one.cancelled).length, 0);
  controller.dispose();
});

test('undo sends the id and takes the file it answers with', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', [{ id: 's_aaaaaaaaaa', values: {} }]));
  await tick();
  const run = controller.undo('su_00000000000000000001');
  assert.equal(calls.undo.length, 1);
  assert.equal(calls.undo[0]?.undoId, 'su_00000000000000000001');
  calls.undo[0]?.ok(answerOf('sha-2', [{ id: 's_aaaaaaaaaa', values: {} }, { id: 's_bbbbbbbbbb', values: {} }]));
  await run;
  assert.equal(controller.state().sha, 'sha-2');
  assert.equal(controller.state().total, 2);
  controller.dispose();
});

// ---------------------------------------------------------------- the fixes to T11 (review of 2026-12-23)

test('a number opens with every digit it has', () => {
  assert.equal(editInitial(0.12345678, { type: 'number' }, opts), '0.12345678');
  assert.equal(editInitial(1234567.891234, { type: 'money' }, opts), '1234567.891234');
  assert.equal(editInitial(0.0123456789, { type: 'percent' }, opts), '1.23456789');
  assert.equal(editInitial(0.07, { type: 'percent' }, opts), '7');
});

test('an edited date and time keeps its zone and its seconds', () => {
  const berlin = 'Europe/Berlin';
  const zoned: SavedColumn = { name: 'when', label: 'When', type: 'datetime' };
  const ms = (raw: string): number => parseDateTime(raw)?.ms ?? NaN;
  const cases: [string, string, string][] = [
    // raw in the file, what the user types (Berlin time), what is written
    ['2026-12-23T10:00:00Z', '2026-12-23T12:30', '2026-12-23T11:30:00Z'],
    ['2026-07-01T10:00Z', '2026-07-01T13:00', '2026-07-01T11:00Z'],
    ['2026-12-23T10:00:45.250+05:30', '2026-12-23T06:30:45', '2026-12-23T11:00:45.250+05:30'],
    ['2026-12-23T23:30:00-0800', '2026-12-24T09:00', '2026-12-24T00:00:00-0800'],
  ];
  for (const [raw, typed, written] of cases) {
    assert.equal(datetimeFromEdit(typed, { raw, zoned: true }, zoned, berlin), written, raw);
    // And opened as it is, it stays the same moment.
    assert.equal(parseDateTime(String(datetimeFromEdit(editInitial(ms(raw), zoned, { locale: 'en-US', timeZone: berlin }), { raw, zoned: true }, zoned, berlin)))?.ms, ms(raw), raw);
  }
  // A wall time has no zone to keep; its seconds are shown and kept.
  const wall = { type: 'datetime' as const, noTimeZone: true };
  assert.equal(editInitial(ms('2026-12-23T10:00:45'), wall, { locale: 'en-US', timeZone: berlin }), '2026-12-23T10:00:45');
  assert.equal(datetimeFromEdit('2026-12-23T11:15:45', { raw: '2026-12-23T10:00:45', zoned: false }, wall, berlin), '2026-12-23T11:15:45');
  assert.equal(datetimeFromEdit('2026-12-23T11:15', { raw: '2026-12-23 10:00', zoned: false }, wall, berlin), '2026-12-23T11:15');
  // A blank cell follows its column.
  assert.equal(datetimeFromEdit('2026-12-23T11:15', { raw: null, zoned: true }, zoned, berlin), '2026-12-23T10:15Z');
  assert.equal(datetimeFromEdit('2026-12-23T11:15', { raw: null, zoned: false }, zoned, berlin), '2026-12-23T11:15');
  assert.equal(datetimeFromEdit('', { raw: '2026-12-23T10:00Z', zoned: true }, zoned, berlin), null);
  assert.equal(zonedValues([null, 'x', '2026-12-23T10:00']), false);
  assert.equal(zonedValues([null, '2026-12-23T10:00+01:00']), true);
});

test('a field that holds something its type cannot read says so', () => {
  assert.match(badInputSentence('number'), /isn’t a number, so it wasn’t saved/);
  assert.match(badInputSentence('date'), /isn’t complete/);
  assert.equal(pageLine(1, 150, 100, 'en-US'), 'Rows 101 to 150 of 150');
  assert.equal(pageLine(0, 5_000, 100, 'en-US'), 'Rows 1 to 100 of 5,000');
});

test('an editable table with no rows is still a table, and only that', () => {
  const definition = {
    datasets: [{ id: 'targets', columns: [{ name: 'region', type: 'text' }, { name: 'target', type: 'money' }], source: { kind: 'saved' } }, { id: 'orders', columns: [], source: { kind: 'file', path: 'x.csv' } }],
    parts: [
      { id: 't', kind: 'table', dataset: 'targets', editable: true, columns: [{ column: 'region', label: 'Region' }, { column: 'target' }] },
      { id: 'read', kind: 'table', dataset: 'targets', columns: [{ column: 'region' }] },
      { id: 'file', kind: 'table', dataset: 'orders', editable: true, columns: [{ column: 'region' }] },
    ],
  };
  const answer = (part: string, state: PartResult['state'], message: string): PartResult => ({ part, state, message, asOf: null, stale: false, data: null });
  const empty = answer('t', 'empty', 'No data yet.');
  const table = emptyEditableTableOf(empty, definition);
  assert.equal(table?.editable, true);
  assert.equal(table?.dataset, 'targets');
  assert.deepEqual(table?.columns.map((c) => [c.name, c.label, c.format.type]), [['region', 'Region', 'text'], ['target', undefined, 'money']]);
  assert.equal(emptyEditableTableOf(empty, definition), table, 'the same answer is the same table');
  assert.ok(emptyEditableTableOf(answer('t', 'no-rows', 'No rows match these filters.'), definition));
  assert.equal(emptyEditableTableOf(answer('t', 'empty', 'Targets couldn’t be loaded: it is not JSON.'), definition), null, 'rows that could not be read are not an empty table');
  assert.equal(emptyEditableTableOf(answer('t', 'error', 'No data yet.'), definition), null);
  assert.equal(emptyEditableTableOf(answer('read', 'empty', 'No data yet.'), definition), null);
  assert.equal(emptyEditableTableOf(answer('file', 'empty', 'No data yet.'), definition), null);
  assert.equal(emptyEditableTableOf(answer('t', 'empty', 'No data yet.'), null), null);
});

const set = (row: string, value: string) => [{ op: 'set' as const, row, column: 'owner', value }];
const A = 's_aaaaaaaaaa';
const B = 's_bbbbbbbbbb';
const two = (a: string, b: string): SavedRowsResponse['rows'] => [{ id: A, values: { owner: a } }, { id: B, values: { owner: b } }];

test('an edit begun after the agent’s rows are on screen goes out on the agent’s file', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  controller.seen('sha-1');
  assert.equal(calls.patch.length, 1, 'the file it knows is not read again');
  controller.seen('sha-agent');
  assert.deepEqual(calls.patch[1]?.body, { baseSha: '', ops: [] });
  const applied = controller.apply(set(B, 'Zed'), controller.mark());
  assert.equal(calls.patch.length, 2, 'nothing is sent while the file is read');
  calls.patch[1]?.ok(answerOf('sha-agent', two('Agent', 'Mei')));
  await tick();
  assert.equal(calls.patch[2]?.body.baseSha, 'sha-agent');
  calls.patch[2]?.ok(answerOf('sha-3', two('Agent', 'Zed')));
  assert.equal((await applied.result).ok, true);
  controller.dispose();
});

test('an edit begun before the agent changed its row is still a conflict, and one to another row is not', async () => {
  for (const [row, base] of [[A, 'sha-1'], [B, 'sha-agent']] as const) {
    const { controller, calls } = makeController();
    controller.start();
    calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
    await tick();
    const mark = controller.mark();
    controller.seen('sha-agent');
    calls.patch[1]?.ok(answerOf('sha-agent', two('Agent', 'Mei')));
    await tick();
    void controller.apply(set(row, 'Zed'), mark);
    assert.equal(calls.patch[2]?.body.baseSha, base, `${row} goes out on ${base}`);
    controller.dispose();
  }
});

test('a row shown from before a change is held to the rows it was shown from', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  controller.seen('sha-agent');
  assert.deepEqual(controller.rows(), two('Sam', 'Mei'), 'the rows stay on show while the file is read');
  void controller.apply(set(A, 'Zed'), controller.mark(true));
  calls.patch[1]?.ok(answerOf('sha-agent', two('Agent', 'Mei')));
  await tick();
  assert.equal(calls.patch[2]?.body.baseSha, 'sha-1');
  controller.dispose();
});

test('the window’s own save is never taken for the agent’s, also when its rows are drawn before its answer', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  const mark = controller.mark();
  const first = controller.apply(set(A, 'Ana'), mark);
  controller.seen('sha-2');
  assert.equal(calls.patch.length, 2);
  calls.patch[1]?.ok(answerOf('sha-2', two('Ana', 'Mei')));
  await first.result;
  await tick();
  assert.equal(calls.patch.length, 2, 'its own file is not read again');
  // The same mark (a field opened before the save landed) still goes out on the new file.
  void controller.apply(set(A, 'Ada'), mark);
  assert.equal(calls.patch[2]?.body.baseSha, 'sha-2');
  // An answer from before the save, late: nothing goes back to it.
  calls.patch[2]?.ok(answerOf('sha-3', two('Ada', 'Mei')));
  await tick();
  controller.seen('sha-2');
  calls.patch[3]?.ok(answerOf('sha-3', two('Ada', 'Mei')));
  await tick();
  assert.equal(controller.state().sha, 'sha-3');
  controller.dispose();
});

test('an added row is named by its id, whatever else is in the file', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  const applied = controller.apply([{ op: 'add', values: {} }]);
  calls.patch[1]?.ok(answerOf('sha-2', [...two('Sam', 'Mei'), { id: 's_cccccccccc', values: {} }]));
  const outcome = await applied.result;
  assert.deepEqual(outcome.ok && outcome.added, ['s_cccccccccc']);
  controller.dispose();
});

// ---------------------------------------------------------------- leaving the page

test('closing the controller lets the queued writes finish, then stops', async () => {
  const { controller, calls } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  void controller.apply(set(A, 'Ana'));
  void controller.apply(set(B, 'Bo'));
  const ends: SavedLeft[] = [];
  controller.dispose((left) => ends.push(left));
  calls.patch[1]?.ok(answerOf('sha-2', two('Ana', 'Mei')));
  await tick();
  assert.deepEqual(calls.patch[2]?.body, { baseSha: 'sha-2', ops: set(B, 'Bo') });
  assert.equal(ends.length, 0);
  calls.patch[2]?.ok(answerOf('sha-3', two('Ana', 'Bo')));
  await tick();
  assert.deepEqual(ends, [{ saved: true, lost: null }]);
  controller.seen('sha-9');
  assert.equal(calls.patch.length, 3, 'nothing is read or sent after that');
});

test('closing before the file was read still sends the write; closing with nothing waiting ends at once', async () => {
  const one = makeController();
  one.controller.start();
  void one.controller.apply(set(A, 'Ana'));
  one.controller.dispose();
  one.calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  assert.deepEqual(one.calls.patch[1]?.body, { baseSha: 'sha-1', ops: set(A, 'Ana') });

  const idle = makeController();
  idle.controller.start();
  const ends: SavedLeft[] = [];
  idle.controller.dispose((left) => ends.push(left));
  assert.deepEqual(ends, [{ saved: false, lost: null }]);
  idle.calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  assert.equal(idle.controller.state().loaded, false);
});

test('a write that cannot be saved after leaving is told once, and the retries end', async () => {
  const { controller, calls, timers } = makeController();
  controller.start();
  calls.patch[0]?.ok(answerOf('sha-1', two('Sam', 'Mei')));
  await tick();
  void controller.apply(set(A, 'Ana'));
  const ends: SavedLeft[] = [];
  controller.dispose((left) => ends.push(left));
  for (let i = 0; i < 20 && ends.length === 0; i += 1) {
    calls.patch.at(-1)?.fail(errorOf('REQUEST_FAILED', 'The Design Chamber service did not answer.'));
    await tick();
    const timer = timers.find((one) => !one.cancelled);
    if (timer === undefined) break;
    timer.cancelled = true;
    timer.fn();
    await tick();
  }
  assert.equal(ends.length, 1);
  assert.equal(ends[0]?.saved, false);
  assert.equal(ends[0]?.lost?.kind, 'error');
  assert.equal(timers.filter((one) => !one.cancelled).length, 0);
  assert.ok(calls.patch.length > 2, 'it was tried again first');
});
