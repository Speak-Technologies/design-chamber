// A board the person made with New dialog → Create blank (`POST /artifacts`, no brief) waits for nobody and, made with no
// project open, belongs to none: the host then reports its own chat folder, which is not a project. A board asked of the
// agent in words still waits until it has something on it.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { registerArtifactsRoutes } from '../../../src/service/routes/artifacts.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { createArtifact } from '../../../src/service/artifacts/create.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import type { AddressInfo } from 'node:net';
import type { KnownArtifactSummary } from '../../../src/shared/api.ts';
import { setupBoard } from './board-fixtures.ts';

const TOKEN = 'blank-board-token-0123456789';

test('a blank board is not waiting for the agent, and a chat folder is not its project', async (t) => {
  const rig = await setupBoard(t);
  const router = createRouter({ token: TOKEN, log: rig.ctx.log });
  registerArtifactsRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const chats = path.join(rig.tmp.root, '..', 'openchamber', 'chats', '2026-12-22', 'session-b0a6f2fc-defe-4e11');
  const answer = await fetch(`http://127.0.0.1:${port}/artifacts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'whiteboard', title: 'New whiteboard', brief: '', projectDirectory: chats }),
  });
  const made = (await answer.json()) as { slug: string; summary: { pending: boolean; projectDirectory: string | null } };
  assert.equal(answer.status, 200, JSON.stringify(made));
  assert.equal(made.summary.projectDirectory, null, 'no project');
  assert.equal(made.summary.pending, false, 'nobody is waited for');
  // It stays so once it is linked to a chat, and when it is read again from the disk.
  const store = ensureArtifactStore(rig.ctx);
  await store.patch(made.slug, { sessionId: 'ses_later' });
  assert.equal(((await store.summary(made.slug)) as KnownArtifactSummary).pending, false);
});

test('a board asked for in words still waits for the agent', async (t) => {
  const rig = await setupBoard(t);
  const store = ensureArtifactStore(rig.ctx);
  const slug = await createArtifact(
    { settings: rig.ctx.settings, store, log: rig.ctx.log, hub: rig.ctx.hub },
    { type: 'whiteboard', title: 'Roadmap', brief: 'A roadmap for Q3', projectDirectory: null, sessionId: null, from: 'chip' },
  );
  assert.equal(((await store.summary(slug)) as KnownArtifactSummary).pending, true);
});
