// The board editor's pure rules (WP-W1-E glue, src/ui/whiteboard/editor/editor-model.ts): which layout and mode a
// mount gets, the page menu and the page operations, what a board with no drawing says, the ask bar's chip and
// target, the undo keys and which formatting changes the tools remember. Plus the clash words the glue added to the
// notices (kept, not applied). Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { applyOps } from '../../../../src/shared/board/ops.ts';
import { BOARD_ASK_IDS_MAX, BOARD_ITEMS_MAX, BOARD_PAGES_MAX } from '../../../../src/shared/limits.ts';
import { noticeView } from '../../../../src/ui/whiteboard/chrome/notice-model.ts';
import type { ChromeNotice } from '../../../../src/ui/whiteboard/chrome/port.ts';
import {
  addPageOps,
  boardAskChip,
  boardAskTarget,
  boardLayoutOf,
  boardTaken,
  chromeModeOf,
  deletePageOps,
  editorKeyAction,
  fixAskText,
  movePageOps,
  pageAfterDelete,
  pageEntries,
  pickPage,
  PUT_BACK_OVERFLOW_SENTENCE,
  putBackAllSentence,
  madeOnly,
  madeTopicOnly,
  putBackDroppedSentence,
  putBackFailedSentence,
  putBackFullSentence,
  putBackTopicPlan,
  REMOVED_NOTICES_MAX,
  SAID_MAX,
  BOARD_FULL_SENTENCE,
  capRefusal,
  withRemoved,
  withSentence,
  withoutNotice,
  putBackPlan,
  putBackSentence,
  removedItemLabel,
  renamePageOps,
  stateScreenOf,
  stylePatchOf,
  type EditorKeyInput,
} from '../../../../src/ui/whiteboard/editor/editor-model.ts';

const page = (id: string, title: string, extra: Partial<BoardPage> = {}, items: BoardItem[] = []): BoardPage => ({ id, title, items, ...extra }) as BoardPage;
const boardOf = (...pages: BoardPage[]): BoardFile => ({ schema: 'design-chamber/board@1', pages }) as BoardFile;
const item = (id: string, type: string, extra: Record<string, unknown> = {}): BoardItem => ({ id, type, x: 0, y: 0, w: 10, h: 10, ...extra }) as BoardItem;

// ---------------------------------------------------------------- layout and mode

test('the phone wins over the surface; otherwise the page is the page and the panel is the rail', () => {
  assert.equal(boardLayoutOf('page', { form: 'desktop' }), 'page');
  assert.equal(boardLayoutOf('panel', { form: 'desktop' }), 'rail');
  assert.equal(boardLayoutOf('panel', { form: 'phone' }), 'phone');
  assert.equal(boardLayoutOf('page', { form: 'phone' }), 'phone');
});

test('the rail only shows a board; the page edits; the phone gets what its capability allows', () => {
  assert.equal(chromeModeOf('rail', 'edit'), 'edit', 'the rail edits (WB "Rail": full editing, not a view only)');
  assert.equal(chromeModeOf('rail', 'view'), 'view');
  assert.equal(chromeModeOf('rail', 'none'), 'view');
  assert.equal(chromeModeOf('page', 'edit'), 'edit');
  assert.equal(chromeModeOf('page', 'view'), 'view');
  assert.equal(chromeModeOf('phone', 'edit'), 'edit');
  assert.equal(chromeModeOf('phone', 'view'), 'view');
});

// ---------------------------------------------------------------- pages

test('the page menu lists each page and then the pages under it, siblings in file order', () => {
  const board = boardOf(page('a', 'Alpha'), page('b', 'Beta'), page('a1', 'Under alpha', { parent: 'a' }), page('a2', 'Second under alpha', { parent: 'a' }));
  assert.deepEqual(
    pageEntries(board).map((entry) => [entry.id, entry.depth]),
    [['a', 0], ['a1', 1], ['a2', 1], ['b', 0]],
  );
  assert.deepEqual(pageEntries(null), []);
});

test('a page whose parent is gone, itself, or in a loop still gets one tab', () => {
  const board = boardOf(page('a', 'A', { parent: 'missing' }), page('self', 'Self', { parent: 'self' }), page('x', 'X', { parent: 'y' }), page('y', 'Y', { parent: 'x' }));
  const ids = pageEntries(board).map((entry) => entry.id);
  assert.deepEqual([...ids].sort(), ['a', 'self', 'x', 'y']);
  assert.equal(new Set(ids).size, ids.length, 'no page is listed twice');
});

test('the page shown is the one asked for while it exists, else the first in the menu', () => {
  const board = boardOf(page('a', 'A'), page('b', 'B'));
  assert.equal(pickPage(board, 'b'), 'b');
  assert.equal(pickPage(board, 'gone'), 'a');
  assert.equal(pickPage(board, null), 'a');
  assert.equal(pickPage(null, 'a'), null);
  assert.equal(pickPage(boardOf(), null), null);
});

test('every id the board uses is taken: pages, items and mind map topics', () => {
  const map = item('mm', 'mindmap', { root: { id: 't_root', text: 'Root', children: [{ id: 't_child', text: 'Child', children: [{ id: 't_deep', text: 'Deep' }] }] } });
  const taken = boardTaken(boardOf(page('p1', 'One', {}, [item('st_1', 'sticky'), map])));
  for (const id of ['p1', 'st_1', 'mm', 't_root', 't_child', 't_deep']) assert.ok(taken(id), id);
  assert.equal(taken('free'), false);
  assert.equal(boardTaken(null)('p1'), false);
});

test('Add page writes "Page N" with the first number no page has, at the end, with a fresh id', () => {
  const board = boardOf(page('p1', 'Ideas'), page('p2', 'Page 3'));
  const added = addPageOps(board);
  assert.ok(added !== null);
  const op = added.ops[0];
  assert.equal(added.ops.length, 1);
  assert.ok(op?.op === 'page-add');
  assert.equal(op.page.title, 'Page 4', 'Page 3 is taken, so the next free number');
  assert.equal(op.index, 2);
  assert.equal(op.page.id, added.id);
  assert.ok(!['p1', 'p2'].includes(added.id));
});

test('Add page does nothing when the board holds the most pages', () => {
  const full = boardOf(...Array.from({ length: BOARD_PAGES_MAX }, (_, i) => page(`p${i}`, `P${i}`)));
  assert.equal(addPageOps(full), null);
});

test('rename writes only a change; delete keeps the last page; a deleted page hands over to its neighbour', () => {
  const board = boardOf(page('a', 'A'), page('b', 'B'), page('c', 'C'));
  assert.deepEqual(renamePageOps(board, 'a', 'A'), []);
  assert.deepEqual(renamePageOps(board, 'a', 'Renamed'), [{ op: 'page-set', id: 'a', props: { title: 'Renamed' } }]);
  assert.deepEqual(renamePageOps(board, 'gone', 'X'), []);
  assert.deepEqual(deletePageOps(board, 'b'), [{ op: 'page-remove', id: 'b' }]);
  assert.deepEqual(deletePageOps(board, 'gone'), []);
  assert.deepEqual(deletePageOps(boardOf(page('only', 'Only')), 'only'), [], 'the last page stays');
  assert.equal(pageAfterDelete(board, 'b'), 'a', 'the tab before it');
  assert.equal(pageAfterDelete(board, 'a'), 'b', 'the first goes to the one after');
  assert.equal(pageAfterDelete(board, 'gone'), 'a');
});

test('moving a page steps past its sibling under the same parent, and stops at the ends', () => {
  const board = boardOf(page('a', 'A'), page('a1', 'Under A', { parent: 'a' }), page('b', 'B'), page('c', 'C'));
  assert.deepEqual(movePageOps(board, 'b', 'earlier'), [{ op: 'page-move', id: 'b', parent: null, index: 0 }]);
  assert.deepEqual(movePageOps(board, 'b', 'later'), [{ op: 'page-move', id: 'b', parent: null, index: 3 }]);
  assert.deepEqual(movePageOps(board, 'a', 'earlier'), [], 'the first page has nowhere earlier to go');
  assert.deepEqual(movePageOps(board, 'c', 'later'), []);
  assert.deepEqual(movePageOps(board, 'a1', 'later'), [], 'a page alone under its parent stays');
  assert.deepEqual(movePageOps(board, 'gone', 'later'), []);
});

// ---------------------------------------------------------------- a board with no drawing

test('each state without a board says what happened and offers the way forward', () => {
  assert.equal(stateScreenOf({ phase: 'loading', message: null, lastGood: null }), null);
  assert.equal(stateScreenOf({ phase: 'ready', message: null, lastGood: null }), null);
  const missing = stateScreenOf({ phase: 'missing', message: null, lastGood: null });
  assert.equal(missing?.text, "The agent hasn’t written this board yet.");
  assert.deepEqual(missing?.actions, ['back']);
  assert.deepEqual(stateScreenOf({ phase: 'invalid', message: 'Line 3 is not JSON.', lastGood: null })?.actions, ['ask-to-fix', 'back']);
  const withLastGood = stateScreenOf({ phase: 'invalid', message: 'Line 3 is not JSON.', lastGood: { n: 4 } });
  assert.deepEqual(withLastGood?.actions, ['ask-to-fix', 'restore-last-good', 'back']);
  assert.match(withLastGood?.detail ?? '', /Version 4 is the last one that reads/);
  for (const phase of ['too-large', 'link']) {
    const screen = stateScreenOf({ phase, message: 'The sentence from the doc.', lastGood: null });
    assert.equal(screen?.text, 'The sentence from the doc.');
    assert.deepEqual(screen?.actions, ['ask-to-fix', 'back']);
  }
  assert.deepEqual(stateScreenOf({ phase: 'failed', message: null, lastGood: null })?.actions, ['retry', 'back']);
});

test('the fix message names the problem and the line, once, and asks for board.json to be fixed', () => {
  assert.equal(fixAskText('Unexpected end of the file.', 12), 'Unexpected end of the file (line 12). Please fix board.json so the board opens again.');
  assert.equal(fixAskText(null, null), "Design Chamber can’t read this whiteboard’s board.json. Please fix board.json so the board opens again.");
  const long = fixAskText(`${'x'.repeat(500)}‮`, null);
  assert.ok(long.length < 320, 'a long problem is cut');
  assert.ok(!long.includes('‮'), 'no direction control reaches the message');
});

// ---------------------------------------------------------------- Ask the agent

test('the chip counts what is selected by type and names the page', () => {
  assert.equal(boardAskChip([], 'Ideas'), 'What I’m looking at on Ideas');
  assert.equal(boardAskChip([{ type: 'sticky' }], 'Ideas'), '1 sticky note on Ideas');
  assert.equal(boardAskChip([{ type: 'sticky' }, { type: 'sticky' }, { type: 'shape' }], 'Ideas'), '2 sticky notes and 1 shape on Ideas');
  const many = boardAskChip([{ type: 'sticky' }, { type: 'shape' }, { type: 'text' }, { type: 'section' }, { type: 'section' }], 'Ideas');
  assert.match(many, /^1 sticky note, 1 shape and 3 more items on Ideas$/);
  // Every kind has a name of its own, an emoji, a sticker and a drawing included (not "1 item").
  assert.equal(boardAskChip([{ type: 'emoji' }], 'Page 1'), '1 emoji on Page 1');
  assert.equal(boardAskChip([{ type: 'emoji' }, { type: 'emoji' }], 'Page 1'), '2 emoji on Page 1');
  assert.equal(boardAskChip([{ type: 'sticker' }, { type: 'stroke' }], 'Page 1'), '1 sticker and 1 drawing on Page 1');
  assert.equal(boardAskChip([], ''), 'What I’m looking at on this board');
  assert.ok(boardAskChip([], 'x'.repeat(200)).length < 80, 'a long page title is cut');
});

test('the ask carries the page and unique ids, capped, and a rounded area that is never empty', () => {
  assert.deepEqual(boardAskTarget('p1', ['a', 'b', 'a']), { page: 'p1', ids: ['a', 'b'] });
  const many = Array.from({ length: BOARD_ASK_IDS_MAX + 20 }, (_, i) => `id${i}`);
  assert.equal(boardAskTarget('p1', many).ids.length, BOARD_ASK_IDS_MAX);
  assert.deepEqual(boardAskTarget('p1', [], { x: 10.4, y: -3.6, w: 0.2, h: 799.5 }), { page: 'p1', ids: [], area: { x: 10, y: -4, w: 1, h: 800 } });
});

// ---------------------------------------------------------------- keys

const key = (over: Partial<EditorKeyInput>): EditorKeyInput => ({ key: 'z', code: 'KeyZ', shift: false, ctrl: false, meta: false, alt: false, mac: false, typing: false, composing: false, ...over });

test('Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo; on a Mac it is Cmd', () => {
  assert.equal(editorKeyAction(key({ ctrl: true })), 'undo');
  assert.equal(editorKeyAction(key({ ctrl: true, shift: true, key: 'Z' })), 'redo');
  assert.equal(editorKeyAction(key({ ctrl: true, key: 'y', code: 'KeyY' })), 'redo');
  assert.equal(editorKeyAction(key({ mac: true, meta: true })), 'undo');
  assert.equal(editorKeyAction(key({ mac: true, meta: true, shift: true })), 'redo');
  assert.equal(editorKeyAction(key({ mac: true, meta: true, key: 'y', code: 'KeyY' })), null, 'Cmd+Y is not redo on a Mac');
  assert.equal(editorKeyAction(key({ mac: true, ctrl: true })), null, 'Ctrl on a Mac is not the command key');
});

test('a key in another layout still counts by its physical place; nothing while typing, composing or with Alt', () => {
  assert.equal(editorKeyAction(key({ ctrl: true, key: 'я', code: 'KeyZ' })), 'undo');
  assert.equal(editorKeyAction(key({ ctrl: true, typing: true })), null);
  assert.equal(editorKeyAction(key({ ctrl: true, composing: true })), null);
  assert.equal(editorKeyAction(key({ ctrl: true, alt: true })), null);
  assert.equal(editorKeyAction(key({ ctrl: true, meta: true })), null);
  assert.equal(editorKeyAction(key({})), null);
  assert.equal(editorKeyAction(key({ ctrl: true, key: 'x', code: 'KeyX' })), null);
});

// ---------------------------------------------------------------- formatting

test('one style key with one value on every item is remembered for the next item; anything else is not', () => {
  const set = (id: string, props: Record<string, unknown>): BoardOp => ({ op: 'set', id, props }) as BoardOp;
  assert.deepEqual(stylePatchOf([set('a', { color: 'pink' }), set('b', { color: 'pink' })]), { color: 'pink' });
  assert.deepEqual(stylePatchOf([set('a', { size: 'l' })]), { size: 'l' });
  assert.equal(stylePatchOf([]), null);
  assert.equal(stylePatchOf([set('a', { color: 'pink' }), set('b', { color: 'blue' })]), null, 'two values');
  assert.equal(stylePatchOf([set('a', { color: 'pink' }), set('b', { size: 'l' })]), null, 'two keys');
  assert.equal(stylePatchOf([set('a', { color: 'pink', size: 'l' })]), null, 'two keys on one item');
  assert.equal(stylePatchOf([set('a', { text: 'Hello' })]), null, 'text is not a style');
  assert.equal(stylePatchOf([set('a', { color: null })]), null, 'a cleared value is not remembered');
  assert.equal(stylePatchOf([{ op: 'remove', ids: ['a'] } as unknown as BoardOp]), null);
});

// ---------------------------------------------------------------- clash words the glue added

test('a kept or left-out change says only that, about the whole item', () => {
  const view = noticeView({
    kind: 'agent-change',
    id: 'n1',
    count: 3,
    pageId: 'p1',
    pageTitle: 'Ideas',
    clashes: [
      { id: 'a', label: 'Pricing tiers', fields: ['kept'] },
      { id: 'b', label: 'Old note', fields: ['position', 'not-applied'] },
      { id: 'c', label: 'Gone', fields: ['removed', 'kept'] },
    ],
    undoable: true,
    prunedUndo: false,
  });
  assert.deepEqual(
    view.clashes.map((row) => [row.id, row.what]),
    [
      ['a', 'kept, because the agent changed it'],
      ['b', 'your change didn’t fit, so it was left out'],
      ['c', 'removed'],
    ],
  );
  for (const row of view.clashes) assert.equal(row.action.label, 'Use mine');
});

// ---------------------------------------------------------------- the item removed while it was typed in

test('the removed item is named by its kind in the middle of a sentence', () => {
  assert.equal(removedItemLabel('sticky'), 'sticky note');
  assert.equal(removedItemLabel('mindmap'), 'mind map');
  assert.equal(removedItemLabel('shape'), 'shape');
  assert.equal(removedItemLabel('nonsense'), 'item');
  assert.equal(removedItemLabel(undefined), 'item');
});

const typedInto = (words: string) => (target: BoardItem): BoardOp[] => [{ op: 'set', id: target.id, props: { text: words, by: 'user' } }];
const landed = (board: BoardFile, ops: readonly BoardOp[]): BoardFile => {
  const result = applyOps(board, ops);
  assert.deepEqual(result.skipped, [], 'every op of Put it back lands');
  return result.board;
};
const textOn = (board: BoardFile, id: string): unknown => board.pages.flatMap((each) => each.items).find((each) => each.id === id)?.text;

test('Put it back adds the item as it was, at its old place, with what was typed, as one op', () => {
  const was = item('st_a', 'sticky', { text: 'Before' });
  const board = boardOf(page('p1', 'One', {}, [item('x', 'sticky'), item('y', 'sticky')]));
  const plan = putBackPlan(board, 'p1', { page: 'p1', item: was, index: 1 }, typedInto('Typed words'));
  assert.ok(plan.ok);
  assert.equal(plan.ops.length, 1, 'one add: one undo step');
  assert.deepEqual([plan.page, plan.id, plan.moved, plan.copied], ['p1', 'st_a', false, false]);
  // The board's own object is never handed on or changed.
  assert.equal(was.text, 'Before');
  const after = landed(board, plan.ops);
  assert.deepEqual(after.pages[0]?.items.map((each) => each.id), ['x', 'st_a', 'y']);
  assert.equal(textOn(after, 'st_a'), 'Typed words');
  // Nothing typed (a blank field): the item as it was.
  const plain = putBackPlan(board, 'p1', { page: 'p1', item: was, index: -1 }, undefined);
  assert.ok(plain.ok);
  assert.equal(textOn(landed(board, plain.ops), 'st_a'), 'Before');
});

test('Put it back after the agent deleted the page: the item lands on the page on show, on top, with the words', () => {
  const was = item('st_docs', 'sticky', { text: 'Before', in: 'sec_gone' });
  const board = boardOf(page('p2', 'Ideas', {}, [item('x', 'sticky')]));
  const plan = putBackPlan(board, 'p2', { page: 'p1', item: was, index: 0 }, typedInto('My words'));
  assert.ok(plan.ok);
  assert.deepEqual([plan.page, plan.id, plan.moved, plan.copied], ['p2', 'st_docs', true, false]);
  const after = landed(board, plan.ops);
  assert.deepEqual(after.pages[0]?.items.map((each) => each.id), ['x', 'st_docs'], 'on top of the page it lands on');
  assert.equal(textOn(after, 'st_docs'), 'My words');
  assert.equal(after.pages[0]?.items[1]?.in, undefined, 'the section it sat in was on the old page');
  assert.equal(putBackSentence('sticky note', plan, 'Ideas'), 'Its page is gone, so the sticky note is back on Ideas.');
  assert.equal(putBackSentence('sticky note', plan, ' '), 'Its page is gone, so the sticky note is back on this page.');
  // No page on show: the first page.
  const first = putBackPlan(board, null, { page: 'p1', item: was, index: 0 }, undefined);
  assert.ok(first.ok);
  assert.equal(first.page, 'p2');
});

test('Put it back after the agent re-added the same id: a copy under a free id, the agent’s words untouched', () => {
  const was = item('st_docs', 'sticky', { text: 'Before' });
  const board = boardOf(page('p1', 'One', {}, [item('st_docs', 'sticky', { text: 'Agent re-added' }), item('st_docs_2', 'sticky')]));
  const plan = putBackPlan(board, 'p1', { page: 'p1', item: was, index: 0 }, typedInto('My words'));
  assert.ok(plan.ok);
  assert.equal(plan.copied, true);
  assert.notEqual(plan.id, 'st_docs');
  assert.notEqual(plan.id, 'st_docs_2');
  const after = landed(board, plan.ops);
  assert.equal(textOn(after, 'st_docs'), 'Agent re-added');
  assert.equal(textOn(after, plan.id), 'My words');
  assert.equal(putBackSentence('sticky note', plan, 'One'), 'The agent has added its own sticky note in its place, so yours is back as a copy.');
  assert.equal(putBackSentence('sticky note', { ...plan, copied: false }, 'One'), null, 'back as it was: nothing more to say');
});

test('Put it back of a mind map whose topic ids the board now uses: the copy takes new topic ids, with the typed words', () => {
  const root = { id: 't_1', text: 'Centre', children: [{ id: 't_2', text: 'Old', children: [] }] };
  const was = item('mm_a', 'mindmap', { root });
  const board = boardOf(page('p1', 'One', {}, [item('mm_b', 'mindmap', { root: { id: 't_2', text: 'Theirs', children: [] } })]));
  const typed = (target: BoardItem): BoardOp[] => [{ op: 'topic-set', map: target.id, id: 't_2', props: { text: 'Typed topic' } }];
  const plan = putBackPlan(board, 'p1', { page: 'p1', item: was, index: 0 }, typed);
  assert.ok(plan.ok);
  const after = landed(board, plan.ops);
  const map = after.pages[0]?.items.find((each) => each.id === plan.id) as unknown as { root: { id: string; children: { id: string; text: string }[] } };
  assert.notEqual(map.root.children[0]?.id, 't_2');
  assert.equal(map.root.children[0]?.text, 'Typed topic');
});

test('Put it back with no page to land on fails with a sentence that keeps the notice', () => {
  const was = item('st_a', 'sticky');
  assert.deepEqual(putBackPlan(null, null, { page: 'p1', item: was, index: 0 }, undefined), { ok: false, message: putBackFailedSentence('sticky note') });
  assert.equal(putBackFailedSentence('sticky note'), 'The sticky note couldn’t be put back. The notice stays so you can try again.');
});

test('Put it back on a full board says the board is full, and lands once there is room', () => {
  const was = item('st_a', 'sticky', { text: 'Before' });
  const filler = (count: number): BoardItem[] => Array.from({ length: count }, (_, n) => item(`f_${n}`, 'sticky'));
  // A mind map and its topics count too: 2,997 stickies, one map and its 2 topics are 3,000.
  const map = item('mm', 'mindmap', { root: { id: 't_1', text: 'A', children: [{ id: 't_2', text: 'B', children: [] }] } });
  const full = boardOf(page('p1', 'One', {}, [...filler(BOARD_ITEMS_MAX - 3), map]));
  const refused = putBackPlan(full, 'p1', { page: 'p1', item: was, index: 0 }, typedInto('My words'));
  assert.deepEqual(refused, { ok: false, message: putBackFullSentence('sticky note') });
  assert.equal(putBackFullSentence('sticky note'), 'This board is full (it holds up to 3,000 items and topics), so the sticky note can’t be put back yet. Delete something, then try again. The notice stays.');
  // A map being put back needs room for its topics as well.
  const nearly = boardOf(page('p1', 'One', {}, filler(BOARD_ITEMS_MAX - 2)));
  assert.equal(putBackPlan(nearly, 'p1', { page: 'p1', item: map, index: 0 }, undefined).ok, false);
  // One item fewer: it lands, with the words.
  const room = boardOf(page('p1', 'One', {}, [...filler(BOARD_ITEMS_MAX - 4), map]));
  const plan = putBackPlan(room, 'p1', { page: 'p1', item: was, index: 0 }, typedInto('My words'));
  assert.ok(plan.ok);
  assert.equal(textOn(landed(room, plan.ops), 'st_a'), 'My words');
});

test('an add past the board’s cap is refused before anything changes, with the limit named', () => {
  const filler = (count: number): BoardItem[] => Array.from({ length: count }, (_, n) => item(`f_${n}`, 'sticky'));
  const full = boardOf(page('p1', 'One', {}, filler(BOARD_ITEMS_MAX)));
  const add: BoardOp = { op: 'add', page: 'p1', item: { id: 'st_new', type: 'sticky', x: 0, y: 0, w: 10, h: 10 } };
  assert.equal(capRefusal(full, [add]), BOARD_FULL_SENTENCE);
  assert.equal(BOARD_FULL_SENTENCE, 'This board has 3,000 items and topics, the most a board can hold. Delete some, or move them to a new board.');
  // One short of the cap: one add fits, two do not (a duplicate of two adds nothing).
  const nearly = boardOf(page('p1', 'One', {}, filler(BOARD_ITEMS_MAX - 1)));
  assert.equal(capRefusal(nearly, [add]), null);
  assert.equal(capRefusal(nearly, [add, { ...add, item: { ...add.item, id: 'st_2' } }]), 'Only 1 more item fits on this board (it holds up to 3,000 items and topics), so nothing was added. Delete some first.');
  // A mind map counts its topics; a topic added to a map counts too.
  const map: BoardOp = { op: 'add', page: 'p1', item: { id: 'mm', type: 'mindmap', x: 0, y: 0, root: { id: 't_1', text: 'A', children: [] } } };
  assert.match(capRefusal(nearly, [map]) ?? '', /^Only 1 more item fits/, 'a map and its topic are 2');
  const topic: BoardOp = { op: 'topic-add', map: 'mm', parent: 't_1', index: 0, topic: { id: 't_9', text: 'B' } };
  assert.equal(capRefusal(full, [topic]), BOARD_FULL_SENTENCE);
  // What adds nothing (a move, a style, a delete with an add) is never refused for the cap.
  assert.equal(capRefusal(full, [{ op: 'set', id: 'f_1', props: { color: 'blue' } }]), null);
  assert.equal(capRefusal(full, [{ op: 'remove', id: 'f_1' }, add]), null, 'one out, one in');
  assert.equal(capRefusal(null, [add]), null);
});

// ---------------------------------------------------------------- the editor's own notices

const removedNotice = (id: string): ChromeNotice => ({ kind: 'removed-editing', id, label: 'sticky note' });
const sentence = (id: string, text = id): ChromeNotice => ({ kind: 'info', id, text, tone: 'warning' });
const idsOf = (said: readonly ChromeNotice[]): string[] => said.map((each) => each.id);

test('a Put it back that fails again and again keeps its notice: the failure sentence is replaced, never stacked', () => {
  let said = withRemoved([], removedNotice('r1')).said;
  for (let press = 1; press <= 3; press += 1) {
    said = withSentence(said, sentence('r1-failed', `failed ${press}`));
    assert.deepEqual(idsOf(said), ['r1', 'r1-failed'], `press ${press}: the notice and one sentence`);
  }
  assert.equal((said[1] as { text: string }).text, 'failed 3', 'the newest wording');
  // It lands: the notice goes, by its id only.
  assert.deepEqual(idsOf(withoutNotice(said, 'r1')), ['r1-failed']);
});

test('three items removed while typed in give three notices, whatever sentences come between', () => {
  let said: ChromeNotice[] = [];
  said = withRemoved(said, removedNotice('r1')).said;
  said = withSentence(said, sentence('s1'));
  said = withRemoved(said, removedNotice('r2')).said;
  said = withSentence(said, sentence('s2'));
  said = withSentence(said, sentence('s3'));
  const third = withRemoved(said, removedNotice('r3'));
  assert.equal(third.over, null);
  said = third.said;
  for (let n = 4; n < 12; n += 1) said = withSentence(said, sentence(`s${n}`));
  assert.deepEqual(idsOf(said).filter((id) => id.startsWith('r')), ['r1', 'r2', 'r3'], 'every removed notice is still there');
  assert.deepEqual(idsOf(said).filter((id) => id.startsWith('s')), ['s10', 's11'], `only the newest ${SAID_MAX} sentences`);
  assert.equal(SAID_MAX, 2);
});

test('the removed notices have a hard cap: one more names the oldest, which stays in the list until it is dealt with', () => {
  let said: ChromeNotice[] = [sentence('s1')];
  for (let n = 1; n <= REMOVED_NOTICES_MAX; n += 1) {
    const next = withRemoved(said, removedNotice(`r${n}`));
    assert.equal(next.over, null, `notice ${n} fits`);
    said = next.said;
  }
  const over = withRemoved(said, removedNotice('r_last'));
  assert.equal(over.over, 'r1', 'the oldest is the one to put back or let go');
  assert.equal(over.said.filter((each) => each.kind === 'removed-editing').length, REMOVED_NOTICES_MAX + 1, 'nothing leaves on its own');
  assert.equal(withRemoved(withoutNotice(over.said, 'r1'), removedNotice('r_more')).over, 'r2');
  assert.equal(REMOVED_NOTICES_MAX, 20);
  assert.equal(PUT_BACK_OVERFLOW_SENTENCE, 'Lots of removed items were waiting, so the oldest was put back with what you typed.');
  assert.equal(putBackDroppedSentence('sticky note'), 'Too many removed items were waiting and the oldest sticky note couldn’t be put back, so what you typed in it is gone.');
});

test('the removed notice offers Put back and Discard, by name', () => {
  assert.deepEqual(noticeView(removedNotice('n')).actions.map((a) => [a.id, a.label]), [['put-back', 'Put back'], ['discard-typed', 'Discard']]);
});

// ---------------------------------------------------------------- a topic removed while it was typed in

const mapBoard = (root: unknown, extra: BoardItem[] = []): BoardFile => boardOf(page('p1', 'One'), page('p2', 'Two', {}, [item('mm', 'mindmap', { root }), ...extra]));
const topicsOf = (board: BoardFile): { id: string; text: string; children: { id: string; text: string }[] }[] => {
  const map = board.pages.flatMap((each) => each.items).find((each) => each.id === 'mm') as unknown as { root: { id: string; text: string; children: { id: string; text: string; children: { id: string; text: string }[] }[] } };
  return [{ id: map.root.id, text: map.root.text, children: map.root.children }, ...map.root.children.map((child) => ({ id: child.id, text: child.text, children: child.children ?? [] }))];
};

test('Put it back for a topic the agent removed: under its old parent, at its old place, with the typed words, as one op', () => {
  const board = mapBoard({ id: 't_1', text: 'Centre', children: [{ id: 't_a', text: 'A', children: [{ id: 't_x', text: 'X', children: [] }] }, { id: 't_b', text: 'B', children: [] }] });
  const plan = putBackTopicPlan(board, { map: 'mm', id: 't_gone', parent: 't_a', index: 0, text: 'Typed topic' });
  assert.ok(plan.ok);
  assert.equal(plan.ops.length, 1, 'one undo step');
  assert.deepEqual([plan.page, plan.id, plan.moved, plan.copied], ['p2', 'mm', false, false]);
  const a = topicsOf(landed(board, plan.ops)).find((each) => each.id === 't_a');
  assert.deepEqual(a?.children.map((each) => [each.id, each.text]), [['t_gone', 'Typed topic'], ['t_x', 'X']]);
});

test('Put it back for a topic whose parent is gone too, or whose id is used again: on the main topic, under a free id', () => {
  const board = mapBoard({ id: 't_1', text: 'Centre', children: [{ id: 't_gone', text: 'Agent’s own', children: [] }] });
  const plan = putBackTopicPlan(board, { map: 'mm', id: 't_gone', parent: 't_nowhere', index: 3, text: 'Typed topic' });
  assert.ok(plan.ok);
  assert.equal(plan.moved, true);
  const after = topicsOf(landed(board, plan.ops))[0];
  assert.equal(after?.children.length, 2);
  assert.equal(after?.children[0]?.text, 'Agent’s own', 'the agent’s topic is untouched');
  assert.equal(after?.children[1]?.text, 'Typed topic');
  assert.notEqual(after?.children[1]?.id, 't_gone');
  assert.equal(putBackSentence('topic', plan, 'Two'), 'Its parent topic is gone, so the topic is back on the map’s main topic.');
});

test('Put it back for a topic fails with a sentence when its map is gone or the board is full', () => {
  const gone = putBackTopicPlan(boardOf(page('p1', 'One')), { map: 'mm', id: 't_gone', parent: 't_1', index: 0, text: 'Typed' });
  assert.deepEqual(gone, { ok: false, message: 'Its mind map is gone, so the topic can’t be put back. The notice stays with what you typed.' });
  const full = mapBoard({ id: 't_1', text: 'Centre', children: [] }, Array.from({ length: BOARD_ITEMS_MAX - 2 }, (_, n) => item(`f_${n}`, 'sticky')));
  assert.deepEqual(putBackTopicPlan(full, { map: 'mm', id: 't_gone', parent: 't_1', index: 0, text: 'Typed' }), { ok: false, message: putBackFullSentence('topic') });
});

test('the notice reads as a sentence for every kind of item that can be typed in', () => {
  const said = (type: string): string => noticeView({ kind: 'removed-editing', id: 'n', label: removedItemLabel(type) }).text;
  assert.equal(said('sticky'), 'The agent removed the sticky note you were editing.');
  assert.equal(said('text'), 'The agent removed the text you were editing.');
  assert.equal(said('shape'), 'The agent removed the shape you were editing.');
  assert.equal(said('section'), 'The agent removed the section you were editing.');
  assert.equal(said('connector'), 'The agent removed the connector you were editing.');
  assert.equal(said('mindmap'), 'The agent removed the mind map you were editing.');
  assert.equal(said('topic'), 'The agent removed the item you were editing.', 'an unknown kind reads as an item');
  assert.equal(noticeView({ kind: 'removed-editing', id: 'n', label: 'topic' }).text, 'The agent removed the topic you were editing.');
});

test('Put all back says how many went back, and what is still waiting', () => {
  assert.equal(putBackAllSentence(3, 0), 'Put 3 items back with what you typed.');
  assert.equal(putBackAllSentence(1, 0), 'Put 1 item back with what you typed.');
  assert.equal(putBackAllSentence(2, 1), 'Put 2 items back with what you typed. 1 item is still waiting.');
  assert.equal(putBackAllSentence(0, 2), null, 'nothing went back: the failure says why');
});

test('a sticky closed with nothing typed is taken back only when the newest step made just it', () => {
  const add = (id: string): BoardOp => ({ op: 'add', page: 'p', item: { id, type: 'sticky', x: 0, y: 0, w: 200, h: 200 } });
  assert.equal(madeOnly([add('st_new')], 'st_new'), true);
  // Mutation: return true always: a colour change made after the sticky would be undone instead.
  assert.equal(madeOnly([{ op: 'set', id: 'st_new', props: { color: 'pink' } }], 'st_new'), false, 'the newest step is something else');
  assert.equal(madeOnly([add('st_other')], 'st_new'), false);
  assert.equal(madeOnly([add('st_new'), add('st_other')], 'st_new'), false, 'it made more than the sticky');
  assert.equal(madeOnly([], 'st_new'), false);
});

test('a topic closed with nothing typed is taken back only when the newest step made just it', () => {
  const add = (id: string, map = 'map_a'): BoardOp => ({ op: 'topic-add', map, parent: 't_root', index: 0, topic: { id, text: '' } });
  const opened: BoardOp = { op: 'topic-set', map: 'map_a', id: 't_root', props: { collapsed: null } };
  assert.equal(madeTopicOnly([add('t_new')], 'map_a', 't_new'), true);
  assert.equal(madeTopicOnly([opened, add('t_new')], 'map_a', 't_new'), true, 'adding under a folded topic opens it in the same step');
  // Mutation: return true always: the words typed in the topic before (their own step) would be undone instead.
  assert.equal(madeTopicOnly([{ op: 'topic-set', map: 'map_a', id: 't_new', props: { text: 'Plan' } }], 'map_a', 't_new'), false, 'the newest step is something else');
  assert.equal(madeTopicOnly([add('t_other')], 'map_a', 't_new'), false);
  assert.equal(madeTopicOnly([add('t_new', 'map_b')], 'map_a', 't_new'), false, 'another map');
  assert.equal(madeTopicOnly([add('t_new'), add('t_other')], 'map_a', 't_new'), false, 'it made more than the topic');
  assert.equal(madeTopicOnly([{ op: 'topic-set', map: 'map_a', id: 't_root', props: { text: 'x' } }, add('t_new')], 'map_a', 't_new'), false, 'it changed more than opening the parent');
  assert.equal(madeTopicOnly([add('t_new'), { op: 'topic-set', map: 'map_a', id: 't_b', props: { color: 'green' } }], 'map_a', 't_new'), true, 'writing down a branch colour is part of the step');
  assert.equal(madeTopicOnly([], 'map_a', 't_new'), false);
});

test('the screen for a damaged board file says it in plain words', () => {
  const screen = stateScreenOf({ phase: 'invalid', message: "This board's file can't be read: board.json isn't valid JSON (line 20).", lastGood: null });
  assert.equal(screen?.text, 'The board file is damaged (line 20), so it can’t be opened.');
  assert.equal(stateScreenOf({ phase: 'invalid', message: 'This board’s file can’t be read: two items share the id st_1.', lastGood: null })?.text, 'This board’s file can’t be read: two items share the id st_1.', 'other reasons as they were');
});

test('Ctrl or Cmd+Enter is Present; Enter alone, with Shift, or while typing is not', () => {
  assert.equal(editorKeyAction(key({ ctrl: true, key: 'Enter', code: 'Enter' })), 'present');
  assert.equal(editorKeyAction(key({ mac: true, meta: true, key: 'Enter', code: 'Enter' })), 'present');
  assert.equal(editorKeyAction(key({ key: 'Enter', code: 'Enter' })), null);
  assert.equal(editorKeyAction(key({ ctrl: true, shift: true, key: 'Enter', code: 'Enter' })), null);
  assert.equal(editorKeyAction(key({ ctrl: true, key: 'Enter', code: 'Enter', typing: true })), null);
});
