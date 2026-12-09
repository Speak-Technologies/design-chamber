import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ROW_WARNING_CODES } from '../../src/shared/design-json.ts';
import type { DesignWarning } from '../../src/shared/types.ts';
import { WARNING_LINES_SHOWN, bandLabel, moreLabel, warningLines } from '../../src/ui/model/design-warnings-model.ts';

const warn = (message: string, code = 'x'): DesignWarning => ({ code, message });

test('no warnings: nothing to show', () => {
  assert.deepEqual(warningLines([]), { all: [], shown: [], more: 0 });
});

test('the service sentences come through word for word, in order', () => {
  const unknown = "The agent asked to add this design to Q4, but there's no folder with that name.";
  const waiting = "Folders couldn't load, so the agent's request wasn't applied.";
  const lines = warningLines([warn(unknown, 'folder-request-unknown'), warn(waiting, 'folder-request-waiting')]);
  assert.deepEqual(lines.all, [unknown, waiting]);
  assert.deepEqual(lines.shown, [unknown, waiting]);
  assert.equal(lines.more, 0);
});

test('empty and repeated sentences are dropped, the rest keep their order', () => {
  const lines = warningLines([warn('  '), warn('A'), warn('B'), warn(' A '), warn('')]);
  assert.deepEqual(lines.all, ['A', 'B']);
});

test('only the first lines show; the count behind "Show N more" is the rest', () => {
  const many = ['one', 'two', 'three', 'four', 'five'].map((line) => warn(line));
  const lines = warningLines(many);
  assert.equal(lines.shown.length, WARNING_LINES_SHOWN);
  assert.deepEqual(lines.shown, ['one', 'two']);
  assert.equal(lines.more, 3);
  assert.equal(lines.all.length, 5);
});

test('the toggle says what it does, both ways', () => {
  assert.equal(moreLabel(3, false), 'Show 3 more');
  assert.equal(moreLabel(3, true), 'Show fewer');
});

test('the region name counts the problems', () => {
  assert.equal(bandLabel(1), 'A problem with this design');
  assert.equal(bandLabel(4), '4 problems with this design');
});

test('a paused flow\'s note stays out of the band (the wall says it on the row); the other flow warnings come through', () => {
  const paused = 'Flow "Checkout" shows as separate rows while screen "pay" has directions. It comes back when the user keeps one.';
  const single = 'Flow "Checkout" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.';
  const lines = warningLines([warn(paused, 'flow-paused'), warn(single, 'flow-single-step')]);
  assert.deepEqual(lines.all, [single]);
});

test('a paused row is said by the wall, not the band; every other row note shows', () => {
  const lines = warningLines([warn('Row "Home" shows as separate rows while screen "home-b" has directions.', ROW_WARNING_CODES.paused), warn('Row "Home" has only one screen.', ROW_WARNING_CODES['single-screen'])]);
  assert.deepEqual(lines.all, ['Row "Home" has only one screen.']);
});
