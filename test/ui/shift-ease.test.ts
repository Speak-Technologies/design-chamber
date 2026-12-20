import assert from 'node:assert/strict';
import { test } from 'node:test';

import { shiftStart } from '../../src/ui/model/shift-ease.ts';

test('a notice appearing above the wall starts the wall where it was, above its new place', () => {
  assert.equal(shiftStart(0, 56), -56, 'the wall moved down 56 px, so it starts 56 px up and eases down');
});

test('a notice going starts the wall below its new place and eases it up', () => {
  assert.equal(shiftStart(56, 0), 56);
});

test('no change, a sub-pixel change, or a rebuild-sized one is not eased', () => {
  assert.equal(shiftStart(40, 40), null);
  assert.equal(shiftStart(40, 40.4), null);
  assert.equal(shiftStart(0, 401), null);
  assert.equal(shiftStart(0, 400), -400);
});
