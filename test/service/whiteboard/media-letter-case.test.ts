// Whiteboard media by exact name on every disk (CI on Windows, PR 6b): Windows and macOS open `assets/photo.png` when
// asked for `assets/PHOTO.png`, Linux doesn't, so the routes judge the name from the folder's listing. A disk that
// ignores case is stood in for (case-disk.ts); the real one is proven by the step-for-step test on Windows CI.
// Mutation that must turn it red: `locateAsked` in media/store.ts without the letter-case check.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ApiError } from '../../../src/service/http.ts';
import { createLetterCase } from '../../../src/service/whiteboard/letter-case.ts';
import { createMediaPreviews } from '../../../src/service/whiteboard/media/previews.ts';
import { createMediaStore, MEDIA_GONE_MESSAGE } from '../../../src/service/whiteboard/media/store.ts';
import { createMediaUploads } from '../../../src/service/whiteboard/media/uploads.ts';
import { mp4, png } from '../../shared/board/media-fixtures.ts';
import { ARTIFACT, BOARD_TEXT, setupBoard, sha256, SLUG } from './board-fixtures.ts';
import { ignoresCase } from './case-disk.ts';

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const WEBP = Buffer.from([...Buffer.from('RIFF'), 22, 0, 0, 0, ...Buffer.from('WEBPVP8L'), 10, 0, 0, 0, 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const gone = (rel: string) => (error: unknown): boolean => error instanceof ApiError && error.code === 'not-found' && error.message === MEDIA_GONE_MESSAGE(rel);

/** A board holding photo.png, clip.mp4 and trip/a.png, which also open under PHOTO.png, CLIP.mp4 and Trip/a.png. */
const rigUp = async (t: TestContext) => {
  const rig = await setupBoard(t);
  const { readNames } = ignoresCase({ hide: ['PHOTO.png', 'CLIP.mp4', 'Trip'] });
  const store = createMediaStore({ hub: rig.ctx.hub, selfWrites: rig.ctx.selfWrites, log: quiet, root: () => rig.tmp.root, readNames });
  const uploads = createMediaUploads({ store, log: quiet, freeBytes: async () => 10 * 1024 ** 3 });
  const previews = createMediaPreviews({ store, log: quiet, uploads: rig.ctx.uploads });
  const assets = path.join(rig.dir, 'assets');
  for (const folder of ['trip', 'Trip']) await mkdir(path.join(assets, folder), { recursive: true });
  for (const name of ['photo.png', 'PHOTO.png']) await writeFile(path.join(assets, name), png(40, 30));
  for (const name of ['clip.mp4', 'CLIP.mp4']) await writeFile(path.join(assets, name), mp4({ seconds: 3 }));
  for (const name of ['trip/a.png', 'Trip/a.png']) await writeFile(path.join(assets, name), png(9, 9));
  const board = { slug: SLUG, dir: rig.dir };
  const read = (rel: string) => store.read(board, new URLSearchParams({ rel, offset: '0', length: '10' }));
  return { rig, store, uploads, previews, board, assets, read };
};

test('a read by another letter case is not-found, a sub-folder included; the exact name reads', async (t) => {
  const { read } = await rigUp(t);
  assert.equal((await read('assets/photo.png')).total, png(40, 30).length);
  assert.equal((await read('assets/trip/a.png')).total, png(9, 9).length);
  await assert.rejects(read('assets/PHOTO.png'), gone('assets/PHOTO.png'));
  await assert.rejects(read('assets/Trip/a.png'), gone('assets/Trip/a.png'));
});

test('previews and posters by another letter case are not-found, and no poster is written', async (t) => {
  const { rig, previews, board } = await rigUp(t);
  await assert.rejects(previews.preview(board, new URLSearchParams({ rel: 'assets/PHOTO.png', size: '512' })), gone('assets/PHOTO.png'));
  const poster = (rel: string) => previews.poster(board, { rel, sha: sha256(mp4({ seconds: 3 })), data: WEBP.toString('base64') });
  await assert.rejects(poster('assets/CLIP.mp4'), gone('assets/CLIP.mp4'));
  assert.deepEqual(await readdir(path.join(rig.dir, '.chamber', 'media-previews')).catch(() => []), []);
  assert.deepEqual(await poster('assets/clip.mp4'), { ok: true });
});

test('clean-up by another letter case moves nothing; a paste says the file is gone', async (t) => {
  const { rig, store, uploads, board, assets } = await rigUp(t);
  assert.equal((await store.clean(board, { rels: ['assets/PHOTO.png'] })).moved, 0);
  assert.equal((await readFile(path.join(assets, 'photo.png'))).length, png(40, 30).length);
  const into = { slug: 'moodboard', dir: await rig.tmp.writeDesign('moodboard', { 'artifact.json': { ...ARTIFACT, title: 'Mood' } }) };
  await rig.tmp.write('moodboard/board.json', BOARD_TEXT);
  const answers = await store.copy(into, board, { rels: ['assets/PHOTO.png', 'assets/photo.png'] }, (target) => uploads.stagePath(target));
  assert.deepEqual(answers.map((one) => [one.asset?.rel ?? null, one.refused?.reason ?? null]), [
    [null, MEDIA_GONE_MESSAGE('assets/PHOTO.png')],
    ['assets/photo.png', null],
  ]);
});

test('an upload whose name is taken in another letter case gets its own name, and reads back by it', async (t) => {
  const { uploads, board, read } = await rigUp(t);
  const bytes = png(77, 7);
  const { uploadId } = await uploads.start(board, { name: 'Photo.PNG', bytes: bytes.length });
  await uploads.chunk(board, uploadId, '0', { data: Buffer.from(bytes).toString('base64') });
  const { asset } = await uploads.finish(board, uploadId);
  assert.equal(asset?.rel, 'assets/Photo-2.png');
  assert.equal((await read('assets/Photo-2.png')).total, bytes.length);
});

test('the listing decides below the first folder, each folder read once; an unreadable one makes no claim', async () => {
  const asked: string[] = [];
  const names: Record<string, string[]> = { [path.join('/b', 'assets')]: ['Trip', 'photo.png'], [path.join('/b', 'assets', 'Trip')]: ['a.png'] };
  const caseOf = createLetterCase('/b', async (folder) => {
    asked.push(folder);
    const listing = names[folder];
    if (listing === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return listing;
  });
  assert.equal(await caseOf('assets/Trip/a.png'), 'exact');
  assert.equal(await caseOf('assets/trip/a.png'), 'case');
  assert.equal(await caseOf('assets/trip/gone.png'), 'unknown', 'wrong folder case, but no such file either: missing, not misnamed');
  assert.equal(await caseOf('assets/Photo.png'), 'case');
  assert.equal(await caseOf('embeds/x.png'), 'unknown');
  assert.equal(asked.filter((folder) => folder.endsWith('assets')).length, 1);
});
