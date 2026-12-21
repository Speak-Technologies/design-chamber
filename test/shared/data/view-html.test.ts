// The check's document of a data view (documentation/specs/phase-4-data-technical.md AD-D24 item 2, §17 view-html row):
// `viewPlanHtml` draws `planDataView`'s plan as one script-free HTML document with inline SVG, so the agent sees the
// page with no window open. Pure. What it must hold whatever the agent wrote: no script, handler, link, remote URL or
// import; every data string escaped; every part a section in table order with a pattern-checked id; the same plan as
// the window; the same bytes for the same input. `dataViewEstimates` gives the layout estimates the check turns into
// findings without a browser.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../src/shared/api.ts';
import { DATA_CHECK_STAND_IN_TOKENS } from '../../../src/shared/data/chrome-tokens.ts';
import { dataViewEstimates, DATA_VIEW_DOCUMENT_CSP, omittedNote, SHAPE_UNREADABLE, viewPlanHtml, type ViewHtmlOptions } from '../../../src/shared/data/view-html.ts';
import { planDataView, planFingerprint, type PlanDataViewInput } from '../../../src/shared/data/view-plan.ts';
import { DATA_ID_PATTERN } from '../../../src/shared/limits.ts';

const ASOF = '2026-12-20T09:30:00.000Z';
const OLD = '2026-12-17T09:30:00.000Z';
const money = { type: 'money', currency: 'GBP' } as const;

const ok = (part: string, data: Record<string, unknown>, extra: Partial<PartResult> = {}): PartResult =>
  // Safe: test fixture in the settled result shapes (src/shared/data/result.ts).
  ({ part, state: 'ok', message: null, asOf: ASOF, stale: false, data: { part, title: '', ...data } as PartResult['data'], ...extra });

const DEFINITION = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: [], source: { kind: 'file', path: 'sources/orders.csv' } }],
  filters: [{ id: 'region', label: 'Region', kind: 'select', target: [], default: 'All regions' }],
  parts: [
    { id: 'heading', kind: 'text', style: 'heading', text: 'Sales this quarter' },
    { id: 'revenue', kind: 'number', title: 'Revenue', sparkline: { dataset: 'orders' } },
    { id: 'orders-count', kind: 'number', title: 'Orders' },
    { id: 'by-region', kind: 'bar', title: 'Revenue by region', summary: 'The EU leads.' },
    { id: 'mix', kind: 'donut', title: 'Customers by plan' },
    { id: 'orders-table', kind: 'table', title: 'All orders' },
    { id: 'broken', kind: 'line', title: 'Backlog' },
    { id: 'later', kind: 'funnel', title: 'Funnel' },
  ],
  layout: {
    rows: [
      { parts: [{ part: 'heading', span: 4 }] },
      { parts: [{ part: 'revenue' }, { part: 'orders-count' }, { part: 'by-region', span: 2 }] },
      { parts: [{ part: 'mix' }, { part: 'orders-table', span: 3 }] },
      { parts: [{ part: 'broken', span: 2 }, { part: 'later', span: 2 }] },
    ],
  },
};

const RESULTS: PartResult[] = [
  ok('heading', { kind: 'text', style: 'heading', nodes: [{ t: 'text', text: 'Sales this quarter', bold: false, italic: false }] }),
  ok('revenue', { kind: 'number', value: 1_284_312.4, format: money, compare: { value: 1_141_870, label: 'the 90 days before', goodWhen: 'up' }, sparkline: { values: [1, 3, 2, 5, 4] } }),
  ok('orders-count', { kind: 'number', value: 50_000, format: { type: 'number' } }, { stale: true, asOf: OLD }),
  ok('by-region', { kind: 'chart', chart: 'bar', x: { format: { type: 'text' }, values: ['EU', 'UK', 'US'] }, series: [{ name: 'Web', values: [4, 2, 3] }, { name: 'Store', values: [1, 2, 1] }], y: { format: money }, notes: ['2 more channels are not shown.'] }),
  ok('mix', { kind: 'donut', slices: [{ label: 'Pro', value: 18 }, { label: 'Team', value: 9 }], format: { type: 'number' } }),
  ok('orders-table', { kind: 'table', dataset: 'orders', editable: false, columns: [{ name: 'order', label: 'Order', format: { type: 'text' } }, { name: 'amount', label: 'Amount', format: money }], rows: [{ id: 'o1', cells: ['#1', 20] }, { id: 'o2', cells: ['#2', 30] }], total: 2 }),
  { part: 'broken', state: 'error', message: 'Couldn’t load orders.csv.', asOf: null, stale: false, data: null },
];

const input = (over: Partial<PlanDataViewInput> = {}): PlanDataViewInput => ({ slug: 'store', title: 'Store performance', definition: DEFINITION, results: RESULTS, width: 1400, locale: 'en-GB', timeZone: 'UTC', ...over });
const OPTIONS: ViewHtmlOptions = { scheme: 'dark', locale: 'en-GB', timeZone: 'UTC' };
const draw = (over: Partial<PlanDataViewInput> = {}, options: Partial<ViewHtmlOptions> = {}): string => {
  const i = input(over);
  return viewPlanHtml(planDataView(i), i.results, { ...OPTIONS, ...options });
};

/** Every tag in the document: its name and its attribute text. */
const tagsOf = (html: string): { name: string; attrs: string }[] => [...html.matchAll(/<\/?([!a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)].map((m) => ({ name: (m[1] ?? '').toLowerCase(), attrs: m[2] ?? '' }));

const ALLOWED_TAGS = new Set(['!doctype', 'html', 'head', 'meta', 'title', 'style', 'body', 'div', 'header', 'main', 'section', 'h1', 'h2', 'h3', 'p', 'span', 'ul', 'li', 'strong', 'em', 'br', 'svg', 'desc', 'g', 'rect', 'path', 'line', 'circle', 'text']);

const unescape = (text: string): string => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/**
 * A tag's attributes, read strictly: every one is `name="value"` with no raw quote or angle bracket in the value (our
 * writer escapes them), and nothing else is in the tag. Throws when the text is not that, so a value that escaped its
 * quotes fails the test however it is shaped.
 */
const attrsOf = (attrs: string): [string, string][] => {
  const out: [string, string][] = [];
  const rest = attrs.replace(/\s([a-zA-Z][a-zA-Z0-9:-]*)="([^"<>]*)"/g, (_, name: string, value: string) => {
    out.push([name.toLowerCase(), value]);
    return '';
  });
  if (rest.replace(/\/$/, '').trim() !== '' && rest.trim() !== 'html') throw new Error(`stray text in a tag: ${rest.slice(0, 80)}`);
  return out;
};
const styleOf = (html: string): string => /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';

/** The sections' ids, rows and boxes as written. */
const sectionsOf = (html: string): { id: string; row: number; box: { x: number; y: number; width: number; height: number } }[] =>
  [...html.matchAll(/<section class="dc-data-part" data-dc-part="([^"]*)" data-dc-row="(\d+)"[^>]*style="left: ([\d.]+)px; top: ([\d.]+)px; width: ([\d.]+)px; height: ([\d.]+)px"/g)].map((m) => ({
    id: m[1] ?? '',
    row: Number(m[2]),
    box: { x: Number(m[3]), y: Number(m[4]), width: Number(m[5]), height: Number(m[6]) },
  }));

describe('the document', () => {
  test('is a whole HTML document with the blocking CSP first in its head and a fingerprint of its plan', () => {
    const html = draw();
    assert.match(html, /^<!doctype html><html lang="en" data-scheme="dark"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.equal(unescape(/content="([^"]+)"/.exec(html)?.[1] ?? ''), DATA_VIEW_DOCUMENT_CSP);
    assert.match(DATA_VIEW_DOCUMENT_CSP, /default-src 'none'/);
    assert.match(DATA_VIEW_DOCUMENT_CSP, /script-src 'none'/);
    assert.doesNotMatch(DATA_VIEW_DOCUMENT_CSP, /https?:|\*/);
    assert.ok(html.includes(`<meta name="dc-plan" content="${planFingerprint(planDataView(input()))}">`));
    assert.ok(html.endsWith('</body></html>'));
  });

  test('every part is a section with a pattern-checked id, in the plan’s order, at the plan’s box', () => {
    const plan = planDataView(input());
    const sections = sectionsOf(draw());
    assert.equal(sections.length, plan.parts.length);
    sections.forEach((section, i) => {
      const part = plan.parts[i];
      assert.ok(part);
      assert.match(section.id, DATA_ID_PATTERN);
      assert.equal(section.id, part.id);
      assert.equal(section.row, part.row);
      assert.deepEqual(section.box, part.box);
    });
  });

  test('draws each state: the chart as inline SVG, the number, the table, a message for an error and a newer kind', () => {
    const html = draw();
    assert.equal((html.match(/<svg /g) ?? []).length, 5, 'revenue, orders, bars, donut, table');
    assert.ok(html.includes('Couldn’t load orders.csv.'));
    assert.ok(html.includes('This part needs a newer Design Chamber.'));
    assert.ok(html.includes('data-tone="warning">Stale</span>'), 'the stale number says so');
    assert.ok(html.includes('data-tone="info">Not all shown</span>'), 'a chart the engine cut says so');
    assert.ok(html.includes('Region: All regions'), 'the filter chip');
    assert.ok(html.includes('data-dc-k="title"'));
    assert.ok(html.includes('data-dc-k="legend"'));
  });

  test('only our own tags; no script, handler, link, URL, import or style value from data', () => {
    const html = draw();
    for (const tag of tagsOf(html)) {
      assert.ok(ALLOWED_TAGS.has(tag.name), `tag ${tag.name}`);
      for (const [name] of attrsOf(tag.attrs)) assert.doesNotMatch(name, /^on|^(href|src|xlink:href|srcset|action)$/, `attribute ${name} on ${tag.name}`);
      const style = /\sstyle="([^"]*)"/.exec(tag.attrs)?.[1];
      if (style !== undefined) assert.match(style, /^(?:(?:left|top|width|height): \d+(?:\.\d+)?(?:px|%)(?:; |$))+$/, `style on ${tag.name}: ${style}`);
    }
    assert.doesNotMatch(html, /<script|javascript:|@import|url\(|<link|<iframe|<object|<embed|<img|foreignObject/i);
  });

  test('the same input gives the same bytes; scheme and tokens change it', () => {
    assert.equal(draw(), draw());
    assert.notEqual(draw({}, { scheme: 'light' }), draw());
    const custom = draw({}, { tokens: { ...DATA_CHECK_STAND_IN_TOKENS.dark, background: '#000000' } });
    assert.ok(custom.includes('--oc-bg: #000000;'));
    assert.ok(draw().includes(`--oc-bg: ${DATA_CHECK_STAND_IN_TOKENS.dark.background};`));
  });

  test('a card shows its own As of only when it differs from the page’s', () => {
    const plan = planDataView(input());
    const html = draw();
    const asOfIn = (id: string): boolean => {
      const start = html.indexOf(`data-dc-part="${id}"`);
      const end = html.indexOf('</section>', start);
      return html.slice(start, end).includes('class="dc-data-part-asof"');
    };
    const own = plan.parts.find((part) => part.id === 'orders-count');
    const same = plan.parts.find((part) => part.id === 'revenue');
    assert.ok(own && same && plan.header.asOf !== null);
    assert.notEqual(own.asOf, plan.header.asOf, 'fixture: Orders is older than the page');
    assert.equal(same.asOf, plan.header.asOf, 'fixture: Revenue is the page’s As of');
    assert.ok(asOfIn('orders-count'), 'the older card says when it is from');
    assert.ok(!asOfIn('revenue'), 'a card as fresh as the page does not repeat it');
  });

  test('a page with nothing laid out draws its message; loading parts draw their skeletons', () => {
    const empty = draw({ definition: { datasets: [], parts: [] } });
    assert.ok(empty.includes('No data yet.'));
    assert.equal(sectionsOf(empty).length, 0);
    const loading = draw({ results: null });
    assert.equal((loading.match(/class="dc-data-skel"/g) ?? []).length, 7, 'every drawable part, not the newer kind');
  });

  test('a story step shows its words above the parts', () => {
    const definition = { ...DEFINITION, story: [{ title: 'Where we are', text: 'Revenue is up.', parts: ['revenue', 'by-region'] }] };
    const html = draw({ definition, view: { kind: 'step', step: 1 } });
    assert.ok(html.includes('Story, step 1 of 1'));
    assert.ok(html.includes('Revenue is up.'));
    assert.equal(sectionsOf(html).length, 2);
  });
});

describe('the words the window shares (exported, so the window imports the same text)', () => {
  test('a part whose numbers came back in a shape this build can’t read', () => {
    assert.equal(SHAPE_UNREADABLE, 'Couldn’t draw this part: its numbers came back in a shape Design Chamber can’t read yet.');
    const html = draw({ results: RESULTS.map((r) => (r.part === 'by-region' ? ok('by-region', { kind: 'nope' }) : r)) });
    assert.ok(html.includes(SHAPE_UNREADABLE), 'the document draws the sentence');
  });
  test('the note under the grid when parts are left out, one and many', () => {
    assert.equal(omittedNote(1), '1 part of this page is not shown: a newer Design Chamber is needed for it, or the page has more than it can show.');
    assert.equal(omittedNote(3), '3 parts of this page are not shown: a newer Design Chamber is needed for them, or the page has more than it can show.');
    const twice = { ...DEFINITION, parts: [...DEFINITION.parts, { id: 'revenue', kind: 'number', title: 'Again' }, { id: 'mix', kind: 'donut', title: 'Again' }] };
    assert.ok(draw({ definition: twice }).includes(omittedNote(2)), 'the document draws the note');
  });
});

describe('hostile data', () => {
  const NASTY = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', '</style><style>body{background:url(https://evil.test/x)}</style>', 'url(javascript:alert(1))', '‮gnp.exe‬', "' onmouseover='x", '&amp;&lt;', '<!--', ']]>', '@import "https://evil.test/a.css";'];
  const nastyDefinition = (text: string): unknown => ({
    datasets: [{ id: 'd', title: text }],
    filters: [{ id: 'f', label: text, kind: 'select', default: text }],
    parts: [
      { id: 'n', kind: 'number', title: text, summary: text },
      { id: 'c', kind: 'bar', title: text },
      { id: 't', kind: 'table', title: text },
      { id: 'w', kind: 'text', text },
      { id: 'x', kind: 'line', title: text },
    ],
  });
  const nastyResults = (text: string): PartResult[] => [
    ok('n', { kind: 'number', value: 3, format: { type: 'number', unit: text }, compare: { value: 2, label: text, goodWhen: 'up' } }),
    ok('c', { kind: 'chart', chart: 'bar', x: { label: text, format: { type: 'text' }, values: [text, 'b'] }, series: [{ name: text, values: [1, 2] }], y: { label: text, format: { type: 'number' } }, notes: [text] }),
    ok('t', { kind: 'table', dataset: 'd', editable: false, columns: [{ name: text, label: text, format: { type: 'text' } }], rows: [{ id: text, cells: [text] }], total: 1 }),
    ok('w', { kind: 'text', style: 'body', nodes: [{ t: 'text', text, bold: true, italic: true }, { t: 'link', text, href: `https://example.com/${text}`, bold: false, italic: false }, { t: 'value', formula: 'v', value: 1, reason: text, format: { type: 'number' }, ref: { part: 'w', slot: 'value', key: { column: 'v' } }, bold: false, italic: false }] }),
    { part: 'x', state: 'error', message: text, asOf: 'not a date', stale: true, data: null },
  ];

  for (const text of NASTY) {
    test(`cannot break out: ${JSON.stringify(text).slice(0, 40)}`, () => {
      const html = draw({ title: text, definition: nastyDefinition(text), results: nastyResults(text) });
      for (const tag of tagsOf(html)) {
        assert.ok(ALLOWED_TAGS.has(tag.name), `tag ${tag.name}`);
        for (const [name, value] of attrsOf(tag.attrs)) {
          assert.doesNotMatch(name, /^on|^(href|src|xlink:href|srcset|action)$/, `attribute ${name} on ${tag.name}`);
          // Words of the agent's may sit escaped in a label; nowhere else does a value carry a URL.
          if (name !== 'aria-label' && name !== 'content') assert.doesNotMatch(value, /url\(|javascript:/i, `${name} on ${tag.name}`);
        }
      }
      assert.doesNotMatch(styleOf(html), /url\(|@import|<|evil/i, 'the stylesheet is ours alone');
      assert.doesNotMatch(html, /<script|<img|<!--|‮/i);
      assert.equal((html.match(/<style>/g) ?? []).length, 1, 'one stylesheet, ours');
      assert.equal((html.match(/<\/style>/g) ?? []).length, 1);
      // The text is there once unescaped (what is drawn is what was written, cleaned of controls).
      if (/^[<"'&\]@]/.test(text)) assert.ok(unescape(html).includes(text.replace(/[‪-‮]/g, '')), 'the words survive, escaped');
    });
  }

  test('1 MB of text in every field stays bounded and escaped', () => {
    const huge = `<b>${'x'.repeat(1_000_000)}</b>`;
    const started = performance.now();
    const html = draw({ title: huge, definition: nastyDefinition(huge), results: nastyResults(huge) });
    assert.ok(performance.now() - started < 5_000, 'drawn in under 5 s');
    assert.ok(html.length < 400_000, `bounded: ${html.length} characters`);
    assert.doesNotMatch(html, /<b>/);
  });

  test('a part id outside the pattern never reaches an attribute', () => {
    const definition = { datasets: [{ id: 'd' }], parts: [{ id: 'ok-id', kind: 'number', title: 'A' }, { id: '"><x', kind: 'number', title: 'B' }] };
    const html = draw({ definition, results: [] });
    assert.deepEqual(sectionsOf(html).map((s) => s.id), ['ok-id']);
  });

  test('a plan made by hand with a bad part id still keeps the id out of every attribute', () => {
    const i = input();
    const plan = planDataView(i);
    // A plan that did not come from planDataView: the writer checks the id itself, not trusting the parser upstream.
    const forged = { ...plan, parts: plan.parts.map((part, n) => (n === 1 ? { ...part, id: '" onload="x' } : part)) };
    const html = viewPlanHtml(forged, i.results, OPTIONS);
    assert.equal((html.match(/<section class="dc-data-part"/g) ?? []).length, plan.parts.length, 'the part is still drawn');
    assert.ok(!html.includes('onload'), 'its id is nowhere in the document');
    assert.equal((html.match(/data-dc-part="/g) ?? []).length, plan.parts.length - 1, 'only the good ids are marked');
  });
});

describe('the plan the window draws is the plan the document draws', () => {
  for (const width of [1400, 400]) {
    test(`at ${width}: one plan function, equal plans, equal boxes`, () => {
      // The window (`src/ui/data/data-view.ts`) calls `planDataView` with what it read; the check calls it with the same
      // definition and results. Equal inputs give equal plans, and the document draws exactly that plan's boxes.
      const windowPlan = planDataView(input({ width }));
      const html = draw({ width });
      assert.ok(html.includes(`<meta name="dc-plan" content="${planFingerprint(windowPlan)}">`));
      assert.deepEqual(
        sectionsOf(html).map((s) => s.box),
        windowPlan.parts.map((p) => p.box),
      );
      assert.ok(html.includes(`style="width: ${windowPlan.width}px"`), 'the view is drawn at the plan’s width');
    });
  }
});

describe('dataViewEstimates', () => {
  test('one entry per part in the plan’s order, with the scene’s measures for drawn parts', () => {
    const plan = planDataView(input());
    const estimates = dataViewEstimates(plan, RESULTS, OPTIONS);
    assert.deepEqual(estimates.parts.map((p) => p.id), plan.parts.map((p) => p.id));
    const bars = estimates.parts.find((p) => p.id === 'by-region');
    assert.ok(bars?.measures);
    assert.equal(bars.measures.series, 2);
    assert.deepEqual(bars.notes, ['2 more channels are not shown.']);
    assert.equal(estimates.parts.find((p) => p.id === 'broken')?.measures, null);
    assert.equal(estimates.parts.find((p) => p.id === 'broken')?.drawn, 'message');
  });

  test('a wide table at 400 hides columns; a long title is cut; many series wrap the legend', () => {
    const columns = Array.from({ length: 12 }, (_, i) => ({ name: `c${i}`, label: `Column number ${i}`, format: { type: 'text' } }));
    const long = 'Revenue by region and channel for the whole of the last financial year, including returns and refunds';
    const definition = { datasets: [{ id: 'd' }], parts: [{ id: 'wide', kind: 'table', title: long }, { id: 'many', kind: 'line', title: 'Many' }] };
    const results = [
      ok('wide', { kind: 'table', dataset: 'd', editable: false, columns, rows: [{ id: 'r', cells: columns.map(() => 'some text here') }], total: 1 }),
      ok('many', { kind: 'chart', chart: 'line', x: { format: { type: 'number' }, values: [1, 2, 3] }, series: Array.from({ length: 8 }, (_, i) => ({ name: `Series with a long name ${i}`, values: [1, 2, 3] })), y: { format: { type: 'number' } } }),
    ];
    const plan = planDataView(input({ width: 400, definition, results }));
    const estimates = dataViewEstimates(plan, results, OPTIONS);
    const wide = estimates.parts.find((p) => p.id === 'wide');
    assert.ok(wide?.measures?.columns);
    assert.ok(wide.measures.columns.shown < wide.measures.columns.total, 'columns hidden');
    assert.equal(wide.titleCut, true);
    assert.ok((estimates.parts.find((p) => p.id === 'many')?.measures?.legendLines ?? 0) > 1, 'legend wraps');
  });

  test('a text part with more words than its box is clipped', () => {
    const definition = { datasets: [{ id: 'd' }], parts: [{ id: 'w', kind: 'text', text: 'short' }] };
    const results = [ok('w', { kind: 'text', style: 'body', nodes: [{ t: 'text', text: 'word '.repeat(400), bold: false, italic: false }] })];
    const plan = planDataView(input({ definition, results }));
    const estimate = dataViewEstimates(plan, results, OPTIONS).parts[0];
    assert.equal(estimate?.textClipped, true);
    assert.equal(dataViewEstimates(planDataView(input({ definition, results: [ok('w', { kind: 'text', style: 'body', nodes: [{ t: 'text', text: 'short', bold: false, italic: false }] })] })), null, OPTIONS).parts[0]?.textClipped, false);
  });

  test('header chips past one line are counted', () => {
    const filters = Array.from({ length: 8 }, (_, i) => ({ id: `f${i}`, label: `A filter label ${i}`, kind: 'select', default: 'Some value here' }));
    const plan = planDataView(input({ width: 400, definition: { ...DEFINITION, filters } }));
    assert.ok(dataViewEstimates(plan, RESULTS, OPTIONS).header.chipLines > 1);
    assert.equal(dataViewEstimates(planDataView(input()), RESULTS, OPTIONS).header.chipLines, 1);
  });
});
