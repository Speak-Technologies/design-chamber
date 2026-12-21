import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { BoardItem } from '../../../src/shared/board/schema.ts';
import {
  ARRANGE_ENTRIES,
  LOCKED_SENTENCE,
  MIND_MAP_SENTENCE,
  NEED_THREE_SENTENCE,
  NEED_TIDY_SENTENCE,
  NEED_TWO_SENTENCE,
  alignMoves,
  arrangeForKey,
  arrangePlan,
  arrangeReason,
  arrangedSentence,
  distributeMoves,
  unitsOf,
  type ArrangeUnit,
} from '../../../src/ui/model/board/align.ts';
import { TIDY_GAP, tidyColumns, tidyMoves } from '../../../src/ui/model/board/tidy.ts';
import { board, item, line } from './helpers.ts';

const unit = (id: string, x: number, y: number, w = 100, h = 100): ArrangeUnit => ({ id, box: { x, y, w, h }, ids: [id] });

const rawOf = (items: { id: string; type?: string; x?: number; y?: number; w?: number; h?: number; in?: string }[]): Map<string, BoardItem> =>
  new Map(items.map((it) => [it.id, { type: 'sticky', ...it } as BoardItem]));

describe('align (spec: Align left, centre, right, top, middle, bottom)', () => {
  const units = [unit('a', 0, 0, 100, 100), unit('b', 300, 40, 50, 200), unit('c', 120, 400, 160, 60)];

  test('left, centre and right use the edges of the whole selection', () => {
    assert.deepEqual([...alignMoves(units, 'left')], [['b', { dx: -300, dy: 0 }], ['c', { dx: -120, dy: 0 }]]);
    assert.deepEqual([...alignMoves(units, 'right')], [['a', { dx: 250, dy: 0 }], ['c', { dx: 70, dy: 0 }]]);
    // The middle of the span is 175: a is centred from 50 to 175, b from 325 to 175, c from 200 to 175.
    assert.deepEqual([...alignMoves(units, 'center')], [['a', { dx: 125, dy: 0 }], ['b', { dx: -150, dy: 0 }], ['c', { dx: -25, dy: 0 }]]);
  });

  test('top, middle and bottom do the same down the page', () => {
    assert.deepEqual([...alignMoves(units, 'top')], [['b', { dx: 0, dy: -40 }], ['c', { dx: 0, dy: -400 }]]);
    assert.deepEqual([...alignMoves(units, 'bottom')], [['a', { dx: 0, dy: 360 }], ['b', { dx: 0, dy: 220 }]]);
    assert.deepEqual([...alignMoves(units, 'middle')], [['a', { dx: 0, dy: 180 }], ['b', { dx: 0, dy: 90 }], ['c', { dx: 0, dy: -200 }]]);
  });

  test('one item, or items already in line, move nothing', () => {
    assert.equal(alignMoves([unit('a', 0, 0)], 'left').size, 0);
    assert.equal(alignMoves([unit('a', 5, 0), unit('b', 5, 300)], 'left').size, 0);
  });
});

describe('distribute (spec: horizontally and vertically)', () => {
  test('the first and last stay, the gaps between all become equal', () => {
    const moves = distributeMoves([unit('a', 0, 0, 100), unit('b', 150, 0, 40), unit('c', 260, 0, 100), unit('d', 700, 0, 100)], 'x');
    // Span 0 to 800, widths 340, so three gaps of 153.33...
    const gap = (800 - 340) / 3;
    assert.deepEqual([...moves.keys()].sort(), ['b', 'c']);
    assert.equal(moves.get('b')?.dx, Math.round((100 + gap - 150) * 100) / 100);
    assert.equal(moves.get('c')?.dx, Math.round((100 + gap + 40 + gap - 260) * 100) / 100);
    assert.equal(moves.get('b')?.dy, 0);
  });

  test('it goes by where each one starts, whatever order they were selected in', () => {
    const moves = distributeMoves([unit('c', 600, 0), unit('a', 0, 0), unit('b', 100, 0)], 'x');
    assert.equal(moves.get('b')?.dx, 200);
    assert.equal(moves.has('a'), false);
    assert.equal(moves.has('c'), false);
  });

  test('vertically it moves down the page only', () => {
    const moves = distributeMoves([unit('a', 0, 0), unit('b', 0, 10), unit('c', 0, 500)], 'y');
    assert.deepEqual(moves.get('b'), { dx: 0, dy: 240 });
  });

  test('overlapping items are spread with a negative gap rather than refused', () => {
    const moves = distributeMoves([unit('a', 0, 0, 200), unit('b', 10, 0, 200), unit('c', 100, 0, 200)], 'x');
    assert.ok(moves.has('b') || moves.has('c'));
  });

  test('fewer than three items move nothing', () => {
    assert.equal(distributeMoves([unit('a', 0, 0), unit('b', 500, 0)], 'x').size, 0);
  });
});

describe('tidy up (spec: a neat grid with even gaps, reading order kept)', () => {
  const scattered = [unit('n1', 60, 90, 200, 200), unit('n2', 380, 40, 200, 200), unit('n3', 700, 170, 200, 200), unit('n4', 150, 420, 200, 200), unit('n5', 520, 380, 200, 200), unit('n6', 860, 470, 200, 200)];

  const place = (units: ArrangeUnit[]): Map<string, { x: number; y: number }> => {
    const moves = tidyMoves(units.map((u) => ({ id: u.id, box: u.box })));
    return new Map(units.map((u) => [u.id, { x: u.box.x + (moves.get(u.id)?.dx ?? 0), y: u.box.y + (moves.get(u.id)?.dy ?? 0) }]));
  };

  test('six notes make a grid with the same gap between every column and row', () => {
    const at = place(scattered);
    const xs = [...new Set([...at.values()].map((p) => p.x))].sort((a, b) => a - b);
    const ys = [...new Set([...at.values()].map((p) => p.y))].sort((a, b) => a - b);
    assert.ok(xs.length >= 2 && ys.length >= 2);
    for (let i = 1; i < xs.length; i += 1) assert.equal((xs[i] ?? 0) - (xs[i - 1] ?? 0), 200 + TIDY_GAP);
    for (let i = 1; i < ys.length; i += 1) assert.equal((ys[i] ?? 0) - (ys[i - 1] ?? 0), 200 + TIDY_GAP);
    assert.equal(xs.length * ys.length >= 6, true);
    // The gap is 24 board units: written out, so a change to it is a decision, not an accident.
    assert.equal(TIDY_GAP, 24);
    assert.equal((xs[1] ?? 0) - (xs[0] ?? 0), 224);
  });

  test('the grid keeps the top left corner the selection had', () => {
    const at = place(scattered);
    assert.equal(Math.min(...[...at.values()].map((p) => p.x)), 60);
    assert.equal(Math.min(...[...at.values()].map((p) => p.y)), 40);
  });

  test('reading order is kept: rows from the top, left to right, whatever order they were selected in', () => {
    const at = place([...scattered].reverse());
    const cols = tidyColumns(scattered.map((u) => u.box));
    const order = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'];
    // n2 (y 40) and n1 (y 90) share a row because n1's top is above n2's middle, and read n1 then n2 left to right;
    // n3 starts the next row; n4, n5 and n6 sit level enough to be one row, read left to right.
    const sortedByCell = [...at.entries()].sort((a, b) => a[1].y - b[1].y || a[1].x - b[1].x).map(([id]) => id);
    assert.deepEqual(sortedByCell, order);
    assert.ok(cols >= 2 && cols <= 4);
  });

  test('ten notes make a landscape grid, not one long line or one tall column', () => {
    const ten = Array.from({ length: 10 }, (_, i) => unit(`t${i}`, i * 5, (i * 37) % 11, 200, 200).box);
    const cols = tidyColumns(ten);
    assert.ok(cols > 1 && cols < 10, `columns ${cols}`);
    const rows = Math.ceil(10 / cols);
    const w = cols * 200 + (cols - 1) * TIDY_GAP;
    const h = rows * 200 + (rows - 1) * TIDY_GAP;
    assert.ok(w / h > 0.9 && w / h < 2.6, `shape ${w} x ${h}`);
  });

  test('a smaller item sits in the middle of its cell', () => {
    const at = place([unit('big', 0, 0, 200, 200), unit('small', 400, 0, 100, 100)]);
    assert.equal(at.get('big')?.x, 0);
    // Its own column is as wide as it is, so it only needs centring up and down: 50 down in a row 200 tall.
    assert.equal(at.get('small')?.x, 200 + TIDY_GAP);
    assert.equal(at.get('small')?.y, 50);
  });

  test('one item moves nothing; a grid already tidy moves nothing', () => {
    assert.equal(tidyMoves([{ id: 'a', box: { x: 0, y: 0, w: 10, h: 10 } }]).size, 0);
    const first = place(scattered);
    const again = [...first.entries()].map(([id, p]) => unit(id, p.x, p.y, 200, 200));
    assert.equal(tidyMoves(again.map((u) => ({ id: u.id, box: u.box }))).size, 0);
  });

  test('200 items are laid out in well under a frame budget', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ id: `m${i}`, box: { x: (i * 53) % 4000, y: (i * 97) % 3000, w: 200, h: 200 } }));
    const t = performance.now();
    const moves = tidyMoves(many);
    assert.ok(performance.now() - t < 100);
    assert.ok(moves.size > 100);
  });
});

describe('the plan: one list of operations, one undo step', () => {
  const sticky = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, x, y, w: 100, h: 100, ...extra });

  test('align left makes one `set` per item that moves, with its x only', () => {
    const items = [item({ id: 'a', x: 0, y: 0 }), item({ id: 'b', x: 300, y: 50 }), item({ id: 'c', x: 40, y: 300 })];
    const { table } = board(items);
    const raw = rawOf([sticky('a', 0, 0), sticky('b', 300, 50), sticky('c', 40, 300)]);
    const plan = arrangePlan(table, raw, ['a', 'b', 'c'], 'align-left');
    assert.ok(plan.ok);
    if (!plan.ok) return;
    assert.deepEqual(plan.ops, [
      { op: 'set', id: 'b', props: { x: 0 } },
      { op: 'set', id: 'c', props: { x: 0 } },
    ]);
    assert.equal(plan.moved, 2);
    assert.equal(plan.label, 'Align left');
  });

  test('a section takes what it holds along, and a member selected with it is not moved twice', () => {
    const items = [item({ id: 'sec', type: 'section', x: 0, y: 0, w: 400, h: 300 }), item({ id: 'in1', x: 20, y: 40, parent: 'sec' }), item({ id: 'out', x: 600, y: 0 })];
    const { table } = board(items);
    const raw = rawOf([{ id: 'sec', type: 'section', x: 0, y: 0, w: 400, h: 300 }, sticky('in1', 20, 40, { in: 'sec' }), sticky('out', 600, 0)]);
    const plan = arrangePlan(table, raw, ['sec', 'in1', 'out'], 'align-right');
    assert.ok(plan.ok);
    if (!plan.ok) return;
    // The span ends at 700. The section's right edge is 400, so it and its note move 300; `out` is already there.
    assert.deepEqual(
      plan.ops.map((op) => (op.op === 'set' ? [op.id, op.props.x] : null)),
      [['sec', 300], ['in1', 320]],
    );
    assert.equal(unitsOf(table, ['sec', 'in1', 'out']).units.length, 2);
  });

  test('an item moved out of its section leaves it, and one moved in joins it (as a drag does)', () => {
    const items = [item({ id: 'sec', type: 'section', x: 0, y: 0, w: 300, h: 300 }), item({ id: 'a', x: 50, y: 50, parent: 'sec' }), item({ id: 'b', x: 700, y: 50 })];
    const { table } = board(items);
    const raw = rawOf([{ id: 'sec', type: 'section', x: 0, y: 0, w: 300, h: 300 }, sticky('a', 50, 50, { in: 'sec' }), sticky('b', 700, 50)]);
    const out = arrangePlan(table, raw, ['a', 'b'], 'align-right');
    assert.ok(out.ok);
    if (out.ok) assert.deepEqual(out.ops.find((op) => op.op === 'set' && op.id === 'a'), { op: 'set', id: 'a', props: { x: 700, in: null } });
    const inn = arrangePlan(table, raw, ['a', 'b'], 'align-left');
    assert.ok(inn.ok);
    if (inn.ok) assert.deepEqual(inn.ops.find((op) => op.op === 'set' && op.id === 'b'), { op: 'set', id: 'b', props: { x: 50, in: 'sec' } });
  });

  test('connectors stay put (attached ones follow their items), and are not counted', () => {
    const items = [item({ id: 'a', x: 0, y: 0 }), item({ id: 'b', x: 300, y: 50 }), line('c1', [{ x: 100, y: 50 }, { x: 300, y: 100 }], ['a', 'b'])];
    const { table } = board(items);
    const raw = rawOf([sticky('a', 0, 0), sticky('b', 300, 50), { id: 'c1', type: 'connector' }]);
    assert.equal(unitsOf(table, ['a', 'b', 'c1']).units.length, 2);
    const plan = arrangePlan(table, raw, ['a', 'b', 'c1'], 'align-top');
    assert.ok(plan.ok);
    if (plan.ok) assert.deepEqual(plan.ops.map((op) => (op.op === 'set' ? op.id : '')), ['b']);
  });

  test('a rotated item is lined up by the box around it', () => {
    const turned = item({ id: 'r', x: 100, y: 100, w: 200, h: 100, rotation: 90 });
    const { table } = board([item({ id: 'a', x: 0, y: 0 }), turned]);
    // The turned box is 100 wide and 200 tall, centred at (200, 150): its box starts at x 150.
    const raw = rawOf([sticky('a', 0, 0), { id: 'r', x: 100, y: 100, w: 200, h: 100 }]);
    const plan = arrangePlan(table, raw, ['a', 'r'], 'align-left');
    assert.ok(plan.ok);
    if (plan.ok) assert.deepEqual(plan.ops, [{ op: 'set', id: 'r', props: { x: -50 } }]);
  });

  test('the plan says nothing moved when the items were already in line', () => {
    const { table } = board([item({ id: 'a', x: 0, y: 0 }), item({ id: 'b', x: 0, y: 300 })]);
    const plan = arrangePlan(table, rawOf([sticky('a', 0, 0), sticky('b', 0, 300)]), ['a', 'b'], 'align-left');
    assert.ok(plan.ok);
    if (plan.ok) {
      assert.deepEqual(plan.ops, []);
      assert.equal(plan.moved, 0);
    }
    assert.equal(arrangedSentence('align-left', 0), 'Already lined up. Nothing moved.');
  });

  test('tidy on one section arranges what it holds', () => {
    const items = [item({ id: 'sec', type: 'section', x: 0, y: 0, w: 900, h: 600 }), item({ id: 'a', x: 500, y: 300, parent: 'sec' }), item({ id: 'b', x: 20, y: 40, parent: 'sec' }), item({ id: 'c', x: 300, y: 50, parent: 'sec' })];
    const { table } = board(items);
    const raw = rawOf([{ id: 'sec', type: 'section', x: 0, y: 0, w: 900, h: 600 }, sticky('a', 500, 300, { in: 'sec' }), sticky('b', 20, 40, { in: 'sec' }), sticky('c', 300, 50, { in: 'sec' })]);
    const plan = arrangePlan(table, raw, ['sec'], 'tidy');
    assert.ok(plan.ok);
    if (plan.ok) assert.ok(plan.moved >= 1 && plan.ops.every((op) => op.op === 'set' && op.id !== 'sec'));
  });
});

describe('what the selection allows, and the sentence when it does not', () => {
  const sticky = (id: string, x: number, y: number, extra: Partial<Parameters<typeof item>[0]> = {}) => item({ id, x, y, ...extra });

  test('a locked item, or a locked item inside a moved section, refuses every entry with the one sentence', () => {
    const { table } = board([sticky('a', 0, 0), sticky('b', 300, 0, { locked: true }), sticky('c', 600, 0), item({ id: 'sec', type: 'section', x: 0, y: 400, w: 300, h: 300 }), sticky('d', 20, 420, { parent: 'sec', locked: true })]);
    for (const entry of ARRANGE_ENTRIES) assert.equal(arrangeReason(table, ['a', 'b', 'c'], entry.kind), LOCKED_SENTENCE, entry.kind);
    assert.equal(arrangeReason(table, ['a', 'sec'], 'align-left'), LOCKED_SENTENCE);
    assert.equal(arrangeReason(table, ['a', 'c'], 'align-left'), null);
  });

  test('too few items say how many are needed', () => {
    const { table } = board([sticky('a', 0, 0), sticky('b', 300, 0), sticky('c', 600, 0)]);
    assert.equal(arrangeReason(table, ['a'], 'align-top'), NEED_TWO_SENTENCE);
    assert.equal(arrangeReason(table, [], 'align-top'), NEED_TWO_SENTENCE);
    assert.equal(arrangeReason(table, ['a', 'b'], 'distribute-x'), NEED_THREE_SENTENCE);
    assert.equal(arrangeReason(table, ['a', 'b', 'c'], 'distribute-x'), null);
    assert.equal(arrangeReason(table, ['a'], 'tidy'), NEED_TIDY_SENTENCE);
  });

  test('a mind map alone points to its own Tidy up', () => {
    const { table } = board([item({ id: 'mm', type: 'mindmap', x: 0, y: 0, w: 400, h: 300 })]);
    assert.equal(arrangeReason(table, ['mm'], 'tidy'), MIND_MAP_SENTENCE);
  });

  test('keys: Alt+A left, D right, W top, S bottom, H and V the centres', () => {
    assert.equal(arrangeForKey('a'), 'align-left');
    assert.equal(arrangeForKey('D'), 'align-right');
    assert.equal(arrangeForKey('w'), 'align-top');
    assert.equal(arrangeForKey('s'), 'align-bottom');
    assert.equal(arrangeForKey('h'), 'align-center');
    assert.equal(arrangeForKey('v'), 'align-middle');
    assert.equal(arrangeForKey('x'), null);
  });

  test('the sentences count in plain words', () => {
    assert.equal(arrangedSentence('align-left', 1), 'Aligned 1 item to the left.');
    assert.equal(arrangedSentence('tidy', 5), 'Tidied 5 items into a grid.');
    assert.equal(arrangedSentence('distribute-x', 3), 'Spaced 3 items evenly across.');
  });
});
