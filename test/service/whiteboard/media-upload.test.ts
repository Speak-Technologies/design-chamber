// Whiteboard media uploads and the assets store (documentation/specs/phase-4-whiteboard-technical.md AD-11, AD-12,
// §11, §12 item 12, §13): caps refuse before any byte; free space; positional chunks in any order, refusing an index
// past the count, a wrong size and a gap; finish sniffs and moves without replacing; a second finish answers the
// first; a TTL and restart sweep; disk full; two uploads at once; names that never replace (case folded, NFD).
// Mutations that must turn it red: accept any index; finish without the sniff; let a move replace; skip the sweep.

import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { MediaAddResponse } from '../../../src/shared/api.ts';
import { BOARD_MEDIA_BYTES_MAX, MEDIA_UPLOAD_TTL_MS } from '../../../src/shared/limits.ts';
import { ApiError } from '../../../src/service/http.ts';
import { mediaSentences } from '../../../src/service/whiteboard/media/sniff.ts';
import { isMediaName } from '../../../src/shared/board/media-rel.ts';
import { createMediaStore, mediaFileName, mediaOverBoardCapMessage, MEDIA_GONE_MESSAGE } from '../../../src/service/whiteboard/media/store.ts';
import { createMediaUploads, noSpaceMessage, STAGING_LINK_MESSAGE, UPLOAD_INCOMPLETE_MESSAGE, UPLOADS_BUSY_MESSAGE, type MediaUploadsDeps } from '../../../src/service/whiteboard/media/uploads.ts';
import { gif, jpeg, mp4, png, svg } from '../../shared/board/media-fixtures.ts';
import { setupBoard, sha256, SLUG, type BoardRig } from './board-fixtures.ts';

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const CHUNK = 999; // small chunks so a test file has several

const rigUp = async (t: TestContext, extra: Partial<MediaUploadsDeps> = {}) => {
  const rig = await setupBoard(t);
  let clock = 1_000_000;
  let ids = 0;
  const store = createMediaStore({ hub: rig.ctx.hub, selfWrites: rig.ctx.selfWrites, log: quiet, root: () => rig.tmp.root, now: () => clock });
  const uploads = createMediaUploads({ store, log: quiet, chunkBytes: CHUNK, now: () => clock, randomId: () => `mu_test${String((ids += 1)).padStart(12, '0')}`, freeBytes: async () => 10 * 1024 ** 3, ...extra });
  const board = { slug: SLUG, dir: rig.dir };
  const send = async (bytes: Uint8Array, name: string, order?: number[]): Promise<MediaAddResponse> => {
    const started = await uploads.start(board, { name, bytes: bytes.length });
    const indexes = order ?? [...Array(started.chunks).keys()];
    for (const index of indexes) {
      const part = bytes.subarray(index * CHUNK, (index + 1) * CHUNK);
      await uploads.chunk(board, started.uploadId, String(index), { data: Buffer.from(part).toString('base64') });
    }
    return uploads.finish(board, started.uploadId);
  };
  return { rig, store, uploads, board, send, tick: (ms: number) => (clock += ms) };
};

const stagingFiles = async (rig: BoardRig): Promise<string[]> => readdir(path.join(rig.dir, '.chamber', 'media-staging')).catch(() => []);
const assets = async (rig: BoardRig): Promise<string[]> => (await readdir(path.join(rig.dir, 'assets')).catch(() => [] as string[])).sort();
const rejects = async (promise: Promise<unknown>, code: string, message?: string): Promise<void> => {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ApiError, String(error));
    assert.equal(error.code, code);
    if (message !== undefined) assert.equal(error.message, message);
    return true;
  });
};

test('an upload in chunks, sent out of order, lands in assets/ under its name with its facts', async (t) => {
  const { rig, send } = await rigUp(t);
  const bytes = png(640, 480, { tail: 'x'.repeat(5000) });
  const chunks = Math.ceil(bytes.length / CHUNK);
  const answer = await send(bytes, 'Holiday photo.png', [...Array(chunks).keys()].reverse());
  assert.equal(answer.refused, null);
  assert.deepEqual(answer.asset, { rel: 'assets/Holiday photo.png', sha: sha256(bytes), bytes: bytes.length, kind: 'picture', type: 'png', width: 640, height: 480, seconds: null, codec: null, reused: false });
  assert.deepEqual(await readFile(path.join(rig.dir, 'assets', 'Holiday photo.png')), Buffer.from(bytes));
  assert.deepEqual(await stagingFiles(rig), [], 'nothing is left in staging');
  assert.ok(rig.events.some((event) => event.kind === 'files' && event.files?.includes('assets/Holiday photo.png') && event.origin === 'user'));
});

test('the bytes decide the type: a PNG called .jpg is saved as .png; HTML called .png is refused and nothing is kept', async (t) => {
  const { rig, send } = await rigUp(t);
  assert.equal((await send(png(10, 10), 'photo.jpg')).asset?.rel, 'assets/photo.png');
  const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
  const refused = await send(html, 'cat.png');
  assert.deepEqual(refused, { asset: null, refused: { name: 'cat.png', reason: mediaSentences.notMedia('cat.png') } });
  assert.deepEqual(await assets(rig), ['photo.png']);
  assert.deepEqual(await stagingFiles(rig), []);
});

test('caps refuse at start, before any byte is kept, with the limit named', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  await rejects(uploads.start(board, { name: 'big.jpg', bytes: 21 * 1024 * 1024 }), 'invalid', mediaSentences.pictureBytes('big.jpg'));
  await rejects(uploads.start(board, { name: 'big.mp4', bytes: 101 * 1024 * 1024 }), 'invalid', mediaSentences.videoBytes('big.mp4'));
  await rejects(uploads.start(board, { name: 'big.svg', bytes: 6 * 1024 * 1024 }), 'invalid', mediaSentences.svgBytes('big.svg'));
  await rejects(uploads.start(board, { name: 'IMG_1.HEIC', bytes: 1000 }), 'invalid', mediaSentences.heic('IMG_1.HEIC'));
  await rejects(uploads.start(board, { name: 'x.png', bytes: 0 }), 'bad-request');
  await rejects(uploads.start(board, { name: '', bytes: 10 }), 'bad-request');
  await rejects(uploads.start(board, { name: 'x.png', bytes: 10, type: 'image/png' }), 'bad-request');
  assert.deepEqual(await stagingFiles(rig), [], 'no staging file for a refusal');
});

test('the board cap counts what assets/ already holds', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  await mkdir(path.join(rig.dir, 'assets'));
  // A sparse file as large as the cap minus 10 bytes: what the agent already put there.
  const fat = await import('node:fs/promises').then((fs) => fs.open(path.join(rig.dir, 'assets', 'fat.bin'), 'w'));
  await fat.truncate(BOARD_MEDIA_BYTES_MAX - 10);
  await fat.close();
  await rejects(uploads.start(board, { name: 'one.png', bytes: 11 }), 'invalid', mediaOverBoardCapMessage('one.png'));
});

test('free space: the bytes plus 64 MB, else a plain sentence', async (t) => {
  const { uploads, board } = await rigUp(t, { freeBytes: async () => 70 * 1024 * 1024 });
  await rejects(uploads.start(board, { name: 'clip.mp4', bytes: 10 * 1024 * 1024 }), 'invalid', noSpaceMessage('clip.mp4'));
  assert.ok(await uploads.start(board, { name: 'small.png', bytes: 1000 }));
});

test('chunks: an index past the count, a wrong size, bad base64 and a gap are refused', async (t) => {
  const { uploads, board } = await rigUp(t);
  const bytes = png(10, 10, { tail: 'y'.repeat(2500) });
  const { uploadId, chunks } = await uploads.start(board, { name: 'a.png', bytes: bytes.length });
  assert.equal(chunks, 3);
  const part = (n: number): string => Buffer.from(bytes.subarray(n * CHUNK, (n + 1) * CHUNK)).toString('base64');
  await rejects(uploads.chunk(board, uploadId, '3', { data: part(0) }), 'bad-request');
  await rejects(uploads.chunk(board, uploadId, '-1', { data: part(0) }), 'bad-request');
  await rejects(uploads.chunk(board, uploadId, '1e1', { data: part(0) }), 'bad-request');
  await rejects(uploads.chunk(board, uploadId, '0', { data: part(2) }), 'bad-request', 'That part of the upload is the wrong size.');
  await rejects(uploads.chunk(board, uploadId, '0', { data: '!!!!' }), 'bad-request');
  await rejects(uploads.chunk(board, uploadId, '0', { data: part(0), more: 1 }), 'bad-request');
  await uploads.chunk(board, uploadId, '0', { data: part(0) });
  await uploads.chunk(board, uploadId, '2', { data: part(2) });
  // A gap: chunk 1 never came.
  await rejects(uploads.finish(board, uploadId), 'conflict', UPLOAD_INCOMPLETE_MESSAGE);
  // A chunk sent twice writes the same bytes again (a retry), and the count does not grow.
  await uploads.chunk(board, uploadId, '1', { data: part(1) });
  assert.equal((await uploads.chunk(board, uploadId, '1', { data: part(1) })).received, 3);
  assert.equal((await uploads.finish(board, uploadId)).asset?.sha, sha256(bytes));
});

test('a second finish answers the first result; another board never reaches the upload', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  const bytes = jpeg(100, 80);
  const { uploadId } = await uploads.start(board, { name: 'p.jpg', bytes: bytes.length });
  await uploads.chunk(board, uploadId, '0', { data: Buffer.from(bytes).toString('base64') });
  await rejects(uploads.finish({ slug: 'other', dir: path.join(rig.tmp.root, 'other') }, uploadId), 'not-found');
  const [first, second] = await Promise.all([uploads.finish(board, uploadId), uploads.finish(board, uploadId)]);
  assert.deepEqual(first, second);
  assert.deepEqual(await uploads.finish(board, uploadId), first);
  assert.deepEqual(await assets(rig), ['p.jpg']);
});

test('names never replace: the same name twice, a case-only clash and an NFD name get -2', async (t) => {
  const { rig, send } = await rigUp(t);
  await mkdir(path.join(rig.dir, 'assets'));
  await writeFile(path.join(rig.dir, 'assets', 'Logo.png'), 'the agent wrote this');
  const a = await send(png(1, 1), 'logo.png');
  assert.equal(a.asset?.rel, 'assets/logo-2.png', 'a case-only clash counts');
  const nfd = 'Café.png'.normalize('NFD');
  const b = await send(png(2, 2), nfd);
  assert.equal(b.asset?.rel.normalize('NFC'), 'assets/Café.png');
  const c = await send(png(3, 3), 'Café.png');
  assert.equal(c.asset?.rel, 'assets/Café-2.png', 'NFC and NFD are one name');
  assert.equal(await readFile(path.join(rig.dir, 'assets', 'Logo.png'), 'utf8'), 'the agent wrote this');
});

test('reserved and unsafe names are cleaned, never used as they are', async (t) => {
  assert.equal(mediaFileName('con.png', 'png'), 'con-file.png');
  assert.equal(mediaFileName('../../etc/passwd.png', 'png'), 'passwd.png');
  assert.equal(mediaFileName('a\\b\\c.jpeg', 'jpeg'), 'c.jpeg');
  assert.equal(mediaFileName('trailing. . ', 'gif'), 'trailing.gif');
  assert.equal(mediaFileName('.hidden.png', 'png'), 'hidden.png');
  assert.equal(mediaFileName('clip.mov', 'mp4'), 'clip.mp4');
  // Windows reads the part before the first dot: each of these is a device name there.
  assert.equal(mediaFileName('con.tar.png', 'png'), 'con-file.tar.png');
  assert.equal(mediaFileName('LPT1.png.png', 'png'), 'LPT1-file.png.png');
  assert.equal(mediaFileName('nul', 'gif'), 'nul-file.gif');
  // At most 255 UTF-8 bytes with room for a -999, cut at a whole character.
  for (const [name, type] of [['界'.repeat(100), 'png'], ['😀'.repeat(80), 'webp'], ['é'.repeat(119), 'jpeg']] as const) {
    const saved = mediaFileName(`${name}.${type}`, type);
    assert.ok(Buffer.byteLength(saved) <= 251, `${saved.length} characters, ${Buffer.byteLength(saved)} bytes`);
    assert.ok(isMediaName(saved.replace(/\.(\w+)$/, '-999.$1')), 'a numbered name is still one the routes take');
    assert.ok(!saved.includes('\ufffd'), 'no character is cut in half');
    assert.ok(saved.endsWith(`.${type}`));
  }
  const { send } = await rigUp(t);
  assert.equal((await send(png(1, 1), 'NUL.png')).asset?.rel, 'assets/NUL-file.png');
});

test('names the cleaner fixes are saved, not refused: a device name before a later dot, and names over 255 bytes', async (t) => {
  const { send } = await rigUp(t);
  const answers = [await send(png(5, 5), 'con.tar.png'), await send(png(6, 6), 'LPT1.png.png'), await send(png(7, 7), `${'界'.repeat(86)}.png`), await send(png(8, 8), `${'😀'.repeat(70)}.png`)];
  for (const answer of answers) assert.equal(answer.refused, null, answer.refused?.reason);
  assert.deepEqual(answers.slice(0, 2).map((answer) => answer.asset?.rel), ['assets/con-file.tar.png', 'assets/LPT1-file.png.png']);
  for (const answer of answers.slice(2)) assert.ok(Buffer.byteLength(answer.asset?.rel ?? '') <= 'assets/'.length + 255);
});

test('the same bytes added twice are stored once', async (t) => {
  const { rig, send } = await rigUp(t);
  const bytes = gif(30, 30);
  const first = await send(bytes, 'one.gif');
  const second = await send(bytes, 'two.gif');
  assert.equal(second.asset?.rel, first.asset?.rel);
  assert.equal(second.asset?.reused, true);
  assert.deepEqual(await assets(rig), ['one.gif']);
});

test('two uploads at once of the same name both land, under two names', async (t) => {
  const { rig, send } = await rigUp(t);
  const [a, b] = await Promise.all([send(png(5, 5), 'shot.png'), send(png(6, 6), 'shot.png')]);
  assert.deepEqual([a.asset?.rel, b.asset?.rel].sort(), ['assets/shot-2.png', 'assets/shot.png']);
  assert.deepEqual(await assets(rig), ['shot-2.png', 'shot.png']);
});

test('at most 4 uploads are open; cancel frees one and removes its file; an unknown id cancels fine', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  const ids = [];
  for (let n = 0; n < 4; n += 1) ids.push((await uploads.start(board, { name: `f${n}.png`, bytes: 100 })).uploadId);
  await rejects(uploads.start(board, { name: 'f5.png', bytes: 100 }), 'conflict', UPLOADS_BUSY_MESSAGE);
  assert.equal((await stagingFiles(rig)).length, 4);
  await uploads.cancel(board, ids[0] ?? '');
  await uploads.cancel(board, ids[0] ?? '');
  await uploads.cancel(board, 'mu_neverexisted0000000');
  await rejects(uploads.cancel(board, '../../x'), 'bad-request');
  assert.equal((await stagingFiles(rig)).length, 3);
  assert.ok(await uploads.start(board, { name: 'f5.png', bytes: 100 }));
});

test('an upload left 30 minutes is swept with its file', async (t) => {
  const { rig, uploads, board, tick } = await rigUp(t);
  const { uploadId } = await uploads.start(board, { name: 'slow.png', bytes: 100 });
  tick(MEDIA_UPLOAD_TTL_MS + 1);
  await uploads.start(board, { name: 'next.png', bytes: 100 });
  await rejects(uploads.chunk(board, uploadId, '0', { data: Buffer.alloc(100).toString('base64') }), 'not-found');
  assert.equal((await stagingFiles(rig)).length, 1);
});

test('restart: staged files a stopped service left are swept, anything else in staging is left alone', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  const staging = path.join(rig.dir, '.chamber', 'media-staging');
  await mkdir(staging, { recursive: true });
  await writeFile(path.join(staging, 'mu_leftoverfromlastrun01.part'), 'half a file');
  await writeFile(path.join(staging, 'notes.txt'), 'not ours');
  await uploads.start(board, { name: 'new.png', bytes: 10 });
  const left = await stagingFiles(rig);
  assert.ok(!left.includes('mu_leftoverfromlastrun01.part'));
  assert.ok(left.includes('notes.txt'));
});

test('staging through a link is refused: a .chamber or media-staging that is a link', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  const outside = path.join(rig.tmp.root, '..', `outside-${process.pid}-${Date.now()}`);
  await mkdir(outside, { recursive: true });
  t.after(() => import('node:fs/promises').then((fs) => fs.rm(outside, { recursive: true, force: true })));
  await mkdir(path.join(rig.dir, '.chamber'));
  await symlink(outside, path.join(rig.dir, '.chamber', 'media-staging'));
  await rejects(uploads.start(board, { name: 'a.png', bytes: 10 }), 'invalid', STAGING_LINK_MESSAGE);
  assert.deepEqual(await readdir(outside), []);
});

test('an assets/ folder that is a link is never written through', async (t) => {
  const { rig, send } = await rigUp(t);
  const outside = path.join(rig.tmp.root, '..', `outside-assets-${process.pid}-${Date.now()}`);
  await mkdir(outside, { recursive: true });
  t.after(() => import('node:fs/promises').then((fs) => fs.rm(outside, { recursive: true, force: true })));
  await symlink(outside, path.join(rig.dir, 'assets'));
  await assert.rejects(send(png(4, 4), 'a.png'));
  assert.deepEqual(await readdir(outside), []);
  assert.deepEqual(await stagingFiles(rig), [], 'the staged file went with the refusal');
});

test('a file appearing at the picked name is never replaced (the move answers exists, the next name is used)', async (t) => {
  const rig = await setupBoard(t);
  let racedOnce = false;
  const store = createMediaStore({
    hub: rig.ctx.hub,
    selfWrites: rig.ctx.selfWrites,
    log: quiet,
    root: () => rig.tmp.root,
    move: async (from, to) => {
      if (!racedOnce) {
        racedOnce = true;
        await writeFile(to, 'the agent got there first');
      }
      const { moveNoReplace } = await import('../../../src/service/paths.ts');
      return moveNoReplace(from, to);
    },
  });
  const uploads = createMediaUploads({ store, log: quiet, freeBytes: async () => 1e12 });
  const board = { slug: SLUG, dir: rig.dir };
  const bytes = png(9, 9);
  const { uploadId } = await uploads.start(board, { name: 'race.png', bytes: bytes.length });
  await uploads.chunk(board, uploadId, '0', { data: Buffer.from(bytes).toString('base64') });
  const answer = await uploads.finish(board, uploadId);
  assert.equal(answer.asset?.rel, 'assets/race-2.png');
  assert.equal(await readFile(path.join(rig.dir, 'assets', 'race.png'), 'utf8'), 'the agent got there first');
});

test('disk full while a chunk is written: a plain sentence, the upload and its file are gone', async (t) => {
  const full = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  const { rig, uploads, board } = await rigUp(t, { writeAt: async () => Promise.reject(full) });
  const { uploadId } = await uploads.start(board, { name: 'a.png', bytes: 100 });
  await rejects(uploads.chunk(board, uploadId, '0', { data: Buffer.alloc(100).toString('base64') }), 'invalid', 'The disk is full.');
  assert.deepEqual(await stagingFiles(rig), [], 'the staged file is removed');
  assert.equal(uploads.open, 0);
  await rejects(uploads.finish(board, uploadId), 'not-found');
});

test('SVG lands as a picture file; it is never inlined anywhere', async (t) => {
  const { rig, send } = await rigUp(t);
  const answer = await send(svg('<script>alert(1)</script>'), 'logo.svg');
  assert.equal(answer.asset?.type, 'svg');
  assert.equal(answer.asset?.kind, 'picture');
  assert.ok((await lstat(path.join(rig.dir, 'assets', 'logo.svg'))).isFile());
});

test('a video: length and codec checked at finish', async (t) => {
  const { send } = await rigUp(t);
  const ok = await send(mp4({ seconds: 12 }), 'clip.mp4');
  assert.deepEqual([ok.asset?.kind, ok.asset?.seconds, ok.asset?.codec], ['video', 12, 'avc1']);
  const long = await send(mp4({ seconds: 700 }), 'long.mp4');
  assert.equal(long.refused?.reason, mediaSentences.tooLong('long.mp4', 700));
  const hevc = await send(mp4({ codec: 'hvc1' }), 'phone.mp4');
  assert.equal(hevc.refused?.reason, mediaSentences.codec('phone.mp4', 'HEVC'));
});

test('read: chunks by offset, the sha, a gone file is a plain not-found, a swapped file is refused', async (t) => {
  const { rig, store, send, board } = await rigUp(t);
  const bytes = png(50, 50, { tail: 'z'.repeat(3000) });
  await send(bytes, 'pic.png');
  const q = (rel: string, offset: number, length: number) => new URLSearchParams({ rel, offset: String(offset), length: String(length) });
  const first = await store.read(board, q('assets/pic.png', 0, 1000));
  assert.equal(first.total, bytes.length);
  assert.equal(first.sha, sha256(bytes));
  const rest = await store.read(board, q('assets/pic.png', 1000, 4 * 1024 * 1024));
  assert.deepEqual(Buffer.concat([Buffer.from(first.data, 'base64'), Buffer.from(rest.data, 'base64')]), Buffer.from(bytes));
  await rejects(store.read(board, q('assets/pic.png', 0, 4 * 1024 * 1024 + 1)), 'bad-request');
  await rejects(store.read(board, q('assets/gone.png', 0, 10)), 'not-found', MEDIA_GONE_MESSAGE('assets/gone.png'));
  for (const rel of ['../board.json', 'assets/../board.json', 'board.json', 'assets\\x.png', '/etc/passwd', 'C:/x.png', 'assets/.hidden.png', '.chamber/media-staging/x.part']) {
    await rejects(store.read(board, q(rel, 0, 10)), 'bad-request');
  }
  // The agent swaps the file for HTML: the first chunk checks again.
  await writeFile(path.join(rig.dir, 'assets', 'pic.png'), '<html><script>alert(1)</script></html>');
  await rejects(store.read(board, q('assets/pic.png', 0, 10)), 'invalid');
});

test('read: a link at assets/x.png is never followed', async (t) => {
  const { rig, store, board } = await rigUp(t);
  await mkdir(path.join(rig.dir, 'assets'));
  const secret = path.join(rig.tmp.root, 'secret.png');
  await writeFile(secret, Buffer.from(png(3, 3)));
  await symlink(secret, path.join(rig.dir, 'assets', 'x.png'));
  // A link inside the board to another of its files is refused too (a rename would replace the link, not the file).
  await writeFile(path.join(rig.dir, 'assets', 'real.png'), Buffer.from(png(3, 3)));
  await symlink(path.join(rig.dir, 'assets', 'real.png'), path.join(rig.dir, 'assets', 'y.png'));
  for (const rel of ['assets/x.png', 'assets/y.png']) {
    await assert.rejects(store.read(board, new URLSearchParams({ rel, offset: '0', length: '10' })), (error: unknown) => error instanceof ApiError && ['invalid', 'bad-path'].includes(error.code));
  }
});

test('list: media files with used or not; clean-up moves unused ones to the trash and Undo puts them back', async (t) => {
  const { rig, store, send, board, tick } = await rigUp(t);
  const used = await send(png(7, 7), 'used.png');
  const unused = await send(png(8, 8), 'spare.png');
  await writeFile(rig.file, JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items: [{ id: 'im_1', type: 'image', x: 0, y: 0, w: 10, h: 10, src: used.asset?.rel }] }] }));
  const list = await store.list(board);
  assert.deepEqual(list.files.map((file) => [file.rel, file.used]).sort(), [['assets/spare.png', false], ['assets/used.png', true]]);
  const cleaned = await store.clean(board, { rels: ['assets/used.png', 'assets/spare.png'] });
  assert.equal(cleaned.moved, 1, 'a used file is never cleaned up');
  assert.deepEqual(await assets(rig), ['used.png']);
  await store.undo(board, { undoId: cleaned.undoId });
  assert.deepEqual(await assets(rig), ['spare.png', 'used.png']);
  assert.equal(sha256(await readFile(path.join(rig.dir, 'assets', 'spare.png'))), unused.asset?.sha);
  await rejects(store.undo(board, { undoId: cleaned.undoId }), 'not-found');
  // Undo after 30 s is gone.
  const again = await store.clean(board, { rels: ['assets/spare.png'] });
  tick(31_000);
  await rejects(store.undo(board, { undoId: again.undoId }), 'not-found');
  assert.deepEqual(await assets(rig), ['used.png']);
});

test('clean-up refuses when the board can\'t be read (unused can\'t be known)', async (t) => {
  const { rig, store, send, board } = await rigUp(t);
  await send(png(7, 7), 'a.png');
  await writeFile(rig.file, '{ "schema": "design-chamber/board@1", "pages": [');
  await rejects(store.clean(board, { rels: ['assets/a.png'] }), 'conflict');
  assert.deepEqual(await assets(rig), ['a.png']);
});

test('clean-up of a read-only file (one versions share) moves it and keeps it read-only', async (t) => {
  const { rig, store, send, board } = await rigUp(t);
  await send(png(7, 7), 'kept.png');
  const file = path.join(rig.dir, 'assets', 'kept.png');
  await chmod(file, 0o444);
  const cleaned = await store.clean(board, { rels: ['assets/kept.png'] });
  assert.equal(cleaned.moved, 1);
  await store.undo(board, { undoId: cleaned.undoId });
  assert.equal((await stat(file)).mode & 0o777, 0o444);
});
