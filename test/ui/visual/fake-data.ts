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
//   launch-story       (`seedStory()`) the store-performance parts with a 4-step story, one step with a {{revenue}} number
//                      in its words and one with a filter of its own (region: EU) (the story and read-aloud scripts come from the query's `view` and `step`)
// The scenario also opens the page with `?ship=data` (fake-main.ts), since the real registry keeps the type hidden.
//
// Adding data (WP-D1e E2): the staged upload (`POST /uploads` with `purpose: 'data-file'`, its chunks and its delete),
// the source routes (add, replace, remove, undo) and `POST /artifacts` for a new data page. A source added here joins
// the page's definition, so the page's empty state moves on the way the real one does. Other uploads (a system's
// brand files) fall through to the fake they belong to.

import { applyDataEdits, parseDataEditOps } from '../../../src/shared/data/edit-ops.ts';
import { dataAnchorWords, parseDataAnchorInput } from '../../../src/shared/data/anchor.ts';
import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import type { AddDataSourceBody, ArtifactSummary, ChecksResponse, ChecksRunResponse, CreateArtifactBody, CreateUploadBody, DatasetView, DataPageResponse, DataPreviewBody, DataPreviewResponse, DataResultsResponse, DataRowsResponse, DataTraceResponse, KnownArtifactSummary, PartResult, RouteKey, SavedRowsResponse } from '../../../src/shared/api.ts';
import type { ColumnType, DataJson, Dataset, Part, PartResultData, RowValue, TextNode, TraceRef } from '../../../src/shared/data/types.ts';
import { formatValue } from '../../../src/shared/data/scene/format.ts';
import { typeCell, type Cell } from '../../../src/shared/data/read/table-builder.ts';
import { DEFAULT_VALUE_CONTEXT } from '../../../src/shared/data/read/values.ts';
import { applySavedOps, parseSavedOps, SAVED_SENTENCES } from '../../../src/shared/data/saved-ops.ts';
import { DATA_SAVED_ROWS_MAX, DATA_TABLE_PAGE_ROWS } from '../../../src/shared/limits.ts';
import { NO_DATA, NO_ROWS } from '../../../src/shared/data/query/page.ts';
import { drawPartPicture, PART_PICTURE_INSET, TEXT_PART_PICTURE } from '../../../src/shared/data/part-picture-svg.ts';
import type { ValueFormat } from '../../../src/shared/data/scene/types.ts';
import { CHIP_PROVIDER_ID, type ChangeEvent, type CheckFinding, type CheckFindingData, type DesignChip } from '../../../src/shared/types.ts';
import { countFindings, sortFindings, withMessage } from '../../../src/shared/checks.ts';
import { chipUrlOf } from '../../../src/shared/agent/chip.ts';
import { DATA_PREVIEW_ROWS } from '../../../src/shared/limits.ts';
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
  /** Link a page to a chat, as the service keeps it. */
  link: (slug: string, sessionId: string) => void;
  /** List the sample pages and the one with a story (`launch-story`). */
  seedStory: () => void;
  /** List the regional-sales page, whose query answers from its own 240 orders under the filters it is sent (WP-D2). */
  /** `stepRegions` gives each of its two story steps a filter of its own on the region. */
  seedFilters: (stepRegions?: readonly string[]) => void;
  /** A comment made elsewhere (another window, or before the point it names went away). */
  putComment: (slug: string, anchor: Record<string, unknown>, body: string) => void;
  /** The comments of a page and the words of every message sent about it. */
  commentLog: (slug: string) => { comments: TypedComment[]; prompts: string[] };
  /** The last query's filters and clicks (the body the view sent), or null. */
  lastQuery: () => { filters: Record<string, unknown>; clicks: { column: string; value: string }[] } | null;
  /** The saved-rows page for T11 (quarter-targets): five rows, a chart, a total and an editable table. */
  seedSaved: () => void;
  /** The same page at the 5,000-row limit (saved-full), so Add row says why it is off. */
  seedSavedFull: () => void;
  /** The same page with 150 rows and a Region filter (saved-many): rows past the first 100, and a filter that hides a new row. */
  seedSavedMany: () => void;
  /** The agent changes one saved cell behind the window's back, so the window's next write gets a 409. */
  agentEditSaved: (slug: string, dataset: string, rowId: string, column: string, value: RowValue) => void;
  /** Every saved-rows patch and undo this fake answered. */
  savedLog: () => { patches: { baseSha: string; ops: unknown[] }[]; undos: string[] };
  /** The next `n` queries fail (the service is down). */
  failQueries: (n: number) => void;
  /** Hold every query answer this long (ms) from now on: the parts' skeletons stay up. 0 lets them through. */
  holdQueries: (ms: number) => void;
  /** How many query, trace and rows requests were answered. */
  counts: () => { query: number; trace: number; rows: number };
  /** The last trace's ref. */
  lastTrace: () => TraceRef | null;
  /** The next `n` trace requests fail. */
  failTraces: (n: number) => void;
  /**
   * The agent writes the page: a new title (and a `files` event, as the watcher sends). `change` makes its numbers
   * differ from then on: `nudge` adds to every chart value, `dropFirst` takes each chart's first category away.
   */
  agentWrite: (slug: string, title: string, change?: AgentChange) => void;
  /** The page's folder goes (a `removed` event). */
  remove: (slug: string) => void;
  /** The agent takes one part off the page (a `files` event); its picture and results are gone from then on. */
  dropPart: (slug: string, part: string) => void;
  /** How many part pictures were drawn (`GET /data/:slug/parts/:part/picture`). */
  pictureCount: () => number;
  /** Every data-file upload chunk takes this long (ms): the progress line and Stop stay up. 0 lets them through. */
  slowUploads: (ms: number) => void;
  /** The next `n` source adds (and replaces) are refused with `message`. */
  failPreviews: (n: number) => void;
  failUploads: (n: number) => void;
  failAdds: (n: number, message?: string) => void;
  /** Every `POST /artifacts` for a data page takes this long (ms) before it answers: the page is made at the end. */
  slowCreates: (ms: number) => void;
  /** The next `n` `POST /artifacts` calls for a data page fail. */
  failCreates: (n: number) => void;
  /** What the upload and source routes saw. */
  log: () => FakeDataLog;
  /** The agent writes data.json that isn't JSON (true) or fixes it again (false); a `files` event follows. */
  breakJson: (slug: string, broken: boolean) => void;
  /** The text of the page's `system/tokens.css` (a design system copy) the page answers from now on, or null for none; a `files` event follows. */
  setSystemTokens: (slug: string, css: string | null) => void;
  /** A dataset's title from now on (a long one, for the menus that name it); a `files` event follows. */
  setDatasetTitle: (slug: string, id: string, title: string) => void;
  /** The page's title, or null when this fake has no such data page (the export fake names its jobs by it). */
  titleOf: (slug: string) => string | null;
  /** The service's warnings for a page from now on (a newer schema, a part left out); a `files` event follows. */
  setWarnings: (slug: string, warnings: { code: string; message: string }[]) => void;
};

export type AgentChange = { nudge?: number; dropFirst?: boolean };

/** A chart's answer after the agent's change (KI-125 scenario): other answers as they were. */
const afterChange = (result: PartResult, change: AgentChange | undefined): PartResult => {
  const data = result.data as { kind?: string; x?: { values?: unknown[] }; series?: { values: unknown[] }[] } | null;
  if (change === undefined || data === null || data.kind !== 'chart' || !Array.isArray(data.series)) return result;
  const cut = change.dropFirst === true ? 1 : 0;
  const bump = change.nudge ?? 0;
  return {
    ...result,
    data: {
      ...data,
      ...(data.x ? { x: { ...data.x, values: (data.x.values ?? []).slice(cut) } } : {}),
      series: data.series.map((s) => ({ ...s, values: s.values.slice(cut).map((v) => (typeof v === 'number' ? v + bump : v)) })),
    } as PartResult['data'],
  };
};

export type FakeDataLog = {
  uploads: { id: string; total: number; chunks: number; deleted: boolean; used: boolean }[];
  adds: { slug: string; name: string; uploadId: string; read: unknown; columns: { name: string; type: string }[]; sheet?: string }[];
  replaces: { slug: string; dataset: string; uploadId: string; sheet?: string }[];
  removes: { slug: string; dataset: string }[];
  undos: string[];
  creates: { title: string; brief: string }[];
  /** Every chat message asked for a data page (`POST /designs/:slug/prompt`): the slug, in order. */
  prompts: string[];
};

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const AS_OF = new Date(NOW - 20 * 60_000).toISOString();
const OLD = new Date(NOW - 3 * 86_400_000).toISOString();
const DAY0 = Math.floor(NOW / 86_400_000) - 89;

/** A small workbook answer for the import preview (the browser fake has no zip reader). Sheets, sizes and first rows only. */
type FakeSheet = {
  name: string;
  hidden: boolean;
  rows: number;
  columns: { name: string; type: ColumnType }[];
  preview: string[][];
  /** Nothing shows whether the first row is the column names (all text): `preview` is what follows that row. */
  unsure?: boolean;
};

const COVER_BOOK: FakeSheet[] = [
  { name: 'Cover', hidden: false, rows: 0, columns: [], preview: [] },
  { name: 'Data', hidden: false, rows: 1, columns: [{ name: 'name', type: 'text' }], preview: [['alpha']] },
];
const PEOPLE_BOOK: FakeSheet[] = [
  { name: 'People', hidden: false, rows: 2, unsure: true, columns: [{ name: 'Ada', type: 'text' }, { name: 'London', type: 'text' }], preview: [['Grace', 'Leeds'], ['Edith', 'York']] },
];
const DEC_BOOK: FakeSheet[] = [{ name: 'Dec', hidden: false, rows: 1, columns: [{ name: 'month', type: 'text' }], preview: [['2026-12']] }];
const bookFor = (name: string): FakeSheet[] => (/one-sheet/i.test(name) ? ONE_SHEET_BOOK : /cover/i.test(name) ? COVER_BOOK : /people/i.test(name) ? PEOPLE_BOOK : /dec/i.test(name) ? DEC_BOOK : ORDERS_BOOK);

const ORDERS_BOOK: FakeSheet[] = [
  {
    name: 'Orders',
    hidden: false,
    rows: 12_400,
    columns: [
      { name: 'date', type: 'date' },
      { name: 'region', type: 'text' },
      { name: 'amount', type: 'number' },
    ],
    preview: [
      ['2026-11-01', 'EU', '10.00'],
      ['2026-11-02', 'UK', '47.50'],
    ],
  },
  {
    name: 'Targets',
    hidden: false,
    rows: 5,
    columns: [
      { name: 'month', type: 'text' },
      { name: 'region', type: 'text' },
      { name: 'target', type: 'number' },
    ],
    preview: [
      ['2026-11', 'EU', '12000'],
      ['2026-11', 'UK', '8000'],
    ],
  },
  {
    name: 'Notes',
    hidden: true,
    rows: 2,
    columns: [
      { name: 'note', type: 'text' },
      { name: 'owner', type: 'text' },
    ],
    preview: [
      ['Internal only', 'Ada'],
      ['Draft', 'Grace'],
    ],
  },
];

const ONE_SHEET_BOOK: FakeSheet[] = [
  {
    name: 'Only',
    hidden: false,
    rows: 3,
    columns: [
      { name: 'name', type: 'text' },
      { name: 'value', type: 'number' },
    ],
    preview: [
      ['alpha', '1'],
      ['beta', '2'],
      ['gamma', '3'],
    ],
  },
];

const refusedPreview = (message: string, sheets: DataPreviewResponse['sheets'] = null): DataPreviewResponse => ({
  refused: message,
  encoding: 'utf-8',
  delimiter: null,
  header: true,
  headerSure: true,
  decimal: '.',
  dateOrder: null,
  sheets,
  columns: [],
  rows: [],
  duplicateNames: [],
});

/** Sizes as the service gives them: `read` is the sheet that was read, the others are their own claim. */
const sheetsOf = (book: FakeSheet[], read?: FakeSheet): DataPreviewResponse['sheets'] =>
  book.map((sheet) => ({ name: sheet.name, hidden: sheet.hidden, rows: sheet.columns.length === 0 && sheet !== read ? null : sheet.rows, columns: sheet.columns.length === 0 && sheet !== read ? null : sheet.columns.length, estimated: sheet !== read }));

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
const CUSTOMERS = ['Northwind', 'Contoso', 'Fabrikam', 'Tailspin', 'Wide World', 'Litware', 'Adatum', 'Proseware', 'Lucerne', 'Fourth Coffee Roasters and Bakery of the North Quarter, Ltd.'];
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
      { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }], rule: { values: 'column' } },
      { id: 'period', label: 'Period', kind: 'date-range', target: [{ dataset: 'orders', column: 'day' }], rule: { presets: ['90d'] } },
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

/** The store page with a short story: four steps, one of them with a number worked out by the service in its words. */
const storyDefinition = (): DataJson => ({
  ...(storeDefinition() as unknown as Record<string, unknown>),
  story: [
    { id: 'where-we-are', title: 'Where we are', text: 'The quarter closed strong. Revenue is up on the 90 days before.', parts: ['revenue', 'orders-count'] },
    { id: 'what-drove-it', title: 'What drove it', text: 'Revenue reached {{revenue:money}} on {{orders-count}} orders, led by the web.', parts: ['orders-by-day'] },
    { id: 'who-buys', title: 'Who buys', text: 'Most customers are on the Pro plan, and the EU brings in the most.', parts: ['plan-mix', 'revenue-by-region'], filters: { region: 'EU' } },
    { id: 'what-next', title: 'What next', text: 'Signups doubled after the October launch. Keep the launch going.', parts: ['signups-weekly'] },
  ],
}) as unknown as DataJson;

/** What Read aloud would say for the page or a story step (the service's `readAloud` lines, in the shape it sends). */
const readAloudFor = (definition: DataJson, results: PartResult[], view: string | undefined, step: string | undefined): { part: string | null; text: string }[] => {
  const def = definition as unknown as { title?: string; parts: { id: string; title?: string; summary?: string }[]; story?: { id: string; title?: string; text: string; parts: string[] }[] };
  const sayPart = (id: string): { part: string; text: string } | null => {
    const part = def.parts.find((entry) => entry.id === id);
    const result = results.find((entry) => entry.part === id);
    if (part === undefined || result === undefined || result.state !== 'ok') return null;
    const data = result.data as { kind?: string; value?: number; format?: ValueFormat } | null;
    const said = data?.kind === 'number' && typeof data.value === 'number' ? `${part.title ?? id}: ${formatValue(data.value, data.format ?? { type: 'number' }, { locale: 'en-US' })}.` : `${part.title ?? id}. ${part.summary ?? ''}`.trim();
    return { part: id, text: said };
  };
  if (view === 'story') {
    const found = def.story?.find((entry) => entry.id === step);
    if (found === undefined) return [];
    const words = found.text.replace('{{revenue:money}}', '$1,284,312').replace('{{orders-count}}', '50,000');
    return [{ part: null, text: `${found.title ?? 'This step'}. ${words}` }, ...found.parts.map(sayPart).filter((line): line is { part: string; text: string } => line !== null)];
  }
  return [{ part: null, text: 'Launch review. 12 parts.' }, ...def.parts.map((entry) => sayPart(entry.id)).filter((line): line is { part: string; text: string } => line !== null)];
};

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

// ---------------------------------------------------------------- category counts (browser pass round 2: every bar named)

/** The bar charts of the category-counts page: how many categories, and what they are called. */
export const CATEGORY_CHARTS: readonly { id: string; title: string; names: string[] }[] = [
  { id: 'bars-7', title: 'Seven teams', names: Array.from({ length: 7 }, (_, i) => (i === 2 ? 'Team 3 with a long name' : `Team ${i + 1}`)) },
  { id: 'bars-12', title: 'Twelve stores', names: Array.from({ length: 12 }, (_, i) => `Store ${i + 1}`) },
  { id: 'bars-25', title: 'Twenty-five regions', names: Array.from({ length: 25 }, (_, i) => `Region ${i + 1}`) },
  { id: 'bars-41', title: 'Forty-one products', names: Array.from({ length: 41 }, (_, i) => `Product ${i + 1}`) },
];

/** Names that share only their ending (round 4): told apart by the start. */
const SHARED_SUFFIX: string[] = ['Acme', 'Zeta', 'Orbit', 'Nimbus', 'Quartz', 'Harbor', 'Juniper', 'Kestrel', 'Lumen', 'Meridian', 'Nova', 'Pioneer', 'Summit', 'Tandem', 'Vertex', 'Willow'].map((n) => `${n} Inc.`);
/** Combos (round 3 P1): labels thinned by the room a cut label needs, not the longest name. */
export const COMBO_CHARTS: readonly { id: string; title: string; names: string[] }[] = [
  { id: 'combo-7', title: 'Combo with 7 customers', names: Array.from({ length: 7 }, (_, i) => `Customer ${i + 1}`) },
  { id: 'combo-25', title: 'Combo with 25 customers', names: Array.from({ length: 25 }, (_, i) => `Customer ${i + 1}`) },
  // Round 4: every name long and sharing its ending, and a set that shares only a suffix.
  { id: 'combo-long', title: 'Combo with 25 long names', names: Array.from({ length: 25 }, (_, i) => `Customer ${i + 1} with a longer name`) },
  { id: 'combo-inc', title: 'Combo with a shared suffix', names: SHARED_SUFFIX },
];
/** Bar rows whose names share their ending (round 4). */
export const SUFFIX_BARS: readonly string[] = ['Northwind Trading Ltd', 'Contoso Trading Ltd', 'Fabrikam Trading Ltd', 'Tailspin Trading Ltd', 'Wide World Trading Ltd', 'Litware Trading Ltd', 'Adatum Trading Ltd', 'Proseware Trading Ltd'];
/** Donuts (round 3 P2): every legend entry named, Other last. The engine sends 12 at most and the rest as `other`. */
export const DONUTS: readonly { id: string; title: string; names: string[]; other?: number }[] = [
  { id: 'donut-3', title: 'Three slices', names: ['Pro', 'Team', 'Free'] },
  { id: 'donut-8', title: 'Eight slices', names: Array.from({ length: 8 }, (_, i) => `Channel ${i + 1} with a longer name`) },
  { id: 'donut-12', title: 'Twelve slices', names: Array.from({ length: 12 }, (_, i) => (i === 8 ? 'Plan 9 with a longer name' : `Plan ${i + 1}`)), other: 410_000 },
];

const categoryDefinition = (): DataJson =>
  ({
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'sales', title: 'Sales', columns: [{ name: 'name', type: 'text' }, { name: 'amount', type: 'money' }], source: { kind: 'file', path: 'sources/sales.csv' } }],
    parts: [
      ...CATEGORY_CHARTS.map((c) => ({ id: c.id, kind: 'bar', title: c.title, dataset: 'sales', x: { column: 'name' }, y: [{ measure: { expr: 'sum(amount)' }, label: 'Amount' }], summary: `${c.names.length} bars.` })),
      ...COMBO_CHARTS.map((c) => ({ id: c.id, kind: 'combo', title: c.title, dataset: 'sales', x: { column: 'name' }, y: [{ measure: { expr: 'sum(amount)' }, as: 'bar' }, { measure: { expr: 'sum(units)' }, as: 'line', axis: 'right' }], summary: `${c.names.length} customers.` })),
      { id: 'bars-ltd', kind: 'bar', title: 'Shared suffix rows', dataset: 'sales', x: { column: 'name' }, y: [{ measure: { expr: 'sum(amount)' }, label: 'Amount' }], summary: 'Eight companies.' },
      ...DONUTS.map((d) => ({ id: d.id, kind: 'donut', title: d.title, dataset: 'sales', slice: { column: 'name' }, value: { expr: 'sum(amount)' }, summary: `${d.names.length} slices.` })),
    ],
    layout: {
      rows: [
        { parts: [{ part: 'bars-7', span: 2 }, { part: 'bars-12', span: 2 }] },
        { parts: [{ part: 'bars-25', span: 2 }, { part: 'bars-41', span: 2 }] },
        { parts: [{ part: 'combo-7', span: 2 }, { part: 'combo-25', span: 2 }] },
        { parts: [{ part: 'combo-long', span: 2 }, { part: 'combo-inc', span: 2 }] },
        { parts: [{ part: 'bars-ltd', span: 1 }] },
        { parts: DONUTS.map((d) => ({ part: d.id, span: 1 })) },
      ],
    },
  }) as unknown as DataJson;

const categoryResults = (): PartResult[] =>
  CATEGORY_CHARTS.map((c, n) => {
    const r = seeded(31 + n);
    return ok(c.id, { kind: 'chart', chart: 'bar', x: { format: { type: 'text' }, values: c.names }, series: [{ name: 'Amount', values: c.names.map(() => Math.round(40_000 + r() * 60_000)) }], y: { label: 'Amount', format: money } });
  }).concat(
    COMBO_CHARTS.map((c, n) => {
      const r = seeded(61 + n);
      return ok(c.id, { kind: 'chart', chart: 'combo', x: { format: { type: 'text' }, values: c.names }, series: [{ name: 'Amount', values: c.names.map(() => Math.round(20_000 + r() * 20_000)), as: 'bar' }, { name: 'Units', values: c.names.map(() => Math.round(200 + r() * 200)), as: 'line', axis: 'right' }], y: { label: 'Amount', format: money }, y2: { label: 'Units', format: { type: 'number' } } });
    }),
    [ok('bars-ltd', { kind: 'chart', chart: 'bar', x: { format: { type: 'text' }, values: [...SUFFIX_BARS] }, series: [{ name: 'Amount', values: SUFFIX_BARS.map((_, i) => 30_000 + i * 7_000) }], y: { label: 'Amount', format: money } })],
    DONUTS.map((d, n) => {
      const r = seeded(91 + n);
      return ok(d.id, { kind: 'donut', slices: d.names.map((label, i) => ({ label, value: Math.round((60_000 - i * 3_000) * (0.9 + r() * 0.2)) })), ...(d.other !== undefined ? { other: d.other } : {}), format: money });
    }),
  );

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

// ---------------------------------------------------------------- regional sales (the filters page, WP-D2)

const SALES_REGIONS = ['EU', 'UK', 'US', 'APAC', 'LATAM'];
const SALES_PLANS = ['Free', 'Pro', 'Team', 'Enterprise'];
const SALES_CUSTOMERS = ['Northwind', 'Contoso', 'Fabrikam', 'Tailspin', 'Litware', 'Adatum'];
type Sale = { customer: string; region: string; plan: string; day: number; amount: number };
/** 240 orders over the 90 days, the same every run. */
const SALES: Sale[] = (() => {
  const r = seeded(7);
  return Array.from({ length: 240 }, () => ({
    customer: SALES_CUSTOMERS[Math.floor(r() * SALES_CUSTOMERS.length)] ?? 'Northwind',
    region: SALES_REGIONS[Math.floor(r() * SALES_REGIONS.length)] ?? 'EU',
    plan: SALES_PLANS[Math.floor(r() * SALES_PLANS.length)] ?? 'Pro',
    day: DAY0 + Math.floor(r() * 90),
    amount: Math.round((20 + r() * 380) * 100) / 100,
  }));
})();
const REFUSED = "That value isn't allowed here.";
const isoOfDay = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);
const CAP_SENTENCE = 'These formulas use each other too many times: written out, this one holds more than 2,000 parts';

const salesDefinition = (): DataJson =>
  ({
    schema: 'design-chamber/data@1',
    datasets: [{ id: 'sales', title: 'Sales', columns: [{ name: 'customer', type: 'text' }, { name: 'region', type: 'text' }, { name: 'plan', type: 'text' }, { name: 'day', type: 'date' }, { name: 'amount', type: 'money' }], source: { kind: 'file', path: 'sources/sales.csv' } }],
    formulas: [
      { id: 'revenue', label: 'Revenue', explain: 'The amount of every order added up.', expr: 'SUM(sales.amount)' },
      { id: 'average-order', label: 'Average order', explain: 'Revenue divided by the number of orders.', expr: 'revenue / COUNT(sales)' },
      { id: 'cap', label: 'Share of everything', explain: 'A formula built from formulas that use each other.', expr: 'cap_a + cap_b' },
    ],
    filters: [
      { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'sales', column: 'region' }], rule: { values: 'column' } },
      { id: 'plan', label: 'Plan', kind: 'multi', target: [{ dataset: 'sales', column: 'plan' }], rule: { values: SALES_PLANS } },
      { id: 'period', label: 'Period', kind: 'date-range', target: [{ dataset: 'sales', column: 'day' }], rule: { from: '2026-09-21', to: '2026-12-19', presets: ['7d', '30d', '90d', 'month'] } },
      { id: 'customer', label: 'Customer', kind: 'search', target: [{ dataset: 'sales', column: 'customer' }], rule: { maxLength: 30 } },
    ],
    parts: [
      { id: 'revenue', kind: 'number', title: 'Revenue', value: { formula: 'revenue' } },
      { id: 'orders-count', kind: 'number', title: 'Orders', value: { expr: 'COUNT(sales)' } },
      { id: 'average-order', kind: 'number', title: 'Average order', value: { formula: 'average-order' } },
      { id: 'share', kind: 'number', title: 'Share of everything', value: { formula: 'cap' } },
      { id: 'revenue-by-region', kind: 'bar', title: 'Revenue by region and plan', dataset: 'sales', x: { column: 'region' }, y: [{ measure: { formula: 'revenue' } }], series: { column: 'plan' }, stacked: true, summary: 'Click a bar to filter the page by that region.' },
      { id: 'plan-mix', kind: 'donut', title: 'Orders by plan', dataset: 'sales', slice: { column: 'plan' }, value: { expr: 'COUNT()' }, summary: 'Click a slice to filter by that plan.' },
      { id: 'orders-table', kind: 'table', title: 'Orders', dataset: 'sales', columns: [{ column: 'customer', label: 'Customer' }, { column: 'region', label: 'Region' }, { column: 'plan', label: 'Plan' }, { column: 'amount', label: 'Amount' }] },
    ],
    layout: {
      rows: [
        { parts: [{ part: 'revenue', span: 1 }, { part: 'orders-count', span: 1 }, { part: 'average-order', span: 1 }, { part: 'share', span: 1 }] },
        { parts: [{ part: 'revenue-by-region', span: 2 }, { part: 'plan-mix', span: 2 }] },
        { parts: [{ part: 'orders-table', span: 4 }] },
      ],
    },
    story: [
      { id: 'total', title: 'What came in', text: 'Revenue and orders for the regions on show.', parts: ['revenue', 'orders-count'] },
      { id: 'regions', title: 'Where it came from', text: 'Each region, split by plan.', parts: ['revenue-by-region'] },
    ],
  }) as unknown as DataJson;

/** The sales page's answer under the filters and clicks it was sent, worked out from its 240 orders like the engine does. */
const salesAnswer = (body: QueryBody): DataResultsResponse => {
  const given = body.filters ?? {};
  const rejected: DataResultsResponse['rejected'] = [];
  let rows = SALES;
  const keep = (test: (sale: Sale) => boolean): void => {
    rows = rows.filter(test);
  };
  if (Object.hasOwn(given, 'region')) {
    const v = given.region;
    if (v === '' || v === undefined) rows = rows;
    else if (typeof v === 'string' && SALES_REGIONS.includes(v)) keep((sale) => sale.region === v);
    else rejected.push({ filter: 'region', message: REFUSED });
  }
  if (Object.hasOwn(given, 'plan')) {
    const v = given.plan;
    if (Array.isArray(v) && v.length === 0) rows = rows;
    else if (Array.isArray(v) && v.every((one) => typeof one === 'string' && SALES_PLANS.includes(one))) keep((sale) => v.includes(sale.plan));
    else rejected.push({ filter: 'plan', message: REFUSED });
  }
  if (Object.hasOwn(given, 'period')) {
    const v = given.period as { from?: string; to?: string } | null;
    const valid = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= '2026-09-21' && d <= '2026-12-19';
    const from = v?.from;
    const to = v?.to;
    if (v === null || typeof v !== 'object' || (from === undefined && to === undefined)) rows = rows;
    else if ((from === undefined || valid(from)) && (to === undefined || valid(to)) && !(from !== undefined && to !== undefined && from > to)) keep((sale) => (from === undefined || isoOfDay(sale.day) >= from) && (to === undefined || isoOfDay(sale.day) <= to));
    else rejected.push({ filter: 'period', message: REFUSED });
  }
  if (Object.hasOwn(given, 'customer')) {
    const v = given.customer;
    if (v === '' || v === undefined) rows = rows;
    else if (typeof v === 'string' && /^[\p{L}\p{N} .,\-_@'&]{0,30}$/u.test(v)) keep((sale) => sale.customer.toLowerCase().includes(v.toLowerCase()));
    else rejected.push({ filter: 'customer', message: REFUSED });
  }
  for (const click of body.clicks ?? []) {
    if (click.column === 'region' || click.column === 'plan' || click.column === 'customer') keep((sale) => sale[click.column as 'region' | 'plan' | 'customer'] === click.value);
  }
  const none = rows.length === 0;
  const total = rows.reduce((sum, sale) => sum + sale.amount, 0);
  const noRows = (part: string): PartResult => ({ part, state: 'no-rows', message: null, asOf: AS_OF, stale: false, data: null });
  const results: PartResult[] = none
    ? ['revenue', 'orders-count', 'average-order', 'share', 'revenue-by-region', 'plan-mix', 'orders-table'].map(noRows)
    : [
        ok('revenue', { kind: 'number', value: Math.round(total * 100) / 100, format: money }),
        ok('orders-count', { kind: 'number', value: rows.length, format: { type: 'number' } }),
        ok('average-order', { kind: 'number', value: Math.round((total / rows.length) * 100) / 100, format: money }),
        ok('share', { kind: 'number', value: null, format: { type: 'percent' } }),
        ok('revenue-by-region', {
          kind: 'chart',
          chart: 'bar',
          stacked: true,
          x: { label: 'Region', format: { type: 'text' }, values: SALES_REGIONS },
          series: SALES_PLANS.map((plan) => ({ name: plan, values: SALES_REGIONS.map((region) => Math.round(rows.filter((s) => s.region === region && s.plan === plan).reduce((sum, s) => sum + s.amount, 0))) })),
          y: { label: 'Revenue', format: money },
        } as never),
        ok('plan-mix', { kind: 'donut', slices: SALES_PLANS.map((plan) => ({ label: plan, value: rows.filter((s) => s.plan === plan).length })).filter((slice) => slice.value > 0), format: { type: 'number' } }),
        ok('orders-table', {
          kind: 'table',
          dataset: 'sales',
          editable: false,
          columns: [
            { name: 'Customer', label: 'Customer', format: { type: 'text' } },
            { name: 'Region', label: 'Region', format: { type: 'text' } },
            { name: 'Plan', label: 'Plan', format: { type: 'text' } },
            { name: 'Amount', label: 'Amount', format: money },
          ],
          rows: rows.slice(0, 8).map((sale, i) => ({ id: `s${i}`, cells: [sale.customer, sale.region, sale.plan, sale.amount] })),
          total: rows.length,
        }),
      ];
  const wanted = body.parts;
  return {
    results: Array.isArray(wanted) ? results.filter((r) => wanted.includes(r.part)) : results,
    formulas: [
      { id: 'revenue', value: none ? null : total, reason: none ? 'there are no rows' : null },
      { id: 'average-order', value: none ? null : total / rows.length, reason: none ? 'there are no rows' : null },
      { id: 'cap', value: null, reason: CAP_SENTENCE },
    ],
    filterOptions: { region: { values: SALES_REGIONS, more: 0 } },
    readAloud: [],
    rejected,
  };
};

// ---------------------------------------------------------------- saved rows (T11)

/** `called`: with a date and time column too (the saved-many page). */
const SAVED_DATASET = (called = false): Dataset => ({
  id: 'targets',
  title: 'Quarter targets',
  columns: [
    { name: 'region', type: 'text' },
    { name: 'target', type: 'money', currency: 'EUR' },
    { name: 'owner', type: 'text' },
    { name: 'status', type: 'text', allowed: ['On track', 'At risk', 'Behind'] },
    { name: 'done', type: 'yesno' },
    { name: 'review', type: 'date' },
    ...(called ? [{ name: 'called', type: 'datetime' as const }] : []),
  ],
  source: { kind: 'saved' },
});
const SAVED_TABLE_COLUMNS: { name: string; label: string; format: ValueFormat }[] = [
  { name: 'region', label: 'Region', format: { type: 'text' } },
  { name: 'target', label: 'Target', format: { type: 'money', currency: 'EUR' } },
  { name: 'owner', label: 'Owner', format: { type: 'text' } },
  { name: 'status', label: 'Status', format: { type: 'text' } },
  { name: 'done', label: 'Done', format: { type: 'yesno' } },
  { name: 'review', label: 'Review', format: { type: 'date' } },
];
const CALLED_COLUMN: { name: string; label: string; format: ValueFormat } = { name: 'called', label: 'Called', format: { type: 'datetime' } };
const savedDefinition = (called = false): DataJson =>
  ({
    schema: 'design-chamber/data@1',
    datasets: [SAVED_DATASET(called)],
    formulas: [{ id: 'total-target', label: 'Total target', explain: 'Every region target added up.', expr: 'SUM(targets.target)' }],
    parts: [
      { id: 'total-target', kind: 'number', title: 'Total target', value: { formula: 'total-target' } },
      { id: 'regions', kind: 'number', title: 'Regions', value: { expr: 'COUNT(targets)' } },
      { id: 'target-by-region', kind: 'bar', title: 'Target by region', dataset: 'targets', x: { column: 'region' }, y: [{ measure: { expr: 'SUM(target)' }, label: 'Target' }], summary: 'Targets for each region.' },
      { id: 'targets-table', kind: 'table', title: 'Quarter targets', dataset: 'targets', editable: true, columns: [...SAVED_TABLE_COLUMNS, ...(called ? [CALLED_COLUMN] : [])].map((c) => ({ column: c.name, label: c.label })) },
    ],
    layout: {
      rows: [
        { parts: [{ part: 'total-target', span: 1 }, { part: 'regions', span: 1 }] },
        { parts: [{ part: 'target-by-region', span: 4 }] },
        { parts: [{ part: 'targets-table', span: 4 }] },
      ],
    },
  }) as unknown as DataJson;

const SAVED_SEED_ROWS = (): { id: string; values: Record<string, RowValue> }[] => [
  { id: 's_aaaaaaaaaa', values: { region: 'EU', target: 450000, owner: 'Sam', status: 'On track', done: true, review: '2026-12-01' } },
  { id: 's_bbbbbbbbbb', values: { region: 'UK', target: 210000, owner: 'Priya', status: 'At risk', done: false, review: '2026-12-05' } },
  { id: 's_cccccccccc', values: { region: 'US', target: 320000, owner: 'Jon', status: 'On track', done: false, review: '2026-12-10' } },
  { id: 's_dddddddddd', values: { region: 'APAC', target: 110000, owner: 'Mei', status: 'Behind', done: false, review: '2026-12-12' } },
  { id: 's_eeeeeeeeee', values: { region: 'LATAM', target: 90000, owner: 'Ana', status: 'At risk', done: false, review: '2026-12-15' } },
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

type QueryBody = { filters?: Record<string, unknown>; clicks?: { column: string; value: string }[]; parts?: string[]; view?: string; step?: string };
type Page = { systemTokensCss?: string; title: string; definition: () => DataJson; results: () => PartResult[]; compute?: (body: QueryBody) => DataResultsResponse; failLoads: number; change?: AgentChange; datasets: DatasetView[]; removed: Set<string>; /** Parts the agent took off the page (`dropPart`). */ droppedParts?: Set<string>; broken?: boolean; warnings?: { code: string; message: string }[] };

/** A source as the Sources panel lists it. */
const datasetView = (id: string, title: string, fields: Partial<DatasetView> = {}): DatasetView => ({
  id,
  title,
  kind: 'file',
  rows: 1_204,
  columns: 6,
  bytes: 88_400,
  status: 'fresh',
  reason: null,
  acceptedAt: AS_OF,
  by: 'you',
  source: { summary: `sources/${id}.csv`, full: null, tool: null, link: null, file: { name: `${id}.csv`, encoding: 'utf-8', delimiter: ',', sheet: null } },
  approval: 'none',
  certifiedIn: null,
  verified: null,
  loadedWith: null,
  badValues: 0,
  usedBy: [],
  ...fields,
});

/** The seeded pages' sources (the definitions above name the same ids). */
const SEED_SOURCES: Readonly<Record<string, () => DatasetView[]>> = {
  'store-performance': () => [
    datasetView('orders', 'Orders', { rows: 50_000, columns: 6, bytes: 3_412_000, source: { summary: 'sources/orders.csv', full: null, tool: null, link: null, file: { name: 'orders.csv', encoding: 'utf-8', delimiter: ',', sheet: null } }, usedBy: ['revenue', 'orders-by-day', 'by-region'] }),
    datasetView('targets', 'Targets', { rows: 12, columns: 3, bytes: 640, acceptedAt: OLD, status: 'changed-outside', reason: 'targets.csv changed on disk since it was read. Open the page again to read it.', source: { summary: 'sources/targets.csv', full: null, tool: null, link: null, file: { name: 'targets.csv', encoding: 'utf-8', delimiter: ',', sheet: null } } }),
    datasetView('by-region', 'Revenue by region', { kind: 'calc', rows: 5, columns: 2, bytes: null, source: { summary: 'From Orders, grouped by region', full: null, tool: null, link: null, file: null } }),
  ],
  // The story page reads the same orders (its parts are the store's), so its export menu has one CSV row.
  'launch-story': () => [datasetView('orders', 'Orders', { rows: 50_000, columns: 6, bytes: 3_412_000, source: { summary: 'sources/orders.csv', full: null, tool: null, link: null, file: { name: 'orders.csv', encoding: 'utf-8', delimiter: ',', sheet: null } } })],
  'support-desk': () => [
    datasetView('tickets', 'Tickets', { rows: 8_311, columns: 2, bytes: 402_000, badValues: 14, source: { summary: 'sources/tickets.csv', full: null, tool: null, link: null, file: { name: 'tickets.csv', encoding: 'utf-8', delimiter: ',', sheet: null } } }),
    datasetView('csat', 'Satisfaction survey', { rows: null, columns: 0, bytes: 12_000, status: 'unreadable', reason: 'csat.json isn’t valid JSON: a comma is missing on line 42.', source: { summary: 'sources/csat.json', full: null, tool: null, link: null, file: { name: 'csat.json', encoding: 'utf-8', delimiter: null, sheet: null } } }),
  ],
  'churn-analysis': () => [datasetView('accounts', 'Accounts', { rows: 2_480, columns: 9, bytes: 210_000 })],
  'marketing-spend': () => [datasetView('spend', 'Spend', { rows: 365, columns: 4, bytes: 18_900 })],
  'quarter-targets': () => [datasetView('targets', 'Quarter targets', { kind: 'saved', rows: 5, columns: 6, bytes: 950, source: { summary: 'Rows saved in this page', full: null, tool: null, link: null, file: null }, usedBy: ['target-by-region', 'targets-table'] })],
  'saved-full': () => [datasetView('targets', 'Quarter targets', { kind: 'saved', rows: DATA_SAVED_ROWS_MAX, columns: 6, bytes: 140_000, source: { summary: 'Rows saved in this page', full: null, tool: null, link: null, file: null }, usedBy: ['targets-table'] })],
};

/** A dataset id from a file name, as the service makes one (lower case, a letter first, unique on the page). */
const idOf = (name: string, taken: readonly string[]): string => {
  const base = (name.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'data').replace(/^(?=[0-9])/, 'd_').slice(0, 40);
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}_${n}`;
  return id;
};

export const createFakeData = (deps: FakeDataDeps): { handlers: Partial<Record<RouteKey, Handler>>; wrap: (key: RouteKey, fallback: Handler | undefined) => Handler; hooks: FakeDataHooks } => {
  const pages = new Map<string, Page>();
  const summaries = new Map<string, KnownArtifactSummary>();
  let traceFailures = 0;
  let hold = 0;
  const counts = { query: 0, trace: 0, rows: 0 };
  let lastTrace: TraceRef | null = null;
  let firstReplyTries = 0;
  let queryFailures = 0;
  let lastQueryBody: { filters: Record<string, unknown>; clicks: { column: string; value: string }[] } | null = null;
  const savedFiles = new Map<string, { sha: string; rows: { id: string; values: Record<string, RowValue> }[] }>();
  const savedUndos = new Map<string, { slug: string; dataset: string; removed: { index: number; row: { id: string; values: Record<string, RowValue> } }[]; until: number }>();
  const savedLog: { patches: { baseSha: string; ops: unknown[] }[]; undos: string[] } = { patches: [], undos: [] };
  let savedShaTick = 0;
  let savedRowCounter = 0;
  let savedUndoCounter = 0;
  const savedKey = (slug: string, dataset: string): string => `${slug}/${dataset}`;
  const nextSavedSha = (slug: string): string => {
    savedShaTick += 1;
    return `saved-${slug}-${savedShaTick}`;
  };
  const newSavedId = (): string => {
    savedRowCounter += 1;
    return `s_${savedRowCounter.toString(36).padStart(10, '0')}`;
  };
  const savedTyped = (value: RowValue | undefined, column: Dataset['columns'][number]): RowValue => {
    if (value === null || value === undefined) return null;
    if (column.type === 'text') return typeof value === 'string' ? value : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
    const typed = typeCell(value as Cell, column.type, DEFAULT_VALUE_CONTEXT, column.currency);
    return typeof typed === 'symbol' ? null : (typed as RowValue);
  };
  const savedAnswer = (slug: string, body: QueryBody): DataResultsResponse => {
    const dataset = SAVED_DATASET(slug === 'saved-many');
    const file = savedFiles.get(savedKey(slug, dataset.id)) ?? { sha: '', rows: [] };
    // The page's Region filter (`seedSavedMany`), so an added blank row is one the filter hides.
    const region = body.filters?.region;
    const doc = typeof region === 'string' && region !== '' ? { sha: file.sha, rows: file.rows.filter((row) => row.values.region === region) } : file;
    const cells = doc.rows.map((row) => dataset.columns.map((column) => savedTyped(Object.hasOwn(row.values, column.name) ? row.values[column.name] : undefined, column)));
    let total = 0;
    const byRegion = new Map<string, number>();
    for (const row of cells) {
      const target = typeof row[1] === 'number' ? row[1] : 0;
      total += target;
      const region = typeof row[0] === 'string' && row[0] !== '' ? row[0] : 'Other';
      byRegion.set(region, (byRegion.get(region) ?? 0) + target);
    }
    const results: PartResult[] = [
      ok('total-target', { kind: 'number', value: Math.round(total * 100) / 100, format: money }),
      ok('regions', { kind: 'number', value: cells.length, format: { type: 'number' } }),
      ok('target-by-region', { kind: 'chart', chart: 'bar', x: { label: 'Region', format: { type: 'text' }, values: [...byRegion.keys()] }, series: [{ name: 'Target', values: [...byRegion.values()] }], y: { label: 'Target', format: money } }),
      ok('targets-table', {
        kind: 'table',
        dataset: 'targets',
        editable: true,
        columns: slug === 'saved-many' ? [...SAVED_TABLE_COLUMNS, CALLED_COLUMN] : SAVED_TABLE_COLUMNS,
        rows: doc.rows.slice(0, DATA_TABLE_PAGE_ROWS).map((row, index) => ({ id: row.id, cells: cells[index] ?? [] })),
        total: cells.length,
        sha: doc.sha,
        ...(cells.length > DATA_TABLE_PAGE_ROWS ? { rowIds: doc.rows.map((row) => row.id) } : {}),
      } as never),
    ];
    // A page with no rows answers as the service does (`needRows` in src/shared/data/query/page.ts): a state, no data.
    if (cells.length === 0) {
      const none = file.rows.length === 0 ? ({ state: 'empty', message: NO_DATA } as const) : ({ state: 'no-rows', message: NO_ROWS } as const);
      results.forEach((result, index) => void (results[index] = { ...result, ...none, data: null }));
    }
    const wanted = body.parts;
    return {
      results: Array.isArray(wanted) ? results.filter((r) => wanted.includes(r.part)) : results,
      formulas: [{ id: 'total-target', value: Math.round(total * 100) / 100, reason: null }],
      filterOptions: slug === 'saved-many' ? { region: { values: ['EU', 'UK'], more: 0 } } : {},
      readAloud: [],
      rejected: [],
    };
  };

  const pageOf = (slug: string | undefined): Page => {
    const page = slug === undefined ? undefined : pages.get(slug);
    if (page === undefined) throw new ServiceError('not-found', 'That data page isn’t there any more.');
    return page;
  };

  const add = (slug: string, title: string, page: Omit<Page, 'title' | 'failLoads' | 'datasets' | 'removed'>, failLoads = 0): void => {
    pages.set(slug, { title, ...page, failLoads, datasets: SEED_SOURCES[slug]?.() ?? [], removed: new Set() });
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
      facts: { pending: false, counts: [{ label: 'sources', n: 3 }, { label: 'parts', n: 8 }], warnings: [] },
      warnings: [],
    };
    summaries.set(slug, summary);
    deps.addArtifact(summary);
  };

  /** The definition with the sources this fake added and removed, so the view's empty state follows them. */
  const definitionOf = (page: Page): DataJson => {
    const base = page.definition() as unknown as { datasets: { id: string }[] } & Record<string, unknown>;
    const kept = base.datasets.filter((d) => !page.removed.has(d.id));
    const added = page.datasets.filter((d) => !kept.some((k) => k.id === d.id) && !page.removed.has(d.id)).map((d) => ({ id: d.id, title: d.title, columns: [], source: { kind: 'file', path: `sources/${d.source.file?.name ?? `${d.id}.csv`}` } }));
    const parts = (base as unknown as { parts?: { id: string }[] }).parts;
    const left = page.droppedParts === undefined || parts === undefined ? parts : parts.filter((one) => !page.droppedParts?.has(one.id));
    return { ...base, datasets: [...kept, ...added], ...(left === undefined ? {} : { parts: left }) } as unknown as DataJson;
  };
  let shaTick = 0;
  const response = (slug: string, page: Page): DataPageResponse => ({
    slug,
    title: page.title,
    // A data.json that isn't JSON answers an empty definition and the parser's sentence, as the service does.
    definition: page.broken === true ? ({ schema: 'design-chamber/data@1', datasets: [], parts: [] } as unknown as DataJson) : definitionOf(page),
    definitionSha: `sha-${slug}-${shaTick}`,
    datasets: page.datasets.map((d) => ({ ...d })),
    settings: { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: false },
    history: [],
    runs: [],
    warnings: page.broken === true ? [{ code: 'data-not-json', message: "data.json isn't valid JSON yet, so this page can't be shown." }] : [...(page.warnings ?? [])],
    notice: null,
    secretFiles: [],
    ...(page.systemTokensCss !== undefined ? { systemTokensCss: page.systemTokensCss } : {}),
  });

  let pictures = 0;
  const afterChangeOf = (page: Page, result: PartResult | undefined): PartResult | undefined => (result === undefined ? undefined : afterChange(result, page.change));
  const resultOf = (slug: string, part: string): PartResult | undefined => pageOf(slug).results().find((r) => r.part === part);

  const trace = (slug: string, ref: TraceRef): DataTraceResponse => {
    const found = resultOf(slug, ref.part);
    const result = found === undefined ? undefined : afterChange(found, pageOf(slug).change);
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
    } else if (data?.kind === 'chart' && ref.slot === 'point') {
      // A bar or point: its own value, so a number the agent changed traces to the new one.
      const chart = data as { x?: { values?: unknown[] }; series?: { name: string; values: unknown[] }[]; y?: { format?: ValueFormat } };
      const at = (chart.x?.values ?? []).indexOf(ref.key.x);
      const series = (chart.series ?? []).find((s) => s.name === ref.key.series) ?? chart.series?.[0];
      const value = at >= 0 ? series?.values[at] : undefined;
      raw = typeof value === 'number' ? value : null;
      shown = formatValue(raw, chart.y?.format ?? { type: 'number' }, { locale: 'en-US' });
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
      // A grouped slice names its groups, as the service does (round 4 P2).
      ...(ref.key.x === 'Other' || ref.key.members !== undefined ? { group: `Other: ${(ref.key.members?.length ?? 0) + (ref.key.rest === true ? 1 : 0)} groups: ${(ref.key.members ?? []).slice(0, 8).join(', ')}${ref.key.rest === true ? ' and more' : ''}` } : {}),
    };
  };

  const rows = (body: { dataset?: string; ref?: TraceRef; offset?: number; limit?: number }): DataRowsResponse => {
    const total = body.ref !== undefined ? (body.ref.slot === 'cell' ? 1 : 1_204) : ORDERS_TOTAL;
    const offset = Math.max(0, Math.floor(body.offset ?? 0));
    const limit = Math.max(0, Math.min(100, Math.floor(body.limit ?? 100)));
    const list: RowValue[][] = [];
    for (let i = offset; i < Math.min(total, offset + limit); i += 1) list.push(orderRow(body.ref !== undefined ? i * 37 : i));
    const answer: DataRowsResponse & { text?: string[][] } = { columns: ORDER_COLUMNS.map((c) => ({ name: c.name, type: c.type })), rows: list, total };
    // A dataset's own first rows come with the file's text too (round 3 P5): dates and amounts as the CSV wrote them.
    if (body.dataset !== undefined && body.ref === undefined) {
      answer.text = list.map((row) => row.map((v, i) => (v === null ? '' : ORDER_COLUMNS[i]?.type === 'date' && typeof v === 'number' ? new Date(v * 86_400_000).toISOString().slice(0, 10) : typeof v === 'number' ? v.toFixed(2) : String(v))));
    }
    return answer;
  };

  const wait = (): Promise<void> => (hold > 0 ? new Promise((resolve) => setTimeout(resolve, hold)) : Promise.resolve());

  // T13: comments on a data page's parts, as the service keeps them, and hand edits to its data.json (route 20).
  const comments = new Map<string, TypedComment[]>();
  const commentsOf = (slug: string): TypedComment[] => comments.get(slug) ?? [];
  const sentPrompts: string[] = [];
  let commentSerial = 0;
  const commentChanged = (slug: string): void => deps.emitEvent({ slug, kind: 'comments' });
  const commentRoutes: Partial<Record<RouteKey, Handler>> = {
    'POST /designs/:slug/comments': (req) => {
      const slug = req.params.slug ?? '';
      pageOf(slug);
      const body = req.body as { anchor?: unknown; body?: string };
      const anchor = parseDataAnchorInput(body.anchor);
      if (anchor === null) throw new ServiceError('invalid', 'That comment has no place on this page.');
      commentSerial += 1;
      const comment: TypedComment = { id: `c_data${String(commentSerial).padStart(4, '0')}`, anchor, body: String(body.body), status: 'open', created: new Date().toISOString(), sentAt: null, sentVersion: null };
      comments.set(slug, [...commentsOf(slug), comment]);
      commentChanged(slug);
      return { comment };
    },
    'PATCH /designs/:slug/comments/:id': (req) => {
      const slug = req.params.slug ?? '';
      const comment = commentsOf(slug).find((one) => one.id === req.params.id);
      if (comment === undefined) throw new ServiceError('not-found', 'That comment no longer exists.');
      const patch = req.body as { body?: string; status?: TypedComment['status'] };
      if (typeof patch.body === 'string') comment.body = patch.body;
      if (patch.status !== undefined) comment.status = patch.status;
      commentChanged(slug);
      return { comment: { ...comment } };
    },
    'DELETE /designs/:slug/comments/:id': (req) => {
      const slug = req.params.slug ?? '';
      comments.set(slug, commentsOf(slug).filter((one) => one.id !== req.params.id));
      commentChanged(slug);
      return { ok: true };
    },
    'POST /designs/:slug/comments/mark-sent': (req) => {
      const slug = req.params.slug ?? '';
      const ids = new Set((req.body as { ids?: string[] }).ids ?? []);
      const changed = commentsOf(slug).filter((one) => ids.has(one.id));
      for (const comment of changed) {
        comment.status = 'sent';
        comment.sentAt = new Date().toISOString();
      }
      commentChanged(slug);
      return { comments: changed };
    },
    'POST /data/:slug/edits': (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      const body = req.body as { baseSha?: string; ops?: unknown };
      if (body.baseSha !== `sha-${slug}-${shaTick}`) throw new ServiceError('stale', 'This data page changed since you opened it.');
      const ops = parseDataEditOps(body.ops);
      if (!ops.ok) throw new ServiceError(ops.refusal.code, ops.refusal.message);
      const definition = definitionOf(page);
      const applied = applyDataEdits(structuredClone(definition) as unknown as Record<string, unknown>, definition, ops.ops);
      if (!applied.ok) throw new ServiceError(applied.refusal.code, applied.refusal.message);
      const next = applied.raw as unknown as DataJson;
      page.definition = () => next;
      page.droppedParts = undefined;
      shaTick += 1;
      // A chart shown as a donut draws from the same numbers in the donut's shape, as the service's query would.
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
      return response(slug, page);
    },
  };

  const handlers: Partial<Record<RouteKey, Handler>> = {
    ...commentRoutes,
    'GET /data/:slug': (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      if (page.failLoads > 0) {
        page.failLoads -= 1;
        throw new ServiceError('internal', 'Design Chamber’s service couldn’t read data.json.');
      }
      return { ...response(slug, page), comments: commentsOf(slug).map((one) => ({ ...one })) };
    },
    'POST /data/:slug/query': async (req): Promise<DataResultsResponse> => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      counts.query += 1;
      await wait();
      if (queryFailures > 0) {
        queryFailures -= 1;
        throw new ServiceError('internal', 'Design Chamber’s service isn’t answering.');
      }
      const body = (req.body ?? {}) as QueryBody;
      lastQueryBody = { filters: body.filters ?? {}, clicks: body.clicks ?? [] };
      if (page.compute !== undefined) return page.compute(body);
      let all = page.results();
      if (slug === 'support-desk') {
        firstReplyTries += body.parts === undefined || body.parts.includes('first-reply') ? 1 : 0;
        all = supportResults(firstReplyTries <= 1);
      }
      all = all.map((r) => afterChange(r, page.change));
      const results = Array.isArray(body.parts) ? all.filter((r) => body.parts?.includes(r.part)) : all;
      return { results, formulas: [], filterOptions: {}, readAloud: slug === 'launch-story' ? readAloudFor(definitionOf(page), all, body.view, body.step) : [], rejected: [] };
    },
    'POST /data/:slug/trace': (req) => {
      const slug = req.params.slug ?? '';
      pageOf(slug);
      counts.trace += 1;
      const ref = (req.body as { ref: TraceRef }).ref;
      lastTrace = ref;
      if (traceFailures > 0) {
        traceFailures -= 1;
        throw new ServiceError('internal', 'The numbers couldn’t be read just now.');
      }
      const traced = trace(slug, ref);
      if (pageOf(slug).compute !== undefined) {
        // The filters it was sent, in the engine's words ("Region is EU").
        const sent = ((req.body as { filters?: Record<string, unknown> }).filters ?? {});
        const labels: Record<string, string> = { region: 'Region', plan: 'Plan', period: 'Period', customer: 'Customer' };
        traced.filters = Object.entries(sent).filter(([, v]) => v !== '' && !(Array.isArray(v) && v.length === 0)).map(([k, v]) => `${labels[k] ?? k} is ${Array.isArray(v) ? v.join(' or ') : typeof v === 'object' && v !== null ? `${(v as { from?: string }).from ?? ''} to ${(v as { to?: string }).to ?? ''}` : String(v)}`);
        traced.dataset = { id: 'sales', title: 'Sales' };
        traced.rowsTotal = SALES.length;
        traced.rowsUsed = salesAnswer({ filters: sent }).results.find((r) => r.part === 'orders-count' && r.state === 'ok')?.data !== null ? (salesAnswer({ filters: sent }).results.find((r) => r.part === 'orders-count')?.data as { value?: number } | null)?.value ?? 0 : 0;
        if (ref.part === 'revenue' || ref.part === 'average-order') traced.formula = { text: ref.part === 'revenue' ? 'SUM(sales.amount)' : 'revenue / COUNT(sales)', explain: ref.part === 'revenue' ? 'The amount of every order added up.' : 'Revenue divided by the number of orders.' };
      }
      return traced;
    },
    'GET /data/:slug/parts/:part/picture': (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      const part = (definitionOf(page).parts as Part[]).find((one) => one.id === req.params.part);
      if (part === undefined) throw new ServiceError('not-found', 'That part isn’t on this page.');
      if (part.kind === 'text' || part.kind === 'filter') throw new ServiceError('invalid', TEXT_PART_PICTURE);
      const scheme = req.query.scheme === 'dark' ? 'dark' : req.query.scheme === 'light' ? 'light' : null;
      const width = Number(req.query.width);
      const height = Number(req.query.height);
      if (scheme === null || !Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 40) throw new ServiceError('bad-request', 'Ask for a light or dark picture with a width and a height.');
      pictures += 1;
      const found = afterChangeOf(page, resultOf(slug, part.id));
      const data = found?.data;
      // The real engine puts the part's title in its result; the sample results leave it empty.
      const result = found !== undefined && data !== null && data !== undefined && 'title' in part ? { ...found, data: { ...data, title: part.title ?? '' } as PartResultData } : found;
      return drawPartPicture(part, result, { scheme, width, height }, { inset: PART_PICTURE_INSET });
    },
    'POST /data/:slug/rows': (req) => {
      pageOf(req.params.slug);
      counts.rows += 1;
      return rows((req.body ?? {}) as { dataset?: string; ref?: TraceRef; offset?: number; limit?: number });
    },
    'POST /data/:slug/sources/preview': (req) => {
      const slug = req.params.slug ?? '';
      pageOf(slug);
      const body = (req.body ?? {}) as DataPreviewBody;
      if (typeof body.uploadId !== 'string') throw new ServiceError('bad-request', 'Preview an upload or one of the page’s sources, one of the two.');
      const upload = uploads.get(body.uploadId);
      if (upload === undefined || upload.deleted) throw new ServiceError('not-found', 'That upload is gone or has expired. Add the file again.');
      const name = body.name ?? 'book.xlsx';
      if (!/\.xlsx$/i.test(name)) return refusedPreview("This file isn't a workbook.");
      if (/broken/i.test(name)) return refusedPreview("This isn't an Excel workbook Design Chamber can read. Save it as CSV first, then add it.");
      const book = bookFor(name);
      if (previewFailures > 0) {
        previewFailures -= 1;
        throw new ServiceError('conflict', 'The file changed while it was read.');
      }
      const chosenName = body.sheet ?? book.find((sheet) => !sheet.hidden)?.name ?? book[0]?.name;
      const sheet = book.find((one) => one.name === chosenName);
      if (sheet === undefined) return refusedPreview("The sheet this data came from isn't in the file any more. Pick a sheet.", sheetsOf(book));
      if (sheet.columns.length === 0) return refusedPreview('This sheet has no rows.', sheetsOf(book, sheet));
      const asData = sheet.unsure === true && body.read?.header === false;
      const names = asData ? sheet.columns.map((_, n) => `Column ${n + 1}`) : sheet.columns.map((column) => column.name);
      const previewRows = asData ? [sheet.columns.map((column) => column.name), ...sheet.preview] : sheet.preview;
      return {
        refused: null,
        encoding: 'utf-8',
        delimiter: null,
        header: !asData,
        headerSure: sheet.unsure !== true || body.read?.header !== undefined,
        decimal: '.',
        dateOrder: null,
        sheets: sheetsOf(book, sheet),
        columns: sheet.columns.map((column, at) => {
          const type = body.columns?.find((one) => one.name === names[at])?.type ?? column.type;
          return { name: names[at] ?? '', type, bad: type === 'number' ? previewRows.filter((row) => Number.isNaN(Number(row[at]))).length : 0 };
        }),
        rows: previewRows.slice(0, DATA_PREVIEW_ROWS),
        duplicateNames: [],
      } satisfies DataPreviewResponse;
    },
    'POST /data/:slug/sources': async (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      const body = req.body as AddDataSourceBody;
      const upload = takeUpload(body.uploadId);
      log.adds.push({ slug, name: body.name, uploadId: body.uploadId, read: body.read, columns: body.columns, ...(body.sheet === undefined ? {} : { sheet: body.sheet }) });
      await wait();
      refuseIfAsked();
      const id = idOf(body.name, page.datasets.map((d) => d.id));
      const delimiter = body.read.delimiter ?? null;
      page.datasets.push(
        datasetView(id, body.name.replace(/\.[^.]*$/, ''), {
          rows: Math.max(1, Math.round(upload.total / 48)),
          columns: body.columns.length,
          bytes: Math.round((upload.total * 3) / 4),
          acceptedAt: new Date().toISOString(),
          source: { summary: `sources/${body.name}`, full: null, tool: null, link: null, file: { name: body.name, encoding: body.read.encoding ?? 'utf-8', delimiter, sheet: body.sheet ?? null } },
        }),
      );
      return changed(slug, page);
    },
    'POST /data/:slug/sources/:dataset/replace': async (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      const id = req.params.dataset ?? '';
      const body = req.body as { uploadId: string; sheet?: string };
      const upload = takeUpload(body.uploadId);
      log.replaces.push({ slug, dataset: id, uploadId: body.uploadId, ...(body.sheet === undefined ? {} : { sheet: body.sheet }) });
      await wait();
      refuseIfAsked();
      const at = page.datasets.findIndex((d) => d.id === id);
      if (at < 0) throw new ServiceError('not-found', 'That source isn’t on this page any more.');
      const was = page.datasets[at] as DatasetView;
      page.datasets[at] = { ...was, status: 'fresh', reason: null, rows: Math.max(1, Math.round(upload.total / 48)), bytes: Math.round((upload.total * 3) / 4), acceptedAt: new Date().toISOString() };
      return changed(slug, page);
    },
    'POST /data/:slug/sources/:dataset/remove': (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      const id = req.params.dataset ?? '';
      const at = page.datasets.findIndex((d) => d.id === id);
      if (at < 0) throw new ServiceError('not-found', 'That source isn’t on this page any more.');
      const [gone] = page.datasets.splice(at, 1);
      page.removed.add(id);
      log.removes.push({ slug, dataset: id });
      undoN += 1;
      const undoId = `undo-${undoN}`;
      undos.set(undoId, { slug, dataset: gone as DatasetView, at });
      changed(slug, page);
      return { undoId };
    },
    'POST /data/:slug/sources/undo': (req) => {
      const slug = req.params.slug ?? '';
      const page = pageOf(slug);
      const { undoId } = req.body as { undoId: string };
      log.undos.push(undoId);
      const kept = undos.get(undoId);
      if (kept === undefined || kept.slug !== slug) throw new ServiceError('conflict', 'It’s too late to undo that: the removed file has been cleared.');
      undos.delete(undoId);
      page.removed.delete(kept.dataset.id);
      page.datasets.splice(Math.min(kept.at, page.datasets.length), 0, kept.dataset);
      return changed(slug, page);
    },
    'PATCH /data/:slug/saved/:dataset': (req) => {
      const slug = req.params.slug ?? '';
      const datasetId = req.params.dataset ?? '';
      pageOf(slug);
      const body = (req.body ?? {}) as { baseSha?: unknown; ops?: unknown };
      savedLog.patches.push({ baseSha: String(body.baseSha ?? ''), ops: Array.isArray(body.ops) ? body.ops : [] });
      const ops = parseSavedOps(body.ops);
      if (!ops.ok) throw new ServiceError(ops.refusal.code, ops.refusal.message);
      const key = savedKey(slug, datasetId);
      let doc = savedFiles.get(key);
      if (doc === undefined) {
        doc = { sha: nextSavedSha(slug), rows: [] };
        savedFiles.set(key, doc);
      }
      if (ops.ops.length === 0) return { sha: doc.sha, rows: doc.rows, undoId: null } satisfies SavedRowsResponse;
      if (typeof body.baseSha !== 'string') throw new ServiceError('bad-request', 'Say which saved rows you saw with "baseSha".');
      if (body.baseSha !== doc.sha) throw new ServiceError('stale', SAVED_SENTENCES.stale);
      const dataset = SAVED_DATASET(slug === 'saved-many');
      const live = doc.rows.map((row) => row.id);
      const applied = applySavedOps({ dataset, rows: doc.rows, live, ops: ops.ops, now: new Date().toISOString(), newId: newSavedId });
      if (!applied.ok) throw new ServiceError(applied.refusal.code, applied.refusal.message);
      const nextRows = (applied.rows as { id: string; values: Record<string, RowValue> }[]).map((row) => ({ id: row.id, values: row.values }));
      let undoId: string | null = null;
      if (applied.removed.length > 0) {
        savedUndoCounter += 1;
        undoId = `su_${savedUndoCounter.toString(16).padStart(20, '0')}`;
        savedUndos.set(undoId, { slug, dataset: datasetId, removed: applied.removed as { index: number; row: { id: string; values: Record<string, RowValue> } }[], until: Date.now() + 30_000 });
      }
      doc = { sha: nextSavedSha(slug), rows: nextRows };
      savedFiles.set(key, doc);
      return { sha: doc.sha, rows: doc.rows, undoId } satisfies SavedRowsResponse;
    },
    'POST /data/:slug/saved/:dataset/undo': (req) => {
      const slug = req.params.slug ?? '';
      const datasetId = req.params.dataset ?? '';
      pageOf(slug);
      const body = (req.body ?? {}) as { undoId?: unknown };
      const undoId = typeof body.undoId === 'string' ? body.undoId : '';
      savedLog.undos.push(undoId);
      const undo = savedUndos.get(undoId);
      if (undo === undefined || undo.slug !== slug || undo.dataset !== datasetId || undo.until < Date.now()) throw new ServiceError('not-found', SAVED_SENTENCES.undoGone);
      savedUndos.delete(undoId);
      const key = savedKey(slug, datasetId);
      const doc = savedFiles.get(key) ?? { sha: nextSavedSha(slug), rows: [] };
      const ids = new Set(doc.rows.map((row) => row.id));
      const rows = [...doc.rows];
      for (const one of [...undo.removed].reverse()) {
        const id = one.row.id;
        if (typeof id !== 'string' || ids.has(id)) continue;
        rows.splice(Math.min(one.index, rows.length), 0, one.row);
        ids.add(id);
      }
      const next = { sha: nextSavedSha(slug), rows };
      savedFiles.set(key, next);
      return { sha: next.sha, rows: next.rows, undoId: null } satisfies SavedRowsResponse;
    },
  };

  // ---------------------------------------------------------------- staged uploads and new pages
  type Upload = { total: number; received: number; chunks: number; deleted: boolean; used: boolean };
  const uploads = new Map<string, Upload>();
  const undos = new Map<string, { slug: string; dataset: DatasetView; at: number }>();
  let uploadN = 0;
  let undoN = 0;
  let slowChunk = 0;
  let addFailures = 0;
  let previewFailures = 0;
  let uploadFailures = 0;
  let addFailMessage = 'The service couldn’t read the file.';
  let createFailures = 0;
  const log: FakeDataLog = { uploads: [], adds: [], replaces: [], removes: [], undos: [], creates: [], prompts: [] };
  let slowCreate = 0;
  const logUpload = (id: string): void => {
    const upload = uploads.get(id);
    if (upload === undefined) return;
    const row = log.uploads.find((u) => u.id === id);
    const entry = { id, total: upload.total, chunks: upload.chunks, deleted: upload.deleted, used: upload.used };
    if (row) Object.assign(row, entry);
    else log.uploads.push(entry);
  };
  const takeUpload = (id: string): Upload => {
    const upload = uploads.get(id);
    if (upload === undefined || upload.deleted || upload.used) throw new ServiceError('not-found', 'That upload is gone or has expired. Send the file again.');
    if (upload.received < upload.total) throw new ServiceError('bad-request', 'The file didn’t arrive in full. Send it again.');
    upload.used = true;
    logUpload(id);
    return upload;
  };
  const refuseIfAsked = (): void => {
    if (addFailures <= 0) return;
    addFailures -= 1;
    throw new ServiceError('invalid', addFailMessage);
  };
  const changed = (slug: string, page: Page): DataPageResponse => {
    shaTick += 1;
    deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    return response(slug, page);
  };

  const own: Partial<Record<RouteKey, Handler>> = {
    'POST /uploads': (req) => {
      uploadN += 1;
      const uploadId = `u_fakedata${String(uploadN).padStart(8, '0')}`;
      const body = req.body as CreateUploadBody;
      // One data file is staged at a time, as the service holds it.
      if ([...uploads.values()].some((upload) => !upload.deleted && !upload.used)) throw new ServiceError('conflict', 'Another data file is still uploading. Wait a moment and try again.');
      uploads.set(uploadId, { total: body.total, received: 0, chunks: 0, deleted: false, used: false });
      logUpload(uploadId);
      return { uploadId };
    },
    'PUT /uploads/:id/:index': async (req) => {
      const id = req.params.id ?? '';
      const upload = uploads.get(id);
      if (upload === undefined || upload.deleted) throw new ServiceError('not-found', 'That upload is gone or has expired. Send the file again.');
      if (uploadFailures > 0) {
        uploadFailures -= 1;
        throw new ServiceError('internal', 'The connection dropped.');
      }
      const { data } = req.body as { data: string };
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new ServiceError('bad-request', 'This part of the file isn’t valid base64. Send the file again.');
      if (slowChunk > 0) await new Promise((resolve) => setTimeout(resolve, slowChunk));
      upload.received += data.length;
      upload.chunks += 1;
      logUpload(id);
      return { received: upload.received, complete: upload.received >= upload.total };
    },
    'DELETE /uploads/:id': (req) => {
      const id = req.params.id ?? '';
      const upload = uploads.get(id);
      if (upload === undefined) throw new ServiceError('not-found', 'That upload is gone.');
      upload.deleted = true;
      logUpload(id);
      return { ok: true };
    },
    'POST /artifacts': async (req) => {
      const body = req.body as CreateArtifactBody;
      log.creates.push({ title: body.title, brief: body.brief });
      if (slowCreate > 0) await new Promise((resolve) => setTimeout(resolve, slowCreate));
      if (createFailures > 0) {
        createFailures -= 1;
        throw new ServiceError('internal', 'Design Chamber’s service couldn’t make the folder.');
      }
      let slug = body.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'data-page';
      for (let n = 2; pages.has(slug); n += 1) slug = `${slug.replace(/-\d+$/, '')}-${n}`;
      add(slug, body.title, { definition: emptyDefinition, results: () => [] });
      pages.set(slug, { ...(pages.get(slug) as Page), datasets: [] });
      return { slug, summary: summaries.get(slug) };
    },
    // As the real service: an item of a newer type has no design detail; its chat link is on its library summary.
    'GET /designs/:slug': () => {
      throw new ServiceError('conflict', 'That item isn’t a design.');
    },
    'PATCH /designs/:slug': (req) => {
      const slug = req.params.slug ?? '';
      const summary = summaries.get(slug);
      if (summary === undefined) throw new ServiceError('not-found', 'That data page isn’t there any more.');
      const body = (req.body ?? {}) as { sessionId?: string | null };
      if (body.sessionId !== undefined) linkPage(slug, body.sessionId);
      return { design: null, artifact: summaries.get(slug) };
    },
  };

  const linkPage = (slug: string, sessionId: string | null): void => {
    const summary = summaries.get(slug);
    if (summary === undefined) return;
    const next = { ...summary, sessionId };
    summaries.set(slug, next);
    deps.updateArtifact(next);
  };

  const checksRunning = new Set<string>();
  const checksAt = new Map<string, string>();
  const checksOf = (slug: string): ChecksResponse => {
    const message = (f: CheckFindingData): CheckFinding => withMessage(f, []);
    const render: CheckFindingData[] =
      slug === 'store-performance'
        ? [
            { code: 'data-number-clipped', file: 'data.json', screen: 'dashboard', viewport: 'beside-chat', detail: 'Revenue' },
            { code: 'data-label-cut', file: 'data.json', screen: 'dashboard', viewport: 'full', detail: 'Orders by day' },
          ]
        : [];
    const findings = sortFindings(render.map(message));
    const running = checksRunning.has(slug);
    return {
      static: { findings: [], partial: false, at: new Date(NOW - 60_000).toISOString() },
      render: { state: running ? 'running' : 'fresh', at: checksAt.get(slug) ?? new Date(NOW - 20 * 60_000).toISOString(), artboards: 4, skipped: 0, findings },
      counts: countFindings(findings),
      canRun: checksRunning.size === 0,
      browser: true,
    };
  };
  const shared: Partial<Record<RouteKey, Handler>> = {
    'POST /designs/:slug/prompt': (req) => {
      const slug = req.params.slug ?? '';
      log.prompts.push(slug);
      const title = summaries.get(slug)?.title ?? slug;
      const chip: DesignChip = { providerId: CHIP_PROVIDER_ID, id: `design:${slug}`, title, url: chipUrlOf('design', slug, ''), text: 'Continue this data page.', data: { slug, kind: 'data' } };
      const asked = req.body as { purpose?: string; commentIds?: string[]; text?: string };
      if (asked.purpose === 'revision') {
        const open = commentsOf(slug).filter((one) => one.status === 'open' && (asked.commentIds === undefined || asked.commentIds.includes(one.id)));
        const lines = open.map((one) => `${String((one.anchor as { part?: unknown }).part)} ${dataAnchorWords(one.anchor as never)}: ${one.body}`);
        sentPrompts.push(lines.join('\n'));
        return { text: `[Design Chamber] Comments on "${title}".\n${lines.join('\n')}`, commentIds: open.map((one) => one.id), omitted: [], chip, handEdits: null };
      }
      if (asked.purpose === 'ask') sentPrompts.push(asked.text ?? '');
      return { text: `[Design Chamber] Continue the data page "${title}".`, commentIds: [], omitted: [], chip, handEdits: null };
    },
    // A data page's ZIP: the service answers at once with the saved file (WP-D8); the answer has no notes field.
    'POST /designs/:slug/export': (req) => {
      const slug = req.params.slug ?? '';
      pageOf(slug);
      return { path: `C:\\Users\\you\\Downloads\\${slug}.zip`, bytes: 48_210, format: (req.body as { format?: string } | undefined)?.format ?? 'zip' };
    },
    // A data page's checks (round 4 P3): Store performance has a warning and a note from its last check, the rest pass.
    'GET /designs/:slug/checks': (req): ChecksResponse => checksOf(req.params.slug ?? ''),
    'POST /designs/:slug/checks/run': (req): ChecksRunResponse => {
      const slug = req.params.slug ?? '';
      checksRunning.add(slug);
      deps.emitEvent({ slug, kind: 'checks' });
      setTimeout(() => {
        checksRunning.delete(slug);
        checksAt.set(slug, new Date().toISOString());
        deps.emitEvent({ slug, kind: 'checks' });
      }, 600);
      return { state: 'running' };
    },
  };

  const missing = (key: RouteKey): Handler => () => {
    throw new ServiceError('internal', `The fake service does not implement ${key}.`);
  };
  const wrap = (key: RouteKey, fallback: Handler | undefined): Handler => {
    const next = fallback ?? missing(key);
    // The upload routes: a data-file upload, or one of this fake's ids; anything else is another fake's upload.
    if (key === 'POST /uploads') return (req) => ((req.body as CreateUploadBody | undefined)?.purpose === 'data-file' ? own[key]?.(req) : next(req));
    if (key === 'PUT /uploads/:id/:index' || key === 'DELETE /uploads/:id') return (req) => (uploads.has(req.params.id ?? '') ? own[key]?.(req) : next(req));
    if (key === 'POST /artifacts') return (req) => ((req.body as CreateArtifactBody | undefined)?.type === 'data' ? own[key]?.(req) : next(req));
    const mine = shared[key] ?? own[key];
    if (mine === undefined) return next;
    return (req) => (pages.has(req.params.slug ?? '') ? mine(req) : next(req));
  };

  const hooks: FakeDataHooks = {
    failUploads: (n: number) => {
      uploadFailures = n;
    },
    failPreviews: (n: number) => {
      previewFailures = n;
    },
    seed: () => {
      if (pages.size > 0) return;
      add('store-performance', 'Store performance', { definition: storeDefinition, results: storeResults });
      add('support-desk', 'Support desk', { definition: supportDefinition, results: () => supportResults(false) });
      add('category-counts', 'Category counts', { definition: categoryDefinition, results: categoryResults });
      add('quarterly-review', 'Quarterly review', { definition: emptyDefinition, results: () => [] });
      add('churn-analysis', 'Churn analysis', { definition: unlaidDefinition, results: () => [] });
      add('marketing-spend', 'Marketing spend', { definition: spendDefinition, results: () => [ok('total-spend', { kind: 'number', value: 48_210, format: money })] }, 1);
    },
    link: linkPage,
    putComment: (slug, anchor, body) => {
      commentRoutes['POST /designs/:slug/comments']?.({ params: { slug }, query: {}, body: { anchor, body } });
    },
    commentLog: (slug) => ({ comments: commentsOf(slug).map((one) => ({ ...one })), prompts: [...sentPrompts] }),
    seedStory: () => {
      hooks.seed();
      if (!pages.has('launch-story')) add('launch-story', 'Launch review', { definition: storyDefinition, results: storeResults });
    },
    seedFilters: (stepRegions) => {
      if (pages.has('regional-sales')) return;
      const stepped = (): DataJson => {
        const base = salesDefinition();
        return stepRegions === undefined ? base : { ...base, story: (base.story ?? []).map((step, i) => ({ ...step, filters: { region: stepRegions[i] ?? '' } })) };
      };
      add('regional-sales', 'Regional sales', { definition: stepped, results: () => salesAnswer({}).results, compute: salesAnswer });
    },
    seedSaved: () => {
      if (pages.has('quarter-targets')) return;
      savedFiles.set(savedKey('quarter-targets', 'targets'), { sha: `saved-quarter-targets-0`, rows: SAVED_SEED_ROWS() });
      savedShaTick += 1;
      add('quarter-targets', 'Quarter targets', {
        definition: () => savedDefinition(),
        results: () => savedAnswer('quarter-targets', {}).results,
        compute: (body) => savedAnswer('quarter-targets', body),
      });
    },
    seedSavedFull: () => {
      if (pages.has('saved-full')) return;
      const rows: { id: string; values: Record<string, RowValue> }[] = Array.from({ length: DATA_SAVED_ROWS_MAX }, (_, i) => ({ id: `s_f${i.toString(36).padStart(9, '0')}`, values: (i === 0 ? { region: 'EU', target: 1 } : {}) as Record<string, RowValue> }));
      savedFiles.set(savedKey('saved-full', 'targets'), { sha: 'saved-saved-full-0', rows });
      savedShaTick += 1;
      add('saved-full', 'All targets', {
        definition: () => savedDefinition(),
        results: () => savedAnswer('saved-full', {}).results,
        compute: (body) => savedAnswer('saved-full', body),
      });
    },
    seedSavedMany: () => {
      if (pages.has('saved-many')) return;
      const rows = Array.from({ length: 150 }, (_, i) => ({ id: `s_m${i.toString(36).padStart(9, '0')}`, values: { region: i % 3 === 0 ? 'UK' : 'EU', target: 1000 + i, owner: `Owner ${i + 1}`, called: '2026-12-23T10:00:45Z' } as Record<string, RowValue> }));
      savedFiles.set(savedKey('saved-many', 'targets'), { sha: 'saved-saved-many-0', rows });
      savedShaTick += 1;
      add('saved-many', 'Many targets', {
        definition: () => ({ ...(savedDefinition(true) as unknown as Record<string, unknown>), filters: [{ id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'targets', column: 'region' }], rule: { values: 'column' } }] }) as unknown as DataJson,
        results: () => savedAnswer('saved-many', {}).results,
        compute: (body) => savedAnswer('saved-many', body),
      });
    },
    agentEditSaved: (slug, dataset, rowId, column, value) => {
      const key = savedKey(slug, dataset);
      const doc = savedFiles.get(key);
      if (doc === undefined) return;
      const row = doc.rows.find((one) => one.id === rowId);
      if (row === undefined) return;
      // A new file, as the agent's write is: answers already sent keep the rows they had.
      savedFiles.set(key, { sha: nextSavedSha(slug), rows: doc.rows.map((one) => (one === row ? { id: one.id, values: { ...one.values, [column]: value } } : one)) });
    },
    savedLog: () => ({ patches: savedLog.patches.map((one) => ({ ...one })), undos: [...savedLog.undos] }),
    lastQuery: () => lastQueryBody,
    failQueries: (n) => {
      queryFailures = Math.max(0, n);
    },
    holdQueries: (ms) => {
      hold = Math.max(0, ms);
    },
    counts: () => ({ ...counts }),
    lastTrace: () => lastTrace,
    failTraces: (n) => {
      traceFailures = Math.max(0, n);
    },
    agentWrite: (slug, title, change) => {
      const page = pages.get(slug);
      const summary = summaries.get(slug);
      if (page === undefined || summary === undefined) return;
      page.title = title;
      if (change !== undefined) page.change = change;
      const next = { ...summary, title, updated: new Date().toISOString() };
      summaries.set(slug, next);
      deps.updateArtifact(next);
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    },
    breakJson: (slug, broken) => {
      const page = pages.get(slug);
      if (page === undefined) return;
      page.broken = broken;
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    },
    setDatasetTitle: (slug, id, title) => {
      const page = pages.get(slug);
      if (page === undefined) return;
      page.datasets = page.datasets.map((d) => (d.id === id ? { ...d, title } : d));
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    },
    setSystemTokens: (slug, css) => {
      const page = pages.get(slug);
      if (page === undefined) return;
      if (css === null) delete page.systemTokensCss;
      else page.systemTokensCss = css;
      deps.emitEvent({ slug, kind: 'files', files: ['system/tokens.css'] });
    },
    titleOf: (slug) => pages.get(slug)?.title ?? null,
    setWarnings: (slug, warnings) => {
      const page = pages.get(slug);
      if (page === undefined) return;
      page.warnings = warnings;
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    },
    slowUploads: (ms) => {
      slowChunk = Math.max(0, ms);
    },
    failAdds: (n, message) => {
      addFailures = Math.max(0, n);
      if (message !== undefined) addFailMessage = message;
    },
    slowCreates: (ms) => {
      slowCreate = Math.max(0, ms);
    },
    failCreates: (n) => {
      createFailures = Math.max(0, n);
    },
    log: () => structuredClone(log),
    dropPart: (slug, part) => {
      const page = pages.get(slug);
      if (page === undefined) return;
      page.droppedParts = new Set([...(page.droppedParts ?? []), part]);
      deps.emitEvent({ slug, kind: 'files', files: ['data.json'] });
    },
    pictureCount: () => pictures,
    remove: (slug) => {
      pages.delete(slug);
      summaries.delete(slug);
      deps.removeArtifact(slug);
      deps.emitEvent({ slug, kind: 'removed' });
    },
  };

  return { handlers, wrap, hooks };
};
