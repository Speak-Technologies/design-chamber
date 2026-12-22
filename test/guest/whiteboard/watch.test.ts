// What the open board says and does while the agent builds (documentation/specs/phase-5-watch.md, parts 4 and 5):
// `onForeign` hands over the agent's change before anything is drawn, and `keepMine` keeps the user's unsaved edits.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { BoardDocForeign } from '../../../src/guest/whiteboard/doc.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import type { BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { createRig, itemOf, moveTo, setText, SLUG, START, viewIsFile, WRITER, type Rig } from './rig.ts';

const add = (id: string, x = 900): BoardOp => ({ op: 'add', page: 'pg_1', item: { id, type: 'sticky', x, y: 0, w: 200, h: 200, text: id } });
const added = (foreign: BoardDocForeign): string[] => foreign.diff.items.added.map((ref) => ref.id);

/** Someone else's write through the service, as `other` (another view of this user). */
const otherView = async (rig: Rig, ops: BoardOp[]): Promise<void> => {
  const view = await rig.open({ writer: 'w_otherview001', draft: null });
  view.apply(ops, 'Edit');
  await rig.clock.advance(5_000);
  view.dispose();
};

describe('onForeign', () => {
  test('the agent’s change is handed over before the view hears of it, with both boards and the difference', async () => {
    const rig = createRig();
    const order: string[] = [];
    const seen: BoardDocForeign[] = [];
    const doc = await rig.open({ onForeign: (change) => (order.push('foreign'), seen.push(change)) });
    assert.equal(seen.length, 0, 'the first load is not a change');
    doc.subscribe((state) => order.push(itemOf(state.board, 'st_9') === null ? 'before' : 'drawn'));
    rig.agent([add('st_9')]);
    await rig.deliver();
    // Mutation: call it after `emit`: the note flashes on screen before it is held.
    assert.deepEqual(order, ['foreign', 'drawn']);
    const change = seen[0] as BoardDocForeign;
    assert.equal(seen.length, 1);
    assert.deepEqual([added(change), itemOf(change.before, 'st_9'), itemOf(change.after, 'st_9')?.text], [['st_9'], null, 'st_9']);
    doc.dispose();
  });

  test('never for this user’s own change, a second view’s, a restore, or a feed that started over', async () => {
    const rig = createRig();
    const seen: BoardDocForeign[] = [];
    const doc = await rig.open({ onForeign: (change) => seen.push(change) });
    doc.apply([setText('st_1', 'mine')], 'Edit text');
    await rig.drain(doc);
    await otherView(rig, [add('st_other')]);
    await rig.deliver();
    assert.notEqual(itemOf(doc.state().board, 'st_other'), null);
    // The service's event for a restored version: `files`, no list, no origin.
    rig.service.whiteboards.boards.set(SLUG, serializeBoard(applyOps(rig.file(), [add('st_restored')]).board));
    rig.service.emit(SLUG, 'files');
    await rig.deliver();
    assert.notEqual(itemOf(doc.state().board, 'st_restored'), null);
    assert.deepEqual(seen, []);
    rig.agent([add('st_agent')]);
    await rig.deliver();
    assert.deepEqual(seen.map(added), [['st_agent']], 'the agent’s next one is');
    doc.dispose();
  });

  test('a feed that started over: nobody knows whose changes were missed, so none are handed over', async () => {
    const rig = createRig();
    const seen: BoardDocForeign[] = [];
    let feed: ((batch: { reset: boolean; events: readonly never[] }) => void) | null = null;
    const doc = await rig.open({ onForeign: (change) => seen.push(change), changes: (listener) => ((feed = listener), () => undefined) });
    rig.agent([add('st_9')]);
    (feed as unknown as (batch: { reset: boolean; events: readonly never[] }) => void)({ reset: true, events: [] });
    await rig.clock.advance(1);
    assert.notEqual(itemOf(doc.state().board, 'st_9'), null);
    assert.deepEqual(seen, []);
    doc.dispose();
  });

  test('an item of the user’s that had to give up its id is not handed over as new', async () => {
    const rig = createRig();
    const seen: BoardDocForeign[] = [];
    const doc = await rig.open({ onForeign: (change) => seen.push(change) });
    doc.apply([add('st_9')], 'Add');
    rig.agent([{ op: 'add', page: 'pg_1', item: { id: 'st_9', type: 'sticky', x: 0, y: 900, w: 200, h: 200, text: 'the agent’s' } }, add('st_10', 1_200)]);
    await rig.deliver();
    assert.equal(doc.state().board?.pages[0]?.items.length, 6);
    // Mutation: hand over the plain difference: the user's own note is held back.
    assert.deepEqual(seen.map(added), [['st_10']]);
    doc.dispose();
  });

  test('a callback that throws changes nothing for the board', async (t) => {
    const error = t.mock.method(console, 'error', () => undefined);
    const rig = createRig();
    const doc = await rig.open({
      onForeign: () => {
        throw new Error('broken view');
      },
    });
    rig.agent([add('st_9')]);
    await rig.deliver();
    assert.notEqual(itemOf(doc.state().board, 'st_9'), null);
    doc.apply([setText('st_1', 'still works')], 'Edit text');
    await rig.drain(doc);
    assert.ok(viewIsFile(doc.state(), rig));
    assert.equal(error.mock.callCount(), 1);
    doc.dispose();
  });
});

describe('keepMine', () => {
  /** The user edits, the agent saves over it before the save goes out, everything settles. */
  const clash = async (keepMine: (() => boolean) | undefined, mine: BoardOp[], theirs: BoardOp[]) => {
    const rig = createRig();
    const doc = await rig.open(keepMine === undefined ? {} : { keepMine });
    doc.apply(mine, 'Edit');
    rig.agent(theirs);
    await rig.deliver();
    const merged = doc.state();
    await rig.drain(doc);
    return { rig, doc, merged };
  };
  const clashesOf = (state: { notices: readonly unknown[] }): unknown[] => state.notices.flatMap((notice) => (notice as { clashes?: unknown[] }).clashes ?? []);

  test('true: the user’s unsaved text stays, on screen and in the file, with the agent’s other changes; Undo still works', async () => {
    const { rig, doc, merged } = await clash(() => true, [setText('st_1', 'Mine')], [setText('st_1', 'Theirs'), setText('st_2', 'Also theirs'), add('st_9')]);
    assert.equal(itemOf(merged.board, 'st_1')?.text, 'Mine', 'never the agent’s, not even for a moment');
    assert.deepEqual(clashesOf(merged), []);
    assert.deepEqual([itemOf(rig.file(), 'st_1')?.text, itemOf(rig.file(), 'st_2')?.text, itemOf(rig.file(), 'st_9')?.text], ['Mine', 'Also theirs', 'st_9']);
    assert.ok(viewIsFile(doc.state(), rig));
    assert.equal(doc.undo(), true);
    assert.equal(itemOf(doc.state().board, 'st_1')?.text, 'Pricing');
    doc.dispose();
  });

  test('true: what the user edited and the agent removed is back, and what the user removed and the agent changed is gone', async () => {
    const back = await clash(() => true, [setText('st_1', 'Mine')], [{ op: 'remove', id: 'st_1' }]);
    assert.equal(itemOf(back.rig.file(), 'st_1')?.text, 'Mine');
    back.doc.dispose();
    const gone = await clash(() => true, [{ op: 'remove', id: 'st_2' }], [setText('st_2', 'Rewritten')]);
    assert.equal(itemOf(gone.rig.file(), 'st_2'), null);
    assert.ok(viewIsFile(gone.doc.state(), gone.rig));
    gone.doc.dispose();
  });

  test('false, left out, and one that throws give today’s result, byte for byte', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const mine = [setText('st_1', 'Mine'), moveTo('st_1', 50, 60), setText('st_3', 'Kept')];
    const theirs: BoardOp[] = [setText('st_1', 'Theirs'), { op: 'remove', id: 'st_3' }];
    const outcomes: string[] = [];
    const thrower = (): boolean => {
      throw new Error('broken view');
    };
    for (const keepMine of [undefined, () => false, thrower]) {
      const { rig, doc, merged } = await clash(keepMine, mine, theirs);
      outcomes.push(JSON.stringify([rig.text(), merged.notices, doc.state().notices, rig.patches().map((patch) => [patch.seq, patch.ops, patch.writer === WRITER])]));
      doc.dispose();
    }
    assert.equal(new Set(outcomes).size, 1);
    assert.match(outcomes[0] ?? '', /Theirs/);
    assert.equal(START.pages[0]?.items.length, 3);
  });

  test('asked at each merge: once the turn is over the agent’s later write wins again', async () => {
    const rig = createRig();
    let turn = true;
    const doc = await rig.open({ keepMine: () => turn });
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    rig.agent([setText('st_1', 'Theirs')]);
    await rig.deliver();
    await rig.drain(doc);
    turn = false;
    doc.apply([setText('st_1', 'Mine again')], 'Edit text');
    rig.agent([setText('st_1', 'Theirs again')]);
    await rig.deliver();
    await rig.drain(doc);
    assert.equal(itemOf(rig.file(), 'st_1')?.text, 'Theirs again');
    assert.equal(clashesOf(doc.state()).length, 1);
    doc.dispose();
  });
});
