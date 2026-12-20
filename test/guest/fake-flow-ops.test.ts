// The visual harness's fake service mirrors the real screen ops on flow rows (flow-rows technical
// design §4.2): a step's copy joins its flow as the next step, a plain screen's copy does not,
// the 12-step cap refuses with the service's sentence, and a moved flow is named as the flow.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, type ServiceClient } from '../../src/guest/service-client.ts';
import { flowKeyOf, screenFileOf } from '../../src/shared/design-json.ts';
import { FLOW_STEPS_MAX } from '../../src/shared/limits.ts';
import { FLOW_CAP_MESSAGE } from '../../src/shared/screen-ops.ts';
import type { Screen } from '../../src/shared/types.ts';

const COFFEE = 'coffee-subscription';

const step = (id: string, name = 'Checkout'): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: screenFileOf(id), flow: { key: flowKeyOf(name), name } });
const plain = (id: string): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: screenFileOf(id) });

/** The fake with COFFEE's screens replaced by `screens`, each written. */
const rigWith = (screens: Screen[]): { service: ReturnType<typeof createFakeService>; client: ServiceClient; ids: () => string[] } => {
  const service = createFakeService();
  const entry = service.designs.get(COFFEE);
  assert.ok(entry);
  entry.design.screens = screens;
  for (const screen of screens) entry.files[screen.file] = `<h1>${screen.id}</h1>`;
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  return { service, client, ids: () => entry.design.screens.map((screen) => `${screen.id}:${screen.flow?.name ?? ''}`) };
};

const duplicate = async (client: ServiceClient, id: string) => {
  const detail = await client.call('GET /designs/:slug', { params: { slug: COFFEE } });
  const file = detail.files.screens[id];
  assert.ok(file);
  return client.call('POST /designs/:slug/edits', { params: { slug: COFFEE }, body: { op: 'duplicate', screens: detail.screensStamp ?? '', id, file: { size: file.size, mtime: file.mtime } } });
};

test("fake duplicate: a step's copy is the next step; a plain screen's copy has no flow", async () => {
  const { client, ids } = rigWith([step('cart'), step('shipping'), plain('account')]);
  await duplicate(client, 'cart');
  await duplicate(client, 'account');
  assert.deepEqual(ids(), ['cart:Checkout', 'cart-copy:Checkout', 'shipping:Checkout', 'account:', 'account-copy:']);
});

test('fake duplicate: at the cap (20 steps) the cap sentence, nothing changed', async () => {
  const { client, ids } = rigWith(Array.from({ length: FLOW_STEPS_MAX }, (_, n) => step(`s${n + 1}`)));
  const before = ids();
  await assert.rejects(duplicate(client, 's1'), (error: unknown) => error instanceof Error && error.message === FLOW_CAP_MESSAGE);
  assert.deepEqual(ids(), before);
});

test('fake reorder: a moved flow is named as the flow', async () => {
  const { client } = rigWith([plain('home'), plain('account'), plain('about'), step('cart'), step('shipping')]);
  const detail = await client.call('GET /designs/:slug', { params: { slug: COFFEE } });
  const answer = await client.call('POST /designs/:slug/edits', { params: { slug: COFFEE }, body: { op: 'reorder', screens: detail.screensStamp ?? '', order: ['home', 'cart', 'shipping', 'account', 'about'] } });
  assert.equal(answer.edit.label, 'Moved the Checkout flow above Account');
});
