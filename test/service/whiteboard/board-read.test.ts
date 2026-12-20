// Reading a board (documentation/specs/phase-4-whiteboard-technical.md AD-5, AD-9, §11 "Board read", §13): the size
// is gated before any parse, no link is followed, a folder is refused, a broken or half-written file is a state with
// its problems (never a throw), a large board comes in chunks, and the last good version is found when asked.
// Mutations that must turn it red: drop the size gate; follow a link; answer the text of a broken file as `ok`.

import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { BOARD_FILE_BYTES_MAX, BOARD_READ_INLINE_BYTES_MAX } from '../../../src/shared/limits.ts';
import { ApiError } from '../../../src/service/http.ts';
import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import { BOARD_LINK_MESSAGE, BOARD_TOO_LARGE_MESSAGE, ensureBoardStore, readBoardFacts, readBoardFile } from '../../../src/service/whiteboard/board-store.ts';
import { BOARD_TEXT, setupBoard, sha256, SLUG, type BoardRig } from './board-fixtures.ts';

const target = (rig: BoardRig) => ({ slug: SLUG, dir: rig.dir });

/** A valid board of about `bytes` bytes: one sticky per 2,000 characters of text. */
const bigBoard = (bytes: number): string => {
  const items: string[] = [];
  for (let index = 0; index * 2_100 < bytes; index += 1) items.push(`{"id":"st_${index}","type":"sticky","x":${index * 10},"y":0,"w":200,"h":200,"text":"${'é'.repeat(1_000)}"}`);
  return `{\n  "schema": "design-chamber/board@1",\n  "pages": [\n    {\n      "id": "pg_1",\n      "title": "Big",\n      "items": [\n        ${items.join(',\n        ')}\n      ]\n    }\n  ]\n}\n`;
};

describe('board read', () => {
  test('a board answers its text inline with the sha of its bytes', async (t) => {
    const rig = await setupBoard(t);
    await rig.tmp.write(`${SLUG}/assets/a.png`, new Uint8Array(1200));
    await rig.tmp.write(`${SLUG}/assets/sub/b.png`, new Uint8Array(300));
    const answer = await ensureBoardStore(rig.ctx).read(target(rig));
    assert.deepEqual(answer, { state: 'ok', sha: sha256(BOARD_TEXT), bytes: Buffer.byteLength(BOARD_TEXT), text: BOARD_TEXT, chunk: null, problems: [], lastGood: null, media: { bytes: 1500, files: 2 } });
  });

  test('a board over the inline size comes in chunks that join back to the exact text', async (t) => {
    const text = bigBoard(BOARD_READ_INLINE_BYTES_MAX + 200_000);
    const rig = await setupBoard(t, { board: text });
    const store = ensureBoardStore(rig.ctx);
    const answer = await store.read(target(rig));
    assert.equal(answer.state, 'ok');
    assert.equal(answer.text, null);
    assert.ok(answer.chunk !== null);
    assert.equal(answer.chunk.key, sha256(text));
    let joined = '';
    for (let n = 0; n < answer.chunk.count; n += 1) joined += store.chunk(target(rig), answer.chunk.key, n);
    assert.equal(joined, text);
    // A key that is no longer the board's, or a chunk past the end, answers 409 stale: the view reads again.
    for (const run of [() => store.chunk(target(rig), sha256('other'), 0), () => store.chunk(target(rig), answer.chunk?.key ?? '', answer.chunk?.count ?? 0), () => store.chunk({ slug: 'other', dir: rig.dir }, answer.chunk?.key ?? '', 0)]) {
      assert.throws(run, (error) => error instanceof ApiError && error.code === 'stale');
    }
    // A board this large leaves its counts for the card, which never reads past 1 MiB.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const facts = await readBoardFacts(rig.dir);
    assert.equal(facts?.sha, sha256(text));
    assert.equal(facts?.pages, 1);
  });

  test('a missing board.json is the "not written yet" state', async (t) => {
    const rig = await setupBoard(t, { board: null });
    const answer = await ensureBoardStore(rig.ctx).read(target(rig));
    assert.deepEqual({ state: answer.state, sha: answer.sha, text: answer.text, problems: answer.problems }, { state: 'missing', sha: null, text: null, problems: [] });
  });

  test('a file over 5 MB is refused by size, before it is parsed', async (t) => {
    // Valid JSON after 5 MB of spaces: only the size can refuse it.
    const rig = await setupBoard(t, { board: `${' '.repeat(BOARD_FILE_BYTES_MAX)}${BOARD_TEXT}` });
    const answer = await ensureBoardStore(rig.ctx).read(target(rig));
    assert.equal(answer.state, 'too-large');
    assert.equal(answer.sha, null, 'the bytes were never read');
    assert.equal(answer.text, null);
    assert.equal(answer.bytes, BOARD_FILE_BYTES_MAX + Buffer.byteLength(BOARD_TEXT));
    assert.equal(answer.problems[0]?.message, BOARD_TOO_LARGE_MESSAGE);
    assert.deepEqual(await readBoardFile(rig.dir), { kind: 'too-large', size: answer.bytes });
  });

  test('a board.json that is a link is never followed, inside the board or out of it', async (t) => {
    const rig = await setupBoard(t, { board: null });
    const secret = await rig.tmp.write('secret.json', BOARD_TEXT);
    const inside = await rig.tmp.write(`${SLUG}/real-board.json`, BOARD_TEXT);
    for (const linked of [secret, inside]) {
      await rm(rig.file, { force: true });
      try {
        await symlink(linked, rig.file);
      } catch {
        return t.skip('this platform does not allow symlinks here');
      }
      const answer = await ensureBoardStore(rig.ctx).read(target(rig));
      assert.equal(answer.state, 'link', linked);
      assert.equal(answer.text, null);
      assert.equal(answer.sha, null);
      assert.equal(answer.problems[0]?.message, BOARD_LINK_MESSAGE);
    }
  });

  test('a board.json that is a folder is refused like a link', async (t) => {
    const rig = await setupBoard(t, { board: null });
    await mkdir(rig.file);
    assert.equal((await ensureBoardStore(rig.ctx).read(target(rig))).state, 'link');
  });

  test('a half-written or hostile board.json is the invalid state with its problem, never a throw and never its text', async (t) => {
    const rig = await setupBoard(t);
    const cases: (string | Uint8Array)[] = [
      BOARD_TEXT.slice(0, 150),
      '',
      'null',
      '[]',
      `${'['.repeat(200_000)}`,
      '{"schema":"design-chamber/board@1","pages":[{"id":"../../x","title":"T","items":[]}]}',
      '{"__proto__":{"polluted":true},"schema":"design-chamber/board@1","pages":"no"}',
      Buffer.from([0x7b, 0xff, 0xfe, 0x7d]),
    ];
    for (const content of cases) {
      await writeFile(rig.file, content);
      const answer = await ensureBoardStore(rig.ctx).read(target(rig));
      const label = typeof content === 'string' ? content.slice(0, 40) : 'bytes';
      assert.equal(answer.state, 'invalid', label);
      assert.equal(answer.text, null, label);
      assert.equal(answer.problems[0]?.level, 'error', label);
      assert.ok(answer.problems.length <= 50);
      assert.equal(answer.sha, sha256(content), label);
    }
    assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  });

  test('a newer board opens read only: the newer state with its text', async (t) => {
    const newer = BOARD_TEXT.replace('board@1', 'board@2');
    const rig = await setupBoard(t, { board: newer });
    const answer = await ensureBoardStore(rig.ctx).read(target(rig));
    assert.equal(answer.state, 'newer');
    assert.equal(answer.text, newer);
    assert.ok(answer.problems.some((problem) => problem.code === 'board-newer'));
  });

  test('asked for the last good version, a broken board names the newest version whose board.json parses', async (t) => {
    const rig = await setupBoard(t);
    const versions = ensureArtifactVersions(rig.ctx);
    const good = await versions.create(SLUG, 'manual');
    assert.ok(good !== null);
    // A newer version that is itself broken is passed over.
    await writeFile(rig.file, '{"schema":"design-chamber/board@1","pages":');
    const broken = await versions.create(SLUG, 'manual');
    assert.ok(broken !== null && broken.n > good.n);
    await writeFile(rig.file, '{ still being written');
    const store = ensureBoardStore(rig.ctx);
    assert.equal((await store.read(target(rig))).lastGood, null, 'only when asked');
    const answer = await store.read(target(rig), { lastGood: true });
    assert.equal(answer.state, 'invalid');
    assert.deepEqual(answer.lastGood, { versionId: good.id, n: good.n, created: good.created });
    assert.ok(path.isAbsolute(rig.file));
  });
});
