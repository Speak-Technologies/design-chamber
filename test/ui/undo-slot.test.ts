// The view's one undo slot (src/ui/wall/feature-undo.ts): the notice that offers an edit's Undo hears when Ctrl+Z took that edit back.
// Mutations that must turn it red: never call `taken`; call it while an old version is on show; keep the older edit's.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { undoSlotFor } from '../../src/ui/wall/feature-undo.ts';
import type { WallHandle } from '../../src/ui/wall/wall.ts';

/** The slot only keys on the wall. */
const slotOf = () => undoSlotFor({} as WallHandle);

test('Ctrl+Z on an edit tells its notice once', () => {
  const slot = slotOf();
  let taken = 0;
  slot.edited('e_1', () => void (taken += 1));
  assert.equal(slot.key(true).undo, null);
  assert.equal(taken, 0, 'an old version on show: nothing was undone, so the notice stays');
  assert.equal(slot.key(false).undo, 'e_1');
  assert.equal(taken, 1);
  slot.key(false);
  assert.equal(taken, 1);
});

test('a later edit from elsewhere leaves the older notice alone', () => {
  const slot = slotOf();
  let taken = 0;
  slot.edited('e_1', () => void (taken += 1));
  slot.edited('e_2');
  assert.equal(slot.key(false).undo, 'e_2');
  assert.equal(taken, 0);
});

test('a drawing step newer than the edit goes first, and the notice stays', () => {
  const slot = slotOf();
  let taken = 0;
  let made = 0;
  let last: number | null = null;
  slot.drawings({ last: () => last, steps: () => ({ made, lost: false }), undo: () => void (last = null) });
  slot.edited('e_1', () => void (taken += 1));
  made = 1;
  last = 1;
  assert.equal(slot.key(false).undo, null);
  assert.equal(taken, 0);
  assert.equal(slot.key(false).undo, 'e_1');
  assert.equal(taken, 1);
});
