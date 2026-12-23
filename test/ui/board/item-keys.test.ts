// The keyboard route into a selected item's toolbar (browser round 1 of PR 6b: a picture's Alt text, Replace file
// and Crop, a text's colour, size and font, a table's Cell colour and Table options could not be reached without a
// mouse). F6 or Alt+F10 on the board moves focus into the toolbar; Shift+F10 or the Menu key opens a table's own menu
// and the toolbar of anything else; F2 is a picture's or video's Alt text; Enter on a picture is Crop. In the toolbar
// the arrows, Home and End move along it, Tab and Shift+Tab too, and past either end, or on Escape, focus goes back to
// the board (never a trap).
// Mutations that must turn it red: Shift+F10 on a table as the toolbar; F2 on a text as Alt text; Enter on a locked
// picture as Crop; Tab past the end wrapping round; Escape staying.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { controlsSentence, itemKeyAction, stepControl, ITEM_KEYS, type ItemKeyInput } from '../../../src/ui/model/board/item-keys.ts';

const key = (k: string, more: Partial<ItemKeyInput> = {}): ItemKeyInput => ({ key: k, shift: false, ctrl: false, meta: false, alt: false, typing: false, composing: false, ...more });
const pic = { type: 'image' };
const kinds = ['image', 'video', 'text', 'sticky', 'shape', 'table', 'section', 'connector', 'mindmap'];

test('F6 and Alt+F10 go into the toolbar of every kind of item, one or many', () => {
  for (const type of kinds) {
    assert.deepEqual(itemKeyAction(key('F6'), [{ type }]), { type: 'controls' }, type);
    assert.deepEqual(itemKeyAction(key('F10', { alt: true }), [{ type }]), { type: 'controls' }, type);
  }
  assert.deepEqual(itemKeyAction(key('F6'), [pic, { type: 'text' }]), { type: 'controls' });
});

test('nothing selected, typing or composing: no item key', () => {
  assert.equal(itemKeyAction(key('F6'), []), null);
  assert.equal(itemKeyAction(key('F6', { typing: true }), [pic]), null);
  assert.equal(itemKeyAction(key('F2', { composing: true }), [pic]), null);
  assert.equal(itemKeyAction(key('F6', { ctrl: true }), [pic]), null);
});

test('Shift+F10 and the Menu key: a table opens its own menu, anything else its toolbar', () => {
  assert.deepEqual(itemKeyAction(key('F10', { shift: true }), [{ type: 'table' }]), { type: 'menu' });
  assert.deepEqual(itemKeyAction(key('ContextMenu'), [{ type: 'table' }]), { type: 'menu' });
  assert.deepEqual(itemKeyAction(key('F10', { shift: true }), [pic]), { type: 'controls' });
  assert.deepEqual(itemKeyAction(key('ContextMenu'), [{ type: 'text' }]), { type: 'controls' });
  assert.deepEqual(itemKeyAction(key('ContextMenu'), [{ type: 'table' }, { type: 'table' }]), { type: 'controls' });
});

test('F2 is Alt text for one picture or video, and nothing for other kinds or a locked one', () => {
  assert.deepEqual(itemKeyAction(key('F2'), [pic]), { type: 'alt' });
  assert.deepEqual(itemKeyAction(key('F2'), [{ type: 'video' }]), { type: 'alt' });
  assert.equal(itemKeyAction(key('F2'), [{ type: 'text' }]), null);
  assert.equal(itemKeyAction(key('F2'), [{ type: 'image', lock: true }]), null);
  assert.equal(itemKeyAction(key('F2'), [pic, pic]), null);
});

test('Enter on one picture is Crop; a video, a locked picture or a modifier is not', () => {
  assert.deepEqual(itemKeyAction(key('Enter'), [pic]), { type: 'crop' });
  assert.equal(itemKeyAction(key('Enter'), [{ type: 'video' }]), null);
  assert.equal(itemKeyAction(key('Enter'), [{ type: 'image', lock: true }]), null);
  assert.equal(itemKeyAction(key('Enter', { shift: true }), [pic]), null);
  assert.equal(itemKeyAction(key('Enter'), [pic, pic]), null);
});

test('along the toolbar: arrows wrap, Home and End go to the ends', () => {
  assert.equal(stepControl(4, 0, key('ArrowRight')), 1);
  assert.equal(stepControl(4, 3, key('ArrowRight')), 0);
  assert.equal(stepControl(4, 0, key('ArrowLeft')), 3);
  assert.equal(stepControl(4, 2, key('Home')), 0);
  assert.equal(stepControl(4, 1, key('End')), 3);
  assert.equal(stepControl(4, 1, key('a')), null);
});

test('Tab and Shift+Tab move along it, and past either end go back to the board; Escape goes back too', () => {
  assert.equal(stepControl(4, 0, key('Tab')), 1);
  assert.equal(stepControl(4, 3, key('Tab')), 'board');
  assert.equal(stepControl(4, 1, key('Tab', { shift: true })), 0);
  assert.equal(stepControl(4, 0, key('Tab', { shift: true })), 'board');
  assert.equal(stepControl(4, 2, key('Escape')), 'board');
  assert.equal(stepControl(1, 0, key('Tab')), 'board');
  // Ctrl+Tab and Alt+arrows are the browser's.
  assert.equal(stepControl(4, 0, key('Tab', { ctrl: true })), null);
});

test('what a screen reader hears on the way in', () => {
  assert.equal(controlsSentence([pic], 3), 'Picture toolbar, 3 buttons. Escape goes back to the board.');
  assert.equal(controlsSentence([{ type: 'text' }], 1), 'Text toolbar, 1 button. Escape goes back to the board.');
  assert.equal(controlsSentence([pic, { type: 'text' }], 2), 'Toolbar for 2 items, 2 buttons. Escape goes back to the board.');
  assert.equal(controlsSentence([pic], 0), 'Nothing to change on this picture here.');
  assert.equal(ITEM_KEYS, 'F6 Alt+F10 Shift+F10 F2');
});
