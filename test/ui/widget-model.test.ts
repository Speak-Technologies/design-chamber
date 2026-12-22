// The editor's side of the widgets (WP-W8): where a new one goes, which control a point is on (turned widgets
// included), the edits its controls make and the countdown kept on this computer.
// Mutations that must turn it red: step off by corner instead of centre; give a new checklist a stored height; ignore the item's turn when hitting; drop an
// agent's extra task keys; let a paused timer run on; trust a stored timer that isn't numbers.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardItem, BoardPage } from '../../src/shared/board/schema.ts';
import { controlAt, draftTasks, lengthOps, listOps, newWidgetOps, parseLength, readTimers, runTimer, timerShown, toggleTaskOps } from '../../src/ui/model/board/widget-model.ts';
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
