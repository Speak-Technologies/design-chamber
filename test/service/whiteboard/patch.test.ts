// Saving a board (documentation/specs/phase-4-whiteboard-technical.md AD-7, AD-9, AD-20, §11; §19.2 patch row):
// the version is taken first, the write is a compare-and-swap on the base hash, the service's own bytes are recorded
// before they are written, the event names the writer and the sha, a stale base answers 409 and writes nothing, a
// result that breaks the rules is refused, a half-written or linked board.json is never written over, unknown keys
// survive, and the ledger keeps one entry per board page.
// Mutations that must turn it red: skip `versions.userEdit`; skip the re-parse of the result; record the own write
// after the replace; drop the base-hash check; write through a link; drop `writer` from the event.

import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import { parseBoard } from '../../../src/shared/board/parse.ts';
import { missingPlacementOps } from '../../../src/shared/board/placement.ts';
import type { BoardPage } from '../../../src/shared/board/schema.ts';
import { BOARD_FILE_BYTES_MAX } from '../../../src/shared/limits.ts';
import { ApiError } from '../../../src/service/http.ts';
import { replaceFileIfHashUnchanged } from '../../../src/service/paths.ts';
import { ensureArtifactVersions } from '../../../src/service/versions.ts';
import {
  BOARD_BUSY_MESSAGE,
  BOARD_DISK_FULL_MESSAGE,
  BOARD_NOT_WRITABLE_MESSAGE,
  BOARD_LINK_MESSAGE,
  BOARD_NEWER_MESSAGE,
  BOARD_SAVE_REFUSED_MESSAGE,
  BOARD_SAVE_TOO_LARGE_MESSAGE,
  BOARD_SEQ_REUSED_MESSAGE,
  BOARD_TOO_LARGE_MESSAGE,
  createBoardStore,
  type BoardStore,
  type BoardStoreDeps,
} from '../../../src/service/whiteboard/board-store.ts';
import { addSticky, BOARD_TEXT, setText, setupBoard, sha256, SLUG, WRITER, type BoardRig } from './board-fixtures.ts';

const BASE = sha256(BOARD_TEXT);

const storeOf = (rig: BoardRig, extra: Partial<BoardStoreDeps> = {}): BoardStore =>
  createBoardStore({ versions: ensureArtifactVersions(rig.ctx), selfWrites: rig.ctx.selfWrites, hub: rig.ctx.hub, uploads: rig.ctx.uploads, log: rig.ctx.log, ...extra });

const target = (rig: BoardRig) => ({ slug: SLUG, dir: rig.dir });

const refusal = async (run: Promise<unknown>): Promise<ApiError> => {
  try {
    await run;
  } catch (error) {
    assert.ok(error instanceof ApiError, `expected an ApiError, got ${String(error)}`);
    return error;
  }
  return assert.fail('expected a refusal');
};

const versionsOf = async (rig: BoardRig) => (await ensureArtifactVersions(rig.ctx).list(SLUG)).versions;

const setup = (t: TestContext, board?: string | Uint8Array | null) => setupBoard(t, board === undefined ? {} : { board });

describe('board patch: the save', () => {
  test('takes the version first, then writes the canonical board and answers its sha', async (t) => {
    const rig = await setup(t);
    const store = storeOf(rig);
    const answer = await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Pricing tiers'), addSticky('st_2', 'Risks')] });

    const written = await rig.bytes();
    assert.equal(answer.sha, sha256(written));
    const parsed = parseBoard(written.toString('utf8'));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.board.pages[0]?.items.map((item) => item.id), ['st_1', 'sec_1', 'st_2']);
    assert.match(written.toString('utf8'), /"text":"Pricing tiers"/);

    // The "Before your edits" version exists and holds the board as it was BEFORE the write.
    assert.ok(answer.version !== null, 'a version was taken');
    const { source } = await ensureArtifactVersions(rig.ctx).readTree(SLUG, answer.version.id);
    assert.equal((await source.read('board.json'))?.bytes.toString('utf8'), BOARD_TEXT);
    assert.equal(answer.version.reason, 'user-edit');
  });

  test('the change event is the user\'s own: files board.json, origin user, this writer and the written sha', async (t) => {
    const rig = await setup(t);
    const answer = await storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] });
    const files = rig.events.filter((event) => event.kind === 'files');
    assert.equal(files.length, 1);
    assert.deepEqual({ ...files[0], seq: 0 }, { seq: 0, slug: SLUG, kind: 'files', files: ['board.json'], origin: 'user', writer: WRITER, sha: answer.sha });
  });

  test('the bytes are recorded as the service\'s own BEFORE the file is replaced, so the watcher drops their echo', async (t) => {
    const rig = await setup(t);
    const order: string[] = [];
    let echoAtReplace: boolean | null = null;
    const selfWrites = {
      record: (...args: Parameters<typeof rig.ctx.selfWrites.record>) => {
        order.push('record');
        rig.ctx.selfWrites.record(...args);
      },
      forget: (slug: string, rel: string) => {
        order.push('forget');
        rig.ctx.selfWrites.forget(slug, rel);
      },
    };
    const store = storeOf(rig, {
      selfWrites,
      replaceFile: async (file, expected, data) => {
        order.push('replace');
        const outcome = await replaceFileIfHashUnchanged(file, expected, data);
        // The moment the rename has landed, a watcher asking "is this ours?" must already hear yes.
        echoAtReplace = await rig.ctx.selfWrites.isEcho(SLUG, 'board.json', rig.dir);
        return outcome;
      },
    });
    await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] });
    assert.deepEqual(order, ['record', 'replace']);
    assert.equal(echoAtReplace, true);
  });

  test('a stale base answers 409 stale, writes nothing and takes no version', async (t) => {
    const rig = await setup(t);
    const error = await refusal(storeOf(rig).patch(target(rig), { base: sha256('something else'), writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
    assert.equal(error.code, 'stale');
    assert.equal(error.status, 409);
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
    assert.deepEqual(await versionsOf(rig), []);
    assert.deepEqual(rig.events.filter((event) => event.origin === 'user'), []);
  });

  test('an agent write that lands between the check and the write is never lost: 409 stale, the agent\'s bytes stay', async (t) => {
    const rig = await setup(t);
    const agentText = BOARD_TEXT.replace('Pricing', 'Agent wrote this');
    const store = storeOf(rig, {
      replaceFile: async (file, expected, data) => {
        await writeFile(file, agentText); // the agent, mid-save
        return replaceFileIfHashUnchanged(file, expected, data);
      },
    });
    const error = await refusal(store.patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Mine')] }));
    assert.equal(error.code, 'stale');
    assert.equal((await rig.bytes()).toString('utf8'), agentText);
    // Nothing of ours is recorded at that path, so the agent's bytes still raise their event.
    assert.equal(await rig.ctx.selfWrites.isEcho(SLUG, 'board.json', rig.dir), false);
    assert.deepEqual(rig.events.filter((event) => event.origin === 'user'), []);
    // A refused save is not remembered: the same number may be sent again after the rebase.
    const again = await storeOf(rig).patch(target(rig), { base: sha256(agentText), writer: WRITER, seq: 1, ops: [setText('st_1', 'Mine')] });
    assert.match((await rig.bytes()).toString('utf8'), /"text":"Mine"/);
    assert.equal(again.sha, sha256(await rig.bytes()));
  });

  test('a result that breaks the board rules is refused and nothing is written', async (t) => {
    const rig = await setup(t);
    const error = await refusal(storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [{ op: 'set', id: 'st_1', props: { w: -5 } }] }));
    assert.equal(error.code, 'invalid');
    assert.equal(error.message, BOARD_SAVE_REFUSED_MESSAGE);
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
    assert.deepEqual(await versionsOf(rig), []);
  });

  test('a result over 5 MB is refused by name and nothing is written', async (t) => {
    const rig = await setup(t);
    const big = 'x'.repeat(9_000);
    const ops = Array.from({ length: 700 }, (_unused, index) => addSticky(`big_${index}`, big));
    const error = await refusal(storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops }));
    assert.equal(error.message, BOARD_SAVE_TOO_LARGE_MESSAGE);
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
  });

  test('a save that changes nothing writes nothing and raises no event', async (t) => {
    const rig = await setup(t);
    const answer = await storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Pricing')] });
    assert.equal(answer.sha, BASE);
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
    assert.deepEqual(rig.events.filter((event) => event.origin === 'user'), []);
  });
});

describe('board patch: retries', () => {
  test('the same (writer, seq) answers what the first answered and saves once', async (t) => {
    const rig = await setup(t);
    let replaces = 0;
    const store = storeOf(rig, {
      replaceFile: (file, expected, data) => {
        replaces += 1;
        return replaceFileIfHashUnchanged(file, expected, data);
      },
    });
    const body = { base: BASE, writer: WRITER, seq: 7, ops: [setText('st_1', 'Once')] };
    const first = await store.patch(target(rig), body);
    // The retry still names the old base: without the memo it would answer 409 stale.
    const second = await store.patch(target(rig), structuredClone(body));
    assert.deepEqual(second, first);
    assert.equal(replaces, 1);
    assert.equal(rig.events.filter((event) => event.origin === 'user').length, 1);
  });

  test('the same number with other changes is refused; after the memo time it is a new save', async (t) => {
    const rig = await setup(t);
    let clock = 1_000_000;
    const store = storeOf(rig, { now: () => clock, memoMs: 1000 });
    const first = await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 7, ops: [setText('st_1', 'Once')] });
    const error = await refusal(store.patch(target(rig), { base: first.sha, writer: WRITER, seq: 7, ops: [setText('st_1', 'Other')] }));
    assert.equal(error.code, 'bad-request');
    assert.equal(error.message, BOARD_SEQ_REUSED_MESSAGE);
    clock += 1001;
    const later = await store.patch(target(rig), { base: first.sha, writer: WRITER, seq: 7, ops: [setText('st_1', 'Other')] });
    assert.notEqual(later.sha, first.sha);
  });

  test('a file another program holds is tried again, then answers 409 conflict with its sentence', async (t) => {
    const rig = await setup(t);
    let calls = 0;
    const store = storeOf(rig, {
      replaceFile: async (file, expected, data) => {
        calls += 1;
        return calls <= 2 ? 'busy' : replaceFileIfHashUnchanged(file, expected, data);
      },
    });
    await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Saved on the third try')] });
    assert.equal(calls, 3);

    const stuck = storeOf(rig, { replaceFile: async () => 'busy' });
    const error = await refusal(stuck.patch(target(rig), { base: sha256(await rig.bytes()), writer: WRITER, seq: 2, ops: [setText('st_1', 'Never')] }));
    assert.equal(error.code, 'conflict');
    assert.equal(error.message, BOARD_BUSY_MESSAGE);
    assert.equal(await rig.ctx.selfWrites.isEcho(SLUG, 'board.json', rig.dir), false, 'the unwritten bytes are not remembered as ours');
  });

  test('changes sent through a text upload are read once and saved like inline ones', async (t) => {
    const rig = await setup(t);
    const uploadId = rig.ctx.seedUpload(JSON.stringify([setText('st_1', 'Uploaded')]));
    const store = storeOf(rig);
    const first = await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 3, uploadId });
    assert.match((await rig.bytes()).toString('utf8'), /"text":"Uploaded"/);
    // The upload is gone after the first read; the retry is answered from memory.
    assert.deepEqual(await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 3, uploadId }), first);
    const bad = rig.ctx.seedUpload('{not json');
    assert.equal((await refusal(store.patch(target(rig), { base: first.sha, writer: WRITER, seq: 4, uploadId: bad }))).code, 'bad-request');
  });
});

describe('board patch: files it must never write over', () => {
  test('a half-written board.json (the agent mid-write) answers stale and is left exactly as it is', async (t) => {
    const half = BOARD_TEXT.slice(0, 120);
    const rig = await setup(t, half);
    const error = await refusal(storeOf(rig).patch(target(rig), { base: sha256(half), writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
    assert.equal(error.code, 'stale');
    assert.equal((await rig.bytes()).toString('utf8'), half);
    assert.deepEqual(await versionsOf(rig), []);
  });

  test('a board.json that is a link is refused with its sentence, and the link\'s target is never written', async (t) => {
    const rig = await setup(t, null);
    const outside = await rig.tmp.write('outside-board.json', BOARD_TEXT);
    try {
      await symlink(outside, rig.file);
    } catch {
      return t.skip('this platform does not allow symlinks here');
    }
    const error = await refusal(storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
    assert.equal(error.code, 'invalid');
    assert.equal(error.message, BOARD_LINK_MESSAGE);
    assert.equal(await readFile(outside, 'utf8'), BOARD_TEXT);
  });

  test('a board.json that is a folder is refused the same way', async (t) => {
    const rig = await setup(t, null);
    await mkdir(rig.file);
    const error = await refusal(storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
    assert.equal(error.message, BOARD_LINK_MESSAGE);
  });

  test('a board.json over 5 MB is refused before it is parsed, and a missing one answers stale', async (t) => {
    const rig = await setup(t, `${' '.repeat(BOARD_FILE_BYTES_MAX)}{}`);
    const before = await rig.bytes();
    const error = await refusal(storeOf(rig).patch(target(rig), { base: sha256(before), writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
    assert.equal(error.message, BOARD_TOO_LARGE_MESSAGE);
    assert.ok((await rig.bytes()).equals(before));
    await rm(rig.file);
    assert.equal((await refusal(storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 2, ops: [setText('st_1', 'New')] }))).code, 'stale');
  });

  test('a board saved by a newer Design Chamber is never written: 409 with its sentence', async (t) => {
    const newer = BOARD_TEXT.replace('board@1', 'board@2');
    const rig = await setup(t, newer);
    const error = await refusal(storeOf(rig).patch(target(rig), { base: sha256(newer), writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
    assert.equal(error.code, 'conflict');
    assert.equal(error.message, BOARD_NEWER_MESSAGE);
    assert.equal((await rig.bytes()).toString('utf8'), newer);
  });

  test('keys and item types this build does not know survive a save unchanged', async (t) => {
    const board = {
      schema: 'design-chamber/board@1',
      futureTop: { keep: [1, 2, 3] },
      pages: [
        {
          id: 'pg_1',
          title: 'Ideas',
          futurePage: 'kept',
          items: [
            { id: 'st_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Pricing', futureKey: { nested: true } },
            { id: 'ho_1', type: 'hologram', x: 500, y: 0, w: 100, h: 100, beam: 'blue' },
          ],
        },
      ],
    };
    const text = `${JSON.stringify(board)}\n`;
    const rig = await setup(t, text);
    await storeOf(rig).patch(target(rig), { base: sha256(text), writer: WRITER, seq: 1, ops: [setText('st_1', 'Changed')] });
    const after = JSON.parse((await rig.bytes()).toString('utf8')) as typeof board;
    assert.deepEqual(after.futureTop, board.futureTop);
    assert.equal(after.pages[0]?.futurePage, 'kept');
    assert.deepEqual(after.pages[0]?.items[0], { ...board.pages[0]?.items[0], text: 'Changed' });
    assert.deepEqual(after.pages[0]?.items[1], board.pages[0]?.items[1]);
  });
});

describe('board patch: the disk says no', () => {
  test('a full disk while the version is taken answers 422 "The disk is full.", writes nothing and raises no event', async (t) => {
    const rig = await setup(t);
    const real = ensureArtifactVersions(rig.ctx);
    for (const [code, message] of [['ENOSPC', BOARD_DISK_FULL_MESSAGE], ['EDQUOT', BOARD_DISK_FULL_MESSAGE], ['EROFS', BOARD_NOT_WRITABLE_MESSAGE]] as const) {
      const versions = { ...real, userEdit: () => Promise.reject(Object.assign(new Error(`${code}: the snapshot failed`), { code })) } as typeof real;
      const error = await refusal(storeOf(rig, { versions }).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] }));
      assert.equal(error.status, 422, code);
      assert.equal(error.code, 'invalid', code);
      assert.equal(error.message, message, code);
    }
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
    assert.deepEqual(rig.events.filter((event) => event.origin === 'user'), []);
    // A refusal of the service's own (an ApiError) passes through as it is.
    const versions = { ...real, userEdit: () => Promise.reject(new ApiError('conflict', 'Busy.')) } as typeof real;
    assert.equal((await refusal(storeOf(rig, { versions }).patch(target(rig), { base: BASE, writer: WRITER, seq: 2, ops: [setText('st_1', 'New')] }))).message, 'Busy.');
  });

  test('a board folder that can\'t be written answers 422 with its sentence and the file is unchanged', async (t) => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('folder modes do not refuse writes here');
    const rig = await setup(t);
    await chmod(rig.dir, 0o555);
    // Put back before the test ends: the scratch root is removed by an earlier-registered hook.
    const error = await refusal(storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] })).finally(() => chmod(rig.dir, 0o755));
    assert.equal(error.status, 422);
    assert.equal(error.message, BOARD_NOT_WRITABLE_MESSAGE);
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
    assert.deepEqual(rig.events.filter((event) => event.origin === 'user'), []);
  });
});

describe('board patch: the request', () => {
  test('a body with an unknown key, a bad base, writer or number, both or neither of ops and uploadId, or a bad op is 400 and nothing is written', async (t) => {
    const rig = await setup(t);
    const store = storeOf(rig);
    const good = { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'New')] };
    const bodies: unknown[] = [
      null,
      [],
      { ...good, extra: 1 },
      { ...good, base: 'abc' },
      { ...good, base: `${BASE}00` },
      { ...good, writer: 'someone' },
      { ...good, writer: 'w_../../etc' },
      { ...good, seq: -1 },
      { ...good, seq: 1.5 },
      { ...good, seq: '1' },
      { base: BASE, writer: WRITER, seq: 1 },
      { ...good, uploadId: 'u_abcdefgh1234' },
      { ...good, ops: 'not a list' },
      { base: BASE, writer: WRITER, seq: 1, uploadId: '../../etc/passwd' },
      { ...good, ops: [{ op: 'set', id: '../st_1', props: { text: 'x' } }] },
      { ...good, ops: [{ op: 'set', id: 'st_1', props: { text: 'x' }, system: true }] },
      { ...good, ops: [{ op: 'launch', id: 'st_1' }] },
      { ...good, ops: [{ op: 'set', id: 'st_1', props: { id: 'other' } }] },
    ];
    for (const body of bodies) {
      const error = await refusal(store.patch(target(rig), body));
      assert.equal(error.code, 'bad-request', JSON.stringify(body));
    }
    assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
    assert.deepEqual(await versionsOf(rig), []);
  });
});

describe('board patch: the hand-changes ledger', () => {
  test('saves on one board page are one entry under a new number, with the text quoted as fields', async (t) => {
    const rig = await setup(t);
    const store = storeOf(rig);
    const first = await store.patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Pricing tiers'), addSticky('st_2', 'Risks')] });
    const one = await store.ledger.read(SLUG, rig.dir);
    assert.equal(one.ledger.length, 1);
    const entry = one.ledger[0];
    assert.ok(entry !== undefined && entry.kind === 'board');
    assert.equal(entry.page, 'pg_1');
    assert.equal(entry.pageTitle, 'Ideas');
    assert.deepEqual(entry.added, [{ id: 'st_2', type: 'sticky', text: 'Risks' }]);
    assert.deepEqual(entry.text, [{ id: 'st_1', before: 'Pricing', after: 'Pricing tiers' }]);

    await store.patch(target(rig), { base: first.sha, writer: WRITER, seq: 2, ops: [{ op: 'set', id: 'st_2', props: { x: 900 } }, { op: 'remove', id: 'sec_1' }] });
    const two = await store.ledger.read(SLUG, rig.dir);
    assert.equal(two.ledger.length, 1, 'the second save joined the first entry');
    const merged = two.ledger[0];
    assert.ok(merged !== undefined && merged.kind === 'board');
    assert.ok(merged.seq > entry.seq, 'a joined entry takes a new number, so a clear up to the old one keeps it');
    assert.equal(merged.moved, 1);
    assert.deepEqual(merged.deleted, [{ id: 'sec_1', text: 'Later' }]);
    assert.deepEqual(merged.added.map((item) => item.id), ['st_2']);
  });

  test('positions saved for items that had none are Design Chamber\'s, not moves of the user\'s; the user\'s own move is', async (t) => {
    const text = `${JSON.stringify({
      schema: 'design-chamber/board@1',
      pages: [{ id: 'pg_1', title: 'Ideas', items: [{ id: 'sec', type: 'section', x: 0, y: 0, title: 'S' }, { id: 'st_1', type: 'sticky', text: 'A', in: 'sec' }, { id: 'st_2', type: 'sticky', text: 'B', in: 'sec' }, { id: 'st_3', type: 'sticky', text: 'C', x: 900, y: 0 }] }],
    })}\n`;
    const parsed = parseBoard(text);
    assert.ok(parsed.ok);
    const placing = missingPlacementOps(parsed.board.pages[0] as BoardPage);
    assert.deepEqual(placing.map((op) => (op.op === 'set' ? op.id : op.op)), ['st_1', 'st_2'], 'the section has its place, and its size is never saved');
    const rig = await setup(t, text);
    const store = storeOf(rig);
    // Mutation: compare with the file as it was: moved is 2.
    const first = await store.patch(target(rig), { base: sha256(text), writer: WRITER, seq: 1, ops: [...placing, setText('st_1', 'New words')] });
    const one = (await store.ledger.read(SLUG, rig.dir)).ledger[0];
    assert.ok(one !== undefined && one.kind === 'board');
    assert.deepEqual([one.moved, one.resized, one.restyled, one.text], [0, 0, 0, [{ id: 'st_1', before: 'A', after: 'New words' }]]);
    // The user's own moves and resizes count, in the same save as the placement or a later one.
    await store.patch(target(rig), { base: first.sha, writer: WRITER, seq: 2, ops: [{ op: 'set', id: 'st_2', props: { x: 400, y: 400 } }, { op: 'set', id: 'sec', props: { w: 1_500, h: 900 } }] });
    const two = (await store.ledger.read(SLUG, rig.dir)).ledger[0];
    assert.ok(two !== undefined && two.kind === 'board');
    assert.deepEqual([two.moved, two.resized], [1, 1]);

    const both = await setup(t, text);
    await storeOf(both).patch(target(both), { base: sha256(text), writer: WRITER, seq: 1, ops: [...placing, { op: 'set', id: 'st_2', props: { x: 400, y: 400 } }, { op: 'set', id: 'st_3', props: { w: 300, h: 300 } }] });
    const three = (await storeOf(both).ledger.read(SLUG, both.dir)).ledger[0];
    assert.ok(three !== undefined && three.kind === 'board');
    assert.deepEqual([three.moved, three.resized], [1, 1]);
  });

  test('a ledger that can\'t be written never fails the save', async (t) => {
    const rig = await setup(t);
    // `.chamber` as a plain file: the ledger has nowhere to go.
    await rig.tmp.write(`${SLUG}/.chamber`, 'not a folder');
    const answer = await storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Saved anyway')] });
    assert.equal(answer.sha, sha256(await rig.bytes()));
    assert.ok(rig.ctx.logs.some((line) => line.event === 'board.ledger-not-saved'));
    // The log names the slug and a code, never board text.
    assert.ok(!JSON.stringify(rig.ctx.logs).includes('Saved anyway'));
  });
});

test('a board keeps versions: a manual version, an edit, then a restore brings the board back', async (t) => {
  const rig = await setup(t);
  const versions = ensureArtifactVersions(rig.ctx);
  const manual = await versions.create(SLUG, 'manual');
  assert.ok(manual !== null);
  await storeOf(rig).patch(target(rig), { base: BASE, writer: WRITER, seq: 1, ops: [setText('st_1', 'Edited')] });
  assert.notEqual((await rig.bytes()).toString('utf8'), BOARD_TEXT);
  await versions.restore(SLUG, manual.id);
  assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
  // The service's own files are never part of a version.
  const { entry } = await versions.readTree(SLUG, manual.id);
  assert.deepEqual(Object.keys(entry.files).sort(), ['artifact.json', 'board.json']);
  assert.ok(path.isAbsolute(rig.dir));
});
