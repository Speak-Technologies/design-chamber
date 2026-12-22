// Find and replace in notes (AD-H7; WP-C6): which notes count, the text each shows, its wall, and the patch.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteTextsOf, planNotesReplace } from '../../src/shared/find-notes.ts';
import { parseLayoutText } from '../../src/shared/layout-json.ts';

const RAW = JSON.stringify({
  schema: 'design-chamber/layout@1',
  notes: [
    { id: 'u1', kind: 'sticky', wall: 'second', x: 0, y: 0, w: 100, h: 100, text: 'Sign in here' },
    { id: 'u2', kind: 'section', wall: 'main', x: 0, y: 0, w: 100, h: 100, title: 'Sign in', members: [] },
  ],
  noteEdits: { a2: { text: 'Edited sign in' }, a3: { deleted: true } },
});
const AGENT = [
  { id: 'a1', kind: 'note', text: 'Sign in first' },
  { id: 'a2', kind: 'sticky', wall: 'main', text: 'Old text' },
  { id: 'a3', kind: 'note', text: 'Deleted sign in' },
  { id: 'a4', kind: 'section', text: 'Sign in' },
];

const parsed = parseLayoutText(RAW);
assert.ok(parsed.state === 'ok');

test('the user notes first, then the agent notes with the user text over them; never a section or a deleted note', () => {
  assert.deepEqual(
    noteTextsOf(parsed.layout, AGENT).map((one) => [one.id, one.owner, one.wall, one.text]),
    [
      ['u1', 'user', 'second', 'Sign in here'],
      ['a1', 'agent', null, 'Sign in first'],
      ['a2', 'agent', 'main', 'Edited sign in'],
    ],
  );
});

test('the patch: the user note in place, the agent note as a noteEdits text; a deleted or section id is gone', () => {
  const plan = planNotesReplace(parsed.raw, parsed.layout, AGENT, ['u1', 'a1', 'a2'], 'sign in', 'Log in', { matchCase: false, wholeWord: false });
  assert.ok(typeof plan === 'object');
  assert.equal(plan.count, 3);
  assert.deepEqual(
    plan.ops.map((op) => JSON.stringify(op)),
    [
      JSON.stringify({ target: { at: 'notes', id: 'u1' }, value: { id: 'u1', kind: 'sticky', wall: 'second', x: 0, y: 0, w: 100, h: 100, text: 'Log in here' } }),
      JSON.stringify({ target: { at: 'noteEdits', id: 'a1' }, value: { text: 'Log in first' } }),
      JSON.stringify({ target: { at: 'noteEdits', id: 'a2' }, value: { text: 'Edited Log in' } }),
    ],
  );
  for (const id of ['a3', 'a4', 'u2', 'nope']) assert.equal(planNotesReplace(parsed.raw, parsed.layout, AGENT, [id], 'sign in', 'x', { matchCase: false, wholeWord: false }), 'gone', id);
  assert.equal(planNotesReplace(parsed.raw, parsed.layout, AGENT, ['u1'], 'Sign in here', '   ', { matchCase: true, wholeWord: false }), 'empty');
  assert.equal(planNotesReplace(parsed.raw, parsed.layout, AGENT, ['u1'], 'Sign', 'x'.repeat(600), { matchCase: true, wholeWord: false }), 'too-long');
  assert.equal(planNotesReplace(parsed.raw, parsed.layout, AGENT, ['u1'], 'Sign', 'x', { matchCase: true, wholeWord: false }, 10_000), 'too-many');
  // Screen text may hold a zero-width space; a note may not (the note reader would drop it), so the Replace is refused.
  assert.equal(planNotesReplace(parsed.raw, parsed.layout, AGENT, ['u1'], 'Sign', 'x\u200by', { matchCase: true, wholeWord: false }), 'characters');
});
