// The merge for mind-map topics (AD-8 with AD-16): one case per row for topic ops, then seeded random edits on both sides.
// The topics are entities (`topic:<map>/<id>`), so two people on different topics of one map never clash.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_MAP_TOPICS_MAX } from '../../../../src/shared/limits.ts';
import { applyOps, jsonEqual } from '../../../../src/shared/board/ops.ts';
import { flattenTopics } from '../../../../src/shared/board/mindmap/tree.ts';
import { rebase, useMineOps, type BoardClash, type PendingTx, type RebaseResult } from '../../../../src/shared/board/rebase.ts';
import type { BoardFile, BoardOp, BoardProps, Topic } from '../../../../src/shared/board/schema.ts';
import { int, pick, rng } from '../helpers.ts';
import { mapBoard, randomTree, rootOf, shape } from './fixtures.ts';

const START = (): Topic => ({
  id: 'r',
  text: 'Root',
  children: [
    { id: 'a', text: 'A', children: [{ id: 'a1', text: 'A1' }, { id: 'a2', text: 'A2' }] },
    { id: 'b', text: 'B' },
    { id: 'c', text: 'C', children: [{ id: 'c1', text: 'C1' }] },
  ],
});

type Case = { theirs?: BoardOp[]; mine: BoardOp[] | PendingTx[]; base?: BoardFile };

const run = ({ theirs = [], mine, base = mapBoard(START()) }: Case): { base: BoardFile; theirs: BoardFile; result: RebaseResult } => {
  const after = applyOps(base, theirs);
  assert.deepEqual(after.skipped, [], 'their ops apply');
  const first = (mine as unknown[])[0];
  const pending: PendingTx[] = first !== undefined && Object.hasOwn(first as object, 'ops') ? (mine as PendingTx[]) : [{ id: 'tx1', ops: mine as BoardOp[] }];
  return { base, theirs: after.board, result: rebase(base, after.board, pending) };
};

const tree = (value: BoardFile): string => shape(rootOf(value));
const topic = (value: BoardFile, id: string): Topic | undefined => flattenTopics(rootOf(value)).byId.get(id)?.topic;
const kinds = (clashes: readonly BoardClash[]): string[] => clashes.map((clash) => `${clash.kind}:${clash.entity}`);

describe('rebase: topic rows', () => {
  test('different topics of one map: both kept, no clash', () => {
    const { result } = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'their A' } }], mine: [{ op: 'topic-set', map: 'm', id: 'b', props: { text: 'my B' } }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual([topic(result.board, 'a')?.text, topic(result.board, 'b')?.text], ['their A', 'my B']);
  });

  test('the same topic, different keys: both kept, no clash', () => {
    const { result } = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'their A' } }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { color: 'green', shape: 'pill' } }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual([topic(result.board, 'a')?.text, topic(result.board, 'a')?.color, topic(result.board, 'a')?.shape], ['their A', 'green', 'pill']);
  });

  test('the same topic, the same key: theirs shows, one clash lists our words, Use mine sets them', () => {
    const { result } = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'their A', color: 'red' } }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'my A', color: 'blue', collapsed: true } }] });
    assert.equal(topic(result.board, 'a')?.text, 'their A');
    assert.equal(topic(result.board, 'a')?.collapsed, true, 'the key they did not touch is ours');
    assert.deepEqual(result.clashes, [
      {
        kind: 'changed',
        entity: 'topic:m/a',
        id: 'a',
        page: 'p1',
        keys: ['text', 'color'],
        ours: { text: 'my A', color: 'blue' },
        theirs: { text: 'their A', color: 'red' },
        useMine: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'my A', color: 'blue' } }],
      },
    ]);
    const back = applyOps(result.board, useMineOps(result.clashes)).board;
    assert.deepEqual([topic(back, 'a')?.text, topic(back, 'a')?.color], ['my A', 'blue']);
  });

  test('both collapse differently: the user wins, like a position, with no clash notice', () => {
    const { result } = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { collapsed: true } }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { collapsed: false } }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.dropped, []);
    assert.deepEqual(result.ops, [{ op: 'topic-set', map: 'm', id: 'a', props: { collapsed: false } }]);
    assert.equal(topic(result.board, 'a')?.collapsed, false);
    // In one set with words they also changed: the words clash, the fold is still the user's.
    const mixed = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { collapsed: true, text: 'their A' } }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { collapsed: null, text: 'my A' } }] }).result;
    assert.deepEqual(kinds(mixed.clashes), ['changed:topic:m/a']);
    assert.deepEqual(mixed.clashes[0]?.keys, ['text']);
    assert.deepEqual([topic(mixed.board, 'a')?.collapsed, topic(mixed.board, 'a')?.text], [undefined, 'their A']);
  });

  test('a free-mode position: ours wins, no clash', () => {
    const { result } = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { x: 1, y: 2 } }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { x: 300, y: -40 } }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual([topic(result.board, 'a')?.x, topic(result.board, 'a')?.y], [300, -40]);
  });

  test('both write the same words: nothing to clash about', () => {
    const { result } = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'same' } }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'same' } }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['reflected']);
  });

  test('two writers adding to the end of the same topic: both kept, theirs first, ours last, the same every time', () => {
    const case1: Case = { theirs: [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'ty', text: 'theirs' } }], mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'mx', text: 'mine' } }] };
    const { result } = run(case1);
    assert.deepEqual(result.clashes, []);
    assert.equal(tree(result.board), 'r(a(a1,a2,ty,mx),b,c(c1))');
    for (let n = 0; n < 5; n += 1) assert.equal(tree(run(case1).result.board), tree(result.board));
  });

  test('an add keeps its place after the sibling it followed, wherever theirs inserted', () => {
    // Ours goes between a1 and a2; they add before a1 and also between a1 and a2.
    const { result } = run({
      theirs: [{ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 't0', text: 'first' } }, { op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'ty', text: 'between' } }],
      mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 1, topic: { id: 'mx', text: 'mine' } }],
    });
    assert.equal(tree(result.board), 'r(a(t0,a1,ty,mx,a2),b,c(c1))', 'after a1 and after what they put right behind it');
    const start = run({ theirs: [{ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 't0', text: 'first' } }], mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'mx', text: 'mine' } }] });
    assert.equal(tree(start.result.board), 'r(a(mx,t0,a1,a2),b,c(c1))', 'at the start: stays first');
  });

  test('several adds of ours keep their own order', () => {
    const { result } = run({
      theirs: [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'ty', text: 'theirs' } }],
      mine: [{ id: 'one', ops: [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'm1', text: '1' } }] }, { id: 'two', ops: [{ op: 'topic-add', map: 'm', parent: 'a', index: 3, topic: { id: 'm2', text: '2' } }, { op: 'topic-add', map: 'm', parent: 'a', index: 1, topic: { id: 'm0', text: '0' } }] }],
    });
    assert.equal(tree(result.board), 'r(a(a1,m0,a2,ty,m1,m2),b,c(c1))');
  });

  test('the sibling ours followed is gone: it lands where the op said, clamped', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 'a2' }, { op: 'topic-remove', map: 'm', id: 'a1' }], mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'mx', text: 'mine' } }] });
    assert.equal(tree(result.board), 'r(a(mx),b,c(c1))');
    assert.deepEqual(result.ops.map((op) => (op.op === 'topic-add' ? op.index : -1)), [0], 'the kept op carries the index it was applied at');
  });

  test('a topic they moved or reordered does not shift ours: we follow the sibling, not the number', () => {
    const { result } = run({ theirs: [{ op: 'topic-move', map: 'm', id: 'a2', parent: 'a', index: 0 }], mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'mx', text: 'mine' } }] });
    assert.equal(tree(result.board), 'r(a(a2,a1,mx),b,c(c1))', 'appended stays last');
    const middle = run({ theirs: [{ op: 'topic-move', map: 'm', id: 'a1', parent: 'a', index: 1 }], mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 1, topic: { id: 'mx', text: 'mine' } }] });
    assert.equal(tree(middle.result.board), 'r(a(a2,a1,mx),b,c(c1))', 'in the middle: after a1, the sibling it followed, wherever a1 went');
  });

  test('a move keeps ours: after the sibling it followed, ahead of what they put there', () => {
    const { result } = run({ theirs: [{ op: 'topic-add', map: 'm', parent: 'a', index: 1, topic: { id: 'ty', text: 'theirs' } }], mine: [{ op: 'topic-move', map: 'm', id: 'b', parent: 'a', index: 1 }] });
    assert.equal(tree(result.board), 'r(a(a1,b,ty,a2),c(c1))');
  });

  test('both move the same topic to different places: ours wins, no clash', () => {
    const { result } = run({ theirs: [{ op: 'topic-move', map: 'm', id: 'b', parent: 'a', index: 0 }], mine: [{ op: 'topic-move', map: 'm', id: 'b', parent: 'c', index: 1 }] });
    assert.deepEqual(result.clashes, []);
    assert.equal(tree(result.board), 'r(a(a1,a2),c(c1,b))');
  });

  test('both add the same id: ours gets a fresh id and its later ops follow', () => {
    const { result } = run({
      theirs: [{ op: 'topic-add', map: 'm', parent: 'b', index: 0, topic: { id: 'n', text: 'theirs' } }],
      mine: [{ id: 'one', ops: [{ op: 'topic-add', map: 'm', parent: 'c', index: 1, topic: { id: 'n', text: 'mine', children: [{ id: 'n_x', text: 'kid' }] } }] }, { id: 'two', ops: [{ op: 'topic-set', map: 'm', id: 'n', props: { color: 'red' } }] }],
    });
    assert.deepEqual(result.renamed, [{ from: 'n', to: 'n_2' }]);
    assert.equal(tree(result.board), 'r(a(a1,a2),b(n),c(c1,n_2(n_x)))');
    assert.deepEqual([topic(result.board, 'n')?.text, topic(result.board, 'n_2')?.text, topic(result.board, 'n_2')?.color], ['theirs', 'mine', 'red']);
    assert.deepEqual(result.clashes, []);
  });

  test('both add a branch that shares an inner id: the inner one is renamed', () => {
    const { result } = run({
      theirs: [{ op: 'topic-add', map: 'm', parent: 'b', index: 0, topic: { id: 'shared', text: 'theirs' } }],
      mine: [{ op: 'topic-add', map: 'm', parent: 'c', index: 1, topic: { id: 'branch', text: 'mine', children: [{ id: 'shared', text: 'inner' }] } }],
    });
    assert.deepEqual(result.renamed, [{ from: 'shared', to: 'shared_2' }]);
    assert.equal(tree(result.board), 'r(a(a1,a2),b(shared),c(c1,branch(shared_2)))');
  });

  test('we edit a topic they removed: dropped, listed as removed, Put it back brings our version', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 'a' }], mine: [{ op: 'topic-set', map: 'm', id: 'a2', props: { text: 'my A2' } }] });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(kinds(result.clashes), ['removed:topic:m/a2']);
    assert.equal(tree(result.board), 'r(b,c(c1))');
    const back = applyOps(result.board, useMineOps(result.clashes));
    assert.deepEqual(back.skipped, []);
    assert.equal(tree(back.board), 'r(a(a1,a2),b,c(c1))', 'the branch they removed comes back whole, with our topic in it');
    assert.equal(topic(back.board, 'a2')?.text, 'my A2');
  });

  test('we add under a topic they removed: dropped, listed, Put it back brings the parent and our topic', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 'a' }], mine: [{ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'mx', text: 'mine' } }, { op: 'topic-set', map: 'm', id: 'mx', props: { color: 'red' } }] });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(kinds(result.clashes), ['removed:topic:m/mx']);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['clash', 'clash'], 'what follows an add that clashed goes with it');
    const back = applyOps(result.board, useMineOps(result.clashes)).board;
    assert.equal(tree(back), 'r(a(mx,a1,a2),b,c(c1))');
    assert.equal(topic(back, 'mx')?.color, 'red');
  });

  test('we move a topic into a parent they removed: the move is dropped, the clash gives our branch back with the move', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 'b' }], mine: [{ op: 'topic-move', map: 'm', id: 'a1', parent: 'b', index: 0 }] });
    assert.deepEqual(result.ops, []);
    assert.equal(tree(result.board), 'r(a(a1,a2),c(c1))', 'a1 stays where it was');
    assert.deepEqual(kinds(result.clashes), ['removed:topic:m/b']);
    const back = applyOps(result.board, useMineOps(result.clashes));
    assert.deepEqual(back.skipped, []);
    assert.equal(tree(back.board), 'r(a(a2),b(a1),c(c1))', 'our value: b is back where it was and a1 is under it');
  });

  test('we move a topic they removed: listed as removed, Put it back re-adds it where we put it', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 'a1' }], mine: [{ op: 'topic-move', map: 'm', id: 'a1', parent: 'b', index: 0 }] });
    assert.deepEqual(kinds(result.clashes), ['removed:topic:m/a1']);
    assert.equal(tree(applyOps(result.board, useMineOps(result.clashes)).board), 'r(a(a2),b(a1),c(c1))');
  });

  test('we move a topic into the topic they moved under it: a cycle, so it fails with a clash that retries', () => {
    const { result } = run({ theirs: [{ op: 'topic-move', map: 'm', id: 'c', parent: 'a1', index: 0 }], mine: [{ op: 'topic-move', map: 'm', id: 'a', parent: 'c', index: 0 }] });
    assert.deepEqual(kinds(result.clashes), ['failed:topic:m/a']);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['failed']);
    assert.equal(tree(result.board), 'r(a(a1(c(c1)),a2),b)', 'the tree is still a tree');
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'topic-move', map: 'm', id: 'a', parent: 'c', index: 0 }]);
  });

  test('we delete a branch they edited or added to: it stays, listed as kept, Use mine deletes it', () => {
    const edited = run({ theirs: [{ op: 'topic-set', map: 'm', id: 'a1', props: { text: 'their A1' } }], mine: [{ op: 'topic-remove', map: 'm', id: 'a' }] });
    assert.deepEqual(kinds(edited.result.clashes), ['kept:topic:m/a']);
    assert.equal(tree(edited.result.board), 'r(a(a1,a2),b,c(c1))');
    assert.equal(tree(applyOps(edited.result.board, useMineOps(edited.result.clashes)).board), 'r(b,c(c1))');
    const added = run({ theirs: [{ op: 'topic-add', map: 'm', parent: 'a2', index: 0, topic: { id: 'ty', text: 'theirs' } }], mine: [{ op: 'topic-remove', map: 'm', id: 'a' }] });
    assert.deepEqual(kinds(added.result.clashes), ['kept:topic:m/a']);
  });

  test('we delete a branch they only moved around, or only repositioned: it goes', () => {
    const moved = run({ theirs: [{ op: 'topic-move', map: 'm', id: 'a2', parent: 'a', index: 0 }, { op: 'topic-set', map: 'm', id: 'a1', props: { x: 5, y: 5 } }], mine: [{ op: 'topic-remove', map: 'm', id: 'a' }] });
    assert.deepEqual(moved.result.clashes, []);
    assert.equal(tree(moved.result.board), 'r(b,c(c1))');
  });

  test('we delete a branch they had already moved a topic out of: that topic stays, listed so Use mine can remove it', () => {
    const { result } = run({ theirs: [{ op: 'topic-move', map: 'm', id: 'a2', parent: 'c', index: 0 }], mine: [{ op: 'topic-remove', map: 'm', id: 'a' }] });
    assert.equal(tree(result.board), 'r(b,c(a2,c1))');
    assert.deepEqual(kinds(result.clashes), ['kept:topic:m/a2']);
    assert.deepEqual(result.clashes[0]?.useMine, [{ op: 'topic-remove', map: 'm', id: 'a2' }]);
  });

  test('we delete what they deleted: nothing left to do, nothing to list', () => {
    const { result } = run({ theirs: [{ op: 'topic-remove', map: 'm', id: 'a' }], mine: [{ op: 'topic-remove', map: 'm', id: 'a' }] });
    assert.deepEqual(result.clashes, []);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['reflected']);
  });

  test('they removed the whole map: our topic ops are dropped with one clash; Put it back re-adds the map', () => {
    const { result } = run({ theirs: [{ op: 'remove', id: 'm' }], mine: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'mine' } }, { op: 'topic-add', map: 'm', parent: 'b', index: 0, topic: { id: 'mx', text: 'x' } }] });
    assert.deepEqual(result.ops, []);
    assert.deepEqual(kinds(result.clashes), ['removed:item:m']);
    const back = applyOps(result.board, useMineOps(result.clashes)).board;
    assert.equal(tree(back), 'r(a(a1,a2),b(mx),c(c1))');
    assert.equal(topic(back, 'a')?.text, 'mine');
  });

  test('the 500 topic cap: both fill the last place; ours fails with a clash that retries', () => {
    const full = mapBoard(randomTree(4, BOARD_MAP_TOPICS_MAX - 1, { maxDepth: 5 }));
    const { result } = run({ base: full, theirs: [{ op: 'topic-add', map: 'm', parent: 't1', index: 0, topic: { id: 'ty', text: 'theirs' } }], mine: [{ op: 'topic-add', map: 'm', parent: 't1', index: 0, topic: { id: 'mx', text: 'mine' } }] });
    assert.deepEqual(kinds(result.clashes), ['failed:topic:m/mx']);
    assert.deepEqual(result.dropped.map((entry) => entry.reason), ['failed']);
    assert.equal(flattenTopics(rootOf(result.board)).list.length, BOARD_MAP_TOPICS_MAX);
    assert.equal(result.clashes[0]?.useMine[0]?.op, 'topic-add');
  });

  test('already in their file: dropped as reflected, and applying the patch again changes nothing', () => {
    const mine: BoardOp[] = [{ op: 'topic-add', map: 'm', parent: 'a', index: 2, topic: { id: 'mx', text: 'mine' } }, { op: 'topic-move', map: 'm', id: 'b', parent: 'a', index: 0 }, { op: 'topic-set', map: 'm', id: 'c', props: { text: 'C!' } }];
    const first = run({ mine });
    const landed = rebase(first.base, first.result.board, [{ id: 'tx1', ops: mine }]);
    assert.deepEqual(landed.ops, []);
    assert.deepEqual(landed.clashes, []);
    assert.equal(landed.board, first.result.board);
    assert.deepEqual(applyOps(first.result.board, first.result.ops).board, first.result.board);
  });

  test('a system placement is not involved: topics are never placed by the system', () => {
    const { result } = run({ mine: [{ id: 'sys', system: true, ops: [{ op: 'topic-set', map: 'm', id: 'a', props: { x: 5, y: 5 } }] }] });
    assert.deepEqual(result.clashes, []);
  });

  test('the inputs are not changed and the answer is the same every time', () => {
    const base = mapBoard(START());
    const theirs = applyOps(base, [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'their' } }]).board;
    const pending: PendingTx[] = [{ id: 't', ops: [{ op: 'topic-set', map: 'm', id: 'a', props: { text: 'mine' } }, { op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'mx', text: 'x' } }] }];
    const before = JSON.stringify([base, theirs, pending]);
    const one = rebase(base, theirs, pending);
    assert.equal(JSON.stringify([base, theirs, pending]), before);
    assert.deepEqual(rebase(JSON.parse(JSON.stringify(base)) as BoardFile, JSON.parse(JSON.stringify(theirs)) as BoardFile, JSON.parse(JSON.stringify(pending)) as PendingTx[]), one);
  });
});

// ---- properties ----

describe('rebase: topic properties over seeded random edits on both sides', () => {
  const SEEDS = Number(process.env.DC_SEEDS ?? 200);

  const rawOp = (random: () => number, ids: string[], fresh: () => string): BoardOp => {
    const id = pick(random, ids);
    const parent = pick(random, ids);
    switch (int(random, 0, 5)) {
      case 0:
      case 1:
        return { op: 'topic-add', map: 'm', parent, index: int(random, 0, 5), topic: { id: random() < 0.15 ? `clash${int(random, 0, 2)}` : fresh(), text: 'new' } };
      case 2:
        return { op: 'topic-set', map: 'm', id, props: pick(random, [{ text: `t${int(random, 0, 3)}` }, { collapsed: true }, { color: 'blue' }, { x: int(random, 0, 9), y: 1 }] as BoardProps[]) };
      case 3:
        return { op: 'topic-remove', map: 'm', id };
      default:
        return { op: 'topic-move', map: 'm', id, parent, index: int(random, 0, 5) };
    }
  };

  const setup = (seed: number): { base: BoardFile; theirs: BoardFile; pending: PendingTx[]; mine: BoardFile } => {
    const random = rng(seed * 29);
    const base = mapBoard(randomTree(seed, int(random, 3, 25), { prefix: `s${seed}_`, maxDepth: 6 }));
    const ids = flattenTopics(rootOf(base)).list.map((entry) => entry.id);
    let counter = 0;
    const make = (who: string, n: number): BoardOp[] => Array.from({ length: n }, () => rawOp(random, ids, () => `${who}${seed}_${(counter += 1)}`));
    const theirs = applyOps(base, make('ag', 8)).board;
    const userOps = make('us', 8);
    const pending: PendingTx[] = [];
    for (let at = 0; at < userOps.length; at += 3) pending.push({ id: `tx${at}`, ops: userOps.slice(at, at + 3) });
    return { base, theirs, pending, mine: applyOps(base, userOps).board };
  };

  test('the merged tree is always one clean tree and equals the patch applied to theirs; Use mine keeps it so', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { base, theirs, pending } = setup(seed);
      const result = rebase(base, theirs, pending);
      const tree0 = flattenTopics(rootOf(result.board));
      assert.deepEqual(tree0.problems, [], `seed ${seed}`);
      assert.deepEqual(applyOps(theirs, result.ops).board, result.board, `seed ${seed}: the patch gives the board`);
      assert.deepEqual(applyOps(theirs, result.ops).skipped, [], `seed ${seed}: every kept op applies`);
      const back = applyOps(result.board, useMineOps(result.clashes)).board;
      assert.deepEqual(flattenTopics(rootOf(back)).problems, [], `seed ${seed}: Use mine keeps a clean tree`);
      assert.deepEqual(rebase(base, theirs, pending), result, `seed ${seed}: deterministic`);
    }
  });

  test('nothing the user added or wrote is lost without a clash for that map', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { base, theirs, pending, mine } = setup(seed);
      const result = rebase(base, theirs, pending);
      const before = flattenTopics(rootOf(base));
      const was = flattenTopics(rootOf(mine));
      const now = flattenTopics(rootOf(result.board));
      const renamed = new Map(result.renamed.map((entry) => [entry.from, entry.to]));
      const listed = result.clashes.length > 0;
      for (const entry of was.list) {
        if (before.byId.has(entry.id)) continue;
        // A topic the user added that is not in the result must be in a clash (the map was changed under it).
        if (!now.byId.has(renamed.get(entry.id) ?? entry.id)) assert.ok(listed, `seed ${seed}: added ${entry.id} was lost with no clash`);
      }
    }
  });

  test('idempotent: our patch landed but we did not hear back; rebasing again changes nothing of the tree', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { base, theirs, pending } = setup(seed);
      const first = rebase(base, theirs, pending);
      const same = rebase(theirs, theirs, first.txs);
      assert.deepEqual(same.ops, first.ops, `seed ${seed}: the same ops onto the same file`);
      assert.deepEqual(same.clashes, [], `seed ${seed}`);
      const landed = rebase(base, first.board, pending);
      const tidy = (value: BoardFile): unknown => JSON.stringify(flattenTopics(rootOf(value)).list.map((entry) => [entry.id, entry.parent]).sort());
      const noisy = first.dropped.some((entry) => entry.reason === 'failed') || first.clashes.some((clash) => clash.kind === 'kept');
      if (!noisy) assert.equal(tidy(landed.board), tidy(first.board), `seed ${seed}: nothing moves or doubles`);
      assert.equal(flattenTopics(rootOf(landed.board)).problems.length, 0, `seed ${seed}`);
    }
  });

  test('we only add topics: both writers\' additions are all there, whatever the order', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = rng(seed * 3);
      const base = mapBoard(randomTree(seed, int(random, 2, 15), { prefix: `s${seed}_`, maxDepth: 5 }));
      const ids = flattenTopics(rootOf(base)).list.map((entry) => entry.id);
      const add = (who: string, n: number): BoardOp => ({ op: 'topic-add', map: 'm', parent: pick(random, ids), index: int(random, 0, 4), topic: { id: `${who}${n}`, text: who } });
      const theirOps = Array.from({ length: 5 }, (_, n) => add('ag', n));
      const mineOps = Array.from({ length: 5 }, (_, n) => add('us', n));
      const theirs = applyOps(base, theirOps).board;
      const result = rebase(base, theirs, [{ id: 't', ops: mineOps }]);
      assert.deepEqual(result.clashes, [], `seed ${seed}`);
      const have = new Set(flattenTopics(rootOf(result.board)).list.map((entry) => entry.id));
      for (const op of [...theirOps, ...mineOps]) if (op.op === 'topic-add') assert.ok(have.has(String(op.topic.id)), `seed ${seed}: ${String(op.topic.id)}`);
      // And the result is the same as applying the two sets in the other writer order, as a set of parent links.
      const other = rebase(base, applyOps(base, mineOps).board, [{ id: 't', ops: theirOps }]);
      const links = (value: BoardFile): string => JSON.stringify(flattenTopics(rootOf(value)).list.map((entry) => `${entry.id}<${entry.parent ?? ''}`).sort());
      assert.equal(links(result.board), links(other.board), `seed ${seed}: the same parents either way`);
    }
  });
});
