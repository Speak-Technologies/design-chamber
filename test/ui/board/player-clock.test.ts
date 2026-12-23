// The video player's clock and position bar (W2, owner decision: a recording whose length can't be read is accepted).
// A Chrome screen recording (WebM) reports its length as Infinity until it has played through; the player then shows
// only the time played, never "0:00", NaN or Infinity, and its position bar stays still and says why. Once the real
// length arrives (durationchange) it shows "played / length" and the bar works.
// Mutations that must turn it red: show "/ 0:00" for an unknown length; leave the bar on; divide by the length.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { playerClock, UNKNOWN_LENGTH_TITLE } from '../../../src/ui/model/board/media/insert-plan.ts';

test('a known length: played and length, the bar from 0 to the length', () => {
  const clock = playerClock(12.4, 75);
  assert.deepEqual(clock, { text: '0:12 / 1:15', max: 75, value: 12.4, disabled: false, title: '', valuetext: '0:12 of 1:15' });
});

test('a recording whose length is unknown (Infinity): the time played only, the bar still, with its reason', () => {
  const clock = playerClock(12.4, Number.POSITIVE_INFINITY);
  assert.equal(clock.text, '0:12');
  assert.equal(clock.disabled, true);
  assert.equal(clock.title, UNKNOWN_LENGTH_TITLE);
  assert.equal(UNKNOWN_LENGTH_TITLE, 'Length unknown until it has played once');
  assert.equal(clock.valuetext, '0:12 played, length unknown');
  assert.equal(clock.max, 0);
  assert.equal(clock.value, 0);
  for (const value of Object.values(clock)) assert.doesNotMatch(String(value), /NaN|Infinity/);
});

test('before the file is read (NaN): 0:00 and a still bar, without a reason yet', () => {
  const clock = playerClock(0, Number.NaN);
  assert.deepEqual(clock, { text: '0:00', max: 0, value: 0, disabled: true, title: '', valuetext: '0:00 played' });
});

test('a played time that is not a number never shows as one', () => {
  const clock = playerClock(Number.NaN, 30);
  assert.equal(clock.text, '0:00 / 0:30');
  assert.equal(clock.value, 0);
});
