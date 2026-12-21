import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CodeChangedResponse } from '../../src/shared/api.ts';
import {
  CODE_CHANGED_LABEL,
  CODE_CHANGED_TITLE,
  codeChangedAria,
  codeChangedEligible,
  codeChangedLine,
  createCodeChangedCache,
  createWatcherSet,
} from '../../src/ui/model/code-changed-model.ts';

const code = { directory: 'C:\\work\\shop', lastScan: '2026-01-01T00:00:00Z', partial: false };
const eligible = { status: 'ready' as const, unreadable: null, sources: { code, brand: 0, description: false } };

test('the words are plain and carry no em dash', () => {
  assert.equal(CODE_CHANGED_LABEL, 'Code changed');
  assert.equal(CODE_CHANGED_TITLE, 'The project’s code changed since this system was built. Open it to check.');
  assert.ok(!/—|–/.test(CODE_CHANGED_TITLE + CODE_CHANGED_LABEL));
});

test('only a Ready, readable system made from code is asked about', () => {
  assert.equal(codeChangedEligible(eligible), true);
  assert.equal(codeChangedEligible({ ...eligible, status: 'draft' }), false, 'a draft is still being built');
  assert.equal(codeChangedEligible({ ...eligible, unreadable: 'Design Chamber can’t read this design system.' }), false);
  assert.equal(codeChangedEligible({ ...eligible, sources: { code: null, brand: 3, description: true } }), false, 'brand files and a description have no code to compare');
});

test('the page line names the project by its folder, or says the project', () => {
  assert.equal(codeChangedLine({ project: 'C:\\Users\\you\\work\\shop' }), 'shop changed since this system was built.');
  assert.equal(codeChangedLine({ project: '/home/you/work/shop/' }), 'shop changed since this system was built.');
  assert.equal(codeChangedLine({ project: null }), 'The project’s code changed since this system was built.');
  assert.equal(codeChangedLine({ project: '' }), 'The project’s code changed since this system was built.');
});

test('a row\'s spoken name gets the hint at the end', () => {
  assert.equal(codeChangedAria('Harbor, Ready. Used by 2 designs.'), 'Harbor, Ready. Used by 2 designs. Code changed.');
});

// ---------------------------------------------------------------- asking once

const answer = (changed: boolean): CodeChangedResponse => ({ changed, project: 'C:\\work\\shop', files: 3 });

const counted = (answers: Array<CodeChangedResponse | Error>): { request: (id: string) => Promise<CodeChangedResponse>; calls: string[] } => {
  const calls: string[] = [];
  let at = 0;
  return {
    calls,
    request: async (id) => {
      calls.push(id);
      const next = answers[Math.min(at++, answers.length - 1)];
      if (next === undefined || next instanceof Error) throw next ?? new Error('no answer');
      return next;
    },
  };
};

test('a system is asked about once, however many rows and tiles ask at the same time', async () => {
  const { request, calls } = counted([answer(true)]);
  const cache = createCodeChangedCache(request);
  assert.equal(cache.peek('shop'), undefined);
  const [a, b, c] = await Promise.all([cache.ask('shop'), cache.ask('shop'), cache.ask('shop')]);
  assert.deepEqual([a?.changed, b?.changed, c?.changed], [true, true, true]);
  assert.deepEqual(calls, ['shop']);
  assert.equal((await cache.ask('shop'))?.changed, true, 'a later render reads the cache');
  assert.equal(cache.peek('shop')?.changed, true);
  assert.deepEqual(calls, ['shop'], 'still one request after the cache answered');
  await cache.ask('other');
  assert.deepEqual(calls, ['shop', 'other'], 'each system is its own question');
});

test('a service that can\'t answer shows nothing, and is not asked again on the next render', async () => {
  const { request, calls } = counted([new Error('not built')]);
  const cache = createCodeChangedCache(request);
  assert.equal(await cache.ask('shop'), null);
  assert.equal(cache.peek('shop'), null);
  assert.equal(await cache.ask('shop'), null);
  assert.deepEqual(calls, ['shop']);
});

test('a request that throws before it starts is a quiet null too', async () => {
  const cache = createCodeChangedCache(() => {
    throw new Error('no client');
  });
  assert.equal(await cache.ask('shop'), null);
});

test('Check again asks again and the new answer replaces the old one', async () => {
  const { request, calls } = counted([answer(true), answer(false)]);
  const cache = createCodeChangedCache(request);
  await cache.ask('shop');
  const again = await cache.recheck('shop');
  assert.equal(again.failed, false);
  assert.equal(again.answer?.changed, false);
  assert.equal(cache.peek('shop')?.changed, false);
  assert.deepEqual(calls, ['shop', 'shop']);
});

test('a failed Check again says it failed and keeps what was known', async () => {
  const { request } = counted([answer(true), new Error('offline')]);
  const cache = createCodeChangedCache(request);
  await cache.ask('shop');
  const again = await cache.recheck('shop');
  assert.equal(again.failed, true);
  assert.equal(again.answer?.changed, true, 'the hint does not vanish because the second ask failed');
  assert.equal(cache.peek('shop')?.changed, true);
});

test('an older answer that lands after a newer one is dropped', async () => {
  const pending: Array<(value: CodeChangedResponse) => void> = [];
  const cache = createCodeChangedCache(() => new Promise<CodeChangedResponse>((resolve) => pending.push(resolve)));
  const first = cache.recheck('shop');
  const second = cache.recheck('shop');
  pending[1]?.(answer(false));
  await second;
  pending[0]?.(answer(true));
  await first;
  assert.equal(cache.peek('shop')?.changed, false, 'the newest request wins');
});

test('a row still on screen hears every answer the cache keeps, and no failure', async () => {
  const heard: Array<[string, boolean]> = [];
  const { request } = counted([answer(true), answer(false), new Error('offline')]);
  const cache = createCodeChangedCache(request, (id, kept) => heard.push([id, kept.changed]));
  await cache.ask('shop');
  await cache.recheck('shop');
  await cache.recheck('shop');
  assert.deepEqual(heard, [['shop', true], ['shop', false]]);
});

test('rows and tiles drawn again do not pile up: a sweep drops the ones that left the page', () => {
  const sweeps: (() => void)[] = [];
  const set = createWatcherSet<{ id: string; isConnected: boolean }>((sweep) => sweeps.push(sweep));
  const kept = { id: 'a', isConnected: true };
  set.add(kept);
  for (let i = 0; i < 1000; i += 1) set.add({ id: 'a', isConnected: false });
  assert.equal(sweeps.length, 1, 'one sweep per burst of additions, not one per tile');
  assert.equal(set.size(), 1001, 'a tile is built before it is on the page: nothing is judged during the burst');
  sweeps.shift()?.();
  assert.equal(set.size(), 1, 'the detached tiles are gone, the one on the page stays');
  assert.deepEqual(set.of('a'), [kept]);
  // The next repaint starts a new burst and a new sweep.
  set.add({ id: 'a', isConnected: false });
  assert.equal(sweeps.length, 1);
});

test('asking for the watchers of one system drops the detached ones too', () => {
  const set = createWatcherSet<{ id: string; isConnected: boolean }>(() => undefined);
  const live = { id: 'a', isConnected: true };
  const gone = { id: 'a', isConnected: true };
  set.add(live);
  set.add(gone);
  gone.isConnected = false;
  assert.deepEqual(set.of('a'), [live]);
  assert.equal(set.size(), 1);
});
