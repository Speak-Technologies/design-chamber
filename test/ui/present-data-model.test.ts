import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createStageData, storageSyncPlan } from '../../src/ui/model/present-data-model.ts';

type B = { name: string };
const board = (name: string): B => ({ name });

describe('createStageData: a screen never comes on stage with old page data', () => {
  test('a spare made after the last write is shown as it is', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    const checkout = board('checkout');
    data.loading(pricing, '', true);
    data.changed(pricing);
    data.loading(checkout, '', false);
    assert.equal(data.fresh(checkout), true);
    assert.equal(data.promote(checkout, 'c1'), 'show');
  });

  test('a spare preloaded before a tick is loaded again when it comes on stage (the QA scenario)', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    const checkout = board('checkout');
    data.loading(pricing, '', true);
    data.loading(checkout, '', false);
    // The user ticks a plan on Pricing, then presses Next.
    data.changed(pricing);
    assert.equal(data.fresh(checkout), false);
    assert.equal(data.promote(checkout, 'c1'), 'reload');
    data.loading(checkout, 'c1', true);
    assert.equal(data.fresh(checkout), true);
  });

  test('the screen that wrote keeps its own change: going back to it costs nothing', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    data.loading(pricing, '', true);
    data.changed(pricing);
    data.changed(pricing);
    assert.equal(data.promote(pricing, 'p1'), 'show');
  });

  test('going back to a screen after the next one wrote loads it again', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    const checkout = board('checkout');
    data.loading(pricing, '', true);
    data.changed(pricing);
    data.loading(checkout, '', true);
    data.changed(checkout);
    assert.equal(data.promote(pricing, 'p1'), 'reload');
  });

  test('a writer that had already missed a write stays behind', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    data.loading(pricing, '', true);
    data.changed(null); // another surface wrote
    data.changed(pricing);
    assert.equal(data.fresh(pricing), false);
  });

  test('a write from another surface makes every board old', () => {
    const data = createStageData<B>();
    const home = board('home');
    const pricing = board('pricing');
    data.loading(home, '', true);
    data.loading(pricing, '', false);
    data.changed(null);
    assert.equal(data.promote(home, 'h1'), 'reload');
    assert.equal(data.promote(pricing, 'p1'), 'reload');
  });

  test('a board that was never loaded is loaded, not shown', () => {
    const data = createStageData<B>();
    assert.equal(data.promote(board('home'), ''), 'reload');
    assert.equal(data.accepts(board('home'), 'x'), false);
  });
});

describe('createStageData: a screen that is not on stage cannot change the saved data', () => {
  test('the screen on show saves; a preloaded spare does not', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    const order = board('order');
    data.loading(pricing, '', true);
    data.loading(order, '', false);
    assert.equal(data.accepts(pricing, 'p1'), true);
    assert.equal(data.accepts(order, 'o1'), false);
  });

  test('a spare that wrote on load is loaded again on stage, where its write counts', () => {
    const data = createStageData<B>();
    const order = board('order');
    data.loading(order, '', false);
    assert.equal(data.accepts(order, 'o1'), false);
    assert.equal(data.fresh(order), false);
    assert.equal(data.promote(order, 'o1'), 'reload');
    data.loading(order, 'o1', true);
    // The preloaded document is still in the frame until the new one is made: still refused.
    assert.equal(data.accepts(order, 'o1'), false);
    // The document loaded on stage clears the cart, and that is saved.
    assert.equal(data.accepts(order, 'o2'), true);
    assert.equal(data.fresh(order), true);
  });

  test('a spare shown as it is saves from then on', () => {
    const data = createStageData<B>();
    const checkout = board('checkout');
    data.loading(checkout, '', false);
    assert.equal(data.promote(checkout, 'c1'), 'show');
    assert.equal(data.accepts(checkout, 'c1'), true);
  });

  test('a screen parked after its turn still saves (a save it delayed is the user’s own tick)', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    data.loading(pricing, '', true);
    // Parked: no call, the board keeps its document.
    assert.equal(data.accepts(pricing, 'p1'), true);
  });

  test('a parked screen the agent rewrote is loaded out of sight: nothing of it is saved until it is back on stage', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    data.loading(pricing, '', true);
    data.loading(pricing, 'p1', false);
    assert.equal(data.accepts(pricing, 'p1'), false);
    assert.equal(data.accepts(pricing, 'p2'), false);
    assert.equal(data.promote(pricing, 'p2'), 'reload');
  });

  test('an old screen that is loaded again on stage has nothing more to say', () => {
    const data = createStageData<B>();
    const home = board('home');
    const pricing = board('pricing');
    data.loading(home, '', true);
    data.loading(pricing, '', true);
    data.changed(pricing);
    assert.equal(data.promote(home, 'h1'), 'reload');
    data.loading(home, 'h1', true);
    // Its stale map would save old values over newer ones.
    assert.equal(data.accepts(home, 'h1'), false);
    assert.equal(data.accepts(home, 'h2'), true);
  });

  test('a reload of the screen on show keeps what its old document still saves', () => {
    const data = createStageData<B>();
    const pricing = board('pricing');
    data.loading(pricing, '', true);
    data.loading(pricing, 'p1', true); // the agent rewrote the file
    assert.equal(data.accepts(pricing, 'p1'), true);
    assert.equal(data.accepts(pricing, 'p2'), true);
  });
});

describe('storageSyncPlan: an accepted write reaches every wall of the design', () => {
  test('the writer is skipped on its own wall only: the other wall has a board with the same id', () => {
    assert.deepEqual(storageSyncPlan(['view', 'stage'], 'stage', 'pricing@laptop'), [
      { wall: 'view', except: null },
      { wall: 'stage', except: 'pricing@laptop' },
    ]);
  });
  test('a change that came from the service goes to every board', () => {
    assert.deepEqual(storageSyncPlan(['view', 'stage'], null, null), [
      { wall: 'view', except: null },
      { wall: 'stage', except: null },
    ]);
  });
  test('one wall behaves as before', () => {
    assert.deepEqual(storageSyncPlan(['view'], 'view', 'home@phone'), [{ wall: 'view', except: 'home@phone' }]);
  });
});
