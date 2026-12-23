// View-model of notes, stickies, sections and arrows (Phase 4 C-2, `src/ui/model/note-model.ts`): the patches each change sends,
// who owns a note (the user's in `notes`, the agent's through `noteEdits`), section membership, arrow geometry, and the
// contrast of every sticky colour against the host's two themes.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LayoutJson } from '../../src/shared/layout-json.ts';
import type { PlacedNote } from '../../src/shared/wall-place.ts';
import {
  addArrowOp,
  addNoteOp,
  arrowShape,
  arrowsTouching,
  cascade,
  keysInside,
  membershipOps,
  newBox,
  nextNoteId,
  noteChangeOp,
  removeNoteOps,
  resizedBox,
  sectionAround,
  sizeForZoom,
  STICKY_COLORS,
  STICKY_CONTRAST_MIN,
  stickyContrast,
  takenIds,
} from '../../src/ui/model/note-model.ts';

// The harness host's two themes (test/ui/visual/host.html), by the token names the stylesheet uses.
const DARK = { bg: '#120f0e', fg: '#dbd7cc', muted: '#949187', success: '#76ad4f', warning: '#c67f13', error: '#da5b4a', info: '#479fe6' };
const LIGHT = { bg: '#fdfcfa', fg: '#44443d', muted: '#696960', success: '#517734', warning: '#886914', error: '#b7493f', info: '#2c6ebd' };

const layout = (extra: Partial<LayoutJson> = {}): LayoutJson => ({ schema: 'design-chamber/layout@1', ...extra }) as LayoutJson;

const userNote = (over: Record<string, unknown> = {}): PlacedNote =>
  ({ key: 'n:note-1', id: 'note-1', source: 'user', kind: 'note', box: { x: 0, y: 0, width: 400, height: 100 }, text: 'Hi', edited: false, ...over }) as PlacedNote;
const agentNote = (over: Record<string, unknown> = {}): PlacedNote => userNote({ key: 'n:a1', id: 'a1', source: 'agent', ...over });

test('every sticky colour keeps 4.5:1 text contrast in both themes', () => {
  for (const [name, theme] of [['dark', DARK], ['light', LIGHT]] as const) {
    for (const color of STICKY_COLORS) {
      const ratio = stickyContrast(theme, color);
      assert.notEqual(ratio, null, `${name} ${color}`);
      assert.ok((ratio ?? 0) >= STICKY_CONTRAST_MIN, `${name} ${color}: ${ratio}`);
    }
  }
});

test('a theme with a missing or non-colour token has no contrast to report', () => {
  assert.equal(stickyContrast({ ...DARK, warning: 'var(--x)' }, 'yellow'), null);
  assert.equal(stickyContrast({ bg: DARK.bg, fg: DARK.fg }, 'blue'), null);
});

test('ids are the next free one for the kind, counting the agent and its edits', () => {
  const taken = takenIds(layout({ notes: [{ id: 'note-1', kind: 'note', wall: 'main', x: 0, y: 0, w: 10, h: 10, text: 'a' }], noteEdits: { 'note-2': { text: 'x' } } }), ['note-3']);
  assert.equal(nextNoteId('note', taken), 'note-4');
  assert.equal(nextNoteId('arrow', taken), 'arrow-1');
});

test('a new box is centred on the point, on the 8 px grid, and grows when the wall is zoomed out', () => {
  const near = newBox('sticky', { x: 1000, y: 1000 }, 1);
  assert.deepEqual(near, { x: 824, y: 824, w: 360, h: 360 });
  const far = newBox('sticky', { x: 1000, y: 1000 }, 0.1);
  assert.ok(far.w > near.w && far.w % 8 === 0 && far.h % 8 === 0);
  assert.equal(sizeForZoom(1), 'body');
  assert.equal(sizeForZoom(0.1), 'h1');
});

test('a new note moves off one that sits exactly where it would land', () => {
  const box = { x: 100, y: 100, w: 300, h: 100 };
  assert.deepEqual(cascade(box, [], 40), box);
  const moved = cascade(box, [{ x: 100, y: 100, w: 300, h: 100 }], 40);
  assert.ok(moved.x > box.x && moved.y > box.y);
});

test('a section around boards leaves room for its title and never starts inside them', () => {
  const box = sectionAround([{ x: 0, y: 0, w: 1280, h: 800 }], 1);
  assert.ok(box !== null && box.x < 0 && box.y <= -96 - 64 && box.w >= 1280 + 128);
  const far = sectionAround([{ x: 0, y: 0, w: 1280, h: 800 }], 0.1);
  assert.ok(far !== null && far.y < (box?.y ?? 0), 'the title room grows as the view zooms out');
  assert.equal(sectionAround([], 1), null);
});

test('a board joins a section when its centre lands inside, and leaves when it does not', () => {
  const section = { x: 0, y: 0, w: 1000, h: 1000 };
  const keys = keysInside(section, [
    { key: 'a:in', box: { x: 100, y: 100, w: 200, h: 200 } },
    { key: 'a:edge', box: { x: 900, y: 100, w: 400, h: 200 } },
    { key: 'a:out', box: { x: 2000, y: 0, w: 100, h: 100 } },
  ]);
  assert.deepEqual(keys, ['a:in']);
  const stored = layout({ notes: [{ id: 'section-1', kind: 'section', wall: 'main', x: 0, y: 0, w: 1000, h: 1000, title: 'S', members: ['a:gone'] }] });
  const ops = membershipOps(stored, 'main', new Map([['a:in', { x: 100, y: 100, w: 200, h: 200 }], ['a:gone', { x: 3000, y: 0, w: 10, h: 10 }]]));
  assert.equal(ops.length, 1);
  const first = ops[0];
  assert.ok(first !== undefined && 'set' in first);
  assert.deepEqual((first.value as { members: string[] }).members, ['a:in']);
  // Another wall's section is left alone, and a drop that changes nothing sends nothing.
  assert.deepEqual(membershipOps(stored, 'other', new Map([['a:in', { x: 100, y: 100, w: 200, h: 200 }]])), []);
  assert.deepEqual(membershipOps(layout({ notes: [{ id: 'section-1', kind: 'section', wall: 'main', x: 0, y: 0, w: 1000, h: 1000, title: 'S', members: ['a:in'] }] }), 'main', new Map([['a:in', { x: 120, y: 120, w: 200, h: 200 }]])), []);
});

test('a change to the user note sets it whole; a change to the agent note goes to noteEdits and keeps what was edited before', () => {
  const stored = layout({ notes: [{ id: 'note-1', kind: 'note', wall: 'main', x: 0, y: 0, w: 400, h: 100, text: 'Hi', size: 'h2' }], noteEdits: { a1: { box: { x: 5, y: 6, w: 7, h: 8 } } } });
  const own = noteChangeOp(stored, userNote(), { text: 'Hello' });
  assert.deepEqual(own, { set: ['notes', 'note-1'], value: { id: 'note-1', kind: 'note', wall: 'main', x: 0, y: 0, w: 400, h: 100, text: 'Hello', size: 'h2' } });
  assert.equal(noteChangeOp(stored, userNote(), { text: 'Hi' }), null, 'no change, no edit');
  const agent = noteChangeOp(stored, agentNote(), { text: 'Mine' });
  assert.deepEqual(agent, { set: ['noteEdits', 'a1'], value: { box: { x: 5, y: 6, w: 7, h: 8 }, text: 'Mine' } });
  assert.equal(noteChangeOp(stored, agentNote(), { size: 'h1' }), null, 'an agent note takes text and box only');
  assert.equal(noteChangeOp(stored, userNote({ id: 'missing', key: 'n:missing' }), { text: 'x' }), null);
});

test('removing takes the user note away, marks the agent note deleted, and drops its arrows and section membership', () => {
  const stored = layout({
    notes: [
      { id: 'note-1', kind: 'note', wall: 'main', x: 0, y: 0, w: 4, h: 4, text: 'a' },
      { id: 'arrow-1', kind: 'arrow', wall: 'main', from: 'n:note-1', to: 'a:home@laptop', shape: 'straight' },
      { id: 'section-1', kind: 'section', wall: 'main', x: 0, y: 0, w: 9, h: 9, title: 'S', members: ['n:note-1', 'a:home@laptop'] },
    ],
  });
  assert.deepEqual(arrowsTouching(stored, 'n:note-1'), ['arrow-1']);
  const ops = removeNoteOps(stored, userNote(), arrowsTouching(stored, 'n:note-1'));
  assert.deepEqual(ops[0], { remove: ['notes', 'arrow-1'] });
  assert.deepEqual(ops[1], { remove: ['notes', 'note-1'] });
  assert.deepEqual(ops[2], { set: ['notes', 'section-1'], value: { id: 'section-1', kind: 'section', wall: 'main', x: 0, y: 0, w: 9, h: 9, title: 'S', members: ['a:home@laptop'] } });
  assert.deepEqual(removeNoteOps(layout(), agentNote(), [])[0], { set: ['noteEdits', 'a1'], value: { deleted: true } });
});

test('the ops that add a note, a sticky, a section and an arrow', () => {
  const box = { x: 8, y: 16, w: 640, h: 160 };
  assert.deepEqual(addNoteOp('note', 'note-1', 'main', box, 'T'), { set: ['notes', 'note-1'], value: { id: 'note-1', kind: 'note', wall: 'main', ...box, text: 'T', size: 'h2' } });
  assert.deepEqual(addNoteOp('sticky', 'sticky-1', 'main', box, 'T', { color: 'blue' }), { set: ['notes', 'sticky-1'], value: { id: 'sticky-1', kind: 'sticky', wall: 'main', ...box, text: 'T', color: 'blue' } });
  assert.deepEqual(addNoteOp('section', 'section-1', 'main', box, 'Landing', { members: ['a:x'] }), { set: ['notes', 'section-1'], value: { id: 'section-1', kind: 'section', wall: 'main', ...box, title: 'Landing', members: ['a:x'] } });
  assert.deepEqual(addArrowOp('arrow-1', 'main', 'n:note-1', 'a:x'), { set: ['notes', 'arrow-1'], value: { id: 'arrow-1', kind: 'arrow', wall: 'main', from: 'n:note-1', to: 'a:x', shape: 'straight' } });
});

test('resizing keeps the opposite corner, the kind minimum and the square of a sticky', () => {
  const from = { x: 100, y: 100, w: 400, h: 300 };
  assert.deepEqual(resizedBox('note', from, 'se', 50, 20), { x: 100, y: 100, w: 450, h: 320 });
  assert.deepEqual(resizedBox('note', from, 'nw', 50, 20), { x: 150, y: 120, w: 350, h: 280 });
  assert.deepEqual(resizedBox('note', from, 'se', -900, -900), { x: 100, y: 100, w: 160, h: 64 });
  const square = resizedBox('sticky', { x: 0, y: 0, w: 300, h: 300 }, 'se', 100, 20, true);
  assert.equal(square.w, square.h);
});

test('an arrow leaves each box on the line between their centres, stops short of it, and bends at right angles when asked', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };
  const b = { x: 400, y: 0, w: 100, h: 100 };
  const straight = arrowShape(a, b, 'straight', 10);
  assert.equal(straight.points.length, 2);
  assert.ok((straight.points[0]?.x ?? 0) > 100 && (straight.points[1]?.x ?? 999) < 400);
  assert.ok(straight.head.startsWith('M '));
  const elbow = arrowShape(a, { x: 400, y: 300, w: 100, h: 100 }, 'elbow', 10);
  assert.equal(elbow.points.length, 4);
  assert.ok(elbow.path.startsWith('M ') && elbow.path.includes(' L '));
  // Two boxes on top of each other do not break the shape.
  assert.doesNotThrow(() => arrowShape(a, a, 'straight', 10));
});
