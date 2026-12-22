// Board pages (src/shared/board/pages.ts): the tree and its repairs, nesting caps, the ops for add, move, reorder and
// delete (run through applyOps), and moving items to another page.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_PAGE_DEPTH_MAX, BOARD_PAGES_MAX } from '../../../src/shared/limits.ts';
import { applyOps, invertOps } from '../../../src/shared/board/ops.ts';
import {
  addPageOps,
  canNestPage,
  isWithinPage,
  LAST_PAGE_SENTENCE,
  movePageOps,
  moveItemsToPageOps,
  PAGE_DEPTH_SENTENCE,
  PAGE_INTO_ITSELF_SENTENCE,
  PAGES_MAX_SENTENCE,
  pageBreadcrumb,
  pageItemCount,
  pageSubtree,
  pageSubtreeHeight,
  pageTree,
  removePageOps,
  reorderPageOps,
} from '../../../src/shared/board/pages.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import { board, int, page, pick, rng } from './helpers.ts';

const menu = (b: BoardFile): string[] => pageTree(b).order;

const family = (): BoardFile =>
  board([
    page('a', [{ id: 'i1', type: 'sticky' }, { id: 'i2', type: 'sticky' }]),
    page('b', [], { parent: 'a' }),
    page('c', [{ id: 'i3', type: 'sticky' }], { parent: 'b' }),
    page('d', []),
    page('e', [], { parent: 'a' }),
  ]);

describe('pageTree', () => {
  test('menu order is a page then the pages inside it, depth and breadcrumb follow', () => {
    const tree = pageTree(family());
    assert.deepEqual(tree.order, ['a', 'b', 'c', 'e', 'd']);
    assert.deepEqual(tree.roots, ['a', 'd']);
    assert.equal(tree.nodes.get('c')?.depth, 3);
    assert.deepEqual(pageBreadcrumb(tree, 'c'), [{ id: 'a', title: 'Page a' }, { id: 'b', title: 'Page b' }, { id: 'c', title: 'Page c' }]);
    assert.deepEqual(pageBreadcrumb(tree, 'nope'), []);
    assert.deepEqual(pageSubtree(tree, 'a'), ['a', 'b', 'c', 'e']);
    assert.equal(pageSubtreeHeight(tree, 'a'), 3);
    assert.equal(pageSubtreeHeight(tree, 'd'), 1);
    assert.equal(pageSubtreeHeight(tree, 'nope'), 0);
    assert.equal(isWithinPage(tree, 'c', 'a'), true);
    assert.equal(isWithinPage(tree, 'a', 'c'), false);
  });

  test('item counts, with and without the pages inside', () => {
    const tree = pageTree(family());
    assert.equal(pageItemCount(tree, 'a'), 2);
    assert.equal(pageItemCount(tree, 'a', true), 3);
    assert.equal(pageItemCount(tree, 'nope', true), 0);
  });

  test('a missing parent, a self parent and a loop are repaired the same way every time', () => {
    const odd = board([page('a', [], { parent: 'b' }), page('b', [], { parent: 'a' }), page('c', [], { parent: 'ghost' }), page('d', [], { parent: 'd' }), page('e', [], { parent: 'b' })]);
    const tree = pageTree(odd);
    assert.deepEqual(tree.roots, ['a', 'c', 'd']);
    assert.deepEqual(tree.order, ['a', 'b', 'e', 'c', 'd']);
    assert.equal(tree.nodes.size, 5);
    assert.deepEqual(pageTree(odd).order, tree.order);
  });

  test('a repeated id counts once and junk pages are ignored', () => {
    const junk = { schema: 'x', pages: [page('a', []), page('a', [{ id: 'z', type: 'sticky' }]), null, 5, { title: 'no id' }, { id: 7 }] } as unknown as BoardFile;
    assert.deepEqual(pageTree(junk).order, ['a']);
    assert.deepEqual(pageTree(null).order, []);
    assert.deepEqual(pageTree({ pages: 'x' }).order, []);
  });
});

describe('nesting rules', () => {
  test('depth cap, into itself, missing', () => {
    const tree = pageTree(family());
    assert.deepEqual(canNestPage(tree, 'd', 'c'), { ok: false, message: PAGE_DEPTH_SENTENCE });
    assert.deepEqual(canNestPage(tree, 'a', 'c'), { ok: false, message: PAGE_INTO_ITSELF_SENTENCE });
    assert.deepEqual(canNestPage(tree, 'a', 'a'), { ok: false, message: PAGE_INTO_ITSELF_SENTENCE });
    assert.equal(canNestPage(tree, 'd', 'b').ok, true);
    assert.equal(canNestPage(tree, 'c', null).ok, true);
    assert.equal(canNestPage(tree, 'a', 'd').ok, false, 'a three-level family under d would be four deep');
    assert.equal(canNestPage(tree, 'nope', null).ok, false);
    assert.equal(BOARD_PAGE_DEPTH_MAX, 3);
  });

  test('a page cannot be added under a third-level page or past the page cap', () => {
    assert.deepEqual(addPageOps(family(), { id: 'n', title: 'N', parent: 'c' }), { ok: false, message: PAGE_DEPTH_SENTENCE });
    const full = board(Array.from({ length: BOARD_PAGES_MAX }, (_, n) => page(`p${n}`, [])));
    assert.deepEqual(addPageOps(full, { id: 'n', title: 'N' }), { ok: false, message: PAGES_MAX_SENTENCE });
    assert.equal(addPageOps(family(), { id: 'n', title: 'x'.repeat(201) }).ok, false);
  });
});

const run = (b: BoardFile, edit: ReturnType<typeof addPageOps>): BoardFile => {
  assert.ok(edit.ok, JSON.stringify(edit));
  if (!edit.ok) return b;
  const result = applyOps(b, edit.ops);
  assert.deepEqual(result.skipped, []);
  return result.board;
};

describe('page ops, applied by the board', () => {
  test('add as the last page of the parent, or at the top', () => {
    const inside = run(family(), addPageOps(family(), { id: 'n', title: 'N', parent: 'd' }));
    assert.deepEqual(menu(inside), ['a', 'b', 'c', 'e', 'd', 'n']);
    assert.equal(pageTree(inside).nodes.get('n')?.parent, 'd');
    const top = run(family(), addPageOps(family(), { id: 'n', title: 'N' }));
    assert.deepEqual(pageTree(top).roots, ['a', 'd', 'n']);
  });

  test('move under another page and back to the top; one Undo restores it', () => {
    const b = family();
    const moved = run(b, movePageOps(b, 'd', 'b'));
    assert.deepEqual(menu(moved), ['a', 'b', 'c', 'd', 'e']);
    const edit = movePageOps(b, 'd', 'b');
    assert.ok(edit.ok);
    if (!edit.ok) return;
    const back = applyOps(moved, invertOps(b, edit.ops)).board;
    assert.deepEqual(menu(back), menu(b));
    const top = run(moved, movePageOps(moved, 'c', null));
    assert.deepEqual(pageTree(top).roots, ['a', 'c']);
    assert.deepEqual(movePageOps(b, 'd', null), { ok: true, ops: [] });
  });

  test('refuses what the board would refuse, with a sentence', () => {
    assert.deepEqual(movePageOps(family(), 'a', 'c'), { ok: false, message: PAGE_INTO_ITSELF_SENTENCE });
    assert.deepEqual(movePageOps(family(), 'd', 'c'), { ok: false, message: PAGE_DEPTH_SENTENCE });
  });

  test('reorder among siblings: up, down, first, last, and nothing to do at the ends', () => {
    const b = board([page('a', []), page('x', [], { parent: 'a' }), page('b', []), page('y', [], { parent: 'a' }), page('c', []), page('z', [], { parent: 'a' })]);
    assert.deepEqual(menu(run(b, reorderPageOps(b, 'c', 'up'))), ['a', 'x', 'y', 'z', 'c', 'b']);
    assert.deepEqual(menu(run(b, reorderPageOps(b, 'a', 'down'))), ['b', 'a', 'x', 'y', 'z', 'c']);
    assert.deepEqual(menu(run(b, reorderPageOps(b, 'c', 'first'))), ['c', 'a', 'x', 'y', 'z', 'b']);
    assert.deepEqual(menu(run(b, reorderPageOps(b, 'a', 'last'))), ['b', 'c', 'a', 'x', 'y', 'z']);
    assert.deepEqual(menu(run(b, reorderPageOps(b, 'x', 'down'))), ['a', 'y', 'x', 'z', 'b', 'c']);
    assert.deepEqual(menu(run(b, reorderPageOps(b, 'z', 'up'))), ['a', 'x', 'z', 'y', 'b', 'c']);
    assert.deepEqual(reorderPageOps(b, 'a', 'up'), { ok: true, ops: [] });
    assert.deepEqual(reorderPageOps(b, 'c', 'down'), { ok: true, ops: [] });
    assert.equal(reorderPageOps(b, 'nope', 'up').ok, false);
  });

  test('delete: the last page stays, pages inside move to the top level', () => {
    assert.deepEqual(removePageOps(board([page('a', [])]), 'a'), { ok: false, message: LAST_PAGE_SENTENCE });
    const b = family();
    const gone = run(b, removePageOps(b, 'b'));
    assert.deepEqual(pageTree(gone).roots, ['a', 'c', 'd']);
    assert.equal(removePageOps(b, 'nope').ok, false);
  });
});

describe('moving items to another page', () => {
  const src = (): BoardFile =>
    board([
      page('p1', [
        { id: 'sec', type: 'section', x: 0, y: 0 },
        { id: 'a', type: 'sticky', in: 'sec' },
        { id: 'b', type: 'sticky', in: 'sec' },
        { id: 'outside', type: 'sticky' },
        { id: 'c1', type: 'connector', from: { item: 'a' }, to: { item: 'b' } },
        { id: 'c2', type: 'connector', from: { item: 'a' }, to: { item: 'outside' } },
        { id: 'free', type: 'sticky', lock: true },
        { id: 'inGroup', type: 'sticky', in: 'grp' },
        { id: 'grp', type: 'group', lock: true },
      ]),
      page('p2', [{ id: 'there', type: 'sticky' }]),
    ]);

  test('a section takes its members and the connector between them; the other connector stays', () => {
    const b = src();
    const plan = moveItemsToPageOps(b, ['sec'], 'p2');
    assert.ok(plan.ok);
    if (!plan.ok) return;
    assert.deepEqual(plan.moved, ['sec', 'a', 'b', 'c1']);
    const after = applyOps(b, plan.ops);
    assert.deepEqual(after.skipped, []);
    assert.deepEqual(after.board.pages[1]?.items.map((i) => i.id), ['there', 'sec', 'a', 'b', 'c1']);
    assert.deepEqual(after.board.pages[0]?.items.map((i) => i.id), ['outside', 'c2', 'free', 'inGroup', 'grp']);
  });

  test('a member alone leaves its section (in cleared) and undoes in one step', () => {
    const b = src();
    const plan = moveItemsToPageOps(b, ['a'], 'p2');
    assert.ok(plan.ok);
    if (!plan.ok) return;
    const after = applyOps(b, plan.ops);
    assert.deepEqual(after.skipped, []);
    const moved = after.board.pages[1]?.items.find((i) => i.id === 'a') as { in?: string };
    assert.equal(moved.in, undefined);
    const undone = applyOps(after.board, invertOps(b, plan.ops));
    assert.deepEqual(undone.board.pages[0]?.items.map((i) => i.id).sort(), b.pages[0]?.items.map((i) => i.id).sort());
    assert.equal((undone.board.pages[0]?.items.find((i) => i.id === 'a') as { in?: string }).in, 'sec');
  });

  test('locked items, and members of a locked group, stay and are counted', () => {
    const plan = moveItemsToPageOps(src(), ['outside', 'free', 'inGroup'], 'p2');
    assert.ok(plan.ok);
    if (!plan.ok) return;
    assert.deepEqual(plan.moved, ['outside']);
    assert.equal(plan.skippedLocked, 2);
    const only = moveItemsToPageOps(src(), ['free'], 'p2');
    assert.equal(only.ok, false);
  });

  test('a missing page, ids already there, unknown ids and junk answer a sentence and never throw', () => {
    assert.equal(moveItemsToPageOps(src(), ['a'], 'nope').ok, false);
    assert.equal(moveItemsToPageOps(src(), ['there'], 'p2').ok, false);
    assert.equal(moveItemsToPageOps(src(), ['ghost', 5 as unknown as string], 'p2').ok, false);
    assert.equal(moveItemsToPageOps(src(), [], 'p2').ok, false);
  });

  test('items from two pages move to a third', () => {
    const b = board([page('p1', [{ id: 'a', type: 'sticky' }]), page('p2', [{ id: 'b', type: 'sticky' }]), page('p3', [])]);
    const plan = moveItemsToPageOps(b, ['a', 'b'], 'p3');
    assert.ok(plan.ok);
    if (plan.ok) assert.deepEqual(applyOps(b, plan.ops).board.pages[2]?.items.map((i) => i.id), ['a', 'b']);
  });

  test('a holder loop moves once and never hangs', () => {
    const b = board([page('p1', [{ id: 'a', type: 'section', in: 'b' }, { id: 'b', type: 'section', in: 'a' }, { id: 'c', type: 'sticky', in: 'a' }]), page('p2', [])]);
    const plan = moveItemsToPageOps(b, ['a'], 'p2');
    assert.ok(plan.ok);
    if (plan.ok) assert.deepEqual([...plan.moved].sort(), ['a', 'b', 'c']);
  });
});

describe('properties (1,000 seeds)', () => {
  test('a random page forest is a tree of every page once, within itself, and never throws', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const count = int(random, 1, 12);
      const ids = Array.from({ length: count }, (_, n) => `p${n}`);
      const pages = ids.map((id) => page(id, [], pick(random, [{}, {}, { parent: pick(random, [...ids, 'ghost', null, 5]) }])));
      const tree = pageTree(board(pages));
      assert.deepEqual([...tree.order].sort(), [...ids].sort(), `seed ${seed}`);
      assert.equal(new Set(tree.order).size, count);
      for (const node of tree.nodes.values()) {
        assert.equal(node.depth, node.path.length);
        assert.ok(node.parent === null || tree.nodes.has(node.parent));
        assert.ok(node.parent === null || tree.order.indexOf(node.parent) < tree.order.indexOf(node.id), `seed ${seed}: parent first`);
      }
      const from = pick(random, ids);
      const to = pick(random, [...ids, null]);
      const can = canNestPage(tree, from, to);
      if (can.ok && to !== null) assert.equal(isWithinPage(tree, to, from), false, `seed ${seed}`);
    }
  });
});
