// Board operations (whiteboard technical design AD-7): every op is total and idempotent, invertOps undoes any sequence,
// set with null deletes, a taken id is never added twice, caps hold, and the input is never mutated.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_ITEMS_MAX, BOARD_MAP_DEPTH_MAX } from '../../../src/shared/limits.ts';
import { applyOps, applyWithInverse, boardIds, findTopic, freeId, invertOps, jsonEqual, opEntities, withProps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { board, clone, page, parsed, randomBoard, randomOps } from './helpers.ts';

const deepFreeze = <T>(value: T): T => {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const next = stack.pop();
    if (typeof next !== 'object' || next === null || Object.isFrozen(next)) continue;
    Object.freeze(next);
    for (const child of Object.values(next)) stack.push(child);
  }
  return value;
};

const fixture = (): BoardFile =>
  parsed(
    board([
      page('p1', [
        { id: 'a', type: 'sticky', text: 'A', x: 10, y: 20, color: 'yellow', agentKey: 1 },
        { id: 'b', type: 'shape', shape: 'rect', text: 'B' },
        { id: 'm', type: 'mindmap', root: { id: 'r', text: 'Root', children: [{ id: 't1', text: 'One', children: [{ id: 't11', text: 'Deep' }] }, { id: 't2', text: 'Two' }] } },
        { id: 'tb', type: 'table', rows: [['h1', 'h2'], [1, 2]], cols: [{ w: 80 }, { w: 90 }] },
      ]),
      page('p2', [{ id: 'c', type: 'text', text: 'C' }]),
    ]),
  );

/** One op of every kind that changes the fixture. */
const EVERY_OP: BoardOp[] = [
  { op: 'add', page: 'p1', item: { id: 'n', type: 'sticky', text: 'new' }, index: 1 },
  { op: 'set', id: 'a', props: { x: 99, color: null, extra: { k: 1 } } },
  { op: 'remove', id: 'b' },
  { op: 'z', id: 'a', index: 3 },
  { op: 'move-to-page', id: 'b', page: 'p2', index: 0 },
  { op: 'topic-add', map: 'm', parent: 't2', index: 0, topic: { id: 't21', text: 'New topic' } },
  { op: 'topic-set', map: 'm', id: 't1', props: { text: 'Renamed', color: 'green' } },
  { op: 'topic-remove', map: 'm', id: 't1' },
  { op: 'topic-move', map: 'm', id: 't11', parent: 't2', index: 0 },
  { op: 'cells', id: 'tb', cells: [{ r: 1, c: 0, value: 'x' }] },
  { op: 'rows', id: 'tb', at: 1, insert: 0, remove: 1 },
  { op: 'cols', id: 'tb', at: 0, insert: 0, remove: 1 },
  { op: 'page-add', page: { id: 'p3', title: 'Three', parent: 'p1' }, index: 1 },
  { op: 'page-set', id: 'p2', props: { title: 'Renamed', present: ['x'] } },
  { op: 'page-remove', id: 'p2' },
  { op: 'page-move', id: 'p2', parent: 'p1', index: 0 },
  { op: 'board-set', props: { settings: { grid: 'lines' }, style: { pinned: true } } },
];

describe('applyOps: every op', () => {
  for (const op of EVERY_OP) {
    test(`${op.op} changes the board, is idempotent, and its inverse gives the board back`, () => {
      const start = deepFreeze(fixture());
      const once = applyOps(start, [op]);
      assert.deepEqual(once.skipped, []);
      assert.ok(!jsonEqual(once.board, start), 'changed something');
      assert.ok(once.effects.length > 0);
      // Removing columns or rows removes them again; everything else is idempotent.
      if (op.op !== 'rows' && op.op !== 'cols') assert.deepEqual(applyOps(once.board, [op]).board, once.board);
      const undone = applyOps(once.board, invertOps(start, [op]));
      assert.deepEqual(undone.skipped, []);
      assert.deepEqual(undone.board, start);
      assert.ok(parseBoard(serializeBoard(once.board)).ok, 'the result is a valid board');
    });
  }

  test('rows and cols with inserts: data in, inverse out', () => {
    const start = fixture();
    const ops: BoardOp[] = [
      { op: 'rows', id: 'tb', at: 2, insert: 1, remove: 0, data: [['x', 'y']] },
      { op: 'cols', id: 'tb', at: 1, insert: 1, remove: 0, data: [['m1', 'm2', 'm3']] },
    ];
    const done = applyOps(start, ops).board;
    const table = done.pages[0]?.items[3] as unknown as { rows: unknown[][]; cols: unknown[] };
    assert.deepEqual(table.rows, [['h1', 'm1', 'h2'], [1, 'm2', 2], ['x', 'm3', 'y']]);
    assert.equal(table.cols.length, 3);
    assert.deepEqual(applyOps(done, invertOps(start, ops)).board, start);
  });
});

describe('applyOps: a mind map root set whole, and table columns undone exactly', () => {
  test('setting a map root frees the old topic ids and takes the new ones', () => {
    const start = fixture();
    const freed: BoardOp[] = [
      { op: 'set', id: 'm', props: { root: { id: 'r2', text: 'New root' } } },
      { op: 'add', page: 'p1', item: { id: 't1', type: 'sticky', text: 'the id t1 is free now' } },
    ];
    const done = applyOps(start, freed);
    // Mutation: skip the topic index rebuild in `set`: the add is skipped as "exists".
    assert.deepEqual(done.skipped, []);
    assert.ok(parseBoard(serializeBoard(done.board)).ok);
    const taken = applyOps(start, [
      { op: 'set', id: 'm', props: { root: { id: 'r2', text: 'New root', children: [{ id: 'a', text: 'clashes with the sticky' }] } } },
      { op: 'add', page: 'p1', item: { id: 'r2', type: 'sticky', text: 'r2 is a topic now' } },
    ]);
    assert.deepEqual(taken.skipped.map((entry) => [entry.op, entry.id, entry.reason]), [['set', 'm', 'exists']]);
    assert.ok(parseBoard(serializeBoard(taken.board)).ok);
    const twice = applyOps(start, [{ op: 'set', id: 'm', props: { root: { id: 'r2', text: 'x', children: [{ id: 'u', text: 'a' }, { id: 'u', text: 'b' }] } } }]);
    assert.deepEqual(twice.skipped.map((entry) => entry.reason), ['exists']);
    assert.deepEqual(applyOps(done.board, invertOps(start, freed)).board, start);
  });

  test('setting a map root counts the topics it frees and the ones it adds toward the board cap', () => {
    // A full board: a map of 3 topics (4 with the map) and stickies up to the cap.
    const map = { id: 'm', type: 'mindmap', root: { id: 'r', text: 'Root', children: [{ id: 'c1', text: 'one' }, { id: 'c2', text: 'two' }] } };
    const stickies = Array.from({ length: BOARD_ITEMS_MAX - 4 }, (_, n) => ({ id: `s${n}`, type: 'sticky', text: '', x: n, y: 0 }));
    const full = parsed(board([page('p1', [map, ...stickies])]));
    const add = (id: string): BoardOp => ({ op: 'add', page: 'p1', item: { id, type: 'sticky', text: 'new' } });
    const shrunk = applyOps(full, [{ op: 'set', id: 'm', props: { root: { id: 'r', text: 'Root' } } }, add('n1'), add('n2'), add('n3')]);
    // Mutation: leave the count alone in `set`: the two freed places stay taken and both adds are skipped.
    assert.deepEqual(shrunk.skipped.map((entry) => [entry.id, entry.reason]), [['n3', 'cap']]);
    const grown = applyOps(shrunk.board, [{ op: 'remove', id: 'n2' }, { op: 'set', id: 'm', props: { root: { id: 'r', text: 'Root', children: [{ id: 'c1', text: 'one' }] } } }, add('n4')]);
    assert.deepEqual(grown.skipped.map((entry) => [entry.id, entry.reason]), [['n4', 'cap']]);
  });

  test('removing a column of a ragged table or one with empty cells is undone exactly', () => {
    const table = (rows: unknown[][], cols?: unknown[]): BoardFile => parsed(board([page('p1', [{ id: 'tb', type: 'table', rows, ...(cols === undefined ? {} : { cols }) }])]));
    const cases: [BoardFile, BoardOp[]][] = [
      [table([['a', 'b'], [1]], [{ w: 100 }, { w: 120 }]), [{ op: 'cols', id: 'tb', at: 0, insert: 0, remove: 1 }]],
      [table([['a', 'b'], [1]]), [{ op: 'cols', id: 'tb', at: 1, insert: 0, remove: 1 }]],
      [table([[null, 'b'], [1, 3]], [{ w: 100 }, { w: 120 }]), [{ op: 'cells', id: 'tb', cells: [{ r: 0, c: 1, value: 3 }] }, { op: 'cols', id: 'tb', at: 0, insert: 0, remove: 1 }]],
      [table([['a'], [1, 2, 3]]), [{ op: 'cols', id: 'tb', at: 1, insert: 2, remove: 1, data: [['x', 'y'], ['z', 'w']] }]],
      [table([['a'], [1, 2, 3]]), [{ op: 'cols', id: 'tb', at: 2, insert: 1, remove: 0 }]],
    ];
    for (const [start, ops] of cases) {
      const done = applyWithInverse(start, ops);
      assert.deepEqual(done.skipped, [], JSON.stringify(ops));
      // Mutation: put back `column[r] ?? ''` in the cols insert: the null cell comes back as "".
      const back = applyOps(done.board, done.inverse);
      assert.deepEqual([back.skipped, back.board], [[], start], JSON.stringify(ops));
      assert.deepEqual(applyOps(done.board, invertOps(start, ops)).board, start);
    }
  });
});

describe('applyOps: rules', () => {
  test('set with null deletes the key instead of writing null', () => {
    const done = applyOps(fixture(), [{ op: 'set', id: 'a', props: { color: null, missing: null } }]).board;
    const item = done.pages[0]?.items[0] as Record<string, unknown>;
    assert.ok(!Object.hasOwn(item, 'color'));
    assert.ok(!Object.hasOwn(item, 'missing'));
    assert.ok(!serializeBoard(done).includes('null'));
  });

  test('an existing key keeps its place; unknown keys stay where they were', () => {
    const done = applyOps(fixture(), [{ op: 'set', id: 'a', props: { text: 'changed', fresh: 1 } }]).board;
    assert.deepEqual(Object.keys(done.pages[0]?.items[0] ?? {}), ['id', 'type', 'text', 'x', 'y', 'color', 'agentKey', 'fresh']);
  });

  test('an op on a missing id is listed, never thrown, and changes nothing', () => {
    const start = fixture();
    const ops: BoardOp[] = [
      { op: 'set', id: 'zz', props: { x: 1 } },
      { op: 'remove', id: 'zz' },
      { op: 'z', id: 'zz', index: 0 },
      { op: 'move-to-page', id: 'a', page: 'nowhere' },
      { op: 'add', page: 'nowhere', item: { id: 'q', type: 'sticky' } },
      { op: 'topic-set', map: 'm', id: 'zz', props: { text: 'x' } },
      { op: 'topic-add', map: 'zz', parent: 'r', index: 0, topic: { id: 'q', text: 'x' } },
      { op: 'topic-move', map: 'm', id: 't1', parent: 'zz', index: 0 },
      { op: 'cells', id: 'a', cells: [{ r: 0, c: 0, value: 1 }] },
      { op: 'page-set', id: 'zz', props: { title: 'x' } },
      { op: 'page-remove', id: 'zz' },
      { op: 'page-move', id: 'zz', parent: null, index: 0 },
    ];
    const result = applyOps(start, ops);
    assert.equal(result.board, start, 'the same board back');
    assert.deepEqual(
      result.skipped.map((entry) => [entry.op, entry.reason]),
      ops.map((op) => [op.op, 'missing']),
    );
  });

  test('a taken id is never added twice; an equal add is a no-op', () => {
    const start = fixture();
    const dup = applyOps(start, [{ op: 'add', page: 'p1', item: { id: 'a', type: 'sticky', text: 'other' } }]);
    assert.equal(dup.skipped[0]?.reason, 'exists');
    assert.equal(dup.board, start);
    const again = applyOps(start, [{ op: 'add', page: 'p1', item: clone(start.pages[0]?.items[0]) as never }]);
    assert.deepEqual(again.skipped, []);
    assert.equal(again.board, start);
    assert.equal(applyOps(start, [{ op: 'add', page: 'p1', item: { id: 'p2', type: 'sticky' } }]).skipped[0]?.reason, 'exists', 'page ids count');
    assert.equal(applyOps(start, [{ op: 'add', page: 'p1', item: { id: 'mm2', type: 'mindmap', root: { id: 't1', text: 'x' } } }]).skipped[0]?.reason, 'exists', 'topic ids count');
    assert.equal(applyOps(start, [{ op: 'topic-add', map: 'm', parent: 'r', index: 0, topic: { id: 'a', text: 'x' } }]).skipped[0]?.reason, 'exists');
  });

  test('protected keys and structural mistakes are refused', () => {
    const start = fixture();
    const ops: BoardOp[] = [
      { op: 'set', id: 'a', props: { id: 'b' } },
      { op: 'set', id: 'a', props: { type: 'text' } },
      { op: 'topic-set', map: 'm', id: 't1', props: { children: [] } },
      { op: 'page-set', id: 'p1', props: { items: [] } },
      { op: 'page-set', id: 'p1', props: { parent: 'p2' } },
      { op: 'board-set', props: { pages: [] } },
      { op: 'topic-remove', map: 'm', id: 'r' },
      { op: 'topic-move', map: 'm', id: 't1', parent: 't11', index: 0 },
      { op: 'cells', id: 'tb', cells: [{ r: 5, c: 0, value: 1 }] },
      { op: 'page-move', id: 'p1', parent: 'p1', index: 0 },
    ];
    for (const op of ops) assert.equal(applyOps(start, [op]).skipped[0]?.reason, 'invalid', JSON.stringify(op));
    const single = parsed(board([page('only', [])]));
    assert.equal(applyOps(single, [{ op: 'page-remove', id: 'only' }]).skipped[0]?.reason, 'invalid');
  });

  test('page cycles through page-move are refused', () => {
    const start = applyOps(fixture(), [{ op: 'page-move', id: 'p2', parent: 'p1', index: 1 }]).board;
    assert.equal(applyOps(start, [{ op: 'page-move', id: 'p1', parent: 'p2', index: 0 }]).skipped[0]?.reason, 'invalid');
  });

  test('membership cycles through "in" are refused: two steps, three steps, self, an add, a move between pages', () => {
    const accepted = (value: BoardFile): boolean => parseBoard(serializeBoard(value)).ok;
    const sections = (): BoardFile =>
      parsed(board([page('p1', [{ id: 's1', type: 'section', x: 0, y: 0 }, { id: 's2', type: 'section', x: 900, y: 0 }, { id: 'g', type: 'group' }, { id: 'k', type: 'sticky', in: 's1' }]), page('p2', [])]));
    // Two steps: s1 goes into s2, then s2 into s1.
    const two = applyOps(sections(), [{ op: 'set', id: 's1', props: { in: 's2' } }, { op: 'set', id: 's2', props: { in: 's1', title: 'kept out too' } }]);
    assert.deepEqual(two.skipped, [{ index: 1, op: 'set', id: 's2', reason: 'invalid' }]);
    assert.ok(accepted(two.board), 'the board still saves');
    assert.equal(applyOps(two.board, [{ op: 'remove', id: 'k' }]).skipped.length, 0);
    // Three steps, through a group.
    const three = applyOps(sections(), [{ op: 'set', id: 's1', props: { in: 's2' } }, { op: 'set', id: 's2', props: { in: 'g' } }, { op: 'set', id: 'g', props: { in: 's1' } }]);
    assert.deepEqual(three.skipped, [{ index: 2, op: 'set', id: 'g', reason: 'invalid' }]);
    assert.ok(accepted(three.board));
    // Itself.
    for (const id of ['s1', 'g', 'k']) assert.equal(applyOps(sections(), [{ op: 'set', id, props: { in: id } }]).skipped[0]?.reason, 'invalid', id);
    // Not a cycle: out again, into the other one, and a sticky "in" a sticky (the file allows it, with a warning).
    const fine = applyOps(sections(), [{ op: 'set', id: 's1', props: { in: 's2' } }, { op: 'set', id: 's1', props: { in: null } }, { op: 'set', id: 's2', props: { in: 's1' } }, { op: 'set', id: 'k', props: { in: 's2' } }]);
    assert.deepEqual(fine.skipped, []);
    assert.ok(accepted(fine.board));
    // An added section that closes a loop with one already waiting for it.
    const waiting = applyOps(sections(), [{ op: 'set', id: 's1', props: { in: 'late' } }, { op: 'add', page: 'p1', item: { id: 'late', type: 'section', in: 's1' } }]);
    assert.deepEqual(waiting.skipped, [{ index: 1, op: 'add', id: 'late', reason: 'invalid' }]);
    // Two sections on different pages name each other (ignored across pages); moving one next to the other would loop.
    const apart = parsed(board([page('p1', [{ id: 's1', type: 'section', in: 's2' }]), page('p2', [{ id: 's2', type: 'section', in: 's1' }])]));
    const moved = applyOps(apart, [{ op: 'move-to-page', id: 's1', page: 'p2' }]);
    assert.deepEqual(moved.skipped, [{ index: 0, op: 'move-to-page', id: 's1', reason: 'invalid' }]);
    assert.equal(moved.board, apart);
    // Across pages it is no loop: the section named is not on this page, so the set stays.
    const far = parsed(board([page('p1', [{ id: 's1', type: 'section' }]), page('p2', [{ id: 's2', type: 'section', in: 's1' }])]));
    const named = applyOps(far, [{ op: 'set', id: 's1', props: { in: 's2' } }]);
    assert.deepEqual(named.skipped, []);
    assert.ok(accepted(named.board));
  });

  test('nesting caps through "in": a 4th section level and a 9th group level are skipped as cap, by set, add and move', () => {
    const accepted = (value: BoardFile): boolean => parseBoard(serializeBoard(value)).ok;
    const chain = (type: string, count: number, prefix: string): Record<string, unknown>[] => Array.from({ length: count }, (_, n) => ({ id: `${prefix}${n}`, type, ...(n > 0 ? { in: `${prefix}${n - 1}` } : {}) }));
    // Two chains joined: s0 > s1 above, t0 > t1 below; putting t0 in s1 makes t1 four sections deep.
    const sections = parsed(board([page('p1', [...chain('section', 2, 's'), ...chain('section', 2, 't'), { id: 'k', type: 'sticky', in: 't1' }]), page('p2', [])]));
    const joined = applyOps(sections, [{ op: 'set', id: 't0', props: { in: 's1', x: 5 } }]);
    assert.deepEqual(joined.skipped, [{ index: 0, op: 'set', id: 't0', reason: 'cap' }]);
    assert.equal(joined.board, sections);
    assert.ok(accepted(joined.board));
    // Three deep is fine: t1 alone goes into s1.
    const three = applyOps(sections, [{ op: 'set', id: 't1', props: { in: 's1' } }]);
    assert.deepEqual(three.skipped, []);
    assert.ok(accepted(three.board));
    // A sticky never deepens anything; a sticky in a full chain is fine.
    assert.deepEqual(applyOps(three.board, [{ op: 'set', id: 'k', props: { in: 't1' } }]).skipped, []);
    // Groups: eight deep is the cap, a ninth level is refused from above and from below.
    const groups = parsed(board([page('p1', [...chain('group', 8, 'g'), { id: 'h', type: 'group' }]), page('p2', [])]));
    assert.deepEqual(applyOps(groups, [{ op: 'set', id: 'h', props: { in: 'g7' } }]).skipped, [{ index: 0, op: 'set', id: 'h', reason: 'cap' }]);
    assert.deepEqual(applyOps(groups, [{ op: 'set', id: 'g0', props: { in: 'h' } }]).skipped, [{ index: 0, op: 'set', id: 'g0', reason: 'cap' }]);
    assert.ok(accepted(applyOps(groups, [{ op: 'set', id: 'h', props: { in: 'g6' } }]).board), 'a sibling at the eighth level is fine');
    // Sections and groups count apart: a group under three sections is fine.
    assert.deepEqual(applyOps(three.board, [{ op: 'add', page: 'p1', item: { id: 'gg', type: 'group', in: 't1' } }]).skipped, []);
    // An add: above (in a full chain) and below (sections already waiting for it).
    const added = applyOps(three.board, [{ op: 'add', page: 'p1', item: { id: 'n', type: 'section', in: 't1' } }]);
    assert.deepEqual(added.skipped, [{ index: 0, op: 'add', id: 'n', reason: 'cap' }]);
    const waiting = parsed(board([page('p1', [{ id: 'a', type: 'section', in: 'late' }, { id: 'b', type: 'section', in: 'a' }, { id: 'c', type: 'section', in: 'b' }])]));
    assert.deepEqual(applyOps(waiting, [{ op: 'add', page: 'p1', item: { id: 'late', type: 'section' } }]).skipped, [{ index: 0, op: 'add', id: 'late', reason: 'cap' }]);
    assert.deepEqual(applyOps(waiting, [{ op: 'add', page: 'p1', item: { id: 'late', type: 'group' } }]).skipped, [], 'a group above sections adds no section level');
    // A move between pages: the chain it lands next to counts.
    const apart = parsed(board([page('p1', [...chain('section', 2, 's'), { id: 't0', type: 'section', in: 's1' }]), page('p2', [{ id: 't1', type: 'section', in: 't0' }, { id: 't2', type: 'section', in: 't1' }])]));
    assert.ok(accepted(apart));
    const moved = applyOps(apart, [{ op: 'move-to-page', id: 't1', page: 'p1' }]);
    assert.deepEqual(moved.skipped, [{ index: 0, op: 'move-to-page', id: 't1', reason: 'cap' }]);
    assert.equal(moved.board, apart);
  });

  test('caps: the item cap, map depth', () => {
    const full = parsed(board([page('p', Array.from({ length: BOARD_ITEMS_MAX }, (_, n) => ({ id: `s${n}`, type: 'sticky' })))]));
    assert.equal(applyOps(full, [{ op: 'add', page: 'p', item: { id: 'one-more', type: 'sticky' } }]).skipped[0]?.reason, 'cap');
    let deep: Record<string, unknown> = { id: 'leaf', text: 'x' };
    for (let n = 0; n < BOARD_MAP_DEPTH_MAX - 1; n += 1) deep = { id: `d${n}`, text: 'x', children: [deep] };
    const map = parsed(board([page('p', [{ id: 'm', type: 'mindmap', root: deep }])]));
    assert.equal(applyOps(map, [{ op: 'topic-add', map: 'm', parent: 'leaf', index: 0, topic: { id: 'z', text: 'x' } }]).skipped[0]?.reason, 'cap');
  });

  test('prototype-named ids work like any other', () => {
    const start = parsed(board([page('__proto__', [{ id: 'constructor', type: 'sticky' }])]));
    const done = applyOps(start, [
      { op: 'set', id: 'constructor', props: { x: 1 } },
      { op: 'add', page: '__proto__', item: { id: 'toString', type: 'sticky' } },
    ]);
    assert.deepEqual(done.skipped, []);
    assert.equal(done.board.pages[0]?.items.length, 2);
    assert.deepEqual(boardIds(done.board), new Set(['__proto__', 'constructor', 'toString']));
  });

  test('the input board is never mutated', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const start = deepFreeze(parsed(randomBoard(seed)));
      const before = serializeBoard(start);
      applyOps(start, randomOps(start, seed, 30));
      assert.equal(serializeBoard(start), before);
    }
  });
});

describe('applyOps: properties over seeded sequences', () => {
  test('applyOps(applyOps(b, ops), invertOps(b, ops)) equals b', () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const start = parsed(randomBoard(seed));
      const ops = randomOps(start, seed * 7, 25);
      const done = applyOps(start, ops);
      const undone = applyOps(done.board, invertOps(start, ops));
      assert.deepEqual(undone.skipped, [], `seed ${seed}`);
      assert.deepEqual(undone.board, start, `seed ${seed}`);
    }
  });

  test('every result is a valid board, and applyWithInverse agrees with invertOps', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const start = parsed(randomBoard(seed));
      const ops = randomOps(start, seed * 13, 25);
      const both = applyWithInverse(start, ops);
      assert.deepEqual(both.board, applyOps(start, ops).board);
      assert.deepEqual(both.inverse, invertOps(start, ops));
      const result = parseBoard(serializeBoard(both.board));
      assert.ok(result.ok, `seed ${seed}: ${result.ok ? '' : result.fatal.message}`);
    }
  });

  test('replaying an applied sequence changes nothing except row inserts', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const start = parsed(randomBoard(seed));
      const ops = randomOps(start, seed * 3, 20).filter((op) => op.op !== 'rows' && op.op !== 'cols' && op.op !== 'z' && op.op !== 'move-to-page' && op.op !== 'page-move');
      const once = applyOps(start, ops).board;
      // Each op alone is idempotent against its own result.
      let board = start;
      for (const op of ops) {
        const after = applyOps(board, [op]).board;
        assert.deepEqual(applyOps(after, [op]).board, after, `seed ${seed} ${op.op}`);
        board = after;
      }
      assert.deepEqual(board, once);
    }
  });
});

describe('helpers', () => {
  test('freeId', () => {
    const taken = new Set(['st_1', 'st_1_2', 'st']);
    assert.equal(freeId('st_1', (id) => taken.has(id)), 'st_2');
    assert.equal(freeId('fresh', (id) => taken.has(id)), 'fresh');
    const long = 'x'.repeat(64);
    const id = freeId(long, (candidate) => candidate === long.slice(0, 56));
    assert.ok(id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(id));
  });

  test('withProps builds objects without assigning keys', () => {
    const next = withProps({ a: 1 } as Record<string, unknown>, JSON.parse('{"__proto__":{"polluted":true},"b":2}') as Record<string, unknown>);
    assert.ok(Object.hasOwn(next, '__proto__'));
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(Object.getPrototypeOf(next), Object.prototype);
  });

  test('opEntities and findTopic', () => {
    assert.deepEqual(opEntities({ op: 'topic-set', map: 'm', id: 't', props: { text: 'x' } }), ['topic:m/t']);
    assert.deepEqual(opEntities({ op: 'page-remove', id: 'p' }), ['page:p']);
    assert.deepEqual(opEntities({ op: 'board-set', props: { style: null } }), ['board']);
    const map = fixture().pages[0]?.items[2] as unknown as { root: unknown };
    const place = findTopic(map.root, 't11');
    assert.equal(place?.depth, 3);
    assert.equal(place?.parent?.id, 't1');
  });
});
