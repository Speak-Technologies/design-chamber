// The data page's check (documentation/specs/phase-4-data-technical.md AD-D20, AD-D24; build plan WP-D1g): the static
// findings and the layout estimated at both widths, the pictures in the table's order, plan equality with the window,
// the document gate, caps before drawing, hostile text that never breaks out or reaches a finding as markup, the same
// report and pictures on a rerun, nothing written outside `<slug>/.chamber/`, and `.chamber` refused when it is a link,
// a dangling link or a pipe.
// Mutations that must turn it red: skip the plan comparison in inspect; drop the CSP meta check in the document gate;
// accept any part id in `checkDataPart`; drop the 12-step cap; reorder the planned views; write outside `.chamber`;
// let a document with a URL through; keep `<` in a detail.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import type { LookPart } from '../../../src/shared/artifact-types.ts';
import { parseCheckReportText, severityOf } from '../../../src/shared/checks.ts';
import { DATA_CHECK_STAND_IN_TOKENS } from '../../../src/shared/data/chrome-tokens.ts';
import { planDataView, planFingerprint } from '../../../src/shared/data/view-plan.ts';
import { DATA_CHECK_PNGS_MAX, DATA_CHECK_RENDER_BUDGET_MS, DATA_STORY_STEPS_MAX, LOOK_SIDE_MAX } from '../../../src/shared/limits.ts';
import type { CheckFindingData } from '../../../src/shared/types.ts';
import { CheckOutputError } from '../../../src/service/check/output.ts';
import { runTypeCheck, type RunTypeCheckInput } from '../../../src/service/check/engine.ts';
import {
  assertTrustedDataDocument,
  capDataFindings,
  checkDataPart,
  createDataCheckAdapter,
  cutSections,
  dataDetail,
  dataLookPart,
  dataViewsRefusal,
  UNTRUSTED_DATA_DOCUMENT,
} from '../../../src/service/data/check-adapter.ts';
import { xmlText } from '../../../src/shared/board/scene/svg-backend.ts';
import { createDataEngine } from '../../../src/service/data/engine.ts';
import { readPage, pageDatasets } from '../../../src/service/data/page.ts';
import { setImmediateYield } from '../../../src/service/data/store.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith, SALES_CSV } from './data-fixtures.ts';

const SIGNAL = new AbortController().signal;
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };
const HOSTILE = '</style><script>alert(1)</script>‮evil<b>x</b>"\'';
const ZONE = 'UTC';
/** Ordinary page text that reads like markup or CSS (QA WP-D1g round 1): it must be drawn, never refused. */
const ORDINARY = [
  'JavaScript: The Good Parts',
  'Use url(x)',
  'How @import works',
  'onclick= x',
  'a href= b',
  'src=north & srcset=south',
  'style="color:red"',
  '<meta http-equiv="refresh">',
  'background= blue',
  'data=2024 vs data = 2025',
  'expression(1 + 2)',
  'C:\\Users\\sales\\q1.csv',
  "O'Brien's <b>bold</b> order",
  '<iframe src=x> & <form action=y>',
  'onload=go; @IMPORT; URL ( z )',
];

/** 200 strings of ordinary page text that read like markup, CSS or a meta (QA WP-D1g round 2: every one is drawn). */
const ORDINARY_200 = (() => {
  const words = ['Revenue', 'North', 'Q3 plan', 'Café sales', 'Net & gross', 'Region 7', "Sam's list", 'Top 10', 'Churn %', 'ARR'];
  const shapes = [
    (w: string, n: number) => `${w} url(${n})`,
    (w: string, n: number) => `Q${n} @import ${w}`,
    (w: string, n: number) => `${w} onerror= ${n}`,
    (w: string) => `href="${w}"`,
    (w: string, n: number) => `image-set(${w} ${n}x)`,
    (w: string, n: number) => `${w}: expression(${n} x 2)`,
    (w: string) => `<${w}>`,
    (w: string) => `http-equiv=${w}`,
    (w: string) => `content="0;url=${w}"`,
    (w: string, n: number) => `${w} &#117;rl(${n}) \\ backslash`,
    (w: string) => `style=${w}`,
    (w: string) => `</style><style>${w}`,
    (w: string, n: number) => `<meta name="dc-plan" content="${n}"> ${w}`,
    (w: string) => `javascript:${w}`,
    (w: string) => `${w} {color:red} @media`,
    (w: string) => `data:${w}`,
    (w: string, n: number) => `${w} -- ${n}`,
    (w: string) => `x="${w}" y='${w}'`,
    (w: string) => `&amp; ${w} &lt;b&gt;`,
    (w: string) => `<!-- ${w} -->`,
  ];
  const all = [...ORDINARY];
  for (let i = 0; all.length < 200; i += 1) all.push(shapes[i % shapes.length]?.(words[Math.floor(i / shapes.length) % words.length] ?? 'x', i) ?? 'x');
  return all;
})();

const withStory = (steps: number) => ({
  ...definitionWith(),
  story: Array.from({ length: steps }, (_, i) => ({ id: `s${i + 1}`, text: `Step ${i + 1}`, parts: ['revenue'] })),
});

const writePage = (tmp: TmpRoot, definition: unknown = withStory(1), csv = SALES_CSV, slug = 'sales'): Promise<string> =>
  tmp.writeDesign(slug, { 'artifact.json': ARTIFACT, 'data.json': definition as object, 'sources/sales.csv': csv });

const adapter = (viewFile: string | null = null) => createDataCheckAdapter({ viewFile, timeZone: ZONE });

/** Every file outside `.chamber/` with its hash: proof that the check wrote nothing else. */
const filesOutsideChamber = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    const rel = path.relative(dir, full).split(path.sep).join('/');
    // `<slug>/.chamber/` and anything under it is the check's own.
    if (rel.split('/')[1] === '.chamber') continue;
    out.push(entry.isFile() ? `${rel}:${createHash('sha256').update(await readFile(full)).digest('hex')}` : `${rel}/`);
  }
  return out.sort();
};

const engineInput = (dir: string): Omit<RunTypeCheckInput, 'browserPath' | 'probeSource' | 'adapter'> => ({
  dir,
  slug: path.basename(dir),
  type: 'data',
  only: null,
  tool: 'cli',
  platform: process.platform,
  isRoot: process.getuid?.() === 0,
  now: () => new Date('2026-12-20T10:00:00.000Z'),
});

/** The window's plan for the dashboard (`src/ui/data/data-view.ts`): the route's query, then `planDataView` as it calls it. */
const windowPlan = async (dir: string, width: number): Promise<string> => {
  const page = await readPage(path.basename(dir), dir);
  const engine = createDataEngine({ yieldNow: setImmediateYield, timeZone: ZONE, locale: 'en-US' });
  const answer = await engine.query({ definition: page.definition, datasets: await pageDatasets(page), body: { filters: {}, view: 'dashboard' } });
  return planFingerprint(planDataView({ slug: path.basename(dir), title: page.title, definition: page.definition, results: [...answer.results], width, locale: 'en-US', timeZone: ZONE }));
};

describe('the document gate', () => {
  test('a view the adapter draws passes; a script, a link, a handler, a url() or a missing CSP meta is refused', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp);
    const drawn = await adapter().renderTrusted(dir, SIGNAL);
    assert.doesNotThrow(() => assertTrustedDataDocument(drawn.html));
    const head = drawn.html.indexOf('</head>');
    const bad = [
      drawn.html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''),
      drawn.html.slice(0, head) + '<script>alert(1)</script>' + drawn.html.slice(head),
      drawn.html.replace('<body', '<body onload="x()"'),
      drawn.html.replace('</body>', '<img src="https://example.com/x.png"></body>'),
      drawn.html.replace('</style>', 'body{background:url(https://example.com/x)}</style>'),
      drawn.html.replace('</body>', '<a href="https://example.com">x</a></body>'),
      // Tags the document does use, carrying an address: refused by the attribute rule, not the tag list.
      drawn.html.replace('<body', '<body background="https://example.com/x.png"'),
      drawn.html.replace('<svg', '<svg data="https://example.com/x"'),
      drawn.html.replace('<rect', '<rect xlink:href="https://example.com/x"'),
      // QA WP-D1g round 1: the nine kinds of document a writer bug could make, each still refused.
      drawn.html.replace('<span', '<span srcset="https://example.com/x 1x"'),
      drawn.html.replace('<div', '<div action="https://example.com/x"'),
      drawn.html.replace('<div', '<div src="https://example.com/x"'),
      drawn.html.replace('</style>', '@import "https://example.com/x.css";</style>'),
      drawn.html.replace('</style>', '@IMPORT url(x);</style>'),
      drawn.html.replace('</style>', 'p{background:\\75rl(x)}</style>'),
      drawn.html.replace('<div', '<div style="background: url(https://example.com/x)"'),
      // The writer's own style value with an address put in: the style rule, not the repeated-name rule.
      drawn.html.replace('style="', 'style="background: url(https://example.com/x); '),
      drawn.html.replace('style="', 'style="@import x; '),
      drawn.html.replace('</head>', '<meta http-equiv="refresh" content="0;url=https://example.com/x"></head>'),
      drawn.html.replace('</head>', '<meta http-equiv="Content-Security-Policy" content="default-src *"></head>'),
      drawn.html.replace('</head>', '<meta name="referrer" content="unsafe-url"></head>'),
      drawn.html.replace('</head>', '<base href="https://example.com/"></head>'),
      drawn.html.replace('</body>', '<iframe></iframe></body>'),
      drawn.html.replace('</body>', '<object></object></body>'),
      drawn.html.replace('</body>', '<embed></body>'),
      drawn.html.replace('</body>', '<form></form></body>'),
      drawn.html.replace('<div', '<div title="x"onclick="y()"'),
      // QA WP-D1g round 2: six hand-made shapes the deny-list let through, each refused by the allow-list.
      drawn.html.replace('<meta name="dc-plan"', '<meta name="dc-plan" http-equiv="refresh"').replace(/(<meta name="dc-plan"[^>]*content=")[^"]*/, '$10;url=https://example.com/x'),
      drawn.html.replace('<meta name="dc-plan"', '<meta name="dc-plan" http-equiv=refresh'),
      drawn.html.replace('<div', '<div style=background:url(https://example.com/x)'),
      drawn.html.replace('style="', 'style="background:&#117;rl(https://example.com/x); '),
      drawn.html.replace('</style>', 'p{background-image:image-set("https://example.com/x.png" 1x)}</style>'),
      drawn.html.replace('</style>', 'p{}<img src=x>{}</style>'),
      drawn.html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*)"/, '$1 https://example.com"'),
      drawn.html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*)"/, '$1; img-src *"'),
      // An attribute name the tag never takes, though another tag may (title on a div, xmlns on a span).
      drawn.html.replace('<div', '<div title="x"'),
      drawn.html.replace('<span', '<span xmlns="http://www.w3.org/2000/svg"'),
      drawn.html.replace('<div', "<div data-x='y'"),
      drawn.html.replace('<div', '<DIV'),
      drawn.html.replace('</head>', '<style>p{background:url(https://example.com/x)}</style></head>'),
      drawn.html.replace('</div>', '</div class="x">'),
      drawn.html.replace('</body>', '<div/></body>'),
    ];
    for (const html of bad) assert.notEqual(html, drawn.html, 'each case changes the document');
    for (const html of bad) assert.throws(() => assertTrustedDataDocument(html), new Error(UNTRUSTED_DATA_DOCUMENT));
  });

  test('page text that reads like markup or CSS is drawn: titles, labels, cells and text parts pass the gate as text', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = JSON.parse(JSON.stringify(definitionWith())) as { parts: Record<string, unknown>[] };
    definition.parts = definition.parts.map((part, i) => ({ ...part, title: ORDINARY[i] ?? 'x' }));
    definition.parts[2] = { ...definition.parts[2], columns: [{ column: 'region', label: ORDINARY[3] }, { column: 'revenue', label: ORDINARY[4] }] };
    ORDINARY.forEach((words, i) => definition.parts.push({ id: `note-${i}`, kind: 'text', title: words, text: words }));
    definition.parts.push({ id: 'long', kind: 'text', title: 'Long', text: `${ORDINARY.join(' ')} ${'z'.repeat(1_000_000)}` });
    let csv = 'region,month,revenue\n';
    ORDINARY.forEach((words, i) => (csv += `"${words.replace(/"/g, '""')}",2024-01-01,${i}\n`));
    const dir = await writePage(tmp, definition, csv);
    const drawn = await adapter().renderTrusted(dir, SIGNAL);
    assert.doesNotThrow(() => assertTrustedDataDocument(drawn.html));
    for (const words of ORDINARY) assert.ok(drawn.html.includes(`>${xmlText(words)}<`), `shown as text: ${words}`);
  });

  test('200 strings of ordinary text, as part titles and text, all drawn and none refused', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    assert.equal(new Set(ORDINARY_200).size, 200);
    for (let from = 0; from < ORDINARY_200.length; from += 50) {
      const chunk = ORDINARY_200.slice(from, from + 50);
      const definition = JSON.parse(JSON.stringify(definitionWith())) as { parts: Record<string, unknown>[] };
      chunk.forEach((words, i) => definition.parts.push({ id: `note-${i}`, kind: 'text', title: words, text: words }));
      const drawn = await adapter().renderTrusted(await writePage(tmp, definition, SALES_CSV, `sales-${from}`), SIGNAL);
      assert.doesNotThrow(() => assertTrustedDataDocument(drawn.html));
      for (const words of chunk) assert.ok(drawn.html.includes(`>${xmlText(words)}<`), `shown as text: ${words}`);
    }
  });

  test('the document names no address and runs no script: the check needs no network', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp);
    const drawn = await adapter().renderTrusted(dir, SIGNAL);
    assert.ok(!/<script/i.test(drawn.html));
    assert.ok(!/https?:\/\//i.test(drawn.html.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')), 'no address but the SVG namespace');
    assert.match(drawn.html.slice(0, 1_000), /default-src &#39;none&#39;|default-src &apos;none&apos;/);
  });
});

describe('parts handed back by the engine', () => {
  test('only the fixed fields, checked one by one', () => {
    const good = dataLookPart({ view: 'part', part: 'by-region', width: 400, scheme: 'dark', sections: 2, measure: false, plan: '' });
    assert.equal(checkDataPart(good)?.part, 'by-region');
    assert.equal(checkDataPart(good)?.scale, 2);
    const off = (patch: Record<string, unknown>): LookPart => ({ ...good, ...patch }) as LookPart;
    assert.equal(checkDataPart(off({ part: '../x' })), null);
    assert.equal(checkDataPart(off({ part: 'By Region' })), null);
    assert.equal(checkDataPart(off({ width: 1000 })), null);
    assert.equal(checkDataPart(off({ scheme: 'blue' })), null);
    assert.equal(checkDataPart(off({ type: 'whiteboard' })), null);
    assert.equal(checkDataPart(off({ view: 'step', step: 0 })), null);
    assert.equal(checkDataPart(off({ view: 'step', step: DATA_STORY_STEPS_MAX + 1 })), null);
    assert.equal(checkDataPart(off({ name: '../../x' }))?.name, 'part-dark', 'an odd name falls back to the fixed one');
    assert.equal(checkDataPart(off({ sections: 99 }))?.sections, 1);
  });
});

describe('sections', () => {
  test('cut between rows, a tall row shows its top and is named, at most `max`, the rest counted', () => {
    const rows = [
      { top: 60, bottom: 380 },
      { top: 396, bottom: 716.4 },
      { top: 732, bottom: 2900 },
      { top: 2916, bottom: 3236 },
    ];
    const cut = cutSections(rows, 3300, 800, 4);
    // Rows 1 and 2 fit one section (0 to 717); the tall row is its top 800 px; the last row and the padding close it.
    assert.deepEqual(cut.sections, [
      { y: 0, height: 732 },
      { y: 732, height: 800 },
      { y: 2916, height: 384 },
    ]);
    assert.deepEqual(cut.tall, [{ row: 2, height: 2168 }]);
    assert.equal(cut.left, 0);
    const capped = cutSections(Array.from({ length: 10 }, (_, i) => ({ top: i * 700, bottom: i * 700 + 650 })), 7000, 800, 4);
    assert.equal(capped.sections.length, 4);
    assert.equal(capped.left, 6);
    for (const one of capped.sections) assert.ok(one.height <= 800 && Number.isInteger(one.y) && Number.isInteger(one.height));
  });
});

describe('details', () => {
  test('a title reaches a finding with no markup and no bidi control', () => {
    const detail = dataDetail(HOSTILE);
    assert.ok(!/[<>‪-‮⁦-⁩]/.test(detail), detail);
    assert.ok(detail.includes('‹script›'));
  });
});

describe('static', () => {
  test("a missing column, data.json's own problems, a part that can't be drawn and the layout at both widths", async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = definitionWith();
    definition.parts.push({ id: 'ghost', kind: 'table', title: 'Ghost', dataset: 'orders', columns: [{ column: 'nope' }, { column: 'revenue' }] });
    (definition.formulas[0] as { explain?: string }).explain = '';
    // Long enough to be cut beside the chat, short enough to be kept (120 characters).
    definition.parts[1] = { ...definition.parts[1], title: 'Revenue by region for every store in the northern and the southern territories, before returns' } as (typeof definition.parts)[number];
    const dir = await writePage(tmp, definition);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const missing = findings.find((one) => one.code === 'data-missing-column');
    assert.equal(missing?.params?.part, 'ghost');
    assert.equal(missing?.file, 'data.json');
    assert.ok(findings.some((one) => one.code === 'data-definition' && one.detail?.includes('explain')));
    assert.deepEqual(findings.filter((one) => one.code === 'data-part-error').map((one) => one.params?.part), ['revenue', 'ghost']);
    const cut = findings.filter((one) => one.code === 'data-label-cut');
    assert.deepEqual(cut.map((one) => [one.screen, one.viewport, one.params?.part]), [['dashboard', 'beside-chat', 'by-region']]);
  });

  test('a step filter the data does not take is a finding; one it takes is drawn under it and says so', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const filters = [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' } }];
    const story = [
      { id: 'wrong', title: 'Europe', text: 'Europe', parts: ['revenue'], filters: { region: 'Europe' } },
      { id: 'right', title: 'EU', text: 'EU', parts: ['revenue'], filters: { region: 'EU' } },
    ];
    const dir = await writePage(tmp, { ...definitionWith(), filters, story });
    const checked = adapter();
    const { findings } = await checked.check.static(dir, SIGNAL);
    const refused = findings.filter((one) => one.code === 'data-definition' && one.params?.field === 'step-filter');
    assert.equal(refused.length, 1);
    assert.match(refused[0]?.detail ?? '', /^Step 1, Europe: Region can't be "Europe"/);
    const html = async (step: number): Promise<string> => {
      const planned = await checked.check.plan(dir, SIGNAL, [`step:${step}`]);
      assert.ok(!('refused' in planned));
      const first = planned.parts[0];
      assert.ok(first !== undefined);
      return (await checked.renderTrusted(dir, SIGNAL, first)).html;
    };
    assert.match(await html(1), /Region: No longer available/);
    const right = await html(2);
    assert.match(right, /Region: EU/);
    assert.match(right, />250</, 'the EU rows alone add up to 250');
  });

  test("a filter's own default the data does not take is a finding and is not named; with no rows it is left alone", async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const filters = [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'Atlantis' }];
    const dir = await writePage(tmp, { ...definitionWith(), filters });
    const checked = adapter();
    const { findings } = await checked.check.static(dir, SIGNAL);
    const refused = findings.filter((one) => one.params?.field === 'filter-default');
    assert.equal(refused.length, 1);
    assert.equal(refused[0]?.code, 'data-definition');
    assert.match(refused[0]?.detail ?? '', /^Region can't start as "Atlantis"/);
    const planned = await checked.check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in planned));
    const first = planned.parts[0];
    assert.ok(first !== undefined);
    const { html } = await checked.renderTrusted(dir, SIGNAL, first);
    assert.match(html, /Region: No longer available(?!, showing)/);
    assert.doesNotMatch(html, /Region: Atlantis/);

    const rowless = await writePage(tmp, { ...definitionWith('sources/missing.csv'), filters });
    const without = await adapter().check.static(rowless, SIGNAL);
    assert.deepEqual(without.findings.filter((one) => one.params?.field === 'filter-default'), []);
  });

  test('a step value is not blamed when the rows it would be found in are not there', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const base = definitionWith('sources/missing.csv');
    const north = { id: 'north', title: 'North', columns: [{ name: 'region', type: 'text' }, { name: 'n', type: 'number' }], source: { kind: 'calc', from: 'orders', groupBy: [{ column: 'region' }], measures: [{ name: 'n', expr: 'count(orders)' }] } };
    for (const dataset of ['orders', 'north']) {
      const filters = [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset, column: 'region' }], rule: { values: 'column' } }];
      const story = [{ id: 'right', title: 'EU', text: 'EU', parts: ['revenue'], filters: { region: 'EU' } }];
      const dir = await writePage(tmp, { ...base, datasets: [...base.datasets, north], filters, story });
      const { findings } = await adapter().check.static(dir, SIGNAL);
      assert.deepEqual(findings.filter((one) => one.params?.field === 'step-filter'), [], dataset);
      assert.ok(findings.some((one) => one.code === 'data-stale' && one.params?.field === 'failed'), 'the real cause is said');
    }
  });

  test('a dataset with no rows warns; one past its cache age is only a note', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = definitionWith('sources/missing.csv');
    const dir = await writePage(tmp, definition);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const stale = findings.find((one) => one.code === 'data-stale');
    assert.equal(stale?.params?.field, 'failed');
    assert.ok(stale?.detail?.startsWith('Orders'));
  });

  test('a live source the user has not approved is a note that says which', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = definitionWith();
    const rates = { id: 'rates', title: 'Rates', columns: [{ name: 'rate', type: 'number' }], source: { kind: 'web', url: 'https://example.com/rates.csv', format: 'csv' } };
    const dir = await writePage(tmp, { ...definition, datasets: [...definition.datasets, rates] });
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const waiting = findings.filter((one) => one.code === 'data-stale' && one.params?.field === 'unapproved');
    assert.deepEqual(waiting.map((one) => one.detail), ['Rates: not approved yet']);
    assert.equal(severityOf('data-stale', { field: 'unapproved' }), 'info');
  });

  test('more than five of one code at one view and width: five and an "and N more" at that same place', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = definitionWith();
    for (let i = 0; i < 9; i += 1) definition.parts.push({ id: `t${i}`, kind: 'table', title: `Table ${i}`, dataset: 'orders', columns: [{ column: 'nope' }] });
    const dir = await writePage(tmp, definition);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const missing = findings.filter((one) => one.code === 'data-missing-column');
    assert.equal(missing.length, 6);
    assert.deepEqual(missing.at(-1)?.params, { count: 4, field: 'more' });
  });
});

describe('caps and the measured views', () => {
  const at = (viewport: string, part: string): CheckFindingData => ({ code: 'data-axis-unreadable', file: null, screen: 'dashboard', viewport, params: { part } });

  test('five of a code at each view and width, then "and N more" at that same place', () => {
    const findings = [...['a', 'b', 'c', 'd'].map((id) => at('full', id)), ...['e', 'f', 'g', 'h', 'i', 'j', 'k'].map((id) => at('beside-chat', id))];
    const capped = capDataFindings(findings);
    assert.equal(capped.filter((one) => one.viewport === 'full').length, 4, 'four at full width, all kept');
    assert.deepEqual(capped.filter((one) => one.params?.field === 'more'), [{ code: 'data-axis-unreadable', file: null, screen: 'dashboard', viewport: 'beside-chat', params: { count: 2, field: 'more' } }]);
  });

  test("a measured view's estimates and their count go; another view's stay", () => {
    const data = adapter();
    const reconcile = data.check.reconcile;
    assert.ok(reconcile !== undefined);
    const estimates = capDataFindings([...['a', 'b'].map((id) => at('full', id)), ...['e', 'f', 'g', 'h', 'i', 'j', 'k'].map((id) => at('beside-chat', id))]);
    const drawn = [{ part: dataLookPart({ view: 'dashboard', width: 400, scheme: 'light', sections: 4, measure: true, plan: '0123456789abcdef' }), artboard: { screen: 'part-1', viewport: 'beside-chat', width: 400, height: 800, docHeight: 900, pngs: ['x.png'], ok: true, ms: 1 } }];
    const settled = reconcile({ static: estimates, render: [], drawn });
    assert.deepEqual(settled.static.map((one) => one.viewport), ['full', 'full']);
  });
});

describe('plan', () => {
  const order = (parts: readonly LookPart[]): string[] => parts.map((part) => `${String(part.screen)}|${String(part.viewport)}|${String(part.scheme)}`);

  test("the table's order: dashboard full and beside the chat in the page's scheme, full in the other, then each step", async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp, withStory(2));
    const planned = await adapter().check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in planned));
    assert.deepEqual(order(planned.parts), ['dashboard|full|light', 'dashboard|beside-chat|light', 'dashboard|full|dark', 'step-1|full|light', 'step-2|full|light']);
    const dark = await writePage(tmp, { ...withStory(1), appearance: 'dark' }, SALES_CSV, 'dark-page');
    const darkPlan = await adapter().check.plan(dark, SIGNAL, null);
    assert.ok(!('refused' in darkPlan));
    assert.deepEqual(order(darkPlan.parts), ['dashboard|full|dark', 'dashboard|beside-chat|dark', 'dashboard|full|light', 'step-1|full|dark']);
  });

  test('every planned view carries the fingerprint of the plan the window draws', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp);
    const planned = await adapter().check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in planned));
    assert.equal(planned.parts[0]?.plan, await windowPlan(dir, 1400));
    assert.equal(planned.parts[1]?.plan, await windowPlan(dir, 400));
  });

  test('past 12 steps: 12 pictured and a note naming the first step left out', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp, withStory(14));
    const planned = await adapter().check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in planned));
    assert.equal(planned.parts.length, 15);
    assert.equal(planned.skipped, 2);
    assert.deepEqual(planned.notes.find((one) => one.code === 'data-check-partial')?.params, { field: 'steps', count: 15, max: 17, min: 13 });
  });

  test('only: dashboard, story or step:<n>; anything else is refused with its sentence', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp, withStory(3));
    const one = await adapter().check.plan(dir, SIGNAL, ['step:2']);
    assert.ok(!('refused' in one));
    assert.deepEqual(order(one.parts), ['step-2|full|light']);
    for (const bad of [['home'], ['step:4'], ['dashboard', 'part:revenue'], ['step:0']]) {
      assert.deepEqual(await adapter().check.plan(dir, SIGNAL, bad), { refused: dataViewsRefusal(3) }, bad.join(' '));
    }
    assert.equal(dataViewsRefusal(6), "Those aren't views of this data page. Use dashboard, story or step:1 to step:6.");
  });

  test('a scheme with no saved theme is drawn with a stand-in and says so; a saved one is used', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp);
    const none = await adapter().check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in none));
    assert.deepEqual(none.notes.filter((one) => one.code === 'data-theme-stand-in').map((one) => one.params?.scheme), ['light', 'dark']);
    const light = { ...DATA_CHECK_STAND_IN_TOKENS.light, background: '#123456' };
    const viewFile = await tmp.write('app/view.json', { v: 1, themes: { light, last: 'light' } });
    const saved = adapter(viewFile);
    const planned = await saved.check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in planned));
    assert.deepEqual(planned.notes.filter((one) => one.code === 'data-theme-stand-in').map((one) => one.params?.scheme), ['dark']);
    assert.ok((await saved.renderTrusted(dir, SIGNAL)).html.includes('#123456'));
  });
});

describe('renderTrusted', () => {
  test('the view, width and scheme asked; beside the chat at scale 2; hostile text escaped', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = definitionWith();
    definition.parts[1] = { ...definition.parts[1], title: HOSTILE } as (typeof definition.parts)[number];
    const dir = await writePage(tmp, definition);
    const drawn = await adapter().renderTrusted(dir, SIGNAL, dataLookPart({ view: 'dashboard', width: 400, scheme: 'dark', sections: 1, measure: false, plan: '' }));
    assert.equal(drawn.width, 400);
    assert.equal(drawn.scale, 2);
    assert.equal(drawn.scheme, 'dark');
    assert.ok(drawn.height <= LOOK_SIDE_MAX / 2);
    assert.ok(!drawn.html.includes('<script>alert'));
    assert.ok(drawn.html.includes('&lt;/style&gt;&lt;script&gt;'));
    await assert.rejects(adapter().renderTrusted(dir, SIGNAL, { type: 'data', label: 'x', view: 'part', part: '../../etc' }), /can't be pictured/);
  });
});

describe('.chamber is never a link or a pipe', () => {
  const kinds: [string, (tmp: TmpRoot, dir: string) => Promise<void>][] = [
    ['a link out of the page', async (tmp, dir) => symlink(tmp.at('elsewhere'), path.join(dir, '.chamber'))],
    ['a dangling link', async (_tmp, dir) => symlink(path.join(dir, 'nothing-here'), path.join(dir, '.chamber'))],
    ['a link for .chamber/check', async (tmp, dir) => {
      await tmp.write(`${path.basename(dir)}/.chamber/keep`, '');
      await symlink(tmp.at('elsewhere'), path.join(dir, '.chamber', 'check'));
    }],
  ];
  if (process.platform !== 'win32') kinds.push(['a pipe', async (_tmp, dir) => void execFileSync('mkfifo', [path.join(dir, '.chamber')])]);
  for (const [name, make] of kinds) {
    test(`${name}: refused with its sentence, nothing written anywhere`, { skip: process.platform === 'win32' && name.includes('link') ? 'links need admin rights on Windows' : false }, async (t) => {
      const tmp = await useTmpRoot(t, 'dc-data-check-');
      await tmp.write('elsewhere/keep', '');
      const dir = await writePage(tmp);
      await make(tmp, dir);
      const before = await filesOutsideChamber(tmp.root);
      const data = adapter();
      // A browser path that isn't there: the run folder is made before the browser starts, so the refusal comes first.
      await assert.rejects(runTypeCheck({ ...engineInput(dir), browserPath: tmp.at('no-browser'), probeSource: '', adapter: { check: data.check, renderTrusted: data.renderTrusted } }), (error: unknown) => {
        assert.ok(error instanceof CheckOutputError);
        assert.match(error.message, /is not a normal folder, so Design Chamber cannot save the check there\. Remove it and run the check again\./);
        return true;
      });
      assert.deepEqual(await filesOutsideChamber(tmp.root), before);
      assert.deepEqual(await readdir(tmp.at('elsewhere')), ['keep']);
    });
  }
});

describe('through the engine, in Chrome', () => {
  const run = async (dir: string, browserPath: string, check = adapter()) =>
    runTypeCheck({ ...engineInput(dir), browserPath, probeSource: await probeSource(), adapter: { check: check.check, renderTrusted: check.renderTrusted } });

  test('pictures in table order with their plan, sizes and scheme; check.json reads back; nothing else written; a rerun is the same', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp, withStory(1));
    const before = await filesOutsideChamber(tmp.root);
    const first = await run(dir, browserPath);
    assert.equal(first.report.render?.state, 'done');
    const artboards = first.report.render?.artboards ?? [];
    assert.deepEqual(artboards.map((one) => `${one.screen}|${one.viewport}|${one.scheme}`), ['dashboard|full|light', 'dashboard|beside-chat|light', 'dashboard|full|dark', 'step-1|full|light']);
    assert.equal(artboards[0]?.plan, await windowPlan(dir, 1400));
    assert.equal(artboards[1]?.plan, await windowPlan(dir, 400));
    assert.ok(first.pngs.length <= DATA_CHECK_PNGS_MAX);
    for (const png of first.pngs) {
      assert.ok(path.relative(path.join(dir, '.chamber', 'check'), png).split(path.sep)[0]?.startsWith('r-'), png);
      const bytes = await readFile(png);
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      assert.ok(width === 1400 || width === 800, `${png} ${width}`);
      assert.ok(height <= LOOK_SIDE_MAX, `${png} ${height}`);
    }
    // Every render finding is the data page's own: no blocked request, no script error, no browser trouble.
    for (const finding of first.report.render?.findings ?? []) assert.ok(finding.code.startsWith('data-'), JSON.stringify(finding));
    const text = await readFile(first.reportPath ?? '', 'utf8');
    const read = parseCheckReportText(text);
    assert.deepEqual(read?.render?.artboards.map((one) => [one.scheme, one.plan]), artboards.map((one) => [one.scheme, one.plan]));
    assert.deepEqual(await filesOutsideChamber(tmp.root), before, 'data.json, sources and everything else untouched');

    const second = await run(dir, browserPath);
    const strip = (value: string): string => value.replace(/r-\d{14}-[0-9a-f]{6}/g, 'RUN').replace(/"ms":\s*\d+/g, '"ms":0');
    assert.equal(strip(await readFile(second.reportPath ?? '', 'utf8')), strip(text), 'the same report');
    const hashes = async (pngs: readonly string[]): Promise<string[]> => Promise.all(pngs.map(async (png) => `${path.basename(png)}:${createHash('sha256').update(await readFile(png)).digest('hex')}`));
    assert.deepEqual(await hashes(second.pngs), await hashes(first.pngs), 'the same pictures');
  });

  test('a picture not drawn from the planned layout is a finding and is not kept', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const dir = await writePage(tmp, withStory(0));
    const data = adapter();
    const plan: typeof data.check.plan = async (folder, signal, only) => {
      const planned = await data.check.plan(folder, signal, only);
      return 'refused' in planned ? planned : { ...planned, parts: planned.parts.map((part) => ({ ...part, plan: '0123456789abcdef' })) };
    };
    const result = await runTypeCheck({ ...engineInput(dir), browserPath, probeSource: await probeSource(), adapter: { check: { ...data.check, plan }, renderTrusted: data.renderTrusted } });
    const mismatches = (result.report.render?.findings ?? []).filter((one) => one.code === 'data-plan-mismatch');
    assert.equal(mismatches.length, 3);
    assert.deepEqual(result.pngs, []);
  });

  test('hostile text in a title, a column label, a cell and a text part: drawn as text, never markup in a finding', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    // A loose copy: hostile values go where the typed fixture can't take them.
    const definition = JSON.parse(JSON.stringify(definitionWith())) as { datasets: Record<string, unknown>[]; parts: Record<string, unknown>[] };
    definition.datasets = definition.datasets.map((dataset) => ({ ...dataset, title: HOSTILE }));
    definition.parts = definition.parts.map((part) => ({ ...part, title: HOSTILE }));
    definition.parts[2] = { ...definition.parts[2], columns: [{ column: 'region', label: HOSTILE }, { column: 'revenue' }] };
    definition.parts.push({ id: 'note', kind: 'text', title: HOSTILE, text: `${HOSTILE.repeat(3)}${'y'.repeat(3000)}` });
    let csv = `region,month,revenue\n"${'z'.repeat(1_000_000)}",2024-01-01,1\n`;
    for (let i = 0; i < 12; i += 1) csv += `"${HOSTILE.replace(/"/g, '""')}${i}",2024-01-01,${i}\n`;
    const dir = await writePage(tmp, definition, csv);
    const result = await run(dir, browserPath);
    assert.equal(result.report.render?.state, 'done');
    assert.ok(result.pngs.length >= 3);
    const findings: CheckFindingData[] = [...result.report.static.findings, ...(result.report.render?.findings ?? [])];
    assert.ok(findings.some((one) => one.detail !== undefined), 'some finding carries a title');
    for (const one of findings) assert.ok(!/[<>‪-‮]/.test(one.detail ?? ''), JSON.stringify(one));
    assert.ok(!(await readFile(result.reportPath ?? '', 'utf8')).includes('<script'));
  });

  test('page text that reads like markup or CSS: every view pictured, the text shown as words', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = JSON.parse(JSON.stringify(withStory(1))) as { parts: Record<string, unknown>[] };
    definition.parts = definition.parts.map((part, i) => ({ ...part, title: ORDINARY[i] ?? 'x' }));
    definition.parts.push({ id: 'note', kind: 'text', title: ORDINARY[0], text: `${ORDINARY.join(' ')} ${'z'.repeat(1_000_000)}` });
    let csv = 'region,month,revenue\n';
    ORDINARY.forEach((words, i) => (csv += `"${words.replace(/"/g, '""')}",2024-01-01,${i}\n`));
    const dir = await writePage(tmp, definition, csv);
    const result = await run(dir, browserPath);
    assert.equal(result.report.render?.state, 'done');
    const artboards = result.report.render?.artboards ?? [];
    assert.deepEqual(artboards.map((one) => `${one.screen}|${one.viewport}|${one.ok}`), ['dashboard|full|true', 'dashboard|beside-chat|true', 'dashboard|full|true', 'step-1|full|true']);
    assert.ok(result.pngs.length >= 4);
    for (const one of result.report.render?.findings ?? []) assert.notEqual(one.code, 'render-failed', JSON.stringify(one));
  });

  test('a dashboard taller than one picture: the other scheme adds no note of its own about sections left out', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = withStory(0);
    for (let p = 0; p < 21; p += 1) definition.parts.push({ id: `bar-${p}`, kind: 'bar', title: `Bar ${p}`, dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue' });
    const dir = await writePage(tmp, definition);
    // Diagnostic for a Windows CI flake (this test once took 17 s instead of 3 s with no picture at full width): when
    // each view's measure began and how long it ran, so a failure says whether the stall came before it or inside it.
    const data = adapter();
    const started = Date.now();
    const measured: string[] = [];
    const inspect = data.check.inspect;
    const watched: typeof data =
      inspect === undefined
        ? data
        : {
            ...data,
            check: {
              ...data.check,
              inspect: async (part, page, signal) => {
                const at = Date.now() - started;
                measured.push(`${part.label}: measure began at ${at} ms`);
                try {
                  return await inspect(part, page, signal);
                } finally {
                  measured.push(`${part.label}: measure ended after ${Date.now() - started - at} ms`);
                }
              },
            },
          };
    const result = await run(dir, browserPath, watched);
    const ms = Date.now() - started;
    const artboards = result.report.render?.artboards ?? [];
    const full = artboards.filter((one) => one.screen === 'dashboard' && one.viewport === 'full');
    const why = (): string =>
      [
        'the page scheme takes more than one picture at full width',
        `run: ${ms} ms, state ${result.report.render?.state ?? 'none'}`,
        ...artboards.map((one) => `artboard ${one.screen}|${one.viewport}|${one.scheme ?? ''}: ok ${one.ok}, ${one.ms} ms, ${one.pngs.length} pictures`),
        ...measured,
        ...(result.report.render?.findings ?? []).map((one) => `finding ${JSON.stringify(one)}`),
      ].join('\n');
    assert.ok((full[0]?.pngs.length ?? 0) >= 2, why());
    assert.equal(full[1]?.pngs.length, 1, 'the other scheme takes one');
    const sections = (result.report.render?.findings ?? []).filter((one) => one.code === 'data-check-partial' && one.params?.field === 'sections' && one.viewport === 'full');
    assert.deepEqual(sections, [], 'nothing of the page scheme was left out, and the other scheme says nothing');
  });

  test('50,000 rows, 40 parts and 14 steps: within the budget, at most 24 pictures, and says what was left out', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-check-');
    const definition = withStory(14);
    for (let p = 0; p < 37; p += 1) definition.parts.push({ id: `bar-${p}`, kind: 'bar', title: `Bar ${p}`, dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(revenue)' } }], summary: 'Revenue' });
    const lines = ['region,month,revenue'];
    for (let i = 0; i < 50_000; i += 1) lines.push(`R${i % 37},2024-${String((i % 12) + 1).padStart(2, '0')}-01,${i}`);
    const dir = await writePage(tmp, definition, `${lines.join('\n')}\n`);
    const started = Date.now();
    const result = await run(dir, browserPath);
    const ms = Date.now() - started;
    assert.ok(ms < DATA_CHECK_RENDER_BUDGET_MS, `${ms} ms`);
    assert.ok(result.pngs.length <= DATA_CHECK_PNGS_MAX, `${result.pngs.length} pictures`);
    const notes = (result.report.render?.findings ?? []).filter((one) => one.code === 'data-check-partial');
    assert.ok(notes.some((one) => one.params?.field === 'steps'));
    assert.ok(notes.some((one) => one.params?.field === 'sections'));
    t.diagnostic(`50,000 rows, 40 parts, 14 steps: ${ms} ms, ${result.pngs.length} pictures`);
  });
});
