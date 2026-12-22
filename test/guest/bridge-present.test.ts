// Present mode inside the design frame (documentation/specs/phase-3-technical.md AD-10, §9, §17 row
// "bridge-present"): present keys are forwarded and prevented only in present mode, never from an
// editable target; Edit and Play keep the wall keys only; a page design keeps its scrolling keys;
// activity is throttled; the swipe thresholds; a drag notice carries no file data; the init accepts
// present only with a valid key set. Each rule names the mutation that turns it red.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { readInit } from '../../src/guest/bridge/init.ts';
import { createDigitWatch, createThrottle, dragHasFiles, forwardedKeys, keyDecision, presentTouchMove, scrollsSideways, swipeOf, TOUCH_AXIS_LOCK_PX, type KeyInput, type PresentTouch } from '../../src/guest/bridge/present.ts';
import { bridgeInitOf } from '../../src/guest/frame-doc.ts';
import { BRIDGE_KEYS, BRIDGE_PRESENT_SCROLL_KEYS, BRIDGE_WALL_KEYS, type BridgeMode, type PresentKeys } from '../../src/shared/bridge-protocol.ts';
import { PRESENT_ACTIVITY_THROTTLE_MS, PRESENT_DIGITS_MS, PRESENT_SWIPE_MAX_MS, PRESENT_SWIPE_MIN_PX } from '../../src/shared/limits.ts';

const press = (key: string, over: Partial<KeyInput> = {}): ReturnType<typeof keyDecision> =>
  keyDecision({ key, mode: 'present', keys: 'sequence', editable: false, activatable: false, digitsPending: false, ctrl: false, meta: false, alt: false, composing: false, ...over });

const PRESENT_ONLY = BRIDGE_KEYS.filter((key) => !BRIDGE_WALL_KEYS.includes(key));
/** Keys a design uses for its own typing and that no mode may take. */
const NEVER = ['a', 'z', 'Z', 'Tab', 'Backspace', 'Delete', 'q', 'F5', 'Shift', 'Control', '', 'Esc', 'escape', 'arrowright', 'Spacebar'];

describe('keyDecision: which keys leave the frame, and when the frame keeps its default', () => {
  test('present (sequence): every bridge key is forwarded and prevented', () => {
    for (const key of BRIDGE_KEYS) assert.deepEqual(press(key), { action: 'forward', key, prevent: true }, key);
  });

  test('present with no key set means sequence', () => {
    for (const key of ['ArrowRight', ' ', '5', 'Enter'] as const) assert.deepEqual(press(key, { keys: undefined }), { action: 'forward', key, prevent: true }, key);
  });

  test('Edit and Play: the wall keys are forwarded and never prevented; present keys stay in the frame', () => {
    // Mutation: forwarding the present set in Play (forwardedKeys ignoring the mode) turns this red.
    for (const mode of ['edit', 'play'] as const) {
      for (const key of BRIDGE_WALL_KEYS) assert.deepEqual(press(key, { mode, keys: undefined }), { action: 'forward', key, prevent: false }, `${mode} ${key}`);
      for (const key of PRESENT_ONLY) assert.deepEqual(press(key, { mode, keys: undefined }), { action: 'none' }, `${mode} ${key}`);
      // Even if a stale key set were left behind, Edit and Play ignore it.
      for (const key of PRESENT_ONLY) assert.deepEqual(press(key, { mode, keys: 'sequence' }), { action: 'none' }, `${mode} stale ${key}`);
    }
  });

  test('present on a page design (scroll): only Esc, H and L leave the frame, unprevented; Space, Page Down, Home, End scroll natively', () => {
    for (const key of BRIDGE_PRESENT_SCROLL_KEYS) assert.deepEqual(press(key, { keys: 'scroll' }), { action: 'forward', key, prevent: false }, key);
    for (const key of [' ', 'PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowRight', 'Enter', '3', 'p']) {
      assert.deepEqual(press(key, { keys: 'scroll' }), { action: 'none' }, key);
    }
  });

  test('never from an editable target, in any mode: the field gets its keys', () => {
    // Mutation: dropping the editable check turns this red.
    for (const mode of ['edit', 'play', 'present'] as const) {
      for (const keys of [undefined, 'sequence', 'scroll'] as const) {
        for (const key of BRIDGE_KEYS) {
          const decision = press(key, { mode, keys, editable: true });
          if (mode === 'present' && key === 'Escape') assert.deepEqual(decision, { action: 'leave-field' });
          else assert.deepEqual(decision, { action: 'none' }, `${mode}/${keys ?? '-'} ${key}`);
        }
      }
    }
  });

  test('Esc in a field leaves the field only in present mode (Edit and Play keep the old behaviour)', () => {
    assert.deepEqual(press('Escape', { editable: true }), { action: 'leave-field' });
    assert.deepEqual(press('Escape', { mode: 'play', keys: undefined, editable: true }), { action: 'none' });
    assert.deepEqual(press('Escape', { mode: 'edit', keys: undefined, editable: true }), { action: 'none' });
  });

  test('an IME composition keeps every key, Esc included', () => {
    for (const key of BRIDGE_KEYS) assert.deepEqual(press(key, { composing: true }), { action: 'none' }, key);
    assert.deepEqual(press('Escape', { composing: true, editable: true }), { action: 'none' });
  });

  test('with Ctrl, Cmd or Alt held a present key is forwarded but the browser keeps its default', () => {
    for (const held of [{ ctrl: true }, { meta: true }, { alt: true }]) {
      for (const key of ['ArrowLeft', 'p', 'Home', ' '] as const) assert.deepEqual(press(key, held), { action: 'forward', key, prevent: false }, `${JSON.stringify(held)} ${key}`);
    }
    // Shift alone (Shift+Space = previous) is still the stage's.
    assert.deepEqual(press(' ', {}), { action: 'forward', key: ' ', prevent: true });
  });

  test('Edit and Play: a wall key held with Alt never leaves the frame (KI-52); present still forwards it unprevented', () => {
    // Mutation: removing the Alt line in keyDecision turns this red.
    for (const mode of ['edit', 'play'] as const) {
      for (const key of BRIDGE_WALL_KEYS) assert.deepEqual(press(key, { mode, keys: undefined, alt: true }), { action: 'none' }, `${mode} Alt+${key}`);
      // Ctrl and Cmd combinations are still forwarded (the wall drops them, Ctrl+Z aside in its own keydown).
      assert.deepEqual(press('p', { mode, keys: undefined, ctrl: true }), { action: 'forward', key: 'p', prevent: false }, mode);
    }
    assert.deepEqual(press('ArrowRight', { alt: true }), { action: 'forward', key: 'ArrowRight', prevent: false });
    assert.deepEqual(press('Escape', { keys: 'scroll', alt: true }), { action: 'forward', key: 'Escape', prevent: false });
  });

  test('keys outside the protocol are never forwarded, in any mode', () => {
    for (const mode of ['edit', 'play', 'present'] as BridgeMode[]) {
      for (const keys of [undefined, 'sequence', 'scroll'] as Array<PresentKeys | undefined>) {
        for (const key of NEVER) assert.deepEqual(press(key, { mode, keys }), { action: 'none' }, `${mode} ${JSON.stringify(key)}`);
      }
    }
  });

  test('forwardedKeys: the sets per mode are subsets of the protocol', () => {
    assert.deepEqual(forwardedKeys('edit', undefined), BRIDGE_WALL_KEYS);
    assert.deepEqual(forwardedKeys('play', 'sequence'), BRIDGE_WALL_KEYS);
    assert.deepEqual(forwardedKeys('present', 'sequence'), BRIDGE_KEYS);
    assert.deepEqual(forwardedKeys('present', 'scroll'), BRIDGE_PRESENT_SCROLL_KEYS);
    for (const key of [...BRIDGE_WALL_KEYS, ...BRIDGE_PRESENT_SCROLL_KEYS]) assert.ok(BRIDGE_KEYS.includes(key), key);
  });

  test('present: Enter on a link or button of the design keeps its default and is still forwarded', () => {
    // Mutation: dropping `designsEnter` (preventing Enter on an activatable target) turns this red.
    assert.deepEqual(press('Enter', { activatable: true }), { action: 'forward', key: 'Enter', prevent: false });
    assert.deepEqual(press('Enter', { activatable: true, keys: undefined }), { action: 'forward', key: 'Enter', prevent: false });
    // Not on a link or button: Enter is the stage's as before.
    assert.deepEqual(press('Enter'), { action: 'forward', key: 'Enter', prevent: true });
  });

  test('present: with a number being typed, Enter is the stage\'s even on a link or button', () => {
    // Mutation: ignoring `digitsPending` turns this red.
    assert.deepEqual(press('Enter', { activatable: true, digitsPending: true }), { action: 'forward', key: 'Enter', prevent: true });
  });

  test('present: only Enter changes on a link or button; Space and the other keys stay the stage\'s', () => {
    for (const key of BRIDGE_KEYS) {
      if (key === 'Enter') continue;
      assert.deepEqual(press(key, { activatable: true }), { action: 'forward', key, prevent: true }, key);
    }
  });

  test('activatable changes nothing outside present sequence mode', () => {
    for (const mode of ['edit', 'play'] as const) {
      assert.deepEqual(press('Enter', { mode, keys: undefined, activatable: true }), { action: 'none' }, mode);
      assert.deepEqual(press(' ', { mode, keys: undefined, activatable: true }), { action: 'forward', key: ' ', prevent: false }, mode);
    }
    assert.deepEqual(press('Enter', { keys: 'scroll', activatable: true }), { action: 'none' });
    assert.deepEqual(press('Enter', { activatable: true, ctrl: true, digitsPending: true }), { action: 'forward', key: 'Enter', prevent: false });
  });
});

describe('createDigitWatch: the frame\'s view of "a number then Enter"', () => {
  test('a plain present digit opens the window for PRESENT_DIGITS_MS; Enter closes it', () => {
    let now = 10_000;
    const watch = createDigitWatch(() => now);
    assert.equal(watch.pending(), false, 'nothing typed yet');
    watch.note(press('3'));
    assert.equal(watch.pending(), true);
    now += PRESENT_DIGITS_MS;
    assert.equal(watch.pending(), true, 'still live at exactly the window, as the stage buffer is');
    now += 1;
    assert.equal(watch.pending(), false, 'one millisecond late: the stage forgot the number too');
    watch.note(press('1'));
    watch.note(press('ArrowRight'));
    assert.equal(watch.pending(), true, 'another key leaves the number, as on the stage');
    watch.note(press('Enter', { digitsPending: true }));
    assert.equal(watch.pending(), false, 'Enter used the number');
  });

  test('digits that are not the stage\'s never open the window', () => {
    // Mutation: noting every forwarded digit (ignoring `prevent`) turns this red.
    const watch = createDigitWatch(() => 5_000);
    watch.note(press('1', { mode: 'play', keys: undefined }));
    watch.note(press('0', { mode: 'edit', keys: undefined }));
    watch.note(press('4', { ctrl: true }));
    watch.note(press('5', { editable: true }));
    watch.note(press('6', { composing: true }));
    assert.equal(watch.pending(), false);
  });
});

describe('activity throttle', () => {
  test('the first post goes at once, then at most one per interval', () => {
    let now = 1_000;
    const allowed = createThrottle(PRESENT_ACTIVITY_THROTTLE_MS, () => now);
    assert.equal(allowed(), true, 'leading edge');
    assert.equal(allowed(), false);
    now += PRESENT_ACTIVITY_THROTTLE_MS - 1;
    assert.equal(allowed(), false, 'one millisecond early');
    now += 1;
    assert.equal(allowed(), true, 'exactly one interval later');
    // A flood of 1 000 moves over one second posts 4 (the §9 rate: 4 per second).
    let posts = 0;
    const start = now + PRESENT_ACTIVITY_THROTTLE_MS;
    for (let i = 0; i < 1_000; i++) {
      now = start + i;
      if (allowed()) posts += 1;
    }
    assert.equal(posts, 4);
  });

  test('a clock at zero still allows the first post', () => {
    assert.equal(createThrottle(PRESENT_ACTIVITY_THROTTLE_MS, () => 0)(), true);
  });
});

describe('swipeOf', () => {
  const at = (x: number, y: number, t: number) => ({ x, y, t });
  const MIN = PRESENT_SWIPE_MIN_PX;

  test('left is next, right is previous, at exactly the minimum distance', () => {
    assert.equal(swipeOf(at(200, 100, 0), at(200 - MIN, 100, 100), false), 'next');
    assert.equal(swipeOf(at(200, 100, 0), at(200 + MIN, 100, 100), false), 'previous');
  });

  test('too short, too slow, too vertical, or started on something that scrolls sideways: no swipe', () => {
    assert.equal(swipeOf(at(200, 100, 0), at(200 - MIN + 1, 100, 100), false), null, 'one px short');
    assert.equal(swipeOf(at(200, 100, 0), at(100, 100, PRESENT_SWIPE_MAX_MS + 1), false), null, 'too slow');
    assert.equal(swipeOf(at(200, 100, 0), at(100, 100, PRESENT_SWIPE_MAX_MS), false), 'next', 'exactly the time limit');
    assert.equal(swipeOf(at(200, 100, 0), at(100, 150, 100), false), null, '|dy| = |dx| / 2 is not mostly sideways');
    assert.equal(swipeOf(at(200, 100, 0), at(100, 149, 100), false), 'next', 'just under half');
    assert.equal(swipeOf(at(200, 100, 0), at(100, 100, 100), true), null, 'a carousel keeps its swipe');
  });

  test('broken numbers and a clock running backwards are no swipe', () => {
    assert.equal(swipeOf(at(200, 100, 0), at(Number.NaN, 100, 100), false), null);
    assert.equal(swipeOf(at(200, 100, 0), at(100, Number.POSITIVE_INFINITY, 100), false), null);
    assert.equal(swipeOf(at(200, 100, 100), at(100, 100, 0), false), null);
  });

  test('scrollsSideways: overflow auto or scroll with more to show; the root also when visible', () => {
    assert.equal(scrollsSideways({ scrollWidth: 900, clientWidth: 390, overflowX: 'auto', root: false }), true);
    assert.equal(scrollsSideways({ scrollWidth: 900, clientWidth: 390, overflowX: 'scroll', root: false }), true);
    assert.equal(scrollsSideways({ scrollWidth: 900, clientWidth: 390, overflowX: 'hidden', root: false }), false);
    assert.equal(scrollsSideways({ scrollWidth: 900, clientWidth: 390, overflowX: 'visible', root: false }), false);
    assert.equal(scrollsSideways({ scrollWidth: 900, clientWidth: 390, overflowX: 'visible', root: true }), true);
    assert.equal(scrollsSideways({ scrollWidth: 900, clientWidth: 390, overflowX: 'clip', root: true }), false);
    assert.equal(scrollsSideways({ scrollWidth: 390, clientWidth: 390, overflowX: 'auto', root: false }), false, 'nothing more to show');
  });
});

describe('presentTouchMove: a sideways present touch never overscrolls into the host page', () => {
  const LOCK = TOUCH_AXIS_LOCK_PX;
  const from = (over: Partial<PresentTouch> = {}): PresentTouch => ({ x: 200, y: 300, sideways: false, axis: null, ...over });

  test('a sideways move locks to x at the threshold and is prevented, both ways', () => {
    assert.deepEqual(presentTouchMove(from(), { x: 200 + LOCK, y: 300 }), { axis: 'x', prevent: true }, 'to the right (back in the history)');
    assert.deepEqual(presentTouchMove(from(), { x: 200 - LOCK, y: 302 }), { axis: 'x', prevent: true }, 'to the left');
  });

  test('under the threshold nothing is decided and nothing is prevented', () => {
    assert.deepEqual(presentTouchMove(from(), { x: 200 + LOCK - 1, y: 300 }), { axis: null, prevent: false });
  });

  test('a vertical move locks to y and keeps the scroll; a tie is not sideways', () => {
    assert.deepEqual(presentTouchMove(from(), { x: 203, y: 300 + LOCK }), { axis: 'y', prevent: false });
    assert.deepEqual(presentTouchMove(from(), { x: 200 + LOCK, y: 300 + LOCK }), { axis: 'y', prevent: false });
  });

  test('the lock holds for the rest of the gesture', () => {
    assert.deepEqual(presentTouchMove(from({ axis: 'y' }), { x: 400, y: 305 }), { axis: 'y', prevent: false }, 'a vertical scroll that drifts sideways stays a scroll');
    assert.deepEqual(presentTouchMove(from({ axis: 'x' }), { x: 202, y: 500 }), { axis: 'x', prevent: true }, 'a swipe that drifts down stays held');
  });

  test('a touch that started on a sideways scroller is the design\'s: never prevented', () => {
    assert.deepEqual(presentTouchMove(from({ sideways: true }), { x: 20, y: 300 }), { axis: null, prevent: false });
    assert.deepEqual(presentTouchMove(from({ sideways: true, axis: 'x' }), { x: 20, y: 300 }), { axis: 'x', prevent: false });
  });

  test('broken numbers decide nothing', () => {
    assert.deepEqual(presentTouchMove(from(), { x: Number.NaN, y: 300 }), { axis: null, prevent: false });
    assert.deepEqual(presentTouchMove(from(), { x: 200, y: Number.POSITIVE_INFINITY }), { axis: null, prevent: false });
  });
});

describe('drag-files', () => {
  test('only a drag that carries files counts; nothing about the files is read', () => {
    assert.equal(dragHasFiles(['Files']), true);
    assert.equal(dragHasFiles(['text/plain', 'Files']), true);
    assert.equal(dragHasFiles(['text/plain', 'text/uri-list']), false);
    assert.equal(dragHasFiles(['files']), false);
    assert.equal(dragHasFiles([]), false);
    assert.equal(dragHasFiles(null), false);
    assert.equal(dragHasFiles(undefined), false);
  });
});

describe('init: a stage frame that loads straight into present', () => {
  const BASE = { artboardId: 'home@laptop', file: 'screens/home.html', scroll: { x: 0, y: 0 }, nonce: 'n0nce' };

  test('present with a key set, present alone, Edit and Play read as given', () => {
    assert.deepEqual(readInit({ ...BASE, mode: 'present', keys: 'sequence' }), { ...BASE, mode: 'present', keys: 'sequence' });
    assert.deepEqual(readInit({ ...BASE, mode: 'present', keys: 'scroll' }), { ...BASE, mode: 'present', keys: 'scroll' });
    assert.deepEqual(readInit({ ...BASE, mode: 'present' }), { ...BASE, mode: 'present' });
    assert.deepEqual(readInit({ ...BASE, mode: 'play' }), { ...BASE, mode: 'play' });
    assert.deepEqual(readInit({ ...BASE, mode: 'edit' }), { ...BASE, mode: 'edit' });
  });

  test('a key set with Edit or Play, an unknown key set, or an unknown mode: no bridge', () => {
    // Mutation: accepting `keys` with any mode (the validator's `m.mode === 'present'` clause) turns this red.
    for (const bad of [
      { mode: 'play', keys: 'sequence' },
      { mode: 'edit', keys: 'scroll' },
      { mode: 'present', keys: 'all' },
      { mode: 'present', keys: '' },
      { mode: 'present', keys: null },
      { mode: 'present', keys: ['sequence'] },
      { mode: 'presenting' },
      { mode: 'Present' },
      { mode: null },
    ]) {
      assert.equal(readInit({ ...BASE, ...bad }), null, JSON.stringify(bad));
    }
  });

  test('frame-doc only sends a key set with present', () => {
    assert.equal(bridgeInitOf({ artboardId: 'a@b', file: 'screens/a.html', mode: 'present', keys: 'scroll', nonce: 'n' }).keys, 'scroll');
    assert.equal(Object.hasOwn(bridgeInitOf({ artboardId: 'a@b', file: 'screens/a.html', mode: 'play', keys: 'scroll', nonce: 'n' }), 'keys'), false);
    assert.equal(Object.hasOwn(bridgeInitOf({ artboardId: 'a@b', file: 'screens/a.html', mode: 'present', nonce: 'n' }), 'keys'), false);
    // What frame-doc writes, the bridge reads back unchanged.
    const init = bridgeInitOf({ artboardId: 'a@b', file: 'screens/a.html', mode: 'present', keys: 'sequence', nonce: 'n' });
    assert.deepEqual(readInit(JSON.parse(JSON.stringify(init))), init);
  });
});
