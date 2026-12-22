// The guest fake answers the Files view (library and canvas §L S2) as the service does: `{ files, totals, cut,
// readOnly }` for a system, 404 for an unknown one.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import { SYSTEM_FILES_MAX } from '../../src/shared/limits.ts';

const rig = () => {
  const service = createFakeService();
  return createServiceClient({ serviceRequest: (request) => service.handle(request) });
};

test('Files in the fake: a writable system, a read-only one and a gone one', async () => {
  const client = rig();
  const acme = await client.call('GET /systems/:id/files', { params: { id: 'acme' } });
  assert.equal(acme.readOnly, false);
  assert.equal(acme.cut, false);
  assert.equal(acme.files.length, 6);
  assert.equal(acme.totals.files, 6);
  assert.equal(acme.totals.maxFiles, SYSTEM_FILES_MAX);
  assert.equal(acme.totals.bytes, acme.files.reduce((sum, row) => sum + row.bytes, 0));
  const mark = acme.files.find((row) => row.path === 'assets/logos/mark.svg');
  assert.equal(mark?.kind, 'logo');
  assert.equal(mark?.uses.length, 2);
  assert.equal(mark?.usedByCount, 2);
  assert.equal(acme.files.find((row) => row.path === 'sources/brand-book.pdf')?.kind, 'source');
  assert.equal((await client.call('GET /systems/:id/files', { params: { id: 'calm' } })).readOnly, true);
  await assert.rejects(
    client.call('GET /systems/:id/files', { params: { id: 'nope' } }),
    (error: unknown) => error instanceof ServiceError && error.message === 'That design system is no longer in your Designs folder.',
  );
});
