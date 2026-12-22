// The built-in widgets (WP-W8): the file's keys, what a counter counts, what the scene draws and where the controls
// are. A kind this version doesn't have (the dropped poll) opens as a placeholder and is written back untouched.
// Mutations that must turn it red: count text items; count stickers under a colour; forget nested sections; keep the
// checklist at its stored height; rewrite a poll item on save.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseBoard } from '../../../src/shared/board/parse.ts';
import { defaultSize } from '../../../src/shared/board/placement.ts';
import { buildItem, type ItemContext, type SceneItem, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { lightLook } from '../../../src/shared/board/scene/look.ts';
import { BOARD_WIDGETS, type BoardItem } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { checklistHeight, counterReading, formatClock, tasksOf, timerSecondsOf, WIDGET_ROW, widgetControls } from '../../../src/shared/board/widgets.ts';

const as = (item: Record<string, unknown>): BoardItem => item as unknown as BoardItem;
const boardText = (items: unknown[]): string => JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 'One', items }] });

const built = (item: BoardItem, extra: Partial<ItemContext> = {}): SceneItem => {
  const node = buildItem(item, { look: lightLook, frameOf: () => undefined, ...extra });
  assert.ok(node);
  return node;
};
const words = (prims: readonly ScenePrim[]): string[] =>
  prims.flatMap((prim) => {
    if (prim.kind === 'group-clip') return words(prim.prims);
    if (prim.kind === 'text') return [prim.layout.lines.map((line) => line.spans.map((span) => span.text).join('')).join(' ')];
    if (prim.kind === 'placeholder') return [prim.label];
    return [];
  });

const widget = (kind: string, extra: Record<string, unknown> = {}): BoardItem => as({ id: 'w1', type: 'widget', widget: kind, x: 10, y: 20, ...extra });

test('only counter, checklist and timer exist', () => {
  assert.deepEqual([...BOARD_WIDGETS], ['counter', 'checklist', 'timer']);
});

test('a board holding a poll, or a kind from a newer version, opens with a warning and is written back as it was', () => {
  const poll = { id: 'w_poll', type: 'widget', x: 0, y: 0, widget: 'poll', question: 'Lunch?', options: ['soup'], tasks: 'not a list' };
  const parsed = parseBoard(boardText([poll]));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.problems.some((problem) => problem.fatal), false);
  assert.match(parsed.problems[0]?.message ?? '', /"poll".*kept and shown as a placeholder/);
  const written = JSON.parse(serializeBoard(parsed.board)) as { pages: { items: unknown[] }[] };
  assert.deepEqual(written.pages[0]?.items[0], poll);
  const node = built(as(poll));
  assert.deepEqual(words(node.prims), ['This widget isn’t available in this version.']);
  assert.deepEqual(widgetControls(as(poll), node.box), []);
});

test('a widget keys are checked: too many tasks, a task with no words and a length out of range are refused', () => {
  const ok = (extra: Record<string, unknown>): boolean => parseBoard(boardText([{ id: 'w', type: 'widget', x: 0, y: 0, ...extra }])).ok;
  assert.equal(ok({ widget: 'checklist', tasks: [{ text: 'a' }, { text: 'b', done: true, note: 'kept' }] }), true);
  assert.equal(ok({ widget: 'checklist', tasks: Array.from({ length: 51 }, () => ({ text: 'a' })) }), false);
  assert.equal(ok({ widget: 'checklist', tasks: [{ done: true }] }), false);
  assert.equal(ok({ widget: 'checklist', tasks: [{ text: 'x'.repeat(201) }] }), false);
  assert.equal(ok({ widget: 'checklist', tasks: 'soup' }), false);
  assert.equal(ok({ widget: 'timer', seconds: 90 }), true);
  assert.equal(ok({ widget: 'timer', seconds: 0 }), false);
  assert.equal(ok({ widget: 'timer', seconds: 6000 }), false);
  assert.equal(ok({ widget: 'counter', section: 'gone', countColor: 'pink' }), true);
  assert.equal(ok({}), false);
});

const PAGE: BoardItem[] = [
  as({ id: 'sec', type: 'section', title: 'Ideas', x: 0, y: 0 }),
  as({ id: 'inner', type: 'section', title: 'Later', x: 0, y: 0, in: 'sec' }),
  as({ id: 's1', type: 'sticky', color: 'pink', in: 'sec' }),
  as({ id: 's2', type: 'sticky', in: 'inner' }),
  as({ id: 's3', type: 'sticky', color: 'pink' }),
  as({ id: 's4', type: 'sticky', color: 'not-a-colour' }),
  as({ id: 'k1', type: 'sticker', name: 'star', in: 'sec' }),
  as({ id: 't1', type: 'text', text: 'not counted', in: 'sec' }),
  as({ id: 'd1', type: 'dot', in: 'sec' }),
];

test('a counter counts sticky notes and stickers only, by section (nested too) and colour', () => {
  const read = (extra: Record<string, unknown>) => counterReading(PAGE, widget('counter', extra));
  assert.deepEqual(read({}), { count: 5, caption: 'Sticky notes and stickers' });
  assert.deepEqual(read({ section: 'sec' }), { count: 3, caption: 'Sticky notes and stickers in Ideas' });
  assert.deepEqual(read({ countColor: 'pink' }), { count: 2, caption: 'Pink sticky notes' });
  // A missing or unknown colour draws yellow, so it counts as yellow.
  assert.deepEqual(read({ countColor: 'yellow' }), { count: 2, caption: 'Yellow sticky notes' });
  assert.deepEqual(read({ section: 'sec', countColor: 'pink' }), { count: 1, caption: 'Pink sticky notes in Ideas' });
  assert.deepEqual(read({ section: 'gone' }), { count: 0, caption: 'That section was removed' });
  assert.deepEqual(read({ section: 's1' }), { count: 0, caption: 'That section was removed' });
  const node = built(widget('counter', { section: 'sec', title: 'Votes in' }), { items: () => PAGE });
  assert.deepEqual(words(node.prims), ['Votes in', '3', 'Sticky notes and stickers in Ideas']);
});

test('a checklist grows to hold its rows, and each row is a 44 unit control', () => {
  const tasks = [{ text: 'Book the room', done: true }, { text: 'Send invites' }, { text: 'Order lunch' }];
  const item = widget('checklist', { title: 'Offsite', tasks, h: 60 });
  const node = built(item);
  assert.equal(node.box.h, checklistHeight(3));
  assert.deepEqual(words(node.prims), ['Offsite', '1 of 3', 'Book the room', 'Send invites', 'Order lunch']);
  const controls = widgetControls(item, node.box);
  assert.deepEqual(controls.map((control) => control.id), ['task:0', 'task:1', 'task:2']);
  assert.ok(controls.every((control) => control.box.h >= 44 && control.box.y + control.box.h <= node.box.y + node.box.h));
  assert.equal(controls[1]?.box.y, (controls[0]?.box.y ?? 0) + WIDGET_ROW);
  assert.deepEqual(defaultSize(widget('checklist', { tasks })), { w: 280, h: checklistHeight(3) });
  assert.deepEqual(words(built(widget('checklist')).prims), ['Checklist', 'Nothing on the list yet']);
});

test('hostile task values read as empty rows, never as anything else', () => {
  assert.deepEqual(tasksOf(widget('checklist', { tasks: [null, 7, { text: { toString: 1 }, done: 'yes' }] })), [{ text: '', done: false }, { text: '', done: false }, { text: '', done: false }]);
  assert.equal(timerSecondsOf(widget('timer', { seconds: 'soon' })), 300);
  assert.equal(timerSecondsOf(widget('timer', { seconds: 1e9 })), 5999);
  assert.equal(formatClock(5999), '99:59');
  assert.equal(formatClock(65), '01:05');
});

test('a timer shows its length where nothing is running, and this computer countdown where it is', () => {
  const item = widget('timer', { seconds: 90 });
  assert.deepEqual(words(built(item).prims), ['Timer', '01:30', 'Start', 'Reset']);
  assert.deepEqual(words(built(item, { timer: () => ({ phase: 'running', seconds: 42 }) }).prims), ['Timer', '00:42', 'Pause', 'Reset']);
  assert.deepEqual(words(built(item, { timer: () => ({ phase: 'paused', seconds: 42 }) }).prims), ['Paused', '00:42', 'Resume', 'Reset']);
  assert.deepEqual(words(built(item, { timer: () => ({ phase: 'done', seconds: 0 }) }).prims), ['Time’s up', '00:00', 'Start', 'Reset']);
  const node = built(item);
  const controls = widgetControls(item, node.box);
  assert.deepEqual(controls.map((control) => control.id), ['run', 'reset']);
  for (const control of controls) {
    assert.ok(control.box.h >= 44 && control.box.w >= 44);
    assert.ok(control.box.x >= node.box.x && control.box.x + control.box.w <= node.box.x + node.box.w);
  }
});
