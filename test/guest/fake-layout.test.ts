// The guest fake answers the free canvas's layout (library and canvas AD-C1, AD-C3, §E row 2) with the
// service's rules: the detail carries the layout, a move writes it, Undo puts it back, an old version
// shows the arrangement it held, an unreadable file is refused until the user says yes.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';

const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  return { service, client };
};

test('layout in the fake: detail, move, version layout, undo', async () => {
  const { client } = rig();
  const slug = 'onboarding-flow';
  const before = await client.call('GET /designs/:slug', { params: { slug } });
  assert.equal(before.design.kind, 'canvas');
  assert.equal(before.layout, null);
  const moved = await client.call('POST /designs/:slug/edits', { params: { slug }, body: { op: 'layout', base: null, patch: [{ set: ['boards', 'a:welcome@phone'], value: { wall: 'main', x: 10, y: 20 } }], reason: 'move' } });
  assert.equal(moved.edit.label, 'Moved 1 board');
  assert.ok(moved.version !== null);
  const after = await client.call('GET /designs/:slug', { params: { slug } });
  assert.equal(after.layout?.state, 'ok');
  assert.equal(after.layout?.sha, moved.stamps.file);
  assert.deepEqual((after.layout?.layout?.boards as Record<string, unknown>)['a:welcome@phone'], { wall: 'main', x: 10, y: 20 });
  // The version taken first holds the arrangement from before the move (none).
  const old = await client.call('GET /designs/:slug/versions/:vid/layout', { params: { slug, vid: moved.version.id } });
  assert.deepEqual(old.layout, { sha: null, state: 'ok', layout: null, warnings: [] });
  await client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id: moved.edit.id }, body: {} });
  assert.equal((await client.call('GET /designs/:slug', { params: { slug } })).layout, null);
});

test('layout in the fake: a page, a bad patch and a wall path are refused', async () => {
  const { client } = rig();
  const move = { set: ['boards', 'a:home@laptop'] as const, value: { wall: 'main', x: 1, y: 1 } };
  await assert.rejects(client.call('POST /designs/:slug/edits', { params: { slug: 'launch-announcement' }, body: { op: 'layout', base: null, patch: [move], reason: 'move' } }), ServiceError);
  for (const patch of [[], [{ set: ['walls', 'names', 'main'], value: 'X' }], [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 'far', y: 1 } }]]) {
    await assert.rejects(client.call('POST /designs/:slug/edits', { params: { slug: 'onboarding-flow' }, body: { op: 'layout', base: null, patch, reason: 'move' } as never }), ServiceError, JSON.stringify(patch));
  }
  await assert.rejects(client.call('GET /designs/:slug/versions/:vid/layout', { params: { slug: 'onboarding-flow', vid: 'v99' } }), ServiceError);
});
