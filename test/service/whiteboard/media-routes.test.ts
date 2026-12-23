// The whiteboard media routes through the real router (documentation/specs/phase-4-whiteboard-technical.md §5 rows 4 to
// 14): an upload end to end over HTTP, reads with hostile rels in the query, the list, previews and posters, clean-up
// with Undo, and copy from another board (a design as the source is refused). The token and the guard for every media
// route are also in test/service/p4-stub-routes.test.ts; here each is checked once more with a real body.
// Mutation that must turn it red: drop `assertWhiteboard` on the copy's source.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { MediaAddResponse, MediaChunkResponse, MediaCleanResponse, MediaCopyResponse, MediaListResponse, MediaPreviewResponse, MediaUploadStartResponse } from '../../../src/shared/api.ts';
import { MEDIA_UPLOAD_CHUNK_BYTES } from '../../../src/shared/limits.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerWhiteboardMediaRoutes, startupSweepOf } from '../../../src/service/routes/whiteboard-media.ts';
import { NOT_A_WHITEBOARD_MESSAGE } from '../../../src/service/routes/whiteboards.ts';
import { POSTER_REFUSED_MESSAGE, POSTER_STALE_MESSAGE } from '../../../src/service/whiteboard/media/previews.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { MEDIA_FOLDER_MESSAGE } from '../../../src/shared/board/media-messages.ts';
import { linkTo } from '../../helpers/tmp-root.ts';
import { mp4, png } from '../../shared/board/media-fixtures.ts';
import { ARTIFACT, BOARD_TEXT, setupBoard, sha256, SLUG } from './board-fixtures.ts';

const TOKEN = 'media-routes-token-0123456789abcdef';

const serve = async (t: TestContext) => {
  const rig = await setupBoard(t);
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerWhiteboardMediaRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async <T = unknown>(method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await answer.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = null;
    }
    return { status: answer.status, text, json: json as T };
  };
  const upload = async (bytes: Uint8Array, name: string, slug = SLUG): Promise<MediaAddResponse> => {
    const start = await call<MediaUploadStartResponse>('POST', `/whiteboards/${slug}/media-uploads`, { name, bytes: bytes.length });
    assert.equal(start.status, 200, start.text);
    assert.equal(start.json.chunkBytes, MEDIA_UPLOAD_CHUNK_BYTES);
    // Up to 4 at once, as the guest sends them.
    const indexes = [...Array(start.json.chunks).keys()];
    for (let n = 0; n < indexes.length; n += 4) {
      await Promise.all(
        indexes.slice(n, n + 4).map(async (index) => {
          const part = bytes.subarray(index * start.json.chunkBytes, (index + 1) * start.json.chunkBytes);
          const answer = await call('PUT', `/whiteboards/${slug}/media-uploads/${start.json.uploadId}/${index}`, { data: Buffer.from(part).toString('base64') });
          assert.equal(answer.status, 200, answer.text);
        }),
      );
    }
    const finish = await call<MediaAddResponse>('POST', `/whiteboards/${slug}/media-uploads/${start.json.uploadId}/finish`);
    assert.equal(finish.status, 200, finish.text);
    return finish.json;
  };
  // A second board, a canvas and a page beside it.
  await rig.tmp.writeDesign('moodboard', { 'artifact.json': { ...ARTIFACT, title: 'Mood' } });
  await rig.tmp.write('moodboard/board.json', BOARD_TEXT);
  await rig.tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await rig.tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  await rig.tmp.write('shop/assets/logo.png', Buffer.from(png(2, 2)));
  return { rig, call, upload };
};

test('media routes: a picture over 100 KB uploads in chunks over HTTP and reads back the same', async (t) => {
  const { call, upload } = await serve(t);
  const bytes = png(800, 600, { tail: 'p'.repeat(150_000) });
  const added = await upload(bytes, 'board shot.png');
  assert.equal(added.asset?.rel, 'assets/board shot.png');
  const read = await call<MediaChunkResponse>('GET', `/whiteboards/${SLUG}/media?${new URLSearchParams({ rel: 'assets/board shot.png', offset: '0', length: String(4 * 1024 * 1024) })}`);
  assert.equal(read.status, 200, read.text);
  assert.deepEqual(Buffer.from(read.json.data, 'base64'), Buffer.from(bytes));
  assert.equal(read.json.sha, sha256(bytes));
});

test('media routes: every one refuses a missing or wrong token, and the guard refuses a canvas', async (t) => {
  const { call } = await serve(t);
  const urls: [string, string, unknown?][] = [
    ['POST', `/whiteboards/${SLUG}/media-uploads`, { name: 'a.png', bytes: 10 }],
    ['PUT', `/whiteboards/${SLUG}/media-uploads/mu_abcdefghijklmnop/0`, { data: 'AAAA' }],
    ['POST', `/whiteboards/${SLUG}/media-uploads/mu_abcdefghijklmnop/finish`],
    ['DELETE', `/whiteboards/${SLUG}/media-uploads/mu_abcdefghijklmnop`],
    ['GET', `/whiteboards/${SLUG}/media?rel=assets%2Fa.png&offset=0&length=10`],
    ['GET', `/whiteboards/${SLUG}/media/list`],
    ['GET', `/whiteboards/${SLUG}/media/preview?rel=assets%2Fa.png&size=512`],
    ['PUT', `/whiteboards/${SLUG}/media/poster`, { rel: 'assets/a.mp4', sha: 'a'.repeat(64), data: '' }],
    ['POST', `/whiteboards/${SLUG}/media/clean`, { rels: ['assets/a.png'] }],
    ['POST', `/whiteboards/${SLUG}/media/clean/undo`, { undoId: 'mc_abcdefghijkl' }],
    ['POST', `/whiteboards/${SLUG}/media/copy`, { fromSlug: 'moodboard', rels: ['assets/a.png'] }],
  ];
  for (const [method, url, body] of urls) {
    for (const token of [null, 'wrong']) assert.equal((await call(method, url, body, token)).status, 401, `${method} ${url}`);
    const canvas = await call(method, url.replace(`/${SLUG}/`, '/shop/'), body);
    assert.equal(canvas.status, 409, `${method} ${url} on a canvas`);
    assert.deepEqual(canvas.json, { error: 'conflict', message: NOT_A_WHITEBOARD_MESSAGE });
  }
});

test('media routes: hostile rels in the query never reach a file outside assets/', async (t) => {
  const { rig, call } = await serve(t);
  await writeFile(path.join(rig.tmp.root, 'secret.png'), Buffer.from(png(1, 1)));
  for (const rel of ['../secret.png', 'assets/../../secret.png', 'assets/..%2F..%2Fsecret.png', 'board.json', 'assets\\..\\board.json', '/etc/passwd', 'C:\\x.png', 'assets/con.png', 'assets/x.png.', 'assets/x.png ', 'assets/\u202egnp.exe', '.chamber/media-staging/mu_x.part', 'assets/a\u0000.png']) {
    for (const route of ['media', 'media/preview']) {
      const query = new URLSearchParams({ rel, offset: '0', length: '10', size: '512' });
      const answer = await call('GET', `/whiteboards/${SLUG}/${route}?${query}`);
      assert.equal(answer.status, 400, `${route} ${JSON.stringify(rel)}: ${answer.text}`);
    }
  }
  const outside = await call('POST', `/whiteboards/${SLUG}/media/clean`, { rels: ['../board.json'] });
  assert.equal(outside.status, 400);
  assert.ok((await readFile(rig.file, 'utf8')).length > 0);
});

test('media routes: list, clean-up and Undo over HTTP', async (t) => {
  const { rig, call, upload } = await serve(t);
  await upload(png(5, 5), 'spare.png');
  const list = await call<MediaListResponse>('GET', `/whiteboards/${SLUG}/media/list`);
  assert.deepEqual(list.json.files.map((file) => [file.rel, file.used]), [['assets/spare.png', false]]);
  const cleaned = await call<MediaCleanResponse>('POST', `/whiteboards/${SLUG}/media/clean`, { rels: ['assets/spare.png'] });
  assert.equal(cleaned.json.moved, 1);
  assert.deepEqual(await readdir(path.join(rig.dir, 'assets')), []);
  const trash = await readdir(path.join(rig.tmp.root, '.trash'));
  assert.equal(trash.length, 1);
  assert.match(trash[0] ?? '', /^ideas-media-/);
  assert.equal((await call('POST', `/whiteboards/${SLUG}/media/clean/undo`, { undoId: cleaned.json.undoId })).status, 200);
  assert.deepEqual(await readdir(path.join(rig.dir, 'assets')), ['spare.png']);
});

test('media routes: clean-up and its Undo work when the designs folder is reached through a link', async (t) => {
  const { rig, call, upload } = await serve(t);
  await upload(png(10, 10), 'spare.png');
  await rig.ctx.settings.update({ root: await linkTo(t, rig.tmp.root) });
  const cleaned = await call<MediaCleanResponse>('POST', `/whiteboards/${SLUG}/media/clean`, { rels: ['assets/spare.png'] });
  assert.equal(cleaned.json.moved, 1, cleaned.text);
  assert.equal((await call('POST', `/whiteboards/${SLUG}/media/clean/undo`, { undoId: cleaned.json.undoId })).status, 200);
  assert.deepEqual(await readdir(path.join(rig.dir, 'assets')), ['spare.png']);
});

test('media routes: copy from another board; a canvas as the source is refused', async (t) => {
  const { rig, call, upload } = await serve(t);
  const bytes = png(12, 12);
  await upload(bytes, 'shared.png', 'moodboard');
  const copied = await call<MediaCopyResponse>('POST', `/whiteboards/${SLUG}/media/copy`, { fromSlug: 'moodboard', rels: ['assets/shared.png', 'assets/missing.png'] });
  assert.equal(copied.status, 200, copied.text);
  assert.equal(copied.json[0]?.asset?.rel, 'assets/shared.png');
  assert.equal(copied.json[0]?.asset?.sha, sha256(bytes));
  assert.equal(copied.json[1]?.asset, null);
  assert.match(copied.json[1]?.refused?.reason ?? '', /isn't in this board any more/);
  assert.deepEqual(await readFile(path.join(rig.dir, 'assets', 'shared.png')), Buffer.from(bytes));
  const fromCanvas = await call('POST', `/whiteboards/${SLUG}/media/copy`, { fromSlug: 'shop', rels: ['assets/logo.png'] });
  assert.equal(fromCanvas.status, 409);
  const fromOutside = await call('POST', `/whiteboards/${SLUG}/media/copy`, { fromSlug: '..', rels: ['assets/logo.png'] });
  assert.ok(fromOutside.status === 400 || fromOutside.status === 404);
  // Nothing of the staging is left behind.
  assert.deepEqual(await readdir(path.join(rig.dir, '.chamber', 'media-staging')), []);
});

test('media routes: a copy answers every file, a link or a folder among them refused on its own, the rest copied', async (t) => {
  const { rig, call, upload } = await serve(t);
  const first = png(13, 13);
  const last = png(14, 14);
  await upload(first, 'first.png', 'moodboard');
  await upload(last, 'last.png', 'moodboard');
  const source = path.join(rig.tmp.root, 'moodboard', 'assets');
  await symlink(path.join(source, 'first.png'), path.join(source, 'linked.png'));
  await mkdir(path.join(source, 'folder.png'));
  const copied = await call<MediaCopyResponse>('POST', `/whiteboards/${SLUG}/media/copy`, { fromSlug: 'moodboard', rels: ['assets/first.png', 'assets/linked.png', 'assets/folder.png', 'assets/last.png'] });
  assert.equal(copied.status, 200, copied.text);
  assert.deepEqual(copied.json.map((answer) => answer.asset?.rel ?? null), ['assets/first.png', null, null, 'assets/last.png']);
  assert.equal(copied.json[1]?.refused?.reason, LINK_SENTENCE);
  assert.equal(copied.json[2]?.refused?.reason, MEDIA_FOLDER_MESSAGE('assets/folder.png'));
  assert.deepEqual((await readdir(path.join(rig.dir, 'assets'))).sort(), ['first.png', 'last.png']);
  // A read of a folder says it is one.
  const read = await call<{ message: string }>('GET', `/whiteboards/moodboard/media?${new URLSearchParams({ rel: 'assets/folder.png', offset: '0', length: '10' })}`);
  assert.equal(read.status, 422, read.text);
  assert.equal(read.json.message, 'folder.png is a folder, not a picture or video.');
});

test('media routes: a preview size is whole decimal digits only', async (t) => {
  const { call, upload } = await serve(t);
  await upload(png(20, 20), 'small.png');
  for (const size of ['512.0', '0x200', '5e2', ' 512', '+512']) {
    const answer = await call('GET', `/whiteboards/${SLUG}/media/preview?${new URLSearchParams({ rel: 'assets/small.png', size })}`);
    assert.equal(answer.status, 400, `${size}: ${answer.text}`);
  }
  assert.equal((await call('GET', `/whiteboards/${SLUG}/media/preview?${new URLSearchParams({ rel: 'assets/small.png', size: '512' })}`)).status, 200);
});

test('media routes: previews answer unavailable without a maker; a poster is checked by its header, size and sha', async (t) => {
  const { rig, call, upload } = await serve(t);
  await upload(png(3000, 2000), 'wide.png');
  const preview = await call<MediaPreviewResponse>('GET', `/whiteboards/${SLUG}/media/preview?rel=assets%2Fwide.png&size=512`);
  assert.deepEqual(preview.json, { state: 'unavailable', dataUrl: null, width: 3000, height: 2000 });
  assert.equal((await call('GET', `/whiteboards/${SLUG}/media/preview?rel=assets%2Fwide.png&size=300`)).status, 400);

  const video = await upload(mp4({ seconds: 5 }), 'clip.mp4');
  const sha = video.asset?.sha ?? '';
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([22, 0, 0, 0]), Buffer.from('WEBPVP8L'), Buffer.from([10, 0, 0, 0, 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
  assert.equal(webp.length, 30);
  const bad = await call('PUT', `/whiteboards/${SLUG}/media/poster`, { rel: 'assets/clip.mp4', sha, data: Buffer.from('<svg onload=alert(1)>').toString('base64') });
  assert.deepEqual(bad.json, { error: 'invalid', message: POSTER_REFUSED_MESSAGE });
  // Over the host's request cap the router refuses it; a poster over 512 KB through an upload is refused by size.
  const big = await call('PUT', `/whiteboards/${SLUG}/media/poster`, { rel: 'assets/clip.mp4', sha, data: Buffer.alloc(600 * 1024).toString('base64') });
  assert.ok(big.status === 413 || big.status === 422, String(big.status));
  const both = await call('PUT', `/whiteboards/${SLUG}/media/poster`, { rel: 'assets/clip.mp4', sha, data: webp.toString('base64'), uploadId: 'up_abcdefghijklmnop' });
  assert.equal(both.status, 400);
  const stale = await call('PUT', `/whiteboards/${SLUG}/media/poster`, { rel: 'assets/clip.mp4', sha: 'b'.repeat(64), data: webp.toString('base64') });
  assert.deepEqual(stale.json, { error: 'stale', message: POSTER_STALE_MESSAGE });
  const ok = await call('PUT', `/whiteboards/${SLUG}/media/poster`, { rel: 'assets/clip.mp4', sha, data: webp.toString('base64') });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(await readFile(path.join(rig.dir, '.chamber', 'media-previews', `${sha}-poster.webp`)), webp);
  const poster = await call<MediaPreviewResponse>('GET', `/whiteboards/${SLUG}/media/preview?rel=assets%2Fclip.mp4&size=512`);
  assert.equal(poster.json.state, 'ready');
  assert.equal(poster.json.dataUrl, `data:image/webp;base64,${webp.toString('base64')}`);
});

test('service start: staged files a stopped service left are swept before any request; other folders, ours or a link, are left alone', async (t) => {
  const rig = await setupBoard(t);
  const leftover = 'mu_leftoverfromlastrun01.part';
  const staging = path.join(rig.dir, '.chamber', 'media-staging');
  await mkdir(staging, { recursive: true });
  await writeFile(path.join(staging, leftover), 'half a file');
  await writeFile(path.join(staging, 'notes.txt'), 'not ours');
  // A design (not a whiteboard) with the same layout is never touched.
  const designDir = await rig.tmp.writeDesign('poster', { 'design.json': { kind: 'page', title: 'Poster' }, 'index.html': '<p>hi</p>' });
  await mkdir(path.join(designDir, '.chamber', 'media-staging'), { recursive: true });
  await writeFile(path.join(designDir, '.chamber', 'media-staging', leftover), 'kept');
  // A second board whose .chamber is a link to a folder outside the root: never entered.
  const linked = await rig.tmp.writeDesign('moodboard', { 'artifact.json': { ...ARTIFACT, title: 'Mood' } });
  await rig.tmp.write('moodboard/board.json', BOARD_TEXT);
  const outside = path.join(rig.tmp.root, '..', `outside-sweep-${process.pid}-${Date.now()}`);
  await mkdir(path.join(outside, 'media-staging'), { recursive: true });
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'media-staging', leftover), 'outside');
  await symlink(outside, path.join(linked, '.chamber'));

  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerWhiteboardMediaRoutes(router, rig.ctx);
  await startupSweepOf(rig.ctx);

  assert.deepEqual(await readdir(staging), ['notes.txt']);
  assert.deepEqual(await readdir(path.join(designDir, '.chamber', 'media-staging')), [leftover]);
  assert.deepEqual(await readdir(path.join(outside, 'media-staging')), [leftover]);
});
