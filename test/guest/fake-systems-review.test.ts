// The guest fake answers Review updates (library and canvas §L A5) with the service's rules and sentences: the
// list, a design changed since it skipped with its reason, the batch Undo once and guarded per design.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import { REVIEW_PLAN_STALE_MESSAGE, REVIEW_UNDO_GONE_MESSAGE } from '../../src/shared/review-updates-text.ts';

const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  return { service, client };
};

const refusedWith = (message: string) => (error: unknown) => error instanceof ServiceError && error.message === message;

test('Review updates in the fake: list, apply, Undo once', async () => {
  const { client } = rig();
  await assert.rejects(client.call('POST /systems/:id/review-updates', { params: { id: 'acme' }, body: { revision: 4, slugs: ['x'] } }), refusedWith(REVIEW_PLAN_STALE_MESSAGE));
  const view = await client.call('GET /systems/:id/review-updates', { params: { id: 'acme' } });
  assert.equal(view.revision, 4);
  assert.equal(view.more, 0);
  assert.ok(view.rows.length > 0);
  for (const row of view.rows) {
    assert.equal(row.revision, 3);
    assert.equal(typeof row.changes, 'number');
    assert.equal(typeof row.kept, 'number');
  }
  const slugs = view.rows.map((row) => row.slug);
  const applied = await client.call('POST /systems/:id/review-updates', { params: { id: 'acme' }, body: { revision: 4, slugs } });
  assert.deepEqual(applied.results, slugs.map((slug) => ({ slug, state: 'updated' })));
  assert.deepEqual((await client.call('GET /systems/:id/review-updates', { params: { id: 'acme' } })).rows, []);
  const undone = await client.call('POST /systems/:id/review-updates/undo', { params: { id: 'acme' }, body: { batchId: applied.batchId } });
  assert.deepEqual(undone.results, slugs.map((slug) => ({ slug, state: 'updated' })));
  await assert.rejects(client.call('POST /systems/:id/review-updates/undo', { params: { id: 'acme' }, body: { batchId: applied.batchId } }), refusedWith(REVIEW_UNDO_GONE_MESSAGE));
});

test('Review updates in the fake: bad bodies are refused', async () => {
  const { client } = rig();
  await client.call('GET /systems/:id/review-updates', { params: { id: 'acme' } });
  for (const body of [{ revision: 0, slugs: ['a'] }, { revision: 4, slugs: [] }, { revision: 4, slugs: ['../x'] }]) {
    await assert.rejects(client.call('POST /systems/:id/review-updates', { params: { id: 'acme' }, body: body as { revision: number; slugs: string[] } }), ServiceError);
  }
  await assert.rejects(client.call('POST /systems/:id/review-updates/undo', { params: { id: 'acme' }, body: { batchId: 'nope' } }), ServiceError);
  await assert.rejects(client.call('GET /systems/:id/review-updates', { params: { id: 'gone' } }), ServiceError);
});
