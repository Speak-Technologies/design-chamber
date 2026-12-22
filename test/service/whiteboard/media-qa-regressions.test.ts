// QA round 1 (WP-W2) regression tests for guards on the media write path that no test could fail:
// - the board's byte and file caps are checked again under the media lock at finish (two uploads that each pass at
//   start never take the board over 250 MB or 800 files together);
// - an Undo id of one board never works through another board's route (nothing lands in the other board);
// - a chunk sent once finish has started is refused (bytes never change between the content check and the move);
// - several starts at once never open more than `MEDIA_UPLOADS_OPEN_MAX` uploads (it failed at 82919be8): the slot is
//   taken in the same turn as the check, and every later refusal gives it back.
// Mutations that must turn them red: drop either cap check in `addUnderLock`; drop `undo.slug !== board.slug`; drop
// the `upload.finish !== null` refusal in `chunk`; take the upload slot after an await again.

import assert from 'node:assert/strict';
import { mkdir, open, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { BOARD_MEDIA_BYTES_MAX, BOARD_MEDIA_FILES_MAX, MEDIA_UPLOADS_OPEN_MAX } from '../../../src/shared/limits.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createMediaStore, mediaOverBoardCapMessage, mediaTooManyFilesMessage, MEDIA_UNDO_GONE_MESSAGE, type MediaStore } from '../../../src/service/whiteboard/media/store.ts';
import { createMediaUploads, UPLOADS_BUSY_MESSAGE } from '../../../src/service/whiteboard/media/uploads.ts';
import { png } from '../../shared/board/media-fixtures.ts';
import { ARTIFACT, BOARD_TEXT, setupBoard, SLUG } from './board-fixtures.ts';

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

const rigUp = async (t: TestContext, wrap: (store: MediaStore) => MediaStore = (store) => store) => {
  const rig = await setupBoard(t);
  const store = wrap(createMediaStore({ hub: rig.ctx.hub, selfWrites: rig.ctx.selfWrites, log: quiet, root: () => rig.tmp.root }));
  const uploads = createMediaUploads({ store, log: quiet, freeBytes: async () => 10 * 1024 ** 3 });
  const board = { slug: SLUG, dir: rig.dir };
  const stage = async (bytes: Uint8Array, name: string): Promise<string> => {
    const started = await uploads.start(board, { name, bytes: bytes.length });
    await uploads.chunk(board, started.uploadId, '0', { data: Buffer.from(bytes).toString('base64') });
    return started.uploadId;
  };
  return { rig, store, uploads, board, stage };
};

test('two uploads that each fit at start never take the board over its byte cap together', async (t) => {
  const { rig, uploads, board, stage } = await rigUp(t);
  const one = png(21, 21);
  const two = png(22, 22);
  await mkdir(path.join(rig.dir, 'assets'));
  const fat = await open(path.join(rig.dir, 'assets', 'fat.bin'), 'w');
  await fat.truncate(BOARD_MEDIA_BYTES_MAX - one.length - 5);
  await fat.close();
  const ids = [await stage(one, 'one.png'), await stage(two, 'two.png')]; // both starts pass: neither is in assets/ yet
  const answers = await Promise.all(ids.map((id) => uploads.finish(board, id)));
  assert.equal(answers.filter((answer) => answer.asset !== null).length, 1);
  const refused = answers.find((answer) => answer.refused !== null);
  assert.equal(refused?.refused?.reason, mediaOverBoardCapMessage(refused?.refused?.name ?? ''));
  assert.equal((await readdir(path.join(rig.dir, 'assets'))).length, 2, 'fat.bin and one picture');
  assert.deepEqual(await readdir(path.join(rig.dir, '.chamber', 'media-staging')), [], 'the refused file left staging');
});

test('two uploads that each fit at start never take the board over its file cap together', async (t) => {
  const { rig, uploads, board, stage } = await rigUp(t);
  await mkdir(path.join(rig.dir, 'assets'));
  for (let n = 0; n < BOARD_MEDIA_FILES_MAX - 1; n += 1) await writeFile(path.join(rig.dir, 'assets', `f${n}.txt`), '');
  const ids = [await stage(png(23, 23), 'one.png'), await stage(png(24, 24), 'two.png')];
  const answers = await Promise.all(ids.map((id) => uploads.finish(board, id)));
  assert.equal(answers.filter((answer) => answer.asset !== null).length, 1);
  assert.equal(answers.find((answer) => answer.refused !== null)?.refused?.reason, mediaTooManyFilesMessage());
  assert.equal((await readdir(path.join(rig.dir, 'assets'))).length, BOARD_MEDIA_FILES_MAX);
});

test("an Undo id of one board is not-found through another board's route, and nothing lands there", async (t) => {
  const { rig, store, uploads, board, stage } = await rigUp(t);
  const otherDir = await rig.tmp.writeDesign('moodboard', { 'artifact.json': { ...ARTIFACT, title: 'Mood' } });
  await rig.tmp.write('moodboard/board.json', BOARD_TEXT);
  await uploads.finish(board, await stage(png(25, 25), 'spare.png'));
  const cleaned = await store.clean(board, { rels: ['assets/spare.png'] });
  assert.equal(cleaned.moved, 1);
  await assert.rejects(store.undo({ slug: 'moodboard', dir: otherDir }, { undoId: cleaned.undoId }), (error: unknown) => error instanceof ApiError && error.code === 'not-found' && error.message === MEDIA_UNDO_GONE_MESSAGE);
  assert.deepEqual(await readdir(path.join(otherDir, 'assets')).catch(() => []), []);
  // The board that made it can still undo.
  assert.deepEqual(await store.undo(board, { undoId: cleaned.undoId }), { ok: true });
  assert.deepEqual(await readdir(path.join(rig.dir, 'assets')), ['spare.png']);
});

test('a chunk sent once finish has started is refused: the bytes checked are the bytes kept', async (t) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { rig, uploads, board, stage } = await rigUp(t, (store) => ({ ...store, add: async (target, input) => (await gate, store.add(target, input)) }));
  const bytes = png(26, 26);
  const id = await stage(bytes, 'kept.png');
  const finishing = uploads.finish(board, id);
  await new Promise((resolve) => setTimeout(resolve, 20)); // the content check has run; the move waits at the gate
  const html = Buffer.from('<html><script>alert(1)</script>'.padEnd(bytes.length, ' '));
  await assert.rejects(uploads.chunk(board, id, '0', { data: html.toString('base64') }), (error: unknown) => error instanceof ApiError && error.code === 'conflict');
  release();
  assert.equal((await finishing).asset?.rel, 'assets/kept.png');
  const { readFile } = await import('node:fs/promises');
  assert.deepEqual(await readFile(path.join(rig.dir, 'assets', 'kept.png')), Buffer.from(bytes));
});

test(`starts sent at once never open more than ${MEDIA_UPLOADS_OPEN_MAX} uploads`, async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  const outcomes = await Promise.allSettled(Array.from({ length: 12 }, (_, n) => uploads.start(board, { name: `m${n}.png`, bytes: 100 })));
  assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, MEDIA_UPLOADS_OPEN_MAX);
  const refused = outcomes.filter((outcome) => outcome.status === 'rejected').map((outcome) => outcome.reason as unknown);
  assert.equal(refused.length, 12 - MEDIA_UPLOADS_OPEN_MAX);
  for (const reason of refused) assert.ok(reason instanceof ApiError && reason.code === 'conflict' && reason.message === UPLOADS_BUSY_MESSAGE);
  assert.equal(uploads.open, MEDIA_UPLOADS_OPEN_MAX);
  assert.equal((await readdir(path.join(rig.dir, '.chamber', 'media-staging'))).length, MEDIA_UPLOADS_OPEN_MAX);
});

test('a start refused after its slot was taken gives the slot back', async (t) => {
  const { rig, uploads, board } = await rigUp(t);
  await mkdir(path.join(rig.dir, 'assets'));
  for (let n = 0; n < BOARD_MEDIA_FILES_MAX; n += 1) await writeFile(path.join(rig.dir, 'assets', `f${n}.txt`), '');
  // One after another: a slot a refusal kept would make the fifth answer "busy" instead.
  for (let n = 0; n < MEDIA_UPLOADS_OPEN_MAX + 2; n += 1) {
    await assert.rejects(uploads.start(board, { name: `m${n}.png`, bytes: 100 }), (error: unknown) => error instanceof ApiError && error.message === mediaTooManyFilesMessage());
  }
  assert.equal(uploads.open, 0);
});
