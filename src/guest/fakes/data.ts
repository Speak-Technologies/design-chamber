// Fake routes for Data (documentation/specs/phase-4-data-technical.md §4), answering as the real service does
// (src/service/routes/data.ts) over data pages held in memory, with the same shared engine: the readers
// (`readSourceFile`), the content sniff, the page runner (`PageRun`) and the part picture. Built here (WP-D1d):
//   - routes 1 to 5: the page, query, trace, rows and a part picture;
//   - routes 6 to 10: preview an upload or a page file, add a file (compare-and-swap on `baseSha`), replace, remove
//     with a 30 second undo, and undo; each change answers the page and records a `files` event;
//   - route 19: the page's settings, with a `data` event.
//   - routes 20 to 22 (WP-D3): hand edits to data.json and saved rows with their undo, through the same pure halves
//     the service uses (src/shared/data/edit-ops.ts, saved-ops.ts); no version and no hand-edit ledger here.
//   - routes 11 to 18, and a web address in routes 6 and 7, only on a page a test turned live with `live.seed(slug)`
//     (data-live.ts); any other page answers as the service does today.
// The other data routes still answer "Not built yet." as the service's stubs do. No disk, no key, no live.json: the
// settings are kept in memory. A test or the harness seeds a page with `pages.set(slug, page)` or plays the agent with
// `agentWrite`. The harness's own data fake (test/ui/visual/fake-data.ts) is separate.

import { sha256Hex } from '../../shared/agent/ownership.ts';
import type { DataPageResponse, DataPictureResponse, DataPreviewResponse, DataResultsResponse, DataRowsResponse, DataTraceResponse, DatasetView, PartResult, RouteKey, SavedRowsResponse } from '../../shared/api.ts';
import { applyDataEdits, parseDataEditOps } from '../../shared/data/edit-ops.ts';
import { applySavedOps, parseSavedOps, savedFileText, SAVED_SENTENCES, type SavedApplied } from '../../shared/data/saved-ops.ts';
import { parseDataJson } from '../../shared/data/data-json.ts';
import { drawPartPicture, PART_PICTURE_INSET, TEXT_PART_PICTURE } from '../../shared/data/part-picture-svg.ts';
import { Budget, BUDGET_SENTENCE, BudgetSpent } from '../../shared/data/query/budget.ts';
import { savedTable, tableFromRead } from '../../shared/data/query/build.ts';
import { gonePart, PageRun, partsToRun, PART_FAILED, type LoadedDataset } from '../../shared/data/query/page.ts';
import { ENCODING_LABEL } from '../../shared/data/read/encoding.ts';
import { readSourceFile } from '../../shared/data/read/source.ts';
import type { ReadTable } from '../../shared/data/read/types.ts';
import { parseSaved } from '../../shared/data/rows.ts';
import { formatValue, NA } from '../../shared/data/scene/format.ts';
import { sniffDataFile, refusedWorkbookName, SNIFF_WORKBOOK, type SniffedFormat } from '../../shared/data/sniff.ts';
import { datasetIdFor, datasetTitleFor } from '../../shared/data/source-names.ts';
import { parseTraceRef } from '../../shared/data/trace-ref.ts';
import { DATA_SAVED_SCHEMA, DATA_SOURCE_KINDS_SHIPPED, type ColumnType, type DataId, type DataJson, type Dataset, type FilterValue, type ReadOptions, type SavedRowsFile, type SourceKind, type TraceRef } from '../../shared/data/types.ts';
import { DATA_DATASETS_MAX, DATA_ID_PATTERN, DATA_PREVIEW_ROWS, DATA_SAVED_BYTES_MAX, DATA_SAVED_ROWS_MAX, DATA_SHOW_ROWS_MAX, DATA_TABLE_PAGE_ROWS, DATA_UNDO_MS } from '../../shared/limits.ts';
import { ROUTE_KEYS, ROUTE_OWNERS } from '../../shared/api.ts';
import { createDataLive, liveApproval, liveDataset, type DataLiveFakes, type LiveRouteKey } from './data-live.ts';
import type { FakeLane } from './lane.ts';

/** One data page in memory: its title, data.json's text (null before the agent writes it), its files and settings. */
export type FakeDataPage = {
  title: string;
  text: string | null;
  /** By path inside the page folder: `sources/<name>` and `saved/<id>.json`. */
  files: Map<string, string>;
  settings: DataPageResponse['settings'];
};

export type DataFakes = {
  readonly pages: Map<string, FakeDataPage>;
  /** The agent writes data.json: the text is replaced as it is (valid or not) and a plain `files` event follows. */
  agentWrite(slug: string, text: string): void;
  /** Live sources: approvals, held rows and refresh runs. */
  readonly live: DataLiveFakes;
};

// The service's sentences (src/service/routes/data.ts, src/service/data/{page,sources}.ts); a test keeps them equal.
export const FAKE_DATA_SENTENCES = {
  notDataPage: "That item isn't a data page.",
  gone: "This data page isn't there any more.",
  pageChangedAdd: 'The agent changed this page. Add the file again.',
  pageChanged: 'The agent changed this page while you were working. Try again.',
  broken: "data.json can't be read right now, so Design Chamber won't change it. Ask the agent to fix it, then try again.",
  undoGone: 'That can no longer be undone.',
  datasetGone: "That source isn't on this page any more.",
  datasetsFull: `This page already has ${DATA_DATASETS_MAX} sources, the most it can hold. Remove one first.`,
  uploadGone: 'That upload is gone or has expired. Add the file again.',
  newer: 'Update Design Chamber to change this data page.',
} as const;

/** The routes built here; every other P4D route answers "Not built yet.". */
const BUILT: readonly RouteKey[] = [
  'GET /data/:slug',
  'POST /data/:slug/query',
  'POST /data/:slug/trace',
  'POST /data/:slug/rows',
  'GET /data/:slug/parts/:part/picture',
  'POST /data/:slug/sources/preview',
  'POST /data/:slug/sources',
  'POST /data/:slug/sources/:dataset/replace',
  'POST /data/:slug/sources/:dataset/remove',
  'POST /data/:slug/sources/undo',
  'PATCH /data/:slug/settings',
  'POST /data/:slug/edits',
  'PATCH /data/:slug/saved/:dataset',
  'POST /data/:slug/saved/:dataset/undo',
];

const SHA_PATTERN = /^([0-9a-f]{64})?$/;
const ID_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** The service's body check (src/service/routes/data.ts `bodyOf`): a key it does not take is refused. */
const keysOnly = (body: Record<string, unknown>, allowed: readonly string[]): string | null => Object.keys(body).find((key) => !allowed.includes(key)) ?? null;

const EMPTY: DataJson = { schema: 'design-chamber/data@1', datasets: [], parts: [] };
const EXTENSION: Readonly<Record<SniffedFormat, string>> = { csv: 'csv', tsv: 'tsv', json: 'json', xlsx: 'xlsx' };
const SHEETS_ONLY = 'Only an Excel workbook has sheets.';
const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const fileName = (sourcePath: string): string => sourcePath.slice(sourcePath.lastIndexOf('/') + 1);
const shipped = (kind: SourceKind): boolean => DATA_SOURCE_KINDS_SHIPPED.includes(kind);
const encoder = new TextEncoder();
const bytesOf = (text: string): Uint8Array => encoder.encode(text);
const bytesFromBase64 = (base64: string): Uint8Array | null => {
  try {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
};
const textOfBytes = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes);
const timeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** A plain file name for `sources/`, its extension from the content (the service cleans names more strictly). */
const sourceNameOf = (name: string, format: SniffedFormat, taken: ReadonlySet<string>): string => {
  const base = (name.split(/[\\/]/).at(-1) ?? '').normalize('NFC').replace(/[<>:"|?*\u0000-\u001f]/g, '-').replace(/^[.\- ]+/, '');
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/[. ]+$/, '').slice(0, 100) || 'data';
  for (let n = 1; ; n += 1) {
    const candidate = `${n === 1 ? stem : `${stem}-${n}`}.${EXTENSION[format]}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
};

export const register = (fake: FakeLane): DataFakes => {
  const pages = new Map<string, FakeDataPage>();
  const undos = new Map<string, { slug: string; entry: unknown; index: number; file: [string, string] | null; until: number }>();
  const savedUndos = new Map<string, { slug: string; dataset: DataId; removed: SavedApplied['removed']; until: number }>();
  let undoCounter = 0;
  let rowCounter = 0;

  const pageOf = (slug: string): FakeDataPage => {
    const page = pages.get(slug);
    if (page !== undefined) return page;
    return fake.designs.has(slug) ? fake.fail('conflict', FAKE_DATA_SENTENCES.notDataPage) : fake.fail('not-found', FAKE_DATA_SENTENCES.gone);
  };
  const live = createDataLive({
    assertPage: (slug) => void pageOf(slug),
    refreshOnOpen: (slug) => pageOf(slug).settings.refreshOnOpen,
    changed: (slug, reason) => fake.emit(slug, 'data', undefined, undefined, undefined, reason),
    fail: (code, message) => fake.fail(code, message),
    notBuilt: () => fake.notBuilt(),
  });
  /** A body with `web`: false when it has none. A page that isn't live refuses the key, as the service does today. */
  const asksWeb = (slug: string, body: Record<string, unknown>): boolean => {
    if (body.web === undefined) return false;
    return live.pages.has(slug) || fake.fail('bad-request', 'This request has no "web".');
  };
  const definitionOf = (page: FakeDataPage): { definition: DataJson; warnings: DataPageResponse['warnings']; readOnly: boolean } => {
    if (page.text === null) return { definition: EMPTY, warnings: [], readOnly: false };
    const parsed = parseDataJson(page.text);
    return { definition: parsed.definition ?? EMPTY, warnings: parsed.warnings, readOnly: parsed.readOnly || parsed.definition === null };
  };
  const shaOf = (page: FakeDataPage): string => (page.text === null ? '' : sha256Hex(page.text));

  const loadDataset = async (page: FakeDataPage, dataset: Dataset): Promise<LoadedDataset & { bytes: number | null }> => {
    const source = dataset.source;
    if (!shipped(source.kind)) return { ok: false, message: 'Design Chamber reads this kind of source in a later version.', bytes: null };
    if (source.kind === 'file') {
      const text = page.files.get(source.path);
      if (text === undefined) return { ok: false, message: `${fileName(source.path)} isn't in this page's sources folder.`, bytes: null };
      const bytes = bytesOf(text);
      const read = await readSourceFile([bytes], { name: fileName(source.path), declaredBytes: bytes.byteLength, ...(source.read !== undefined ? { read: source.read } : {}), columns: dataset.columns, ...(source.jsonPath !== undefined ? { jsonPath: source.jsonPath } : {}) });
      if (!read.ok) return { ok: false, message: read.refusal.message, bytes: bytes.byteLength };
      return { ok: true, table: tableFromRead(dataset, read.table, sha256Hex(text)), asOf: null, stale: false, bytes: bytes.byteLength };
    }
    const text = page.files.get(`saved/${dataset.id}.json`) ?? null;
    const parsed = text === null ? null : parseSaved(text);
    if (parsed !== null && !parsed.ok) return { ok: false, message: parsed.reason, bytes: null };
    const file: SavedRowsFile = parsed?.file ?? { schema: DATA_SAVED_SCHEMA, dataset: dataset.id, rows: [] };
    return { ok: true, table: savedTable(dataset, file, text === null ? 'none' : sha256Hex(text)), asOf: null, stale: false, bytes: text === null ? null : bytesOf(text).byteLength };
  };

  const loadAll = async (page: FakeDataPage, definition: DataJson): Promise<Map<DataId, LoadedDataset & { bytes: number | null }>> => {
    const out = new Map<DataId, LoadedDataset & { bytes: number | null }>();
    for (const dataset of definition.datasets) if (dataset.source.kind !== 'calc' && !out.has(dataset.id)) out.set(dataset.id, await loadDataset(page, dataset));
    return out;
  };

  const runOf = async (page: FakeDataPage, definition: DataJson, body: { filters?: Record<DataId, FilterValue>; clicks?: { column: string; value: string }[]; view?: string; step?: string }): Promise<PageRun> =>
    new PageRun(
      {
        definition,
        datasets: await loadAll(page, definition),
        filters: body.filters ?? {},
        clicks: body.clicks ?? [],
        view: body.view === 'story' ? 'story' : 'dashboard',
        ...(typeof body.step === 'string' ? { step: body.step } : {}),
        timeZone: timeZone(),
        locale: 'en-US',
      },
      new Budget(),
    );

  const pageResponse = async (slug: string): Promise<DataPageResponse> => {
    const page = pageOf(slug);
    const { definition, warnings } = definitionOf(page);
    const loaded = await loadAll(page, definition);
    const datasets = definition.datasets.map((dataset): DatasetView => {
      const found = loaded.get(dataset.id);
      const source = dataset.source;
      const usedBy = [
        ...definition.parts.filter((part) => ('dataset' in part && part.dataset === dataset.id) || (part.kind === 'number' && part.sparkline?.dataset === dataset.id)).map((part) => part.id),
        ...definition.datasets.filter((one) => one.source.kind === 'calc' && one.source.from === dataset.id).map((one) => one.id),
      ];
      const summary = source.kind === 'file' ? fileName(source.path) : source.kind === 'saved' ? 'Rows saved in this page' : source.kind === 'calc' ? `Worked out from ${definition.datasets.find((one) => one.id === source.from)?.title ?? source.from}` : source.kind === 'web' ? 'A web address' : 'Through the agent';
      return {
        id: dataset.id,
        title: dataset.title,
        kind: source.kind,
        rows: found?.ok === true ? found.table.store.rowCount : null,
        columns: dataset.columns.length,
        bytes: found?.bytes ?? null,
        status: found === undefined || found.ok ? 'fresh' : shipped(source.kind) ? 'unreadable' : 'never-loaded',
        reason: found !== undefined && !found.ok ? found.message : null,
        acceptedAt: null,
        by: null,
        source: {
          summary,
          full: null,
          tool: null,
          link: null,
          file: source.kind === 'file' ? { name: fileName(source.path), encoding: source.read?.encoding !== undefined ? ENCODING_LABEL[source.read.encoding] : 'Found when read', delimiter: source.read?.delimiter ?? null, sheet: source.sheet ?? null } : null,
        },
        approval: 'none',
        certifiedIn: null,
        verified: null,
        loadedWith: null,
        badValues: 0,
        usedBy,
      };
    });
    return live.overlay({ slug, title: page.title, definition, definitionSha: shaOf(page), datasets, settings: page.settings, history: [], runs: [], warnings, notice: null, secretFiles: [] });
  };

  /** data.json as an object whose unknown keys and entries are kept, or the refusal when it can't be changed. */
  const rawOf = (page: FakeDataPage): { raw: Record<string, unknown>; datasets: unknown[] } => {
    if (page.text === null) return { raw: { ...EMPTY, datasets: [] }, datasets: [] };
    if (definitionOf(page).readOnly) return fake.fail('conflict', FAKE_DATA_SENTENCES.broken);
    const raw = JSON.parse(page.text) as unknown;
    if (!isRec(raw)) return fake.fail('conflict', FAKE_DATA_SENTENCES.broken);
    return { raw, datasets: Array.isArray(raw.datasets) ? raw.datasets : [] };
  };
  const write = (slug: string, page: FakeDataPage, raw: Record<string, unknown>, files: string[]): void => {
    page.text = `${JSON.stringify(raw, null, 2)}\n`;
    fake.emit(slug, 'files', ['data.json', ...files], 'user');
  };
  const idsOf = (datasets: readonly unknown[]): string[] => datasets.flatMap((one) => (isRec(one) && typeof one.id === 'string' ? [one.id] : []));

  /** The upload's bytes, judged by content, read whole. Taken uploads are gone for good, as the service's are. */
  const readUpload = async (base64: string | null, read: ReadOptions, name?: string): Promise<{ format: SniffedFormat; text: string; table: ReadTable }> => {
    const bytes = base64 === null ? null : bytesFromBase64(base64);
    if (bytes === null) return fake.fail('not-found', FAKE_DATA_SENTENCES.uploadGone);
    const byName = name === undefined ? null : refusedWorkbookName(name);
    if (byName !== null) return fake.fail('invalid', byName);
    const sniffed = sniffDataFile(bytes, true);
    if (!sniffed.ok) return fake.fail('invalid', sniffed.message);
    if (sniffed.format === 'xlsx') return fake.fail('invalid', SNIFF_WORKBOOK);
    const result = await readSourceFile([bytes], { name: `data.${EXTENSION[sniffed.format]}`, declaredBytes: bytes.byteLength, read });
    if (!result.ok) return fake.fail('invalid', result.refusal.message);
    return { format: sniffed.format, text: textOfBytes(bytes), table: result.table };
  };

  const refused = (message: string): DataPreviewResponse => ({ refused: message, encoding: 'utf-8', delimiter: null, header: true, headerSure: true, decimal: '.', dateOrder: null, sheets: null, columns: [], rows: [], duplicateNames: [] });
  const previewOf = async (bytes: Uint8Array | null, read: ReadOptions, name?: string): Promise<DataPreviewResponse> => {
    if (bytes === null) return fake.fail('not-found', FAKE_DATA_SENTENCES.uploadGone);
    const byName = name === undefined ? null : refusedWorkbookName(name);
    if (byName !== null) return refused(byName);
    const sniffed = sniffDataFile(bytes, true);
    if (!sniffed.ok) return refused(sniffed.message);
    if (sniffed.format === 'xlsx') return refused(SNIFF_WORKBOOK);
    const result = await readSourceFile([bytes], { name: `data.${EXTENSION[sniffed.format]}`, declaredBytes: bytes.byteLength, read });
    if (!result.ok) return refused(result.refusal.message);
    const table = result.table;
    return {
      refused: null,
      encoding: table.encoding,
      delimiter: table.delimiter,
      header: table.header,
      headerSure: table.headerSure,
      decimal: table.decimal,
      dateOrder: table.dateOrder,
      sheets: null,
      columns: table.columns.map((column) => ({ name: column.name, type: column.type, bad: column.bad })),
      rows: table.preview.slice(0, DATA_PREVIEW_ROWS),
      duplicateNames: table.duplicateNames,
    };
  };

  const idParam = (value: string | undefined): DataId => (value !== undefined && DATA_ID_PATTERN.test(value) ? value : fake.fail('bad-request', "That isn't a dataset or part name."));
  const readOf = (value: unknown): ReadOptions => (value === undefined ? {} : isRec(value) ? (value as ReadOptions) : fake.fail('bad-request', 'The read options are not an object.'));
  const filtersOf = (value: unknown): Record<DataId, FilterValue> => (isRec(value) ? (value as Record<DataId, FilterValue>) : fake.fail('bad-request', 'The filters are an object of filter names.'));
  const refOf = (value: unknown): TraceRef => {
    // The service's own check (src/service/routes/data.ts), so the harness refuses what the service refuses.
    const parsed = parseTraceRef(value);
    return 'refused' in parsed ? fake.fail('bad-request', parsed.refused) : parsed.ref;
  };

  fake.on('GET /data/:slug', ({ params }) => pageResponse(params.slug ?? ''));

  fake.on('POST /data/:slug/query', async ({ params, body }): Promise<DataResultsResponse> => {
    const page = pageOf(params.slug ?? '');
    const { definition } = definitionOf(page);
    const view = body.view === 'story' ? 'story' : 'dashboard';
    const wanted = Array.isArray(body.parts) ? body.parts.map(String) : undefined;
    const step = typeof body.step === 'string' ? body.step : undefined;
    const { parts, gone } = partsToRun(definition, wanted, view, step);
    const run = await runOf(page, definition, { filters: filtersOf(body.filters ?? {}), view, ...(step !== undefined ? { step } : {}), ...(Array.isArray(body.clicks) ? { clicks: body.clicks as { column: string; value: string }[] } : {}) });
    const results: PartResult[] = [];
    let spent = false;
    try {
      await run.prepare();
    } catch (error) {
      if (!(error instanceof BudgetSpent)) throw error;
      spent = true;
    }
    for (const part of parts) {
      if (spent) {
        results.push({ part: part.id, state: 'too-many', message: BUDGET_SENTENCE, asOf: null, stale: false, data: null });
        continue;
      }
      try {
        const { datasets: _used, ...result } = await run.runPart(part);
        results.push(result);
      } catch (error) {
        spent = error instanceof BudgetSpent;
        results.push({ part: part.id, state: spent ? 'too-many' : 'error', message: spent ? BUDGET_SENTENCE : PART_FAILED, asOf: null, stale: false, data: null });
      }
    }
    const formulas = spent ? definition.formulas?.map((formula) => ({ id: formula.id, value: null, reason: BUDGET_SENTENCE })) ?? [] : await run.formulas();
    const filterOptions = spent ? {} : await run.filterOptions();
    return { results: [...results, ...gone.map(gonePart)], formulas, filterOptions, readAloud: run.readAloud(results, parts.map((part) => part.id)), rejected: run.rejected };
  });

  fake.on('POST /data/:slug/trace', async ({ params, body }): Promise<DataTraceResponse> => {
    const page = pageOf(params.slug ?? '');
    const { definition } = definitionOf(page);
    const run = await runOf(page, definition, { filters: filtersOf(body.filters ?? {}) });
    const trace = await run.trace(refOf(body.ref));
    if (trace === null) return fake.fail('not-found', "That number isn't on the page any more.");
    const shown = trace.raw === null ? NA : typeof trace.raw === 'string' || trace.format === null ? String(trace.raw) : formatValue(trace.raw, trace.format, { locale: 'en-US', timeZone: timeZone() });
    const source = definition.datasets.find((one) => one.id === trace.dataset.id)?.source;
    const text = source?.kind === 'file' ? fileName(source.path) : source?.kind === 'saved' ? 'Rows saved in this page' : source?.kind === 'calc' ? `Worked out from ${definition.datasets.find((one) => one.id === source.from)?.title ?? source.from}` : trace.dataset.title;
    return {
      shown: trace.raw === null && trace.reason !== null ? `${shown} (${trace.reason})` : shown,
      raw: trace.raw,
      dataset: trace.dataset,
      columns: trace.columns,
      rowsUsed: trace.rowsUsed,
      rowsTotal: trace.rowsTotal,
      filters: trace.filters,
      formula: trace.formula,
      source: { kind: source?.kind ?? 'file', text, lines: 1, age: null, mark: null },
      ...(trace.group === undefined ? {} : { group: trace.group }),
    };
  });

  fake.on('POST /data/:slug/rows', async ({ params, body }): Promise<DataRowsResponse> => {
    const page = pageOf(params.slug ?? '');
    const { definition } = definitionOf(page);
    const offset = typeof body.offset === 'number' && Number.isInteger(body.offset) && body.offset >= 0 ? body.offset : fake.fail('bad-request', 'The offset is a whole number from 0.');
    const limit = typeof body.limit === 'number' && Number.isInteger(body.limit) && body.limit >= 1 && body.limit <= DATA_TABLE_PAGE_ROWS ? body.limit : fake.fail('bad-request', `Ask for 1 to ${DATA_TABLE_PAGE_ROWS} rows at a time.`);
    const run = await runOf(page, definition, { filters: filtersOf(body.filters ?? {}) });
    if (body.ref !== undefined) {
      const trace = await run.trace(refOf(body.ref));
      const table = trace === null ? null : run.tableOf(trace.dataset.id);
      if (trace === null || table === null) return fake.fail('invalid', "That number isn't on the page any more.");
      if (offset >= DATA_SHOW_ROWS_MAX) return fake.fail('bad-request', `A number shows its first ${DATA_SHOW_ROWS_MAX} rows.`);
      return run.traceRowsOf(table, trace, offset, limit);
    }
    const dataset = typeof body.dataset === 'string' ? body.dataset : fake.fail('bad-request', 'Ask for the rows of a dataset or of a number.');
    if (!definition.datasets.some((one) => one.id === dataset)) return fake.fail('not-found', "That dataset isn't on this page.");
    await run.prepare();
    return (await run.rows(dataset, offset, limit)) ?? fake.fail('invalid', 'This dataset has no rows to show.');
  });

  fake.on('GET /data/:slug/parts/:part/picture', async ({ params, query }): Promise<DataPictureResponse> => {
    const page = pageOf(params.slug ?? '');
    const partId = idParam(params.part);
    const scheme = query.scheme === 'dark' ? 'dark' : query.scheme === 'light' ? 'light' : fake.fail('bad-request', 'Ask for a "light" or "dark" picture.');
    const width = Number(query.width);
    const height = Number(query.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 40) return fake.fail('bad-request', 'The width and height are whole numbers from 40.');
    const { definition } = definitionOf(page);
    const part = definition.parts.find((one) => one.id === partId) ?? fake.fail('not-found', "That part isn't on this page.");
    if (part.kind === 'text' || part.kind === 'filter') return fake.fail('invalid', TEXT_PART_PICTURE);
    const run = await runOf(page, definition, {});
    let result: PartResult | undefined;
    try {
      await run.prepare();
      const { datasets: _used, ...answer } = await run.runPart(part);
      result = answer;
    } catch {
      result = undefined;
    }
    return drawPartPicture(part, result, { scheme, width, height }, { inset: PART_PICTURE_INSET });
  });

  fake.on('POST /data/:slug/sources/preview', async ({ params, body }): Promise<DataPreviewResponse> => {
    const page = pageOf(params.slug ?? '');
    if (body.sheet !== undefined) return fake.fail('invalid', SHEETS_ONLY);
    const read = readOf(body.read);
    if (asksWeb(params.slug ?? '', body)) {
      if (body.uploadId !== undefined || body.dataset !== undefined) return fake.fail('bad-request', 'Preview an upload, a source or a web address, one of the three.');
      const web = live.fetchWeb(body.web);
      if (web.text === null) return refused(`Couldn't reach ${web.host}.`);
      const preview = await previewOf(bytesOf(web.text), read);
      return preview.refused === null ? { ...preview, uploadId: web.uploadId } : preview;
    }
    if (typeof body.uploadId === 'string') {
      const base64 = fake.peekUpload?.(body.uploadId) ?? null;
      return previewOf(base64 === null ? null : bytesFromBase64(base64), read, typeof body.name === 'string' ? body.name : undefined);
    }
    const dataset = definitionOf(page).definition.datasets.find((one) => one.id === body.dataset);
    if (dataset === undefined || dataset.source.kind !== 'file') return fake.fail('not-found', FAKE_DATA_SENTENCES.datasetGone);
    const text = page.files.get(dataset.source.path);
    return previewOf(text === undefined ? null : bytesOf(text), read, fileName(dataset.source.path));
  });

  fake.on('POST /data/:slug/sources', async ({ params, body }): Promise<DataPageResponse> => {
    const slug = params.slug ?? '';
    const page = pageOf(slug);
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId : fake.fail('bad-request', 'Say which upload to add.');
    if (asksWeb(slug, body)) {
      if (body.baseSha !== shaOf(page)) return fake.fail('conflict', FAKE_DATA_SENTENCES.pageChangedAdd);
      const raw = rawOf(page);
      if (raw.datasets.length >= DATA_DATASETS_MAX) return fake.fail('invalid', FAKE_DATA_SENTENCES.datasetsFull);
      const web = live.takeWeb(uploadId, body.web);
      const { table } = await readUpload(btoa(String.fromCharCode(...bytesOf(web.text))), readOf(body.read));
      const title = typeof body.name === 'string' ? body.name : web.host;
      const id = datasetIdFor(title, idsOf(raw.datasets));
      const picked = Array.isArray(body.columns) ? (body.columns as { name: string; type: ColumnType }[]) : [];
      const columns = table.columns.map((column) => ({ name: column.name, type: picked.find((one) => one.name === column.name)?.type ?? column.type }));
      raw.raw.datasets = [...raw.datasets, { id, title, columns, source: web.source }];
      // Added by hand is approved, and what the preview fetched is its first load.
      const seeded = live.pages.get(slug);
      seeded?.approvals.set(id, liveApproval('approved', { dataset: id, title, kind: 'web', text: web.source.url, format: web.source.format, jsonPath: web.source.jsonPath ?? null, hash: web.hash, expectedColumns: columns.map((one) => one.name) }));
      seeded?.datasets.set(id, liveDataset('fresh', { id, title, kind: 'web', rows: table.store.rowCount, columns: columns.length, bytes: bytesOf(web.text).byteLength, acceptedAt: new Date().toISOString(), source: { summary: web.host, full: web.source.url, tool: null, link: null, file: null } }));
      write(slug, page, raw.raw, []);
      return pageResponse(slug);
    }
    const base64 = fake.takeUpload(uploadId);
    if (body.sheet !== undefined) return fake.fail('invalid', SHEETS_ONLY);
    if (body.baseSha !== shaOf(page)) return fake.fail('conflict', FAKE_DATA_SENTENCES.pageChangedAdd);
    const raw = rawOf(page);
    if (raw.datasets.length >= DATA_DATASETS_MAX) return fake.fail('invalid', FAKE_DATA_SENTENCES.datasetsFull);
    const name = typeof body.name === 'string' ? body.name : 'data.csv';
    const read = readOf(body.read);
    const upload = await readUpload(base64, read, name);
    const taken = new Set([...page.files.keys()].filter((key) => key.startsWith('sources/')).map((key) => fileName(key).toLowerCase()));
    const saved = sourceNameOf(name, upload.format, taken);
    const hints = Array.isArray(body.columns) ? (body.columns as { name: string; type: string }[]) : [];
    const id = datasetIdFor(saved, idsOf(raw.datasets));
    const columns = upload.table.columns.map((column) => ({ name: column.name, type: hints.find((hint) => hint.name.toLowerCase() === column.name.toLowerCase())?.type ?? column.type }));
    page.files.set(`sources/${saved}`, upload.text);
    raw.raw.datasets = [...raw.datasets, { id, title: datasetTitleFor(name), columns, source: { kind: 'file', path: `sources/${saved}`, ...(Object.keys(read).length > 0 ? { read } : {}) } }];
    write(slug, page, raw.raw, [`sources/${saved}`]);
    return pageResponse(slug);
  });

  fake.on('POST /data/:slug/sources/:dataset/replace', async ({ params, body }): Promise<DataPageResponse> => {
    const slug = params.slug ?? '';
    const page = pageOf(slug);
    const datasetId = idParam(params.dataset);
    const base64 = typeof body.uploadId === 'string' ? fake.takeUpload(body.uploadId) : null;
    const dataset = definitionOf(page).definition.datasets.find((one) => one.id === datasetId);
    if (dataset === undefined || dataset.source.kind !== 'file') return fake.fail('not-found', FAKE_DATA_SENTENCES.datasetGone);
    const upload = await readUpload(base64, dataset.source.read ?? {}, fileName(dataset.source.path));
    page.files.set(dataset.source.path, upload.text);
    fake.emit(slug, 'files', [dataset.source.path], 'user');
    return pageResponse(slug);
  });

  fake.on('POST /data/:slug/sources/:dataset/remove', ({ params, body }) => {
    const slug = params.slug ?? '';
    const page = pageOf(slug);
    const datasetId = idParam(params.dataset);
    if (body.baseSha !== shaOf(page)) return fake.fail('conflict', FAKE_DATA_SENTENCES.pageChanged);
    const raw = rawOf(page);
    const index = raw.datasets.findIndex((one) => isRec(one) && one.id === datasetId);
    if (index < 0) return fake.fail('not-found', FAKE_DATA_SENTENCES.datasetGone);
    const entry = raw.datasets[index];
    const source = isRec(entry) && isRec(entry.source) ? entry.source : null;
    const rel = source?.kind === 'file' && typeof source.path === 'string' ? source.path : source?.kind === 'saved' ? `saved/${datasetId}.json` : null;
    const text = rel === null ? undefined : page.files.get(rel);
    const file: [string, string] | null = rel !== null && text !== undefined ? [rel, text] : null;
    if (file !== null) page.files.delete(file[0]);
    raw.raw.datasets = raw.datasets.filter((_, at) => at !== index);
    write(slug, page, raw.raw, file === null ? [] : [file[0]]);
    undoCounter += 1;
    const undoId = `du_${undoCounter.toString(16).padStart(20, '0')}`;
    undos.set(undoId, { slug, entry, index, file, until: Date.now() + DATA_UNDO_MS });
    return { undoId };
  });

  fake.on('POST /data/:slug/sources/undo', async ({ params, body }): Promise<DataPageResponse> => {
    const slug = params.slug ?? '';
    const page = pageOf(slug);
    const undo = typeof body.undoId === 'string' ? undos.get(body.undoId) : undefined;
    if (undo === undefined || undo.slug !== slug || undo.until < Date.now()) return fake.fail('not-found', FAKE_DATA_SENTENCES.undoGone);
    undos.delete(String(body.undoId));
    const raw = rawOf(page);
    if (isRec(undo.entry) && idsOf(raw.datasets).includes(String(undo.entry.id))) return fake.fail('conflict', "A source with that name was added meanwhile, so the old one can't come back.");
    if (undo.file !== null) page.files.set(undo.file[0], undo.file[1]);
    const datasets = [...raw.datasets];
    datasets.splice(Math.min(undo.index, datasets.length), 0, undo.entry);
    raw.raw.datasets = datasets;
    write(slug, page, raw.raw, undo.file === null ? [] : [undo.file[0]]);
    return pageResponse(slug);
  });

  fake.on('PATCH /data/:slug/settings', async ({ params, body }): Promise<DataPageResponse> => {
    const slug = params.slug ?? '';
    const page = pageOf(slug);
    if (Object.keys(body).length === 0) return fake.fail('bad-request', 'Say which setting to change.');
    const next = { ...page.settings, cacheAgeBySource: { ...page.settings.cacheAgeBySource } };
    if (body.cacheAge !== undefined) next.cacheAge = body.cacheAge as typeof next.cacheAge;
    if (isRec(body.cacheAgeBySource)) {
      for (const [id, value] of Object.entries(body.cacheAgeBySource)) {
        if (value === null) delete next.cacheAgeBySource[id];
        else next.cacheAgeBySource[id] = value as NonNullable<typeof next.cacheAge>;
      }
    }
    if (typeof body.refreshOnOpen === 'boolean') next.refreshOnOpen = body.refreshOnOpen;
    page.settings = next;
    fake.emit(slug, 'data', undefined, undefined, undefined, 'settings');
    return pageResponse(slug);
  });

  // ---- WP-D3: hand edits and saved rows (the service's src/service/data/edits.ts and saved.ts) ----

  /** data.json as the service's `rawDefinitionOf` reads it for a write: broken and newer are refused apart. */
  const writableRaw = (page: FakeDataPage): Record<string, unknown> => {
    if (page.text === null) return { ...EMPTY, datasets: [] };
    const parsed = parseDataJson(page.text);
    if (parsed.definition === null) return fake.fail('conflict', FAKE_DATA_SENTENCES.broken);
    if (parsed.readOnly) return fake.fail('conflict', FAKE_DATA_SENTENCES.newer);
    const raw = JSON.parse(page.text) as unknown;
    return isRec(raw) ? raw : fake.fail('conflict', FAKE_DATA_SENTENCES.broken);
  };
  const keysOf = (body: Record<string, unknown>, allowed: readonly string[]): void => {
    const extra = keysOnly(body, allowed);
    if (extra !== null) fake.fail('bad-request', `This request has no "${extra.slice(0, 40)}".`);
  };

  fake.on('POST /data/:slug/edits', async ({ params, body }): Promise<DataPageResponse> => {
    const slug = params.slug ?? '';
    const page = pageOf(slug);
    keysOf(body, ['baseSha', 'ops']);
    if (typeof body.baseSha !== 'string' || !SHA_PATTERN.test(body.baseSha)) return fake.fail('bad-request', 'Say which data.json you saw with "baseSha".');
    const ops = parseDataEditOps(body.ops);
    if (!ops.ok) return fake.fail(ops.refusal.code, ops.refusal.message);
    if (body.baseSha !== shaOf(page)) return fake.fail('stale', FAKE_DATA_SENTENCES.pageChanged);
    const raw = writableRaw(page);
    const applied = applyDataEdits(raw, definitionOf(page).definition, ops.ops);
    if (!applied.ok) return fake.fail(applied.refusal.code, applied.refusal.message);
    if (applied.edits.length > 0) write(slug, page, applied.raw, []);
    return pageResponse(slug);
  });

  /** The saved dataset, and its file as the service reads it: sha ('' when none), the raw rows, which are reachable. */
  const savedOf = (page: FakeDataPage, datasetId: DataId, forWrite: boolean) => {
    const parsedPage = page.text === null ? null : parseDataJson(page.text);
    if (parsedPage !== null && parsedPage.definition === null) return fake.fail('conflict', FAKE_DATA_SENTENCES.broken);
    if (forWrite && parsedPage?.readOnly === true) return fake.fail('conflict', FAKE_DATA_SENTENCES.newer);
    const dataset = (parsedPage?.definition ?? EMPTY).datasets.find((one) => one.id === datasetId);
    if (dataset === undefined) return fake.fail('not-found', FAKE_DATA_SENTENCES.datasetGone);
    if (dataset.source.kind !== 'saved') return fake.fail('invalid', SAVED_SENTENCES.notSaved);
    const text = page.files.get(`saved/${datasetId}.json`) ?? null;
    if (text === null) return { dataset, sha: '', root: { schema: DATA_SAVED_SCHEMA, dataset: datasetId, rows: [] } as Record<string, unknown>, rows: [] as unknown[], live: [] as (string | null)[], response: [] as SavedRowsResponse['rows'] };
    if (bytesOf(text).byteLength > DATA_SAVED_BYTES_MAX) return fake.fail('conflict', `The saved rows file is larger than ${DATA_SAVED_BYTES_MAX / (1024 * 1024)} MB, so Design Chamber won't change it. Ask the agent to make it smaller.`);
    const parsed = parseSaved(text);
    if (!parsed.ok) return fake.fail('conflict', SAVED_SENTENCES.unreadable);
    if (forWrite && parsed.readOnly) return fake.fail('conflict', FAKE_DATA_SENTENCES.newer);
    const root = JSON.parse(text) as Record<string, unknown>;
    const rows = Array.isArray(root.rows) ? (root.rows as unknown[]) : [];
    const live: (string | null)[] = rows.map(() => null);
    parsed.file.rows.forEach((row, n) => {
      const at = parsed.at[n];
      if (at !== undefined) live[at] = row.id;
    });
    return { dataset, sha: sha256Hex(text), root, rows, live, response: parsed.file.rows.map((row) => ({ id: row.id, values: row.values })) };
  };
  const savedText = (root: Record<string, unknown>, rows: readonly unknown[]): string => {
    const text = savedFileText(root, rows);
    return bytesOf(text).byteLength > DATA_SAVED_BYTES_MAX ? fake.fail('invalid', SAVED_SENTENCES.tooBig) : text;
  };
  const newRowId = (): string => {
    rowCounter += 1;
    let id = 's_';
    for (let n = rowCounter, i = 0; i < 10; i += 1, n = Math.floor(n / ID_LETTERS.length)) id += ID_LETTERS[n % ID_LETTERS.length] ?? 'A';
    return id;
  };

  fake.on('PATCH /data/:slug/saved/:dataset', ({ params, body }): SavedRowsResponse => {
    const slug = params.slug ?? '';
    const datasetId = idParam(params.dataset);
    const page = pageOf(slug);
    keysOf(body, ['baseSha', 'ops']);
    const ops = parseSavedOps(body.ops);
    if (!ops.ok) return fake.fail(ops.refusal.code, ops.refusal.message);
    if (ops.ops.length === 0) {
      const read = savedOf(page, datasetId, false);
      return { sha: read.sha, rows: read.response, undoId: null };
    }
    if (typeof body.baseSha !== 'string' || !SHA_PATTERN.test(body.baseSha)) return fake.fail('bad-request', 'Say which saved rows you saw with "baseSha".');
    const read = savedOf(page, datasetId, true);
    if (read.sha !== body.baseSha) return fake.fail('stale', SAVED_SENTENCES.stale);
    const applied = applySavedOps({ dataset: read.dataset, rows: read.rows, live: read.live, ops: ops.ops, now: new Date().toISOString(), newId: newRowId });
    if (!applied.ok) return fake.fail(applied.refusal.code, applied.refusal.message);
    const rel = `saved/${datasetId}.json`;
    page.files.set(rel, savedText(read.root, applied.rows));
    fake.emit(slug, 'files', [rel], 'user');
    let undoId: string | null = null;
    if (applied.removed.length > 0) {
      undoCounter += 1;
      undoId = `su_${undoCounter.toString(16).padStart(20, '0')}`;
      savedUndos.set(undoId, { slug, dataset: datasetId, removed: applied.removed, until: Date.now() + DATA_UNDO_MS });
    }
    const after = savedOf(page, datasetId, false);
    return { sha: after.sha, rows: after.response, undoId };
  });

  fake.on('POST /data/:slug/saved/:dataset/undo', ({ params, body }): SavedRowsResponse => {
    const slug = params.slug ?? '';
    const datasetId = idParam(params.dataset);
    const page = pageOf(slug);
    keysOf(body, ['undoId']);
    const undoId = typeof body.undoId === 'string' ? body.undoId : '';
    const undo = savedUndos.get(undoId);
    if (undo === undefined || undo.slug !== slug || undo.dataset !== datasetId || undo.until < Date.now()) return fake.fail('not-found', SAVED_SENTENCES.undoGone);
    const read = savedOf(page, datasetId, true);
    const ids = new Set(read.rows.flatMap((row) => (isRec(row) && typeof row.id === 'string' ? [row.id] : [])));
    const rows = [...read.rows];
    let back = 0;
    for (const one of [...undo.removed].reverse()) {
      const id = isRec(one.row) ? one.row.id : undefined;
      if (typeof id !== 'string' || ids.has(id)) continue;
      rows.splice(Math.min(one.index, rows.length), 0, one.row);
      ids.add(id);
      back += 1;
    }
    if (rows.length > DATA_SAVED_ROWS_MAX) return fake.fail('invalid', SAVED_SENTENCES.undoFull);
    savedUndos.delete(undoId);
    if (back > 0) {
      const rel = `saved/${datasetId}.json`;
      page.files.set(rel, savedText(read.root, rows));
      fake.emit(slug, 'files', [rel], 'user');
    }
    const after = savedOf(page, datasetId, false);
    return { sha: after.sha, rows: after.response, undoId: null };
  });

  for (const key of ROUTE_KEYS) {
    if (ROUTE_OWNERS[key] === 'P4D' && !BUILT.includes(key) && !Object.hasOwn(live.handlers, key)) fake.on(key, () => fake.notBuilt());
  }
  // Safe: `handlers` is a record with exactly the live route keys.
  for (const key of Object.keys(live.handlers) as LiveRouteKey[]) {
    fake.on(key, ({ params, body }) => live.handlers[key]({ params, body }) ?? pageResponse(params.slug ?? ''));
  }

  return {
    pages,
    live,
    agentWrite: (slug, text) => {
      const page = pages.get(slug);
      if (page === undefined) return;
      page.text = text;
      fake.emit(slug, 'files', ['data.json']);
    },
  };
};

/** A new page as the fake holds it: no data.json yet, default settings. */
export const fakeDataPage = (title: string, text: string | null = null, files: Record<string, string> = {}): FakeDataPage => ({
  title,
  text,
  files: new Map(Object.entries(files)),
  settings: { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: false },
});
