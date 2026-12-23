import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ReviewUpdateResult, ReviewUpdatesView } from '../../src/shared/api.ts';
import { REVIEW_UPDATES_APPLY_MAX, REVIEW_UPDATES_ROWS } from '../../src/shared/limits.ts';
import {
  NOTHING_TICKED_REASON,
  NO_REASON,
  REVIEW_CHUNK,
  allToggleLabel,
  applyBodies,
  changeSentence,
  chunksOf,
  defaultTicks,
  fromLine,
  moreSentence,
  outcomeOf,
  pickedSlugs,
  progressLabel,
  resultSentence,
  reviewCount,
  reviewEntry,
  reviewLabel,
  rowLabel,
  selectionLine,
  setAll,
  setTick,
  stoppedSentence,
  tickState,
  titleOf,
  undoSentence,
} from '../../src/ui/model/review-updates-model.ts';

const view = (count: number, more = 0): ReviewUpdatesView => ({
  revision: 9,
  rows: Array.from({ length: count }, (_, at) => ({ slug: `d${at + 1}`, title: `Design ${at + 1}`, revision: 5 + (at % 3) })),
  more,
});

test('the menu entry names the count, and is off with its reason while the page can’t take it', () => {
  assert.equal(reviewLabel(1), 'Review updates (1 design)');
  assert.equal(reviewLabel(5), 'Review updates (5 designs)');
  const base = { viewing: false, dirty: false, viewingReason: 'You’re viewing an old version.' };
  assert.equal(reviewEntry({ ...base, count: null }), null);
  assert.equal(reviewEntry({ ...base, count: 0 }), null);
  assert.deepEqual(reviewEntry({ ...base, count: 5 }), { id: 'review-updates', label: 'Review updates (5 designs)' });
  assert.deepEqual(reviewEntry({ ...base, count: 5, viewing: true }), { id: 'review-updates', label: 'Review updates (5 designs)', disabled: true, reason: 'You’re viewing an old version.' });
  assert.equal(reviewEntry({ ...base, count: 5, dirty: true })?.reason, 'Save or discard your changes first.');
});

test('the count adds the rows and the ones the service did not list', () => {
  assert.equal(reviewCount(view(3)), 3);
  assert.equal(reviewCount(view(REVIEW_UPDATES_ROWS, 15)), REVIEW_UPDATES_ROWS + 15);
  assert.equal(moreSentence(0), '');
  assert.equal(moreSentence(1), '1 more design isn’t listed here. Update these, then open Review updates again.');
  assert.equal(moreSentence(15), '15 more designs aren’t listed here. Update these, then open Review updates again.');
});

test('a row says what changes when the service says, and where the design stands', () => {
  const row = { slug: 'pricing', title: 'Pricing page', revision: 7 };
  assert.equal(changeSentence(row), null);
  assert.equal(changeSentence({ ...row, changes: 12, kept: 2 } as typeof row), '12 tokens change, 2 overrides kept.');
  assert.equal(changeSentence({ ...row, changes: 1, kept: 0 } as typeof row), '1 token changes.');
  assert.equal(changeSentence({ ...row, changes: 0, kept: 3 } as typeof row), 'No token values change, 3 overrides kept.');
  assert.equal(fromLine(row, 9), 'On revision 7. The system is at 9.');
  assert.equal(fromLine({ ...row, revision: null }, 9), 'No revision recorded. The system is at 9.');
  assert.equal(rowLabel(row), 'Pricing page');
  assert.equal(rowLabel({ ...row, title: '  ' }), 'pricing');
});

test('every design starts ticked; ticks and the group toggle change what Update says', () => {
  const plan = view(5);
  let ticks = defaultTicks(plan);
  assert.equal(tickState(ticks, plan.rows), 'all');
  assert.equal(allToggleLabel('all'), 'Untick all');
  assert.equal(allToggleLabel('some'), 'Tick all');
  assert.deepEqual(selectionLine(5, 5), { text: '5 of 5 designs ticked.', button: 'Update 5 designs', canApply: true });
  ticks = setTick(ticks, 'd2', false);
  assert.equal(tickState(ticks, plan.rows), 'some');
  assert.deepEqual(pickedSlugs(ticks, plan.rows), ['d1', 'd3', 'd4', 'd5']);
  assert.equal(selectionLine(1, 5).button, 'Update 1 design');
  ticks = setAll(plan.rows, false);
  assert.equal(tickState(ticks, plan.rows), 'none');
  assert.deepEqual(selectionLine(0, 5), { text: NOTHING_TICKED_REASON, button: 'Update designs', canApply: false });
  assert.equal(NOTHING_TICKED_REASON, 'Tick at least one design.');
  assert.equal(tickState(setAll(plan.rows, true), plan.rows), 'all');
});

test('the run goes out a few designs at a time, always at the revision that was reviewed, never past the cap', () => {
  assert.deepEqual(chunksOf([1, 2, 3, 4, 5, 6, 7], 3), [[1, 2, 3], [4, 5, 6], [7]]);
  assert.deepEqual(chunksOf([], 3), []);
  const slugs = Array.from({ length: 12 }, (_, at) => `d${at}`);
  const bodies = applyBodies(9, slugs);
  assert.equal(bodies.length, Math.ceil(12 / REVIEW_CHUNK));
  assert.ok(bodies.every((body) => body.revision === 9 && body.slugs.length <= REVIEW_CHUNK && body.slugs.length <= REVIEW_UPDATES_APPLY_MAX));
  assert.deepEqual(bodies.flatMap((body) => body.slugs), slugs);
  assert.equal(progressLabel(5, 12), '5 of 12 done');
});

test('the outcome names who was updated and who was skipped, with the reason', () => {
  const results: ReviewUpdateResult[] = [
    { slug: 'a', state: 'updated' },
    { slug: 'b', state: 'skipped', reason: 'Pricing changed while you were reviewing.' },
    { slug: 'c', state: 'updated' },
    { slug: 'd', state: 'skipped' },
  ];
  const outcome = outcomeOf(results);
  assert.deepEqual(outcome.updated, ['a', 'c']);
  assert.deepEqual(outcome.skipped, [{ slug: 'b', reason: 'Pricing changed while you were reviewing.' }, { slug: 'd', reason: NO_REASON }]);
  assert.equal(resultSentence(outcome), 'Updated 2 designs. 2 skipped.');
  assert.equal(resultSentence({ updated: ['a'], skipped: [] }), 'Updated 1 design.');
  assert.equal(resultSentence({ updated: [], skipped: [{ slug: 'b', reason: 'x' }] }), 'No designs were updated. 1 skipped.');
  assert.equal(outcomeOf([{ slug: 'a', state: 'skipped', reason: 'busy' }, { slug: 'a', state: 'updated' }]).updated.length, 1);
});

test('undo says how many are back and how many couldn’t be put back', () => {
  assert.equal(undoSentence({ updated: ['a', 'b'], skipped: [] }), 'Put back 2 designs.');
  assert.equal(undoSentence({ updated: ['a'], skipped: [{ slug: 'b', reason: 'x' }] }), 'Put back 1 design. 1 couldn’t be put back.');
  assert.equal(undoSentence({ updated: [], skipped: [{ slug: 'b', reason: 'x' }] }), 'No designs were put back. 1 couldn’t be put back.');
});

test('a run that stops says how far it got and why', () => {
  assert.equal(stoppedSentence(5, 12, 'The service did not answer. Try again.'), 'Updated 5 of 12 designs. The service did not answer. Try again.');
  assert.equal(stoppedSentence(0, 12, 'Nope.'), 'Nothing was updated. Nope.');
});

test('a title falls back to the slug when the plan did not list it', () => {
  assert.equal(titleOf(view(2).rows, 'd2'), 'Design 2');
  assert.equal(titleOf(view(2).rows, 'gone'), 'gone');
});

test('no sentence has an em dash', () => {
  const all = [reviewLabel(3), fromLine({ slug: 'a', title: 'A', revision: null }, 3), stoppedSentence(1, 2, 'x'), undoSentence({ updated: [], skipped: [] }), resultSentence({ updated: [], skipped: [] })];
  for (const text of all) assert.ok(!text.includes('—'), text);
});
