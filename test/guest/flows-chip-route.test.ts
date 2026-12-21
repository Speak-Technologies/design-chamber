// routeChipInDialog (documentation/specs/phase-3-technical.md AD-16): where a click on one of our chips lands
// once the attach dialog is on. The dialog window opens for every chip click, so the route decides whether
// the person goes on to the rail (the way they went before), sees their references, or is told why not.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HostRequestError } from '@openchamber/sdk';

import { createFakeServices } from '../../src/guest/fake-services.ts';
import { routeChipInDialog } from '../../src/guest/flows.ts';

const COFFEE = 'coffee-subscription';

const setup = () => {
  const fakes = createFakeServices({ surface: 'dialog' });
  fakes.host.emitReady();
  return fakes;
};

const chip = (data: unknown, over: Record<string, unknown> = {}) => ({
  providerId: 'design-chamber',
  id: 'design:coffee-subscription',
  title: 'Coffee subscription',
  url: 'https://x.invalid/coffee-subscription',
  data: data as never,
  ...over,
});

test('routeChipInDialog: no item (the + menu) and chips that are not ours are the add flow, and call nothing', async () => {
  const s = setup();
  assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, null), { kind: 'add' });
  assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE }, { providerId: 'linear' })), { kind: 'add' });
  assert.deepEqual(s.service.requests, []);
  assert.deepEqual(s.host.callsOf('openSurface'), []);
});

test('routeChipInDialog: a design chip is handed to the rail with the view intent', async () => {
  const s = setup();
  assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE, kind: 'canvas' })), { kind: 'opened' });
  assert.deepEqual(JSON.parse(s.service.requests.find((request) => request.method === 'POST')?.body ?? '{}'), { slug: COFFEE, intent: 'view' });
  assert.deepEqual(s.host.callsOf('openSurface'), [['plugin:design-chamber']]);
});

test('routeChipInDialog: a whiteboard chip, and a chip with a kind this build does not know, route by the slug and never throw', async () => {
  for (const kind of ['whiteboard', 'hologram', 7, null]) {
    const s = setup();
    assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE, kind })), { kind: 'opened' }, String(kind));
    assert.deepEqual(JSON.parse(s.service.requests.find((request) => request.method === 'POST')?.body ?? '{}'), { slug: COFFEE, intent: 'view' });
  }
});

test('routeChipInDialog: a design that is gone, and a window with no rail, are outcomes, not errors', async () => {
  const gone = setup();
  assert.deepEqual(await routeChipInDialog({ client: gone.client, host: gone.host }, chip({ slug: 'no-such-design' })), { kind: 'gone', what: 'design' });
  assert.deepEqual(gone.host.callsOf('openSurface'), []);

  const noRail = setup();
  noRail.host.behavior.openSurface = async () => {
    throw new HostRequestError('UNSUPPORTED', 'No side panel here.');
  };
  assert.deepEqual(await routeChipInDialog({ client: noRail.client, host: noRail.host }, chip({ slug: COFFEE })), { kind: 'not-here', what: 'design', title: 'Coffee subscription' });
});

test('routeChipInDialog: any other host failure reaches the caller so the dialog can offer Try again', async () => {
  const s = setup();
  s.host.behavior.openSurface = async () => {
    throw new HostRequestError('DISABLED', 'The extension is paused.');
  };
  await assert.rejects(routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE })), (error: unknown) => error instanceof HostRequestError && error.code === 'DISABLED');
});

test('routeChipInDialog: a references chip shows its references, and opens nothing', async () => {
  const s = setup();
  const route = await routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE, role: 'references', names: ['logo.png', 'brief.pdf'] }, { id: 'refs:coffee-subscription:1' }));
  assert.deepEqual(route, { kind: 'references', slug: COFFEE, title: 'Coffee subscription', names: ['logo.png', 'brief.pdf'] });
  assert.deepEqual(s.service.requests, []);
  assert.deepEqual(s.host.callsOf('openSurface'), []);
});

test('routeChipInDialog: chip data is untrusted: names are filtered to text, capped at 50, flattened and clipped', async () => {
  const s = setup();
  const many = Array.from({ length: 80 }, (_, index) => `file-${index}.png`);
  const route = await routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE, role: 'references', names: [7, null, 'a\nb.png', 'x'.repeat(300), ...many] }));
  assert.equal(route.kind, 'references');
  if (route.kind !== 'references') return;
  assert.equal(route.names.length, 50);
  assert.equal(route.names[0], 'a b.png');
  assert.equal(route.names[1]?.length, 120);
  const odd = await routeChipInDialog({ client: s.client, host: s.host }, chip({ slug: COFFEE, role: 'references', names: 'logo.png' }));
  assert.deepEqual(odd, { kind: 'references', slug: COFFEE, title: 'Coffee subscription', names: [] });
});

test('routeChipInDialog: a slug that is not a slug, or data that is not an object, never reaches the service', async () => {
  const s = setup();
  for (const data of [{ slug: '../etc' }, { slug: 7 }, {}, 'text', [COFFEE], null, { build: '../x' }, { system: 'Not A Slug' }]) {
    assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip(data)), { kind: 'add' }, JSON.stringify(data));
  }
  assert.deepEqual(s.service.requests, []);
  assert.deepEqual(s.host.callsOf('openSurface'), []);
});

test('routeChipInDialog: a build chip has no rail target, so it says so; a system chip opens its page', async () => {
  const s = setup();
  assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip({ build: 'sb_abcdef123456' }, { title: 'New design system' })), { kind: 'not-here', what: 'build', title: 'New design system' });
  assert.deepEqual(s.host.callsOf('openSurface'), []);
  assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip({ system: 'acme' })), { kind: 'opened' });
  assert.deepEqual(JSON.parse(s.service.requests.find((request) => request.method === 'POST')?.body ?? '{}'), { system: 'acme', target: 'page' });
  assert.deepEqual(await routeChipInDialog({ client: s.client, host: s.host }, chip({ system: 'gone-system' })), { kind: 'gone', what: 'system' });
});
