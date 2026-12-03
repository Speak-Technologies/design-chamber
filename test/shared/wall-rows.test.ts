// The wall's row plan (documentation/specs/flow-rows-technical.md §3.1): direction rows unchanged,
// flow rows at one shared size, paused flows, the list order of rows and the screens that move
// with a row. Pure planning over normalised screens; the parser (`design-json.ts`) decides which
// marks survive, so the fixtures here carry the marks a parse would leave.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { flowKeyOf, normalizeDesign, type NormalizeOptions } from '../../src/shared/design-json.ts';
import type { JsonValue, Screen, Viewport } from '../../src/shared/types.ts';
import {
  NO_CHOICES,
  planDirections,
  planWall,
  rowScreenIdsOf,
  wallRowPlans,
  type ViewChoices,
  type WallRowPlan,
} from '../../src/shared/wall-rows.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const VIEWPORTS = [LAPTOP, PHONE];

const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: `screens/${id}.html`, ...over });
const step = (id: string, name: string, over: Partial<Screen> = {}): Screen => screen(id, { flow: { key: flowKeyOf(name), name }, ...over });
const member = (id: string, of: string, letter: 'A' | 'B' | 'C' | 'D', name: string): Screen => screen(id, { direction: { of, letter, name } });
const choices = (direction: Record<string, string> = {}, flow: Record<string, string> = {}): ViewChoices => ({
  direction: (of) => direction[of],
  flow: (key) => flow[key],
});

/** The id each row sits at, in list order (a flow at its first step, a direction row at its original). */
const rowIds = (rows: readonly WallRowPlan[]): string[] =>
  rows.map((row) => (row.kind === 'screen' ? row.screen.id : row.kind === 'directions' ? row.row.root.id : row.row.steps[0]?.id ?? ''));

const CHECKOUT = [step('cart', 'Checkout'), step('shipping', 'Checkout'), step('payment', 'Checkout'), step('done', 'Checkout')];

describe('planWall: the direction half', () => {
  const LIST = [screen('home'), screen('pricing'), screen('checkout'), member('pricing-a', 'pricing', 'A', 'Bold'), member('pricing-b', 'pricing', 'B', 'Editorial'), member('pricing-c', 'pricing', 'C', 'Cards')];

  test('matches planDirections for a direction-only list: same rows, same viewports', () => {
    const chosen = choices({ pricing: 'phone' });
    const plan = planWall(LIST, VIEWPORTS, chosen);
    assert.deepEqual(plan.directions, planDirections(LIST, VIEWPORTS, chosen.direction));
    assert.deepEqual(planWall(LIST, VIEWPORTS, NO_CHOICES).directions, planDirections(LIST, VIEWPORTS, () => undefined));
    assert.equal(plan.directions.rows.get('pricing')?.viewport.id, 'phone');
    assert.equal(plan.flows.rows.size, 0);
  });

  test('a list with no marks plans no rows of either kind', () => {
    const plan = planWall([screen('home'), screen('pricing')], VIEWPORTS, NO_CHOICES);
    assert.equal(plan.directions.rows.size, 0);
    assert.equal(plan.flows.rows.size, 0);
    assert.equal(plan.flows.paused.size, 0);
    assert.deepEqual(rowIds(wallRowPlans([screen('home'), screen('pricing')], plan)), ['home', 'pricing']);
  });
});

describe('planWall: flow rows', () => {
  test('the default size is the first shared viewport in design order, not the steps\' own order', () => {
    const steps = [step('cart', 'Checkout', { viewports: ['phone', 'laptop'] }), step('shipping', 'Checkout', { viewports: ['phone', 'laptop'] })];
    const row = planWall(steps, VIEWPORTS, NO_CHOICES).flows.rows.get('cart');
    assert.ok(row);
    assert.deepEqual(row.options.map((viewport) => viewport.id), ['laptop', 'phone']);
    assert.equal(row.viewport.id, 'laptop');
    assert.deepEqual(row.steps.map((one) => one.id), ['cart', 'shipping']);
    assert.equal(row.name, 'Checkout');
    assert.equal(row.key, 'checkout');
  });

  test('a flow shared only at phone shows at phone', () => {
    const steps = [step('cart', 'Checkout', { viewports: ['phone'] }), step('shipping', 'Checkout', { viewports: ['phone', 'laptop'] })];
    const row = planWall(steps, VIEWPORTS, NO_CHOICES).flows.rows.get('cart');
    assert.ok(row);
    assert.deepEqual(row.options.map((viewport) => viewport.id), ['phone']);
    assert.equal(row.viewport.id, 'phone');
  });

  test('the chosen size is kept while shared, else the default', () => {
    assert.equal(planWall(CHECKOUT, VIEWPORTS, choices({}, { checkout: 'phone' })).flows.rows.get('cart')?.viewport.id, 'phone');
    assert.equal(planWall(CHECKOUT, VIEWPORTS, choices({}, { checkout: 'tv' })).flows.rows.get('cart')?.viewport.id, 'laptop', 'an unknown id shows the default');
    assert.equal(planWall(CHECKOUT, VIEWPORTS, NO_CHOICES).flows.rows.get('cart')?.viewport.id, 'laptop');
    // A size only one step has is not shared: the choice falls back.
    const uneven = [step('cart', 'Checkout'), step('shipping', 'Checkout', { viewports: ['laptop'] })];
    assert.equal(planWall(uneven, VIEWPORTS, choices({}, { checkout: 'phone' })).flows.rows.get('cart')?.viewport.id, 'laptop');
  });

  test('flows group by key, each row at its first step, the choice answered per key', () => {
    const screens = [step('cart', 'Checkout'), step('shipping', 'checkout'), step('email', 'Signup'), step('password', 'Signup')];
    const plan = planWall(screens, VIEWPORTS, choices({}, { checkout: 'phone', signup: 'laptop' }));
    assert.equal(plan.flows.rows.size, 2);
    assert.equal(plan.flows.rows.get('cart')?.viewport.id, 'phone');
    assert.equal(plan.flows.rows.get('cart')?.name, 'Checkout', 'the first step\'s spelling titles the row');
    assert.deepEqual(plan.flows.rows.get('cart')?.steps.map((one) => one.id), ['cart', 'shipping']);
    assert.equal(plan.flows.rows.get('email')?.viewport.id, 'laptop');
    assert.equal(plan.flows.stepOf.get('shipping'), 'cart');
    assert.equal(plan.flows.stepOf.get('cart'), 'cart', 'the first step maps to its own row');
    assert.equal(plan.flows.stepOf.get('password'), 'email');
    assert.deepEqual(rowIds(wallRowPlans(screens, plan)), ['cart', 'email']);
  });

  test('a step with directions pauses the flow: no row, paused names the flow for that step only', () => {
    const screens = [step('cart', 'Checkout'), step('shipping', 'Checkout'), step('payment', 'Checkout'), member('payment-a', 'payment', 'A', 'Bold'), member('payment-b', 'payment', 'B', 'Quiet'), step('done', 'Checkout'), screen('account')];
    const plan = planWall(screens, VIEWPORTS, NO_CHOICES);
    assert.equal(plan.flows.rows.size, 0);
    assert.equal(plan.flows.stepOf.size, 0);
    assert.deepEqual(plan.flows.paused, new Map([['payment', { name: 'Checkout' }]]));
    assert.ok(plan.directions.rows.has('payment'));
    // The steps show as ordinary rows, the paused step as its direction row, members hidden inside it.
    assert.deepEqual(rowIds(wallRowPlans(screens, plan)), ['cart', 'shipping', 'payment', 'done', 'account']);
    const rows = wallRowPlans(screens, plan);
    assert.deepEqual(rows.map((row) => row.kind), ['screen', 'screen', 'directions', 'screen', 'screen']);
  });

  test('a paused flow ignores the saved choice until it returns', () => {
    const screens = [step('cart', 'Checkout'), step('payment', 'Checkout'), member('payment-a', 'payment', 'A', 'Bold')];
    const plan = planWall(screens, VIEWPORTS, choices({}, { checkout: 'phone' }));
    assert.equal(plan.flows.rows.size, 0);
    assert.deepEqual(plan.flows.paused.get('payment'), { name: 'Checkout' });
  });
});

describe('wallRowPlans: list order', () => {
  test('a flow sits at its first step; later steps are skipped even when scattered', () => {
    const screens = [screen('account'), step('cart', 'Checkout'), screen('pricing'), step('shipping', 'Checkout'), step('done', 'Checkout')];
    const plan = planWall(screens, VIEWPORTS, NO_CHOICES);
    const rows = wallRowPlans(screens, plan);
    assert.deepEqual(rowIds(rows), ['account', 'cart', 'pricing']);
    assert.deepEqual(rows.map((row) => row.kind), ['screen', 'flow', 'screen']);
    const flow = rows[1];
    assert.ok(flow && flow.kind === 'flow');
    assert.deepEqual(flow.row.steps.map((one) => one.id), ['cart', 'shipping', 'done'], 'steps keep list order');
  });

  test('direction rows and flow rows share the list order; members and later steps have no row', () => {
    const screens = [screen('home'), step('cart', 'Checkout'), screen('pricing'), member('pricing-a', 'pricing', 'A', 'Bold'), step('shipping', 'Checkout')];
    const plan = planWall(screens, VIEWPORTS, NO_CHOICES);
    assert.deepEqual(rowIds(wallRowPlans(screens, plan)), ['home', 'cart', 'pricing']);
    assert.deepEqual(wallRowPlans(screens, plan).map((row) => row.kind), ['screen', 'flow', 'directions']);
  });

  test('an empty screen list plans no rows', () => {
    assert.deepEqual(wallRowPlans([], planWall([], VIEWPORTS, NO_CHOICES)), []);
  });
});

describe('rowScreenIdsOf', () => {
  const screens = [screen('home'), screen('pricing'), member('pricing-a', 'pricing', 'A', 'Bold'), member('pricing-b', 'pricing', 'B', 'Quiet'), ...CHECKOUT];
  const plan = planWall(screens, VIEWPORTS, NO_CHOICES);

  test('a flow row moves every step, the first step first', () => {
    assert.deepEqual(rowScreenIdsOf(plan, 'cart'), ['cart', 'shipping', 'payment', 'done']);
  });

  test('a direction row moves the original and its members, the original first', () => {
    assert.deepEqual(rowScreenIdsOf(plan, 'pricing'), ['pricing', 'pricing-a', 'pricing-b']);
  });

  test('a plain screen, a later step and an unknown id answer just themselves', () => {
    assert.deepEqual(rowScreenIdsOf(plan, 'home'), ['home']);
    assert.deepEqual(rowScreenIdsOf(plan, 'shipping'), ['shipping'], 'only the first step is a row id');
    assert.deepEqual(rowScreenIdsOf(plan, 'zzz'), ['zzz']);
  });
});

describe('defensive skips (unreachable after the parser)', () => {
  test('a one-step group makes no flow row', () => {
    const screens = [step('cart', 'Checkout')];
    const plan = planWall(screens, VIEWPORTS, NO_CHOICES);
    assert.equal(plan.flows.rows.size, 0);
    assert.equal(plan.flows.paused.size, 0);
    assert.deepEqual(rowIds(wallRowPlans(screens, plan)), ['cart']);
  });

  test('steps with no shared viewport make no flow row', () => {
    const screens = [step('cart', 'Checkout', { viewports: ['laptop'] }), step('shipping', 'Checkout', { viewports: ['phone'] })];
    const plan = planWall(screens, VIEWPORTS, NO_CHOICES);
    assert.equal(plan.flows.rows.size, 0);
    assert.deepEqual(rowIds(wallRowPlans(screens, plan)), ['cart', 'shipping']);
  });
});

describe('the seam with the parser', () => {
  const OPTS: NormalizeOptions = { fallbackTitle: 'shop', fallbackTime: '2026-01-01T00:00:00.000Z' };

  test('a paused flow keeps its marks and returns when the directions are kept', () => {
    const raw: JsonValue[] = [
      { id: 'cart', title: 'Cart', flow: 'Checkout' },
      { id: 'shipping', title: 'Shipping', flow: 'Checkout' },
      { id: 'payment', title: 'Payment', flow: 'Checkout' },
      { id: 'payment-a', title: 'Payment, bold', direction: { of: 'payment', letter: 'A', name: 'Bold' } },
      { id: 'done', title: 'Done', flow: 'Checkout' },
    ];
    const parsed = normalizeDesign({ kind: 'canvas', viewports: VIEWPORTS, screens: raw }, OPTS);
    assert.ok(parsed.warnings.some((warning) => warning.code === 'flow-paused'));
    const plan = planWall(parsed.design.screens, parsed.design.viewports, NO_CHOICES);
    assert.equal(plan.flows.rows.size, 0);
    assert.deepEqual(plan.flows.paused.get('payment'), { name: 'Checkout' });
    // Keep moves the kept file into the step and removes the members' entries: the flow returns.
    const kept = parsed.design.screens.filter((one) => one.direction === undefined);
    const back = planWall(kept, parsed.design.viewports, NO_CHOICES);
    const row = back.flows.rows.get('cart');
    assert.ok(row);
    assert.deepEqual(row.steps.map((one) => one.id), ['cart', 'shipping', 'payment', 'done']);
    assert.equal(row.viewport.id, 'laptop');
    assert.equal(back.flows.paused.size, 0);
  });
});