// The pure rules of the Sources panel (WP-D1e E2): the order, each source's words and chip, the actions it offers on
// this device, the head line, ages and sizes, and the Undo notice's sentence.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DataPageResponse, DatasetView, RefreshResponse } from '../../../src/shared/api.ts';
import { NO_PROJECT_SENTENCE, PROJECT_CHANGED_SENTENCE } from '../../../src/shared/data/project-link.ts';
import { LIVE_STATUSES, liveDataset, liveRun } from '../../../src/guest/fakes/data-live.ts';
import { addedLine, ageText, fromWhen, liveSourceRow, orderSources, pageAgeOf, pageChip, pickedAge, refreshAllAnswer, refreshAllPlan, refreshesOnOpen, refreshSettingsLine, sourceAgeOptions, sourceAgeValue, removedLine, shapeText, sizeText, sourceRow, sourcesHeadLine, SOURCES_READ_ONLY, STATUS_CHIP } from '../../../src/ui/model/data-sources-model.ts';

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();

const dataset = (over: Partial<DatasetView> = {}): DatasetView => ({
  id: 'orders',
  title: 'Orders',
  kind: 'file',
  rows: 50_000,
  columns: 6,
  bytes: 4_200_000,
  status: 'fresh',
  reason: null,
  acceptedAt: ago(12 * 60_000),
  by: null,
  source: { summary: 'sources/orders.csv', full: null, tool: null, link: null, file: { name: 'orders.csv', encoding: 'UTF-8', delimiter: ',', sheet: null } },
  approval: 'none',
  certifiedIn: null,
  verified: null,
  loadedWith: null,
  badValues: 0,
  usedBy: [],
  ...over,
});

test('failed and held back first, then stale and changed, then the rest, each by name', () => {
  const list = [
    dataset({ id: 'z', title: 'Zebra' }),
    dataset({ id: 's', title: 'Signups', status: 'stale' }),
    dataset({ id: 'a', title: 'accounts' }),
    dataset({ id: 'r', title: 'Returns', status: 'unreadable' }),
    dataset({ id: 'h', title: 'Held', status: 'held' }),
  ];
  assert.deepEqual(orderSources(list).map((d) => d.id), ['h', 'r', 's', 'a', 'z']);
  // The input is not changed.
  assert.equal(list[0]?.id, 'z');
});

test('a file source: kind, file name, rows × columns, size and age; no chip while fresh; Replace, Show in folder and Remove', () => {
  const row = sourceRow(dataset(), { nowMs: NOW, phone: false });
  assert.equal(row.kind, 'File');
  assert.equal(row.detail, 'orders.csv');
  assert.equal(row.meta, '50,000 rows × 6 columns · 4.2 MB · Read 12 min ago');
  assert.equal(row.chip, null);
  assert.deepEqual(row.actions.map((a) => a.id), ['replace', 'reveal', 'remove']);
  assert.equal(row.actions.find((a) => a.id === 'remove')?.destructive, true);
});

test('on a phone Show in folder is left out: it acts on the computer', () => {
  assert.deepEqual(sourceRow(dataset(), { nowMs: NOW, phone: true }).actions.map((a) => a.id), ['replace', 'remove']);
});

test('a source that is not a file can be removed but not replaced', () => {
  const row = sourceRow(dataset({ kind: 'calc', source: { summary: 'Revenue by month', full: null, tool: null, link: null, file: null } }), { nowMs: NOW, phone: false });
  assert.equal(row.kind, 'Calculated');
  assert.equal(row.detail, 'Revenue by month');
  assert.deepEqual(row.actions.map((a) => a.id), ['remove']);
});

test('a problem says its reason and its chip in words; bad values and the parts that use it are counted', () => {
  const row = sourceRow(dataset({ status: 'unreadable', reason: "An unclosed quote starts on line 4. The file isn't usable.", badValues: 312, usedBy: ['a', 'b', 'c'], rows: null }), { nowMs: NOW, phone: false });
  assert.deepEqual(row.chip, { label: 'Couldn’t read', tone: 'error' });
  assert.equal(row.problem, 'An unclosed quote starts on line 4. The file isn’t usable.');
  assert.equal(row.badValues, '312 values couldn’t be read and show as blank.');
  assert.equal(row.usedBy, 'Used by 3 parts');
  assert.equal(row.meta, '6 columns · 4.2 MB · Read 12 min ago');
});

test('every status has a chip with words', () => {
  for (const [status, chip] of Object.entries(STATUS_CHIP)) {
    assert.ok(chip.label.length > 0, status);
    assert.doesNotMatch(chip.label, /'/, status);
  }
});

test('the head line counts sources and the ones that need a look', () => {
  assert.equal(sourcesHeadLine([]), '');
  assert.equal(sourcesHeadLine([dataset()]), '1 source');
  assert.equal(sourcesHeadLine([dataset(), dataset({ status: 'failed' }), dataset({ status: 'stale' })]), '3 sources · 1 needs a look · 1 stale');
});

test('ages and sizes read the same on every computer', () => {
  assert.equal(ageText(null, NOW), '');
  assert.equal(ageText('garbage', NOW), '');
  assert.equal(ageText(ago(10_000), NOW), 'just now');
  assert.equal(ageText(ago(3 * 3_600_000), NOW), '3 h ago');
  assert.equal(ageText(ago(26 * 3_600_000), NOW), 'yesterday');
  assert.equal(ageText(ago(5 * 86_400_000), NOW), '5 days ago');
  assert.equal(ageText(new Date(NOW + 60_000).toISOString(), NOW), 'just now');
  assert.equal(sizeText(null), null);
  assert.equal(sizeText(820), '820 B');
  assert.equal(sizeText(14_200), '14 KB');
  assert.equal(sizeText(48_000_000), '48 MB');
  assert.equal(shapeText(1, 1), '1 row × 1 column');
});

test('the Undo notice says what went and what it leaves behind; the added line offers the agent', () => {
  assert.equal(removedLine({ id: 'orders', title: 'Orders', kind: 'file', usedBy: [] }), 'Removed Orders. Its file went to the trash.');
  assert.equal(removedLine({ id: 'orders', title: 'Orders', kind: 'file', usedBy: ['a', 'b'] }), 'Removed Orders. Its file went to the trash. 2 parts used it and now say its data is gone.');
  assert.equal(removedLine({ id: 'orders', title: 'Totals', kind: 'calc', usedBy: ['a'] }), 'Removed Totals. 1 part used it and now says its data is gone.');
  assert.equal(addedLine('sales.csv'), 'Added sales.csv. Ask the agent to use it.');
});

test('a calculated source never says 0 columns: its rows when known, else that it is worked out (browser pass item 12)', () => {
  const calc = (rows: number | null, columns: number): string => sourceRow(dataset({ kind: 'calc', rows, columns, bytes: null, source: { summary: 'From orders', full: null, tool: null, link: null, file: null } }), { nowMs: NOW, phone: false }).meta;
  assert.doesNotMatch(calc(null, 0), /0 columns/);
  assert.match(calc(null, 0), /^Worked out from another source/);
  assert.match(calc(12, 0), /^12 rows/);
  assert.doesNotMatch(calc(12, 0), /columns/);
  assert.match(calc(12, 3), /^12 rows × 3 columns/);
});

test('a page a newer Design Chamber wrote is read only here: no Replace, no Remove, Show in folder stays (round 2 item 4)', () => {
  const row = sourceRow(dataset(), { nowMs: NOW, phone: false, readOnly: true });
  assert.deepEqual(row.actions.map((a) => a.id), ['reveal']);
  assert.deepEqual(sourceRow(dataset(), { nowMs: NOW, phone: true, readOnly: true }).actions, []);
  assert.match(SOURCES_READ_ONLY, /newer Design Chamber/);
});

test('a locked page says why its sources can’t be changed: a newer build wrote it, or data.json can’t be read (round 3 P4)', async () => {
  const { sourcesLockLine } = await import('../../../src/ui/model/data-sources-model.ts');
  assert.equal(sourcesLockLine('newer'), SOURCES_READ_ONLY);
  assert.match(sourcesLockLine('broken'), /data\.json can’t be read right now/);
  assert.match(sourcesLockLine('broken'), /chat/);
  assert.notEqual(sourcesLockLine('broken'), sourcesLockLine('newer'));
});

// ---------------------------------------------------------------- live sources (Phase 5 T15)

type LivePage = Pick<DataPageResponse, 'settings' | 'definition' | 'runs' | 'datasets'>;
const livePage = (over: Partial<LivePage> = {}): LivePage => ({
  settings: { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: false },
  // Safe: the rules read only `cacheAge` from the definition.
  definition: {} as DataPageResponse['definition'],
  runs: [],
  datasets: [],
  ...over,
});
const TODAY = Date.parse('2026-12-22T11:20:00.000Z');
const live = (one: DatasetView, over: { page?: Partial<LivePage>; online?: boolean; runs?: boolean; readOnly?: boolean } = {}) =>
  liveSourceRow(one, { page: livePage(over.page), nowMs: TODAY, online: over.online ?? true, runs: over.runs ?? true, readOnly: over.readOnly ?? false, timeZone: 'UTC' });

test('every status of a live source has a chip in words, its own sentence and one way forward', () => {
  for (const kind of ['web', 'agent'] as const) {
    const said = new Set<string>();
    for (const status of LIVE_STATUSES) {
      const row = live(liveDataset(status, { kind }), { page: { runs: status === 'refreshing' ? [liveRun('running', { kind })] : [] } });
      assert.ok(row.chip.label.length > 0, status);
      assert.match(row.sentence, /^\S.*[.…]$/, `${status}: ${row.sentence}`);
      assert.doesNotMatch(row.sentence, /'|—/, status);
      said.add(row.sentence);
      assert.ok(row.action !== null && !row.action.disabled, `${status}: a way forward`);
    }
    assert.equal(said.size, LIVE_STATUSES.length, `${kind}: no two statuses say the same`);
  }
  const action = (status: (typeof LIVE_STATUSES)[number]): string | undefined => live(liveDataset(status, { kind: 'web' }), { page: { runs: [liveRun('running', { kind: 'web' })] } }).action?.label;
  assert.deepEqual(LIVE_STATUSES.map((status) => [status, action(status)]), [
    ['fresh', 'Refresh'],
    ['stale', 'Refresh'],
    ['refreshing', 'Stop'],
    ['failed', 'Try again'],
    ['not-approved', 'Review…'],
    ['query-changed', 'Review…'],
    ['held', 'Review rows…'],
    ['declined', 'Review again…'],
    ['never-loaded', 'Refresh'],
    ['changed-outside', 'Refresh'],
    ['unreadable', 'Refresh'],
  ]);
});

test('Stop says so when it ends more than this source: a run stops as one', () => {
  const run = liveRun('running', { kind: 'web', datasets: [{ id: 'orders', state: 'running', message: null }, { id: 'signups', state: 'queued', message: null }, { id: 'costs', state: 'done', message: null }] });
  const row = live(liveDataset('refreshing', { kind: 'web' }), { page: { runs: [run] } });
  assert.deepEqual([row.action?.id, row.action?.label, row.action?.reason], ['stop', 'Stop all 2', 'Stops the 2 sources refreshing together']);
});

test('an address that changed is called one', () => {
  assert.equal(live(liveDataset('query-changed', { kind: 'web' })).chip.label, 'Address changed');
  assert.equal(live(liveDataset('query-changed')).chip.label, 'Query changed');
  const moved = live(liveDataset('query-changed', { reason: PROJECT_CHANGED_SENTENCE }));
  assert.deepEqual([moved.chip.label, moved.action?.id, moved.sentence.startsWith('This page’s project changed since you approved this query. Approve it again to refresh.')], ['Approve again', 'review', true]);
});

test('a live source says its kind and age, and what it holds', () => {
  const row = live(liveDataset('stale', { kind: 'web', usedBy: ['a'] }));
  assert.deepEqual([row.kind, row.age, row.facts, row.usedBy], ['Web address', 'Refreshed 2 h ago', 'reports.example.com · 1,204 rows × 2 columns · 48 KB', 'Used by 1 part']);
  assert.equal(row.sentence, 'Older than 1 hour, so the numbers may be out of date.');
  assert.equal(live(liveDataset('never-loaded')).age, 'Not loaded yet');
});

test('an agent source says Through the agent once, not again as its summary', () => {
  const row = live(liveDataset('stale', { kind: 'agent', source: { summary: 'Through the agent', full: 'select 1', tool: 'warehouse_query', link: null, file: null } }));
  assert.equal(row.kind, 'Through the agent');
  assert.equal(row.facts, '1,204 rows × 2 columns · 48 KB');
});

test('after Stop the source says Stopped; a finished run says Fresh again', () => {
  const cancelled = liveRun('cancelled', { kind: 'web' });
  const stopped = live(liveDataset('fresh', { kind: 'web' }), { page: { runs: [cancelled] } });
  assert.equal(stopped.chip.label, 'Stopped');
  assert.match(stopped.sentence, /^Stopped\. Showing data from 09:14\.$/);
  const done = live(liveDataset('fresh', { kind: 'web' }), { page: { runs: [liveRun('done', { kind: 'web' })] } });
  assert.equal(done.chip.label, 'Fresh');
  assert.doesNotMatch(done.sentence, /^Stopped/);
});

test('old numbers keep their age while refreshing and after a failure; rows that can’t be read are never said to show', () => {
  assert.equal(live(liveDataset('failed', { kind: 'web' })).sentence, 'reports.example.com answered 503. Showing data from 09:14.');
  assert.equal(live(liveDataset('refreshing', { kind: 'web' }), { page: { runs: [liveRun('running', { kind: 'web' })] } }).sentence, 'Asking reports.example.com… The numbers from 09:14 stay until it’s done.');
  assert.match(live(liveDataset('refreshing'), { page: { runs: [liveRun('running')] } }).sentence, /^The agent is running the query\./);
  for (const status of ['changed-outside', 'unreadable', 'never-loaded'] as const) assert.doesNotMatch(live(liveDataset(status, { kind: 'web' })).sentence, /Showing/, status);
});

test('offline: a web address says so with the age of what shows and can’t be pressed; the agent still can', () => {
  const web = live(liveDataset('stale', { kind: 'web' }), { online: false });
  assert.equal(web.sentence, 'You’re offline. Showing data from 09:14.');
  assert.deepEqual([web.action?.disabled, web.action?.reason], [true, 'You’re offline.']);
  // The service's own offline failure reads the same.
  assert.equal(live(liveDataset('failed', { kind: 'web', reason: "You're offline." })).sentence, 'You’re offline. Showing data from 09:14.');
  assert.equal(live(liveDataset('never-loaded', { kind: 'web' }), { online: false }).sentence, 'You’re offline. Refresh when you’re back online.');
  assert.equal(live(liveDataset('stale'), { online: false }).action?.disabled, false);
  // A decision needs no connection.
  assert.equal(live(liveDataset('not-approved', { kind: 'web' }), { online: false }).action?.disabled, false);
});

test('a kind this build can’t run offers the chat, and a locked page offers nothing that writes', () => {
  const later = live(liveDataset('never-loaded', { approval: 'none', reason: "Sources through the agent can't be refreshed yet." }), { runs: false });
  assert.deepEqual([later.action?.id, later.menu.map((one) => one.id)], ['chat', ['remove']]);
  assert.match(later.sentence, /can’t be refreshed yet/);
  const locked = live(liveDataset('stale', { kind: 'web' }), { readOnly: true });
  assert.deepEqual([locked.action, locked.menu.map((one) => one.id)], [null, ['show']]);
  assert.deepEqual(live(liveDataset('stale', { kind: 'web' })).menu.map((one) => one.label), ['Show the address…', 'Remove approval', 'Remove source']);
});

test('"from" is the clock today and the date before', () => {
  assert.equal(fromWhen('2026-12-22T09:14:00.000Z', TODAY, 'UTC'), '09:14');
  assert.equal(fromWhen('2026-12-19T09:14:00.000Z', TODAY, 'UTC'), '19\u00a0Dec');
  assert.equal(fromWhen('2025-12-22T09:14:00.000Z', TODAY, 'UTC'), '22\u00a0Dec\u00a02025');
  assert.equal(fromWhen('nonsense', TODAY, 'UTC'), '');
});

test('the cache age: the source’s own, the page’s, data.json’s, then an hour', () => {
  assert.equal(pageAgeOf(livePage()), '1h');
  assert.equal(pageAgeOf(livePage({ definition: { cacheAge: '1d' } as DataPageResponse['definition'] })), '1d');
  const page = livePage({ settings: { cacheAge: '6h', cacheAgeBySource: { orders: 'never' }, refreshOnOpen: false } });
  assert.deepEqual([pageAgeOf(page), sourceAgeValue(page, 'orders'), sourceAgeValue(page, 'other'), sourceAgeValue(page, 'constructor')], ['6h', 'never', 'page', 'page']);
  assert.equal(live(liveDataset('fresh', { kind: 'web' }), { page }).sentence, 'Never goes stale. Refresh when you want newer numbers.');
  assert.equal(sourceAgeOptions('6h')[0]?.label, 'Same as the page (6 hours)');
  assert.deepEqual([pickedAge('page'), pickedAge('1d'), pickedAge('soon')], [null, '1d', undefined]);
  assert.equal(refreshSettingsLine(livePage(), true), 'Stale after 1 hour · Refresh on open is off');
});

test('the open rule: only when turned on, online, and an approved web address isn’t fresh', () => {
  const on = { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: true };
  const stale = [liveDataset('stale', { kind: 'web' })];
  assert.equal(refreshesOnOpen(livePage({ datasets: stale }), true), false, 'off to start with');
  assert.equal(refreshesOnOpen(livePage({ settings: on, datasets: stale }), true), true);
  assert.equal(refreshesOnOpen(livePage({ settings: on, datasets: stale }), false), false, 'offline');
  assert.equal(refreshesOnOpen(livePage({ settings: on, datasets: [liveDataset('stale')] }), true), false, 'never the agent');
  for (const status of ['fresh', 'not-approved', 'query-changed', 'declined', 'refreshing'] as const) assert.equal(refreshesOnOpen(livePage({ settings: on, datasets: [liveDataset(status, { kind: 'web' })] }), true), false, status);
});

test('Refresh all says how many started and why the rest didn’t', () => {
  const list = [liveDataset('stale', { id: 'signups', title: 'Signups', kind: 'web' }), liveDataset('not-approved', { id: 'churn', title: 'Churn' }), dataset()];
  const skipped: RefreshResponse['skipped'] = [{ dataset: 'churn', reason: 'not-approved', message: 'Not approved for refresh.' }];
  assert.deepEqual(refreshAllAnswer(list, 'all', skipped), { line: 'Refreshing 1 source. Left out:', skipped: ['Churn: Not approved for refresh.'] });
  assert.deepEqual(refreshAllPlan(list, true), { ask: 'all', skipped: [] });
  const offline = refreshAllPlan(list, false);
  assert.deepEqual(offline, { ask: ['churn'], skipped: [{ dataset: 'signups', reason: 'offline', message: 'You’re offline.' }] });
  assert.equal(refreshAllAnswer(list, offline.ask, [...offline.skipped, ...skipped]).line, 'Nothing to refresh right now. Left out:');
  assert.deepEqual(refreshAllPlan([dataset()], true), { ask: null, skipped: [] });
  const many = Array.from({ length: 8 }, (_, i) => ({ dataset: `s${i}`, reason: 'declined' as const, message: 'You declined this query.' }));
  assert.deepEqual(refreshAllAnswer([], 'all', many).skipped.slice(4), ['s4: You declined this query.', 'and 3 more']);
});

test('the page’s chip: Refreshing first, else Stale, each with what it means', () => {
  assert.equal(pageChip([dataset()], null), null);
  assert.deepEqual([pageChip([dataset()], 'Stale')?.label, pageChip([dataset()], 'Stale')?.tone], ['Stale', 'warning']);
  assert.deepEqual([pageChip([liveDataset('refreshing')], 'Stale')?.label, pageChip([liveDataset('refreshing')], 'Stale')?.tone], ['Refreshing', 'info']);
});

test('the head line counts what is refreshing and what waits for approval', () => {
  assert.equal(sourcesHeadLine([liveDataset('refreshing'), liveDataset('not-approved'), liveDataset('query-changed')]), '3 sources · 1 refreshing · 2 to approve');
});

test('a query that could not be asked because the page has no project offers Link to a project, and says so once it is linked', () => {
  const page = livePage();
  const row = (reason: string, linkedTo: string | null = null) => liveSourceRow(liveDataset('failed', { reason }), { page, nowMs: NOW, online: true, runs: true, linkedTo });
  const none = row(NO_PROJECT_SENTENCE);
  assert.deepEqual([none.extra, none.action?.label, none.problem], [[{ id: 'link-project', label: 'Link to a project…' }], 'Try again', true]);
  assert.match(none.sentence, /isn’t linked to a project, so the agent can’t refresh it\. Link it to a project, then try again\./);
  const linked = row(NO_PROJECT_SENTENCE, 'shop');
  assert.deepEqual([linked.extra, linked.action?.label, linked.problem], [[], 'Try again', false]);
  assert.match(linked.sentence, /^Linked to shop\. Try again to refresh\./);
  // Any other failure is untouched by a link made earlier.
  assert.deepEqual([row('The refresh chat is busy.').extra, row('The refresh chat is busy.', 'shop').problem], [[], true]);
});
