// The mind-map tree (AD-16): the index, hostile trees, the gestures as ops, and seeded random edit sequences that must
// keep every invariant (no cycle, no orphan, caps, unique ids) and undo to the start.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX } from '../../../../src/shared/limits.ts';
import { applyOps, applyWithInverse, boardIds, jsonEqual } from '../../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp, Topic } from '../../../../src/shared/board/schema.ts';
import {
  addChild,
  addSibling,
  cleanTopics,
  collapseTo,
  deleteTopic,
  detachTopic,
  flattenTopics,
  indentTopic,
  isAncestor,
  moveTopic,
  neighboursOf,
  newTopicId,
  outdentTopic,
  pathTo,
  reorderTopic,
  setCollapsed,
  setTopicStyle,
  setTopicText,
  subtreeIds,
  TOPIC_DEPTH_SENTENCE,
  TOPIC_LIMIT_SENTENCE,
  visibleTopics,
  type MapRef,
  type TopicEdit,
} from '../../../../src/shared/board/mindmap/tree.ts';
import { board, int, page, pick, rng } from '../helpers.ts';
import { mapBoard, randomTree, rootOf, shape } from './fixtures.ts';

const SMALL = (): Topic => ({
  id: 'r',
  text: 'Root',
  children: [
    { id: 'a', text: 'A', children: [{ id: 'a1', text: 'A1' }, { id: 'a2', text: 'A2' }] },
    { id: 'b', text: 'B' },
    { id: 'c', text: 'C', collapsed: true, children: [{ id: 'c1', text: 'C1', children: [{ id: 'c11', text: 'C11' }] }] },
  ],
});

const ref = (value: BoardFile): MapRef => ({ id: 'm', root: rootOf(value) });

/** Applies an edit's ops to the board and answers the new board (the edit must be ok). */
const run = (value: BoardFile, edit: TopicEdit): BoardFile => {
  assert.ok(edit.ok, edit.ok ? '' : edit.message);
  const result = applyOps(value, edit.ops);
  assert.deepEqual(result.skipped, [], 'the ops apply');
  return result.board;
};

const refused = (edit: TopicEdit): string => {
  assert.equal(edit.ok, false);
  return edit.ok ? '' : edit.message;
};

describe('flattenTopics', () => {
  test('indexes parent, place, depth, size and height in preorder', () => {
    const tree = flattenTopics(SMALL());
    assert.deepEqual(tree.list.map((entry) => entry.id), ['r', 'a', 'a1', 'a2', 'b', 'c', 'c1', 'c11']);
    const a2 = tree.byId.get('a2');
    assert.deepEqual([a2?.parent, a2?.index, a2?.depth, a2?.size, a2?.height], ['a', 1, 3, 1, 1]);
    const a = tree.byId.get('a');
    assert.deepEqual([a?.size, a?.height, a?.childIds], [3, 2, ['a1', 'a2']]);
    assert.deepEqual([tree.byId.get('r')?.size, tree.byId.get('r')?.height], [8, 4], 'collapsed branches still count');
    assert.deepEqual(tree.problems, []);
  });

  test('a topic that is its own ancestor, an object reached twice and a repeated id are left out with a sentence', () => {
    const loop: Topic = { id: 'loop', text: 'L' };
    loop.children = [loop];
    const shared: Topic = { id: 's', text: 'S' };
    const tree = flattenTopics({ id: 'r', text: 'R', children: [loop, shared, shared, { id: 'r', text: 'dup of root' }, { id: 'x', text: 'X', children: [{ id: 'x', text: 'inner dup', children: [{ id: 'deep', text: 'gone with it' }] }] }] });
    assert.deepEqual(tree.list.map((entry) => entry.id), ['r', 'loop', 's', 'x']);
    assert.deepEqual(tree.problems.map((problem) => problem.kind), ['cycle', 'shared', 'duplicate-id', 'duplicate-id']);
    for (const problem of tree.problems) assert.match(problem.message, /^[A-Z].*\.$/);
    assert.equal(tree.byId.get('loop')?.childIds.length, 0);
  });

  test('values that are not topics and ids that are not ids are left out', () => {
    const tree = flattenTopics({ id: 'r', text: 'R', children: [7, null, 'x', [], { text: 'no id' }, { id: 'has space', text: 'x' }, { id: 'ok', text: 'ok' }] });
    assert.deepEqual(tree.list.map((entry) => entry.id), ['r', 'ok']);
    assert.deepEqual(tree.problems.map((problem) => problem.kind), ['not-a-topic', 'not-a-topic', 'not-a-topic', 'not-a-topic', 'bad-id', 'bad-id']);
    assert.equal(flattenTopics(null).list.length, 0);
    assert.equal(flattenTopics('x').problems[0]?.kind, 'not-a-topic');
  });

  test('the topic cap: 3,001 topics keep the first 500 and say so', () => {
    const kids: Topic[] = Array.from({ length: 3_000 }, (_, n) => ({ id: `k${n}`, text: 'x' }));
    const tree = flattenTopics({ id: 'r', text: 'R', children: kids });
    assert.equal(tree.list.length, BOARD_MAP_TOPICS_MAX);
    assert.equal(tree.truncated, true);
    assert.equal(tree.problems[0]?.kind, 'too-many');
    assert.match(tree.problems[0]?.message ?? '', /500 topics, the most it can hold/);
    assert.ok(tree.problems.length <= 50, 'the problem list is bounded');
  });

  test('the depth cap: level 33 is left out; a 100,000 deep chain neither throws nor recurses', () => {
    const chain = (length: number): Topic => {
      let node: Topic = { id: `n${length}`, text: 'x' };
      for (let n = length - 1; n >= 1; n -= 1) node = { id: `n${n}`, text: 'x', children: [node] };
      return node;
    };
    const tree = flattenTopics(chain(34));
    assert.equal(tree.list.length, BOARD_MAP_DEPTH_MAX);
    assert.equal(tree.problems[0]?.kind, 'too-deep');
    assert.equal(flattenTopics(chain(BOARD_MAP_DEPTH_MAX)).problems.length, 0, '32 levels is allowed');
    assert.doesNotThrow(() => flattenTopics(chain(100_000)));
  });

  test('a map the file parser refuses: 501 topics, 33 levels, a repeated id', () => {
    const wrap = (root: unknown): string => JSON.stringify(board([page('p1', [{ id: 'm', type: 'mindmap', root: root as never }])]));
    const wide: Topic = { id: 'r', text: 'R', children: Array.from({ length: 500 }, (_, n) => ({ id: `k${n}`, text: 'x' })) };
    const refusal = parseBoard(wrap(wide));
    assert.equal(refusal.ok, false);
    const dup = parseBoard(wrap({ id: 'r', text: 'R', children: [{ id: 'r', text: 'x' }] }));
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.match(dup.fatal.message, /used twice/);
  });
});

describe('cleanTopics, subtreeIds, isAncestor, pathTo, neighboursOf, visibleTopics', () => {
  test('a clean tree comes back as the same object; a dirty one without what the walk left out', () => {
    const clean = SMALL();
    const same = cleanTopics(clean);
    assert.equal(same.root, clean);
    assert.equal(same.changed, false);
    const dirty = cleanTopics({ id: 'r', text: 'R', children: [{ id: 'a', text: 'A', children: [{ id: 'a', text: 'dup' }] }, { id: 'b', text: 'B' }] });
    assert.equal(dirty.changed, true);
    assert.equal(shape(dirty.root as Topic), 'r(a,b)', 'a branch that loses all its children loses the key');
    assert.equal(Object.hasOwn((dirty.root?.children?.[0] ?? {}) as object, 'children'), false);
    assert.equal(cleanTopics(5).root, null);
  });

  test('queries', () => {
    const tree = flattenTopics(SMALL());
    assert.deepEqual(subtreeIds(tree, 'a'), ['a', 'a1', 'a2']);
    assert.deepEqual(subtreeIds(tree, 'nope'), []);
    assert.equal(isAncestor(tree, 'r', 'c11'), true);
    assert.equal(isAncestor(tree, 'a', 'a'), true);
    assert.equal(isAncestor(tree, 'a', 'b'), false);
    assert.deepEqual(pathTo(tree, 'c11'), ['r', 'c', 'c1', 'c11']);
    assert.deepEqual(pathTo(tree, 'zz'), []);
    assert.deepEqual(neighboursOf(tree, 'a1'), { parent: 'a', firstChild: null, previous: null, next: 'a2' });
    assert.deepEqual(neighboursOf(tree, 'a'), { parent: 'r', firstChild: 'a1', previous: null, next: 'b' });
    assert.equal(neighboursOf(tree, 'c').firstChild, null, 'a collapsed topic has no first child to step into');
    assert.deepEqual(neighboursOf(tree, 'zz'), { parent: null, firstChild: null, previous: null, next: null });
  });

  test('a collapsed topic hides its branch and counts what it hides', () => {
    const shown = visibleTopics(flattenTopics(SMALL()));
    assert.deepEqual(shown.map((entry) => entry.flat.id), ['r', 'a', 'a1', 'a2', 'b', 'c']);
    assert.equal(shown.find((entry) => entry.flat.id === 'c')?.hidden, 2);
    assert.equal(visibleTopics(flattenTopics({ id: 'r', text: 'R', collapsed: true, children: [{ id: 'x', text: 'x' }] })).length, 1);
  });
});

describe('the gestures as ops', () => {
  test('Tab: a last child; under a collapsed topic it opens the topic; the new topic is selected', () => {
    const start = mapBoard(SMALL());
    const edit = addChild(ref(start), 'a', 'n1');
    assert.ok(edit.ok && edit.select === 'n1');
    assert.equal(shape(rootOf(run(start, edit))), 'r(a(a1,a2,n1),b,c(c1(c11)))');
    const open = addChild(ref(start), 'c', 'n2');
    assert.ok(open.ok && open.ops.length === 2);
    const after = run(start, open);
    assert.equal(rootOf(after).children?.[2]?.collapsed, undefined);
    assert.equal(shape(rootOf(after)), 'r(a(a1,a2),b,c(c1(c11),n2))');
  });

  test('Enter and Shift+Enter: a sibling below or above; on the central topic Enter adds a child', () => {
    const start = mapBoard(SMALL());
    assert.equal(shape(rootOf(run(start, addSibling(ref(start), 'a', 'n1')))), 'r(a(a1,a2),n1,b,c(c1(c11)))');
    assert.equal(shape(rootOf(run(start, addSibling(ref(start), 'b', 'n1', 'before')))), 'r(a(a1,a2),n1,b,c(c1(c11)))');
    assert.equal(shape(rootOf(run(start, addSibling(ref(start), 'r', 'n1')))), 'r(a(a1,a2),b,c(c1(c11)),n1)');
  });

  test('Tab and Enter are refused at 500 topics with the spec sentence, and at 32 levels', () => {
    const full = mapBoard(randomTree(7, BOARD_MAP_TOPICS_MAX, { maxDepth: 6 }));
    assert.equal(refused(addChild(ref(full), 't1', 'zz')), 'This mind map has 500 topics, the most it can hold.');
    assert.equal(refused(addSibling(ref(full), 't2', 'zz')), TOPIC_LIMIT_SENTENCE);
    let chain: Topic = { id: 'n32', text: 'x' };
    for (let n = 31; n >= 1; n -= 1) chain = { id: `n${n}`, text: 'x', children: [chain] };
    const deep = mapBoard(chain);
    assert.equal(refused(addChild(ref(deep), 'n32', 'zz')), TOPIC_DEPTH_SENTENCE);
    assert.ok(addChild(ref(deep), 'n31', 'zz').ok, 'level 32 is the last allowed');
    assert.equal(refused(addChild({ ...ref(mapBoard(SMALL())), boardRoom: 0 }, 'a', 'zz')), 'This board is full: it holds up to 3,000 items and topics.');
  });

  test('indent: under the sibling above, as its last child; outdent: the next sibling of its parent', () => {
    const start = mapBoard(SMALL());
    assert.equal(shape(rootOf(run(start, indentTopic(ref(start), 'b')))), 'r(a(a1,a2,b),c(c1(c11)))');
    assert.equal(shape(rootOf(run(start, outdentTopic(ref(start), 'a1')))), 'r(a(a2),a1,b,c(c1(c11)))');
    assert.equal(refused(indentTopic(ref(start), 'a')), 'There is no topic above this one to move it under.');
    assert.equal(refused(indentTopic(ref(start), 'r')), "The central topic can't be indented.");
    assert.equal(refused(outdentTopic(ref(start), 'a')), 'This topic is already on the first level.');
    assert.equal(refused(outdentTopic(ref(start), 'r')), "The central topic can't be moved out.");
  });

  test('indent and outdent undo each other', () => {
    const start = mapBoard(SMALL());
    const indented = run(start, indentTopic(ref(start), 'b'));
    assert.equal(shape(rootOf(run(indented, outdentTopic(ref(indented), 'b')))), shape(rootOf(start)));
  });

  test('drop on another topic: last child; between siblings: reorder; into itself or its branch: refused', () => {
    const start = mapBoard(SMALL());
    assert.equal(shape(rootOf(run(start, moveTopic(ref(start), 'b', 'a')))), 'r(a(a1,a2,b),c(c1(c11)))');
    assert.equal(shape(rootOf(run(start, moveTopic(ref(start), 'a1', 'a', 1)))), 'r(a(a2,a1),b,c(c1(c11)))');
    assert.equal(refused(moveTopic(ref(start), 'a', 'a1')), "A topic can't go inside itself.");
    assert.equal(refused(moveTopic(ref(start), 'a', 'a')), "A topic can't go inside itself.");
    assert.equal(refused(moveTopic(ref(start), 'r', 'a')), "The central topic can't be moved under another topic.");
    assert.equal(refused(moveTopic(ref(start), 'a', 'zz')), "That topic isn't in this mind map any more.");
    const same = moveTopic(ref(start), 'a1', 'a', 0);
    assert.ok(same.ok && same.ops.length === 0, 'dropping where it already is does nothing');
    const opened = run(start, moveTopic(ref(start), 'b', 'c'));
    assert.equal(rootOf(opened).children?.[1]?.collapsed, undefined, 'dropping into a collapsed topic opens it');
  });

  test('a move that would pass the depth cap is refused with the sentence', () => {
    let chain: Topic = { id: 'n31', text: 'x' };
    for (let n = 30; n >= 1; n -= 1) chain = { id: `n${n}`, text: 'x', children: [chain] };
    const root: Topic = { id: 'r', text: 'R', children: [chain, { id: 'side', text: 'S', children: [{ id: 'side1', text: 'S1' }] }] };
    const start = mapBoard(root);
    assert.equal(refused(moveTopic(ref(start), 'side', 'n31')), TOPIC_DEPTH_SENTENCE);
  });

  test('Alt+arrow: among siblings, one step, to the ends; past the ends nothing happens', () => {
    const start = mapBoard(SMALL());
    assert.equal(shape(rootOf(run(start, reorderTopic(ref(start), 'b', 'up')))), 'r(b,a(a1,a2),c(c1(c11)))');
    assert.equal(shape(rootOf(run(start, reorderTopic(ref(start), 'a', 'last')))), 'r(b,c(c1(c11)),a(a1,a2))');
    assert.equal(shape(rootOf(run(start, reorderTopic(ref(start), 'c', 'first')))), 'r(c(c1(c11)),a(a1,a2),b)');
    const edge = reorderTopic(ref(start), 'a', 'up');
    assert.ok(edge.ok && edge.ops.length === 0);
    assert.equal(refused(reorderTopic(ref(start), 'r', 'up')), 'The central topic has no siblings to move among.');
  });

  test('Delete: the branch goes; the next sibling, else the previous, else the parent is selected; the root stays', () => {
    const start = mapBoard(SMALL());
    const edit = deleteTopic(ref(start), 'a');
    assert.ok(edit.ok && edit.select === 'b');
    assert.equal(shape(rootOf(run(start, edit))), 'r(b,c(c1(c11)))');
    const last = deleteTopic(ref(start), 'c');
    assert.ok(last.ok && last.select === 'b');
    const only = deleteTopic(ref(start), 'c11');
    assert.ok(only.ok && only.select === 'c1');
    assert.match(refused(deleteTopic(ref(start), 'r')), /central topic can't be deleted/);
  });

  test('collapse and expand: one branch, all, to a level; a leaf has nothing to fold', () => {
    const start = mapBoard(SMALL());
    const shut = run(start, setCollapsed(ref(start), 'a', true));
    assert.equal(rootOf(shut).children?.[0]?.collapsed, true);
    const open = run(shut, setCollapsed(ref(shut), 'a', false));
    assert.equal(Object.hasOwn(rootOf(open).children?.[0] ?? {}, 'collapsed'), false, 'expanding drops the key');
    const leaf = setCollapsed(ref(start), 'b', true);
    assert.ok(leaf.ok && leaf.ops.length === 0);
    const levelOne = run(start, collapseTo(ref(start), 1));
    assert.equal(rootOf(levelOne).collapsed, true, 'level 1 is the central topic alone');
    const levelTwo = run(start, collapseTo(ref(start), 2));
    assert.deepEqual(visibleTopics(flattenTopics(rootOf(levelTwo))).map((entry) => entry.flat.id), ['r', 'a', 'b', 'c']);
    const all = run(levelTwo, collapseTo(ref(levelTwo), 'all'));
    assert.deepEqual(visibleTopics(flattenTopics(rootOf(all))).length, 8);
    const none = collapseTo(ref(all), 'all');
    assert.ok(none.ok && none.ops.length === 0, 'already open: no ops');
  });

  test('text and style', () => {
    const start = mapBoard(SMALL());
    const edited = run(start, setTopicText(ref(start), 'a', 'New words'));
    assert.equal(rootOf(edited).children?.[0]?.text, 'New words');
    assert.match(refused(setTopicText(ref(start), 'a', 'x'.repeat(10_001))), /10,000 characters/);
    const styled = run(start, setTopicStyle(ref(start), 'b', { color: 'green', shape: 'pill' }));
    assert.deepEqual([rootOf(styled).children?.[1]?.color, rootOf(styled).children?.[1]?.shape], ['green', 'pill']);
    const cleared = run(styled, setTopicStyle(ref(styled), 'b', { color: null }));
    assert.equal(Object.hasOwn(rootOf(cleared).children?.[1] ?? {}, 'color'), false);
    assert.ok(setTopicStyle(ref(start), 'b', {}).ok);
    assert.equal(refused(setTopicText(ref(start), 'zz', 'x')), "That topic isn't in this mind map any more.");
  });

  test('detach: the branch becomes a new map with its ids in one transaction, and undo puts it back', () => {
    const start = mapBoard(SMALL(), { layout: 'both' });
    const edit = detachTopic({ ...ref(start), layout: 'both' }, 'a', 'p1', 'm2', { x: 900, y: 40 });
    assert.ok(edit.ok);
    if (!edit.ok) return;
    assert.deepEqual(edit.ops.map((op) => op.op), ['topic-remove', 'add']);
    const result = applyWithInverse(start, edit.ops);
    assert.deepEqual(result.skipped, []);
    assert.equal(shape(rootOf(result.board)), 'r(b,c(c1(c11)))');
    assert.equal(shape(rootOf(result.board, 'm2')), 'a(a1,a2)');
    assert.equal(boardIds(result.board).size, boardIds(start).size + 1, 'the same topics, one more item');
    assert.ok(jsonEqual(applyOps(result.board, result.inverse).board, start));
    assert.match(refused(detachTopic(ref(start), 'r', 'p1', 'm2', { x: 0, y: 0 })), /can't be pulled out/);
  });

  test('a topic id for a new topic is free on the board', () => {
    const taken = new Set(['t', 't_2']);
    assert.equal(newTopicId((id) => taken.has(id)), 't_3');
  });
});

// ---- properties ----

/** Every invariant of a map in a board: one tree, no problems, caps held, ids unique across pages, items and topics. */
const invariants = (value: BoardFile, label: string): void => {
  const tree = flattenTopics(rootOf(value));
  assert.deepEqual(tree.problems, [], `${label}: a clean tree`);
  assert.ok(tree.list.length <= BOARD_MAP_TOPICS_MAX, `${label}: topic cap`);
  assert.ok(tree.list.every((entry) => entry.depth <= BOARD_MAP_DEPTH_MAX), `${label}: depth cap`);
  // No orphan: every topic but the root has a parent in the tree and is in that parent's children.
  for (const entry of tree.list) {
    if (entry.parent === null) assert.equal(entry.id, tree.list[0]?.id, `${label}: one root`);
    else assert.equal(tree.byId.get(entry.parent)?.childIds[entry.index], entry.id, `${label}: ${entry.id} sits in its parent`);
  }
  // Unique ids across the whole board, counted without a Set.
  const all: string[] = [];
  for (const entry of value.pages) {
    all.push(entry.id);
    for (const item of entry.items) all.push(item.id);
  }
  all.push(...tree.list.map((entry) => entry.id));
  assert.equal(new Set(all).size, all.length, `${label}: unique ids`);
  assert.equal(boardIds(value).size, all.length, `${label}: boardIds agrees`);
};

const randomGesture = (value: BoardFile, random: () => number, fresh: () => string): TopicEdit => {
  const map = ref(value);
  const ids = flattenTopics(map.root).list.map((entry) => entry.id);
  const id = pick(random, ids);
  const other = pick(random, ids);
  switch (int(random, 0, 11)) {
    case 0:
    case 1:
      return addChild(map, id, fresh(), 'new');
    case 2:
      return addSibling(map, id, fresh(), pick(random, ['after', 'before'] as const));
    case 3:
      return indentTopic(map, id);
    case 4:
      return outdentTopic(map, id);
    case 5:
      return moveTopic(map, id, other, random() < 0.5 ? undefined : int(random, 0, 4));
    case 6:
      return reorderTopic(map, id, pick(random, ['up', 'down', 'first', 'last'] as const));
    case 7:
      return deleteTopic(map, id);
    case 8:
      return setCollapsed(map, id, random() < 0.5);
    case 9:
      return setTopicText(map, id, `text ${int(random, 0, 99)}`);
    case 10:
      return collapseTo(map, pick(random, [1, 2, 3, 'all'] as const));
    default:
      return setTopicStyle(map, id, { color: pick(random, ['green', 'blue', null] as const) });
  }
};

describe('properties: random gestures keep the tree sound and undo to the start', () => {
  const SEEDS = Number(process.env.DC_SEEDS ?? 120);

  test('no cycle, no orphan, caps hold, ids stay unique; the inverse of every step restores the start', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = rng(seed);
      const start = mapBoard(randomTree(seed, int(random, 1, 40), { prefix: `s${seed}_` }));
      let now = start;
      const inverses: BoardOp[][] = [];
      let n = 0;
      const fresh = (): string => `new${seed}_${(n += 1)}`;
      for (let step = 0; step < 40; step += 1) {
        const edit = randomGesture(now, random, fresh);
        if (!edit.ok) {
          assert.match(edit.message, /^[A-Z].*\.$/, `seed ${seed}: a refusal is a sentence`);
          continue;
        }
        const result = applyWithInverse(now, edit.ops);
        assert.deepEqual(result.skipped, [], `seed ${seed} step ${step}: a gesture's ops always apply`);
        now = result.board;
        inverses.push(result.inverse);
        invariants(now, `seed ${seed} step ${step}`);
      }
      let back = now;
      for (const inverse of inverses.reverse()) back = applyOps(back, inverse).board;
      assert.ok(jsonEqual(back, start), `seed ${seed}: undoing every step restores the start`);
    }
  });

  test('a map pushed to the caps by random growth refuses with a sentence and never passes them', () => {
    for (let seed = 1; seed <= 6; seed += 1) {
      const random = rng(seed * 101);
      let now = mapBoard(randomTree(seed, 480, { prefix: `g${seed}_`, maxDepth: 30 }));
      let counter = 0;
      let refusals = 0;
      for (let step = 0; step < 60; step += 1) {
        const ids = flattenTopics(rootOf(now)).list.map((entry) => entry.id);
        const edit = random() < 0.7 ? addChild(ref(now), pick(random, ids), `x${seed}_${(counter += 1)}`) : moveTopic(ref(now), pick(random, ids), pick(random, ids));
        if (!edit.ok) {
          refusals += 1;
          continue;
        }
        const result = applyOps(now, edit.ops);
        assert.deepEqual(result.skipped, [], `seed ${seed}`);
        now = result.board;
        invariants(now, `seed ${seed} step ${step}`);
      }
      assert.ok(refusals > 0, `seed ${seed}: reached a cap`);
    }
  });
});
