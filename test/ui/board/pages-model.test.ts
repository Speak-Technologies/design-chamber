// The nested pages panel's view model (WP-W5): rows and counts, the breadcrumb, a page's menu and why a row is off,
// the delete question, where pages and items can go, and the ops a drop or a key makes (run through the board's own
// applyOps, so the order that comes out is the order the user sees).
// Mutations that must turn it red: the depth cap read as 4; "item" for 2 items; the pages sentence in the singular for
// two; a locked item counted as moved; Alt+Down moving up; a drop before a page landing after it; a drop into a page's
// own page allowed; Make top level offered on a top-level page; the delete sentence forgetting the pages inside.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { LAST_PAGE_SENTENCE, PAGE_DEPTH_SENTENCE, PAGE_INTO_ITSELF_SENTENCE, moveItemsToPageOps, pageTree } from '../../../src/shared/board/pages.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import {
  ADD_SECOND_PAGE_SENTENCE,
  NO_PAGE_TO_JOIN_SENTENCE,
  addReason,
  deleteDone,
  deleteSentence,
  itemsLabel,
  moveDone,
  moveIntoTargets,
  moveItemsReason,
  newPageTitle,
  pageCrumb,
  pageMenu,
  pageRows,
  pageTargets,
  planDrop,
  planKeyMove,
  planMoveInto,
  type PageMenuEntry,
  type PagePlan,
} from '../../../src/ui/model/board/pages-model.ts';
import { board, page } from '../../shared/board/helpers.ts';

const sticky = (id: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: id, color: 'yellow', ...more });
const LONG = 'January: the very long name of the page about the first month';

/** The harness board: Home, Plan (Q1 (January), Q2), Notes. */
const sample = (): BoardFile =>
  board([
    page('home', [sticky('a'), sticky('b'), sticky('c', { lock: true })], { title: 'Home' }),
    page('plan', [sticky('d')], { title: 'Plan' }),
    page('q1', [sticky('e'), sticky('f')], { parent: 'plan', title: 'Q1' }),
    page('jan', [sticky('g')], { parent: 'q1', title: LONG }),
    page('q2', [], { parent: 'plan', title: 'Q2' }),
    page('notes', [sticky('h')], { title: 'Notes' }),
  ]);

const ids = (b: BoardFile): string[] => pageTree(b).order;
const parents = (b: BoardFile): Record<string, string | null> => Object.fromEntries([...pageTree(b).nodes].map(([id, node]) => [id, node.parent]));
const applied = (b: BoardFile, plan: PagePlan): BoardFile => {
  assert.equal(plan.ok, true, plan.ok ? '' : plan.message);
  if (!plan.ok) throw new Error('unreachable');
  return applyOps(b, plan.ops).board;
};
const labels = (entries: PageMenuEntry[]): string[] => entries.flatMap((entry) => ('separator' in entry ? [] : [entry.label]));
const entry = (entries: PageMenuEntry[], id: string): Extract<PageMenuEntry, { id: string }> | undefined => entries.find((e): e is Extract<PageMenuEntry, { id: string }> => 'id' in e && e.id === id);

describe('rows and counts', () => {
  test('rows follow the menu order, indented by depth, with live counts', () => {
    const rows = pageRows(pageTree(sample()), 'q1', new Set());
    assert.deepEqual(rows.map((r) => [r.id, r.depth, r.itemsLabel]), [
      ['home', 1, '3 items'],
      ['plan', 1, '1 item'],
      ['q1', 2, '2 items'],
      ['jan', 3, '1 item'],
      ['q2', 2, 'No items'],
      ['notes', 1, '1 item'],
    ]);
    assert.deepEqual(rows.filter((r) => r.current).map((r) => r.id), ['q1']);
    assert.equal(rows[0]?.aria, 'Home, 3 items');
    assert.equal(rows[2]?.aria, 'Q1, 2 items, open now');
  });

  test('itemsLabel: none, one, many', () => {
    assert.deepEqual([0, 1, 2, 50].map(itemsLabel), ['No items', '1 item', '2 items', '50 items']);
  });

  test('a collapsed page hides everything under it, and says it is collapsed', () => {
    const rows = pageRows(pageTree(sample()), 'home', new Set(['plan']));
    assert.deepEqual(rows.map((r) => r.id), ['home', 'plan', 'notes']);
    assert.equal(rows[1]?.hasChildren, true);
    assert.equal(rows[1]?.expanded, false);
    const nested = pageRows(pageTree(sample()), 'home', new Set(['q1']));
    assert.deepEqual(nested.map((r) => r.id), ['home', 'plan', 'q1', 'q2', 'notes']);
  });

  test('place among siblings, for the tree\'s position in set', () => {
    const rows = pageRows(pageTree(sample()), null, new Set());
    assert.deepEqual(rows.filter((r) => r.depth === 2).map((r) => [r.id, r.place, r.of]), [['q1', 1, 2], ['q2', 2, 2]]);
    assert.deepEqual(rows.filter((r) => r.depth === 1).map((r) => [r.place, r.of]), [[1, 3], [2, 3], [3, 3]]);
  });

  test('an untitled or messy title reads as one line', () => {
    const b = board([page('x', [], { title: '' }), page('y', [], { title: 'a\n\nb   c' })]);
    assert.deepEqual(pageRows(pageTree(b), null, new Set()).map((r) => r.title), ['Untitled page', 'a b c']);
  });
});

describe('the breadcrumb', () => {
  test('only a nested page has one, with the full path for a screen reader', () => {
    const tree = pageTree(sample());
    assert.equal(pageCrumb(tree, 'home').nested, false);
    assert.equal(pageCrumb(tree, 'plan').nested, false);
    const crumb = pageCrumb(tree, 'jan');
    assert.equal(crumb.nested, true);
    assert.deepEqual(crumb.parts, ['Plan', 'Q1', LONG]);
    assert.equal(crumb.text, `Plan / Q1 / ${LONG}`);
    assert.equal(crumb.aria, `Page path: Plan, then Q1, then ${LONG}`);
    assert.equal(pageCrumb(tree, 'q1').text, 'Plan / Q1');
  });

  test('no page, or a page that is gone, has none', () => {
    const tree = pageTree(sample());
    assert.equal(pageCrumb(tree, null).nested, false);
    assert.equal(pageCrumb(tree, 'nope').nested, false);
    assert.equal(pageCrumb(tree, 'nope').aria, '');
  });
});

describe('a page\'s menu', () => {
  test('a top-level page: rename, add inside, move, move into, delete; nothing to take out of anything', () => {
    const menu = pageMenu(pageTree(sample()), 'home');
    assert.deepEqual(labels(menu), ['Rename', 'Add page inside', 'Move up', 'Move down', 'Move into...', 'Delete page']);
    assert.equal(entry(menu, 'up')?.disabled, true, 'the first page can not go up');
    assert.equal(entry(menu, 'down')?.disabled, false);
    assert.equal(entry(menu, 'add-inside')?.disabled, undefined);
    assert.equal(entry(menu, 'delete')?.destructive, true);
  });

  test('a nested page can come out: "Make top level" one level in, "Move out one level" two in', () => {
    const tree = pageTree(sample());
    assert.equal(entry(pageMenu(tree, 'q1'), 'outdent')?.label, 'Make top level');
    assert.equal(entry(pageMenu(tree, 'jan'), 'outdent')?.label, 'Move out one level');
    assert.equal(entry(pageMenu(tree, 'plan'), 'outdent'), undefined);
  });

  test('add inside is off at the depth cap, with the sentence', () => {
    const tree = pageTree(sample());
    const jan = entry(pageMenu(tree, 'jan'), 'add-inside');
    assert.equal(jan?.disabled, true);
    assert.equal(jan?.reason, 'Board pages can nest 3 levels deep, no further.');
    assert.equal(jan?.reason, PAGE_DEPTH_SENTENCE);
    assert.equal(entry(pageMenu(tree, 'q1'), 'add-inside')?.disabled, undefined, 'a page two levels in still has room for one more');
    assert.equal(addReason(tree, 'jan'), PAGE_DEPTH_SENTENCE);
    assert.equal(addReason(tree, null), null);
  });

  test('the last page can not be deleted and has nowhere to go', () => {
    const only = pageTree(board([page('solo', [])]));
    const menu = pageMenu(only, 'solo');
    assert.equal(entry(menu, 'delete')?.disabled, true);
    assert.equal(entry(menu, 'delete')?.reason, LAST_PAGE_SENTENCE);
    assert.equal(entry(menu, 'move-into')?.disabled, true);
    assert.equal(entry(menu, 'move-into')?.reason, NO_PAGE_TO_JOIN_SENTENCE);
    assert.equal(entry(menu, 'up')?.disabled, true);
    assert.equal(entry(menu, 'down')?.disabled, true);
  });

  test('a page that is gone has no menu', () => {
    assert.deepEqual(pageMenu(pageTree(sample()), 'nope'), []);
  });

  test('move into says the depth sentence when no page can take it', () => {
    // A tall family: Plan has two levels under it, so it fits nowhere but the top.
    const b = board([page('plan', [], { title: 'Plan' }), page('q1', [], { parent: 'plan' }), page('jan', [], { parent: 'q1' }), page('other', [], { parent: 'plan' }), page('x', [])]);
    // x and plan are the only top-level pages; Plan (height 3) can go inside x? 1 + 3 = 4: no.
    const tree = pageTree(b);
    const into = entry(pageMenu(tree, 'plan'), 'move-into');
    assert.equal(into?.disabled, true);
    assert.equal(into?.reason, PAGE_DEPTH_SENTENCE);
  });

  test('"Move into" lists every page it may join, never its own pages, with the cap on the rest', () => {
    const tree = pageTree(sample());
    const targets = moveIntoTargets(tree, 'plan');
    assert.deepEqual(targets.map((t) => t.id), ['home', 'notes'], 'not itself or its own pages; no Top level for a top-level page');
    assert.equal(targets[0]?.reason, PAGE_DEPTH_SENTENCE, 'Plan is 3 tall: inside Home would be 4');
    const home = moveIntoTargets(tree, 'home');
    assert.deepEqual(home.map((t) => [t.id, t.reason]), [['plan', null], ['q1', null], ['jan', PAGE_DEPTH_SENTENCE], ['q2', null], ['notes', null]]);
    const jan = moveIntoTargets(tree, 'jan');
    assert.equal(jan[0]?.id, null);
    assert.equal(jan[0]?.title, 'Top level');
    assert.ok(!jan.some((t) => t.id === 'q1'), 'not where it already is');
  });
});

describe('delete', () => {
  const tree = pageTree(sample());

  test('names the count and the pages inside, singular and plural', () => {
    assert.equal(deleteSentence(tree, 'q2'), 'Delete "Q2"? You can undo this.');
    assert.equal(deleteSentence(tree, 'notes'), 'Delete "Notes" and its 1 item? You can undo this.');
    assert.equal(deleteSentence(tree, 'home'), 'Delete "Home" and its 3 items? You can undo this.');
    assert.equal(deleteSentence(tree, 'q1'), 'Delete "Q1" and its 2 items? The 1 page inside it moves to the top level. You can undo this.');
    assert.equal(deleteSentence(tree, 'plan'), 'Delete "Plan" and its 1 item? The 2 pages inside it move to the top level. You can undo this.');
  });

  test('a page with no items but pages inside still says so', () => {
    const b = board([page('p', [], { title: 'Empty' }), page('c', [], { parent: 'p', title: 'Child' }), page('z', [])]);
    assert.equal(deleteSentence(pageTree(b), 'p'), 'Delete "Empty"? The 1 page inside it moves to the top level. You can undo this.');
  });

  test('the result says Undo is there', () => {
    assert.equal(deleteDone(tree, 'q1'), 'Deleted "Q1". Undo brings it back.');
    assert.equal(deleteSentence(tree, 'nope'), '');
  });
});

describe('moving items to another page', () => {
  const tree = pageTree(sample());

  test('the target list is every page but the one on show, indented, each with its count', () => {
    const targets = pageTargets(tree, 'home');
    assert.deepEqual(targets.map((t) => [t.id, t.depth, t.hint]), [['plan', 1, '1 item'], ['q1', 2, '2 items'], ['jan', 3, '1 item'], ['q2', 2, 'No items'], ['notes', 1, '1 item']]);
    assert.ok(!pageTargets(tree, 'q1').some((t) => t.id === 'q1'));
  });

  test('every item locked: off with a sentence; some locked: on', () => {
    assert.equal(moveItemsReason([{ lock: true }], 3), 'Unlock it to move it.');
    assert.equal(moveItemsReason([{ lock: true }, { lock: true }], 3), 'Unlock them to move them.');
    assert.equal(moveItemsReason([{ lock: true }, {}], 3), null);
    assert.equal(moveItemsReason([{}], 3), null);
    assert.equal(moveItemsReason([{}], 1), ADD_SECOND_PAGE_SENTENCE);
  });

  test('what is said afterwards: moved, and the locked ones that stayed', () => {
    assert.equal(moveDone(3, 1, 'Q1'), 'Moved 3 items to Q1. 1 locked item stayed.');
    assert.equal(moveDone(1, 0, 'Q1'), 'Moved 1 item to Q1.');
    assert.equal(moveDone(2, 2, 'Notes'), 'Moved 2 items to Notes. 2 locked items stayed.');
  });

  test('the shared plan skips the locked one and counts it (what the sentence is built from)', () => {
    const plan = moveItemsToPageOps(sample(), ['a', 'b', 'c'], 'q1');
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.deepEqual(plan.moved, ['a', 'b']);
    assert.equal(plan.skippedLocked, 1);
    assert.equal(moveDone(plan.moved.length, plan.skippedLocked, 'Q1'), 'Moved 2 items to Q1. 1 locked item stayed.');
    const after = applyOps(sample(), plan.ops).board;
    assert.equal(pageTree(after).nodes.get('q1')?.items, 4);
    assert.equal(pageTree(after).nodes.get('home')?.items, 1);
  });
});

describe('a drop', () => {
  test('inside another page: it becomes that page\'s last page', () => {
    const next = applied(sample(), planDrop(sample(), 'home', 'q2', 'inside'));
    assert.equal(parents(next).home, 'q2');
    assert.deepEqual(ids(next), ['plan', 'q1', 'jan', 'q2', 'home', 'notes']);
    const plan = planDrop(sample(), 'home', 'q2', 'inside');
    assert.ok(plan.ok && plan.sentence === 'Moved Home under Q2.');
  });

  test('before and after a page: its sibling, in the right place', () => {
    const before = applied(sample(), planDrop(sample(), 'notes', 'home', 'before'));
    assert.deepEqual(ids(before).filter((id) => ['home', 'notes', 'plan'].includes(id)), ['notes', 'home', 'plan']);
    const after = applied(sample(), planDrop(sample(), 'home', 'plan', 'after'));
    assert.deepEqual(ids(after).filter((id) => ['home', 'notes', 'plan'].includes(id)), ['plan', 'home', 'notes']);
    const back = applied(sample(), planDrop(sample(), 'home', 'notes', 'after'));
    assert.deepEqual(ids(back).filter((id) => ['home', 'notes', 'plan'].includes(id)), ['plan', 'notes', 'home']);
    const first = applied(sample(), planDrop(sample(), 'notes', 'plan', 'before'));
    assert.deepEqual(ids(first).filter((id) => ['home', 'notes', 'plan'].includes(id)), ['home', 'notes', 'plan']);
  });

  test('before a nested page makes it that page\'s sibling', () => {
    const next = applied(sample(), planDrop(sample(), 'notes', 'q2', 'before'));
    assert.equal(parents(next).notes, 'plan');
    assert.deepEqual(pageTree(next).nodes.get('plan')?.children, ['q1', 'notes', 'q2']);
  });

  test('a drop that would break the rules says the sentence and changes nothing', () => {
    const intoOwn = planDrop(sample(), 'plan', 'jan', 'inside');
    assert.deepEqual(intoOwn, { ok: false, message: PAGE_INTO_ITSELF_SENTENCE });
    const tooDeep = planDrop(sample(), 'home', 'jan', 'inside');
    assert.deepEqual(tooDeep, { ok: false, message: PAGE_DEPTH_SENTENCE });
    const tallAside = planDrop(sample(), 'plan', 'q1', 'before');
    assert.deepEqual(tallAside, { ok: false, message: PAGE_INTO_ITSELF_SENTENCE });
    const tallNested = planDrop(sample(), 'plan', 'notes', 'inside');
    assert.deepEqual(tallNested, { ok: false, message: PAGE_DEPTH_SENTENCE });
  });

  test('onto itself, or where it already is: nothing to do, and it says so', () => {
    const self = planDrop(sample(), 'home', 'home', 'before');
    assert.ok(self.ok && self.noop);
    const same = planDrop(sample(), 'plan', 'notes', 'before');
    assert.ok(same.ok && same.noop, 'Plan is already just before Notes');
    const already = planDrop(sample(), 'q1', 'plan', 'inside');
    assert.ok(already.ok && already.noop && already.sentence === 'Q1 is already inside Plan.');
  });

  test('a page that went away mid drag says so', () => {
    assert.deepEqual(planDrop(sample(), 'home', 'nope', 'inside'), { ok: false, message: 'That page is gone.' });
  });
});

describe('the keys', () => {
  test('Alt+Up and Alt+Down reorder among siblings and say the new place', () => {
    const down = planKeyMove(sample(), 'home', 'down');
    assert.ok(down.ok && down.sentence === 'Moved Home down. Now 2 of 3.');
    assert.deepEqual(ids(applied(sample(), down)).filter((id) => ['home', 'plan', 'notes'].includes(id)), ['plan', 'home', 'notes']);
    const up = planKeyMove(sample(), 'notes', 'up');
    assert.deepEqual(ids(applied(sample(), up)).filter((id) => ['home', 'plan', 'notes'].includes(id)), ['home', 'notes', 'plan']);
    const nestedDown = applied(sample(), planKeyMove(sample(), 'q1', 'down'));
    assert.deepEqual(pageTree(nestedDown).nodes.get('plan')?.children, ['q2', 'q1']);
  });

  test('at the edge it says it is already there and changes nothing', () => {
    const first = planKeyMove(sample(), 'home', 'up');
    assert.ok(first.ok && first.noop && first.sentence === 'Home is already first.');
    const last = planKeyMove(sample(), 'notes', 'down');
    assert.ok(last.ok && last.noop && last.sentence === 'Notes is already last.');
  });

  test('Alt+Left takes a page out one level, just after the page it left', () => {
    const a = applied(sample(), planKeyMove(sample(), 'q1', 'outdent'));
    assert.equal(parents(a).q1, null);
    assert.deepEqual(ids(a), ['home', 'plan', 'q2', 'q1', 'jan', 'notes']);
    const b = applied(sample(), planKeyMove(sample(), 'q2', 'outdent'));
    assert.deepEqual(pageTree(b).roots, ['home', 'plan', 'q2', 'notes']);
    const c = applied(sample(), planKeyMove(sample(), 'jan', 'outdent'));
    assert.equal(parents(c).jan, 'plan');
    assert.deepEqual(pageTree(c).nodes.get('plan')?.children, ['q1', 'jan', 'q2']);
    const top = planKeyMove(sample(), 'home', 'outdent');
    assert.ok(top.ok && top.noop && top.sentence === 'Home is already at the top level.');
  });

  test('Alt+Right puts a page inside the one above it, and refuses past the cap', () => {
    const next = applied(sample(), planKeyMove(sample(), 'notes', 'indent'));
    assert.equal(parents(next).notes, 'plan');
    const plan = planKeyMove(sample(), 'notes', 'indent');
    assert.ok(plan.ok && plan.sentence === 'Moved Notes under Plan.');
    const first = planKeyMove(sample(), 'home', 'indent');
    assert.ok(first.ok && first.noop && first.sentence === 'Home has no page above it to go inside.');
    // Q2 above is Q1 (two levels in, with January): Q2 inside Q1 is fine; January inside nothing deeper.
    assert.equal(planKeyMove(sample(), 'q2', 'indent').ok, true);
    const deepB = board([page('a', []), page('b', [], { parent: 'a' }), page('c', [], { parent: 'b' }), page('d', [], { parent: 'a' })]);
    const fits = planKeyMove(deepB, 'd', 'indent');
    assert.ok(fits.ok && !fits.noop && fits.sentence === 'Moved Page d under Page b.', 'b has room for one more level');
    const tooDeep = board([page('a', []), page('b', [], { parent: 'a' }), page('c', [], { parent: 'b' }), page('d', [], { parent: 'b' })]);
    assert.deepEqual(planKeyMove(tooDeep, 'd', 'indent'), { ok: false, message: PAGE_DEPTH_SENTENCE });
  });

  test('Move into: a page and the top level', () => {
    const into = applied(sample(), planMoveInto(sample(), 'notes', 'q2'));
    assert.equal(parents(into).notes, 'q2');
    const top = applied(sample(), planMoveInto(sample(), 'q1', null));
    assert.equal(parents(top).q1, null);
    assert.deepEqual(planMoveInto(sample(), 'plan', 'jan'), { ok: false, message: PAGE_INTO_ITSELF_SENTENCE });
    const noop = planMoveInto(sample(), 'q1', 'plan');
    assert.ok(noop.ok && noop.noop);
  });
});

describe('adding', () => {
  test('a new page is Page N with the first N no page uses', () => {
    assert.equal(newPageTitle(pageTree(sample())), 'Page 7');
    const taken = board([page('a', [], { title: 'Page 2' }), page('b', [], { title: 'page 3' })]);
    assert.equal(newPageTitle(pageTree(taken)), 'Page 4');
  });
});
