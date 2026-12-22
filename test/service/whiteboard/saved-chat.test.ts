// A board's comments go to the chat the board saved when the caller has no link to hand (the library list did not hold
// the board): `flows.sendComments` reads it, through the real routes, where a board has no `GET /designs/:slug`.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { registerCommentsRoutes } from '../../../src/service/routes/comments.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { registerOutboxRoutes } from '../../../src/service/routes/outbox.ts';
import { createOutboxStore } from '../../../src/service/outbox.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeHost } from '../../../src/guest/fake-services.ts';
import { createFlows } from '../../../src/guest/flows.ts';
import { createGuestHost } from '../../../src/guest/host.ts';
import { createServiceClient } from '../../../src/guest/service-client.ts';
import { createChatContext, serveRoutes } from '../../agent/helpers.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { shippedTypes } from '../artifacts/fake-types.ts';
import { ARTIFACT, BOARD_TEXT, boardRegistry } from './board-fixtures.ts';

type Selected = { id: string; title: string; busy: boolean };

/** A board linked to `ses_board` with one open comment, and frames of ours over the real routes. */
const linkedBoard = async (t: TestContext) => {
  const tmp = await useTmpRoot(t, 'dc-board-saved-chat-');
  const ctx = createChatContext(tmp);
  t.after(() => ctx.dispose());
  Object.assign(ctx, { outbox: createOutboxStore(), store: createDesignStore({ settings: ctx.settings, log: ctx.log, hub: ctx.hub, types: shippedTypes() }) });
  configureArtifactRegistry(ctx, boardRegistry());
  const { call, router } = await serveRoutes(t, ctx);
  registerDesignsRoutes(router, ctx);
  registerCommentsRoutes(router, ctx);
  registerOutboxRoutes(router, ctx);
  await tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT, 'board.json': BOARD_TEXT });
  assert.equal((await call('/designs/ideas', { method: 'PATCH', body: { sessionId: 'ses_board' } })).status, 200);
  const anchor = { kind: 'point', page: 'pg_1', rect: { x: 5, y: 6, w: 0, h: 0 }, point: { x: 0, y: 0 }, text: '' };
  const added = await call('/designs/ideas/comments', { body: { anchor, body: 'Tidy this corner' } });
  assert.equal(added.status, 200, JSON.stringify(added.json));

  const frame = (surface: 'page' | 'status', session: Selected) => {
    const host = createFakeHost({ surface, knownSessions: ['ses_board'], session });
    host.emitReady();
    const client = createServiceClient({
      serviceRequest: async (request: GuestRequest) => {
        const answer = await call(request.path, { method: request.method, ...(request.body === undefined ? {} : { body: JSON.parse(request.body) as unknown }) });
        return { status: answer.status, body: JSON.stringify(answer.json) };
      },
    });
    return { host, flows: createFlows({ host: createGuestHost(host), client }) };
  };
  const statuses = async (): Promise<string[]> => {
    const file = JSON.parse(await tmp.read('ideas/.chamber/artifact-state.json')) as { comments: { status: string }[] };
    return file.comments.map((comment) => comment.status);
  };
  return { frame, statuses };
};

const BOARD_CHAT: Selected = { id: 'ses_board', title: 'Board', busy: false };

test('send comments with no link goes to the chat the board saved, never a new one', async (t) => {
  const { frame } = await linkedBoard(t);
  const { host, flows } = frame('page', BOARD_CHAT);
  const result = await flows.sendComments('ideas');
  assert.equal(result.outcome, 'sent');
  assert.equal(result.sessionId, 'ses_board');
  assert.equal(host.callsOf('startSession').length, 0);
  assert.equal(host.callsOf('prompt').length, 1);
});

test('with another chat selected and the rail closed, a board\'s comments and an ask reach its chat from the Work Status frame, once each', async (t) => {
  const { frame, statuses } = await linkedBoard(t);
  const page = frame('page', { id: 'ses_other', title: 'Other', busy: false });
  const status = frame('status', BOARD_CHAT);
  assert.equal((await page.flows.sendComments('ideas')).outcome, 'outbox');
  assert.deepEqual(await statuses(), ['open'], 'not sent until the chat has it');
  assert.deepEqual(await Promise.all([status.flows.deliverOutbox(), status.flows.deliverOutbox()]), ['delivered', 'none']);
  assert.deepEqual(await statuses(), ['sent']);

  page.host.setSession({ id: 'ses_other', title: 'Other', busy: false }); // opening the board's chat selected it
  assert.equal((await page.flows.ask('ideas', { text: 'Group these notes' })).outcome, 'outbox');
  assert.equal(await status.flows.deliverOutbox(), 'delivered');
  assert.equal(status.host.callsOf('prompt').length, 2);
  assert.deepEqual([page.host.callsOf('prompt').length, page.host.callsOf('startSession').length], [0, 0]);
});
