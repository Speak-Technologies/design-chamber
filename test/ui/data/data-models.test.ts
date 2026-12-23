// The pure models behind the data page view (WP-D1e E1): how a part's result becomes a scene input, what the view
// says about its state, the header and the part menu, the trace card's lines, the rows table's window and the marks'
// tooltip and keyboard rules. Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { couldNotLoad } from '../../../src/shared/data/query/page.ts';
import { test } from 'node:test';

import type { DataTraceResponse } from '../../../src/shared/api.ts';
import type { PlannedPart, ViewPlan } from '../../../src/shared/data/view-plan.ts';
import type { TraceRef } from '../../../src/shared/data/types.ts';
import { fallbackTable, FALLBACK_ROWS_MAX, resultNotes, sceneInputOf, textNodesOf } from '../../../src/ui/model/data-result-model.ts';
import { dataLayoutOf, hostPaletteTokens, loadingSourceOf, loadingWords, partActionFor, partAsOf, sourceNeedsAttention, partLink, partMenuEntries, partStateAction, viewStatus, changeAction } from '../../../src/ui/model/data-view-model.ts';
import { DATA_PART_REF_PATTERN } from '../../../src/shared/limits.ts';
import { traceView, TRACE_SOURCE_LINES } from '../../../src/ui/model/data-trace-model.ts';
import { pagesNeeded, rowsCaption, rowsWindow, ROW_HEIGHT } from '../../../src/ui/model/data-rows-model.ts';
import { drawnDataKey, markHitBox, markIndexAfterRedraw, markLabel, markRefKey, nextMarkIndex, placeTooltip, COARSE_TARGET } from '../../../src/ui/model/data-marks-model.ts';

const part = (over: Partial<PlannedPart> = {}): PlannedPart => ({
  id: 'revenue',
  ref: 'sales#revenue',
  kind: 'number',
  newerKind: null,
  row: 0,
  col: 0,
  span: 1,
  box: { x: 0, y: 0, width: 300, height: 120 },
  scene: { width: 276, height: 68 },
  title: 'Revenue',
  summary: '',
  text: [],
  textStyle: null,
  sparkline: false,
  state: 'ok',
  message: null,
  stale: false,
  asOf: 'As of 18 Dec 2026, 10:00',
  label: 'Revenue, headline number.',
  agentText: '',
  ...over,
});

// ---------------------------------------------------------------- results to scene inputs

test('a number result becomes a number input with the plan’s title, never the result’s', () => {
  const input = sceneInputOf(part(), { kind: 'number', title: 'Not this', value: 1204.5, format: { type: 'money', currency: 'EUR' }, compare: { value: 1000, label: 'vs last week', goodWhen: 'up' } });
  assert.ok(input && input.kind === 'number');
  assert.equal(input.title, 'Revenue');
  assert.equal(input.part, 'revenue');
  assert.equal(input.value, 1204.5);
  assert.deepEqual(input.format, { type: 'money', currency: 'EUR' });
  assert.equal(input.compare?.goodWhen, 'up');
});

test('a result of another kind than the part draws nothing (the card says it could not draw)', () => {
  assert.equal(sceneInputOf(part(), { kind: 'donut', slices: [] }), null);
  assert.equal(sceneInputOf(part({ kind: 'bar' }), { kind: 'number', value: 1 }), null);
  assert.equal(sceneInputOf(part({ kind: 'text' }), { kind: 'text' }), null);
  assert.equal(sceneInputOf(part({ kind: 'unknown' }), { kind: 'number', value: 1 }), null);
  assert.equal(sceneInputOf(part(), null), null);
  assert.equal(sceneInputOf(part(), 'number'), null);
});

test('values that are not finite numbers become missing, never 0', () => {
  const input = sceneInputOf(part(), { kind: 'number', value: Number.NaN, format: { type: 'number' }, sparkline: { values: [1, 'x', Infinity, 3] } });
  assert.ok(input && input.kind === 'number');
  assert.equal(input.value, null);
  assert.deepEqual(input.sparkline?.values, [1, null, null, 3]);
});

test('a chart result takes its chart kind from the part (Show as changes the part, not the rows)', () => {
  const input = sceneInputOf(part({ kind: 'line' }), {
    kind: 'chart',
    chart: 'bar',
    x: { format: { type: 'date' }, values: [20454, 20455] },
    series: [{ name: 'EU', values: [1, 2, 3] }],
    y: { format: { type: 'number' } },
  });
  assert.ok(input && input.kind === 'chart');
  assert.equal(input.chart, 'line');
  assert.deepEqual(input.series[0]?.values, [1, 2], 'each series is cut to the x values');
});

test('a chart result’s notes are read as plain sentences, capped; other kinds have none', () => {
  assert.deepEqual(resultNotes({ kind: 'chart', notes: ['3 more series are not shown.', 42, 'x'.repeat(900)] }).map((n) => n.length), [28, 400]);
  assert.deepEqual(resultNotes({ kind: 'number', notes: ['no'] }), []);
  assert.deepEqual(resultNotes(null), []);
});

test('the old series shape is not a chart (WP-D1b settled kind chart)', () => {
  assert.equal(sceneInputOf(part({ kind: 'line' }), { kind: 'series', x: { format: { type: 'number' }, values: [1] }, series: [], y: { format: { type: 'number' } } }), null);
});

test('text nodes: words, safe links, breaks and traceable values; anything else is dropped', () => {
  const ref = { part: 'intro', slot: 'value', key: { column: 'revenue' } };
  const nodes = textNodesOf({
    kind: 'text',
    style: 'body',
    nodes: [
      { t: 'text', text: 'Revenue is ', bold: false, italic: false },
      { t: 'value', formula: 'revenue', value: 1204.5, reason: null, format: { type: 'money', currency: 'EUR' }, ref, bold: true, italic: false },
      { t: 'value', formula: 'share', value: Number.NaN, reason: 'No rows', format: { type: 'percent' }, ref, bold: false, italic: false },
      { t: 'break' },
      { t: 'link', text: 'the report', href: 'https://example.com/r', bold: false, italic: true },
      { t: 'link', text: 'bad', href: 'javascript:alert(1)', bold: false, italic: false },
      { t: 'html', html: '<b>x</b>' },
      { t: 'value', formula: 'x', value: 1, format: { type: 'number' }, ref: 'not a ref' },
    ],
  });
  assert.ok(nodes);
  assert.deepEqual(nodes.map((n) => n.t), ['text', 'value', 'value', 'break', 'link', 'text']);
  const value = nodes[1];
  assert.ok(value?.t === 'value' && value.value === 1204.5 && value.bold);
  const missing = nodes[2];
  assert.ok(missing?.t === 'value' && missing.value === null && missing.reason === 'No rows');
  const bad = nodes[5];
  assert.ok(bad?.t === 'text' && bad.text === 'bad', 'a link that is not http, https or mailto is plain words');
  assert.equal(textNodesOf({ kind: 'number' }), null);
  assert.equal(textNodesOf({ kind: 'text', nodes: 'x' }), null);
});

test('hostile series: unknown format types fall back to number, a bad currency is dropped, too many points are cut', () => {
  const values = Array.from({ length: 9_000 }, (_, i) => i);
  const input = sceneInputOf(part({ kind: 'bar' }), { kind: 'chart', x: { format: { type: 'evil', currency: 'euro<script>' }, values }, series: [{ name: 42, values }], y: { format: { type: 'money', currency: 'EUR' } } });
  assert.ok(input && input.kind === 'chart');
  assert.deepEqual(input.x.format, { type: 'number' });
  assert.equal(input.x.values.length, 5_000);
  assert.equal(input.series[0]?.name, '');
});

test('a table result keeps one page of rows with string ids and its total', () => {
  const rows = Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, cells: [i, `name ${i}`, { x: 1 }] }));
  const input = sceneInputOf(part({ kind: 'table' }), { kind: 'table', columns: [{ name: 'n', format: { type: 'number' } }, { name: 'who', format: { type: 'text' } }, { name: 'bad', format: { type: 'text' } }], rows, total: 50_000 });
  assert.ok(input && input.kind === 'table');
  assert.equal(input.rows.length, 100);
  assert.equal(input.total, 50_000);
  assert.deepEqual(input.rows[0]?.cells, [0, 'name 0', null], 'a cell that is not a value is missing');
  assert.equal(input.rows[7]?.id, 'r7', 'a row keeps its own id: a trace asks for it');
  const odd = sceneInputOf(part({ kind: 'table' }), { kind: 'table', columns: [{ name: 'n', format: { type: 'number' } }], rows: [{ id: 42, cells: [1] }, { id: '', cells: [2] }] });
  assert.ok(odd && odd.kind === 'table');
  assert.deepEqual(odd.rows.map((r) => r.id), ['0', '1'], 'a row without a string id gets its place');
});

test('a donut result keeps its slices and Other', () => {
  const input = sceneInputOf(part({ kind: 'donut' }), { kind: 'donut', slices: [{ label: 'Pro', value: 3 }, { label: 'Free', value: 'x' }], other: 2, format: { type: 'number' } });
  assert.ok(input && input.kind === 'donut');
  assert.deepEqual(input.slices, [{ label: 'Pro', value: 3 }, { label: 'Free', value: null }]);
  assert.equal(input.other, 2);
});

test('a chart reads to a screen reader as a table: x down the side, one column per series', () => {
  const input = sceneInputOf(part({ kind: 'bar', title: 'Orders' }), { kind: 'chart', x: { label: 'Month', format: { type: 'text' }, values: ['Jan', 'Feb'] }, series: [{ name: 'EU', values: [1200, null] }, { name: 'US', values: [3, 4] }], y: { format: { type: 'number' } } });
  assert.ok(input);
  const table = fallbackTable(input, { locale: 'en-US' });
  assert.deepEqual(table, { head: ['Month', 'EU', 'US'], rows: [['Jan', '1,200', '3'], ['Feb', 'n/a', '4']], more: 0 });
});

test('a table and a donut read as tables; a headline number needs none; long ones are capped and counted', () => {
  const donut = sceneInputOf(part({ kind: 'donut' }), { kind: 'donut', slices: [{ label: 'Pro', value: 0.5 }], format: { type: 'percent' } });
  assert.ok(donut);
  assert.deepEqual(fallbackTable(donut, { locale: 'en-US' })?.rows, [['Pro', '50%']]);
  const rows = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, cells: [i] }));
  const table = sceneInputOf(part({ kind: 'table' }), { kind: 'table', columns: [{ name: 'n', label: 'Count', format: { type: 'number' } }], rows, total: 50_000 });
  assert.ok(table);
  const read = fallbackTable(table, { locale: 'en-US' });
  assert.deepEqual(read?.head, ['Count']);
  assert.equal(read?.rows.length, FALLBACK_ROWS_MAX);
  assert.equal(read?.more, 50_000 - FALLBACK_ROWS_MAX);
  const number = sceneInputOf(part(), { kind: 'number', value: 1, format: { type: 'number' } });
  assert.ok(number);
  assert.equal(fallbackTable(number, { locale: 'en-US' }), null);
});

// ---------------------------------------------------------------- the view

test('the layout follows the device first, then the surface', () => {
  const desktop = { form: 'desktop', coarse: false, insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } as const;
  assert.equal(dataLayoutOf('page', desktop), 'page');
  assert.equal(dataLayoutOf('panel', desktop), 'rail');
  assert.equal(dataLayoutOf('page', { ...desktop, form: 'phone', coarse: true }), 'phone');
});

test('host tokens become palette tokens; a theme without a background gives none', () => {
  assert.deepEqual(hostPaletteTokens({ background: '#fff', foreground: '#111', muted: '#666', primary: '#b35017', font: 'x', successText: 3 }), { background: '#fff', foreground: '#111', muted: '#666', primary: '#b35017' });
  assert.equal(hostPaletteTokens({ foreground: '#111' }), null);
  assert.equal(hostPaletteTokens(null), null);
});

const plan = (parts: PlannedPart[], over: Partial<ViewPlan> = {}): ViewPlan => ({
  version: 1,
  view: { kind: 'dashboard' },
  width: 1400,
  locale: 'en-US',
  columns: 4,
  tracks: 4,
  density: 'wide',
  padding: 24,
  gap: 16,
  header: { title: 'Sales', viewName: 'Dashboard', filters: [], asOf: 'As of 18 Dec 2026, 10:00', staleChip: null, story: null },
  rows: [],
  parts,
  height: 0,
  omitted: { parts: 0, hidden: 0 },
  empty: null,
  ...over,
});

test('the view status says what loads, what drew and what could not, in words', () => {
  assert.equal(viewStatus(plan([part({ state: 'loading' }), part({ id: 'b', state: 'loading' })])), 'Loading 2 parts.');
  assert.equal(viewStatus(plan([part(), part({ id: 'b' })])), '2 parts ready.');
  assert.equal(viewStatus(plan([part(), part({ id: 'b', title: 'Orders', state: 'error', message: 'Couldn’t load orders.' })])), '1 part ready. 1 couldn’t be drawn: Orders.');
  assert.equal(viewStatus(plan([], { empty: { kind: 'no-parts', message: 'The agent hasn’t laid out this page yet.' } })), 'The agent hasn’t laid out this page yet.');
});

test('a part says its own As of only when it is not the page’s', () => {
  const header = plan([]).header;
  assert.equal(partAsOf(part(), header), null);
  assert.equal(partAsOf(part({ asOf: 'As of 1 Dec 2026, 09:00' }), header), 'As of 1 Dec 2026, 09:00');
  assert.equal(partAsOf(part({ asOf: null }), header), null);
});

test('while its source loads, a card says so and offers Stop, never a chat turn', () => {
  const datasets = [
    { id: 'orders', title: 'Orders', status: 'refreshing' },
    { id: 'by-region', title: 'By region', status: 'never-loaded' },
    { id: 'targets', title: 'Targets', status: 'never-loaded' },
  ] as const;
  const definition = { datasets: [{ id: 'orders', source: { kind: 'agent' } }, { id: 'by-region', source: { kind: 'calc', from: 'orders' } }, { id: 'targets', source: { kind: 'saved' } }] };
  const empty = (title: string) => part({ state: 'empty', message: couldNotLoad(title, "This data hasn't been loaded yet.") });
  // The source itself, and a table worked out from it.
  for (const title of ['Orders', 'By region']) assert.equal(loadingSourceOf(empty(title), datasets, definition)?.id, 'orders', title);
  assert.equal(loadingSourceOf(empty('Targets'), datasets, definition), null);
  assert.equal(loadingSourceOf(part({ state: 'ok' }), datasets, definition), null);
  assert.equal(loadingSourceOf(empty('Orders'), datasets.map((one) => ({ ...one, status: 'failed' as const })), definition), null);
  assert.equal(loadingWords('Orders'), 'Loading Orders…');
  assert.equal(partActionFor(empty('Orders'), 'refreshing', { stops: 1 }), 'stop');
  assert.equal(partActionFor(empty('Orders'), 'refreshing', { stops: 2 }), 'stop-all');
  // Nothing to stop yet, or no Stop on this page: no action at all.
  assert.equal(partActionFor(empty('Orders'), 'refreshing', { stops: 0 }), null);
  assert.equal(partActionFor(empty('Orders'), 'refreshing'), null);
  // A headline number over a formula names no dataset of its own.
  assert.equal(partActionFor(empty('Orders'), null, { stops: 1 }), 'stop');
});

test('each state that is not ok gives at most one action, and the right one', () => {
  assert.equal(partStateAction(part({ state: 'error' })), 'retry');
  assert.equal(partStateAction(part({ state: 'empty' })), 'ask');
  assert.equal(partActionFor(part({ state: 'empty' }), 'never-loaded'), 'review');
  assert.equal(partActionFor(part({ state: 'empty' }), 'fresh'), 'ask');
  assert.equal(partActionFor(part({ state: 'error' }), 'never-loaded'), 'retry');
  assert.equal(partStateAction(part({ state: 'no-rows' })), 'reset-filters');
  assert.equal(partStateAction(part({ state: 'too-many' })), 'show-rows');
  assert.equal(partStateAction(part({ state: 'gone' })), null);
  assert.equal(partStateAction(part({ state: 'unknown', kind: 'unknown' })), null);
  assert.equal(partStateAction(part({ state: 'ok' })), null);
  assert.equal(partStateAction(part({ state: 'loading' })), null);
});

test('the part menu offers Trace on a drawn number only, Show rows on parts that have rows and Copy part link on parts with a picture', () => {
  const ids = (over: Partial<PlannedPart>, hasValueMark = false) => partMenuEntries(part(over), { hasValueMark }).map((entry) => entry.id);
  assert.deepEqual(ids({}, true), ['trace', 'show-rows', 'copy-link']);
  assert.deepEqual(ids({}), ['show-rows', 'copy-link']);
  assert.deepEqual(ids({ kind: 'bar' }), ['show-rows', 'copy-link']);
  assert.deepEqual(ids({ kind: 'table', state: 'too-many' }), ['show-rows', 'copy-link']);
  // A part that can't be drawn just now still exists, so it can still be linked; a gone one can't.
  for (const state of ['error', 'empty', 'no-rows'] as const) assert.deepEqual(ids({ state }), ['copy-link'], state);
  assert.deepEqual(ids({ state: 'gone' }), []);
  assert.deepEqual(ids({ state: 'loading' }, true), []);
  assert.deepEqual(ids({ kind: 'text' }), []);
  assert.deepEqual(ids({ kind: 'unknown', state: 'unknown' }), []);
  assert.equal(partMenuEntries(part(), { hasValueMark: false }).at(-1)?.label, 'Copy part link');
});

test('Copy part link copies dc-part:<slug>#<part>, whose ref is what an embed reads', () => {
  assert.equal(partLink(part()), 'dc-part:sales#revenue');
  assert.match((partLink(part()) ?? '').slice('dc-part:'.length), DATA_PART_REF_PATTERN);
  assert.equal(partLink(part({ ref: null })), null, 'a folder name no link can hold has none');
});

test('a part that draws from a named formula gets a Formula row between the working and the rows', () => {
  assert.deepEqual(partMenuEntries(part(), { hasValueMark: true, hasFormula: true }).map((entry) => entry.id), ['trace', 'formula', 'show-rows', 'copy-link']);
  assert.deepEqual(partMenuEntries(part({ kind: 'bar' }), { hasValueMark: false, hasFormula: true }).map((entry) => entry.id), ['formula', 'show-rows', 'copy-link']);
  assert.deepEqual(partMenuEntries(part(), { hasValueMark: true, hasFormula: false }).map((entry) => entry.id), ['trace', 'show-rows', 'copy-link']);
  assert.deepEqual(partMenuEntries(part({ state: 'loading' }), { hasValueMark: true, hasFormula: true }), []);
});

test('the open page reads itself again on its own changes and says when it is gone', () => {
  const batch = (events: { slug: string | null; kind: string }[], reset = false) => ({ reset, events });
  assert.equal(changeAction(batch([{ slug: 'sales', kind: 'data' }]), 'sales'), 'reload');
  assert.equal(changeAction(batch([{ slug: 'sales', kind: 'files' }]), 'sales'), 'reload');
  assert.equal(changeAction(batch([{ slug: 'other', kind: 'data' }]), 'sales'), null);
  assert.equal(changeAction(batch([{ slug: 'sales', kind: 'thumb' }]), 'sales'), null);
  assert.equal(changeAction(batch([{ slug: null, kind: 'root' }]), 'sales'), 'reload');
  assert.equal(changeAction(batch([], true), 'sales'), 'reload');
  assert.equal(changeAction(batch([{ slug: 'sales', kind: 'data' }, { slug: 'sales', kind: 'removed' }]), 'sales'), 'gone');
});

// ---------------------------------------------------------------- trace

const trace = (over: Partial<DataTraceResponse> = {}): DataTraceResponse => ({
  shown: '€1,204',
  raw: 1204.4567,
  dataset: { id: 'orders', title: 'Orders' },
  columns: ['amount'],
  rowsUsed: 1204,
  rowsTotal: 18330,
  filters: ['Region is EU', 'Date in last 30 days'],
  formula: { text: 'sum(orders.amount)', explain: 'Revenue = the sum of every order’s amount' },
  source: { kind: 'file', text: 'sources/orders.csv', lines: 1, age: 'Read 2 h ago', mark: null },
  ...over,
});

test('the trace says the rows used and the filters in one sentence', () => {
  const view = traceView(trace(), 'en-US');
  assert.equal(view.rows, '1,204 of 18,330 rows after filters: Region is EU, Date in last 30 days');
  assert.equal(traceView(trace({ rowsUsed: 10, rowsTotal: 10, filters: [] }), 'en-US').rows, 'All 10 rows');
  assert.equal(traceView(trace({ rowsUsed: 1, rowsTotal: 10, filters: [] }), 'en-US').rows, '1 of 10 rows');
});

test('the trace shows the unrounded value only when it differs from what is shown', () => {
  assert.equal(traceView(trace(), 'en-US').exact, '1204.4567');
  assert.equal(traceView(trace({ shown: '12', raw: 12 }), 'en-US').exact, null);
  assert.equal(traceView(trace({ raw: null }), 'en-US').exact, null);
});

test('the source shows its first lines and offers Show all past them', () => {
  const long = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join('\n');
  const view = traceView(trace({ source: { kind: 'calc', text: long, lines: 8, age: null, mark: null } }), 'en-US');
  assert.equal(view.source.head.split('\n').length, TRACE_SOURCE_LINES);
  assert.equal(view.source.more, true);
  assert.equal(view.source.kind, 'Worked out from another dataset');
  assert.equal(traceView(trace(), 'en-US').source.more, false);
});

test('trace strings from the service are cleaned of controls and capped', () => {
  const view = traceView(trace({ dataset: { id: 'x', title: `Orders‮\u0000${'y'.repeat(500)}` }, columns: ['a‏b'] }), 'en-US');
  assert.ok(!/[\u0000‮‏]/u.test(view.dataset));
  assert.ok(view.dataset.length <= 120);
  assert.equal(view.columns, 'ab');
});

// ---------------------------------------------------------------- rows table

test('the rows window covers the view with overscan and never passes the ends', () => {
  assert.deepEqual(rowsWindow({ scrollTop: 0, height: 320, total: 50_000 }), { first: 0, last: 18 });
  assert.deepEqual(rowsWindow({ scrollTop: 32 * 1000, height: 320, total: 50_000 }), { first: 992, last: 1018 });
  assert.deepEqual(rowsWindow({ scrollTop: 32 * 60_000, height: 320, total: 50_000 }), { first: 49_991, last: 50_000 });
  assert.deepEqual(rowsWindow({ scrollTop: -50, height: 320, total: 3 }), { first: 0, last: 3 });
  assert.deepEqual(rowsWindow({ scrollTop: 0, height: 320, total: 0 }), { first: 0, last: 0 });
  assert.equal(ROW_HEIGHT, 32);
});

test('only the pages the window needs and does not hold are asked for', () => {
  assert.deepEqual(pagesNeeded({ first: 95, last: 205 }, 100, new Set([1])), [0, 2]);
  assert.deepEqual(pagesNeeded({ first: 0, last: 0 }, 100, new Set()), []);
});

test('the caption says when the rows are capped', () => {
  assert.equal(rowsCaption(1204, 500, 'en-US'), 'Showing the first 500 of 1,204 rows.');
  assert.equal(rowsCaption(12, 500, 'en-US'), '12 rows');
  assert.equal(rowsCaption(1, 500, 'en-US'), '1 row');
  assert.equal(rowsCaption(50_000, null, 'en-US'), '50,000 rows');
});

// ---------------------------------------------------------------- marks

test('a tooltip sits below right of the pointer and flips at the edges', () => {
  const bounds = { left: 0, top: 0, right: 400, bottom: 300 };
  assert.deepEqual(placeTooltip({ x: 100, y: 100 }, { w: 120, h: 40 }, bounds), { x: 112, y: 112, flipX: false, flipY: false });
  assert.deepEqual(placeTooltip({ x: 350, y: 100 }, { w: 120, h: 40 }, bounds), { x: 218, y: 112, flipX: true, flipY: false });
  assert.deepEqual(placeTooltip({ x: 100, y: 290 }, { w: 120, h: 40 }, bounds), { x: 112, y: 238, flipX: false, flipY: true });
  const huge = placeTooltip({ x: 10, y: 10 }, { w: 900, h: 40 }, bounds);
  assert.equal(huge.x, 0, 'a tip wider than the view keeps to its left edge');
});

test('on a coarse pointer every mark target is at least 44 px, centred on the mark', () => {
  const box = markHitBox({ x: 100, y: 50, w: 6, h: 6 }, true);
  assert.equal(box.w, COARSE_TARGET);
  assert.equal(box.h, COARSE_TARGET);
  assert.equal(box.x + box.w / 2, 103);
  assert.deepEqual(markHitBox({ x: 100, y: 50, w: 80, h: 60 }, true), { x: 100, y: 50, w: 80, h: 60 });
  assert.equal(markHitBox({ x: 100, y: 50, w: 6, h: 6 }, false).w, 16);
  // Pinned in numbers, not the constant (review nit): a finger gets 44 by 44, a mouse 16 by 16.
  assert.deepEqual([markHitBox({ x: 0, y: 0, w: 6, h: 6 }, true).w, markHitBox({ x: 0, y: 0, w: 6, h: 6 }, true).h], [44, 44]);
  assert.deepEqual([markHitBox({ x: 0, y: 0, w: 6, h: 6 }, false).w, markHitBox({ x: 0, y: 0, w: 6, h: 6 }, false).h], [16, 16]);
});

test('after a redraw, focus and the Tab stop go back to the same mark, found by its ref (KI-125)', () => {
  const a: TraceRef = { part: 'p', slot: 'point', key: { x: 'Mar', series: 'EU' } };
  const b: TraceRef = { part: 'p', slot: 'point', key: { x: 'Apr', series: 'EU' } };
  const c: TraceRef = { part: 'p', slot: 'point', key: { x: 'May', series: 'EU' } };
  assert.equal(markRefKey(a), markRefKey({ slot: 'point', key: { series: 'EU', x: 'Mar' }, part: 'p' }), 'the key does not hang on property order');
  assert.notEqual(markRefKey(a), markRefKey(b));
  // The same mark moved (a bar was added before it): found where it is now.
  assert.equal(markIndexAfterRedraw([markRefKey(c), markRefKey(a), markRefKey(b)], markRefKey(a), 0), 1);
  // Gone: the same place, kept inside the new list.
  assert.equal(markIndexAfterRedraw([markRefKey(b), markRefKey(c)], markRefKey(a), 5), 1);
  assert.equal(markIndexAfterRedraw([markRefKey(b), markRefKey(c)], null, 1), 1);
  assert.equal(markIndexAfterRedraw([], markRefKey(a), 3), 0);
});

test('a part redraws only when its numbers changed, not when the same answer comes again (KI-125)', () => {
  const one = { kind: 'chart', series: [{ name: 'A', values: [1, 2, null] }] };
  assert.equal(drawnDataKey(one), drawnDataKey(structuredClone(one)));
  assert.notEqual(drawnDataKey(one), drawnDataKey({ kind: 'chart', series: [{ name: 'A', values: [1, 3, null] }] }));
  assert.equal(drawnDataKey(undefined), drawnDataKey(undefined));
  // The service may send the same answer with its keys in another order: still the same numbers.
  assert.equal(drawnDataKey({ kind: 'number', value: 3, format: { type: 'number' } }), drawnDataKey({ format: { type: 'number' }, value: 3, kind: 'number' }));
});

test('a mark is named by what it is, its value and its part', () => {
  assert.equal(markLabel({ label: 'March, EU', value: '€1,204' }, 'Revenue by month'), 'March, EU: €1,204. Revenue by month');
  assert.equal(markLabel({ label: '', value: '€1,204' }, 'Revenue'), '€1,204. Revenue');
});

test('arrow keys move between a part’s marks; Home and End go to the ends; other keys do nothing', () => {
  assert.equal(nextMarkIndex('ArrowRight', 0, 3), 1);
  assert.equal(nextMarkIndex('ArrowDown', 2, 3), 2);
  assert.equal(nextMarkIndex('ArrowLeft', 0, 3), 0);
  assert.equal(nextMarkIndex('ArrowUp', 2, 3), 1);
  assert.equal(nextMarkIndex('Home', 2, 3), 0);
  assert.equal(nextMarkIndex('End', 0, 3), 2);
  assert.equal(nextMarkIndex('Enter', 0, 3), null);
  assert.equal(nextMarkIndex('ArrowRight', 0, 0), null);
});

test('a number’s name says its title once; the table caption counts in the reader’s locale (round 2 P7)', async () => {
  assert.equal(markLabel({ label: 'Revenue', value: '€3,777,922.01' }, 'Revenue'), 'Revenue: €3,777,922.01');
  assert.equal(markLabel({ label: 'Revenue ', value: '€1' }, ' Revenue'), 'Revenue : €1');
  assert.equal(markLabel({ label: 'EU', value: '€1' }, 'Revenue'), 'EU: €1. Revenue');
  const { fallbackCaption } = await import('../../../src/ui/model/data-marks-model.ts');
  assert.equal(fallbackCaption('Every ticket', 5950, 'en-GB'), 'Every ticket, as a table. 5,950 more rows are not read out.');
  assert.equal(fallbackCaption('Every ticket', 1, 'de-DE'), 'Every ticket, as a table. 1 more row is not read out.');
  assert.equal(fallbackCaption('Every ticket', 12000, 'de-DE'), 'Every ticket, as a table. 12.000 more rows are not read out.');
  assert.equal(fallbackCaption('Every ticket', 0, 'en-GB'), 'Every ticket, as a table.');
});

test('the trace card says which group it was opened on: the service’s group, else the mark’s own label (round 4 P2)', async () => {
  const { traceWhat, traceDialogName } = await import('../../../src/ui/model/data-trace-model.ts');
  const group = 'Other: 5 groups: Plan 2, Plan 12, Plan 1, Plan 11 and Plan 6';
  assert.equal(traceWhat({ group }, 'Other (5 groups): Plan 2 $50 and 4 more'), group);
  assert.equal(traceWhat({}, 'March, EU'), 'March, EU');
  assert.equal(traceWhat({ group: '  ' }, 'EU'), 'EU', 'a blank group falls back to the mark');
  assert.equal(traceWhat({ group: 42 }, 'EU'), 'EU', 'a wrong shape falls back');
  assert.equal(traceWhat({}, ''), null);
  assert.equal(traceWhat({ group: '‮bad​ words' }, 'x'), 'bad words', 'controls and bidi marks go');
  const long = `Other: 40 groups: ${Array.from({ length: 40 }, (_, i) => `A long group name ${i}`).join(', ')}`;
  const cut = traceWhat({ group: long }, 'x') ?? '';
  assert.ok(Array.from(cut).length <= 300 && cut.endsWith('…'), 'bounded, and says it was cut');
  assert.equal(traceDialogName('March, EU'), 'Where this number comes from: March, EU');
  assert.equal(traceDialogName(null), 'Where this number comes from');
});

test('a trace loaded again after the agent rewrote its number says so only when the working changed (QA round 3 item 1)', async () => {
  const { traceWorkingChanged, TRACE_UPDATED, TRACE_RELOAD_FAILED } = await import('../../../src/ui/model/data-trace-model.ts');
  const answer: DataTraceResponse = {
    shown: '€96,313.00',
    raw: 96_313,
    dataset: { id: 'orders', title: 'Orders' },
    columns: ['amount'],
    rowsUsed: 1_204,
    rowsTotal: 50_000,
    filters: ['Region is All regions'],
    formula: null,
    source: { kind: 'file', text: 'sources/orders.csv', lines: 1, age: 'Read 20 min ago', mark: null },
  };
  assert.equal(traceWorkingChanged(answer, structuredClone(answer)), false);
  // Time passing is not a change of the working.
  assert.equal(traceWorkingChanged(answer, { ...answer, source: { ...answer.source, age: 'Read 21 min ago' } }), false);
  assert.equal(traceWorkingChanged(answer, { ...answer, shown: '€96,810.00', raw: 96_810 }), true);
  assert.equal(traceWorkingChanged(answer, { ...answer, rowsUsed: 1_205 }), true);
  assert.equal(traceWorkingChanged(answer, { ...answer, filters: ['Region is EU'] }), true);
  assert.equal(traceWorkingChanged(answer, { ...answer, group: 'Other: 2 groups: A, B' }), true);
  assert.equal(traceWorkingChanged(null, answer), true, 'a card that had not loaded yet has new working');
  assert.equal(TRACE_UPDATED, 'The number changed. The working is updated.');
  assert.ok(/card closed\.$/.test(TRACE_RELOAD_FAILED) && !/—/.test(TRACE_RELOAD_FAILED));
});

test('a source waiting for an approval offers Review before a chat turn, and marks Sources', () => {
  for (const status of ['never-loaded', 'not-approved', 'query-changed'] as const) {
    assert.equal(partActionFor({ state: 'empty' }, status), 'review', status);
    assert.equal(sourceNeedsAttention(status), true, status);
  }
  for (const status of ['failed', 'unreadable', 'held'] as const) assert.equal(sourceNeedsAttention(status), true, status);
  for (const status of ['fresh', 'stale', 'declined', 'refreshing'] as const) assert.equal(sourceNeedsAttention(status), false, status);
  assert.equal(partActionFor({ state: 'empty' }, 'fresh'), 'ask');
  assert.equal(partActionFor({ state: 'error' }, 'not-approved'), 'retry');
});
