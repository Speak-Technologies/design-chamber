// The merge (whiteboard technical design AD-8): one case per row of the rebase table with the clash list and our
// values, then the properties: nothing the user did is lost without a listed clash, Use mine gives it back, a rebase
// is idempotent, ops on different items commute, and the same input gives the same output.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps, boardIds, findItem, findTopic, jsonEqual } from '../../../src/shared/board/ops.ts';
import { indexBoard, rebase, type BoardClash, type PendingTx, type RebaseResult, useMineOps } from '../../../src/shared/board/rebase.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { board, clone, page, parsed, randomBoard, randomOps, rng } from './helpers.ts';

const BASE = (): BoardFile =>
  parsed(
    board([
      page('p1', [
        { id: 'a', type: 'sticky', text: 'A', x: 0, y: 0, color: 'yellow' },
        { id: 'b', type: 'shape', shape: 'rect', text: 'B', x: 300, y: 0 },
        { id: 'loose', type: 'sticky', text: 'placed later' },
        { id: 'm', type: 'mindmap', root: { id: 'r', text: 'Root', children: [{ id: 't1', text: 'One', children: [{ id: 't11', text: 'Deep' }] }, { id: 't2', text: 'Two' }] } },
        { id: 'tb', type: 'table', rows: [['h1', 'h2'], [1, 2]] },
      ]),
      page('p2', [{ id: 'c', type: 'sticky', text: 'C' }]),
    ]),
  );

type Case = { theirs: BoardOp[]; mine: BoardOp[] | PendingTx[] };

const run = ({ theirs, mine }: Case): { base: BoardFile; theirs: BoardFile; result: RebaseResult } => {
  const base = BASE();
  const after = applyOps(base, theirs);
  assert.deepEqual(after.skipped, [], 'their ops apply');
  const pending: PendingTx[] = (mine as unknown[]).length > 0 && Object.hasOwn((mine as unknown[])[0] as object, 'ops') ? (mine as PendingTx[]) : [{ id: 'tx1', ops: mine as BoardOp[] }];
  return { base, theirs: after.board, result: rebase(base, after.board, pending) };
};

const item = (value: BoardFile, id: string): Record<string, unknown> | undefined => findItem(value, id)?.item as Record<string, unknown> | undefined;
const kinds = (clashes: readonly BoardClash[]): string[] => clashes.map((clash) => `${clash.kind}:${clash.entity}`);

describe('rebase: the AD-8 table, row by row', () => {
  test('row 1: an op on an id they did not touch is kept', () => {
    const { result } = run({ theirs: [{ op: 'set', id: 'b', props: { text: 'their B' } }], mine: [{ op: 'set', id: 'a', props: { color: 'blue' } }] });
    assert.deepEqual(result.ops, [{ op: 'set', id: 'a', props: { color: 'blue' } }]);
    assert.deepEqual(result.clashes, []);
    assert.equal(item(result.board, 'a')?.color, 'blue');
    assert.equal(item(result.board, 'b')?.text, 'their B');
  });

  test('row 2: an add whose id they took gets a fresh id; connectors and later ops follow it', () => {
    const { result } = run({
      theirs: [{ op: 'add', page: 'p1', item: { id: 'n', type: 'shape', text: 'theirs' } }],
      mine: [
        { id: 'tx1', ops: [{ op: 'add', page: 'p1', item: { id: 'n', type: 'sticky', text: 'mine' } }, { op: 'add', page: 'p1', item: { id: 'cn', type: 'connector', from: { item: 'n' }, to: { item: 'a' } } }] },
        { id: 'tx2', ops: [{ op: 'set', id: 'n', props: { x: 40 } }] },
      ],
    });
    assert.deepEqual(result.renamed, [{ from: 'n', to: 'n_2' }]);
    assert.equal(item(result.board, 'n')?.text, 'theirs');
    assert.equal(item(result.board, 'n_2')?.text, 'mine');
    assert.equal(item(result.board, 'n_2')?.x, 40);
    assert.deepEqual(item(result.board, 'cn')?.from, { item: 'n_2' });
    assert.deepEqual(result.clashes, []);
  });

  test('row 3: a geometry key they also changed: ours wins, no clash', () => {
    for (const key of ['x', 'y', 'w', 'h', 'rotation', 'in', 'labelAt']) {
      const value = key === 'in' ? 'b' : key === 'labelAt' ? 0.5 : 77;
      const theirValue = key === 'in' ? 'c' : key === 'labelAt' ? 0.2 : 11;
      const { result } = run({ theirs: [{ op: 'set', id: 'a', props: { [key]: theirValue } }], mine: [{ op: 'set', id: 'a', props: { [key]: value } }] });
      assert.equal(item(result.board, 'a')?.[key], value, key);
      assert.deepEqual(result.clashes, [], key);
    }
  });

  test('row 4: any other key they changed: theirs wins, the clash lists our value and Use mine sets it', () => {
    const { result } = run({ theirs: [{ op: 'set', id: 'a', props: { color: 'pink', text: 'their text' } }], mine: [{ op: 'set', id: 'a', props: { color: 'blue', x: 5, text: 'my text', by: 'user' } }] });
    assert.equal(item(result.board, 'a')?.color, 'pink');
    assert.equal(item(result.board, 'a')?.text, 'their text');
    assert.equal(item(result.board, 'a')?.x, 5, 'the geometry in the same op is kept');
    assert.equal(item(result.board, 'a')?.by, undefined, 'the author mark follows the text');
    assert.deepEqual(result.clashes, [
      {
        kind: 'changed',
        entity: 'item:a',
        id: 'a',
        page: 'p1',
        keys: ['color', 'text'],
        ours: { color: 'blue', text: 'my text' },
        theirs: { color: 'pink', text: 'their text' },
        useMine: [{ op: 'set', id: 'a', props: { color: 'blue', text: 'my text' } }],
      },
    ]);
    const mine = applyOps(result.board, useMineOps(result.clashes)).board;
    assert.equal(item(mine, 'a')?.color, 'blue');
  });

  test('row 4 for topics, pages and the board', () => {
    const { result } = run({
      theirs: [
        { op: 'topic-set', map: 'm', id: 't1', props: { text: 'their topic' } },
        { op: 'page-set', id: 'p2', props: { title: 'Their title' } },
        { op: 'board-set', props: { settings: { grid: 'dots' } } },
      ],
      mine: [
        { op: 'topic-set', map: 'm', id: 't1', props: { text: 'my topic', x: 4 } },
        { op: 'page-set', id: 'p2', props: { title: 'My title' } },
        { op: 'board-set', props: { settings: { grid: 'lines' } } },
      ],
    });
    assert.deepEqual(kinds(result.clashes), ['changed:topic:m/t1', 'changed:page:p2', 'changed:board']);
    assert.deepEqual(result.clashes.map((clash) => clash.ours), [{ text: 'my topic' }, { title: 'My title' }, { settings: { grid: 'lines' } }]);
    const map = item(result.board, 'm') as { root: unknown };
    assert.equal(findTopic(map.root, 't1')?.topic.x, 4, 'a free-mode position is ours');
  });

  test('row 5: set, cells and topic ops on something they removed: dropped, listed, Put it back re-adds our version', () => {
    const { result } = run({
      theirs: [{ op: 'remove', id: 'a' }, { op: 'remove', id: 'tb' }, { op: 'topic-remove', map: 'm', id: 't1' }],
      mine: [
        { op: 'set', id: 'a', props: { color: 'blue', x: 9 } },
        { op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: 'mine' }] },
        { op: 'topic-set', map: 'm', id: 't11', props: { text: 'my deep' } },
      ],
    });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(kinds(result.clashes), ['removed:item:a', 'removed:item:tb', 'removed:topic:m/t11']);
    assert.deepEqual(result.clashes[0]?.ours, { color: 'blue', x: 9 });
    const back = applyOps(result.board, useMineOps(result.clashes));
    assert.deepEqual(back.skipped, []);
    assert.equal(item(back.board, 'a')?.color, 'blue');
    assert.deepEqual((item(back.board, 'tb')?.rows as unknown[][])[0], ['mine', 'h2']);
    const map = item(back.board, 'm') as { root: unknown };
    assert.equal(findTopic(map.root, 't11')?.topic.text, 'my deep');
    assert.equal(findTopic(map.root, 't1')?.parent?.id, 'r', 'the removed branch comes back with our topic');
  });

  test('row 5: topic ops when they removed the whole map', () => {
    const { result } = run({ theirs: [{ op: 'remove', id: 'm' }], mine: [{ op: 'topic-add', map: 'm', parent: 'r', index: 0, topic: { id: 'tn', text: 'new' } }] });
    assert.deepEqual(kinds(result.clashes), ['removed:item:m']);
    const back = applyOps(result.board, useMineOps(result.clashes)).board;
    assert.equal(findTopic((item(back, 'm') as { root: unknown }).root, 'tn')?.topic.text, 'new');
  });

  test('row 6: remove of an item whose content they changed: it stays, listed, Use mine removes it again', () => {
    const { result } = run({ theirs: [{ op: 'set', id: 'b', props: { text: 'their B' } }], mine: [{ op: 'remove', id: 'b' }] });
    assert.equal(item(result.board, 'b')?.text, 'their B');
    assert.deepEqual(kinds(result.clashes), ['kept:item:b']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'remove', id: 'b' }]);
  });

  test('row 7: remove of an item they only moved: removed', () => {
    const { result } = run({ theirs: [{ op: 'set', id: 'b', props: { x: 999, w: 50 } }, { op: 'z', id: 'b', index: 0 }], mine: [{ op: 'remove', id: 'b' }] });
    assert.equal(item(result.board, 'b'), undefined);
    assert.deepEqual(result.clashes, []);
  });

  test('row 8: z and move-to-page on an item they removed: dropped silently', () => {
    const { result } = run({ theirs: [{ op: 'remove', id: 'a' }], mine: [{ op: 'z', id: 'a', index: 0 }, { op: 'move-to-page', id: 'a', page: 'p2' }] });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['gone', 'gone']);
  });

  test('row 9: cells when they changed the row or column count: dropped, listed', () => {
    const { result } = run({ theirs: [{ op: 'rows', id: 'tb', at: 0, insert: 1, remove: 0 }], mine: [{ op: 'cells', id: 'tb', cells: [{ r: 1, c: 1, value: 'mine' }] }] });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(kinds(result.clashes), ['cells:item:tb']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'cells', id: 'tb', cells: [{ r: 1, c: 1, value: 'mine' }] }]);
    const same = run({ theirs: [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: 'theirs' }] }], mine: [{ op: 'cells', id: 'tb', cells: [{ r: 1, c: 1, value: 'mine' }, { r: 0, c: 0, value: 'mine' }] }] });
    assert.deepEqual((item(same.result.board, 'tb')?.rows as unknown[][]), [['theirs', 'h2'], [1, 'mine']], 'other cells merge; the same cell is theirs');
    assert.deepEqual(kinds(same.result.clashes), ['cells:item:tb']);
    // A row added at the end leaves the user's cell value as it was, and still the cell op is refused.
    const grown = run({ theirs: [{ op: 'rows', id: 'tb', at: 2, insert: 1, remove: 0 }], mine: [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: 'mine' }] }] });
    assert.deepEqual(grown.result.ops, []);
    assert.deepEqual(kinds(grown.result.clashes), ['cells:item:tb']);
  });

  test('row 10: page-remove of a page they added items to: the page stays, listed', () => {
    const { result } = run({ theirs: [{ op: 'add', page: 'p2', item: { id: 'agent-note', type: 'sticky' } }], mine: [{ op: 'page-remove', id: 'p2' }] });
    assert.ok(result.board.pages.some((entry) => entry.id === 'p2'));
    assert.deepEqual(kinds(result.clashes), ['kept:page:p2']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'page-remove', id: 'p2' }]);
    const plain = run({ theirs: [{ op: 'set', id: 'a', props: { text: 'elsewhere' } }], mine: [{ op: 'page-remove', id: 'p2' }] });
    assert.ok(!plain.result.board.pages.some((entry) => entry.id === 'p2'), 'removed when they did not touch it');
  });

  test('row 10: the user\'s own new item on the page does not count as theirs', () => {
    // They did nothing at all: add to a page, then remove the page.
    const own = run({ theirs: [], mine: [{ id: 't1', ops: [{ op: 'add', page: 'p2', item: { id: 'n', type: 'sticky', text: 'mine' } }] }, { id: 't2', ops: [{ op: 'page-remove', id: 'p2' }] }] }).result;
    assert.deepEqual(own.clashes, []);
    assert.deepEqual(own.board.pages.map((entry) => entry.id), ['p1']);
    assert.equal(findItem(own.board, 'n'), null);
    // The same when they edited another page.
    const other = run({ theirs: [{ op: 'set', id: 'a', props: { text: 'agent' } }], mine: [{ op: 'add', page: 'p2', item: { id: 'n', type: 'sticky' } }, { op: 'page-remove', id: 'p2' }] }).result;
    assert.deepEqual(other.clashes, []);
    assert.deepEqual(other.board.pages.map((entry) => entry.id), ['p1']);
    // They added one too, under the id the user picked: theirs keeps the page, the user's copy does not hide it.
    const both = run({ theirs: [{ op: 'add', page: 'p2', item: { id: 'n', type: 'shape', text: 'agent' } }], mine: [{ op: 'add', page: 'p2', item: { id: 'n', type: 'sticky', text: 'mine' } }, { op: 'page-remove', id: 'p2' }] }).result;
    assert.deepEqual(kinds(both.clashes), ['kept:page:p2']);
    assert.equal(item(both.board, 'n')?.text, 'agent');
  });

  test('row 11: a system placement op yields to any position they wrote, and is kept otherwise', () => {
    const system: PendingTx = { id: 'place', system: true, ops: [{ op: 'set', id: 'loose', props: { x: 10, y: 20, w: 200, h: 200 } }] };
    for (const theirs of [[{ op: 'set', id: 'loose', props: { x: 500 } }], [{ op: 'set', id: 'loose', props: { w: 90 } }]] as BoardOp[][]) {
      const { result } = run({ theirs, mine: [system] });
      assert.deepEqual(result.ops, []);
      assert.deepEqual(result.clashes, []);
      assert.deepEqual(result.dropped.map((entry) => entry.reason), ['system']);
    }
    const untouched = run({ theirs: [{ op: 'set', id: 'loose', props: { text: 'new words' } }], mine: [system] });
    assert.deepEqual(untouched.result.ops, system.ops);
    const removed = run({ theirs: [{ op: 'remove', id: 'loose' }], mine: [system] });
    assert.deepEqual(removed.result.clashes, [], 'a system op never clashes');
  });

  test('row 12: an op already reflected in theirs is dropped silently', () => {
    const { result } = run({
      theirs: [{ op: 'set', id: 'a', props: { color: 'blue' } }, { op: 'add', page: 'p1', item: { id: 'same', type: 'sticky', text: 'x' } }, { op: 'remove', id: 'c' }],
      mine: [{ op: 'set', id: 'a', props: { color: 'blue' } }, { op: 'add', page: 'p1', item: { id: 'same', type: 'sticky', text: 'x' } }, { op: 'remove', id: 'c' }],
    });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['reflected', 'reflected', 'reflected']);
    const moved = run({ theirs: [{ op: 'z', id: 'a', index: 2 }, { op: 'move-to-page', id: 'c', page: 'p1' }], mine: [{ op: 'z', id: 'a', index: 2 }, { op: 'move-to-page', id: 'c', page: 'p1' }] });
    assert.deepEqual(moved.result.ops, [], 'a z or a move they already made');
    assert.deepEqual(moved.result.dropped.map((entry) => entry.reason), ['reflected', 'reflected']);
  });
});

describe('rebase: beyond the table', () => {
  test('an add into a page they removed is listed; Put it back re-adds the page with the item', () => {
    const { result } = run({ theirs: [{ op: 'page-remove', id: 'p2' }], mine: [{ op: 'add', page: 'p2', item: { id: 'mine', type: 'sticky', text: 'keep me' } }, { op: 'set', id: 'mine', props: { color: 'blue' } }] });
    assert.deepEqual(kinds(result.clashes), ['page-removed:item:mine']);
    const back = applyOps(result.board, useMineOps(result.clashes));
    assert.deepEqual(back.skipped, []);
    assert.equal(findItem(back.board, 'mine')?.page.id, 'p2');
    assert.equal(item(back.board, 'mine')?.color, 'blue', 'our later edits come back with it');
  });

  test('a clash the user made moot is not listed: they changed it again, or removed it later', () => {
    const again = run({ theirs: [{ op: 'set', id: 'a', props: { color: 'pink' } }], mine: [{ id: '1', ops: [{ op: 'set', id: 'a', props: { color: 'blue' } }] }, { id: '2', ops: [{ op: 'set', id: 'a', props: { color: 'pink' } }] }] });
    assert.deepEqual(again.result.clashes, []);
    const removed = run({ theirs: [{ op: 'set', id: 'a', props: { text: 'theirs' } }], mine: [{ op: 'set', id: 'a', props: { text: 'mine' } }, { op: 'remove', id: 'a' }] });
    assert.deepEqual(kinds(removed.result.clashes), ['kept:item:a'], 'only the remove is listed, with Use mine removing it');
  });

  test('later ops on an add that clashed drop with it, as part of that clash', () => {
    const { result } = run({ theirs: [{ op: 'page-remove', id: 'p2' }], mine: [{ op: 'add', page: 'p2', item: { id: 'mine', type: 'sticky' } }, { op: 'set', id: 'mine', props: { text: 'x' } }] });
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['clash', 'clash']);
  });

  test('an op that did nothing even for the user is dropped without a clash', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 't1' }], mine: [{ op: 'topic-move', map: 'm', id: 't1', parent: 't11', index: 0 }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['gone']);
  });

  test('an op that can no longer apply is listed as failed with Use mine retrying it', () => {
    const { result } = run({ theirs: [{ op: 'page-move', id: 'p2', parent: 'p1', index: 0 }], mine: [{ op: 'page-move', id: 'p1', parent: 'p2', index: 0 }] });
    assert.deepEqual(kinds(result.clashes), ['failed:page:p1']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'page-move', id: 'p1', parent: 'p2', index: 0 }]);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['failed']);
  });

  test('opposite nesting: the user\'s "in" that would close a loop is dropped and listed, the rest of the set and other work stay', () => {
    const base = parsed(board([page('p1', [{ id: 's1', type: 'section', x: 0, y: 0 }, { id: 's2', type: 'section', x: 900, y: 0 }])]));
    const theirs = applyOps(base, [{ op: 'set', id: 's1', props: { in: 's2' } }]).board;
    const pending: PendingTx[] = [
      { id: 't1', ops: [{ op: 'set', id: 's2', props: { in: 's1', x: 10 } }] },
      { id: 't2', ops: [{ op: 'add', page: 'p1', item: { id: 'n', type: 'sticky', text: 'other work' } }] },
    ];
    const result = rebase(base, theirs, pending);
    const read = parseBoard(serializeBoard(result.board));
    assert.ok(read.ok, 'the merged board is one the service saves');
    assert.deepEqual(result.ops, [{ op: 'set', id: 's2', props: { x: 10 } }, pending[1]?.ops[0]]);
    assert.deepEqual([item(result.board, 's2')?.x, item(result.board, 's2')?.in, item(result.board, 's1')?.in], [10, undefined, 's2']);
    assert.equal(item(result.board, 'n')?.text, 'other work');
    assert.deepEqual(kinds(result.clashes), ['failed:item:s2']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'set', id: 's2', props: { in: 's1' } }]);
    assert.deepEqual(result.dropped, [], 'the set is kept, less the one key');
    assert.deepEqual(applyOps(theirs, result.ops).board, result.board);
    // Nothing else in the set: the op is dropped as failed.
    const alone = rebase(base, theirs, [{ id: 't1', ops: [{ op: 'set', id: 's2', props: { in: 's1' } }] }]);
    assert.deepEqual(alone.ops, []);
    assert.deepEqual(alone.dropped.map((entry) => entry.reason), ['failed']);
    assert.deepEqual(kinds(alone.clashes), ['failed:item:s2']);
    assert.ok(parseBoard(serializeBoard(alone.board)).ok);
    // No loop: a user "in" they also changed still wins without a notice.
    const fine = rebase(base, applyOps(base, [{ op: 'set', id: 's2', props: { in: null, title: 'T' } }]).board, [{ id: 't1', ops: [{ op: 'set', id: 's2', props: { in: 's1' } }] }]);
    assert.deepEqual(fine.clashes, []);
    assert.equal(item(fine.board, 's2')?.in, 's1');
  });

  test('nesting at both ends of a chain: the user\'s "in" that would make it four sections deep is listed, the rest stays', () => {
    const base = parsed(board([page('p1', ['a', 'b', 'c', 'd'].map((id, n) => ({ id, type: 'section', x: n * 900, y: 0 })))]));
    const theirs = applyOps(base, [{ op: 'set', id: 'a', props: { in: 'b' } }, { op: 'set', id: 'b', props: { in: 'c' } }]).board;
    assert.ok(parseBoard(serializeBoard(theirs)).ok);
    const result = rebase(base, theirs, [{ id: 't1', ops: [{ op: 'set', id: 'c', props: { in: 'd', x: 5 } }] }]);
    assert.ok(parseBoard(serializeBoard(result.board)).ok, 'the merged board is one the service saves');
    assert.deepEqual(result.ops, [{ op: 'set', id: 'c', props: { x: 5 } }]);
    assert.deepEqual([item(result.board, 'c')?.x, item(result.board, 'c')?.in], [5, undefined]);
    assert.deepEqual(kinds(result.clashes), ['failed:item:c']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'set', id: 'c', props: { in: 'd' } }]);
    assert.deepEqual(result.dropped, []);
    assert.deepEqual(applyOps(theirs, result.ops).board, result.board);
  });

  test('a new section the user put inside a chain they made too deep meanwhile is kept, loose, with its "in" listed for Use mine', () => {
    const base = parsed(board([page('p1', ['a', 'b', 'c'].map((id, n) => ({ id, type: 'section', x: n * 900, y: 0 })))]));
    const theirs = applyOps(base, [{ op: 'set', id: 'a', props: { in: 'b' } }, { op: 'set', id: 'b', props: { in: 'c' } }]).board;
    const add: BoardOp = { op: 'add', page: 'p1', item: { id: 'n', type: 'section', x: 5, y: 5, title: 'Mine', in: 'a' } };
    const pending: PendingTx[] = [{ id: 't1', ops: [add, { op: 'add', page: 'p1', item: { id: 'st', type: 'sticky', text: 'inside mine', in: 'n' } }] }];
    const result = rebase(base, theirs, pending);
    assert.ok(parseBoard(serializeBoard(result.board)).ok, 'the merged board is one the service saves');
    assert.deepEqual(result.ops, [{ op: 'add', page: 'p1', item: { id: 'n', type: 'section', x: 5, y: 5, title: 'Mine' } }, pending[0]?.ops[1]]);
    assert.deepEqual([item(result.board, 'n')?.title, item(result.board, 'n')?.in, item(result.board, 'st')?.in], ['Mine', undefined, 'n']);
    assert.deepEqual(kinds(result.clashes), ['failed:item:n']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'set', id: 'n', props: { in: 'a' } }]);
    assert.deepEqual(result.dropped, [], 'the add is kept, less the one key');
    assert.deepEqual(applyOps(theirs, result.ops).board, result.board);
    assert.deepEqual(add.op === 'add' && add.item.in, 'a', 'the pending op is not changed in place');
    // Use mine on a board where the chain is short again nests it; on this one it is skipped and nothing is lost.
    const short = applyOps(result.board, [{ op: 'set', id: 'a', props: { in: null } }]).board;
    const retried = applyOps(short, useMineOps(result.clashes.slice(0, 1)));
    assert.deepEqual(retried.skipped, []);
    assert.equal(item(retried.board, 'n')?.in, 'a');
    assert.equal(item(applyOps(result.board, useMineOps(result.clashes.slice(0, 1))).board, 'n')?.title, 'Mine');
    // With the chain as short as the user saw it, the add lands whole and nothing is listed.
    const fine = rebase(base, base, [{ id: 't1', ops: [{ op: 'add', page: 'p1', item: { id: 'n', type: 'section', x: 5, y: 5, in: 'a' } }] }]);
    assert.deepEqual([fine.clashes, item(fine.board, 'n')?.in], [[], 'a']);
  });

  test('many pending cell edits on a large table stay quick (one table index for the whole rebase)', () => {
    // 5,000 single-cell edits on a 200 by 25 table took 31 s when every edit compared the table with every later
    // version of it. The ceiling is 5 s (about 0.3 s on a laptop), far under that and loose enough for a slow CI box.
    const rows = Array.from({ length: 200 }, (_, r) => Array.from({ length: 25 }, (_, c) => `${r}.${c}`));
    const base = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows }, { id: 'a', type: 'sticky', text: 'x' }])]));
    const theirs = applyOps(base, [{ op: 'set', id: 'a', props: { text: 'agent' } }]).board;
    const pending: PendingTx[] = Array.from({ length: 5_000 }, (_, n) => ({ id: `tx${n}`, ops: [{ op: 'cells', id: 'tb', cells: [{ r: n % 200, c: n % 25, value: `v${n}` }] }] }));
    const started = performance.now();
    const result = rebase(base, theirs, pending);
    const took = performance.now() - started;
    assert.equal(result.ops.length, 5_000);
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.board, applyOps(theirs, pending.flatMap((tx) => tx.ops)).board);
    assert.ok(took < 5_000, `5,000 cell edits took ${Math.round(took)} ms`);
    // The save landed and the answer was lost: every edit is found in the file, none replayed.
    const again = performance.now();
    const landed = rebase(base, result.board, pending);
    assert.deepEqual(landed.ops, []);
    assert.ok(landed.dropped.every((entry) => entry.reason === 'reflected'));
    assert.ok(performance.now() - again < 5_000, 'the landed pass is quick too');
  });

  test('a run of row edits that landed is found whatever order a cell\'s keys are in', () => {
    const base = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows: [['a'], ['b']] }])]));
    const mine: BoardOp[] = [{ op: 'rows', id: 'tb', at: 1, insert: 1, remove: 0, data: [[{ text: 'new', color: 'blue' }]] }, { op: 'cells', id: 'tb', cells: [{ r: 0, c: 0, value: 'A' }] }];
    // The file as saved, with the rich cell's keys the other way round.
    const saved = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows: [['A'], [{ color: 'blue', text: 'new' }], ['b']] }])]));
    const result = rebase(base, saved, [{ id: 't', ops: mine }]);
    assert.deepEqual(result.ops, []);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['reflected', 'reflected']);
    assert.deepEqual(result.clashes, []);
  });

  test('a table that differs from the user\'s only in "cols" is not taken for the user\'s edit landing', () => {
    const base = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows: [['h1', 'h2'], [1, 2]], cols: [{ w: 80 }, { w: 90 }] }])]));
    const mine: BoardOp[] = [{ op: 'cols', id: 'tb', at: 0, insert: 0, remove: 1 }];
    assert.deepEqual((findItem(applyOps(base, mine).board, 'tb')?.item as Record<string, unknown>).cols, [{ w: 90 }]);
    // Their file has the rows the user's edit gives, but the first column's width: they removed the other column.
    const theirs = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows: [['h2'], [2]], cols: [{ w: 80 }] }])]));
    const result = rebase(base, theirs, [{ id: 't', ops: mine }]);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['clash']);
    assert.deepEqual(kinds(result.clashes), ['cells:item:tb']);
  });

  test('a cell the user set to 5 is not taken as landed when the file says "5"', () => {
    const base = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows: [['h1', 'h2'], [1, 2]] }])]));
    const mine: BoardOp[] = [{ op: 'cells', id: 'tb', cells: [{ r: 1, c: 0, value: 5 }] }];
    const theirs = parsed(board([page('p1', [{ id: 'tb', type: 'table', rows: [['h1', 'h2'], ['5', 2]] }])]));
    const result = rebase(base, theirs, [{ id: 't', ops: mine }]);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['clash']);
    assert.deepEqual(kinds(result.clashes), ['cells:item:tb']);
    assert.deepEqual(result.clashes[0]?.useMine, mine, 'Use mine writes the number');
  });

  test('what they moved out of a page or a branch before the user removed it stays, listed', () => {
    const page = run({ theirs: [{ op: 'move-to-page', id: 'b', page: 'p2' }], mine: [{ op: 'page-remove', id: 'p1' }] });
    assert.ok(findItem(page.result.board, 'b') !== null);
    assert.deepEqual(kinds(page.result.clashes), ['kept:item:b']);
    assert.deepEqual(page.result.clashes[0]?.useMine, [{ op: 'remove', id: 'b' }]);
    const branch = run({ theirs: [{ op: 'topic-move', map: 'm', id: 't11', parent: 't2', index: 0 }], mine: [{ op: 'topic-remove', map: 'm', id: 't1' }] });
    assert.deepEqual(kinds(branch.result.clashes), ['kept:topic:m/t11']);
    assert.deepEqual(branch.result.clashes[0]?.useMine, [{ op: 'topic-remove', map: 'm', id: 't11' }]);
  });

  test('Put it back leaves out what is on the board elsewhere now', () => {
    const { result } = run({
      theirs: [{ op: 'topic-move', map: 'm', id: 't11', parent: 't2', index: 0 }, { op: 'topic-remove', map: 'm', id: 't1' }],
      mine: [{ op: 'topic-set', map: 'm', id: 't1', props: { text: 'mine' } }],
    });
    assert.deepEqual(kinds(result.clashes), ['removed:topic:m/t1']);
    const back = applyOps(result.board, useMineOps(result.clashes));
    assert.deepEqual(back.skipped, []);
    const root = (item(back.board, 'm') as { root: unknown }).root;
    assert.equal(findTopic(root, 't1')?.topic.text, 'mine');
    assert.equal(findTopic(root, 't11')?.parent?.id, 't2', 'not moved back, not duplicated');
  });

  test('transactions keep their ids and order; one whose ops all drop is left empty', () => {
    const { result } = run({ theirs: [{ op: 'remove', id: 'a' }], mine: [{ id: 'one', ops: [{ op: 'z', id: 'a', index: 0 }] }, { id: 'two', ops: [{ op: 'set', id: 'b', props: { x: 1 } }] }] });
    assert.deepEqual(result.txs.map((tx) => [tx.id, tx.ops.length]), [['one', 0], ['two', 1]]);
  });

  test('the inputs are never mutated and the answer is the same every time', () => {
    const base = Object.freeze(BASE());
    const theirs = applyOps(base, [{ op: 'set', id: 'a', props: { color: 'pink' } }]).board;
    const pending: PendingTx[] = [{ id: 't', ops: [{ op: 'set', id: 'a', props: { color: 'blue' } }, { op: 'add', page: 'p1', item: { id: 'z1', type: 'sticky' } }] }];
    const before = JSON.stringify([base, theirs, pending]);
    const one = rebase(base, theirs, pending);
    const two = rebase(base, theirs, pending);
    assert.equal(JSON.stringify([base, theirs, pending]), before);
    assert.deepEqual(one, two);
  });

  test('a malformed pending op is ignored, never thrown', () => {
    const base = BASE();
    assert.doesNotThrow(() => rebase(base, base, [{ id: 't', ops: [null as never, { op: 'nope' } as never] }]));
  });
});

describe('rebase: a fresh id for an add they took is never one already in use', () => {
  const sticky = (id: string, extra: Record<string, unknown> = {}): BoardOp => ({ op: 'add', page: 'p1', item: { id, type: 'sticky', x: 500, y: 500, w: 200, h: 200, text: 'Pricing', ...extra } });
  const userCopies = (value: BoardFile): string[] => (value.pages[0]?.items ?? []).filter((entry) => (entry as { text?: unknown }).text === 'Pricing' && entry.x === 500).map((entry) => entry.id);

  test('two identical adds whose ids they took become two items with two different ids', () => {
    const base = BASE();
    const theirs = applyOps(base, [
      { op: 'add', page: 'p1', item: { id: 'sticky_3', type: 'sticky', x: 0, y: 900, text: 'agent one' } },
      { op: 'add', page: 'p1', item: { id: 'sticky_4', type: 'sticky', x: 300, y: 900, text: 'agent two' } },
    ]).board;
    const result = rebase(base, theirs, [{ id: 't1', ops: [sticky('sticky_3')] }, { id: 't2', ops: [sticky('sticky_4')] }]);
    assert.equal(userCopies(result.board).length, 2, 'both of the user\'s copies are on the board');
    assert.equal(new Set(result.renamed.map((entry) => entry.to)).size, 2, JSON.stringify(result.renamed));
    assert.equal(item(result.board, 'sticky_3')?.text, 'agent one');
    assert.equal(item(result.board, 'sticky_4')?.text, 'agent two');
    assert.deepEqual(result.clashes, []);
  });

  test('an identical twin already in the file is left alone, and the user\'s copy is where the user put it', () => {
    const base = applyOps(BASE(), [{ op: 'add', page: 'p1', item: { id: 'sticky_2', type: 'sticky', x: 100, y: 100, w: 200, h: 200, text: 'Pricing' } }]).board;
    const theirs = applyOps(base, [{ op: 'add', page: 'p1', item: { id: 'sticky_4', type: 'sticky', x: 0, y: 900, text: 'agent note' } }]).board;
    // The twin's id is the first fresh id a rename would try. The user pasted a copy of the twin on the same spot (sticky_4), then dragged it away.
    const result = rebase(base, theirs, [
      { id: 't1', ops: [{ op: 'add', page: 'p1', item: { id: 'sticky_4', type: 'sticky', x: 100, y: 100, w: 200, h: 200, text: 'Pricing' } }] },
      { id: 't2', ops: [{ op: 'set', id: 'sticky_4', props: { x: 700, y: 700 } }] },
    ]);
    assert.deepEqual([item(result.board, 'sticky_2')?.x, item(result.board, 'sticky_2')?.y], [100, 100], 'the twin did not move');
    const copy = result.renamed.find((entry) => entry.from === 'sticky_4')?.to ?? '';
    assert.ok(copy !== 'sticky_2' && copy !== 'sticky_4', copy);
    assert.deepEqual([item(result.board, copy)?.x, item(result.board, copy)?.y, item(result.board, copy)?.text], [700, 700, 'Pricing']);
    assert.equal(item(result.board, 'sticky_4')?.text, 'agent note');
  });

  test('two new pages with the same title whose ids they took become two pages', () => {
    const base = BASE();
    const theirs = applyOps(base, [
      { op: 'page-add', page: { id: 'pg_3', title: 'Agent one', parent: null }, index: 2 },
      { op: 'page-add', page: { id: 'pg_4', title: 'Agent two', parent: null }, index: 3 },
    ]).board;
    const result = rebase(base, theirs, [
      { id: 't1', ops: [{ op: 'page-add', page: { id: 'pg_3', title: 'New page', parent: null }, index: 2 }] },
      { id: 't2', ops: [{ op: 'page-add', page: { id: 'pg_4', title: 'New page', parent: null }, index: 3 }] },
    ]);
    assert.equal(result.board.pages.filter((entry) => entry.title === 'New page').length, 2, JSON.stringify(result.renamed));
    assert.deepEqual(result.board.pages.map((entry) => entry.title).filter((title) => title.startsWith('Agent')), ['Agent one', 'Agent two']);
  });

  test('an add whose rename landed in an earlier save is found again, not doubled', () => {
    const base = BASE();
    const theirs = applyOps(base, [{ op: 'add', page: 'p1', item: { id: 'sticky_3', type: 'sticky', x: 0, y: 900, text: 'agent one' } }]).board;
    const pending: PendingTx[] = [{ id: 't1', ops: [sticky('sticky_3')] }];
    const first = rebase(base, theirs, pending);
    // The save landed and its answer was lost: the next merge starts from the same base and pending.
    const second = rebase(base, first.board, pending);
    assert.deepEqual(second.ops, []);
    assert.deepEqual(userCopies(second.board), userCopies(first.board));
    assert.equal(userCopies(second.board).length, 1);
  });
});

describe('rebase: the user\'s own save that landed unconfirmed (KI-98)', () => {
  const text = (id: string, value: string): BoardOp => ({ op: 'set', id, props: { text: value } });

  test('a later change to the same text wins with no clash', () => {
    const base = BASE();
    const pending: PendingTx[] = [{ id: 't1', ops: [text('a', 'v2')] }, { id: 't2', ops: [text('a', 'v3')] }];
    const result = rebase(base, applyOps(base, pending[0]?.ops ?? []).board, pending);
    assert.equal(item(result.board, 'a')?.text, 'v3');
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.ops, [text('a', 'v3')]);
    assert.deepEqual(result.dropped.map((entry) => [entry.tx, entry.reason]), [['t1', 'reflected']]);
    assert.deepEqual(result.txs.map((tx) => [tx.id, tx.ops.length]), [['t1', 0], ['t2', 1]]);
  });

  test('removing the page after an edit on it, the edit landed: the page goes with no clash', () => {
    const base = BASE();
    const pending: PendingTx[] = [{ id: 't1', ops: [{ op: 'set', id: 'c', props: { color: 'pink' } }] }, { id: 't2', ops: [{ op: 'page-remove', id: 'p2' }] }];
    const result = rebase(base, applyOps(base, pending[0]?.ops ?? []).board, pending);
    assert.equal(result.board.pages.some((entry) => entry.id === 'p2'), false);
    assert.deepEqual(result.clashes, []);
  });

  test('the agent really changing the text after the landed save still clashes', () => {
    const base = BASE();
    const pending: PendingTx[] = [{ id: 't1', ops: [text('a', 'v2')] }, { id: 't2', ops: [text('a', 'v3')] }];
    const theirs = applyOps(base, [text('a', 'agent')]).board;
    const result = rebase(base, theirs, pending);
    assert.equal(item(result.board, 'a')?.text, 'agent');
    assert.deepEqual(kinds(result.clashes), ['changed:item:a']);
  });

  test('an order change then a remove, both landed: the board is the file, nothing replayed', () => {
    const base = BASE();
    const pending: PendingTx[] = [{ id: 't1', ops: [{ op: 'z', id: 'a', index: 3 }] }, { id: 't2', ops: [{ op: 'remove', id: 'b' }] }];
    const landed = applyOps(base, pending.flatMap((tx) => tx.ops)).board;
    const result = rebase(base, landed, pending);
    assert.deepEqual(result.ops, []);
    assert.deepEqual(result.board, landed);
  });
});

describe('rebase: order changes that landed are never replayed (KI-76)', () => {
  /** The landed file, with something of the agent's too: then no run of transactions matches it exactly and each op is judged on its own. */
  const agent: BoardOp = { op: 'set', id: 'tb', props: { title: 'agent' } };
  const order = (value: BoardFile, pageId: string): string[] => value.pages.find((entry) => entry.id === pageId)?.items.map((entry) => entry.id) ?? [];
  const LISTS: Record<string, BoardOp[]> = {
    'two z ops': [{ op: 'z', id: 'a', index: 4 }, { op: 'z', id: 'b', index: 2 }],
    'two z ops on neighbours': [{ op: 'z', id: 'a', index: 1 }, { op: 'z', id: 'loose', index: 0 }],
    'two move-to-page ops': [{ op: 'move-to-page', id: 'a', page: 'p2', index: 0 }, { op: 'move-to-page', id: 'b', page: 'p2', index: 0 }],
    'an add then z': [{ op: 'add', page: 'p1', item: { id: 'n', type: 'sticky', text: 'mine' } }, { op: 'z', id: 'n', index: 0 }, { op: 'z', id: 'a', index: 3 }],
    'z, then a move to a page and z there': [{ op: 'z', id: 'a', index: 3 }, { op: 'move-to-page', id: 'a', page: 'p2', index: 0 }, { op: 'z', id: 'c', index: 0 }],
    'z ops, then one of them removed': [{ op: 'z', id: 'a', index: 4 }, { op: 'z', id: 'b', index: 2 }, { op: 'z', id: 'loose', index: 1 }, { op: 'remove', id: 'b' }],
  };

  for (const [name, ops] of Object.entries(LISTS)) {
    test(`${name}: landed, nothing changes and no op is kept`, () => {
      const base = BASE();
      const landed = applyOps(base, ops);
      assert.deepEqual(landed.skipped, []);
      for (const theirs of [landed.board, applyOps(landed.board, [agent]).board]) {
        const result = rebase(base, theirs, ops.map((op, n) => ({ id: `t${n}`, ops: [op] })));
        assert.deepEqual(result.ops, []);
        assert.deepEqual(result.board, theirs);
        assert.deepEqual(result.clashes, []);
      }
    });

    test(`${name}: on the untouched base every op applies, also when the agent only changed words`, () => {
      const base = BASE();
      const mine = applyOps(base, ops).board;
      for (const theirs of [base, applyOps(base, [agent]).board]) {
        const result = rebase(base, theirs, [{ id: 't', ops }]);
        assert.deepEqual(result.ops, ops);
        for (const id of ['p1', 'p2']) assert.deepEqual(order(result.board, id), order(mine, id));
      }
    });
  }

  test('only the first of two saves landed: it is not replayed, the second still applies', () => {
    const base = BASE();
    const ops: BoardOp[] = [{ op: 'z', id: 'a', index: 4 }, { op: 'z', id: 'b', index: 2 }, { op: 'z', id: 'm', index: 0 }];
    const theirs = applyOps(base, [...ops.slice(0, 2), agent]).board;
    const result = rebase(base, theirs, ops.map((op, n) => ({ id: `t${n}`, ops: [op] })));
    assert.deepEqual(result.ops, ops.slice(2));
    assert.deepEqual(order(result.board, 'p1'), order(applyOps(base, ops).board, 'p1'));
  });

  test('the agent added an item to the landed page: the order still counts as landed', () => {
    const base = BASE();
    const ops = LISTS['two z ops'] as BoardOp[];
    const theirs = applyOps(base, [...ops, { op: 'add', page: 'p1', item: { id: 'agent-1', type: 'sticky' }, index: 2 }]).board;
    const result = rebase(base, theirs, [{ id: 't', ops }]);
    assert.deepEqual(result.ops, []);
    assert.deepEqual(result.board, theirs);
  });

  test('the agent put the items in another order: the user\'s order change is kept', () => {
    const base = BASE();
    const theirs = applyOps(base, [{ op: 'z', id: 'tb', index: 0 }]).board;
    const result = rebase(base, theirs, [{ id: 't', ops: [{ op: 'z', id: 'a', index: 4 }] }]);
    assert.deepEqual(result.ops, [{ op: 'z', id: 'a', index: 4 }]);
    assert.equal(order(result.board, 'p1').at(-1), 'a');
  });

  test('an agent item with the id of the user\'s new one is not taken for it', () => {
    const base = BASE();
    const theirs = applyOps(base, [{ op: 'add', page: 'p1', item: { id: 'n', type: 'shape', text: 'agent' }, index: 0 }]).board;
    const ops: BoardOp[] = [{ op: 'add', page: 'p1', item: { id: 'n', type: 'sticky', text: 'mine' } }, { op: 'z', id: 'n', index: 0 }];
    const result = rebase(base, theirs, [{ id: 't', ops }]);
    assert.equal(order(result.board, 'p1')[0], 'n_2', 'the user\'s own is at the back, where they put it');
  });

  test('landed order changes over random boards: the result is the file', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const base = parsed(randomBoard(seed, 14));
      const random = rng(seed * 7);
      const all = base.pages.flatMap((entry) => entry.items.map((one) => one.id));
      if (all.length < 3) continue;
      const pageIds = base.pages.map((entry) => entry.id);
      const pickOf = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
      const wanted = Array.from({ length: 6 }, (): BoardOp => (random() < 0.7 ? { op: 'z', id: pickOf(all), index: Math.floor(random() * 10) } : { op: 'move-to-page', id: pickOf(all), page: pickOf(pageIds), index: Math.floor(random() * 6) }));
      const landed = applyOps(base, wanted).board;
      const theirs = applyOps(landed, [{ op: 'board-set', props: { settings: { grid: 'lines' } } }]).board;
      const result = rebase(base, theirs, wanted.map((op, n) => ({ id: `t${n}`, ops: [op] })));
      assert.deepEqual(result.board, theirs, `seed ${seed}`);
    }
  });

  test('thousands of pending order changes on a full page stay quick', () => {
    const base = parsed(board([page('p1', Array.from({ length: 3_000 }, (_, n) => ({ id: `s${n}`, type: 'sticky' })))]));
    const ops: BoardOp[] = Array.from({ length: 2_000 }, (_, n) => ({ op: 'z', id: `s${(n * 37) % 3_000}`, index: (n * 101) % 3_000 }));
    const theirs = applyOps(base, [{ op: 'board-set', props: { settings: { grid: 'dots' } } }]).board;
    const started = performance.now();
    rebase(base, theirs, [{ id: 't', ops }]);
    assert.ok(performance.now() - started < 5_000, `took ${Math.round(performance.now() - started)} ms`);
  });
});

// ---- properties ----

/** The user's work that did not survive: each entry names an entity that changed in `mine` but not in the result, with no clash for it. */
const lostWork = (base: BoardFile, theirs: BoardFile, mine: BoardFile, result: RebaseResult): string[] => {
  const b = indexBoard(base);
  const t = indexBoard(theirs);
  const m = indexBoard(mine);
  const f = indexBoard(result.board);
  const clashed = new Set<string>();
  for (const clash of result.clashes) {
    clashed.add(clash.id);
    if (clash.page !== null) clashed.add(`page:${clash.page}`);
    if (clash.entity.startsWith('topic:')) clashed.add(`map:${clash.entity.slice(6, clash.entity.indexOf('/'))}`);
  }
  const renamed = new Map(result.renamed.map((entry) => [entry.from, entry.to]));
  const lost: string[] = [];
  for (const [id, entry] of m.items) {
    const now = f.items.get(renamed.get(id) ?? id)?.item as Record<string, unknown> | undefined;
    const before = b.items.get(id)?.item as Record<string, unknown> | undefined;
    const theirsItem = t.items.get(id)?.item as Record<string, unknown> | undefined;
    const ok = (): boolean => clashed.has(id) || clashed.has(`page:${entry.page}`) || clashed.has(`page:${f.items.get(id)?.page ?? ''}`);
    if (before === undefined) {
      if (now === undefined && !ok()) lost.push(`added ${id}`);
      continue;
    }
    const mineItem = entry.item as Record<string, unknown>;
    for (const key of new Set([...Object.keys(mineItem), ...Object.keys(before)])) {
      if (key === 'root' || key === 'rows' || key === 'cols') continue;
      if (jsonEqual(mineItem[key], before[key])) continue;
      if (now !== undefined && jsonEqual(now[key], mineItem[key])) continue;
      if (theirsItem !== undefined && jsonEqual(theirsItem[key], mineItem[key])) continue;
      if (!ok()) lost.push(`${id}.${key}`);
    }
    const rows = (value: Record<string, unknown> | undefined): unknown[][] => (Array.isArray(value?.rows) ? (value.rows as unknown[][]) : []);
    rows(mineItem).forEach((row, r) =>
      row.forEach((cell, c) => {
        if (jsonEqual(rows(before)[r]?.[c], cell)) return;
        if (jsonEqual(rows(now)[r]?.[c], cell) || jsonEqual(rows(theirsItem)[r]?.[c], cell) || ok()) return;
        if (!jsonEqual(rows(before).map((x) => x.length), rows(mineItem).map((x) => x.length))) return;
        lost.push(`${id}[${r}][${c}]`);
      }),
    );
  }
  for (const [id, entry] of b.items) {
    if (m.items.has(id) || !f.items.has(id)) continue;
    const finalPage = `page:${f.items.get(id)?.page ?? ''}`;
    if (!clashed.has(id) && !clashed.has(`page:${entry.page}`) && !clashed.has(finalPage) && !(m.pages.has(entry.page) === false && clashed.has(entry.page))) lost.push(`removed ${id}`);
  }
  for (const [id, entry] of m.pages) {
    const now = f.pages.get(renamed.get(id) ?? id)?.page;
    const before = b.pages.get(id)?.page;
    if (before === undefined) {
      if (now === undefined && !clashed.has(id)) lost.push(`added page ${id}`);
      continue;
    }
    if (entry.page.title !== before.title && now?.title !== entry.page.title && t.pages.get(id)?.page.title !== entry.page.title && !clashed.has(id)) lost.push(`page title ${id}`);
  }
  for (const [id] of b.pages) if (!m.pages.has(id) && f.pages.has(id) && !clashed.has(id)) lost.push(`removed page ${id}`);
  for (const [id, entry] of m.topics) {
    const now = f.topics.get(renamed.get(id) ?? id)?.topic;
    const before = b.topics.get(id)?.topic;
    const ok = clashed.has(id) || clashed.has(`map:${entry.map}`) || clashed.has(entry.map);
    if (before === undefined) {
      if (now === undefined && !ok) lost.push(`added topic ${id}`);
      continue;
    }
    if (!jsonEqual(entry.topic.text, before.text) && !jsonEqual(now?.text, entry.topic.text) && !jsonEqual(t.topics.get(id)?.topic.text, entry.topic.text) && !ok) lost.push(`topic text ${id}`);
  }
  for (const [id, entry] of b.topics) {
    const onPage = `page:${b.items.get(entry.map)?.page ?? ''}`;
    const nowOnPage = `page:${f.items.get(entry.map)?.page ?? ''}`;
    // A clash on a branch above it covers it: the user removed the branch and it stayed as a whole.
    let above = entry.parent;
    let covered = false;
    while (above !== null && !covered) {
      covered = clashed.has(above);
      above = b.topics.get(above)?.parent ?? null;
    }
    if (!m.topics.has(id) && f.topics.has(id) && !covered && !clashed.has(id) && !clashed.has(entry.map) && !clashed.has(onPage) && !clashed.has(nowOnPage)) lost.push(`removed topic ${id}`);
  }
  return lost;
};

/** A board with its pages, each page's items and every topic's children sorted by id. */
const unordered = (value: BoardFile): BoardFile => {
  const byId = (x: { id?: unknown }, y: { id?: unknown }): number => (String(x.id) < String(y.id) ? -1 : 1);
  const sortTopics = (topic: unknown): unknown => {
    if (typeof topic !== 'object' || topic === null) return topic;
    const record = topic as { children?: unknown };
    return Array.isArray(record.children) ? { ...record, children: (record.children as { id?: unknown }[]).map(sortTopics).sort(byId as never) } : topic;
  };
  const sortItem = (entry: BoardFile['pages'][number]['items'][number]): unknown => (entry.type === 'mindmap' ? { ...entry, root: sortTopics((entry as { root?: unknown }).root) } : entry);
  return { ...value, pages: [...value.pages].sort(byId).map((entry) => ({ ...entry, items: [...entry.items].sort(byId).map(sortItem) as typeof entry.items })) };
};

const splitTxs = (ops: BoardOp[], seed: number): PendingTx[] => {
  const random = rng(seed);
  const txs: PendingTx[] = [];
  let at = 0;
  while (at < ops.length) {
    const size = 1 + Math.floor(random() * 3);
    txs.push({ id: `tx${txs.length}`, ops: ops.slice(at, at + size) });
    at += size;
  }
  return txs;
};

describe('rebase: properties over seeded random edits on both sides', () => {
  const SEEDS = Number(process.env.DC_SEEDS ?? 300);

  test('nothing the user did is lost without a listed clash, and Use mine gives the clashed values back', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const base = parsed(randomBoard(seed, 20));
      const theirs = applyOps(base, randomOps(base, seed * 31, 12, 'ag')).board;
      const userOps = randomOps(base, seed * 17, 12, 'us');
      const pending = splitTxs(userOps, seed);
      const mine = applyOps(base, userOps).board;
      const result = rebase(base, theirs, pending);
      assert.deepEqual(lostWork(base, theirs, mine, result), [], `seed ${seed}`);
      // The merged board is the patch applied to theirs.
      assert.deepEqual(applyOps(theirs, result.ops).board, result.board, `seed ${seed}`);
      // Use mine: changed values come back, removed things come back, kept things go.
      const back = applyOps(result.board, useMineOps(result.clashes)).board;
      const ids = boardIds(back);
      for (const clash of result.clashes) {
        if (clash.kind === 'removed' || clash.kind === 'page-removed') assert.ok(ids.has(clash.id), `seed ${seed}: ${clash.kind} ${clash.id} comes back`);
        if (clash.kind === 'changed' && clash.entity.startsWith('item:')) {
          const now = findItem(back, clash.id)?.item as Record<string, unknown> | undefined;
          for (const key of clash.keys) assert.ok(jsonEqual(now?.[key] ?? null, clash.ours[key]), `seed ${seed}: ${clash.id}.${key}`);
        }
      }
    }
  });

  test('idempotent: rebasing the result again changes nothing and lists the same clashes', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const base = parsed(randomBoard(seed, 20));
      const theirs = applyOps(base, randomOps(base, seed * 31, 12, 'ag')).board;
      const pending = splitTxs(randomOps(base, seed * 17, 12, 'us'), seed);
      const first = rebase(base, theirs, pending);
      // Onto the same file with nothing new: the same ops, no clashes.
      const same = rebase(theirs, theirs, first.txs);
      assert.deepEqual(same.ops, first.ops, `seed ${seed}`);
      assert.deepEqual(same.clashes, [], `seed ${seed}`);
      // Our patch landed but we didn't hear back: rebasing again from the old base finds everything already there.
      // Index ops (z, a page's or topic's place) replayed in a row can land items in another order, so order is not compared;
      // every item, page, key and value is.
      // Two exceptions, both the user's own intent winning on the second pass: an op that failed the first time (a page
      // or topic cycle a later op of the user's undid) may apply, and a remove kept because of a topic or item the user
      // moved out later may go through. Then nothing of the user's may be lost against the first result either.
      const landed = rebase(base, first.board, pending);
      const orderDependent = first.dropped.some((entry) => entry.reason === 'failed') || first.clashes.some((clash) => clash.kind === 'kept');
      if (orderDependent) {
        assert.deepEqual(lostWork(base, first.board, applyOps(base, pending.flatMap((tx) => tx.ops)).board, landed), [], `seed ${seed}`);
        continue;
      }
      assert.deepEqual(unordered(landed.board), unordered(first.board), `seed ${seed}`);
      assert.deepEqual(kinds(landed.clashes).sort(), kinds(first.clashes).sort(), `seed ${seed}`);
    }
  });

  test('edits to different items commute and never clash', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const base = parsed(randomBoard(seed, 30));
      const items = base.pages.flatMap((entry) => entry.items.map((value) => value.id));
      if (items.length < 2) continue;
      const random = rng(seed);
      const theirIds = new Set(items.filter(() => random() < 0.5));
      const setOn = (ids: string[], word: string): BoardOp[] => ids.map((id, n): BoardOp => ({ op: 'set', id, props: n % 2 === 0 ? { x: n * 10, color: `${word}-${n % 3}` } : { text: `${word} ${n}` } }));
      const theirOps = setOn(items.filter((id) => theirIds.has(id)), 'agent');
      const userOps = setOn(items.filter((id) => !theirIds.has(id)), 'user');
      const theirs = applyOps(base, theirOps).board;
      const result = rebase(base, theirs, [{ id: 't', ops: userOps }]);
      assert.deepEqual(result.clashes, [], `seed ${seed}`);
      assert.deepEqual(result.board, applyOps(applyOps(base, userOps).board, theirOps).board, `seed ${seed}`);
    }
  });

  test('every pending op is kept or dropped with a reason, and the board is theirs plus the kept ops', () => {
    const REASONS = ['reflected', 'system', 'gone', 'clash', 'failed'];
    for (let seed = 1; seed <= 2_000; seed += 1) {
      const base = parsed(randomBoard(seed, 12));
      const theirs = applyOps(base, randomOps(base, seed * 13, 8, 'ag')).board;
      const pending = splitTxs(randomOps(base, seed * 29, 8, 'us'), seed);
      const result = rebase(base, theirs, pending);
      assert.deepEqual(result.txs.map((tx) => tx.id), pending.map((tx) => tx.id), `seed ${seed}`);
      pending.forEach((tx, n) => {
        const dropped = result.dropped.filter((entry) => entry.tx === tx.id);
        assert.equal((result.txs[n]?.ops.length ?? 0) + dropped.length, tx.ops.length, `seed ${seed}: ${tx.id} has every op kept or dropped`);
        for (const entry of dropped) {
          assert.ok(REASONS.includes(entry.reason), `seed ${seed}: ${entry.reason}`);
          assert.ok(tx.ops.includes(entry.op), `seed ${seed}: a dropped op is one of the transaction's own`);
        }
      });
      assert.deepEqual(result.ops, result.txs.flatMap((tx) => tx.ops), `seed ${seed}`);
      const applied = applyOps(theirs, result.ops);
      assert.deepEqual(applied.skipped, [], `seed ${seed}: every kept op applies`);
      assert.ok(jsonEqual(applied.board, result.board), `seed ${seed}: board is theirs plus the kept ops`);
    }
  });

  test('deterministic over random inputs', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const base = parsed(randomBoard(seed, 20));
      const theirs = applyOps(base, randomOps(base, seed * 5, 10, 'ag')).board;
      const pending = splitTxs(randomOps(base, seed * 7, 10, 'us'), seed);
      assert.deepEqual(rebase(clone(base), clone(theirs), clone(pending)), rebase(base, theirs, pending), `seed ${seed}`);
    }
  });
});
