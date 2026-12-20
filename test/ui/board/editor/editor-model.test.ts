// The board editor's pure rules (WP-W1-E glue, src/ui/whiteboard/editor/editor-model.ts): which layout and mode a
// mount gets, the page menu and the page operations, what a board with no drawing says, the ask bar's chip and
// target, the undo keys and which formatting changes the tools remember. Plus the clash words the glue added to the
// notices (kept, not applied). Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../../../src/shared/board/schema.ts';
import { applyOps } from '../../../../src/shared/board/ops.ts';
import { BOARD_ASK_IDS_MAX, BOARD_PAGES_MAX } from '../../../../src/shared/limits.ts';
import { noticeView } from '../../../../src/ui/whiteboard/chrome/notice-model.ts';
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
  putBackOps,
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

test('Put it back adds the item as it was, at its old place, then writes what was typed, as one change', () => {
  const was = item('st_a', 'sticky', { text: 'Before' });
  const typed: BoardOp[] = [{ op: 'set', id: 'st_a', props: { text: 'Typed words', by: 'user' } }];
  const ops = putBackOps('p1', was, 2, typed);
  assert.deepEqual(ops, [{ op: 'add', page: 'p1', item: { id: 'st_a', type: 'sticky', x: 0, y: 0, w: 10, h: 10, text: 'Before' }, index: 2 }, ...typed]);
  // A copy: the board's own object is never handed on.
  assert.notEqual((ops[0] as { item: unknown }).item, was);
  assert.equal((putBackOps('p1', was, -1, [])[0] as { index: number }).index, 0);
  // The ops apply in order: the item comes back with the words.
  const result = applyOps(boardOf(page('p1', 'One', {}, [item('x', 'sticky'), item('y', 'sticky')])), ops);
  assert.deepEqual(result.skipped, []);
  const items = result.board.pages[0]?.items ?? [];
  assert.deepEqual(items.map((entry) => entry.id), ['x', 'y', 'st_a']);
  assert.equal(items[2]?.text, 'Typed words');
});

test('the notice reads as a sentence for every kind of item that can be typed in', () => {
  const said = (type: string): string => noticeView({ kind: 'removed-editing', id: 'n', label: removedItemLabel(type) }).text;
  assert.equal(said('sticky'), 'The agent removed the sticky note you were editing.');
  assert.equal(said('text'), 'The agent removed the text you were editing.');
  assert.equal(said('shape'), 'The agent removed the shape you were editing.');
  assert.equal(said('section'), 'The agent removed the section you were editing.');
  assert.equal(said('connector'), 'The agent removed the connector you were editing.');
  assert.equal(said('mindmap'), 'The agent removed the mind map you were editing.');
  assert.deepEqual(noticeView({ kind: 'removed-editing', id: 'n', label: 'sticky note' }).actions.map((a) => a.label), ['Put it back']);
});
