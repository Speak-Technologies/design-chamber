// The host connection's snapshot: OpenChamber sends a project change on its own, with no new ready, so what a view
// reads when the user presses New must already be the project of now (a data page made after adding a project came out
// with none). Mutation that must turn it red: answer `ready.get()` from `snapshot`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeHost } from '../../src/guest/fake-services.ts';
import { createGuestHost } from '../../src/guest/host.ts';

test('the snapshot names the project of now, not the one the frame opened in', () => {
  const fake = createFakeHost({ directory: null });
  const host = createGuestHost(fake);
  assert.equal(host.snapshot(), null, 'nothing before the first ready');
  fake.emitReady();
  assert.equal(host.snapshot()?.directory, null);
  let readies = 0;
  host.ready.subscribe(() => (readies += 1));
  const seen = readies;
  fake.setDirectory('/projects/shop');
  assert.equal(host.snapshot()?.directory, '/projects/shop');
  assert.equal(readies, seen, 'a project change is not another ready');
  fake.setDirectory(null);
  assert.equal(host.snapshot()?.directory, null);
});
