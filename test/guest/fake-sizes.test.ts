// The guest fake answers op `size` (library and canvas AD-C7, WP-C4) with the service's rules and
// sentences, so the UI lane can build Add size, Change size and Save as a size against it: each one change
// with Undo (the sizes come back too), the same labels as the service, and the refusals the user can reach.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import { flowKeyOf, screenFileOf } from '../../src/shared/design-json.ts';
import { NO_RESPONSIVE_MESSAGE, SIZE_ALREADY_MESSAGE, SIZE_LABEL_MESSAGE, SIZE_LAST_MESSAGE, SIZE_NAME_SAME_MESSAGE, SIZE_NAME_TAKEN_MESSAGE, SIZE_SAME_MESSAGE, SIZES_CAP_MESSAGE } from '../../src/shared/sizes.ts';
import type { Screen } from '../../src/shared/types.ts';

const slug = 'coffee-subscription';
const plain = (id: string): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: screenFileOf(id) });
const step = (id: string): Screen => ({ ...plain(id), flow: { key: flowKeyOf('Checkout'), name: 'Checkout' } });

const rig = (options: { responsive?: boolean; aboutOnly?: string } = {}) => {
  const service = createFakeService();
  const entry = service.designs.get(slug);
  assert.ok(entry);
  entry.design.viewports = [
    { id: 'laptop', label: 'Laptop', width: 1280, height: 800 },
    ...(options.responsive === false ? [] : [{ id: 'web', label: 'Web', width: 1104, height: 800, kind: 'responsive' as const }]),
  ];
  entry.design.screens = [{ ...plain('home'), viewports: options.responsive === false ? ['laptop'] : ['laptop', 'web'] }, step('cart'), step('pay'), { ...plain('about'), ...(options.aboutOnly !== undefined ? { viewports: [options.aboutOnly] } : {}) }];
  for (const screen of entry.design.screens) entry.files[screen.file] = `<h1>${screen.id}</h1>`;
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  const detail = () => client.call('GET /designs/:slug', { params: { slug } });
  const size = async (screen: string, action: unknown) => {
    const now = await detail();
    return client.call('POST /designs/:slug/edits', { params: { slug }, body: { op: 'size', screens: now.screensStamp ?? '', screen, action } as EditRequest });
  };
  const shown = async (): Promise<Record<string, string[]>> => {
    const { design } = await detail();
    return Object.fromEntries(design.screens.map((one) => [one.id, design.viewports.filter((viewport) => one.viewports === undefined || one.viewports.includes(viewport.id)).map((viewport) => viewport.id)]));
  };
  const undo = (id: string) => client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id }, body: {} });
  return { client, detail, size, shown, undo };
};

const rejectsWith = (message: string) => (error: unknown): boolean => error instanceof ServiceError && error.message === message;

test('sizes in the fake: Add size gives only this screen the new size; Undo takes it off the design again', async () => {
  const { detail, size, shown, undo } = rig();
  const added = await size('about', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } });
  assert.equal(added.edit.label, 'Added the size Tablet to About');
  assert.deepEqual(await shown(), { home: ['laptop', 'web'], cart: ['laptop', 'web'], pay: ['laptop', 'web'], about: ['laptop', 'web', 'tablet'] });
  await assert.rejects(size('about', { kind: 'add', viewport: { label: 'Again', width: 834, height: 1194 } }), rejectsWith(SIZE_ALREADY_MESSAGE));
  await undo(added.edit.id);
  assert.deepEqual((await detail()).design.viewports.map((viewport) => viewport.id), ['laptop', 'web']);
  assert.deepEqual(await shown(), { home: ['laptop', 'web'], cart: ['laptop', 'web'], pay: ['laptop', 'web'], about: ['laptop', 'web'] });
});

test('sizes in the fake: Change size moves the whole flow to a new size when others share it', async () => {
  const { size, shown } = rig();
  const changed = await size('pay', { kind: 'change', viewport: 'laptop', width: 1440, height: 900 });
  assert.equal(changed.edit.label, 'Changed Pay and 1 more at Laptop to 1440×900');
  const now = await shown();
  assert.deepEqual([now.cart, now.pay, now.home], [['web', 'laptop-1440-900'], ['web', 'laptop-1440-900'], ['laptop', 'web']]);
  await assert.rejects(size('pay', { kind: 'change', viewport: 'laptop-1440-900', width: 1440, height: 900 }), rejectsWith(SIZE_SAME_MESSAGE));
});

test('sizes in the fake: Save as a size keeps a responsive width; screens that showed every size keep exactly those', async () => {
  const { size, shown } = rig();
  const saved = await size('home', { kind: 'save-width', width: 1000, label: 'Small laptop' });
  assert.equal(saved.edit.label, 'Saved Home at 1,000 wide as the size Small laptop');
  const now = await shown();
  assert.deepEqual(now.home, ['laptop', 'web', 'small-laptop']);
  assert.deepEqual(now.about, ['laptop', 'web']);
});

test('sizes in the fake: no ninth size; Save as a size needs a responsive board', async () => {
  const { size, detail } = rig();
  for (const width of [400, 500, 600, 700, 800, 900]) await size('about', { kind: 'add', viewport: { label: `W${width}`, width, height: 700 } });
  assert.equal((await detail()).design.viewports.length, 8);
  await assert.rejects(size('about', { kind: 'add', viewport: { label: 'One more', width: 999, height: 999 } }), rejectsWith(SIZES_CAP_MESSAGE));

  const laptopOnly = rig({ responsive: false });
  await assert.rejects(laptopOnly.size('home', { kind: 'save-width', width: 1000, label: 'X' }), rejectsWith(NO_RESPONSIVE_MESSAGE));
});

test('sizes in the fake: Rename size changes only the name; a taken or hostile name is refused; Undo puts it back', async () => {
  const { detail, size, undo } = rig();
  const renamed = await size('home', { kind: 'rename', viewport: 'laptop', label: 'Big laptop' });
  assert.equal(renamed.edit.label, 'Renamed the size Laptop to Big laptop');
  assert.deepEqual((await detail()).design.viewports.map((one) => `${one.id}:${one.label}`), ['laptop:Big laptop', 'web:Web']);
  await assert.rejects(size('home', { kind: 'rename', viewport: 'laptop', label: 'web' }), rejectsWith(SIZE_NAME_TAKEN_MESSAGE));
  for (const label of ['', 'x'.repeat(41), 'a\nb', 'a\u202eb', 5]) await assert.rejects(size('home', { kind: 'rename', viewport: 'laptop', label }), rejectsWith(SIZE_LABEL_MESSAGE));
  await undo(renamed.edit.id);
  assert.equal((await detail()).design.viewports[0]?.label, 'Laptop');
  // One Unicode form, as the service: a combining accent is the same name.
  await size('home', { kind: 'rename', viewport: 'web', label: 'Caf\u00e9' });
  await assert.rejects(size('home', { kind: 'rename', viewport: 'laptop', label: 'CAFE\u0301' }), rejectsWith(SIZE_NAME_TAKEN_MESSAGE));
  await assert.rejects(size('home', { kind: 'rename', viewport: 'web', label: 'Cafe\u0301' }), rejectsWith(SIZE_NAME_SAME_MESSAGE));
});

test('sizes in the fake: Remove size falls a screen back with a notice; the last size stays; Undo brings the assignments back', async () => {
  const { detail, size, shown, undo } = rig();
  const before = await shown();
  const removed = await size('home', { kind: 'remove', viewport: 'web' });
  assert.equal(removed.edit.label, 'Removed the size Web');
  assert.deepEqual(await shown(), { home: ['laptop'], cart: ['laptop'], pay: ['laptop'], about: ['laptop'] });
  await assert.rejects(size('home', { kind: 'remove', viewport: 'laptop' }), rejectsWith(SIZE_LAST_MESSAGE));
  await undo(removed.edit.id);
  assert.deepEqual(await shown(), before);
  assert.deepEqual((await detail()).design.viewports.map((one) => one.id), ['laptop', 'web']);

  // A screen that showed only the removed size keeps its file and falls back, with a plain notice.
  const lone = rig({ aboutOnly: 'web' });
  const fell = await lone.size('about', { kind: 'remove', viewport: 'web' });
  assert.equal(fell.edit.detail, 'About now shows Laptop.');
  assert.deepEqual((await lone.shown()).about, ['laptop']);
  assert.ok((await lone.detail()).design.screens.some((one) => one.id === 'about'));
});
