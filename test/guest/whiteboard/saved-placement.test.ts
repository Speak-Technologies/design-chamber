// Items the agent left without a position (whiteboard technical AD-6): where Design Chamber draws them is saved with the
// user's first edit on their page, so an edit moves only what it is about. Opening a board writes nothing, the saved
// positions are never an undo step, and a position the agent writes always wins.
// Mutations that must turn this file red are named on the tests they belong to.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { boardDraftKey } from '../../../src/guest/whiteboard/doc.ts';
import { defaultSize, placeMissing } from '../../../src/shared/board/placement.ts';
import { placedPage } from '../../../src/shared/board/present.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../../src/shared/board/schema.ts';
import { createRig, itemOf, moveTo, setText, settle, SLUG, viewIsFile, WRITER, type Rig } from './rig.ts';

/** A title, a mind map and a section of stickies with no position, as the agent guide says to write them; and a second page. */
const UNPLACED: BoardFile = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'Launch',
      items: [
        { id: 'tx', type: 'text', text: 'Launch v2' },
        { id: 'mm', type: 'mindmap', layout: 'both', root: { id: 't_root', text: 'Launch', children: [{ id: 't_a', text: 'People' }, { id: 't_b', text: 'Product' }] } },
        { id: 'sec', type: 'section', title: 'Ideas', arrange: 'grid' },
        { id: 'st_1', type: 'sticky', in: 'sec', text: 'Weekly demo' },
        { id: 'st_2', type: 'sticky', in: 'sec', text: 'Release notes' },
        { id: 'c_1', type: 'connector', from: { item: 'st_1' }, to: { item: 'st_2' } },
      ] as BoardItem[],
    },
    { id: 'pg_2', title: 'Later', items: [{ id: 'st_9', type: 'sticky', text: 'Another page' }] as BoardItem[] },
  ],
};
const PLACED_IDS = ['tx', 'mm', 'sec', 'st_1', 'st_2'];

const addTopic = (id: string, index = 2): BoardOp => ({ op: 'topic-add', map: 'mm', parent: 't_root', index, topic: { id, text: `Topic ${id}` } });
const pageOf = (board: BoardFile | null, id = 'pg_1'): BoardPage => board?.pages.find((page) => page.id === id) as BoardPage;

/** Where each item is drawn: its own position, else the one placement gives it. */
const drawnAt = (board: BoardFile | null, id = 'pg_1'): Record<string, [unknown, unknown]> => {
  const page = pageOf(board, id);
  const placed = placeMissing(page);
  return Object.fromEntries(page.items.filter((item) => item.type !== 'connector').map((item) => [item.id, typeof item.x === 'number' && typeof item.y === 'number' ? [item.x, item.y] : [placed.get(item.id)?.x, placed.get(item.id)?.y]]));
};
const START_AT = drawnAt(UNPLACED);
const storedAt = (board: BoardFile | null, id: string): [unknown, unknown] => [itemOf(board, id)?.x, itemOf(board, id)?.y];

const patchCount = (rig: Rig): number => rig.patches().length;

describe('positions are saved with the first edit', () => {
  test('opening a board with items that have no position writes nothing', async () => {
    const rig = createRig(UNPLACED);
    const before = rig.text();
    const doc = await rig.open();
    await rig.clock.advance(60_000);
    assert.deepEqual([patchCount(rig), doc.state().pending, rig.text()], [0, 0, before]);
    assert.equal(doc.state().canUndo, false);
    doc.dispose();
    await settle();
    assert.deepEqual([patchCount(rig), rig.text()], [0, before]);
  });

  test('typing topics into a mind map moves nothing else, and the file holds every position', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    // Mutation: leave the placement out of `commit`: the section is pushed down by the second topic.
    for (let n = 0; n < 6; n += 1) {
      assert.deepEqual(doc.apply([addTopic(`n_${n}`, 2 + n)], 'Add topic'), { ok: true, changed: true });
      assert.deepEqual(drawnAt(doc.state().board), START_AT, `topic ${n}`);
    }
    await rig.drain(doc);
    assert.ok(viewIsFile(doc.state(), rig));
    // Mutation: place the board as it is AFTER the edit: the section is stored one topic lower.
    for (const id of PLACED_IDS) assert.deepEqual(storedAt(rig.file(), id), START_AT[id], id);
    doc.dispose();
  });

  test('only places are saved: a section that grew to its items is drawn as big as before, and no size is in the file', async () => {
    for (const arrange of ['grid', 'row', 'column', 'flow-down'] as const) {
      const kids = Array.from({ length: 14 }, (_, n) => ({ id: `k_${n}`, type: arrange === 'flow-down' ? 'shape' : 'sticky', in: 'big', text: `Note ${n}` }));
      const rig = createRig({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Big', items: [{ id: 'big', type: 'section', arrange }, ...kids, { id: 'under', type: 'section', title: 'Under it' }] as BoardItem[] }] });
      const doc = await rig.open();
      const drawn = (): unknown => placedPage(pageOf(doc.state().board)).items.map((item) => [item.id, item.x, item.y, item.w ?? defaultSize(item).w, item.h ?? defaultSize(item).h]);
      const before = drawn();
      const big = placedPage(pageOf(doc.state().board)).items[0];
      assert.ok(Math.max(Number(big?.w), Number(big?.h)) > 800, `${arrange}: it grew`);
      // Mutation: grow a section only for items without a position: it falls back to 800 by 600 here.
      doc.apply([setText('k_3', 'Edited')], 'Edit text');
      assert.deepEqual(drawn(), before, arrange);
      await rig.drain(doc);
      assert.ok(pageOf(rig.file()).items.every((item) => typeof item.x === 'number' && item.w === undefined && item.h === undefined));
      doc.dispose();
    }
  });

  test('moving one item moves only that item', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([moveTo('tx', -700, -900)], 'Move');
    assert.deepEqual(drawnAt(doc.state().board), { ...START_AT, tx: [-700, -900] });
    doc.dispose();
  });

  test('only the page the edit is on is placed; a change of a page’s title places nothing', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([{ op: 'page-set', id: 'pg_1', props: { title: 'Launch plan' } }], 'Rename page');
    assert.equal(itemOf(doc.state().board, 'sec')?.x, undefined);
    doc.apply([setText('st_1', 'Demo')], 'Edit text');
    assert.deepEqual([typeof itemOf(doc.state().board, 'sec')?.x, itemOf(doc.state().board, 'st_9')?.x], ['number', undefined]);
    // An item moved over: both pages are placed first.
    doc.apply([{ op: 'move-to-page', id: 'st_2', page: 'pg_2' }], 'Move to page');
    assert.equal(typeof itemOf(doc.state().board, 'st_9')?.x, 'number');
    doc.dispose();
  });

  test('an edit that is refused or changes nothing saves no position either, and neither does a board that is read only', async () => {
    const rig = createRig(UNPLACED);
    const before = rig.text();
    const doc = await rig.open();
    assert.deepEqual(doc.apply([setText('st_1', 'Weekly demo')], 'Edit text'), { ok: true, changed: false });
    assert.equal(doc.apply([{ op: 'launch', id: 'st_1' } as unknown as BoardOp], 'Broken').ok, false);
    await rig.drain(doc);
    assert.deepEqual([doc.state().pending, patchCount(rig), rig.text()], [0, 0, before]);
    doc.dispose();

    const newer = createRig(before.replace('board@1', 'board@2'));
    const locked = await newer.open();
    assert.equal(locked.apply([setText('st_1', 'x')], 'Edit text').ok, false);
    await newer.clock.advance(10_000);
    assert.equal(patchCount(newer), 0);
    locked.dispose();
  });
});

describe('saved positions and undo', () => {
  test('one edit and one Undo: the edit is gone, the positions stay, and there is no step left', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([addTopic('n_1')], 'Add topic');
    assert.deepEqual(doc.lastStep(), { label: 'Add topic', ops: [addTopic('n_1')], order: 1 });
    // Mutation: put the placement ops in the user's transaction: this Undo takes the positions away too.
    assert.equal(doc.undo(), true);
    assert.deepEqual([doc.state().canUndo, doc.undo()], [false, false]);
    await rig.drain(doc);
    const file = rig.file();
    assert.deepEqual(itemOf(file, 'mm')?.root, itemOf(UNPLACED, 'mm')?.root);
    for (const id of PLACED_IDS) assert.deepEqual(storedAt(file, id), START_AT[id], id);
    assert.equal(doc.redo(), true);
    assert.deepEqual(drawnAt(doc.state().board), START_AT);
    doc.dispose();
  });

  test('Undo of a move puts the item back where it was drawn', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([moveTo('st_2', 4_000, 4_000)], 'Move');
    doc.undo();
    assert.deepEqual(storedAt(doc.state().board, 'st_2'), START_AT.st_2);
    doc.dispose();
  });

  test('Undo, Put it back and Undo the agent’s change place what the agent added since, before they change anything', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([addTopic('n_1')], 'Add topic');
    await rig.drain(doc);
    rig.agent([{ op: 'add', page: 'pg_1', item: { id: 'late_1', type: 'sticky', text: 'One' } }, { op: 'add', page: 'pg_1', item: { id: 'late_2', type: 'sticky', text: 'Two' } }]);
    await rig.deliver();
    const at = drawnAt(doc.state().board);
    assert.equal(itemOf(doc.state().board, 'late_1')?.x, undefined, 'the agent’s change alone writes nothing');
    assert.equal(doc.undo(), true);
    assert.deepEqual(drawnAt(doc.state().board), at);
    assert.equal(typeof itemOf(doc.state().board, 'late_1')?.x, 'number');
    doc.dispose();
  });
});

describe('saved positions and the agent', () => {
  test('a position the agent writes after they were saved wins', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    await rig.drain(doc);
    rig.agent([moveTo('sec', 5_000, 60)]);
    await rig.deliver();
    doc.apply([setText('st_2', 'Mine too')], 'Edit text');
    await rig.drain(doc);
    assert.deepEqual([storedAt(rig.file(), 'sec'), storedAt(doc.state().board, 'sec')], [[5_000, 60], [5_000, 60]]);
    doc.dispose();
  });

  test('a position the agent writes while they wait to be saved wins, with no clash and nothing lost', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([setText('st_1', 'Mine')], 'Edit text');
    // The agent writes before the save goes out: the save is stale and is merged.
    rig.agent([moveTo('sec', 5_000, 60)]);
    await rig.clock.advance(2_000);
    await rig.drain(doc);
    assert.ok(rig.patchAnswers.some((answer) => answer.status === 409), 'the save met the agent’s file');
    const file = rig.file();
    // Mutation: send the placement as an ordinary transaction (no `system`): the user's side wins and this is START_AT.sec.
    assert.deepEqual(storedAt(file, 'sec'), [5_000, 60]);
    assert.deepEqual(storedAt(file, 'mm'), START_AT.mm);
    assert.equal(itemOf(file, 'st_1')?.text, 'Mine');
    assert.ok(viewIsFile(doc.state(), rig));
    assert.ok(doc.state().notices.every((notice) => !('clashes' in notice) || notice.clashes.length === 0));
    doc.dispose();
  });

  test('a save that meets a file the agent changed meanwhile loses nothing of either side', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    let wrote = false;
    // The agent writes just as the first save arrives.
    rig.intercept = (request) => {
      if (!wrote && request.method === 'POST' && request.path.endsWith('/board/patch')) {
        wrote = true;
        rig.agent([setText('st_2', 'Agent words'), { op: 'topic-add', map: 'mm', parent: 't_a', index: 0, topic: { id: 't_agent', text: 'From the agent' } }, { op: 'add', page: 'pg_1', item: { id: 'st_new', type: 'sticky', text: 'Agent sticky' } }, { op: 'remove', id: 'tx' }]);
      }
      return undefined;
    };
    doc.apply([addTopic('n_1')], 'Add topic');
    doc.apply([setText('st_1', 'My words')], 'Edit text');
    doc.apply([moveTo('st_1', 3_000, 40)], 'Move');
    await rig.clock.advance(2_000);
    await rig.drain(doc);
    assert.ok(wrote && rig.patchAnswers.some((answer) => answer.status === 409));
    const file = rig.file();
    assert.ok(viewIsFile(doc.state(), rig));
    const root = JSON.stringify(itemOf(file, 'mm')?.root);
    assert.ok(root.includes('t_agent') && root.includes('n_1'));
    assert.deepEqual([itemOf(file, 'st_1')?.text, itemOf(file, 'st_2')?.text, itemOf(file, 'st_new')?.text, itemOf(file, 'tx')], ['My words', 'Agent words', 'Agent sticky', null]);
    assert.deepEqual(storedAt(file, 'st_1'), [3_000, 40]);
    for (const id of ['mm', 'sec', 'st_2']) assert.deepEqual(storedAt(file, id), START_AT[id], id);
    assert.ok(doc.state().notices.every((notice) => !('clashes' in notice) || notice.clashes.length === 0), 'placement is never listed as a clash');
    doc.dispose();
  });

  test('a save whose answer is lost is made once, positions and all', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    let lost = false;
    rig.intercept = (request) => {
      if (lost || request.method !== 'POST' || !request.path.endsWith('/board/patch')) return undefined;
      lost = true;
      return 'lose';
    };
    doc.apply([addTopic('n_1')], 'Add topic');
    await rig.drain(doc);
    assert.ok(lost && viewIsFile(doc.state(), rig));
    assert.deepEqual(drawnAt(rig.file()), START_AT);
    assert.equal(JSON.stringify(rig.file()).split('"n_1"').length, 2);
    doc.dispose();
  });
});

describe('saved positions and the draft', () => {
  test('a view that dies before the save brings back the edit and the positions', async () => {
    const rig = createRig(UNPLACED);
    const doc = await rig.open();
    doc.apply([addTopic('n_1')], 'Add topic');
    await settle();
    // The frame is gone with no dispose; another view opens.
    const again = await rig.open({ writer: 'w_otherview0002' });
    assert.deepEqual(drawnAt(again.state().board), START_AT);
    assert.equal(again.state().canUndo, false);
    await rig.drain(again);
    assert.ok(JSON.stringify(rig.file()).includes('"n_1"'));
    for (const id of PLACED_IDS) assert.deepEqual(storedAt(rig.file(), id), START_AT[id], id);
    again.dispose();
    doc.dispose();
  });

  test('on a board whose positions would make the draft too big, the user’s own change is still kept', async () => {
    const items = Array.from({ length: 700 }, (_, n) => ({ id: `s_${n}`, type: 'sticky', text: `Sticky number ${n} with a few words on it` })) as BoardItem[];
    const rig = createRig({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Big', items }] });
    const doc = await rig.open();
    doc.apply([setText('s_3', 'typed before the crash')], 'Edit text');
    await settle();
    const kept = rig.draft.values.get(boardDraftKey(SLUG, WRITER)) as { txs: { ops: BoardOp[] }[] | null };
    // Mutation: write the draft whole or not at all: only the "too many to keep" marker is here.
    assert.deepEqual(kept.txs, [{ ops: [setText('s_3', 'typed before the crash')] }]);
    const again = await rig.open({ writer: 'w_otherview0002' });
    assert.equal(itemOf(again.state().board, 's_3')?.text, 'typed before the crash');
    again.dispose();
    doc.dispose();
  });
});
