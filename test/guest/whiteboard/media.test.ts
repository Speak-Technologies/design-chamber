// The guest side of whiteboard media (documentation/specs/phase-4-whiteboard-technical.md AD-12, §5 rows 4 to 14):
// - the fake media routes answer as the real service does: one script of uploads, reads, the list, previews, posters,
//   clean-up with Undo and copy runs through the same client against both, and the answers must be equal;
// - the media cache reads in 4 MB chunks, shares one read, reads again when the file changes mid-read, types the blob
//   by its bytes, and evicts least recently used entries over its budget, never a held one;
// - the upload queue sends chunks with progress, keeps at most 4 files open, cancels (deleting the service's upload),
//   retries a chunk that got no answer, and retries a failed task from the start.
// Mutations that must turn it red: the fake reuses by name instead of sha; the cache skips the sha check between
// chunks; the queue lets a 5th upload open.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import { createFakeService } from '../../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError, type ServiceClient } from '../../../src/guest/service-client.ts';
import { createMediaCache, createUploadQueue, isDecodablePicture, putPoster, type UploadFile } from '../../../src/guest/whiteboard/media-cache.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { MEDIA_READ_CHUNK_BYTES, MEDIA_UPLOADS_OPEN_MAX } from '../../../src/shared/limits.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerWhiteboardMediaRoutes } from '../../../src/service/routes/whiteboard-media.ts';
import { gif, mp4, png } from '../../shared/board/media-fixtures.ts';
import { ARTIFACT, setupBoard, sha256, SLUG } from '../../service/whiteboard/board-fixtures.ts';

const TOKEN = 'media-guest-token-0123456789abcdef';
const BOARD = `${JSON.stringify({
  schema: 'design-chamber/board@1',
  pages: [{ id: 'pg_1', title: 'Ideas', items: [{ id: 'im_1', type: 'image', x: 0, y: 0, w: 400, h: 300, src: 'assets/board shot.png' }] }],
})}\n`;
const WEBP = new Uint8Array([...Buffer.from('RIFF'), 22, 0, 0, 0, ...Buffer.from('WEBPVP8L'), 10, 0, 0, 0, 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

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

const fakeClient = () => {
  const service = createFakeService();
  service.whiteboards.boards.set(SLUG, BOARD);
  service.whiteboards.boards.set('moodboard', BOARD);
  return { service, client: createServiceClient({ serviceRequest: (request) => service.handle(request) }) };
};

/** One answer, with what differs by run (ids) taken out; an error as its code and sentence. */
const outcome = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    const answer = await run();
    return JSON.parse(JSON.stringify(answer, (key, value: unknown) => (key === 'uploadId' || key === 'undoId' ? '<id>' : value))) as unknown;
  } catch (error) {
    return error instanceof ServiceError ? { error: error.code, message: error.message } : { thrown: String(error) };
  }
};

/** The same script for both services. */
const script = async (client: ServiceClient): Promise<unknown[]> => {
  const out: unknown[] = [];
  const at = { params: { slug: SLUG } };
  const upload = async (bytes: Uint8Array, name: string, slug = SLUG): Promise<unknown> => {
    const queue = createUploadQueue(client);
    queue.add(slug, [fileOf(bytes, name)]);
    await queue.idle();
    const [task] = queue.tasks();
    return { state: task?.state, asset: task?.asset, message: task?.message };
  };
  const shot = png(800, 600, { tail: 'p'.repeat(150_000) });
  out.push(await upload(shot, 'board shot.png'));
  out.push(await upload(shot, 'again.png'));
  out.push(await upload(png(4, 4), 'photo.jpg'));
  out.push(await upload(png(5, 5), 'Board Shot.PNG'));
  out.push(await upload(new TextEncoder().encode('<html><script>alert(1)</script></html>'), 'x.png'));
  out.push(await upload(mp4({ seconds: 3 }), 'clip.mp4'));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media-uploads', { ...at, body: { name: 'photo.heic', bytes: 10 } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media-uploads', { ...at, body: { name: 'a.png', bytes: 0 } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media-uploads', { ...at, body: { name: 'a.png', bytes: 5, extra: 1 } as never })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media-uploads', { ...at, body: { name: 'big.mp4', bytes: 101 * 1024 * 1024 } })));
  const read = (rel: string, offset: number, length: number) => outcome(() => client.call('GET /whiteboards/:slug/media', { ...at, query: { rel, offset: String(offset), length: String(length) } }));
  out.push(await read('assets/photo.png', 0, 1024));
  out.push(await read('assets/photo.png', 1_000_000, 10));
  out.push(await read('assets/../board.json', 0, 10));
  out.push(await read('assets/photo.png', 0, MEDIA_READ_CHUNK_BYTES + 1));
  out.push(await read('assets/none.png', 0, 10));
  const list = (await outcome(() => client.call('GET /whiteboards/:slug/media/list', at))) as { files?: { rel: string }[] };
  list.files?.sort((a, b) => a.rel.localeCompare(b.rel));
  out.push(list);
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media/preview', { ...at, query: { rel: 'assets/photo.png', size: '512' } })));
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media/preview', { ...at, query: { rel: 'assets/photo.png', size: '100' } })));
  const clipSha = sha256(mp4({ seconds: 3 }));
  out.push(await outcome(() => putPoster(client, SLUG, 'assets/clip.mp4', clipSha, WEBP)));
  out.push(await outcome(() => putPoster(client, SLUG, 'assets/clip.mp4', 'b'.repeat(64), WEBP)));
  out.push(await outcome(() => putPoster(client, SLUG, 'assets/clip.mp4', clipSha, new TextEncoder().encode('<svg onload=alert(1)>'))));
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media/preview', { ...at, query: { rel: 'assets/clip.mp4', size: '512' } })));
  const cleaned = await client.call('POST /whiteboards/:slug/media/clean', { ...at, body: { rels: ['assets/photo.png', 'assets/board shot.png', 'assets/none.png'] } });
  out.push({ moved: cleaned.moved });
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media', { ...at, query: { rel: 'assets/photo.png', offset: '0', length: '10' } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/clean/undo', { ...at, body: { undoId: cleaned.undoId } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/clean/undo', { ...at, body: { undoId: cleaned.undoId } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/clean', { ...at, body: { rels: ['assets/../x.png'] } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/copy', { params: { slug: 'moodboard' }, body: { fromSlug: SLUG, rels: ['assets/board shot.png', 'assets/clip.mp4', 'assets/none.png'] } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/copy', { params: { slug: 'moodboard' }, body: { fromSlug: SLUG, rels: ['assets/board shot.png'] } })));
  // QA round 1: a name in another case is another file (as on Linux), a source board that isn't there, a size that
  // isn't whole decimal digits.
  out.push(await read('assets/PHOTO.png', 0, 10));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/copy', { params: { slug: 'moodboard' }, body: { fromSlug: 'nope', rels: ['assets/photo.png'] } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media/copy', { params: { slug: 'moodboard' }, body: { fromSlug: 'Bad Slug', rels: ['assets/photo.png'] } })));
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media/preview', { ...at, query: { rel: 'assets/photo.png', size: '512.0' } })));
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media/preview', { ...at, query: { rel: 'assets/photo.png', size: '0x200' } })));
  out.push(await outcome(() => client.call('GET /whiteboards/:slug/media/list', { params: { slug: 'nope' } })));
  out.push(await outcome(() => client.call('POST /whiteboards/:slug/media-uploads/:uploadId/finish', { params: { slug: SLUG, uploadId: 'mu_abcdefghijklmnopqrst' } })));
  out.push(await outcome(() => client.call('DELETE /whiteboards/:slug/media-uploads/:uploadId', { params: { slug: SLUG, uploadId: 'mu_abcdefghijklmnopqrst' } })));
  return out;
};

test('the fake media routes answer as the service does, step for step', async (t) => {
  assert.ok(parseBoard(BOARD).ok);
  const real = await script(await realClient(t));
  const fake = await script(fakeClient().client);
  assert.equal(real.length, fake.length);
  for (const [index, answer] of real.entries()) assert.deepEqual(fake[index], answer, `step ${index}`);
  // The script reached what it means to: a reuse, a renamed type, a refusal, a poster served.
  assert.equal((real[1] as { asset: { reused: boolean } }).asset.reused, true);
  assert.equal((real[2] as { asset: { rel: string } }).asset.rel, 'assets/photo.png');
  assert.equal((real[3] as { asset: { rel: string } }).asset.rel, 'assets/Board Shot-2.png');
  assert.equal((real[4] as { state: string }).state, 'refused');
  assert.equal((real[21] as { state: string }).state, 'ready');
});

// ---- the cache ----

const cacheRig = () => {
  const { service, client } = fakeClient();
  const reads: string[] = [];
  const counting: Pick<ServiceClient, 'call'> = {
    call: ((key: string, ...args: unknown[]) => {
      if (key === 'GET /whiteboards/:slug/media') reads.push((args[0] as { query: { offset: string } }).query.offset);
      return (client.call as (key: string, ...rest: unknown[]) => Promise<unknown>)(key, ...args);
    }) as ServiceClient['call'],
  };
  const urls = { made: 0, revoked: [] as string[] };
  const options = { createUrl: () => `blob:fake/${(urls.made += 1)}`, revokeUrl: (url: string) => void urls.revoked.push(url) };
  return { service, client, counting, reads, urls, options };
};

test('cache: a 5 MB picture is read in 4 MB chunks into a blob URL typed by its bytes; two loads share one read', async () => {
  const { service, counting, reads, urls, options } = cacheRig();
  const big = png(1000, 800, { tail: 'q'.repeat(5 * 1024 * 1024) });
  service.whiteboards.media.agentAdd(SLUG, 'assets/big.jpg', big);
  const cache = createMediaCache(counting, options);
  const [one, two] = await Promise.all([cache.load(SLUG, 'assets/big.jpg'), cache.load(SLUG, 'assets/big.jpg')]);
  assert.deepEqual(reads, ['0', String(MEDIA_READ_CHUNK_BYTES)], 'two chunks, read once');
  assert.equal(one.url, two.url);
  assert.equal(one.mime, 'image/png', 'the bytes decide, not the name');
  assert.equal(one.bytes, big.length);
  assert.equal(one.sha, sha256(big));
  assert.equal(urls.made, 1);
  assert.equal(cache.bytes, big.length);
  await assert.rejects(cache.load(SLUG, '../board.json'), (error) => error instanceof ServiceError && error.code === 'bad-request');
  await assert.rejects(cache.load(SLUG, 'assets/gone.png'), (error) => error instanceof ServiceError && error.code === 'not-found');
});

test('cache: a file that changes between chunks is read again from the start', async () => {
  const { service, client, options } = cacheRig();
  const before = png(900, 700, { tail: 'a'.repeat(5 * 1024 * 1024) });
  const after = png(900, 700, { tail: 'b'.repeat(5 * 1024 * 1024) });
  service.whiteboards.media.agentAdd(SLUG, 'assets/live.png', before);
  let reads = 0;
  const swapping: Pick<ServiceClient, 'call'> = {
    call: (async (key: string, ...args: unknown[]) => {
      const answer = await (client.call as (key: string, ...rest: unknown[]) => Promise<unknown>)(key, ...args);
      if (key === 'GET /whiteboards/:slug/media' && (reads += 1) === 1) service.whiteboards.media.agentAdd(SLUG, 'assets/live.png', after);
      return answer;
    }) as ServiceClient['call'],
  };
  const handle = await createMediaCache(swapping, options).load(SLUG, 'assets/live.png');
  assert.equal(handle.sha, sha256(after));
  assert.equal(reads, 4, 'first try: 2 chunks (the second refused by its sha), then 2 again');
});

test('cache: least recently used out over the budget, never a held entry; clear revokes everything', async () => {
  const { service, counting, urls, options } = cacheRig();
  const files = [1, 2, 3].map((n) => png(10 + n, 10, { tail: String(n).repeat(1000) }));
  files.forEach((bytes, n) => service.whiteboards.media.agentAdd(SLUG, `assets/p${n}.png`, bytes));
  // Room for one: every entry past it goes as soon as nothing holds it, oldest first.
  const cache = createMediaCache(counting, { ...options, budgetBytes: (files[0]?.length ?? 0) + 10 });
  const a = await cache.load(SLUG, 'assets/p0.png');
  const b = await cache.load(SLUG, 'assets/p1.png');
  assert.equal(urls.revoked.length, 0, 'both held: over the budget, nothing goes');
  b.release();
  assert.deepEqual(urls.revoked, [b.url], 'p0 is held, so p1 goes');
  const c = await cache.load(SLUG, 'assets/p2.png');
  a.release();
  a.release();
  assert.deepEqual(urls.revoked, [b.url, a.url], 'released and over budget: out');
  const again = await cache.load(SLUG, 'assets/p0.png');
  assert.notEqual(again.url, a.url, 'an evicted file is read again into a new URL');
  cache.clear();
  assert.ok(urls.revoked.includes(c.url));
  assert.equal(cache.bytes, 0);
});

test('cache: bytes that are not a picture or video never become a URL', async () => {
  const { counting, options, service } = cacheRig();
  service.whiteboards.media.agentAdd(SLUG, 'assets/evil.png', new TextEncoder().encode('<html><script>alert(1)</script></html>'));
  await assert.rejects(createMediaCache(counting, options).load(SLUG, 'assets/evil.png'), (error) => error instanceof ServiceError && error.code === 'invalid');
});

// ---- the upload queue ----

test('queue: progress to done, the asset named; at most 4 files open at once; a heic is refused before sending', async () => {
  const { service, client } = fakeClient();
  let open = 0;
  let most = 0;
  const watching: Pick<ServiceClient, 'call'> = {
    call: (async (key: string, ...args: unknown[]) => {
      const answer = await (client.call as (key: string, ...rest: unknown[]) => Promise<unknown>)(key, ...args);
      open = service.whiteboards.media.openUploads;
      most = Math.max(most, open);
      return answer;
    }) as ServiceClient['call'],
  };
  const queue = createUploadQueue(watching);
  const seen: number[] = [];
  queue.subscribe((tasks) => {
    const first = tasks[0];
    if (first !== undefined) seen.push(first.progress);
  });
  const files = [0, 1, 2, 3, 4, 5].map((n) => fileOf(png(20 + n, 20, { tail: 'z'.repeat(100_000 + n) }), `shot ${n}.png`));
  const ids = queue.add(SLUG, [...files, fileOf(new Uint8Array(20), 'phone.heic')]);
  await queue.idle();
  const tasks = queue.tasks();
  assert.equal(ids.length, 7);
  assert.deepEqual(tasks.map((task) => task.state), ['done', 'done', 'done', 'done', 'done', 'done', 'refused']);
  assert.ok(most <= MEDIA_UPLOADS_OPEN_MAX, `${most} open at once`);
  assert.equal(tasks[0]?.asset?.rel, 'assets/shot 0.png');
  assert.ok(seen.some((value) => value > 0 && value < 1), 'progress between 0 and 1');
  assert.match(tasks[6]?.message ?? '', /HEIC|heic/);
  queue.clearFinished();
  assert.equal(queue.tasks().length, 0);
});

test('queue: cancel deletes the service upload; a chunk with no answer is sent again; a failed task retries from the start', async () => {
  const { service, client } = fakeClient();
  let failChunks = 0;
  const hold: { release: (() => void) | null } = { release: null };
  const flaky: Pick<ServiceClient, 'call'> = {
    call: (async (key: string, ...args: unknown[]) => {
      if (key === 'PUT /whiteboards/:slug/media-uploads/:uploadId/:index') {
        if (hold.release === null && failChunks === -1) await new Promise<void>((resolve) => (hold.release = resolve));
        if (failChunks > 0) {
          failChunks -= 1;
          throw new ServiceError('REQUEST_FAILED', 'The Design Chamber service did not answer. Try again.');
        }
      }
      return (client.call as (key: string, ...rest: unknown[]) => Promise<unknown>)(key, ...args);
    }) as ServiceClient['call'],
  };
  const queue = createUploadQueue(flaky);

  // A chunk that fails twice without an answer still lands.
  failChunks = 2;
  queue.add(SLUG, [fileOf(png(30, 30), 'retried.png')]);
  await queue.idle();
  assert.equal(queue.tasks()[0]?.state, 'done');

  // Three failures in a row fail the task; Retry sends it again from the start.
  failChunks = 3;
  const [failed] = queue.add(SLUG, [fileOf(png(31, 31), 'second.png')]);
  await queue.idle();
  assert.equal(queue.tasks()[1]?.state, 'failed');
  assert.equal(queue.tasks()[1]?.message, 'The Design Chamber service did not answer. Try again.');
  assert.equal(service.whiteboards.media.openUploads, 0, 'the failed upload was deleted');
  queue.retry(failed ?? '');
  await queue.idle();
  assert.equal(queue.tasks()[1]?.state, 'done');

  // Cancel while a chunk is in flight: the service's upload is deleted and nothing lands.
  failChunks = -1;
  const [cancelled] = queue.add(SLUG, [fileOf(png(32, 32, { tail: 'c'.repeat(100_000) }), 'cancelled.png')]);
  while (hold.release === null) await new Promise((resolve) => setImmediate(resolve));
  queue.cancel(cancelled ?? '');
  assert.equal(queue.tasks()[2]?.state, 'cancelled');
  hold.release();
  failChunks = 0;
  await queue.idle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(service.whiteboards.media.openUploads, 0);
  assert.equal(service.whiteboards.media.files.get(SLUG)?.has('assets/cancelled.png') ?? false, false);
});

test('queue: cancel while the start is on its way deletes the upload the start then made', async () => {
  const { service, client } = fakeClient();
  const held: (() => void)[] = [];
  const slowStart: Pick<ServiceClient, 'call'> = {
    call: (async (key: string, ...args: unknown[]) => {
      const answer = await (client.call as (key: string, ...rest: unknown[]) => Promise<unknown>)(key, ...args);
      if (key === 'POST /whiteboards/:slug/media-uploads') await new Promise<void>((resolve) => held.push(resolve));
      return answer;
    }) as ServiceClient['call'],
  };
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const queue = createUploadQueue(slowStart);
  const ids = queue.add(SLUG, [0, 1, 2, 3].map((n) => fileOf(png(40 + n, 40), `late ${n}.png`)));
  for (let n = 0; n < 50 && held.length < 4; n += 1) await tick();
  assert.equal(held.length, 4);
  assert.equal(service.whiteboards.media.openUploads, 4, 'the service made all four');
  for (const id of ids) queue.cancel(id);
  // Each start answers after its cancel.
  for (const release of held) release();
  await queue.idle();
  for (let n = 0; n < 20 && service.whiteboards.media.openUploads > 0; n += 1) await tick();
  assert.equal(service.whiteboards.media.openUploads, 0, 'no slot is held for 30 minutes');
  assert.deepEqual(queue.tasks().map((task) => task.state), ['cancelled', 'cancelled', 'cancelled', 'cancelled']);
});

test('a dropped or pasted file is decoded for its size only when its bytes are a picture the board keeps', async () => {
  const file = (bytes: Uint8Array, name: string): UploadFile => Object.assign(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/gif' }), { name });
  assert.equal(await isDecodablePicture(file(gif(10, 10), 'ok.gif')), true);
  assert.equal(await isDecodablePicture(file(png(10, 10), 'ok.gif')), true);
  // A 1x1 screen with a 65,535 px first frame.
  const bomb = Uint8Array.from([...new TextEncoder().encode('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 255, 255, 255, 255, 0, 2, 1, 0, 0, 0x3b]);
  assert.equal(await isDecodablePicture(file(bomb, 'bomb.gif')), false);
  assert.equal(await isDecodablePicture(file(mp4(), 'clip.gif')), false);
  const gone = { name: 'gone.gif', size: 100, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) } as unknown as UploadFile;
  assert.equal(await isDecodablePicture(gone), false);
});
