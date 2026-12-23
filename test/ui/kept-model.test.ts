import assert from 'node:assert/strict';
import { test } from 'node:test';

import { register } from '../../src/guest/fakes/kept.ts';
import type { FakeLane, FakeRouteHandler } from '../../src/guest/fakes/lane.ts';
import type { KeptResponse } from '../../src/shared/api.ts';
import type { KeptEntry } from '../../src/shared/types.ts';
import { KEPT_DROPPED_TEXT, KEPT_NO_UNDO_TEXT, KEPT_STOPPED_TEXT, keptView } from '../../src/ui/model/kept-model.ts';

const entry = (over: Partial<KeptEntry> = {}): KeptEntry => ({ id: 'e_1', at: '2026-01-01T00:00:00.000Z', state: 'kept', what: { kind: 'item', where: 'Plan', words: 'Buy milk' }, canUseAgents: true, ...over });
const list = (over: Partial<KeptResponse> = {}): KeptResponse => ({ entries: [], more: 0, stopped: false, dropped: false, ...over });

test('nothing kept says nothing', () => {
  const view = keptView(list());
  assert.equal(view.button, null);
  assert.deepEqual(view.notes, []);
});

test('kept and lost each read as a sentence', () => {
  const view = keptView(list({ entries: [entry(), entry({ id: 'e_2', state: 'lost', canUseAgents: false, what: { kind: 'item', where: 'Home', words: 'Headline' } })] }));
  assert.equal(view.button, "Kept 1 of your changes, couldn’t keep 1");
  assert.equal(view.tone, 'warning');
  assert.equal(view.lines[0]?.text, 'Kept your change to “Buy milk” on Plan.');
  assert.equal(view.lines[1]?.text, "Your change to “Headline” on Home couldn’t be kept: that part was rewritten or removed.");
  assert.deepEqual(view.notes, [KEPT_NO_UNDO_TEXT]);
});

test('missing words or place, and words that are the place', () => {
  const said = (words: string, where: string): string | undefined => keptView(list({ entries: [entry({ what: { kind: 'item', words, where } })] })).lines[0]?.text;
  assert.equal(said('', 'Plan'), 'Kept your change on Plan.');
  assert.equal(said('Plan', 'Plan'), 'Kept your change to “Plan”.');
  assert.equal(said('a\u202Eb', ''), 'Kept your change to “ab”.');
});

test("a line that can’t be swapped says so and offers nothing", () => {
  const view = keptView(list({ entries: [entry({ canUseAgents: false })] }));
  assert.equal(view.lines[0]?.canUseAgents, false);
  assert.match(view.lines[0]?.note ?? '', /can’t be swapped/);
  assert.deepEqual(view.notes, []);
});

test('stopped and dropped show with no lines and with them', () => {
  assert.equal(keptView(list({ stopped: true })).button, "Some of your changes aren’t protected");
  assert.deepEqual(keptView(list({ stopped: true, dropped: true })).notes, [KEPT_STOPPED_TEXT, KEPT_DROPPED_TEXT]);
  const view = keptView(list({ dropped: true, entries: [entry()] }));
  assert.equal(view.button, 'Kept 1 of your changes');
  assert.equal(view.tone, 'warning');
});

test('more than fits is counted', () => {
  const view = keptView(list({ entries: [entry()], more: 4 }));
  assert.equal(view.button, '5 of your changes to check');
  assert.equal(view.more, "4 more changes aren’t shown here.");
});

test('the fake answers as the guard does', () => {
  const routes = new Map<string, FakeRouteHandler>();
  const events: string[] = [];
  const fails = (code: string, message: string): never => {
    throw new Error(`${code}: ${message}`);
  };
  const fakes = register({
    on: (key, handler) => void routes.set(key, handler),
    designs: new Map(),
    get: () => fails('not-found', 'x'),
    emit: (_slug, kind) => void events.push(kind),
    takeUpload: () => null,
    fail: fails,
    notBuilt: () => fails('internal', 'x'),
  } satisfies FakeLane);
  const post = (body: Record<string, unknown>): KeptResponse => routes.get('POST /designs/:slug/kept')?.({ params: { slug: 's' }, query: {}, body }) as KeptResponse;
  fakes.set('s', list({ entries: [entry(), entry({ id: 'e_2', canUseAgents: false })], stopped: true }));
  assert.throws(() => post({ id: 'e_9', action: 'dismiss' }), /not-found/);
  assert.throws(() => post({ id: 'e_2', action: 'use-agents' }), /That part has changed since/);
  assert.equal(post({ id: 'e_1', action: 'use-agents' }).entries.length, 1);
  assert.deepEqual(post({ action: 'dismiss-all' }), list());
  assert.deepEqual(events, ['kept', 'kept', 'kept']);
});

test('something the user removed is said as removed, not as a change', () => {
  const what = { kind: 'item' as const, where: 'Plan', words: 'Buy milk', removed: true as const };
  const view = keptView(list({ entries: [entry({ what }), entry({ id: 'e_2', what: { ...what, words: '' } }), entry({ id: 'e_3', state: 'lost', canUseAgents: false, what })] }));
  assert.deepEqual(view.lines.map((line) => line.text), [
    'You removed “Buy milk” on Plan, so it stays removed.',
    'You removed something on Plan, so it stays removed.',
    'You removed “Buy milk” on Plan, but it couldn’t stay removed.',
  ]);
});
