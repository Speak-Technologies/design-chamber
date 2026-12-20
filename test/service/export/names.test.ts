// WP-A2a: export file names (src/shared/export-names.ts, phase-3-technical §7, §13).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanFileStem, EXPORT_NAME_STEM_MAX, exportFileName, pictureEntryName } from '../../../src/shared/export-names.ts';

test('every kind gets the name the requirement spec lists', () => {
  assert.equal(exportFileName('png', { slug: 'checkout' }), 'checkout.png');
  assert.equal(exportFileName('png', { slug: 'checkout', screen: 'cart', viewport: 'laptop' }), 'checkout-cart-laptop.png');
  assert.equal(exportFileName('wall', { slug: 'checkout' }), 'checkout-wall.png');
  assert.equal(exportFileName('pdf', { slug: 'checkout' }), 'checkout.pdf');
  assert.equal(exportFileName('pdf', { slug: 'checkout', screen: 'cart', viewport: 'phone' }), 'checkout-cart-phone.pdf');
  assert.equal(exportFileName('pictures', { slug: 'checkout' }), 'checkout-pictures.zip');
  assert.equal(exportFileName('pptx', { slug: 'checkout' }), 'checkout.pptx');
  assert.equal(exportFileName('handoff', { slug: 'checkout' }), 'checkout-handoff.zip');
});

test('a saved version follows the slug and a direction letter sits before the size', () => {
  assert.equal(exportFileName('png', { slug: 'checkout', screen: 'payment', letter: 'B', viewport: 'laptop', version: 12 }), 'checkout-v12-payment-b-laptop.png');
  assert.equal(exportFileName('pdf', { slug: 'checkout', version: 3 }), 'checkout-v3.pdf');
  assert.equal(exportFileName('wall', { slug: 'checkout', version: 7 }), 'checkout-v7-wall.png');
  assert.equal(exportFileName('pictures', { slug: 'checkout', version: null }), 'checkout-pictures.zip');
});

test('picture entries in the ZIP name the screen, size and scale', () => {
  assert.equal(pictureEntryName({ screen: 'cart', viewport: 'laptop' }, 2), 'cart-laptop@2x.png');
  assert.equal(pictureEntryName({ screen: 'payment', letter: 'C', viewport: 'phone' }, 1), 'payment-c-phone@1x.png');
  assert.equal(pictureEntryName({ screen: null, viewport: 'phone' }, 2), 'phone@2x.png');
});

test('a stem is cleaned for every filesystem', () => {
  assert.equal(cleanFileStem('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j');
  assert.equal(cleanFileStem('..hidden..'), 'hidden');
  assert.equal(cleanFileStem('CON'), 'CON-file');
  assert.equal(cleanFileStem('lpt1'), 'lpt1-file');
  assert.equal(cleanFileStem('   '), 'export');
  assert.equal(cleanFileStem('a\u0000b‮c'), 'a-b-c');
  assert.equal(cleanFileStem('x'.repeat(400)).length, EXPORT_NAME_STEM_MAX);
});
