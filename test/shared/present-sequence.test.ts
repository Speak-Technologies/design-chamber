// The Present sequence and its starting size (documentation/specs/phase-3-technical.md AD-10, AD-11;
// requirement spec §15): wall order, flow steps in order, Current only for directions unless
// Include directions, unwritten and missing-size screens skipped and named, the narrowest size on
// the rail and the phone and the first on the page, and the remembered choice read defensively.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { flowKeyOf } from '../../src/shared/design-json.ts';
import {
  defaultPresentViewport,
  presentIndexOfFile,
  presentSequence,
  presentStartIndex,
  presentStorageKey,
  presentSurfaceOf,
  readPresentChoice,
  type PresentSequenceInput,
} from '../../src/shared/present-sequence.ts';
import type { DesignJson, Screen, Viewport } from '../../src/shared/types.ts';
import { resolveWalls } from '../../src/shared/walls.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const TABLET: Viewport = { id: 'tablet', label: 'Tablet', width: 834, height: 1194 };

const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: `screens/${id}.html`, ...over });
const step = (id: string, name: string): Screen => screen(id, { flow: { key: flowKeyOf(name), name } });
const member = (id: string, of: string, letter: 'A' | 'B' | 'C' | 'D'): Screen => screen(id, { direction: { of, letter, name: `Direction ${letter}` } });
const inRow = (id: string, name: string): Screen => screen(id, { row: { key: flowKeyOf(name), name } });

const input = (screens: Screen[], over: Partial<PresentSequenceInput> = {}): PresentSequenceInput => ({
  kind: 'canvas',
  title: 'Shop',
  screens,
  viewports: [LAPTOP, PHONE],
  includeDirections: false,
  isWritten: () => true,
  ...over,
});
const ids = (sequence: ReturnType<typeof presentSequence>): Array<string | null> => sequence.steps.map((entry) => entry.screen);

describe('presentSequence', () => {
  // Directions listed out of letter order and after a flow, as an agent might write them.
  const LIST = [
    screen('home'),
    step('cart', 'Checkout'),
    step('shipping', 'Checkout'),
    step('payment', 'Checkout'),
    screen('pricing'),
    member('pricing-b', 'pricing', 'B'),
    member('pricing-a', 'pricing', 'A'),
    inRow('about', 'Info'),
    inRow('contact', 'Info'),
  ];

  test('wall order: flow steps in order, row members in order, Current only by default', () => {
    const sequence = presentSequence(input(LIST));
    assert.deepEqual(ids(sequence), ['home', 'cart', 'shipping', 'payment', 'pricing', 'about', 'contact']);
    assert.deepEqual(sequence.skipped, { unwritten: [], missingSize: [] }, 'directions left out are not "skipped"');
    assert.equal(sequence.viewport?.id, 'laptop');
    assert.deepEqual(
      sequence.steps.map((entry) => entry.letter),
      [null, null, null, null, null, null, null],
    );
  });

  test('Include directions: Current, then A, B in letter order, each with its letter', () => {
    const sequence = presentSequence(input(LIST, { includeDirections: true }));
    assert.deepEqual(ids(sequence), ['home', 'cart', 'shipping', 'payment', 'pricing', 'pricing-a', 'pricing-b', 'about', 'contact']);
    assert.deepEqual(
      sequence.steps.filter((entry) => entry.letter !== null).map((entry) => [entry.screen, entry.letter]),
      [
        ['pricing-a', 'A'],
        ['pricing-b', 'B'],
      ],
    );
  });

  test('unwritten screens and screens not made at the size are skipped and named, in wall order', () => {
    const list = [screen('home'), screen('cart', { viewports: ['laptop'] }), screen('ghost'), screen('done', { viewports: ['laptop'] }), screen('help')];
    const sequence = presentSequence(input(list, { viewport: 'phone', isWritten: (file) => file !== 'screens/ghost.html' }));
    assert.deepEqual(ids(sequence), ['home', 'help']);
    assert.deepEqual(sequence.skipped, { unwritten: ['ghost'], missingSize: ['cart', 'done'] });
    assert.equal(sequence.viewport?.id, 'phone');
  });

  test('an unwritten screen counts as unwritten even when it is also missing the size', () => {
    const sequence = presentSequence(input([screen('a', { viewports: ['laptop'] })], { viewport: 'phone', isWritten: () => false }));
    assert.deepEqual(sequence.skipped, { unwritten: ['a'], missingSize: [] });
  });

  test('an unknown viewport falls back to the first; no screens is an empty sequence', () => {
    assert.equal(presentSequence(input([screen('a')], { viewport: 'watch' })).viewport?.id, 'laptop');
    assert.deepEqual(presentSequence(input([])).steps, []);
    assert.equal(presentSequence(input([screen('a')], { viewports: [] })).viewport, null);
    assert.deepEqual(presentSequence(input([screen('a')], { viewports: [] })).steps, []);
  });

  test('step fields: file and title come from the screen', () => {
    const [first] = presentSequence(input([screen('home', { title: 'Welcome' })])).steps;
    assert.deepEqual(first, { screen: 'home', file: 'screens/home.html', title: 'Welcome', letter: null });
  });

  test('a page design: one step, index.html with the design title, or none when unwritten', () => {
    const page = presentSequence(input([], { kind: 'page', title: 'Launch page' }));
    assert.deepEqual(page.steps, [{ screen: null, file: 'index.html', title: 'Launch page', letter: null }]);
    assert.deepEqual(presentSequence(input([], { kind: 'page', isWritten: () => false })).steps, []);
  });

  test('a flow paused by a direction falls back to plain rows; its direction is Current only', () => {
    const list = [step('cart', 'Checkout'), step('shipping', 'Checkout'), member('cart-a', 'cart', 'A')];
    assert.deepEqual(ids(presentSequence(input(list))), ['cart', 'shipping']);
    assert.deepEqual(ids(presentSequence(input(list, { includeDirections: true }))), ['cart', 'cart-a', 'shipping']);
  });
});

describe('the starting size and the remembered choice', () => {
  test('page: the first size; rail: the narrowest, ties in design order', () => {
    assert.equal(defaultPresentViewport([LAPTOP, TABLET, PHONE], 'page')?.id, 'laptop');
    assert.equal(defaultPresentViewport([LAPTOP, TABLET, PHONE], 'rail')?.id, 'phone');
    assert.equal(defaultPresentViewport([TABLET, LAPTOP], 'rail')?.id, 'tablet');
    const twin: Viewport = { id: 'phone-b', label: 'Phone B', width: 390, height: 700 };
    assert.equal(defaultPresentViewport([LAPTOP, PHONE, twin], 'rail')?.id, 'phone', 'a tie keeps the first');
    assert.equal(defaultPresentViewport([], 'rail'), null);
    assert.equal(defaultPresentViewport([], 'page'), null);
  });

  test('the phone presents as the rail on either surface; a computer page as the page', () => {
    assert.equal(presentSurfaceOf('page', 'desktop'), 'page');
    assert.equal(presentSurfaceOf('page', 'tablet'), 'page');
    assert.equal(presentSurfaceOf('page', 'phone'), 'rail');
    assert.equal(presentSurfaceOf('panel', 'desktop'), 'rail');
    assert.equal(presentSurfaceOf('panel', 'phone'), 'rail');
  });

  test('storage keys are per surface and design', () => {
    assert.equal(presentStorageKey('rail', 'shop'), 'present:rail:shop');
    assert.notEqual(presentStorageKey('page', 'shop'), presentStorageKey('rail', 'shop'));
  });

  test('a remembered choice is kept while the design still has its size', () => {
    assert.deepEqual(readPresentChoice({ viewport: 'laptop', pins: false, includeDirections: true }, [LAPTOP, PHONE], 'rail'), { viewport: 'laptop', pins: false, includeDirections: true });
  });

  test('no record, junk, or a size the design lost: the surface default, pins shown, Current only', () => {
    for (const raw of [undefined, null, 'phone', 3, [], { viewport: 'watch' }, { viewport: 7, pins: 'no', includeDirections: 'yes' }]) {
      assert.deepEqual(readPresentChoice(raw, [LAPTOP, PHONE], 'rail'), { viewport: 'phone', pins: true, includeDirections: false }, JSON.stringify(raw));
      assert.deepEqual(readPresentChoice(raw, [LAPTOP, PHONE], 'page'), { viewport: 'laptop', pins: true, includeDirections: false }, JSON.stringify(raw));
    }
    assert.equal(readPresentChoice({ viewport: 'laptop' }, [], 'page'), null);
  });
});

describe('where a run starts and where a link goes', () => {
  const LIST = [screen('home'), screen('pricing'), member('pricing-a', 'pricing', 'A'), screen('help')];

  test('the selected screen; a left-out direction starts at its Current; else the first', () => {
    const current = presentSequence(input(LIST));
    assert.equal(presentStartIndex(current, LIST, 'help'), 2);
    assert.equal(presentStartIndex(current, LIST, 'pricing-a'), 1);
    assert.equal(presentStartIndex(current, LIST, null), 0);
    assert.equal(presentStartIndex(current, LIST, 'nowhere'), 0);
    const all = presentSequence(input(LIST, { includeDirections: true }));
    assert.equal(presentStartIndex(all, LIST, 'pricing-a'), 2);
  });

  test('a link to a file in the sequence is its index; any other file is -1 ("linked")', () => {
    const sequence = presentSequence(input(LIST));
    assert.equal(presentIndexOfFile(sequence, 'screens/help.html'), 2);
    assert.equal(presentIndexOfFile(sequence, 'screens/pricing-a.html'), -1);
    assert.equal(presentIndexOfFile(sequence, 'screens/elsewhere.html'), -1);
  });
});

describe('Present in arranged order (Phase 4 B-C7)', () => {
  test('the screens the order names come first, in its order; the rest keep the wall order; directions still follow the toggle', () => {
    const screens = [screen('home'), screen('about'), screen('pricing'), member('pricing-a', 'pricing', 'A'), screen('contact')];
    assert.deepEqual(ids(presentSequence(input(screens, { order: ['contact', 'pricing-a', 'home'] }))), ['contact', 'home', 'about', 'pricing']);
    assert.deepEqual(ids(presentSequence(input(screens, { order: ['contact', 'pricing-a', 'home'], includeDirections: true }))), ['contact', 'pricing-a', 'home', 'about', 'pricing']);
    assert.deepEqual(ids(presentSequence(input(screens, { order: [] }))), ids(presentSequence(input(screens))));
    assert.deepEqual(ids(presentSequence(input(screens, { order: ['gone', 'about'] }))), ['about', 'home', 'pricing', 'contact']);
  });
});

describe('walls (AD-C4)', () => {
  const screens = [screen('home', { wall: 'site' }), step('signup', 'Signup'), step('verify', 'Signup'), screen('users', { wall: 'admin' }), screen('about', { wall: 'site' })];
  // The flow's first step is on Admin, so the whole flow is (its second step names no wall).
  screens[1] = { ...screens[1], wall: 'admin' } as Screen;
  const design = { kind: 'canvas', screens, viewports: [LAPTOP], walls: [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }] } as unknown as DesignJson;
  const resolution = resolveWalls(design, null);

  test("the open wall's screens only, in wall order; a flow stays whole on its wall", () => {
    assert.deepEqual(ids(presentSequence(input(screens, { walls: { resolution, open: 'admin', includeOthers: false } }))), ['signup', 'verify', 'users']);
    assert.deepEqual(ids(presentSequence(input(screens, { walls: { resolution, open: 'site', includeOthers: false } }))), ['home', 'about']);
  });

  test('Include other walls: the open wall first, then the others in the order of the walls', () => {
    assert.deepEqual(ids(presentSequence(input(screens, { walls: { resolution, open: 'admin', includeOthers: true } }))), ['signup', 'verify', 'users', 'home', 'about']);
  });

  test('without walls the sequence is every screen, as before', () => {
    assert.deepEqual(ids(presentSequence(input(screens))), ['home', 'signup', 'verify', 'users', 'about']);
  });
});
