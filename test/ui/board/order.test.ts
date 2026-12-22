import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import {
  NOTHING_BEHIND_SENTENCE,
  NOTHING_IN_FRONT_SENTENCE,
  ORDER_ENTRIES,
  lockedSentence,
  orderKey,
  orderPlan,
  orderedSentence,
  type OrderKeyInput,
  type OrderMove,
} from '../../../src/ui/model/board/order.ts';

type Spec = { id: string; type?: string; x?: number; y?: number; w?: number; h?: number; in?: string; lock?: boolean; from?: unknown; to?: unknown };

const pageOf = (items: Spec[]): BoardPage => ({ id: 'p1', title: 'Page', items: items.map((spec) => ({ type: 'sticky', x: 0, y: 0, w: 100, h: 100, ...spec }) as unknown as BoardItem) }) as BoardPage;

const boxesOf = (page: BoardPage): Map<string, { x: number; y: number; w: number; h: number }> =>
  new Map(page.items.filter((it) => it.type !== 'group').map((it) => [it.id, { x: it.x as number, y: it.y as number, w: it.w as number, h: it.h as number }]));

const ids = (page: BoardPage): string[] => page.items.map((it) => it.id);

/** Runs a move through the real `z` op and gives the order the page ends in. */
const after = (page: BoardPage, picked: string[], move: OrderMove): string[] | string => {
  const plan = orderPlan(page, picked, move, boxesOf(page));
  if (!plan.ok) return plan.message;
  assert.ok(plan.ops.every((op) => op.op === 'z'), 'every op is a plain z');
  const result = applyOps({ version: 1, pages: [page] } as unknown as BoardFile, plan.ops);
  assert.equal(result.skipped.length, 0);
  return ids(result.board.pages[0] as BoardPage);
};

// Four notes stacked over each other, and one far away.
const stack = (): BoardPage => pageOf([{ id: 'a' }, { id: 'far', x: 900 }, { id: 'b', x: 10 }, { id: 'c', x: 20 }, { id: 'd', x: 30 }]);

describe('the four moves', () => {
  test('front and back go to the ends', () => {
    assert.deepEqual(after(stack(), ['b'], 'front'), ['a', 'far', 'c', 'd', 'b']);
    assert.deepEqual(after(stack(), ['c'], 'back'), ['c', 'a', 'far', 'b', 'd']);
  });

  test('forward and backward step past the next item that overlaps, not the next in the array', () => {
    assert.deepEqual(after(stack(), ['a'], 'forward'), ['far', 'b', 'a', 'c', 'd']);
    assert.deepEqual(after(stack(), ['b'], 'backward'), ['b', 'a', 'far', 'c', 'd']);
  });

  test('nothing overlapping says so and plans nothing', () => {
    assert.equal(after(stack(), ['far'], 'forward'), NOTHING_IN_FRONT_SENTENCE);
    assert.equal(after(stack(), ['far'], 'backward'), NOTHING_BEHIND_SENTENCE);
  });

  test('already at the end says so', () => {
    assert.equal(after(stack(), ['d'], 'front'), NOTHING_IN_FRONT_SENTENCE);
    assert.equal(after(stack(), ['a'], 'back'), NOTHING_BEHIND_SENTENCE);
    assert.equal(after(stack(), ['d'], 'forward'), NOTHING_IN_FRONT_SENTENCE);
    assert.equal(after(stack(), ['a'], 'backward'), NOTHING_BEHIND_SENTENCE);
  });

  test('touching edges is not overlapping', () => {
    const page = pageOf([{ id: 'a' }, { id: 'b', x: 100 }]);
    assert.equal(after(page, ['a'], 'forward'), NOTHING_IN_FRONT_SENTENCE);
  });

  test('several picked items keep their order among themselves', () => {
    assert.deepEqual(after(stack(), ['c', 'a'], 'front'), ['far', 'b', 'd', 'a', 'c']);
    assert.deepEqual(after(stack(), ['d', 'b'], 'back'), ['b', 'd', 'a', 'far', 'c']);
    assert.deepEqual(after(stack(), ['a', 'b'], 'forward'), ['far', 'c', 'a', 'b', 'd']);
    assert.deepEqual(after(stack(), ['c', 'd'], 'backward'), ['a', 'far', 'c', 'd', 'b']);
  });

  test('the count is of the picked items, and ops leave out items already in place', () => {
    const plan = orderPlan(stack(), ['c', 'd', 'a'], 'front', boxesOf(stack()));
    assert.ok(plan.ok);
    assert.equal(plan.ok && plan.moved, 3);
    assert.equal(plan.ok && plan.ops.length, 1);
  });

  test('ids that are gone, and an empty selection, plan nothing', () => {
    assert.equal(after(stack(), ['nope'], 'front'), 'Nothing is selected.');
    assert.equal(after(stack(), [], 'back'), 'Nothing is selected.');
  });
});

// A section with two notes, a second section over it, and loose notes. The array is deliberately interleaved.
const sections = (): BoardPage =>
  pageOf([
    { id: 'under', x: 0, y: 0 },
    { id: 'sec', type: 'section', x: 0, y: 0, w: 500, h: 400 },
    { id: 'm1', in: 'sec', x: 20, y: 60 },
    { id: 'other', type: 'section', x: 300, y: 0, w: 500, h: 400 },
    { id: 'm2', in: 'sec', x: 60, y: 90 },
    { id: 'o1', in: 'other', x: 600, y: 60 },
    { id: 'link', type: 'connector', from: { item: 'm1' }, to: { item: 'm2' }, x: 40, y: 80, w: 60, h: 40 },
  ]);

describe('sections and groups', () => {
  test('a section brought to front brings its contents and the connectors on them, in the same order', () => {
    assert.deepEqual(after(sections(), ['sec'], 'front'), ['under', 'other', 'o1', 'sec', 'm1', 'm2', 'link']);
    assert.deepEqual(after(sections(), ['sec'], 'forward'), ['under', 'other', 'o1', 'sec', 'm1', 'm2', 'link']);
  });

  test('a section sent to back stays in one piece, contents above its fill', () => {
    assert.deepEqual(after(sections(), ['sec'], 'back'), ['sec', 'm1', 'm2', 'under', 'other', 'o1', 'link']);
  });

  test('an item in a section sent to back stays above the section', () => {
    const order = after(sections(), ['m2'], 'back') as string[];
    assert.ok(order.indexOf('m2') > order.indexOf('sec'));
    assert.ok(order.indexOf('m2') < order.indexOf('m1'));
    assert.equal(after(sections(), ['m1'], 'back'), NOTHING_BEHIND_SENTENCE);
    assert.equal(after(sections(), ['m1'], 'backward'), NOTHING_BEHIND_SENTENCE);
  });

  test('an item in a section only moves among its section, and a picked member of a picked section counts once', () => {
    const order = after(sections(), ['m1'], 'front') as string[];
    assert.ok(order.indexOf('m1') > order.indexOf('m2'));
    assert.ok(order.indexOf('m1') < order.indexOf('o1'));
    assert.deepEqual(after(sections(), ['sec', 'm1'], 'front'), after(sections(), ['sec'], 'front'));
  });

  test('an item the agent left under its own section is brought above it', () => {
    const page = pageOf([{ id: 'm', in: 's' }, { id: 's', type: 'section', w: 500, h: 400 }]);
    assert.deepEqual(after(page, ['m'], 'back'), ['s', 'm']);
    assert.deepEqual(after(page, ['m'], 'front'), ['s', 'm']);
  });

  test('a connector sent to back or backward never goes under the section its ends are in', () => {
    const order = after(sections(), ['link'], 'back') as string[];
    assert.ok(order.indexOf('link') > order.indexOf('sec'));
    let page = sections();
    for (let press = 0; press < 6; press += 1) {
      const plan = orderPlan(page, ['link'], 'backward', boxesOf(page));
      if (!plan.ok) break;
      page = applyOps({ version: 1, pages: [page] } as unknown as BoardFile, plan.ops).board.pages[0] as BoardPage;
    }
    assert.ok(ids(page).indexOf('link') > ids(page).indexOf('sec'));
  });

  test('a group moves as one, and draws nothing of its own to step past', () => {
    const page = pageOf([{ id: 'g1', in: 'g' }, { id: 'x', x: 50 }, { id: 'g2', in: 'g', x: 400 }, { id: 'g', type: 'group' }, { id: 'y', x: 420 }]);
    assert.deepEqual(after(page, ['g'], 'front'), ['x', 'y', 'g1', 'g2', 'g']);
    assert.deepEqual(after(page, ['g'], 'forward'), ['x', 'g1', 'g2', 'g', 'y']);
    assert.deepEqual(after(page, ['x'], 'backward'), ['x', 'g1', 'g2', 'g', 'y']);
  });

  test('an `in` loop does not hang', () => {
    const page = pageOf([{ id: 'a', type: 'group', in: 'b' }, { id: 'b', type: 'group', in: 'a' }, { id: 'c' }]);
    assert.ok(orderPlan(page, ['a'], 'front', boxesOf(page)));
  });
});

describe('locked items', () => {
  const page = (): BoardPage => pageOf([{ id: 'a' }, { id: 'l', lock: true }, { id: 'b' }]);

  test('do not move, and others may pass them', () => {
    assert.deepEqual(after(page(), ['a'], 'forward'), ['l', 'a', 'b']);
    assert.deepEqual(after(page(), ['a', 'l'], 'front'), ['l', 'b', 'a']);
  });

  test('all locked says why', () => {
    assert.equal(after(page(), ['l'], 'front'), lockedSentence(1));
    assert.notEqual(lockedSentence(1), lockedSentence(2));
  });
});

describe('keys', () => {
  const input = (more: Partial<OrderKeyInput>): OrderKeyInput => ({ key: ']', code: 'BracketRight', ctrl: false, meta: false, alt: false, shift: false, mac: false, typing: false, composing: false, ...more });

  test('] front, [ back, with Ctrl or Cmd one step', () => {
    assert.equal(orderKey(input({})), 'front');
    assert.equal(orderKey(input({ key: '[', code: 'BracketLeft' })), 'back');
    assert.equal(orderKey(input({ ctrl: true })), 'forward');
    assert.equal(orderKey(input({ key: '[', code: 'BracketLeft', meta: true, mac: true })), 'backward');
    assert.equal(orderKey(input({ meta: true })), null);
    assert.equal(orderKey(input({ ctrl: true, mac: true })), null);
  });

  test('a layout that types the bracket with AltGr or Option still works', () => {
    assert.equal(orderKey(input({ code: 'Digit9', ctrl: true, alt: true })), 'front');
    assert.equal(orderKey(input({ key: '[', code: 'Digit5', alt: true, mac: true })), 'back');
  });

  test('the key position counts on a layout that types something else there', () => {
    assert.equal(orderKey(input({ key: 'ъ' })), 'front');
    assert.equal(orderKey(input({ key: 'х', code: 'BracketLeft', ctrl: true })), 'backward');
  });

  test('zoom keys on that position, Shift and Alt are left alone', () => {
    assert.equal(orderKey(input({ key: '+', ctrl: true })), null);
    assert.equal(orderKey(input({ key: '}', shift: true })), null);
    assert.equal(orderKey(input({ key: '‘', alt: true })), null);
    assert.equal(orderKey(input({ key: 'a', code: 'KeyA' })), null);
  });

  test('typing and composing: brackets are text', () => {
    assert.equal(orderKey(input({ typing: true })), null);
    assert.equal(orderKey(input({ composing: true })), null);
  });
});

test('the menu has the four moves with their keys, and each has a plain sentence', () => {
  assert.deepEqual(ORDER_ENTRIES.map((e) => [e.move, e.label]), [['front', 'Bring to front'], ['forward', 'Bring forward'], ['backward', 'Send backward'], ['back', 'Send to back']]);
  assert.equal(orderedSentence('front', 1), 'Brought to the front.');
  assert.equal(orderedSentence('back', 3), 'Sent 3 items to the back.');
  assert.equal(orderedSentence('forward', 1), 'Brought forward.');
  assert.equal(orderedSentence('backward', 2), 'Sent 2 items backward.');
});
