// The guest fake answers op `wall` (library and canvas AD-C4, WP-C3) with the service's rules, so the UI
// lane can build the wall strip, Move to wall and the delete confirm against it: add, rename, reorder,
// move, duplicate and delete, each one change with Undo; the refusals the user can reach.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import { flowKeyOf, screenFileOf } from '../../src/shared/design-json.ts';
import type { Screen } from '../../src/shared/types.ts';
import { resolveWalls } from '../../src/shared/walls.ts';

const slug = 'coffee-subscription';
const plain = (id: string): Screen => ({ id, title: id, file: screenFileOf(id) });
const step = (id: string): Screen => ({ ...plain(id), flow: { key: flowKeyOf('Checkout'), name: 'Checkout' } });

const rig = () => {
  const service = createFakeService();
  const entry = service.designs.get(slug);
  assert.ok(entry);
  entry.design.screens = [plain('home'), step('cart'), step('pay'), plain('about')];
  for (const screen of entry.design.screens) entry.files[screen.file] = `<h1>${screen.id}</h1>`;
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  const detail = () => client.call('GET /designs/:slug', { params: { slug } });
  const wall = async (action: unknown) => {
    const now = await detail();
    return client.call('POST /designs/:slug/edits', { params: { slug }, body: { op: 'wall', screens: now.screensStamp ?? '', base: now.layout?.sha ?? null, action } as EditRequest });
  };
  const walls = async () => {
    const now = await detail();
    return resolveWalls(now.design, now.layout?.state === 'ok' ? now.layout.layout : null);
  };
  return { client, detail, wall, walls };
};

test('walls in the fake: add, rename, reorder, move, each undoable', async () => {
  const { client, wall, walls } = rig();
  const added = await wall({ kind: 'add', name: 'Ideas' });
  assert.deepEqual(added.created, { id: 'ideas', title: 'Ideas' });
  assert.deepEqual((await walls()).walls.map((one) => one.name), ['Main', 'Ideas']);
  await assert.rejects(wall({ kind: 'add', name: 'ideas' }), ServiceError);
  await wall({ kind: 'rename', wall: 'ideas', name: 'Later' });
  await wall({ kind: 'reorder', order: ['ideas', 'main'] });
  assert.deepEqual((await walls()).walls.map((one) => one.name), ['Later', 'Main']);
  // One step of a flow moves the whole flow.
  const moved = await wall({ kind: 'move', screens: ['pay'], to: 'ideas' });
  assert.equal(moved.edit.label, 'Moved 2 screens to "Later"');
  assert.deepEqual([...(await walls()).wallOf], [['home', 'main'], ['cart', 'ideas'], ['pay', 'ideas'], ['about', 'main']]);
  await client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id: moved.edit.id }, body: {} });
  assert.equal((await walls()).wallOf.get('pay'), 'main');
});

test('walls in the fake: duplicate copies the screens onto a new wall; delete trashes or moves; the last wall stays', async () => {
  const { detail, wall, walls } = rig();
  const before = (await detail()).design.screens.length;
  assert.equal(before, 4);
  const copy = await wall({ kind: 'duplicate', wall: 'main', name: 'Main v2' });
  assert.deepEqual(copy.created, { id: 'main-v2', title: 'Main v2' });
  const after = await detail();
  assert.deepEqual(after.design.screens.map((one) => `${one.id}:${one.flow?.name ?? ''}`), ['home:', 'cart:Checkout', 'pay:Checkout', 'about:', 'home-copy:', 'cart-copy:Checkout copy', 'pay-copy:Checkout copy', 'about-copy:']);
  const now = await walls();
  assert.equal(after.design.screens.filter((one) => now.wallOf.get(one.id) === 'main-v2').length, before);
  await assert.rejects(wall({ kind: 'delete', wall: 'main-v2', screens: 'burn' }), ServiceError);
  await wall({ kind: 'delete', wall: 'main-v2', screens: 'trash' });
  assert.equal((await detail()).design.screens.length, before);
  await assert.rejects(wall({ kind: 'delete', wall: 'main', screens: 'move' }), (error: unknown) => error instanceof ServiceError && error.message === "A canvas keeps at least one wall, so this one can't be deleted.");
});
