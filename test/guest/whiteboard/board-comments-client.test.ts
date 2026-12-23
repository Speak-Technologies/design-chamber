// The service's board comments client (src/guest/whiteboard/board-comments-client.ts, whiteboard AD-20): which route
// each call uses, the body it sends, the answer checked at the boundary, and Send with the board's own chat link.
// Mutation that must turn it red: return the board read's comments without `parseTypedComment`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import type { Flows } from '../../../src/guest/flows.ts';
import { createServiceClient, isServiceError } from '../../../src/guest/service-client.ts';
import { BOARD_COMMENTS_BAD_ANSWER, createBoardCommentsClient } from '../../../src/guest/whiteboard/board-comments-client.ts';
import type { BoardAnchor } from '../../../src/shared/board/schema.ts';

const ANCHOR: BoardAnchor = { kind: 'item', page: 'pg_1', id: 'st_1', rect: { x: 0, y: 0, w: 200, h: 200 }, point: { x: 1, y: 0 }, text: 'Pricing' };
const COMMENT = { id: 'c_aaaaaaaaaaaa', anchor: ANCHOR, body: 'Bigger', status: 'open', created: '2026-12-20T10:00:00.000Z', sentAt: null, sentVersion: null };
const READ = { state: 'ok', sha: null, bytes: 0, text: null, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 } };

const rig = (answer: (request: GuestRequest) => unknown) => {
  const requests: GuestRequest[] = [];
  const sends: unknown[][] = [];
  const client = createServiceClient({
    serviceRequest: async (request): Promise<GuestRequestResult> => {
      requests.push(request);
      return { status: 200, body: JSON.stringify(answer(request)) };
    },
  });
  const flows: Pick<Flows, 'sendComments'> = {
    sendComments: async (...args) => {
      sends.push(args);
      return { outcome: 'sent', sessionId: 'ses_1', commentIds: ['c_aaaaaaaaaaaa'], omitted: [] };
    },
  };
  return { requests, sends, comments: createBoardCommentsClient(client, flows) };
};

test('list reads the board and answers its comments; add, update and remove use the generic comment routes', async () => {
  const { requests, comments } = rig((request) => {
    if (request.path === '/whiteboards/ideas/board') return { ...READ, comments: [COMMENT] };
    if (request.method === 'DELETE') return { ok: true };
    return { comment: COMMENT };
  });
  assert.deepEqual(await comments.list('ideas'), [COMMENT]);
  assert.deepEqual(await comments.add('ideas', { anchor: ANCHOR, body: 'Bigger' }), COMMENT);
  assert.deepEqual(await comments.update('ideas', 'c_aaaaaaaaaaaa', { status: 'resolved' }), COMMENT);
  await comments.remove('ideas', 'c_aaaaaaaaaaaa');
  assert.deepEqual(
    requests.map((request) => [request.method, request.path, request.body === undefined ? undefined : JSON.parse(String(request.body))]),
    [
      ['GET', '/whiteboards/ideas/board', undefined],
      ['POST', '/designs/ideas/comments', { anchor: ANCHOR, body: 'Bigger' }],
      ['PATCH', '/designs/ideas/comments/c_aaaaaaaaaaaa', { status: 'resolved' }],
      ['DELETE', '/designs/ideas/comments/c_aaaaaaaaaaaa', undefined],
    ],
  );
});

test('an answer of the wrong shape is a bad-response with its sentence, never a comment', async () => {
  for (const bad of [{ ...READ }, { ...READ, comments: 'none' }, { ...READ, comments: [{ ...COMMENT, id: '../x' }] }, { ...READ, comments: [{ ...COMMENT, status: 'gone' }] }, { ...READ, comments: [{ ...COMMENT, body: '' }] }]) {
    const { comments } = rig(() => bad);
    await assert.rejects(comments.list('ideas'), (error: unknown) => isServiceError(error) && error.code === 'bad-response' && error.message === BOARD_COMMENTS_BAD_ANSWER);
  }
  const { comments } = rig(() => ({ comment: { ...COMMENT, anchor: 'st_1' } }));
  await assert.rejects(comments.add('ideas', { anchor: ANCHOR, body: 'Bigger' }), (error: unknown) => isServiceError(error) && error.code === 'bad-response');
});

test('send is one revision request with the board\'s own link, for these ids or all of them', async () => {
  const { sends, comments, requests } = rig(() => ({}));
  const link = { sessionId: 'ses_1', projectDirectory: null };
  await comments.send('ideas', ['c_aaaaaaaaaaaa'], link);
  await comments.send('ideas', null, link);
  assert.deepEqual(sends, [
    ['ideas', ['c_aaaaaaaaaaaa'], undefined, link],
    ['ideas', undefined, undefined, link],
  ]);
  assert.equal(requests.length, 0);
});
