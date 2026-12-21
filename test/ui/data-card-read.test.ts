// The DataCard's reads (documentation/specs/phase-4-data-technical.md AD-D18): which routes it calls and with what,
// what each answer means, and that a name that is not a data page folder or a part id never reaches the service.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DataPictureResponse, PartResult } from '../../src/shared/api.ts';
import { ServiceError } from '../../src/guest/service-client.ts';
import { readPart, type PartClient } from '../../src/ui/blocks/data-card-data.ts';

type Call = { route: string; params?: Record<string, string>; query?: Record<string, string>; body?: unknown };

const PICTURE: DataPictureResponse = { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', asOf: '2026-12-19T09:40:00.000Z', title: 'Revenue', state: 'ok' };
const result = (over: Partial<PartResult> = {}): PartResult => ({ part: 'revenue', state: 'ok', message: null, asOf: PICTURE.asOf, stale: false, data: null, ...over });

/** A client that answers by route and counts every call. A function answer is called; a ServiceError is thrown. */
const fake = (answers: Record<string, unknown>) => {
  const calls: Call[] = [];
  const client: PartClient = {
    call: (async (route: string, request: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown } = {}) => {
      calls.push({ route, ...request });
      const answer = answers[route];
      if (answer instanceof Error) throw answer;
      if (answer === undefined) throw new ServiceError('internal', `no answer for ${route}`);
      return answer;
    }) as unknown as PartClient['call'],
  };
  return { client, calls };
};

const ASK = { slug: 'sales', part: 'revenue', size: { width: 360, height: 180 }, scheme: 'dark' as const };
const ROUTES = { picture: 'GET /data/:slug/parts/:part/picture', query: 'POST /data/:slug/query', page: 'GET /data/:slug' };

test('a ready part: the picture at the asked size and scheme, and the part\'s own result, only these two reads', async () => {
  const { client, calls } = fake({ [ROUTES.picture]: PICTURE, [ROUTES.query]: { results: [result({ stale: true })] } });
  const read = await readPart(client, ASK);
  assert.deepEqual(read, { state: 'ready', picture: PICTURE, stale: true, message: null });
  assert.equal(calls.length, 2);
  const pic = calls.find((c) => c.route === ROUTES.picture);
  assert.deepEqual(pic?.params, { slug: 'sales', part: 'revenue' });
  assert.deepEqual(pic?.query, { scheme: 'dark', width: '360', height: '180' });
  const query = calls.find((c) => c.route === ROUTES.query);
  assert.deepEqual(query?.body, { filters: {}, view: 'dashboard', parts: ['revenue'] }, 'one part, no filters, nothing written');
  assert.ok(calls.every((c) => c.route.startsWith('GET ') || c.route === ROUTES.query), 'reads only');
});

test('the part\'s result failing only hides the stale line', async () => {
  const { client } = fake({ [ROUTES.picture]: PICTURE, [ROUTES.query]: new ServiceError('REQUEST_FAILED', 'down') });
  assert.deepEqual(await readPart(client, ASK), { state: 'ready', picture: PICTURE, stale: null, message: null });
});

test('the part\'s result carries the failure sentence', async () => {
  const { client } = fake({ [ROUTES.picture]: { ...PICTURE, state: 'error' }, [ROUTES.query]: { results: [result({ state: 'error', message: 'The file was being written.' })] } });
  const read = await readPart(client, ASK);
  assert.ok(read.state === 'ready' && read.message === 'The file was being written.');
});

test('a part the page lost between the two reads is gone', async () => {
  const { client } = fake({ [ROUTES.picture]: PICTURE, [ROUTES.query]: { results: [result({ state: 'gone' })] } });
  assert.deepEqual(await readPart(client, ASK), { state: 'part-gone' });
});

test('not found on the picture: the page says whether it is the page or the part', async () => {
  const missing = new ServiceError('not-found', 'That part isn’t on this page.');
  let { client, calls } = fake({ [ROUTES.picture]: missing, [ROUTES.query]: { results: [] }, [ROUTES.page]: { slug: 'sales' } });
  assert.deepEqual(await readPart(client, ASK), { state: 'part-gone' }, 'the page is there, the part is not');
  assert.ok(calls.some((c) => c.route === ROUTES.page));
  ({ client } = fake({ [ROUTES.picture]: missing, [ROUTES.query]: { results: [] }, [ROUTES.page]: new ServiceError('not-found', 'x') }));
  assert.deepEqual(await readPart(client, ASK), { state: 'page-gone' });
  ({ client } = fake({ [ROUTES.picture]: missing, [ROUTES.query]: { results: [] }, [ROUTES.page]: new ServiceError('conflict', 'That item was made by a newer version.') }));
  assert.deepEqual(await readPart(client, ASK), { state: 'unavailable', text: 'That item was made by a newer version.' });
  ({ client } = fake({ [ROUTES.picture]: missing, [ROUTES.query]: { results: [] }, [ROUTES.page]: new ServiceError('REQUEST_FAILED', 'down') }));
  assert.deepEqual(await readPart(client, ASK), { state: 'error', paused: false });
});

test('other failures of the picture', async () => {
  const run = (error: Error) => readPart(fake({ [ROUTES.picture]: error, [ROUTES.query]: { results: [] } }).client, ASK);
  assert.deepEqual(await run(new ServiceError('conflict', 'That item isn’t a data page.')), { state: 'unavailable', text: 'That item isn’t a data page.' });
  assert.deepEqual(await run(new ServiceError('invalid', 'A text part has no picture.')), { state: 'no-picture', text: 'A text part has no picture.' });
  assert.deepEqual(await run(new ServiceError('DISABLED', 'paused')), { state: 'error', paused: true });
  assert.deepEqual(await run(new ServiceError('NO_SERVICE', 'not running')), { state: 'error', paused: false });
});

test('hostile names never reach the service', async () => {
  const bad: [string, string][] = [
    ['', 'revenue'], ['sales', ''], ['..', 'revenue'], ['sales/..', 'revenue'], ['Sales', 'revenue'], ['sales', 'Revenue'], ['sales', '../x'],
    ['sales#revenue', 'revenue'], ['sales', 'a b'], ['a\nb', 'revenue'], ['sales', '1st'], ['a'.repeat(64), 'revenue'], ['sales', 'a'.repeat(49)], ['%2e%2e', 'revenue'], ['sales', '<b>'],
  ];
  for (const [slug, part] of bad) {
    const { client, calls } = fake({ [ROUTES.picture]: PICTURE, [ROUTES.query]: { results: [] }, [ROUTES.page]: { slug } });
    const read = await readPart(client, { ...ASK, slug, part });
    assert.equal(calls.length, 0, `${JSON.stringify([slug, part])} asked the service`);
    assert.notEqual(read.state, 'ready');
  }
});
