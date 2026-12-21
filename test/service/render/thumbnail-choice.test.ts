// Set as thumbnail (library and canvas §C "Thumbnails"): layout.json `thumbnail` names the artboard the
// library card shows; a choice that no longer names a listed, written screen at one of its sizes falls
// back to the default thumbnail.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { thumbnailChoiceOf } from '../../../src/service/thumbnails.ts';
import type { DesignJson, DesignFiles } from '../../../src/shared/types.ts';

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const record = (kind: 'canvas' | 'page' = 'canvas') => ({
  design: {
    kind,
    screens: [
      { id: 'home', title: 'Home', file: 'screens/home.html' },
      { id: 'cart', title: 'Cart', file: 'screens/cart.html', viewports: ['phone'] },
      { id: 'draft', title: 'Draft', file: 'screens/draft.html' },
    ],
    viewports: [LAPTOP, PHONE],
  } as unknown as DesignJson,
  files: { screens: { home: { exists: true }, cart: { exists: true }, draft: { exists: false } } } as unknown as DesignFiles,
});

test('a valid choice names its screen and viewport', () => {
  assert.deepEqual(thumbnailChoiceOf(record(), 'home@phone'), { screen: 'home', viewport: PHONE });
  assert.deepEqual(thumbnailChoiceOf(record(), 'cart@phone'), { screen: 'cart', viewport: PHONE });
});

test('anything else is the default thumbnail', () => {
  for (const chosen of [null, undefined, '', 'home', '@laptop', 'gone@laptop', 'home@tablet', 'cart@laptop', 'draft@laptop']) {
    assert.equal(thumbnailChoiceOf(record(), chosen), null, String(chosen));
  }
  assert.equal(thumbnailChoiceOf(record('page'), 'home@laptop'), null);
});
