// The note New data page keeps while it holds an unstarted page for a workbook preview, and the start-up sweep that
// removes a page whose window reloaded before the sheet could close.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { holdPreviewPage, PREVIEW_STALE_MS, previewPageKey, sweepPreviewPage } from '../../../src/ui/model/preview-page-model.ts';

const KEY = previewPageKey('page');
const rig = (note?: unknown) => {
  const kept = new Map<string, unknown>(note === undefined ? [] : [[KEY, note]]);
  const removed: string[] = [];
  const waits: number[] = [];
  let time = 1_000_000;
  const deps = {
    storage: {
      get: async (key: string) => kept.get(key),
      set: async (key: string, value: object | null) => {
        kept.set(key, value);
      },
    },
    now: () => time,
    wait: async (ms: number) => {
      waits.push(ms);
      time += ms;
    },
    removeIfEmpty: async (slug: string) => {
      removed.push(slug);
    },
  };
  return { deps, kept, removed, waits, time: () => time, pass: (ms: number) => (time += ms) };
};

test('the note is written at once, beats, and goes on release', async () => {
  const r = rig();
  let beat: () => void = () => undefined;
  let stopped = false;
  const release = holdPreviewPage({ ...r.deps, every: (run) => ((beat = run), () => (stopped = true)) }, KEY, 'sales');
  assert.deepEqual(r.kept.get(KEY), { slug: 'sales', at: r.time() });
  r.pass(5_000);
  beat();
  assert.deepEqual(r.kept.get(KEY), { slug: 'sales', at: r.time() });
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, true);
  assert.equal(r.kept.get(KEY), null);
});

test('a quiet note removes its page at once when old, else after waiting it out', async () => {
  const old = rig({ slug: 'sales', at: 0 });
  await sweepPreviewPage(old.deps, KEY);
  assert.deepEqual([old.removed, old.waits, old.kept.get(KEY)], [['sales'], [], null]);
  const fresh = rig({ slug: 'sales', at: 999_000 });
  await sweepPreviewPage(fresh.deps, KEY);
  assert.deepEqual([fresh.removed, fresh.waits], [['sales'], [PREVIEW_STALE_MS - 1_000]]);
});

test('a note that still beats is left, and so is one that could not be checked', async () => {
  const alive = rig({ slug: 'sales', at: 999_000 });
  await sweepPreviewPage({ ...alive.deps, wait: async () => void alive.kept.set(KEY, { slug: 'sales', at: 1_004_000 }) }, KEY);
  assert.deepEqual(alive.removed, []);
  const down = rig({ slug: 'sales', at: 0 });
  await sweepPreviewPage(
    {
      ...down.deps,
      removeIfEmpty: async () => {
        throw new Error('service down');
      },
    },
    KEY,
  );
  assert.deepEqual(down.kept.get(KEY), { slug: 'sales', at: 0 });
  const junk = rig('nonsense');
  await sweepPreviewPage(junk.deps, KEY);
  assert.deepEqual(junk.removed, []);
});
