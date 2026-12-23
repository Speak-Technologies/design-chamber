// The topic ops (AD-7, AD-16): each one, its refusals and caps, idempotence, inverse, and seeded random sequences of raw
// ops (valid and not) that must never break the tree.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX } from '../../../../src/shared/limits.ts';
import { applyOps, applyWithInverse, boardIds, invertOps, jsonEqual, opEntities } from '../../../../src/shared/board/ops.ts';
import { flattenTopics } from '../../../../src/shared/board/mindmap/tree.ts';
import type { BoardFile, BoardOp, BoardProps, Topic } from '../../../../src/shared/board/schema.ts';
import { int, pick, rng } from '../helpers.ts';
import { mapBoard, randomTree, rootOf, shape } from './fixtures.ts';

const SMALL = (): Topic => ({
  id: 'r',
  text: 'Root',
  children: [
    { id: 'a', text: 'A', children: [{ id: 'a1', text: 'A1' }, { id: 'a2', text: 'A2' }] },
    { id: 'b', text: 'B' },
  ],
});

const apply = (value: BoardFile, ...ops: BoardOp[]): ReturnType<typeof applyOps> => applyOps(value, ops);

describe('topic ops', () => {
  test('topic-add: at an index, into a leaf, with a whole branch', () => {
    const start = mapBoard(SMALL());
    assert.equal(shape(rootOf(apply(start, { op: 'topic-add', map: 'm', parent: 'a', index: 1, topic: { id: 'n', text: 'N' } }).board)), 'r(a(a1,n,a2),b)');
    assert.equal(shape(rootOf(apply(start, { op: 'topic-add', map: 'm', parent: 'b', index: 0, topic: { id: 'n', text: 'N' } }).board)), 'r(a(a1,a2),b(n))');
    const branch = apply(start, { op: 'topic-add', map: 'm', parent: 'b', index: 9, topic: { id: 'n', text: 'N', children: [{ id: 'n1', text: 'x' }] } });
    assert.equal(shape(rootOf(branch.board)), 'r(a(a1,a2),b(n(n1)))');
    assert.equal(boardIds(branch.board).has('n1'), true, 'a branch added whole has its ids counted');
  });

  test('topic-add: a taken id, a repeated id inside the branch, a missing map or parent: skipped, nothing changes', () => {
    const start = mapBoard(SMALL());
    const reasons = (op: BoardOp): string | undefined => apply(start, op).skipped[0]?.reason;
    assert.equal(reasons({ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'b', text: 'x' } }), 'exists');
    assert.equal(reasons({ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'stk', text: 'x' } }), 'exists', 'an item id is taken too');
    assert.equal(reasons({ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'n', text: 'x', children: [{ id: 'n', text: 'y' }] } }), 'exists');
    assert.equal(reasons({ op: 'topic-add', map: 'm', parent: 'zz', index: 0, topic: { id: 'n', text: 'x' } }), 'missing');
    assert.equal(reasons({ op: 'topic-add', map: 'zz', parent: 'a', index: 0, topic: { id: 'n', text: 'x' } }), 'missing');
    assert.equal(reasons({ op: 'topic-add', map: 'stk', parent: 'a', index: 0, topic: { id: 'n', text: 'x' } }), 'missing', 'not a map');
    assert.equal(reasons({ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { text: 'no id' } as never }), 'invalid');
  });

  test('topic-add: the same op twice changes nothing the second time', () => {
    const start = mapBoard(SMALL());
    const op: BoardOp = { op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'n', text: 'N' } };
    const once = apply(start, op).board;
    const twice = apply(once, op);
    assert.deepEqual(twice.skipped, []);
    assert.equal(twice.board, once, 'the same object: nothing changed');
  });

  test('the 500 topic cap and the 32 level cap', () => {
    const full = mapBoard(randomTree(5, BOARD_MAP_TOPICS_MAX, { maxDepth: 5 }));
    assert.equal(apply(full, { op: 'topic-add', map: 'm', parent: 't1', index: 0, topic: { id: 'z', text: 'x' } }).skipped[0]?.reason, 'cap');
    const nearly = mapBoard(randomTree(5, BOARD_MAP_TOPICS_MAX - 1, { maxDepth: 5 }));
    assert.deepEqual(apply(nearly, { op: 'topic-add', map: 'm', parent: 't1', index: 0, topic: { id: 'z', text: 'x' } }).skipped, []);
    assert.equal(apply(nearly, { op: 'topic-add', map: 'm', parent: 't1', index: 0, topic: { id: 'z', text: 'x', children: [{ id: 'z2', text: 'y' }] } }).skipped[0]?.reason, 'cap', 'a branch counts every topic');
    let chain: Topic = { id: 'n32', text: 'x' };
    for (let n = 31; n >= 1; n -= 1) chain = { id: `n${n}`, text: 'x', children: [chain] };
    const deep = mapBoard(chain);
    assert.equal(apply(deep, { op: 'topic-add', map: 'm', parent: 'n32', index: 0, topic: { id: 'z', text: 'x' } }).skipped[0]?.reason, 'cap');
    assert.deepEqual(apply(deep, { op: 'topic-add', map: 'm', parent: 'n31', index: 9, topic: { id: 'z', text: 'x' } }).skipped, []);
    assert.equal(apply(deep, { op: 'topic-add', map: 'm', parent: 'n31', index: 9, topic: { id: 'z', text: 'x', children: [{ id: 'z2', text: 'x' }] } }).skipped[0]?.reason, 'cap', 'the branch is measured with its depth');
    assert.deepEqual(apply(deep, { op: 'topic-add', map: 'm', parent: 'n30', index: 9, topic: { id: 'z', text: 'x', children: [{ id: 'z2', text: 'x' }] } }).skipped, [], 'two levels fit under level 30');
  });

  test('topic-set: text, style, collapsed; null clears a key; id and children are protected; equal values change nothing', () => {
    const start = mapBoard(SMALL());
    const set = (props: Record<string, never>): ReturnType<typeof applyOps> => apply(start, { op: 'topic-set', map: 'm', id: 'a', props });
    const edited = set({ text: 'New', color: 'green', collapsed: true } as never);
    const topic = rootOf(edited.board).children?.[0] as Topic;
    assert.deepEqual([topic.text, topic.color, topic.collapsed, topic.children?.length], ['New', 'green', true, 2]);
    assert.equal(apply(edited.board, { op: 'topic-set', map: 'm', id: 'a', props: { color: null, collapsed: null } }).board === edited.board, false);
    const cleared = rootOf(apply(edited.board, { op: 'topic-set', map: 'm', id: 'a', props: { color: null, collapsed: null } }).board).children?.[0] as Topic;
    assert.equal(Object.hasOwn(cleared, 'color') || Object.hasOwn(cleared, 'collapsed'), false);
    assert.equal(set({ id: 'x' } as never).skipped[0]?.reason, 'invalid');
    assert.equal(set({ children: [] } as never).skipped[0]?.reason, 'invalid');
    assert.equal(apply(start, { op: 'topic-set', map: 'm', id: 'a', props: { text: 'A' } }).board, start, 'equal text: unchanged');
    assert.equal(apply(start, { op: 'topic-set', map: 'm', id: 'zz', props: { text: 'x' } }).skipped[0]?.reason, 'missing');
  });

  test('topic-remove: the branch goes with its ids; the central topic is refused; a missing one is skipped', () => {
    const start = mapBoard(SMALL());
    const result = apply(start, { op: 'topic-remove', map: 'm', id: 'a' });
    assert.equal(shape(rootOf(result.board)), 'r(b)');
    assert.deepEqual([boardIds(result.board).has('a'), boardIds(result.board).has('a1')], [false, false]);
    assert.equal(apply(result.board, { op: 'topic-add', map: 'm', parent: 'b', index: 0, topic: { id: 'a1', text: 'reuse' } }).skipped.length, 0, 'the freed id can be used again');
    assert.equal(apply(start, { op: 'topic-remove', map: 'm', id: 'r' }).skipped[0]?.reason, 'invalid');
    assert.equal(apply(start, { op: 'topic-remove', map: 'm', id: 'zz' }).skipped[0]?.reason, 'missing');
    assert.equal(shape(rootOf(apply(result.board, { op: 'topic-remove', map: 'm', id: 'b' }).board)), 'r', 'a last child removed leaves a leaf with no children key');
    assert.equal(Object.hasOwn(rootOf(apply(result.board, { op: 'topic-remove', map: 'm', id: 'b' }).board), 'children'), false);
  });

  test('topic-move: reparent, reorder, into itself or its branch refused, the central topic refused, caps', () => {
    const start = mapBoard(SMALL());
    const move = (id: string, parent: string, index: number): ReturnType<typeof applyOps> => apply(start, { op: 'topic-move', map: 'm', id, parent, index });
    assert.equal(shape(rootOf(move('b', 'a', 1).board)), 'r(a(a1,b,a2))');
    assert.equal(shape(rootOf(move('a2', 'a', 0).board)), 'r(a(a2,a1),b)');
    assert.equal(shape(rootOf(move('a1', 'r', 9).board)), 'r(a(a2),b,a1)');
    assert.equal(move('a', 'a1', 0).skipped[0]?.reason, 'invalid');
    assert.equal(move('a', 'a', 0).skipped[0]?.reason, 'invalid');
    assert.equal(move('r', 'a', 0).skipped[0]?.reason, 'invalid');
    assert.equal(move('b', 'zz', 0).skipped[0]?.reason, 'missing');
    assert.equal(move('a1', 'a', 0).board, start, 'where it already is: nothing changes');
    let chain: Topic = { id: 'n31', text: 'x' };
    for (let n = 30; n >= 1; n -= 1) chain = { id: `n${n}`, text: 'x', children: [chain] };
    const deep = mapBoard({ id: 'r', text: 'R', children: [chain, { id: 's', text: 'S', children: [{ id: 's1', text: 'x' }] }] });
    assert.equal(apply(deep, { op: 'topic-move', map: 'm', id: 's', parent: 'n31', index: 0 }).skipped[0]?.reason, 'cap');
    assert.equal(apply(deep, { op: 'topic-move', map: 'm', id: 's1', parent: 'n31', index: 0 }).skipped[0]?.reason, 'cap', 'level 33');
    assert.deepEqual(apply(deep, { op: 'topic-move', map: 'm', id: 's1', parent: 'n30', index: 0 }).skipped, [], 'a leaf fits at level 32');
  });

  test('topic ids named like object keys work: __proto__, constructor, toString', () => {
    const start = mapBoard({ id: 'r', text: 'R', children: [{ id: '__proto__', text: 'p' }, { id: 'constructor', text: 'c' }] });
    const result = apply(start, { op: 'topic-add', map: 'm', parent: '__proto__', index: 0, topic: { id: 'toString', text: 't' } }, { op: 'topic-move', map: 'm', id: 'constructor', parent: 'toString', index: 0 }, { op: 'topic-set', map: 'm', id: '__proto__', props: { text: 'q' } });
    assert.deepEqual(result.skipped, []);
    assert.equal(shape(rootOf(result.board)), 'r(__proto__(toString(constructor)))');
    assert.equal(({} as Record<string, unknown>).text, undefined, 'nothing leaked onto Object.prototype');
  });

  test('entities and effects: one entity per topic op', () => {
    const op: BoardOp = { op: 'topic-move', map: 'm', id: 'b', parent: 'a', index: 0 };
    assert.deepEqual(opEntities(op), ['topic:m/b']);
    assert.deepEqual(apply(mapBoard(SMALL()), op).effects, [{ entity: 'topic:m/b', change: 'changed' }]);
    assert.deepEqual(opEntities({ op: 'topic-add', map: 'm', parent: 'a', index: 0, topic: { id: 'n', text: 'x' } }), ['topic:m/n']);
  });

  test('each op undoes: the inverse of every op restores the board exactly', () => {
    const start = mapBoard(SMALL());
    const ops: BoardOp[] = [
      { op: 'topic-add', map: 'm', parent: 'b', index: 0, topic: { id: 'n', text: 'N', children: [{ id: 'n1', text: 'x' }] } },
      { op: 'topic-set', map: 'm', id: 'a', props: { text: 'Z', color: 'red', collapsed: true } },
      { op: 'topic-move', map: 'm', id: 'a2', parent: 'b', index: 0 },
      { op: 'topic-move', map: 'm', id: 'a1', parent: 'r', index: 0 },
      { op: 'topic-remove', map: 'm', id: 'b' },
    ];
    for (const op of ops) {
      const result = applyWithInverse(start, [op]);
      assert.deepEqual(result.skipped, [], op.op);
      assert.ok(jsonEqual(applyOps(result.board, result.inverse).board, start), `${op.op} undone`);
    }
    const all = applyWithInverse(start, ops);
    assert.ok(jsonEqual(applyOps(all.board, all.inverse).board, start), 'the whole run undone');
    assert.deepEqual(invertOps(start, ops), all.inverse);
  });
});

// ---- properties ----

const treeOk = (value: BoardFile, label: string): void => {
  const tree = flattenTopics(rootOf(value));
  assert.deepEqual(tree.problems, [], `${label}: a clean tree (no cycle, no repeated id, in the caps)`);
  assert.ok(tree.list.length <= BOARD_MAP_TOPICS_MAX && tree.list.every((entry) => entry.depth <= BOARD_MAP_DEPTH_MAX), `${label}: caps`);
  const ids: string[] = [];
  for (const entry of value.pages) {
    ids.push(entry.id);
    for (const item of entry.items) ids.push(item.id);
  }
  ids.push(...tree.list.map((entry) => entry.id));
  assert.equal(new Set(ids).size, ids.length, `${label}: unique ids`);
  assert.equal(boardIds(value).size, ids.length, `${label}: boardIds agrees with the tree`);
};

describe('topic ops: properties over seeded random raw sequences', () => {
  const SEEDS = Number(process.env.DC_SEEDS ?? 150);

  /** Raw ops, many of them invalid: wrong ids, cycles, protected keys, taken ids, big branches. */
  const rawOp = (random: () => number, ids: string[], fresh: () => string): BoardOp => {
    const id = random() < 0.1 ? 'nope' : pick(random, ids);
    const parent = random() < 0.1 ? 'nope' : pick(random, ids);
    switch (int(random, 0, 5)) {
      case 0:
      case 1:
        return { op: 'topic-add', map: 'm', parent, index: int(random, 0, 6), topic: random() < 0.2 ? { id: fresh(), text: 'branch', children: [{ id: fresh(), text: 'leaf' }, { id: fresh(), text: 'leaf2' }] } : { id: random() < 0.1 ? id : fresh(), text: 'new' } };
      case 2:
        return { op: 'topic-set', map: 'm', id, props: pick(random, [{ text: `t${int(random, 0, 9)}` }, { collapsed: true }, { collapsed: null }, { color: 'blue' }, { x: 5, y: -5 }, { children: [] }, { id: 'swap' }] as BoardProps[]) };
      case 3:
        return { op: 'topic-remove', map: 'm', id };
      default:
        return { op: 'topic-move', map: 'm', id, parent, index: int(random, 0, 6) };
    }
  };

  test('after any sequence: one clean tree, caps held, ids unique; and the inverse restores the start', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = rng(seed * 13);
      const start = mapBoard(randomTree(seed, int(random, 1, 30), { prefix: `s${seed}_`, maxDepth: 8 }));
      let counter = 0;
      const fresh = (): string => `f${seed}_${(counter += 1)}`;
      let now = start;
      const inverses: BoardOp[][] = [];
      for (let step = 0; step < 50; step += 1) {
        const ids = flattenTopics(rootOf(now)).list.map((entry) => entry.id);
        const op = rawOp(random, ids, fresh);
        const result = applyWithInverse(now, [op]);
        for (const skip of result.skipped) assert.ok(['missing', 'exists', 'invalid', 'cap'].includes(skip.reason), `seed ${seed}`);
        now = result.board;
        inverses.push(result.inverse);
        treeOk(now, `seed ${seed} step ${step} ${op.op}`);
      }
      let back = now;
      for (const inverse of inverses.reverse()) back = applyOps(back, inverse).board;
      assert.ok(jsonEqual(back, start), `seed ${seed}: undone`);
    }
  });

  test('applying a whole batch twice is the same as once (every op is idempotent against its own result)', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = rng(seed * 7);
      const start = mapBoard(randomTree(seed, 20, { prefix: `s${seed}_`, maxDepth: 6 }));
      let counter = 0;
      const ids = flattenTopics(rootOf(start)).list.map((entry) => entry.id);
      const ops = Array.from({ length: 12 }, () => rawOp(random, ids, () => `f${seed}_${(counter += 1)}`)).filter((op) => op.op !== 'topic-move' && op.op !== 'topic-remove');
      const once = applyOps(start, ops).board;
      assert.ok(jsonEqual(applyOps(once, ops).board, once), `seed ${seed}`);
    }
  });
});
