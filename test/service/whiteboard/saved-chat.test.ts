// A board's comments go to the chat the board saved when the caller has no link to hand (the library list did not hold
// the board): `flows.sendComments` reads it, through the real routes, where a board has no `GET /designs/:slug`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GuestRequest } from '@openchamber/sdk';

import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { registerCommentsRoutes } from '../../../src/service/routes/comments.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createFakeHost } from '../../../src/guest/fake-services.ts';
import { createFlows } from '../../../src/guest/flows.ts';
import { createGuestHost } from '../../../src/guest/host.ts';
import { createServiceClient } from '../../../src/guest/service-client.ts';
import { createChatContext, serveRoutes } from '../../agent/helpers.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { shippedTypes } from '../artifacts/fake-types.ts';
import { ARTIFACT, BOARD_TEXT, boardRegistry } from './board-fixtures.ts';

test('send comments with no link goes to the chat the board saved, never a new one', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-board-saved-chat-');
  const ctx = createChatContext(tmp);
  t.after(() => ctx.dispose());
  Object.assign(ctx, { store: createDesignStore({ settings: ctx.settings, log: ctx.log, hub: ctx.hub, types: shippedTypes() }) });
  configureArtifactRegistry(ctx, boardRegistry());
  const { call, router } = await serveRoutes(t, ctx);
  registerDesignsRoutes(router, ctx);
  registerCommentsRoutes(router, ctx);
  await tmp.writeDesign('ideas', { 'artifact.json': ARTIFACT, 'board.json': BOARD_TEXT });
  assert.equal((await call('/designs/ideas', { method: 'PATCH', body: { sessionId: 'ses_board' } })).status, 200);
  const anchor = { kind: 'point', page: 'pg_1', rect: { x: 5, y: 6, w: 0, h: 0 }, point: { x: 0, y: 0 }, text: '' };
  const added = await call('/designs/ideas/comments', { body: { anchor, body: 'Tidy this corner' } });
  assert.equal(added.status, 200, JSON.stringify(added.json));

  const host = createFakeHost({ knownSessions: ['ses_board'], session: { id: 'ses_board', title: 'Board', busy: false } });
  host.emitReady();
  const client = createServiceClient({
    serviceRequest: async (request: GuestRequest) => {
      const answer = await call(request.path, { method: request.method, ...(request.body === undefined ? {} : { body: JSON.parse(request.body) as unknown }) });
      return { status: answer.status, body: JSON.stringify(answer.json) };
    },
  });
  const result = await createFlows({ host: createGuestHost(host), client }).sendComments('ideas');
  assert.equal(result.outcome, 'sent');
  assert.equal(result.sessionId, 'ses_board');
  assert.equal(host.callsOf('startSession').length, 0);
  assert.equal(host.callsOf('prompt').length, 1);
});
