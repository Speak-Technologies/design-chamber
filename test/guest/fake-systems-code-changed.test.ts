// The guest fake answers Code changed (library and canvas §L A6) as the service does: `{ changed, project, files }`
// for a Ready system, 404 for an unknown one and 422 for a draft.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';

const rig = () => {
  const service = createFakeService();
  return createServiceClient({ serviceRequest: (request) => service.handle(request) });
};

test('Code changed in the fake: changed, unchanged and gone', async () => {
  const client = rig();
  assert.deepEqual(await client.call('GET /systems/:id/code-changed', { params: { id: 'acme' } }), { changed: true, project: 'shop', files: 2 });
  assert.deepEqual(await client.call('GET /systems/:id/code-changed', { params: { id: 'calm' } }), { changed: false, project: 'shop', files: 0 });
  await assert.rejects(
    client.call('GET /systems/:id/code-changed', { params: { id: 'nope' } }),
    (error: unknown) => error instanceof ServiceError && error.message === 'That design system is no longer in your Designs folder.',
  );
});
