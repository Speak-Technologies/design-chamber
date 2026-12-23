// The open board's save loop and merge (whiteboard technical AD-7, AD-8, AD-9; §19.3 `sync.test.ts`): what the user
// did is never lost when the agent writes during a save, when a save fails or its answer is lost, and when the file
// keeps changing. Mutations that must turn this file red are named on the tests they belong to.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_BUSY_RETRIES, BOARD_STALE_WAIT_MS, boardDraftKey } from '../../../src/guest/whiteboard/doc.ts';
import type { DocNotice, DocSaveState } from '../../../src/guest/whiteboard/notices.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_PATCH_INLINE_CHARS_MAX, BOARD_REBASE_ATTEMPTS, BOARD_SAVE_DEBOUNCE_MS, BOARD_SAVE_MAX_WAIT_MS } from '../../../src/shared/limits.ts';
import type { ChromeNotice, SaveState } from '../../../src/ui/whiteboard/chrome/port.ts';
import { createRig, itemOf, moveTo, settle, setText, sha, SLUG, START, viewIsFile, WRITER, type Rig } from './rig.ts';
import type { BoardDoc, DocDraftStore } from '../../../src/guest/whiteboard/doc.ts';

const isPatch = (request: { method: string; path: string }): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');
const kinds = (notices: readonly DocNotice[]): string[] => notices.map((notice) => notice.kind);
const refusal = (status: number, error: string, message: string) => ({ status, body: JSON.stringify({ error, message }) });

// The doc's notices and save state are the chrome's own shapes (src/ui/whiteboard/chrome/port.ts), both ways.
const pinNotice = (notice: DocNotice): ChromeNotice => notice;
const pinBack = (notice: Exclude<ChromeNotice, { kind: 'removed-editing' }>): DocNotice => notice;
const pinSave = (state: DocSaveState): SaveState => state;
void [pinNotice, pinBack, pinSave];

describe('saving', () => {
  test('a change is on the board at once, saved after the debounce with the base, the writer and a number, and its echo raises nothing', async () => {
    const rig = createRig();
    const doc = await rig.open();
    assert.equal(doc.state().phase, 'ready');
    assert.deepEqual(doc.state().save, { kind: 'saved' });

    assert.deepEqual(doc.apply([setText('st_1', 'Pricing tiers')], 'Edit text'), { ok: true, changed: true });
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Pricing tiers');
    assert.deepEqual(doc.state().save, { kind: 'saving' });
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS - 1);
    assert.equal(rig.patches().length, 0, 'not before the debounce');
    await rig.clock.advance(1);
    assert.deepEqual(rig.patches(), [{ base: sha(serializeBoard(START)), writer: WRITER, seq: 1, ops: [setText('st_1', 'Pricing tiers')] }]);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.ok(viewIsFile(doc.state(), rig));

    // A second save before the feed is read: the echo of the first names a sha that is no longer the board's.
    doc.apply([setText('st_2', 'Launch day')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    // Mutation: treat our own writer as someone else (drop the `event.writer === writer` line): the echoes are read.
    const before = rig.requests.length;
    const events = await rig.deliver();
    assert.deepEqual(events.map((event) => event.writer), [WRITER, WRITER]);
    assert.equal(rig.requests.length, before, 'our own echo is not read');
    assert.deepEqual(doc.state().notices, []);
    doc.dispose();
  });

  test('quick changes go in one save, a change during a save goes in the next, and nobody waits longer than the max', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'a')], 'Edit text');
    await rig.clock.advance(400);
    doc.apply([setText('st_2', 'b')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.deepEqual(rig.patches().map((patch) => [patch.seq, patch.ops?.length]), [[1, 2]]);

    // A change made while the save is out stays queued and is saved with the next number.
    rig.between = (request) => {
      if (isPatch(request) && rig.patches().length === 2) doc.apply([setText('st_3', 'during')], 'Edit text');
    };
    doc.apply([setText('st_1', 'c')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().pending, 1);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.deepEqual(rig.patches().map((patch) => patch.seq), [1, 2, 3]);
    assert.ok(viewIsFile(doc.state(), rig));

    // Typing on and on: the first unsaved change is saved by the max wait.
    const sent = rig.patches().length;
    for (let n = 0; n < 7; n += 1) {
      doc.apply([setText('st_2', `typing ${n}`)], 'Edit text');
      await rig.clock.advance(500);
      if (rig.patches().length > sent) break;
    }
    assert.ok(rig.patches().length > sent, `a save within ${BOARD_SAVE_MAX_WAIT_MS} ms`);
    await rig.drain(doc);
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('a change the board cannot hold is refused with a sentence and nothing is queued', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const refused = doc.apply([{ op: 'set', id: 'st_1', props: { w: -5 } }], 'Resize');
    assert.equal(refused.ok, false);
    assert.match(refused.ok ? '' : refused.message, /^That change can't be made: /);
    const unknown = doc.apply([{ op: 'launch' } as unknown as BoardOp], 'Nothing');
    assert.equal(unknown.ok, false);
    assert.deepEqual(doc.apply([setText('st_1', 'Pricing')], 'Same'), { ok: true, changed: false });
    assert.equal(doc.state().pending, 0);
    assert.equal(doc.state().canUndo, false);
    assert.equal(itemOf(doc.state().board, 'st_1')?.w, 200);
    doc.dispose();
  });

  test('a change holding an undefined value is refused, so it never sits in the queue for ever', async () => {
    const rig = createRig();
    const doc = await rig.open();
    // JSON drops `undefined`: sent, this would be a save of nothing, refused every time, with every later change behind it.
    const refused = doc.apply([{ op: 'set', id: 'st_1', props: { text: undefined } as unknown as Record<string, string> }], 'Edit text');
    assert.deepEqual(refused, { ok: false, message: "A change holds a value Design Chamber can't save." });
    const nested = doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', text: 'New', x: undefined } } as unknown as BoardOp], 'Add');
    assert.equal(nested.ok, false);
    assert.deepEqual([doc.state().pending, doc.state().canUndo], [0, false]);
    doc.apply([setText('st_2', 'a later, ordinary change')], 'Edit text');
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'st_2')?.text, 'a later, ordinary change');
    assert.deepEqual([doc.state().pending, doc.state().save], [0, { kind: 'saved' }]);
    doc.dispose();
  });

  test('a save too long for one request goes through an upload', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const ops: BoardOp[] = Array.from({ length: 90 }, (_, n) => ({ op: 'add', page: 'pg_1', item: { id: `big_${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200, text: 'words '.repeat(150) } }));
    assert.ok(JSON.stringify(ops).length > BOARD_PATCH_INLINE_CHARS_MAX);
    assert.equal(doc.apply(ops, 'Paste').ok, true);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    const [patch] = rig.patches();
    assert.equal(typeof patch?.uploadId, 'string');
    assert.equal(patch?.ops, undefined);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('an uploaded save: a lost answer is asked again with the same upload, a stale one goes out as a new upload under a new number', async () => {
    const big = (tag: string): BoardOp[] => Array.from({ length: 90 }, (_, n) => ({ op: 'add', page: 'pg_1', item: { id: `${tag}_${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200, text: 'words '.repeat(150) } }));
    const rig = createRig();
    const doc = await rig.open();
    let lose = true;
    rig.intercept = (request) => (isPatch(request) && lose ? ((lose = false), 'lose') : undefined);
    doc.apply(big('a'), 'Paste');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().save.kind, 'failed');
    await rig.clock.advance(2_000);
    const [first, again] = rig.patches();
    // Mutation: upload again for the retry (build a new request instead of sending `flight`): the service answers
    // 400 "already made with other changes" and this is not a 200.
    assert.deepEqual(again, first);
    assert.equal(typeof first?.uploadId, 'string');
    assert.deepEqual(rig.patchAnswers.map((answer) => answer.status), [200, 200]);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.equal(rig.file().pages[0]?.items.length, 93);

    // Stale: the service took the upload and refused the save, so the next try is a new upload and a new number.
    doc.apply(big('b'), 'Paste');
    rig.agent([setText('st_1', 'Agent')]);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    const [, , third, fourth] = rig.patches();
    assert.notEqual(third?.uploadId, fourth?.uploadId);
    assert.deepEqual([third?.seq, fourth?.seq], [2, 3]);
    assert.deepEqual(rig.patchAnswers.map((answer) => answer.status), [200, 200, 409, 200]);
    assert.equal(rig.file().pages[0]?.items.length, 183);
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('flush saves now and says whether everything is saved', async () => {
    const rig = createRig();
    const doc = await rig.open();
    assert.equal(await doc.flush(), true);
    doc.apply([setText('st_1', 'now')], 'Edit text');
    const done = doc.flush();
    assert.equal(await done, true);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'now');
    rig.intercept = (request) => (isPatch(request) ? refusal(422, 'invalid', 'The disk is full.') : undefined);
    doc.apply([setText('st_1', 'later')], 'Edit text');
    assert.equal(await doc.flush(), false);
    // While the file is broken nothing can be saved: flush says so at once instead of waiting for ever.
    rig.intercept = null;
    rig.agent('{');
    await rig.deliver();
    await rig.clock.advance(1_500);
    assert.match(doc.state().readOnlyReason ?? '', /read only/);
    assert.equal(await doc.flush(), false);
    assert.equal(doc.state().pending, 1);
    doc.dispose();
  });

  test('more changes than one save holds go out as two saves, whole actions each; one action over the limit is refused', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const many = (tag: string): BoardOp[] => Array.from({ length: 3_000 }, (_, n) => setText('st_1', `${tag}${n}`));
    assert.equal(doc.apply(many('a'), 'Replace all').ok, true);
    assert.equal(doc.apply(many('b'), 'Replace all').ok, true);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    await rig.drain(doc);
    assert.deepEqual(rig.patchAnswers.map((answer) => answer.status), [200, 200]);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'b2999');
    assert.deepEqual(doc.apply(Array.from({ length: 5_001 }, (_, n) => setText('st_1', `v${n}`)), 'Replace all'), { ok: false, message: 'One save holds up to 5,000 changes.' });
    assert.equal(doc.state().pending, 0);
    doc.dispose();
  });
});

describe('the newest undo step', () => {
  test('lastStep tells the newest step to undo without taking it', async () => {
    const rig = createRig();
    const doc = await rig.open();
    assert.equal(doc.lastStep(), null);
    doc.apply([setText('st_1', 'One')], 'Edit text');
    doc.apply([setText('st_2', 'Two')], 'Edit text 2');
    assert.deepEqual(doc.lastStep(), { label: 'Edit text 2', ops: [setText('st_2', 'Two')], order: 2 });
    assert.deepEqual(doc.lastStep()?.label, 'Edit text 2', 'reading it again takes nothing');
    doc.undo();
    assert.equal(doc.lastStep()?.label, 'Edit text');
    doc.dispose();
  });
});

describe('the page of the next step', () => {
  test('stepPage names the page Undo and Redo change something on, for an item that is there and one that is not', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const home = doc.state().board?.pages[0]?.id;
    assert.ok(home !== undefined);
    assert.deepEqual([doc.stepPage('undo'), doc.stepPage('redo')], [null, null]);
    doc.apply([setText('st_1', 'One')], 'Edit text');
    assert.equal(doc.stepPage('undo'), home);
    doc.undo();
    assert.deepEqual([doc.stepPage('undo'), doc.stepPage('redo')], [null, home]);
    doc.apply([{ op: 'page-add', page: { id: 'other', title: 'Other', parent: null }, index: 1 }], '', { system: true });
    doc.apply([{ op: 'add', page: 'other', item: { id: 'st_9', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'New' } }], 'Add');
    assert.equal(doc.stepPage('undo'), 'other');
    doc.undo();
    assert.equal(doc.stepPage('redo'), 'other', 'its item is gone from the board: the step names the page');
    doc.dispose();
  });
});

describe('the agent removes a page', () => {
  test('the notice names the page that went, not a page that is left, and has nothing to show', async () => {
    const two: BoardFile = { ...START, pages: [...START.pages, { id: 'pg_2', title: 'Risks', items: [{ id: 'st_9', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Owner' }] as BoardItem[] }] };
    const rig = createRig(two);
    const doc = await rig.open();
    rig.agent(serializeBoard({ ...two, pages: two.pages.filter((page) => page.id !== 'pg_1') }));
    await rig.deliver();
    const notice = doc.state().notices.find((entry) => entry.kind === 'agent-change');
    assert.ok(notice?.kind === 'agent-change');
    // Mutation: fall back to the first page left (the old rule): pageId 'pg_2', pageTitle 'Risks'.
    assert.deepEqual([notice.pageId, notice.pageTitle], ['pg_1', 'Ideas']);
    assert.equal(doc.noticeChange(notice.id), null, 'the page is gone: nothing to show');
    doc.dispose();
  });
});

describe('the agent writes while the user has unsaved changes', () => {
  test('a stale save is read, rebased and sent again with the same number; both changes are in the file', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    rig.agent([setText('st_2', 'Agent wrote this')]);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    // The rebase left the user's changes as they were, so they go out again under the same number.
    // Mutation: bump the number on every stale answer (`seq += 1` in the stale branch): the second save is number 2.
    assert.deepEqual(rig.patches().map((patch) => patch.seq), [1, 1]);
    assert.deepEqual(rig.patches()[0]?.ops, rig.patches()[1]?.ops);
    assert.notEqual(rig.patches()[0]?.base, rig.patches()[1]?.base);
    assert.deepEqual(rig.patchAnswers.map((answer) => answer.status), [409, 200]);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Mine');
    assert.equal(itemOf(rig.file(), 'st_2')?.text, 'Agent wrote this');
    assert.ok(viewIsFile(doc.state(), rig));
    assert.deepEqual(doc.state().save, { kind: 'saved' });

    const [notice] = doc.state().notices;
    assert.deepEqual(notice, { kind: 'agent-change', id: notice?.id, count: 1, pageId: 'pg_1', pageTitle: 'Ideas', clashes: [], undoable: true, prunedUndo: false });
    assert.deepEqual(doc.noticeChange(notice?.id ?? ''), { pageId: 'pg_1', ids: ['st_2'] });
    // The agent's own event arrives after the merge: the file is already this one, so nothing more is said.
    await rig.deliver();
    assert.equal(doc.state().notices.length, 1);
    doc.dispose();
  });

  test('two new topics whose ids the agent took before the save: both of the user’s texts are in the file', async () => {
    const withMap: BoardFile = {
      ...START,
      pages: START.pages.map((page) => ({ ...page, items: [...page.items, { id: 'mm_1', type: 'mindmap', x: 900, y: 0, root: { id: 't_1', text: 'Root', children: [{ id: 't_2', text: 'A' }] } } as BoardItem] })),
    };
    const rig = createRig(withMap);
    const doc = await rig.open();
    doc.apply([{ op: 'topic-add', map: 'mm_1', parent: 't_1', index: 1, topic: { id: 't_3', text: '' } }], 'Add topic');
    doc.apply([{ op: 'topic-add', map: 'mm_1', parent: 't_1', index: 2, topic: { id: 't_4', text: '' } }], 'Add topic');
    doc.apply([{ op: 'topic-set', map: 'mm_1', id: 't_3', props: { text: 'first idea' } }], 'Edit topic');
    doc.apply([{ op: 'topic-set', map: 'mm_1', id: 't_4', props: { text: 'second idea' } }], 'Edit topic');
    rig.agent([
      { op: 'topic-add', map: 'mm_1', parent: 't_2', index: 0, topic: { id: 't_3', text: 'agent sub 1' } },
      { op: 'topic-add', map: 'mm_1', parent: 't_2', index: 1, topic: { id: 't_4', text: 'agent sub 2' } },
    ]);
    await rig.drain(doc);
    await settle();
    // Mutation: let a fresh id be one another add of the same merge was given: "first idea" is folded away.
    const texts = JSON.stringify(itemOf(rig.file(), 'mm_1')?.root);
    for (const text of ['first idea', 'second idea', 'agent sub 1', 'agent sub 2']) assert.ok(texts.includes(`"${text}"`), `${text} in ${texts}`);
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('a number never carries two different saves: changes the rebase altered go out under the next number', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_same', type: 'sticky', x: 0, y: 300, w: 200, h: 200, text: 'mine' } }], 'Add');
    // The agent takes the same id: the rebase gives the user's item another one, so the save is not the save it was.
    rig.agent([{ op: 'add', page: 'pg_1', item: { id: 'st_same', type: 'sticky', x: 500, y: 300, w: 200, h: 200, text: 'the agent’s' } }]);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    const [first, second] = rig.patches();
    assert.notDeepEqual(first?.ops, second?.ops);
    // Mutation: always reuse the number after a stale answer (drop the `sentUnder !== body` check): both are number 1.
    assert.deepEqual([first?.seq, second?.seq], [1, 2]);
    assert.deepEqual(rig.patchAnswers.map((answer) => answer.status), [409, 200]);
    assert.equal(rig.file().pages[0]?.items.filter((item) => item.text === 'mine').length, 1);
    assert.ok(viewIsFile(doc.state(), rig));
    // The next save does not ride on a used number either.
    doc.apply([setText('st_1', 'next')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(rig.patches()[2]?.seq, 3);
    doc.dispose();
  });

  test('the agent writes between the save and its answer: the next read merges it and the save is not repeated', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    rig.between = (request) => {
      if (!isPatch(request)) return;
      rig.between = null;
      rig.agent([setText('st_3', 'After your save')]);
    };
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    await rig.deliver();
    assert.equal(rig.patches().length, 1);
    assert.equal(itemOf(doc.state().board, 'st_3')?.text, 'After your save');
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Mine');
    assert.ok(viewIsFile(doc.state(), rig));
    assert.deepEqual(kinds(doc.state().notices), ['agent-change']);
    doc.dispose();
  });

  test('text the agent also changed: the agent wins, the clash is listed, and Use mine puts the user’s text back as one undo step', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine'), moveTo('st_1', 40, 50)], 'Edit');
    rig.agent([setText('st_1', 'Theirs'), moveTo('st_1', 900, 900)]);
    await rig.deliver();
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'agent-change');
    assert.deepEqual(notice.clashes, [{ id: 'st_1', label: 'Theirs', fields: ['text'] }]);
    // Positions are the user's: no clash, the user's place stands.
    assert.deepEqual([itemOf(doc.state().board, 'st_1')?.text, itemOf(doc.state().board, 'st_1')?.x], ['Theirs', 40]);

    // Mutation: make `useMine` a no-op (or apply an empty list): the file keeps "Theirs".
    assert.deepEqual(doc.useMine(notice.id, 'st_1'), { ok: true, changed: true });
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Mine');
    const after = doc.state().notices[0];
    assert.ok(after?.kind === 'agent-change' && after.clashes.length === 0);
    await rig.drain(doc);
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.text, itemOf(rig.file(), 'st_1')?.x], ['Mine', 40]);
    assert.equal(doc.undo(), true);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Theirs');
    doc.dispose();
  });

  test('the agent removed what the user was editing: listed as removed, and Put it back re-adds the user’s version', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_2', 'Still needed')], 'Edit text');
    rig.agent([{ op: 'remove', id: 'st_2' }]);
    await rig.deliver();
    assert.equal(itemOf(doc.state().board, 'st_2'), null);
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'agent-change');
    assert.deepEqual(notice.clashes, [{ id: 'st_2', label: 'Still needed', fields: ['removed'] }]);
    assert.deepEqual(doc.putBack(notice.id), { ok: true, changed: true });
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'st_2')?.text, 'Still needed');
    doc.dispose();
  });

  test('a file that keeps changing: five tries, then the save waits with its sentence, and it is saved once the file settles', async () => {
    const rig = createRig();
    const doc = await rig.open();
    // The agent rewrites the file just before each of the first eight saves arrives.
    let writes = 0;
    rig.intercept = (request) => {
      if (isPatch(request) && writes < 8) rig.agent([setText('st_3', `agent ${(writes += 1)}`)]);
      return undefined;
    };
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    // Mutation: drop the cap (`staleRuns >= BOARD_REBASE_ATTEMPTS`): all nine saves go out at once and this is 9.
    assert.equal(rig.patches().length, BOARD_REBASE_ATTEMPTS);
    assert.deepEqual(doc.state().save, { kind: 'waiting' });
    assert.ok(rig.patches().every((patch) => patch.seq === 1));
    await rig.clock.advance(BOARD_STALE_WAIT_MS - 1);
    assert.equal(rig.patches().length, BOARD_REBASE_ATTEMPTS, 'nothing is sent while it waits');
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Mine', 'the change stays on the board');
    assert.equal(doc.state().pending, 1);

    // After the wait it tries again: three more stale answers, then the file has settled and the save is made.
    await rig.clock.advance(1);
    assert.equal(rig.patches().length, 9);
    assert.deepEqual(rig.patchAnswers.map((answer) => answer.status), [409, 409, 409, 409, 409, 409, 409, 409, 200]);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Mine');
    assert.ok(viewIsFile(doc.state(), rig));
    // One notice for the whole burst.
    assert.deepEqual(kinds(doc.state().notices), ['agent-change']);
    doc.dispose();
  });

  test('several agent writes while one notice is up join it, and Show names the page with the most changes', async () => {
    const rig = createRig();
    const doc = await rig.open();
    rig.agent([setText('st_1', 'one')]);
    await rig.deliver();
    rig.agent([setText('st_2', 'two'), setText('st_1', 'one again')]);
    await rig.deliver();
    rig.agent([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 0, y: 400, w: 200, h: 200, text: 'new' } }]);
    await rig.deliver();
    const notices = doc.state().notices;
    assert.equal(notices.length, 1);
    assert.ok(notices[0]?.kind === 'agent-change');
    assert.equal(notices[0].count, 3);
    assert.deepEqual(doc.noticeChange(notices[0].id)?.ids.sort(), ['st_1', 'st_2', 'st_9']);
    doc.dismissNotice(notices[0].id);
    assert.deepEqual(doc.state().notices, []);
    // After it was dismissed the next change is a new notice.
    rig.agent([setText('st_3', 'three')]);
    await rig.deliver();
    assert.equal(doc.state().notices.length, 1);
    assert.notEqual(doc.state().notices[0]?.id, notices[0].id);
    doc.dispose();
  });

  test('Undo in the notice takes the agent’s changes back item by item and keeps what the user did since', async () => {
    const rig = createRig();
    const doc = await rig.open();
    rig.agent([setText('st_1', 'agent one'), setText('st_2', 'agent two'), { op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 0, y: 400, w: 200, h: 200, text: 'agent new' } }]);
    await rig.deliver();
    doc.apply([setText('st_3', 'mine, later')], 'Edit text');
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'agent-change' && notice.undoable);

    // One item first (A4), then the rest.
    assert.deepEqual(doc.undoAgentChange(notice.id, ['st_2']), { ok: true, changed: true });
    assert.equal(itemOf(doc.state().board, 'st_2')?.text, 'Launch');
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'agent one');
    assert.equal(doc.state().notices[0]?.kind, 'agent-change');
    assert.deepEqual(doc.undoAgentChange(notice.id), { ok: true, changed: true });
    assert.deepEqual(doc.state().notices, [{ kind: 'agent-undone', id: notice.id, count: 2 }]);
    await rig.drain(doc);
    const file = rig.file();
    assert.deepEqual([itemOf(file, 'st_1')?.text, itemOf(file, 'st_2')?.text, itemOf(file, 'st_9'), itemOf(file, 'st_3')?.text], ['Pricing', 'Launch', null, 'mine, later']);
    // It was a user step: undo brings the agent's version of those items back.
    assert.equal(doc.undo(), true);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'agent one');
    doc.dispose();
  });

  test('Redo in the undone notice brings the agent’s changes back as one step, and Undo takes them away again', async () => {
    const rig = createRig();
    const doc = await rig.open();
    rig.agent([setText('st_1', 'agent one'), setText('st_2', 'agent two'), { op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 0, y: 400, w: 200, h: 200, text: 'agent new' } }]);
    await rig.deliver();
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'agent-change');
    // Undone in two goes (one item, then the rest): Redo brings back all of it.
    doc.undoAgentChange(notice.id, ['st_2']);
    doc.undoAgentChange(notice.id);
    doc.apply([setText('st_3', 'mine, later')], 'Edit text');
    assert.equal(doc.state().notices[0]?.kind, 'agent-undone');
    // Mutation: drop the redo ops kept on the undone notice: nothing comes back.
    assert.deepEqual(doc.redoAgentChange(notice.id), { ok: true, changed: true });
    const board = doc.state().board;
    assert.deepEqual([itemOf(board, 'st_1')?.text, itemOf(board, 'st_2')?.text, itemOf(board, 'st_9')?.text, itemOf(board, 'st_3')?.text], ['agent one', 'agent two', 'agent new', 'mine, later']);
    assert.deepEqual(doc.state().notices, [], 'the undone notice goes');
    // One step of the user's own: Undo takes the agent's items away again, and leaves what the user did.
    assert.equal(doc.undo(), true);
    const again = doc.state().board;
    assert.deepEqual([itemOf(again, 'st_1')?.text, itemOf(again, 'st_2')?.text, itemOf(again, 'st_9'), itemOf(again, 'st_3')?.text], ['Pricing', 'Launch', null, 'mine, later']);
    // A notice that is gone, or never was, redoes nothing.
    assert.deepEqual(doc.redoAgentChange(notice.id), { ok: true, changed: false });
    assert.deepEqual(doc.redoAgentChange('n_none'), { ok: true, changed: false });
    doc.dispose();
  });

  test('agent changes too many for one undo step: the notice stays, Undo is no longer offered, and nothing piles up', async () => {
    const items = Array.from({ length: 2_800 }, (_, n) => ({ id: `st_${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200, text: 'v0' })) as BoardItem[];
    const rig = createRig({ ...START, pages: [{ id: 'pg_1', title: 'Ideas', items }] });
    const doc = await rig.open();
    const rewrite = (text: string): BoardOp[] => items.map((item) => setText(item.id, text));
    rig.agent(rewrite('v1'));
    await rig.deliver();
    const first = doc.state().notices[0];
    assert.ok(first?.kind === 'agent-change' && first.undoable && first.count === 2_800);
    rig.agent(rewrite('v2'));
    await rig.deliver();
    const second = doc.state().notices[0];
    assert.ok(second?.kind === 'agent-change' && !second.undoable && second.count === 2_800);
    assert.deepEqual(doc.undoAgentChange(second.id), { ok: true, changed: false });
    assert.equal(itemOf(doc.state().board, 'st_5')?.text, 'v2');
    doc.dispose();
  });

  test('another view of the same user: merged with no notice, and only a clash says so', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const other = (seq: number, ops: BoardOp[]) => rig.client.call('POST /whiteboards/:slug/board/patch', { params: { slug: SLUG }, body: { base: sha(rig.text()), writer: 'w_otherview01', seq, ops } });
    await other(1, [setText('st_2', 'from the rail')]);
    await rig.deliver();
    assert.equal(itemOf(doc.state().board, 'st_2')?.text, 'from the rail');
    assert.deepEqual(doc.state().notices, []);

    doc.apply([setText('st_1', 'page text')], 'Edit text');
    await other(2, [setText('st_1', 'rail text')]);
    await rig.deliver();
    const [notice] = doc.state().notices;
    assert.deepEqual(notice, { kind: 'other-view', id: notice?.id, clashes: [{ id: 'st_1', label: 'rail text', fields: ['text'] }] });
    doc.useMine(notice?.id ?? '', null);
    assert.deepEqual(doc.state().notices, []);
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'page text');
    doc.dispose();
  });
});

describe('a version restored, and a save whose answer was lost', () => {
  test('a restore, as the service says it, is merged without the agent’s notice; the agent’s next write still raises one', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const restore = (text: string): void => {
      rig.service.whiteboards.boards.set(SLUG, text);
      // Exactly the service's event (test/service/whiteboard/restore-event.test.ts): `files`, no list, no origin.
      rig.service.emit(SLUG, 'files');
    };
    restore(serializeBoard({ ...START, pages: START.pages.map((page) => ({ ...page, title: 'As it was on Monday' })) }));
    const events = await rig.deliver();
    assert.deepEqual(events.map((event) => [event.kind, event.files, event.origin, event.writer]), [['files', undefined, undefined, undefined]]);
    assert.equal(doc.state().board?.pages[0]?.title, 'As it was on Monday');
    // Mutation: take only `origin: 'user'` for a restore: "The agent changed 1 item" shows here.
    assert.deepEqual(doc.state().notices, []);

    // A restore to the board as it is changes nothing, and does not hush whatever comes next.
    restore(rig.text());
    await rig.deliver();
    rig.agent([setText('st_2', 'the agent wrote')]);
    await rig.deliver();
    assert.deepEqual(kinds(doc.state().notices), ['agent-change']);
    doc.dispose();
  });

  const add9: BoardOp = { op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 5, y: 5, w: 200, h: 200, text: 'New' } };
  /** The user adds st_9, the save lands and its answer is lost; then the user and the agent both go on. */
  const lostThen = async (user: BoardOp, agent: BoardOp): Promise<{ rig: Rig; doc: BoardDoc }> => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([add9], 'Add');
    let armed = true;
    rig.intercept = (request) => (armed && isPatch(request) ? ((armed = false), 'lose') : undefined);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().save.kind, 'failed');
    assert.ok(itemOf(rig.file(), 'st_9') !== null);
    doc.apply([user], 'Edit');
    rig.agent([agent]);
    await rig.deliver();
    await rig.drain(doc);
    // The lost save was asked again before anything was read. Mutation: read first (`needRead` before `flight` in
    // `pump`): the merge takes the user's own landed item for the agent's and adds it a second time.
    assert.deepEqual(rig.file().pages[0]?.items.map((item) => item.id).filter((id) => id.startsWith('st_9')), itemOf(rig.file(), 'st_9') === null ? [] : ['st_9']);
    assert.ok(viewIsFile(doc.state(), rig));
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    return { rig, doc };
  };

  test('the user edits the new item and the agent moves it: one item, with the user’s text', async () => {
    const { rig, doc } = await lostThen(setText('st_9', 'New, edited'), moveTo('st_9', 900, 900));
    assert.deepEqual([itemOf(rig.file(), 'st_9')?.text, rig.file().pages[0]?.items.length], ['New, edited', 4]);
    doc.dispose();
  });

  test('the user removes the new item and the agent moves it: it is removed', async () => {
    const { rig, doc } = await lostThen({ op: 'remove', id: 'st_9' }, moveTo('st_9', 900, 900));
    assert.deepEqual([itemOf(rig.file(), 'st_9'), rig.file().pages[0]?.items.length], [null, 3]);
    doc.dispose();
  });

  test('the user moves the new item and the agent changes its text: one item with both', async () => {
    const { rig, doc } = await lostThen(moveTo('st_9', 40, 40), setText('st_9', 'agent text'));
    assert.deepEqual([itemOf(rig.file(), 'st_9')?.x, itemOf(rig.file(), 'st_9')?.text, rig.file().pages[0]?.items.length], [40, 'agent text', 4]);
    doc.dispose();
  });

  test('the service forgot the lost save (a restart) and the file moved on with it: nothing left to save shows as Saved', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    let patches = 0;
    rig.intercept = (request) => {
      if (!isPatch(request)) return undefined;
      patches += 1;
      return patches === 1 ? 'lose' : refusal(409, 'stale', 'The board changed since your last save. Your changes are kept and saved on top of it.');
    };
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    rig.agent([setText('st_2', 'agent')]);
    await rig.deliver();
    // Was: `saving` for ever with nothing pending and no timer.
    assert.deepEqual([doc.state().pending, doc.state().save, rig.clock.pending()], [0, { kind: 'saved' }, 0]);
    assert.equal(await doc.flush(), true);
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('the service forgot the lost save and the user typed on: the later text is kept, and the agent is not blamed (KI-98)', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Pricing v2')], 'Edit text');
    let patches = 0;
    rig.intercept = (request) => {
      if (!isPatch(request)) return undefined;
      patches += 1;
      if (patches === 1) return 'lose';
      return patches === 2 ? refusal(409, 'stale', 'The board changed since your last save. Your changes are kept and saved on top of it.') : undefined;
    };
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    doc.apply([setText('st_1', 'Pricing v3, typed while the save was out')], 'Edit text');
    await rig.drain(doc);
    await settle();
    // Mutation: skip the landed prefix in `rebase`: the view and the file say "Pricing v2" behind a clash notice.
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Pricing v3, typed while the save was out');
    assert.ok(viewIsFile(doc.state(), rig));
    assert.deepEqual(doc.state().notices, []);
    doc.dispose();
  });

  test('the file cannot be read while changes wait: the save shows as failed with the reason, flush answers, and it saves once reads work', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'x')], 'Edit text');
    rig.intercept = () => 'drop';
    rig.agent([setText('st_2', 'ag')]);
    await rig.deliver();
    assert.equal(doc.state().save.kind, 'failed');
    let answer: boolean | 'waiting' = 'waiting';
    void doc.flush().then((value) => (answer = value));
    await settle();
    // Was: `saving`, and a flush that never answered.
    assert.equal(answer, false);
    assert.equal(doc.state().pending, 1);
    rig.intercept = null;
    await rig.clock.advance(60_000);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.text, itemOf(rig.file(), 'st_2')?.text], ['x', 'ag']);
    doc.dispose();
    assert.equal(rig.clock.pending(), 0);
  });
});

describe('a save that fails', () => {
  test('a refusal keeps the change on the board, says why, and Try again saves it', async () => {
    const rig = createRig();
    const doc = await rig.open();
    rig.intercept = (request) => (isPatch(request) ? refusal(422, 'invalid', 'The disk is full.') : undefined);
    doc.apply([setText('st_1', 'Keep me')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.deepEqual(doc.state().save, { kind: 'failed', reason: 'The disk is full.' });
    assert.deepEqual(doc.state().notices, [{ kind: 'save-failed', id: 'save-failed', reason: 'The disk is full.' }]);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Keep me');
    await rig.clock.advance(60_000);
    assert.equal(rig.patches().length, 1, 'a refusal is not retried on its own');

    rig.intercept = null;
    doc.retry();
    await rig.clock.advance(0);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.deepEqual(doc.state().notices, []);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Keep me');
    // The refused save was never made, so its number was used again.
    assert.deepEqual(rig.patches().map((patch) => patch.seq), [1, 1]);
    doc.dispose();
  });

  test('a lost answer: the same save is sent again exactly, the service answers from its memo, nothing is applied twice', async () => {
    const rig = createRig();
    const doc = await rig.open();
    let lose = true;
    rig.intercept = (request) => {
      if (!isPatch(request) || !lose) return undefined;
      lose = false;
      return 'lose';
    };
    doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_new', type: 'sticky', x: 0, y: 300, w: 200, h: 200, text: 'once' } }], 'Add');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().save.kind, 'failed');
    assert.equal(itemOf(rig.file(), 'st_new')?.text, 'once', 'the save did land');
    // More work while the answer is unknown: it must not ride on the number of the unknown save.
    doc.apply([setText('st_1', 'second')], 'Edit text');
    await rig.clock.advance(2_000);
    const [first, again, next] = rig.patches();
    assert.deepEqual(again, first, 'sent again exactly as it was');
    assert.equal(next?.seq, 2);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.ok(viewIsFile(doc.state(), rig));
    assert.equal(rig.file().pages[0]?.items.filter((item) => item.id === 'st_new').length, 1);
    doc.dispose();
  });

  test('a request that never arrived, then the agent writes: sent again, found stale, rebased, saved with the same number', async () => {
    const rig = createRig();
    const doc = await rig.open();
    let drop = true;
    rig.intercept = (request) => {
      if (!isPatch(request) || !drop) return undefined;
      drop = false;
      return 'drop';
    };
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().save.kind, 'failed');
    rig.agent([setText('st_2', 'Agent')]);
    await rig.deliver();
    await rig.clock.advance(2_000);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.ok(rig.patches().every((patch) => patch.seq === 1));
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.text, itemOf(rig.file(), 'st_2')?.text], ['Mine', 'Agent']);
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('a busy file is tried again a few times before the save is called failed', async () => {
    const rig = createRig();
    const doc = await rig.open();
    let busy = 2;
    rig.intercept = (request) => (isPatch(request) && (busy -= 1) >= 0 ? refusal(409, 'conflict', 'Another program is using this file. Close it and try again.') : undefined);
    doc.apply([setText('st_1', 'a')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS + 5_000);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.equal(rig.patches().length, 3);

    busy = 100;
    doc.apply([setText('st_1', 'b')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS + 60_000);
    assert.deepEqual(doc.state().save, { kind: 'failed', reason: 'Another program is using this file. Close it and try again.' });
    assert.equal(rig.patches().length, 3 + BOARD_BUSY_RETRIES + 1);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'b');
    doc.dispose();
  });
});

describe('opening, and a file that cannot be read', () => {
  test('no file yet: the sentence, then the board when the agent writes it', async () => {
    const rig = createRig(null);
    const doc = await rig.open();
    assert.deepEqual([doc.state().phase, doc.state().message, doc.state().board], ['missing', 'The agent hasn’t written this board yet.', null]);
    assert.equal(doc.apply([setText('st_1', 'x')], 'Edit text').ok, false);
    rig.agent(serializeBoard(START));
    await rig.deliver();
    assert.equal(doc.state().phase, 'ready');
    assert.ok(viewIsFile(doc.state(), rig));
    assert.deepEqual(doc.state().notices, [], 'the first board is not "a change"');
    doc.dispose();
  });

  test('opened on a broken file: the reason with its line, nothing to draw, and it opens when the file is fixed', async () => {
    const rig = createRig(serializeBoard(START).replace('"type":"sticky","x":0', '"type":"sticky","x":"left"'));
    const doc = await rig.open();
    const state = doc.state();
    assert.equal(state.phase, 'invalid');
    assert.equal(state.board, null);
    assert.match(state.message ?? '', /^This board's file can't be read: .+\.$/);
    const [notice] = state.notices;
    assert.ok(notice?.kind === 'broken-file');
    assert.deepEqual([notice.hasLastGood, notice.canRestore, typeof notice.line], [false, false, 'number']);
    rig.agent(serializeBoard(START));
    await rig.deliver();
    assert.deepEqual([doc.state().phase, doc.state().notices.length], ['ready', 0]);
    doc.dispose();
  });

  test('the agent breaks the file while it is open: nothing changes during the grace, then the last good board stays, read only, and unsaved work is saved once the file is good', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Unsaved')], 'Edit text');
    rig.agent(rig.text().slice(0, 80));
    await rig.deliver();
    // Mutation: no grace (show the broken state on the first bad read): this notice list is not empty.
    assert.deepEqual(doc.state().notices, []);
    assert.equal(doc.state().readOnlyReason, null);

    await rig.clock.advance(1_500);
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'broken-file' && notice.hasLastGood);
    assert.match(doc.state().readOnlyReason ?? '', /read only/);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Unsaved', 'the last good board with the unsaved change is still on show');
    assert.equal(doc.apply([setText('st_2', 'x')], 'Edit text').ok, false);
    assert.equal(doc.state().pending, 1);
    assert.equal(rig.text().length, 80, 'the broken file is never written over');

    // The file goes away altogether: the same state, with its own reason.
    rig.service.whiteboards.boards.set(SLUG, null);
    rig.service.emit(SLUG, 'files', ['board.json']);
    await rig.deliver();
    await rig.clock.advance(1_500);
    const gone = doc.state().notices.find((entry) => entry.kind === 'broken-file');
    assert.ok(gone?.kind === 'broken-file' && gone.reason === 'the file is gone' && gone.hasLastGood);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Unsaved');

    rig.agent(serializeBoard({ ...START, pages: START.pages.map((page) => ({ ...page, title: 'Fixed' })) }));
    await rig.deliver();
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().readOnlyReason, null);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Unsaved');
    assert.equal(rig.file().pages[0]?.title, 'Fixed');
    assert.ok(!kinds(doc.state().notices).includes('broken-file'));
    doc.dispose();
  });

  test('a half-written file that is whole again within the grace never shows as broken', async () => {
    const rig = createRig();
    const doc = await rig.open();
    const seen: string[] = [];
    doc.subscribe((state) => seen.push(...kinds(state.notices)));
    rig.agent(rig.text().slice(0, 80));
    await rig.deliver();
    await rig.clock.advance(700);
    rig.agent(serializeBoard({ ...START, pages: START.pages.map((page) => ({ ...page, items: page.items.map((item) => (item.id === 'st_1' ? ({ ...item, text: 'whole again' } as BoardItem) : item)) })) }));
    await rig.deliver();
    await rig.clock.advance(5_000);
    assert.ok(!seen.includes('broken-file'));
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'whole again');
    doc.dispose();
  });

  test('a newer board opens read only; too big and a link say so', async () => {
    const newer = createRig(serializeBoard(START).replace('board@1', 'board@2'));
    const doc = await newer.open();
    assert.equal(doc.state().phase, 'ready');
    assert.match(doc.state().readOnlyReason ?? '', /newer Design Chamber/);
    assert.deepEqual(kinds(doc.state().notices), ['newer-schema']);
    assert.equal(doc.apply([setText('st_1', 'x')], 'Edit text').ok, false);
    doc.dispose();

    for (const [state, sentence] of [['too-large', "This board's file is bigger than 5 MB, the most a board can hold."], ['link', "This board's file is a link, so Design Chamber can't open it here."]] as const) {
      const rig = createRig();
      rig.intercept = (request) => (request.path.endsWith('/board') ? { status: 200, body: JSON.stringify({ state, sha: null, bytes: 0, text: null, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 } }) } : undefined);
      const opened = await rig.open();
      assert.deepEqual([opened.state().phase, opened.state().message, opened.state().board], [state, sentence, null]);
      opened.dispose();
    }
  });

  test('a board over the inline size is read in chunks', async () => {
    const big = { ...START, pages: [{ ...START.pages[0], id: 'pg_1', title: 'Ideas', items: Array.from({ length: 1_500 }, (_, n) => ({ id: `st_${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200, text: 'A long thought about pricing. '.repeat(25) })) as BoardItem[] }] };
    const rig = createRig(big);
    assert.ok(rig.text().length > 1_000_000);
    const doc = await rig.open();
    assert.equal(doc.state().phase, 'ready');
    assert.ok(rig.requests.some((request) => request.path.endsWith('/board/chunk')));
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('answers that are not what the service promises are refused with a sentence, and Try again reads again', async () => {
    const text = serializeBoard(START);
    const good = { state: 'ok', sha: sha(text), bytes: text.length, text, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 } };
    const hostile: [string, string][] = [
      ['not JSON', '<html>busy</html>'],
      ['not an object', '[1,2,3]'],
      ['an unknown state', JSON.stringify({ ...good, state: 'fine' })],
      ['no sha', JSON.stringify({ ...good, sha: null })],
      ['a sha that is not the text’s', JSON.stringify({ ...good, sha: 'a'.repeat(64) })],
      ['text that is not text', JSON.stringify({ ...good, text: { toString: 'x' } })],
      ['text bigger than a board', JSON.stringify({ ...good, text: 'x'.repeat(5 * 1024 * 1024 + 1) })],
      ['neither text nor chunks', JSON.stringify({ ...good, text: null })],
      ['a chunk count that lies', JSON.stringify({ ...good, text: null, chunk: { key: good.sha, count: 1e9 } })],
      ['a chunk key that is not the sha', JSON.stringify({ ...good, text: null, chunk: { key: 'b'.repeat(64), count: 1 } })],
      ['a fractional chunk count', JSON.stringify({ ...good, text: null, chunk: { key: good.sha, count: 1.5 } })],
    ];
    for (const [name, body] of hostile) {
      const rig = createRig();
      rig.intercept = (request) => (request.path.endsWith('/board') ? { status: 200, body } : undefined);
      const doc = await rig.open();
      assert.deepEqual([doc.state().phase, doc.state().board], ['failed', null], name);
      assert.match(doc.state().message ?? '', /couldn't read|could not be read/, name);
      rig.intercept = null;
      doc.retry();
      await rig.clock.advance(0);
      assert.equal(doc.state().phase, 'ready', name);
      doc.dispose();
    }

    // Chunks that add up to more than a board (the read stops there, it does not fetch all 64), and chunks that are
    // not the bytes the answer named.
    for (const [chunk, most] of [['y'.repeat(1024 * 1024), 6], ['not the board', 64]] as const) {
      const rig = createRig();
      rig.intercept = (request) => {
        if (request.path.endsWith('/board')) return { status: 200, body: JSON.stringify({ ...good, text: null, chunk: { key: good.sha, count: 64 } }) };
        return request.path.endsWith('/board/chunk') ? { status: 200, body: chunk } : undefined;
      };
      const doc = await rig.open();
      assert.equal(doc.state().phase, 'failed');
      // Mutation: drop the size check inside the chunk loop: all 64 chunks (64 MB) are fetched before the answer is refused.
      assert.equal(rig.requests.filter((request) => request.path.endsWith('/board/chunk')).length, most);
      doc.dispose();
    }

    // A save answered with something that is not a sha: the change stays, and the same save is asked again.
    const rig = createRig();
    const doc = await rig.open();
    let once = true;
    rig.intercept = (request) => (isPatch(request) && once ? ((once = false), { status: 200, body: '{"sha":"nope"}' }) : undefined);
    doc.apply([setText('st_1', 'kept')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(doc.state().save.kind, 'failed');
    await rig.clock.advance(2_000);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'kept');
    assert.ok(parseBoard(rig.text()).ok);
    doc.dispose();
  });

  test('the service is down when the board opens: the sentence, and it opens when the service is back', async () => {
    const rig = createRig();
    rig.intercept = () => 'drop';
    const doc = await rig.open();
    assert.equal(doc.state().phase, 'failed');
    assert.ok((doc.state().message ?? '').length > 0);
    rig.intercept = null;
    await rig.clock.advance(2_000);
    assert.equal(doc.state().phase, 'ready');
    doc.dispose();
  });
});

describe('closing', () => {
  test('dispose stops every timer and listener, and an answer that comes later changes nothing', async () => {
    const rig = createRig();
    const doc = await rig.open();
    let calls = 0;
    doc.subscribe(() => (calls += 1));
    doc.apply([setText('st_1', 'a')], 'Edit text');
    assert.ok(rig.clock.pending() > 0);
    const seen = calls;
    doc.dispose();
    assert.equal(rig.clock.pending(), 0);
    // The one save made as it closes, and nothing after it.
    await settle();
    assert.equal(rig.patches().length, 1);
    const requests = rig.requests.length;
    rig.agent([setText('st_2', 'b')]);
    await rig.deliver();
    await rig.clock.advance(60_000);
    assert.equal(rig.requests.length, requests);
    assert.equal(calls, seen);
    assert.equal(await doc.flush(), false);
    doc.retry();
    await rig.clock.advance(1_000);
    assert.equal(rig.requests.length, requests);

    // Closed while a save is out: the answer is ignored and no timer is left behind.
    const second = createRig();
    const open = await second.open();
    open.apply([setText('st_1', 'a')], 'Edit text');
    second.between = (request) => {
      if (isPatch(request)) open.dispose();
    };
    await second.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.equal(second.clock.pending(), 0);
    assert.equal(second.patches().length, 1);
  });

  test('closed while a save waits, has failed, is in the grace of a half-written file, or a read failed: no timer is left', async () => {
    for (const mode of ['waiting', 'failed', 'grace', 'read-failed'] as const) {
      const rig = createRig();
      const doc = await rig.open();
      doc.apply([setText('st_1', 'x')], 'Edit text');
      let writes = 0;
      if (mode === 'waiting') {
        rig.intercept = (request) => {
          if (isPatch(request)) rig.agent([setText('st_2', `a${(writes += 1)}`)]);
          return undefined;
        };
        await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
      } else if (mode === 'failed') {
        rig.intercept = (request) => (isPatch(request) ? 'lose' : undefined);
        await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
      } else if (mode === 'grace') {
        rig.agent('{"schema":');
        await rig.deliver();
      } else {
        rig.intercept = () => 'drop';
        rig.agent([setText('st_2', 'a')]);
        await rig.deliver();
      }
      assert.equal(doc.state().save.kind, mode === 'waiting' ? 'waiting' : mode === 'grace' ? 'saving' : 'failed', mode);
      // Mutation: leave one of the four timers out of `dispose`: this is not 0.
      assert.ok(rig.clock.pending() > 0, mode);
      doc.dispose();
      await settle();
      assert.equal(rig.clock.pending(), 0, mode);
    }
  });
});

describe('words still being typed (the frame can go away with no word to it)', () => {
  const text = (rig: Rig, id = 'st_1'): unknown => itemOf(rig.file(), id)?.text;

  test('they are in the draft only: no save, no pending change, no undo step; a reopen puts them back and saves them', async () => {
    const rig = createRig();
    let typing: BoardOp[] = [];
    // The frame was taken away, never disposed: nothing it sends from then on reaches the store.
    let there = true;
    const store: DocDraftStore = { ...rig.draft, set: async (key, value) => (there ? rig.draft.set(key, value) : undefined) };
    const gone = await rig.open({ typed: () => ({ ops: typing, on: START }), draft: store });
    gone.apply([setText('st_2', 'Saved change')], 'Edit text');
    await rig.drain(gone);
    typing = [setText('st_1', 'Half a thou')];
    gone.keepTyped();
    typing = [setText('st_1', 'Half a thought')];
    gone.keepTyped();
    await rig.clock.advance(60_000);
    assert.deepEqual([gone.state().pending, text(rig), gone.lastStep()?.label, rig.patches().length], [0, 'Pricing', 'Edit text', 1]);
    there = false;
    // Mutation: `writeDraft` without `typed`.
    const again = await rig.open({ writer: 'w_nextview00001' });
    await rig.drain(again);
    assert.deepEqual([text(rig), text(rig, 'st_2')], ['Half a thought', 'Saved change']);
    assert.equal(rig.draft.values.size, 0);
  });

  test('a change not saved yet is kept beside them, and one the draft cannot hold costs only itself', async () => {
    const rig = createRig();
    let typing: BoardOp[] = [setText('st_1', 'Being typed')];
    const gone = await rig.open({ typed: () => ({ ops: typing, on: START }) });
    gone.apply([setText('st_2', 'Not saved yet')], 'Edit text');
    await settle();
    const both = JSON.stringify([...rig.draft.values.values()]);
    assert.ok(both.includes('Being typed') && both.includes('Not saved yet'));
    // Mutations: store what does not read back (the reopen refuses the whole draft), or give up on both when both are too big.
    for (const bad of [{ op: 'nonsense' } as unknown as BoardOp, setText('st_1', 'x'.repeat(70_000))]) {
      typing = [bad];
      gone.keepTyped();
      await settle();
      const kept = JSON.stringify([...rig.draft.values.values()]);
      assert.ok(kept.includes('Not saved yet') && !kept.includes('Being typed'));
    }
  });

  test('words given up leave nothing behind, and the same words again write nothing', async () => {
    const rig = createRig();
    let typing: BoardOp[] = [setText('st_1', 'Never mind')];
    const doc = await rig.open({ typed: () => ({ ops: typing, on: START }) });
    doc.keepTyped();
    await settle();
    assert.equal(rig.draft.values.size, 1);
    let writes = 0;
    const set = rig.draft.set;
    rig.draft.set = async (key, value) => {
      writes += 1;
      await set(key, value);
    };
    doc.keepTyped();
    await settle();
    assert.equal(writes, 0);
    typing = [];
    doc.keepTyped();
    await settle();
    // Mutation: only ever add to the draft: words dropped with Escape come back at the next open.
    assert.equal(rig.draft.values.size, 0);
  });

  for (const other of [null, 'st_2', 'st_1'] as const) {
    test(`the agent changes the item while its field is open${other === null ? '' : `, with a move of ${other === 'st_1' ? 'the same' : 'another'} item not saved yet`}: a reopen keeps the agent's text and lists the words`, async () => {
      const rig = createRig();
      let there = true;
      const store: DocDraftStore = { ...rig.draft, set: async (key, value) => (there ? rig.draft.set(key, value) : undefined) };
      let words: BoardOp[] = [];
      let on: BoardFile | null = null;
      const gone = await rig.open({ draft: store, typed: () => (on === null ? null : { ops: words, on }) });
      // The field opens here.
      on = gone.state().board;
      words = [setText('st_1', 'Mine, half')];
      gone.keepTyped();
      await settle();
      rig.agent([setText('st_1', 'Theirs')]);
      await rig.deliver();
      assert.equal(itemOf(gone.state().board as BoardFile, 'st_1')?.text, 'Theirs');
      words = [setText('st_1', 'Mine, whole')];
      if (other !== null) gone.apply([moveTo(other, 40, 50)], 'Move');
      gone.keepTyped();
      await settle();
      there = false;
      const again = await rig.open({ writer: 'w_nextview00001' });
      await rig.drain(again);
      // Mutation: `was` of the typed words from the file as it is now: the agent's text is written over and nobody is told.
      assert.equal(text(rig), 'Theirs');
      if (other !== null) assert.equal(itemOf(rig.file(), other)?.x, 40);
      const notice = again.state().notices.find((entry) => JSON.stringify(entry).includes('st_1'));
      assert.ok(notice !== undefined, 'the words are listed');
      assert.equal(again.useMine(notice.id, 'st_1').ok, true);
      await rig.drain(again);
      assert.equal(text(rig), 'Mine, whole');
    });
  }

  test('words typed into an item with its own change not saved yet: both land, nobody is blamed', async () => {
    const rig = createRig();
    let on: BoardFile | null = null;
    const gone = await rig.open({ typed: () => (on === null ? null : { ops: [setText('st_1', 'First, then more')], on }) });
    gone.apply([setText('st_1', 'First'), { op: 'set', id: 'st_1', props: { color: 'pink' } }], 'Edit text');
    on = gone.state().board;
    gone.keepTyped();
    await settle();
    const again = await rig.open({ writer: 'w_nextview00001' });
    await rig.drain(again);
    assert.deepEqual([text(rig), itemOf(rig.file(), 'st_1')?.color], ['First, then more', 'pink']);
    assert.ok(!JSON.stringify(again.state().notices).includes('st_1'));
  });

  test('someone else changed the same text since: theirs stays and the words are listed, not lost', async () => {
    const rig = createRig();
    const gone = await rig.open({ typed: () => ({ ops: [setText('st_1', 'Mine')], on: START }) });
    gone.keepTyped();
    await settle();
    rig.agent([setText('st_1', 'Theirs')]);
    const again = await rig.open({ writer: 'w_nextview00001' });
    await rig.drain(again);
    assert.equal(text(rig), 'Theirs');
    assert.ok(JSON.stringify(again.state().notices).includes('st_1'));
  });
});

describe('closing the board with unsaved changes', () => {
  const STALE = refusal(409, 'stale', 'The board changed since your last save. Your changes are kept and saved on top of it.');
  const words = (rig: Rig): string => JSON.stringify([...rig.draft.values.values()]);
  /** Counts what a doc tells its listeners, so a test can say nothing came after dispose. */
  const heard = (doc: BoardDoc): { count: number } => {
    const seen = { count: 0 };
    doc.subscribe(() => (seen.count += 1));
    return seen;
  };
  /** Collects unhandled rejections while `run` runs and a few rounds after. */
  const rejections = async (run: () => Promise<void>): Promise<unknown[]> => {
    const caught: unknown[] = [];
    const onReject = (reason: unknown): void => void caught.push(reason);
    process.on('unhandledRejection', onReject);
    try {
      await run();
      await settle(30);
    } finally {
      process.off('unhandledRejection', onReject);
    }
    return caught;
  };

  test('a change not saved yet is saved once as the board closes, with the body the debounce would have sent', async () => {
    // The same change saved the normal way, for the body.
    const normal = createRig();
    const kept = await normal.open();
    kept.apply([setText('st_1', 'Typed just before closing')], 'Edit text');
    await normal.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    kept.dispose();

    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Typed just before closing')], 'Edit text');
    await settle();
    assert.ok(words(rig).includes('Typed just before closing'), 'the draft holds the words first');
    const seen = heard(doc);
    doc.dispose();
    await settle(30);
    // Mutation: dispose only clears the timers (as before): no save, and the words wait in the draft for the next open.
    assert.deepEqual(rig.patches(), normal.patches());
    assert.equal(rig.patches().length, 1);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Typed just before closing');
    // The save landed and took everything: the draft has nothing left to keep. No timer is left, nothing is told.
    assert.equal(words(rig), '[]');
    assert.deepEqual([rig.clock.pending(), seen.count], [0, 0]);
  });

  test('a board that is read only when it closes sends nothing; the draft keeps the words', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Typed before the file broke')], 'Edit text');
    rig.agent('{"schema":');
    await rig.deliver();
    await rig.clock.advance(5_000);
    assert.notEqual(doc.state().readOnlyReason, null);
    assert.equal(doc.state().pending, 1);
    const before = rig.patches().length;
    doc.dispose();
    await settle(30);
    // Mutation: leave `editable()` out of the guard in dispose: a save of a board shown read only goes out.
    assert.equal(rig.patches().length, before);
    assert.ok(words(rig).includes('Typed before the file broke'));
  });

  test('a draft written again since the closing save went out is not cleared when that save lands', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Closing words')], 'Edit text');
    await settle();
    const key = boardDraftKey(SLUG, WRITER);
    const newer = { written: 'by another view under this key, after the closing save went out' };
    rig.between = (request) => {
      if (!isPatch(request)) return;
      rig.between = null;
      rig.draft.values.set(key, newer);
    };
    doc.dispose();
    await settle(30);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Closing words');
    // Mutation: clear the key without comparing it with what this view wrote: the newer draft is gone.
    assert.deepEqual(rig.draft.values.get(key), newer);
  });

  test('a board closed with nothing unsaved sends nothing', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Saved already')], 'Edit text');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    const before = rig.requests.length;
    doc.dispose();
    await settle(30);
    assert.equal(rig.requests.length, before);
  });

  test('a board closed while a save is on its way sends no second save; the later words wait in the draft', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'First')], 'Edit text');
    rig.between = (request) => {
      if (!isPatch(request)) return;
      rig.between = null;
      doc.apply([setText('st_2', 'Typed while the save was out')], 'Edit text');
      doc.dispose();
    };
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    await settle(30);
    // Mutation: drop the in-flight check in dispose: a second save goes out beside the first.
    assert.equal(rig.patches().length, 1);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'First');
    assert.ok(words(rig).includes('Typed while the save was out'));
    assert.equal(rig.clock.pending(), 0);
  });

  for (const [name, answer] of [
    ['is refused as stale', STALE],
    ['is refused because the board is gone', refusal(404, 'not-found', 'This board is gone.')],
    ['never arrives', 'drop'],
    ['lands but its answer is lost', 'lose'],
  ] as const) {
    test(`the save made as the board closes ${name}: nothing is thrown or told, and the draft keeps the words`, async () => {
      const rig = createRig();
      const doc = await rig.open();
      doc.apply([setText('st_1', 'Words to keep')], 'Edit text');
      await settle();
      rig.intercept = (request) => (isPatch(request) ? answer : undefined);
      const seen = heard(doc);
      const caught = await rejections(async () => doc.dispose());
      assert.deepEqual(caught, []);
      assert.equal(rig.patches().length, 1);
      // Mutation: clear the draft whatever the answer: the words are gone when the save was refused or never arrived.
      assert.ok(words(rig).includes('Words to keep'));
      assert.deepEqual([rig.clock.pending(), seen.count], [0, 0]);
    });
  }

  test('the save made as the board closes lands unanswered: the next open holds one copy of the words', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', text: 'Closing words', x: 0, y: 600 } }], 'Add');
    await settle();
    rig.intercept = (request) => (isPatch(request) ? 'lose' : undefined);
    doc.dispose();
    await settle(30);
    assert.equal(itemOf(rig.file(), 'st_9')?.text, 'Closing words', 'it landed');
    rig.intercept = null;
    const again = await rig.open({ writer: 'w_afterreload1' });
    await rig.drain(again);
    await settle();
    const copies = rig.file().pages.flatMap((page) => page.items).filter((item) => item.type === 'sticky' && item.text === 'Closing words');
    assert.equal(copies.length, 1);
    assert.ok(viewIsFile(again.state(), rig));
    assert.deepEqual(again.state().notices, []);
    again.dispose();
  });

  test('a save whose answer was lost is sent again as it was when the board closes; the next open keeps the later words and blames nobody (KI-98)', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', text: 'Closing words', x: 0, y: 600 } }, setText('st_1', 'Pricing v2')], 'Edit');
    let patches = 0;
    rig.intercept = (request) => (isPatch(request) && (patches += 1) === 1 ? 'lose' : undefined);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    doc.apply([setText('st_1', 'Pricing v3, typed after')], 'Edit text');
    doc.dispose();
    await settle(30);
    // The lost save went out again under its own number and body (the service's memo answers it), and nothing else.
    // That answer came, but the save did not hold the later words, so the draft keeps them.
    const sent = rig.patches();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], sent[0]);
    assert.ok(words(rig).includes('Pricing v3, typed after'));
    rig.intercept = null;
    const again = await rig.open({ writer: 'w_afterreload1' });
    await rig.drain(again);
    await settle();
    // Mutations: clear the draft whenever the closing save lands (v3 is lost), or skip the landed prefix in `rebase`
    // (the file says v2 behind a clash with the user's own save).
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Pricing v3, typed after');
    assert.equal(rig.file().pages.flatMap((page) => page.items).filter((item) => item.type === 'sticky' && item.text === 'Closing words').length, 1);
    assert.ok(viewIsFile(again.state(), rig));
    // Only the line that says the draft was put back: no clash, nobody blamed.
    assert.deepEqual(kinds(again.state().notices), ['info']);
    again.dispose();
  });
});

describe('what the agent’s notice counts', () => {
  const sticky = (id: string, extra: object = {}): BoardItem => ({ id, type: 'sticky', text: id, ...extra }) as BoardItem;
  const agentChange = (doc: BoardDoc) => {
    const notice = doc.state().notices.find((entry) => entry.kind === 'agent-change');
    return notice?.kind === 'agent-change' ? [notice.count, notice.added] : null;
  };

  test('new items are counted as added, and a save that only drops places is not counted', async () => {
    const start: BoardFile = { ...START, pages: [{ id: 'pg_1', title: 'Ideas', items: [sticky('st_1', { x: 0, y: 0, w: 200, h: 200 })] }] };
    const rig = createRig(start);
    const doc = await rig.open();
    const dropped: BoardFile = { ...start, pages: [{ id: 'pg_1', title: 'Ideas', items: [sticky('st_1')] }] };
    rig.agent(serializeBoard(dropped));
    await rig.deliver();
    assert.equal(agentChange(doc), null, 'nothing anyone can see changed');
    rig.agent(serializeBoard({ ...start, pages: [{ id: 'pg_1', title: 'Ideas', items: [sticky('st_1'), sticky('st_2'), sticky('st_3')] }] }));
    await rig.deliver();
    assert.deepEqual(agentChange(doc), [2, 2]);
    rig.agent(serializeBoard({ ...start, pages: [{ id: 'pg_1', title: 'Ideas', items: [sticky('st_1', { text: 'New words' }), sticky('st_2'), sticky('st_3')] }] }));
    await rig.deliver();
    assert.deepEqual(agentChange(doc), [3, 2]);
    doc.dispose();
  });
});

describe('the agent changes only the board’s settings', () => {
  test('there is a notice with Undo, and Undo takes the setting back', async () => {
    const rig = createRig();
    const doc = await rig.open();
    rig.agent(serializeBoard({ ...START, settings: { grid: 'lines' } }));
    await rig.deliver();
    const notice = doc.state().notices.find((entry) => entry.kind === 'agent-change');
    // Mutation: leave `diff.board` out of what makes the notice: there is none, and nothing to undo it with.
    assert.ok(notice?.kind === 'agent-change');
    assert.deepEqual([notice.count, notice.undoable], [0, true]);
    assert.equal(doc.undoAgentChange(notice.id).ok, true);
    await rig.drain(doc);
    assert.equal(rig.file().settings?.grid, undefined);
    assert.deepEqual(kinds(doc.state().notices), ['agent-undone']);
    doc.dispose();
  });
});
