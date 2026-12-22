// The Work Status frame must watch the outbox: with the rail closed in the linked chat it is the only frame that can deliver a
// waiting message (docs/SPEC.md §10.4). How it delivers is tested in test/guest/flows.test.ts; the entry itself needs a browser,
// so this reads its syntax tree (a commented-out call does not count) for the call at its top level, where it always runs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import ts from 'typescript';

const ENTRY = new URL('../../src/ui/status/main.ts', import.meta.url);

test('the Work Status frame starts watching the outbox on its own host and service', () => {
  const source = ts.createSourceFile('main.ts', readFileSync(ENTRY, 'utf8'), ts.ScriptTarget.Latest, true);
  const calls = source.statements.filter(ts.isExpressionStatement).map((statement) => statement.expression.getText(source).replace(/\s+/g, ' '));
  assert.equal(calls.filter((call) => call === 'createFlows({ host: guestHost, client }).watchOutbox()').length, 1);
});
