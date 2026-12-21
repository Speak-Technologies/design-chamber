// Videos of unknown length through the media routes (owner decision, WB spec "Limits"): the fake service the harness
// uses accepts and refuses exactly what the real one does, step for step: a MediaRecorder WebM and MP4 (accepted,
// `seconds: null` in the answer and the list), a 5 second clip (accepted, its length kept), an 11 minute one and
// garbage called .webm (refused with their sentences), a start over 100 MB (refused before any byte), then the
// recording read back, listed and copied to another board; last, a real Chrome video/mp4 recording (VP9 in MP4).
// Mutation that must turn it red: the fake answers an unknown length as 0 (or drops it), or refuses it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import { createFakeService } from '../../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError, type ServiceClient } from '../../../src/guest/service-client.ts';
import { createUploadQueue, type UploadFile } from '../../../src/guest/whiteboard/media-cache.ts';
import { BOARD_VIDEO_BYTES_MAX } from '../../../src/shared/limits.ts';
import { mediaSentences } from '../../../src/shared/board/media-sniff.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerWhiteboardMediaRoutes } from '../../../src/service/routes/whiteboard-media.ts';
import { mp4, recordedWebm, webm } from '../../shared/board/media-fixtures.ts';
import { ARTIFACT, setupBoard, SLUG } from '../../service/whiteboard/board-fixtures.ts';

const TOKEN = 'media-length-token-0123456789abcdef';
const BOARD = `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items: [] }] })}\n`;

const fileOf = (bytes: Uint8Array, name: string): UploadFile => Object.assign(new Blob([bytes as Uint8Array<ArrayBuffer>]), { name });

const realClient = async (t: TestContext): Promise<ServiceClient> => {
  const rig = await setupBoard(t, { board: BOARD });
  await rig.tmp.writeDesign('moodboard', { 'artifact.json': { ...ARTIFACT, title: 'Mood' } });
  await rig.tmp.write('moodboard/board.json', BOARD);
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerWhiteboardMediaRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return createServiceClient({
    serviceRequest: async (request: GuestRequest): Promise<GuestRequestResult> => {
      const url = new URL(`http://127.0.0.1:${port}${request.path}`);
      for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
      const answer = await fetch(url, { method: request.method, headers: { authorization: `Bearer ${TOKEN}` }, ...(request.body === undefined ? {} : { body: request.body }) });
      return { status: answer.status, body: await answer.text() };
    },
  });
};

const fakeClient = (): ServiceClient => {
  const service = createFakeService();
  service.whiteboards.boards.set(SLUG, BOARD);
  service.whiteboards.boards.set('moodboard', BOARD);
  return createServiceClient({ serviceRequest: (request) => service.handle(request) });
};

const outcome = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    const answer = await run();
    return JSON.parse(JSON.stringify(answer, (key, value: unknown) => (key === 'uploadId' || key === 'undoId' ? '<id>' : value))) as unknown;
  } catch (error) {
    return error instanceof ServiceError ? { error: error.code, message: error.message } : { thrown: String(error) };
  }
};

const script = async (client: ServiceClient): Promise<unknown[]> => {
  const out: unknown[] = [];
  const at = { params: { slug: SLUG } };
  const upload = async (bytes: Uint8Array, name: string): Promise<unknown> => {
    const queue = createUploadQueue(client);
    queue.add(SLUG, [fileOf(bytes, name)]);
    await queue.idle();
    const [task] = queue.tasks();
    return { state: task?.state, asset: task?.asset, message: task?.message };
  };
  out.push(await upload(recordedWebm(), 'Recording.webm'));
  out.push(await upload(mp4({ headerLength: 'zero', fragmented: { mehdSeconds: null } }), 'Recording.mp4'));
  out.push(await upload(webm({ seconds: 5 }), 'five.webm'));
  out.push(await upload(mp4({ seconds: 660 }), 'long.mp4'));
  out.push(await upload(new Uint8Array(4096).map((_, i) => (i * 7919) % 251), 'garbage.webm'));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media-uploads', { ...at, body: { name: 'big.webm', bytes: BOARD_VIDEO_BYTES_MAX + 1 } })));
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media', { ...at, query: { rel: 'assets/Recording.webm', offset: '0', length: '64' } })));
  const list = (await outcome(() => client.call('GET /whiteboards/:slug/media/list', at))) as { files?: { rel: string }[] };
  list.files?.sort((a, b) => a.rel.localeCompare(b.rel));
  out.push(list);
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/copy', { params: { slug: 'moodboard' }, body: { fromSlug: SLUG, rels: ['assets/Recording.webm', 'assets/Recording.mp4'] } })));
  // Chrome 159's own video/mp4 recording (VP9 in MP4), a real file.
  out.push(await upload(new Uint8Array(readFileSync(path.resolve(import.meta.dirname, '../../fixtures/media/chrome-recording-vp09.mp4'))), 'Screen Recording.mp4'));
  return out;
};

test('the fake media routes accept and refuse videos of unknown length as the service does', async (t) => {
  const real = await script(await realClient(t));
  const fake = await script(fakeClient());
  assert.equal(real.length, fake.length);
  for (const [index, answer] of real.entries()) assert.deepEqual(fake[index], answer, `step ${index}`);
  // The script reached what it means to.
  type Task = { state: string; asset?: { rel: string; seconds: number | null }; message?: string };
  const task = (n: number) => real[n] as Task;
  assert.deepEqual([task(0).state, task(0).asset?.rel, task(0).asset?.seconds], ['done', 'assets/Recording.webm', null]);
  assert.deepEqual([task(1).state, task(1).asset?.seconds], ['done', null]);
  assert.deepEqual([task(2).state, task(2).asset?.seconds], ['done', 5]);
  assert.deepEqual([task(3).state, task(3).message], ['refused', mediaSentences.tooLong('long.mp4', 660)]);
  assert.deepEqual([task(4).state, task(4).message], ['refused', mediaSentences.notMedia('garbage.webm')]);
  assert.deepEqual(real[5], { error: 'invalid', message: mediaSentences.videoBytes('big.webm') });
  assert.ok(typeof (real[6] as { data?: string }).data === 'string', 'the recording reads back');
  const files = (real[7] as { files: { rel: string; seconds: number | null }[] }).files;
  assert.deepEqual(files.map((file) => [file.rel, file.seconds]), [['assets/five.webm', 5], ['assets/Recording.mp4', null], ['assets/Recording.webm', null]]);
  const copied = real[8] as { answers?: { asset: { seconds: number | null } | null }[] };
  assert.deepEqual([task(9).state, task(9).asset?.seconds, (task(9).asset as { codec?: string } | undefined)?.codec], ['done', null, 'vp09']);
  assert.ok(JSON.stringify(copied).includes('"seconds":null') && !/NaN|Infinity/.test(JSON.stringify(real)), JSON.stringify(copied));
});
