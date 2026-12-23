// Comments on a data page through the generic comment routes, the real adapter and the real service answers
// (data technical AD-D17): add, list, edit, mark sent, delete, the message Send comments builds, and every refusal,
// which writes nothing. The harness's fake hid that the adapter had no reader for a new comment's anchor, so the same
// script also runs against that fake (test/ui/visual/fake-data.ts) and must be answered alike.
//
// Mutations that must turn it red (each tried): drop `parseAnchorInput` from the data adapter; give it the looser
// `parseDataAnchor`; answer `invalid` for a bad anchor in the fake; let the fake delete a comment it doesn't have.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DataPageResponse, PromptResponse, RouteKey } from '../../../src/shared/api.ts';
import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import { API_ERROR_STATUS } from '../../../src/shared/api.ts';
import { COMMENT_BODY_MAX, COMMENTS_MAX } from '../../../src/shared/limits.ts';
import { registerChatRoutes } from '../../../src/service/routes/chat.ts';
import { registerCommentsRoutes } from '../../../src/service/routes/comments.ts';
import { fakeDataComments } from '../../ui/visual/fake-data-comments.ts';
import { ServiceError } from '../../ui/visual/service-error.ts';
import { serveData, SLUG } from './data-fixtures.ts';

const PART = { part: 'revenue', point: null, label: 'Revenue' };
const BAR = { part: 'by-region', point: { series: null, x: 'EU', row: null }, label: 'By region, EU' };
const COMMENTS = `/designs/${SLUG}/comments`;

const serve = (t: TestContext) =>
  serveData(t, {
    more: (router, ctx) => {
      registerCommentsRoutes(router, ctx);
      registerChatRoutes(router, ctx);
    },
  });

/** Every file of the page with its bytes, to prove a refusal wrote nothing. */
const files = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out.push(`${path.join(entry.parentPath, entry.name)}:${(await readFile(path.join(entry.parentPath, entry.name))).toString('base64')}`);
  }
  return out.sort();
};

test('a comment on a part and on a bar: added, listed with the page, edited, sent, marked sent and deleted', async (t) => {
  const rig = await serve(t);
  const listed = async (): Promise<TypedComment[]> => {
    const page = await rig.call('GET', `/data/${SLUG}`);
    assert.equal(page.status, 200, page.text);
    return (page.json as DataPageResponse).comments ?? [];
  };
  assert.deepEqual(await listed(), []);

  const first = await rig.call('POST', COMMENTS, { anchor: PART, body: 'Is this right?' });
  assert.equal(first.status, 200, first.text);
  const one = (first.json as { comment: TypedComment }).comment;
  assert.deepEqual([one.anchor, one.body, one.status], [PART, 'Is this right?', 'open']);
  const second = await rig.call('POST', COMMENTS, { anchor: BAR, body: 'Make EU green' });
  assert.equal(second.status, 200, second.text);
  const two = (second.json as { comment: TypedComment }).comment;
  // What the pins and the list draw from.
  assert.deepEqual(await listed(), [one, two]);
  assert.equal(rig.events.filter((event) => event.slug === SLUG && event.kind === 'comments').length, 2);

  const edited = await rig.call('PATCH', `${COMMENTS}/${one.id}`, { body: 'Is this really right?' });
  assert.equal(edited.status, 200, edited.text);

  // Send comments: the message, then mark sent.
  const prompt = await rig.call('POST', `/designs/${SLUG}/prompt`, { purpose: 'revision' });
  assert.equal(prompt.status, 200, prompt.text);
  const { text, commentIds } = prompt.json as PromptResponse;
  assert.deepEqual(commentIds, [one.id, two.id]);
  assert.match(text, /Part revenue \(number\) "Revenue"/);
  assert.match(text, /→ Is this really right\?/);
  assert.match(text, /Part by-region \(bar chart\) "By region", at "EU"/);
  const marked = await rig.call('POST', `${COMMENTS}/mark-sent`, { ids: commentIds, version: 2 });
  assert.equal(marked.status, 200, marked.text);
  assert.deepEqual((await listed()).map((comment) => [comment.id, comment.status, comment.sentVersion]), [[one.id, 'sent', 2], [two.id, 'sent', 2]]);

  assert.equal((await rig.call('DELETE', `${COMMENTS}/${one.id}`)).status, 200);
  assert.deepEqual((await listed()).map((comment) => comment.id), [two.id]);
});

test('a hostile anchor, an unknown key, an empty or long text, a wrong token and a climbing name write nothing', async (t) => {
  const rig = await serve(t);
  const before = await files(rig.tmp.root);
  const anchors: unknown[] = [null, 'revenue', [], {}, { ...PART, part: '../x' }, { ...PART, part: 5 }, { ...PART, extra: 1 }, { ...PART, label: 'x'.repeat(5000) }, { ...PART, label: null }, { part: 'revenue', label: 'x' }, { ...BAR, point: { x: 'EU' } }, { ...BAR, point: { series: null, x: 'y'.repeat(121), row: null } }, { ...BAR, point: { series: 5, x: null, row: null } }, { ...BAR, point: { series: null, x: { a: 1 }, row: null } }, { kind: 'item', page: 'pg_1', id: 'st_1' }];
  for (const anchor of anchors) {
    const answer = await rig.call('POST', COMMENTS, { anchor, body: 'x' });
    assert.deepEqual([answer.status, (answer.json as { error: string }).error], [400, 'bad-request'], `${JSON.stringify(anchor)?.slice(0, 80)} ${answer.text}`);
    assert.doesNotMatch(answer.text, /\brect\b|\bkind\b/, 'the sentence names nothing a data page does not have');
  }
  for (const body of [{ anchor: PART }, { anchor: PART, body: '  ' }, { anchor: PART, body: 'x'.repeat(COMMENT_BODY_MAX + 1) }, { anchor: PART, body: 'x', screen: null }, [], 'x']) assert.equal((await rig.call('POST', COMMENTS, body)).status, 400);
  for (const token of [null, 'wrong']) assert.equal((await rig.call('POST', COMMENTS, { anchor: PART, body: 'x' }, token)).status, 401);
  for (const slug of ['..', '%2e%2e', '..%2f..%2fetc']) assert.ok((await rig.call('POST', `/designs/${slug}/comments`, { anchor: PART, body: 'x' })).status >= 400);
  assert.deepEqual(await files(rig.tmp.root), before);
});

type Answer = { status: number; json: Record<string, unknown> };

/** The harness's fake, asked the way the service is. */
const fakeSide = (): ((method: string, url: string, body?: unknown) => Promise<Answer>) => {
  const fake = fakeDataComments({ known: (slug) => slug === SLUG, changed: () => undefined });
  return async (method, url, body) => {
    const [, , slug = '', , id] = url.split('/');
    const key = (id === undefined ? `${method} /designs/:slug/comments` : id === 'mark-sent' ? 'POST /designs/:slug/comments/mark-sent' : `${method} /designs/:slug/comments/:id`) as RouteKey;
    try {
      const answer = await fake.routes[key]?.({ params: { slug, ...(id === undefined ? {} : { id }) }, query: {}, body } as never);
      return { status: 200, json: JSON.parse(JSON.stringify(answer)) as Record<string, unknown> };
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return { status: API_ERROR_STATUS[error.code as keyof typeof API_ERROR_STATUS], json: { error: error.code, message: error.message } };
    }
  };
};

test('the harness fake and the service answer the same script of comment calls alike', async (t) => {
  const rig = await serve(t);
  const real = async (method: string, url: string, body?: unknown): Promise<Answer> => {
    const answer = await rig.call(method, url, body);
    return { status: answer.status, json: answer.json as Record<string, unknown> };
  };
  const run = async (call: typeof real): Promise<unknown[]> => {
    const out: unknown[] = [];
    const ids: string[] = [];
    // Ids and times are random and clocked: an id by its place, a time by its presence.
    const plain = (value: unknown): unknown =>
      JSON.parse(JSON.stringify(value), (key, inner: unknown) => (key === 'id' ? ids.indexOf(String(inner)) : (key === 'created' || key === 'sentAt') && typeof inner === 'string' ? 'at' : inner)) as unknown;
    const step = async (method: string, url: string, body?: unknown): Promise<Answer> => {
      const answer = await call(method, url, body);
      const id = (answer.json.comment as { id?: string } | undefined)?.id;
      if (id !== undefined && !ids.includes(id)) ids.push(id);
      out.push([method, url.replace(/c_[A-Za-z0-9_]+/, 'c'), answer.status, plain(answer.json)]);
      return answer;
    };
    const added = await step('POST', COMMENTS, { anchor: PART, body: 'One' });
    const one = (added.json.comment as { id: string }).id;
    await step('POST', COMMENTS, { anchor: BAR, body: 'Two' });
    for (const body of [{ anchor: { ...PART, extra: 1 }, body: 'x' }, { anchor: PART, body: ' ' }, { anchor: PART }, { anchor: PART, body: 'x', viewport: 'laptop' }]) await step('POST', COMMENTS, body);
    await step('PATCH', `${COMMENTS}/${one}`, { body: 'One again' });
    await step('PATCH', `${COMMENTS}/${one}`, { status: 'resolved' });
    await step('PATCH', `${COMMENTS}/${one}`, { status: 'open' });
    for (const body of [{}, { body: '' }, { status: 'gone' }]) await step('PATCH', `${COMMENTS}/${one}`, body);
    await step('PATCH', `${COMMENTS}/c_000000000000`, { body: 'x' });
    await step('PATCH', `${COMMENTS}/nope`, { body: 'x' });
    await step('POST', `${COMMENTS}/mark-sent`, { ids: [one, 'c_000000000000'], version: 4 });
    await step('POST', `${COMMENTS}/mark-sent`, { ids: ['c_000000000000'], version: null });
    for (const body of [{ ids: [] }, { ids: ['nope'], version: null }, { ids: [one], version: 0 }]) await step('POST', `${COMMENTS}/mark-sent`, body);
    await step('DELETE', `${COMMENTS}/${one}`);
    await step('DELETE', `${COMMENTS}/${one}`);
    return out;
  };
  assert.deepEqual(await run(fakeSide()), await run(real));

  // And both stop at the same number of comments.
  const fake = fakeSide();
  for (let i = 0; i < COMMENTS_MAX; i += 1) assert.equal((await fake('POST', COMMENTS, { anchor: PART, body: 'x' })).status, 200);
  await rig.tmp.write(`${SLUG}/.chamber/artifact-state.json`, { version: 1, type: 'data', created: '2026-12-20T09:00:00.000Z', brief: '', sessionId: null, projectDirectory: null, comments: Array.from({ length: COMMENTS_MAX }, (_, i) => ({ id: `c_${String(i).padStart(12, '0')}`, anchor: PART, body: 'x', status: 'open', created: '2026-12-20T10:00:00.000Z', sentAt: null, sentVersion: null })) });
  assert.deepEqual(await fake('POST', COMMENTS, { anchor: PART, body: 'x' }), await real('POST', COMMENTS, { anchor: PART, body: 'x' }));
});
