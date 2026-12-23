// Undo and redo of an open board (whiteboard technical AD-10): the stack is the user's own, it survives a merge, it
// never takes back the agent's work, and it starts empty after a reload even though unsaved changes come back.
// Mutations that must turn this file red are named on the tests they belong to.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_DRAFT_VALUE_BYTES_MAX, boardDraftKey, type BoardDoc } from '../../../src/guest/whiteboard/doc.ts';
import { clashEntry, type DocNotice } from '../../../src/guest/whiteboard/notices.ts';
import { createUndoStack, touchedBy, type UndoEntry } from '../../../src/guest/whiteboard/undo.ts';
import { isWriterId, newWriterId } from '../../../src/guest/whiteboard/writer-id.ts';
import { indexBoard, type BoardClash } from '../../../src/shared/board/rebase.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_SAVE_DEBOUNCE_MS, BOARD_UNDO_KEEP, BOARD_UNDO_STEPS } from '../../../src/shared/limits.ts';
import { createRig, itemOf, moveTo, settle, setText, sha, SLUG, START, viewIsFile, WRITER, type Rig } from './rig.ts';

const entry = (label: string, ...ids: string[]): UndoEntry => {
  const forward: BoardOp[] = ids.map((id) => setText(id, label));
  return { label, forward, inverse: forward, touched: touchedBy(forward) };
};

describe('the undo stack', () => {
  test('a new step empties redo; steps come back newest first; the oldest go once the stack is over its cap', () => {
    const stack = createUndoStack();
    stack.push(entry('a', 'st_1'));
    stack.push(entry('b', 'st_2'));
    const b = stack.takeUndo();
    assert.equal(b?.label, 'b');
    stack.pushRedo(b as UndoEntry);
    assert.deepEqual([stack.canUndo(), stack.canRedo()], [true, true]);
    stack.push(entry('c', 'st_3'));
    assert.equal(stack.canRedo(), false);
    for (let n = 0; n < BOARD_UNDO_KEEP + 5; n += 1) stack.push(entry(`n${n}`, 'st_1'));
    assert.ok(stack.sizes().undo >= BOARD_UNDO_STEPS && stack.sizes().undo <= BOARD_UNDO_KEEP);
    assert.equal(stack.takeUndo()?.label, `n${BOARD_UNDO_KEEP + 4}`);
  });

  test('prune drops steps on a changed entity and every older step that shares an entity with a dropped one', () => {
    const stack = createUndoStack();
    stack.push(entry('old: 1 and 2', 'st_1', 'st_2'));
    stack.push(entry('2 alone', 'st_2'));
    stack.push(entry('3 alone', 'st_3'));
    stack.push(entry('1 again', 'st_1'));
    // st_1 changed under us: "1 again" goes, then "old: 1 and 2" (it shares st_1). "2 alone" is newer than the
    // dropped step it shares st_2 with, so undoing it never jumps over that step: it stays.
    assert.equal(stack.prune(new Set(['item:st_1'])), true);
    assert.equal(stack.takeUndo()?.label, '3 alone');
    assert.equal(stack.takeUndo()?.label, '2 alone');
    assert.equal(stack.takeUndo(), null);

    const chain = createUndoStack();
    chain.push(entry('oldest: 3', 'st_3'));
    chain.push(entry('2 and 3', 'st_2', 'st_3'));
    chain.push(entry('1 and 2', 'st_1', 'st_2'));
    // Mutation: drop only direct hits (do not grow the dead set): "oldest: 3" survives and this fails.
    assert.equal(chain.prune(new Set(['item:st_1'])), true);
    assert.deepEqual(chain.sizes(), { undo: 0, redo: 0 });
    assert.equal(createUndoStack().prune(new Set(['item:st_1'])), false);
  });

  test('every step has a number that only grows: a rename keeps it, more of a step and a redone step take a new one, a dropped one is never used again', () => {
    const stack = createUndoStack();
    assert.equal(stack.made(), 0);
    stack.push(entry('a', 'st_1'));
    stack.push(entry('b', 'st_2'));
    assert.deepEqual([stack.peekUndo()?.order, stack.made()], [2, 2]);
    // Mutation: number the entries again in `rewrite`: this is 4.
    stack.rewrite((op) => op);
    assert.deepEqual([stack.peekUndo()?.order, stack.made()], [2, 2]);
    stack.join(entry('more of b', 'st_2'));
    assert.equal(stack.peekUndo()?.order, 3);
    stack.pushRedo(stack.takeUndo() as UndoEntry);
    assert.deepEqual([stack.peekUndo()?.order, stack.made()], [1, 3]);
    stack.pushUndone(stack.takeRedo() as UndoEntry);
    // Mutation: put a redone step back under its old number: this is 3.
    assert.equal(stack.peekUndo()?.order, 4);
    stack.prune(new Set(['item:st_2']));
    assert.deepEqual([stack.peekUndo()?.order, stack.made()], [1, 4]);
    stack.push(entry('c', 'st_3'));
    assert.equal(stack.peekUndo()?.order, 5);
  });

  test('a writer id fits the pattern the service asks for and is new each time', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newWriterId()));
    assert.equal(ids.size, 50);
    for (const id of ids) assert.ok(isWriterId(id), id);
    assert.ok(isWriterId(newWriterId(() => 0.999999)));
    assert.equal(isWriterId('me'), false);
  });
});

describe('undo on an open board', () => {
  test('undo and redo are saved like any change, one step per action', async () => {
    const rig = createRig();
    const doc = await rig.open();
    assert.deepEqual([doc.state().canUndo, doc.state().canRedo], [false, false]);
    doc.apply([setText('st_1', 'one'), moveTo('st_1', 10, 10)], 'Edit');
    doc.apply([setText('st_2', 'two')], 'Edit');
    assert.equal(doc.undo(), true);
    assert.equal(itemOf(doc.state().board, 'st_2')?.text, 'Launch');
    assert.deepEqual([doc.state().canUndo, doc.state().canRedo], [true, true]);
    assert.equal(doc.undo(), true);
    assert.deepEqual([itemOf(doc.state().board, 'st_1')?.text, itemOf(doc.state().board, 'st_1')?.x], ['Pricing', 0]);
    assert.equal(doc.undo(), false);
    assert.equal(doc.redo(), true);
    assert.equal(doc.redo(), true);
    assert.equal(doc.redo(), false);
    assert.deepEqual([itemOf(doc.state().board, 'st_1')?.text, itemOf(doc.state().board, 'st_2')?.text], ['one', 'two']);
    await rig.drain(doc);
    assert.ok(viewIsFile(doc.state(), rig));
    // System placement is saved and never an undo step.
    const steps = doc.state().canUndo;
    doc.apply([moveTo('st_3', 5, 5)], 'Place', { system: true });
    assert.equal(doc.undo(), steps);
    assert.equal(itemOf(doc.state().board, 'st_3')?.x, 5);
    doc.dispose();
  });

  test('after the agent changed other items, undo still works and leaves the agent’s work alone', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'mine')], 'Edit text');
    rig.agent([setText('st_2', 'agent'), { op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 0, y: 400, w: 200, h: 200, text: 'agent new' } }]);
    await rig.deliver();
    await rig.drain(doc);
    const notice = doc.state().notices[0];
    assert.ok(notice?.kind === 'agent-change' && !notice.prunedUndo);
    // Mutation: clear the stack on every merge: `undo()` answers false here.
    assert.equal(doc.undo(), true);
    assert.equal(doc.undo(), false, 'there is no user step left, and the agent’s change is not one');
    await rig.drain(doc);
    const file = rig.file();
    assert.deepEqual([itemOf(file, 'st_1')?.text, itemOf(file, 'st_2')?.text, itemOf(file, 'st_9')?.text], ['Pricing', 'agent', 'agent new']);
    doc.dispose();
  });

  test('steps on an item the agent changed are dropped, the notice says so, and older steps on other items stay', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_3', 'older, other item')], 'Edit text');
    doc.apply([setText('st_1', 'mine')], 'Edit text');
    await rig.drain(doc);
    rig.agent([setText('st_1', 'the agent rewrote it')]);
    await rig.deliver();
    const notice = doc.state().notices[0];
    // Mutation: skip `undoStack.prune` in the merge: prunedUndo is false and the undo below puts "Pricing" over the agent's text.
    assert.ok(notice?.kind === 'agent-change' && notice.prunedUndo);
    assert.equal(doc.undo(), true);
    assert.deepEqual([itemOf(doc.state().board, 'st_1')?.text, itemOf(doc.state().board, 'st_3')?.text], ['the agent rewrote it', 'Risks']);
    assert.equal(doc.undo(), false);
    doc.dispose();
  });

  test('steps() counts every step made and says when someone else’s change took one, so the view can say why Undo stops', async () => {
    const rig = createRig();
    const doc = await rig.open();
    assert.deepEqual(doc.steps(), { made: 0, lost: false });
    doc.apply([setText('st_3', 'older, other item')], 'Edit text');
    doc.apply([setText('st_1', 'mine')], 'Edit text');
    await rig.drain(doc);
    rig.agent([setText('st_2', 'nobody’s step')]);
    await rig.deliver();
    assert.deepEqual([doc.lastStep()?.order, doc.steps()], [2, { made: 2, lost: false }]);
    rig.agent([setText('st_1', 'the agent rewrote it')]);
    await rig.deliver();
    // Mutation: count the steps that are left instead of the ones made: made is 1 and the older step looks new.
    assert.deepEqual([doc.lastStep()?.order, doc.steps()], [1, { made: 2, lost: true }]);
    doc.dispose();
  });

  test('Undo in the notice after the agent rebuilt a mind map with new topic ids gives the board back exactly', async () => {
    const withMap: BoardFile = {
      ...START,
      pages: START.pages.map((page) => ({ ...page, items: [...page.items, { id: 'mm_1', type: 'mindmap', x: 900, y: 0, root: { id: 't_1', text: 'Root', children: [{ id: 't_2', text: 'A', children: [{ id: 't_3', text: 'A1' }] }, { id: 't_4', text: 'B' }] } } as BoardItem] })),
    };
    const rig = createRig(withMap);
    const doc = await rig.open();
    const start = serializeBoard(doc.state().board as BoardFile);
    rig.agent([{ op: 'set', id: 'mm_1', props: { root: { id: 'n_1', text: 'Rebuilt', children: [{ id: 'n_2', text: 'New A' }, { id: 't_4', text: 'B, kept' }] } } }]);
    await rig.deliver();
    const notice = doc.state().notices.find((each) => each.kind === 'agent-change');
    assert.ok(notice !== undefined);
    // Mutation: leave the root out of `invertDiff`: changed is true but the map stays as the agent left it.
    assert.deepEqual(doc.undoAgentChange(notice.id), { ok: true, changed: true });
    assert.equal(serializeBoard(doc.state().board as BoardFile), start);
    await rig.drain(doc);
    assert.equal(rig.text(), start);
    doc.dispose();
  });

  test('an id of the user’s that the agent also used is renamed by the merge, and undo follows the new name', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_same', type: 'sticky', x: 0, y: 300, w: 200, h: 200, text: 'mine' } }], 'Add');
    doc.apply([setText('st_same', 'mine, edited')], 'Edit text');
    rig.agent([{ op: 'add', page: 'pg_1', item: { id: 'st_same', type: 'sticky', x: 500, y: 300, w: 200, h: 200, text: 'the agent’s' } }]);
    await rig.deliver();
    await rig.drain(doc);
    const mine = rig.file().pages[0]?.items.find((item) => item.text === 'mine, edited');
    assert.ok(mine !== undefined && mine.id !== 'st_same');
    assert.equal(itemOf(rig.file(), 'st_same')?.text, 'the agent’s');
    // Mutation: skip `undoStack.rewrite` after a rename: this undo would write over the agent's item.
    assert.equal(doc.undo(), true);
    assert.equal(itemOf(doc.state().board, mine.id)?.text, 'mine');
    assert.equal(itemOf(doc.state().board, 'st_same')?.text, 'the agent’s');
    assert.equal(doc.undo(), true);
    assert.equal(itemOf(doc.state().board, mine.id), null);
    assert.equal(itemOf(doc.state().board, 'st_same')?.text, 'the agent’s');
    doc.dispose();
  });
});

describe('unsaved changes across a reload', () => {
  test('they are mirrored, come back on reopen, are saved, and the undo stack starts empty', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'typed before the reload')], 'Edit text');
    doc.apply([moveTo('st_2', 77, 88)], 'Move');
    await rig.clock.advance(10);
    // The draft is this view's own, and holds what the things it touched were in the file.
    const [st1, st2] = START.pages[0]?.items ?? [];
    assert.deepEqual(rig.draft.values.get(boardDraftKey(SLUG, WRITER)), {
      v: 2,
      writer: WRITER,
      base: sha(serializeBoard(START)),
      txs: [{ ops: [setText('st_1', 'typed before the reload')] }, { ops: [moveTo('st_2', 77, 88)] }],
      was: { board: null, pages: [['pg_1', { page: { id: 'pg_1', title: 'Ideas' }, index: 0, ids: null }]], items: [['st_1', { item: st1, page: 'pg_1', index: 0 }], ['st_2', { item: st2, page: 'pg_1', index: 1 }]] },
    });
    doc.dispose();

    // The agent wrote in between: the draft's changes go on top of the file as it is now.
    rig.agent([setText('st_3', 'while you were away')]);
    // (The save is held back so the restored queue can be looked at.)
    rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'drop' : undefined);
    const again = await rig.open({ writer: 'w_afterreload1' });
    rig.intercept = null;
    assert.equal(itemOf(again.state().board, 'st_1')?.text, 'typed before the reload');
    assert.equal(again.state().pending, 2);
    assert.ok(again.state().notices.some((notice) => notice.kind === 'info' && notice.tone === 'info' && /put back/.test(notice.text)));
    assert.deepEqual([again.state().canUndo, again.state().canRedo], [false, false]);
    await again.flush();
    const file = rig.file();
    assert.deepEqual([itemOf(file, 'st_1')?.text, itemOf(file, 'st_2')?.x, itemOf(file, 'st_3')?.text], ['typed before the reload', 77, 'while you were away']);
    await rig.clock.advance(10);
    assert.equal(rig.draft.values.size, 0, 'a saved draft is removed, the one taken in at open too');
    again.dispose();
  });

  test('a draft that is not a draft, or holds a change the board cannot take, never reaches the view unchecked', async () => {
    const base = sha(serializeBoard(START));
    const was = { board: null, pages: [], items: [] };
    const good = { ops: [setText('st_2', 'good')] };
    const head = { v: 2, writer: 'w_someoneelse1', base, was };
    const notDrafts: unknown[] = [
      'text',
      null,
      { ...head, base: 'nope', txs: [good] },
      { ...head, writer: '../x', txs: [good] },
      { ...head, txs: 'all' },
      { ...head, txs: [{ ops: [{ op: 'launch' }] }] },
      // Mutation: skip a transaction that does not read instead of refusing the draft: 'good' is put back here.
      { ...head, txs: [good, { ops: [{ op: 'set', id: 'st_1' }] }] },
      { ...head, txs: [good, 'not a transaction'] },
      { ...head, txs: [good, { ops: [{ op: 'set', id: 'st_1', props: { link: 'javascript:alert(1)', x: 1e999 } }] }] },
      { ...head, txs: [good], was: null },
      { ...head, txs: [good], was: { ...was, items: [['st_1', { item: { id: 'st_other', type: 'sticky', x: 0, y: 0, w: 1, h: 1 }, page: 'pg_1', index: 0 }]] } },
      { ...head, txs: [good], was: { ...was, items: [['st_1', { item: 'Pricing', page: 'pg_1', index: 0 }]] } },
      { ...head, txs: [good], was: { ...was, items: [['../etc', null]] } },
      { ...head, txs: [good], was: { ...was, pages: [['pg_1', { page: 'Ideas', index: 0, ids: null }]] } },
      { ...head, txs: [good], was: { ...was, pages: [['pg_1', { page: { id: 'pg_1' }, index: -1, ids: null }]] } },
    ];
    for (const value of notDrafts) {
      const rig = createRig();
      rig.draft.values.set(boardDraftKey(SLUG, 'w_someoneelse1'), value);
      const doc = await rig.open();
      assert.deepEqual([doc.state().phase, doc.state().pending, doc.state().notices.length], ['ready', 0, 0], JSON.stringify(value));
      assert.equal(itemOf(doc.state().board, 'st_2')?.text, 'Launch', JSON.stringify(value));
      await settle();
      assert.equal(rig.draft.values.size, 0, 'what is not a draft is cleared away');
      doc.dispose();
    }
    // A key of another board, or of something else, is never read or removed; nor is a draft another build wrote
    // (an older build must not clear a newer build's draft).
    const other = createRig();
    other.draft.values.set(boardDraftKey('another-board', 'w_someoneelse1'), { ...head, txs: [good] });
    other.draft.values.set(`board-draft:${SLUG}`, { ...head, txs: [good] });
    other.draft.values.set(boardDraftKey(SLUG, 'w_newerbuild01'), { ...head, v: 3, txs: [good], more: true });
    other.draft.values.set(boardDraftKey(SLUG, 'w_olderbuild01'), { v: 1, base, txs: [good] });
    const untouched = await other.open();
    await settle();
    assert.deepEqual([untouched.state().pending, untouched.state().notices.length, other.draft.values.size], [0, 0, 4]);
    untouched.dispose();

    // Ops of the right shape that would break the board's rules: left out and said, the good one kept and saved.
    const rig = createRig();
    rig.draft.values.set(boardDraftKey(SLUG, 'w_someoneelse1'), { ...head, txs: [{ ops: [{ op: 'set', id: 'st_1', props: { w: -5 } }] }, good] });
    const doc = await rig.open();
    // Mutation: hand `rebase`'s board to the view without `checkBoard`: st_1 is -5 wide here and the save is refused.
    assert.deepEqual([itemOf(doc.state().board, 'st_1')?.w, itemOf(doc.state().board, 'st_2')?.text], [200, 'good']);
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'info' && notice.tone === 'warning' && /couldn't be put back/.test(notice.text));
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    assert.deepEqual(doc.state().save, { kind: 'saved' });
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.w, itemOf(rig.file(), 'st_2')?.text], [200, 'good']);
    doc.dispose();
  });

  test('unsaved changes too big for the store stay in memory only, and a reload says they were not kept', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'small')], 'Edit text');
    await rig.clock.advance(10);
    assert.equal(rig.draft.values.size, 1);
    rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'drop' : undefined);
    const ops: BoardOp[] = Array.from({ length: 12 }, (_, n) => ({ op: 'add', page: 'pg_1', item: { id: `big_${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200, text: 'x'.repeat(9_000) } }));
    assert.ok(JSON.stringify(ops).length > BOARD_DRAFT_VALUE_BYTES_MAX);
    doc.apply(ops, 'Paste');
    await rig.clock.advance(10);
    // Not half of it: only that there was something, and when.
    assert.deepEqual(rig.draft.values.get(boardDraftKey(SLUG, WRITER)), { v: 2, writer: WRITER, base: sha(serializeBoard(START)), txs: null, at: rig.clock.now() - 10 });
    assert.equal(doc.state().pending, 2);

    // Another view opens while this one is still open with all of it unsaved: it must not say the board was closed
    // or that anything is lost, and it leaves the marker alone. Mutation: clear a marker whatever its age.
    const beside = await rig.open({ writer: 'w_viewBBBBBBBB' });
    const said = 'Another view of this board had more unsaved changes than could be kept. If it is still open they are saved from there. If it was closed, they were not saved.';
    assert.deepEqual(beside.state().notices.map((notice) => notice.kind === 'info' && [notice.tone, notice.text]), [['warning', said]]);
    await settle();
    assert.equal(rig.draft.values.size, 1);
    beside.dispose();
    // The first view then saves everything, and its marker goes.
    rig.intercept = null;
    await rig.drain(doc);
    await settle();
    assert.deepEqual([rig.file().pages[0]?.items.length, rig.draft.values.size], [15, 0]);
    doc.dispose();

    // A marker a closed view left: said on the next open, and cleared once it is older than a view could be.
    const closed = createRig();
    closed.draft.values.set(boardDraftKey(SLUG, 'w_viewAAAAAAAA'), { v: 2, writer: 'w_viewAAAAAAAA', base: sha(serializeBoard(START)), txs: null, at: closed.clock.now() - 60_000 });
    const again = await closed.open({ writer: 'w_afterreload1' });
    assert.equal(again.state().pending, 0);
    assert.deepEqual(again.state().notices.map((notice) => notice.kind === 'info' && notice.text), [said]);
    await settle();
    assert.equal(closed.draft.values.size, 0);
    again.dispose();

    // A marker dated in the future (a clock that was set back) is not fresh: it is cleared on one open.
    // Mutation: drop the `age >= 0` check in doc.ts: it is kept as if it were new, and this goes red.
    const future = createRig();
    future.draft.values.set(boardDraftKey(SLUG, 'w_viewAAAAAAAA'), { v: 2, writer: 'w_viewAAAAAAAA', base: sha(serializeBoard(START)), txs: null, at: future.clock.now() + 3_600_000 });
    const later = await future.open({ writer: 'w_afterreload2' });
    await settle();
    assert.equal(future.draft.values.size, 0);
    later.dispose();
  });

  test('storage that never answers does not keep the board from opening', async () => {
    const rig = createRig();
    const doc = await rig.open({ draft: { keys: () => new Promise(() => undefined), get: () => new Promise(() => undefined), set: async () => undefined, delete: async () => undefined } });
    assert.equal(doc.state().phase, 'loading');
    await rig.clock.advance(3_000);
    assert.equal(doc.state().phase, 'ready');
    assert.equal(rig.clock.pending(), 0);
    doc.dispose();

    // Storage that answers after the board gave up: the draft is neither put back late nor cleared away unread.
    const slow = createRig();
    slow.draft.values.set(boardDraftKey(SLUG, 'w_someoneelse1'), { v: 2, writer: 'w_someoneelse1', base: sha(serializeBoard(START)), txs: [{ ops: [setText('st_2', 'late')] }], was: { board: null, pages: [], items: [] } });
    let answer = (): void => undefined;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const late = await slow.open({ draft: { ...slow.draft, get: (key) => gate.then(() => slow.draft.get(key)) } });
    await slow.clock.advance(3_000);
    answer();
    await settle();
    late.apply([setText('st_1', 'typed')], 'Edit text');
    await slow.drain(late);
    await settle();
    // Mutation: go on reading after giving up (drop `if (late) return`): the unread draft is cleared here.
    assert.deepEqual([late.state().pending, itemOf(slow.file(), 'st_2')?.text, [...slow.draft.values.keys()]], [0, 'Launch', [boardDraftKey(SLUG, 'w_someoneelse1')]]);
    late.dispose();
  });
});

// AD-7: a draft made on a file that changed since is merged like any unsaved change. Each of these was a silent loss
// when the draft was simply put on top of the file (mutation: `rebased(file, file, txs)` in `restoreDrafts`).
describe('a draft against a file that changed while the board was closed', () => {
  const closedWith = async (ops: BoardOp[], then: BoardOp[]): Promise<{ rig: Rig; doc: BoardDoc; notice: Extract<DocNotice, { kind: 'agent-change' }> }> => {
    const rig = createRig();
    const first = await rig.open();
    assert.equal(first.apply(ops, 'Edit').ok, true);
    await settle();
    first.dispose();
    rig.agent(then);
    const doc = await rig.open({ writer: 'w_afterreload1' });
    const notice = doc.state().notices.find((entry) => entry.kind === 'agent-change');
    assert.ok(notice?.kind === 'agent-change', JSON.stringify(doc.state().notices));
    // Never "put back and being saved" when something was not.
    assert.deepEqual(doc.state().notices.filter((entry) => entry.kind === 'info').map((entry) => entry.kind === 'info' && entry.tone), ['warning']);
    return { rig, doc, notice };
  };

  test('text typed into an item the agent then removed: listed as removed, and Put it back brings it back with the text', async () => {
    const { rig, doc, notice } = await closedWith([setText('st_1', 'Typed and never saved')], [{ op: 'remove', id: 'st_1' }]);
    assert.equal(itemOf(doc.state().board, 'st_1'), null);
    assert.deepEqual(notice.clashes, [{ id: 'st_1', label: 'Typed and never saved', fields: ['removed'] }]);
    assert.deepEqual([notice.count, notice.pageId, notice.undoable], [1, 'pg_1', false]);
    assert.deepEqual(doc.putBack(notice.id), { ok: true, changed: true });
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Typed and never saved');
    assert.ok(viewIsFile(doc.state(), rig));
    assert.equal(doc.state().canUndo, true, 'Put it back is a step of the user’s own');
    await settle();
    assert.equal(rig.draft.values.size, 0);
    doc.dispose();
  });

  test('text the agent also changed: the agent’s shows, and Use mine puts the user’s back', async () => {
    const { rig, doc, notice } = await closedWith([setText('st_1', 'Mine'), moveTo('st_2', 70, 80)], [setText('st_1', 'The agent’s'), moveTo('st_2', 1, 2)]);
    // Text: theirs, listed. A position is the user's, with nothing to say.
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'The agent’s');
    assert.deepEqual([itemOf(doc.state().board, 'st_2')?.x, itemOf(doc.state().board, 'st_2')?.y], [70, 80]);
    assert.deepEqual(notice.clashes, [{ id: 'st_1', label: 'The agent’s', fields: ['text'] }]);
    assert.deepEqual(doc.useMine(notice.id, 'st_1'), { ok: true, changed: true });
    await rig.drain(doc);
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.text, itemOf(rig.file(), 'st_2')?.x], ['Mine', 70]);
    doc.dispose();
  });

  test('an item the user removed and the agent rewrote: it stays, listed, and Use mine removes it', async () => {
    const { rig, doc, notice } = await closedWith([{ op: 'remove', id: 'st_2' }], [setText('st_2', 'Rewritten by the agent')]);
    assert.equal(itemOf(doc.state().board, 'st_2')?.text, 'Rewritten by the agent');
    assert.deepEqual(notice.clashes, [{ id: 'st_2', label: 'Rewritten by the agent', fields: ['kept'] }]);
    assert.equal(doc.state().pending, 0);
    doc.useMine(notice.id, null);
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'st_2'), null);
    doc.dispose();
  });

  test('an item added on a page the agent removed, and an id the agent also took: nothing is lost and nothing is overwritten', async () => {
    const two = { ...START, pages: [...START.pages, { id: 'pg_2', title: 'Later', items: [] }] };
    const rig = createRig(two);
    const first = await rig.open();
    first.apply([{ op: 'add', page: 'pg_2', item: { id: 'st_new', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'On the page that went' } }], 'Add');
    first.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_same', type: 'sticky', x: 0, y: 300, w: 200, h: 200, text: 'mine' } }], 'Add');
    await settle();
    first.dispose();
    rig.agent([{ op: 'page-remove', id: 'pg_2' }, { op: 'add', page: 'pg_1', item: { id: 'st_same', type: 'sticky', x: 500, y: 300, w: 200, h: 200, text: 'the agent’s' } }]);
    const doc = await rig.open({ writer: 'w_afterreload1' });
    const notice = doc.state().notices.find((entry) => entry.kind === 'agent-change');
    assert.ok(notice?.kind === 'agent-change');
    assert.deepEqual(notice.clashes.map((clash) => clash.fields), [['removed']]);
    doc.putBack(notice.id);
    await rig.drain(doc);
    const file = rig.file();
    assert.equal(itemOf(file, 'st_new')?.text, 'On the page that went');
    assert.deepEqual(file.pages[0]?.items.filter((item) => item.text === 'mine' || item.text === 'the agent’s').map((item) => item.text).sort(), ['mine', 'the agent’s']);
    doc.dispose();
  });

  test('a change that did nothing on screen does nothing from the draft either: no page the user never saw (seed 2557)', async () => {
    // The new page's id is taken by a sticky, so the page is not added; the sticky's page is then removed.
    const withSticky = { ...START, pages: [...START.pages, { id: 'pg_2', title: 'Two', items: [{ id: 'n2_1', type: 'sticky', text: 'on page two', x: 0, y: 0 }] }] } as unknown as BoardFile;
    const rig = createRig(withSticky);
    const first = await rig.open();
    first.apply([{ op: 'page-add', page: { id: 'n2_1', title: 'New page', parent: null }, index: 0 }, { op: 'page-remove', id: 'pg_2' }], 'Pages');
    const seen = first.state().board?.pages.map((entry) => entry.id);
    assert.deepEqual(seen, ['pg_1']);
    // The save lands and its answer is lost, twice (the closing save too): the draft is what the next open finds.
    rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'lose' : undefined);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    first.dispose();
    await settle();
    rig.intercept = null;
    const doc = await rig.open({ writer: 'w_afterreload1' });
    await rig.drain(doc);
    // Mutation: keep the skipped op in the change (`commit`): rebuilt from the draft, the sticky is not there to take
    // the id, and the page the user never saw is added.
    assert.deepEqual(rig.file().pages.map((entry) => entry.id), seen);
    assert.ok(viewIsFile(doc.state(), rig));
    doc.dispose();
  });

  test('a draft whose save had landed before the board closed is not applied again and says nothing', async () => {
    const rig = createRig();
    const first = await rig.open();
    rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'lose' : undefined);
    first.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 5, y: 5, w: 200, h: 200, text: 'New' } }], 'Add');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    first.dispose();
    // The save sent again as the board closes loses its answer too, so the draft is what the next open finds.
    await settle();
    rig.intercept = null;
    rig.agent([moveTo('st_2', 900, 900)]);
    const doc = await rig.open({ writer: 'w_afterreload1' });
    assert.deepEqual([doc.state().pending, doc.state().notices.length, rig.patches().length], [0, 0, 2]);
    assert.deepEqual(rig.file().pages[0]?.items.map((item) => item.id), ['st_1', 'st_2', 'st_3', 'st_9']);
    await settle();
    assert.equal(rig.draft.values.size, 0);
    doc.dispose();
  });
});

describe('two views of one board', () => {
  test('each keeps its own draft: one view saving does not take the other’s unsaved change with it', async () => {
    const rig = createRig();
    const a = await rig.open({ writer: 'w_viewAAAAAAAA' });
    const b = await rig.open({ writer: 'w_viewBBBBBBBB' });
    b.apply([setText('st_2', 'B edit')], 'Edit text');
    await rig.clock.advance(500);
    a.apply([setText('st_1', 'A edit')], 'Edit text');
    await settle();
    assert.equal(rig.draft.values.size, 2);
    await rig.clock.advance(400);
    // B saved and cleared its own draft. Mutation: one key for the whole board: A's draft went with it.
    assert.deepEqual([b.state().save.kind, a.state().pending], ['saved', 1]);
    assert.deepEqual([...rig.draft.values.keys()], [boardDraftKey(SLUG, 'w_viewAAAAAAAA')]);
    // The frame reloads before A's save.
    a.dispose();
    b.dispose();
    const again = await rig.open({ writer: 'w_viewCCCCCCCC' });
    await rig.drain(again);
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.text, itemOf(rig.file(), 'st_2')?.text], ['A edit', 'B edit']);
    await settle();
    assert.equal(rig.draft.values.size, 0);
    again.dispose();
  });

  test('a view that opens beside one with unsaved work takes it in without doubling it, and leaves a newer draft alone', async () => {
    const rig = createRig();
    const rail = await rig.open({ writer: 'w_viewAAAAAAAA' });
    rail.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 5, y: 5, w: 200, h: 200, text: 'New' } }], 'Add');
    await settle();
    // The page's save is held back, so both views have the add unsaved.
    rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'drop' : undefined);
    const page = await rig.open({ writer: 'w_viewBBBBBBBB' });
    assert.equal(page.state().pending, 1);
    // Nothing was closed here, and the line does not say anything was.
    assert.deepEqual(page.state().notices.flatMap((notice) => (notice.kind === 'info' ? [notice.text] : [])), ['Changes that were not saved yet were put back and are being saved.']);
    // The add is in the page's own draft now, so the copy it read is cleared: every unsaved change is in one draft.
    assert.deepEqual([...rig.draft.values.keys()], [boardDraftKey(SLUG, 'w_viewBBBBBBBB')]);
    // The rail goes on working: its draft is its own again, and the page saving does not take it away.
    rail.apply([setText('st_1', 'more from the rail')], 'Edit text');
    await settle();
    assert.deepEqual([...rig.draft.values.keys()].sort(), [boardDraftKey(SLUG, 'w_viewAAAAAAAA'), boardDraftKey(SLUG, 'w_viewBBBBBBBB')]);
    rig.intercept = null;
    await rig.drain(page);
    await rig.drain(rail);
    assert.deepEqual([rig.file().pages[0]?.items.filter((item) => item.text === 'New').length, itemOf(rig.file(), 'st_1')?.text], [1, 'more from the rail']);
    assert.ok(viewIsFile(rail.state(), rig));
    await rig.deliver();
    assert.ok(viewIsFile(page.state(), rig));
    await settle();
    assert.equal(rig.draft.values.size, 0);
    rail.dispose();
    page.dispose();
  });

  test('a draft taken in at open is cleared only as it was read: what its view wrote to it since stays', async () => {
    const rig = createRig();
    const rail = await rig.open({ writer: 'w_viewAAAAAAAA' });
    rail.apply([setText('st_1', 'from the rail')], 'Edit text');
    await settle();
    rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'drop' : undefined);
    // The page's own draft is slow to store, and the rail writes more to its draft in the meantime.
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = { ...rig.draft, set: async (key: string, value: unknown) => (key === boardDraftKey(SLUG, 'w_viewBBBBBBBB') ? gate.then(() => rig.draft.set(key, value)) : rig.draft.set(key, value)) };
    const page = await rig.open({ writer: 'w_viewBBBBBBBB', draft: slow });
    rail.apply([setText('st_2', 'more from the rail')], 'Edit text');
    await settle();
    release();
    await settle();
    // Mutation: clear a taken-in draft without looking at it again: the rail's second change is in no draft at all.
    const kept = rig.draft.values.get(boardDraftKey(SLUG, 'w_viewAAAAAAAA')) as { txs: unknown[] } | undefined;
    assert.equal(kept?.txs.length, 2);
    rail.dispose();
    page.dispose();
  });
});

describe('a draft that touches a mind map', () => {
  const MAP: BoardFile = {
    ...START,
    pages: [{ id: 'pg_1', title: 'Ideas', items: [...(START.pages[0]?.items ?? []), { id: 'mm_1', type: 'mindmap', x: 0, y: 800, root: { id: 't_1', text: 'Root', children: [{ id: 't_2', text: 'A' }, { id: 't_3', text: 'B' }] } } as unknown as BoardItem] }],
  };
  const topicOf = (board: BoardFile | null, id: string): Record<string, unknown> | null => {
    const stack: unknown[] = [itemOf(board, 'mm_1')?.root];
    while (stack.length > 0) {
      const topic = stack.pop() as { id?: string; children?: unknown[] } | undefined;
      if (topic === undefined || topic === null) continue;
      if (topic.id === id) return topic as Record<string, unknown>;
      stack.push(...(topic.children ?? []));
    }
    return null;
  };
  const myText: BoardOp = { op: 'topic-set', map: 'mm_1', id: 't_2', props: { text: 'my topic words' } };
  const cases: { name: string; mine: BoardOp; agent: BoardOp; field: string; atOpen: (board: BoardFile | null) => unknown; action: 'useMine' | 'putBack'; after: (board: BoardFile) => unknown }[] = [
    { name: 'topic text against the agent’s text', mine: myText, agent: { op: 'topic-set', map: 'mm_1', id: 't_2', props: { text: 'agent topic words' } }, field: 'text', atOpen: (b) => topicOf(b, 't_2')?.text, action: 'useMine', after: (b) => topicOf(b, 't_2')?.text },
    { name: 'topic text against the agent removing the topic', mine: myText, agent: { op: 'topic-remove', map: 'mm_1', id: 't_2' }, field: 'removed', atOpen: (b) => topicOf(b, 't_2'), action: 'putBack', after: (b) => topicOf(b, 't_2')?.text },
    { name: 'topic text against the agent removing the map', mine: myText, agent: { op: 'remove', id: 'mm_1' }, field: 'removed', atOpen: (b) => itemOf(b, 'mm_1'), action: 'putBack', after: (b) => topicOf(b, 't_2')?.text },
    { name: 'a topic added under a topic the agent removed', mine: { op: 'topic-add', map: 'mm_1', parent: 't_2', index: 0, topic: { id: 't_9', text: 'my new topic' } }, agent: { op: 'topic-remove', map: 'mm_1', id: 't_2' }, field: 'removed', atOpen: (b) => topicOf(b, 't_9'), action: 'putBack', after: (b) => topicOf(b, 't_9')?.text },
    { name: 'a topic removed against the agent rewriting it', mine: { op: 'topic-remove', map: 'mm_1', id: 't_2' }, agent: { op: 'topic-set', map: 'mm_1', id: 't_2', props: { text: 'agent topic words' } }, field: 'kept', atOpen: (b) => topicOf(b, 't_2')?.text, action: 'useMine', after: (b) => topicOf(b, 't_2') },
  ];
  const expected: Record<string, [unknown, unknown]> = {
    'topic text against the agent’s text': ['agent topic words', 'my topic words'],
    'topic text against the agent removing the topic': [null, 'my topic words'],
    'topic text against the agent removing the map': [null, 'my topic words'],
    'a topic added under a topic the agent removed': [null, 'my new topic'],
    'a topic removed against the agent rewriting it': ['agent topic words', null],
  };
  for (const one of cases) {
    // Mutation: leave topics out of what a draft remembers (the `topic:` branch of `draftWas`): the user's change
    // simply wins or vanishes, with nothing listed.
    test(`${one.name}: the agent’s stands, it is listed as ${one.field}, and the user’s way back works`, async () => {
      const rig = createRig(MAP);
      rig.intercept = (request) => (request.path.endsWith('/board/patch') ? 'drop' : undefined);
      const first = await rig.open();
      assert.equal(first.apply([one.mine], 'Edit').ok, true);
      await settle();
      first.dispose();
      rig.intercept = null;
      rig.agent([one.agent]);
      const doc = await rig.open({ writer: 'w_afterreload1' });
      const notice = doc.state().notices.find((entry) => entry.kind === 'agent-change');
      assert.ok(notice?.kind === 'agent-change', JSON.stringify(doc.state().notices));
      assert.deepEqual(notice.clashes.map((clash) => clash.fields), [[one.field]]);
      assert.ok(!doc.state().notices.some((entry) => entry.kind === 'info' && /were put back/.test(entry.text)));
      await rig.drain(doc);
      assert.deepEqual(one.atOpen(rig.file()), expected[one.name]?.[0]);
      assert.equal((one.action === 'putBack' ? doc.putBack(notice.id) : doc.useMine(notice.id, null)).ok, true);
      await rig.drain(doc);
      assert.deepEqual(one.after(rig.file()), expected[one.name]?.[1]);
      assert.ok(viewIsFile(doc.state(), rig));
      doc.dispose();
    });
  }
});

describe('drafts: the small print', () => {
  const add9: BoardOp = { op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 5, y: 5, w: 200, h: 200, text: 'new' } };
  const isPatch = (request: { method: string; path: string }): boolean => request.method === 'POST' && request.path.endsWith('/board/patch');

  const tail = (rig: Rig): unknown[] => (rig.file().pages[0]?.items.slice(3) ?? []).map((item) => [item.id, item.text]);
  const mine4: BoardOp = { op: 'add', page: 'pg_1', item: { id: 'st_4', type: 'sticky', x: 5, y: 5, w: 200, h: 200, text: 'MY IDEA' } };
  const agents4: BoardOp = { op: 'add', page: 'pg_1', item: { id: 'st_4', type: 'sticky', x: 900, y: 900, w: 200, h: 200, text: 'agent note' } };

  // An id is only the next free one, so the agent or another view picks the same. Whatever happened to the user's
  // save, an item of theirs under an id someone else also used is never taken for the other item: a copy, never a loss.
  test('a save that never arrived, the board closed, the agent added its own item under the same id: both are kept, whatever the user did next', async () => {
    for (const [name, then, want] of [
      ['nothing more', null, [['st_4', 'agent note'], ['st_5', 'MY IDEA']]],
      ['typed in theirs', setText('st_4', 'MY LONGER IDEA'), [['st_4', 'agent note'], ['st_5', 'MY LONGER IDEA']]],
      ['removed theirs', { op: 'remove', id: 'st_4' }, [['st_4', 'agent note']]],
    ] as [string, BoardOp | null, unknown[]][]) {
      const rig = createRig();
      const doc = await rig.open();
      doc.apply([mine4], 'Add');
      rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
      await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
      assert.equal(itemOf(rig.file(), 'st_4'), null);
      if (then !== null) doc.apply([then], 'Edit');
      await settle();
      doc.dispose();
      rig.intercept = null;
      rig.agent([agents4]);
      const again = await rig.open({ writer: 'w_afterreload1' });
      await rig.drain(again);
      // Mutation: take an add for landed because its id is in the file: the user's item is gone, and what they did
      // next is done to the agent's.
      assert.deepEqual(tail(rig), want, name);
      assert.ok(viewIsFile(again.state(), rig), name);
      again.dispose();
    }
  });

  test('two views offline each add an item under the same id; one saves, the other dies: both texts are in the file', async () => {
    const rig = createRig();
    const a = await rig.open({ writer: 'w_viewAAAAAAAA' });
    const b = await rig.open({ writer: 'w_viewBBBBBBBB' });
    rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
    a.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_4', type: 'sticky', x: 5, y: 5, w: 200, h: 200, text: 'A thought' } }], 'Add');
    b.apply([{ op: 'add', page: 'pg_1', item: { id: 'st_4', type: 'sticky', x: 400, y: 5, w: 200, h: 200, text: 'B thought' } }], 'Add');
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    b.dispose();
    rig.intercept = null;
    await rig.drain(a);
    assert.deepEqual(tail(rig), [['st_4', 'A thought']]);
    a.dispose();
    const again = await rig.open({ writer: 'w_afterreload1' });
    await rig.drain(again);
    assert.deepEqual(tail(rig).map((entry) => (entry as unknown[])[1]).sort(), ['A thought', 'B thought']);
    again.dispose();
  });

  test('a save landed, its answer was lost, the board closed and nobody else touched the item: one item, no copy, and what the user did next is done to it', async () => {
    for (const [name, then, want] of [
      ['nothing more', [], [['st_4', 'MY IDEA']]],
      ['typed in it', [setText('st_4', 'MY IDEA v2')], [['st_4', 'MY IDEA v2']]],
      ['removed it', [{ op: 'remove', id: 'st_4' }], []],
      ['added another and typed', [{ op: 'add', page: 'pg_1', item: { id: 'st_5', type: 'sticky', x: 9, y: 9, w: 200, h: 200, text: 'second' } }, setText('st_4', 'MY IDEA v2')], [['st_4', 'MY IDEA v2'], ['st_5', 'second']]],
    ] as [string, BoardOp[], unknown[]][]) {
      const rig = createRig();
      const doc = await rig.open();
      doc.apply([mine4], 'Add');
      let armed = true;
      rig.intercept = (request) => (isPatch(request) ? (armed ? ((armed = false), 'lose') : 'drop') : undefined);
      await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
      assert.ok(itemOf(rig.file(), 'st_4') !== null);
      for (const op of then) doc.apply([op], 'Edit');
      await settle();
      doc.dispose();
      rig.intercept = null;
      // The agent writes elsewhere, so the draft is merged and not just laid on the file it was made on.
      rig.agent([setText('st_1', 'agent')]);
      const again = await rig.open({ writer: 'w_afterreload1' });
      await rig.drain(again);
      assert.deepEqual(tail(rig), want, name);
      assert.deepEqual(again.state().notices.filter((notice) => notice.kind === 'agent-change'), [], name);
      again.dispose();
    }
  });

  test('a save landed, its answer was lost, the board closed and the agent changed that new item: the user’s is added beside it as a copy, nothing is lost', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([mine4], 'Add');
    let armed = true;
    rig.intercept = (request) => (armed && isPatch(request) ? ((armed = false), 'lose') : undefined);
    await rig.clock.advance(BOARD_SAVE_DEBOUNCE_MS);
    doc.apply([setText('st_4', 'typed a lot')], 'Edit');
    await settle();
    doc.dispose();
    rig.intercept = null;
    rig.agent([moveTo('st_4', 900, 900)]);
    const again = await rig.open({ writer: 'w_afterreload1' });
    await rig.drain(again);
    assert.deepEqual(tail(rig), [['st_4', 'MY IDEA'], ['st_5', 'typed a lot']]);
    again.dispose();
  });

  test('drafts of two views come back the same whatever order the store lists them in', async () => {
    const outcomes: string[] = [];
    for (const order of ['sorted', 'reversed'] as const) {
      const rig = createRig();
      rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
      const one = await rig.open({ writer: 'w_viewAAAAAAAA' });
      const two = await rig.open({ writer: 'w_viewBBBBBBBB' });
      one.apply([setText('st_1', 'typed in A')], 'Edit');
      two.apply([setText('st_1', 'typed in B')], 'Edit');
      two.apply([setText('st_2', 'only in B')], 'Edit');
      await settle();
      one.dispose();
      two.dispose();
      rig.intercept = null;
      const keys = async (): Promise<string[]> => {
        const sorted = [...rig.draft.values.keys()].sort();
        return order === 'sorted' ? sorted : sorted.reverse();
      };
      const again = await rig.open({ writer: 'w_afterreload1', draft: { ...rig.draft, keys } });
      const clashes = again.state().notices.flatMap((notice) => (notice.kind === 'agent-change' ? notice.clashes : []));
      await rig.drain(again);
      outcomes.push(JSON.stringify([rig.text(), clashes]));
      again.dispose();
    }
    // Mutation: read the drafts in the store's order (drop `.sort()` in `readDrafts`): the other text wins.
    assert.equal(outcomes[0], outcomes[1]);
    assert.match(outcomes[0] ?? '', /typed in A/);
  });

  test('drafts another build wrote do not use up the eight that are read: the real one behind them is put back', async () => {
    const rig = createRig();
    for (let n = 0; n < 9; n += 1) rig.draft.values.set(boardDraftKey(SLUG, `w_aaaa0000000${n}`), { v: 3, writer: `w_aaaa0000000${n}`, base: 'a'.repeat(64), txs: [] });
    rig.draft.values.set(boardDraftKey(SLUG, 'w_zzzz00000001'), { v: 2, writer: 'w_zzzz00000001', base: sha(serializeBoard(START)), txs: [{ ops: [setText('st_2', 'the real draft')] }], was: { board: null, pages: [], items: [] } });
    const doc = await rig.open();
    await rig.drain(doc);
    // Mutation: cut the keys to eight before looking at what they hold: the real draft is never read.
    assert.equal(itemOf(rig.file(), 'st_2')?.text, 'the real draft');
    await settle();
    assert.equal(rig.draft.values.size, 9);
    doc.dispose();
  });

  test('a view that takes in changes that are already in the file saves nothing and says nothing', async () => {
    const rig = createRig();
    const [st1] = START.pages[0]?.items ?? [];
    // The other view's save has landed and its draft is still there: a move to where the item is.
    rig.agent([moveTo('st_1', 70, 80)]);
    rig.draft.values.set(boardDraftKey(SLUG, 'w_viewAAAAAAAA'), {
      v: 2,
      writer: 'w_viewAAAAAAAA',
      base: sha(serializeBoard(START)),
      txs: [{ ops: [moveTo('st_1', 70, 80)] }],
      was: { board: null, pages: [['pg_1', { page: { id: 'pg_1', title: 'Ideas' }, index: 0, ids: null }]], items: [['st_1', { item: st1, page: 'pg_1', index: 0 }]] },
    });
    const doc = await rig.open();
    assert.deepEqual([doc.state().pending, doc.state().notices, doc.state().save, rig.patches().length], [0, [], { kind: 'saved' }, 0]);
    doc.dispose();
  });

  test('no more than eight drafts are read at one open, and the rest wait for the next', async () => {
    const rig = createRig();
    for (let n = 0; n < 10; n += 1) {
      const writer = `w_view0000000${n}`;
      rig.draft.values.set(boardDraftKey(SLUG, writer), { v: 2, writer, base: sha(serializeBoard(START)), txs: [{ ops: [{ op: 'add', page: 'pg_1', item: { id: `st_d${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200, text: `draft ${n}` } }] }], was: { board: null, pages: [], items: [[`st_d${n}`, null]] } });
    }
    rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
    const doc = await rig.open();
    // Mutation: read every draft there is (drop the cap): this is 10.
    assert.equal(doc.state().pending, 8);
    await settle();
    assert.deepEqual([...rig.draft.values.keys()].sort(), [boardDraftKey(SLUG, 'w_view00000008'), boardDraftKey(SLUG, 'w_view00000009'), boardDraftKey(SLUG, WRITER)].sort());
    doc.dispose();
  });

  test('a board from a newer build keeps its draft as it is; a draft whose stored items do not read is no draft', async () => {
    const draftOf = (item: unknown): unknown => ({ v: 2, writer: 'w_viewAAAAAAAA', base: 'a'.repeat(64), txs: [{ ops: [setText('st_2', 'kept for later')] }], was: { board: null, pages: [], items: [['st_1', { item, page: 'pg_1', index: 0 }]] } });
    const [st1] = START.pages[0]?.items ?? [];
    const newer = createRig(serializeBoard(START).replace('board@1', 'board@2'));
    newer.draft.values.set(boardDraftKey(SLUG, 'w_viewAAAAAAAA'), draftOf(st1));
    const readOnly = await newer.open();
    await settle();
    // Mutation: restore a draft onto a board this build can't change: pending is 1 and the draft is rewritten.
    assert.deepEqual([readOnly.state().pending, itemOf(readOnly.state().board, 'st_2')?.text, newer.draft.values.size], [0, 'Launch', 1]);
    assert.deepEqual(newer.draft.values.get(boardDraftKey(SLUG, 'w_viewAAAAAAAA')), draftOf(st1));
    readOnly.dispose();

    // Mutation: take stored items as they come (skip the check by the rules of an add): the change is put back.
    for (const item of [{ id: 'st_1' }, { id: 'st_1', type: 7, x: 0, y: 0 }]) {
      const rig = createRig();
      rig.draft.values.set(boardDraftKey(SLUG, 'w_viewAAAAAAAA'), draftOf(item));
      const doc = await rig.open();
      assert.deepEqual([doc.state().pending, itemOf(doc.state().board, 'st_2')?.text], [0, 'Launch'], JSON.stringify(item).slice(0, 60));
      doc.dispose();
    }
  });

  test('Put it back is for what was removed only, and a change that no longer fits is listed as not applied', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    rig.agent([setText('st_1', 'Theirs')]);
    await rig.deliver();
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'agent-change' && notice.clashes[0]?.fields[0] === 'text');
    // Mutation: let Put it back take every clash: the user's text is put back here.
    assert.deepEqual(doc.putBack(notice.id), { ok: true, changed: false });
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Theirs');
    doc.dispose();

    const index = indexBoard(START);
    const failed = { kind: 'failed', entity: 'item:st_1', id: 'st_1', page: 'pg_1', keys: [], ours: {}, theirs: {}, useMine: [] } as const;
    assert.deepEqual(clashEntry(failed as unknown as BoardClash, index, index), { id: 'st_1', label: 'Pricing', fields: ['not-applied'] });
  });

  test('Use mine on a change that still does not fit says so and keeps it listed; once it fits, it is applied and the entry goes', async () => {
    const sections: BoardFile = { ...START, pages: [{ id: 'pg_1', title: 'Ideas', items: ['a', 'b', 'c'].map((id, n) => ({ id: `sec_${id}`, type: 'section', x: n * 900, y: 0, w: 800, h: 600, title: id })) }] };
    const rig = createRig(sections);
    const doc = await rig.open();
    // The user nests a new section in sec_a and retitles sec_c; meanwhile the agent makes that chain three deep and
    // retitles sec_c too.
    assert.equal(doc.apply([{ op: 'add', page: 'pg_1', item: { id: 'sec_n', type: 'section', x: 5, y: 5, w: 100, h: 100, title: 'Mine', in: 'sec_a' } }, { op: 'set', id: 'sec_c', props: { title: 'My c' } }], 'Add section').ok, true);
    rig.agent([{ op: 'set', id: 'sec_a', props: { in: 'sec_b' } }, { op: 'set', id: 'sec_b', props: { in: 'sec_c' } }, { op: 'set', id: 'sec_c', props: { title: 'Their c' } }]);
    await rig.deliver();
    const listed = (): { id: string; fields: string[] }[] => doc.state().notices.flatMap((notice) => (notice.kind === 'agent-change' ? notice.clashes.map((clash) => ({ id: clash.id, fields: [...clash.fields] })) : []));
    const [notice] = doc.state().notices;
    assert.ok(notice?.kind === 'agent-change');
    assert.deepEqual(listed(), [{ id: 'sec_n', fields: ['not-applied'] }, { id: 'sec_c', fields: ['text'] }]);
    assert.deepEqual([itemOf(doc.state().board, 'sec_n')?.title, itemOf(doc.state().board, 'sec_n')?.in], ['Mine', undefined], 'the section is kept, loose');

    // Still four deep: nothing changes, the user is told, and the entry stays for later.
    const refused = doc.useMine(notice.id, 'sec_n');
    assert.deepEqual(refused, { ok: false, message: "That change still doesn't fit the board as it is now, so it stays listed." });
    assert.ok(!(refused.ok === false && refused.message.includes('\u2014')));
    assert.deepEqual(listed(), [{ id: 'sec_n', fields: ['not-applied'] }, { id: 'sec_c', fields: ['text'] }]);
    assert.equal(itemOf(doc.state().board, 'sec_n')?.in, undefined);

    // Use mine for everything: what fits is applied and leaves the list, what does not stays.
    assert.deepEqual(doc.useMine(notice.id, null), { ok: true, changed: true });
    assert.equal(itemOf(doc.state().board, 'sec_c')?.title, 'My c');
    assert.deepEqual(listed(), [{ id: 'sec_n', fields: ['not-applied'] }]);

    // The chain gets shorter: now it fits, as one undo step, and the entry goes.
    assert.equal(doc.apply([{ op: 'set', id: 'sec_a', props: { in: null } }], 'Move out').ok, true);
    assert.deepEqual(doc.useMine(notice.id, 'sec_n'), { ok: true, changed: true });
    assert.equal(itemOf(doc.state().board, 'sec_n')?.in, 'sec_a');
    assert.deepEqual(listed(), []);
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'sec_n')?.in, 'sec_a');
    doc.dispose();
  });

  test('flush answers when the file breaks while it waits; closing while the drafts are still being read leaves no timer', async () => {
    const rig = createRig();
    const doc = await rig.open();
    doc.apply([setText('st_1', 'x')], 'Edit text');
    // The save never arrives, and then the agent breaks the file.
    rig.intercept = (request) => (isPatch(request) ? 'drop' : undefined);
    let answer: boolean | 'waiting' = 'waiting';
    rig.between = () => undefined;
    const hold = rig.intercept;
    let held = false;
    rig.intercept = (request) => {
      if (!isPatch(request) || held) return hold(request);
      held = true;
      // The file breaks while the save is on its way; the save is then refused as stale.
      rig.agent('{');
      return undefined;
    };
    void doc.flush().then((value) => (answer = value));
    await settle();
    await rig.deliver();
    await rig.clock.advance(1_500);
    assert.match(doc.state().readOnlyReason ?? '', /read only/);
    // Was: a flush that never answered.
    assert.equal(answer, false);
    assert.equal(doc.state().pending, 1);
    doc.dispose();

    const slow = createRig();
    const loading = await slow.open({ draft: { keys: () => new Promise(() => undefined), get: async () => undefined, set: async () => undefined, delete: async () => undefined } });
    assert.deepEqual([loading.state().phase, slow.clock.pending()], ['loading', 1]);
    loading.dispose();
    // Mutation: leave the give-up timer out of `dispose`: one timer is still up, for 3 seconds.
    assert.equal(slow.clock.pending(), 0);
  });
});
