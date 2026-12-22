// The rail on a computer can do what the full-screen page does (documentation/specs/rail-parity-and-canvas-tools.md, Part R):
// layout depends on width, what you can do depends on the device. Each rule the wall asks is checked here per device, and the
// wall's own files are read so a capability can't go back to being decided by `compact` (the rail's layout flag).

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PAGE_LIVE_FRAMES_MAX } from '../../src/shared/limits.ts';
import { arrangeSurface } from '../../src/ui/model/arrange-model.ts';
import { boardTakesHandles, hasFullTools, HANDLE_MIN_BOARD_PX, minimapPlan } from '../../src/ui/model/surface-model.ts';
import { liveBudget, PHONE_LIVE_FRAMES_MAX } from '../../src/ui/model/wall-model.ts';

const source = (file: string): string => readFileSync(new URL(`../../src/ui/${file}`, import.meta.url), 'utf8');

test('a computer and a tablet have every tool; a phone does not', () => {
  assert.equal(hasFullTools('desktop'), true);
  assert.equal(hasFullTools('tablet'), true);
  assert.equal(hasFullTools('phone'), false);
});

test('rows 1 and 2: 12 live screens wherever there is a full set of tools, 4 on a phone', () => {
  assert.equal(liveBudget('desktop'), PAGE_LIVE_FRAMES_MAX);
  assert.equal(liveBudget('tablet'), PAGE_LIVE_FRAMES_MAX);
  assert.equal(liveBudget('phone'), PHONE_LIVE_FRAMES_MAX);
  assert.equal(PHONE_LIVE_FRAMES_MAX, 4);
});

test('row 4: a canvas arranges on a computer or tablet whatever its width; a phone, a page design and Present only show', () => {
  assert.equal(arrangeSurface({ phone: false, kind: 'canvas', present: false }), 'edit');
  assert.equal(arrangeSurface({ phone: true, kind: 'canvas', present: false }), 'display');
  assert.equal(arrangeSurface({ phone: false, kind: 'page', present: false }), 'display');
  assert.equal(arrangeSurface({ phone: false, kind: 'canvas', present: true }), 'display');
});

test('row 6: width and resize handles hide on a board narrower than 60 px on screen', () => {
  assert.equal(HANDLE_MIN_BOARD_PX, 60);
  assert.equal(boardTakesHandles(59.9), false);
  assert.equal(boardTakesHandles(60), true);
});

test('row 9: the minimap is there at every width; under 400 px it starts as the Map button, 120 px wide', () => {
  for (const form of ['desktop', 'tablet'] as const) {
    assert.deepEqual(minimapPlan({ form, surface: 'page', width: 1400 }), { available: true, startsClosed: false, w: 200, h: 128 });
    assert.deepEqual(minimapPlan({ form, surface: 'panel', width: 480 }), { available: true, startsClosed: false, w: 160, h: 100 });
    assert.deepEqual(minimapPlan({ form, surface: 'panel', width: 400 }), { available: true, startsClosed: false, w: 160, h: 100 });
    assert.deepEqual(minimapPlan({ form, surface: 'panel', width: 320 }), { available: true, startsClosed: true, w: 120, h: 76 });
  }
});

test('row 9: a phone keeps its old rule, a map from 400 px and nothing below', () => {
  assert.deepEqual(minimapPlan({ form: 'phone', surface: 'panel', width: 390 }), { available: false, startsClosed: false, w: 160, h: 100 });
  assert.deepEqual(minimapPlan({ form: 'phone', surface: 'panel', width: 700 }), { available: true, startsClosed: false, w: 160, h: 100 });
});

test("the wall's files decide what you can do from the device, never from the rail's layout flag", () => {
  // Every `compact` left in these files is about size: padding, pin size, words and the page stage's gutter.
  const capability: [string, RegExp][] = [
    ['wall/wall-context.ts', /liveBudget\([^)]*compact/],
    ['wall/board-set.ts', /directionColumns\([^)]*compact|placement\.arrangedAny\b[^\n]*compact|compact[^\n]*draggable|draggable[^\n]*compact/],
    ['wall/reorder-controller.ts', /compact/],
    ['wall/wall.ts', /arrangeSurface\([^)]*compact|compact: options\.compact/],
  ];
  for (const [file, pattern] of capability) {
    const found = source(file)
      .split('\n')
      .filter((line) => pattern.test(line));
    assert.deepEqual(found, [], `${file} decides a capability from compact`);
  }
});

test('Tidy up is put in a slot the rail shows: its header has no status slot', () => {
  assert.match(source('wall/feature-arrange.ts'), /ctx\.surface === 'page' \? ctx\.slots\.statusSlot : ctx\.slots\.railRowSlot/);
});
