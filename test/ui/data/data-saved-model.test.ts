// The saved-rows table's pure half (phase-5-data-plan.md T11; AD-D13): the controls and values of each column type,
// the grid's keyboard model, and the compare-and-swap queue (one request at a time, 409 keeps the user's value and
// reads the file again, a service that is down keeps the typed value and sends it when it returns).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SavedRowsBody, SavedRowsResponse } from '../../../src/shared/api.ts';
import type { RowValue } from '../../../src/shared/data/types.ts';
import {
  SAVED_FULL_SENTENCE,
  SAVED_OFFLINE_SENTENCE,
  createSavedRowsController,
  displayCell,
  displayFromRaw,
  editInitial,
  editableTableOf,
  gridNext,
  inputFor,
  rowLabelOf,
  sameSavedValue,
  savedColumnsOf,
  savedTableFull,
  toggleYesNo,
  undoTitleFor,
  validateSavedCell,
  valueFromEdit,
  type SavedColumn,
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
