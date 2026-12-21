// The guest fake answers Something else (`POST /chip` with `anyType`) as the real route does (AD-L4): a chip that is
// not a design's, an empty slug, and no new design in the list.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';

const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  return { service, client };
};

test('Something else in the fake: a pick-a-type chip, and no design made', async () => {
  const { client } = rig();
  const before = (await client.call('GET /designs', {})).designs.length;
  const { slug, chip } = await client.call('POST /chip', { body: { anyType: true, brief: 'Plan the team offsite', projectDirectory: null, sessionId: 'ses_a1' } });
  assert.equal(slug, '');
  assert.match(chip.id, /^any:/);
  assert.deepEqual(chip.data, { slug: '', kind: 'canvas' });
  assert.match(chip.text, /^\[Design Chamber\] Something new: "Plan the team offsite"/);
  assert.match(chip.text, /"sessionId": "ses_a1"/);
  assert.equal((await client.call('GET /designs', {})).designs.length, before);
});

test('Something else in the fake: an empty brief is refused with the service sentence', async () => {
  const { client } = rig();
  await assert.rejects(
    client.call('POST /chip', { body: { anyType: true, brief: '  ', projectDirectory: null, sessionId: null } }),
    (error: unknown) => error instanceof ServiceError && error.message === 'Say what you want made, so the agent can pick the type.',
  );
});
