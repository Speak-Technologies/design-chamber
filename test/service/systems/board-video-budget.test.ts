// KI-134: the board carries its videos inside its one document (RENDER_DOC_MAX_BYTES) next to fonts and
// logos, so one video at its 32 MB cap can take a board with about 15 MB of logos over. The board then
// draws once more with no video played: each video card says VIDEO_OVER_BUDGET_SENTENCE and the board shows,
// instead of the whole board answering 413 with a sentence that never names the video.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import type { RenderMeta } from '../../../src/shared/api.ts';
import { SYSTEM_BOARD_VIDEO_BYTES_MAX } from '../../../src/shared/limits.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemBoardRoutes } from '../../../src/service/routes/system-board.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { VIDEO_OVER_BUDGET_SENTENCE } from '../../../src/service/systems/board-html.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'board-video-budget-token-0123456789';
const MB = 1024 * 1024;
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MP4_HEAD = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.from([0, 0, 2, 0]), Buffer.from('isomiso2', 'latin1')]);
const padded = (head: Buffer, size: number): Buffer => Buffer.concat([head, Buffer.alloc(size - head.length, 7)]);

const serve = async (t: TestContext, videoBytes: number) => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({
    root: tmp.root,
    overrides: { designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } },
  });
  t.after(() => ctx.dispose());
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerSystemsRoutes(router, ctx);
  registerSystemBoardRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (url: string, body?: unknown): Promise<{ status: number; text: string }> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, text: await answer.text() };
  };
  assert.equal((await call('/systems', { name: 'Acme', brand: true })).status, 200);
  const write = (rel: string, content: string | Uint8Array): Promise<string> => tmp.write(`_systems/acme/${rel}`, content);
  // About 15 MB of logos (two 7.5 MB pictures, each under the 10 MB picture cap) and one video at its cap.
  await write('assets/logos/one.png', padded(PNG_HEAD, Math.floor(7.5 * MB)));
  await write('assets/logos/two.png', padded(PNG_HEAD, Math.floor(7.5 * MB)));
  await write('assets/media/launch.mp4', padded(MP4_HEAD, videoBytes));
  const systemJson = {
    logos: [
      { file: 'assets/logos/one.png', variant: 'primary' },
      { file: 'assets/logos/two.png', variant: 'mark' },
    ],
    assetGroups: [
      { id: 'logos', name: 'Logos', tile: 'm', items: ['assets/logos/one.png', 'assets/logos/two.png'] },
      { id: 'clips', name: 'Clips', tile: 'l', items: ['assets/media/launch.mp4'] },
    ],
  };
  await write('system.json', `${JSON.stringify(systemJson)}\n`);
  return { call };
};

test('one video at its 32 MB cap next to 15 MB of logos: the board shows, the video card says why it is not played', { timeout: 120_000 }, async (t) => {
  const { call } = await serve(t, SYSTEM_BOARD_VIDEO_BYTES_MAX);
  const answer = await call('/systems/acme/board');
  assert.equal(answer.status, 200, answer.text.slice(0, 300));
  const meta = JSON.parse(answer.text) as RenderMeta;
  let html = '';
  for (let n = 0; n < meta.chunks; n += 1) {
    const chunk = await call(`/systems/acme/board/chunk?key=${meta.key}&n=${n}`);
    assert.equal(chunk.status, 200);
    html += chunk.text;
  }
  assert.ok(html.includes(VIDEO_OVER_BUDGET_SENTENCE), 'the video card names why it is not played');
  assert.ok(!html.includes('<video class="dc-video"'), 'no video element is left on the board');
  assert.ok(!html.includes('data:video/mp4'), 'the video is not inlined');
  assert.ok(html.includes('data:image/png;base64,'), 'the logos still show');
  // Asked again, the same board comes from the cache (the key the first draw computed).
  const again = JSON.parse((await call('/systems/acme/board')).text) as RenderMeta;
  assert.equal(again.key, meta.key);
});

test('a small video next to the same logos still plays', { timeout: 120_000 }, async (t) => {
  const { call } = await serve(t, 1 * MB);
  const answer = await call('/systems/acme/board');
  assert.equal(answer.status, 200, answer.text.slice(0, 300));
  const meta = JSON.parse(answer.text) as RenderMeta;
  let html = '';
  for (let n = 0; n < meta.chunks; n += 1) html += (await call(`/systems/acme/board/chunk?key=${meta.key}&n=${n}`)).text;
  assert.ok(html.includes('<video class="dc-video" src="data:video/mp4;base64,'), 'the video plays');
  assert.ok(!html.includes(VIDEO_OVER_BUDGET_SENTENCE));
});
