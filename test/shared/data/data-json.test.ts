// `data.json` (phase-4-data-technical.md AD-D3): tolerant parse with warnings, caps before allocation, unknown keys
// kept, ids by pattern, the newer-file rule and file source paths.
// Mutations that must turn it red: keep an entry with an invalid id; let a source path hold `..`.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DATA_NEWER_SENTENCE, isSourcePath, parseDataJson } from '../../../src/shared/data/data-json.ts';
import { DATA_DATASETS_MAX, DATA_JSON_MAX_BYTES, DATA_LABEL_MAX, DATA_PARTS_MAX } from '../../../src/shared/limits.ts';

const page = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: 'design-chamber/data@1',
  description: 'Monthly sales.',
  datasets: [
    {
      id: 'sales',
      title: 'Sales',
      columns: [
        { name: 'month', type: 'date' },
        { name: 'region', type: 'text', allowed: ['North', 'South'] },
        { name: 'revenue', type: 'money', currency: 'EUR' },
      ],
      source: { kind: 'file', path: 'sources/sales.csv', read: { delimiter: ';', decimal: ',' } },
    },
    { id: 'targets', title: 'Targets', columns: [], source: { kind: 'saved' } },
    { id: 'by-region', title: 'By region', columns: [], source: { kind: 'calc', from: 'sales', groupBy: [{ column: 'region' }], measures: [{ name: 'total', expr: 'sum(revenue)' }], sort: { by: 'total', dir: 'desc' }, limit: 10 } },
  ],
  formulas: [{ id: 'total', label: 'Total revenue', explain: 'All revenue added up.', expr: 'sum(sales.revenue)', format: 'money' }],
  filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'sales', column: 'region' }], rule: { values: 'column' }, default: 'North' }],
  parts: [
    { id: 'kpi', kind: 'number', title: 'Revenue', value: { formula: 'total' }, compare: { value: { expr: 'sum(revenue)' }, label: 'last month', goodWhen: 'up' } },
    { id: 'trend', kind: 'line', title: 'Revenue by month', dataset: 'sales', x: { column: 'month', bucket: 'month' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue rose.' },
    { id: 'share', kind: 'donut', title: 'Share', dataset: 'sales', slice: { column: 'region' }, value: { expr: 'sum(revenue)' }, summary: 'North leads.' },
    { id: 'rows', kind: 'table', title: 'Rows', dataset: 'targets', columns: [{ column: 'region' }, { measure: { formula: 'total' }, label: 'Total' }], editable: true },
    { id: 'pick', kind: 'filter', filter: 'region' },
    { id: 'intro', kind: 'text', style: 'heading', text: 'Sales {{total}}' },
  ],
  layout: { rows: [{ parts: [{ part: 'kpi', span: 1 }, { part: 'trend', span: 3 }] }] },
  story: [{ id: 'start', text: 'Where we are.', parts: ['kpi'], filters: { region: 'North' } }],
  ...extra,
});

const parse = (value: unknown) => parseDataJson(JSON.stringify(value));

test('a full, valid page parses with no warning, entries kept as written', () => {
  const result = parse(page());
  assert.deepEqual(result.warnings, []);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.readOnly, false);
  assert.deepEqual(result.definition, page());
});

test('unknown keys are kept everywhere, top level and inside entries', () => {
  const value = page({ futureFlag: { a: 1 } });
  (value.parts as Record<string, unknown>[])[0] = { ...(value.parts as Record<string, unknown>[])[0], glow: true };
  const result = parse(value);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual((result.definition as unknown as Record<string, unknown>).futureFlag, { a: 1 });
  assert.equal((result.definition?.parts[0] as unknown as Record<string, unknown>).glow, true);
});

test('an invalid entry is left out with a warning naming it; the rest stay', () => {
  const value = page();
  (value.parts as unknown[]).push(
    { id: 'Bad Id', kind: 'text', text: 'x' },
    { id: 'no-title', kind: 'line', dataset: 'sales', x: { column: 'month' }, y: [{ measure: { expr: 'x' } }], summary: 's' },
    { id: 'long', kind: 'text', text: 'x'.repeat(5000) },
    { id: 'both', kind: 'number', title: 't', value: { formula: 'total', expr: 'x' } },
    { id: 'kpi', kind: 'text', text: 'duplicate id' },
    'not an object',
  );
  const result = parse(value);
  assert.deepEqual(result.definition?.parts.map((part) => part.id), ['kpi', 'trend', 'share', 'rows', 'pick', 'intro']);
  assert.deepEqual(result.warnings.map((warning) => warning.message), [
    "Part 7 was left out: it has an id that isn't lower-case letters, digits and dashes starting with a letter.",
    'Part "no-title" was left out: it has no title.',
    'Part "long" was left out: it has text longer than 4,000 characters.',
    'Part "both" was left out: its value needs either a formula or a formula id, not both.',
    'Part "kpi" was left out: another one already has that id.',
    "Part 12 was left out: it can't be read.",
  ]);
  assert.deepEqual(result.warnings.map((warning) => warning.field), ['parts[6].id', 'parts[7].title', 'parts[8].text', 'parts[9].value', 'parts[10].id', 'parts[11]']);
});

test('a title over the label cap leaves the entry out', () => {
  const value = page();
  (value.datasets as Record<string, unknown>[])[1] = { id: 'targets', title: 'T'.repeat(DATA_LABEL_MAX + 1), columns: [], source: { kind: 'saved' } };
  const result = parse(value);
  assert.deepEqual(result.definition?.datasets.map((dataset) => dataset.id), ['sales', 'by-region']);
  assert.match(result.warnings[0]?.message ?? '', /^Dataset "targets" was left out: it has a title longer than 120 characters\.$/);
});

test('over 2 MiB is refused before parsing, broken JSON and a wrong schema too, never a throw', () => {
  const big = parseDataJson(`{"schema":"design-chamber/data@1","description":"${'x'.repeat(DATA_JSON_MAX_BYTES)}"}`);
  assert.equal(big.definition, null);
  assert.equal(big.warnings[0]?.code, 'data-too-big');
  const multiByte = parseDataJson(`{"schema":"design-chamber/data@1","description":"${'é'.repeat(DATA_JSON_MAX_BYTES / 2)}"}`);
  assert.equal(multiByte.warnings[0]?.code, 'data-too-big', 'bytes, not characters');
  assert.equal(parseDataJson('{"schema": ').warnings[0]?.code, 'data-not-json');
  assert.equal(parseDataJson('[]').warnings[0]?.code, 'data-not-json');
  assert.equal(parseDataJson('{"schema":"design-chamber/design@1"}').warnings[0]?.code, 'data-schema');
  assert.equal(parseDataJson(`${'['.repeat(40)}${']'.repeat(40)}`).warnings[0]?.code, 'data-too-deep');
});

test('a newer data@2 is read for what this build knows and marked read-only', () => {
  const result = parse(page({ schema: 'design-chamber/data@2', newThing: [1] }));
  assert.equal(result.readOnly, true);
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.warnings[0]?.message, DATA_NEWER_SENTENCE);
  assert.equal(result.definition?.parts.length, 6);
});

test('arrays past their caps keep their first entries, with a warning', () => {
  const datasets = Array.from({ length: DATA_DATASETS_MAX + 3 }, (_, n) => ({ id: `d${n}`, title: `D${n}`, columns: [], source: { kind: 'saved' } }));
  const result = parse(page({ datasets }));
  assert.equal(result.definition?.datasets.length, DATA_DATASETS_MAX);
  assert.ok(result.warnings.some((warning) => warning.code === 'data-cap'));
});

test('a web or agent source is kept but warned about until those kinds ship', () => {
  const value = page();
  (value.datasets as unknown[]).push(
    { id: 'live', title: 'Live', columns: [], source: { kind: 'web', url: 'https://example.com/a.csv', format: 'csv' } },
    { id: 'warehouse', title: 'Warehouse', columns: [], source: { kind: 'agent', tool: 'bigquery', language: 'sql', query: 'select 1', params: [{ name: 'day', type: 'date', default: '2024-01-01' }] } },
    { id: 'odd', title: 'Odd', columns: [], source: { kind: 'ftp' } },
  );
  const result = parse(value);
  assert.deepEqual(result.definition?.datasets.map((dataset) => dataset.id), ['sales', 'targets', 'by-region', 'live', 'warehouse']);
  assert.deepEqual(result.warnings.map((warning) => warning.code), ['data-source-not-shipped', 'data-source-not-shipped', 'data-dataset']);
});

test('the query text keeps every character exactly as written, hidden ones included', () => {
  const query = 'select *\r\nfrom t -- \u202e note\u200b  ';
  const value = page();
  (value.datasets as unknown[]).push({ id: 'q', title: 'Q', columns: [], source: { kind: 'agent', tool: 't', language: 'sql', query } });
  const source = parse(value).definition?.datasets.find((dataset) => dataset.id === 'q')?.source;
  assert.equal(source?.kind === 'agent' ? source.query : '', query);
});

test('file source paths: sources/ and one plain name with a known extension, nothing else', () => {
  for (const good of ['sources/sales.csv', 'sources/Sales 2024.TSV', 'sources/data.json', 'sources/list.txt', 'sources/book.xlsx', 'sources/a.b.csv']) assert.ok(isSourcePath(good), good);
  for (const bad of [
    'sales.csv', 'sources/', 'sources/../x.csv', 'sources/..', 'sources/a/b.csv', 'sources\\a.csv', 'sources/a\\b.csv', 'sources/C:\\x.csv', 'sources/C:x.csv',
    'sources/CON', 'sources/con.csv', 'sources/LPT1.csv', 'sources/.hidden.csv', 'sources/ a.csv', 'sources/a.csv.', 'sources/a.csv ', 'sources/a\u0000.csv',
    'sources/a\u202e.csv', 'sources/a\u200b.csv', 'sources/a.exe', 'sources/noext', `sources/${'a'.repeat(120)}.csv`, '/etc/passwd', 'sources/a?.csv', 'sources/a*.csv',
  ]) {
    assert.equal(isSourcePath(bad), false, JSON.stringify(bad));
  }
  // Windows also reads COM and LPT followed by a superscript 1, 2 or 3 as a device.
  for (const bad of ['sources/COM\u00b9.csv', 'sources/com\u00b2.csv', 'sources/LPT\u00b3.json', 'sources/lpt\u00b9.x.csv']) {
    assert.equal(isSourcePath(bad), false, JSON.stringify(bad));
  }
  const value = page();
  (value.datasets as Record<string, unknown>[])[0] = { id: 'sales', title: 'Sales', columns: [], source: { kind: 'file', path: 'sources/../../etc/passwd' } };
  assert.deepEqual(parse(value).definition?.datasets.map((dataset) => dataset.id), ['targets', 'by-region']);
});

test('__proto__ and constructor keys never reach a prototype and never pass as ids', () => {
  const text = '{"schema":"design-chamber/data@1","__proto__":{"polluted":1},"constructor":{"x":1},"datasets":[],"parts":[{"id":"__proto__","kind":"text","text":"x"},{"__proto__":{"id":"t"},"kind":"text","text":"y"}],"story":[{"id":"s","text":"t","parts":["a"],"filters":{"__proto__":"x"}}]}';
  const result = parseDataJson(text);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.getPrototypeOf(result.definition), Object.prototype);
  assert.ok(Object.hasOwn(result.definition ?? {}, '__proto__'), 'kept as an unknown key');
  assert.deepEqual(result.definition?.parts, []);
  assert.deepEqual(result.definition?.story, []);
});

test('layout: unknown parts, repeats and bad spans are left out; a bad shape is ignored', () => {
  const result = parse(page({ layout: { rows: [{ parts: [{ part: 'kpi', span: 1 }, { part: 'ghost', span: 1 }, { part: 'kpi', span: 2 }, { part: 'trend', span: 5 }] }, 'x'], keep: 1 } }));
  assert.deepEqual(result.definition?.layout, { rows: [{ parts: [{ part: 'kpi', span: 1 }] }], keep: 1 });
  assert.equal(result.warnings.filter((warning) => warning.code === 'data-layout').length, 4);
  const ignored = parse(page({ layout: { rows: 'all' } }));
  assert.equal(ignored.definition?.layout, undefined);
});

test('a layout place for a part that was itself left out gets no second note; a part that never existed still does', () => {
  // Browser pass round 3 of PR 4: "Part n10 was left out: its compare line has no label." then also "Layout row 4 names
  // part n10, which data.json doesn't have." One cause, one note.
  const base = page();
  const parts = [...(base.parts as Record<string, unknown>[])];
  parts.push({ id: 'n10', kind: 'number', title: 'Orders', value: { expr: 'count()' }, compare: { value: { expr: 'count()' }, goodWhen: 'up' } });
  const layout = { rows: [{ parts: [{ part: 'kpi', span: 1 }] }, { parts: [{ part: 'n10', span: 1 }, { part: 'ghost', span: 1 }] }] };
  const result = parse(page({ parts, layout }));
  const notes = result.warnings.map((warning) => warning.message);
  assert.deepEqual(notes.filter((note) => note.includes('n10')), ['Part "n10" was left out: its compare line has no label.']);
  assert.deepEqual(notes.filter((note) => note.startsWith('Layout')), ['Layout row 2 names part "ghost", which data.json doesn\'t have.']);
  assert.deepEqual(result.definition?.layout, { rows: [{ parts: [{ part: 'kpi', span: 1 }] }, { parts: [] }] });
  // A part past the parts cap has the cap's note, so the layout does not name it again either.
  const many = Array.from({ length: DATA_PARTS_MAX + 1 }, (_, n) => ({ id: `t${n}`, kind: 'text', style: 'body', text: 'x' }));
  const capped = parse(page({ parts: many, layout: { rows: [{ parts: [{ part: `t${DATA_PARTS_MAX}`, span: 1 }] }] } }));
  assert.ok(capped.warnings.some((warning) => warning.code === 'data-cap'));
  assert.equal(capped.warnings.filter((warning) => warning.code === 'data-layout').length, 0);
});

test('top-level optional fields that are wrong are dropped with a warning', () => {
  const result = parse(page({ appearance: 'neon', cacheAge: '2h', description: 3 }));
  const definition = result.definition as unknown as Record<string, unknown>;
  assert.equal(definition.appearance, undefined);
  assert.equal(definition.cacheAge, undefined);
  assert.equal(definition.description, undefined);
  assert.equal(result.warnings.length, 3);
});

test('filters: rules by kind, defaults inside the rule, search length 1 to 100', () => {
  const filters = [
    { id: 'when', label: 'When', kind: 'date-range', target: [{ dataset: 'sales', column: 'month' }], rule: { from: '2024-01-01', presets: ['30d', 'year'] }, default: { from: '2024-02-01' } },
    { id: 'find', label: 'Find', kind: 'search', target: [{ dataset: 'sales', column: 'region' }], rule: { maxLength: 20 } },
    { id: 'bad-date', label: 'x', kind: 'date-range', target: [{ dataset: 'sales', column: 'month' }], rule: { from: '2024-02-30' } },
    { id: 'bad-search', label: 'x', kind: 'search', target: [{ dataset: 'sales', column: 'region' }], rule: { maxLength: 101 } },
    { id: 'long-default', label: 'x', kind: 'search', target: [{ dataset: 'sales', column: 'region' }], rule: { maxLength: 3 }, default: 'abcd' },
    { id: 'no-target', label: 'x', kind: 'select', target: [], rule: { values: 'column' } },
  ];
  const result = parse(page({ filters }));
  assert.deepEqual(result.definition?.filters?.map((filter) => filter.id), ['when', 'find']);
  assert.equal(result.warnings.length, 4);
});

test('the same text gives the same result every time', () => {
  const text = JSON.stringify(page({ parts: [{ id: 'x', kind: 'nope' }] }));
  assert.deepEqual(parseDataJson(text), parseDataJson(text));
});
