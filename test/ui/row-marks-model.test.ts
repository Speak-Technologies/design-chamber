import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ROW_SCREENS_MAX } from '../../src/shared/limits.ts';
import type { Screen } from '../../src/shared/types.ts';
import { memberMenuLabel, ROW_CAP_MESSAGE, rowCapReason, rowGroupTitle, rowMemberLabel, rowMenuLabel, rowPausedLine } from '../../src/ui/model/row-marks-model.ts';

const member = (id: string, row: string | null): Screen => ({ id, title: id, file: `screens/${id}.html`, ...(row ? { row: { key: row.toLowerCase(), name: row } } : {}) });

// ---- names ----

test('the header reads "<Name> · N screens"', () => {
  assert.equal(rowGroupTitle('Home', 3), 'Home · 3 screens');
  assert.equal(rowGroupTitle('Home', 1), 'Home · 1 screen');
});

test('a member is named by its title alone; the tooltip and a screen reader get its place in the row', () => {
  assert.deepEqual(rowMemberLabel(1, 3, 'Home', { title: 'Home B · Editorial' }), { name: 'Home B · Editorial', detail: '', full: 'Home B · Editorial, screen 2 of 3 in row Home' });
  assert.equal(rowMemberLabel(0, 12, 'Tabs', { title: 'Overview' }).full, 'Overview, screen 1 of 12 in row Tabs');
});

test('the menus say which row and which member they act on', () => {
  assert.equal(rowMenuLabel('Home'), 'Actions for the Home row');
  assert.equal(memberMenuLabel(rowMemberLabel(2, 3, 'Home', { title: 'Home C' })), 'Actions for Home C, screen 3 of 3 in row Home');
});

test('the paused line names the row and says what brings it back', () => {
  assert.equal(rowPausedLine('Home'), 'Part of the Home row, shown as rows until you keep a direction.');
});

test('no em dash in any sentence the wall shows', () => {
  const texts = [rowGroupTitle('A', 2), rowMemberLabel(0, 2, 'A', { title: 'B' }).full, rowMenuLabel('A'), rowPausedLine('A'), ROW_CAP_MESSAGE];
  for (const text of texts) assert.doesNotMatch(text, /—/);
});

// ---- the cap ----

test('Duplicate is off with the cap sentence when the member\'s row already has 12 screens', () => {
  const full = Array.from({ length: ROW_SCREENS_MAX }, (_, n) => member(`h${n + 1}`, 'Home'));
  assert.equal(rowCapReason(full, 'h3'), 'A row holds up to 12 screens.');
  assert.equal(rowCapReason(full.slice(1), 'h3'), null, 'eleven leave room for one more');
});

test('a screen outside any row, or an unknown id, has no row cap', () => {
  const list = [member('a', 'Home'), member('b', 'Home'), member('solo', null)];
  assert.equal(rowCapReason(list, 'solo'), null);
  assert.equal(rowCapReason(list, 'gone'), null);
});

test('the cap counts the row by its key, so names that differ in case are one row', () => {
  const list = Array.from({ length: ROW_SCREENS_MAX }, (_, n) => ({ ...member(`h${n}`, 'Home'), row: { key: 'home', name: n % 2 ? 'HOME' : 'Home' } }));
  assert.equal(rowCapReason(list, 'h0'), ROW_CAP_MESSAGE);
});
