// Visual harness only: data pages behind the fake backend, for the data page view scenario (WP-D1e E1). The service's
// data routes are WP-D1d's; until they answer, this fake serves prepared results in the shapes the view reads
// (src/ui/model/data-result-model.ts lists them) for the four routes the view calls: the page, its query, a trace
// and rows. Around them, the shared routes a data page's library item uses (its chat prompt).
//
// The pages (nothing is listed until a scenario calls `data.seed()`, so no other scenario's library changes):
//   store-performance  12 parts: headline numbers (one with a sparkline, one stale), a 90-day time series, grouped,
//                      horizontal bars, an area, a donut, a scatter, a combo with a second axis and a 50,000-row
//                      table shown as its first 100 rows
//   support-desk       every part state: text, an error that works on Try again, stale, empty, no rows, too much,
//                      gone, and a part kind from a newer build
//   quarterly-review   no sources yet           churn-analysis  sources but no parts
//   marketing-spend    the first read fails (Try again reads it)
// The scenario also opens the page with `?ship=data` (fake-main.ts), since the real registry keeps the type hidden.

import type { ArtifactSummary, DataPageResponse, DataResultsResponse, DataRowsResponse, DataTraceResponse, KnownArtifactSummary, PartResult, RouteKey } from '../../../src/shared/api.ts';
import type { ColumnType, DataJson, PartResultData, RowValue, TextNode, TraceRef } from '../../../src/shared/data/types.ts';
import { formatValue } from '../../../src/shared/data/scene/format.ts';
import type { ValueFormat } from '../../../src/shared/data/scene/types.ts';
import { CHIP_PROVIDER_ID, type ChangeEvent, type DesignChip } from '../../../src/shared/types.ts';
import { chipUrlOf } from '../../../src/shared/agent/chip.ts';
import { ServiceError } from './service-error.ts';

type Req = { params: Record<string, string>; query: Record<string, string>; body: unknown };
type Handler = (req: Req) => unknown;

export type FakeDataDeps = {
  emitEvent: (event: Omit<ChangeEvent, 'seq'>) => void;
  addArtifact: (summary: ArtifactSummary) => void;
  updateArtifact: (summary: ArtifactSummary) => void;
  removeArtifact: (slug: string) => void;
};

export type FakeDataHooks = {
  /** List the sample data pages. */
  seed: () => void;
  /** Hold every query answer this long (ms) from now on: the parts' skeletons stay up. 0 lets them through. */
  holdQueries: (ms: number) => void;
  /** How many query, trace and rows requests were answered. */
  counts: () => { query: number; trace: number; rows: number };
  /** The last trace's ref. */
  lastTrace: () => TraceRef | null;
  /** The agent writes the page: a new title (and a `files` event, as the watcher sends). */
  agentWrite: (slug: string, title: string) => void;
  /** The page's folder goes (a `removed` event). */
  remove: (slug: string) => void;
};

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const AS_OF = new Date(NOW - 20 * 60_000).toISOString();
const OLD = new Date(NOW - 3 * 86_400_000).toISOString();
const DAY0 = Math.floor(NOW / 86_400_000) - 89;

/** A small deterministic generator, so every run draws the same numbers. */
const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4_294_967_296;
  };
};

const money: ValueFormat = { type: 'money', currency: 'EUR' };
/**
 * An ok result. `data` is the result's own fields: `part` and `title` are added here (WP-D1b's shapes in
 * src/shared/data/result.ts carry both), and a chart names its chart kind.
 */
type Fields<T> = T extends unknown ? Omit<T, 'part' | 'title'> : never;
const ok = (part: string, data: Fields<PartResultData>, extra: Partial<PartResult> = {}): PartResult => ({ part, state: 'ok', message: null, asOf: AS_OF, stale: false, data: { part, title: '', ...data } as PartResultData, ...extra });
const text = (part: string, style: 'heading' | 'body' | 'note', nodes: TextNode[]): PartResult => ok(part, { kind: 'text', style, nodes });
const words = (t: string): TextNode => ({ t: 'text', text: t, bold: false, italic: false });

// ---------------------------------------------------------------- store performance (12 parts)

const REGIONS = ['EU', 'UK', 'US', 'APAC', 'LATAM'];
const STATUS = ['Paid', 'Paid', 'Paid', 'Refunded', 'Pending'];
const CUSTOMERS = ['Northwind', 'Contoso', 'Fabrikam', 'Tailspin', 'Wide World', 'Litware', 'Adatum', 'Proseware', 'Lucerne', 'Fourth Coffee'];
const ORDER_COLUMNS: { name: string; label: string; type: ColumnType }[] = [
  { name: 'order', label: 'Order', type: 'text' },
  { name: 'day', label: 'Date', type: 'date' },
  { name: 'customer', label: 'Customer', type: 'text' },
  { name: 'region', label: 'Region', type: 'text' },
  { name: 'amount', label: 'Amount', type: 'money' },
  { name: 'status', label: 'Status', type: 'text' },
];
const ORDERS_TOTAL = 50_000;

/** Order `i` of the 50,000, the same every time. */
const orderRow = (i: number): RowValue[] => {
  const r = seeded(i * 7919 + 17);
  return [`#${String(100_000 + i)}`, DAY0 + Math.floor((i / ORDERS_TOTAL) * 90), CUSTOMERS[Math.floor(r() * CUSTOMERS.length)] ?? 'Northwind', REGIONS[Math.floor(r() * REGIONS.length)] ?? 'EU', Math.round((20 + r() * 380) * 100) / 100, STATUS[Math.floor(r() * STATUS.length)] ?? 'Paid'];
};

const storeDefinition = (): DataJson =>
  ({
    schema: 'design-chamber/data@1',
    datasets: [
      { id: 'orders', title: 'Orders', columns: ORDER_COLUMNS.map((c) => ({ name: c.name, type: c.type })), source: { kind: 'file', path: 'sources/orders.csv' } },
      { id: 'signups', title: 'Signups', columns: [{ name: 'week', type: 'date' }, { name: 'n', type: 'number' }], source: { kind: 'file', path: 'sources/signups.csv' } },
    ],
    filters: [
      { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' }, default: 'All regions' },
      { id: 'period', label: 'Period', kind: 'date-range', target: [{ dataset: 'orders', column: 'day' }], rule: { presets: ['90d'] }, default: { from: '21 Sep 2026', to: '19 Dec 2026' } },
    ],
    parts: [
      { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'revenue' }, sparkline: { dataset: 'orders', x: { column: 'day', bucket: 'week' }, y: { expr: 'sum(amount)' } } },
      { id: 'orders-count', kind: 'number', title: 'Orders', value: { expr: 'count(orders)' } },
      { id: 'average-order', kind: 'number', title: 'Average order', value: { expr: 'avg(orders.amount)' } },
      { id: 'refund-rate', kind: 'number', title: 'Refund rate', value: { expr: 'share(status = "Refunded")' } },
      { id: 'orders-by-day', kind: 'line', title: 'Orders by day', dataset: 'orders', x: { column: 'day' }, y: [{ measure: { expr: 'count()' } }], series: { column: 'channel' }, summary: 'Web orders rose through November; store orders held steady.' },
      { id: 'revenue-by-region', kind: 'bar', title: 'Revenue by region and channel', dataset: 'orders', x: { column: 'region' }, y: [{ measure: { expr: 'sum(amount)' } }], series: { column: 'channel' }, summary: 'The EU brings in the most, mostly on the web.' },
      { id: 'plan-mix', kind: 'donut', title: 'Customers by plan', dataset: 'orders', slice: { column: 'plan' }, value: { expr: 'count()' }, summary: 'Most customers are on Pro.' },
      { id: 'top-products', kind: 'bar', horizontal: true, title: 'Top products', dataset: 'orders', x: { column: 'product' }, y: [{ measure: { expr: 'sum(amount)' } }], summary: 'Desk lamps lead.' },
      { id: 'signups-weekly', kind: 'area', title: 'Signups by week', dataset: 'signups', x: { column: 'week', bucket: 'week' }, y: [{ measure: { expr: 'sum(n)' } }], summary: 'Signups doubled after the October launch.' },
      { id: 'margin-volume', kind: 'scatter', title: 'Margin and volume by product', dataset: 'orders', x: { column: 'units' }, y: [{ measure: { expr: 'avg(margin)' } }], summary: 'Higher volume products have thinner margins.' },
      { id: 'revenue-target', kind: 'combo', title: 'Revenue against target', dataset: 'orders', x: { column: 'day', bucket: 'month' }, y: [{ measure: { expr: 'sum(amount)' }, as: 'bar' }, { measure: { expr: 'share_of_target' }, as: 'line', axis: 'right' }], summary: 'Revenue met the target in two of three months.' },
      { id: 'orders-table', kind: 'table', title: 'All orders', dataset: 'orders', columns: ORDER_COLUMNS.map((c) => ({ column: c.name, label: c.label })) },
    ],
    layout: {
      rows: [
        { parts: [{ part: 'revenue', span: 1 }, { part: 'orders-count', span: 1 }, { part: 'average-order', span: 1 }, { part: 'refund-rate', span: 1 }] },
        { parts: [{ part: 'orders-by-day', span: 2 }, { part: 'revenue-by-region', span: 2 }] },
        { parts: [{ part: 'plan-mix', span: 1 }, { part: 'top-products', span: 1 }, { part: 'signups-weekly', span: 2 }] },
        { parts: [{ part: 'margin-volume', span: 2 }, { part: 'revenue-target', span: 2 }] },
        { parts: [{ part: 'orders-table', span: 4 }] },
      ],
    },
  }) as unknown as DataJson;

const storeResults = (): PartResult[] => {
  const r = seeded(42);
  const days = Array.from({ length: 90 }, (_, i) => DAY0 + i);
  const web = days.map((_, i) => Math.round(380 + i * 2.2 + 60 * Math.sin(i / 6) + r() * 40));
  const store = days.map((_, i) => (i === 37 ? null : Math.round(240 + 30 * Math.cos(i / 9) + r() * 30)));
  const weeks = Array.from({ length: 13 }, (_, i) => DAY0 + i * 7);
  return [
    ok('revenue', { kind: 'number', value: 1_284_312.4, format: money, compare: { value: 1_141_870, label: 'the 90 days before', goodWhen: 'up' }, sparkline: { values: weeks.map((_, i) => 82_000 + i * 3_400 + Math.round(r() * 9_000)) } }),
    ok('orders-count', { kind: 'number', value: 50_000, format: { type: 'number' }, compare: { value: 46_210, label: 'the 90 days before', goodWhen: 'up' } }),
    ok('average-order', { kind: 'number', value: 25.69, format: money, compare: { value: 24.71, label: 'the 90 days before', goodWhen: 'up' } }),
    ok('refund-rate', { kind: 'number', value: 0.043, format: { type: 'percent' }, compare: { value: 0.038, label: 'the 90 days before', goodWhen: 'down' } }, { stale: true, asOf: OLD }),
    ok('orders-by-day', { kind: 'chart', chart: 'line', x: { format: { type: 'date' }, values: days }, series: [{ name: 'Web', values: web }, { name: 'Store', values: store }], y: { label: 'Orders', format: { type: 'number' } }, notes: ['2 more channels are not shown: a chart draws at most 8 series.'] }),
    ok('revenue-by-region', { kind: 'chart', chart: 'bar', x: { label: 'Region', format: { type: 'text' }, values: REGIONS }, series: [{ name: 'Web', values: [412_000, 188_400, 301_220, 96_310, 41_900] }, { name: 'Store', values: [128_000, 61_200, 92_440, 22_100, 18_400] }], y: { label: 'Revenue', format: money } }),
    ok('plan-mix', { kind: 'donut', slices: [{ label: 'Pro', value: 18_204 }, { label: 'Team', value: 9_130 }, { label: 'Free', value: 6_420 }, { label: 'Enterprise', value: 1_310 }], format: { type: 'number' } }),
    ok('top-products', { kind: 'chart', chart: 'bar', horizontal: true, x: { format: { type: 'text' }, values: ['Desk lamp', 'Oak shelf', 'Linen throw', 'Mug set', 'Wall clock'] }, series: [{ name: 'Revenue', values: [182_400, 141_220, 98_310, 64_900, 51_200] }], y: { format: money } }),
    ok('signups-weekly', { kind: 'chart', chart: 'area', x: { format: { type: 'date', bucket: 'week' }, values: weeks }, series: [{ name: 'Signups', values: weeks.map((_, i) => Math.round(320 + (i > 4 ? 340 : 0) + r() * 90)) }], y: { format: { type: 'number' } } }),
    ok('margin-volume', { kind: 'chart', chart: 'scatter', x: { label: 'Units sold', format: { type: 'number' }, values: Array.from({ length: 40 }, (_, i) => 120 + i * 85 + Math.round(r() * 60)) }, series: [{ name: 'Margin', values: Array.from({ length: 40 }, (_, i) => Math.round((0.52 - i * 0.008 + r() * 0.06) * 1000) / 1000) }], y: { label: 'Margin', format: { type: 'percent' } } }),
    ok('revenue-target', { kind: 'chart', chart: 'combo', x: { format: { type: 'date', bucket: 'month' }, values: [DAY0, DAY0 + 30, DAY0 + 60] }, series: [{ name: 'Revenue', values: [401_220, 428_900, 454_192], as: 'bar' }, { name: 'Share of target', values: [0.94, 1.02, 1.07], as: 'line', axis: 'right' }], y: { label: 'Revenue', format: money }, y2: { label: 'Of target', format: { type: 'percent' } } }),
    ok('orders-table', { kind: 'table', dataset: 'orders', editable: false, columns: ORDER_COLUMNS.map((c) => ({ name: c.name, label: c.label, format: c.type === 'money' ? money : { type: c.type } })), rows: Array.from({ length: 100 }, (_, i) => ({ id: `o${i}`, cells: orderRow(i) })), total: ORDERS_TOTAL }),
  ];
};

// ---------------------------------------------------------------- support desk (every state)

const supportDefinition = (): DataJson =>
  ({
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'tickets', title: 'Tickets', columns: [{ name: 'opened', type: 'datetime' }, { name: 'team', type: 'text' }], source: { kind: 'file', path: 'sources/tickets.csv' } }],
    filters: [{ id: 'team', label: 'Team', kind: 'select', target: [{ dataset: 'tickets', column: 'team' }], rule: { values: 'column' }, default: 'Billing' }],
    parts: [
      { id: 'heading', kind: 'text', style: 'heading', text: 'Support this week' },
      { id: 'intro', kind: 'text', style: 'body', text: 'Open tickets, how fast we answer and how people rate us. We answered {{answered}} tickets this week. The backlog is from Monday’s export; the support handbook says how we count.' },
      { id: 'open-tickets', kind: 'number', title: 'Open tickets', value: { expr: 'count()' } },
      { id: 'first-reply', kind: 'number', title: 'First reply', value: { expr: 'median(reply_minutes)' } },
      { id: 'backlog', kind: 'line', title: 'Backlog', dataset: 'tickets', x: { column: 'opened', bucket: 'day' }, y: [{ measure: { expr: 'count()' } }], summary: 'The backlog is shrinking.' },
      { id: 'csat', kind: 'donut', title: 'Satisfaction', dataset: 'tickets', slice: { column: 'rating' }, value: { expr: 'count()' }, summary: 'No ratings yet.' },
      { id: 'by-agent', kind: 'bar', title: 'Tickets by agent', dataset: 'tickets', x: { column: 'agent' }, y: [{ measure: { expr: 'count()' } }], summary: '' },
      { id: 'all-tickets', kind: 'scatter', title: 'Every ticket', dataset: 'tickets', x: { column: 'opened' }, y: [{ measure: { expr: 'reply_minutes' } }], summary: '' },
      { id: 'funnel', kind: 'funnel', title: 'Escalation funnel' },
      { id: 'old-chart', kind: 'bar', title: 'Last quarter', dataset: 'tickets', x: { column: 'team' }, y: [{ measure: { expr: 'count()' } }], summary: '' },
    ],
    layout: {
      rows: [
        { parts: [{ part: 'heading', span: 4 }] },
        { parts: [{ part: 'intro', span: 4 }] },
        { parts: [{ part: 'open-tickets', span: 1 }, { part: 'first-reply', span: 1 }, { part: 'backlog', span: 2 }] },
        { parts: [{ part: 'csat', span: 1 }, { part: 'by-agent', span: 1 }, { part: 'all-tickets', span: 2 }] },
        { parts: [{ part: 'funnel', span: 2 }, { part: 'old-chart', span: 2 }] },
      ],
    },
  }) as unknown as DataJson;

const supportResults = (firstReplyFails: boolean): PartResult[] => [
  text('heading', 'heading', [words('Support this week')]),
  text('intro', 'body', [
    words('Open tickets, how fast we answer and how people rate us. We answered '),
    { t: 'value', formula: 'answered', value: 1_906, reason: null, format: { type: 'number' }, ref: { part: 'intro', slot: 'value', key: { column: 'answered' } }, bold: true, italic: false },
    words(' tickets this week. The backlog is from Monday’s export; '),
    { t: 'link', text: 'the support handbook', href: 'https://example.com/handbook', bold: false, italic: false },
    words(' says how we count.'),
  ]),
  ok('open-tickets', { kind: 'number', value: 184, format: { type: 'number' }, compare: { value: 211, label: 'last week', goodWhen: 'down' } }),
  firstReplyFails
    ? { part: 'first-reply', state: 'error', message: 'Couldn’t load tickets.csv: the file was being written. Try again in a moment.', asOf: null, stale: false, data: null }
    : ok('first-reply', { kind: 'number', value: 42, format: { type: 'number', unit: 'min' }, compare: { value: 55, label: 'last week', goodWhen: 'down' } }),
  ok('backlog', { kind: 'chart', chart: 'line', x: { format: { type: 'date' }, values: Array.from({ length: 14 }, (_, i) => DAY0 + 76 + i) }, series: [{ name: 'Open', values: [240, 236, 231, 229, 226, 221, 219, 214, 206, 201, 196, 192, 188, 184] }], y: { format: { type: 'number' } } }, { stale: true, asOf: OLD }),
  { part: 'csat', state: 'empty', message: null, asOf: AS_OF, stale: false, data: null },
  { part: 'by-agent', state: 'no-rows', message: null, asOf: AS_OF, stale: false, data: null },
  { part: 'all-tickets', state: 'too-many', message: null, asOf: AS_OF, stale: false, data: null },
  { part: 'old-chart', state: 'gone', message: null, asOf: null, stale: false, data: null },
];

// ---------------------------------------------------------------- the small pages

const emptyDefinition = (): DataJson => ({ schema: 'design-chamber/data@1', datasets: [], parts: [] }) as unknown as DataJson;
const unlaidDefinition = (): DataJson => ({ schema: 'design-chamber/data@1', datasets: [{ id: 'accounts', title: 'Accounts', columns: [], source: { kind: 'file', path: 'sources/accounts.csv' } }], parts: [] }) as unknown as DataJson;
const spendDefinition = (): DataJson =>
  ({
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'spend', title: 'Spend', columns: [], source: { kind: 'file', path: 'sources/spend.csv' } }],
    parts: [{ id: 'total-spend', kind: 'number', title: 'Total spend', value: { expr: 'sum(spend.amount)' } }],
  }) as unknown as DataJson;

// ---------------------------------------------------------------- the fake

type Page = { title: string; definition: () => DataJson; results: () => PartResult[]; failLoads: number };

export const createFakeData = (deps: FakeDataDeps): { handlers: Partial<Record<RouteKey, Handler>>; wrap: (key: RouteKey, fallback: Handler | undefined) => Handler; hooks: FakeDataHooks } => {
  const pages = new Map<string, Page>();
  const summaries = new Map<string, KnownArtifactSummary>();
  let hold = 0;
  const counts = { query: 0, trace: 0, rows: 0 };
  let lastTrace: TraceRef | null = null;
  let firstReplyTries = 0;

  const pageOf = (slug: string | undefined): Page => {
    const page = slug === undefined ? undefined : pages.get(slug);
    if (page === undefined) throw new ServiceError('not-found', 'That data page isn’t there any more.');
    return page;
  };

  const add = (slug: string, title: string, page: Omit<Page, 'title' | 'failLoads'>, failLoads = 0): void => {
    pages.set(slug, { title, ...page, failLoads });
    const summary: KnownArtifactSummary = {
      slug,
      type: 'data',
      title,
      created: OLD,
      updated: AS_OF,
      pending: false,
      sessionId: null,
      projectDirectory: null,
      openComments: 0,
      thumb: { state: 'unavailable', key: null },
      facts: { pending: false, counts: [], warnings: [] },
      warnings: [],
    };
    summaries.set(slug, summary);
    deps.addArtifact(summary);
  };

  const response = (slug: string, page: Page): DataPageResponse => ({
    slug,
    title: page.title,
    definition: page.definition(),
    definitionSha: `sha-${slug}`,
    datasets: [],
    settings: { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: false },
    history: [],
    runs: [],
    warnings: [],
    notice: null,
    secretFiles: [],
  });

  const resultOf = (slug: string, part: string): PartResult | undefined => pageOf(slug).results().find((r) => r.part === part);

  const trace = (slug: string, ref: TraceRef): DataTraceResponse => {
    const result = resultOf(slug, ref.part);
    const data = (result?.data ?? null) as Record<string, unknown> | null;
    let shown = 'n/a';
    let raw: number | string | null = null;
    if (data?.kind === 'number') {
      const value = ref.slot === 'compare' ? ((data.compare as { value?: number } | undefined)?.value ?? null) : ((data.value as number | null) ?? null);
      raw = value;
      shown = formatValue(value, data.format as ValueFormat, { locale: 'en-US' });
    } else if (ref.slot === 'cell' && data?.kind === 'table') {
      const index = Number(String(ref.key.row ?? 'o0').slice(1));
      const column = ORDER_COLUMNS.findIndex((c) => c.name === ref.key.column);
      raw = orderRow(index)[column] as number | string | null;
      shown = formatValue(raw, column === 4 ? money : { type: ORDER_COLUMNS[column]?.type ?? 'text' }, { locale: 'en-US' });
    } else if (data?.kind === 'series' || data?.kind === 'donut') {
      shown = String(ref.key.x ?? ref.key.series ?? 'A point');
    }
    const formula = ref.part === 'revenue' ? { text: 'sum(orders.amount) where status != "Refunded"', explain: 'Revenue = the amount of every order that was not refunded' } : null;
    return {
      shown,
      raw,
      dataset: { id: 'orders', title: slug === 'support-desk' ? 'Tickets' : 'Orders' },
      columns: ref.slot === 'cell' ? [String(ref.key.column ?? 'amount')] : ['amount'],
      rowsUsed: ref.slot === 'cell' ? 1 : 1_204,
      rowsTotal: ORDERS_TOTAL,
      filters: ['Region is All regions', 'Date from 21 Sep 2026 to 19 Dec 2026'],
      formula,
      source: { kind: 'file', text: 'sources/orders.csv\nRead as UTF-8, comma separated\nHeader row: yes\nDecimal point: .', lines: 4, age: 'Read 20 min ago', mark: null },
    };
  };

  const rows = (body: { dataset?: string; ref?: TraceRef; offset?: number; limit?: number }): DataRowsResponse => {
    const total = body.ref !== undefined ? (body.ref.slot === 'cell' ? 1 : 1_204) : ORDERS_TOTAL;
    const offset = Math.max(0, Math.floor(body.offset ?? 0));
    const limit = Math.max(0, Math.min(100, Math.floor(body.limit ?? 100)));
    const list: RowValue[][] = [];
    for (let i = offset; i < Math.min(total, offset + limit); i += 1) list.push(orderRow(body.ref !== undefined ? i * 37 : i));
    return { columns: ORDER_COLUMNS.map((c) => ({ name: c.label, type: c.type })), rows: list, total };
  };

  const wait = (): Promise<void> => (hold > 0 ? new Promise((resolve) => setTimeout(resolve, hold)) : Promise.resolve());

  const handlers: Partial<Record<RouteKey, Handler>> = {
    'GET /data/:slug': (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      if (page.failLoads > 0) {
        page.failLoads -= 1;
        throw new ServiceError('internal', 'Design Chamber’s service couldn’t read data.json.');
      }
      return response(slug, page);
    },
    'POST /data/:slug/query': async (req): Promise<DataResultsResponse> => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      counts.query += 1;
      await wait();
      const body = (req.body ?? {}) as { parts?: string[] };
      let all = page.results();
      if (slug === 'support-desk') {
        firstReplyTries += body.parts === undefined || body.parts.includes('first-reply') ? 1 : 0;
        all = supportResults(firstReplyTries <= 1);
      }
      const results = Array.isArray(body.parts) ? all.filter((r) => body.parts?.includes(r.part)) : all;
      return { results, formulas: [], filterOptions: {}, readAloud: [], rejected: [] };
    },
    'POST /data/:slug/trace': (req) => {
      const slug = req.params.slug ?? '';
      pageOf(slug);
      counts.trace += 1;
      const ref = (req.body as { ref: TraceRef }).ref;
      lastTrace = ref;
      return trace(slug, ref);
    },
    'POST /data/:slug/rows': (req) => {
      pageOf(req.params.slug);
      counts.rows += 1;
      return rows((req.body ?? {}) as { dataset?: string; ref?: TraceRef; offset?: number; limit?: number });
    },
  };

  const shared: Partial<Record<RouteKey, Handler>> = {
    'POST /designs/:slug/prompt': (req) => {
      const slug = req.params.slug ?? '';
      const title = summaries.get(slug)?.title ?? slug;
      const chip: DesignChip = { providerId: CHIP_PROVIDER_ID, id: `design:${slug}`, title, url: chipUrlOf('design', slug, ''), text: 'Continue this data page.', data: { slug, kind: 'canvas' } };
      return { text: `[Design Chamber] Continue the data page "${title}".`, commentIds: [], omitted: [], chip, handEdits: null };
    },
  };

  const wrap = (key: RouteKey, fallback: Handler | undefined): Handler => {
    const own = shared[key];
    if (own === undefined) return fallback ?? (() => { throw new ServiceError('internal', `The fake service does not implement ${key}.`); });
    return (req) => (pages.has(req.params.slug ?? '') ? own(req) : fallback?.(req));
  };

  const hooks: FakeDataHooks = {
    seed: () => {
      if (pages.size > 0) return;
      add('store-performance', 'Store performance', { definition: storeDefinition, results: storeResults });
      add('support-desk', 'Support desk', { definition: supportDefinition, results: () => supportResults(false) });
      add('quarterly-review', 'Quarterly review', { definition: emptyDefinition, results: () => [] });
      add('churn-analysis', 'Churn analysis', { definition: unlaidDefinition, results: () => [] });
      add('marketing-spend', 'Marketing spend', { definition: spendDefinition, results: () => [ok('total-spend', { kind: 'number', value: 48_210, format: money })] }, 1);
    },
    holdQueries: (ms) => {
      hold = Math.max(0, ms);
    },
    counts: () => ({ ...counts }),
    lastTrace: () => lastTrace,
    agentWrite: (slug, title) => {
      const page = pages.get(slug);
      const summary = summaries.get(slug);
      if (page === undefined || summary === undefined) return;
      page.title = title;
      const next = { ...summary, title, updated: new Date().toISOString() };
      summaries.set(slug, next);
      deps.updateArtifact(next);
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    },
    remove: (slug) => {
      pages.delete(slug);
      summaries.delete(slug);
      deps.removeArtifact(slug);
      deps.emitEvent({ slug, kind: 'removed' });
    },
  };

  return { handlers, wrap, hooks };
};
