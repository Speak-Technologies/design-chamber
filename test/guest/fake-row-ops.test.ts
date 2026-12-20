// The visual harness's fake service mirrors the real screen ops on row groups (row-marks technical
// design §4.2): a member's copy joins its row right after it, a plain screen's copy does not, the
// 12-member cap refuses with the service's sentence (paused rows count, the screen-cap sentence
// wins), and a moved row is named as the row, beside a flow.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, type ServiceClient } from '../../src/guest/service-client.ts';
import { flowKeyOf, screenFileOf } from '../../src/shared/design-json.ts';
import { ROW_SCREENS_MAX, SCREENS_MAX } from '../../src/shared/limits.ts';
import { ROW_CAP_MESSAGE, SCREENS_CAP_MESSAGE } from '../../src/shared/screen-ops.ts';
import type { Screen } from '../../src/shared/types.ts';

const COFFEE = 'coffee-subscription';

const titled = (id: string): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: screenFileOf(id) });
const member = (id: string, name = 'Home', columns?: number): Screen => ({ ...titled(id), row: { key: flowKeyOf(name), name, ...(columns === undefined ? {} : { columns }) } });
const step = (id: string, name = 'Checkout'): Screen => ({ ...titled(id), flow: { key: flowKeyOf(name), name } });

/** The fake with COFFEE's screens replaced by `screens`, each written. */
const rigWith = (screens: Screen[]): { client: ServiceClient; ids: () => string[]; screens: () => Screen[] } => {
  const service = createFakeService();
  const entry = service.designs.get(COFFEE);
  assert.ok(entry);
  entry.design.screens = screens;
  for (const screen of screens) entry.files[screen.file] = `<h1>${screen.id}</h1>`;
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  return { client, ids: () => entry.design.screens.map((screen) => `${screen.id}:${screen.row?.name ?? ''}`), screens: () => entry.design.screens };
};

const duplicate = async (client: ServiceClient, id: string) => {
  const detail = await client.call('GET /designs/:slug', { params: { slug: COFFEE } });
  const file = detail.files.screens[id];
  assert.ok(file);
  return client.call('POST /designs/:slug/edits', { params: { slug: COFFEE }, body: { op: 'duplicate', screens: detail.screensStamp ?? '', id, file: { size: file.size, mtime: file.mtime } } });
};

const reorder = async (client: ServiceClient, order: string[]) => {
  const detail = await client.call('GET /designs/:slug', { params: { slug: COFFEE } });
  return client.call('POST /designs/:slug/edits', { params: { slug: COFFEE }, body: { op: 'reorder', screens: detail.screensStamp ?? '', order } });
};

test("fake duplicate: a member's copy joins its row right after it, columns kept; a plain screen's copy has no row", async () => {
  const { client, ids, screens } = rigWith([member('home-a', 'Home', 3), member('home-b'), titled('account')]);
  await duplicate(client, 'home-a');
  await duplicate(client, 'account');
  assert.deepEqual(ids(), ['home-a:Home', 'home-a-copy:Home', 'home-b:Home', 'account:', 'account-copy:']);
  assert.equal(screens()[1]?.row?.columns, 3);
});

test('fake duplicate: at the cap (20 members) the row cap sentence, nothing changed; a paused row counts too', async () => {
  const full = rigWith(Array.from({ length: ROW_SCREENS_MAX }, (_, n) => member(`h${n + 1}`)));
  const before = full.ids();
  await assert.rejects(duplicate(full.client, 'h1'), (error: unknown) => error instanceof Error && error.message === ROW_CAP_MESSAGE);
  assert.deepEqual(full.ids(), before);

  const paused = rigWith([...Array.from({ length: ROW_SCREENS_MAX }, (_, n) => member(`h${n + 1}`)), { ...titled('h1-b'), direction: { of: 'h1', letter: 'B', name: 'Bold' } }]);
  await assert.rejects(duplicate(paused.client, 'h2'), (error: unknown) => error instanceof Error && error.message === ROW_CAP_MESSAGE);
});

test('fake duplicate: at the screen cap (SCREENS_MAX) the screen cap sentence wins over the row cap', async () => {
  const filler = Array.from({ length: SCREENS_MAX - ROW_SCREENS_MAX }, (_, n) => titled(`s${n}`));
  const { client } = rigWith([...Array.from({ length: ROW_SCREENS_MAX }, (_, n) => member(`h${n + 1}`)), ...filler]);
  await assert.rejects(duplicate(client, 'h1'), (error: unknown) => error instanceof Error && error.message === SCREENS_CAP_MESSAGE);
});

test('fake reorder: a moved row is named as the row, and a flow beside it as the flow', async () => {
  const { client } = rigWith([member('home-a'), member('home-b'), titled('about'), member('pricing-a', 'Pricing'), member('pricing-b', 'Pricing'), step('cart'), step('payment')]);
  const top = await reorder(client, ['pricing-a', 'pricing-b', 'home-a', 'home-b', 'about', 'cart', 'payment']);
  assert.equal(top.edit.label, 'Moved the Pricing row above the Home row');
  const flow = await reorder(client, ['pricing-a', 'pricing-b', 'about', 'home-a', 'home-b', 'cart', 'payment']);
  assert.equal(flow.edit.label, 'Moved the Home row above the Checkout flow');
});
