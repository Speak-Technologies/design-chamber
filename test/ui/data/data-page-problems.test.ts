// The service's warnings about data.json, as the data page shows them (browser pass items 5 and 7).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pageProblemsOf } from '../../../src/ui/model/data-view-model.ts';

const w = (code: string, message: string): { code: string; message: string } => ({ code, message });

test('a data.json that cannot be read blocks the page with the service’s sentence, never the no-data screen', () => {
  const p = pageProblemsOf([w('data-not-json', "data.json isn't valid JSON yet, so this page can't be shown.")]);
  assert.equal(p.blocked, 'data.json isn’t valid JSON yet, so this page can’t be shown.');
  assert.deepEqual(p.notices, []);
  for (const code of ['data-too-big', 'data-too-deep', 'data-schema', 'data-unreadable', 'data-link']) assert.notEqual(pageProblemsOf([w(code, 'x')]).blocked, null, code);
});

test('a page with no data.json yet is not blocked and says nothing more: the empty screen speaks', () => {
  const p = pageProblemsOf([w('data-missing', "The agent hasn't laid out this page yet.")]);
  assert.equal(p.blocked, null);
  assert.deepEqual(p.notices, []);
});

test('other warnings are notices in plain words, a newer schema first and read only, the rest counted', () => {
  const p = pageProblemsOf([
    w('data-duplicate-id', 'Part "a" was left out: another one already has that id.'),
    w('data-layout', 'Layout row 2 was left out.'),
    w('data-newer', 'This data page was written by a newer Design Chamber; some parts may not show.'),
    w('data-field', 'x'),
    w('data-cap', 'y'),
  ]);
  assert.equal(p.blocked, null);
  assert.equal(p.newer, true);
  assert.equal(p.notices.length, 3);
  assert.match(p.notices[0] ?? '', /newer Design Chamber/);
  assert.equal(p.more, 2);
});

test('notices lose invisible marks and repeat once', () => {
  const p = pageProblemsOf([w('data-layout', 'Row‮ one'), w('data-layout', 'Row‮ one')]);
  assert.deepEqual(p.notices, ['Row one']);
  assert.deepEqual(pageProblemsOf(undefined), { blocked: null, notices: [], more: 0, newer: false });
});
