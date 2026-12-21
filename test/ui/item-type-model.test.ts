import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DesignListResponse } from '../../src/shared/api.ts';
import { typeOfSlugIn } from '../../src/ui/model/item-type-model.ts';

const list = (over: Partial<DesignListResponse> = {}): Pick<DesignListResponse, 'designs' | 'artifacts'> =>
  ({ designs: [{ slug: 'pricing', kind: 'page' }], artifacts: [{ slug: 'board', type: 'whiteboard' }, { slug: 'odd', type: 'unknown' }], ...over }) as unknown as Pick<DesignListResponse, 'designs' | 'artifacts'>;

test('the list names the type of the items it holds', () => {
  assert.equal(typeOfSlugIn(list(), new Map(), 'pricing'), 'page');
  assert.equal(typeOfSlugIn(list(), new Map(), 'board'), 'whiteboard');
  assert.equal(typeOfSlugIn(list(), new Map(), 'odd'), null);
});

test('a slug a stale list does not hold yet is not known: never guessed as a canvas', () => {
  assert.equal(typeOfSlugIn(list(), new Map(), 'sales'), undefined);
  assert.equal(typeOfSlugIn(null, new Map(), 'sales'), undefined);
});

test('an item just made is known by the type it was made as, before the list has it', () => {
  assert.equal(typeOfSlugIn(list(), new Map([['sales', 'data']]), 'sales'), 'data');
  assert.equal(typeOfSlugIn(null, new Map([['sales', 'data']]), 'sales'), 'data');
});

test('the list wins over a remembered type once it holds the slug', () => {
  assert.equal(typeOfSlugIn(list(), new Map([['pricing', 'data']]), 'pricing'), 'page');
});
