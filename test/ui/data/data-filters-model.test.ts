// The filters of a data page (WP-D2): what the page declares, what each filter is set to, the chips that say so, what a
// click on a bar sets, what the host keeps and how a formula reads. Each test names what it protects; a changed rule
// turns one red.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SEARCH_PATTERN } from '../../../src/shared/data/query/filters.ts';
import {
  bodyClicks,
  bodyFilters,
  checkRange,
  checkSearch,
  chipsInUse,
  chipsOf,
  clearClick,
  clearValue,
  clickTargets,
  columnIndexOf,
  effectiveValue,
  emptyState,
  filterDefsOf,
  filtersButtonLabel,
  filtersSentence,
  formulaRowsOf,
  isNarrowed,
  optionsFor,
  presetRange,
  readStoredFilters,
  stepChipsOf,
  reasonOfTrace,
  reasonSentence,
  setValue,
  storedWithFilters,
  SEARCH_CHARS,
  targetIsOn,
  targetMenuLabel,
  toggleIn,
  toggleTarget,
  valueFormulaOf,
  FILTER_GONE_NOTE,
  FILTER_GONE_TEXT,
  FILTER_REFUSED_TEXT,
  wholePageFilters,
} from '../../../src/ui/model/data-filters-model.ts';

const definition = {
  datasets: [
    { id: 'orders', title: 'Orders', columns: [{ name: 'Region', type: 'text' }, { name: 'Plan', type: 'text' }, { name: 'Date', type: 'date' }, { name: 'Revenue', type: 'number' }] },
  ],
  filters: [
    { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'Region' }], rule: { values: 'column' } },
    { id: 'plan', label: 'Plan', kind: 'multi', target: [{ dataset: 'orders', column: 'Plan' }], rule: { values: ['Free', 'Pro', 'Team', 'Business', 'Enterprise'] }, default: ['Pro'] },
    { id: 'when', label: 'Date', kind: 'date-range', target: [{ dataset: 'orders', column: 'Date' }], rule: { from: '2026-01-01', to: '2026-12-31', presets: ['30d', 'month', 'nope'] } },
    { id: 'find', label: 'Customer', kind: 'search', target: [{ dataset: 'orders', column: 'Region' }], rule: { maxLength: 20 } },
  ],
  formulas: [
    { id: 'rev', label: 'Revenue', explain: 'All the orders added up.', expr: 'SUM(Revenue)' },
    { id: 'avg', label: 'Average order', explain: 'Revenue divided by orders.', expr: 'rev / COUNT()' },
  ],
  parts: [
    { id: 'total', kind: 'number', title: 'Revenue', value: { formula: 'rev' }, compare: { value: { formula: 'avg' }, label: 'avg', goodWhen: 'up' } },
    { id: 'by-region', kind: 'bar', title: 'By region', dataset: 'orders', x: { column: 'Region' }, y: [{ measure: { formula: 'rev' } }], series: { column: 'Plan' } },
    { id: 'by-month', kind: 'bar', title: 'By month', dataset: 'orders', x: { column: 'Date', bucket: 'month' }, y: [{ measure: { expr: 'SUM(Revenue)' } }] },
    { id: 'share', kind: 'donut', title: 'Share', dataset: 'orders', slice: { column: 'Plan' }, value: { formula: 'rev' } },
    { id: 'rows', kind: 'table', title: 'Rows', dataset: 'orders', columns: [{ column: 'Region' }, { column: 'Revenue', label: 'Money' }, { measure: { formula: 'avg' }, label: 'Avg' }] },
  ],
};
const columns = columnIndexOf(definition);
const defs = filterDefsOf(definition);
const byId = (id: string) => defs.find((d) => d.id === id)!;

test('the page declares its filters: valid ids once each, a known kind, a label, the rule read as it is', () => {
  assert.deepEqual(defs.map((d) => d.id), ['region', 'plan', 'when', 'find']);
  assert.equal(byId('region').values, 'column');
  assert.deepEqual(byId('plan').values, ['Free', 'Pro', 'Team', 'Business', 'Enterprise']);
  assert.deepEqual(byId('plan').default, ['Pro']);
  assert.deepEqual(byId('when').presets, ['30d', 'month'], 'an unknown preset is left out');
  assert.equal(byId('find').maxLength, 20);
  const hostile = filterDefsOf({ filters: [{ id: 'Bad Id', label: 'x', kind: 'select' }, { id: 'a', label: 'A', kind: 'weird' }, { id: 'a', label: 'A', kind: 'select' }, { id: 'a', label: 'dup', kind: 'select' }, null, 3] });
  assert.deepEqual(hostile.map((d) => d.id), ['a']);
  assert.deepEqual(filterDefsOf(null), []);
  assert.equal(filterDefsOf({ filters: Array.from({ length: 80 }, (_, i) => ({ id: `f${i}`, label: 'x', kind: 'select' })) }).length, 30, 'at most 30 filters');
});

test('the search rule is the service\'s own: the same characters and the same length', () => {
  assert.equal(SEARCH_CHARS.source, SEARCH_PATTERN.source.replace('{0,100}', '*'), 'the charset class is the service\'s');
  for (const text of ['Acme & Sons', "O'Neil", 'a.b,c-d_e@f', 'Zoë', '日本']) assert.equal(SEARCH_PATTERN.test(text), checkSearch(text, { maxLength: 100 }).ok, text);
  for (const text of ['a"b', 'a;b', '<b>', 'a\\b', 'x%']) assert.equal(SEARCH_PATTERN.test(text), checkSearch(text, { maxLength: 100 }).ok, text);
});

test('a filter has the user\'s value, else the agent\'s default; "All" is a choice, not a missing value', () => {
  const plan = byId('plan');
  assert.deepEqual(effectiveValue(plan, emptyState()), ['Pro'], 'the default');
  assert.deepEqual(effectiveValue(plan, setValue(emptyState(), 'plan', ['Free'])), ['Free']);
  assert.equal(effectiveValue(plan, clearValue(emptyState(), plan)), null, 'cleared is All, not the default again');
  assert.equal(effectiveValue(byId('region'), emptyState()), null);
});

test('what the service is sent: only declared filters the user set, and clicks as they are', () => {
  let state = setValue(emptyState(), 'region', 'EU');
  state = setValue(state, 'ghost', 'x');
  assert.deepEqual(bodyFilters(defs, state), { region: 'EU' }, 'nothing for an id the page no longer has');
  assert.deepEqual(bodyFilters(defs, emptyState()), {}, 'the service applies the defaults itself');
  assert.deepEqual(bodyFilters(defs, clearValue(emptyState(), byId('plan'))), { plan: [] }, 'a cleared default is sent as empty so it stays All');
  assert.deepEqual(bodyClicks({ values: {}, clicks: [{ column: 'Plan', value: 'Pro' }] }), [{ column: 'Plan', value: 'Pro' }]);
  const many = Array.from({ length: 14 }, (_, i) => ({ column: `C${i}`, value: 'v' }));
  assert.equal(bodyClicks({ values: {}, clicks: many }).length, 10, 'the service takes ten clicks at most');
  const gone = filterDefsOf({ filters: [{ id: 'x', label: 'X', kind: 'select', target: [{ dataset: 'orders', column: 'Nope' }], rule: { values: 'column' } }] });
  assert.deepEqual(bodyFilters(gone, setValue(emptyState(), 'x', 'a'), columns), {}, 'a filter whose column is gone is not sent');
});

test('Reset shows only when the page is narrowed by something the agent did not set', () => {
  assert.equal(isNarrowed(defs, emptyState()), false);
  assert.equal(isNarrowed(defs, setValue(emptyState(), 'plan', ['Pro'])), false, 'the default again is not narrowing');
  assert.equal(isNarrowed(defs, setValue(emptyState(), 'plan', ['Free'])), true);
  assert.equal(isNarrowed(defs, clearValue(emptyState(), byId('plan'))), true, 'turning a default off is a change');
  assert.equal(isNarrowed(defs, { values: {}, clicks: [{ column: 'Plan', value: 'Pro' }] }), true);
  assert.equal(isNarrowed(defs, setValue(emptyState(), 'ghost', 'x')), true, 'a lost filter in the state is cleared by Reset too');
});

test('chips: what each filter is set to, in words a screen reader can say', () => {
  const chips = (state = emptyState(), options = {}, rejected = {}) => chipsOf({ defs, state, columns, options, rejected });
  const off = chips();
  assert.deepEqual(off.map((c) => c.text), ['All', 'Pro', 'Any date', 'Any text']);
  assert.equal(off[1]?.name, 'Plan filter, 1 of 5 selected');
  assert.equal(off[0]?.active, false);
  assert.equal(off[1]?.active, true);
  const set = chips(setValue(setValue(emptyState(), 'region', 'EU'), 'when', { from: '2026-11-01', to: '2026-11-30' }), { region: { values: ['EU', 'US'], more: 0 } });
  assert.equal(set[0]?.name, 'Region filter, EU');
  assert.equal(set[2]?.text, '2026-11-01 to 2026-11-30');
  assert.equal(set[2]?.name, 'Date filter, 2026-11-01 to 2026-11-30');
  assert.equal(chips(setValue(emptyState(), 'plan', ['Free', 'Pro', 'Team', 'Business'])).at(1)?.text, '4 selected');
  assert.equal(chips(setValue(emptyState(), 'plan', ['Free', 'Pro', 'Team', 'Business'])).at(1)?.name, 'Plan filter, 4 of 5 selected');
  assert.equal(chips(setValue(emptyState(), 'find', 'acme')).at(3)?.text, '“acme”');
  assert.equal(chips(clearValue(emptyState(), byId('plan'))).at(1)?.text, 'All');
  assert.equal(chips(clearValue(emptyState(), byId('plan'))).at(1)?.canClear, false, 'nothing to clear on an All chip');
  const open = chips(setValue(emptyState(), 'region', 'EU'), { region: { values: ['EU', 'US', 'UK', 'DE', 'FR'], more: 3 } });
  assert.equal(open[0]?.name, 'Region filter, EU');
  const many = chips(setValue(emptyState(), 'plan', ['Free', 'Pro']), {});
  assert.equal(many[1]?.name, 'Plan filter, 2 of 5 selected');
});

test('a clicked bar is a chip with its own clear, and a refused value says the service\'s sentence on its chip', () => {
  const click = chipsOf({ defs, state: { values: {}, clicks: [{ column: 'Region', value: 'EU' }] }, columns, options: {}, rejected: {} }).find((c) => c.kind === 'click');
  assert.equal(click?.label, 'Region');
  assert.equal(click?.text, 'EU');
  assert.equal(click?.canClear, true);
  const said = chipsOf({ defs, state: { values: {}, clicks: [{ column: 'order_status', value: 'Open' }] }, columns, options: {}, rejected: {} }).find((c) => c.kind === 'click');
  assert.equal(said?.label, 'Order status', 'a column id reads as words');
  assert.equal(said?.key, 'c:order_status', 'but its key stays the column, which is what clearing it looks up');
  const refused = chipsOf({ defs, state: setValue(emptyState(), 'find', 'a;b'), columns, options: {}, rejected: { find: "That value isn't allowed here." } }).find((c) => c.id === 'find');
  assert.equal(refused?.text, FILTER_REFUSED_TEXT, 'the sentence, with a curly apostrophe');
  assert.equal(refused?.tone, 'warning');
  assert.equal(refused?.active, false, 'the service fell back, so the page is not narrowed by it');
  assert.equal(refused?.canClear, true);
  assert.match(refused?.name ?? '', /That value isn’t allowed here/);
});

test('a filter or a value the data lost is "No longer available" with a clear, never an error', () => {
  const lostValue = chipsOf({
    defs,
    state: setValue(emptyState(), 'region', 'Atlantis'),
    columns,
    options: { region: { values: ['EU', 'US'], more: 0 } },
    rejected: { region: "That value isn't allowed here." },
  }).find((c) => c.id === 'region');
  assert.equal(lostValue?.text, FILTER_GONE_TEXT);
  assert.equal(lostValue?.note, FILTER_GONE_NOTE);
  assert.equal(lostValue?.canClear, true);
  // The list is cut (more values than shown): a refusal is the service's sentence, not "gone".
  const cut = chipsOf({ defs, state: setValue(emptyState(), 'region', 'Atlantis'), columns, options: { region: { values: ['EU'], more: 5 } }, rejected: { region: "That value isn't allowed here." } }).find((c) => c.id === 'region');
  assert.equal(cut?.text, FILTER_REFUSED_TEXT);
  // A stored filter the page no longer declares.
  const lostFilter = chipsOf({ defs, state: setValue(emptyState(), 'old-one', 'x'), columns, options: {}, rejected: {} }).find((c) => c.kind === 'gone');
  assert.equal(lostFilter?.label, 'old-one');
  assert.equal(lostFilter?.canClear, true);
  assert.equal(lostFilter?.editable, false);
  // A declared filter whose column left the data.
  const noColumn = filterDefsOf({ filters: [{ id: 'x', label: 'Colour', kind: 'select', target: [{ dataset: 'orders', column: 'Colour' }], rule: { values: 'column' } }] });
  const chip = chipsOf({ defs: noColumn, state: emptyState(), columns, options: {}, rejected: {} })[0];
  assert.equal(chip?.kind, 'gone');
  assert.equal(chip?.text, FILTER_GONE_TEXT);
});

test('the live region names the filters on, and the Filters button counts them', () => {
  const chips = chipsOf({ defs, state: setValue(emptyState(), 'region', 'EU'), columns, options: {}, rejected: {} });
  assert.equal(filtersSentence(chips), 'Filtered by Region: EU, Plan: Pro.');
  assert.equal(filtersSentence(chipsOf({ defs, state: clearValue(emptyState(), byId('plan')), columns, options: {}, rejected: {} })), '');
  assert.deepEqual(filtersButtonLabel(chips), { text: 'Filters (2)', name: 'Filters, 2 on' });
  assert.deepEqual(filtersButtonLabel([]), { text: 'Filters', name: 'Filters' });
  const lots = Array.from({ length: 8 }, (_, i) => ({ ...chips[0]!, label: `F${i}`, text: 'x' }));
  assert.match(filtersSentence(lots), /and 3 more\.$/);
});

test('options: the rule\'s list, else the data\'s own values and how many are cut', () => {
  assert.deepEqual(optionsFor(byId('plan'), {}), { values: ['Free', 'Pro', 'Team', 'Business', 'Enterprise'], more: 0 });
  assert.deepEqual(optionsFor(byId('region'), { region: { values: ['EU'], more: 4 } }), { values: ['EU'], more: 4 });
  assert.deepEqual(optionsFor(byId('region'), {}), { values: [], more: 0 });
  assert.deepEqual(toggleIn(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(toggleIn(['a'], 'b'), ['a', 'b']);
});

test('date presets are worked out from today and held inside the rule\'s own range', () => {
  const today = { y: 2026, m: 12, d: 21 };
  const open = { from: null, to: null };
  assert.deepEqual(presetRange('7d', today, open), { from: '2026-12-15', to: '2026-12-21' });
  assert.deepEqual(presetRange('30d', today, open), { from: '2026-11-22', to: '2026-12-21' });
  assert.deepEqual(presetRange('90d', today, open), { from: '2026-09-23', to: '2026-12-21' });
  assert.deepEqual(presetRange('month', today, open), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('quarter', today, open), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('year', today, open), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('30d', today, { from: '2026-12-01', to: null }), { from: '2026-12-01', to: '2026-12-21' }, 'cut at the rule\'s start');
  assert.deepEqual(presetRange('month', today, { from: null, to: '2026-12-10' }), { from: '2026-12-01', to: '2026-12-10' }, 'cut at the rule\'s end');
  assert.equal(presetRange('7d', today, { from: '2027-01-01', to: null }), null, 'none of it allowed: the preset is off');
});

test('a date range and a search are checked before they are sent, with the fix said', () => {
  const rule = { from: '2026-01-01', to: '2026-12-31' };
  assert.equal(checkRange({ from: '2026-03-01', to: '2026-03-31' }, rule).ok, true);
  assert.equal(checkRange({ from: '2026-03-01' }, rule).ok, true, 'one end is fine');
  assert.deepEqual(checkRange({ from: '2026-04-01', to: '2026-03-01' }, rule), { ok: false, message: 'The start comes after the end.' });
  assert.deepEqual(checkRange({ from: '2026-02-30' }, rule), { ok: false, message: 'Use a date like 2026-11-30.' });
  assert.deepEqual(checkRange({ to: '2027-01-02' }, rule), { ok: false, message: 'Pick a date from 2026-01-01 to 2026-12-31.' });
  assert.equal(checkSearch('Acme & Sons', { maxLength: 20 }).ok, true);
  assert.deepEqual(checkSearch('x'.repeat(21), { maxLength: 20 }), { ok: false, message: 'Keep it to 20 characters or fewer.' });
  assert.equal(checkSearch('a;b', { maxLength: 20 }).ok, false);
});

test('what the host keeps is read defensively and written back beside the other view state', () => {
  assert.deepEqual(readStoredFilters(undefined), {});
  assert.deepEqual(readStoredFilters({ filters: { region: 'EU', 'Bad Id': 'x', plan: ['A', 3, 'B'], when: { from: '2026-01-01', junk: 1 }, n: 7 } }), { region: 'EU', plan: ['A', 'B'], when: { from: '2026-01-01' } });
  assert.deepEqual(readStoredFilters({ filters: 'no' }), {});
  const kept = storedWithFilters({ filters: { a: 'x' }, view: 'story', panel: true }, { region: 'EU' });
  assert.deepEqual(kept, { filters: { region: 'EU' }, view: 'story', panel: true }, 'view and panel are not ours to drop');
  assert.deepEqual(storedWithFilters(null, {}), { filters: {} });
  const big = storedWithFilters({ view: 'story' }, { find: 'x'.repeat(30) , ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, Array.from({ length: 1000 }, (_, j) => `value number ${j} of the filter`)])) });
  assert.deepEqual(big, { view: 'story', filters: {} }, 'past 64 KiB the filters are not kept');
});

test('a click on a bar, a slice or a table cell filters by what the page shows; a number or a bucketed axis is left to the trace', () => {
  const t = (part: string, slot: 'point' | 'cell' | 'value', key: Record<string, unknown>, shown = '') => clickTargets(definition, { part, slot, key } as never, shown, columns);
  assert.deepEqual(t('by-region', 'point', { x: 'EU', series: 'Pro' }), [
    { dataset: 'orders', column: 'Region', value: 'EU' },
    { dataset: 'orders', column: 'Plan', value: 'Pro' },
  ]);
  assert.deepEqual(t('by-region', 'point', { x: 'EU' }), [{ dataset: 'orders', column: 'Region', value: 'EU' }], 'no series, one target');
  assert.deepEqual(t('by-month', 'point', { x: '2026-03' }), [], 'a bucketed x is not a column value');
  assert.deepEqual(t('share', 'point', { x: 'Pro' }), [{ dataset: 'orders', column: 'Plan', value: 'Pro' }]);
  assert.deepEqual(t('share', 'point', { x: 'Other', members: ['Free', 'Team'] }), [], 'Other stands for several values');
  assert.deepEqual(t('share', 'point', { x: 'Other', rest: true }), []);
  assert.deepEqual(t('rows', 'cell', { row: '1', column: 'Region' }, 'EU'), [{ dataset: 'orders', column: 'Region', value: 'EU' }]);
  assert.deepEqual(t('rows', 'cell', { row: '1', column: 'Money' }, '€1,204'), [], 'a number cell is not the same text as the data');
  assert.deepEqual(t('rows', 'cell', { row: '1', column: 'Avg' }, 'x'), [], 'a worked-out column has no value to filter by');
  assert.deepEqual(t('rows', 'cell', { row: '1', column: 'Region' }, 'A very long na…'), [], 'a cut cell is not the whole value');
  assert.deepEqual(t('total', 'value', {}), [], 'a headline number is traced, not filtered');
  assert.deepEqual(t('ghost', 'point', { x: 'EU' }), []);
});

test('a click sets a declared filter when one is aimed at that column, else a temporary click; a second click undoes it', () => {
  const eu = { dataset: 'orders', column: 'Region', value: 'EU' };
  let state = toggleTarget(defs, emptyState(), eu);
  assert.deepEqual(state.values, { region: 'EU' }, 'the select filter takes it');
  assert.deepEqual(state.clicks, []);
  assert.equal(targetIsOn(defs, state, eu), true);
  assert.equal(targetMenuLabel(defs, state, eu), 'Clear the EU filter');
  state = toggleTarget(defs, state, { ...eu, value: 'US' });
  assert.deepEqual(state.values, { region: 'US' }, 'another bar replaces it');
  state = toggleTarget(defs, state, { ...eu, value: 'US' });
  assert.equal(effectiveValue(byId('region'), state), null, 'a second click on the same bar clears it');

  // multi: each click adds or takes away one value
  const pro = { dataset: 'orders', column: 'Plan', value: 'Pro' };
  const free = { dataset: 'orders', column: 'Plan', value: 'Free' };
  let multi = toggleTarget(defs, emptyState(), free);
  assert.deepEqual(multi.values.plan, ['Pro', 'Free'], 'added to the default');
  multi = toggleTarget(defs, multi, pro);
  assert.deepEqual(multi.values.plan, ['Free']);
  multi = toggleTarget(defs, multi, free);
  assert.equal(effectiveValue(byId('plan'), multi), null, 'the last one off is All');

  // no filter aimed at it: a temporary click, one per column
  const other = filterDefsOf({ ...definition, filters: [] });
  let click = toggleTarget(other, emptyState(), eu);
  assert.deepEqual(click.clicks, [{ column: 'Region', value: 'EU' }]);
  click = toggleTarget(other, click, { ...eu, value: 'US' });
  assert.deepEqual(click.clicks, [{ column: 'Region', value: 'US' }], 'one click per column');
  assert.equal(targetMenuLabel(other, click, eu), 'Filter to EU');
  assert.equal(targetIsOn(other, click, { ...eu, value: 'US' }), true);
  click = toggleTarget(other, click, { ...eu, value: 'US' });
  assert.deepEqual(click.clicks, []);
  assert.deepEqual(clearClick({ values: {}, clicks: [{ column: 'Region', value: 'EU' }, { column: 'Plan', value: 'Pro' }] }, 'Region').clicks, [{ column: 'Plan', value: 'Pro' }]);

  // a value outside a rule's list is never put into that filter
  const listed = filterDefsOf({ filters: [{ id: 'plan', label: 'Plan', kind: 'select', target: [{ dataset: 'orders', column: 'Plan' }], rule: { values: ['Free'] } }] });
  assert.deepEqual(toggleTarget(listed, emptyState(), pro).clicks, [{ column: 'Plan', value: 'Pro' }]);
  // a filter that asks the source is not what a bar sets
  const asks = filterDefsOf({ filters: [{ id: 'plan', label: 'Plan', kind: 'select', target: [{ dataset: 'orders', column: 'Plan' }], rule: { values: 'column' }, asksSource: { dataset: 'orders', param: 'p' } }] });
  assert.deepEqual(toggleTarget(asks, emptyState(), pro).values, {});
});

test('a formula reads in words and as written, with the engine\'s reason when it can\'t be worked out', () => {
  const reasons = new Map<string, string | null>([['rev', null], ['avg', 'These formulas use each other too many times: written out, this one holds more than 2,000 parts']]);
  const rows = formulaRowsOf(definition, 'total', reasons);
  assert.deepEqual(rows.map((r) => r.id), ['rev', 'avg'], 'value and compare');
  assert.equal(rows[0]?.explain, 'All the orders added up.');
  assert.equal(rows[0]?.text, 'SUM(Revenue)');
  assert.equal(rows[0]?.reason, null);
  assert.match(rows[1]?.reason ?? '', /more than 2,000 parts/);
  assert.deepEqual(formulaRowsOf(definition, 'by-region', new Map()).map((r) => r.id), ['rev'], 'a chart\'s measure');
  assert.deepEqual(formulaRowsOf(definition, 'rows', new Map()).map((r) => r.id), ['avg'], 'a derived table column');
  assert.deepEqual(formulaRowsOf(definition, 'by-month', new Map()), [], 'an inline expression is not a named formula');
  assert.deepEqual(formulaRowsOf(definition, 'ghost', new Map()), []);
  const unnamed = formulaRowsOf({ ...definition, formulas: [] }, 'total', new Map());
  assert.equal(unnamed[0]?.label, 'rev', 'a formula the page lost is named by its id, not hidden');
});

test('a range that is one of the quick ones today is called by its name; one cut short, or read another day, by its dates', () => {
  const state = setValue(emptyState(), 'when', { from: '2026-11-03', to: '2026-12-02' });
  const text = (today?: { y: number; m: number; d: number }) => chipsOf({ defs, state, columns, options: {}, rejected: {}, ...(today ? { today } : {}) }).find((c) => c.id === 'when');
  assert.equal(text({ y: 2026, m: 12, d: 2 })?.text, 'Last 30 days');
  assert.equal(text({ y: 2026, m: 12, d: 2 })?.name, 'Date filter, 2026-11-03 to 2026-12-02');
  assert.equal(text({ y: 2026, m: 12, d: 3 })?.text, '2026-11-03 to 2026-12-02');
  assert.equal(text()?.text, '2026-11-03 to 2026-12-02');
});

test('a narrow rail shows the filters in use and the ones that need a look, never the ones that are off', () => {
  const none = chipsOf({ defs, state: clearValue(emptyState(), byId('plan')), columns, options: {}, rejected: {} });
  assert.deepEqual(chipsInUse(none), []);
  const some = chipsOf({ defs, state: { values: { plan: [], region: 'EU', find: 'a;b', 'old-one': 'x' }, clicks: [{ column: 'Region', value: 'EU' }] }, columns, options: {}, rejected: { find: "That value isn't allowed here." } });
  assert.deepEqual(chipsInUse(some).map((c) => c.key), ['f:region', 'f:find', 'g:old-one', 'c:Region']);
});

test('why a number says n/a is one sentence, from its formula or from its trace', () => {
  assert.equal(reasonSentence('there are no rows'), 'There are no rows.');
  assert.equal(reasonSentence("The total is 0, so a share can't be worked out."), 'The total is 0, so a share can’t be worked out.');
  assert.equal(reasonSentence('  '), null);
  assert.equal(reasonOfTrace('n/a (There were none last quarter (Q3).)'), 'There were none last quarter (Q3).');
  assert.equal(reasonOfTrace('n/a'), null);
  assert.equal(reasonOfTrace('€12 (net)'), null);
  assert.equal(reasonOfTrace(undefined), null);
  const page = { parts: [{ id: 'a', kind: 'number', value: { formula: 'share' } }, { id: 'b', kind: 'number', value: { expr: 'SUM(x)' } }, { id: 'c', kind: 'bar', value: { formula: 'share' } }] };
  assert.deepEqual(['a', 'b', 'c', 'gone'].map((id) => valueFormulaOf(page, id)), ['share', null, null, null]);
});

test('the whole page turns every default off, by its kind, and leaves a filter that asks the source', () => {
  const defs = filterDefsOf({
    filters: [
      { id: 'region', label: 'Region', kind: 'select', default: 'EU', target: [] },
      { id: 'plan', label: 'Plan', kind: 'multi', default: ['Pro'], target: [] },
      { id: 'period', label: 'Period', kind: 'date-range', default: { from: '2026-01-01' }, target: [] },
      { id: 'note', label: 'Note', kind: 'search', target: [] },
      { id: 'since', label: 'Since', kind: 'search', default: 'x', target: [], asksSource: { dataset: 'a', param: 'b' } },
    ],
  });
  assert.deepEqual(wholePageFilters(defs), { region: '', plan: [], period: {} });
});

test('a step chip the data refuses names the default that took its place, only when the data has it', () => {
  const chip = (fallback: string | undefined, step = 'Europe') => {
    const definition = { datasets: [{ id: 'orders', columns: [{ name: 'region', type: 'text' }] }], filters: [{ id: 'region', label: 'Region', kind: 'select', default: fallback, target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' } }] };
    const [made] = stepChipsOf({ defs: filterDefsOf(definition), own: { region: step }, columns: columnIndexOf(definition), options: { region: { values: ['EU', 'UK'], more: 0 } }, rejected: { region: "That value isn't allowed here." } });
    return made;
  };
  assert.equal(chip('EU')?.text, 'No longer available, showing EU');
  assert.equal(chip('EU')?.name, 'Region filter, No longer available, showing EU');
  assert.equal(chip('EU')?.tone, 'warning');
  assert.equal(chip('EU')?.note, null, 'a step chip has no Clear, so it never says to clear it');
  assert.equal(chip(undefined)?.text, 'No longer available');
  assert.equal(chip('Mars')?.text, 'No longer available', 'the query does not use a default the data lacks');
  assert.equal(chip('Europe')?.text, 'No longer available', 'nor the refused value again');
});

test("a default the data does not take is said to be gone, not shown as on", () => {
  const defs = filterDefsOf({ filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'Atlantis' }] });
  const [chip] = chipsOf({ defs, state: emptyState(), columns: new Map(), options: { region: { values: ['EU'], more: 0 } }, rejected: { region: "That value isn't allowed here." } });
  assert.deepEqual([chip?.text, chip?.active, chip?.tone], [FILTER_GONE_TEXT, false, 'warning']);
});
