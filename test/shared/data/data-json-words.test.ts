// The sentences a data page and its check show about data.json are plain words (browser pass of PR 4): never a JSON
// path such as `columns[0]` or `compare.label`, a key in code (`goodWhen`), or a type word ("object", "string",
// "undefined"). The path stays in the warning's `field` and in the check finding's detail, for the agent.
//
// Table-driven: every problem in `DATA_PROBLEMS` is said with every noun in `DATA_FIELD_NOUNS` at every depth; a scan
// of data-json.ts proves every key a rule names has a noun; and one broken page per rule (each must give a warning) has
// every sentence checked. Mutations that must turn it red: put the old "<path> <reason>" sentence back; say "is not an
// object" for an unreadable entry; write a missing column as dataset.column; drop the path from the finding's detail.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { DATA_FIELD_NOUNS, DATA_ITEM_NOUNS, DATA_PROBLEMS, dataProblemWords, parseDataJson, type DataProblem } from '../../../src/shared/data/data-json.ts';
import { parseSaved } from '../../../src/shared/data/rows.ts';
import { DATA_COLUMNS_MAX, DATA_DATASETS_MAX, DATA_FILTERS_MAX, DATA_LABEL_MAX, DATA_SUMMARY_MAX } from '../../../src/shared/limits.ts';
import { dataStaticIssues } from '../../../src/service/data/check.ts';
import { issueFinding } from '../../../src/service/data/check-adapter.ts';
import type { DataJson } from '../../../src/shared/data/types.ts';

const SOURCE = readFileSync(new URL('../../../src/shared/data/data-json.ts', import.meta.url), 'utf8');

/** What a sentence the user reads must never hold. File names (data.json, sales.csv) are words the page uses. */
const jargon = (sentence: string): string | null => {
  const text = sentence.replace(/\b[\w-]+\.(?:json|csv|tsv|txt|xlsx)\b/g, 'FILE');
  if (/[[\]{}]/.test(text)) return 'a bracket';
  if (/\b[A-Za-z_]\w*\.[A-Za-z_]\w*/.test(text)) return 'a dotted path';
  if (/\b(?:undefined|null|object|string|boolean|NaN)\b/i.test(text)) return 'a type word';
  if (/\b[a-z]+[A-Z]\w*/.test(text)) return 'a key in code';
  if (text.includes('one of its settings')) return 'the fallback noun';
  if (/[–—]/.test(text)) return 'a dash';
  return null;
};
const assertPlain = (sentence: string, where: string): void => assert.equal(jargon(sentence), null, `${where}: ${sentence}`);

/** Every problem, its number-taking ones called with sample caps. */
const PROBLEMS: [string, DataProblem][] = Object.entries(DATA_PROBLEMS).map(([name, made]): [string, DataProblem] => {
  if (typeof made !== 'function') return [name, made];
  if (name === 'notOneOf') return [name, DATA_PROBLEMS.notOneOf(['asc', 'desc', ',', '\t', '.'])];
  if (name === 'badFilterValue') return [name, DATA_PROBLEMS.badFilterValue('region')];
  if (name === 'wholeFrom') return [name, DATA_PROBLEMS.wholeFrom(1, 100)];
  return [name, (made as (n: number) => DataProblem)(40)];
});

describe('every problem with every noun', () => {
  test('the tables say each in plain words, as a named field, a numbered entry and deeper down', () => {
    assert.ok(PROBLEMS.length >= 30, `${PROBLEMS.length} problems`);
    const keys = Object.keys(DATA_FIELD_NOUNS).map((key) => key.split('/').at(-1) ?? key);
    let said = 0;
    for (const [name, problem] of PROBLEMS) {
      for (const list of ['datasets', 'formulas', 'filters', 'parts', 'story']) {
        assertPlain(dataProblemWords('', problem, list), `${name} on the entry`);
        for (const key of keys) {
          for (const path of [key, `source.${key}`, `compare.value.${key}`, `columns[1].${key}`, `y[11].measure.${key}`]) {
            assertPlain(dataProblemWords(path, problem, list), `${name} at ${path}`);
            said += 1;
          }
        }
        for (const item of Object.keys(DATA_ITEM_NOUNS)) {
          for (const path of [`${item}[0]`, `${item}[2]`, `rule.${item}[12]`, `${item}[21]`, `${item}[112]`]) {
            assertPlain(dataProblemWords(path, problem, list), `${name} at ${path}`);
            said += 1;
          }
        }
      }
    }
    assert.ok(said > 50_000, `${said} sentences`);
  });

  test('every key a rule names in data-json.ts has a noun, so none falls back', () => {
    const named = new Set<string>();
    for (const match of SOURCE.matchAll(/\b(?:text|optionalAnyText|id|oneOf|flag|list|own)\(\s*(?!root\b|layout\b|row\b|entry\b)\w+,\s*'([A-Za-z]+)'/g)) named.add(match[1] ?? '');
    for (const match of SOURCE.matchAll(/fail\(`\$\{\w+\}((?:\.[A-Za-z]+(?:\[\$\{\w+\}\])?)+)`/g)) for (const key of (match[1] ?? '').matchAll(/\.([A-Za-z]+)/g)) named.add(key[1] ?? '');
    for (const match of SOURCE.matchAll(/`\$\{field\}\.([A-Za-z]+)`/g)) named.add(match[1] ?? '');
    // The page's own keys (schema, the lists, the layout) have sentences of their own, below.
    named.delete('');
    assert.ok(named.size > 60, `${named.size} keys found: the scan still reads the rules`);
    const missing = [...named].filter((key) => DATA_FIELD_NOUNS[key] === undefined && !Object.keys(DATA_FIELD_NOUNS).some((one) => one.endsWith(`/${key}`)));
    assert.deepEqual(missing, []);
  });

  test("the examples read as the page would say them, and the path stays in the warning's field", () => {
    assert.equal(dataProblemWords('kind', DATA_PROBLEMS.notOneOf(['number', 'text']), 'parts'), "it has a type that isn't number or text");
    assert.equal(dataProblemWords('columns[1].name', DATA_PROBLEMS.missing, 'datasets'), 'its second column has no name');
    assert.equal(dataProblemWords('compare.label', DATA_PROBLEMS.missing, 'parts'), 'its compare line has no label');
    assert.equal(dataProblemWords('columns[0]', DATA_PROBLEMS.unreadable, 'datasets'), "its first column can't be read");
    assert.equal(dataProblemWords('compare.value', DATA_PROBLEMS.oneFormula, 'parts'), 'the value of its compare line needs either a formula or a formula id, not both');
    assert.equal(dataProblemWords('source.from', DATA_PROBLEMS.badId, 'datasets'), "its source has a dataset id that isn't lower-case letters, digits and dashes starting with a letter");
    assert.equal(dataProblemWords('rule.from', DATA_PROBLEMS.notDay, 'filters'), "the start date of its rule isn't a date written as year-month-day, such as 2024-03-31");
    assert.equal(dataProblemWords('y', DATA_PROBLEMS.emptyList, 'parts'), 'it has no series');
    assert.equal(dataProblemWords('x', DATA_PROBLEMS.unreadable, 'parts'), "it has an x axis that can't be read");
    assert.equal(dataProblemWords('source.read.delimiter', DATA_PROBLEMS.notOneOf([',', '\t']), 'datasets'), 'the reading options of its source have a separator that isn\'t "," or tab');
    assert.equal(dataProblemWords('slice', DATA_PROBLEMS.unreadable, 'parts'), "it has slices that can't be read");
    assert.equal(dataProblemWords('limit', DATA_PROBLEMS.wholeFrom(1, 500_000), 'datasets'), "its row limit isn't a whole number from 1 to 500,000");
  });
});

// ---- one broken page per rule ----

const page = (): Record<string, unknown> => ({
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
    { id: 'live', title: 'Live', columns: [], source: { kind: 'web', url: 'https://example.com/a.csv', format: 'csv', params: [{ name: 'day', type: 'date', default: '2024-01-01' }] } },
    { id: 'warehouse', title: 'Warehouse', columns: [], source: { kind: 'agent', tool: 'bigquery', language: 'sql', query: 'select 1' } },
  ],
  formulas: [{ id: 'total', label: 'Total revenue', explain: 'All revenue added up.', expr: 'sum(sales.revenue)', format: 'money' }],
  filters: [
    { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'sales', column: 'region' }], rule: { values: 'column' }, default: 'North' },
    { id: 'when', label: 'When', kind: 'date-range', target: [{ dataset: 'sales', column: 'month' }], rule: { presets: ['7d'] } },
    { id: 'find', label: 'Find', kind: 'search', target: [{ dataset: 'sales', column: 'region' }], rule: { maxLength: 40 } },
    { id: 'many', label: 'Many', kind: 'multi', target: [{ dataset: 'sales', column: 'region' }], rule: { values: ['North'] } },
  ],
  parts: [
    { id: 'kpi', kind: 'number', title: 'Revenue', value: { formula: 'total' }, compare: { value: { expr: 'sum(revenue)' }, label: 'last month', goodWhen: 'up' }, sparkline: { dataset: 'sales', x: { column: 'month' }, y: { expr: 'sum(revenue)' } } },
    { id: 'trend', kind: 'line', title: 'Revenue by month', dataset: 'sales', x: { column: 'month', bucket: 'month' }, y: [{ measure: { expr: 'sum(revenue)' } }], series: { column: 'region' }, summary: 'Revenue rose.' },
    { id: 'share', kind: 'donut', title: 'Share', dataset: 'sales', slice: { column: 'region' }, value: { expr: 'sum(revenue)' }, summary: 'North leads.' },
    { id: 'rows', kind: 'table', title: 'Rows', dataset: 'sales', columns: [{ column: 'region' }, { measure: { formula: 'total' }, label: 'Total' }], sort: { by: 'region', dir: 'asc' } },
    { id: 'pick', kind: 'filter', filter: 'region' },
    { id: 'intro', kind: 'text', style: 'heading', text: 'Sales' },
  ],
  layout: { rows: [{ parts: [{ part: 'kpi', span: 1 }, { part: 'trend', span: 3 }] }] },
  story: [{ id: 'start', text: 'Where we are.', parts: ['kpi'], filters: { region: 'North' } }],
});

const GONE = Symbol('gone');
/** The page with `value` at `path` (`parts[0].compare.label`); GONE deletes the key. */
const broken = (path: string, value: unknown): Record<string, unknown> => {
  const root = page();
  const steps = [...path.matchAll(/([A-Za-z]+)|\[(\d+)\]/g)].map((m) => (m[1] !== undefined ? m[1] : Number(m[2])));
  let at: Record<string | number, unknown> = root;
  for (const step of steps.slice(0, -1)) at = at[step] as Record<string | number, unknown>;
  const last = steps.at(-1) ?? '';
  if (value === GONE) Reflect.deleteProperty(at, last);
  else at[last] = value;
  return root;
};

const many = (n: number, make: (i: number) => unknown): unknown[] => Array.from({ length: n }, (_, i) => make(i));
const CASES: [string, unknown][] = [
  // datasets
  ['datasets[0]', 'sales'],
  ['datasets[0].id', 'Bad Id'],
  ['datasets[0].title', ''],
  ['datasets[0].title', 'T'.repeat(DATA_LABEL_MAX + 1)],
  ['datasets[0].description', 5],
  ['datasets[0].columns', 'month'],
  ['datasets[0].columns', many(DATA_COLUMNS_MAX + 1, (i) => ({ name: `c${i}`, type: 'text' }))],
  ['datasets[0].columns[0]', 'month'],
  ['datasets[0].columns[1].name', ''],
  ['datasets[0].columns[1].name', 'Month'],
  ['datasets[0].columns[0].type', 'blob'],
  ['datasets[0].columns[0].unit', ''],
  ['datasets[0].columns[2].currency', 'euro'],
  ['datasets[0].columns[0].description', 5],
  ['datasets[0].columns[1].allowed', 'North'],
  ['datasets[0].columns[1].allowed[0]', 5],
  ['datasets[0].source', 'file'],
  ['datasets[0].source.kind', 'ftp'],
  ['datasets[0].source.path', '../sales.csv'],
  ['datasets[0].source.sheet', ''],
  ['datasets[0].source.jsonPath', 'a..b'],
  ['datasets[0].source.read', 'x'],
  ['datasets[0].source.read.header', 'yes'],
  ['datasets[0].source.read.delimiter', 'x'],
  ['datasets[0].source.read.decimal', 'x'],
  ['datasets[0].source.read.dateOrder', 'x'],
  ['datasets[0].source.read.encoding', 'x'],
  ['datasets[3].source.url', 'ftp://x'],
  ['datasets[3].source.format', 'xml'],
  ['datasets[3].source.jsonPath', 'a..b'],
  ['datasets[3].source.params', 'x'],
  ['datasets[3].source.params[0]', 'x'],
  ['datasets[3].source.params[0].name', 'Bad'],
  ['datasets[3].source.params', [{ name: 'day', type: 'date', default: 'a' }, { name: 'day', type: 'date', default: 'b' }]],
  ['datasets[3].source.params[0].type', 'x'],
  ['datasets[3].source.params[0]', { name: 'pick', type: 'choice', choices: [], default: 'a' }],
  ['datasets[3].source.params[0]', { name: 'pick', type: 'choice', choices: [5], default: 'a' }],
  ['datasets[3].source.params[0].min', {}],
  ['datasets[3].source.params[0].max', {}],
  ['datasets[3].source.params[0].default', GONE],
  ['datasets[4].source.tool', ''],
  ['datasets[4].source.language', 'x'],
  ['datasets[4].source.query', ''],
  ['datasets[4].source.connector', ''],
  ['datasets[4].source.link', 'x'],
  ['datasets[2].source.from', 'Bad'],
  ['datasets[2].source.where', 5],
  ['datasets[2].source.groupBy', 'x'],
  ['datasets[2].source.groupBy[0]', 'x'],
  ['datasets[2].source.groupBy[0].column', ''],
  ['datasets[2].source.groupBy[0].bucket', 'hour'],
  ['datasets[2].source.measures', []],
  ['datasets[2].source.measures[0]', 'x'],
  ['datasets[2].source.measures[0].name', ''],
  ['datasets[2].source.measures[0].expr', ''],
  ['datasets[2].source.sort', 'x'],
  ['datasets[2].source.sort.by', ''],
  ['datasets[2].source.sort.dir', 'up'],
  ['datasets[2].source.limit', 0],
  // formulas
  ['formulas[0].label', ''],
  ['formulas[0].explain', ''],
  ['formulas[0].expr', ''],
  ['formulas[0].format', 'x'],
  // filters
  ['filters[0].label', ''],
  ['filters[0].kind', 'x'],
  ['filters[0].target', []],
  ['filters[0].target[0]', 'x'],
  ['filters[0].target[0].dataset', 'Bad'],
  ['filters[0].target[0].column', ''],
  ['filters[0].rule', 'x'],
  ['filters[0].rule.values', []],
  ['filters[0].rule.values', [5]],
  ['filters[0].default', 5],
  ['filters[3].default', 'North'],
  ['filters[1].rule.from', 'x'],
  ['filters[1].rule.presets', ['7d', '7d']],
  ['filters[1].default', { from: 'x' }],
  ['filters[1].default', 'x'],
  ['filters[2].rule.maxLength', 0],
  ['filters[0].asksSource', 'x'],
  ['filters[0].asksSource', { dataset: 'Bad', param: 'day' }],
  ['filters[0].asksSource', { dataset: 'live', param: 'Bad' }],
  // parts
  ['parts[0].kind', 'x'],
  ['parts[0].kind', GONE],
  ['parts[4].filter', 'Bad'],
  ['parts[5].style', 'x'],
  ['parts[5].text', ''],
  ['parts[0].title', ''],
  ['parts[0].value', 'x'],
  ['parts[0].value', {}],
  ['parts[0].value', { formula: 'Bad' }],
  ['parts[0].value', { expr: '' }],
  ['parts[0].compare', 'x'],
  ['parts[0].compare.value', {}],
  ['parts[0].compare.label', ''],
  ['parts[0].compare.goodWhen', 'x'],
  ['parts[0].target', {}],
  ['parts[0].sparkline', 'x'],
  ['parts[0].sparkline.dataset', 'Bad'],
  ['parts[0].sparkline.x', 'x'],
  ['parts[0].sparkline.y', {}],
  ['parts[0].summary', 's'.repeat(DATA_SUMMARY_MAX + 1)],
  ['parts[1].dataset', 'Bad'],
  ['parts[1].x', 'x'],
  ['parts[1].x.column', ''],
  ['parts[1].y', []],
  ['parts[1].y', 'x'],
  ['parts[1].y[0]', 'x'],
  ['parts[1].y[0].measure', {}],
  ['parts[1].y[0].label', ''],
  ['parts[1].y[0].as', 'x'],
  ['parts[1].y[0].axis', 'x'],
  ['parts[1].series', 'x'],
  ['parts[1].series.column', ''],
  ['parts[1].stacked', 'yes'],
  ['parts[1].horizontal', 'yes'],
  ['parts[1].summary', ''],
  ['parts[2].slice', 'x'],
  ['parts[2].slice.column', ''],
  ['parts[2].value', {}],
  ['parts[2].summary', ''],
  ['parts[3].columns', []],
  ['parts[3].columns[0]', 'x'],
  ['parts[3].columns[0]', {}],
  ['parts[3].columns[0].column', ''],
  ['parts[3].columns[1].measure', {}],
  ['parts[3].columns[1].label', ''],
  ['parts[3].columns[1].format', 'f'.repeat(40)],
  ['parts[3].columns[1].scale', 'x'],
  ['parts[3].sort.by', ''],
  ['parts[3].sort.dir', 'x'],
  ['parts[3].editable', 'x'],
  // story
  ['story[0].title', ''],
  ['story[0].text', ''],
  ['story[0].parts', []],
  ['story[0].parts', ['kpi', 'trend', 'share']],
  ['story[0].parts[0]', 'Bad'],
  ['story[0].filters', 'x'],
  ['story[0].filters', Object.fromEntries(Array.from({ length: DATA_FILTERS_MAX + 1 }, (_, i) => [`f${i}`, 'x']))],
  ['story[0].filters', { Bad: 'x' }],
  ['story[0].filters', { region: 5 }],
  // the page itself
  ['description', 5],
  ['appearance', 'x'],
  ['cacheAge', 'x'],
  ['datasets', GONE],
  ['parts', GONE],
  ['formulas', 'x'],
  ['datasets', many(DATA_DATASETS_MAX + 1, (i) => ({ id: `d${i}`, title: `D${i}`, columns: [], source: { kind: 'saved' } }))],
  ['layout', 'x'],
  ['layout.rows[0]', 'x'],
  ['layout.rows[0].parts[0]', { part: 'kpi', span: 9 }],
  ['layout.rows[0].parts[0]', { part: 'nope', span: 1 }],
  ['layout.rows[0].parts[1]', { part: 'kpi', span: 1 }],
];

describe('one broken page per rule', () => {
  test('each rule gives a warning in plain words, its path kept in the field', () => {
    const base = parseDataJson(JSON.stringify(page())).warnings.map((warning) => warning.message);
    for (const [path, value] of CASES) {
      const warnings = parseDataJson(JSON.stringify(broken(path, value))).warnings.filter((warning) => !base.includes(warning.message));
      assert.ok(warnings.length > 0, `${path} = ${JSON.stringify(value)?.slice(0, 40)} gives a warning`);
      for (const warning of warnings) {
        assertPlain(warning.message, path);
        if (warning.code !== 'data-cap' && warning.code !== 'data-more-warnings') assert.ok(warning.field !== undefined && warning.field !== '', `${path}: the path is kept for the agent`);
      }
    }
  });

  test('the sentences the browser pass found, now as the page says them', () => {
    const base = parseDataJson(JSON.stringify(page())).warnings.map((warning) => warning.message);
    const say = (path: string, value: unknown): string[] =>
      parseDataJson(JSON.stringify(broken(path, value)))
        .warnings.filter((warning) => !base.includes(warning.message))
        .map((warning) => `${warning.message} @ ${warning.field ?? ''}`);
    assert.equal(say('datasets[0].columns[0]', 'month')[0], 'Dataset "sales" was left out: its first column can\'t be read. @ datasets[0].columns[0]');
    assert.equal(say('parts[0].compare.label', '')[0], 'Part "kpi" was left out: its compare line has no label. @ parts[0].compare.label');
    assert.equal(say('datasets[0].columns[1].name', '')[0], 'Dataset "sales" was left out: its second column has no name. @ datasets[0].columns[1].name');
    assert.ok(say('parts[0]', { kind: 'number' })[0]?.startsWith('Part 1 was left out: it has an id that'));
    assert.equal(say('parts[3].kind', GONE)[0], 'Part "rows" was left out: it has a type that isn\'t number, line, area, bar, scatter, combo, donut, table, filter or text. @ parts[3].kind');
    assert.equal(say('story[0].filters', { region: 5 })[0], 'Story step "start" was left out: it has a value for filter "region" that can\'t be used. @ story[0].filters.region');
  });

  test("what can't be read at all is said plainly too", () => {
    for (const text of ['[]', '5', '{"schema":"design-chamber/design@1"}', '{"schema": ', `${'['.repeat(40)}${']'.repeat(40)}`]) {
      for (const warning of parseDataJson(text).warnings) assertPlain(warning.message, text.slice(0, 30));
    }
  });
});

describe('saved rows, the static issues and the check detail', () => {
  test('a saved rows file that is wrong says so in plain words', () => {
    const file = (rows: unknown, extra: Record<string, unknown> = {}): string => JSON.stringify({ schema: 'design-chamber/saved@1', dataset: 'targets', rows, ...extra });
    const reasons = ['[]', '{}', JSON.stringify({ schema: 'design-chamber/saved@1' }), JSON.stringify({ schema: 'design-chamber/saved@1', dataset: 'targets' })].map((text) => parseSaved(text));
    for (const result of reasons) {
      assert.equal(result.ok, false);
      if (!result.ok) assertPlain(result.reason, 'saved rows');
    }
    const rows = parseSaved(
      file([
        { id: 'bad', values: {}, updated: '2024-01-01T00:00:00Z' },
        { id: 's_abcdefghij', values: {}, updated: 'yesterday' },
        { id: 's_bcdefghijk', values: 'x', updated: '2024-01-01T00:00:00Z' },
        { id: 's_cdefghijkl', values: { a: { deep: 1 } }, updated: '2024-01-01T00:00:00Z' },
      ]),
    );
    assert.ok(rows.ok);
    if (rows.ok) {
      assert.equal(rows.warnings.length, 4);
      for (const warning of rows.warnings) assertPlain(warning.message, warning.field ?? '');
      assert.deepEqual(rows.warnings.map((warning) => warning.field), ['rows[0].id', 'rows[1].updated', 'rows[2].values', 'rows[3].values']);
    }
  });

  test('a missing dataset, a missing column and a formula without words: plain sentences; the path only in the detail', () => {
    const definition = parseDataJson(JSON.stringify(page())).definition as DataJson;
    const parts = definition.parts.map((part) => (part.id === 'trend' ? { ...part, x: { column: 'week' } } : part.id === 'share' ? { ...part, dataset: 'gone' } : part));
    const formulas = (definition.formulas ?? []).map((formula) => ({ ...formula, explain: ' ' }));
    const datasets = definition.datasets.map((dataset) => (dataset.id === 'by-region' && dataset.source.kind === 'calc' ? { ...dataset, source: { ...dataset.source, from: 'old' } } : dataset));
    const warning = { code: 'data-part', field: 'parts[6].compare.label', message: 'Part "x" was left out: its compare line has no label.' };
    const issues = dataStaticIssues({ ...definition, parts, formulas, datasets } as DataJson, [warning]);
    assert.deepEqual(
      issues.map((issue) => [issue.rule, issue.message, issue.field]),
      [
        ['definition', warning.message, 'parts[6].compare.label'],
        ['missing-dataset', 'Dataset "By region" is worked out from dataset "old", which data.json doesn\'t have.', 'datasets[2].source.from'],
        ['missing-column', 'Part "trend" uses the column "week", which dataset "sales" doesn\'t list.', 'parts[1].x.column'],
        ['missing-dataset', 'Part "share" uses dataset "gone", which data.json doesn\'t have.', 'parts[2].dataset'],
        ['no-explain', 'Formula "total" has no plain words saying what it works out.', 'formulas[0].explain'],
      ],
    );
    for (const issue of issues) {
      assertPlain(issue.message, issue.rule);
      const finding = issueFinding(issue);
      assert.equal(finding.detail, `${issue.message} (at ${issue.field ?? ''})`, 'the agent gets the path in the detail');
    }
  });
});
