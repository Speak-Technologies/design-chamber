import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PRESENT_DIGITS_MS } from '../../src/shared/limits.ts';
import { commitDigits, escapeAction, missedNumber, movedIndex, presentKeyAction, pushDigit, type PresentKeyInput } from '../../src/ui/model/present-keys.ts';

const key = (k: string, over: Partial<PresentKeyInput> = {}) => presentKeyAction({ key: k, shift: false, ctrl: false, meta: false, alt: false, keys: 'sequence', ...over });

describe('presentKeyAction: the requirement spec key table', () => {
  test('Right, Down, Page Down and Space go to the next screen', () => {
    for (const k of ['ArrowRight', 'ArrowDown', 'PageDown', ' ']) assert.deepEqual(key(k), { type: 'next' }, k);
  });
  test('Left, Up, Page Up and Shift+Space go back', () => {
    for (const k of ['ArrowLeft', 'ArrowUp', 'PageUp']) assert.deepEqual(key(k), { type: 'previous' }, k);
    assert.deepEqual(key(' ', { shift: true }), { type: 'previous' });
  });
  test('Home and End go to the first and last; Esc, H and Enter are their own', () => {
    assert.deepEqual(key('Home'), { type: 'first' });
    assert.deepEqual(key('End'), { type: 'last' });
    assert.deepEqual(key('Escape'), { type: 'escape' });
    assert.deepEqual(key('h'), { type: 'pins' });
    assert.deepEqual(key('H'), { type: 'pins' });
    assert.deepEqual(key('Enter'), { type: 'enter' });
    assert.deepEqual(key('7'), { type: 'digit', digit: '7' });
  });
  test('a key held with Ctrl, Cmd or Alt stays the browser’s', () => {
    assert.equal(key('ArrowRight', { ctrl: true }), null);
    assert.equal(key('Escape', { meta: true }), null);
    assert.equal(key('h', { alt: true }), null);
  });
  test('keys Present does not use are left alone', () => {
    for (const k of ['p', '+', 'a', 'Tab']) assert.equal(key(k), null, k);
  });
  test('a page design (scroll keys) keeps only Esc and H: the rest scroll the page natively', () => {
    for (const k of ['ArrowDown', ' ', 'PageDown', 'Home', 'End', 'Enter', '3']) assert.equal(key(k, { keys: 'scroll' }), null, k);
    assert.deepEqual(key('Escape', { keys: 'scroll' }), { type: 'escape' });
    assert.deepEqual(key('H', { keys: 'scroll' }), { type: 'pins' });
  });
});

describe('presentKeyAction: L is the laser', () => {
  test('on a canvas and on a page design, but not with Ctrl, Cmd or Alt', () => {
    for (const k of ['l', 'L']) {
      assert.deepEqual(key(k), { type: 'laser' }, k);
      assert.deepEqual(key(k, { keys: 'scroll' }), { type: 'laser' }, `${k} on a page`);
    }
    assert.equal(key('l', { ctrl: true }), null);
    assert.equal(key('l', { alt: true }), null);
  });
});

describe('escapeAction: the laser goes off before anything else', () => {
  test('then disarm, close the card, exit', () => {
    assert.equal(escapeAction({ laser: true, armed: true, cardOpen: true }), 'laser-off');
    assert.equal(escapeAction({ laser: false, armed: true, cardOpen: true }), 'disarm');
  });
});

describe('escapeAction: disarm, else close the card, else exit', () => {
  test('in order', () => {
    assert.equal(escapeAction({ armed: true, cardOpen: true }), 'disarm');
    assert.equal(escapeAction({ armed: false, cardOpen: true }), 'close-card');
    assert.equal(escapeAction({ armed: false, cardOpen: false }), 'exit');
  });
});

describe('number then Enter', () => {
  test('digits typed close together make one number; Enter goes to that step (0-based)', () => {
    let buffer = pushDigit(null, '1', 0);
    buffer = pushDigit(buffer, '2', 500);
    assert.equal(commitDigits(buffer, 900, 20), 11);
  });
  test('a digit after the 1.5 s pause starts a new number', () => {
    let buffer = pushDigit(null, '1', 0);
    buffer = pushDigit(buffer, '3', PRESENT_DIGITS_MS + 1);
    assert.equal(commitDigits(buffer, PRESENT_DIGITS_MS + 2, 20), 2);
  });
  test('Enter long after the digits, 0, or a number past the end does nothing', () => {
    assert.equal(commitDigits(pushDigit(null, '4', 0), PRESENT_DIGITS_MS + 1, 20), null);
    assert.equal(commitDigits(pushDigit(null, '0', 0), 10, 20), null);
    assert.equal(commitDigits(pushDigit(null, '9', 0), 10, 8), null);
    assert.equal(commitDigits(null, 10, 8), null);
  });
  test('the buffer keeps the last three digits', () => {
    let buffer = null;
    for (const [at, digit] of ['1', '2', '3', '4'].entries()) buffer = pushDigit(buffer, digit, at * 100);
    assert.equal(buffer?.digits, '234');
  });
});

describe('movedIndex', () => {
  test('the ends hold, and one screen moves nowhere', () => {
    assert.equal(movedIndex(0, 3, 'next'), 1);
    assert.equal(movedIndex(2, 3, 'next'), null);
    assert.equal(movedIndex(0, 3, 'previous'), null);
    assert.equal(movedIndex(1, 3, 'first'), 0);
    assert.equal(movedIndex(0, 3, 'last'), 2);
    assert.equal(movedIndex(0, 1, 'next'), null);
    assert.equal(movedIndex(0, 0, 'next'), null);
  });
});

test('missedNumber: Enter after a number that is not a screen names it; a screen, nothing typed or an old number name nothing', () => {
  assert.equal(missedNumber(pushDigit(null, '9', 0), 10, 8), 9);
  assert.equal(missedNumber(pushDigit(null, '0', 0), 10, 8), 0);
  assert.equal(missedNumber(pushDigit(pushDigit(null, '1', 0), '2', 100), 200, 8), 12);
  assert.equal(missedNumber(pushDigit(null, '8', 0), 10, 8), null, 'the last screen is a screen');
  assert.equal(missedNumber(pushDigit(null, '1', 0), 10, 8), null);
  assert.equal(missedNumber(pushDigit(null, '9', 0), PRESENT_DIGITS_MS + 1, 8), null, 'digits typed long ago are forgotten');
  assert.equal(missedNumber(null, 10, 8), null);
});
