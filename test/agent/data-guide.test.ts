// The data page's agent guidance (documentation/specs/phase-4-data-technical.md §12, §17): `rules/reference/data.md`
// and the folder `rules/examples/data-kpi`. This is the drift guard: the doc is held to the parser, the formula
// engine and the look grammar in the code, so a part kind, a function or a source added to the code without the doc,
// or named in the doc before the code has it, turns a test red. Each test says the change that turns it red.
//
// The doc is read the way the build ships it: the raw source (with its `[data-web]` and `[data-agent]` lines) and the
// text after the line filter, for a build with every source kind and one with the ones this build runs.

import assert from 'node:assert/strict';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { filterTypeLines, shippedTypesOf, type ShippedTypes } from '../../src/shared/agent/type-filter.ts';
import { skillReferenceDocs, TYPE_DOC_HEADINGS, typeDocOutlineProblem } from '../../src/shared/agent/skill-doc.ts';
import { ARTIFACT_TYPES } from '../../src/shared/artifact-types.ts';
import { BUCKETS, COLUMN_TYPES, FILTER_KINDS, parseDataJson, PART_KINDS, SOURCE_KINDS } from '../../src/shared/data/data-json.ts';
import { askedParam } from '../../src/ui/model/data-filters-model.ts';
import { FUNCTIONS } from '../../src/shared/data/formula/parse.ts';
import { parseRowsEnvelope } from '../../src/shared/data/rows.ts';
import { DATA_SOURCE_KINDS_SHIPPED, type DataJson, type SourceKind } from '../../src/shared/data/types.ts';
import { DATA_GUIDE_TEXT_MAX, EXAMPLE_BYTES_MAX } from '../../src/shared/limits.ts';
import { createDataEngine, type EngineDataset } from '../../src/service/data/engine.ts';
import { parseDesignWhat } from '../../src/service/look/targets.ts';
import { buildDesignChamberSkill } from '../../scripts/build-skill.mjs';
import { buildExamples } from '../../scripts/build-examples.mjs';
import { createTmpRoot } from '../helpers/tmp-root.ts';
import { REPO_RULES } from './helpers.ts';
import { typesWith } from './playbook-input.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const GUIDE_PATH = path.join(REPO_RULES, 'reference', 'data.md');
const EXAMPLE = path.join(REPO_RULES, 'examples', 'data-kpi');

const raw = (await readFile(GUIDE_PATH, 'utf8')).replace(/\r\n?/g, '\n');
/** Colours and showing a part elsewhere: the guide's second file, so the guide itself stays within its cap. */
const show = (await readFile(path.join(REPO_RULES, 'reference', 'data-show.md'), 'utf8')).replace(/\r\n?/g, '\n');

/** The two builds the doc ships in: this one (file, saved and calc sources) and the one with web addresses and sources through the agent. */
const D1: ShippedTypes = { whiteboard: false, data: true, dataWeb: false, dataAgent: false };
const FULL: ShippedTypes = { whiteboard: false, data: true, dataWeb: true, dataAgent: true };
const WEB_ONLY: ShippedTypes = { ...D1, dataWeb: true };
const AGENT_ONLY: ShippedTypes = { ...D1, dataAgent: true };
const as = (shipped: ShippedTypes): string => filterTypeLines(raw, shipped, 'rules/reference/data.md');
const d1 = as(D1);
const full = as(FULL);

const MARKED = /^\[data-(?:web|agent)\] /;
const markedLines = raw.split('\n').filter((line) => MARKED.test(line));

/** The names a doc says in a list, with any "(...)" note and leading words removed. */
const names = (list: string): string[] =>
  list
    .replace(/\([^)]*\)/g, '')
    .replace(/\bor\b/g, ',')
    .split(',')
    .map((word) => word.trim())
    .filter((word) => word !== '');

/** The section of the doc from `from` to the next heading (exclusive). */
const section = (text: string, from: string): string => {
  const start = text.indexOf(from);
  const end = text.indexOf('\n## ', start + from.length);
  return text.slice(start, end === -1 ? undefined : end);
};

/** The inline code spans and fenced blocks of `text`, as the agent copies them. */
const codeSpans = (text: string): string[] => [...text.matchAll(/```(?:json)?\n([\s\S]*?)\n```|`([^`\n]+)`/g)].map((match) => match[1] ?? match[2] ?? '');

describe('reference/data.md: size, outline and words', () => {
  test('the raw source with its markers, the doc for a build with every source and the doc for this build all fit DATA_GUIDE_TEXT_MAX', () => {
    // Mutation: add text until the raw doc is over 10,800 characters.
    assert.ok(raw.length <= DATA_GUIDE_TEXT_MAX, `raw ${raw.length} characters; the cap is ${DATA_GUIDE_TEXT_MAX}`);
    assert.ok(full.length <= DATA_GUIDE_TEXT_MAX, `every source shipped: ${full.length}`);
    assert.ok(d1.length <= DATA_GUIDE_TEXT_MAX, `this build: ${d1.length}`);
    assert.ok(d1.length < full.length && full.length < raw.length, 'the marked lines are what the filter takes out, and each marker is what it removes');
  });

  test('it holds the ten headings of the playbook outline in order, raw and filtered either way', () => {
    assert.equal(TYPE_DOC_HEADINGS.length, 10);
    for (const text of [raw, d1, full, as(WEB_ONLY), as(AGENT_ONLY)]) assert.equal(typeDocOutlineProblem('data.md', text), null);
    // Mutation: the check can fail.
    assert.match(typeDocOutlineProblem('data.md', raw.replace('## Common mistakes', '## Mistakes')) ?? '', /needs the heading "## Common mistakes"/);
  });

  test('the guide points at its second file, which holds the colours and how to show a part in a design or the chat', () => {
    // Mutation: drop the pointer line from data.md, or a section from data-show.md.
    for (const text of [d1, full]) assert.ok(text.includes('reference/data-show.md'));
    for (const heading of ['## Chart colours from a design system', '## Showing a part in a design', '## Showing a part in the chat']) assert.ok(show.includes(`\n${heading}\n`), heading);
  });

  test('no em dash, no en dash, no phrase that sounds written by a machine', () => {
    for (const text of [raw, full, show]) {
      assert.ok(!text.includes('—') && !text.includes('–'));
      for (const phrase of ['delve', 'seamless', 'leverage', 'unlock', 'robust solution', "let's dive", 'in conclusion']) assert.ok(!text.toLowerCase().includes(phrase), phrase);
    }
  });

  test('only [data-web] and [data-agent] markers sit in the source, each at the start of a line; the filter takes them out and keeps the line without its marker', () => {
    assert.ok(markedLines.length >= 6, `${markedLines.length} marked lines`);
    assert.ok(!/^\[!?(?:whiteboard|data)\]/m.test(raw), 'the doc ships whole or not at all: no [data] or [whiteboard] line');
    for (const line of markedLines) {
      const body = line.replace(MARKED, '');
      assert.ok(full.includes(body), `kept with every source: ${body.slice(0, 50)}`);
      assert.ok(!d1.includes(body), `dropped for this build: ${body.slice(0, 50)}`);
    }
    assert.ok(!/\[data-(?:web|agent)\]/.test(full) && !/\[data-(?:web|agent)\]/.test(d1), 'no marker is ever shown');
  });

  test('a marker kept for one source kind is dropped for the other: [data-web] lines stay for web alone, [data-agent] lines for the agent alone', () => {
    const web = as(WEB_ONLY);
    const agent = as(AGENT_ONLY);
    for (const line of markedLines) {
      const body = line.replace(MARKED, '');
      const forWeb = line.startsWith('[data-web]');
      assert.equal(web.includes(body), forWeb, `web only: ${body.slice(0, 50)}`);
      assert.equal(agent.includes(body), !forWeb, `agent only: ${body.slice(0, 50)}`);
    }
  });

  test('each marker is the kind its line is about: web addresses and approval are [data-web], queries, tools and incoming/ are [data-agent], and a line about either is never unmarked', () => {
    // Mutation: change [data-agent] to [data-web] on the "Through you" line (it would then ship with web addresses alone).
    for (const line of markedLines) {
      if (line.startsWith('[data-web]')) assert.match(line, /address|approv/i, line.slice(0, 60));
      else assert.match(line, /query|tool|incoming\/|rows@1|Through you|database/i, line.slice(0, 60));
    }
    for (const line of raw.split('\n')) {
      if (MARKED.test(line)) continue;
      assert.ok(!/"kind":"(?:web|agent)"|incoming\/|rows@1|queryHash|Through you|Approval/.test(line), `an unmarked line is about a source this build may not run: ${line.slice(0, 60)}`);
    }
  });

  test('a doc built without web and agent names neither: no web address, no query, no incoming/, no approval, no refresh chat', () => {
    for (const word of ['"kind":"web"', '"kind":"agent"', 'incoming/', 'Approval', 'approve', 'Refresh: <title>', 'queryHash', 'rows@1', 'a database or tool']) assert.ok(!d1.includes(word), `${word} is not in the doc for this build`);
    for (const word of ['"kind":"web"', '"kind":"agent"', 'incoming/', 'Approval', 'queryHash', 'rows@1']) assert.ok(full.includes(word), `${word} is in the doc once those sources ship`);
  });
});

describe('reference/data.md: every name it uses is one the code has, and the code\'s names are in the doc', () => {
  test('the functions: exactly the ones a formula may call', () => {
    // Mutation: add a function to formula/parse.ts only (a name here the doc lacks); name one in the doc the parser lacks.
    const line = /Formulas: [^;]*; ([^.]+)\./.exec(raw)?.[1] ?? '';
    const named = names(line);
    assert.equal(named.length, 16, named.join(', '));
    assert.deepEqual([...named].sort(), [...new Set(FUNCTIONS.values())].sort());
    for (const name of named) assert.ok(FUNCTIONS.has(name.toLowerCase()), `${name} is a function`);
  });

  test('the part kinds: exactly the ones the parser accepts', () => {
    const layout = section(raw, '## Layout');
    const kinds = [...layout.matchAll(/^- ([a-z]+(?:, [a-z]+)*):/gm)].flatMap((match) => (match[1] ?? '').split(', ')).filter((kind) => kind !== 'story');
    assert.deepEqual([...kinds].sort(), [...PART_KINDS].sort());
  });

  test('the column types: exactly the ones the parser accepts', () => {
    const line = /Column types: (.+?)\. Empty cells/.exec(raw)?.[1] ?? '';
    assert.deepEqual(names(line).sort(), [...COLUMN_TYPES].sort());
  });

  test('the filter kinds and the buckets: exactly the ones the parser accepts', () => {
    const kinds = /Kinds: (.+?)\.\n/.exec(raw)?.[1] ?? '';
    assert.deepEqual(names(kinds).sort(), [...FILTER_KINDS].sort());
    const buckets = /bucket (day, week, month, quarter or year)/.exec(raw)?.[1] ?? '';
    assert.deepEqual(names(buckets).sort(), [...BUCKETS].sort());
  });

  test('the source kinds it shows are in the parser, and a build names only the kinds it ships', () => {
    const kindsIn = (text: string): string[] => [...new Set([...section(text, 'Sources:').matchAll(/"kind":"([a-z]+)"/g)].map((match) => match[1] ?? ''))].sort();
    assert.deepEqual(kindsIn(full), [...SOURCE_KINDS].sort(), 'with every source shipped the doc shows every kind the parser has');
    assert.deepEqual(kindsIn(d1), ['calc', 'file', 'saved'], 'without web and agent their lines are taken out');
    // The real shipped list decides what the build's own doc says (the same call the build step makes).
    const shipped = shippedTypesOf(typesWith(true), DATA_SOURCE_KINDS_SHIPPED);
    assert.deepEqual(kindsIn(as(shipped)), [...DATA_SOURCE_KINDS_SHIPPED].sort(), 'this build shows the kinds it ships');
  });

  test('every field it names (a quoted key or a word it lists) is a word in the parser, the types or the rows reader', async () => {
    const vocabulary = (await Promise.all(['data-json.ts', 'types.ts', 'rows.ts'].map((file) => readFile(path.join(ROOT, 'src', 'shared', 'data', file), 'utf8')))).join('\n');
    const words = new Set(vocabulary.match(/[A-Za-z][A-Za-z0-9-]*/g));
    // Words in an example the doc shows (ids, values, a currency), not names of the format.
    const EXAMPLE_VALUES = new Set(['orders', 'Orders', 'region', 'Region', 'amount', 'EUR', 'revenue', 'Revenue', 'by-week', 'paid', 's1', 'EU', 'a', 'b', 'rev', 'US', 'orders', 'since']);
    const quoted = new Set([...full.matchAll(/\\?"([A-Za-z][A-Za-z0-9_-]*)\\?"/g)].map((match) => match[1] ?? ''));
    assert.ok(quoted.size > 60, `${quoted.size} quoted words`);
    for (const word of quoted) assert.ok(EXAMPLE_VALUES.has(word) || words.has(word), `"${word}" is in the code (or add it here when it is only an example value)`);
    // The fields the spec lists, each one in the doc and in the code.
    for (const field of ['schema', 'datasets', 'formulas', 'filters', 'parts', 'layout', 'story', 'compare', 'value', 'label', 'goodWhen', 'target', 'sparkline', 'summary', 'explain', 'format', 'expr', 'bucket', 'series', 'stacked', 'horizontal', 'jsonPath', 'read', 'delimiter', 'decimal', 'dateOrder', 'rule', 'calc', 'from', 'where', 'groupBy', 'measures', 'sort', 'limit', 'columns']) {
      assert.ok(full.includes(field), `the doc names ${field}`);
      assert.ok(words.has(field) || field === 'calc', `the code has ${field}`);
    }
  });

  test('it teaches what the page does today: filters the user changes, editable saved tables and hand edits, and no step filters', async () => {
    // Mutation: use a step's filters in story-view.ts, or put "leave filters out" back in the guide.
    const storyView = await readFile(path.join(ROOT, 'src', 'ui', 'data', 'story-view.ts'), 'utf8');
    assert.ok(storyView.includes("A step's own filters are not used"), 'the Story view uses step filters now: teach them in data.md (Layout, story) and in examples/data-kpi, then change this test');
    for (const text of [d1, full]) {
      for (const sentence of [
        'Each shows as a chip the user can change, so add the ones that help',
        '`"editable": true` on a table over saved rows lets the user edit them.',
        'change titles, text, chart type, order and which parts show by hand, so re-read data.json before you edit it',
        'No "filters" in a step: the app ignores them',
      ]) assert.ok(text.includes(sentence), sentence);
      assert.doesNotMatch(text, /can't change one yet|leave filters out|can't edit the page by hand|they will filter|filter choices/);
    }
    assert.ok(full.includes('It runs only when the user clicks Apply and refresh') && full.includes('Set one up only if the user asks.'));
  });

  test('the reads it names: dc check, dc look with part, dashboard, story and step targets the look parses, design_check', () => {
    const seeIt = section(raw, '## See it');
    for (const word of ['dc check <slug>', 'design_check', 'dc look <slug> part:<id> --width 400']) assert.ok(seeIt.includes(word), word);
    for (const target of ['dashboard', 'story', 'step:2', 'part:by-week']) {
      const parsed = parseDesignWhat(target);
      assert.ok(!('error' in parsed), `${target}: ${'error' in parsed ? parsed.error : ''}`);
    }
    for (const word of ['`dashboard`', '`story`', '`step:<n>`', 'part:<id>']) assert.ok(seeIt.includes(word), `See it names ${word}`);
  });

  test('the limits it states are the code\'s', async () => {
    // Mutation: change one of these constants in limits.ts and the sentence that states it is wrong.
    const limits = await import('../../src/shared/limits.ts');
    const comma = (n: number): string => n.toLocaleString('en-US');
    const mb = (bytes: number): number => bytes / 1024 / 1024;
    for (const sentence of [
      `${limits.DATA_FORMULA_MAX} characters a formula, ${limits.DATA_PARTS_MAX} parts`,
      `At most ${limits.DATA_SERIES_MAX} series and ${comma(limits.DATA_CHART_POINTS_MAX)} points`,
      `At most ${limits.DATA_DONUT_SLICES_MAX} slices`,
      `up to ${mb(limits.DATA_FILE_BYTES_MAX)} MB (JSON ${mb(limits.DATA_JSON_FILE_BYTES_MAX)} MB)`,
      `a one-line "summary" (${limits.DATA_SUMMARY_MAX} characters)`,
    ]) assert.ok(full.includes(sentence), sentence);
    assert.ok(full.includes(`Limits: ${comma(limits.DATA_ROWS_MAX)} rows, ${mb(limits.DATA_REFRESH_BYTES_MAX)} MB.`));
  });
});

describe('reference/data.md: the snippets it shows are real', () => {
  const blocks = [...raw.matchAll(/^```json\n([\s\S]*?)\n```$/gm)].map((match) => match[1] ?? '');

  test('the minimal data.json parses with the real parser and no warning', () => {
    assert.equal(blocks.length, 1);
    const parsed = parseDataJson(blocks[0] ?? '');
    assert.ok(parsed.definition !== null, parsed.warnings.map((one) => one.message).join(' '));
    assert.deepEqual(parsed.warnings.map((one) => one.message), []);
    // Mutation: rename a field in the block (a "kind" the parser does not have) and the page reads with a warning.
    assert.ok(parseDataJson((blocks[0] ?? '').replace('"kind":"bar"', '"kind":"bars"')).warnings.length > 0);
  });

  test('every source, filter and calculation it spells out fits its place in a page, with no warning', () => {
    const base = JSON.parse(blocks[0] ?? '{}') as Record<string, unknown>;
    const columns = ['date', 'region', 'status', 'customer', 'plan'].map((name) => ({ name, type: name === 'date' ? 'date' : 'text' }));
    const orders = { id: 'orders', title: 'Orders', columns: [...columns, { name: 'amount', type: 'money', currency: 'EUR' }], source: { kind: 'file', path: 'sources/orders.csv' } };
    let checked = 0;
    for (const span of codeSpans(full)) {
      if (!span.startsWith('{')) continue;
      let value: Record<string, unknown>;
      try {
        value = JSON.parse(span) as Record<string, unknown>;
      } catch {
        continue; // a shape with a <placeholder> in it, not a snippet to copy as it is
      }
      let page: Record<string, unknown> | null = null;
      if (typeof value.kind === 'string' && ['file', 'saved', 'calc', 'web', 'agent'].includes(value.kind)) {
        const columnsFor = value.kind === 'calc' ? [] : columns;
        page = { ...base, datasets: [orders, { id: 'copy', title: 'Copy', columns: columnsFor, source: value.kind === 'web' ? { ...value, url: 'https://example.com/a.csv' } : value }] };
      } else if (typeof value.kind === 'string' && typeof value.target === 'object') {
        page = { ...base, datasets: [orders], filters: [value] };
      }
      if (page === null) continue;
      const parsed = parseDataJson(JSON.stringify(page));
      assert.ok(parsed.definition !== null, span);
      const own = parsed.warnings.filter((warning) => !/web|agent|through|address|approv/i.test(warning.message));
      assert.deepEqual(own.map((warning) => warning.message), [], span);
      checked += 1;
    }
    assert.ok(checked >= 4, `${checked} snippets were checked`);
  });

  test('the editable table and the filter that asks the source, put together from the guide, read with the real parser', () => {
    const base = JSON.parse(blocks[0] ?? '{}') as { datasets: unknown[]; parts: unknown[] };
    const spans = codeSpans(full);
    const span = (start: string): string => spans.find((one) => one.startsWith(start)) ?? assert.fail(`the guide shows ${start}`);
    const params = (JSON.parse(`{${span('"params":')}}`) as { params: { name: string }[] }).params;
    const asks = (JSON.parse(`{${span('"asksSource":')}}`) as { asksSource: { dataset: string; param: string } }).asksSource;
    const filter = JSON.parse(span('{"id":"region"')) as object;
    const columns = [{ name: 'region', type: 'text' }, { name: 'date', type: 'date' }];
    const asked = { id: 'orders', title: 'Orders', columns: [...columns, { name: 'amount', type: 'money', currency: 'EUR' }], source: { kind: 'agent', tool: 'warehouse', language: 'sql', query: 'select 1', params } };
    const saved = { id: 'notes', title: 'Notes', columns, source: { kind: 'saved' } };
    const table = `{"id":"edit","kind":"table","title":"Notes","dataset":"notes","columns":[{"column":"region"}],${span('"editable"')}}`;
    const page = JSON.stringify({ ...base, datasets: [asked, saved], filters: [{ ...filter, id: 'since', kind: 'date-range', rule: {}, asksSource: asks }], parts: [...base.parts, JSON.parse(table)] });
    const parsed = parseDataJson(page);
    assert.deepEqual(parsed.warnings.map((one) => one.message), []);
    assert.equal(parsed.definition?.filters?.[0]?.asksSource?.param, asks.param);
    assert.equal(parsed.definition?.parts.some((part) => part.kind === 'table' && part.editable === true), true);
    assert.ok(asks.dataset === asked.id && params.some((param) => param.name === asks.param), 'the filter asks for a parameter the source declares');
    // "a date range sends its start"
    assert.deepEqual(askedParam({ from: '2026-01-01', to: '2026-02-01' }, 'date'), { ok: true, param: '2026-01-01' });
    // Mutation: a word where the parser wants true or false reads with a warning.
    assert.ok(parseDataJson(page.replace('"editable":true', '"editable":"yes"')).warnings.length > 0);
  });

  test('the rows envelope it shows reads with the real rows reader (once sources through the agent ship)', () => {
    const line = /^\[data-agent\] `(\{"schema":"design-chamber\/rows@1".+\})`$/m.exec(raw)?.[1] ?? '';
    assert.ok(line !== '', 'the envelope line is there');
    // The doc leaves the run id and the hash to be copied from the refresh request: filled, the envelope reads.
    const filled = line.replace('"r_..."', '"r_Ab3dEf6hIj9lMn2p"').replace('"queryHash":"..."', `"queryHash":"${'ab12'.repeat(16)}"`);
    assert.notEqual(filled, line, 'the placeholders were found and filled');
    const parsed = parseRowsEnvelope(filled);
    assert.ok(parsed.ok, parsed.ok ? '' : parsed.reason);
    // Mutations: spell the schema wrong, or leave a placeholder in, and the reader refuses it.
    assert.equal(parseRowsEnvelope(filled.replace('rows@1', 'rowz@1')).ok, false);
    assert.equal(parseRowsEnvelope(line).ok, false);
  });

  test('the layout, story and compare shapes are the ones the parser reads: the worked example uses each and parses with no warning', async () => {
    const example = JSON.parse(await readFile(path.join(EXAMPLE, 'data.json'), 'utf8')) as DataJson;
    assert.ok(example.layout && example.story && example.parts.some((part) => 'compare' in part && 'sparkline' in part));
    for (const key of ['layout', 'story']) assert.ok(raw.includes(`"${key}"`) || raw.includes(`${key}:`), key);
  });
});

describe('examples/data-kpi: the example the guide points at', () => {
  const read = (name: string): Promise<string> => readFile(path.join(EXAMPLE, name), 'utf8');

  test('artifact.json says data, and the folder holds only the files of a data page: no design.json, index.html, incoming/ or hidden file', async () => {
    assert.deepEqual(JSON.parse(await read('artifact.json')), { schema: 'design-chamber/artifact@1', type: 'data', title: 'Weekly sales' });
    const top = (await readdir(EXAMPLE)).sort();
    assert.deepEqual(top, ['README.md', 'artifact.json', 'data.json', 'sources']);
    assert.deepEqual(await readdir(path.join(EXAMPLE, 'sources')), ['orders.csv']);
  });

  test('data.json reads with the real parser and no warning, and uses what the guide teaches', async () => {
    const parsed = parseDataJson(await read('data.json'));
    assert.ok(parsed.definition !== null);
    assert.deepEqual(parsed.warnings.map((warning) => warning.message), []);
    const definition = parsed.definition;
    if (definition === null) return;
    assert.deepEqual(definition.datasets.map((dataset) => dataset.source.kind).sort(), ['calc', 'file']);
    assert.ok(definition.formulas?.length === 6 && definition.formulas.every((formula) => formula.explain.length > 10), 'every formula says what it works out');
    // Nobody can change a filter on the page and the Story view ignores a step's own (Phase 5), so the example teaches neither.
    assert.ok(definition.filters === undefined && definition.story?.every((step) => step.filters === undefined));
    const kinds = new Set(definition.parts.map((part) => part.kind));
    for (const kind of ['number', 'bar', 'line', 'donut', 'table', 'text']) assert.ok(kinds.has(kind as never), kind);
    assert.equal(definition.story?.length, 3);
    for (const part of definition.parts) if (part.kind === 'bar' || part.kind === 'donut') assert.ok(part.summary !== undefined && part.summary.length > 0, `${part.id} has a summary`);
    const table = definition.parts.find((part) => part.kind === 'table');
    assert.ok(table !== undefined && table.kind === 'table' && table.columns.length === 3, 'the table has three columns, readable beside the chat');
  });

  test('no number is typed anywhere in a summary, a text part or a story step: each comes from a formula', async () => {
    const definition = JSON.parse(await read('data.json')) as DataJson;
    const prose: string[] = [];
    for (const part of definition.parts) {
      if ('summary' in part && typeof part.summary === 'string') prose.push(part.summary);
      if (part.kind === 'text') prose.push(part.text);
      if ('title' in part && typeof part.title === 'string') prose.push(part.title);
    }
    for (const step of definition.story ?? []) prose.push(step.title ?? '', step.text ?? '');
    for (const text of prose) assert.ok(!/\d/.test(text.replace(/\{\{[^}]*\}\}/g, '')), `"${text}" has a typed number`);
  });

  test('every part and every story step works out ok through the engine, on the CSV beside it', async () => {
    const definition = JSON.parse(await read('data.json')) as DataJson;
    const csv = new TextEncoder().encode(await read('sources/orders.csv'));
    const dataset = definition.datasets.find((one) => one.id === 'orders');
    assert.ok(dataset !== undefined);
    if (dataset === undefined) return;
    const orders: EngineDataset = {
      id: 'orders',
      asOf: null,
      stale: false,
      source: { kind: 'file', key: 'orders', dataset, name: 'orders.csv', size: csv.length, open: () => ({ async *[Symbol.asyncIterator]() { yield csv; } }) },
    };
    const engine = createDataEngine({ timeZone: 'UTC', locale: 'en-US' });
    const dashboard = await engine.query({ definition, datasets: [orders], body: { filters: {}, view: 'dashboard' } });
    assert.deepEqual(dashboard.results.map((result) => result.part).sort(), definition.parts.map((part) => part.id).sort());
    for (const result of dashboard.results) {
      const part = definition.parts.find((one) => one.id === result.part);
      assert.equal(result.state, 'ok', `${result.part} (${part?.kind ?? '?'}): ${result.message ?? ''}`);
    }
    for (const formula of dashboard.formulas) assert.ok(formula.value !== null || /last|first|share|rank|runningTotal/.test(definition.formulas?.find((one) => one.id === formula.id)?.expr ?? ''), `${formula.id} works out: ${formula.reason ?? ''}`);
    for (const step of definition.story ?? []) {
      const answer = await engine.query({ definition, datasets: [orders], body: { filters: {}, view: 'story', step: step.id } });
      assert.ok(answer.results.length > 0, `step ${step.id} has parts`);
      for (const result of answer.results) assert.equal(result.state, 'ok', `step ${step.id}, ${result.part}: ${result.message ?? ''}`);
      assert.deepEqual(answer.rejected, [], `step ${step.id} filters are accepted`);
    }
  });

  test('it is invented data: no real name, no email, no address', async () => {
    const csv = await read('sources/orders.csv');
    const rows = csv.trim().split('\n');
    assert.ok(rows.length > 300, `${rows.length} rows`);
    assert.ok(!/@|https?:|www\./i.test(csv));
    const customers = new Set(rows.slice(1).map((line) => line.split(',')[2]));
    for (const customer of customers) assert.match(customer ?? '', /^Customer \d{3}$/);
  });

  test('the whole folder is within 40 KiB and the build\'s cap, with no dash a reader would take for a machine\'s', async () => {
    let total = 0;
    for (const entry of await readdir(EXAMPLE, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      total += (await stat(file)).size;
      const text = await readFile(file, 'utf8');
      assert.ok(!text.includes('—') && !text.includes('–'), `${entry.name} has no em or en dash`);
      assert.ok(!text.includes('\0'), `${entry.name} is text`);
    }
    assert.ok(total <= 40 * 1024, `${total} bytes; the example's own budget is 40 KiB`);
    assert.ok(total <= EXAMPLE_BYTES_MAX);
  });

  test('the README says what it shows, names the guide and the check, in plain words', async () => {
    const readme = await read('README.md');
    for (const word of ['reference/data.md', 'top-customers', 'by-week', 'by-plan', 'top-table', 'dc check data-kpi']) assert.ok(readme.includes(word), word);
  });

  test('the guide points at the example folder the build ships beside it, and the example is in the guide only as a folder to copy', () => {
    assert.ok(raw.includes('(copy examples/data-kpi next to this file)'));
  });
});

describe('what ships when data ships (the real build steps, a scratch dist, both ways)', () => {
  const only = (shipped: boolean) => typesWith(false).map((spec) => (spec.id === 'data' ? { ...spec, shipped } : spec));
  const exists = (file: string): Promise<boolean> => access(file).then(() => true, () => false);
  const skillAt = (dist: string): string => path.join(dist, 'skills', 'design-chamber');

  test('a build that ships data writes reference/data.md as the filtered doc and the data-kpi example beside it; one that does not writes neither and names neither', async (t) => {
    const tmp = await createTmpRoot('dc-data-guide-');
    t.after(() => tmp.cleanup());

    const off = tmp.at('off');
    await buildDesignChamberSkill({ packageRoot: ROOT, distDir: off, types: only(false) });
    assert.deepEqual(await buildExamples({ packageRoot: ROOT, distDir: off, types: only(false) }), ['canvas-flow', 'deck', 'page-landing']);
    assert.equal(await exists(path.join(skillAt(off), 'reference', 'data.md')), false);
    assert.equal(await exists(path.join(skillAt(off), 'reference', 'data-show.md')), false);
    assert.equal(await exists(path.join(skillAt(off), 'examples', 'data-kpi')), false);
    const skillOff = await readFile(path.join(skillAt(off), 'SKILL.md'), 'utf8');
    assert.ok(!skillOff.includes('data.md') && !skillOff.includes('/data'), 'SKILL.md names no data doc and no /data');

    const on = tmp.at('on');
    // No `dataSources`, as `scripts/build.mjs` calls it: the default has to be what this build ships.
    await buildDesignChamberSkill({ packageRoot: ROOT, distDir: on, types: only(true) });
    assert.deepEqual(await buildExamples({ packageRoot: ROOT, distDir: on, types: only(true) }), ['canvas-flow', 'data-kpi', 'deck', 'page-landing']);
    assert.equal(await readFile(path.join(skillAt(on), 'reference', 'data.md'), 'utf8'), full, 'the doc for this build, word for word');
    assert.equal(await readFile(path.join(skillAt(on), 'reference', 'data-show.md'), 'utf8'), show);
    assert.equal(await readFile(path.join(skillAt(on), 'examples', 'data-kpi', 'sources', 'orders.csv'), 'utf8'), await readFile(path.join(EXAMPLE, 'sources', 'orders.csv'), 'utf8'));
    const skillOn = await readFile(path.join(skillAt(on), 'SKILL.md'), 'utf8');
    assert.ok(skillOn.includes('reference/data.md') && skillOn.includes('/data starts a data page.'));
    assert.ok(skillOn.length > skillOff.length && skillOn.length - skillOff.length < 1_000, `data adds ${skillOn.length - skillOff.length} characters to SKILL.md`);
  });

  test('the registry decides: this build ships data only when ARTIFACT_TYPES says so, and then the doc is in its list', () => {
    const flag = ARTIFACT_TYPES.find((spec) => spec.id === 'data')?.shipped ?? false;
    assert.equal(skillReferenceDocs(shippedTypesOf(ARTIFACT_TYPES, [])).includes('data.md'), flag);
    assert.ok(skillReferenceDocs(shippedTypesOf(typesWith(true), [])).includes('data.md'));
    assert.ok(!skillReferenceDocs(shippedTypesOf(typesWith(false), ['file', 'web', 'agent'])).includes('data.md'));
  });
});
