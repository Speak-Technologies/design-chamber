// Undo and redo of an open board (whiteboard technical AD-10): the stack is the user's own, it survives a merge, it
// never takes back the agent's work, and it starts empty after a reload even though unsaved changes come back.
// Mutations that must turn this file red are named on the tests they belong to.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_DRAFT_VALUE_BYTES_MAX, boardDraftKey } from '../../../src/guest/whiteboard/doc.ts';
import { createUndoStack, touchedBy, type UndoEntry } from '../../../src/guest/whiteboard/undo.ts';
import { isWriterId, newWriterId } from '../../../src/guest/whiteboard/writer-id.ts';
import type { BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_SAVE_DEBOUNCE_MS, BOARD_UNDO_KEEP, BOARD_UNDO_STEPS } from '../../../src/shared/limits.ts';
import { createRig, itemOf, moveTo, setText, sha, SLUG, START, viewIsFile } from './rig.ts';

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
    assert.deepEqual(rig.draft.values.get(boardDraftKey(SLUG)), { v: 1, base: sha(serializeBoard(START)), txs: [{ ops: [setText('st_1', 'typed before the reload')] }, { ops: [moveTo('st_2', 77, 88)] }] });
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
    assert.equal(rig.draft.values.has(boardDraftKey(SLUG)), false, 'a saved draft is removed');
    again.dispose();
  });

  test('a draft that is not ours, or holds a change the board cannot take, never reaches the view unchecked', async () => {
    for (const value of ['text', { v: 2, base: 'a'.repeat(64), txs: [] }, { v: 1, base: 'nope', txs: [] }, { v: 1, base: 'a'.repeat(64), txs: [{ ops: [{ op: 'launch' }] }] }, { v: 1, base: 'a'.repeat(64), txs: 'all' }]) {
      const rig = createRig();
      rig.draft.values.set(boardDraftKey(SLUG), value);
      const doc = await rig.open();
      assert.deepEqual([doc.state().phase, doc.state().pending, doc.state().notices.length], ['ready', 0, 0], JSON.stringify(value));
      doc.dispose();
    }

    // Ops of the right shape that would break the board's rules: left out and said, the good one kept and saved.
    const rig = createRig();
    rig.draft.values.set(boardDraftKey(SLUG), { v: 1, base: sha(serializeBoard(START)), txs: [{ ops: [{ op: 'set', id: 'st_1', props: { w: -5 } }] }, { ops: [setText('st_2', 'good')] }] });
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

  test('unsaved changes too big for the store stay in memory only, and an older draft is removed', async () => {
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
    assert.equal(rig.draft.values.size, 0);
    assert.equal(doc.state().pending, 2);
    doc.dispose();
  });

  test('storage that never answers does not keep the board from opening', async () => {
    const rig = createRig();
    const doc = await rig.open({ draft: { get: () => new Promise(() => undefined), set: async () => undefined, delete: async () => undefined } });
    assert.equal(doc.state().phase, 'loading');
    await rig.clock.advance(3_000);
    assert.equal(doc.state().phase, 'ready');
    assert.equal(rig.clock.pending(), 0);
    doc.dispose();
  });
});
