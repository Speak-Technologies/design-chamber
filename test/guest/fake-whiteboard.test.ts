// The guest fake answers the three built board routes as the real service does (whiteboard technical §5 rows 1 to 3,
// AD-7): the read states and sha, a patch applied with the shared ops, 409 stale on an old base, the (writer, seq)
// memo, and a `files` event that names the writer and the sha so the view that saved ignores its own echo.
// Mutation that must turn it red: drop `writer` from the fake's event.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import { parseBoard } from '../../src/shared/board/parse.ts';
import type { BoardOp } from '../../src/shared/board/schema.ts';

const BOARD = '{\n  "schema": "design-chamber/board@1",\n  "pages": [\n    {\n      "id": "pg_1",\n      "title": "Ideas",\n      "items": [\n        {"id":"st_1","type":"sticky","x":0,"y":0,"w":200,"h":200,"text":"Pricing"}\n      ]\n    }\n  ]\n}\n';
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const WRITER = 'w_abcdefgh12';
const setText = (text: string): BoardOp => ({ op: 'set', id: 'st_1', props: { text } });

const rig = () => {
  const service = createFakeService();
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  service.whiteboards.boards.set('ideas', BOARD);
  return { service, client };
};

const failsWith = (code: string) => (error: unknown) => error instanceof ServiceError && error.code === code;

test('the fake board: read, save, the event names the writer and the sha, and a retry answers the same', async () => {
  const { service, client } = rig();
  const read = await client.call('GET /whiteboards/:slug/board', { params: { slug: 'ideas' } });
  assert.deepEqual({ state: read.state, sha: read.sha, text: read.text, chunk: read.chunk }, { state: 'ok', sha: sha(BOARD), text: BOARD, chunk: null });

  const start = await client.call('GET /changes', { query: { since: '0', epoch: '' } });
  const body = { base: sha(BOARD), writer: WRITER, seq: 1, ops: [setText('Pricing tiers')] };
  const saved = await client.call('POST /whiteboards/:slug/board/patch', { params: { slug: 'ideas' }, body });
  const text = service.whiteboards.boards.get('ideas') ?? '';
  assert.equal(saved.sha, sha(text));
  const parsed = parseBoard(text);
  assert.ok(parsed.ok);
  assert.match(text, /"text":"Pricing tiers"/);
  const { events } = await client.call('GET /changes', { query: { since: String(start.seq), epoch: start.epoch } });
  assert.deepEqual(events.map(({ seq: _seq, ...event }) => event), [{ slug: 'ideas', kind: 'files', files: ['board.json'], origin: 'user', writer: WRITER, sha: saved.sha }]);

  // The same save again (old base and all) answers what the first did; other changes under its number are refused.
  assert.deepEqual(await client.call('POST /whiteboards/:slug/board/patch', { params: { slug: 'ideas' }, body }), saved);
  await assert.rejects(client.call('POST /whiteboards/:slug/board/patch', { params: { slug: 'ideas' }, body: { ...body, ops: [setText('Other')] } }), failsWith('bad-request'));
});

test('the fake board: an agent write makes the next save stale, then a save on the new sha goes through', async () => {
  const { service, client } = rig();
  const agent = BOARD.replace('Pricing', 'Agent wrote this');
  service.whiteboards.agentWrite('ideas', agent);
  const patch = (base: string, seq: number) => client.call('POST /whiteboards/:slug/board/patch', { params: { slug: 'ideas' }, body: { base, writer: WRITER, seq, ops: [setText('Mine')] } });
  await assert.rejects(patch(sha(BOARD), 1), failsWith('stale'));
  assert.equal(service.whiteboards.boards.get('ideas'), agent);
  const saved = await patch(sha(agent), 1);
  assert.equal((await client.call('GET /whiteboards/:slug/board', { params: { slug: 'ideas' } })).sha, saved.sha);
});

test('the fake board: the read states, a bad body, a broken result, a design and a missing board', async () => {
  const { service, client } = rig();
  const stateOf = async (text: string | null) => {
    service.whiteboards.boards.set('ideas', text);
    return (await client.call('GET /whiteboards/:slug/board', { params: { slug: 'ideas' } })).state;
  };
  assert.equal(await stateOf(null), 'missing');
  assert.equal(await stateOf(BOARD.slice(0, 60)), 'invalid');
  assert.equal(await stateOf(BOARD.replace('board@1', 'board@2')), 'newer');
  assert.equal(await stateOf(BOARD), 'ok');

  const patch = (body: Record<string, unknown>, slug = 'ideas') => client.call('POST /whiteboards/:slug/board/patch', { params: { slug }, body: body as never });
  const good = { base: sha(BOARD), writer: WRITER, seq: 1, ops: [setText('x')] };
  for (const body of [{ ...good, extra: 1 }, { ...good, base: 'abc' }, { ...good, writer: 'me' }, { ...good, seq: -1 }, { ...good, ops: [{ op: 'launch' }] }, { base: good.base, writer: WRITER, seq: 1 }]) {
    await assert.rejects(patch(body), failsWith('bad-request'), JSON.stringify(body));
  }
  await assert.rejects(patch({ ...good, ops: [{ op: 'set', id: 'st_1', props: { w: -5 } }] }), failsWith('invalid'));
  assert.equal(service.whiteboards.boards.get('ideas'), BOARD, 'nothing was saved by any of them');
  await assert.rejects(patch(good, 'no-such-board'), failsWith('not-found'));
  const design = [...service.designs.keys()][0] ?? assert.fail('the fake has sample designs');
  await assert.rejects(patch(good, design), failsWith('conflict'));
  await assert.rejects(client.call('GET /whiteboards/:slug/board/chunk', { params: { slug: 'ideas' }, query: { key: sha('other'), n: '0' } }), failsWith('stale'));
});
