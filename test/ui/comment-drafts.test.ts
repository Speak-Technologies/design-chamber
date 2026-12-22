// Words typed into a comment card are never lost to a pan, a zoom or a closed card
// (src/ui/model/comment-drafts.ts): what counts as unsaved, where it is kept and when it goes.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { composerDraftKey, createDraftStore, STORED_DRAFTS_MAX, storedDrafts, takeStoredDrafts, threadDraftKey, unsavedText } from '../../src/ui/model/comment-drafts.ts';

test('unsavedText: only words that differ from what is saved count; an empty card has nothing to lose', () => {
  assert.equal(unsavedText(''), null);
  assert.equal(unsavedText('  \n '), null);
  assert.equal(unsavedText('Make it bigger'), 'Make it bigger');
  assert.equal(unsavedText('  two  spaces \n'), '  two  spaces \n', 'kept exactly as typed');
  assert.equal(unsavedText('Same', 'Same'), null, 'a thread that was not edited');
  assert.equal(unsavedText(' Same\n', 'Same'), null);
  assert.equal(unsavedText('Same, but shorter', 'Same'), 'Same, but shorter');
  assert.equal(unsavedText('', 'Same'), null, 'an emptied comment cannot be saved, so there is nothing to keep');
});

test('draft store: kept text comes back for the same card until it is dropped', () => {
  const drafts = createDraftStore();
  assert.equal(drafts.get('a'), null);
  drafts.keep('a', 'half a thought');
  assert.equal(drafts.get('a'), 'half a thought');
  assert.equal(drafts.get('a'), 'half a thought', 'reading does not use it up');
  assert.equal(drafts.get('b'), null);
  drafts.drop('a');
  assert.equal(drafts.get('a'), null);
});

test('draft store: closing a card whose text was cleared forgets the older draft', () => {
  const drafts = createDraftStore();
  drafts.keep('a', 'old words');
  drafts.keep('a', null);
  assert.equal(drafts.get('a'), null);
});

test('draft keys: a canvas element is per artboard, a page element is the same at every size, designs never share', () => {
  const at = { slug: 'coffee', screen: 'home', artboard: 'home@laptop', selector: 'main > h1', pageMode: false };
  assert.equal(composerDraftKey(at), composerDraftKey({ ...at }));
  for (const other of [{ slug: 'tea' }, { artboard: 'home@phone' }, { selector: 'main > p' }]) assert.notEqual(composerDraftKey(at), composerDraftKey({ ...at, ...other }));
  const page = { ...at, pageMode: true, screen: null, artboard: 'page@full' };
  assert.equal(composerDraftKey(page), composerDraftKey({ ...page, artboard: 'page@phone' }), 'switching View keeps the draft');
  assert.notEqual(threadDraftKey('coffee', 'c_1'), threadDraftKey('coffee', 'c_2'));
  assert.notEqual(threadDraftKey('coffee', 'c_1'), threadDraftKey('tea', 'c_1'));
});

test('stored drafts: only this board\'s cards, the newest ones, and back into a store without touching what it has', () => {
  const drafts = createDraftStore();
  const key = (slug: string, id: string): string => threadDraftKey(slug, id);
  assert.equal(storedDrafts(drafts, 'plan'), null);
  drafts.keep(key('other', 'c1'), 'another board');
  for (let n = 0; n <= STORED_DRAFTS_MAX; n += 1) drafts.keep(key('plan', `c${n}`), `words ${n}`);
  // Typed in again: the oldest card is the newest now.
  drafts.keep(key('plan', 'c0'), 'words 0 again');
  const stored = storedDrafts(drafts, 'plan') ?? [];
  assert.deepEqual(stored.map(([, text]) => text), ['words 2', 'words 3', 'words 4', 'words 5', 'words 0 again']);

  const next = createDraftStore();
  next.keep(key('plan', 'c2'), 'typed since');
  takeStoredDrafts(next, 'plan', stored);
  assert.deepEqual([next.get(key('plan', 'c2')), next.get(key('plan', 'c5'))], ['typed since', 'words 5']);
  // Storage is read like any file: what is not a card of this board is left out.
  const clean = createDraftStore();
  for (const bad of [null, 'text', { a: 1 }, [null, ['only a key'], [1, 'x'], [key('plan', 'c1'), 5], ['not json', 'x'], [key('other', 'c1'), 'x']]]) takeStoredDrafts(clean, 'plan', bad);
  assert.deepEqual(clean.entries(), []);
});
