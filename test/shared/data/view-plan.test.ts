// The one layout plan for a data page (documentation/specs/phase-4-data-technical.md AD-D24, §17 view-plan row): the
// window's DOM view and the check's script-free HTML both draw `planDataView`'s plan and nothing else. Pure: no DOM,
// no files. Widths are the surfaces the spec names: page 1400, a two-column middle at 800, beside the chat 400, the
// rail at 320 and 480, the phone at 390.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PartResult } from '../../../src/shared/api.ts';
import {
  dashboardIsEmpty,
  DATA_VIEW_MEDIUM_MIN,
  DATA_VIEW_METRICS,
  DATA_VIEW_PAIR_MIN,
  DATA_VIEW_WIDE_MIN,
  DATA_VIEW_WIDTH_MAX,
  DATA_VIEW_WIDTH_MIN,
  planDataView,
  planEquals,
  planFingerprint,
  type PlanDataViewInput,
  type ViewPlan,
} from '../../../src/shared/data/view-plan.ts';
import { DATA_FILTERS_MAX, DATA_LABEL_MAX, DATA_PART_REF_PATTERN, DATA_PARTS_MAX, DATA_SUMMARY_MAX } from '../../../src/shared/limits.ts';

const ASOF = '2026-12-20T09:30:00.000Z';

const DEFINITION = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'orders', title: 'Orders', columns: [], source: { kind: 'file', path: 'sources/orders.csv' } }],
  filters: [
    { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'EU' },
    { id: 'plan', label: 'Plan', kind: 'multi', target: [{ dataset: 'orders', column: 'plan' }], rule: { values: 'column' } },
  ],
  parts: [
    { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'rev' } },
    { id: 'orders-count', kind: 'number', title: 'Orders', value: { formula: 'n' }, sparkline: { dataset: 'orders', x: { column: 'day' }, y: { expr: 'count()' } } },
    { id: 'by-week', kind: 'line', title: 'Revenue by week', dataset: 'orders', x: { column: 'day', bucket: 'week' }, y: [{ measure: { formula: 'rev' } }], summary: 'Revenue rose through the quarter.' },
    { id: 'region-pick', kind: 'filter', filter: 'region' },
    { id: 'top', kind: 'table', title: 'Top customers', dataset: 'orders', columns: [{ column: 'name' }] },
    { id: 'intro', kind: 'text', style: 'body', text: 'Sales for the last quarter.\nNumbers are in euros.' },
  ],
};

const ok = (part: string, extra: Partial<PartResult> = {}): PartResult => ({ part, state: 'ok', message: null, asOf: ASOF, stale: false, data: null, ...extra });
/** A table result of `count` one-cell rows (the shape WP-D1b settled in result.ts). */
const tableRows = (count: number): PartResult['data'] => ({
  kind: 'table',
  part: 'top',
  title: 'Top',
  dataset: 'orders',
  editable: false,
  columns: [{ name: 'x', format: { type: 'text' } }],
  rows: Array.from({ length: count }, (_, n) => ({ id: `#${n}`, cells: ['x'] })),
});
const RESULTS: PartResult[] = [
  ok('revenue'),
  ok('orders-count'),
  ok('by-week', { stale: true }),
  ok('top', { data: tableRows(4) }),
  ok('intro'),
];

const input = (over: Partial<PlanDataViewInput> = {}): PlanDataViewInput => ({
  slug: 'sales-q4',
  title: 'Sales Q4',
  definition: DEFINITION,
  results: RESULTS,
  width: 1400,
  locale: 'en-GB',
  timeZone: 'UTC',
  ...over,
});

const part = (plan: ViewPlan, id: string) => {
  const found = plan.parts.find((entry) => entry.id === id);
  assert.ok(found, `part ${id} in the plan`);
  return found;
};

/** Every box finite, positive and inside the plan's own width; rows in order and parts inside their row. */
const assertSound = (plan: ViewPlan): void => {
  assert.ok(Number.isFinite(plan.width) && plan.width >= DATA_VIEW_WIDTH_MIN && plan.width <= DATA_VIEW_WIDTH_MAX, `width ${plan.width}`);
  assert.ok(Number.isFinite(plan.height) && plan.height >= 0, `height ${plan.height}`);
  assert.ok(plan.parts.length <= DATA_PARTS_MAX);
  for (const entry of plan.parts) {
    const { x, y, width, height } = entry.box;
    for (const value of [x, y, width, height, entry.scene.width, entry.scene.height]) assert.ok(Number.isFinite(value), `${entry.id} finite`);
    assert.ok(width > 0 && height > 0, `${entry.id} has a size`);
    assert.ok(x >= 0 && x + width <= plan.width + 0.01, `${entry.id} inside the width: ${x} + ${width} > ${plan.width}`);
    assert.ok(y >= 0 && y + height <= plan.height + 0.01, `${entry.id} inside the height`);
    assert.ok(entry.scene.width >= 0 && entry.scene.width <= width && entry.scene.height >= 0 && entry.scene.height <= height, `${entry.id} scene inside its box`);
    assert.ok(entry.span >= 1 && entry.col >= 0 && entry.col + entry.span <= plan.tracks, `${entry.id} in the tracks`);
    assert.ok(entry.ref === null || DATA_PART_REF_PATTERN.test(entry.ref), `${entry.id} ref ${entry.ref}`);
    const row = plan.rows[entry.row];
    assert.ok(row && row.parts.includes(entry.id), `${entry.id} listed in its row`);
    assert.equal(entry.box.y, row.y);
    assert.equal(entry.box.height, row.height);
  }
  let y = -Infinity;
  for (const row of plan.rows) {
    assert.ok(row.y > y);
    y = row.y;
  }
};

describe('the grid at each surface', () => {
  // width, columns, tracks, then the visual rows as part ids.
  const TABLE: [number, 1 | 2 | 4, number, string[][]][] = [
    [1400, 4, 4, [['revenue', 'orders-count', 'by-week'], ['top', 'intro']]],
    [1100, 4, 4, [['revenue', 'orders-count', 'by-week'], ['top', 'intro']]],
    [1099, 2, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [800, 2, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [700, 2, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [699, 1, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [480, 1, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [400, 1, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [390, 1, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [360, 1, 2, [['revenue', 'orders-count'], ['by-week'], ['top'], ['intro']]],
    [359, 1, 1, [['revenue'], ['orders-count'], ['by-week'], ['top'], ['intro']]],
    [320, 1, 1, [['revenue'], ['orders-count'], ['by-week'], ['top'], ['intro']]],
  ];
  for (const [width, columns, tracks, rows] of TABLE) {
    test(`${width} px: ${columns} column(s) on ${tracks} track(s)`, () => {
      const plan = planDataView(input({ width }));
      assert.equal(plan.width, width);
      assert.equal(plan.columns, columns);
      assert.equal(plan.tracks, tracks);
      assert.equal(plan.density, width >= DATA_VIEW_MEDIUM_MIN ? 'wide' : 'narrow');
      assert.deepEqual(plan.rows.map((row) => row.parts), rows);
      assertSound(plan);
    });
  }

  test('the breakpoints are the spec’s: 4 at 1100 and up, 2 from 700, numbers paired from 360', () => {
    assert.equal(DATA_VIEW_WIDE_MIN, 1100);
    assert.equal(DATA_VIEW_MEDIUM_MIN, 700);
    assert.equal(DATA_VIEW_PAIR_MIN, 360);
  });

  test('at 1400 numbers span 1 and other parts 2 by default; boxes share the row height', () => {
    const plan = planDataView(input());
    assert.deepEqual(plan.parts.map((entry) => [entry.id, entry.col, entry.span]), [
      ['revenue', 0, 1],
      ['orders-count', 1, 1],
      ['by-week', 2, 2],
      ['top', 0, 2],
      ['intro', 2, 2],
    ]);
    const [revenue, count, week] = [part(plan, 'revenue'), part(plan, 'orders-count'), part(plan, 'by-week')];
    assert.equal(revenue.box.height, week.box.height);
    assert.equal(revenue.box.width, count.box.width);
    assert.ok(Math.abs(week.box.width - (revenue.box.width * 2 + plan.gap)) < 0.02);
    assert.ok(Math.abs(week.box.x + week.box.width - (plan.width - plan.padding)) < 0.02, 'the row fills the width');
  });

  test('in one column every part but a paired number takes the full width', () => {
    for (const width of [320, 390, 400, 480]) {
      const plan = planDataView(input({ width }));
      const inner = plan.width - plan.padding * 2;
      for (const entry of plan.parts) {
        if (entry.kind === 'number' && plan.tracks === 2) assert.ok(entry.box.width < inner / 2 + 0.01, `${width} ${entry.id}`);
        else assert.ok(Math.abs(entry.box.width - inner) < 0.02, `${width} ${entry.id}`);
      }
    }
  });

  test('the agent’s layout rows and spans are kept, clamped to the columns, and a row that overflows wraps', () => {
    const definition = {
      ...DEFINITION,
      layout: {
        rows: [
          { parts: [{ part: 'by-week', span: 3 }, { part: 'revenue', span: 1 }] },
          { parts: [{ part: 'top', span: 4 }, { part: 'orders-count', span: 4 }] },
          { parts: [{ part: 'intro', span: 9 }] },
        ],
      },
    };
    const wide = planDataView(input({ definition }));
    assert.deepEqual(wide.rows.map((row) => row.parts), [['by-week', 'revenue'], ['top'], ['orders-count'], ['intro']]);
    assert.deepEqual(wide.parts.map((entry) => entry.span), [3, 1, 4, 4, 4]);
    assert.deepEqual(wide.rows.map((row) => row.source), [0, 1, 1, 2]);
    const middle = planDataView(input({ definition, width: 800 }));
    assert.deepEqual(middle.parts.map((entry) => entry.span), [2, 1, 2, 2, 2]);
    assert.deepEqual(middle.rows.map((row) => row.parts), [['by-week'], ['revenue'], ['top'], ['orders-count'], ['intro']]);
  });

  test('parts the layout leaves out follow it in their own order; unknown and repeated layout entries are skipped', () => {
    const definition = { ...DEFINITION, layout: { rows: [{ parts: [{ part: 'top', span: 2 }, { part: 'nope', span: 2 }, { part: 'top', span: 2 }] }] } };
    const plan = planDataView(input({ definition }));
    assert.deepEqual(plan.parts.map((entry) => entry.id), ['top', 'revenue', 'orders-count', 'by-week', 'intro']);
  });

  test('a hidden part takes no box and is counted', () => {
    const definition = { ...DEFINITION, parts: DEFINITION.parts.map((entry) => (entry.id === 'top' ? { ...entry, hidden: true } : entry)) };
    const plan = planDataView(input({ definition }));
    assert.equal(plan.parts.some((entry) => entry.id === 'top'), false);
    assert.equal(plan.omitted.hidden, 1);
  });

  test('a number with a sparkline and a longer text are taller; a table is as tall as its rows, from 3 to 12', () => {
    const plan = planDataView(input({ width: 320 }));
    assert.ok(part(plan, 'orders-count').box.height > part(plan, 'revenue').box.height);
    const few = part(plan, 'top').box.height;
    const many = part(planDataView(input({ width: 320, results: RESULTS.map((r) => (r.part === 'top' ? ok('top', { data: tableRows(40) }) : r)) })), 'top').box.height;
    const none = part(planDataView(input({ width: 320, results: RESULTS.map((r) => (r.part === 'top' ? ok('top', { data: tableRows(0) }) : r)) })), 'top').box.height;
    const { card, table } = DATA_VIEW_METRICS;
    // The card holds the table's rows (at least `minRows`, at most `rows`) and scrolls inside past them.
    assert.equal(table.rows, 12);
    assert.equal(few, card.padding * 2 + card.title + table.head + 4 * table.row);
    assert.equal(many, card.padding * 2 + card.title + table.head + table.rows * table.row);
    assert.equal(none, card.padding * 2 + card.title + table.head + table.minRows * table.row);
    const longText = { ...DEFINITION, parts: DEFINITION.parts.map((entry) => (entry.id === 'intro' ? { ...entry, text: 'word '.repeat(300) } : entry)) };
    assert.ok(part(planDataView(input({ width: 320, definition: longText })), 'intro').box.height > part(plan, 'intro').box.height);
  });
});

describe('the header', () => {
  test('title, view name, filter chips at their defaults, the as-of line and the Stale chip', () => {
    const plan = planDataView(input());
    assert.equal(plan.header.title, 'Sales Q4');
    assert.equal(plan.header.viewName, 'Dashboard');
    assert.deepEqual(plan.header.filters, [
      { id: 'region', label: 'Region', value: 'EU' },
      { id: 'plan', label: 'Plan', value: 'All' },
    ]);
    assert.equal(plan.header.asOf, 'As of 20 Dec 2026, 09:30');
    assert.equal(plan.header.staleChip, 'Stale');
    assert.equal(part(plan, 'by-week').stale, true);
    assert.equal(part(plan, 'revenue').stale, false);
  });

  test('the page’s as-of is the oldest of its parts’ times, so it never promises newer numbers than a card shows', () => {
    const mixed = RESULTS.map((r) => (r.part === 'by-week' ? { ...r, asOf: '2026-12-18T08:00:00.000Z' } : r.part === 'revenue' ? { ...r, asOf: '2026-12-20T11:15:00.000Z' } : r));
    const plan = planDataView(input({ results: mixed }));
    assert.equal(plan.header.asOf, 'As of 18 Dec 2026, 08:00');
    assert.equal(part(plan, 'by-week').asOf, 'As of 18 Dec 2026, 08:00');
    // Order does not matter: the oldest wins wherever it is in the list.
    assert.equal(planDataView(input({ results: [...mixed].reverse() })).header.asOf, 'As of 18 Dec 2026, 08:00');
  });

  test('no stale part, no chip; no as-of when nothing has loaded', () => {
    const fresh = planDataView(input({ results: RESULTS.map((r) => ({ ...r, stale: false })) }));
    assert.equal(fresh.header.staleChip, null);
    const loading = planDataView(input({ results: null }));
    assert.equal(loading.header.asOf, null);
  });

  test('the as-of line follows the time zone; a bad locale or zone falls back, never throws', () => {
    assert.equal(planDataView(input({ timeZone: 'Asia/Tokyo' })).header.asOf, 'As of 20 Dec 2026, 18:30');
    assert.match(planDataView(input({ locale: 'not a locale!!', timeZone: 'Mars/Base' })).header.asOf ?? '', /^As of .*2026/);
  });

  test('filter parts become header chips, never grid boxes; chips are capped', () => {
    const plan = planDataView(input());
    assert.equal(plan.parts.some((entry) => entry.id === 'region-pick'), false);
    const many = Array.from({ length: DATA_FILTERS_MAX + 10 }, (_, i) => ({ id: `f${i}`, label: `F ${i}`, kind: 'search', target: [], rule: { maxLength: 10 } }));
    assert.equal(planDataView(input({ definition: { ...DEFINITION, filters: many } })).header.filters.length, DATA_FILTERS_MAX);
  });

  test('a multi default lists its values, a long list says how many, a date range reads from and to', () => {
    const filters = [
      { id: 'a', label: 'A', kind: 'multi', target: [], rule: { values: 'column' }, default: ['x', 'y'] },
      { id: 'b', label: 'B', kind: 'multi', target: [], rule: { values: 'column' }, default: ['1', '2', '3', '4'] },
      { id: 'c', label: 'C', kind: 'date-range', target: [], rule: {}, default: { from: '2026-10-01', to: '2026-12-31' } },
      { id: 'd', label: 'D', kind: 'date-range', target: [], rule: {}, default: { from: '2026-10-01' } },
    ];
    const chips = planDataView(input({ definition: { ...DEFINITION, filters } })).header.filters;
    assert.deepEqual(chips.map((chip) => chip.value), ['x, y', '4 selected', '2026-10-01 to 2026-12-31', 'From 2026-10-01']);
  });
});

describe('part states', () => {
  test('no results yet: every part is loading and keeps its shape, but a table, which fits its rows once they come', () => {
    // At 320 every part has its own row, so a row's height is the part's own.
    const loaded = planDataView(input({ width: 320 }));
    const loading = planDataView(input({ width: 320, results: null }));
    const { card, table } = DATA_VIEW_METRICS;
    for (const entry of loading.parts) {
      assert.equal(entry.state, 'loading', entry.id);
      // A loading table holds a full page of rows; its four rows then take a card that fits them (the one part that
      // changes height when its result arrives, with a bar chart that turns to rows).
      if (entry.id === 'top') {
        assert.equal(entry.box.height, card.padding * 2 + card.title + table.head + table.rows * table.row);
        assert.equal(part(loaded, 'top').box.height, card.padding * 2 + card.title + table.head + 4 * table.row);
      } else assert.equal(entry.box.height, part(loaded, entry.id).box.height, `${entry.id} same shape`);
    }
    assert.equal(part(loading, 'revenue').label, 'Revenue, loading.');
  });

  test('each result state carries its message; the service’s message wins over ours', () => {
    const results: PartResult[] = [
      ok('revenue', { state: 'error', message: 'This number can’t be worked out: no column named price.' }),
      ok('orders-count', { state: 'empty', message: null }),
      ok('by-week', { state: 'no-rows', message: null }),
      ok('top', { state: 'too-many', message: null }),
      ok('intro', { state: 'gone', message: null }),
    ];
    const plan = planDataView(input({ results }));
    assert.deepEqual(plan.parts.map((entry) => [entry.state, entry.message]), [
      ['error', 'This number can’t be worked out: no column named price.'],
      ['empty', 'No data yet.'],
      ['no-rows', 'No rows match these filters.'],
      ['too-many', 'Too much to draw here. Ask the agent to group it.'],
      ['gone', 'This part isn’t there any more.'],
    ]);
    assert.equal(part(plan, 'revenue').label, 'Revenue. This number can’t be worked out: no column named price.');
  });

  test('a part with no result in a loaded answer is an error with a way out', () => {
    const plan = planDataView(input({ results: RESULTS.filter((r) => r.part !== 'revenue') }));
    assert.equal(part(plan, 'revenue').state, 'error');
    assert.equal(part(plan, 'revenue').message, 'This part has no result. Refresh the page.');
  });

  test('a state this build does not know reads as an error, a repeated result keeps the first', () => {
    const odd = { ...ok('revenue'), state: 'shiny' } as unknown as PartResult;
    const plan = planDataView(input({ results: [odd, ok('revenue', { state: 'empty' }), ...RESULTS.slice(1)] }));
    assert.equal(part(plan, 'revenue').state, 'error');
  });

  test('the agent text names the kind, the title, the state and the summary', () => {
    const plan = planDataView(input());
    assert.equal(part(plan, 'by-week').agentText, 'Line chart "Revenue by week" (stale). Revenue rose through the quarter.');
    assert.equal(part(plan, 'revenue').agentText, 'Headline number "Revenue".');
    assert.equal(part(plan, 'by-week').label, 'Revenue by week, line chart. Revenue rose through the quarter.');
    assert.equal(part(plan, 'intro').title, '');
    assert.deepEqual(part(plan, 'intro').text, ['Sales for the last quarter.', 'Numbers are in euros.']);
  });

  test('a part kind from a newer build is an inert placeholder that says so', () => {
    const definition = { ...DEFINITION, parts: [...DEFINITION.parts, { id: 'map', kind: 'map', title: 'Where orders come from' }] };
    const plan = planDataView(input({ definition }));
    const map = part(plan, 'map');
    assert.equal(map.kind, 'unknown');
    assert.equal(map.newerKind, 'map');
    assert.equal(map.state, 'unknown');
    assert.equal(map.message, 'This part needs a newer Design Chamber.');
    assert.equal(map.span, 2);
    assert.equal(map.agentText, 'Part "Where orders come from" of kind map, which this build can’t draw.');
  });
});

describe('the page states', () => {
  test('no parts and no sources: the drop or ask message; sources but no parts: the not laid out message', () => {
    const none = planDataView(input({ definition: { schema: 'design-chamber/data@1', datasets: [], parts: [] } }));
    assert.deepEqual(none.empty, { kind: 'no-sources', message: 'No data yet. Drop a CSV, TSV or JSON file here, or ask the agent to connect a source.' });
    assert.equal(none.parts.length, 0);
    assert.equal(none.height, 0);
    const laidOut = planDataView(input({ definition: { ...DEFINITION, parts: [] } }));
    assert.deepEqual(laidOut.empty, { kind: 'no-parts', message: 'The agent hasn’t laid out this page yet.' });
    assert.equal(planDataView(input()).empty, null);
  });

  test('dashboardIsEmpty is the plan’s own rule: no visible part other than a filter', () => {
    const filter = { id: 'pick', kind: 'filter', filter: 'region' };
    const text = { id: 'intro', kind: 'text', text: 'Notes' };
    for (const parts of [[], [filter], [{ ...text, hidden: true }], [filter, { ...text, hidden: true }], undefined, 'no']) assert.equal(dashboardIsEmpty({ ...DEFINITION, parts }), true, JSON.stringify(parts));
    for (const definition of [null, 7, []]) assert.equal(dashboardIsEmpty(definition), true);
    // One part that shows is enough, even one of a kind only a newer build draws.
    for (const parts of [[text], [filter, text], [{ id: 'x', kind: 'from-the-future', title: 'X' }]]) assert.equal(dashboardIsEmpty({ ...DEFINITION, parts }), planDataView(input({ definition: { ...DEFINITION, parts } })).empty !== null, JSON.stringify(parts));
    assert.equal(dashboardIsEmpty({ ...DEFINITION, parts: [text] }), false);
    assert.equal(dashboardIsEmpty(DEFINITION), false);
  });

  test('a definition that is not an object plans as an empty page', () => {
    for (const definition of [null, 7, 'x', [], { parts: 'no' }]) assert.equal(planDataView(input({ definition })).empty?.kind, 'no-sources');
  });
});

describe('other views', () => {
  const story = {
    ...DEFINITION,
    story: [
      { id: 's1', title: 'Where we are', text: 'Revenue is up.', parts: ['revenue', 'by-week'], filters: { region: 'US' } },
      { id: 's2', text: 'The table.', parts: ['top', 'missing'] },
    ],
  };

  test('a story step lays out its one or two parts side by side when wide, stacked when narrow', () => {
    const wide = planDataView(input({ definition: story, view: { kind: 'step', step: 1 } }));
    assert.equal(wide.header.viewName, 'Story, step 1 of 2');
    assert.deepEqual(wide.header.story, { step: 1, of: 2, title: 'Where we are', text: 'Revenue is up.' });
    assert.deepEqual(wide.rows.map((row) => row.parts), [['revenue', 'by-week']]);
    assert.deepEqual(wide.parts.map((entry) => entry.span), [2, 2]);
    assert.deepEqual(wide.header.filters, planDataView(input({ definition: story })).header.filters, 'the dashboard’s chips: the plan doesn’t read a step’s own filters, its callers put them in');
    const narrow = planDataView(input({ definition: story, view: { kind: 'step', step: 1 }, width: 400 }));
    assert.deepEqual(narrow.rows.map((row) => row.parts), [['revenue'], ['by-week']]);
    const second = planDataView(input({ definition: story, view: { kind: 'step', step: 2 } }));
    assert.deepEqual(second.parts.map((entry) => [entry.id, entry.span]), [['top', 4]]);
  });

  test('a step outside the story, or no story: the empty message', () => {
    assert.deepEqual(planDataView(input({ definition: story, view: { kind: 'step', step: 3 } })).empty, { kind: 'no-step', message: 'That step isn’t in the story.' });
    assert.deepEqual(planDataView(input({ view: { kind: 'step', step: 1 } })).empty, { kind: 'no-story', message: 'No story yet. Ask the agent to write one.' });
  });

  test('one part alone takes the full width; a part that is not there is the empty message', () => {
    const plan = planDataView(input({ view: { kind: 'part', part: 'revenue' } }));
    assert.deepEqual(plan.parts.map((entry) => [entry.id, entry.col, entry.span]), [['revenue', 0, plan.tracks]]);
    assert.equal(plan.header.viewName, 'Revenue');
    assert.deepEqual(planDataView(input({ view: { kind: 'part', part: 'nope' } })).empty, { kind: 'no-part', message: 'That part isn’t on this page.' });
  });
});

describe('hostile input', () => {
  test('widths 0, negative, NaN and huge are clamped and every box stays inside', () => {
    const cases: [number, number][] = [
      [0, DATA_VIEW_WIDTH_MIN],
      [-50, DATA_VIEW_WIDTH_MIN],
      [Number.NaN, 1400],
      [Number.POSITIVE_INFINITY, DATA_VIEW_WIDTH_MAX],
      [1e12, DATA_VIEW_WIDTH_MAX],
      [400.7, 400.7],
    ];
    for (const [width, expected] of cases) {
      const plan = planDataView(input({ width }));
      assert.equal(plan.width, expected, String(width));
      assertSound(plan);
    }
  });

  test('parts past the cap are cut and counted; invalid and repeated ids are skipped and counted', () => {
    const parts = Array.from({ length: DATA_PARTS_MAX + 25 }, (_, i) => ({ id: `p${i}`, kind: 'number', title: `P ${i}`, value: { expr: '1' } }));
    const plan = planDataView(input({ definition: { ...DEFINITION, parts }, results: [] }));
    assert.equal(plan.parts.length, DATA_PARTS_MAX);
    assert.equal(plan.omitted.parts, 25);
    assertSound(plan);
    const bad = planDataView(input({ definition: { ...DEFINITION, parts: [{ id: 'Bad Id', kind: 'number' }, { id: 'ok', kind: 'number', title: 'A' }, { id: 'ok', kind: 'text', text: 'B' }, 'junk', null] } }));
    assert.deepEqual(bad.parts.map((entry) => entry.id), ['ok']);
    assert.equal(bad.omitted.parts, 4);
  });

  test('titles and summaries are flattened, cleaned and capped; an untitled part says so', () => {
    const definition = {
      ...DEFINITION,
      parts: [
        { id: 'a', kind: 'line', title: `Top\n‮line ${'x'.repeat(500)}`, summary: 'y'.repeat(900), dataset: 'orders', x: { column: 'd' }, y: [] },
        { id: 'b', kind: 'number', title: 42 },
      ],
    };
    const plan = planDataView(input({ definition }));
    const a = part(plan, 'a');
    assert.ok(a.title.startsWith('Top line xxx'));
    assert.ok([...a.title].length <= DATA_LABEL_MAX);
    assert.ok([...a.summary].length <= DATA_SUMMARY_MAX);
    assert.equal(part(plan, 'b').title, 'Untitled number');
  });

  test('a slug outside the pattern gives no part refs; a valid one gives slug#id', () => {
    assert.equal(part(planDataView(input()), 'revenue').ref, 'sales-q4#revenue');
    assert.equal(part(planDataView(input({ slug: '../etc' })), 'revenue').ref, null);
  });

  test('results that are not a list read as loading; junk entries are ignored', () => {
    assert.equal(part(planDataView(input({ results: 'nope' as unknown as PartResult[] })), 'revenue').state, 'loading');
    const junk = [null, 5, { part: 7 }, ...RESULTS] as unknown as PartResult[];
    assert.equal(part(planDataView(input({ results: junk })), 'revenue').state, 'ok');
  });
});

describe('determinism and equality', () => {
  test('the same input gives an equal plan with the same fingerprint, and the plan survives JSON', () => {
    const a = planDataView(input());
    const b = planDataView(structuredClone(input()));
    assert.ok(planEquals(a, b));
    assert.equal(planFingerprint(a), planFingerprint(b));
    assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
    assert.match(planFingerprint(a), /^[0-9a-f]{16}$/);
  });

  test('a different width, state or title is a different plan', () => {
    const base = planDataView(input());
    for (const other of [
      planDataView(input({ width: 1399 })),
      planDataView(input({ results: null })),
      planDataView(input({ title: 'Sales Q3' })),
    ]) {
      assert.equal(planEquals(base, other), false);
      assert.notEqual(planFingerprint(base), planFingerprint(other));
    }
  });

  test('key order does not change equality', () => {
    const reverseKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reverseKeys);
      if (typeof value !== 'object' || value === null) return value;
      return Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reverseKeys(inner)]));
    };
    const a = planDataView(input());
    const reordered = reverseKeys(a) as ViewPlan;
    assert.notEqual(JSON.stringify(reordered), JSON.stringify(a));
    assert.ok(planEquals(a, reordered));
    assert.equal(planFingerprint(reordered), planFingerprint(a));
  });

  test('fuzz: a few thousand random pages never throw, every box is finite and inside the width', () => {
    let seed = 0x2f6b1d3;
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 0x100000000;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
    const KINDS = ['number', 'line', 'area', 'bar', 'scatter', 'combo', 'donut', 'table', 'text', 'filter', 'map', 7, null];
    const STATES = ['ok', 'empty', 'no-rows', 'error', 'too-many', 'gone', 'odd'];
    const WIDTHS = [0, -1, Number.NaN, 1, 239, 320, 359, 360, 390, 400, 480, 699, 700, 1099, 1100, 1400, 5000, 1e9, Number.POSITIVE_INFINITY];
    for (let run = 0; run < 3000; run += 1) {
      const count = Math.floor(rand() * (rand() < 0.05 ? 120 : 12));
      const ids = Array.from({ length: count }, (_, i) => (rand() < 0.1 ? pick(['Bad', '', 'a'.repeat(60), `p${i}`]) : `p${i}`));
      const parts = ids.map((id) => ({
        id,
        kind: pick(KINDS),
        title: rand() < 0.1 ? null : 'T'.repeat(Math.floor(rand() * 200)),
        text: rand() < 0.5 ? 'w '.repeat(Math.floor(rand() * 3000)) : undefined,
        summary: 's',
        sparkline: rand() < 0.3 ? {} : undefined,
        hidden: rand() < 0.05,
      }));
      const layout = rand() < 0.4 ? { rows: Array.from({ length: Math.floor(rand() * 6) }, () => ({ parts: Array.from({ length: Math.floor(rand() * 5) }, () => ({ part: pick(ids.length ? ids : ['x']), span: pick([1, 2, 3, 4, 0, -3, 99, Number.NaN, '2']) })) })) } : rand() < 0.1 ? 'bad' : undefined;
      const results = rand() < 0.1 ? null : ids.filter(() => rand() < 0.8).map((id) => ({ part: id, state: pick(STATES), message: rand() < 0.3 ? 'm' : null, asOf: pick([ASOF, null, 'garbage', '']), stale: rand() < 0.3, data: rand() < 0.3 ? { kind: 'table', rows: Array.from({ length: Math.floor(rand() * 300) }, () => []) } : null }));
      const view = pick([undefined, { kind: 'dashboard' }, { kind: 'step', step: Math.floor(rand() * 4) }, { kind: 'part', part: pick(ids.length ? ids : ['x']) }]);
      const story = rand() < 0.3 ? Array.from({ length: Math.floor(rand() * 4) }, (_, i) => ({ id: `s${i}`, text: 't', parts: [pick(ids.length ? ids : ['x']), pick(ids.length ? ids : ['x'])] })) : undefined;
      const plan = planDataView({
        slug: pick(['ok-slug', '', '../x']),
        title: pick(['T', '', 'x'.repeat(400)]),
        definition: { datasets: rand() < 0.5 ? [] : [{}], parts, layout, story, filters: rand() < 0.2 ? [{ id: 'f', label: 'F', default: pick(['a', ['b'], { from: 'x' }, 5, null]) }] : undefined },
        results: results as unknown as PartResult[] | null,
        width: pick(WIDTHS),
        view: view as PlanDataViewInput['view'],
        locale: pick(['en-GB', 'de-DE', 'xx', '']),
        timeZone: pick(['UTC', 'Europe/Kyiv', 'nowhere']),
      });
      assertSound(plan);
      assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
    }
  });
});

describe('text parts sit close to what follows (browser pass polish 11)', () => {
  test('a heading over a body is one gap and two small text paddings apart, not two card paddings and a gap', () => {
    const definition = { schema: 'design-chamber/data@1', datasets: [], parts: [{ id: 'h', kind: 'text', style: 'heading', text: 'Kitchen sink' }, { id: 'b', kind: 'text', style: 'body', text: 'Revenue so far.' }], layout: { rows: [{ parts: [{ part: 'h', span: 4 }] }, { parts: [{ part: 'b', span: 4 }] }] } };
    const plan = planDataView(input({ definition, results: [] }));
    const [heading, body] = plan.parts;
    assert.ok(heading && body);
    const { text, wide, card } = DATA_VIEW_METRICS;
    assert.ok(text.padY < card.padding, 'a text part pads less than a card');
    assert.equal(heading.box.height, text.padY * 2 + text.heading.line);
    const between = body.box.y + text.padY - (heading.box.y + heading.box.height - text.padY);
    assert.equal(between, wide.gap + text.padY * 2);
    assert.ok(between <= 24, `${between} px between the heading's text and the body's`);
  });
});
