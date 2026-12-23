// The numbers of "Watch the agent build" (documentation/specs/phase-5-watch.md, parts 3 and 5) and how they fit together.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EDIT_ID_PATTERN,
  GUARD_ANCHOR_CHARS,
  GUARD_HELD_BYTES_MAX,
  GUARD_HELD_EDITS_MAX,
  GUARD_HELD_MS_MAX,
  GUARD_PUT_BACKS_MAX,
  GUARD_QUIET_TURN_MS,
  GUARD_SETTLE_MS,
  GUARD_WRITE_TRIES_MAX,
  KEPT_LIST_MAX,
  KEPT_WORDS_MAX,
} from '../../../src/shared/limits.ts';
import type { KeptResponse } from '../../../src/shared/api.ts';
import type { ChangeEvent, KeptEntry } from '../../../src/shared/types.ts';
import { BEHIND_MS_MAX, PAUSED_STEPS_MAX, READY_WAIT_MS, SAVE_MS_MAX, SAVE_STEPS_MAX, STEP_MIN_MS, STEP_MS, TURN_TAIL_MS_MAX, type WatchStep } from '../../../src/shared/watch/types.ts';

test('the pace is the spec table, and the most steps one save may have fit in the longest it may play', () => {
  assert.deepEqual([STEP_MS, STEP_MIN_MS, SAVE_MS_MAX, SAVE_STEPS_MAX, BEHIND_MS_MAX, TURN_TAIL_MS_MAX], [1_200, 250, 12_000, 48, 20_000, 8_000]);
  assert.deepEqual([PAUSED_STEPS_MAX, READY_WAIT_MS], [96, 3_000]);
  assert.ok(SAVE_STEPS_MAX * STEP_MIN_MS <= SAVE_MS_MAX);
});

test('the guard caps are the spec numbers', () => {
  assert.deepEqual([GUARD_HELD_EDITS_MAX, GUARD_HELD_BYTES_MAX, GUARD_PUT_BACKS_MAX, GUARD_WRITE_TRIES_MAX, KEPT_LIST_MAX, KEPT_WORDS_MAX], [500, 1024 * 1024, 20, 3, 100, 80]);
  assert.deepEqual([GUARD_SETTLE_MS, GUARD_QUIET_TURN_MS, GUARD_HELD_MS_MAX], [1_500, 2 * 60_000, 30 * 60_000]);
  assert.deepEqual([...GUARD_ANCHOR_CHARS], [64, 32, 16], 'longest first');
});

test('the shapes survive the wire: a step, a kept entry, a kept event, and an event from before this feature', () => {
  const step: WatchStep = { id: 's2-1', kind: 'add', hold: ['st_1'], at: ['st_1'], words: { key: 'note', name: null, count: 1 } };
  const entry: KeptEntry = { id: 'e_abcdefgh', at: '2026-12-22T10:00:00.000Z', state: 'lost', what: { kind: 'text', where: 'Home', words: 'Fresh beans' }, canUseAgents: false };
  const events: ChangeEvent[] = [{ seq: 1, slug: 'shop', kind: 'files', files: ['screens/home.html'] }, { seq: 2, slug: 'shop', kind: 'kept' }];
  assert.match(entry.id, EDIT_ID_PATTERN);
  assert.deepEqual(JSON.parse(JSON.stringify({ step, entry, events })), { step, entry, events });
});

test('the kept answer says when the guard stopped and when old edits lost protection, both at once and with no entries', () => {
  const answer: KeptResponse = { entries: [], more: 0, stopped: true, dropped: true };
  assert.deepEqual(JSON.parse(JSON.stringify(answer)), { entries: [], more: 0, stopped: true, dropped: true });
  // @ts-expect-error: both flags are required, so no route or fake can leave one out.
  const missing: KeptResponse = { entries: [], more: 0 };
  assert.equal('stopped' in missing, false);
});
