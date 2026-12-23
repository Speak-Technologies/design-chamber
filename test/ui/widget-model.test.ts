// The editor's side of the widgets (WP-W8): where a new one goes, which control a point is on (turned widgets
// included), the edits its controls make and the countdown kept on this computer.
// Mutations that must turn it red: step off by corner instead of centre; give a new checklist a stored height; ignore the item's turn when hitting; drop an
// agent's extra task keys; let a paused timer run on; trust a stored timer that isn't numbers.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { duplicateItems } from '../../src/guest/whiteboard/clipboard.ts';
import { renameOp } from '../../src/shared/board/rebase.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../src/shared/board/schema.ts';
import { duplicateOps } from '../../src/ui/model/board/tools/item-ops.ts';
import { controlAt, draftTasks, lengthOps, listOps, newWidgetOps, parseLength, readTimers, runTimer, stageControls, timerShown, toggleTaskOps } from '../../src/ui/model/board/widget-model.ts';
import type { ToolItem } from '../../src/ui/model/board/tools/create.ts';

const as = (item: Record<string, unknown>): BoardItem => item as unknown as BoardItem;
const page = { id: 'p1', title: 'One', items: [] } as BoardPage;
const none = (): boolean => false;

test('a new widget goes in the middle of the view, into the section there, a step off one already at that spot', () => {
  const section: ToolItem = { id: 'sec', type: 'section', frame: { x: -500, y: -500, w: 1000, h: 1000, rotation: 0 }, z: 0, locked: false, parent: null };
  const first = newWidgetOps(page, 'counter', { x: 0, y: 0 }, [section], none);
  const add = first.ops[0];
  assert.equal(add?.op, 'add');
  if (add?.op !== 'add') return;
  assert.deepEqual(add.item, { id: first.id, type: 'widget', widget: 'counter', x: -120, y: -80, w: 240, h: 160, by: 'user', in: 'sec' });
  const there: ToolItem = { id: 'w', type: 'widget', frame: { x: -120, y: -80, w: 240, h: 160, rotation: 0 }, z: 1, locked: false, parent: null };
  const second = newWidgetOps(page, 'counter', { x: 0, y: 0 }, [there], none).ops[0];
  assert.equal(second?.op === 'add' && second.item.x, -88);
  // A timer is bigger than the counter there, and still steps off its middle.
  const timer = newWidgetOps(page, 'timer', { x: 0, y: 0 }, [there], none).ops[0];
  assert.equal(timer?.op === 'add' && timer.item.x, -98);
  const list = newWidgetOps(page, 'checklist', { x: 0, y: 0 }, [], none).ops[0];
  assert.equal(list?.op === 'add' && 'h' in list.item, false);
});

const checklist = as({ id: 'w', type: 'widget', widget: 'checklist', x: 0, y: 0, title: 'Offsite', tasks: [{ text: 'Room', done: false, who: 'Ana' }, { text: 'Lunch', done: true }] });
const frame = { x: 0, y: 0, w: 280, h: 148, rotation: 0 };

test('the control under a point, turned with its widget', () => {
  assert.equal(controlAt(checklist, frame, { x: 30, y: 74 })?.id, 'task:0');
  assert.equal(controlAt(checklist, frame, { x: 30, y: 118 })?.id, 'task:1');
  assert.equal(controlAt(checklist, frame, { x: 30, y: 20 }), null);
  // Half a turn about the middle (140, 74): the second row is now above it.
  assert.equal(controlAt(checklist, { ...frame, rotation: 180 }, { x: 250, y: 30 })?.id, 'task:1');
});

test('ticking flips one task and keeps what else the agent wrote on it', () => {
  assert.deepEqual(toggleTaskOps(checklist, 0), [{ op: 'set', id: 'w', props: { tasks: [{ text: 'Room', done: true, who: 'Ana' }, { text: 'Lunch', done: true }] } }]);
  assert.deepEqual(toggleTaskOps(checklist, 9), []);
});

test('ticking a done task unticks it', () => {
  assert.deepEqual(toggleTaskOps(checklist, 1), [{ op: 'set', id: 'w', props: { tasks: [{ text: 'Room', done: false, who: 'Ana' }, { text: 'Lunch', done: false }] } }]);
});

test('the list editor saves one change: empty rows dropped, extra keys kept with their row, nothing when nothing changed', () => {
  const drafts = draftTasks(checklist);
  assert.deepEqual(listOps(checklist, 'Offsite', drafts, 200), []);
  assert.deepEqual(listOps(checklist, '  New  name ', [drafts[1] ?? { text: '', done: false, from: null }, { text: '  ', done: false, from: null }, { ...(drafts[0] ?? { text: '', done: false, from: null }), text: 'Big  room' }], 200), [
    { op: 'set', id: 'w', props: { tasks: [{ text: 'Lunch', done: true }, { text: 'Big room', done: false, who: 'Ana' }], title: 'New name' } },
  ]);
  assert.deepEqual(listOps(checklist, '', drafts, 200), [{ op: 'set', id: 'w', props: { title: null } }]);
});

test('a length is minutes, or minutes and seconds, up to 99:59', () => {
  assert.equal(parseLength('5'), 300);
  assert.equal(parseLength(' 1:30 '), 90);
  assert.equal(parseLength('0:05'), 5);
  assert.equal(parseLength('99:59'), 5999);
  for (const wrong of ['', '0', '1:75', '100', 'ten', '1:5', '-2']) assert.equal(parseLength(wrong), null, wrong);
  const timer = as({ id: 't', type: 'widget', widget: 'timer' });
  assert.deepEqual(lengthOps(timer, 300), []);
  assert.deepEqual(lengthOps(timer, 60), [{ op: 'set', id: 't', props: { seconds: 60 } }]);
});

test('a countdown: start, pause, resume, run out, start over, and a new length starts again', () => {
  const started = runTimer(undefined, 60, 1_000);
  assert.deepEqual(timerShown(started, 60, 1_000), { phase: 'running', seconds: 60 });
  assert.deepEqual(timerShown(started, 60, 21_500), { phase: 'running', seconds: 40 });
  const paused = runTimer(started, 60, 21_000);
  assert.deepEqual(timerShown(paused, 60, 900_000), { phase: 'paused', seconds: 40 });
  const resumed = runTimer(paused, 60, 900_000);
  assert.deepEqual(timerShown(resumed, 60, 910_000), { phase: 'running', seconds: 30 });
  assert.deepEqual(timerShown(resumed, 60, 2_000_000), { phase: 'done', seconds: 0 });
  assert.deepEqual(timerShown(runTimer(resumed, 60, 2_000_000), 60, 2_000_000), { phase: 'running', seconds: 60 });
  assert.deepEqual(timerShown(started, 90, 1_000), { phase: 'idle', seconds: 90 });
});

test('what storage gives back is checked', () => {
  assert.deepEqual(readTimers({ a: { seconds: 60, endsAt: 5 }, b: { seconds: 60, leftMs: 3 }, c: { seconds: '60', endsAt: 5 }, d: { seconds: 60, endsAt: -1 }, e: null }), { a: { seconds: 60, endsAt: 5 }, b: { seconds: 60, leftMs: 3 } });
  for (const junk of [null, 7, 'x', [1]]) assert.deepEqual(readTimers(junk), {});
});

test('a counter copied without its section keeps it, and a widget this version does not have is never repointed', () => {
  const section = as({ id: 'sec', type: 'section', x: 0, y: 0, w: 600, h: 400 });
  const counter = as({ id: 'c1', type: 'widget', widget: 'counter', x: 10, y: 10, w: 240, h: 160, in: 'sec', section: 'sec' });
  const poll = as({ id: 'p9', type: 'widget', widget: 'poll', x: 10, y: 200, w: 240, h: 160, in: 'sec', section: 'sec' });
  const from = { schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 'One', items: [section, counter, poll] }] } as unknown as BoardFile;
  const sections = (ops: readonly { op: string }[]): unknown[] => ops.flatMap((op) => ('item' in op ? [(op as unknown as { item: { type: string; section?: string } }).item] : [])).filter((item) => (item as { type: string }).type === 'widget').map((item) => (item as { section?: string }).section);
  const target = from.pages[0] as BoardPage;
  const alone = duplicateOps(target, ['c1'], { dx: 20, dy: 20 }, (id) => target.items.some((item) => item.id === id));
  assert.deepEqual(sections(alone.ops), ['sec']);
  const pasted = duplicateItems(from, ['c1']);
  assert.ok(pasted.ok);
  assert.deepEqual(sections(pasted.ops), ['sec']);
  // With the section: the counter follows the copy, the poll stays as it was.
  const whole = duplicateItems(from, ['sec']);
  assert.ok(whole.ok);
  const [counted, kept] = sections(whole.ops);
  assert.notEqual(counted, 'sec');
  assert.equal(kept, 'sec');
  const renamed = renameOp(new Map([['sec', 'sec-2']]), { op: 'add', page: 'p1', item: { ...(poll as unknown as Record<string, string | number>) } });
  assert.equal(renamed.op === 'add' && renamed.item.section, 'sec');
});

// Mutations that must turn it red: ignore the box (a covered widget could be pressed); forget the item's turn; list in z-order.
test('while presenting only the controls on the section show, in reading order, where the turned widget has them', () => {
  const list = (id: string, extra: Record<string, unknown> = {}): BoardItem => as({ id, type: 'widget', widget: 'checklist', tasks: [{ text: 'a' }, { text: 'b' }], ...extra });
  const items = [list('below'), as({ id: 't', type: 'widget', widget: 'timer' }), as({ id: 'n', type: 'widget', widget: 'counter' }), as({ id: 'p', type: 'widget', widget: 'poll' }), list('outside')];
  const frames: Record<string, { x: number; y: number; w: number; h: number; rotation: number }> = {
    below: { x: 0, y: 400, w: 280, h: 148, rotation: 0 },
    t: { x: 0, y: 0, w: 260, h: 176, rotation: 0 },
    n: { x: 300, y: 0, w: 240, h: 160, rotation: 0 },
    p: { x: 300, y: 200, w: 240, h: 160, rotation: 0 },
    outside: { x: 2000, y: 0, w: 280, h: 148, rotation: 0 },
  };
  const at = (box: { x: number; y: number; w: number; h: number } | null): string[] => stageControls(items, (id) => frames[id], box).map((c) => `${c.id} ${c.control}`);
  assert.deepEqual(at({ x: -20, y: -20, w: 700, h: 600 }), ['t run', 't reset', 'below task:0', 'below task:1']);
  assert.deepEqual(at(null), ['t run', 't reset', 'outside task:0', 'outside task:1', 'below task:0', 'below task:1']);
  // A control whose middle is off the section is not offered, though part of its widget shows.
  assert.deepEqual(at({ x: -20, y: -20, w: 700, h: 100 }), []);
  const turned = stageControls([list('below')], () => ({ x: 0, y: 0, w: 280, h: 148, rotation: 180 }), null);
  assert.deepEqual(turned.map((c) => [Math.round(c.center.x), Math.round(c.center.y), c.rotation]), [[140, 74, 180], [140, 30, 180]]);
});
