import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FLOW_STEPS_MAX } from '../../src/shared/limits.ts';
import type { Screen } from '../../src/shared/types.ts';
import { NO_CHOICES, planWall } from '../../src/shared/wall-rows.ts';
import {
  CHEVRON_GAP_MIN,
  chevronSpots,
  FLOW_CAP_MESSAGE,
  flowCapReason,
  flowMenuLabel,
  flowRowTitle,
  pausedLine,
  showAtForComment,
  stepLabel,
  stepMenuLabel,
} from '../../src/ui/model/flow-rows-model.ts';

const step = (id: string, flow: string | null): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: `screens/${id}.html`, ...(flow ? { flow: { key: flow.toLowerCase(), name: flow } } : {}) });

// ---- names ----

test('the header reads "<Name> · N steps"', () => {
  assert.equal(flowRowTitle('Checkout', 4), 'Checkout · 4 steps');
  assert.equal(flowRowTitle('Checkout', 1), 'Checkout · 1 step');
});

test('a step is named by its number, then its title; the tooltip and a screen reader get the whole sentence', () => {
  assert.deepEqual(stepLabel(1, 4, { title: 'Shipping' }), { name: '2', detail: 'Shipping', full: 'Step 2 of 4, Shipping' });
  assert.deepEqual(stepLabel(0, 12, { title: 'Cart' }), { name: '1', detail: 'Cart', full: 'Step 1 of 12, Cart' });
});

test('the menus say which flow and which step they act on', () => {
  assert.equal(flowMenuLabel('Checkout'), 'Actions for the Checkout flow');
  assert.equal(stepMenuLabel(stepLabel(2, 4, { title: 'Payment' })), 'Actions for Step 3 of 4, Payment');
});

test('the paused line names the flow and says what brings it back', () => {
  assert.equal(pausedLine('Checkout'), 'Part of Checkout, shown as rows until you keep a direction.');
});

test('no em dash in any sentence the wall shows', () => {
  for (const text of [flowRowTitle('A', 2), stepLabel(0, 2, { title: 'B' }).full, pausedLine('A'), flowMenuLabel('A'), FLOW_CAP_MESSAGE]) assert.doesNotMatch(text, /—/);
});

// ---- chevrons ----

const cell = (left: number, width: number) => ({ left, right: left + width, top: 100, height: 200 });

test('one chevron per gap, centred in it and on the frame middle', () => {
  const spots = chevronSpots([cell(0, 100), cell(140, 100), cell(280, 100)]);
  assert.deepEqual(spots, [
    { x: 120, y: 200, shown: true },
    { x: 260, y: 200, shown: true },
  ]);
});

test('a chevron hides when the gap on screen is under 16 px, and shows from 16 px', () => {
  assert.equal(CHEVRON_GAP_MIN, 16);
  assert.deepEqual(chevronSpots([cell(0, 100), cell(115, 100)]).map((spot) => spot.shown), [false]);
  assert.deepEqual(chevronSpots([cell(0, 100), cell(116, 100)]).map((spot) => spot.shown), [true]);
  assert.deepEqual(chevronSpots([cell(0, 100), cell(110, 100)], 8).map((spot) => spot.shown), [true], 'the minimum is a parameter');
});

test('one step or none has no gap and no chevron', () => {
  assert.deepEqual(chevronSpots([]), []);
  assert.deepEqual(chevronSpots([cell(0, 100)]), []);
});

// ---- the cap ----

test('Duplicate is off with the cap sentence when the step\'s flow already has 12 steps', () => {
  const full = Array.from({ length: FLOW_STEPS_MAX }, (_, n) => step(`s${n + 1}`, 'Checkout'));
  assert.equal(flowCapReason(full, 's3'), 'A flow holds up to 12 steps.');
  assert.equal(flowCapReason(full.slice(1), 's3'), null, 'eleven steps leave room for one more');
});

test('a screen outside any flow, or an unknown id, has no flow cap', () => {
  const list = [step('cart', 'Checkout'), step('ship', 'Checkout'), step('home', null)];
  assert.equal(flowCapReason(list, 'home'), null);
  assert.equal(flowCapReason(list, 'gone'), null);
});

test('the cap counts the flow by its key, so names that differ in case are one flow', () => {
  const list = Array.from({ length: FLOW_STEPS_MAX }, (_, n) => ({ ...step(`s${n}`, 'Checkout'), flow: { key: 'checkout', name: n % 2 ? 'CHECKOUT' : 'Checkout' } }));
  assert.equal(flowCapReason(list, 's0'), FLOW_CAP_MESSAGE);
});

// ---- a comment made at another size ----

const VIEWPORTS = [
  { id: 'laptop', label: 'Laptop', width: 1280, height: 800 },
  { id: 'phone', label: 'Phone', width: 390, height: 844 },
];
const direction = (id: string, of: string): Screen => ({ ...step(id, null), direction: { of, letter: 'A', name: 'Bold' } });

test('a comment at a size its flow row offers but does not show switches that flow\'s Show at', () => {
  const list = [step('cart', 'Checkout'), step('ship', 'Checkout'), step('home', null)];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  assert.deepEqual(showAtForComment(plan, { screen: 'ship', viewport: 'phone' }), { kind: 'flow', key: 'checkout', viewport: 'phone' });
  assert.equal(showAtForComment(plan, { screen: 'ship', viewport: 'laptop' }), null, 'already shown');
  assert.equal(showAtForComment(plan, { screen: 'ship', viewport: 'tv' }), null, 'a size the flow does not offer');
  assert.equal(showAtForComment(plan, { screen: 'home', viewport: 'phone' }), null, 'a plain row shows every size already');
  assert.equal(showAtForComment(plan, { screen: null, viewport: 'phone' }), null);
});

test('a comment on a direction row\'s original or one of its directions switches the row\'s Show at', () => {
  const list = [step('pricing', null), direction('pricing-a', 'pricing')];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  assert.deepEqual(showAtForComment(plan, { screen: 'pricing-a', viewport: 'phone' }), { kind: 'directions', of: 'pricing', viewport: 'phone' });
  assert.deepEqual(showAtForComment(plan, { screen: 'pricing', viewport: 'phone' }), { kind: 'directions', of: 'pricing', viewport: 'phone' });
  const atPhone = planWall(list, VIEWPORTS, { ...NO_CHOICES, direction: () => 'phone' });
  assert.equal(showAtForComment(atPhone, { screen: 'pricing-a', viewport: 'phone' }), null);
});

test('a comment at a size its row group offers but does not show switches that row\'s Show at', () => {
  const inRow = (id: string): Screen => ({ ...step(id, null), row: { key: 'home', name: 'Home' } });
  const list = [inRow('home-a'), inRow('home-b'), step('cart', 'Checkout'), step('ship', 'Checkout')];
  const plan = planWall(list, VIEWPORTS, NO_CHOICES);
  assert.deepEqual(showAtForComment(plan, { screen: 'home-b', viewport: 'phone' }), { kind: 'row', key: 'home', viewport: 'phone' });
  assert.equal(showAtForComment(plan, { screen: 'home-b', viewport: 'laptop' }), null, 'already shown');
  assert.equal(showAtForComment(plan, { screen: 'home-a', viewport: 'tv' }), null, 'a size the row does not offer');
  assert.deepEqual(showAtForComment(plan, { screen: 'ship', viewport: 'phone' }), { kind: 'flow', key: 'checkout', viewport: 'phone' }, 'flows still switch their own');
});
