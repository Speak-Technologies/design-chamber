// Locking a part (Phase 4 WP-C5b UI): the layout patch that locks and unlocks, and what a lock refuses.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ELEMENT_LOCKS_MAX } from '../../src/shared/limits.ts';
import { lockAnchorOf, lockOf, lockPlan, LOCK_COPY } from '../../src/ui/model/element-locks-model.ts';

const anchor = (selector: string) => lockAnchorOf({ selector, tag: 'h1', text: 'Hello' }, null);

describe('locks', () => {
  test('lockOf matches by screen and path', () => {
    const locks = [{ screen: 'home', anchor: anchor('body > h1:nth-of-type(1)') }];
    assert.equal(lockOf(locks, 'home', 'body > h1:nth-of-type(1)'), true);
    assert.equal(lockOf(locks, 'menu', 'body > h1:nth-of-type(1)'), false);
    assert.equal(lockOf(locks, 'home', null), false);
    assert.equal(lockOf(undefined, 'home', 'x'), false);
    assert.equal(lockOf(locks, null, 'body > h1:nth-of-type(1)'), false);
  });
  test('locking sets the whole list in one patch and keeps the others', () => {
    const existing = [{ screen: 'menu', anchor: anchor('a') }];
    const plan = lockPlan(existing, 'home', anchor('b'), true);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.patch.length, 1);
    const op = plan.patch[0] as unknown as { set: string[]; value: { screen: string }[] };
    assert.deepEqual(op.set, ['locks', 'elements']);
    assert.deepEqual(op.value.map((entry) => entry.screen), ['menu', 'home']);
  });
  test('unlocking the last lock removes the key', () => {
    const plan = lockPlan([{ screen: 'home', anchor: anchor('b') }], 'home', anchor('b'), false);
    assert.deepEqual(plan.ok && plan.patch, [{ remove: ['locks', 'elements'] }]);
  });
  test('nothing to change is an empty patch; a page can not lock; the cap is a sentence', () => {
    const same = lockPlan([{ screen: 'home', anchor: anchor('b') }], 'home', anchor('b'), true);
    assert.deepEqual(same.ok && same.patch, []);
    const page = lockPlan([], null, anchor('b'), true);
    assert.deepEqual(page, { ok: false, sentence: LOCK_COPY.pageNote });
    const many = Array.from({ length: ELEMENT_LOCKS_MAX }, (_, at) => ({ screen: 'home', anchor: anchor(`p${at}`) }));
    const full = lockPlan(many, 'home', anchor('extra'), true);
    assert.deepEqual(full, { ok: false, sentence: LOCK_COPY.full });
  });
  test('the stored anchor has a tag and the part words, capped', () => {
    const long = lockAnchorOf({ selector: 's', tag: 'p', text: 'x'.repeat(500) }, null);
    assert.equal(long.html, '<p>');
    assert.equal(long.text.length, 200);
  });
  test('copy has no em dash', () => {
    for (const value of Object.values(LOCK_COPY)) assert.ok(!value.includes('—'));
  });
});
