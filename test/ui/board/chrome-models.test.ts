// The pure models behind the whiteboard chrome (WP-W1-E3): the toolbar's rows per width and mode, the formatting row's
// controls and operations, the page strip's rules, the notices' sentences, the pins' placement and the accessibility
// mirror's words and order. Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { itemLabel, labelContext, mirrorIds, readingOrder, stepOrder, A11Y_NODES_MAX, textOf } from '../../../src/ui/whiteboard/a11y-model.ts';
import { formatControls, formatOps, formatValues, hasFormatControls, selectionActions, selectionLabel } from '../../../src/ui/whiteboard/chrome/format-model.ts';
import { agentClashSentence, clashWhat, DRAWINGS_WORDS, noticeView, noticesMax, otherViewSentence, runNoticeAction, saveText, shortText, visibleNotices, NOTICES_VISIBLE_MAX, PRUNED_SENTENCE, REMOVED_GROUP_ID, type BandNotice } from '../../../src/ui/whiteboard/chrome/notice-model.ts';
import { LAST_PAGE_SENTENCE, checkPageName, pageMenuState, tabLabel } from '../../../src/ui/whiteboard/chrome/page-model.ts';
import type { ChromeActions, ChromeNotice, PageEntry, PinHost } from '../../../src/ui/whiteboard/chrome/port.ts';
import { boardAnchorOf, boardPinGlyph, boardPinNumbers, foldPins, planPins } from '../../../src/ui/whiteboard/chrome/pins-model.ts';
import { CONNECTORS, RAIL_NARROW, RAIL_WIDE, SHAPES, TOOLS, hintOf, toolbarPlan, zoomLabel } from '../../../src/ui/whiteboard/chrome/toolbar-model.ts';
import { emptyHintText, safeThumbnail } from '../../../src/ui/whiteboard/chrome/board-states.ts';
import { HOSTILE_STRINGS, comment, hostileAnchors, hostileItems, hostilePageOf } from './chrome-fixtures.ts';

const sticky = (id: string, extra: Record<string, unknown> = {}): BoardItem => ({ id, type: 'sticky', ...extra }) as BoardItem;
const text = (id: string, extra: Record<string, unknown> = {}): BoardItem => ({ id, type: 'text', ...extra }) as BoardItem;

// ---------------------------------------------------------------- toolbar

test('the page toolbar holds every tool and no More; the rail trades tools for More as it narrows', () => {
  const page = toolbarPlan('page', 1400, 'edit');
  assert.deepEqual(page.row, TOOLS.map((tool) => tool.id));
  assert.deepEqual(page.more, []);
  const wide = toolbarPlan('rail', RAIL_WIDE, 'edit');
  assert.deepEqual(wide.row, ['select', 'hand', 'sticky', 'text', 'draw', 'shape']);
  assert.deepEqual(wide.more, ['section', 'eraser', 'connector', 'mindmap', 'table', 'stickers', 'comment']);
  const regular = toolbarPlan('rail', RAIL_NARROW, 'edit');
  assert.deepEqual(regular.row, ['select', 'sticky', 'text', 'draw']);
  const narrow = toolbarPlan('rail', 320, 'edit');
  assert.deepEqual(narrow.row, ['select', 'sticky', 'draw']);
  // Every tool is reachable at every width: row plus More is the whole set.
  for (const width of [320, 359, 360, 439, 440, 480, 700]) {
    const plan = toolbarPlan('rail', width, 'edit');
    assert.deepEqual([...plan.row, ...plan.more].sort(), TOOLS.map((tool) => tool.id).sort(), `width ${width}`);
  }
});

test('a view mount keeps Select and Hand and nothing that changes the board, on every layout', () => {
  for (const layout of ['page', 'rail', 'phone'] as const) {
    const plan = toolbarPlan(layout, 390, 'view');
    assert.deepEqual(plan.row, ['select', 'hand'], layout);
    assert.deepEqual(plan.more, [], layout);
  }
  for (const id of toolbarPlan('page', 390, 'view').row) assert.equal(TOOLS.find((tool) => tool.id === id)?.edits, false, `${id} must not edit`);
});

test('each tool has a name, a key and a tooltip that names the key; keys do not repeat', () => {
  const keys = new Set<string>();
  for (const entry of [...TOOLS.filter((tool) => tool.id !== 'shape' && tool.id !== 'connector'), ...SHAPES, ...CONNECTORS]) {
    // Stickers has no key of its own: it opens its picker, and its tooltip is its name.
    if (entry.key === '') {
      assert.equal(entry.label, 'Stickers');
      assert.equal(hintOf(entry.label, entry.key), 'Stickers');
      continue;
    }
    assert.ok(entry.label.length > 0, entry.label);
    assert.equal(hintOf(entry.label, entry.key), `${entry.label} (${entry.key})`);
    assert.ok(!keys.has(entry.key), `key ${entry.key} used twice`);
    keys.add(entry.key);
  }
});

test('the zoom label is a whole percent and never 0%', () => {
  assert.equal(zoomLabel(1), '100%');
  assert.equal(zoomLabel(0.5), '50%');
  assert.equal(zoomLabel(0.004), '1%');
  assert.equal(zoomLabel(8), '800%');
});

// ---------------------------------------------------------------- formatting row

test('the formatting row offers only what every changeable item takes', () => {
  assert.deepEqual(formatControls([]), { color: null, size: null, font: false, align: false });
  const stickies = formatControls([sticky('a'), sticky('b')]);
  assert.equal(stickies.color, 'block');
  assert.deepEqual(stickies.size?.map((o) => o.value), ['s', 'm', 'l']);
  assert.equal(stickies.font, false);
  assert.equal(stickies.align, false);
  const texts = formatControls([text('t')]);
  assert.equal(texts.color, 'ink');
  assert.deepEqual(texts.size?.map((o) => o.value), ['s', 'm', 'l', 'xl', 'xxl']);
  assert.equal(texts.font, true);
  assert.equal(texts.align, true);
  // A sticky next to a text: no shared palette, the sizes they share, no font (a sticky has none).
  const mixed = formatControls([sticky('a'), text('t')]);
  assert.equal(mixed.color, null);
  assert.deepEqual(mixed.size?.map((o) => o.value), ['s', 'm', 'l']);
  assert.equal(mixed.font, false);
  // Pictures take nothing.
  assert.equal(hasFormatControls(formatControls([{ id: 'i', type: 'image', src: 'assets/a.png' } as BoardItem])), false);
});

test('a locked item is never formatted and does not count towards the controls', () => {
  assert.equal(hasFormatControls(formatControls([sticky('a', { lock: true })])), false);
  const ops = formatOps([sticky('a', { lock: true }), sticky('b')], { control: 'color', value: 'pink' });
  assert.deepEqual(ops, [{ op: 'set', id: 'b', props: { color: 'pink' } }]);
});

test('on touch the selection bar has Duplicate and Delete, named for what is selected', () => {
  assert.deepEqual(selectionActions([sticky('a')], false), [], 'with a mouse and keys: Delete and Ctrl+D');
  assert.deepEqual(selectionActions([], true), []);
  assert.deepEqual(selectionActions([sticky('a')], true), [
    { id: 'duplicate', label: 'Duplicate', aria: 'Duplicate the sticky note' },
    { id: 'delete', label: 'Delete', aria: 'Delete the sticky note' },
  ]);
  assert.deepEqual(selectionActions([sticky('a'), sticky('b')], true).map((a) => a.aria), ['Duplicate 2 sticky notes', 'Delete 2 sticky notes']);
  assert.deepEqual(selectionActions([sticky('a'), text('t')], true).map((a) => a.aria), ['Duplicate 2 items', 'Delete 2 items']);
  // A locked item can't be deleted or copied by a tap: only what can change counts.
  assert.deepEqual(selectionActions([sticky('a', { lock: true })], true), []);
  assert.deepEqual(selectionActions([sticky('a', { lock: true }), sticky('b')], true).map((a) => a.aria), ['Duplicate the sticky note', 'Delete the sticky note']);
});

test('a change makes one set per item that takes it, and none for an item that already has it', () => {
  const items = [sticky('a', { color: 'pink' }), sticky('b', { color: 'blue' })];
  assert.deepEqual(formatOps(items, { control: 'color', value: 'pink' }), [{ op: 'set', id: 'b', props: { color: 'pink' } }]);
  assert.deepEqual(formatOps(items, { control: 'color', value: 'pink' }).length, 1);
  assert.deepEqual(formatOps([{ id: 's', type: 'shape' } as BoardItem], { control: 'size', value: 'xl' }), [{ op: 'set', id: 's', props: { textSize: 'xl' } }], 'a shape sizes its text');
  assert.deepEqual(formatOps([sticky('a')], { control: 'size', value: 'xl' }), [], 'a sticky has no extra large');
  assert.deepEqual(formatOps([text('t')], { control: 'font', value: 'serif' }), [{ op: 'set', id: 't', props: { font: 'serif' } }]);
  assert.deepEqual(formatOps([sticky('a')], { control: 'font', value: 'serif' }), [], 'a sticky has no font');
});

test('a connector colour keeps the rest of its line and is a set on `line`', () => {
  const connector = { id: 'c', type: 'connector', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, line: { weight: 2, style: 'dashed', future: 7 } } as BoardItem;
  assert.deepEqual(formatOps([connector], { control: 'color', value: 'terracotta' }), [{ op: 'set', id: 'c', props: { line: { weight: 2, style: 'dashed', future: 7, color: 'terracotta' } } }]);
  assert.deepEqual(formatOps([{ ...connector, line: { color: 'terracotta' } } as BoardItem], { control: 'color', value: 'terracotta' }), []);
});

test('the row shows a value only when the items agree', () => {
  assert.deepEqual(formatValues([sticky('a', { color: 'pink', size: 'm' }), sticky('b', { color: 'pink', size: 'l' })]), { color: 'pink', size: null, font: null, align: null });
  assert.equal(formatValues([text('a', { font: 'serif' }), text('b', { font: 'serif' })]).font, 'serif');
  assert.equal(formatValues([text('a', { font: 'comic' })]).font, null, 'an unknown font is not shown as chosen');
});

test('a size not set is the one the item is drawn at, so the Size button can say it', () => {
  // Mutation: read only the set value: an unset sticky shows no size and its button is just "Size".
  assert.equal(formatValues([sticky('a')]).size, 'm');
  assert.equal(formatValues([sticky('a')]).color, 'yellow', 'a new sticky shows the colour it is drawn in');
  assert.equal(formatValues([sticky('a'), sticky('b', { color: 'yellow' })]).color, 'yellow', 'unset and yellow agree');
  assert.equal(formatValues([sticky('a'), sticky('b', { color: 'pink' })]).color, null, 'they differ');
  assert.equal(formatValues([text('t')]).color, 'ink');
  assert.equal(formatValues([sticky('a'), sticky('b', { size: 'm' }), { id: 's', type: 'shape' } as BoardItem]).size, 'm', 'unset and Medium agree');
  assert.equal(formatValues([sticky('a'), sticky('b', { size: 'l' })]).size, null, 'they differ');
  assert.equal(formatValues([text('a', { size: 40 })]).size, '40', 'a size in board units, as itself');
});

test('the selection is named for a screen reader', () => {
  assert.equal(selectionLabel([]), 'Nothing selected');
  assert.equal(selectionLabel([sticky('a')]), 'Sticky note selected');
  assert.equal(selectionLabel([sticky('a'), sticky('b')]), '2 sticky notes selected');
  assert.equal(selectionLabel([sticky('a'), text('b')]), '2 items selected');
});

// ---------------------------------------------------------------- pages

const pages: PageEntry[] = [
  { id: 'p1', title: 'Ideas', depth: 0 },
  { id: 'p2', title: 'Risks', depth: 0 },
  { id: 'p3', title: 'Sub', depth: 1 },
  { id: 'p4', title: 'Plans', depth: 0 },
];

test('a page name must be there and fit; a bad one says what to fix', () => {
  assert.deepEqual(checkPageName('  Risks  '), { ok: true, title: 'Risks' });
  assert.deepEqual(checkPageName('   '), { ok: false, problem: 'Give the page a name.' });
  assert.equal(checkPageName('x'.repeat(201)).ok, false);
  assert.deepEqual(checkPageName('a\nb‮'), { ok: true, title: 'a b' }, 'one line, no bidi override');
  assert.equal(tabLabel({ title: '\u0000‮' }), 'Untitled page');
});

test('the last page cannot be deleted and says why; moves stay among siblings', () => {
  assert.deepEqual(pageMenuState([{ id: 'p1', title: 'Only', depth: 0 }], 'p1'), { canDelete: false, deleteReason: LAST_PAGE_SENTENCE, canMoveEarlier: false, canMoveLater: false });
  assert.deepEqual(pageMenuState(pages, 'p1'), { canDelete: true, deleteReason: null, canMoveEarlier: false, canMoveLater: true });
  assert.equal(pageMenuState(pages, 'p4').canMoveLater, false);
  assert.equal(pageMenuState(pages, 'p4').canMoveEarlier, true);
  // The nested page has no sibling to move past.
  assert.deepEqual([pageMenuState(pages, 'p3').canMoveEarlier, pageMenuState(pages, 'p3').canMoveLater], [false, false]);
});

// ---------------------------------------------------------------- notices

const clash = (id: string, fields: Array<'position' | 'size' | 'text' | 'style' | 'removed'>, label = 'Pricing tiers') => ({ id, label, fields });

test('the agent notice says who changed how many items where, and offers Show and Undo', () => {
  const view = noticeView({ kind: 'agent-change', id: 'n1', count: 14, pageId: 'p1', pageTitle: 'Ideas', clashes: [], undoable: true, prunedUndo: false });
  assert.equal(view.text, 'The agent changed 14 items on Ideas');
  assert.deepEqual(view.actions.map((a) => a.label), ['Show', 'Undo']);
  assert.equal(view.detail, null);
  assert.equal(view.tone, 'info');
  assert.equal(noticeView({ kind: 'agent-change', id: 'n', count: 1, pageId: 'p', pageTitle: 'Ideas', clashes: [], undoable: true, prunedUndo: false }).text, 'The agent changed 1 item on Ideas');
  assert.deepEqual(noticeView({ kind: 'agent-change', id: 'n', count: 2, pageId: 'p', pageTitle: 'Ideas', clashes: [], undoable: false, prunedUndo: false }).actions.map((a) => a.label), ['Show'], 'no Undo once it ran');
});

test('when the agent removed the page its change was on, the notice names the removed page and has no Show', () => {
  const notice: ChromeNotice = { kind: 'agent-change', id: 'n', count: 7, pageId: 'p_risks', pageTitle: 'Risks', clashes: [], undoable: true, prunedUndo: false };
  const pages = [{ id: 'p_ideas', title: 'Ideas', depth: 0 }];
  const view = noticeView(notice, pages);
  assert.equal(view.text, 'The agent removed the page Risks');
  assert.deepEqual(view.actions.map((a) => a.label), ['Undo'], 'nothing is left there to show');
  // The page is still there: as before.
  assert.equal(noticeView(notice, [...pages, { id: 'p_risks', title: 'Risks', depth: 0 }]).text, 'The agent changed 7 items on Risks');
  assert.equal(noticeView(notice).text, 'The agent changed 7 items on Risks', 'no pages given: as before');
  assert.equal(noticeView({ ...notice, pageTitle: '' }, pages).text, 'The agent removed a page');
});

test('one item changed and it was the one being edited: the notice says "The agent changed" once (browser round 1)', () => {
  const view = noticeView({ kind: 'agent-change', id: 'n1', count: 1, pageId: 'p1', pageTitle: 'Page one', clashes: [clash('a', ['text'])], undoable: true, prunedUndo: true });
  assert.equal(view.text, 'The agent changed 1 item on Page one');
  assert.equal(view.detail, `You were editing it. Showing the agent’s version. ${PRUNED_SENTENCE}`);
  assert.equal([view.text, view.detail].join(' ').split('The agent changed').length - 1, 1);
  assert.equal(view.announce.split('The agent changed').length - 1, 1);
  assert.equal(agentClashSentence(3, 3), 'You were editing them. Showing the agent’s version.');
  assert.equal(agentClashSentence(1, 4), 'You were editing 1 of them. Showing the agent’s version.');
});

test('clashes are listed one by one, each with Use mine, plus one for all', () => {
  const view = noticeView({ kind: 'agent-change', id: 'n1', count: 5, pageId: 'p1', pageTitle: 'Ideas', clashes: [clash('a', ['position', 'text']), clash('b', ['removed'], 'Old note')], undoable: true, prunedUndo: true });
  assert.equal(view.tone, 'warning');
  assert.equal(view.detail, `${agentClashSentence(2, 5)} ${PRUNED_SENTENCE}`);
  // The heading already says what the agent changed, so the line says only which of them you were editing.
  assert.equal(agentClashSentence(2, 5), 'You were editing 2 of them. Showing the agent’s version.');
  assert.equal(PRUNED_SENTENCE, 'Some earlier steps can’t be undone because the agent changed those items.');
  assert.deepEqual(view.clashes.map((c) => [c.id, c.what, c.action.label]), [['a', 'position and text', 'Use mine'], ['b', 'removed', 'Use mine']]);
  assert.ok(view.actions.some((a) => a.id === 'use-mine' && a.label === 'Use mine for all'));
  assert.equal(clashWhat(['position', 'size', 'text']), 'position, size and text');
});

test('a clash from the other view says so; one clash needs no list', () => {
  assert.equal(otherViewSentence(1), '1 item also changed in your other Design Chamber view. Showing that version.');
  const one = noticeView({ kind: 'other-view', id: 'o', clashes: [clash('a', ['text'])] });
  assert.deepEqual(one.actions.map((a) => a.label), ['Use mine']);
  assert.equal(one.clashes.length, 0);
  assert.equal(noticeView({ kind: 'other-view', id: 'o', clashes: [clash('a', ['text']), clash('b', ['size'])] }).clashes.length, 2);
});

test('a broken file reads the way the spec says, with and without a last good board', () => {
  const withGood = noticeView({ kind: 'broken-file', id: 'b', reason: 'two items share the id st_1', line: 41, hasLastGood: true, canRestore: true });
  assert.equal(withGood.text, 'The agent’s last change to the board can’t be read: two items share the id st_1, line 41. Showing the last good version.');
  assert.deepEqual(withGood.actions.map((a) => a.label), ['Ask the agent to fix', 'Restore the last good version']);
  assert.equal(withGood.tone, 'error');
  const none = noticeView({ kind: 'broken-file', id: 'b', reason: 'not valid JSON.', line: null, hasLastGood: false, canRestore: false });
  assert.equal(none.text, 'This board’s file can’t be read: not valid JSON.');
  assert.deepEqual(none.actions.map((a) => a.label), ['Ask the agent to fix']);
});

test('a damaged board file is said in plain words, with what to do (no "board.json" or "JSON")', () => {
  const live = noticeView({ kind: 'broken-file', id: 'b', reason: "board.json isn't valid JSON (line 20).", line: null, hasLastGood: true, canRestore: true });
  assert.equal(live.text, 'The agent’s last change left the board file damaged (line 20), so it can’t be read. Showing the last good version.');
  assert.match(live.detail ?? '', /Ask the agent to fix it/);
  const none = noticeView({ kind: 'broken-file', id: 'b', reason: "board.json isn't valid JSON.", line: null, hasLastGood: false, canRestore: false });
  assert.equal(none.text, 'The board file is damaged, so it can’t be read.');
  assert.equal(none.detail, 'Ask the agent to fix it. The board opens again once the file reads.');
  for (const view of [live, none]) assert.doesNotMatch(`${view.text} ${view.detail}`, /JSON|board\.json/);
});

test('a failed save keeps the edit and says so; the other notices have their sentences', () => {
  const failed = noticeView({ kind: 'save-failed', id: 's', reason: 'The disk is full.' });
  assert.equal(failed.text, 'Not saved: The disk is full.');
  assert.match(failed.detail ?? '', /still on the board/);
  assert.deepEqual(failed.actions.map((a) => a.label), ['Try again']);
  assert.equal(noticeView({ kind: 'removed-editing', id: 'r', label: 'sticky' }).text, 'The agent removed the sticky you were editing.');
  assert.deepEqual(noticeView({ kind: 'removed-editing', id: 'r', label: 'sticky' }).actions.map((a) => a.label), ['Put back', 'Discard']);
  // After Undo: what is now, and Redo (never an Undo button on an undo).
  const undone = noticeView({ kind: 'agent-undone', id: 'u', count: 3 });
  assert.equal(undone.text, 'The agent’s changes to 3 items are undone.');
  assert.deepEqual(undone.actions.map((a) => [a.label, a.describe]), [['Redo', 'Redo the agent’s changes to 3 items']]);
  assert.equal(saveText({ kind: 'saving' }), 'Saving…');
  assert.equal(saveText({ kind: 'waiting' }), 'Saving… waiting for the agent to finish');
  assert.equal(saveText({ kind: 'failed', reason: 'x' }), 'Not saved');
});

test('only the newest notices show; the rest wait and are counted', () => {
  const list: ChromeNotice[] = Array.from({ length: NOTICES_VISIBLE_MAX + 2 }, (_, i) => ({ kind: 'info', id: `i${i}`, text: `n${i}`, tone: 'info' }));
  const { shown, waiting } = visibleNotices(list);
  assert.equal(shown.length, NOTICES_VISIBLE_MAX);
  assert.equal(waiting, 2);
  assert.equal(shown[shown.length - 1]?.id, `i${list.length - 1}`);
});

test('a waiting notice names what was typed, and its buttons say which item they act on', () => {
  const view = noticeView({ kind: 'removed-editing', id: 'r', label: 'sticky note', words: 'Pricing tiers for the\nlaunch' });
  assert.equal(view.text, 'The agent removed the sticky note you were editing.');
  assert.equal(view.detail, 'What you typed is kept: “Pricing tiers for the launch”');
  assert.deepEqual(view.actions.map((a) => a.describe), ['Put back sticky note “Pricing tiers for the launch”', 'Discard what you typed in sticky note “Pricing tiers for the launch”']);
  // Each spoken name holds the words on the button (label in name).
  for (const action of view.actions) assert.ok(action.describe?.startsWith(action.label));
  assert.equal(noticeView({ kind: 'removed-editing', id: 'r', label: 'sticky note' }).detail, 'What you typed is kept.');
  assert.equal(noticeView({ kind: 'removed-editing', id: 'r', label: 'sticky note', words: '  ' }).actions[0]?.describe, 'Put back sticky note');
});

const removed = (n: number): ChromeNotice[] => Array.from({ length: n }, (_, i) => ({ kind: 'removed-editing', id: `r${i}`, label: 'sticky note', words: `W${i}` }));

test('two or more waiting notices fold into one, with Put all back, Discard all and a row for each', () => {
  const { shown, waiting } = visibleNotices(removed(2));
  assert.equal(waiting, 0);
  assert.equal(shown.length, 1);
  const group = shown[0];
  assert.ok(group?.kind === 'removed-editing-all' && group.id === REMOVED_GROUP_ID);
  const view = noticeView(group);
  assert.equal(view.text, 'The agent removed 2 items you were editing.');
  assert.equal(view.detail, 'What you typed in each is kept.');
  assert.deepEqual(view.actions.map((a) => a.label), ['Put all back', 'Discard all']);
  for (const action of view.actions) assert.ok(action.describe?.startsWith(action.label));
  assert.deepEqual(view.clashes.map((row) => [row.id, row.label]), [['r0', 'Sticky note “W0”'], ['r1', 'Sticky note “W1”']]);
  assert.deepEqual(view.clashes.map((row) => [row.action.label, row.extra?.label]), [['Put back', 'Discard'], ['Put back', 'Discard']]);
  assert.equal(view.clashes[0]?.action.describe, 'Put back sticky note “W0”');
  assert.equal(view.clashes[0]?.extra?.describe, 'Discard what you typed in sticky note “W0”');
  // The same words alone and folded: a lone notice's buttons are a row's.
  const alone = noticeView(removed(1)[0] as ChromeNotice);
  assert.deepEqual(alone.actions.map((a) => [a.label, a.describe]), [['Put back', 'Put back sticky note “W0”'], ['Discard', 'Discard what you typed in sticky note “W0”']]);
  // One alone is not folded.
  assert.equal(visibleNotices(removed(1)).shown[0]?.kind, 'removed-editing');
});

test('waiting words never hide the agent notice, and a file that cannot be read is always in view (KI-99)', () => {
  const agent: ChromeNotice = { kind: 'agent-change', id: 'a', count: 2, pageId: 'p', pageTitle: 'Ideas', clashes: [], undoable: true, prunedUndo: false };
  // Mutation: keep the last three of the list as they are: the agent notice is not in view.
  const { shown, waiting } = visibleNotices([agent, ...removed(5)]);
  assert.deepEqual(shown.map((n) => n.kind), ['agent-change', 'removed-editing-all']);
  assert.equal(waiting, 0);
  const broken: ChromeNotice = { kind: 'broken-file', id: 'b', reason: 'x', line: null, hasLastGood: true, canRestore: true };
  const infos: ChromeNotice[] = Array.from({ length: 6 }, (_, i) => ({ kind: 'info', id: `i${i}`, text: `n${i}`, tone: 'info' }));
  const many = visibleNotices([broken, ...removed(3), ...infos]);
  assert.deepEqual(many.shown.map((n) => n.id), ['b', REMOVED_GROUP_ID, 'i5']);
  assert.equal(many.waiting, 5);
});

test('the rail and the phone show two notices at once, the page three', () => {
  assert.equal(noticesMax('page'), NOTICES_VISIBLE_MAX);
  assert.equal(noticesMax('rail'), 2);
  assert.equal(noticesMax('phone'), 2);
  const infos: ChromeNotice[] = Array.from({ length: 4 }, (_, i) => ({ kind: 'info', id: `i${i}`, text: `n${i}`, tone: 'info' }));
  assert.deepEqual(visibleNotices(infos, noticesMax('rail')).shown.map((n) => n.id), ['i2', 'i3']);
});

test('a touch rail shows one notice at once: its 44 px buttons would leave the board little room', () => {
  assert.equal(noticesMax('rail', true), 1);
  assert.equal(noticesMax('rail', false), 2);
  assert.equal(noticesMax('phone', true), 2);
  assert.equal(noticesMax('page', true), NOTICES_VISIBLE_MAX);
  const infos: ChromeNotice[] = Array.from({ length: 3 }, (_, i) => ({ kind: 'info', id: `i${i}`, text: `n${i}`, tone: 'info' }));
  const touch = visibleNotices(infos, noticesMax('rail', true));
  assert.deepEqual(touch.shown.map((n) => n.id), ['i2']);
  assert.equal(touch.waiting, 2);
});

// ---------------------------------------------------------------- pins

const host: PinHost = {
  toScreen: (p) => ({ x: p.x * 2 + 10, y: p.y * 2 + 20 }),
  itemFrame: (id) => (id === 'a' ? { x: 100, y: 100, w: 200, h: 100, rotation: 0 } : undefined),
  scale: () => 2,
};
const itemAnchor = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: 'item', page: 'p1', id: 'a', rect: { x: 0, y: 0, w: 50, h: 50 }, point: { x: 0.5, y: 0.5 }, text: 'Pricing tiers', ...extra });

test('a pin follows its item, and sits at its old rect, dashed, once the item is gone', () => {
  const live = planPins([comment('c1', itemAnchor())], 'p1', host);
  assert.equal(live.length, 1);
  assert.equal(live[0]?.detached, false);
  // The item's frame is 200 x 100 at (100, 100): the pin hangs on its top edge in the right half (never over the
  // middle of the words, where the click at 0.5, 0.5 was), then screen = world * 2 + offset.
  assert.deepEqual([live[0]?.x, live[0]?.y], [(100 + 200 * 0.5) * 2 + 10, 100 * 2 + 20]);
  const gone = planPins([comment('c2', itemAnchor({ id: 'zz' }))], 'p1', host);
  assert.equal(gone[0]?.detached, true);
  assert.deepEqual([gone[0]?.x, gone[0]?.y], [(0 + 50 * 0.5) * 2 + 10, 0 * 2 + 20]);
  // An area's pin sits at its point (the top right corner), never dashed: it has no item to lose.
  const area = planPins([comment('c3', itemAnchor({ kind: 'area', id: undefined, ids: ['a'], rect: { x: 10, y: 10, w: 100, h: 40 }, point: { x: 1, y: 0 } }))], 'p1', host);
  assert.deepEqual([area[0]?.x, area[0]?.y, area[0]?.detached], [110 * 2 + 10, 10 * 2 + 20, false]);
  assert.match(area[0]?.label ?? '', /^Comment \d+ on an area with 1 item: /);
});

test('pins of another page are not drawn, numbers follow creation order, a resolved pin shows a check', () => {
  const a = comment('c1', itemAnchor(), { created: '2026-12-20T10:00:05.000Z' });
  const b = comment('c2', itemAnchor({ page: 'p2' }), { created: '2026-12-20T10:00:01.000Z' });
  const c = comment('c3', itemAnchor(), { created: '2026-12-20T10:00:09.000Z', status: 'resolved' });
  assert.deepEqual([...boardPinNumbers([a, b, c])], [['c2', 1], ['c1', 2], ['c3', 3]]);
  const plans = planPins([a, b, c], 'p1', host);
  assert.deepEqual(plans.map((p) => [p.id, p.number, p.glyph]), [['c1', 2, '2'], ['c3', 3, '✓']]);
  assert.equal(boardPinGlyph({ status: 'resolved' }, 4), '✓');
  assert.deepEqual(planPins([a], null, host), []);
});

test('a hostile anchor is skipped, never drawn at a NaN position', () => {
  for (const anchor of hostileAnchors) assert.equal(boardAnchorOf({ anchor: anchor as never }), null, JSON.stringify(anchor));
  const plans = planPins(hostileAnchors.map((anchor, i) => comment(`h${i}`, anchor)), 'p1', host);
  assert.deepEqual(plans, []);
  const clamped = boardAnchorOf({ anchor: itemAnchor({ point: { x: 9, y: -3 } }) as never });
  assert.deepEqual(clamped?.point, { x: 1, y: 0 });
});

test('pins closer than a pin fold into a count at low zoom and fan out from 100%', () => {
  const near = ['c1', 'c2', 'c3'].map((id, i) => comment(id, itemAnchor({ id: undefined, kind: 'point', rect: { x: i, y: 0, w: 1, h: 1 } })));
  const plans = planPins(near, 'p1', host);
  const low = foldPins(plans, 0.5, 24);
  assert.equal(low.pins.length, 0);
  assert.deepEqual(low.clusters.map((c) => c.ids.length), [3]);
  const high = foldPins(plans, 1.5, 24);
  assert.equal(high.clusters.length, 0);
  assert.equal(high.pins.length, 3);
  assert.equal(new Set(high.pins.map((p) => p.x)).size, 3, 'fanned out into a row');
});

// ---------------------------------------------------------------- accessibility mirror

test('items are named as the spec says', () => {
  const page = {
    id: 'p',
    title: 'Ideas',
    items: [
      sticky('s1', { color: 'yellow', text: 'Pricing tiers' }),
      { id: 'sec', type: 'section', title: 'Ideas' },
      sticky('s2', { in: 'sec', text: 'Plans' }),
      { id: 'cn', type: 'connector', from: { item: 's1' }, to: { item: 's2' } },
      text('t', { text: { blocks: [{ type: 'p', runs: [{ t: 'Hello ' }, { t: 'world', b: true }] }] }, lock: true }),
    ] as BoardItem[],
  };
  const ctx = labelContext(page);
  const by = (id: string): string => itemLabel(ctx.byId.get(id) as BoardItem, ctx);
  assert.equal(by('s1'), 'Sticky, yellow: Pricing tiers');
  assert.equal(by('sec'), 'Section Ideas, 1 item');
  assert.equal(by('cn'), 'Connector from Pricing tiers to Plans');
  assert.equal(by('t'), 'Text: Hello world, locked');
  assert.equal(itemLabel({ id: 'u', type: 'hologram' } as BoardItem, ctx), 'Unknown item: hologram');
  assert.equal(itemLabel(sticky('e'), ctx), 'Sticky, empty');
  assert.equal(itemLabel({ id: 'c', type: 'connector', from: { item: 'gone' }, to: { x: 1, y: 2 } } as BoardItem, ctx), 'Connector from a missing item to a point');
});

test('Tab order reads left to right, top to bottom, a section followed by its members', () => {
  const items = [
    sticky('b', {}),
    sticky('a', {}),
    { id: 'sec', type: 'section' } as BoardItem,
    sticky('m2', { in: 'sec' }),
    sticky('m1', { in: 'sec' }),
    sticky('low', {}),
    sticky('unplaced', {}),
  ];
  const boxes = new Map([
    ['a', { x: 0, y: 0, w: 10, h: 10 }],
    ['b', { x: 300, y: 5, w: 10, h: 10 }],
    ['sec', { x: 0, y: 200, w: 400, h: 300 }],
    ['m1', { x: 20, y: 220, w: 10, h: 10 }],
    ['m2', { x: 200, y: 220, w: 10, h: 10 }],
    ['low', { x: 0, y: 700, w: 10, h: 10 }],
  ]);
  assert.deepEqual(readingOrder(items, boxes), ['a', 'b', 'sec', 'm1', 'm2', 'low', 'unplaced']);
  const order = ['a', 'b', 'c'];
  assert.equal(stepOrder(order, null, 1), 'a');
  assert.equal(stepOrder(order, null, -1), 'c');
  assert.equal(stepOrder(order, 'b', 1), 'c');
  assert.equal(stepOrder(order, 'c', 1), null, 'Tab leaves the board at the end');
  assert.equal(stepOrder(order, 'a', -1), null, 'Shift+Tab leaves it at the start');
  assert.equal(stepOrder([], null, 1), null);
});

test('a container that holds itself or a cycle still lists every item once', () => {
  const items = [{ id: 'x', type: 'section', in: 'x' } as BoardItem, { id: 'y', type: 'section', in: 'z' } as BoardItem, { id: 'z', type: 'section', in: 'y' } as BoardItem];
  const order = readingOrder(items, new Map());
  assert.ok(order.includes('x'));
  assert.ok(new Set(order).size === order.length);
});

test('at most 200 nodes: the focused item and the selection first, then the nearest', () => {
  const near = Array.from({ length: 500 }, (_, i) => `n${i}`);
  const ids = mirrorIds('f', ['s1', 's2'], near);
  assert.equal(ids.length, A11Y_NODES_MAX);
  assert.deepEqual(ids.slice(0, 3), ['f', 's1', 's2']);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(mirrorIds('n1', ['n1'], ['n1', 'n2']), ['n1', 'n2']);
});

// ---------------------------------------------------------------- hostile text through every model

/** A control or bidi character: C0, DEL, C1, the line and paragraph separators and the bidi marks. Built from code points so no invisible character sits in the source. */
const hasControl = (text: string): boolean =>
  [...text].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029 || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
  });

test('agent-written names are cut, flattened and stripped before any sentence is made', () => {
  for (const raw of HOSTILE_STRINGS) {
    const cut = shortText(raw);
    assert.ok(cut.length <= 40, `cut to 40 (${cut.length})`);
    assert.ok(!hasControl(cut), JSON.stringify(cut));
    const view = noticeView({ kind: 'agent-change', id: 'h', count: 3, pageId: 'p', pageTitle: raw, clashes: [clash('a', ['text'], raw)], undoable: true, prunedUndo: false });
    assert.ok(view.text.length < 120);
    assert.ok(!hasControl(view.text) && !hasControl(view.clashes[0]?.label ?? ''));
    const broken = noticeView({ kind: 'broken-file', id: 'b', reason: raw, line: 3, hasLastGood: true, canRestore: true });
    assert.ok(broken.text.length < 400, `a 100 KB reason is cut (${broken.text.length})`);
    assert.ok(!hasControl(broken.text));
    assert.ok(tabLabel({ title: raw }).length > 0);
    assert.ok(!hasControl(tabLabel({ title: raw })));
  }
});

test('the mirror names hostile items without a control character or a runaway length', () => {
  const page = hostilePageOf(HOSTILE_STRINGS[0] ?? '');
  const ctx = labelContext(page);
  for (const item of hostileItems()) {
    const label = itemLabel(item, ctx);
    assert.ok(label.length < 260, `${item.id}: ${label.length}`);
    assert.ok(!hasControl(label), `${item.id}: ${JSON.stringify(label)}`);
  }
  // The text is carried as text: the hostile sticky's words are in the name, not interpreted.
  assert.match(itemLabel(page.items[0] as BoardItem, ctx), /<img src=x onerror/);
  assert.equal(textOf({ id: 'x', type: 'sticky', text: HOSTILE_STRINGS[7] ?? '' } as BoardItem).length <= 80, true);
});

test('the empty hint names what works, and a thumbnail is only a blob or an image data URL', () => {
  assert.equal(emptyHintText(false, true), 'Press S, then Enter or click, for a sticky note. Or ask the agent to fill the board.');
  assert.equal(emptyHintText(true, true), 'Tap Sticky note, then tap the board. Or ask the agent to fill it.');
  assert.equal(emptyHintText(false, false), 'This board is empty.');
  assert.equal(emptyHintText(false, true, true), 'Pick a template, add a sticky with S, or ask the agent.');
  assert.equal(emptyHintText(true, true, true), 'Pick a template, add a sticky note, or ask the agent.');
  assert.equal(emptyHintText(false, false, true), 'This board is empty.');
  assert.equal(safeThumbnail('blob:https://x/1'), 'blob:https://x/1');
  assert.equal(safeThumbnail('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  for (const bad of ['https://evil.example/a.png', 'javascript:alert(1)', 'data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'file:///etc/passwd', '']) assert.equal(safeThumbnail(bad), null, bad);
  assert.equal(safeThumbnail(null), null);
});

test('every notice button does what its label says: no Redo, Undo, Show or Discard that opens something else', () => {
  // What each label must call (the chrome's action), whatever id the button carries.
  const MEANS: Readonly<Record<string, keyof ChromeActions>> = {
    Show: 'showChange',
    Undo: 'undoAgentChange',
    Redo: 'redoAgentChange',
    'Use mine': 'useMine',
    'Use mine for all': 'useMine',
    'Try again': 'retrySave',
    'Ask the agent to fix': 'askToFix',
    'Restore the last good version': 'restoreLastGood',
    'Put back': 'putBack',
    Discard: 'dismissNotice',
    'Put all back': 'putBackAll',
    'Discard all': 'discardAllTyped',
  };
  const clash = { id: 'st_1', label: 'Sticky note', fields: ['text'] } as const;
  const notices: BandNotice[] = [
    { kind: 'agent-change', id: 'a', count: 2, pageId: 'p', pageTitle: 'Ideas', clashes: [clash, { ...clash, id: 'st_2' }], undoable: true, prunedUndo: false },
    { kind: 'agent-undone', id: 'u', count: 2 },
    { kind: 'other-view', id: 'o1', clashes: [clash] },
    { kind: 'other-view', id: 'o2', clashes: [clash, { ...clash, id: 'st_2' }] },
    { kind: 'save-failed', id: 's', reason: 'The disk is full.' },
    { kind: 'broken-file', id: 'b', reason: "board.json isn't valid JSON (line 3).", line: 3, hasLastGood: true, canRestore: true },
    { kind: 'removed-editing', id: 'r', label: 'sticky note', words: 'W' },
    ...visibleNotices(removed(2)).shown,
  ];
  let seen = 0;
  for (const notice of notices) {
    const view = noticeView(notice);
    const buttons = [...view.actions.map((action) => ({ action, item: null as string | null })), ...view.clashes.flatMap((row) => [row.action, ...(row.extra ? [row.extra] : [])].map((action) => ({ action, item: row.id })))];
    for (const { action, item } of buttons) {
      const want = MEANS[action.label];
      assert.ok(want !== undefined, `a label this test does not know: ${action.label}`);
      const called: string[] = [];
      const spy = new Proxy({} as ChromeActions, { get: (_target, name) => (...args: unknown[]) => called.push(`${String(name)}(${args.join(',')})`) });
      runNoticeAction(spy, action.id, view.id, item);
      // Mutation: give Redo the id that opened Versions: it calls something else.
      assert.equal(called.length, 1, `${action.label} calls one action`);
      assert.ok(called[0]?.startsWith(`${want}(`), `${action.label} on ${notice.kind} calls ${want}, not ${called[0]}`);
      seen += 1;
    }
  }
  assert.ok(seen >= 15, `every kind of button was pressed (${seen})`);
});

test('on a design canvas the notices say drawings and wall, never board', () => {
  const broken = { kind: 'broken-file', id: 'b', reason: 'two items share an id', line: 4, canRestore: false } as const;
  const said = [
    noticeView({ kind: 'agent-change', id: 'n', count: 2, pageId: 'main', pageTitle: '', clashes: [], undoable: true, prunedUndo: false }, undefined, DRAWINGS_WORDS),
    noticeView({ kind: 'save-failed', id: 's', reason: '' }, undefined, DRAWINGS_WORDS),
    noticeView({ ...broken, hasLastGood: true }, undefined, DRAWINGS_WORDS),
    noticeView({ ...broken, hasLastGood: false }, undefined, DRAWINGS_WORDS),
    noticeView({ ...broken, reason: "board.json isn't valid JSON (line 2).", hasLastGood: true }, undefined, DRAWINGS_WORDS),
    noticeView({ ...broken, reason: "board.json isn't valid JSON (line 2).", hasLastGood: false }, undefined, DRAWINGS_WORDS),
    noticeView({ kind: 'newer-schema', id: 'z' }, undefined, DRAWINGS_WORDS),
  ];
  for (const view of said) assert.doesNotMatch(`${view.text} ${view.detail ?? ''}`, /board/i);
});

test('a notice about new items says added, not changed', () => {
  const notice = (count: number, added: number) => noticeView({ kind: 'agent-change', id: 'n', count, added, pageId: 'p', pageTitle: 'Ideas', clashes: [], undoable: true, prunedUndo: false }).text;
  assert.equal(notice(14, 14), 'The agent added 14 items on Ideas');
  assert.equal(notice(5, 4), 'The agent added 4 items and changed 1 on Ideas');
  assert.equal(notice(3, 0), 'The agent changed 3 items on Ideas');
});

test('a change to the settings alone says so, with Undo and no Show, in the board’s words and the drawings’', () => {
  const notice: ChromeNotice = { kind: 'agent-change', id: 'n', count: 0, pageId: 'p', pageTitle: 'Ideas', clashes: [], undoable: true, prunedUndo: false };
  assert.equal(noticeView(notice).text, 'The agent changed the board’s settings');
  assert.deepEqual(noticeView(notice).actions.map((action) => action.label), ['Undo']);
  assert.equal(noticeView(notice, undefined, DRAWINGS_WORDS).text, 'The agent changed the drawings’ settings');
  assert.equal(noticeView({ kind: 'agent-undone', id: 'n', count: 0 }).text, 'The agent’s change to the board’s settings is undone.');
});
