// Pure screen-list planning (Phase 2 technical design §5.2, §6.1, §17): which raw entries are the
// listed screens, reorder that keeps every other raw entry where it is, free copy ids inside the
// id pattern, the copy's raw entry, removal, and the notice's description of a move.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { normalizeDesign } from '../../src/shared/design-json.ts';
import { FLOW_STEPS_MAX, ROW_SCREENS_MAX, SCREEN_ID_PATTERN, SCREENS_MAX, SCREENS_PER_WALL_MAX, TITLE_MAX } from '../../src/shared/limits.ts';
import {
  collapseFlowSteps,
  copyTitle,
  describeMove,
  directionGroups,
  duplicateRaw,
  FLOW_CAP_MESSAGE,
  flowGroups,
  flowRowGroups,
  freeCopyId,
  listedSlots,
  removeRaw,
  reorderRaw,
  ROW_CAP_MESSAGE,
  rowGroupRows,
  rowMarkGroups,
} from '../../src/shared/screen-ops.ts';
import type { JsonValue } from '../../src/shared/types.ts';

const normalisedIds = (screens: JsonValue[]): string[] =>
  normalizeDesign({ kind: 'canvas', screens }, { kind: 'canvas', fallbackTitle: 'x', fallbackTime: '2026-11-11T00:00:00.000Z' }).design.screens.map((screen) => screen.id);

/** A raw list with every kind of entry the normaliser drops between the listed ones. */
const MESSY: JsonValue[] = [
  { id: 'home', title: 'Home', file: 'screens/home.html', note: 'agent key' },
  'not an entry',
  { id: 'Bad Id', title: 'Broken' },
  { id: 'pricing', title: 'Pricing', direction: { of: 'home', letter: 'A', name: 'Bold' } },
  { id: 'checkout', file: 'screens/elsewhere.html' },
  { id: 'checkout', title: 'Checkout' },
  { id: 'home', title: 'Home again' },
  null,
];

describe('listedSlots', () => {
  test('answers the raw index of each listed screen, agreeing with the normaliser', () => {
    assert.deepEqual(listedSlots(MESSY), [
      { index: 0, id: 'home' },
      { index: 3, id: 'pricing' },
      { index: 5, id: 'checkout' },
    ]);
    assert.deepEqual(listedSlots(MESSY).map((slot) => slot.id), normalisedIds(MESSY));
  });

  test('stops at the screen cap like the normaliser', () => {
    const many: JsonValue[] = Array.from({ length: SCREENS_MAX + 2 }, (_, n) => ({ id: `s${n}` }));
    const slots = listedSlots(many);
    assert.equal(slots.length, SCREENS_MAX);
    assert.deepEqual(slots.map((slot) => slot.id), normalisedIds(many));
  });
});

describe('the screen cap and a build with a lower one', () => {
  test('a canvas holds 120 screens, 40 to a wall (Phase 4 PR 5, C7)', () => {
    assert.equal(SCREENS_MAX, 120);
    assert.equal(SCREENS_PER_WALL_MAX, 40);
  });

  test('past its cap a build lists only the first screens, and a screen action keeps every other entry in place, byte for byte', () => {
    // An older build had a cap of 40 and met a 120-screen canvas the same way this build meets one past
    // its own cap: the entries past the cap are not listed, so no action reads or moves them.
    const many: JsonValue[] = Array.from({ length: SCREENS_MAX + 5 }, (_, n) => ({ id: `s${n}`, title: `S${n}`, file: `screens/s${n}.html`, 'x-later': n }));
    const listed = listedSlots(many).map((slot) => slot.id);
    assert.equal(listed.length, SCREENS_MAX);
    const reversed = reorderRaw(many, [...listed].reverse());
    assert.ok(reversed !== null);
    assert.equal(reversed.length, many.length);
    for (let index = SCREENS_MAX; index < many.length; index += 1) assert.deepEqual(reversed[index], many[index], `entry ${index} past the cap stays where it was`);
    assert.deepEqual(reversed.slice(0, SCREENS_MAX).map((entry) => (entry as { id: string }).id), [...listed].reverse());
  });
});

describe('reorderRaw', () => {
  test('permutes only the listed entries, verbatim; every dropped entry keeps its index', () => {
    const next = reorderRaw(MESSY, ['checkout', 'home', 'pricing']);
    assert.ok(next);
    assert.deepEqual(next, [MESSY[5], MESSY[1], MESSY[2], MESSY[0], MESSY[4], MESSY[3], MESSY[6], MESSY[7]]);
    assert.deepEqual(normalisedIds(next), ['checkout', 'home', 'pricing']);
    assert.notEqual(next, MESSY, 'a new array; the input is not touched');
    assert.deepEqual(MESSY[0], { id: 'home', title: 'Home', file: 'screens/home.html', note: 'agent key' });
  });

  test('refuses an order that is not exactly the listed ids once each', () => {
    assert.equal(reorderRaw(MESSY, ['home', 'pricing']), null);
    assert.equal(reorderRaw(MESSY, ['home', 'pricing', 'checkout', 'extra']), null);
    assert.equal(reorderRaw(MESSY, ['home', 'home', 'pricing']), null);
    assert.equal(reorderRaw(MESSY, ['home', 'pricing', 'Bad Id']), null);
  });
});

describe('describeMove', () => {
  test('one screen moved: which one and what it now sits above (null at the end)', () => {
    assert.deepEqual(describeMove(['a', 'b', 'c', 'd'], ['a', 'd', 'b', 'c']), { moved: 'd', above: 'b' });
    assert.deepEqual(describeMove(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'a']), { moved: 'a', above: null });
    assert.deepEqual(describeMove(['a', 'b', 'c'], ['b', 'a', 'c']), { moved: 'a', above: 'c' }, 'an adjacent swap names the first in the old order');
  });

  test('several moved, or nothing moved: null', () => {
    assert.equal(describeMove(['a', 'b', 'c', 'd'], ['b', 'a', 'd', 'c']), null);
    assert.equal(describeMove(['a', 'b', 'c'], ['a', 'b', 'c']), null);
  });
});

describe('describeMove with direction rows (KI-21)', () => {
  // The wall shows Home with Home B and Home C inside its row, then Pricing, then About.
  const groups = [{ of: 'home', members: [{ id: 'home-b' }, { id: 'home-c' }] }];
  const before = ['home', 'pricing', 'about', 'home-b', 'home-c'];

  test('a one-place drag names the dragged screen and the shown row it lands above', () => {
    assert.deepEqual(describeMove(before, ['home', 'about', 'pricing', 'home-b', 'home-c'], groups), { moved: 'about', above: 'pricing' });
  });

  test('a swap with a direction row names the plain row when the directions did not travel with it', () => {
    assert.deepEqual(describeMove(before, ['pricing', 'home', 'about', 'home-b', 'home-c'], groups), { moved: 'pricing', above: 'home' });
  });

  test('a row that travels with its directions to the end reads as to the end, not above its own direction', () => {
    assert.deepEqual(describeMove(before, ['pricing', 'about', 'home', 'home-b', 'home-c'], groups), { moved: 'home', above: null });
  });

  test('a move past a direction group names the shown row it lands above', () => {
    assert.deepEqual(describeMove(before, ['about', 'home', 'pricing', 'home-b', 'home-c'], groups), { moved: 'about', above: 'home' });
  });

  test('without the groups the old naming is kept (the fake services send none)', () => {
    assert.deepEqual(describeMove(before, ['home', 'about', 'pricing', 'home-b', 'home-c']), { moved: 'pricing', above: 'home-b' });
  });

  test('when no candidate fits a row move, the first candidate in the old order is named as before', () => {
    const hidden = [{ of: 'x', members: [{ id: 'a' }, { id: 'c' }] }];
    assert.deepEqual(describeMove(['a', 'b', 'c'], ['b', 'a', 'c'], hidden), { moved: 'a', above: 'c' });
  });
});

describe('collapseFlowSteps (flow rows: a flow moves as one row, named by its first step)', () => {
  const groups = [{ steps: [{ id: 'cart' }, { id: 'shipping' }, { id: 'payment' }] }, { steps: [{ id: 'sign-in' }, { id: 'welcome' }] }];

  test('keeps each flow\'s first step and every other id, in order', () => {
    assert.deepEqual(collapseFlowSteps(['home', 'cart', 'shipping', 'payment', 'account', 'sign-in', 'welcome'], groups), ['home', 'cart', 'account', 'sign-in']);
    assert.deepEqual(collapseFlowSteps(['shipping', 'home', 'cart'], groups), ['home', 'cart'], 'a later step drops wherever it sits');
    assert.deepEqual(collapseFlowSteps(['a', 'b'], []), ['a', 'b']);
  });

  test('with describeMove it names the moved flow by its first step, also when the flow lands last or above another flow', () => {
    const before = ['home', 'cart', 'shipping', 'payment', 'account'];
    assert.deepEqual(describeMove(collapseFlowSteps(before, groups), collapseFlowSteps(['home', 'account', 'cart', 'shipping', 'payment'], groups)), { moved: 'cart', above: null });
    const later = ['home', 'account', 'cart', 'shipping', 'payment'];
    assert.deepEqual(describeMove(collapseFlowSteps(later, groups), collapseFlowSteps(['cart', 'shipping', 'payment', 'home', 'account'], groups)), { moved: 'cart', above: 'home' });
    assert.deepEqual(describeMove(collapseFlowSteps(before, groups), collapseFlowSteps(['home', 'cart', 'shipping', 'payment', 'account'], groups)), null, 'nothing moved');
  });
});

describe('flowRowGroups', () => {
  const design = (screens: JsonValue[]) => normalizeDesign({ kind: 'canvas', screens }, { kind: 'canvas', fallbackTitle: 'x', fallbackTime: '2026-11-11T00:00:00.000Z' }).design.screens;

  test('every flow the wall draws as a row; a paused flow (a step with directions) is left out', () => {
    const screens = design([
      { id: 'cart', flow: 'Checkout' },
      { id: 'shipping', flow: 'checkout' },
      { id: 'sign-in', flow: 'Onboarding' },
      { id: 'welcome', flow: 'Onboarding' },
      { id: 'welcome-b', direction: { of: 'welcome', letter: 'B', name: 'Bold' } },
    ]);
    assert.deepEqual(flowRowGroups(screens).map((group) => [group.name, group.steps.map((step) => step.id)]), [['Checkout', ['cart', 'shipping']]]);
    assert.equal(flowGroups(screens).length, 2, 'the paused flow keeps its marks');
  });
});

describe('rowGroupRows (row marks: the row groups the wall draws)', () => {
  const design = (screens: JsonValue[]) => normalizeDesign({ kind: 'canvas', screens }, { kind: 'canvas', fallbackTitle: 'x', fallbackTime: '2026-11-11T00:00:00.000Z' }).design.screens;

  test('every row group the wall draws; a paused one (a member with directions) is left out', () => {
    const screens = design([
      { id: 'home-a', row: 'Home' },
      { id: 'home-b', row: ' home ' },
      { id: 'pricing-a', row: 'Pricing' },
      { id: 'pricing-b', row: 'Pricing' },
      { id: 'pricing-b2', direction: { of: 'pricing-b', letter: 'B', name: 'Bold' } },
    ]);
    assert.deepEqual(rowGroupRows(screens).map((group) => [group.name, group.members.map((member) => member.id)]), [['Home', ['home-a', 'home-b']]]);
    assert.equal(rowMarkGroups(screens).length, 2, 'the paused row keeps its marks');
  });

  test('with collapseFlowSteps a row moves as one, named by its first member, beside a flow', () => {
    const screens = design([
      { id: 'home-a', row: 'Home' },
      { id: 'home-b', row: 'Home' },
      { id: 'cart', flow: 'Checkout' },
      { id: 'payment', flow: 'Checkout' },
      { id: 'about' },
    ]);
    const groups = [...flowRowGroups(screens), ...rowGroupRows(screens).map((group) => ({ steps: group.members }))];
    const before = screens.map((screen) => screen.id);
    const after = ['cart', 'payment', 'about', 'home-a', 'home-b'];
    assert.deepEqual(collapseFlowSteps(before, groups), ['home-a', 'cart', 'about']);
    assert.deepEqual(describeMove(collapseFlowSteps(before, groups), collapseFlowSteps(after, groups)), { moved: 'home-a', above: null });
    assert.deepEqual(
      describeMove(collapseFlowSteps(before, groups), collapseFlowSteps(['cart', 'payment', 'home-a', 'home-b', 'about'], groups)),
      { moved: 'home-a', above: 'about' },
      'an adjacent swap of a row and a flow names the first in the old order',
    );
  });
});

describe('freeCopyId', () => {
  test('<id>-copy, then -copy-2, -copy-3…', () => {
    assert.equal(freeCopyId('home', new Set(['home'])), 'home-copy');
    assert.equal(freeCopyId('home', new Set(['home', 'home-copy'])), 'home-copy-2');
    assert.equal(freeCopyId('home', new Set(['home', 'home-copy', 'home-copy-2'])), 'home-copy-3');
  });

  test('at the 41-character edge the base is cut so the id still fits the pattern', () => {
    const long = 'a'.repeat(41);
    const copy = freeCopyId(long, new Set([long]));
    assert.equal(copy, `${'a'.repeat(36)}-copy`);
    assert.match(copy ?? '', SCREEN_ID_PATTERN);
    const edge = 'a'.repeat(36);
    assert.equal(freeCopyId(edge, new Set([edge])), `${edge}-copy`, 'exactly 41 characters fits');
    const second = freeCopyId(long, new Set([long, `${'a'.repeat(36)}-copy`]));
    assert.equal(second, `${'a'.repeat(34)}-copy-2`);
    assert.match(second ?? '', SCREEN_ID_PATTERN);
  });

  test('a cut that ends on "-" is trimmed', () => {
    const id = `${'a'.repeat(35)}-bbbbb`;
    assert.equal(freeCopyId(id, new Set([id])), `${'a'.repeat(35)}-copy`);
  });
});

describe('the copy and removal', () => {
  test('copyTitle stays inside TITLE_MAX', () => {
    assert.equal(copyTitle('Home'), 'Home copy');
    const title = copyTitle('x'.repeat(TITLE_MAX));
    assert.equal(title.length, TITLE_MAX);
    assert.ok(title.endsWith(' copy'));
  });

  test('duplicateRaw inserts a clone right after the original: id, file and title replaced, direction removed, the rest kept', () => {
    const raw: JsonValue[] = [
      { id: 'home', title: 'Home' },
      { id: 'pricing', title: 'Pricing', viewports: ['laptop'], description: 'Plans', direction: { of: 'home', letter: 'A', name: 'Bold' }, extra: 1 },
      'junk',
    ];
    const next = duplicateRaw(raw, 'pricing', 'pricing-copy', 'Pricing copy');
    assert.deepEqual(next, [
      raw[0],
      raw[1],
      { id: 'pricing-copy', title: 'Pricing copy', viewports: ['laptop'], description: 'Plans', extra: 1, file: 'screens/pricing-copy.html' },
      'junk',
    ]);
    assert.equal(duplicateRaw(raw, 'nope', 'nope-copy', 'x'), null);
  });

  test('duplicateRaw drops the flow mark unless keepFlow, so only a step\'s copy joins its flow as the next step', () => {
    const raw: JsonValue[] = [
      { id: 'cart', title: 'Cart', flow: 'Checkout' },
      { id: 'shipping', title: 'Shipping', flow: 'Checkout' },
      { id: 'account', title: 'Account' },
    ];
    assert.deepEqual(duplicateRaw(raw, 'cart', 'cart-copy', 'Cart copy', { keepFlow: true }), [
      raw[0],
      { id: 'cart-copy', title: 'Cart copy', flow: 'Checkout', file: 'screens/cart-copy.html' },
      raw[1],
      raw[2],
    ]);
    assert.deepEqual(duplicateRaw(raw, 'cart', 'cart-copy', 'Cart copy')?.[1], { id: 'cart-copy', title: 'Cart copy', file: 'screens/cart-copy.html' }, 'no keepFlow: no mark');
    assert.deepEqual(duplicateRaw(raw, 'cart', 'cart-copy', 'Cart copy', { keepFlow: false })?.[1], { id: 'cart-copy', title: 'Cart copy', file: 'screens/cart-copy.html' });
    const direction: JsonValue[] = [{ id: 'home', title: 'Home' }, { id: 'home-b', title: 'Home B', flow: 'Checkout', direction: { of: 'home', letter: 'B', name: 'Bold' } }];
    assert.deepEqual(duplicateRaw(direction, 'home-b', 'home-b-copy', 'Home B copy', { keepFlow: true })?.[2], { id: 'home-b-copy', title: 'Home B copy', flow: 'Checkout', file: 'screens/home-b-copy.html' }, 'keepFlow is the caller\'s call; the direction mark always goes');
    assert.deepEqual(raw[0], { id: 'cart', title: 'Cart', flow: 'Checkout' }, 'the input is not touched');
  });

  test('FLOW_CAP_MESSAGE names the step cap in plain words', () => {
    assert.equal(FLOW_CAP_MESSAGE, `A flow holds up to ${FLOW_STEPS_MAX} steps.`);
    assert.equal(FLOW_CAP_MESSAGE, 'A flow holds up to 20 steps.');
  });

  test('duplicateRaw drops the row mark and rowColumns unless keepRow, so only a member\'s copy joins its row (T12)', () => {
    const raw: JsonValue[] = [
      { id: 'home-a', title: 'Home A', row: 'Home', rowColumns: 3 },
      { id: 'home-b', title: 'Home B', row: 'home' },
      { id: 'cart', title: 'Cart', flow: 'Checkout', row: 'Home', rowColumns: 2 },
    ];
    assert.deepEqual(duplicateRaw(raw, 'home-a', 'home-a-copy', 'Home A copy', { keepRow: true }), [
      raw[0],
      { id: 'home-a-copy', title: 'Home A copy', row: 'Home', rowColumns: 3, file: 'screens/home-a-copy.html' },
      raw[1],
      raw[2],
    ]);
    assert.deepEqual(duplicateRaw(raw, 'home-b', 'home-b-copy', 'Home B copy', { keepRow: true })?.[2], { id: 'home-b-copy', title: 'Home B copy', row: 'home', file: 'screens/home-b-copy.html' }, "the agent's own spelling travels");
    assert.deepEqual(duplicateRaw(raw, 'home-a', 'home-a-copy', 'Home A copy')?.[1], { id: 'home-a-copy', title: 'Home A copy', file: 'screens/home-a-copy.html' }, 'no keepRow: no row, no rowColumns');
    assert.deepEqual(duplicateRaw(raw, 'home-a', 'home-a-copy', 'Home A copy', { keepRow: false })?.[1], { id: 'home-a-copy', title: 'Home A copy', file: 'screens/home-a-copy.html' });
    assert.deepEqual(
      duplicateRaw(raw, 'cart', 'cart-copy', 'Cart copy', { keepFlow: true })?.[3],
      { id: 'cart-copy', title: 'Cart copy', flow: 'Checkout', file: 'screens/cart-copy.html' },
      "a step's copy keeps its flow and loses the ignored row mark",
    );
    const direction: JsonValue[] = [{ id: 'home', title: 'Home' }, { id: 'home-b', title: 'Home B', row: 'Home', direction: { of: 'home', letter: 'B', name: 'Bold' } }];
    assert.deepEqual(duplicateRaw(direction, 'home-b', 'home-b-copy', 'Home B copy', { keepRow: true })?.[2], { id: 'home-b-copy', title: 'Home B copy', row: 'Home', file: 'screens/home-b-copy.html' }, 'keepRow is the caller\'s call; the direction mark always goes');
    assert.deepEqual(raw[0], { id: 'home-a', title: 'Home A', row: 'Home', rowColumns: 3 }, 'the input is not touched');
  });

  test('ROW_CAP_MESSAGE names the member cap in plain words', () => {
    assert.equal(ROW_CAP_MESSAGE, `A row holds up to ${ROW_SCREENS_MAX} screens.`);
    assert.equal(ROW_CAP_MESSAGE, 'A row holds up to 20 screens.');
  });

  test('removeRaw drops every entry carrying a named id (a hidden duplicate must not come back as the screen); the rest stays', () => {
    const next = removeRaw(MESSY, new Set(['home', 'checkout']));
    assert.deepEqual(next, [MESSY[1], MESSY[2], MESSY[3], MESSY[7]]);
    assert.deepEqual(normalisedIds(next), ['pricing']);
  });

  test('directionGroups is re-exported from design-json', () => {
    assert.equal(typeof directionGroups, 'function');
  });
});
