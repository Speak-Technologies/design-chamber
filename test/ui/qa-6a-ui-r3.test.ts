// QA round 3 of WP-C5b UI (PR 6a): the draft plan never guesses between two candidates (round 2's file left this rule untested:
// with `found.length === 1` changed to "take the first" every test there stayed green).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reconcileDrafts, type CodePiece } from '../../src/ui/model/code-model.ts';

const piece = (id: string, text: string, editable = true): CodePiece => ({ id, title: '.lead', place: 'css/site.css', selector: '.lead', shared: null, text, editable, reason: null, where: editable ? { file: 'css/site.css', base: 'sha', selector: '.lead', index: 0 } : null, context: [] });

test('two pieces that could both be the draft\'s rule: stale, never the first of them', () => {
  const before = [piece('rule:css/site.css|.lead|0', 'color: red;')];
  const after = [piece('rule:css/site.css|.lead|0', 'margin: 0;'), piece('rule:css/site.css|.lead|1', 'color: red;'), piece('rule:css/site.css|.lead|2', 'color: red;')];
  const plan = reconcileDrafts({ drafts: new Map([['rule:css/site.css|.lead|0', 'color: red;']]), before, after });
  assert.equal(plan.moves.length, 0);
  assert.equal(plan.stale.length, 1);
});

test('a read-only piece never takes a draft', () => {
  const before = [piece('rule:css/site.css|.lead|0', 'color: red;')];
  const after = [piece('rule:css/site.css|.lead|0', 'margin: 0;'), piece('rule:css/site.css|.lead|1', 'color: red;', false)];
  const plan = reconcileDrafts({ drafts: new Map([['rule:css/site.css|.lead|0', 'color: red;']]), before, after });
  assert.equal(plan.moves.length, 0);
  assert.equal(plan.stale.length, 1);
});
