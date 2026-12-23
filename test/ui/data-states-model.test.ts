import assert from 'node:assert/strict';
import { test } from 'node:test';

import { liveApproval, liveDataset, liveRun } from '../../src/guest/fakes/data-live.ts';
import { askedParam, asksOther, filterDefsOf, filterValueOf, loadedParam } from '../../src/ui/model/data-filters-model.ts';
import { changedLines, heldView } from '../../src/ui/model/data-held-model.ts';
import { liveSourceRow, lostRuns, MODEL_TURN_LINE, RESTARTED_LINE, type LiveRowInput } from '../../src/ui/model/data-sources-model.ts';

const page = (over: Partial<LiveRowInput['page']> = {}): LiveRowInput['page'] => ({
  settings: { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: false },
  definition: { schema: 'design-chamber/data@1', datasets: [], parts: [] },
  runs: [],
  history: [],
  datasets: [],
  ...over,
});
const row = (dataset: ReturnType<typeof liveDataset>, over: Partial<LiveRowInput> = {}) => liveSourceRow(dataset, { page: page(), nowMs: Date.parse('2026-12-23T10:00:00Z'), online: true, runs: true, ...over });
const labels = (view: ReturnType<typeof row>): string[] => [...view.extra.map((one) => one.label), view.action?.label ?? ''];

test('each run state says where it is and offers the way on', () => {
  const at = (state: Parameters<typeof liveRun>[0]) => row(liveDataset('refreshing'), { page: page({ runs: [liveRun(state)] }) });
  assert.equal(at('waiting-user').sentence.startsWith('The agent is waiting for your OK in chat.'), true);
  assert.deepEqual(labels(at('waiting-user')), ['Open chat', 'Stop']);
  assert.deepEqual(labels(at('long')), ['Keep waiting', 'Open chat', 'Stop']);
  assert.deepEqual(labels(at('running')), ['Stop']);
});

test('a refused run offers its chat, held rows offer their review', () => {
  const failed = row(liveDataset('failed', { reason: 'The refresh chat is busy.' }), { page: page({ runs: [liveRun('failed')] }) });
  assert.deepEqual(labels(failed), ['Open chat', 'Try again']);
  assert.equal(failed.sentence.startsWith('The refresh chat is busy.'), true);
  const held = row(liveDataset('held'));
  assert.equal(held.action?.id, 'rows');
  assert.equal(held.menu[0]?.id, 'refresh');
});

test('the model turn line shows only before the first agent refresh', () => {
  assert.equal(row(liveDataset('stale')).notes.includes(MODEL_TURN_LINE), true);
  assert.equal(row(liveDataset('stale', { kind: 'web' })).notes.includes(MODEL_TURN_LINE), false);
  const after = page({ datasets: [liveDataset('stale')], history: [{ at: '2026-12-22T00:00:00Z', what: 'refreshed', dataset: 'orders', by: 'agent' }] });
  assert.equal(row(liveDataset('stale'), { page: after }).notes.includes(MODEL_TURN_LINE), false);
});

test('a certified query names its project', () => {
  assert.equal(row(liveDataset('stale', { certifiedIn: '/home/u/shop' })).notes[0], 'Certified in shop');
});

test('a run that vanished is a restart, unless its rows came', () => {
  const before = { runs: [liveRun('running')], datasets: [liveDataset('refreshing')] };
  assert.deepEqual(lostRuns(before, { runs: [], datasets: [liveDataset('stale')] }), ['orders']);
  assert.deepEqual(lostRuns(before, { runs: before.runs, datasets: [liveDataset('refreshing')] }), []);
  assert.deepEqual(lostRuns(before, { runs: [], datasets: [liveDataset('fresh', { acceptedAt: '2026-12-23T09:00:00Z' })] }), []);
  assert.equal(row(liveDataset('stale'), { lost: true }).sentence.startsWith(RESTARTED_LINE), true);
});

test('held rows mark the lines that differ', () => {
  assert.deepEqual(changedLines('a\nb\nc', 'a\nx\nc\nd'), { left: new Set([2]), right: new Set([2, 4]) });
  const view = liveApproval('approved', { held: { text: 'select 2', hash: 'other', count: 3, at: '2026-12-22T00:00:00Z' } });
  const words = heldView(view, '');
  assert.equal(words?.compare?.differs, true);
  assert.equal(words?.approves, false);
  assert.equal(words?.effect.includes('doesn’t approve'), true);
  const own = liveApproval('changed', { held: { text: liveApproval('changed').text, hash: liveApproval('changed').hash, count: 1, at: '' } });
  assert.equal(heldView(own, '')?.approves, true);
  assert.equal(heldView({ ...own, refused: 'It has hidden characters.' }, '')?.approves, false);
  assert.equal(heldView(own, '')?.compare?.differs, false);
  assert.equal(heldView(liveApproval('approved'), ''), null);
});

test('a filter value becomes the parameter the source takes', () => {
  assert.deepEqual(askedParam('', 'text'), { ok: true, param: undefined });
  assert.deepEqual(askedParam('12', 'number'), { ok: true, param: 12 });
  assert.deepEqual(askedParam({ from: '2026-01-01' }, 'date'), { ok: true, param: '2026-01-01' });
  assert.equal(askedParam(['EU', 'UK'], 'choice').ok, false);
});

const region = filterDefsOf({ filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], asksSource: { dataset: 'orders', param: 'region' } }] })[0];
const period = filterDefsOf({ filters: [{ id: 'period', label: 'Period', kind: 'date-range', target: [{ dataset: 'orders', column: 'day' }], asksSource: { dataset: 'orders', param: 'since' } }] })[0];

test('an applied filter is what the rows were loaded with, not what this window stored', () => {
  assert.ok(region && period);
  const at = (loadedWith: ReturnType<typeof liveDataset>['loadedWith']) => loadedParam(region, [liveDataset('fresh', { loadedWith })]);
  assert.deepEqual(at([{ name: 'region', value: 'EU', changed: true }]), { known: true, value: 'EU' });
  assert.deepEqual(at([{ name: 'region', value: 'all', changed: false }]), { known: true, value: undefined });
  assert.deepEqual(at(null), { known: false, value: undefined });
  assert.deepEqual(loadedParam(region, [liveDataset('never-loaded', { loadedWith: null, acceptedAt: null })]), { known: true, value: undefined });
  assert.equal(filterValueOf(region, 'EU', null, 'text'), 'EU');
  assert.deepEqual(filterValueOf(period, '2026-01-01', null, 'date'), { from: '2026-01-01' });
  // A range the user set by its end stays as they set it.
  assert.deepEqual(filterValueOf(period, '2026-01-01', { to: '2026-01-01' }, 'date'), { to: '2026-01-01' });
  assert.equal(asksOther(region, 'EU', 'EU', 'text'), false);
  assert.equal(asksOther(region, null, 'EU', 'text'), true);
  assert.equal(asksOther(region, null, undefined, 'text'), false);
  assert.equal(asksOther(region, 'UK', undefined, 'text'), true);
});

test('a restart never takes the place of a card’s own reason', () => {
  for (const status of ['held', 'query-changed', 'declined', 'not-approved', 'changed-outside', 'unreadable'] as const) {
    assert.equal(row(liveDataset(status), { lost: true }).sentence.includes(RESTARTED_LINE), false, status);
  }
  for (const status of ['fresh', 'stale', 'failed', 'never-loaded'] as const) {
    assert.equal(row(liveDataset(status), { lost: true }).sentence.startsWith(RESTARTED_LINE), true, status);
  }
});
